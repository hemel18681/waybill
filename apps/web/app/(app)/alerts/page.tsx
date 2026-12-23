'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, Field, Loading, Toggle } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError } from '@/lib/api';
import { ago, dayTime, duration } from '@/lib/format';
import type { AlertRow, AlertRules, SettingsView } from '@/lib/types';

const RULES: { key: keyof AlertRules; label: string; unit: 'threshold' | 'minutes' | 'seconds'; words: (n: number) => string }[] = [
  { key: 'deadLetters', label: 'Dead letters waiting', unit: 'threshold', words: (n) => `When ${n} or more messages are in the dead letters` },
  { key: 'stuck', label: 'Orders stuck in progress', unit: 'minutes', words: (n) => `When an order is still in progress after ${n} minutes` },
  { key: 'providerDown', label: 'Payment provider switched off', unit: 'minutes', words: (n) => `When the test provider has been off for ${n} minutes` },
  { key: 'slowConfirm', label: 'Orders slow to confirm', unit: 'seconds', words: (n) => `When the slowest 5% take more than ${n} seconds` },
];

/** Rules that watch the pipeline, the alerts they opened, and where they are sent. */
export default function AlertsPage() {
  const { isAdmin, canEdit } = useSession();
  const toast = useToast();
  const alerts = useData<{ alerts: AlertRow[] }>('/ops/alerts', { pollMs: 5000 });
  const settings = useData<SettingsView>('/ops/settings');
  const [rules, setRules] = useState<AlertRules>();
  const [webhook, setWebhook] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (settings.data && !rules) {
      setRules(settings.data.settings.alertRules);
      setWebhook(settings.data.settings.alertWebhook ?? '');
    }
  }, [settings.data, rules]);

  async function save() {
    setSaving(true);
    setFields({});
    try {
      await api('/ops/settings', { method: 'PUT', body: { alertRules: rules, alertWebhook: webhook } });
      toast('Alert rules saved.');
      settings.reload();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setFields(e.fields);
      else toast((e as Error).message, 'bad');
    } finally {
      setSaving(false);
    }
  }

  async function checkNow() {
    setChecking(true);
    try {
      await api('/ops/alerts/check', { body: {} });
      toast('Checked every rule just now.', 'info');
      alerts.reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setChecking(false);
    }
  }

  const open = alerts.data?.alerts.filter((a) => !a.closedAt) ?? [];
  const closed = alerts.data?.alerts.filter((a) => a.closedAt) ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Alerts</h1>
          <p>Waybill checks these rules every few seconds. An alert opens when a rule breaks and closes by itself when things recover.</p>
        </div>
        {canEdit && (
          <button className="btn" disabled={checking} onClick={checkNow}>
            <BusyLabel busy={checking} idle="Check now" working="Checking…" />
          </button>
        )}
      </div>
      <div className="grid-2 alerts-grid">
        <section className="card">
          <h2>Open now</h2>
          {alerts.error && !alerts.data && <ErrorNote message={alerts.error} onRetry={alerts.reload} />}
          {!alerts.data && !alerts.error && <Loading what="alerts" />}
          {alerts.data && open.length === 0 && <Empty title="All clear">No rule is breaking right now.</Empty>}
          {open.map((a) => (
            <article key={a.id} className="alert-row open">
              <strong>{a.title}</strong>
              <p>{a.message}.</p>
              <p className="small muted">
                Open since {ago(a.openedAt)}. {a.delivery}.{' '}
                {a.rule === 'deadLetters' && <Link href="/dead-letters">Open dead letters</Link>}
                {a.rule === 'stuck' && <Link href="/stuck">Open stuck orders</Link>}
                {a.rule === 'providerDown' && <Link href="/queues">Open queues</Link>}
              </p>
            </article>
          ))}
          <h2 style={{ marginTop: 20 }}>Earlier</h2>
          {alerts.data && closed.length === 0 && <p className="muted small">No alerts have closed yet.</p>}
          {closed.slice(0, 20).map((a) => (
            <article key={a.id} className="alert-row">
              <strong>{a.title}</strong>
              <p className="small">{a.message}.</p>
              <p className="small muted">
                {dayTime(a.openedAt)}, lasted {duration(new Date(a.closedAt!).getTime() - new Date(a.openedAt).getTime())}.
              </p>
            </article>
          ))}
        </section>
        <section className="card stack" style={{ gap: 14 }}>
          <h2>Rules</h2>
          {!rules && <Loading what="rules" />}
          {rules &&
            RULES.map((r) => {
              const rule = rules[r.key] as { on: boolean } & Record<string, number | boolean>;
              const n = rule[r.unit] as number;
              return (
                <div key={r.key} className="rule">
                  <Toggle checked={rule.on} disabled={!isAdmin} label={<strong>{r.label}</strong>} onChange={(on) => setRules({ ...rules, [r.key]: { ...rule, on } })} />
                  <div className="rule-line">
                    <span className="small muted">{r.words(n)}</span>
                    {isAdmin && (
                      <input
                        aria-label={`${r.label}: ${r.unit === 'threshold' ? 'how many' : r.unit}`}
                        className="input-small"
                        inputMode="numeric"
                        value={String(n)}
                        onChange={(e) => setRules({ ...rules, [r.key]: { ...rule, [r.unit]: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } })}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          {rules && (
            <Field label="Send alerts to a webhook" htmlFor="webhook" hint="A Slack or Discord incoming webhook, or any https address. Leave empty to keep alerts on this page only." error={fields.alertWebhook}>
              <input id="webhook" type="url" disabled={!isAdmin} placeholder="https://hooks.slack.com/services/…" value={webhook} onChange={(e) => setWebhook(e.target.value)} />
            </Field>
          )}
          {isAdmin ? (
            <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={saving || !rules} onClick={save}>
              <BusyLabel busy={saving} idle="Save rules" working="Saving…" />
            </button>
          ) : (
            <p className="muted small">Only an admin can change the rules.</p>
          )}
        </section>
      </div>
    </>
  );
}
