import Link from 'next/link';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/feedback';
import { Brand } from '@/components/ui';

export const metadata = {
  title: { default: 'Test store', template: '%s | Waybill' },
  description: 'A small test store that places real orders into the Waybill pipeline with test cards, so you can follow each one on the dashboard.',
};

/** The shopper's side: a tiny store that places real orders into the pipeline with test cards. */
export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <div className="store">
        <header className="store-head">
          <Brand href="/store" />
          <nav className="actions" aria-label="Store">
            <Link href="/store/find" className="btn">
              Find my order
            </Link>
            <Link href="/store/inbox" className="btn">
              My emails
            </Link>
            <Link href="/" className="btn">
              Dashboard
            </Link>
          </nav>
        </header>
        <main id="content">{children}</main>
      </div>
    </ToastProvider>
  );
}
