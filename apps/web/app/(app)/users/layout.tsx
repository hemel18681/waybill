import type { ReactNode } from 'react';

export const metadata = { title: { default: 'People', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
