import { useEffect, useRef, useState } from 'react';
import { parseLatLng, type LatLng } from '../lib/polygon';
import { resolvePlace, suggestPlaces, type PlaceHit } from '../lib/placeSearch';

export type PickedPlace = { name: string; lat: number; lng: number };

/**
 * Search a town / address (server-side Google, top 5 in India), or paste "lat, lng". Picking a result calls `onPick`
 * with its short name and position. Never blocks: when search fails it says why and typed coordinates still work.
 * Pass `value` + `onValueChange` to make it a controlled input (e.g. it IS the "City / Town name" field).
 */
export function PlaceSearchInput({
  onPick,
  placeholder = 'Search a town or address, or paste lat, lng',
  autoFocus,
  label,
  clearOnPick = false,
  value,
  onValueChange,
  required,
}: {
  onPick: (p: PickedPlace) => void;
  placeholder?: string;
  autoFocus?: boolean;
  label?: string;
  clearOnPick?: boolean;
  value?: string;
  onValueChange?: (v: string) => void;
  required?: boolean;
}) {
  const [inner, setInner] = useState('');
  const controlled = value !== undefined;
  const text = controlled ? value : inner;
  const setText = (v: string) => {
    if (!controlled) setInner(v);
    onValueChange?.(v);
  };
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const typed = useRef(false); // suggestions only after the operator types (not when we fill the text on a pick)
  const box = useRef<HTMLDivElement>(null);

  // Debounced suggestions. A newer keystroke aborts the older request.
  useEffect(() => {
    const q = text.trim();
    setErr(null);
    if (!typed.current || q.length < 2 || parseLatLng(q)) {
      setHits([]);
      return;
    }
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      setBusy(true);
      suggestPlaces(q, ac.signal)
        .then((r) => {
          setHits(r);
          setOpen(true);
        })
        .catch((e: unknown) => {
          if (ac.signal.aborted) return;
          setHits([]);
          setErr(e instanceof Error ? e.message : 'Place search is not available right now.');
        })
        .finally(() => {
          if (!ac.signal.aborted) setBusy(false);
        });
    }, 300);
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
  }, [text]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  function done(p: PickedPlace) {
    typed.current = false;
    setOpen(false);
    setHits([]);
    setText(clearOnPick ? '' : p.name);
    onPick(p);
  }

  function submit() {
    const pt: LatLng | null = parseLatLng(text);
    if (pt) {
      done({ name: `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`, ...pt });
      return;
    }
    if (hits[0]) done(resolvePlace(hits[0]));
  }

  return (
    <div ref={box} className="relative">
      {label ? <span className="block text-xs font-medium text-slate-600">{label}</span> : null}
      <input
        className={`field w-full font-normal ${label ? 'mt-1' : ''}`}
        type="text"
        inputMode="search"
        autoFocus={autoFocus}
        required={required}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
          if (e.key === 'Escape') setOpen(false);
        }}
        aria-label={label ?? 'Search a place'}
        autoComplete="off"
      />
      {busy ? <span className="absolute right-3 top-2 text-xs text-slate-400">Searching…</span> : null}
      {open && hits.length ? (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-[var(--prila-border)] bg-[var(--prila-surface,white)] py-1 shadow-lg" role="listbox">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                role="option"
                aria-selected="false"
                className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => done(resolvePlace(h))}
              >
                <span className="font-medium">{h.label}</span>
                {h.secondary ? <span className="block text-xs text-slate-500">{h.secondary}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {err ? <p className="mt-1 text-xs text-amber-700">{err}</p> : null}
    </div>
  );
}
