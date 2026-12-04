import { describe, expect, it, vi, beforeEach } from 'vitest';

const rows: Record<string, unknown[]> = {};
let errorFor: string | null = null;
const queue: Record<string, unknown[][]> = {}; // successive answers for one table, when a test needs different ones
const seg = (id: string, run: string, kind: 'work' | 'break', label: string, start: string, sec: number, completed = true) => ({ id, run_id: run, kind, label, planned_sec: sec, actual_sec: sec, completed, started_at: start, ended_at: new Date(Date.parse(start) + sec * 1000).toISOString(), day: '2026-12-04' });
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'gte', 'lte', 'in', 'ilike', 'order', 'limit']) b[m] = () => b;
    b.maybeSingle = async () => ({ data: (queue[t]?.length ? queue[t].shift()! : rows[t] ?? [])[0] ?? null });
    b.then = (ok: (v: unknown) => unknown) => ok(errorFor === t ? { data: null, error: { message: `relation "${t}" does not exist` } } : { data: queue[t]?.length ? queue[t].shift() : rows[t] ?? [], error: null });
    return b;
  } }),
}));
let run: { timer: Record<string, unknown> | null; ver: number } = { timer: null, ver: 3 };
const saveRun = vi.fn(async (_t: unknown, _v: number, _op: string) => ({ ok: true as const, ver: 4 }));
const logSegment = vi.fn(async (_s: unknown) => undefined);
vi.mock('@/lib/domain/pomodoro', () => ({ getRun: async () => run, saveRun: (...a: [unknown, number, string]) => saveRun(...a), logSegment: (...a: [unknown]) => logSegment(...a) }));
vi.mock('@/lib/domain/tasks', () => ({
  getTaskOrThrow: async () => ({ id: 'tk', title: 'Sandbox', status: 'doing', priority: 'P1', due_date: '2026-12-10', due_at: null, duration_min: null, estimate_min: 120, tags: [], notes_md: 'n' }),
  breadcrumbFor: async () => ({ path: 'Income > Deel' }), listSubtasks: async () => [{ id: 's1', title: 'a', status: 'done' }, { id: 's2', title: 'b', status: 'todo' }],
}));
vi.mock('@/lib/agent/resolver', () => ({
  resolveRef: async (ref: string, o: { types: string[] }) => (ref === 'two' ? { kind: 'ask', options: [{ id: 'a', title: 'Sandbox A' }, { id: 'b', title: 'Sandbox B' }] } : o.types[0] === 'project' ? { kind: 'auto', pick: { id: 'p1', title: 'Deel' }, options: [] } : { kind: 'auto', pick: { id: 'tk', title: 'Sandbox' }, options: [] }),
}));

import { pomodoroTools } from '@/lib/agent/tools/pomodoro2';
const tool = (n: string) => pomodoroTools.find((t) => t.name === n)!;
const NOW = new Date('2026-12-04T09:00:00Z');
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: NOW } as never;
const call = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);

beforeEach(() => {
  for (const k of Object.keys(rows)) delete rows[k];
  for (const k of Object.keys(queue)) delete queue[k];
  errorFor = null; run = { timer: null, ver: 3 }; saveRun.mockClear(); logSegment.mockClear();
  rows.pomodoro_segments = [
    seg('1', 'r1', 'work', 'Sandbox', '2026-12-04T04:00:00Z', 1500), seg('2', 'r1', 'break', 'Break', '2026-12-04T04:25:00Z', 300),
    seg('3', 'r1', 'work', 'Sandbox', '2026-12-04T04:30:00Z', 1200, false), seg('4', 'r1', 'break', 'Break', '2026-12-04T04:50:00Z', 600),
    seg('5', 'r2', 'work', 'Write report', '2026-12-04T06:00:00Z', 3000), seg('6', 'r3', 'work', 'Focus time', '2026-12-04T08:00:00Z', 600),
  ];
  rows.tasks = [{ title: 'Sandbox' }];
});

describe('pomodoro_sessions', () => {
  it('lists sessions with task, India-time start and end, type and minutes, and totals per task', async () => {
    const r = await call('pomodoro_sessions', { from: '2026-12-04' });
    const d = r.data as { totals: { focus_min: number; tasks: { task: string; focus_min: number; break_min: number; breaks: number }[] }; sessions: { items: { task: string; kind: string; start: string; end: string; minutes: number }[] }; matched_by_name: boolean };
    expect(d.matched_by_name).toBe(true);
    expect(d.totals.tasks.find((t) => t.task === 'Sandbox')).toMatchObject({ focus_min: 45, break_min: 15, breaks: 2 });
    expect(d.sessions.items[0]).toMatchObject({ task: '(no task)', kind: 'focus', start: '13:30', end: '13:40', minutes: 10 }); // newest first; 08:00Z is 13:30 IST
    expect(r.message).toMatch(/105 focus min.*3 tasks/);
  });
  it('a task filter keeps its focus sessions and its breaks only', async () => {
    const r = await call('pomodoro_sessions', { task: 'Sandbox', from: '2026-12-04' });
    expect(r.message).toMatch(/^Sandbox: 45 focus min and 15 break min over 2 sessions and 2 breaks/);
    expect((r.data as { sessions: { total: number } }).sessions.total).toBe(4);
  });
  it('a project filter uses the project\'s task names; the kind filter only changes the list', async () => {
    rows.tasks = [{ title: 'Write report' }];
    const r = await call('pomodoro_sessions', { project: 'Deel', from: '2026-12-04', kind: 'focus' });
    expect(r.message).toMatch(/^Deel: 50 focus min/);
    const both = await call('pomodoro_sessions', { task: 'Sandbox', from: '2026-12-04', kind: 'break' });
    expect((both.data as { sessions: { items: unknown[] }; totals: { focus_min: number } }).sessions.items).toHaveLength(2);
    expect((both.data as { totals: { focus_min: number } }).totals.focus_min).toBe(45); // totals still cover both
  });
  it('says so when there is nothing, asks when a task name is ambiguous, rejects bad ranges, explains a missing table', async () => {
    rows.pomodoro_segments = [];
    expect((await call('pomodoro_sessions', {})).message).toMatch(/No focus sessions on 2026-12-04/);
    expect((await call('pomodoro_sessions', { task: 'two' })).message).toMatch(/Which task/);
    expect((await call('pomodoro_sessions', { from: '2026-12-05', to: '2026-12-01' })).message).toMatch(/Could not understand/);
    expect((await call('pomodoro_sessions', { from: '2026-01-01', to: '2026-12-01' })).message).toMatch(/at most about three months/);
    errorFor = 'pomodoro_segments';
    expect((await call('pomodoro_sessions', {})).message).toMatch(/0019_pomodoro/);
  });
  it('warns that two tasks with one name are counted together', async () => {
    rows.tasks = [{ id: 'a' }, { id: 'b' }];
    const r = await call('pomodoro_sessions', { task: 'Sandbox', from: '2026-12-04' });
    expect((r.data as { notes: string[] }).notes[0]).toMatch(/More than one task is called "Sandbox"/);
  });
});

describe('task_get_full', () => {
  it('includes focus minutes so far against the estimate, the breaks, subtasks and the path', async () => {
    const r = await call('task_get_full', { ref: 'Sandbox' });
    const d = r.data as { path: string; subtasks: unknown[]; pomodoro: { focus_min: number; breaks: number; sessions: number; of_estimate_pct: number; finished_sessions: number } };
    expect(d.path).toBe('Income > Deel');
    expect(d.subtasks).toHaveLength(2);
    expect(d.pomodoro).toMatchObject({ focus_min: 45, breaks: 2, sessions: 2, finished_sessions: 1, of_estimate_pct: 38 });
    expect(r.message).toMatch(/45 focus min so far over 2 session\(s\), 2 break\(s\). 1 of 2 subtasks done/);
  });
  it('still returns the task when history is not set up', async () => {
    errorFor = 'pomodoro_segments';
    const r = await call('task_get_full', { ref: 'Sandbox' });
    expect(r.message).toMatch(/No focus data/);
    expect((r.data as { pomodoro: { unavailable: string } }).pomodoro.unavailable).toMatch(/0019/);
  });
});

describe('start, stop and log a break', () => {
  it('start puts a timer on the task for every device, and is refused while one is running', async () => {
    const r = await call('pomodoro_start', { task: 'Sandbox', focus_min: 50, break_min: 10, sessions: 2 });
    const [timer, base, op] = saveRun.mock.calls[0] as [Record<string, unknown>, number, string];
    expect(timer).toMatchObject({ label: 'Sandbox', phase: 'work', status: 'running', cfg: { workMin: 50, breakMin: 10, repeats: 2 } });
    expect(base).toBe(3);
    expect(op).toMatch(/^mcp-/);
    expect(r.message).toMatch(/Started 50 minutes of focus on Sandbox, 2 sessions.*recorded when an app is open/);
    expect((r.data as { before: { inverse: { op: string }[] } }).before.inverse[0].op).toBe('pomodoro_clear');
    saveRun.mockClear();
    run = { timer: { status: 'paused', label: 'Write report' }, ver: 4 };
    expect((await call('pomodoro_start', {})).message).toMatch(/already paused on "Write report"/);
    expect(saveRun).not.toHaveBeenCalled();
  });
  it('start refuses nonsense lengths', () => {
    expect(tool('pomodoro_start').schema.safeParse({ focus_min: 1 }).success).toBe(false);
    expect(tool('pomodoro_start').schema.safeParse({ sessions: 50 }).success).toBe(false);
  });
  it('stop saves what was done so far, clears the timer and keeps what is needed to bring it back', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-04T09:00:00Z'));
    run = { ver: 5, timer: { runId: '11111111-1111-1111-1111-111111111111', cfg: { workMin: 25, breakMin: 5, repeats: 1 }, phase: 'work', cycle: 1, phaseStartedAt: Date.parse('2026-12-04T08:40:00Z'), pausedAt: null, pausedMs: 0, pauses: 0, label: 'Sandbox', status: 'running' } };
    rows.pomodoro_segments = [{ id: 'seg-new' }];
    const r = await call('pomodoro_stop', {});
    vi.useRealTimers();
    expect(logSegment).toHaveBeenCalledWith(expect.objectContaining({ kind: 'work', label: 'Sandbox', actual_sec: 1200, completed: false }));
    expect(saveRun).toHaveBeenCalledWith(null, 5, expect.stringMatching(/^mcp-stop-/));
    expect(r.message).toBe('Stopped. 20 minutes of focus saved for Sandbox.');
    const inv = (r.data as { before: { inverse: { op: string }[] } }).before.inverse;
    expect(inv.map((o) => o.op)).toEqual(['row_remove', 'pomodoro_restore']);
  });
  it('stop with nothing running says so', async () => {
    expect((await call('pomodoro_stop', {})).message).toMatch(/No timer is running/);
    run = { timer: { status: 'done' }, ver: 1 };
    expect((await call('pomodoro_stop', {})).message).toMatch(/No timer is running/);
  });
  it('logs a finished break ending now, can tie it to a task\'s latest run, and does not log it twice', async () => {
    // answers in the order the tool asks: the task's latest run, any identical break just now, then the saved row's id
    queue.pomodoro_segments = [[{ run_id: '22222222-2222-2222-2222-222222222222' }], [], [{ id: 'b1' }]];
    const r = await call('pomodoro_log_break', { minutes: 10, task: 'Sandbox' });
    expect(logSegment).toHaveBeenCalledWith(expect.objectContaining({ kind: 'break', label: 'Sandbox', planned_sec: 600, actual_sec: 600, completed: true, run_id: '22222222-2222-2222-2222-222222222222', ended_at: NOW.toISOString(), started_at: '2026-12-04T08:50:00.000Z' }));
    expect(r.message).toBe('Logged a 10-minute break for Sandbox.');
    expect((r.data as { before: { inverse: { op: string }[] } }).before.inverse[0].op).toBe('row_remove');
    logSegment.mockClear();
    queue.pomodoro_segments = [[{ run_id: '22222222-2222-2222-2222-222222222222' }], [{ id: 'b1' }]];
    expect((await call('pomodoro_log_break', { minutes: 10, task: 'Sandbox' })).message).toMatch(/just logged/);
    expect(logSegment).not.toHaveBeenCalled();
  });
  it('rejects a break in the future or of a silly length', async () => {
    expect((await call('pomodoro_log_break', { minutes: 10, date: '2026-12-04', start: '23:00' })).message).toMatch(/cannot end in the future/);
    expect(tool('pomodoro_log_break').schema.safeParse({ minutes: 0 }).success).toBe(false);
    expect(tool('pomodoro_log_break').schema.safeParse({ minutes: 500 }).success).toBe(false);
  });
  it('has no tool that deletes', () => {
    expect(pomodoroTools.map((t) => t.name).filter((n) => /delete|remove|restore|purge/.test(n))).toEqual([]);
  });
});
