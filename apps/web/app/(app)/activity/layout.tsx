import type { ReactNode } from 'react';

export const metadata = { title: { default: 'Activity', template: '%s | Waybill' } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
