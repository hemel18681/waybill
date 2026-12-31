import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Outbox', template: '%s | Waybill' },
  description: 'The transactional outbox in Waybill: an event is saved in the same transaction as its order, then relayed to SNS, so nothing is lost if the app crashes.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
