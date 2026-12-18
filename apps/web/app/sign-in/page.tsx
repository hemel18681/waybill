'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Brand, BusyLabel, Field, PageLoader } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

/** Only same-site paths are followed after sign-in, never another origin. */
function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function SignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api('/auth/sign-in', { body: { email, password } });
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That email and password do not match.' : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <Brand href="/sign-in" />
        <h1 style={{ fontSize: 22 }}>Sign in</h1>
        <p className="muted small">Sign in to pause queues, retry returned messages and cancel or ship orders.</p>
        {error && (
          <div className="notice notice-bad" role="alert">
            {error}
          </div>
        )}
        <Field label="Email" htmlFor="email">
          <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <button className="btn btn-primary" style={{ width: '100%', minHeight: 44 }} disabled={busy}>
          <BusyLabel busy={busy} idle="Sign in" working="Signing in…" />
        </button>
      </form>
    </main>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<PageLoader label="Loading sign-in" />}>
      <SignIn />
    </Suspense>
  );
}
