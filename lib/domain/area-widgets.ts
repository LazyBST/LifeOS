import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { istDate } from '@/lib/time';
import { statusFor } from '@/lib/types/statuses';
import type { Task, UUID } from '@/lib/types/db';
import type { TaskFilters } from '@/lib/types/filters';
import type { PageOwner } from '@/lib/page/doc';
import type { AreaData, Part, WGoal, WHabit, WProgress, WProject, WTask } from '@/lib/page/widget-data';
import { goalForecasts, projectProgressRows } from './analytics';
import { areaColor, getArea } from './areas';
import { areaProgress } from './area-progress';
import { listGoals } from './goals';
import { habitIdsFor } from './habits';
import { loadHabitRows, weekCount } from './habit-rows';
import { dayKey, linkedTasks } from './habit-tasks';
import { getPriorities } from './priorities';
import { listProjects } from './projects';
import { listStatuses } from './statuses';
import { listTasks } from './tasks';

/** One part failing leaves the others standing: its widget says so, the rest of the page works. */
async function part<T>(fn: () => Promise<T>): Promise<Part<T>> {
  try { return { ok: true, data: await fn() }; } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Could not load.' }; }
}

/** The saved drag orders of the goals here and of what is inside each goal, in one query. */
async function savedOrders(keys: string[]): Promise<Map<string, string[]>> {
  const { data } = await admin().from('ui_state').select('key,value').in('key', keys.map((k) => `order:${k}`));
  return new Map(((data ?? []) as { key: string; value: unknown }[]).map((r) => [r.key.slice(6), Array.isArray(r.value) ? r.value.filter((x): x is string => typeof x === 'string') : []]));
}

const TASKS: Record<PageOwner, (id: UUID) => TaskFilters> = { area: (id) => ({ area_id: id }), goal: (id) => ({ goal_id: id }), project: (id) => ({ project_id: id }), task: (id) => ({ parent_task_id: id }), journal: () => ({}) };

export const areaWidgets = (areaId: UUID): Promise<AreaData> => pageWidgets('area', areaId);
/** Everything every widget of one page shows, asked for once: a fixed handful of queries however long the lists are. A journal
 *  day looks at everything, whatever its area. */
export async function pageWidgets(type: PageOwner, id: UUID): Promise<AreaData> {
  const today = istDate();
  const area = type === 'area' ? await getArea(id) : null, areaId = area?.id ?? null;
  if (type === 'area' && !area) throw new Error('No such area.');
  // shared by several widgets, so each is started once and awaited where it is needed
  const goalsQ = listGoals(), projectsQ = listProjects(), openQ = listTasks({ ...TASKS[type](id), include_done: false, limit: 1000 }), progressQ = projectProgressRows(), forecastQ = goalForecasts(today), statusesQ = listStatuses();
  for (const q of [goalsQ, projectsQ, openQ, progressQ, forecastQ, statusesQ]) q.catch(() => undefined); // each failure is reported by the part that needs it
  const pctOf = (r?: { done_min: number; total_min: number }) => (r?.total_min ? Math.round((r.done_min / r.total_min) * 100) : 0);

  const toProjects = async (keep: (p: { area_id: UUID | null; goal_id: UUID }) => boolean, open: Task[]): Promise<WProject[]> => {
    const [all, progress] = await Promise.all([projectsQ, progressQ.catch(() => [])]);
    const by = new Map(progress.map((p) => [p.project_id, p]));
    return all.filter(keep).map((p) => ({ id: p.id, goal_id: p.goal_id, title: p.title, emoji: p.emoji, status: p.status, pct: pctOf(by.get(p.id)), open: open.filter((t) => t.project_id === p.id && !t.parent_task_id).length }));
  };

  const tasks = part(async (): Promise<WTask[]> => {
    const [open, goals, projects, statuses] = await Promise.all([openQ, goalsQ, projectsQ, statusesQ]);
    const { data: links } = await admin().from('habit_instance_tasks').select('task_id,habit_id').order('date', { ascending: false }).limit(1000);
    const here = new Set(open.map((t) => t.id)), mine = ((links ?? []) as { task_id: string; habit_id: string }[]).filter((l) => here.has(l.task_id));
    const habitIds = [...new Set(mine.map((l) => l.habit_id))];
    const { data: habits } = habitIds.length ? await admin().from('habits').select('id,name').in('id', habitIds) : { data: [] };
    const habitName = new Map(((habits ?? []) as { id: string; name: string }[]).map((h) => [h.id, h.name]));
    const habitOf = new Map(mine.map((l) => [l.task_id, habitName.get(l.habit_id) ?? null]));
    const goal = new Map(goals.map((g) => [g.id, g])), project = new Map(projects.map((p) => [p.id, p])), byId = new Map(open.map((t) => [t.id, t]));
    // a subtask whose parent is finished, or in another area, is still open: it is listed with its parent's name
    const parents = [...new Set(open.flatMap((t) => (t.parent_task_id && !byId.has(t.parent_task_id) ? [t.parent_task_id] : [])))].slice(0, 100);
    const { data: others } = parents.length ? await admin().from('tasks').select('id,title').in('id', parents) : { data: [] };
    const parentTitle = new Map([...open, ...((others ?? []) as { id: string; title: string }[])].map((t) => [t.id, t.title]));
    const rests = (s?: string) => !!s && statusFor(statuses, s).category === 'inactive';
    return open.map((t) => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority, due_date: t.due_date,
      // the clock time only when it is on the due day; otherwise it is an earlier slot in the calendar, not the deadline
      due_at: t.due_at && istDate(new Date(t.due_at)) === t.due_date ? t.due_at : null, goal_id: t.goal_id, project_id: t.project_id, parent_task_id: t.parent_task_id,
      parent_title: type !== 'task' && t.parent_task_id ? parentTitle.get(t.parent_task_id) ?? null : null, // on its own page a project's or a parent task's name would only repeat the title
      project_title: type !== 'project' && t.project_id ? project.get(t.project_id)?.title ?? null : null,
      sort_order: t.sort_order, subtasks: open.filter((k) => k.parent_task_id === t.id).length, doing: statusFor(statuses, t.status).category === 'in_progress',
      resting: rests(t.goal_id ? goal.get(t.goal_id)?.status : undefined) || rests(t.project_id ? project.get(t.project_id)?.status : undefined), habit: habitOf.get(t.id) ?? null,
    }));
  });

  const goals = part(async (): Promise<{ goals: WGoal[]; order: string[] }> => {
    if (type !== 'area') return { goals: [], order: [] };
    const [all, forecasts] = await Promise.all([goalsQ, forecastQ.catch(() => [])]);
    const mine = all.filter((g) => g.area_id === areaId), ids = mine.map((g) => g.id);
    if (!ids.length) return { goals: [], order: [] };
    // a goal's tasks may sit in another area, so they are asked for by goal
    const [orders, { data, error }] = await Promise.all([
      savedOrders([`area-goals-${areaId}`, ...ids.map((id) => `goal-items-${id}`)]),
      admin().from('tasks').select('id,title,due_date,goal_id,project_id,parent_task_id').in('goal_id', ids).is('deleted_at', null).neq('status', 'done').order('sort_order').limit(1000),
    ]);
    if (error) throw new Error(`tasks: ${error.message}`);
    const open = (data ?? []) as Task[], projects = await toProjects((p) => ids.includes(p.goal_id), open), pct = new Map(forecasts.map((f) => [f.goal_id, f]));
    return {
      order: orders.get(`area-goals-${areaId}`) ?? [],
      goals: mine.map((g) => ({
        id: g.id, title: g.title, emoji: g.emoji, status: g.status, target_date: g.target_date, pct: pctOf(pct.get(g.id)), projects: projects.filter((p) => p.goal_id === g.id),
        loose: open.filter((t) => t.goal_id === g.id && !t.project_id && !t.parent_task_id).map((t) => ({ id: t.id, title: t.title, due_date: t.due_date })), order: orders.get(`goal-items-${g.id}`) ?? [],
      })),
    };
  });

  const projects = part(async (): Promise<WProject[]> => {
    if (type !== 'area' && type !== 'goal') return [];
    const key = `goal-projects-${id}`;
    const [list, order] = await Promise.all([openQ.catch(() => []).then((open) => toProjects((p) => (type === 'area' ? p.area_id : p.goal_id) === id, open)), type === 'goal' ? savedOrders([key]).then((m) => m.get(key) ?? []) : ([] as string[])]);
    const place = (p: WProject) => { const i = order.indexOf(p.id); return i < 0 ? order.length : i; };
    return order.length ? [...list].sort((a, b) => place(a) - place(b)) : list; // a goal's projects keep the order you dragged them into
  });

  const habits = part(async (): Promise<WHabit[]> => {
    const [{ statuses, rows }, mine, linked] = await Promise.all([loadHabitRows(), type === 'goal' || type === 'project' || type === 'task' ? habitIdsFor(type, id) : null, linkedTasks(today, today).catch(() => new Map() as Awaited<ReturnType<typeof linkedTasks>>)]);
    return statuses.filter((h) => (mine ? mine.has(h.id) : type === 'journal' || h.area_id === areaId)).map((h) => ({
      id: h.id, name: h.name, emoji: h.emoji, kind: h.kind, target: Number(h.target_value), unit: h.unit, value: h.value,
      mark: h.done ? 'done' : h.missed ? 'missed' : h.skipped ? 'skipped' : 'none', due: h.due, focus: !!h.is_focus, streak: h.current_streak,
      week: weekCount(h, rows.get(h.id)?.week ?? [], today), missed_on: h.missed_on, linked: linked.get(dayKey(h.id, today)) ?? [],
    }));
  });

  const progress = part(async (): Promise<WProgress> => {
    const [f, p] = await Promise.all([forecastQ, progressQ]);
    const goalId = type === 'project' ? p.find((x) => x.project_id === id)?.goal_id : id, home = area ?? (await getArea(f.find((g) => g.goal_id === goalId)?.area_id ?? '').catch(() => null));
    if (type === 'project') { const mine = areaProgress([], p.filter((x) => x.project_id === id), null).projects; return { pct: mine[0]?.pct ?? 0, rows: mine, color: areaColor(home) }; }
    const { pct, rows } = areaProgress(type === 'goal' ? f.filter((g) => g.goal_id === id) : f, p, type === 'goal' ? null : areaId);
    return { pct, rows, color: areaColor(home) };
  });
  const top3 = getPriorities(today).then((l) => l.flatMap((p) => (p?.task_id && !p.done ? [p.task_id] : []))).catch(() => []);

  const [t, g, p, h, pr, top] = await Promise.all([tasks, goals, projects, habits, progress, top3]);
  return { today, tasks: t, goals: g, projects: p, habits: h, progress: pr, top3: top };
}
