'use client';

import { useState } from 'react';
import { Modal, useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, Field, Loading, NotThere } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError } from '@/lib/api';
import { ago, ROLE_ABOUT, ROLE_LABEL } from '@/lib/format';
import type { Person, Role } from '@/lib/types';

const ROLES: Role[] = ['viewer', 'operator', 'admin'];

/** Admins add people, set what each one may do, reset a password, or turn access off. */
export default function UsersPage() {
  const { isAdmin, user } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, reload } = useData<{ users: Person[] }>(isAdmin ? '/ops/users' : null);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<Person | null>(null);

  if (!isAdmin)
    return (
      <NotThere title="Only admins manage people" href="/" action="Go to the overview">
        Ask an admin if you need a different role.
      </NotThere>
    );

  async function patch(p: Person, body: object, done: string) {
    try {
      await api(`/ops/users/${p.id}`, { method: 'PATCH', body });
      toast(done);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  async function toggleAccess(p: Person) {
    if (!p.disabled) {
      const ok = await confirm({ title: `Turn off access for ${p.name}?`, body: "They are signed out at once and can't sign in again until you turn it back on. Their activity stays in the log.", confirm: 'Turn off access', danger: true });
      if (ok === null) return;
    }
    await patch(p, { disabled: !p.disabled }, p.disabled ? `${p.name} can sign in again.` : `${p.name} is signed out and can't sign in.`);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>People</h1>
          <p>Who can sign in, and what each one may do. A role change signs the person out, so it takes effect at once.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setAdding(true)}>
          Add a person
        </button>
      </div>
      <dl className="role-key">
        {ROLES.map((r) => (
          <div key={r}>
            <dt>{ROLE_LABEL[r]}</dt>
            <dd>{ROLE_ABOUT[r]}</dd>
          </div>
        ))}
      </dl>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="people" />}
      {data && data.users.length === 0 && <Empty title="Nobody yet" />}
      {data && data.users.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Last seen</th>
                <th className="right">Access</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((p) => (
                <tr key={p.id} className={p.disabled ? 'row-off' : undefined}>
                  <td className="primary">
                    {p.name}
                    {p.id === user?.id ? ' (you)' : ''}
                    <span className="cell-sub">{p.email}</span>
                  </td>
                  <td data-label="Role">
                    <label className="sr-only" htmlFor={`role-${p.id}`}>
                      Role for {p.name}
                    </label>
                    <select id={`role-${p.id}`} value={p.role} disabled={p.id === user?.id || p.disabled} onChange={(e) => patch(p, { role: e.target.value }, `${p.name} is now ${ROLE_LABEL[e.target.value].toLowerCase()}.`)}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Last seen">{p.disabled ? 'Access off' : p.lastSeenAt ? ago(p.lastSeenAt) : 'Never signed in'}</td>
                  <td data-label="Access" className="right">
                    {p.id !== user?.id && (
                      <span className="actions">
                        <button className="btn" onClick={() => setResetting(p)}>
                          New password
                        </button>
                        <button className={p.disabled ? 'btn' : 'btn btn-danger-quiet'} onClick={() => toggleAccess(p)}>
                          {p.disabled ? 'Turn access on' : 'Turn access off'}
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <PersonForm
          onClose={(p) => {
            setAdding(false);
            if (p) {
              toast(`${p.name} added as ${ROLE_LABEL[p.role].toLowerCase()}. Share the password with them yourself.`);
              reload();
            }
          }}
        />
      )}
      {resetting && (
        <PasswordForm
          person={resetting}
          onClose={(done) => {
            setResetting(null);
            if (done) toast(`New password set for ${resetting.name}. They were signed out everywhere.`);
          }}
        />
      )}
    </>
  );
}

function PersonForm({ onClose }: { onClose: (p: Person | null) => void }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'operator' as Role, password: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!form.name.trim()) local.name = 'Enter their name';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) local.email = 'Enter a valid email address';
    if (form.password.length < 10) local.password = 'Use at least 10 characters';
    setFields(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      onClose(await api<Person>('/ops/users', { body: form }));
    } catch (err) {
      setFields(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { _: (err as Error).message });
      setBusy(false);
    }
  }

  return (
    <Modal title="Add a person" onClose={() => onClose(null)}>
      <form onSubmit={save} noValidate className="stack" style={{ gap: 12 }}>
        <Field label="Name" htmlFor="p-name" error={fields.name}>
          <input id="p-name" value={form.name} onChange={set('name')} autoComplete="off" />
        </Field>
        <Field label="Email" htmlFor="p-email" error={fields.email}>
          <input id="p-email" type="email" value={form.email} onChange={set('email')} autoComplete="off" />
        </Field>
        <Field label="Role" htmlFor="p-role" hint={ROLE_ABOUT[form.role]}>
          <select id="p-role" value={form.role} onChange={set('role')}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="First password" htmlFor="p-pass" hint="At least 10 characters. They can change it in Settings." error={fields.password}>
          <input id="p-pass" type="password" value={form.password} onChange={set('password')} autoComplete="new-password" />
        </Field>
        {fields._ && <ErrorNote message={fields._} />}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onClose(null)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            <BusyLabel busy={busy} idle="Add" working="Adding…" />
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordForm({ person, onClose }: { person: Person; onClose: (done: boolean) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 10) return setError('Use at least 10 characters');
    setBusy(true);
    try {
      await api(`/ops/users/${person.id}`, { method: 'PATCH', body: { password } });
      onClose(true);
    } catch (err) {
      setError(err instanceof ApiError ? (err.fields.password ?? err.message) : (err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`New password for ${person.name}`} onClose={() => onClose(false)}>
      <form onSubmit={save} noValidate className="stack" style={{ gap: 12 }}>
        <Field label="New password" htmlFor="np" hint="At least 10 characters. They are signed out everywhere." error={error}>
          <input id="np" type="password" value={password} onChange={(e) => (setPassword(e.target.value), setError(undefined))} autoComplete="new-password" />
        </Field>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            <BusyLabel busy={busy} idle="Set password" working="Saving…" />
          </button>
        </div>
      </form>
    </Modal>
  );
}
