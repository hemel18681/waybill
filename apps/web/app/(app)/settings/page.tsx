'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, ErrorNote, Field, Loading, Toggle } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError } from '@/lib/api';
import type { AppSettings, SettingsView } from '@/lib/types';

type Num = 'visibilityTimeoutSeconds' | 'maxReceives' | 'slowPaymentMs' | 'stuckAfterMinutes' | 'autoCancelMinutes' | 'burstSize' | 'storeHourlyCap';

/** Your password, then (for admins) the queue, order, store and demo settings. */
export default function SettingsPage() {
  const { user, isAdmin } = useSession();
  const { data, error, reload } = useData<SettingsView>('/ops/settings');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>{isAdmin ? 'How the queues retry, when orders count as stuck, the test store, and the demo data.' : 'Your password. Only an admin can change the rest.'}</p>
        </div>
      </div>
      <div className="settings-grid">
        <div className="stack">
          {user ? (
            <PasswordCard />
          ) : (
            <div className="card">
              <p className="muted">Sign in to change your password.</p>
            </div>
          )}
          {data && isAdmin && <ResetCard />}
        </div>
        <div>
          {error && !data && <ErrorNote message={error} onRetry={reload} />}
          {!data && !error && <Loading what="settings" />}
          {data && <AppSettingsForm view={data} editable={isAdmin} onSaved={reload} />}
        </div>
      </div>
    </>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!current) local.current = 'Enter your current password';
    if (next.length < 10) local.next = 'Use at least 10 characters';
    setFields(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await api('/auth/password', { body: { current, next } });
      setCurrent('');
      setNext('');
      toast('Password changed. Your other sessions were signed out.');
    } catch (err) {
      setFields(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { _: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={save} noValidate>
      <h2>Your password</h2>
      <Field label="Current password" htmlFor="cur" error={fields.current}>
        <input id="cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <Field label="New password" htmlFor="new" hint="At least 10 characters." error={fields.next}>
        <input id="new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      {fields._ && <ErrorNote message={fields._} />}
      <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}>
        <BusyLabel busy={busy} idle="Change password" working="Saving…" />
      </button>
    </form>
  );
}

function AppSettingsForm({ view, editable, onSaved }: { view: SettingsView; editable: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<AppSettings>(view.settings);
  const [text, setText] = useState<Record<Num, string>>(() => toText(view.settings));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setS(view.settings);
    setText(toText(view.settings));
  }, [view.settings]);

  const num = (k: Num, label: string, hint: string, unit: string, disabled = false) => (
    <Field label={label} htmlFor={k} hint={hint} error={fields[k]}>
      <span className="input-unit">
        <input id={k} inputMode="numeric" disabled={!editable || disabled} value={text[k]} onChange={(e) => setText({ ...text, [k]: e.target.value })} />
        <span>{unit}</span>
      </span>
    </Field>
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    const patch: Partial<AppSettings> = { holdWhileProviderDown: s.holdWhileProviderDown, publicDashboard: s.publicDashboard };
    for (const k of Object.keys(text) as Num[]) {
      if (!view.canTuneQueues && (k === 'visibilityTimeoutSeconds' || k === 'maxReceives')) continue;
      if (!/^\d+$/.test(text[k].trim())) local[k] = 'Enter a whole number';
      else (patch as Record<string, number>)[k] = Number(text[k]);
    }
    setFields(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await api('/ops/settings', { method: 'PUT', body: patch });
      toast('Settings saved. They apply to the next message each worker picks up.');
      onSaved();
    } catch (err) {
      setFields(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { _: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack settings-form" style={{ gap: 18 }} onSubmit={save} noValidate>
      <section className="stack" style={{ gap: 12 }}>
        <h2>Retries</h2>
        {!view.canTuneQueues && <p className="muted small">On AWS these two live in Terraform (infra/), next to the queues.</p>}
        <div className="field-row">
          {num('visibilityTimeoutSeconds', 'Wait before a retry', 'How long a failed message waits before its next try.', 'seconds', !view.canTuneQueues)}
          {num('maxReceives', 'Tries before dead letters', 'After this many failed tries a message moves to the dead letters.', 'tries', !view.canTuneQueues)}
        </div>
        <Toggle
          checked={s.holdWhileProviderDown}
          disabled={!editable}
          onChange={(v) => setS({ ...s, holdWhileProviderDown: v })}
          label="While the test payment provider is off, payments wait without using up tries"
        />
      </section>
      <section className="stack" style={{ gap: 12 }}>
        <h2>Orders</h2>
        <div className="field-row">
          {num('stuckAfterMinutes', 'Stuck after', 'An order still in progress after this shows on Stuck orders.', 'minutes')}
          {num('autoCancelMinutes', 'Auto-cancel after', 'Waybill cancels it after this, refunding anything paid. 0 turns it off.', 'minutes')}
        </div>
      </section>
      <section className="stack" style={{ gap: 12 }}>
        <h2>Test store</h2>
        <div className="field-row">
          {num('slowPaymentMs', 'Slow card delay', 'How long the slow test card takes to answer.', 'ms')}
          {num('burstSize', 'Burst size', 'Orders sent by the store’s burst button.', 'orders')}
          {num('storeHourlyCap', 'Store orders per hour', 'A cap so a public demo can’t be flooded.', 'orders')}
        </div>
        <Toggle checked={s.publicDashboard} disabled={!editable} onChange={(v) => setS({ ...s, publicDashboard: v })} label="Anyone can look at the dashboard without signing in (read-only)" />
      </section>
      {fields._ && <ErrorNote message={fields._} />}
      {editable ? (
        <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}>
          <BusyLabel busy={busy} idle="Save settings" working="Saving…" />
        </button>
      ) : (
        <p className="muted small">Only an admin can change these.</p>
      )}
      <p className="muted small">
        Alert rules and the alert webhook are on the <Link href="/alerts">Alerts</Link> page.
      </p>
    </form>
  );
}

function ResetCard() {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function reset() {
    const ok = await confirm({
      title: 'Reset the demo data?',
      body: 'Every order, event, email, alert and queued message is deleted, and products go back to their restock level. People, settings and the activity log stay. This can’t be undone.',
      confirm: 'Reset demo data',
      danger: true,
      typeToConfirm: 'RESET',
    });
    if (ok === null) return;
    setBusy(true);
    try {
      await api('/ops/reset', { body: { confirm: 'RESET' } });
      toast('Demo data reset. The dashboard is empty and the shelves are full.');
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card danger-zone stack" style={{ gap: 10 }}>
      <h2>Reset demo data</h2>
      <p className="small">Start a demo from a clean board. Orders, events, emails, alerts and queues are cleared; people and settings stay.</p>
      <button className="btn btn-danger" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={reset}>
        <BusyLabel busy={busy} idle="Reset demo data" working="Resetting…" />
      </button>
    </section>
  );
}

function toText(s: AppSettings): Record<Num, string> {
  return {
    visibilityTimeoutSeconds: String(s.visibilityTimeoutSeconds),
    maxReceives: String(s.maxReceives),
    slowPaymentMs: String(s.slowPaymentMs),
    stuckAfterMinutes: String(s.stuckAfterMinutes),
    autoCancelMinutes: String(s.autoCancelMinutes),
    burstSize: String(s.burstSize),
    storeHourlyCap: String(s.storeHourlyCap),
  };
}
