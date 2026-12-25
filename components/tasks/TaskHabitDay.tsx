import { habitDayOf, habitOnDay, taskDay } from '@/lib/domain/habit-tasks';
import { listHabits } from '@/lib/domain/habits';
import { istDate } from '@/lib/time';
import type { Task } from '@/lib/types/db';
import { TaskHabitDayControl } from './TaskHabitDayControl';

/** Which habit this task counts for, and on which day, with a control to link or unlink it. */
export async function TaskHabitDay({ task, bare }: { task: Task; /** inside a widget, which has its own title */ bare?: boolean }) {
  const day = taskDay(task);
  const link = await habitDayOf(task.id).catch(() => null);
  const habits = link ? [] : await listHabits().catch(() => []);
  // a dated task can only count for a habit that is there that day; without a date the day is chosen in the control
  const there = day ? await Promise.all(habits.map(async (h) => (await habitOnDay(h, day).catch(() => 'no')) === 'yes')) : habits.map(() => true);
  return (
    <section className={`space-y-2 ${bare ? '' : 'rounded-2xl border border-border bg-card p-4'}`}>
      {!bare && <h2 className="text-sm font-semibold">Counts for a habit</h2>}
      <TaskHabitDayControl
        taskId={task.id} day={day} today={istDate()}
        linked={link && { habit: `${link.habit.emoji ? `${link.habit.emoji} ` : ''}${link.habit.name}`, date: link.date, ticked: (link.checkin?.value ?? 0) >= Number(link.habit.target_value) }}
        options={habits.filter((_, i) => there[i]).map((h) => ({ id: h.id, name: `${h.is_focus ? '★ ' : ''}${h.emoji ? `${h.emoji} ` : ''}${h.name}`, days: h.days_of_week }))}
      />
    </section>
  );
}
