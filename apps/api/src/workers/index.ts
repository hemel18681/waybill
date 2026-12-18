import type { QueueName } from '../events/routing';
import type { Worker } from './context';
import { inventoryWorker } from './inventory.worker';
import { notificationsWorker } from './notifications.worker';
import { ordersWorker } from './orders.worker';
import { paymentsWorker } from './payments.worker';

export const WORKERS: Record<QueueName, Worker<any>> = {
  payments: paymentsWorker,
  inventory: inventoryWorker,
  orders: ordersWorker,
  notifications: notificationsWorker,
};
