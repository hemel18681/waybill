import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Metrics', template: '%s | Waybill' },
  description: 'How many orders came into the Waybill pipeline, how many went through, and how long they took.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
