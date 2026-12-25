// Make a task count for a habit on one day, or stop it. The rules live in lib/domain/habit-tasks.ts.
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { linkTaskToHabit, unlinkTask } from '@/lib/domain/habit-tasks';
import { bad, inverse, isStop, pick, toDate } from './kit';

const linkSchema = z.object({
  habit_ref: z.string().min(1).describe('the habit: its id or name'),
  task_ref: z.string().min(1).describe('the task: its id or name'),
  date: z.string().optional().describe('the day it counts for, YYYY-MM-DD or words; default the task\'s own day. A task without a date gets this day (today if left out).'),
});

const habitLinkTask: ToolDef<typeof linkSchema> = {
  name: 'habit_link_task', part: 2, schema: linkSchema,
  description: 'Make one task count for a habit on one day: finishing the task ticks the habit for that day, and moving the task takes the link along. Several tasks can count for the same habit on the same day. (For a standing link between a habit and a goal, project or task use habit_link.)',
  handler: async (input, ctx) => {
    const h = await pick('habit', input.habit_ref, ctx, 'habit');
    if (isStop(h)) return h.stop;
    const t = await pick('task', input.task_ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const date = input.date ? toDate(input.date, ctx) : undefined;
    if (date === null) return bad(`Could not understand the date "${input.date}".`);
    const r = await linkTaskToHabit({ habitId: h.id, taskId: t.id, date });
    if (r.already) return { message: `"${r.task.title}" already counts for ${r.habit.name} on ${r.date}.`, data: { habit: r.habit.name, date: r.date } };
    return {
      message: `"${r.task.title}" now counts for ${r.habit.name} on ${r.date}.${r.dated ? ' It had no date, so it is set for that day.' : ''}`,
      touched: [{ type: 'task', id: r.task.id, title: r.task.title }],
      data: { before: inverse(r.dated ? [{ op: 'task_patch', id: r.task.id, patch: { due_date: null } }] : []), after: { habit: r.habit.name, date: r.date, task_id: r.task.id } },
    };
  },
};

const unlinkSchema = z.object({ task_ref: z.string().min(1).describe('the task to unlink: its id or name') });

const habitUnlinkTask: ToolDef<typeof unlinkSchema> = {
  name: 'habit_unlink_task', part: 2, schema: unlinkSchema,
  description: 'Stop a task counting for its habit. The task and the habit both stay. A tick the task made is taken back, unless another finished task counts for the same day; a tick made by hand stays.',
  handler: async (input, ctx) => {
    const t = await pick('task', input.task_ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const r = await unlinkTask(t.id);
    if (!r) return bad(`"${t.title}" does not count for any habit.`);
    return { message: `"${t.title}" no longer counts for ${r.habit?.name ?? 'its habit'} on ${r.date}.`, touched: [{ type: 'task', id: t.id, title: t.title }], data: { before: inverse([]), after: { task_id: t.id, date: r.date } } };
  },
};

export const habitDayTools: ToolDef[] = [habitLinkTask, habitUnlinkTask] as ToolDef[];
