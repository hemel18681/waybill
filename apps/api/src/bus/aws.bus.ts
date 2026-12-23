import { PublishBatchCommand, SNSClient } from '@aws-sdk/client-sns';
import {
  PurgeQueueCommand,
  DeleteMessageBatchCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
  StartMessageMoveTaskCommand,
} from '@aws-sdk/client-sqs';
import type { Envelope } from '../events/envelope';
import { QUEUES, QueueName } from '../events/routing';
import type { DeadLetter, MessageBus, QueueStats, ReceivedMessage } from './bus';

/** The part of an AWS SDK v3 client the bus uses, so tests can pass a fake. */
export interface Sender {
  send(command: object): Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface AwsBusOptions {
  topicArn: string;
  /** Queue names are `${prefix}${queue}` and `${prefix}${queue}-dlq`, as Terraform and the LocalStack script create them. */
  queuePrefix: string;
  sns: Sender;
  sqs: Sender;
}

export function awsClients(region: string, endpoint?: string): { sns: SNSClient; sqs: SQSClient } {
  // With an endpoint (LocalStack) the SDK still wants credentials; LocalStack accepts any.
  const shared = endpoint
    ? { region, endpoint, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test', secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test' } }
    : { region };
  return { sns: new SNSClient(shared), sqs: new SQSClient(shared) };
}

/**
 * SNS + SQS for real. Publishing sets a `type` message attribute, which the subscriptions' filter
 * policies match; subscriptions use raw delivery, so an SQS body is the envelope itself.
 */
export class AwsBus implements MessageBus {
  readonly kind = 'aws' as const;
  private readonly urls = new Map<string, string>();

  constructor(private readonly o: AwsBusOptions) {}

  async publish(events: Envelope[]): Promise<string[]> {
    const ok: string[] = [];
    for (let i = 0; i < events.length; i += 10) {
      const batch = events.slice(i, i + 10);
      const res = await this.o.sns.send(
        new PublishBatchCommand({
          TopicArn: this.o.topicArn,
          PublishBatchRequestEntries: batch.map((e) => ({
            Id: e.id,
            Message: JSON.stringify(e),
            MessageAttributes: { type: { DataType: 'String', StringValue: e.type } },
          })),
        }),
      );
      for (const s of res.Successful ?? []) if (s.Id) ok.push(s.Id);
    }
    return ok;
  }

  async receive(queue: QueueName, max: number, waitSeconds = 0): Promise<ReceivedMessage[]> {
    const res = await this.o.sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: await this.url(queue),
        MaxNumberOfMessages: Math.min(max, 10),
        WaitTimeSeconds: waitSeconds,
        MessageSystemAttributeNames: ['ApproximateReceiveCount', 'SentTimestamp'],
      }),
    );
    return (res.Messages ?? []).map(toReceived);
  }

  async ack(queue: QueueName, message: ReceivedMessage): Promise<void> {
    await this.o.sqs.send(new DeleteMessageCommand({ QueueUrl: await this.url(queue), ReceiptHandle: message.receipt }));
  }

  async fail(): Promise<void> {
    // Leave it: SQS shows it again after the visibility timeout and moves it to the DLQ after maxReceiveCount.
    // SQS can't give a held message its try back, so on AWS a long provider outage still dead-letters.
  }

  async purge(queue: QueueName): Promise<void> {
    await this.o.sqs.send(new PurgeQueueCommand({ QueueUrl: await this.url(queue) })).catch(() => undefined);
    await this.o.sqs.send(new PurgeQueueCommand({ QueueUrl: await this.url(queue, true) })).catch(() => undefined);
  }

  async stats(): Promise<QueueStats[]> {
    return Promise.all(
      QUEUES.map(async (queue) => {
        const [live, dead] = await Promise.all([this.attributes(await this.url(queue)), this.attributes(await this.url(queue, true))]);
        return {
          queue,
          visible: Number(live.ApproximateNumberOfMessages ?? 0),
          inFlight: Number(live.ApproximateNumberOfMessagesNotVisible ?? 0),
          deadLetters: Number(dead.ApproximateNumberOfMessages ?? 0),
          // SQS reports the age of the oldest message only as a CloudWatch metric, not an attribute.
          oldestAgeMs: null,
        };
      }),
    );
  }

  /**
   * SQS has no "list messages", so this receives from the DLQ with a short visibility timeout and
   * lets them go again. Good enough for an operator screen; it raises their receive count, which a
   * DLQ ignores.
   */
  async deadLetters(queue: QueueName, limit: number): Promise<DeadLetter[]> {
    const url = await this.url(queue, true);
    const seen = new Map<string, DeadLetter>();
    for (let round = 0; round < 5 && seen.size < limit; round++) {
      const res = await this.o.sqs.send(
        new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, VisibilityTimeout: 2, MessageSystemAttributeNames: ['ApproximateReceiveCount', 'SentTimestamp'] }),
      );
      const msgs = res.Messages ?? [];
      if (!msgs.length) break;
      for (const m of msgs) {
        const r = toReceived(m);
        seen.set(r.messageId, { messageId: r.messageId, body: r.body, receiveCount: r.receiveCount, sentAt: r.sentAt });
      }
    }
    return [...seen.values()].slice(0, limit);
  }

  async redrive(queue: QueueName, ids: string[]): Promise<number> {
    if (ids.length === 0) {
      // Everything: SQS moves it for us (the same as "Start DLQ redrive" in the console).
      const before = (await this.attributes(await this.url(queue, true))).ApproximateNumberOfMessages;
      await this.o.sqs.send(new StartMessageMoveTaskCommand({ SourceArn: await this.arn(queue, true), DestinationArn: await this.arn(queue) }));
      return Number(before ?? 0);
    }
    return this.takeFromDlq(queue, ids, async (m) => {
      await this.o.sqs.send(new SendMessageCommand({ QueueUrl: await this.url(queue), MessageBody: m.Body }));
    });
  }

  async discard(queue: QueueName, ids: string[]): Promise<number> {
    return this.takeFromDlq(queue, ids, async () => undefined);
  }

  /** Finds the given messages in the DLQ, runs `then` on each and deletes it. */
  private async takeFromDlq(queue: QueueName, ids: string[], then: (m: { Body: string }) => Promise<void>): Promise<number> {
    const url = await this.url(queue, true);
    const wanted = new Set(ids);
    let done = 0;
    for (let round = 0; round < 10 && wanted.size; round++) {
      const res = await this.o.sqs.send(new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, VisibilityTimeout: 5, WaitTimeSeconds: 1 }));
      const msgs = (res.Messages ?? []) as { MessageId: string; ReceiptHandle: string; Body: string }[];
      if (!msgs.length) break;
      const hits = msgs.filter((m) => wanted.has(m.MessageId));
      for (const m of hits) {
        await then(m);
        wanted.delete(m.MessageId);
        done++;
      }
      if (hits.length) {
        await this.o.sqs.send(new DeleteMessageBatchCommand({ QueueUrl: url, Entries: hits.map((m, i) => ({ Id: String(i), ReceiptHandle: m.ReceiptHandle })) }));
      }
    }
    return done;
  }

  private async attributes(url: string): Promise<Record<string, string>> {
    const res = await this.o.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible', 'QueueArn'] }),
    );
    return res.Attributes ?? {};
  }

  private async arn(queue: QueueName, dlq = false): Promise<string> {
    return (await this.attributes(await this.url(queue, dlq))).QueueArn;
  }

  private async url(queue: QueueName, dlq = false): Promise<string> {
    const name = `${this.o.queuePrefix}${queue}${dlq ? '-dlq' : ''}`;
    let url = this.urls.get(name);
    if (!url) {
      const res = await this.o.sqs.send(new GetQueueUrlCommand({ QueueName: name }));
      if (!res.QueueUrl) throw new Error(`Queue ${name} not found. Run infra/localstack/init.sh or terraform apply first.`);
      url = res.QueueUrl as string;
      this.urls.set(name, url);
    }
    return url;
  }
}

function toReceived(m: { MessageId?: string; ReceiptHandle?: string; Body?: string; Attributes?: Record<string, string> }): ReceivedMessage {
  return {
    messageId: m.MessageId ?? '',
    receipt: m.ReceiptHandle ?? '',
    body: m.Body ?? '',
    receiveCount: Number(m.Attributes?.ApproximateReceiveCount ?? 1),
    sentAt: new Date(Number(m.Attributes?.SentTimestamp ?? Date.now())),
  };
}
