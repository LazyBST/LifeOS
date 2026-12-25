'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { linkTaskToHabitAction, unlinkTaskFromHabitAction } from '@/app/actions/habit-tasks';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/time';

type Option = { id: string; name: string; /** 1 = Monday .. 7 = Sunday; null or empty = every day */ days: number[] | null };
const onDay = (o: Option, date: string) => !o.days?.length || o.days.includes(((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);

export function TaskHabitDayControl({ taskId, day, today, linked, options }: { taskId: string; /** the task's own day */ day: string | null; today: string; linked: { habit: string; date: string; ticked: boolean } | null; options: Option[] }) {
  const router = useRouter();
  const [habitId, setHabitId] = useState('');
  const [date, setDate] = useState(day ?? today);
  const [pending, start] = useTransition();
  const shown = day ? options : options.filter((o) => onDay(o, date));
  const act = (work: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) => start(async () => {
    const r = await work();
    if (!r.ok) { toast.error(r.error); return; }
    toast.success(done); setHabitId(''); router.refresh();
  });

  if (linked) return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>Counts for <Link href="/habits" className="font-medium hover:underline">{linked.habit}</Link> on {formatDate(linked.date)}{linked.ticked ? ' · ticked ✓' : ''}</span>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => act(() => unlinkTaskFromHabitAction(taskId), 'Unlinked.')}>Unlink</Button>
    </div>
  );
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground">Finishing this task ticks the habit {day ? `for ${formatDate(day)}` : 'for the day you pick, which also becomes the task’s date'}.</p>
      <div className="flex flex-wrap items-center gap-2">
        {!day && <input type="date" aria-label="Day" value={date} onChange={(e) => { setDate(e.target.value || today); setHabitId(''); }} className="h-9 rounded-lg border border-input bg-transparent px-2" />}
        <select aria-label="Habit" value={habitId} onChange={(e) => setHabitId(e.target.value)} className="h-9 min-w-0 max-w-full flex-1 rounded-lg border border-input bg-transparent px-2">
          <option value="">{shown.length ? 'Choose a habit…' : 'No habits on that day'}</option>
          {shown.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <Button type="button" size="sm" disabled={!habitId || pending} onClick={() => act(() => linkTaskToHabitAction(habitId, taskId, date), 'Linked.')}>Link</Button>
      </div>
    </div>
  );
}
