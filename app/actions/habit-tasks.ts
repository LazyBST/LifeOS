'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth';
import { linkTaskToHabit, unlinkTask } from '@/lib/domain/habit-tasks';
import { setHideLinkedHabits } from '@/lib/domain/calendar-prefs';
import { type ActionResult, run } from './_result';

/** Make a task count for a habit on one day (the task's own day; a task without a date gets `date`). */
export async function linkTaskToHabitAction(habitId: string, taskId: string, date?: string): Promise<ActionResult<{ habit: string; date: string }>> {
  return run(async () => {
    await requireUser();
    if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a valid date.');
    const r = await linkTaskToHabit({ habitId, taskId, date });
    revalidatePath('/', 'layout');
    return { habit: r.habit.name, date: r.date };
  });
}

export async function unlinkTaskFromHabitAction(taskId: string): Promise<ActionResult<null>> {
  return run(async () => {
    await requireUser();
    await unlinkTask(taskId);
    revalidatePath('/', 'layout');
    return null;
  });
}

/** Calendar: draw only the linked task for a habit's day (on, the default), or both as before (off). */
export async function setHideLinkedHabitsAction(on: boolean): Promise<ActionResult<null>> {
  return run(async () => {
    await requireUser();
    await setHideLinkedHabits(on === true);
    return null;
  });
}
