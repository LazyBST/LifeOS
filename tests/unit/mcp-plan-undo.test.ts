import { describe, expect, it, vi } from 'vitest';

const deleteTask = vi.fn(async (_id: string) => ({}));
const updateTask = vi.fn(async (_id: string, _p: unknown) => ({}));
const upsert = vi.fn();
const del = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: (t: string) => { const b: Record<string, unknown> = {}; b.eq = () => b; b.upsert = (...a: unknown[]) => { upsert(t, ...a); return b; }; b.delete = () => { del(t); return b; }; b.then = (ok: (v: unknown) => unknown) => ok({}); return b; } }) }));
vi.mock('@/lib/domain/goals', () => ({ deleteGoal: vi.fn(), restoreGoal: vi.fn(), updateGoal: vi.fn() }));
vi.mock('@/lib/domain/projects', () => ({ deleteProject: vi.fn(), restoreProject: vi.fn(), updateProject: vi.fn() }));
vi.mock('@/lib/domain/notes', () => ({ setNotes: vi.fn() }));
vi.mock('@/lib/domain/journal', () => ({ writeJournal: vi.fn() }));
vi.mock('@/lib/domain/books', () => ({ undoLogReading: vi.fn() }));
vi.mock('@/lib/domain/priorities', () => ({ setPriority: vi.fn() }));
vi.mock('@/lib/domain/improvement', () => ({ setImprovement: vi.fn() }));
vi.mock('@/lib/domain/reminders', () => ({ cancelReminder: vi.fn() }));
vi.mock('@/lib/domain/money', () => ({ deleteTransaction: vi.fn() }));
vi.mock('@/lib/domain/budgeting', () => ({ setBudget: vi.fn() }));
vi.mock('@/lib/domain/tasks', () => ({ deleteTask: (...a: [string]) => deleteTask(...a), restoreTask: vi.fn(), updateTask: (...a: [string, unknown]) => updateTask(...a) }));
vi.mock('@/lib/domain/habits', () => ({ archiveHabit: vi.fn(), linkHabit: vi.fn(), unlinkHabit: vi.fn(), updateHabit: vi.fn() }));
vi.mock('@/lib/google/events', () => ({ deletePrimaryEvent: vi.fn(), updatePrimaryEvent: vi.fn() }));

import { reverseOne } from '@/lib/agent/tools/undo';
import type { AgentAction } from '@/lib/types/db';

describe('undo of schedule_plan_day', () => {
  it('removes the tasks the plan created, puts back a moved task and the old habit time', async () => {
    const action = { id: 1, tool: 'schedule_plan_day', input: {}, after: {}, created_at: '', undone_at: null, before: { inverse: [
      { op: 'task_patch', id: 't1', patch: { due_date: '2026-12-03', due_at: null, duration_min: null } },
      { op: 'task_remove', id: 'new1' },
      { op: 'habit_day_time', habit_id: 'h1', day: '2026-12-04', row: { habit_id: 'h1', day: '2026-12-04', start_time: '07:00', end_time: null } },
      { op: 'habit_day_time', habit_id: 'h2', day: '2026-12-04', row: null },
    ] } } as unknown as AgentAction;
    const msg = await reverseOne(action);
    expect(msg).toMatch(/Undid schedule_plan_day: put back 4 change/);
    expect(deleteTask).toHaveBeenCalledWith('new1');
    expect(updateTask).toHaveBeenCalledWith('t1', { due_date: '2026-12-03', due_at: null, duration_min: null });
    expect(upsert).toHaveBeenCalledWith('habit_day_times', expect.objectContaining({ habit_id: 'h1', start_time: '07:00' }), expect.anything());
    expect(del).toHaveBeenCalledWith('habit_day_times'); // h2 had no override before, so it is removed again
  });
});
