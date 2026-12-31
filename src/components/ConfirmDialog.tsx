import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

type Props = {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  /** Return the promise of the action: the dialog then stays locked until it settles, so it cannot be sent twice. */
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /** High-impact actions: the user must type this exact phrase before Confirm is enabled. */
  requireText?: string;
  /** The caller's own input (in `children`) is not valid yet: Confirm stays disabled. */
  confirmDisabled?: boolean;
  /** Visual emphasis for destructive / user-blocking actions. */
  danger?: boolean;
  /** Extra controls (e.g. a checkbox) shown under the body. */
  children?: ReactNode;
};

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = 'Confirm',
  onConfirm,
  onCancel,
  requireText,
  confirmDisabled,
  danger,
  children,
}: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  // The run in progress. A ref, so a second click before the re-render is already blocked; a new object per run, so a
  // slow old run cannot unlock the dialog after it was closed and opened again for something else.
  const running = useRef<object | null>(null);
  const inputId = useId();

  useEffect(() => {
    if (open) return;
    setTyped('');
    setBusy(false);
    running.current = null;
  }, [open]);

  useEffect(
    () => () => {
      running.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Capture + stop: the drawer behind this dialog must not close on the same key press.
      e.stopPropagation();
      if (!running.current) onCancel();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [open, onCancel]);

  /** Callers show their own errors; one they do not catch still reaches the console as an unhandled rejection. */
  async function confirm() {
    if (running.current) return;
    const run = {};
    running.current = run;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      if (running.current === run) {
        running.current = null;
        setBusy(false);
      }
    }
  }

  if (!open) return null;
  const locked = Boolean(requireText) && typed.trim() !== requireText;
  return (
    <div
      className="prila-fade fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black/50 p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !running.current) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-busy={busy}
        className="prila-pop max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-[var(--prila-border)] bg-white p-6 shadow-[var(--prila-shadow-pop)]"
      >
        <h2 className="text-lg font-semibold text-[var(--prila-ink)]">{title}</h2>
        <p className="mt-2 max-h-[50dvh] overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
          {body}
        </p>
        {children}
        {requireText ? (
          <div className="mt-4">
            <label htmlFor={inputId} className="text-xs text-slate-600">
              Type <span className="font-mono font-semibold text-slate-900">{requireText}</span> to confirm
            </label>
            <input
              id={inputId}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="field mt-1 w-full"
            />
          </div>
        ) : null}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            disabled={locked || confirmDisabled || busy}
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void confirm()}
          >
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden={true} /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
