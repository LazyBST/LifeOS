import { describe, expect, it, vi, beforeEach } from 'vitest';

const T = (id: string, p: string, due: string, mins: number | null = 60) => ({ id, title: 'Task ' + id, priority: p, due_date: due, due_at: null, duration_min: mins, estimate_min: null, original_due_date: null, status: 'todo' });
let overdue: ReturnType<typeof T>[] = [];
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: (t: string) => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'neq', 'is', 'gte', 'lt', 'lte', 'in', 'order', 'limit']) b[m] = () => b; b.then = (ok: (v: unknown) => unknown) => ok({ data: t === 'tasks' ? overdue : [] }); return b; } }) }));
const updateTask = vi.fn(async (_id: string, _p: unknown) => ({}));
vi.mock('@/lib/domain/tasks', () => ({ updateTask: (...a: [string, unknown]) => updateTask(...a) }));
vi.mock('@/lib/domain/habits', () => ({ habitStatuses: async () => [{ id: 'h', name: 'Gym', due: true, done: true, missed: false, skipped: false, current_streak: 3 }] }));
vi.mock('@/lib/domain/priorities', () => ({ getPriorities: async () => [{ text: 'Ship', done: true }, null, null] }));
vi.mock('@/lib/domain/goals', () => ({ listGoals: async () => [] }));
vi.mock('@/lib/domain/budgeting', () => ({ budgetStatus: async () => ({ ready: true, rows: [{ category: 'Food', budget: 5000, spent: 4200 }] }) }));
vi.mock('@/lib/agent/tools/calendar2', () => ({ itemsOn: async (d: string) => (d === '2026-12-04' ? [{ kind: 'event', id: 'e', title: 'Offsite', start: 9 * 60, end: 20 * 60 }] : []) }));
vi.mock('@/lib/agent/tools/money2', () => ({ spentOn: async () => ({ total: 45050, count: 2 }), incomeBetween: async () => 1000000, upcomingBills: async () => ({ items: [{ name: 'Rent', kind: 'expense', amount: '20000.00', date: '2026-12-05', overdue: false }], out: 2000000, in: 0 }) }));

import { reviewTools } from '@/lib/agent/tools/review';
const tool = (n: string) => reviewTools.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T03:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { updateTask.mockClear(); overdue = [T('a', 'P2', '2026-12-01'), T('b', 'P0', '2026-12-02'), T('c', 'P1', '2026-11-30')]; });

describe('reviews and overdue rescheduling for the connector', () => {
  it('the daily review includes the money side in exact rupees', async () => {
    const r = await run('daily_review', {});
    const d = r.data as { money: { spent: string; income_received: string; budget_left_this_month: string; budget_warnings: string[]; upcoming_bills: { going_out: string } }; habits: { done: string[] } };
    expect(d.money).toMatchObject({ spent: '450.50', income_received: '10000.00', budget_left_this_month: '800.00' });
    expect(d.money.budget_warnings).toEqual(['Food 84%']);
    expect(d.money.upcoming_bills.going_out).toBe('20000.00');
    expect(d.habits.done).toEqual(['Gym']);
    expect(r.message).toMatch(/Spent ₹450.50/);
  });
  it('overdue_reschedule puts the most important first, skips a full day, and previews before applying', async () => {
    const p = await run('overdue_reschedule', { days: 3, max_minutes_per_day: 120 });
    const d = p.data as { preview: boolean; days: { date: string; tasks: string[] }[] };
    expect(d.preview).toBe(true);
    expect(d.days[0]).toEqual({ date: '2026-12-05', tasks: ['Task b', 'Task c'] }); // today is fully booked (offsite); P0 first, two 60-minute tasks fit in 120
    expect(d.days[1]).toEqual({ date: '2026-12-06', tasks: ['Task a'] });
    expect(updateTask).not.toHaveBeenCalled();
    const a = await run('overdue_reschedule', { days: 3, max_minutes_per_day: 120, apply: true });
    expect(updateTask).toHaveBeenCalledTimes(3);
    expect(updateTask).toHaveBeenCalledWith('b', expect.objectContaining({ due_date: '2026-12-05', due_at: null, original_due_date: '2026-12-02' }));
    expect((a.data as { before: { inverse: { patch: { due_date: string } }[] } }).before.inverse[0].patch.due_date).toBe('2026-12-02');
  });
  it('says so when nothing is overdue', async () => {
    overdue = [];
    expect((await run('overdue_reschedule', {})).message).toMatch(/Nothing is overdue/);
  });
});
