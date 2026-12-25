import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { id: string };
const db: { habits: Row[]; habit_checkins: Row[]; habit_day_times: Row[]; ui_state: Row[] } = { habits: [], habit_checkins: [], habit_day_times: [], ui_state: [] };
const writes: { id: unknown; patch: Record<string, unknown> }[] = [];

// a small in-memory stand-in for the database that honours the filters, the order and the 1000-row limit
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: (t: keyof typeof db) => {
  let rows = [...(db[t] ?? [])]; let patch: Record<string, unknown> | null = null; let one = false; const eqs: [string, unknown][] = [];
  const sorts: [string, boolean][] = []; let range: [number, number] | null = null;
  const q: Record<string, unknown> = {
    select: () => q, update: (p: Record<string, unknown>) => { patch = p; return q; }, insert: (r: Row) => { const row = { ...r, id: 'new', created_at: '2026-12-25T00:00:00Z' }; db[t].push(row); rows = [row]; return q; },
    eq: (c: string, v: unknown) => { eqs.push([c, v]); rows = rows.filter((r) => r[c] === v); return q; },
    in: (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return q; },
    is: (c: string) => { rows = rows.filter((r) => (r[c] ?? null) === null); return q; },
    gte: (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) >= v); return q; }, lte: (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) <= v); return q; },
    neq: () => q, not: () => q, lt: () => q, or: () => q,
    order: (c: string, o?: { ascending: boolean }) => { sorts.push([c, o?.ascending ?? true]); return q; },
    limit: (n: number) => { range = [0, n - 1]; return q; }, range: (a: number, b: number) => { range = [a, b]; return q; },
    single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
    then: (ok: (v: unknown) => unknown) => {
      if (patch) { for (const r of rows) Object.assign(r, patch); writes.push({ id: eqs.find(([c]) => c === 'id')?.[1], patch }); }
      rows.sort((a, b) => { for (const [c, up] of sorts) { const x = a[c] as string, y = b[c] as string; if (x !== y) return (x < y ? -1 : 1) * (up ? 1 : -1); } return 0; });
      const out = rows.slice(range?.[0] ?? 0, Math.min((range?.[1] ?? 999) + 1, (range?.[0] ?? 0) + 1000));
      return ok({ data: one ? out[0] ?? null : out, error: null });
    },
  };
  return q;
} }) }));

import { createHabit, habitStatuses, inSavedOrder, placeHabit, reorderHabits, updateHabit } from '@/lib/domain/habits';
import { weekData } from '@/lib/domain/calweek';
import type { Habit } from '@/lib/types/db';

vi.mock('@/lib/google/auth', () => ({ isGoogleConnected: async () => false }));

const habit = (id: string, sort_order: number | undefined, extra: object = {}): Row => ({ id, name: id, time_of_day: 'any', kind: 'boolean', target_value: 1, days_of_week: null, archived_at: null, created_at: `2026-01-0${id.charCodeAt(0) - 96}T00:00:00Z`, is_focus: false, sort_order, ...extra });
const check = (habit_id: string, checkin_date: string, value = 1): Row => ({ id: `${habit_id}|${checkin_date}`, habit_id, checkin_date, value });
const saved = () => Object.fromEntries(db.habits.map((h) => [h.id, h.sort_order]));

beforeEach(() => { db.habits = [habit('a', 1), habit('b', 2), habit('c', 3), habit('d', 4)]; db.habit_checkins = []; db.habit_day_times = []; db.ui_state = []; writes.length = 0; });

describe('saving the habit order', () => {
  it('a drag among some habits writes only those whose place changed', async () => {
    const r = await reorderHabits(['d', 'b']);
    expect(saved()).toEqual({ a: 1, d: 2, c: 3, b: 4 });
    expect(writes.map((w) => w.id).sort()).toEqual(['b', 'd']);
    await reorderHabits(r.before); // what undo does
    expect(saved()).toEqual({ a: 1, b: 2, c: 3, d: 4 });
  });
  it('placing one habit shifts the rest, and a new habit goes to the end', async () => {
    await placeHabit('d', 1);
    expect(saved()).toEqual({ d: 1, a: 2, b: 3, c: 4 });
    const h = await createHabit({ name: 'new', is_focus: true });
    expect(h).toMatchObject({ is_focus: true, sort_order: 5 });
  });
  it('an edit that says nothing about focus or order leaves both alone, and an empty edit is not an error', async () => {
    db.habits[0].is_focus = true;
    await updateHabit('a', { name: 'renamed' });
    expect(writes).toEqual([{ id: 'a', patch: { name: 'renamed' } }]);
    expect(await updateHabit('a', {})).toMatchObject({ id: 'a', is_focus: true, sort_order: 1 });
    expect(writes).toHaveLength(1);
  });
  it('before the migration is run, lists keep the older saved order and saving says what to do', async () => {
    db.habits = [habit('a', undefined), habit('b', undefined), habit('c', undefined)];
    db.ui_state = [{ id: 'x', key: 'order:habits-any', value: ['c', 'a'] }];
    expect((await inSavedOrder(db.habits as unknown as Habit[])).map((h) => h.id)).toEqual(['c', 'a', 'b']);
    await expect(reorderHabits(['b', 'a'])).rejects.toThrow(/0030_habit_focus_order/);
  });
});

describe('never miss twice, from real check-ins', () => {
  const today = '2026-12-25';
  const warned = async () => (await habitStatuses(today)).filter((h) => h.never_miss_twice).map((h) => h.id);
  it('warns for a focus habit missed yesterday, and not for the same habit when it is not focus', async () => {
    db.habits = [habit('a', 1, { is_focus: true }), habit('b', 2)];
    expect(await warned()).toEqual(['a']);
    expect((await habitStatuses(today)).map((h) => h.missed_on)).toEqual(['2026-12-24', '2026-12-24']);
    db.habit_checkins = [check('a', today)];
    expect(await warned()).toEqual([]); // done today: saved
    db.habit_checkins = [check('a', '2026-12-24')];
    expect(await warned()).toEqual([]);
    db.habit_checkins = [check('a', '2026-12-24', -2)];
    expect(await warned()).toEqual([]); // skipped on purpose
  });
  it('looks at the last scheduled day, including a day it was moved to', async () => {
    db.habits = [habit('a', 1, { is_focus: true, days_of_week: [1, 3, 5] })]; // Friday the 25th looks back to Wednesday the 23rd
    expect((await habitStatuses(today))[0]).toMatchObject({ missed_on: '2026-12-23', never_miss_twice: true });
    db.habit_checkins = [check('a', '2026-12-23')];
    expect(await warned()).toEqual([]);
    db.habit_day_times = [{ id: 'o', habit_id: 'a', day: '2026-12-24', start_time: null, end_time: null, extra: true }];
    expect(await warned()).toEqual(['a']);
  });
  it('still sees today when a year of check-ins is more than the 1000 rows the database hands out at once', async () => {
    db.habits = ['a', 'b', 'c', 'd'].map((id, i) => habit(id, i + 1, { is_focus: true, created_at: '2025-01-01T00:00:00Z' }));
    db.habit_checkins = db.habits.flatMap((h) => Array.from({ length: 360 }, (_, i) => check(h.id, new Date(Date.UTC(2026, 11, 25 - i)).toISOString().slice(0, 10))));
    const s = await habitStatuses(today);
    expect(s.every((h) => h.done && h.current_streak === 360 && h.longest_streak === 360)).toBe(true);
    expect(await warned()).toEqual([]);
  });
});

describe('the calendar day view\'s Focus items', () => {
  it('come in the saved order with streaks as of that day, and warn only today', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T05:00:00Z'), toFake: ['Date'] }); // Friday, in the week of Monday the 21st
    try {
      db.habits = [habit('a', 2, { is_focus: true, start_time: '07:00:00' }), habit('b', 1, { is_focus: true }), habit('c', 3)];
      db.habit_checkins = [check('a', '2026-12-21'), check('a', '2026-12-22'), check('a', '2026-12-23'), check('b', '2026-12-24')];
      const w = await weekData('2026-12-21');
      const on = (d: string) => w.focus!.filter((f) => f.date === d);
      expect(on('2026-12-25').map((f) => [f.id, f.done, f.streak, f.best, f.warn, f.time])).toEqual([['b', false, 1, 1, false, null], ['a', false, 0, 3, true, '07:00']]);
      expect(on('2026-12-23').find((f) => f.id === 'a')).toMatchObject({ done: true, streak: 3 });
      expect(w.focus!.filter((f) => f.warn).map((f) => f.date)).toEqual(['2026-12-25']); // never a past or a future day
      // the timed one keeps its block on the schedule; the plain habit is drawn exactly as before
      expect(w.blocks.filter((b) => b.habit?.focus)).toHaveLength(7);
      expect(w.untimed.find((u) => u.id === 'c')).not.toHaveProperty('focus');
    } finally { vi.useRealTimers(); }
  });
});
