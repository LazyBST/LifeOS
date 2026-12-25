'use client';
import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { checkinHabitAction, setHabitDayAction } from '@/app/actions/habits';
import { missedWhen, neverMissTwice } from '@/lib/domain/habit-focus';
import { FocusStar } from './FocusStar';
import { MARK_LABEL, nextMark, type DayMark } from '@/lib/domain/habit-state';

export type WeekDay = { date: string; due: boolean; done: boolean; /** marked missed by hand */ missed: boolean; /** skipped: neither helps nor hurts */ skipped?: boolean };
export type HabitRowData = {
  id: string; name: string; emoji: string | null; kind: 'boolean' | 'count'; target: number; unit: string | null;
  value: number; done: boolean; streak: number; longest: number; schedule: string; week: WeekDay[]; today: string; start?: string | null; end?: string | null;
  /** a focus habit: starred, with its best streak in view */
  focus?: boolean; /** its last scheduled day, when that was missed */ missedOn?: string | null;
};

const SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/**
 * One line per habit: a small check for today, the name, the last 7 days as tiny squares (tap any day to correct
 * it), and the streak. Target, longest streak and count entry open under the row from the ⋯ button.
 */
export function HabitRow({ h, onUnlink, onEdit, onArchive }: { h: HabitRowData; onUnlink?: () => void; onEdit?: () => void; onArchive?: () => void }) {
  const router = useRouter();
  const [week, setWeek] = useState(h.week);
  const [value, setValue] = useState(h.value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(h.value));
  const [, start] = useTransition();
  useEffect(() => { setWeek(h.week); setValue(h.value); setDraft(String(h.value)); }, [h.week, h.value]);

  // arriving from the calendar (/habits#habit-<id>): open this habit's details and bring it into view
  useEffect(() => {
    if (window.location.hash === `#habit-${h.id}`) { setOpen(true); document.getElementById(`habit-${h.id}`)?.scrollIntoView({ block: 'center' }); }
  }, [h.id]);

  const markOfDay = (d?: WeekDay): DayMark => (d?.done ? 'done' : d?.missed ? 'missed' : d?.skipped ? 'skipped' : 'none');
  const todayMark = markOfDay(week.find((d) => d.date === h.today));
  // worked out from the row itself, so the warning goes the moment you tick today (or correct the missed day)
  const missedMark = markOfDay(week.find((d) => d.date === h.missedOn));
  const missedOn = missedMark === 'done' || missedMark === 'skipped' ? null : h.missedOn ?? null;
  const warn = neverMissTwice({ focus: !!h.focus, missedOn, dueToday: !!week.find((d) => d.date === h.today)?.due, doneToday: todayMark === 'done', skippedToday: todayMark === 'skipped' });
  const doneCount = week.filter((d) => d.due && d.done).length;
  const dueCount = week.filter((d) => d.due && !d.skipped).length;

  function setDay(date: string, state: 'done' | 'missed' | 'skipped' | 'clear') {
    setWeek((w) => w.map((d) => (d.date === date ? { ...d, done: state === 'done', missed: state === 'missed', skipped: state === 'skipped' } : d)));
    start(async () => {
      const r = await setHabitDayAction(h.id, date, state);
      if (!r.ok) { toast.error(r.error); setWeek(h.week); }
      router.refresh();
    });
  }
  /** one click moves a day along: done, missed, skipped, then back to nothing */
  function cycleDay(date: string) {
    const next = nextMark(markOfDay(week.find((d) => d.date === date)));
    if (next === 'done' && h.kind === 'count' && date === h.today) { setCount(h.target); return; }
    setDay(date, next === 'none' ? 'clear' : next);
  }

  function setCount(n: number) {
    const v = Math.max(0, n);
    setValue(v); setDraft(String(v));
    setWeek((w) => w.map((d) => (d.date === h.today ? { ...d, done: v >= h.target, missed: false, skipped: false } : d)));
    start(async () => {
      const r = await checkinHabitAction(h.id, { value: v });
      if (!r.ok) toast.error(r.error);
      router.refresh();
    });
  }

  return (
    <div id={`habit-${h.id}`} data-warn={warn || undefined} className={`scroll-mt-24 rounded-xl border px-2.5 py-1.5 ${warn ? 'border-orange-400 bg-orange-50 dark:border-orange-500/60 dark:bg-orange-500/10' : 'border-border/70 bg-card/60'}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => cycleDay(h.today)}
          aria-label={`${h.name} today: ${MARK_LABEL[todayMark]}. Click to change`}
          title={`${MARK_LABEL[todayMark]} · click: done, missed, skipped, then clear`}
          className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold transition-colors ${
            todayMark === 'done' ? 'border-emerald-500 bg-emerald-500 text-white'
            : todayMark === 'missed' ? 'border-red-500 bg-red-500 text-white'
            : todayMark === 'skipped' ? 'border-slate-400 bg-slate-400 text-white dark:border-slate-500 dark:bg-slate-500'
            : 'border-input text-transparent hover:border-emerald-500 hover:text-emerald-500'}`}
        >{todayMark === 'missed' ? '✕' : todayMark === 'skipped' ? '–' : '✓'}</button>
        <button type="button" onClick={() => setOpen((o) => !o)} className="min-w-0 flex-1 truncate text-left text-sm font-medium" title="Details">
          {h.start && <span className="mr-1.5 text-xs font-normal tabular-nums text-muted-foreground">{h.start}{h.end ? `–${h.end}` : ''}</span>}
          {h.focus && <FocusStar />}{h.emoji ? `${h.emoji} ` : ''}{h.name}
          {h.kind === 'count' && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{value}/{h.target}{h.unit ? ` ${h.unit}` : ''}</span>}
        </button>
        <div className="flex shrink-0 gap-0.5" role="group" aria-label="Last 7 days">
          {week.map((d) => (
            <button
              key={d.date}
              type="button"
              onClick={() => cycleDay(d.date)}
              title={`${d.date}${d.skipped ? ' · skipped' : d.due ? (d.done ? ' · done' : d.missed ? ' · marked missed' : d.date === h.today ? ' · today' : ' · missed') : ' · not due'} (tap: done, missed, skipped, clear)`}
              className={`size-[18px] rounded-[5px] text-[9px] font-bold leading-none transition-colors ${
                d.skipped ? 'border border-dashed border-slate-400 text-slate-400'
                : !d.due ? 'border border-dashed border-border text-muted-foreground/50'
                : d.done ? 'bg-emerald-500 text-white'
                : d.missed ? 'bg-red-500 text-white'
                : d.date === h.today ? 'border border-input text-muted-foreground'
                : 'bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-300'
              }`}
            >{SHORT[dow(d.date)]}</button>
          ))}
        </div>
        <span className={`${h.focus ? '' : 'w-9 '}shrink-0 text-right text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400`} title={`Current streak (longest ${h.longest})`}>🔥{h.streak}{h.focus && <span className="ml-1 font-normal text-muted-foreground">best {h.longest}</span>}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-label="Details" aria-expanded={open} className="shrink-0 rounded px-1 text-muted-foreground hover:bg-muted">⋯</button>
      </div>
      {warn && missedOn && <p className="mt-1 pl-8 text-xs font-medium text-orange-700 dark:text-orange-300">Missed {missedWhen(missedOn, h.today)}. Never miss twice.</p>}
      {open && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/60 pt-1.5 text-xs text-muted-foreground">
          <span>{h.schedule}</span>
          <span>Target {h.target}{h.unit ? ` ${h.unit}` : h.kind === 'boolean' ? '' : ''}</span>
          <span>This week {doneCount}/{dueCount}</span>
          <span>Longest streak {h.longest}</span>
          {h.kind === 'count' && (
            <span className="flex items-center gap-1">
              <button type="button" onClick={() => setCount(value - 1)} className="size-6 rounded border border-input text-foreground">−</button>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => setCount(Number(draft) || 0)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} className="h-6 w-12 rounded border border-input bg-transparent text-center text-foreground outline-none" inputMode="decimal" />
              <button type="button" onClick={() => setCount(value + 1)} className="size-6 rounded border border-input text-foreground">+</button>
            </span>
          )}
          {onEdit ? <button type="button" onClick={onEdit} className="underline">Edit</button> : <Link href="/habits" className="underline">Edit in Habits</Link>}
          {onArchive && <button type="button" onClick={onArchive} className="text-red-600 hover:underline dark:text-red-400">Archive</button>}
          {onUnlink && <button type="button" onClick={onUnlink} className="text-red-600 hover:underline dark:text-red-400">Unlink</button>}
        </div>
      )}
    </div>
  );
}
