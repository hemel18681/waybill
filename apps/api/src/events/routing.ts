import type { EventType } from './envelope';

/**
 * Which event types each SQS queue subscribes to on the SNS topic. The same lists drive the
 * in-memory bus, the LocalStack set-up script and Terraform (infra/routing.json, which a test
 * checks against this file), so local runs and AWS route exactly alike.
 */
export const QUEUES = ['payments', 'inventory', 'orders', 'notifications'] as const;
export type QueueName = (typeof QUEUES)[number];

export const ROUTING: Record<QueueName, readonly EventType[]> = {
  payments: ['order.placed', 'order.cancelled', 'order.shipped'],
  inventory: ['order.placed', 'order.cancelled', 'order.shipped'],
  orders: ['payment.authorized', 'payment.declined', 'stock.reserved', 'stock.unavailable'],
  notifications: ['order.confirmed', 'order.cancelled', 'order.shipped'],
};

/** What each worker is called on screen. */
export const QUEUE_LABELS: Record<QueueName, string> = {
  payments: 'Payments',
  inventory: 'Stock',
  orders: 'Order saga',
  notifications: 'Emails',
};

export function queuesFor(type: EventType): QueueName[] {
  return QUEUES.filter((q) => ROUTING[q].includes(type));
}

export function isQueueName(value: string): value is QueueName {
  return (QUEUES as readonly string[]).includes(value);
}
