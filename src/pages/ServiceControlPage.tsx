import { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Toggle } from '../components/formKit';
import { Badge, EmptyState, PageHeader } from '../components/ui';
import { adminFetch } from '../lib/adminFetch';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

type ServiceKey = 'bike' | 'auto' | 'parcel' | 'logistics';
type ServiceConfig = {
  serviceKey: ServiceKey;
  displayName: string;
  isVisible: boolean;
  isComingSoon: boolean;
  comingSoonMessage: string;
  sortOrder: number;
};
type Patch = Partial<Pick<ServiceConfig, 'isVisible' | 'isComingSoon' | 'comingSoonMessage'>>;
type Payload = { services: ServiceConfig[] };

const BASE = '/admin/service-visibility';
const MESSAGE_MAX = 140;

function StatusPill({ s }: { s: ServiceConfig }) {
  if (!s.isVisible) return <Badge tone="neutral">Hidden</Badge>;
  if (s.isComingSoon) return <Badge tone="warn">Coming Soon</Badge>;
  return <Badge tone="success">Live</Badge>;
}

export function ServiceControlPage() {
  const q = useAdminQuery<Payload>(BASE);
  const [services, setServices] = useState<ServiceConfig[]>([]);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [enablingAll, setEnablingAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Latest server-confirmed list, used as the rollback target for optimistic edits.
  const confirmed = useRef<ServiceConfig[]>([]);

  useEffect(() => {
    if (q.data) {
      confirmed.current = q.data.services;
      setServices(q.data.services);
    }
  }, [q.data]);

  const allHidden = services.length > 0 && services.every((s) => !s.isVisible);

  async function save(s: ServiceConfig, patch: Patch, okMessage: string) {
    const optimistic: ServiceConfig = {
      ...s,
      ...patch,
      // Hidden overrides Coming Soon.
      isComingSoon: patch.isVisible === false ? false : (patch.isComingSoon ?? s.isComingSoon),
    };
    setServices((cur) => cur.map((x) => (x.serviceKey === s.serviceKey ? optimistic : x)));
    setBusy((b) => new Set(b).add(s.serviceKey));
    try {
      const res = await adminFetch<Payload>(`${BASE}/${s.serviceKey}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      confirmed.current = res.services;
      setServices(res.services);
      toast(okMessage);
    } catch (ex) {
      // Roll this row back to the last confirmed state.
      const prev = confirmed.current.find((x) => x.serviceKey === s.serviceKey);
      if (prev) setServices((cur) => cur.map((x) => (x.serviceKey === s.serviceKey ? prev : x)));
      toast(ex instanceof Error ? ex.message : 'Could not save — change reverted', 'danger');
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(s.serviceKey);
        return n;
      });
    }
  }

  async function enableAll() {
    setEnablingAll(true);
    try {
      const res = await adminFetch<Payload>(`${BASE}/enable-all`, { method: 'POST' });
      confirmed.current = res.services;
      setServices(res.services);
      toast('All 4 services are now Live');
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not update services', 'danger');
    } finally {
      setEnablingAll(false);
    }
  }

  function commitMessage(s: ServiceConfig) {
    const draft = (drafts[s.serviceKey] ?? s.comingSoonMessage).trim();
    setDrafts((d) => {
      const { [s.serviceKey]: _drop, ...rest } = d;
      return rest;
    });
    if (!draft || draft === s.comingSoonMessage) return;
    void save(s, { comingSoonMessage: draft }, `${s.displayName} message updated`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Services Control"
        description="Choose which services customers see in the app, and which show as Coming Soon. Changes apply within seconds — no app update needed."
        actions={
          <button type="button" className="btn btn-primary" disabled={enablingAll} onClick={() => void enableAll()}>
            <Eye size={16} strokeWidth={1.85} aria-hidden={true} />
            {enablingAll ? 'Updating…' : 'Show All 4 Services'}
          </button>
        }
      />

      {allHidden ? (
        <div className="alert alert-warn" role="alert">
          All services are currently hidden from customers
        </div>
      ) : null}
      {q.error ? <div className="alert alert-danger">{q.error}</div> : null}

      {q.loading && services.length === 0 ? (
        <p className="text-sm text-slate-500">Loading services…</p>
      ) : services.length === 0 && !q.error ? (
        <EmptyState title="No services found" hint="The backend seeds the 4 services on startup." />
      ) : (
        <div className="space-y-3">
          {services.map((s) => {
            const saving = busy.has(s.serviceKey);
            return (
              <section key={s.serviceKey} className="surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">{s.displayName}</h2>
                    <StatusPill s={s} />
                  </div>
                  <div className="flex flex-wrap items-center gap-6">
                    <div className="flex items-center gap-3">
                      <span className="text-[13px] font-medium text-slate-600">Show in App</span>
                      <Toggle
                        label={`Show ${s.displayName} in app`}
                        checked={s.isVisible}
                        disabled={saving}
                        onChange={(v) =>
                          void save(s, { isVisible: v }, `${s.displayName} ${v ? 'is now visible' : 'hidden from the app'}`)
                        }
                      />
                    </div>
                    <div className={`flex items-center gap-3 ${s.isVisible ? '' : 'opacity-50'}`}>
                      <span className="text-[13px] font-medium text-slate-600">Coming Soon</span>
                      <Toggle
                        label={`Mark ${s.displayName} as Coming Soon`}
                        checked={s.isComingSoon}
                        disabled={saving || !s.isVisible}
                        onChange={(v) =>
                          void save(
                            s,
                            { isComingSoon: v },
                            `${s.displayName} ${v ? 'set to Coming Soon' : 'is now Live'}`,
                          )
                        }
                      />
                    </div>
                  </div>
                </div>

                {s.isVisible && s.isComingSoon ? (
                  <label className="mt-4 block text-xs font-medium text-slate-500">
                    Message customers see when they tap it
                    <input
                      className="field mt-1 w-full"
                      maxLength={MESSAGE_MAX}
                      value={drafts[s.serviceKey] ?? s.comingSoonMessage}
                      disabled={saving}
                      onChange={(e) => setDrafts((d) => ({ ...d, [s.serviceKey]: e.target.value }))}
                      onBlur={() => commitMessage(s)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                  </label>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
