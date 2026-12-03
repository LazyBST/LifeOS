import { describe, expect, it, vi, beforeEach } from 'vitest';

const setHabitDay = vi.fn(async (...args: unknown[]) => { void args; });
const statuses = [
  { id: 'h1', name: 'Gym', due: true, time_of_day: 'morning', area_id: null },
  { id: 'h2', name: 'Read', due: true, time_of_day: 'evening', area_id: null },
  { id: 'h3', name: 'Stretch', due: true, time_of_day: 'morning', area_id: null },
];
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: () => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'lte', 'upsert', 'delete']) b[m] = () => b; b.maybeSingle = async () => ({ data: { value: 1, note: null } }); b.then = (ok: (v: unknown) => unknown) => ok({ data: [] }); return b; } }) }));
vi.mock('@/lib/domain/habits', () => ({
  habitStatuses: async () => statuses, setHabitDay: (...a: unknown[]) => setHabitDay(...a), checkinsBetween: async () => [], habitDueOn: () => true,
  listArchivedHabits: async () => [], listHabits: async () => [], setHabitDayTime: vi.fn(), streakFor: async () => ({ current: 0, longest: 0 }), unarchiveHabit: vi.fn(),
}));
vi.mock('@/lib/domain/areas', () => ({ areaByName: async () => null }));
vi.mock('@/lib/agent/resolver', () => ({
  resolveRef: async (ref: string) => (ref === 'gym' ? { kind: 'ask', options: [{ id: 'a', title: 'Gym AM' }, { id: 'b', title: 'Gym PM' }] } : ref === 'none' ? { kind: 'none' } : { kind: 'auto', pick: { id: 'h1', title: 'Gym' }, options: [] }),
}));

import { habitTools2 } from '@/lib/agent/tools/habits2';
const tool = (n: string) => habitTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T06:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);

beforeEach(() => setHabitDay.mockClear());

describe('habit tools for the connector', () => {
  it('bulk: previews first, then applies to the filtered habits and keeps an undo record', async () => {
    const p = await run('habit_bulk_update', { time_of_day: 'morning', action: 'skip' });
    expect(p.message).toMatch(/Preview only.*Gym, Stretch/);
    expect(setHabitDay).not.toHaveBeenCalled();
    const a = await run('habit_bulk_update', { time_of_day: 'morning', action: 'skip', apply: true });
    expect(setHabitDay).toHaveBeenCalledTimes(2);
    expect(setHabitDay.mock.calls[0]).toEqual(['h1', '2026-12-04', 'skipped']);
    expect((a.data as { before: { inverse: unknown[] } }).before.inverse).toHaveLength(2);
  });
  it('asks instead of guessing when a name is ambiguous, and says so when nothing matches', async () => {
    const r = await run('habit_skip', { ref: 'gym' });
    expect(r.message).toMatch(/Which habit/);
    expect((r.data as { choose_one: unknown[] }).choose_one).toHaveLength(2);
    expect(setHabitDay).not.toHaveBeenCalled();
    expect((await run('habit_miss', { ref: 'none' })).message).toMatch(/No habit matches/);
  });
  it('skip and miss write one day and can be undone', async () => {
    const r = await run('habit_miss', { ref: 'x', date: '2026-12-03' });
    expect(setHabitDay).toHaveBeenCalledWith('h1', '2026-12-03', 'missed');
    expect((r.data as { before: { inverse: { op: string; value: number }[] } }).before.inverse[0]).toMatchObject({ op: 'habit_day', value: 1 });
  });
  it('refuses bad input: a time that ends before it starts, a bad date', async () => {
    expect((await run('habit_reschedule_instance', { ref: 'x', date: '2026-12-04', start: '10:00', end: '09:00' })).message).toMatch(/end must be after/);
    expect(tool('habit_reschedule_instance').schema.safeParse({ ref: 'x', date: 'd', start: '25:00' }).success).toBe(false);
  });
});
