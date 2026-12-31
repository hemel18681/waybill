import type { ReactNode } from 'react';

export const metadata = {
  title: 'Queues',
  description: 'Each Waybill worker reads its own SQS queue; a message that keeps failing moves to that queue’s dead letters, where it can be retried or discarded.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
