import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AwsBus, awsClients } from '../bus/aws.bus';
import type { MessageBus } from '../bus/bus';
import { MemoryBus } from '../bus/memory.bus';
import { Clock, CLOCK } from '../common/clock';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { Pipeline } from './pipeline';

export const SLEEP = Symbol('SLEEP');
export type Sleep = (ms: number) => Promise<void>;

/** Builds the bus the config asks for and, unless Lambda does it, runs the relay and the workers here. */
@Injectable()
export class PipelineService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Pipeline');
  readonly bus: MessageBus;
  readonly pipeline: Pipeline;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(DB) db: Db,
    @Inject(CLOCK) clock: Clock,
    @Inject(SLEEP) sleep: Sleep,
  ) {
    const b = config.bus;
    if (b.kind === 'aws') {
      const { sns, sqs } = awsClients(b.region, b.endpoint);
      this.bus = new AwsBus({ topicArn: b.topicArn, queuePrefix: b.queuePrefix, sns, sqs });
    } else {
      this.bus = new MemoryBus(clock, { visibilityTimeoutMs: b.visibilityTimeoutMs, maxReceives: b.maxReceives });
    }
    this.pipeline = new Pipeline(db, this.bus, clock, { slowPaymentMs: config.slowPaymentMs, sleep });
  }

  /** Publish the events a request just committed, without making the request wait for SNS. */
  kick() {
    if (this.config.runRelay) this.pipeline.kick();
  }

  onApplicationBootstrap() {
    if (this.config.runWorkers || this.config.runRelay) {
      this.pipeline.start({ workers: this.config.runWorkers, relay: this.config.runRelay });
    } else {
      this.logger.log('Relay and workers are off here (Lambda runs them)');
    }
  }

  async onApplicationShutdown() {
    await this.pipeline.stop();
    await this.bus.close?.();
  }
}
