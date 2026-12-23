import { Logger } from '@nestjs/common';
import type { MessageBus } from '../bus/bus';
import type { Clock } from '../common/clock';
import type { Db } from '../db/db';
import { QUEUES, QueueName } from '../events/routing';
import { loadSettings } from '../workers/context';
import { processMessage, RunDeps } from '../workers/run';
import { relayOutbox } from './relay';

export interface PumpResult {
  ok: number;
  duplicate: number;
  failed: number;
  /** Put back without using a try (payment provider switched off). Not counted as work. */
  held: number;
}

/**
 * Runs the relay and the four workers inside this process: the local and LocalStack set-up, and
 * the tests. On AWS the same `processMessage` runs inside Lambda instead (see src/lambda).
 */
export class Pipeline {
  private readonly logger = new Logger('Pipeline');
  private running = false;
  private loops: Promise<void>[] = [];
  private relayTimer?: NodeJS.Timeout;
  private relaying: Promise<number> | null = null;

  constructor(
    private readonly db: Db,
    readonly bus: MessageBus,
    private readonly clock: Clock,
    private readonly deps: Omit<RunDeps, 'db' | 'clock'>,
  ) {}

  /** Publishes waiting events. Calls that overlap share one run. */
  relay(): Promise<number> {
    if (!this.relaying) {
      this.relaying = relayOutbox(this.db, this.bus, this.clock).finally(() => (this.relaying = null));
    }
    return this.relaying;
  }

  /** Publish soon, without making the caller wait (after an API write commits). */
  kick() {
    this.relay().catch((err) => this.logger.warn(`Relay failed, the sweep will retry: ${err instanceof Error ? err.message : err}`));
  }

  /** Receives one batch from a queue and handles it, messages in parallel. */
  async pump(queue: QueueName, waitSeconds = 0): Promise<PumpResult> {
    const result: PumpResult = { ok: 0, duplicate: 0, failed: 0, held: 0 };
    const messages = await this.bus.receive(queue, 10, waitSeconds);
    await Promise.all(
      messages.map(async (m) => {
        const r = await processMessage({ db: this.db, clock: this.clock, ...this.deps }, queue, m.body, m.receiveCount);
        result[r.outcome] += 1;
        if (r.outcome === 'failed') await this.bus.fail(queue, m);
        else if (r.outcome === 'held') await this.bus.fail(queue, m, { countTry: false });
        else await this.bus.ack(queue, m);
      }),
    );
    return result;
  }

  /**
   * Runs the relay and every unpaused worker until nothing is left to do now. Messages waiting
   * for a visibility timeout stay where they are; tests move the clock to let them through.
   */
  async settle(maxRounds = 50): Promise<PumpResult> {
    const total: PumpResult = { ok: 0, duplicate: 0, failed: 0, held: 0 };
    for (let round = 0; round < maxRounds; round++) {
      let work = await this.relay();
      const { paused } = await loadSettings(this.db, 0);
      for (const q of QUEUES) {
        if (paused.includes(q)) continue;
        const r = await this.pump(q);
        total.ok += r.ok;
        total.duplicate += r.duplicate;
        total.failed += r.failed;
        total.held += r.held;
        work += r.ok + r.duplicate + r.failed;
      }
      if (work === 0) return total;
    }
    throw new Error('Pipeline did not settle');
  }

  /** Background loops: one per queue, and the relay sweep for events a crash left behind. */
  start(options: { workers?: boolean; relay?: boolean; relayEveryMs?: number; idleMs?: number; waitSeconds?: number } = {}) {
    if (this.running) return;
    this.running = true;
    const idleMs = options.idleMs ?? 250;
    const waitSeconds = options.waitSeconds ?? (this.bus.kind === 'aws' ? 10 : 0);
    if (options.relay !== false) this.relayTimer = setInterval(() => this.kick(), options.relayEveryMs ?? 1000);
    if (options.workers === false) return;
    for (const q of QUEUES) {
      this.loops.push(
        (async () => {
          while (this.running) {
            try {
              const { paused } = await loadSettings(this.db, 0);
              if (paused.includes(q)) {
                await sleep(1000);
                continue;
              }
              const r = await this.pump(q, waitSeconds);
              if (r.ok + r.failed + r.duplicate === 0 && waitSeconds === 0) await sleep(idleMs);
              else if (r.ok) this.kick();
            } catch (err) {
              this.logger.error(`${q} worker loop: ${err instanceof Error ? err.message : err}`);
              await sleep(2000);
            }
          }
        })(),
      );
    }
    this.logger.log(`Workers polling ${this.bus.kind} queues: ${QUEUES.join(', ')}`);
  }

  async stop() {
    this.running = false;
    if (this.relayTimer) clearInterval(this.relayTimer);
    await Promise.all(this.loops);
    this.loops = [];
    await this.relaying?.catch(() => undefined);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
