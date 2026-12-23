'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { EVENT_LABEL, eventTone, STATUS_LABEL, statusTone } from '@/lib/format';
import type { OrderStatus } from '@/lib/types';

/** The logo mark on its own: a parcel tag with its eyelet and three address lines. Same drawing as app/icon.svg. */
export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 30 30" aria-hidden="true">
      <path d="M3 8 L9 3 H27 V27 H9 L3 22 Z" fill="#F2A900" />
      <circle cx="9.5" cy="15" r="2.6" fill="#15202B" />
      <path d="M14 11 H23 M14 15 H23 M14 19 H20" stroke="#15202B" strokeWidth="2" />
    </svg>
  );
}

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="brand">
      <BrandMark />
      <span>{href.startsWith('/store') ? 'Waybill test store' : 'Waybill'}</span>
    </Link>
  );
}

/** A small turning ring. In buttons it sits before the label; with reduced motion it stays still. */
export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** Full-page loader: the logo with a moving line under it, used while a route loads. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <BrandMark className="page-loader-mark" />
      <span className="page-loader-bar" aria-hidden="true" />
      <span className="muted small">{label}…</span>
    </div>
  );
}

export function StatusPill({ status }: { status: OrderStatus }) {
  if (!STATUS_LABEL[status]) return null;
  return <span className={`pill ${statusTone(status)}`}>{STATUS_LABEL[status]}</span>;
}

export function EventName({ type }: { type: string }) {
  return (
    <span className={`event-name ${eventTone(type)}`} title={type}>
      {EVENT_LABEL[type] ?? type}
    </span>
  );
}

export function Kpi({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'bad' | 'ok' }) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {note && <div className="kpi-note">{note}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {/* An empty parcel tag, drawn in lines, so an empty list reads as "nothing in the queue" rather than an error. */}
      <svg className="empty-mark" viewBox="0 0 30 30" aria-hidden="true">
        <path d="M3 8 L9 3 H27 V27 H9 L3 22 Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx="9.5" cy="15" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
      <h3>{title}</h3>
      {children && <p className="muted small">{children}</p>}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <p className="loading muted" role="status">
      <Spinner /> Loading {what}…
    </p>
  );
}

/** Button label that shows a spinner while the action runs. */
export function BusyLabel({ busy, idle, working }: { busy: boolean; idle: ReactNode; working: string }) {
  return busy ? (
    <>
      <Spinner size={14} /> {working}
    </>
  ) : (
    <>{idle}</>
  );
}

/** Shown when an order or page is not there, inside the app frame. */
export function NotThere({ title, children, href, action }: { title: string; children?: ReactNode; href: string; action: string }) {
  return (
    <div className="card not-there">
      <Empty title={title}>{children}</Empty>
      <Link href={href} className="btn btn-primary">
        {action}
      </Link>
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice notice-bad" role="alert">
      {message}{' '}
      {onRetry && (
        <button className="link-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** A small dot that pulses while the page is refreshing itself. Respects reduced motion in CSS. */
export function LiveDot({ updatedAt, label = 'Live, updates every 2 seconds' }: { updatedAt?: number; label?: string }) {
  const secs = updatedAt === undefined ? null : Math.max(0, Math.round((Date.now() - updatedAt) / 1000));
  return (
    <span className="live" title={label}>
      <i aria-hidden="true" />
      {secs === null ? 'Live' : `Live, ${secs} s ago`}
    </span>
  );
}

export function Field({ label, hint, error, htmlFor, children }: { label: string; hint?: ReactNode; error?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** "21 to 40 of 66 orders" with Newer and Older buttons. Pages are counted from 0. */
export function Pager({ page, pageSize, total, shown, noun, onPage }: { page: number; pageSize: number; total: number; shown: number; noun: [string, string]; onPage: (p: number) => void }) {
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = page * pageSize + shown;
  const last = Math.max(0, Math.ceil(total / pageSize) - 1);
  return (
    <div className="table-foot">
      <span>
        {total <= pageSize ? `${total} ${total === 1 ? noun[0] : noun[1]}` : `${from} to ${to} of ${total} ${noun[1]}`}
      </span>
      {total > pageSize && (
        <span className="actions">
          <button className="btn" disabled={page === 0} onClick={() => onPage(page - 1)}>
            Newer
          </button>
          <span className="small muted num">
            Page {page + 1} of {last + 1}
          </span>
          <button className="btn" disabled={page >= last} onClick={() => onPage(page + 1)}>
            Older
          </button>
        </span>
      )}
    </div>
  );
}

/** A small yes/no switch with its label, for settings and alert rules. */
export function Toggle({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; id?: string }) {
  return (
    <button type="button" id={id} role="switch" aria-checked={checked} className="toggle" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-knob" />
      </span>
      <span>{label}</span>
    </button>
  );
}
