// Pure day-planning maths for the connector: free slots between busy times, and a layout for work/break cycles.
// All times are minutes since midnight India time; nothing here touches the database.

export type Span = { start: number; end: number };

/** Sort and merge overlapping or touching spans. */
export function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** Open slots of at least `minutes` inside [from, to], around the busy spans. */
export function freeSlots(busy: Span[], from: number, to: number, minutes: number): Span[] {
  const out: Span[] = [];
  let cursor = from;
  for (const b of mergeSpans(busy)) {
    if (b.end <= cursor) continue;
    if (b.start - cursor >= minutes) out.push({ start: cursor, end: Math.min(b.start, to) });
    cursor = Math.max(cursor, b.end);
    if (cursor >= to) break;
  }
  if (to - cursor >= minutes) out.push({ start: cursor, end: to });
  return out.filter((s) => s.end - s.start >= minutes);
}

export type PlanItem = { title: string; minutes: number; ref?: string };
export type PlanBlock = { kind: 'work' | 'break'; title: string; start: number; end: number; ref?: string };

/**
 * Lay items one after another from `from`, never over a busy span. After every `workMin` of work a break of
 * `breakMin` follows (not after the last item). An item is never split, so one longer than `workMin` simply
 * fills its own stretch. Returns the blocks and the items that did not fit before `to`.
 */
export function planDay(items: PlanItem[], busy: Span[], from: number, to: number, workMin: number, breakMin: number): { blocks: PlanBlock[]; unplaced: PlanItem[] } {
  const spans = mergeSpans(busy);
  const blocks: PlanBlock[] = [];
  const unplaced: PlanItem[] = [];
  let cursor = from, worked = 0;
  const clear = (len: number): number | null => {
    for (let guard = 0; guard < 100; guard++) {
      const hit = spans.find((s) => s.start < cursor + len && s.end > cursor);
      if (!hit) return cursor + len <= to ? cursor : null;
      cursor = hit.end; worked = 0; // a fixed commitment ends a cycle
    }
    return null;
  };
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (worked >= workMin && breakMin > 0) {
      const was = cursor;
      const at = clear(breakMin);
      if (at !== null && at === was) { blocks.push({ kind: 'break', title: 'Break', start: at, end: at + breakMin }); cursor = at + breakMin; worked = 0; }
    }
    const at = clear(item.minutes);
    if (at === null) { unplaced.push(...items.slice(i)); break; }
    blocks.push({ kind: 'work', title: item.title, start: at, end: at + item.minutes, ref: item.ref });
    cursor = at + item.minutes; worked += item.minutes;
  }
  return { blocks, unplaced };
}

export const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHHMM = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export type IgnoreEvents = 'none' | 'all' | string[];

/** Should this calendar event be ignored (planned over)? A list matches event ids exactly or titles by a part of the text. */
export function isIgnored(mode: IgnoreEvents | undefined, ev: { id: string; title: string }): boolean {
  if (!mode || mode === 'none') return false;
  if (mode === 'all') return true;
  const t = ev.title.toLowerCase();
  return mode.some((m) => m === ev.id || (m.trim() !== '' && t.includes(m.trim().toLowerCase())));
}

/** Entries of an ignore list that matched none of the events (to tell the user a name did not match anything). */
export function unmatched(mode: IgnoreEvents | undefined, events: { id: string; title: string }[]): string[] {
  return Array.isArray(mode) ? mode.filter((m) => !events.some((e) => isIgnored([m], e))) : [];
}
