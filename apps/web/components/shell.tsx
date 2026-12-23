'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { ROLE_LABEL } from '@/lib/format';
import { activeNav, NAV_GROUPS, pageTitle } from '@/lib/nav';
import { ConfirmProvider, ToastProvider, useToast } from './feedback';
import { SessionProvider, useSession } from './session';
import { Brand } from './ui';

/** Lets a page put its own words in the phone top bar ("Order #66"). */
const TitleContext = createContext<(n: number | undefined) => void>(() => undefined);
export function useOrderNumberTitle(n: number | undefined) {
  const set = useContext(TitleContext);
  useEffect(() => {
    set(n);
    return () => set(undefined);
  }, [n, set]);
}

/**
 * Desktop: a side bar on the left. Below 900px: a top bar with the page name and a
 * Menu button; the same side bar slides in as a sheet and closes when you pick a page.
 */
function Frame({ children }: { children: ReactNode }) {
  const { user, canEdit, publicDashboard, refresh } = useSession();
  const toast = useToast();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [orderNumber, setOrderNumber] = useState<number>();
  const menuButton = useRef<HTMLButtonElement>(null);
  const current = activeNav(pathname);

  useEffect(() => setMenuOpen(false), [pathname]);

  // Escape closes the menu and puts focus back on its button; the page behind stays still while it is open.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
    };
  }, [menuOpen]);

  async function signOut() {
    await api('/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    if (publicDashboard) {
      // The dashboard stays open to look at: go to the overview and say what changed.
      await refresh().catch(() => undefined);
      router.replace('/');
      toast('Signed out. You can still look around; sign in again to make changes.', 'info');
    } else {
      router.replace('/sign-in?signedOut=1');
    }
  }

  return (
    <TitleContext.Provider value={setOrderNumber}>
      <div className="shell">
        <a href="#content" className="skip-link">
          Skip to the page
        </a>
        <header className="topbar">
          <Brand />
          <span className="topbar-title">{pageTitle(pathname, orderNumber)}</span>
          <button ref={menuButton} className="menu-btn" aria-expanded={menuOpen} aria-controls="main-menu" onClick={() => setMenuOpen((o) => !o)}>
            <span className="menu-icon" aria-hidden="true" />
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </header>
        {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
        <aside className="rail" id="main-menu" data-open={menuOpen}>
          <Brand />
          <Link href="/store" className="rail-store">
            Open the test store
          </Link>
          <nav aria-label="Main">
            {NAV_GROUPS.map((g) => {
              const items = g.items.filter((n) => !n.role || user?.role === n.role);
              if (!items.length) return null;
              return (
                <div key={g.label} className="nav-group">
                  <span className="nav-group-label">{g.label}</span>
                  {items.map((n) => (
                    <Link key={n.href} href={n.href} aria-current={current?.href === n.href ? 'page' : undefined}>
                      {n.label}
                    </Link>
                  ))}
                </div>
              );
            })}
          </nav>
          <div className="rail-foot">
            {user ? (
              <>
                <span>
                  {user.name}
                  <span className="rail-role">{ROLE_LABEL[user.role]}</span>
                </span>
                <button className="rail-signout" onClick={signOut}>
                  Sign out
                </button>
              </>
            ) : (
              <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="btn btn-primary">
                Sign in
              </Link>
            )}
          </div>
        </aside>
        <main className="main" id="content">
          {!user && (
            <div className="demo-banner">
              <span>You are looking at the public demo. The dashboard is read-only; the test store takes orders.</span>
              <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="link-btn">
                Sign in to make changes
              </Link>
            </div>
          )}
          {user && !canEdit && <div className="demo-banner">You are signed in as a viewer, so you can look at everything but not change it.</div>}
          {children}
        </main>
      </div>
    </TitleContext.Provider>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <SessionProvider>
          <Frame>{children}</Frame>
        </SessionProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
