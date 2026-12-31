type Props = {
  label: string;
  value: string | number;
  hint?: string;
  compact?: boolean;
};

export function StatCard({ label, value, hint, compact }: Props) {
  return (
    <div className={compact ? 'surface px-4 py-3' : 'surface p-4'}>
      <div className="text-[13px] font-medium text-[var(--prila-muted)]">{label}</div>
      <div className="mt-1.5 text-[22px] font-semibold leading-8 tracking-tight text-[var(--prila-ink)] tabular-nums sm:text-[26px]">
        {value}
      </div>
      {hint ? <div className="mt-1 text-xs text-slate-400">{hint}</div> : null}
    </div>
  );
}
