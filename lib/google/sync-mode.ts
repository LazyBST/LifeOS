import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { getUiState, setUiState } from '@/lib/domain/uistate';
import { istDate } from '@/lib/time';
import { hiddenFrom, parseSyncMode, SYNC_ON, type SyncMode } from './sync-mode-math';

/** The instant from which imported Google events are hidden (never deleted), or null. */
export async function hiddenFromIso(): Promise<string | null> {
  return hiddenFrom(await getSyncMode());
}

/** Adds "not in the hidden range" to a query on calendar_events. */
export const notHidden = <Q extends { lt: (column: string, value: string) => Q }>(q: Q, hide: string | null): Q => (hide ? q.lt('starts_at', hide) : q);

const KEY = 'gcal-sync-mode';
let cache: { at: number; value: SyncMode } | null = null;

/** The current switch. Read by the sync and the calendar views; kept for a few seconds so it is cheap. */
export async function getSyncMode(force = false): Promise<SyncMode> {
  if (!force && cache && Date.now() - cache.at < 5_000) return cache.value;
  const value = parseSyncMode(await getUiState<unknown>(KEY).catch(() => null));
  cache = { at: Date.now(), value };
  return value;
}

/**
 * Change the switch (only the Settings screen calls this: there is deliberately no connector or chat tool for it).
 * Turning sync back on forgets the saved sync position, so what changed in Google while it was off is read again.
 */
export async function setSyncMode(next: { mode: 'on' } | { mode: 'off' } | { mode: 'from_today'; hide_future: boolean; /** keep an earlier stop day when only the hide choice changes */ from?: string }, now = new Date()): Promise<SyncMode> {
  const value: SyncMode = next.mode === 'on' ? SYNC_ON : next.mode === 'off' ? { mode: 'off', from: null, hide_future: false } : { mode: 'from_today', from: next.from ?? istDate(now), hide_future: next.hide_future };
  await setUiState(KEY, value);
  cache = { at: Date.now(), value };
  if (next.mode === 'on') await admin().from('gcal_calendars').update({ sync_token: null }).neq('google_calendar_id', '');
  return value;
}
