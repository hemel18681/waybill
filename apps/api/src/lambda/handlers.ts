/**
 * The AWS Lambda entry points. Each worker Lambda is triggered by its SQS queue with
 * ReportBatchItemFailures on, so it returns only the messages that failed and SQS deletes the rest.
 * The work itself is the same processMessage the local poller calls.
 *
 * Environment: DATABASE_URL, SNS_TOPIC_ARN, AWS_REGION (set by Lambda), AWS_ENDPOINT_URL for
 * LocalStack, SLOW_PAYMENT_MS. The API runs the migrations; Lambdas never change the schema.
 */
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { AwsBus, awsClients } from '../bus/aws.bus';
import type { MessageBus } from '../bus/bus';
import { systemClock } from '../common/clock';
import { loadConfig } from '../config';
import { createDb, Db } from '../db/db';
import type { QueueName } from '../events/routing';
import { relayOutbox } from '../pipeline/relay';
import { processMessage } from '../workers/run';

let shared: { db: Db; bus: MessageBus; slowPaymentMs: number } | null = null;

/** Built once per Lambda container and reused by every invocation it serves. */
function deps(env: Record<string, string | undefined> = process.env) {
  if (!shared) {
    const config = loadConfig({ ...env, BUS: 'aws', RUN_WORKERS: 'false', RUN_RELAY: 'false' });
    const { sns, sqs } = awsClients(config.bus.region, config.bus.endpoint);
    shared = {
      db: createDb(config.databaseUrl, config.pgliteDir),
      bus: new AwsBus({ topicArn: config.bus.topicArn, queuePrefix: config.bus.queuePrefix, sns, sqs }),
      slowPaymentMs: config.slowPaymentMs,
    };
  }
  return shared;
}

/** For tests: use these instead of building from the environment. */
export function useDeps(d: { db: Db; bus: MessageBus; slowPaymentMs?: number } | null) {
  shared = d ? { slowPaymentMs: 0, ...d } : null;
}

export function sqsHandler(queue: QueueName) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const { db, bus, slowPaymentMs } = deps();
    const failures: { itemIdentifier: string }[] = [];
    // One at a time: the batch is small (10) and order within a batch is easier to read in the logs.
    for (const record of event.Records) {
      const attempt = Number(record.attributes.ApproximateReceiveCount ?? '1');
      const result = await processMessage({ db, clock: systemClock, slowPaymentMs }, queue, record.body, attempt);
      if (result.outcome === 'failed' || result.outcome === 'held') {
        console.warn(JSON.stringify({ level: 'warn', queue, messageId: record.messageId, attempt, error: result.error }));
        failures.push({ itemIdentifier: record.messageId });
      }
    }
    // Publish what this batch wrote straight away instead of waiting for the scheduled sweep.
    await relayOutbox(db, bus, systemClock).catch((err) => console.warn(JSON.stringify({ level: 'warn', msg: 'relay after batch failed', error: String(err) })));
    return { batchItemFailures: failures };
  };
}

export const payments = sqsHandler('payments');
export const inventory = sqsHandler('inventory');
export const orders = sqsHandler('orders');
export const notifications = sqsHandler('notifications');

/** Runs every minute on an EventBridge schedule and publishes anything a crash left in the outbox. */
export async function relay(): Promise<{ published: number }> {
  const { db, bus } = deps();
  let published = 0;
  for (let i = 0; i < 10; i++) {
    const n = await relayOutbox(db, bus, systemClock);
    published += n;
    if (n === 0) break;
  }
  return { published };
}
