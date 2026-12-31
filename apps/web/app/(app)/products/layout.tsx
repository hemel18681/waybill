import type { ReactNode } from 'react';

export const metadata = {
  title: { default: 'Products', template: '%s | Waybill' },
  description: 'Stock on the shelf, stock set aside for orders in progress, and what is left to sell in the Waybill demo store.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
