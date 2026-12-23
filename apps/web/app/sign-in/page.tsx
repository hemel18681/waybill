'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Brand, BusyLabel, Field, PageLoader } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { ROLE_LABEL } from '@/lib/format';
import type { Me } from '@/lib/types';

/** Only same-site paths are followed after sign-in, never another origin. */
function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function SignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const [me, setMe] = useState<Me>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Me>('/auth/me')
      .then(setMe)
      .catch(() => setMe({ user: null, publicDashboard: false }));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) local.email = email.trim() ? 'Enter a valid email address' : 'Enter your email';
    if (!password) local.password = 'Enter your password';
    setFields(local);
    setError(undefined);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await api('/auth/sign-in', { body: { email, password } });
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That email and password do not match.' : (err as Error).message);
      setBusy(false);
    }
  }

  async function signOut() {
    await api('/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    setMe(await api<Me>('/auth/me'));
  }

  if (!me) return <PageLoader label="Loading sign-in" />;

  return (
    <main className="auth">
      <div className="card auth-card">
        <Brand href="/" />
        {me.user ? (
          <>
            <h1 style={{ fontSize: 22 }}>You're signed in</h1>
            <p className="muted small">
              As {me.user.name} ({me.user.email}), {ROLE_LABEL[me.user.role].toLowerCase()}.
            </p>
            <div className="actions">
              <Link href={safeNext(params.get('next'))} className="btn btn-primary">
                Go to the dashboard
              </Link>
              <button className="btn" onClick={signOut}>
                Sign out
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate className="stack" style={{ gap: 14 }}>
            <h1 style={{ fontSize: 22 }}>Sign in</h1>
            {params.get('signedOut') ? (
              <p className="notice notice-good" role="status">
                You're signed out.
              </p>
            ) : (
              <p className="muted small">Sign in to pause queues, retry dead letters and cancel or ship orders.</p>
            )}
            <div className="auth-error" aria-live="polite">
              {error && (
                <div className="notice notice-bad" role="alert">
                  {error}
                </div>
              )}
            </div>
            <Field label="Email" htmlFor="email" error={fields.email}>
              <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password" error={fields.password}>
              <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <button className="btn btn-primary" style={{ width: '100%', minHeight: 44 }} disabled={busy}>
              <BusyLabel busy={busy} idle="Sign in" working="Signing in…" />
            </button>
            <p className="small muted" style={{ textAlign: 'center' }}>
              {me.publicDashboard ? (
                <>
                  Or <Link href="/">look around the dashboard</Link> without signing in.
                </>
              ) : (
                <>
                  Just shopping? <Link href="/store">Open the test store</Link>.
                </>
              )}
            </p>
          </form>
        )}
      </div>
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
