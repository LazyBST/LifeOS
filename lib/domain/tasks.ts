import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { areaByName } from './areas';
import { getProject } from './projects';
import { getGoal } from './goals';
import { addDays, istDate } from '@/lib/time';
import { syncTaskReminders } from './reminders';
import { taskChanged, tasksDeleted } from './habit-tasks';
import { drainOutbox } from '@/lib/google/sync';
import { dueWindow, type TaskFilters } from '@/lib/types/filters';
import type { DateStr, Priority, Task, TaskStatus, UUID } from '@/lib/types/db';

export const MAX_SUBTASK_DEPTH = 3; // spec section 4

export type TaskInput = {
  title: string;
  project_id?: UUID | null;
  goal_id?: UUID | null;
  parent_task_id?: UUID | null;
  area?: string | null;
  area_id?: UUID | null;
  status?: TaskStatus;
  priority?: Priority;
  due_date?: DateStr | null;
  due_at?: string | null;
  duration_min?: number | null;
  estimate_min?: number | null;
  notes_md?: string;
  tags?: string[];
  sort_order?: number;
};

export type TaskPatch = Partial<TaskInput> & { completed_at?: string | null; original_due_date?: string | null };

export type Breadcrumb = {
  area?: { id: UUID; name: string } | null;
  goal?: { id: UUID; title: string; emoji: string | null } | null;
  project?: { id: UUID; title: string; emoji: string | null } | null;
  parents: { id: UUID; title: string }[];
  /** 'Website > Launch MVP' style path used in tool replies */
  path: string;
};


/**
 * Push a scheduled task to Google right after the write, so the event appears
 * in seconds rather than waiting for the next cron tick (spec section 9).
 * `drainOutbox` already no-ops when Google is not configured; errors here are
 * swallowed because a calendar hiccup must never fail a task write — the tick
 * retries from the same outbox rows.
 */
async function pushToCalendar(): Promise<void> {
  try {
    await drainOutbox();
  } catch {
    // the cron tick will retry
  }
}

export async function getTask(id: UUID): Promise<Task | null> {
  const { data } = await admin().from('tasks').select('*').eq('id', id).is('deleted_at', null).maybeSingle();
  return (data as Task) ?? null;
}

export async function getTaskOrThrow(id: UUID): Promise<Task> {
  const t = await getTask(id);
  if (!t) throw new Error(`No task ${id}`);
  return t;
}

/** Depth of a task: 0 for a top-level task, 1 for its child, and so on. */
export async function taskDepth(parentId: UUID | null | undefined): Promise<number> {
  let depth = 0;
  let cur = parentId ?? null;
  const seen = new Set<string>();
  while (cur) {
    if (seen.has(cur)) throw new Error('Subtask cycle detected');
    seen.add(cur);
    depth += 1;
    if (depth > MAX_SUBTASK_DEPTH + 2) throw new Error('Subtask nesting too deep');
    const { data } = await admin().from('tasks').select('parent_task_id').eq('id', cur).maybeSingle();
    cur = (data?.parent_task_id as UUID | null) ?? null;
  }
  return depth;
}

export async function listTasks(f: TaskFilters = {}): Promise<Task[]> {
  const today = istDate();
  let q = admin().from('tasks').select('*').is('deleted_at', null);
  if (f.area_id) q = q.eq('area_id', f.area_id);
  if (f.goal_id) q = q.eq('goal_id', f.goal_id);
  if (f.project_id) q = q.eq('project_id', f.project_id);
  if (f.parent_task_id !== undefined) {
    q = f.parent_task_id === null ? q.is('parent_task_id', null) : q.eq('parent_task_id', f.parent_task_id);
  } else if (f.top_level_only || f.subtasks === 'nested') {
    q = q.is('parent_task_id', null);
  }
  // subtasks: 'only' is applied by the caller, which knows which tasks have subtasks (see listTasksAction)
  if (f.priority?.length) q = q.in('priority', f.priority);
  if (f.status?.length) q = q.in('status', f.status);
  else if (f.include_done === false) q = q.neq('status', 'done');
  const win = dueWindow(f, today, addDays);
  if (win) {
    if (win.none) q = q.is('due_date', null);
    if (win.gte) q = q.gte('due_date', win.gte);
    if (win.lte) q = q.lte('due_date', win.lte);
    if (win.lt) q = q.lt('due_date', win.lt).neq('status', 'done');
  }
  if (f.tag) q = q.contains('tags', [f.tag]);
  if (f.q?.trim()) q = q.ilike('title', `%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const { data, error } = await q
    .order('sort_order')
    .order('priority')
    .order('created_at')
    .limit(f.limit ?? 500);
  if (error) throw new Error(`tasks: ${error.message}`);
  return data as Task[];
}

export async function createTask(input: TaskInput): Promise<Task> {
  if (input.parent_task_id) {
    const depth = await taskDepth(input.parent_task_id);
    if (depth >= MAX_SUBTASK_DEPTH) {
      throw new Error(`Subtasks only nest ${MAX_SUBTASK_DEPTH} levels deep`);
    }
  }
  const area_id = input.area_id ?? (input.area ? (await areaByName(input.area))?.id ?? null : null);
  const row = {
    title: input.title,
    project_id: input.project_id ?? null,
    goal_id: input.goal_id ?? null,
    parent_task_id: input.parent_task_id ?? null,
    area_id,
    status: input.status ?? 'todo',
    priority: input.priority ?? 'P2',
    due_date: input.due_date ?? (input.due_at ? input.due_at.slice(0, 10) : null),
    due_at: input.due_at ?? null,
    duration_min: input.duration_min ?? null,
    estimate_min: input.estimate_min ?? null,
    notes_md: input.notes_md ?? '',
    tags: input.tags ?? [],
    sort_order: input.sort_order ?? Date.now() / 1000,
  };
  // the DB triggers fix up goal_id / area_id from the parent (spec section 4)
  const { data, error } = await admin().from('tasks').insert(row).select('*').single();
  if (error) throw new Error(`task_create: ${error.message}`);
  const task = data as Task;
  // A task with a clock time gets its reminder pair now, so cancelling or
  // moving the task later updates them (spec section 8).
  if (task.due_at) {
    await syncTaskReminders(task);
    await pushToCalendar();
  }
  return task;
}

export async function updateTask(id: UUID, patch: TaskPatch): Promise<Task> {
  if (patch.parent_task_id) {
    if (patch.parent_task_id === id) throw new Error('A task cannot be its own parent');
    const depth = await taskDepth(patch.parent_task_id);
    if (depth >= MAX_SUBTASK_DEPTH) throw new Error(`Subtasks only nest ${MAX_SUBTASK_DEPTH} levels deep`);
  }
  const row: Record<string, unknown> = {};
  for (const k of [
    'title', 'project_id', 'goal_id', 'parent_task_id', 'status', 'priority',
    'due_date', 'due_at', 'duration_min', 'estimate_min', 'notes_md', 'tags',
    'sort_order', 'completed_at', 'original_due_date',
  ] as const) {
    if (patch[k] !== undefined) row[k] = patch[k];
  }
  if (patch.area_id !== undefined) row.area_id = patch.area_id;
  else if (patch.area !== undefined) row.area_id = patch.area ? (await areaByName(patch.area))?.id ?? null : null;
  if (patch.due_at !== undefined && patch.due_date === undefined) {
    row.due_date = patch.due_at ? String(patch.due_at).slice(0, 10) : null;
  }
  const { data, error } = await admin().from('tasks').update(row).eq('id', id).select('*').single();
  if (error) throw new Error(`task_update: ${error.message}`);
  const task = data as Task;
  if (row.due_at !== undefined || row.status !== undefined || row.title !== undefined) {
    await syncTaskReminders(task);
    if (task.due_at || row.due_at === null) await pushToCalendar();
  }
  // a task that counts for a habit takes the habit's day along: every way of changing a task comes through here
  if (row.status !== undefined || row.due_at !== undefined || row.due_date !== undefined) await taskChanged(task, row.status !== undefined);
  return task;
}

export async function completeTask(id: UUID, completedAt?: string | null): Promise<Task> {
  const t = await updateTask(id, { status: 'done' });
  if (completedAt) {
    const { data } = await admin()
      .from('tasks')
      .update({ completed_at: completedAt })
      .eq('id', id)
      .select('*')
      .single();
    return (data as Task) ?? t;
  }
  return t;
}

export async function reopenTask(id: UUID): Promise<Task> {
  return updateTask(id, { status: 'todo' });
}

export async function deleteTask(id: UUID): Promise<Task> {
  const now = new Date().toISOString();
  const { data, error } = await admin()
    .from('tasks')
    .update({ deleted_at: now })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(`task_delete: ${error.message}`);
  await syncTaskReminders(data as Task);
  if ((data as Task).due_at) await pushToCalendar();
  await admin().from('task_events').insert({
    task_id: id,
    goal_id: (data as Task).goal_id,
    project_id: (data as Task).project_id,
    area_id: (data as Task).area_id,
    event: 'deleted',
    estimate_min: (data as Task).estimate_min,
  });
  // subtasks at every depth go with it, stamped identically so a restore brings back exactly those
  let level: string[] = [id];
  const gone = [id];
  for (let depth = 0; depth < MAX_SUBTASK_DEPTH + 1 && level.length; depth++) {
    const { data: kids } = await admin().from('tasks').update({ deleted_at: now }).in('parent_task_id', level).is('deleted_at', null).select('id');
    level = (kids ?? []).map((k: { id: string }) => k.id);
    gone.push(...level);
  }
  await tasksDeleted(gone);
  return data as Task;
}

/** Undo a delete: the task and the subtasks that were deleted along with it. */
export async function restoreTask(id: UUID): Promise<void> {
  const { data: t } = await admin().from('tasks').select('deleted_at').eq('id', id).maybeSingle();
  const stamp = t?.deleted_at as string | null | undefined;
  await admin().from('tasks').update({ deleted_at: null }).eq('id', id);
  let level: string[] = [id];
  for (let depth = 0; depth < MAX_SUBTASK_DEPTH + 1 && level.length && stamp; depth++) {
    const { data: kids } = await admin().from('tasks').update({ deleted_at: null }).in('parent_task_id', level).eq('deleted_at', stamp).select('id');
    level = (kids ?? []).map((k: { id: string }) => k.id);
  }
}

/** Board drag-and-drop: move a card to a column and position. */
export async function moveTask(id: UUID, status: TaskStatus, sortOrder?: number): Promise<Task> {
  return updateTask(id, { status, ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}) });
}

export async function listSubtasks(parentId: UUID): Promise<Task[]> {
  return listTasks({ parent_task_id: parentId, include_done: true });
}

export async function breadcrumbFor(task: Task): Promise<Breadcrumb> {
  const [project, goal] = await Promise.all([
    task.project_id ? getProject(task.project_id) : Promise.resolve(null),
    task.goal_id ? getGoal(task.goal_id) : Promise.resolve(null),
  ]);
  const parents: { id: UUID; title: string }[] = [];
  let cur = task.parent_task_id;
  while (cur && parents.length < MAX_SUBTASK_DEPTH + 1) {
    const p = await getTask(cur);
    if (!p) break;
    parents.unshift({ id: p.id, title: p.title });
    cur = p.parent_task_id;
  }
  let area: { id: UUID; name: string } | null = null;
  if (task.area_id) {
    const { data } = await admin().from('areas').select('id,name').eq('id', task.area_id).maybeSingle();
    area = (data as { id: UUID; name: string }) ?? null;
  }
  const parts = [goal?.title, project?.title, ...parents.map((p) => p.title)].filter(Boolean) as string[];
  return { area, goal, project, parents, path: parts.join(' > ') };
}

/** Counts used on board cards. */
export async function subtaskCounts(ids: UUID[]): Promise<Record<string, { total: number; done: number }>> {
  if (ids.length === 0) return {};
  const { data } = await admin()
    .from('tasks')
    .select('parent_task_id,status')
    .in('parent_task_id', ids)
    .is('deleted_at', null);
  const out: Record<string, { total: number; done: number }> = {};
  for (const r of (data ?? []) as { parent_task_id: string; status: TaskStatus }[]) {
    const e = (out[r.parent_task_id] ??= { total: 0, done: 0 });
    e.total += 1;
    if (r.status === 'done') e.done += 1;
  }
  return out;
}
