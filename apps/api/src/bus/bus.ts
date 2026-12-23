import type { Envelope } from '../events/envelope';
import type { QueueName } from '../events/routing';

export interface ReceivedMessage {
  messageId: string;
  /** Pass back to ack or fail this delivery. */
  receipt: string;
  body: string;
  /** 1 on the first delivery. SQS calls it ApproximateReceiveCount. */
  receiveCount: number;
  sentAt: Date;
}

export interface QueueStats {
  queue: QueueName;
  /** Waiting to be picked up. */
  visible: number;
  /** Picked up by a worker and not yet finished (or failed and waiting for the visibility timeout). */
  inFlight: number;
  deadLetters: number;
  /** Age of the oldest waiting message, in milliseconds, or null when the queue is empty. */
  oldestAgeMs: number | null;
}

export interface DeadLetter {
  messageId: string;
  body: string;
  receiveCount: number;
  sentAt: Date;
}

/**
 * What the app needs from SNS + SQS. Two implementations: MemoryBus (one process, no accounts,
 * used by development and the tests) and AwsBus (LocalStack or a real AWS account).
 */
export interface MessageBus {
  readonly kind: 'memory' | 'aws';
  /** Publishes to the topic. Returns the ids that were accepted; the rest stay in the outbox for the next try. */
  publish(events: Envelope[]): Promise<string[]>;
  receive(queue: QueueName, max: number, waitSeconds?: number): Promise<ReceivedMessage[]>;
  /** The worker finished: delete the message. */
  ack(queue: QueueName, message: ReceivedMessage): Promise<void>;
  /** The worker failed: leave it, so the queue shows it again after the visibility timeout. */
  fail(queue: QueueName, message: ReceivedMessage, options?: { countTry?: boolean }): Promise<void>;
  stats(): Promise<QueueStats[]>;
  deadLetters(queue: QueueName, limit: number): Promise<DeadLetter[]>;
  /** Moves dead letters back to their queue with a fresh attempt count. `ids` empty means all. Returns how many moved. */
  redrive(queue: QueueName, ids: string[]): Promise<number>;
  discard(queue: QueueName, ids: string[]): Promise<number>;
  /** Deletes every waiting and dead message (Reset demo data). */
  purge(queue: QueueName): Promise<void>;
  close?(): Promise<void>;
}

export const BUS = Symbol('BUS');
