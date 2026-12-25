// Tasks that count for a habit on one day. The link decides nothing by itself: finishing a linked task makes the ordinary
// habit check-in (marked with the task that made it), and only a check-in made that way is ever taken back. One made or
// changed by hand has no mark, and is never touched. Nothing here ever marks a habit missed.
import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { istDate } from '@/lib/time';
import { getHabit, habitDayTimes, habitDueOn } from './habits';
import { noteEffect, recordEffect, type CheckinState, type HabitEffect } from './habit-effects';
import type { Habit, Task, UUID } from '@/lib/types/db';

export type HabitTaskLink = { habit_id: UUID; date: string; task_id: UUID };
export type LinkedTask = { id: UUID; title: string; done: boolean };
const NEEDS_0031 = 'Run supabase/migrations/0031_habit_instance_tasks.sql in Supabase first.';
type DbError = { message: string; code?: string } | null;
const notInstalled = (e: DbError): boolean => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /habit_instance_tasks/.test(e.message));

/** The day a task sits on, in India time; null when it has no date. */
export const taskDay = (t: Pick<Task, 'due_at' | 'due_date'>): string | null => (t.due_at ? istDate(new Date(t.due_at)) : t.due_date);

async function linksWhere(column: 'task_id' | 'habit_id', ids: UUID[], date?: string): Promise<HabitTaskLink[]> {
  if (!ids.length) return [];
  let q = admin().from('habit_instance_tasks').select('habit_id,date,task_id').in(column, ids);
  if (date) q = q.eq('date', date);
  const { data, error } = await q;
  if (error) { if (notInstalled(error)) return []; throw new Error(`habit link: ${error.message}`); }
  return (data ?? []) as HabitTaskLink[];
}

async function addLink(l: HabitTaskLink): Promise<void> {
  const { error } = await admin().from('habit_instance_tasks').insert(l);
  if (error) throw new Error(notInstalled(error) ? NEEDS_0031 : `habit link: ${error.message}`);
  recordEffect({ kind: 'link', ...l, was: false });
}
async function removeLink(l: HabitTaskLink): Promise<void> {
  const { error } = await admin().from('habit_instance_tasks').delete().eq('habit_id', l.habit_id).eq('date', l.date).eq('task_id', l.task_id);
  if (error) throw new Error(`habit link: ${error.message}`);
  recordEffect({ kind: 'link', habit_id: l.habit_id, date: l.date, task_id: l.task_id, was: true });
}

// ---- the check-in ------------------------------------------------------------------------------------------------------

async function checkinOf(habitId: UUID, date: string): Promise<CheckinState> {
  const { data, error } = await admin().from('habit_checkins').select('*').eq('habit_id', habitId).eq('checkin_date', date).maybeSingle();
  if (error) throw new Error(`habit check-in: ${error.message}`);
  return data ? { value: Number(data.value), note: (data.note as string | null) ?? null, source_task_id: (data.source_task_id as string | null) ?? null } : null;
}
async function writeCheckin(habitId: UUID, date: string, before: CheckinState, after: CheckinState): Promise<void> {
  const { error } = after
    ? await admin().from('habit_checkins').upsert({ habit_id: habitId, checkin_date: date, ...after }, { onConflict: 'habit_id,checkin_date' })
    : await admin().from('habit_checkins').delete().eq('habit_id', habitId).eq('checkin_date', date);
  if (error) throw new Error(`habit check-in: ${error.message}`);
  recordEffect({ kind: 'checkin', habit_id: habitId, date, before, after });
}

/** The linked tasks of one habit's day that are finished. */
async function finished(habitId: UUID, date: string): Promise<UUID[]> {
  const ids = (await linksWhere('habit_id', [habitId], date)).map((l) => l.task_id);
  if (!ids.length) return [];
  const { data } = await admin().from('tasks').select('id').in('id', ids).eq('status', 'done').is('deleted_at', null);
  return ((data ?? []) as { id: string }[]).map((t) => t.id);
}

/** A linked task was finished: tick the habit for its own day, unless something was entered there by hand. */
async function tick(habit: Habit, date: string, taskId: UUID): Promise<void> {
  if (habit.archived_at) return;
  const now = await checkinOf(habit.id, date);
  if (now && now.value !== 0) return; // ticked, counted, skipped or marked missed already: not ours to change
  await writeCheckin(habit.id, date, now, { value: Number(habit.target_value), note: 'from a linked task', source_task_id: taskId });
  noteEffect(`Checked in ${habit.name} for ${date}.`);
  if (date === istDate()) {
    // an ordinary check-in in every way, so a matching Google Task is completed too; a failure there must not matter here
    const { pushHabitCheckin } = await import('@/lib/google/habit-sync');
    await pushHabitCheckin(habit, date).catch(() => false);
  }
}

/** A linked task stopped being finished (or stopped counting): take back the tick it made, unless another finished task keeps it. */
async function untick(habitId: UUID, date: string, taskId: UUID): Promise<void> {
  const now = await checkinOf(habitId, date);
  if (!now || now.source_task_id !== taskId) return; // made by hand, or by another task that is still finished
  const other = (await finished(habitId, date)).find((id) => id !== taskId);
  await writeCheckin(habitId, date, now, other ? { ...now, source_task_id: other } : null);
  if (!other) noteEffect(`${(await getHabit(habitId))?.name ?? 'The habit'} is no longer ticked for ${date}.`);
}

/** The link is going away but the work was done: the tick stays, from now on as an ordinary one. */
async function keepTick(habitId: UUID, date: string, taskId: UUID): Promise<void> {
  const now = await checkinOf(habitId, date);
  if (now && now.source_task_id === taskId) await writeCheckin(habitId, date, now, { ...now, source_task_id: null });
}

// ---- is the habit there that day? --------------------------------------------------------------------------------------

/** Scheduled by its days of the week, or a session moved to that day; and not archived or skipped. */
export async function habitOnDay(habit: Habit, date: string): Promise<'yes' | 'archived' | 'skipped' | 'not scheduled'> {
  if (habit.archived_at) return 'archived';
  if ((await checkinOf(habit.id, date))?.value === -2) return 'skipped';
  if (habitDueOn(habit, date)) return 'yes';
  return (await habitDayTimes(date, date)).some((o) => o.habit_id === habit.id && o.extra) ? 'yes' : 'not scheduled';
}

// ---- what happens when a task changes ----------------------------------------------------------------------------------

/** After a task's status or date changed. Moving it takes the link along, or drops it when the habit is not on the new day. */
export async function taskChanged(task: Task, statusChanged: boolean): Promise<void> {
  const [link] = await linksWhere('task_id', [task.id]);
  if (!link) return;
  const done = task.status === 'done', day = taskDay(task);
  if (day === link.date) {
    if (!statusChanged) return;
    if (!done) return untick(link.habit_id, link.date, task.id);
    const habit = await getHabit(link.habit_id);
    if (habit) await tick(habit, link.date, task.id);
    return;
  }
  const habit = await getHabit(link.habit_id);
  const follows = !!day && !!habit && (await habitOnDay(habit, day)) === 'yes';
  if (!follows) {
    if (done) await keepTick(link.habit_id, link.date, task.id); else await untick(link.habit_id, link.date, task.id);
    await removeLink(link);
    noteEffect(`It no longer counts for ${habit?.name ?? 'its habit'}${day ? `, which is not on ${day}` : ''}.`);
    return;
  }
  await untick(link.habit_id, link.date, task.id);
  await removeLink(link);
  await addLink({ ...link, date: day });
  noteEffect(`It now counts for ${habit.name} on ${day}.`);
  if (done) await tick(habit, day, task.id);
}

/** Tasks were deleted: their links go. A tick made by a finished one stays. */
export async function tasksDeleted(taskIds: UUID[]): Promise<void> {
  for (let i = 0; i < taskIds.length; i += 100) {
    for (const link of await linksWhere('task_id', taskIds.slice(i, i + 100))) {
      await keepTick(link.habit_id, link.date, link.task_id);
      await removeLink(link);
    }
  }
}

/** The habit was skipped, archived, or its session moved to another day: the tasks stay, their links go. */
export async function dropHabitLinks(habitId: UUID, date?: string): Promise<void> {
  for (const link of await linksWhere('habit_id', [habitId], date)) {
    await keepTick(habitId, link.date, link.task_id);
    await removeLink(link);
  }
}

// ---- linking by hand ---------------------------------------------------------------------------------------------------

/** Make a task count for a habit on one day. A task without a date gets that day. Returns what the person should be told. */
export async function linkTaskToHabit(input: { habitId: UUID; taskId: UUID; date?: string }): Promise<{ habit: Habit; task: Task; date: string; already: boolean; dated: boolean }> {
  const { getTaskOrThrow, updateTask } = await import('./tasks');
  const [habit, found] = await Promise.all([getHabit(input.habitId), getTaskOrThrow(input.taskId)]);
  if (!habit) throw new Error('That habit no longer exists.');
  let task = found;
  const day = taskDay(task), date = input.date ?? day ?? istDate();
  if (day && day !== date) throw new Error(`"${task.title}" is on ${day}, not ${date}. Move the task first.`);
  const on = await habitOnDay(habit, date);
  if (on !== 'yes') throw new Error(`${habit.name} is ${on}${on === 'archived' ? '' : ` on ${date}`}, so a task cannot count for it then.`);
  const [link] = await linksWhere('task_id', [task.id]);
  if (link?.habit_id === habit.id && link.date === date) return { habit, task, date, already: true, dated: false };
  if (link) throw new Error(`"${task.title}" already counts for ${(await getHabit(link.habit_id))?.name ?? 'another habit'}. Unlink it first.`);
  await addLink({ habit_id: habit.id, date, task_id: task.id }); // first, so a missing migration changes nothing at all
  if (!day) task = await updateTask(task.id, { due_date: date });
  if (task.status === 'done') await tick(habit, date, task.id);
  return { habit, task, date, already: false, dated: !day };
}

/** Stop a task counting for its habit. A tick it made is taken back, unless another finished task keeps it. */
export async function unlinkTask(taskId: UUID): Promise<{ habit: Habit | null; date: string } | null> {
  const [link] = await linksWhere('task_id', [taskId]);
  if (!link) return null;
  await untick(link.habit_id, link.date, taskId);
  await removeLink(link);
  return { habit: await getHabit(link.habit_id), date: link.date };
}

// ---- reading -----------------------------------------------------------------------------------------------------------

export const dayKey = (habitId: UUID, date: string): string => `${habitId}|${date}`;

/** The linked tasks per habit and day (key: dayKey). Empty until migration 0031 is run. */
export async function linkedTasks(from: string, to: string): Promise<Map<string, LinkedTask[]>> {
  const out = new Map<string, LinkedTask[]>();
  const { data, error } = await admin().from('habit_instance_tasks').select('habit_id,date,task_id').gte('date', from).lte('date', to).order('created_at').limit(1000);
  const links = error ? [] : ((data ?? []) as HabitTaskLink[]);
  if (!links.length) return out;
  const { data: tasks } = await admin().from('tasks').select('id,title,status').in('id', links.map((l) => l.task_id)).is('deleted_at', null);
  const byId = new Map(((tasks ?? []) as { id: string; title: string; status: string }[]).map((t) => [t.id, { id: t.id, title: t.title, done: t.status === 'done' }]));
  for (const l of links) { const t = byId.get(l.task_id); if (t) out.set(dayKey(l.habit_id, l.date), [...(out.get(dayKey(l.habit_id, l.date)) ?? []), t]); }
  return out;
}

/** The habit day a task counts for, if any. */
export async function habitDayOf(taskId: UUID): Promise<{ habit: Habit; date: string; checkin: CheckinState } | null> {
  const [link] = await linksWhere('task_id', [taskId]);
  const habit = link ? await getHabit(link.habit_id) : null;
  return habit ? { habit, date: link.date, checkin: await checkinOf(habit.id, link.date) } : null;
}

// ---- undo --------------------------------------------------------------------------------------------------------------

const sameCheckin = (a: CheckinState, b: CheckinState) => (a === null || b === null ? a === b : a.value === b.value && a.source_task_id === b.source_task_id);

/**
 * Put back what a task change did to habits. The task itself has been put back first, and that already runs the rules
 * above; this restores exactly what was there. A check-in edited by hand since is left alone.
 */
export async function restoreEffects(effects: HabitEffect[]): Promise<void> {
  for (const e of [...effects].reverse()) {
    if (e.kind === 'link') {
      const link = { habit_id: e.habit_id, date: e.date, task_id: e.task_id };
      const has = (await linksWhere('task_id', [e.task_id])).some((l) => l.habit_id === e.habit_id && l.date === e.date);
      if (has && !e.was) await removeLink(link);
      if (!has && e.was) { for (const l of await linksWhere('task_id', [e.task_id])) await removeLink(l); await addLink(link); }
    } else {
      const now = await checkinOf(e.habit_id, e.date);
      if (now === null || sameCheckin(now, e.after)) { if (!sameCheckin(now, e.before)) await writeCheckin(e.habit_id, e.date, now, e.before); }
    }
  }
}
