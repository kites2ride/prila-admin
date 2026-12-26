import { clearSession, getToken } from './session';
import { navigate } from './pathRouter';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';
const LOGOUT_TIMEOUT_MS = 4000;

let inFlight: Promise<void> | null = null;

/**
 * Revoke the admin token on the server (POST /admin/auth/logout), then always clear the local session
 * and go to the login screen. Uses plain fetch (not adminFetch) so a 401 can't trigger the
 * session-expired redirect, and any failure (network, timeout, 401/404) still logs the admin out locally.
 * Concurrent calls share one request.
 */
export function logout(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const token = getToken();
    if (token) {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), LOGOUT_TIMEOUT_MS);
      try {
        await fetch(`${API_BASE}/admin/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          signal: ctrl.signal,
        });
      } catch {
        /* network error / timeout: still sign out locally */
      } finally {
        window.clearTimeout(timer);
      }
    }
    clearSession();
    navigate('login');
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
