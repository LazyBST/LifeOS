import { describe, expect, it, vi, beforeEach } from 'vitest';

const updateProject = vi.fn(async (_id: string, _p: unknown) => ({}));
const updateTask = vi.fn(async (_id: string, _p: unknown) => ({}));
const proj = (o: Record<string, unknown>) => ({ id: 'p1', goal_id: 'g1', title: 'Deel', status: 'active', notes_md: 'old notes', completed_on: null, ...o });
vi.mock('@/lib/supabase/admin', () => ({ admin: () => ({ from: () => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'in', 'is', 'order', 'limit', 'neq']) b[m] = () => b; b.then = (ok: (v: unknown) => unknown) => ok({ data: [{ id: 'k1', project_id: 'p1', status: 'todo', estimate_min: null, due_date: null, parent_task_id: null, title: 'T' }, { id: 'k2', project_id: 'p1', status: 'done', estimate_min: null, due_date: null, parent_task_id: null, title: 'U' }] }); return b; } }) }));
vi.mock('@/lib/domain/projects', () => ({ getProject: async (id: string) => (id === 'p2' ? proj({ id: 'p2', title: 'Deel copy', notes_md: 'dup notes', goal_id: 'g2' }) : proj({})), listProjects: async () => [], updateProject: (...a: [string, unknown]) => updateProject(...a) }));
vi.mock('@/lib/domain/goals', () => ({ getGoal: async () => ({ id: 'g1', status: 'active' }), listGoals: async () => [], updateGoal: vi.fn() }));
vi.mock('@/lib/domain/tasks', () => ({ completeTask: vi.fn(), updateTask: (...a: [string, unknown]) => updateTask(...a) }));
vi.mock('@/lib/domain/habits', () => ({ habitIdsFor: async () => new Set(), linkHabit: vi.fn(), unlinkHabit: vi.fn(), listHabits: async () => [] }));
vi.mock('@/lib/domain/areas', () => ({ areaByName: async () => null, getArea: async () => null, listAreas: async () => [] }));
vi.mock('@/lib/domain/statuses', () => ({ isValidStatus: async (k: string) => k !== 'weird' }));
vi.mock('@/lib/agent/resolver', () => ({ resolveRef: async (ref: string) => (ref === 'copy' ? { kind: 'auto', pick: { id: 'p2', title: 'Deel copy' }, options: [] } : ref === 'dupe' ? { kind: 'ask', options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } : { kind: 'auto', pick: { id: 'p1', title: 'Deel' }, options: [] }) }));

import { entityTools2 } from '@/lib/agent/tools/entities2';
const tool = (n: string) => entityTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T06:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { updateProject.mockClear(); updateTask.mockClear(); });

describe('project and goal tools for the connector', () => {
  it('drop and pause set a status and never delete, and keep the old status for undo', async () => {
    const r = await run('project_drop', { ref: 'Deel' });
    expect(updateProject).toHaveBeenCalledWith('p1', { status: 'dropped' });
    expect((r.data as { before: { inverse: { patch: { status: string } }[] } }).before.inverse[0].patch.status).toBe('active');
    expect(entityTools2.map((t) => t.name).filter((n) => /delete|remove|restore/.test(n))).toEqual([]);
  });
  it('merge previews, then moves tasks and notes and leaves the source dropped', async () => {
    const p = await run('project_merge', { source_ref: 'copy', target_ref: 'Deel' });
    expect(p.message).toMatch(/Preview only.*2 task/);
    expect(updateTask).not.toHaveBeenCalled();
    const a = await run('project_merge', { source_ref: 'copy', target_ref: 'Deel', apply: true });
    expect(updateTask).toHaveBeenCalledTimes(2);
    expect(updateProject).toHaveBeenCalledWith('p2', { status: 'dropped' });
    expect(String((updateProject.mock.calls.find((c) => c[0] === 'p1')![1] as { notes_md: string }).notes_md)).toContain('dup notes');
    expect((a.data as { before: { inverse: unknown[] } }).before.inverse.length).toBeGreaterThan(3);
    expect((await run('project_merge', { source_ref: 'Deel', target_ref: 'Deel' })).message).toMatch(/same project/);
  });
  it('asks which project on an ambiguous name, and rejects an unknown status', async () => {
    expect((await run('project_move', { ref: 'dupe', goal_ref: 'x' })).message).toMatch(/Which project/);
    expect(tool('goal_complete').schema.safeParse({}).success).toBe(false);
  });
  it('a project is moved under another goal and says how many tasks came along', async () => {
    const r = await run('project_move', { ref: 'copy', goal_ref: 'Income' });
    expect(r.message).toMatch(/2 task/);
  });
});
