'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/* ---------- Toasts: a short note after an action, bottom right, gone after 5 seconds ---------- */

type Tone = 'good' | 'bad' | 'info';
interface Toast {
  id: number;
  tone: Tone;
  text: string;
}

const ToastContext = createContext<(text: string, tone?: Tone) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((text: string, tone: Tone = 'good') => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-2), { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 8000 : 5000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      {/* One polite live region for every toast, so screen readers hear each note once. */}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <span className="toast-mark" aria-hidden="true">
              {t.tone === 'bad' ? '!' : t.tone === 'good' ? '✓' : 'i'}
            </span>
            <span>{t.text}</span>
            <button className="toast-close" aria-label="Dismiss" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/* ---------- Confirm dialog: in-app, with an optional reason field ---------- */

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirm: string;
  danger?: boolean;
  /** Shows a text box; its value comes back as the result. */
  reason?: { label: string; placeholder?: string; required?: boolean };
  /** The person must type this word before the button works (Reset demo data). */
  typeToConfirm?: string;
}

type Pending = ConfirmOptions & { resolve: (v: string | null) => void };
const ConfirmContext = createContext<(o: ConfirmOptions) => Promise<string | null>>(async () => null);

/** `await confirm({...})` gives the reason text (or '') when confirmed, null when cancelled. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const ask = useCallback((o: ConfirmOptions) => new Promise<string | null>((resolve) => setPending({ ...o, resolve })), []);
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {pending && (
        <ConfirmDialog
          key={pending.title}
          {...pending}
          onDone={(v) => {
            pending.resolve(v);
            setPending(null);
          }}
        />
      )}
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);

function ConfirmDialog({ title, body, confirm, danger, reason, typeToConfirm, onDone }: ConfirmOptions & { onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const blocked = typeToConfirm ? typed !== typeToConfirm : false;
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={(e) => (e.preventDefault(), onDone(null))}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason?.required && !text.trim()) return setError('Add a reason, so others know why.');
          if (blocked) return setError(`Type ${typeToConfirm} to confirm.`);
          onDone(text.trim());
        }}
      >
        <h2 id="dialog-title">{title}</h2>
        {body && <div className="dialog-body">{body}</div>}
        {reason && (
          <div className="field">
            <label htmlFor="dialog-reason">{reason.label}</label>
            <textarea id="dialog-reason" rows={2} maxLength={200} placeholder={reason.placeholder} value={text} onChange={(e) => (setText(e.target.value), setError(undefined))} />
          </div>
        )}
        {typeToConfirm && (
          <div className="field">
            <label htmlFor="dialog-type">Type {typeToConfirm} to confirm</label>
            <input id="dialog-type" autoComplete="off" value={typed} onChange={(e) => (setTyped(e.target.value), setError(undefined))} />
          </div>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onDone(null)}>
            Keep it
          </button>
          <button type="submit" className={danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={blocked}>
            {confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A modal window for a small form (change stock, add a person). Escape or the close button cancels. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="modal-title" onCancel={(e) => (e.preventDefault(), onClose())}>
      <h2 id="modal-title">{title}</h2>
      {children}
    </dialog>
  );
}
