'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Me, Role, User } from '@/lib/types';
import { PageLoader } from './ui';

interface Session {
  user: User | null;
  /** Operators and admins can change things; viewers and visitors of the public demo only look. */
  canEdit: boolean;
  isAdmin: boolean;
  publicDashboard: boolean;
  /** Reads who is signed in again (after sign-out or a role change). */
  refresh: () => Promise<Me>;
}

const SessionContext = createContext<Session | null>(null);
const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };

/** Loads who is looking once. Visitors see the public demo read-only, or are sent to sign in. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me>();
  const [failed, setFailed] = useState<string>();

  const refresh = useCallback(async () => {
    const m = await api<Me>('/auth/me');
    setMe(m);
    return m;
  }, []);

  useEffect(() => {
    api<Me>('/auth/me')
      .then((m) => {
        if (!m.user && !m.publicDashboard) router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
        else setMe(m);
      })
      .catch((e: Error) => setFailed(e.message));
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (failed) {
    return (
      <main className="standalone">
        <div className="card standalone-card" role="alert">
          <h1 style={{ fontSize: 22 }}>Waybill can't load right now</h1>
          <p className="muted">{failed}</p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (!me) return <PageLoader label="Opening Waybill" />;
  const role = me.user?.role;
  return (
    <SessionContext.Provider
      value={{ user: me.user, canEdit: role ? rank[role] >= rank.operator : false, isAdmin: role === 'admin', publicDashboard: me.publicDashboard, refresh }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}
