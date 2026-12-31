import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'How it works', template: '%s | Waybill' },
  description: 'How Waybill moves an order from API Gateway through SNS topics and SQS queues to Lambda workers, with retries, dead letters and a transactional outbox.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
