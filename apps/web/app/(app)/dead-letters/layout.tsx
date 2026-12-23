import type { ReactNode } from 'react';

export const metadata = { title: { default: 'Dead letters', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
