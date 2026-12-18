'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Me, User } from '@/lib/types';

interface Session {
  user: User | null;
  /** True when someone can make changes; false for visitors of the public demo. */
  canEdit: boolean;
  publicDashboard: boolean;
}

const SessionContext = createContext<Session | null>(null);

/** Loads who is looking once. Visitors see the public demo read-only, or are sent to sign in. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me>();
  const [failed, setFailed] = useState<string>();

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
      <div style={{ padding: 40 }}>
        <div className="notice notice-bad" role="alert">
          {failed}{' '}
          <button className="link-btn" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!me) {
    return (
      <p className="muted" role="status" style={{ padding: 40 }}>
        Opening Waybill…
      </p>
    );
  }
  return <SessionContext.Provider value={{ user: me.user, canEdit: me.user !== null, publicDashboard: me.publicDashboard }}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside SessionProvider');
  return s;
}
