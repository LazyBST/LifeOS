import { describe, expect, it, vi, beforeEach } from 'vitest';

const createPrimaryEvent = vi.fn(async (_i: unknown) => ({ id: 'ev9', logId: 1 }));
const updatePrimaryEvent = vi.fn(async (_id: string, _i: unknown) => ({ id: 'ev1', logId: 2 }));
const updateTask = vi.fn(async (_id: string, _p: unknown) => ({}));
const createTask = vi.fn(async (i: Record<string, unknown>) => ({ id: 'nt' + createTask.mock.calls.length, title: i.title }));
const setHabitDayTime = vi.fn(async (..._a: unknown[]) => undefined);
// 2026-12-04, India time: 11:00 = 05:30Z
const iso = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 4, h - 5, m - 30)).toISOString();
let events: Record<string, unknown>[] = [];
let hide: string | null = null;
const ltCalls: [string, string, unknown][] = [];
vi.mock('@/lib/google/sync-mode', () => ({ hiddenFromIso: async () => hide, notHidden: (q: { lt: (c: string, v: string) => unknown }, h: string | null) => (h ? q.lt('starts_at', h) : q) }));
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'is', 'neq', 'order', 'limit', 'ilike']) b[m] = () => b;
    b.lt = (c: string, v: unknown) => { ltCalls.push([t, c, v]); return b; }; b.maybeSingle = async () => ({ data: null }); b.then = (ok: (v: unknown) => unknown) => ok({ data: t === 'calendar_events' ? events : t === 'tasks' ? [{ id: 'tk1', title: 'Standup', due_at: iso(11, 30), duration_min: 30 }] : [] }); return b; } }),
}));
vi.mock('@/lib/google/events', () => ({ createPrimaryEvent: (...a: [unknown]) => createPrimaryEvent(...a), updatePrimaryEvent: (...a: [string, unknown]) => updatePrimaryEvent(...a) }));
vi.mock('@/lib/domain/tasks', () => ({ createTask: (...a: [Record<string, unknown>]) => createTask(...a), updateTask: (...a: [string, unknown]) => updateTask(...a), getTaskOrThrow: async () => ({ id: 'tk1', title: 'Standup', due_date: '2026-12-04', due_at: iso(11, 30), duration_min: 30 }) }));
vi.mock('@/lib/domain/habits', () => ({ habitStatuses: async () => [{ id: 'hb', name: 'Stretch', due: true, skipped: false, missed: false, start_time: null, end_time: null }], habitDayTimes: async () => [], setHabitDayTime: (...a: unknown[]) => setHabitDayTime(...a) }));
vi.mock('@/lib/agent/resolver', () => ({ resolveRef: async (_r: string, o: { types: string[] }) => ({ kind: 'auto', pick: { id: o.types[0] === 'habit' ? 'hb' : 'tk1', title: o.types[0] === 'habit' ? 'Stretch' : 'Standup' }, options: [] }) }));

import { calendarTools2 } from '@/lib/agent/tools/calendar2';
const tool = (n: string) => calendarTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T03:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { hide = null; ltCalls.length = 0; createPrimaryEvent.mockClear(); updatePrimaryEvent.mockClear(); updateTask.mockClear(); createTask.mockClear(); setHabitDayTime.mockClear(); events = []; });

describe('calendar and schedule tools for the connector', () => {
  it('creates a timed event (default one hour), an all-day event, and rejects bad times', async () => {
    const r = await run('calendar_event_create', { title: 'Dentist', date: '2026-12-05', start: '16:00' });
    expect(createPrimaryEvent).toHaveBeenCalledWith(expect.objectContaining({ summary: 'Dentist', start: new Date('2026-12-05T10:30:00Z').toISOString(), end: new Date('2026-12-05T11:30:00Z').toISOString(), allDay: false }));
    expect((r.data as { before: { inverse: unknown[] } }).before.inverse).toEqual([{ op: 'event_remove', id: 'ev9' }]);
    await run('calendar_event_create', { title: 'Holiday', date: '2026-12-25' });
    expect(createPrimaryEvent).toHaveBeenLastCalledWith(expect.objectContaining({ allDay: true, start: '2026-12-25', end: '2026-12-25' }));
    expect((await run('calendar_event_create', { title: 'x', date: '2026-12-05', start: '16:00', end: '15:00' })).message).toMatch(/end must be after/);
    expect((await run('calendar_event_create', { title: 'x', date: '2026-12-05', end: '15:00' })).message).toMatch(/needs a start/);
  });
  it('update keeps the length when only the start changes, and asks when two events match', async () => {
    events = [{ google_event_id: 'ev1', summary: 'Lunch', starts_at: iso(13), ends_at: iso(14), all_day: false, can_edit: true }];
    await run('calendar_event_update', { ref: 'Lunch', start: '15:00' });
    const [, input] = updatePrimaryEvent.mock.calls[0] as [string, { start: string; end: string }];
    expect(input.end).toBe(iso(16));
    events = [events[0], { ...events[0], google_event_id: 'ev2' }];
    expect((await run('calendar_event_update', { ref: 'Lunch', title: 'x' })).message).toMatch(/Which event/);
    events = [{ ...events[0], can_edit: false }];
    expect((await run('calendar_event_update', { ref: 'Lunch', title: 'x' })).message).toMatch(/not your event/);
  });
  it('schedule_move_item moves one task to an exact time and keeps its length', async () => {
    const r = await run('schedule_move_item', { kind: 'task', ref: 'Standup', start: '16:00' });
    expect(updateTask).toHaveBeenCalledWith('tk1', { due_date: '2026-12-04', due_at: iso(16) });
    expect((r.data as { before: { inverse: { patch: { due_at: string } }[] } }).before.inverse[0].patch.due_at).toBe(iso(11, 30));
  });
  it('finds free time around the day', async () => {
    const r = await run('schedule_find_free_time', { from: '2026-12-04', duration_min: 120, earliest: '10:00', latest: '14:00' });
    expect((r.data as { days: { slots: string[] }[] }).days[0].slots).toEqual(['12:00-14:00']); // 10:00-11:30 is only 90 minutes
  });
  it('plan_day previews around existing items, then schedules tasks, new tasks and habit times in the breaks', async () => {
    const input = { date: '2026-12-04', start: '11:00', end: '16:30', items: [{ title: 'Write', minutes: 50 }, { title: 'Review', minutes: 50 }, { title: 'Ship', minutes: 50 }], habits_in_breaks: ['Stretch'] };
    const p = await run('schedule_plan_day', input);
    const d = p.data as { preview: boolean; layout: string[] };
    expect(d.preview).toBe(true);
    expect(d.layout[0]).toBe('12:00–12:50 Write'); // the 11:30 stand-up is in the way
    expect(d.layout.some((l) => l.includes('Stretch'))).toBe(true);
    expect(createTask).not.toHaveBeenCalled();
    const a = await run('schedule_plan_day', { ...input, apply: true });
    expect(createTask).toHaveBeenCalledTimes(3);
    expect(setHabitDayTime).toHaveBeenCalledTimes(1);
    expect((a.data as { before: { inverse: { op: string }[] } }).before.inverse.filter((o) => o.op === 'task_remove')).toHaveLength(3);
  });

  describe('planning over calendar events (ignore_events)', () => {
    const items = [{ title: 'Write', minutes: 50 }, { title: 'Review', minutes: 50 }];
    const base = { date: '2026-12-04', start: '12:00', end: '14:00', items };
    const sync = (id: string, summary: string, from: number, to: number) => ({ google_event_id: id, summary, starts_at: iso(from), ends_at: iso(to), all_day: false, can_edit: true });
    beforeEach(() => { events = [sync('e1', 'Team offsite', 11, 15), sync('e2', 'Dentist', 13, 14)]; });

    it('none (and the default) keeps events blocking, so nothing fits', async () => {
      for (const ignore_events of [undefined, 'none' as const]) {
        const d = (await run('schedule_plan_day', { ...base, ignore_events })).data as { layout: string[]; did_not_fit: string[]; overlaps_events: unknown[] };
        expect(d.did_not_fit).toEqual(['Write', 'Review']);
        expect(d.layout).toEqual([]);
        expect(d.overlaps_events).toEqual([]);
      }
    });
    it('all plans over every event and the preview names the events it overlaps', async () => {
      const p = await run('schedule_plan_day', { ...base, ignore_events: 'all' });
      const d = p.data as { preview: boolean; layout: string[]; did_not_fit: string[]; overlaps_events: { title: string; time: string }[] };
      expect(d.did_not_fit).toEqual([]);
      expect(d.layout[0]).toBe('12:00–12:50 Write');
      expect(d.overlaps_events.map((o) => o.title).sort()).toEqual(['Dentist', 'Team offsite']);
      expect(p.message).toMatch(/overlaps 2 event\(s\).*they stay as they are/);
    });
    it('a list ignores only the events it names (by title part or id) and says when a name matched nothing', async () => {
      const byTitle = (await run('schedule_plan_day', { ...base, ignore_events: ['offsite'] })).data as { layout: string[]; did_not_fit: string[]; overlaps_events: { title: string }[] };
      // the offsite is ignored but the dentist (13:00-14:00) still blocks: Write 12:00-12:50 fits, Review does not
      expect(byTitle.layout[0]).toBe('12:00–12:50 Write');
      expect(byTitle.did_not_fit).toEqual(['Review']);
      expect(byTitle.overlaps_events.map((o) => o.title)).toEqual(['Team offsite']);
      const byId = (await run('schedule_plan_day', { ...base, ignore_events: ['e1', 'e2', 'nothing like this'] })).data as { did_not_fit: string[]; ignore_entries_that_matched_nothing: string[] };
      expect(byId.did_not_fit).toEqual([]);
      expect(byId.ignore_entries_that_matched_nothing).toEqual(['nothing like this']);
    });
    it('applying never moves, edits or removes an event, and leaves undo records for what it did', async () => {
      const a = await run('schedule_plan_day', { ...base, ignore_events: 'all', apply: true });
      expect(updatePrimaryEvent).not.toHaveBeenCalled();
      expect(createPrimaryEvent).not.toHaveBeenCalled();
      expect(createTask).toHaveBeenCalledTimes(2);
      const ops = (a.data as { before: { inverse: { op: string }[] } }).before.inverse.map((o) => o.op);
      expect(ops).toEqual(['task_remove', 'task_remove']);
      expect(ops.some((o) => o.startsWith('event_'))).toBe(false);
    });
    it('rejects an empty list and a wrong word', () => {
      expect(tool('schedule_plan_day').schema.safeParse({ ...base, ignore_events: [] }).success).toBe(false);
      expect(tool('schedule_plan_day').schema.safeParse({ ...base, ignore_events: 'some' }).success).toBe(false);
    });
  });

  describe('events hidden by the sync switch', () => {
    it('are left out when finding free time and planning, and only then (nothing extra is asked when nothing is hidden)', async () => {
      await run('schedule_find_free_time', { from: '2026-12-04', duration_min: 60 });
      expect(ltCalls.filter((c) => c[0] === 'calendar_events' && c[2] === '2026-12-03T18:30:00.000Z')).toEqual([]);
      hide = '2026-12-03T18:30:00.000Z';
      await run('schedule_find_free_time', { from: '2026-12-04', duration_min: 60 });
      expect(ltCalls.filter((c) => c[0] === 'calendar_events' && c[2] === hide).length).toBeGreaterThan(0);
      ltCalls.length = 0;
      await run('schedule_plan_day', { date: '2026-12-04', start: '12:00', items: [{ title: 'A', minutes: 30 }] });
      expect(ltCalls.some((c) => c[0] === 'calendar_events' && c[2] === hide)).toBe(true);
    });
  });
});
