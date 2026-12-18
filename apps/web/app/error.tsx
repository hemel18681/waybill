'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { BrandMark } from '@/components/ui';

/** Any page that crashes while drawing lands here. The rest of the app keeps working. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="standalone">
      <div className="card standalone-card" role="alert">
        <BrandMark className="page-loader-mark" />
        <h1 style={{ fontSize: 22 }}>This page stopped working</h1>
        <p className="muted">
          Something broke while drawing it. Your orders are safe: they live in the database and the queues, not in this page.
          {error.digest && <> Reference: {error.digest}.</>}
        </p>
        <div className="actions">
          <button className="btn btn-primary" onClick={reset}>
            Try again
          </button>
          <Link href="/" className="btn">
            Go to the overview
          </Link>
        </div>
      </div>
    </main>
  );
}
