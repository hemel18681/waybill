import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Dead letters', template: '%s | Waybill' },
  description: 'Messages that failed every try in the Waybill pipeline. Fix the cause, then retry them, or discard what should never run.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
