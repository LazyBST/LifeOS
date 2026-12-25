import Link from 'next/link';
import { habitDueOn, habitIdsFor, listHabits, type HabitLinkType } from '@/lib/domain/habits';
import { loadHabitRows } from '@/lib/domain/habit-rows';
import { dayKey, linkedTasks } from '@/lib/domain/habit-tasks';
import { weekStart } from '@/lib/domain/lifecal-math';
import { addDays, istDate } from '@/lib/time';
import type { HabitRowData } from './HabitRow';
import { LinkedHabitRow } from './LinkedHabitRow';
import { HabitPicker } from './HabitPicker';

/** Habits attached to a goal, project or task: one compact row each, plus a type-to-find-or-create picker. */
export async function LinkedHabits({ entityType, entityId, areaId, title }: { entityType: HabitLinkType; entityId: string; areaId?: string | null; title: string }) {
  const today = istDate(), monday = weekStart(today);
  const [ids, all, { rows }, linked] = await Promise.all([habitIdsFor(entityType, entityId).catch(() => new Set<string>()), listHabits().catch(() => []), loadHabitRows().catch(() => ({ rows: new Map<string, HabitRowData>() })), linkedTasks(today, today).catch(() => new Map() as Awaited<ReturnType<typeof linkedTasks>>)]);
  const byId = new Map(all.map((h) => [h.id, h]));
  /** ticked days since Monday, out of the days it is scheduled this whole week */
  const thisWeek = (r: HabitRowData) => { const h = byId.get(r.id); return `${r.week.filter((d) => d.date >= monday && d.done).length} of ${h ? Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => habitDueOn(h, d)).length : 7}`; };
  const mine = [...ids].map((id) => rows.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      {mine.length === 0 && <p className="text-xs text-muted-foreground">No habits yet. Type below to attach an existing habit or create a new one.</p>}
      <div className="flex flex-col gap-1.5">
        {mine.map((h) => (
          <div key={h.id}>
            <LinkedHabitRow h={h} entityType={entityType} entityId={entityId} />
            <p className="px-3 pt-0.5 text-xs text-muted-foreground">
              This week {thisWeek(h)}
              {(linked.get(dayKey(h.id, today)) ?? []).map((t) => <span key={t.id}> · today’s task: <Link href={`/tasks/${t.id}`} className={`text-foreground hover:underline ${t.done ? 'line-through opacity-60' : ''}`}>{t.title}</Link></span>)}
            </p>
          </div>
        ))}
      </div>
      <HabitPicker entityType={entityType} entityId={entityId} areaId={areaId} options={all.filter((h) => !ids.has(h.id)).map((h) => ({ id: h.id, name: h.name, emoji: h.emoji, focus: h.is_focus }))} />
    </section>
  );
}
