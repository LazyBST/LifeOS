import { describe, expect, it } from 'vitest';
import { filterByStatus, habitsFor, nextSteps, slipped, tasksFor, type AreaData, type WHabit, type WTask } from '@/lib/page/widget-data';

const TODAY = '2026-12-25';
let n = 0;
const t = (title: string, over: Partial<WTask> = {}): WTask => ({ id: title, title, status: 'todo', priority: 'P2', due_date: null, due_at: null, goal_id: null, project_id: null, parent_task_id: null, parent_title: null, project_title: null, sort_order: n++, subtasks: 0, doing: false, resting: false, habit: null, ...over });
const names = (l: { title: string }[]) => l.map((x) => x.title);

describe('the Tasks widget', () => {
  const list = [t('late old', { due_date: '2026-12-01' }), t('late new', { due_date: '2026-12-20' }), t('undated P0', { priority: 'P0' }), t('undated'), t('next week', { due_date: '2027-01-01' }), t('tomorrow', { due_date: '2026-12-26' }), t('today', { due_date: TODAY }), t('today 9:00', { due_date: TODAY, due_at: '2026-12-25T03:30:00Z' })];
  it('shows today, then what is coming, then undated, and what is overdue last', () => {
    expect(names(tasksFor(list, 'all', TODAY))).toEqual(['today 9:00', 'today', 'tomorrow', 'next week', 'undated P0', 'undated', 'late new', 'late old']);
  });
  it('each filter shows only its own', () => {
    expect(names(tasksFor(list, 'today', TODAY))).toEqual(['today 9:00', 'today']);
    expect(names(tasksFor(list, 'upcoming', TODAY))).toEqual(['tomorrow', 'next week']);
    expect(names(tasksFor(list, 'overdue', TODAY))).toEqual(['late new', 'late old']);
    expect(names(tasksFor(list, 'nodate', TODAY))).toEqual(['undated P0', 'undated']);
  });
  it('a subtask hides behind its parent, unless it has a day of its own or its parent is not open here', () => {
    const l = [t('parent'), t('child', { parent_task_id: 'parent', due_date: TODAY }), t('orphan', { parent_task_id: 'finished' })];
    expect(names(tasksFor(l, 'all', TODAY))).toEqual(['parent', 'orphan']);
    expect(names(tasksFor(l, 'today', TODAY))).toEqual(['child']);
  });
});

describe('the next step', () => {
  const steps = (l: WTask[], top: string[] = []) => nextSteps(l, top, TODAY).map((s) => `${s.task.title}: ${s.why}`);
  it('goes Top 3, today (timed first), in progress, coming or undated by priority, overdue, and paused work last', () => {
    expect(steps([t('paused P0', { priority: 'P0', resting: true }), t('late P0', { priority: 'P0', due_date: '2026-12-01' }), t('undated P2'), t('coming P1', { priority: 'P1', due_date: '2026-12-30' }), t('doing', { doing: true, due_date: '2026-12-02' }), t('today'  , { due_date: TODAY }), t('today timed', { due_date: TODAY, due_at: '2026-12-25T10:00:00Z' }), t('top 2'), t('top 1')], ['top 1', 'top 2']))
      .toEqual(['top 1: top3', 'top 2: top3', 'today timed: today', 'today: today', 'doing: doing', 'coming P1: coming', 'undated P2: coming', 'late P0: overdue', 'paused P0: resting']);
  });
  it('a task with open subtasks gives way to the first of them, once', () => {
    expect(steps([t('big', { due_date: TODAY }), t('second', { parent_task_id: 'big', sort_order: 9e9 }), t('first', { parent_task_id: 'big', sort_order: -1, doing: true })])).toEqual(['first: today']);
  });
  it('nothing open is no step', () => { expect(steps([])).toEqual([]); });
});

it('goal and project filters', () => {
  const l = ['active', 'paused', 'done', 'dropped', 'review'].map((status) => ({ status }));
  const f = (x: string) => filterByStatus(l, x).map((y) => y.status);
  expect(f('active')).toEqual(['active', 'review']); expect(f('paused')).toEqual(['paused']); expect(f('open')).toEqual(['active', 'paused', 'review']); expect(f('all')).toHaveLength(5);
});

it('habits due today, focus habits, and what slipped', () => {
  const h = (name: string, over: Partial<WHabit> = {}): WHabit => ({ id: name, name, emoji: null, kind: 'boolean', target: 1, unit: null, value: 0, mark: 'none', due: true, focus: false, streak: 0, week: '0 of 7', missed_on: null, linked: [], ...over });
  const l = [h('a'), h('b', { due: false, focus: true, missed_on: '2026-12-24' })];
  expect(habitsFor(l, 'today').map((x) => x.name)).toEqual(['a']); expect(habitsFor(l, 'focus').map((x) => x.name)).toEqual(['b']); expect(habitsFor(l, 'all')).toHaveLength(2);
  const d = { today: TODAY, tasks: { ok: true, data: [t('late', { due_date: '2026-12-24' }), t('fine')] }, habits: { ok: true, data: l } } as unknown as AreaData;
  expect(slipped(d)).toMatchObject({ tasks: [{ title: 'late' }], habits: [{ name: 'b' }] });
  expect(slipped({ ...d, tasks: { ok: false, error: 'x' }, habits: { ok: false, error: 'x' } })).toEqual({ tasks: [], habits: [] });
});
