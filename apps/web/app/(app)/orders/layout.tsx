import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Orders', template: '%s | Waybill' },
  description: 'Every order in the live Waybill demo and where it is in the pipeline, updated as events move through the queues.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
