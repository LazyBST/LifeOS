// Pure rules for focus habits and the saved habit order. No database, so the server, the browser and the tests share them.
import { addDays, istDate } from '@/lib/time';

type Ordered = { id: string; sort_order?: number | null; created_at?: string };

/** Top first. A habit with no saved place goes to the end; equal places fall back to the older habit first. */
export function bySortOrder(a: Ordered, b: Ordered): number {
  const x = a.sort_order ?? Infinity, y = b.sort_order ?? Infinity;
  return (x === y ? 0 : x < y ? -1 : 1) || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id);
}

/**
 * Reorder some habits within the whole list. The moved ones share out the places they already held between them, so
 * dragging inside the Focus section (or one time of day) never disturbs a habit that is not in it. Ids that are not in
 * the list, and repeats, are ignored.
 */
export function reorderWithin(all: string[], moved: string[]): string[] {
  const known = new Set(all);
  const next = [...new Set(moved)].filter((id) => known.has(id));
  const moving = new Set(next);
  let i = 0;
  return all.map((id) => (moving.has(id) ? next[i++] : id));
}

/** Put one habit at a position (1 = the top); the others close up around it. Past the end means last. */
export function moveToPosition(all: string[], id: string, position: number): string[] {
  if (!all.includes(id)) return all;
  const rest = all.filter((x) => x !== id);
  rest.splice(Math.min(rest.length, Math.max(0, Math.round(position) - 1)), 0, id);
  return rest;
}

/**
 * The day this habit was last missed, if its last scheduled day before `today` was a miss; otherwise null. Days it was not
 * due are passed over, so for a Monday/Wednesday/Friday habit Wednesday looks back to Monday. A miss is a due day neither
 * done nor skipped, or one marked missed by hand. Doing it on a day it was not due makes up for the miss before it.
 */
export function lastMissed(o: { today: string; dueOn: (date: string) => boolean; createdAt: string; checkins: Record<string, number>; target: number }): string | null {
  const born = istDate(new Date(o.createdAt));
  for (let i = 1; i <= 7; i++) { // every schedule comes round within a week
    const d = addDays(o.today, -i), v = o.checkins[d];
    if (v === -1) return d;
    if ((v ?? 0) >= o.target) return null;
    if (!o.dueOn(d)) continue;
    return v === -2 || d < born ? null : d;
  }
  return null;
}

/**
 * "Never miss twice": a focus habit whose last scheduled day was missed, that is due today and not done yet. One miss is an
 * accident, two is the start of a new habit. A day skipped on purpose is not a miss.
 */
export function neverMissTwice(o: { focus: boolean; missedOn: string | null; dueToday: boolean; doneToday: boolean; skippedToday: boolean }): boolean {
  return o.focus && o.missedOn !== null && o.dueToday && !o.doneToday && !o.skippedToday;
}

/** "yesterday", or the weekday ("on Monday") when the miss was longer ago. */
export function missedWhen(missedOn: string, today: string): string {
  return missedOn === addDays(today, -1) ? 'yesterday' : `on ${new Date(`${missedOn}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}`;
}
