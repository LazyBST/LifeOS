import { describe, expect, it, vi, beforeEach } from 'vitest';

const data: Record<string, unknown[]> = {};
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => { const b: Record<string, unknown> = {}; for (const m of ['select', 'is', 'neq', 'gte', 'lt', 'lte', 'eq', 'or', 'order', 'limit']) b[m] = () => b; b.then = (ok: (v: unknown) => unknown) => ok({ data: data[t] ?? [] }); return b; } }),
}));
const updateTask = vi.fn(async () => ({}));
const updatePrimaryEvent = vi.fn(async () => ({}));
vi.mock('@/lib/domain/tasks', () => ({ updateTask: (...a: unknown[]) => (updateTask as (...x: unknown[]) => unknown)(...a) }));
vi.mock('@/lib/google/events', () => ({ updatePrimaryEvent: (...a: unknown[]) => (updatePrimaryEvent as (...x: unknown[]) => unknown)(...a) }));

import { scheduleTools } from '@/lib/agent/tools/schedule';
const shift = scheduleTools.find((t) => t.name === 'schedule_shift')!;
const ctx = { page: { route: '/', entity_type: 'none' as const }, channel: 'web' as const, recent: [], now: new Date() } as never;
// India time 10:00 = 04:30Z
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 4, h - 5, m - 30)).toISOString();

beforeEach(() => {
  updateTask.mockClear(); updatePrimaryEvent.mockClear();
  data.tasks = [
    { id: 't1', title: 'Gym', due_at: at(10), duration_min: 60, status: 'todo' },
    { id: 't2', title: 'Deep work', due_at: at(14), duration_min: 120, status: 'todo' },
    { id: 't3', title: 'Late call', due_at: at(22), duration_min: 60, status: 'todo' },
  ];
  data.calendar_events = [{ google_event_id: 'e1', summary: 'Lunch', starts_at: at(13), ends_at: at(14), all_day: false, can_edit: true }, { google_event_id: 'e2', summary: 'Not mine', starts_at: at(15), ends_at: at(16), all_day: false, can_edit: false }];
});

describe('schedule_shift', () => {
  it('previews without changing anything, and keeps what would run past midnight where it is', async () => {
    const r = await shift.handler(shift.schema.parse({ date: '2026-12-04', after: '09:00', minutes: 120 }), ctx);
    const d = r.data as { preview: boolean; move: { id: string; from: string; to: string }[]; stay: { id: string; why: string }[] };
    expect(d.preview).toBe(true);
    expect(d.move.map((m) => `${m.id} ${m.from}>${m.to}`)).toEqual(['t1 10:00>12:00', 'e1 13:00>15:00', 't2 14:00>16:00']);
    expect(d.stay.map((s) => s.id).sort()).toEqual(['e2', 't3']);
    expect(d.stay.find((s) => s.id === 't3')!.why).toMatch(/midnight/);
    expect(updateTask).not.toHaveBeenCalled();
    expect(updatePrimaryEvent).not.toHaveBeenCalled();
  });
  it('applies the move, skips what was asked, and stores the originals so it can be undone', async () => {
    const r = await shift.handler(shift.schema.parse({ date: '2026-12-04', minutes: 60, skip: ['t2'], apply: true }), ctx);
    expect(updateTask).toHaveBeenCalledTimes(2); // t1 and t3 (22:00 -> 23:00 still ends before midnight); t2 is skipped
    const calls = updateTask.mock.calls as unknown as [string, { due_at: string; due_date: string }][];
    expect(calls.map((c) => c[0])).toContain('t1');
    expect(calls.find((c) => c[0] === 't1')![1]).toMatchObject({ due_at: at(11), due_date: '2026-12-04' });
    const d = r.data as { before: { tasks: { id: string }[] } };
    expect(d.before.tasks.map((t) => t.id)).toContain('t1');
    expect(updatePrimaryEvent).toHaveBeenCalledTimes(1);
  });
  it('refuses a zero move', () => {
    expect(shift.schema.safeParse({ date: '2026-12-04', minutes: 0 }).success).toBe(false);
  });
});
