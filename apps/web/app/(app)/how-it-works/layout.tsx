import type { ReactNode } from 'react';

export const metadata = { title: { default: 'How it works', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
