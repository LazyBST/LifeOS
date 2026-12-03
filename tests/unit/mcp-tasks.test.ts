import { describe, expect, it, vi, beforeEach } from 'vitest';

const T = (o: Record<string, unknown> = {}) => ({ id: 't1', title: 'Write report', status: 'todo', priority: 'P2', due_date: '2026-12-04', due_at: null, duration_min: null, tags: [] as string[], notes_md: '', project_id: null, goal_id: null, parent_task_id: null, area_id: null, estimate_min: null, sort_order: 5, completed_at: null, ...o });
const updateTask = vi.fn(async (_id: string, _p: unknown) => T());
const completeTask = vi.fn(async (_id: string) => T());
const createTask = vi.fn(async (i: Record<string, unknown>) => T({ id: 'new1', title: i.title }));
let listed: ReturnType<typeof T>[] = [];
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: () => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'is', 'order']) b[m] = () => b; b.then = (ok: (v: unknown) => unknown) => ok({ data: [] }); return b; } }) }));
vi.mock('@/lib/domain/tasks', () => ({ getTaskOrThrow: async () => T(), updateTask: (...a: [string, unknown]) => updateTask(...a), completeTask: (...a: [string]) => completeTask(...a), createTask: (...a: [Record<string, unknown>]) => createTask(...a), listTasks: async () => listed }));
vi.mock('@/lib/domain/projects', () => ({ getProject: async () => ({ id: 'p1', goal_id: 'g1' }) }));
vi.mock('@/lib/agent/resolver', () => ({
  resolveRef: async (ref: string, o: { types: string[] }) => (ref === 'two' ? { kind: 'ask', options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } : { kind: 'auto', pick: { id: o.types[0] === 'project' ? 'p1' : 't1', title: o.types[0] === 'project' ? 'Deel' : 'Write report' }, options: [] }),
}));

import { taskTools2 } from '@/lib/agent/tools/tasks2';
const tool = (n: string) => taskTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T06:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { updateTask.mockClear(); completeTask.mockClear(); createTask.mockClear(); listed = [T(), T({ id: 't2', title: 'Second' })]; });

describe('task tools for the connector', () => {
  it('task_schedule sets day, time and length from start and end, and can clear', async () => {
    await run('task_schedule', { ref: 'x', date: '2026-12-05', start: '10:00', end: '11:30' });
    expect(updateTask).toHaveBeenCalledWith('t1', { due_date: '2026-12-05', due_at: '2026-12-05T04:30:00.000Z', duration_min: 90 });
    await run('task_schedule', { ref: 'x', clear: true });
    expect(updateTask).toHaveBeenLastCalledWith('t1', { due_date: null, due_at: null, duration_min: null });
    expect((await run('task_schedule', { ref: 'x', start: '10:00', end: '09:00' })).message).toMatch(/end must be after/);
    expect((await run('task_schedule', { ref: 'x', end: '09:00' })).message).toMatch(/needs a start/);
  });
  it('task_move wants exactly one destination, follows the project goal, and detaches', async () => {
    expect((await run('task_move', { ref: 'x' })).message).toMatch(/exactly one/);
    expect((await run('task_move', { ref: 'x', detach: true, project_ref: 'y' })).message).toMatch(/exactly one/);
    await run('task_move', { ref: 'x', project_ref: 'Deel' });
    expect(updateTask).toHaveBeenLastCalledWith('t1', { project_id: 'p1', goal_id: 'g1', parent_task_id: null });
    await run('task_move', { ref: 'x', detach: true });
    expect(updateTask).toHaveBeenLastCalledWith('t1', { project_id: null, goal_id: null, parent_task_id: null });
  });
  it('asks which task when the name is ambiguous', async () => {
    const r = await run('task_move', { ref: 'two', detach: true });
    expect(r.message).toMatch(/Which task/);
    expect(updateTask).not.toHaveBeenCalled();
  });
  it('bulk update previews, then changes every match and keeps what it replaced', async () => {
    const p = await run('task_bulk_update', { overdue: true, set_priority: 'P0' });
    expect(p.message).toMatch(/Preview only.*2 task/);
    expect(updateTask).not.toHaveBeenCalled();
    const a = await run('task_bulk_update', { overdue: true, set_priority: 'P0', add_tag: 'urgent', apply: true });
    expect(updateTask).toHaveBeenCalledTimes(2);
    expect(updateTask.mock.calls[0][1]).toEqual({ priority: 'P0', tags: ['urgent'] });
    const inv = (a.data as { before: { inverse: { op: string; patch: Record<string, unknown> }[] } }).before.inverse;
    expect(inv[0]).toMatchObject({ op: 'task_patch', patch: { priority: 'P2', tags: [] } });
    expect((await run('task_bulk_update', { overdue: true })).message).toMatch(/what to change/);
    expect((await run('task_bulk_update', { set_priority: 'P1' })).message).toMatch(/Say which tasks/);
  });
  it('bulk complete skips finished ones and previews first', async () => {
    listed = [T(), T({ id: 't2', status: 'done' })];
    expect((await run('task_bulk_complete', { project_ref: 'Deel' })).message).toMatch(/Would complete 1/);
    await run('task_bulk_complete', { project_ref: 'Deel', apply: true });
    expect(completeTask).toHaveBeenCalledTimes(1);
  });
  it('duplicate records every copy so undo can remove them, and add_note appends', async () => {
    const d = await run('task_duplicate', { ref: 'x' });
    expect(createTask.mock.calls[0][0]).toMatchObject({ title: 'Write report (copy)', due_date: null });
    expect((d.data as { before: { inverse: unknown[] } }).before.inverse).toEqual([{ op: 'task_remove', id: 'new1' }]);
    await run('task_add_note', { ref: 'x', text: 'call Ravi' });
    expect(updateTask).toHaveBeenLastCalledWith('t1', { notes_md: 'call Ravi' });
  });
});
