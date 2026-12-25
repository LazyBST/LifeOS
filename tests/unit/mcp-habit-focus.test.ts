import { beforeEach, describe, expect, it, vi } from 'vitest';

const S = (id: string, o: object = {}) => ({ id, name: id, target_value: 1, time_of_day: 'any', area_id: null, due: true, done: false, missed: false, skipped: false, current_streak: 0, longest_streak: 4, is_focus: false, sort_order: null as number | null, missed_on: null as string | null, never_miss_twice: false, days_of_week: null, created_at: '2026-01-01', ...o });
const habits = [S('Read', { sort_order: 1 }), S('Gym', { is_focus: true, sort_order: 3, missed_on: '2026-12-21', never_miss_twice: true }), S('Meditate', { is_focus: true, sort_order: 2, done: true, current_streak: 5, longest_streak: 9 })];
let table: object[] = habits;
let checkins: object[] = [];
const updateHabit = vi.fn(async (id: string, p: object) => ({ ...habits.find((h) => h.id === id)!, ...JSON.parse(JSON.stringify(p)) }));
const createHabit = vi.fn(async (p: { name: string; is_focus?: boolean }) => ({ id: 'n', name: p.name, is_focus: p.is_focus ?? false, sort_order: 4 }));
const placeHabit = vi.fn(async (id: string, n: number) => { const before = ['Read', 'Meditate', 'Gym']; const after = before.filter((x) => x !== id); after.splice(n - 1, 0, id); return { before, after }; });
const reorderHabits = vi.fn(async (ids: string[]) => ({ before: ['Read', 'Meditate', 'Gym'], after: ['Read', ...ids] }));
const habitStatuses = vi.fn(async () => habits.map((h) => ({ ...h })));
vi.mock('@/lib/domain/habits', async (orig) => ({
  ...(await orig<object>()), getHabit: async (id: string) => habits.find((h) => h.id === id), habitStatuses: () => habitStatuses(),
  updateHabit: (id: string, p: object) => updateHabit(id, p), createHabit: (p: { name: string }) => createHabit(p), placeHabit: (id: string, n: number) => placeHabit(id, n), reorderHabits: (ids: string[]) => reorderHabits(ids),
}));
vi.mock('@/lib/domain/tasks', async (orig) => ({ ...(await orig<object>()), listTasks: async () => [] }));
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: (t: string) => { const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'is', 'in', 'order', 'limit', 'update', 'gte', 'lte']) q[m] = () => q; q.maybeSingle = async () => ({ data: null }); q.then = (ok: (v: unknown) => unknown) => ok({ data: t === 'habits' ? table : t === 'habit_checkins' ? checkins : [], error: null }); return q; } }) }));
vi.mock('@/lib/agent/resolver', async (orig) => ({ ...(await orig<object>()), resolveRef: async (ref: string) => (ref === 'two' ? { kind: 'ask', options: [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }] } : habits.some((h) => h.id === ref) ? { kind: 'auto', pick: { id: ref, title: ref }, options: [] } : { kind: 'none' }) }));

import { dailyTools } from '@/lib/agent/tools/daily';
import { habitTools2 } from '@/lib/agent/tools/habits2';
import { coreTools } from '@/lib/agent/tools/core';
import { reverseOne } from '@/lib/agent/tools/undo';
import { MCP_TOOLS } from '@/lib/mcp/server';
import type { AgentAction } from '@/lib/types/db';

const tools = [...dailyTools, ...habitTools2, ...coreTools];
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-25T05:00:00Z') } as never;
const run = (n: string, input: unknown) => { const t = tools.find((x) => x.name === n)!; return t.handler(t.schema.parse(input), ctx); };
const undo = (tool: string, data: unknown) => reverseOne({ id: 1, tool, input: {}, created_at: '', undone_at: null, ...(data as object) } as unknown as AgentAction);
beforeEach(() => { vi.clearAllMocks(); table = habits; checkins = []; });

describe('habit_status', () => {
  it('returns is_focus and sort_order for every habit, and keeps its usual order and wording', async () => {
    const r = await run('habit_status', {});
    expect((r.data as typeof habits).map((h) => [h.name, h.is_focus, h.sort_order])).toEqual([['Read', false, 1], ['Gym', true, 3], ['Meditate', true, 2]]);
    expect(r.message).toContain('Read: not yet (0-day streak)');
  });
  it('focus_only gives just the focus habits, in the saved order, with best streak and the warning', async () => {
    const r = await run('habit_status', { focus_only: true });
    expect((r.data as typeof habits).map((h) => h.name)).toEqual(['Meditate', 'Gym']);
    expect(r.message).toContain('Meditate: done (5-day streak, best 9), Gym: not yet (0-day streak, best 4, missed on Monday so do not miss it twice)');
  });
});

describe('get_today', () => {
  it('adds is_focus and sort_order to the habits due, and lists focus habits in order with their streaks', async () => {
    const d = (await run('get_today', {})).data as { habits_due: object[]; focus_habits: { name: string }[] };
    expect(d.habits_due[1]).toEqual({ id: 'Gym', name: 'Gym', done: false, missed: false, skipped: false, is_focus: true, sort_order: 3, linked_tasks: [] });
    expect(d.focus_habits.map((h) => h.name)).toEqual(['Meditate', 'Gym']);
    expect(d.focus_habits[1]).toMatchObject({ current_streak: 0, best_streak: 4, missed_on: '2026-12-21', never_miss_twice: true });
    expect((await run('get_today', {})).message).toContain('Focus habits: 1 of 2 done. Do not miss twice: Gym (missed on Monday).');
  });
  it('counts a habit as done only when it is done: not when missed, skipped, cleared or part way', async () => {
    table = ['done', 'missed', 'skipped', 'cleared', 'part', 'none'].map((id) => S(id, { target_value: id === 'part' ? 20 : 1 }));
    checkins = [{ habit_id: 'done', value: 1 }, { habit_id: 'missed', value: -1 }, { habit_id: 'skipped', value: -2 }, { habit_id: 'cleared', value: 0 }, { habit_id: 'part', value: 5 }];
    const r = await run('get_today', {});
    const due = (r.data as { habits_due: { id: string; done: boolean; missed: boolean; skipped: boolean }[] }).habits_due;
    expect(due.filter((h) => h.done).map((h) => h.id)).toEqual(['done']);
    expect(due.filter((h) => h.missed).map((h) => h.id)).toEqual(['missed']);
    expect(due.filter((h) => h.skipped).map((h) => h.id)).toEqual(['skipped']);
    expect(r.message).toContain('3 habit(s) still to check in.'); // cleared, part way and untouched
  });
  it('does no extra work and says nothing about focus when there are no focus habits', async () => {
    table = [habits[0]];
    const r = await run('get_today', {});
    expect(habitStatuses).not.toHaveBeenCalled();
    expect((r.data as { focus_habits: unknown[] }).focus_habits).toEqual([]);
    expect(r.message).not.toMatch(/focus/i);
  });
});

describe('habit_create and habit_update', () => {
  it('create a focus habit at a position; without either, nothing about order is touched', async () => {
    const r = await run('habit_create', { name: 'Walk', is_focus: true, sort_order: 1 });
    expect(createHabit).toHaveBeenCalledWith(expect.objectContaining({ is_focus: true }));
    expect(placeHabit).toHaveBeenCalledWith('n', 1);
    expect((r.data as { after: object }).after).toMatchObject({ is_focus: true, sort_order: 1 });
    placeHabit.mockClear();
    await run('habit_create', { name: 'Plain' });
    expect(placeHabit).not.toHaveBeenCalled();
  });
  it('update sets focus and position, says so, and undo puts both back', async () => {
    const r = await run('habit_update', { ref: 'Read', is_focus: true, sort_order: 3 });
    expect(updateHabit).toHaveBeenCalledWith('Read', expect.objectContaining({ is_focus: true }));
    expect(r.message).toMatch(/It is a focus habit now\. It is number 3 in the order\./);
    updateHabit.mockClear();
    await undo('habit_update', r.data);
    expect(updateHabit).toHaveBeenCalledWith('Read', expect.objectContaining({ is_focus: false }));
    expect(reorderHabits).toHaveBeenCalledWith(['Read', 'Meditate', 'Gym']);
  });
  it('an update about something else moves nothing, and neither does undoing it; positions start at 1', async () => {
    const r = await run('habit_update', { ref: 'Read', name: 'Read more' });
    expect(placeHabit).not.toHaveBeenCalled();
    await undo('habit_update', r.data);
    expect(reorderHabits).not.toHaveBeenCalled();
    expect(dailyTools.find((t) => t.name === 'habit_update')!.schema.safeParse({ ref: 'Read', sort_order: 0 }).success).toBe(false);
  });
});

describe('habit_reorder', () => {
  it('is offered by the connector, saves the order and can be undone', async () => {
    expect(MCP_TOOLS.has('habit_reorder')).toBe(true);
    const r = await run('habit_reorder', { habits: ['Gym', 'Meditate'] });
    expect(reorderHabits).toHaveBeenCalledWith(['Gym', 'Meditate']);
    expect(r.message).toBe('New order: Gym, Meditate.');
    reorderHabits.mockClear();
    await undo('habit_reorder', r.data);
    expect(reorderHabits).toHaveBeenCalledWith(['Read', 'Meditate', 'Gym']);
  });
  it('asks about an unclear name, refuses a repeat or an unknown habit, and changes nothing then', async () => {
    expect((await run('habit_reorder', { habits: ['Gym', 'two'] })).message).toMatch(/Which habit/);
    expect((await run('habit_reorder', { habits: ['Gym', 'Gym'] })).message).toMatch(/twice/);
    expect((await run('habit_reorder', { habits: ['Gym', 'nope'] })).message).toMatch(/No habit matches/);
    expect(reorderHabits).not.toHaveBeenCalled();
  });
});
