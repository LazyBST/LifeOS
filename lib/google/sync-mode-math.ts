// The "Google Calendar sync" switch, as plain data and pure rules (no database), so the same answer is used by the
// sync, the calendar views and the Settings screen.
//   on          sync both ways as normal
//   from_today  stop syncing events and tasks that fall on `from` or later; earlier days are left exactly as they are.
//               `hide_future` also hides, in the app, the events already imported for `from` or later (never deleted).
//   off         stop syncing entirely; everything already in the app stays as it is
import { istDate, istInstant } from '@/lib/time';

export type SyncMode = { mode: 'on' | 'from_today' | 'off'; from: string | null; hide_future: boolean };
export const SYNC_ON: SyncMode = { mode: 'on', from: null, hide_future: false };

export function parseSyncMode(v: unknown): SyncMode {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<SyncMode>;
  if (o.mode === 'off') return { mode: 'off', from: null, hide_future: false };
  if (o.mode === 'from_today' && typeof o.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.from)) return { mode: 'from_today', from: o.from, hide_future: o.hide_future === true };
  return SYNC_ON;
}

/** The day (India time) an event or task starts on: a plain date stays as it is, a timestamp is converted. */
export const dayOf = (start: string | null | undefined): string | null => (!start ? null : /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : istDate(new Date(start)));

/** May something on this day be synced right now? An unknown day is treated as allowed only when everything syncs. */
export function syncs(m: SyncMode, day: string | null): boolean {
  if (m.mode === 'on') return true;
  if (m.mode === 'off') return false;
  return day !== null && day < m.from!;
}

/** The instant from which imported events are hidden in the app, or null when none are. */
export function hiddenFrom(m: SyncMode): string | null {
  return m.mode === 'from_today' && m.hide_future && m.from ? istInstant(m.from, '00:00').toISOString() : null;
}

export const describeSyncMode = (m: SyncMode): string =>
  m.mode === 'on' ? 'Syncing both ways.' : m.mode === 'off' ? 'Sync is off. Nothing is read from or sent to Google Calendar.' : `Sync is stopped from ${m.from} onward${m.hide_future ? '; events already imported from then on are hidden' : '; events already imported stay visible'}. Earlier days are untouched.`;
