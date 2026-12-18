import { randomUUID } from 'node:crypto';
import { z } from 'zod';

/** Every event type in the system. Add one here first; the routing and the event log follow. */
export const EVENT_TYPES = [
  'order.placed',
  'order.confirmed',
  'order.cancelled',
  'order.shipped',
  'payment.authorized',
  'payment.declined',
  'payment.refunded',
  'payment.captured',
  'stock.reserved',
  'stock.unavailable',
  'stock.released',
  'stock.committed',
  'email.sent',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/**
 * The envelope every message carries, whatever bus moves it. `correlationId` ties every event of
 * one order together; `causationId` names the event that caused this one, so a timeline can
 * show which message led to which.
 */
export interface Envelope<T = Record<string, unknown>> {
  id: string;
  type: EventType;
  version: 1;
  orderId: string;
  producer: string;
  correlationId: string;
  causationId: string | null;
  occurredAt: string;
  data: T;
}

export const envelopeSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(EVENT_TYPES),
  version: z.literal(1),
  orderId: z.string().uuid(),
  producer: z.string().min(1).max(40),
  correlationId: z.string().min(1).max(80),
  causationId: z.string().uuid().nullable(),
  occurredAt: z.string().datetime(),
  data: z.record(z.unknown()),
});

/** Parses a message body. Throws on anything that is not a valid envelope, so it ends up in the dead-letter queue, not half-handled. */
export function parseEnvelope(body: string): Envelope {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error('Message body is not JSON');
  }
  const parsed = envelopeSchema.safeParse(json);
  if (!parsed.success) throw new Error(`Not a valid event: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return parsed.data as Envelope;
}

export function newEnvelope(input: {
  type: EventType;
  orderId: string;
  producer: string;
  data: Record<string, unknown>;
  occurredAt: Date;
  causedBy?: Envelope | null;
}): Envelope {
  return {
    id: randomUUID(),
    type: input.type,
    version: 1,
    orderId: input.orderId,
    producer: input.producer,
    correlationId: input.causedBy?.correlationId ?? input.orderId,
    causationId: input.causedBy?.id ?? null,
    occurredAt: input.occurredAt.toISOString(),
    data: input.data,
  };
}
