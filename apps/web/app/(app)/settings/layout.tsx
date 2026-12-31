import type { ReactNode } from 'react';

// Kept out of search: personal, admin or single-record pages.
export const metadata = { title: { default: 'Settings', template: '%s | Waybill' }, robots: { index: false, follow: true } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
