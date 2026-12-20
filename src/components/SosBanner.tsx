import { useEffect, useState } from 'react';
import { Siren, Volume2, VolumeX } from 'lucide-react';
import { formatRelative } from '../lib/format';
import { navigate } from '../lib/pathRouter';
import { setSosMuted, useSosState } from '../lib/sosAlerts';

/** Red strip across the top of every admin page while any SOS alert is OPEN. */
export function SosBanner() {
  const { openAlerts, openCount, muted, audioReady } = useSosState();
  const [, tick] = useState(0);
  // Keep "last ping 2 min ago" honest without refetching.
  useEffect(() => {
    if (openCount === 0) return;
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [openCount]);

  if (openCount === 0) return null;
  const first = openAlerts[0]!;
  const ping = first.latestLocation?.capturedAt ?? first.createdAt;
  const who = first.userName ?? first.userPhone ?? 'Unknown user';

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-red-800 bg-red-600 px-3 py-2 text-white sm:px-4 md:px-8"
    >
      <Siren size={20} strokeWidth={2.2} aria-hidden={true} className="shrink-0" />
      <p className="min-w-0 flex-1 text-sm font-semibold">
        {openCount === 1 ? 'SOS ALERT' : `${openCount} SOS ALERTS`}
        <span className="font-normal">
          {' '}
          · {first.userRole === 'PILOT' ? 'Pilot' : 'Customer'} {who}
          {first.userPhone && first.userName ? ` (${first.userPhone})` : ''}
          {ping ? ` · last ping ${formatRelative(ping)}` : ''}
          {openCount > 1 ? ` · +${openCount - 1} more` : ''}
        </span>
        {!muted && !audioReady ? (
          <span className="ml-2 text-xs font-normal text-red-100">Click anywhere on the page to enable the alert sound.</span>
        ) : null}
      </p>
      <button
        type="button"
        aria-pressed={muted}
        aria-label={muted ? 'Unmute SOS alert sound' : 'Mute SOS alert sound'}
        title={muted ? 'Sound muted — click to unmute' : 'Mute alert sound'}
        onClick={() => setSosMuted(!muted)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/40 text-white hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        {muted ? <VolumeX size={18} aria-hidden={true} /> : <Volume2 size={18} aria-hidden={true} />}
      </button>
      <button
        type="button"
        onClick={() => navigate('sos')}
        className="min-h-11 shrink-0 rounded-lg bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        View SOS Alerts
      </button>
    </div>
  );
}
