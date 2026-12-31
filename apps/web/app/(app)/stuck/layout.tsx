import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Stuck orders', template: '%s | Waybill' },
  description: 'Orders still in progress after a few minutes in the Waybill pipeline, and the automatic cancel that clears them.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
