// Project, goal and area tools for the connector: lists with progress, full views, status changes (never deletes),
// moving, merging, linking habits.
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { istDate } from '@/lib/time';
import { areaByName, getArea, listAreas } from '@/lib/domain/areas';
import { getGoal, listGoals, updateGoal } from '@/lib/domain/goals';
import { getProject, listProjects, updateProject } from '@/lib/domain/projects';
import { completeTask, updateTask, type TaskPatch } from '@/lib/domain/tasks';
import { habitIdsFor, linkHabit, listHabits, unlinkHabit, type HabitLinkType } from '@/lib/domain/habits';
import { isValidStatus } from '@/lib/domain/statuses';
import type { Task } from '@/lib/types/db';
import { apply, bad, cursor, inverse, isStop, paged, pick, type Inverse } from './kit';

type Roll = { open: number; done: number; progress_pct: number; overdue: number; next_due: { title: string; date: string } | null };

/** Progress by effort (estimate, 30 minutes when none), like the app's progress bars. */
function roll(tasks: Pick<Task, 'title' | 'status' | 'estimate_min' | 'due_date'>[], today: string): Roll {
  const w = (t: { estimate_min: number | null }) => t.estimate_min ?? 30;
  const done = tasks.filter((t) => t.status === 'done'), open = tasks.filter((t) => t.status !== 'done');
  const total = tasks.reduce((n, t) => n + w(t), 0);
  const next = open.filter((t) => t.due_date).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0];
  return { open: open.length, done: done.length, progress_pct: total ? Math.round((done.reduce((n, t) => n + w(t), 0) / total) * 100) : 0, overdue: open.filter((t) => t.due_date && t.due_date < today).length, next_due: next ? { title: next.title, date: next.due_date! } : null };
}

async function tasksOf(col: 'project_id' | 'goal_id', ids: string[]): Promise<Task[]> {
  if (!ids.length) return [];
  const { data } = await admin().from('tasks').select('*').in(col, ids).is('deleted_at', null).limit(1000);
  return (data ?? []) as Task[];
}

const STATUS_NOTE = 'a status key such as active, paused, done or dropped';

// ---- projects ------------------------------------------------------------------------------------------------------

const projectListSchema = z.object({
  goal_ref: z.string().optional().describe('only projects under this goal (id or name)'),
  area: z.string().optional().describe('only projects in this area (name)'),
  status: z.string().optional().describe(`only this status: ${STATUS_NOTE}`),
  q: z.string().optional().describe('title contains this text'),
  ...cursor,
});

const projectList: ToolDef<typeof projectListSchema> = {
  name: 'project_list', part: 2, schema: projectListSchema,
  description: 'List projects with task counts, progress and overdue counts. Filter by goal, area or status.',
  handler: async (input, ctx) => {
    let goal_id: string | undefined, area_id: string | undefined;
    if (input.goal_ref) { const g = await pick('goal', input.goal_ref, ctx, 'goal'); if (isStop(g)) return g.stop; goal_id = g.id; }
    if (input.area) { const a = await areaByName(input.area); if (!a) return bad(`No area called "${input.area}".`); area_id = a.id; }
    let rows = await listProjects({ goal_id, area_id, status: input.status ? [input.status] : undefined });
    if (input.q) rows = rows.filter((p) => p.title.toLowerCase().includes(input.q!.toLowerCase()));
    const page = paged(rows, input.limit ?? 20, input.offset ?? 0);
    const tasks = await tasksOf('project_id', page.items.map((p) => p.id));
    const today = istDate(ctx.now);
    const items = page.items.map((p) => ({ id: p.id, title: p.title, status: p.status, goal_id: p.goal_id, ...roll(tasks.filter((t) => t.project_id === p.id), today) }));
    return { message: `${page.total} project(s)${page.next_offset ? `; next_offset ${page.next_offset}` : ''}.`, data: { ...page, items } };
  },
};

const refSchema = (what: string) => z.object({ ref: z.string().min(1).describe(`the ${what}: its id or (part of) its name`) });
const projectFullSchema = refSchema('project');

const projectFull: ToolDef<typeof projectFullSchema> = {
  name: 'project_get_full', part: 2, schema: projectFullSchema,
  description: 'One project in full: notes, all its tasks as a tree, progress, the next due task and how many are overdue.',
  handler: async (input, ctx) => {
    const p = await pick('project', input.ref, ctx, 'project');
    if (isStop(p)) return p.stop;
    const proj = await getProject(p.id);
    if (!proj) return bad('That project no longer exists.');
    const tasks = await tasksOf('project_id', [proj.id]);
    const kids = new Map<string | null, Task[]>();
    for (const t of tasks) kids.set(t.parent_task_id, [...(kids.get(t.parent_task_id) ?? []), t]);
    const node = (t: Task, d: number): unknown => ({ id: t.id, title: t.title, status: t.status, due: t.due_date, children: d < 3 ? (kids.get(t.id) ?? []).map((c) => node(c, d + 1)) : [] });
    const top = (kids.get(null) ?? []).slice(0, 100);
    return { message: `${proj.title}: ${roll(tasks, istDate(ctx.now)).progress_pct}% done, ${roll(tasks, istDate(ctx.now)).open} open.`, data: { project: { id: proj.id, title: proj.title, status: proj.status, goal_id: proj.goal_id, target_date: proj.target_date, notes: proj.notes_md.slice(0, 2000) }, ...roll(tasks, istDate(ctx.now)), tasks: top.map((t) => node(t, 0)), truncated: (kids.get(null) ?? []).length > top.length } };
  },
};

function statusTool(kind: 'project' | 'goal', name: string, status: string, doing: string, description: string): ToolDef<z.ZodObject<{ ref: z.ZodString }>> {
  const schema = refSchema(kind);
  return {
    name, part: 2, schema, description,
    handler: async (input, ctx) => {
      const e = await pick(kind, input.ref, ctx, kind);
      if (isStop(e)) return e.stop;
      if (!(await isValidStatus(status, kind))) return bad(`This app has no "${status}" status for a ${kind}.`);
      const before = kind === 'project' ? await getProject(e.id) : await getGoal(e.id);
      if (!before) return bad(`That ${kind} no longer exists.`);
      if (kind === 'project') await updateProject(e.id, { status }); else await updateGoal(e.id, { status });
      return { message: `"${e.title}" ${doing}.`, touched: [{ type: kind, id: e.id, title: e.title }], data: { before: inverse([{ op: kind === 'project' ? 'project_patch' : 'goal_patch', id: e.id, patch: { status: before.status, completed_on: before.completed_on ?? null } }]), after: { status } } };
    },
  };
}

const projectPause = statusTool('project', 'project_pause', 'paused', 'is paused', 'Pause a project (it stays, nothing is deleted).');
const projectDrop = statusTool('project', 'project_drop', 'dropped', 'is dropped', 'Mark a project as dropped (abandoned). It is not deleted; you can delete it by hand in the app.');
const projectReopen = statusTool('project', 'project_reopen', 'active', 'is active again', 'Reopen a project that was done, paused or dropped.');
const goalComplete = statusTool('goal', 'goal_complete', 'done', 'is done', 'Mark a goal as done.');
const goalReopen = statusTool('goal', 'goal_reopen', 'active', 'is active again', 'Reopen a goal that was done, paused or dropped.');
const goalDrop = statusTool('goal', 'goal_drop', 'dropped', 'is dropped', 'Mark a goal as dropped (abandoned). It is not deleted; you can delete it by hand in the app.');

const projectCompleteSchema = z.object({ ref: z.string().min(1).describe('the project: its id or name'), close_open_tasks: z.boolean().optional().describe('also mark every open task in it done'), apply });

const projectComplete: ToolDef<typeof projectCompleteSchema> = {
  name: 'project_complete', part: 2, schema: projectCompleteSchema,
  description: 'Mark a project done, optionally completing all its open tasks. With close_open_tasks it previews first; call again with apply: true.',
  handler: async (input, ctx) => {
    const p = await pick('project', input.ref, ctx, 'project');
    if (isStop(p)) return p.stop;
    const before = await getProject(p.id);
    if (!before) return bad('That project no longer exists.');
    const open = input.close_open_tasks ? (await tasksOf('project_id', [p.id])).filter((t) => t.status !== 'done') : [];
    if (input.close_open_tasks && !input.apply) return { message: `Preview only. Would mark "${p.title}" done and complete ${open.length} open task(s).`, data: { preview: true, open_tasks: open.length } };
    const inv: Inverse[] = [];
    for (const t of open) { await completeTask(t.id); inv.push({ op: 'task_patch', id: t.id, patch: { status: t.status, completed_at: t.completed_at } }); }
    await updateProject(p.id, { status: 'done' });
    inv.push({ op: 'project_patch', id: p.id, patch: { status: before.status, completed_on: before.completed_on ?? null } });
    return { message: `"${p.title}" is done${open.length ? `; ${open.length} task(s) completed` : ''}.`, data: { before: inverse(inv), after: { status: 'done' } } };
  },
};

const projectMoveSchema = z.object({ ref: z.string().min(1).describe('the project: its id or name'), goal_ref: z.string().min(1).describe('the goal to move it under: its id or name') });

const projectMove: ToolDef<typeof projectMoveSchema> = {
  name: 'project_move', part: 2, schema: projectMoveSchema,
  description: 'Move a project under a different goal. Its tasks move with it; says how many.',
  handler: async (input, ctx) => {
    const p = await pick('project', input.ref, ctx, 'project');
    if (isStop(p)) return p.stop;
    const g = await pick('goal', input.goal_ref, ctx, 'goal');
    if (isStop(g)) return g.stop;
    const before = await getProject(p.id);
    if (!before) return bad('That project no longer exists.');
    if (before.goal_id === g.id) return bad(`"${p.title}" is already under "${g.title}".`);
    const n = (await tasksOf('project_id', [p.id])).length;
    await updateProject(p.id, { goal_id: g.id });
    return { message: `"${p.title}" is now under "${g.title}" with its ${n} task(s).`, touched: [{ type: 'project', id: p.id, title: p.title }], data: { before: inverse([{ op: 'project_patch', id: p.id, patch: { goal_id: before.goal_id } }]), after: { goal_id: g.id, tasks: n } } };
  },
};

const mergeSchema = z.object({ source_ref: z.string().min(1).describe('the duplicate project to empty: id or name'), target_ref: z.string().min(1).describe('the project to keep: id or name'), apply });

const projectMerge: ToolDef<typeof mergeSchema> = {
  name: 'project_merge', part: 2, schema: mergeSchema,
  description: 'Merge a duplicate project into another: all its tasks and its notes move to the target, and the source is left as a dropped project for you to delete by hand. Preview first, then apply.',
  handler: async (input, ctx) => {
    const s = await pick('project', input.source_ref, ctx, 'source project');
    if (isStop(s)) return s.stop;
    const t = await pick('project', input.target_ref, ctx, 'target project');
    if (isStop(t)) return t.stop;
    if (s.id === t.id) return bad('That is the same project.');
    const [src, tgt] = await Promise.all([getProject(s.id), getProject(t.id)]);
    if (!src || !tgt) return bad('One of the projects no longer exists.');
    const { data } = await admin().from('tasks').select('*').eq('project_id', s.id).is('parent_task_id', null).is('deleted_at', null);
    const top = (data ?? []) as Task[];
    const all = (await tasksOf('project_id', [s.id])).length;
    if (!input.apply) return { message: `Preview only. Would move ${all} task(s) and the notes from "${s.title}" into "${t.title}", then mark "${s.title}" dropped.`, data: { preview: true, tasks: all, notes: !!src.notes_md.trim() } };
    const inv: Inverse[] = [];
    for (const task of top) { await updateTask(task.id, { project_id: tgt.id, goal_id: tgt.goal_id } as TaskPatch); inv.push({ op: 'task_patch', id: task.id, patch: { project_id: src.id, goal_id: src.goal_id } }); }
    inv.push({ op: 'project_patch', id: tgt.id, patch: { notes_md: tgt.notes_md } });
    inv.push({ op: 'project_patch', id: src.id, patch: { status: src.status } });
    const notes = src.notes_md.trim() ? `${tgt.notes_md ? `${tgt.notes_md}\n\n` : ''}## From "${src.title}"\n${src.notes_md}` : tgt.notes_md;
    await updateProject(tgt.id, { notes_md: notes });
    await updateProject(src.id, { status: 'dropped' });
    return { message: `Merged "${s.title}" into "${t.title}": ${all} task(s) moved. "${s.title}" is dropped; delete it by hand when you are happy.`, data: { before: inverse(inv), after: { moved: all } } };
  },
};

// ---- goals ---------------------------------------------------------------------------------------------------------

const goalListSchema = z.object({
  area: z.string().optional().describe('only goals in this area (name)'),
  status: z.string().optional().describe(`only this status: ${STATUS_NOTE}`),
  q: z.string().optional().describe('title contains this text'),
  ...cursor,
});

const goalList: ToolDef<typeof goalListSchema> = {
  name: 'goal_list', part: 2, schema: goalListSchema,
  description: 'List goals with their number of projects, open tasks and progress.',
  handler: async (input, ctx) => {
    let area_id: string | undefined;
    if (input.area) { const a = await areaByName(input.area); if (!a) return bad(`No area called "${input.area}".`); area_id = a.id; }
    let rows = await listGoals({ area_id, status: input.status ? [input.status] : undefined });
    if (input.q) rows = rows.filter((g) => g.title.toLowerCase().includes(input.q!.toLowerCase()));
    const page = paged(rows, input.limit ?? 20, input.offset ?? 0);
    const ids = page.items.map((g) => g.id);
    const [tasks, projects] = await Promise.all([tasksOf('goal_id', ids), listProjects({})]);
    const today = istDate(ctx.now);
    const items = page.items.map((g) => ({ id: g.id, title: g.title, status: g.status, target_date: g.target_date, projects: projects.filter((p) => p.goal_id === g.id).length, ...roll(tasks.filter((t) => t.goal_id === g.id), today) }));
    return { message: `${page.total} goal(s)${page.next_offset ? `; next_offset ${page.next_offset}` : ''}.`, data: { ...page, items } };
  },
};

const goalFullSchema = refSchema('goal');

const goalFull: ToolDef<typeof goalFullSchema> = {
  name: 'goal_get_full', part: 2, schema: goalFullSchema,
  description: 'One goal in full: its projects with progress, its own tasks, overall progress and the habits linked to it.',
  handler: async (input, ctx) => {
    const g = await pick('goal', input.ref, ctx, 'goal');
    if (isStop(g)) return g.stop;
    const goal = await getGoal(g.id);
    if (!goal) return bad('That goal no longer exists.');
    const [projects, tasks, habitIds, habits] = await Promise.all([listProjects({ goal_id: g.id }), tasksOf('goal_id', [g.id]), habitIdsFor('goal', g.id), listHabits()]);
    const today = istDate(ctx.now);
    const all = roll(tasks, today);
    return { message: `${goal.title}: ${all.progress_pct}% done, ${projects.length} project(s), ${all.open} open task(s).`, data: { goal: { id: goal.id, title: goal.title, status: goal.status, target_date: goal.target_date, notes: goal.notes_md.slice(0, 2000) }, ...all, projects: projects.map((p) => ({ id: p.id, title: p.title, status: p.status, ...roll(tasks.filter((t) => t.project_id === p.id), today) })), own_tasks: tasks.filter((t) => !t.project_id && t.status !== 'done').slice(0, 30).map((t) => ({ id: t.id, title: t.title, due: t.due_date })), habits: habits.filter((h) => habitIds.has(h.id)).map((h) => h.name) } };
  },
};

function linkTool(name: string, link: boolean, fixed: HabitLinkType | null): ToolDef {
  const schema = z.object({
    habit_ref: z.string().min(1).describe('the habit: its id or name'),
    ...(fixed ? {} : { entity_type: z.enum(['goal', 'project', 'task']).describe('what to link it to') }),
    ref: z.string().min(1).describe(`the ${fixed ?? 'goal, project or task'}: its id or name`),
  });
  return {
    name, part: 2, schema,
    description: link ? `Attach a habit to a ${fixed ?? 'goal, project or task'}.` : `Detach a habit from a ${fixed ?? 'goal, project or task'} (the habit itself stays).`,
    handler: async (input: Record<string, string>, ctx) => {
      const type = (fixed ?? input.entity_type) as HabitLinkType;
      const h = await pick('habit', input.habit_ref, ctx, 'habit');
      if (isStop(h)) return h.stop;
      const e = await pick(type, input.ref, ctx, type);
      if (isStop(e)) return e.stop;
      const had = (await habitIdsFor(type, e.id)).has(h.id);
      if (link) await linkHabit(h.id, type, e.id); else await unlinkHabit(h.id, type, e.id);
      return { message: link ? `${h.title} is now linked to "${e.title}".` : `${h.title} is no longer linked to "${e.title}".`, data: had === link ? { note: 'It was already like that.' } : { before: inverse([{ op: 'habit_link', habit_id: h.id, type, entity_id: e.id, linked: had }]), after: { linked: link } } };
    },
  } as ToolDef;
}

// ---- areas ---------------------------------------------------------------------------------------------------------

const areaListSchema = z.object({});
const areaList: ToolDef<typeof areaListSchema> = {
  name: 'area_list', part: 2, schema: areaListSchema,
  description: 'All areas of life with how many goals, projects, open tasks and habits each has.',
  handler: async () => {
    const [areas, goals, projects, tasks, habits] = await Promise.all([listAreas(), listGoals({}), listProjects({}), admin().from('tasks').select('area_id').is('deleted_at', null).neq('status', 'done').limit(2000), listHabits()]);
    const open = (tasks.data ?? []) as { area_id: string | null }[];
    return { message: `${areas.length} area(s).`, data: areas.map((a) => ({ id: a.id, name: a.name, goals: goals.filter((g) => g.area_id === a.id).length, projects: projects.filter((p) => p.area_id === a.id).length, open_tasks: open.filter((t) => t.area_id === a.id).length, habits: habits.filter((h) => h.area_id === a.id).length })) };
  },
};

const areaCreateSchema = z.object({ name: z.string().min(1).max(60).describe('name of the new area'), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('colour like #22c55e') });
const areaCreate: ToolDef<typeof areaCreateSchema> = {
  name: 'area_create', part: 2, schema: areaCreateSchema,
  description: 'Create a new area of life.',
  handler: async (input) => {
    if ((await listAreas()).some((a) => a.name.toLowerCase() === input.name.trim().toLowerCase())) return bad(`There is already an area called "${input.name}".`);
    const max = Math.max(0, ...(await listAreas()).map((a) => a.sort_order ?? 0));
    const { data, error } = await admin().from('areas').insert({ name: input.name.trim(), color: input.color ?? null, sort_order: max + 1 }).select('*').single();
    if (error) return bad(error.message);
    return { message: `Created the area "${input.name.trim()}".`, data: { before: inverse([{ op: 'row_remove', table: 'areas', id: data.id }]), after: { id: data.id } } };
  },
};

const areaUpdateSchema = z.object({ ref: z.string().min(1).describe('the area: its name'), name: z.string().min(1).max(60).optional().describe('new name'), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('new colour like #22c55e') });
const areaUpdate: ToolDef<typeof areaUpdateSchema> = {
  name: 'area_update', part: 2, schema: areaUpdateSchema,
  description: 'Rename an area or change its colour.',
  handler: async (input) => {
    const a = await areaByName(input.ref);
    if (!a) return bad(`No area called "${input.ref}".`);
    if (!input.name && !input.color) return bad('Say what to change.');
    const patch: Record<string, unknown> = {};
    if (input.name) patch.name = input.name.trim();
    if (input.color) patch.color = input.color;
    const { error } = await admin().from('areas').update(patch).eq('id', a.id);
    if (error) return bad(error.message.includes('unique') ? 'Another area already has that name.' : error.message);
    return { message: `Updated the area "${a.name}".`, data: { before: inverse([{ op: 'row_patch', table: 'areas', id: a.id, patch: { name: a.name, color: a.color } }]), after: patch } };
  },
};

const areaOverviewSchema = z.object({ ref: z.string().min(1).describe('the area: its name') });
const areaOverview: ToolDef<typeof areaOverviewSchema> = {
  name: 'area_overview', part: 2, schema: areaOverviewSchema,
  description: 'Everything in one area: its goals, projects, open tasks and habits.',
  handler: async (input, ctx) => {
    const a = await areaByName(input.ref);
    if (!a) return bad(`No area called "${input.ref}".`);
    const [goals, projects, tasks, habits] = await Promise.all([listGoals({ area_id: a.id }), listProjects({ area_id: a.id }), admin().from('tasks').select('id,title,status,due_date,priority').eq('area_id', a.id).is('deleted_at', null).neq('status', 'done').order('due_date').limit(40), listHabits()]);
    const area = await getArea(a.id);
    return { message: `${area?.name}: ${goals.length} goal(s), ${projects.length} project(s), ${(tasks.data ?? []).length} open task(s) shown.`, data: { goals: goals.map((g) => ({ id: g.id, title: g.title, status: g.status })), projects: projects.map((p) => ({ id: p.id, title: p.title, status: p.status })), open_tasks: tasks.data ?? [], habits: habits.filter((h) => h.area_id === a.id).map((h) => h.name) } };
  },
};

export const entityTools2: ToolDef[] = [
  projectList, projectFull, projectPause, projectDrop, projectReopen, projectComplete, projectMove, projectMerge,
  goalList, goalFull, goalComplete, goalReopen, goalDrop,
  linkTool('goal_link_habit', true, 'goal'), linkTool('goal_unlink_habit', false, 'goal'), linkTool('habit_link', true, null), linkTool('habit_unlink', false, null),
  areaList, areaCreate, areaUpdate, areaOverview,
] as ToolDef[];
