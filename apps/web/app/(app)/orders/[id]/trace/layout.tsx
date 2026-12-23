import type { ReactNode } from 'react';

export const metadata = { title: { default: 'Trace', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
