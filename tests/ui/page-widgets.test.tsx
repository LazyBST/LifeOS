// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const act$ = vi.hoisted(() => ({ complete: vi.fn(), update: vi.fn(), create: vi.fn(), move: vi.fn(), project: vi.fn(), habit: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/actions/tasks', () => ({ completeTaskAction: act$.complete, updateTaskAction: act$.update, createTaskAction: act$.create, moveTaskAction: act$.move }));
vi.mock('@/app/actions/projects', () => ({ updateProjectAction: act$.project }));
vi.mock('@/app/actions/habits', () => ({ setHabitDayAction: act$.habit }));
vi.mock('@/app/actions/goals', () => ({ createGoalAction: vi.fn() }));
vi.mock('@/app/actions/order', () => ({ saveOrderAction: vi.fn() }));
vi.mock('sonner', () => ({ toast: act$.toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { LiveProvider } from '@/components/page/live';
import { WidgetBoundary } from '@/components/page/WidgetFrame';
import { Widget } from '@/components/page/widgets';
import { KNOWN_BLOCKS } from '@/components/page/schema';
import { CardsContext } from '@/components/page/widgets/cards';
import { WIDGETS, defaultPage, offeredOn, type PageOwner, type WidgetSettings, type WidgetType } from '@/lib/page/doc';
import type { AreaData, WTask } from '@/lib/page/widget-data';

const AREA = 'a1', TODAY = '2026-12-25';
const task = (id: string, over: Partial<WTask> = {}): WTask => ({ id, title: id, status: 'todo', priority: 'P2', due_date: null, due_at: null, goal_id: null, project_id: null, parent_task_id: null, parent_title: null, project_title: null, sort_order: 0, subtasks: 0, doing: false, resting: false, habit: null, ...over });
let server: AreaData, calls: number;
const actions = { up: vi.fn(), down: vi.fn(), duplicate: vi.fn(), remove: vi.fn() };
const W = ({ type, over = {}, onSettings = () => {} }: { type: WidgetType; over?: Partial<WidgetSettings>; onSettings?: (p: Partial<WidgetSettings>) => void }) => { const d = WIDGETS[type]; return <Widget type={type} settings={{ areaId: AREA, filter: d.filter, limit: d.limit, collapsed: d.collapsed, ...over }} onSettings={onSettings} actions={actions} />; };
const show = (ui: React.ReactNode) => render(<LiveProvider>{ui}</LiveProvider>);

beforeEach(() => {
  calls = 0;
  server = {
    today: TODAY, top3: [], tasks: { ok: true, data: [task('Write'), task('Old', { due_date: '2026-12-01' })] }, goals: { ok: true, data: { goals: [], order: [] } }, projects: { ok: true, data: [] }, progress: { ok: true, data: { pct: 0, color: '#000', rows: [] } },
    habits: { ok: true, data: [{ id: 'h', name: 'Gym', emoji: null, kind: 'boolean', target: 1, unit: null, value: 0, mark: 'none', due: true, focus: false, streak: 2, week: '1 of 5', missed_on: '2026-12-24', linked: [] }] },
  };
  vi.stubGlobal('fetch', vi.fn(async () => { calls++; return { json: async () => ({ ok: true, data: structuredClone(server) }) }; }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const f of [act$.complete, act$.update, act$.habit, act$.move, act$.project]) f.mockReset().mockResolvedValue({ ok: true, data: {} });
  act$.create.mockReset().mockResolvedValue({ ok: true, data: { id: 'new' } });
  act$.toast.success.mockReset(); act$.toast.error.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('the editor knows every widget, and every page starts only with widgets that belong on it', () => {
  for (const t of Object.keys(WIDGETS)) expect(KNOWN_BLOCKS.has(t), t).toBe(true);
  for (const owner of ['area', 'goal', 'project', 'task', 'journal'] as PageOwner[]) for (const b of defaultPage('x', owner)) { expect(KNOWN_BLOCKS.has(b.type)).toBe(true); if (b.type in WIDGETS) expect(offeredOn(b.type as WidgetType, owner), `${b.type} on ${owner}`).toBe(true); }
});

describe('on a goal, project, task or journal day', () => {
  const at = (type: WidgetType, areaId: string) => <W type={type} over={{ areaId }} />;
  it.each([['goal:g1', '/api/pages/goal/g1/widgets', { goal_id: 'g1' }], ['project:p1', '/api/pages/project/p1/widgets', { project_id: 'p1' }], ['task:t1', '/api/pages/task/t1/widgets', { parent_task_id: 't1' }], ['all', expect.stringMatching(/^\/api\/pages\/journal\/.*\/widgets$/), {}]])('%s: tasks come from there, and a new one is added there', async (scope, url, belongs) => {
    show(at('lifeTasks', scope));
    const box = await screen.findByRole('textbox', { name: scope.startsWith('task') ? 'Add a subtask' : 'Add a task' });
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(url, expect.anything());
    expect(screen.getByRole('region', { name: scope.startsWith('task') ? 'Subtasks' : 'Tasks' })).toBeTruthy();
    fireEvent.change(box, { target: { value: 'New' } }); fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(act$.create).toHaveBeenCalledWith({ title: 'New', ...belongs, due_date: null }, { quiet: true }));
  });
  it('the page’s own cards sit in their widgets, without asking for data; elsewhere they say so', () => {
    const { rerender } = render(<LiveProvider><CardsContext.Provider value={{ lifeBooks: <p>Atomic Habits</p>, lifeHabits: <p>Linked: Gym</p> }}><W type="lifeBooks" over={{ areaId: 'goal:g1', collapsed: false }} />{at('lifeHabits', 'goal:g1')}</CardsContext.Provider></LiveProvider>);
    expect(screen.getByText('Atomic Habits')).toBeTruthy(); expect(screen.getByText('Linked: Gym')).toBeTruthy(); expect(calls).toBe(0);
    rerender(<LiveProvider><W type="lifeBooks" over={{ areaId: 'goal:g1', collapsed: false }} /></LiveProvider>);
    expect(screen.getByText(/belongs to another page/)).toBeTruthy();
  });
});

it('all widgets of a page share one request', async () => {
  show(<><W type="lifeTasks" /><W type="lifeHabits" /><W type="lifeGoals" /><W type="lifeProjects" /><W type="lifeNext" /><W type="lifeOverdue" /></>);
  await screen.findByRole('checkbox', { name: /Gym today/ });
  expect(calls).toBe(1);
  expect(screen.getByText('No goals in this area yet.')).toBeTruthy(); // its own empty state
});

it('overdue and missed is folded and shows only a count', async () => {
  show(<W type="lifeOverdue" />);
  const s = await screen.findByRole('region', { name: 'Overdue and missed' });
  await waitFor(() => expect(within(s).getByText('2')).toBeTruthy());
  expect(within(s).queryByText('Old')).toBeNull();
});

describe('ticking', () => {
  it('shows at once, refreshes the other widgets, and Undo sends the status it had', async () => {
    server.tasks = { ok: true, data: [task('Write', { status: 'doing' })] };
    show(<><W type="lifeTasks" /><W type="lifeHabits" /></>);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Complete Write' }));
    expect(screen.getByRole('checkbox', { name: 'Reopen Write' })).toBeTruthy();
    if (server.habits.ok) Object.assign(server.habits.data[0], { mark: 'done', streak: 3 });
    server.tasks = { ok: true, data: [] };
    await screen.findByRole('checkbox', { name: 'Gym today: done' }); // the linked habit followed
    expect(screen.getByRole('checkbox', { name: 'Reopen Write' })).toBeTruthy(); // still in view
    expect(act$.complete).toHaveBeenCalledWith('Write', { quiet: true });
    await act(async () => { act$.toast.success.mock.calls[0][1].action.onClick(); });
    expect(act$.update).toHaveBeenCalledWith('Write', { status: 'doing' }, { quiet: true });
  });
  it('a refused tick goes back and says why', async () => {
    act$.complete.mockResolvedValue({ ok: false, error: 'Please sign in again.' });
    show(<W type="lifeTasks" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Complete Write' }));
    await waitFor(() => expect(act$.toast.error).toHaveBeenCalledWith('Please sign in again.'));
    expect(screen.getByRole('checkbox', { name: 'Complete Write' })).toBeTruthy();
  });
  it('a habit ticks and clears today', async () => {
    show(<W type="lifeHabits" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Gym today: not done' }));
    await waitFor(() => expect(act$.habit).toHaveBeenCalledWith('h', TODAY, 'done', { quiet: true }));
  });
});

describe('adding a task', () => {
  it('Enter adds it, and it is shown even when the list is longer than the limit', async () => {
    show(<W type="lifeTasks" over={{ limit: 1 }} />);
    const box = await screen.findByRole('textbox', { name: 'Add a task' });
    server.tasks = { ok: true, data: [task('Write', { priority: 'P0' }), task('Mid', { priority: 'P1' }), task('new', { title: 'Buy tea', priority: 'P3' })] };
    fireEvent.change(box, { target: { value: ' Buy tea ' } }); fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(act$.create).toHaveBeenCalledWith({ title: 'Buy tea', area_id: AREA, due_date: null }, { quiet: true }));
    await screen.findByRole('checkbox', { name: 'Complete Buy tea' });
    expect(screen.queryByText('Mid')).toBeNull(); expect((box as HTMLInputElement).value).toBe('');
  });
  it('gives the words back when it could not be saved', async () => {
    act$.create.mockRejectedValue(new Error('offline'));
    show(<W type="lifeTasks" />);
    const box = await screen.findByRole('textbox', { name: 'Add a task' });
    fireEvent.change(box, { target: { value: 'Keep me' } }); fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect((box as HTMLInputElement).value).toBe('Keep me'));
  });
});

describe('when something goes wrong', () => {
  it('one part that failed says so in its own widget, and can be tried again', async () => {
    server.habits = { ok: false, error: 'habits is down' };
    show(<><W type="lifeHabits" /><W type="lifeTasks" /></>);
    expect((await screen.findByRole('alert')).textContent).toMatch(/habits is down/);
    expect(screen.getByRole('checkbox', { name: 'Complete Write' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(calls).toBe(2));
  });
  it('a widget that crashes stays in its own box', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Bad = () => { throw new Error('boom'); };
    render(<><p>my text</p><WidgetBoundary name="Bad"><Bad /></WidgetBoundary></>);
    expect(screen.getByText('my text')).toBeTruthy(); expect(screen.getByRole('alert').textContent).toMatch(/ran into a problem/);
    quiet.mockRestore();
  });
});

it('folding is a setting, and long lists come in parts', async () => {
  const onSettings = vi.fn();
  server.tasks = { ok: true, data: Array.from({ length: 40 }, (_, i) => task(`T${String(i).padStart(2, '0')}`, { sort_order: i })) };
  show(<W type="lifeTasks" onSettings={onSettings} />);
  await screen.findByText('T00');
  expect(screen.getAllByRole('checkbox')).toHaveLength(10);
  fireEvent.click(screen.getByRole('button', { name: 'Show more (30)' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: /^Tasks/, expanded: true }));
  expect(onSettings).toHaveBeenCalledWith({ collapsed: true });
});

describe('the board view', () => {
  const column = (key: string) => document.querySelector<HTMLElement>(`[data-column="${key}"]`)!;
  const cards = (key: string) => [...column(key).querySelectorAll('[data-card]')].map((c) => c.getAttribute('data-card'));
  const moveTo = async (title: string, label: string) => { fireEvent.click(screen.getByRole('button', { name: `Move ${title} to` })); fireEvent.click(await screen.findByRole('menuitem', { name: label })); };
  const undo = () => act(async () => { act$.toast.success.mock.calls.at(-1)![1].action.onClick(); });
  const project = (id: string, status = 'active') => ({ id, goal_id: 'g', title: id, emoji: null, status, pct: 40, open: 2 });

  it('list is the default; the switch is a setting of the block, and only Tasks and Projects have it', async () => {
    const onSettings = vi.fn();
    show(<><W type="lifeTasks" onSettings={onSettings} /><W type="lifeHabits" /></>);
    expect((await screen.findByRole('button', { name: 'List' })).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('button', { name: 'Board' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(onSettings).toHaveBeenCalledWith({ view: 'board' });
  });
  it('a column per status, the widget’s own filter and limit, and a count of the rest', async () => {
    server.tasks = { ok: true, data: [...Array.from({ length: 8 }, (_, i) => task(`T${i}`, { sort_order: i, due_date: TODAY })), task('Doing', { status: 'doing', due_date: TODAY }), task('Later', { due_date: '2027-01-01' })] };
    show(<W type="lifeTasks" over={{ view: 'board', filter: 'today', limit: 5 }} />);
    await screen.findByText('Doing');
    expect([...document.querySelectorAll('[data-column]')].map((c) => c.getAttribute('data-column'))).toEqual(['todo', 'doing', 'review', 'done']);
    expect(cards('todo')).toEqual(['T0', 'T1', 'T2', 'T3', 'T4']); expect(cards('doing')).toEqual(['Doing']);
    expect(screen.queryByText('Later')).toBeNull();
    fireEvent.click(within(column('todo')).getByRole('button', { name: '+3 more' }));
    expect(cards('todo')).toHaveLength(8);
  });
  it('“Move to” changes the status through the task functions, and Undo sends it back', async () => {
    show(<W type="lifeTasks" over={{ view: 'board' }} />);
    await screen.findByText('Write'); await moveTo('Write', 'In progress');
    expect(cards('doing')).toEqual(['Write']);
    await waitFor(() => expect(act$.move).toHaveBeenCalledWith('Write', 'doing', undefined, { quiet: true }));
    await waitFor(() => expect(act$.toast.success).toHaveBeenCalled()); await undo();
    expect(act$.move).toHaveBeenLastCalledWith('Write', 'todo', 0, { quiet: true });
  });
  it('to Done finishes the task (so a linked habit follows), and it can be moved out again', async () => {
    show(<W type="lifeTasks" over={{ view: 'board' }} />);
    await screen.findByText('Write'); server.tasks = { ok: true, data: [] };
    await moveTo('Write', 'Done');
    await waitFor(() => expect(act$.complete).toHaveBeenCalledWith('Write', { quiet: true })); expect(act$.move).not.toHaveBeenCalled();
    await waitFor(() => expect(cards('done')).toEqual(['Write']));
    await moveTo('Write', 'In review');
    expect(cards('review')).toEqual(['Write']);
    await waitFor(() => expect(act$.move).toHaveBeenCalledWith('Write', 'review', undefined, { quiet: true }));
  });
  it('a refused move goes back', async () => {
    act$.move.mockResolvedValue({ ok: false, error: 'No.' });
    show(<W type="lifeTasks" over={{ view: 'board' }} />);
    await screen.findByText('Write'); await moveTo('Write', 'In progress');
    await waitFor(() => expect(act$.toast.error).toHaveBeenCalledWith('No.')); expect(cards('todo')).toContain('Write');
  });
  it('projects: asks before completing or dropping one, not before pausing; a moved one stays in view', async () => {
    server.projects = { ok: true, data: [project('Site'), project('Old', 'paused')] };
    show(<W type="lifeProjects" over={{ view: 'board' }} />);
    await screen.findByText('Site');
    expect(cards('paused')).toEqual([]); expect(within(column('paused')).getByText('1 hidden by “Active”')).toBeTruthy();
    for (const [label, ask, yes, status] of [['Done', /Complete “Site”/, 'Complete project', 'done'], ['Dropped', /Drop “Site”/, 'Drop project', 'dropped']] as const) {
      act$.project.mockClear();
      await moveTo('Site', label);
      const dialog = await screen.findByRole('dialog', { name: ask });
      expect(dialog.textContent).toMatch(/2 open tasks stay open/); expect(act$.project).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); expect(act$.project).not.toHaveBeenCalled(); expect(cards('active')).toEqual(['Site']);
      await moveTo('Site', label);
      fireEvent.click(await screen.findByRole('button', { name: yes }));
      await waitFor(() => expect(act$.project).toHaveBeenCalledWith('Site', { status }, { quiet: true }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); await waitFor(() => expect(cards('active')).toEqual(['Site'])); // the test server still says active
    }
    await moveTo('Site', 'Paused');
    await waitFor(() => expect(act$.project).toHaveBeenLastCalledWith('Site', { status: 'paused' }, { quiet: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
