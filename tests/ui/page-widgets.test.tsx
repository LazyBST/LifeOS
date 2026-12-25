// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const act$ = vi.hoisted(() => ({ complete: vi.fn(), update: vi.fn(), create: vi.fn(), habit: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/actions/tasks', () => ({ completeTaskAction: act$.complete, updateTaskAction: act$.update, createTaskAction: act$.create }));
vi.mock('@/app/actions/habits', () => ({ setHabitDayAction: act$.habit }));
vi.mock('@/app/actions/goals', () => ({ createGoalAction: vi.fn() }));
vi.mock('@/app/actions/order', () => ({ saveOrderAction: vi.fn() }));
vi.mock('sonner', () => ({ toast: act$.toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { LiveProvider } from '@/components/page/live';
import { WidgetBoundary } from '@/components/page/WidgetFrame';
import { Widget } from '@/components/page/widgets';
import { WIDGETS, type WidgetSettings, type WidgetType } from '@/lib/page/doc';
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
  for (const f of [act$.complete, act$.update, act$.habit]) f.mockReset().mockResolvedValue({ ok: true, data: {} });
  act$.create.mockReset().mockResolvedValue({ ok: true, data: { id: 'new' } });
  act$.toast.success.mockReset(); act$.toast.error.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
