import { loadHabitRows } from '@/lib/domain/habit-rows';
import { inSavedOrder } from '@/lib/domain/habits';
import { HabitRow } from '@/components/habits/HabitRow';
import { HabitOrderList } from '@/components/habits/HabitOrderList';

/** Today's focus habits, above everything else on the dashboard, in your saved order. Shows nothing when there are none. */
export async function FocusHabits() {
  const data = await loadHabitRows().catch(() => null);
  const focus = await inSavedOrder((data?.statuses ?? []).filter((s) => s.is_focus && s.due && !s.skipped));
  if (!data || focus.length === 0) return null;
  const done = focus.filter((s) => s.done).length;
  return (
    <section aria-label="Focus habits" className="rounded-2xl border border-amber-300/70 bg-card p-3 dark:border-amber-500/40">
      <h2 className="mb-2 flex items-baseline gap-2 px-1 text-sm font-semibold"><span><span className="text-amber-500">★</span> Focus</span><span className="text-xs font-normal text-muted-foreground">{done} of {focus.length} done today</span></h2>
      <HabitOrderList listKey="habits-focus-today" className="flex flex-col gap-1.5" items={focus.map((s) => ({ id: s.id, node: <HabitRow h={data.rows.get(s.id)!} /> }))} />
    </section>
  );
}

export default FocusHabits;
