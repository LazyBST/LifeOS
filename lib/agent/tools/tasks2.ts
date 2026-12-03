// Task tools for the connector: move, schedule, bulk edit/complete, reorder, tree, duplicate, notes.
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { istDate, istInstant } from '@/lib/time';
import { completeTask, createTask, getTaskOrThrow, listTasks, updateTask, type TaskPatch } from '@/lib/domain/tasks';
import { getProject } from '@/lib/domain/projects';
import type { Task } from '@/lib/types/db';
import type { TaskFilters } from '@/lib/types/filters';
import { DATE, HHMM, apply, bad, inverse, isStop, pick, toDate, type Inverse } from './kit';

const REF = z.string().min(1).describe('the task: its id or (part of) its name');
const keep = (t: Task, keys: (keyof Task)[]): Record<string, unknown> => Object.fromEntries(keys.map((k) => [k, t[k] ?? null]));
const restore = (t: Task, keys: (keyof Task)[]): Inverse => ({ op: 'task_patch', id: t.id, patch: keep(t, keys) });

// ---- task_move -----------------------------------------------------------------------------------------------------

const moveSchema = z.object({
  ref: REF,
  project_ref: z.string().optional().describe('move it into this project (id or name); it follows the project\'s goal'),
  goal_ref: z.string().optional().describe('move it directly under this goal, with no project'),
  parent_task_ref: z.string().optional().describe('make it a subtask of this task'),
  detach: z.boolean().optional().describe('true = take it out of its project, goal and parent so it stands alone'),
});

const taskMove: ToolDef<typeof moveSchema> = {
  name: 'task_move',
  description: 'Move a task to another project, goal or parent task, or detach it to stand alone. Its subtasks move with it.',
  schema: moveSchema, part: 2,
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const given = [input.project_ref, input.goal_ref, input.parent_task_ref, input.detach].filter((x) => x).length;
    if (given !== 1) return bad('Say exactly one of: a project, a goal, a parent task, or detach.');
    const before = await getTaskOrThrow(t.id);
    const patch: Record<string, unknown> = {};
    let where = 'standing alone';
    if (input.detach) Object.assign(patch, { project_id: null, goal_id: null, parent_task_id: null });
    else if (input.project_ref) {
      const p = await pick('project', input.project_ref, ctx, 'project');
      if (isStop(p)) return p.stop;
      const proj = await getProject(p.id);
      Object.assign(patch, { project_id: p.id, goal_id: proj?.goal_id ?? null, parent_task_id: null });
      where = `project "${p.title}"`;
    } else if (input.goal_ref) {
      const g = await pick('goal', input.goal_ref, ctx, 'goal');
      if (isStop(g)) return g.stop;
      Object.assign(patch, { project_id: null, goal_id: g.id, parent_task_id: null });
      where = `goal "${g.title}"`;
    } else {
      const p = await pick('task', input.parent_task_ref!, ctx, 'parent task');
      if (isStop(p)) return p.stop;
      if (p.id === t.id) return bad('A task cannot be its own parent.');
      patch.parent_task_id = p.id;
      where = `a subtask of "${p.title}"`;
    }
    const after = await updateTask(t.id, patch as TaskPatch);
    return { message: `"${after.title}" is now ${where}.`, touched: [{ type: 'task', id: after.id, title: after.title }], data: { before: inverse([restore(before, ['project_id', 'goal_id', 'parent_task_id'])]), after: { id: after.id, project_id: after.project_id, goal_id: after.goal_id, parent_task_id: after.parent_task_id } } };
  },
};

// ---- task_schedule -------------------------------------------------------------------------------------------------

const scheduleSchema = z.object({
  ref: REF,
  date: z.string().optional().describe('the day, YYYY-MM-DD or words like "friday"; leave out to keep the task\'s current day'),
  start: HHMM.optional().describe('start time that day, India time; leave out for a date with no time'),
  end: HHMM.optional().describe('end time; sets the length together with start'),
  duration_min: z.number().int().positive().max(1440).optional().describe('length in minutes (ignored when end is given)'),
  clear: z.boolean().optional().describe('true = remove the date, time and length from the task'),
});

const taskSchedule: ToolDef<typeof scheduleSchema> = {
  name: 'task_schedule',
  description: 'Set or clear a task\'s day, start time, end time and length in one call.',
  schema: scheduleSchema, part: 2,
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const before = await getTaskOrThrow(t.id);
    const patch: Record<string, unknown> = {};
    let echo: string;
    if (input.clear) {
      Object.assign(patch, { due_date: null, due_at: null, duration_min: null });
      echo = 'is no longer scheduled';
    } else {
      const date = input.date ? toDate(input.date, ctx) : (before.due_at ? istDate(new Date(before.due_at)) : before.due_date);
      if (!date) return bad('Which day? This task has no date yet.');
      if (input.end && !input.start) return bad('An end time needs a start time.');
      if (input.start && input.end && input.end <= input.start) return bad('The end must be after the start.');
      patch.due_date = date;
      patch.due_at = input.start ? istInstant(date, input.start).toISOString() : null;
      if (input.start && input.end) patch.duration_min = Math.round((istInstant(date, input.end).getTime() - istInstant(date, input.start).getTime()) / 60_000);
      else if (input.duration_min) patch.duration_min = input.duration_min;
      echo = `is set for ${date}${input.start ? ` at ${input.start}${input.end ? `–${input.end}` : ''}` : ''}`;
    }
    const after = await updateTask(t.id, patch as TaskPatch);
    return { message: `"${after.title}" ${echo}.`, touched: [{ type: 'task', id: after.id, title: after.title }], data: { before: inverse([restore(before, ['due_date', 'due_at', 'duration_min'])]), after: { id: after.id, due_date: after.due_date, due_at: after.due_at, duration_min: after.duration_min } } };
  },
};

// ---- bulk ----------------------------------------------------------------------------------------------------------

const selection = {
  tasks: z.array(z.string()).optional().describe('task ids or names; leave out to select by the filters below'),
  project_ref: z.string().optional().describe('filter: tasks in this project'),
  goal_ref: z.string().optional().describe('filter: tasks under this goal'),
  overdue: z.boolean().optional().describe('filter: only overdue tasks'),
  status: z.string().optional().describe('filter: only this status, for example todo or doing'),
  tag: z.string().optional().describe('filter: only tasks with this tag'),
  due_from: DATE.optional().describe('filter: due on or after'),
  due_to: DATE.optional().describe('filter: due on or before'),
  q: z.string().optional().describe('filter: title contains this text'),
};

async function select(input: { tasks?: string[]; project_ref?: string; goal_ref?: string; overdue?: boolean; status?: string; tag?: string; due_from?: string; due_to?: string; q?: string }, ctx: Parameters<ToolDef['handler']>[1]): Promise<{ rows: Task[] } | { stop: ReturnType<typeof bad> }> {
  if (input.tasks?.length) {
    const rows: Task[] = [];
    for (const r of input.tasks) {
      const t = await pick('task', r, ctx, 'task');
      if (isStop(t)) return { stop: t.stop };
      rows.push(await getTaskOrThrow(t.id));
    }
    return { rows };
  }
  const f: TaskFilters = { include_done: false, limit: 100 };
  if (input.project_ref) { const p = await pick('project', input.project_ref, ctx, 'project'); if (isStop(p)) return { stop: p.stop }; f.project_id = p.id; }
  if (input.goal_ref) { const g = await pick('goal', input.goal_ref, ctx, 'goal'); if (isStop(g)) return { stop: g.stop }; f.goal_id = g.id; }
  if (input.overdue) f.due = 'overdue';
  else if (input.due_from || input.due_to) { f.due = 'custom'; f.due_from = input.due_from ?? null; f.due_to = input.due_to ?? null; }
  if (input.status) f.status = [input.status];
  if (input.tag) f.tag = input.tag;
  if (input.q) f.q = input.q;
  if (!(input.project_ref || input.goal_ref || input.overdue || input.status || input.tag || input.due_from || input.due_to || input.q)) return { stop: bad('Say which tasks: names, or at least one filter.') };
  return { rows: await listTasks(f) };
}

const bulkUpdateSchema = z.object({
  ...selection,
  set_status: z.string().optional().describe('new status, for example todo, doing or done'),
  set_priority: z.enum(['P0', 'P1', 'P2', 'P3']).optional().describe('new priority'),
  set_due_date: z.union([DATE, z.literal('none')]).optional().describe('new due day YYYY-MM-DD, or "none" to clear it'),
  add_tag: z.string().optional().describe('a tag to add'),
  apply,
});

const taskBulkUpdate: ToolDef<typeof bulkUpdateSchema> = {
  name: 'task_bulk_update',
  description: 'Change status, priority, due day or tags on many tasks at once, chosen by name or by a filter (for example every overdue task in a project). Preview first, then apply.',
  schema: bulkUpdateSchema, part: 2,
  handler: async (input, ctx) => {
    if (!input.set_status && !input.set_priority && !input.set_due_date && !input.add_tag) return bad('Say what to change.');
    const s = await select(input, ctx);
    if ('stop' in s) return s.stop;
    if (!s.rows.length) return bad('No tasks match.');
    const names = s.rows.slice(0, 10).map((t) => t.title).join(', ');
    if (!input.apply) return { message: `Preview only. Would change ${s.rows.length} task(s): ${names}${s.rows.length > 10 ? ', …' : ''}.`, data: { preview: true, count: s.rows.length } };
    const inv: Inverse[] = [];
    let n = 0;
    for (const t of s.rows) {
      const patch: Record<string, unknown> = {};
      if (input.set_status) patch.status = input.set_status;
      if (input.set_priority) patch.priority = input.set_priority;
      if (input.set_due_date) patch.due_date = input.set_due_date === 'none' ? null : input.set_due_date;
      if (input.add_tag && !t.tags.includes(input.add_tag)) patch.tags = [...t.tags, input.add_tag];
      if (!Object.keys(patch).length) continue;
      await updateTask(t.id, patch as TaskPatch);
      inv.push(restore(t, Object.keys(patch) as (keyof Task)[]));
      n++;
    }
    return { message: `Changed ${n} task(s).`, data: n ? { before: inverse(inv), after: { changed: n } } : { changed: 0 } };
  },
};

const bulkCompleteSchema = z.object({ ...selection, apply });

const taskBulkComplete: ToolDef<typeof bulkCompleteSchema> = {
  name: 'task_bulk_complete',
  description: 'Mark many tasks done at once, chosen by name or by a filter. Preview first, then apply.',
  schema: bulkCompleteSchema, part: 2,
  handler: async (input, ctx) => {
    const s = await select(input, ctx);
    if ('stop' in s) return s.stop;
    const rows = s.rows.filter((t) => t.status !== 'done');
    if (!rows.length) return bad('No open tasks match.');
    if (!input.apply) return { message: `Preview only. Would complete ${rows.length} task(s): ${rows.slice(0, 10).map((t) => t.title).join(', ')}${rows.length > 10 ? ', …' : ''}.`, data: { preview: true, count: rows.length } };
    const inv: Inverse[] = [];
    for (const t of rows) { await completeTask(t.id); inv.push(restore(t, ['status', 'completed_at'])); }
    return { message: `Completed ${rows.length} task(s).`, data: { before: inverse(inv), after: { completed: rows.length } } };
  },
};

// ---- reorder, tree, duplicate, note --------------------------------------------------------------------------------

const reorderSchema = z.object({ tasks: z.array(z.string()).min(2).max(50).describe('task ids or names in the order they should appear, first at the top') });

const taskReorder: ToolDef<typeof reorderSchema> = {
  name: 'task_reorder',
  description: 'Put tasks in a given order (the order they show in a project or on a day).',
  schema: reorderSchema, part: 2,
  handler: async (input, ctx) => {
    const rows: Task[] = [];
    for (const r of input.tasks) {
      const t = await pick('task', r, ctx, 'task');
      if (isStop(t)) return t.stop;
      rows.push(await getTaskOrThrow(t.id));
    }
    const base = Math.min(...rows.map((r) => Number(r.sort_order)));
    const inv: Inverse[] = [];
    for (let i = 0; i < rows.length; i++) { await updateTask(rows[i].id, { sort_order: base + i * 0.001 } as TaskPatch); inv.push(restore(rows[i], ['sort_order'])); }
    return { message: `Ordered ${rows.length} tasks.`, data: { before: inverse(inv), after: { ordered: rows.map((r) => r.title) } } };
  },
};

type Node = { id: string; title: string; status: string; due: string | null; children: Node[] };
const treeSchema = z.object({ ref: REF, include_done: z.boolean().optional().describe('also show finished subtasks; default true') });

const taskTree: ToolDef<typeof treeSchema> = {
  name: 'task_tree',
  description: 'A task with all of its subtasks, as a tree, with how many are done.',
  schema: treeSchema, part: 2,
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const root = await getTaskOrThrow(t.id);
    let count = 0, done = 0;
    const build = async (task: Task, depth: number): Promise<Node> => {
      const { data } = await admin().from('tasks').select('*').eq('parent_task_id', task.id).is('deleted_at', null).order('sort_order');
      const kids = depth < 4 && count < 200 ? ((data ?? []) as Task[]) : [];
      const children: Node[] = [];
      for (const k of kids) {
        count++; if (k.status === 'done') done++;
        if (k.status === 'done' && input.include_done === false) continue;
        children.push(await build(k, depth + 1));
      }
      return { id: task.id, title: task.title, status: task.status, due: task.due_date, children };
    };
    const tree = await build(root, 0);
    return { message: `"${root.title}" has ${count} subtask(s), ${done} done.`, data: { tree, subtasks: count, done } };
  },
};

const duplicateSchema = z.object({
  ref: REF,
  title: z.string().optional().describe('title of the copy; default "<name> (copy)"'),
  due_date: DATE.optional().describe('due day for the copy; default none'),
  with_subtasks: z.boolean().optional().describe('copy the subtasks too'),
});

const taskDuplicate: ToolDef<typeof duplicateSchema> = {
  name: 'task_duplicate',
  description: 'Copy a task (not started, optionally with its subtasks) next to the original.',
  schema: duplicateSchema, part: 2,
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const src = await getTaskOrThrow(t.id);
    const made: Task[] = [];
    const copy = async (s: Task, parent: string | null, title: string, due: string | null | undefined): Promise<Task> => {
      const c = await createTask({ title, project_id: s.project_id, goal_id: s.goal_id, parent_task_id: parent ?? s.parent_task_id, area_id: s.area_id, priority: s.priority, due_date: due ?? null, duration_min: s.duration_min, estimate_min: s.estimate_min, tags: s.tags, notes_md: s.notes_md });
      made.push(c);
      return c;
    };
    const top = await copy(src, null, input.title ?? `${src.title} (copy)`, input.due_date);
    if (input.with_subtasks) {
      const walk = async (from: string, into: string, depth: number) => {
        const { data } = await admin().from('tasks').select('*').eq('parent_task_id', from).is('deleted_at', null).order('sort_order');
        for (const k of ((data ?? []) as Task[]).slice(0, 50)) { const c = await copy(k, into, k.title, null); if (depth < 2) await walk(k.id, c.id, depth + 1); }
      };
      await walk(src.id, top.id, 0);
    }
    return { message: `Copied "${src.title}"${made.length > 1 ? ` with ${made.length - 1} subtask(s)` : ''}.`, touched: [{ type: 'task', id: top.id, title: top.title }], data: { before: inverse(made.map((m) => ({ op: 'task_remove' as const, id: m.id }))), after: { id: top.id, copies: made.length } } };
  },
};

const noteSchema = z.object({ ref: REF, text: z.string().min(1).max(5000).describe('text to add at the end of the task\'s notes; what is there stays') });

const taskAddNote: ToolDef<typeof noteSchema> = {
  name: 'task_add_note',
  description: 'Add text to the end of a task\'s notes without overwriting what is already there.',
  schema: noteSchema, part: 2,
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const before = await getTaskOrThrow(t.id);
    await updateTask(t.id, { notes_md: before.notes_md ? `${before.notes_md}\n\n${input.text}` : input.text } as TaskPatch);
    return { message: `Added a note to "${before.title}".`, touched: [{ type: 'task', id: before.id, title: before.title }], data: { before: inverse([restore(before, ['notes_md'])]), after: { id: before.id } } };
  },
};

export const taskTools2: ToolDef[] = [taskMove, taskSchedule, taskBulkUpdate, taskBulkComplete, taskReorder, taskTree, taskDuplicate, taskAddNote] as ToolDef[];
