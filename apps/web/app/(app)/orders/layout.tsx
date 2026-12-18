import type { ReactNode } from 'react';

export const metadata = { title: { default: 'Orders', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
