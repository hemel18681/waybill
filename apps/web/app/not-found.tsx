import Link from 'next/link';
import { Brand } from '@/components/ui';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="standalone">
      <div className="card standalone-card">
        <Brand />
        <span className="standalone-code">404</span>
        <h1 style={{ fontSize: 22 }}>This page isn't here</h1>
        <p className="muted">The address may be mistyped, or the page was moved. Orders have their own links from the Orders list.</p>
        <div className="actions">
          <Link href="/" className="btn btn-primary">
            Go to the overview
          </Link>
          <Link href="/store" className="btn">
            Open the test store
          </Link>
        </div>
      </div>
    </main>
  );
}
