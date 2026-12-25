// Pure rules for focus habits and the saved habit order. No database, so the server, the browser and the tests share them.
import { istDate } from '@/lib/time';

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
 * Did this habit miss that day? Only if it was due, already existed, and was neither met nor skipped.
 * `value` is the day's check-in: undefined when there is none, -1 marked missed, -2 skipped.
 */
export function missedDay(o: { date: string; due: boolean; createdAt: string; value: number | undefined; target: number }): boolean {
  if (o.value === -1) return true;
  if (o.value === -2 || (o.value ?? 0) >= o.target) return false;
  return o.due && istDate(new Date(o.createdAt)) <= o.date;
}

/**
 * "Never miss twice": a focus habit that was missed yesterday, is due today and is not done yet. One miss is an accident,
 * two is the start of a new habit. A day skipped on purpose is not a miss.
 */
export function neverMissTwice(o: { focus: boolean; missedYesterday: boolean; dueToday: boolean; doneToday: boolean; skippedToday: boolean }): boolean {
  return o.focus && o.missedYesterday && o.dueToday && !o.doneToday && !o.skippedToday;
}
