import { useEffect, useRef, type ReactNode } from 'react';

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
};

/** Bottom drawer for detail panels on phones and tablets (the caller decides when: there is no room for a side panel). Backdrop click and Escape close it; body scroll is locked while open. */
export function SlideOver({ open, title, onClose, children }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Kept in a ref: callers pass a new onClose on every render, and re-running the effect would pull the cursor
  // out of the field being typed in and onto the Close button.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A nested ConfirmDialog (native <dialog>) handles its own Escape.
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="prila-fade absolute inset-0 bg-black/50" aria-hidden="true" onClick={onClose} />
      <div className="prila-pop relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-b-0 border-[var(--prila-border)] bg-[var(--prila-surface)] shadow-[var(--prila-shadow-pop)]">
        <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-[var(--prila-border)] bg-[var(--prila-surface)] px-4 py-2">
          <h2 className="truncate text-[15px] font-semibold text-[var(--prila-ink)]">{title}</h2>
          <button ref={closeRef} type="button" className="btn btn-secondary min-h-11" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="overflow-y-auto overscroll-contain p-4">{children}</div>
      </div>
    </div>
  );
}
