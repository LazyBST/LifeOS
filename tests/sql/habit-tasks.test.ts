import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshDb, rows } from './harness';
import { restOver } from './rest';

// the real domain code and tools, on a real Postgres with every migration; only Google and reminders are stubbed
const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/admin', () => ({ admin: () => h.client }));
vi.mock('@/lib/google/sync', () => ({ drainOutbox: async () => undefined }));
vi.mock('@/lib/google/habit-sync', () => ({ pushHabitCheckin: vi.fn(async () => false) }));
vi.mock('@/lib/google/auth', () => ({ isGoogleConnected: async () => false }));
vi.mock('@/lib/domain/reminders', async (o) => ({ ...(await o<object>()), syncTaskReminders: async () => undefined }));

import { dayKey, linkTaskToHabit, linkedTasks, unlinkTask } from '@/lib/domain/habit-tasks';
import { completeTask, deleteTask, reopenTask, updateTask } from '@/lib/domain/tasks';
import { deleteProject } from '@/lib/domain/projects';
import { archiveHabit, habitStatuses, moveHabitOccurrence, setHabitDay, setHabitDayTime } from '@/lib/domain/habits';
import { weekData } from '@/lib/domain/calweek';
import { setHideLinkedHabits } from '@/lib/domain/calendar-prefs';
import { newAccumulator, runTool } from '@/lib/agent/registry';

let db: PGlite;
const FRI = '2026-12-25', SAT = '2026-12-26', MON = '2026-12-28', THU = '2026-12-24';
const id: Record<string, string> = {};
const insert = async (sql: string) => (await rows<{ id: string }>(db, `${sql} returning id`))[0].id;
const task = (name: string, day: string | null = FRI) => insert(`insert into tasks (title, due_date) values ('${name}', ${day ? `'${day}'` : 'null'})`);
const checkins = async (habit = id.daily) => Object.fromEntries((await rows<{ d: string; v: number; auto: boolean }>(db, `select checkin_date::text d, value::float v, source_task_id is not null auto from habit_checkins where habit_id = '${habit}' order by 1`)).map((r) => [r.d, r.auto ? `${r.v} by a task` : `${r.v} by hand`]));
const links = async () => (await rows<{ l: string }>(db, `select h.name || ' ' || l.date || ' ' || t.title l from habit_instance_tasks l join habits h on h.id = l.habit_id join tasks t on t.id = l.task_id order by 1`)).map((r) => r.l);
const link = (taskId: string, habitId = id.daily, date?: string) => linkTaskToHabit({ habitId, taskId, date });
const tool = (name: string, input: object) => runTool(name, input, { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date() } as never, newAccumulator(true));
const missed = async () => (await rows(db, 'select 1 from habit_checkins where value = -1')).length;

beforeAll(async () => { db = await freshDb(); h.client = restOver(db); }, 60_000);
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T05:00:00Z'), toFake: ['Date'] }); // Friday, 10:30 in India
  await db.exec('truncate habit_instance_tasks, habit_checkins, habit_day_times, habits, tasks, projects, goals, agent_actions, ui_state cascade');
  id.daily = await insert(`insert into habits (name, created_at) values ('Daily', '2026-10-01')`);
  id.mwf = await insert(`insert into habits (name, days_of_week, created_at) values ('MWF', '{1,3,5}', '2026-10-01')`);
  id.t = await task('A'); id.u = await task('B');
});

describe('finishing and reopening a linked task', () => {
  it('done ticks the habit; reopened takes that tick back, leaving no trace', async () => {
    await link(id.t);
    await completeTask(id.t);
    expect(await checkins()).toEqual({ [FRI]: '1 by a task' });
    expect((await habitStatuses(FRI)).find((x) => x.id === id.daily)).toMatchObject({ done: true, current_streak: 1 });
    await reopenTask(id.t);
    expect(await checkins()).toEqual({});
  });
  it('uses the habit\'s own day in India, not the day the task was finished; a count habit gets its full target', async () => {
    await db.exec(`update habits set kind = 'count', target_value = 7 where id = '${id.daily}'`);
    const late = await insert(`insert into tasks (title, due_at, due_date) values ('Late', '2026-12-23T19:30:00Z', '${THU}')`); // 01:00 on Thursday in India
    await link(late);
    await completeTask(late, '2026-12-25T04:00:00Z');
    expect(await checkins()).toEqual({ [THU]: '7 by a task' });
  });
  it('several tasks: any one ticks it, and the tick stays while another is still done', async () => {
    await link(id.t); await link(id.u);
    await completeTask(id.t); await completeTask(id.u);
    await reopenTask(id.t);
    expect(await checkins()).toEqual({ [FRI]: '1 by a task' });
    await reopenTask(id.u);
    expect(await checkins()).toEqual({});
  });
  it('linking a task that is already done ticks the habit straight away', async () => {
    await completeTask(id.t);
    await link(id.t);
    expect(await checkins()).toEqual({ [FRI]: '1 by a task' });
  });
});

describe('what was entered by hand is never touched', () => {
  it('a manual tick survives done, reopen, move and unlink', async () => {
    await setHabitDay(id.daily, FRI, 'done');
    await link(id.t);
    await completeTask(id.t); await reopenTask(id.t); await completeTask(id.t);
    await updateTask(id.t, { due_date: SAT }); await unlinkTask(id.t);
    expect((await checkins())[FRI]).toBe('1 by hand');
  });
  it('ticking by hand on top of a task\'s tick makes it a manual one', async () => {
    await link(id.t); await completeTask(id.t);
    await setHabitDay(id.daily, FRI, 'done');
    await reopenTask(id.t);
    expect(await checkins()).toEqual({ [FRI]: '1 by hand' });
  });
  it('a part count or a missed mark by hand stays; a day set back to not done can still be ticked by a task', async () => {
    await link(id.t);
    await setHabitDay(id.daily, FRI, 'missed'); await completeTask(id.t);
    expect(await checkins()).toEqual({ [FRI]: '-1 by hand' });
    await reopenTask(id.t); await setHabitDay(id.daily, FRI, 'clear'); await completeTask(id.t);
    expect(await checkins()).toEqual({ [FRI]: '1 by a task' });
  });
  it('a habit with a linked task can still be ticked by hand while the task is open', async () => {
    await link(id.t);
    await setHabitDay(id.daily, FRI, 'done');
    expect(await links()).toEqual([`Daily ${FRI} A`]);
    expect(await checkins()).toEqual({ [FRI]: '1 by hand' });
  });
});

describe('moving', () => {
  it('takes the link to the new day, however often, and never marks anything missed', async () => {
    await link(id.t);
    for (const d of [SAT, MON, THU, SAT, FRI]) { await updateTask(id.t, { due_date: d }); expect(await links()).toEqual([`Daily ${d} A`]); }
    expect(await checkins()).toEqual({});
    expect(await missed()).toBe(0);
  });
  it('drops the link when the habit is not scheduled on the new day, and keeps it when it is', async () => {
    await link(id.t, id.mwf); await link(id.u, id.mwf);
    await updateTask(id.t, { due_date: SAT });
    await updateTask(id.u, { due_date: MON });
    expect(await links()).toEqual([`MWF ${MON} B`]);
    expect(await missed()).toBe(0);
  });
  it('onto a day that already has a linked task keeps both', async () => {
    const other = await task('C', SAT);
    await link(id.t); await link(other);
    await updateTask(id.t, { due_date: SAT });
    expect(await links()).toEqual([`Daily ${SAT} A`, `Daily ${SAT} C`]);
  });
  it('a finished task takes its tick along; changing only the time changes nothing', async () => {
    await link(id.t); await completeTask(id.t);
    await updateTask(id.t, { due_at: '2026-12-25T12:00:00Z', due_date: FRI });
    expect([await links(), await checkins()]).toEqual([[`Daily ${FRI} A`], { [FRI]: '1 by a task' }]);
    await updateTask(id.t, { due_at: null, due_date: THU });
    expect([await links(), await checkins()]).toEqual([[`Daily ${THU} A`], { [THU]: '1 by a task' }]);
  });
  it('the habit\'s session moved to another day drops the link; only its time changed keeps it', async () => {
    await link(id.t, id.mwf);
    await setHabitDayTime(id.mwf, FRI, '18:00', null);
    expect(await links()).toEqual([`MWF ${FRI} A`]);
    await moveHabitOccurrence(id.mwf, FRI, SAT);
    expect(await links()).toEqual([]);
    await updateTask(id.t, { due_date: SAT }); await link(id.t, id.mwf); // the session is on Saturday now, so it can count there
    expect(await links()).toEqual([`MWF ${SAT} A`]);
  });
});

describe('deleting, unscheduling, skipping, archiving, unlinking', () => {
  it('an open task deleted or left without a date loses its link; the habit stays unticked, not missed', async () => {
    await link(id.t); await link(id.u);
    await deleteTask(id.t); await updateTask(id.u, { due_date: null, due_at: null });
    expect([await links(), await checkins()]).toEqual([[], {}]);
  });
  it('a finished one deleted or left without a date also loses it, but the tick stays for good', async () => {
    await link(id.t); await completeTask(id.t); await deleteTask(id.t);
    expect([await links(), await checkins()]).toEqual([[], { [FRI]: '1 by hand' }]);
    await db.exec('delete from habit_checkins');
    await link(id.u); await completeTask(id.u); await updateTask(id.u, { due_date: null, due_at: null }); await reopenTask(id.u);
    expect([await links(), await checkins()]).toEqual([[], { [FRI]: '1 by hand' }]);
  });
  it('tasks that go with their parent or project lose their links too', async () => {
    const goal = await insert(`insert into goals (title) values ('G')`), project = await insert(`insert into projects (title, goal_id) values ('P', '${goal}')`);
    const inProject = await insert(`insert into tasks (title, project_id, goal_id, due_date) values ('P1', '${project}', '${goal}', '${FRI}')`);
    const child = await insert(`insert into tasks (title, parent_task_id, due_date) values ('Sub', '${id.t}', '${FRI}')`);
    await link(inProject); await link(child);
    await deleteProject(project); await deleteTask(id.t);
    expect(await links()).toEqual([]);
  });
  it('skipping or archiving the habit keeps the tasks and drops the links, and an archived habit is never ticked', async () => {
    await link(id.t); await link(id.u, id.mwf);
    await setHabitDay(id.daily, FRI, 'skipped'); await archiveHabit(id.mwf);
    await completeTask(id.t); await completeTask(id.u);
    expect([await links(), await checkins(), await checkins(id.mwf)]).toEqual([[], { [FRI]: '-2 by hand' }, {}]);
    await expect(link(id.u, id.mwf)).rejects.toThrow(/archived/);
    await expect(link(id.t)).rejects.toThrow(/skipped/);
  });
  it('unlinking takes back the tick the task made, unless another finished task keeps it', async () => {
    await link(id.t); await link(id.u); await completeTask(id.t); await completeTask(id.u);
    await unlinkTask(id.t);
    expect([await links(), await checkins()]).toEqual([[`Daily ${FRI} B`], { [FRI]: '1 by a task' }]);
    await unlinkTask(id.u);
    expect([await links(), await checkins()]).toEqual([[], {}]);
    expect(await unlinkTask(id.u)).toBeNull();
  });
});

describe('linking', () => {
  it('gives a task without a date that day; refuses another day, an off day, and a second habit; twice is once', async () => {
    const undated = await task('No date', null);
    expect(await link(undated, id.daily, SAT)).toMatchObject({ date: SAT, dated: true });
    expect((await rows<{ d: string }>(db, `select due_date::text d from tasks where id = '${undated}'`))[0].d).toBe(SAT);
    await expect(link(id.t, id.daily, SAT)).rejects.toThrow(/Move the task first/);
    await expect(link(undated, id.mwf)).rejects.toThrow(/not scheduled/);
    await link(id.t);
    expect((await link(id.t)).already).toBe(true);
    await expect(link(id.t, id.mwf)).rejects.toThrow(/already counts for Daily/);
    expect(await links()).toHaveLength(2);
  });
});

describe('the assistant: undo covers the habit too', () => {
  const state = async () => [await links(), await checkins(), await rows(db, 'select title, status, due_date::text from tasks order by title')];
  const undoing = async (name: string, input: object) => { const before = await state(); const r = await tool(name, input); expect(await state()).not.toEqual(before); return { message: r.message, back: async () => { await tool('undo_last', {}); expect(await state()).toEqual(before); } }; };
  it('done, reopened, moved on, moved off the schedule, date cleared, linked and unlinked can all be undone', async () => {
    await (await undoing('habit_link_task', { habit_ref: id.mwf, task_ref: id.t })).back();
    await tool('habit_link_task', { habit_ref: id.mwf, task_ref: id.t });
    const done = await undoing('task_complete', { ref: id.t });
    expect(done.message).toContain(`Checked in MWF for ${FRI}.`);
    await done.back();
    const off = await undoing('task_schedule', { ref: id.t, date: SAT });
    expect(off.message).toContain(`no longer counts for MWF, which is not on ${SAT}`);
    await off.back();
    const on = await undoing('schedule_move_item', { kind: 'task', ref: id.t, date: MON, start: '10:00' });
    expect(on.message).toContain(`now counts for MWF on ${MON}`);
    await on.back();
    await (await undoing('task_schedule', { ref: id.t, clear: true })).back();
    await tool('task_complete', { ref: id.t });
    await (await undoing('task_reopen', { ref: id.t })).back();
    await (await undoing('habit_unlink_task', { task_ref: id.t })).back();
    await (await undoing('habit_skip', { ref: id.daily })).back();
  });
  it('undo_by_id works the same, and leaves a check-in you changed by hand since', async () => {
    await link(id.t);
    await tool('task_complete', { ref: id.t });
    const [a] = await rows<{ id: number }>(db, 'select id::int from agent_actions order by id desc limit 1');
    await setHabitDay(id.daily, FRI, 'done');
    await tool('undo_by_id', { id: a.id });
    expect(await checkins()).toEqual({ [FRI]: '1 by hand' });
    expect((await rows<{ status: string }>(db, `select status from tasks where id = '${id.t}'`))[0].status).toBe('todo');
  });
  it('habit_status, get_today and schedule_range name the linked tasks', async () => {
    await link(id.t); await completeTask(id.t);
    const linked = [{ id: id.t, title: 'A', done: true }];
    expect((await linkedTasks(FRI, FRI)).get(dayKey(id.daily, FRI))).toEqual(linked);
    expect(((await tool('habit_status', {})).data as { id: string; linked_tasks: unknown }[]).find((x) => x.id === id.daily)!.linked_tasks).toEqual(linked);
    const today = (await tool('get_today', {})).data as { habits_due: { id: string; done: boolean; linked_tasks: unknown }[] };
    expect(today.habits_due.find((x) => x.id === id.daily)).toMatchObject({ done: true, linked_tasks: linked });
    const range = (await tool('schedule_range', { from: FRI })).data as { tasks: { id: string; counts_for?: unknown }[] };
    expect(range.tasks.find((x) => x.id === id.t)!.counts_for).toEqual({ habit_id: id.daily, habit: 'Daily', date: FRI });
    expect(range.tasks.find((x) => x.id === id.u)).not.toHaveProperty('counts_for');
  });
});

describe('the calendar', () => {
  it('shows the linked task with a badge instead of the habit, that day only; switched off, both as before', async () => {
    await link(id.t); await link(id.u); await completeTask(id.t);
    const on = await weekData('2026-12-21');
    const shown = (w: typeof on, d: string) => w.untimed.filter((x) => x.date === d).map((x) => `${x.kind} ${x.title}`).sort();
    expect(shown(on, FRI)).toEqual(['habit MWF', 'task A', 'task B']);
    expect(shown(on, THU)).toEqual(['habit Daily']);
    expect(on.untimed.find((x) => x.title === 'B')!.countsFor).toEqual({ habit: 'Daily', ticked: true });
    await setHideLinkedHabits(false);
    const off = await weekData('2026-12-21');
    expect(shown(off, FRI)).toEqual(['habit Daily', 'habit MWF', 'task A', 'task B']);
    expect(off.untimed.some((x) => x.countsFor)).toBe(false);
  });
});

describe('the streak while today is still open', () => {
  it('ticking today and setting it back to not done leaves the streak as it was yesterday', async () => {
    for (const d of ['2026-12-21', '2026-12-22', '2026-12-23', THU]) await setHabitDay(id.daily, d, 'done');
    const streak = async () => (await habitStatuses(FRI)).find((x) => x.id === id.daily)!.current_streak;
    expect(await streak()).toBe(4);
    await setHabitDay(id.daily, FRI, 'done');
    expect(await streak()).toBe(5);
    await setHabitDay(id.daily, FRI, 'clear');
    expect(await streak()).toBe(4);
    vi.setSystemTime(new Date('2026-12-26T05:00:00Z')); // the day ended without a tick: now it is a miss
    expect((await habitStatuses(SAT)).find((x) => x.id === id.daily)!.current_streak).toBe(0);
  });
});

describe('before the migration is run', () => {
  it('tasks and habits work as before, and linking says what to do', async () => {
    await db.exec('alter table habit_instance_tasks rename to hidden_for_test');
    try {
      await completeTask(id.t); await updateTask(id.t, { due_date: SAT }); await deleteTask(id.t);
      await setHabitDay(id.daily, FRI, 'done');
      expect(await checkins()).toEqual({ [FRI]: '1 by hand' });
      expect((await habitStatuses(FRI))).toHaveLength(2);
      await expect(link(id.u)).rejects.toThrow(/0031_habit_instance_tasks/);
    } finally { await db.exec('alter table hidden_for_test rename to habit_instance_tasks'); }
  });
});
