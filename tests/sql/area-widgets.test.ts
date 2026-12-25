import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshDb, rows } from './harness';
import { restOver } from './rest';

// The widgets' real data and the actions they really call, on a real Postgres; only sign-in, Google and reminders are stubbed.
const h = vi.hoisted(() => ({ client: null as unknown, asked: [] as string[], broken: '' }));
vi.mock('@/lib/supabase/admin', () => ({ admin: () => h.client }));
vi.mock('@/lib/auth', () => ({ requireUser: async () => ({ userId: 'u', email: 'e' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/google/sync', () => ({ drainOutbox: async () => undefined }));
vi.mock('@/lib/google/habit-sync', () => ({ pushHabitCheckin: vi.fn(async () => false) }));
vi.mock('@/lib/google/auth', () => ({ isGoogleConnected: async () => false }));
vi.mock('@/lib/domain/reminders', async (o) => ({ ...(await o<object>()), syncTaskReminders: async () => undefined }));

import { completeTaskAction, createTaskAction, moveTaskAction, updateTaskAction } from '@/app/actions/tasks';
import { updateProjectAction } from '@/app/actions/projects';
import { areaWidgets } from '@/lib/domain/area-widgets';
import { linkTaskToHabit } from '@/lib/domain/habit-tasks';
import { openPage, savePage } from '@/lib/domain/page-docs';
import type { Part } from '@/lib/page/widget-data';

let db: PGlite, area: string, other: string;
const id: Record<string, string> = {}, FRI = '2026-12-25';
const insert = async (sql: string) => (await rows<{ id: string }>(db, `${sql} returning id`))[0].id;
const get = <T,>(p: Part<T>): T => { if (!p.ok) throw new Error(p.error); return p.data; };
const TABLES = ['tasks', 'habits', 'goals', 'projects', 'habit_checkins', 'habit_instance_tasks', 'habit_links'];
const everything = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await rows(db, `select md5(string_agg(r, '|' order by r)) h, count(*)::int n from (select to_jsonb(x)::text r from "${t}" x) y`))[0]])));

beforeAll(async () => {
  db = await freshDb();
  const real = restOver(db);
  h.client = { ...real, from: (t: string) => { h.asked.push(t); if (t === h.broken) throw new Error(`${t} is down`); return real.from(t); } };
  [area, other] = (await rows<{ id: string }>(db, `select id from areas where name in ('Business', 'Finances') order by name`)).map((r) => r.id);
}, 60_000);
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T05:00:00Z'), toFake: ['Date'] }); // Friday, 10:30 in India
  h.asked = []; h.broken = '';
  await db.exec('truncate habit_instance_tasks, habit_checkins, habits, tasks, projects, goals, agent_actions, ui_state, daily_priorities, page_documents cascade');
  id.goal = await insert(`insert into goals (title, area_id) values ('Goal', '${area}')`);
  id.paused = await insert(`insert into goals (title, area_id, status) values ('Paused goal', '${area}', 'paused')`);
  id.project = await insert(`insert into projects (title, goal_id) values ('Project', '${id.goal}')`);
  id.task = await insert(`insert into tasks (title, project_id, due_date, status) values ('Run', '${id.project}', '${FRI}', 'doing')`);
  id.loose = await insert(`insert into tasks (title, goal_id, area_id) values ('Loose', '${id.goal}', '${other}')`);
  id.rest = await insert(`insert into tasks (title, goal_id) values ('Resting', '${id.paused}')`);
  id.habit = await insert(`insert into habits (name, area_id, created_at) values ('Gym', '${area}', '2026-12-20')`);
});

it('gives every widget its own area’s live data', async () => {
  await linkTaskToHabit({ habitId: id.habit, taskId: id.task });
  await db.exec(`insert into daily_priorities (plan_date, position, text, task_id) values ('${FRI}', 1, 'Run', '${id.task}')`);
  const d = await areaWidgets(area);
  expect(d).toMatchObject({ today: FRI, top3: [id.task] });
  expect(get(d.tasks).map((t) => [t.title, t.project_title, t.doing, t.resting, t.habit])).toEqual(expect.arrayContaining([['Run', 'Project', true, false, 'Gym'], ['Resting', null, false, true, null]]));
  expect(get(d.tasks)).toHaveLength(2);
  const goal = get(d.goals).goals.find((g) => g.id === id.goal)!;
  expect(goal.projects).toMatchObject([{ title: 'Project', open: 1 }]);
  expect(goal.loose.map((t) => t.title)).toEqual(['Loose']); // a goal's task counts even when it sits in another area
  expect(get(d.habits)).toMatchObject([{ name: 'Gym', due: true, mark: 'none', week: '0 of 7', missed_on: '2026-12-24', linked: [{ title: 'Run', done: false }] }]);
  await expect(areaWidgets(crypto.randomUUID())).rejects.toThrow('No such area');
});

it('asks the database a fixed number of times, however long the lists are', async () => {
  await areaWidgets(area); const few = h.asked.length; h.asked = [];
  await db.exec(`insert into tasks (title, area_id) select 'T' || g, '${area}' from generate_series(1, 80) g; insert into habits (name, area_id) select 'H' || g, '${area}' from generate_series(1, 40) g; insert into goals (title, area_id) select 'G' || g, '${area}' from generate_series(1, 10) g`);
  const d = await areaWidgets(area);
  expect(get(d.tasks)).toHaveLength(82); expect(get(d.habits)).toHaveLength(41); expect(get(d.goals).goals).toHaveLength(12);
  expect(h.asked.length).toBe(few);
});

it('one part failing leaves the others working', async () => {
  h.broken = 'habits';
  const d = await areaWidgets(area);
  expect(d.habits).toEqual({ ok: false, error: expect.stringContaining('habits is down') });
  expect(d.tasks.ok && d.goals.ok && d.projects.ok).toBe(true);
});

describe('ticking a task in a widget', () => {
  it('ticks its linked habit, and Undo puts both back exactly', async () => {
    await linkTaskToHabit({ habitId: id.habit, taskId: id.task });
    const before = await everything();
    expect((await completeTaskAction(id.task, { quiet: true })).ok).toBe(true);
    const after = await areaWidgets(area);
    expect(get(after.habits)[0]).toMatchObject({ mark: 'done', streak: 1, linked: [{ done: true }] });
    expect(get(after.tasks).map((t) => t.title)).not.toContain('Run');
    await updateTaskAction(id.task, { status: 'doing' }, { quiet: true }); // what Undo sends: the status it had
    const now = await everything();
    expect({ ...now, tasks: null }).toEqual({ ...before, tasks: null });
    expect((await rows(db, `select status, completed_at from tasks where id = '${id.task}'`))[0]).toEqual({ status: 'doing', completed_at: null });
  });
  it('a card moved out of Done on the board takes the habit tick back; other moves leave the habit alone', async () => {
    await linkTaskToHabit({ habitId: id.habit, taskId: id.task });
    const mark = async () => get((await areaWidgets(area)).habits)[0].mark;
    await moveTaskAction(id.task, 'review', 5, { quiet: true }); expect(await mark()).toBe('none');
    await completeTaskAction(id.task, { quiet: true }); expect(await mark()).toBe('done');
    await moveTaskAction(id.task, 'doing', undefined, { quiet: true }); expect(await mark()).toBe('none');
    expect((await rows(db, `select status, sort_order::float o from tasks where id = '${id.task}'`))[0]).toEqual({ status: 'doing', o: 5 });
  });
  it('a project moved on the board and back is as it was; its tasks are not touched', async () => {
    const before = await everything();
    await updateProjectAction(id.project, { status: 'done' }, { quiet: true });
    expect((await rows(db, `select status, completed_on::text c from projects where id = '${id.project}'`))[0]).toEqual({ status: 'done', c: expect.any(String) });
    await updateProjectAction(id.project, { status: 'active' }, { quiet: true });
    expect((await rows(db, `select status, completed_on from projects where id = '${id.project}'`))[0]).toEqual({ status: 'active', completed_on: null });
    expect({ ...(await everything()), projects: null }).toEqual({ ...before, projects: null });
  });
  it('is not added to the assistant’s undo list', async () => {
    await completeTaskAction(id.task, { quiet: true });
    expect(await rows(db, 'select 1 from agent_actions')).toHaveLength(0);
  });
  it('a task added in a widget lands in its area', async () => {
    await createTaskAction({ title: 'New', area_id: area, due_date: FRI }, { quiet: true });
    expect(get((await areaWidgets(area)).tasks).map((t) => t.title)).toContain('New');
  });
});

it('removing widgets, or clearing the whole page, changes no task, habit, goal or project', async () => {
  const before = await everything();
  const { content } = await openPage('area', area);
  await savePage({ type: 'area', id: area, revision: 1, content: content.filter((b) => b.type !== 'lifeTasks') });
  const r = await savePage({ type: 'area', id: area, revision: 2, content: [] });
  expect(r).toMatchObject({ saved: true, page: { content: [] } });
  expect(await everything()).toEqual(before);
});
