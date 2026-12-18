'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { activeNav, NAV, pageTitle } from '@/lib/nav';
import { SessionProvider, useSession } from './session';
import { Brand } from './ui';

/**
 * Desktop: a side bar on the left. Below 900px: a top bar with the page name and a
 * Menu button; the same side bar slides in as a sheet and closes when you pick a page.
 */
function Frame({ children }: { children: ReactNode }) {
  const { user, canEdit } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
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

  return (
    <div className="shell">
      <header className="topbar">
        <Brand />
        <span className="topbar-title">{pageTitle(pathname)}</span>
        <button ref={menuButton} className="menu-btn" aria-expanded={menuOpen} aria-controls="main-menu" onClick={() => setMenuOpen((o) => !o)}>
          <span className="menu-icon" aria-hidden="true" />
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </header>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
      <aside className="rail" id="main-menu" data-open={menuOpen}>
        <Brand />
        <nav aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={current?.href === n.href ? 'page' : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="rail-foot">
          {user ? (
            <>
              <span>{user.name}</span>
              <button
                className="link-btn"
                style={{ alignSelf: 'flex-start' }}
                onClick={async () => {
                  await api('/auth/sign-out', { method: 'POST' }).catch(() => undefined);
                  router.replace('/sign-in');
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="btn btn-primary">
              Sign in
            </Link>
          )}
          <Link href="/store" className="rail-store">
            Open the test store
          </Link>
        </div>
      </aside>
      <main className="main" id="content">
        {!canEdit && (
          <div className="demo-banner">
            <span>You are looking at the public demo. The dashboard is read-only; the test store takes orders.</span>
            <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="link-btn">
              Sign in to make changes
            </Link>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Frame>{children}</Frame>
    </SessionProvider>
  );
}
