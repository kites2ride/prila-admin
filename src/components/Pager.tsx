import { formatNumber } from '../lib/format';

type Props = {
  page: number;
  limit: number;
  total: number;
  onPage: (page: number) => void;
  /** Shows the "Rows per page" select. The caller must also go back to page 1. */
  onLimit?: (limit: number) => void;
  /** Turns the page buttons off while a page is loading. */
  busy?: boolean;
  /** What is being counted, in plural, e.g. "rides". */
  noun?: string;
};

/** Both sizes are within the server's limit (the ride-history endpoints refuse more than 50). */
const PAGE_SIZES = [20, 50];

/** 44px to tap on phones and touch tablets, compact with a mouse. */
const TAP = 'min-h-11 min-w-11 sm:pointer-fine:min-h-8 sm:pointer-fine:min-w-8';

/** Page buttons to show; `null` is a gap. Above 7 pages it is always 7 slots, so the buttons do not jump around. */
function pageSlots(page: number, pages: number): Array<number | null> {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (pages <= 7) return range(1, pages);
  if (page <= 4) return [...range(1, 5), null, pages];
  if (page >= pages - 3) return [1, null, ...range(pages - 4, pages)];
  return [1, null, page - 1, page, page + 1, null, pages];
}

export function Pager({ page, limit, total, onPage, onLimit, busy = false, noun }: Props) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const current = Math.min(page, pages);
  const first = total === 0 ? 0 : (current - 1) * limit + 1;
  const last = Math.min(current * limit, total);
  const shown = total <= 1 ? formatNumber(total) : `${formatNumber(first)}–${formatNumber(last)}`;
  const label = noun ? ` ${total === 1 ? noun.replace(/s$/, '') : noun}` : '';

  return (
    <div className="flex flex-col gap-2 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
      <div className="flex items-center justify-between gap-3 sm:justify-start sm:gap-4">
        <span className="min-w-0 tabular-nums">
          Showing {shown} of {formatNumber(total)}
          {label}
        </span>
        {onLimit ? (
          <label className="flex shrink-0 items-center gap-2">
            <span className="sm:hidden">Rows</span>
            <span className="hidden sm:inline">Rows per page</span>
            <select
              className="field min-h-11 py-1 sm:pointer-fine:min-h-8"
              aria-label="Rows per page"
              value={limit}
              onChange={(e) => onLimit(Number(e.target.value))}
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <nav aria-label="Pages" className="flex items-center justify-between gap-2 sm:gap-1.5">
        <button
          type="button"
          className={`btn btn-secondary btn-sm ${TAP}`}
          disabled={busy || page <= 1}
          onClick={() => onPage(Math.min(page - 1, pages))}
        >
          Prev
        </button>
        <span className="tabular-nums sm:hidden short:!inline">
          Page {formatNumber(current)} of {formatNumber(pages)}
        </span>
        {pages > 1 ? (
          <span className="hidden flex-wrap items-center gap-1.5 sm:flex short:!hidden">
            {pageSlots(current, pages).map((n, i) =>
              n === null ? (
                <span key={`gap-${i}`} aria-hidden="true" className="px-1">
                  …
                </span>
              ) : (
                <button
                  key={n}
                  type="button"
                  className={`btn btn-sm tabular-nums ${TAP} ${n === current ? 'btn-primary' : 'btn-secondary'}`}
                  aria-label={`Page ${formatNumber(n)}`}
                  aria-current={n === current ? 'page' : undefined}
                  disabled={busy}
                  onClick={() => onPage(n)}
                >
                  {formatNumber(n)}
                </button>
              ),
            )}
          </span>
        ) : null}
        <button
          type="button"
          className={`btn btn-secondary btn-sm ${TAP}`}
          disabled={busy || page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </nav>
    </div>
  );
}
