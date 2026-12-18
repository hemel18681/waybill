import Link from 'next/link';
import type { ReactNode } from 'react';
import { Brand } from '@/components/ui';

export const metadata = { title: { default: 'Test store', template: '%s | Waybill' } };

/** The shopper's side: a tiny store that places real orders into the pipeline with test cards. */
export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <div className="store">
      <header className="store-head">
        <Brand href="/store" />
        <nav className="actions" aria-label="Store">
          <Link href="/store/inbox" className="btn">
            Inbox
          </Link>
          <Link href="/" className="btn">
            Dashboard
          </Link>
        </nav>
      </header>
      {children}
    </div>
  );
}
