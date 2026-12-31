import type { ReactNode } from 'react';

export const metadata = {
  title: 'Event log',
  description: 'The Waybill event log: every event, newest first, never edited. The record of what happened to each order.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
