import { describe, expect, it, vi, beforeEach } from 'vitest';

let habit: Record<string, unknown>;
const updateHabit = vi.fn(async (_id: string, p: Record<string, unknown>) => ({ ...habit, ...p }));
const freezePastDayTimes = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/lib/supabase/admin', () => ({ admin: () => { throw new Error('no database in this test'); } }));
vi.mock('@/lib/domain/habits', () => ({
  createHabit: vi.fn(), getHabit: async () => habit, checkinHabit: vi.fn(), habitStatuses: async () => [],
  updateHabit: (...a: [string, Record<string, unknown>]) => updateHabit(...a), freezePastDayTimes: (...a: unknown[]) => freezePastDayTimes(...a),
}));
vi.mock('@/lib/domain/areas', () => ({ areaByName: async () => null }));
vi.mock('@/lib/domain/reminders', () => ({ createReminder: vi.fn(), listReminders: async () => [], cancelReminder: vi.fn() }));
vi.mock('@/lib/domain/journal', () => ({ getJournal: vi.fn(), writeJournal: vi.fn() }));
vi.mock('@/lib/agent/resolver', () => ({
  resolveRef: async (ref: string) => (ref === 'gym' ? { kind: 'auto', pick: { id: 'h1', title: 'Gym' }, options: [] } : { kind: 'ask', options: [{ id: 'a', title: 'Gym A' }, { id: 'b', title: 'Gym B' }] }),
  toPendingChoice: (_t: string, _i: unknown, _f: string, o: { id: string; title: string }[]) => ({ options: o.map((x) => ({ id: x.id, label: x.title })) }),
  askMessage: () => 'Which habit?', trigramSimilarity: () => 0,
}));

import { dailyTools } from '@/lib/agent/tools/daily';
const tool = dailyTools.find((t) => t.name === 'habit_update')!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-22T05:00:00Z') } as never;
const run = (input: unknown) => tool.handler(tool.schema.parse(input), ctx);
beforeEach(() => { updateHabit.mockClear(); freezePastDayTimes.mockClear(); habit = { id: 'h1', name: 'Gym', time_of_day: 'morning', start_time: '07:00:00', end_time: '08:00:00', target_value: 1 }; });

describe('changing a habit\'s usual time from the connector (habit_update)', () => {
  it('sets a new start and end through the same path the app uses, so past days are frozen by it', async () => {
    const r = await run({ ref: 'gym', start_time: '18:00', end_time: '19:00' });
    expect(updateHabit).toHaveBeenCalledWith('h1', expect.objectContaining({ start_time: '18:00', end_time: '19:00' }));
    expect(updateHabit.mock.calls[0][1].time_of_day).toBeUndefined(); // the group is a separate choice, as in the app
    expect(r.message).toMatch(/usual time is now 18:00–19:00 from today on; past days are untouched/);
  });
  it('moves a habit between morning, afternoon and evening without touching its times', async () => {
    const r = await run({ ref: 'gym', time_of_day: 'evening' });
    expect(updateHabit).toHaveBeenCalledWith('h1', expect.objectContaining({ time_of_day: 'evening' }));
    expect(updateHabit.mock.calls[0][1]).not.toHaveProperty('start_time');
    expect(r.message).toMatch(/Now in the evening/);
  });
  it('can pick the group from the new start time (before noon, until five, after)', async () => {
    for (const [start, group] of [['09:30', 'morning'], ['13:00', 'afternoon'], ['17:00', 'evening']]) {
      updateHabit.mockClear();
      await run({ ref: 'gym', start_time: start, time_of_day_from_start: true });
      expect(updateHabit.mock.calls[0][1]).toMatchObject({ time_of_day: group });
    }
    updateHabit.mockClear();
    await run({ ref: 'gym', start_time: '13:00', time_of_day_from_start: true, time_of_day: 'morning' });
    expect(updateHabit.mock.calls[0][1]).toMatchObject({ time_of_day: 'morning' }); // an explicit group wins
  });
  it('a new start drops the old end unless a new one is given; a lone end keeps the start; end before start is refused', async () => {
    await run({ ref: 'gym', start_time: '18:00' });
    expect(updateHabit.mock.calls[0][1]).toMatchObject({ start_time: '18:00', end_time: null });
    updateHabit.mockClear();
    await run({ ref: 'gym', end_time: '09:00' });
    expect(updateHabit.mock.calls[0][1]).toMatchObject({ start_time: '07:00', end_time: '09:00' });
    expect((await run({ ref: 'gym', end_time: '06:00' })).message).toMatch(/end must be after the start/);
    habit = { ...habit, start_time: null, end_time: null };
    expect((await run({ ref: 'gym', end_time: '09:00' })).message).toMatch(/needs a start time/);
  });
  it('clearing the usual time first freezes the past days, so they keep theirs', async () => {
    await run({ ref: 'gym', clear_times: true });
    expect(freezePastDayTimes).toHaveBeenCalledWith('h1', '07:00:00', '08:00:00', '2026-12-22');
    expect(updateHabit).toHaveBeenCalledWith('h1', expect.objectContaining({ start_time: null, end_time: null }));
    expect((await run({ ref: 'gym', clear_times: true, start_time: '09:00' })).message).toMatch(/not both/);
  });
  it('never touches check-ins, asks when the name is ambiguous, and rejects a bad time', async () => {
    expect((await run({ ref: 'zzz', start_time: '10:00' })).pending).toBeTruthy();
    expect(updateHabit).not.toHaveBeenCalled();
    expect(tool.schema.safeParse({ ref: 'gym', start_time: '25:00' }).success).toBe(false);
    expect(tool.schema.safeParse({ ref: 'gym', start_time: '9am' }).success).toBe(false);
  });
  it('records the old times so undo can put them back', async () => {
    const r = await run({ ref: 'gym', start_time: '18:00' });
    expect((r.data as { before: { start_time: string; end_time: string } }).before).toMatchObject({ start_time: '07:00:00', end_time: '08:00:00' });
  });
});
