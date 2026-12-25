'use client';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { syncGoogleNowAction, syncTodayAction } from '@/app/actions/google';
import { moveHabitOccurrenceAction, setHabitDayAction, setHabitDayTimeAction } from '@/app/actions/habits';
import { nextMark, type DayMark } from '@/lib/domain/habit-state';
import { completeTaskAction, reopenTaskAction, updateTaskAction } from '@/app/actions/tasks';
import { undoEventEditAction, updateEventAction } from '@/app/actions/calevents';
import { FocusStar } from '@/components/habits/FocusStar';
import { missedWhen } from '@/lib/domain/habit-focus';
import { HabitOrderList } from '@/components/habits/HabitOrderList';
import { EventDialog, type DialogTarget } from './EventDialog';
import { setHideLinkedHabitsAction } from '@/app/actions/habit-tasks';
import type { CountsFor, WeekBlock, WeekData } from '@/lib/domain/calweek';
import { applyShow, CAL_SHOW_LABEL, type CalShow } from '@/lib/domain/calendar-view';
import { assignColumns, blockHeights, fmtTime } from '@/lib/domain/day-layout';
import { addDays, daysBetween, istDate, istInstant, istParts } from '@/lib/time';
import { draggedRange, scaleStep } from '@/lib/domain/calendar-drag';
import { weekStart as mondayOf } from '@/lib/domain/lifecal-math';

const DEFAULT_ROW = 44; // px per hour, the normal zoom
const MAX_ROW = 360; // 5 minutes = 30px
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const minutesOf = (iso: string) => { const p = istParts(new Date(iso)); return p.hour * 60 + p.minute; };

const KIND = {
  event: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/25 dark:text-emerald-100 border-emerald-300/60',
  task: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-500/25 dark:text-indigo-100 border-indigo-300/60',
  habit: 'bg-amber-100 text-amber-900 dark:bg-amber-500/25 dark:text-amber-100 border-amber-300/60',
} as const;

/** The look of a task or habit: tinted with its Area's colour, with a solid edge. Without an Area, the plain kind colours. */
const tinted = (color?: string): React.CSSProperties | undefined =>
  color ? { backgroundColor: `color-mix(in srgb, ${color} 22%, var(--card))`, borderColor: `color-mix(in srgb, ${color} 45%, transparent)`, borderLeft: `3px solid ${color}`, color: 'var(--foreground)' } : undefined;

/** The one cue that tells a habit from a task: a small, faint repeat mark in front of its name. */
const RepeatMark = () => <span aria-hidden data-testid="habit-mark" className="mr-0.5 text-[10px] opacity-50">↻</span>;

/** On a task that counts for a habit that day: a small badge with the habit's name, and a tick once the habit is done. */
function HabitBadge({ c }: { c: CountsFor }) {
  return <span data-testid="counts-for" title={`Counts for the habit ${c.habit}${c.ticked ? ' (ticked)' : ''}`} className="ml-1 inline-block max-w-full truncate rounded-full bg-amber-500/15 px-1.5 align-middle text-[10px] font-medium leading-4 text-amber-800 no-underline dark:text-amber-200">↻ {c.habit}{c.ticked ? ' ✓' : ''}</span>;
}

/** A small, quiet tick box: hairline ring when open, soft fill with a tick when done, a dash when missed. */
function Tick({ done, missed, skipped, onClick, label, title }: { done: boolean; missed?: boolean; skipped?: boolean; onClick: (e: React.MouseEvent) => void; label: string; title: string }) {
  return (
    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={onClick} aria-label={label} title={title} className="group/tick -m-1 shrink-0 p-1">
      <span className={`flex size-3.5 items-center justify-center rounded-full border transition-colors ${done ? 'border-emerald-600 bg-emerald-600 text-white' : skipped ? 'border-slate-400 bg-slate-400/20 text-slate-500' : missed ? 'border-red-500/80 bg-red-500/15 text-red-600' : 'border-current/40 text-transparent group-hover/tick:border-emerald-600 group-hover/tick:text-emerald-600'}`}>
        {skipped && !done ? (
          <svg viewBox="0 0 10 10" className="size-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2.5 5h5" /></svg>
        ) : missed && !done ? (
          <svg viewBox="0 0 10 10" className="size-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" /></svg>
        ) : (
          <svg viewBox="0 0 10 10" className="size-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2 5.3l2 2L8 3" /></svg>
        )}
      </span>
    </button>
  );
}

/** What a tap on a habit or task opens a menu for. */
type MenuTarget = { kind: 'habit' | 'task'; id: string; title: string; date: string; done: boolean; missed: boolean; skipped?: boolean; href: string; x: number; y: number; /** a timed task's start (ISO), for "move to tomorrow" */ start?: string };
type MenuAction = 'done' | 'missed' | 'skipped' | 'clear' | 'toggle-task' | 'tomorrow';

/** Small action menu at the tap point: tick, mark missed, undo, open. Closes on any outside tap or Escape. */
function ActionMenu({ m, onClose, onAct }: { m: MenuTarget; onClose: () => void; onAct: (a: MenuAction) => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const W = 200, left = Math.max(8, Math.min(m.x - W / 2, (typeof window === 'undefined' ? 400 : window.innerWidth) - W - 8));
  const top = Math.max(8, Math.min(m.y + 8, (typeof window === 'undefined' ? 600 : window.innerHeight) - 190));
  const item = 'flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted';
  return (
    <>
      <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div role="menu" className="fixed z-50 rounded-xl border bg-card p-1 shadow-xl" style={{ left, top, width: W }}>
        <div className="truncate px-3 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{m.title}</div>
        {m.kind === 'habit' ? (
          <>
            {m.done ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Undo done</button> : <button role="menuitem" className={item} onClick={() => onAct('done')}>✓ Mark done</button>}
            {m.missed ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Undo missed</button> : !m.done && <button role="menuitem" className={item} onClick={() => onAct('missed')}>✕ Mark missed</button>}
            {m.skipped ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Bring this day back</button> : !m.done && <button role="menuitem" className={item} onClick={() => onAct('skipped')} title="Takes it off this day without breaking the streak">– Skip this day</button>}
            {!m.done && <button role="menuitem" className={item} onClick={() => onAct('tomorrow')} title="Today is skipped and tomorrow gets it instead">→ Move to tomorrow</button>}
          </>
        ) : (
          <>
            <button role="menuitem" className={item} onClick={() => onAct('toggle-task')}>{m.done ? '↺ Reopen' : '✓ Mark done'}</button>
            {m.start && <button role="menuitem" className={item} onClick={() => onAct('tomorrow')}>→ Move to tomorrow</button>}
          </>
        )}
        <Link role="menuitem" href={m.href} className={item} onClick={onClose}>↗ Open {m.kind}</Link>
      </div>
    </>
  );
}

/** Your own calendar: week or day, with Google events, timed tasks, habit time blocks, and goals/projects as bars. */
export function CalendarWeek({ initial = null }: { initial?: WeekData | null } = {}) {
  const today = istDate();
  const [mode, setMode] = useState<'week' | 'day'>('week');
  const [focus, setFocus] = useState(today);
  const ws = mondayOf(focus);
  const wsRef = useRef(ws);
  wsRef.current = ws;
  // come back to the day you were looking at (after a reload or a visit to another page)
  useEffect(() => { try { const f = sessionStorage.getItem('lifeos:cal:focus'); if (f && /^\d{4}-\d{2}-\d{2}$/.test(f) && f !== istDate()) setFocus(f); } catch {} }, []);
  useEffect(() => { try { sessionStorage.setItem('lifeos:cal:focus', focus); } catch {} }, [focus]);
  const [raw, setData] = useState<WeekData | null>(initial);
  const [show, setShowState] = useState<CalShow>('all');
  useEffect(() => { try { const v = localStorage.getItem('lifeos:cal:show'); if (v === 'done' || v === 'hide-missed') setShowState(v); } catch {} }, []);
  const setShow = (v: CalShow) => { setShowState(v); try { localStorage.setItem('lifeos:cal:show', v); } catch {} };
  const data = useMemo(() => (raw ? applyShow(raw, show, istDate(), new Date().toISOString()) : null), [raw, show]);
  const [loading, setLoading] = useState(false);
  const [dialog, setDialog] = useState<DialogTarget>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [tools, setTools] = useState(false);

  // zoom: pixels per hour. Pinch (or ctrl + wheel, or the buttons) changes it; fully zoomed out shows the whole day.
  const [row, setRowState] = useState(DEFAULT_ROW);
  const [fitRow, setFitRow] = useState(24);
  const rowRef = useRef(DEFAULT_ROW);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const anchor = useRef<{ min: number; y: number } | null>(null); // the minute under the fingers stays put while zooming
  const setRow = useCallback((n: number) => {
    const v = Math.round(Math.min(MAX_ROW, Math.max(fitRowRef.current, n)));
    rowRef.current = v;
    setRowState(v);
    try { localStorage.setItem('lifeos:cal:row', String(v)); } catch {}
  }, []);
  const fitRowRef = useRef(24);
  useEffect(() => { try { const v = Number(localStorage.getItem('lifeos:cal:row')); if (v >= 14 && v <= MAX_ROW) { rowRef.current = v; setRowState(v); } } catch {} }, []);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => { const f = Math.max(14, (el.clientHeight - 90) / 24); fitRowRef.current = f; setFitRow(f); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { try { const m = localStorage.getItem('lifeos:cal:mode'); if (m === 'day' || m === 'week') setMode(m); else if (window.innerWidth < 768) setMode('day'); } catch {} }, []);
  const chooseMode = (m: 'week' | 'day') => { setMode(m); try { localStorage.setItem('lifeos:cal:mode', m); } catch {} };

  // weeks already seen are kept, so going back and forth is instant; a fresh copy is always fetched behind them
  const cache = useRef(new Map<string, WeekData>(initial ? [[initial.weekStart, initial]] : []));
  const seq = useRef(0); // a newer request makes older ones stale
  const pending = useRef(0); // edits being saved: a refresh finishing meanwhile is not shown, so it cannot undo what you just did
  const fetchWeek = useCallback(async (w: string): Promise<WeekData | null> => {
    try {
      const res = await fetch(`/api/calendar/week?ws=${w}`, { cache: 'no-store' });
      const j = (await res.json()) as { ok: boolean; data?: WeekData; error?: string };
      if (!j.ok || !j.data) { toast.error(j.error ?? 'Could not load the calendar.'); return null; }
      cache.current.set(w, j.data);
      return j.data;
    } catch { toast.error('Could not reach the server.'); return null; }
  }, []);
  /** Show a week. Silent means: keep what is on screen and swap in the fresh copy when it arrives, with no loading label. */
  const load = useCallback(async (w: string, silent = false) => {
    const mine = ++seq.current;
    let spinner = false;
    if (!silent) {
      const hit = cache.current.get(w);
      if (hit) setData(hit); else { spinner = true; setLoading(true); }
    }
    const d = await fetchWeek(w);
    if (spinner) setLoading(false);
    if (!d || mine !== seq.current || pending.current > 0) return;
    setData(d);
    // the neighbouring weeks, fetched quietly, so the arrows answer at once
    if (!silent) setTimeout(() => { for (const n of [addDays(w, -7), addDays(w, 7)]) if (!cache.current.has(n)) void fetchWeek(n); }, 700);
  }, [fetchWeek]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current && initial && initial.weekStart === ws) { first.current = false; return; } // the server already sent this week
    first.current = false;
    void load(ws);
  }, [ws, load, initial]);

  /** Run an edit: what you changed stays on screen, and one quiet refresh follows when every pending edit is saved. */
  async function edit(work: () => Promise<void>) {
    pending.current += 1; seq.current += 1;
    try { await work(); } finally {
      pending.current -= 1;
      if (pending.current === 0) void load(wsRef.current, true);
    }
  }
  const local = (fn: (d: WeekData) => WeekData) => setData((d) => (d ? fn(d) : d));
  // anything created or changed in the app (a task, the timer) shows up right away; also refresh on returning to the tab
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void load(ws, true); };
    window.addEventListener('lifeos:changed', again);
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('lifeos:changed', again); window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, [ws, load]);

  async function syncNow() {
    setLoading(true);
    const r = await syncGoogleNowAction();
    if (!r.ok) toast.error(r.error);
    else if (r.data.calendar.errors.length) toast.error(r.data.calendar.errors.join(' · '));
    else toast.success(`Synced: ${r.data.calendar.cached} calendar events stored${r.data.calendar.changed ? `, ${r.data.calendar.changed} changed` : ''}.`);
    await load(ws, true);
    setLoading(false);
  }

  async function syncTodayNow() {
    setLoading(true);
    const r = await syncTodayAction();
    if (!r.ok) toast.error(r.error);
    else if (r.data.errors.length) toast.error(r.data.errors.join(' · '));
    else toast.success(`Today synced both ways: ${r.data.pulled} from Google${r.data.removed ? `, ${r.data.removed} removed` : ''}, ${r.data.pushed} sent to Google${r.data.failed ? `, ${r.data.failed} failed` : ''}.`);
    await load(ws, true);
    setLoading(false);
  }

  const QUIET = { quiet: true } as const; // the calendar shows each change itself, so the server does not re-draw the page behind it
  /** the same change on a task wherever it is drawn: its block and its all-day line */
  const markTask = (id: string, patch: { done: boolean }) => local((d) => ({ ...d, blocks: d.blocks.map((x) => (x.id === id && x.kind === 'task' ? { ...x, ...patch } : x)), untimed: d.untimed.map((x) => (x.kind === 'task' && x.id === id ? { ...x, ...patch } : x)) }));
  const markHabit = (id: string, date: string, mark: DayMark) => {
    const flags = { done: mark === 'done', missed: mark === 'missed', skipped: mark === 'skipped' };
    local((d) => ({
      ...d,
      blocks: d.blocks.map((x) => (x.kind === 'habit' && x.habit && x.habit.id === id && x.habit.date === date ? { ...x, done: flags.done, habit: { ...x.habit, missed: flags.missed, skipped: flags.skipped } } : x)),
      untimed: d.untimed.map((x) => (x.kind === 'habit' && x.id === id && x.date === date ? { ...x, ...flags } : x)),
      // the streak and any warning are worked out by the quiet refresh; a tick (or a skip) clears the warning at once
      focus: d.focus?.map((x) => (x.id === id && x.date === date ? { ...x, ...flags, warn: x.warn && !flags.done && !flags.skipped } : x)),
    }));
  };

  async function toggleHideLinked() {
    const r = await setHideLinkedHabitsAction(data?.hideLinked === false);
    if (!r.ok) { toast.error(r.error); return; }
    cache.current.clear(); // other weeks were drawn with the old setting
    await load(ws, true);
  }

  /** A block was dragged (moved) or its bottom edge pulled (resized): save the new time to wherever it lives. */
  async function moveBlock(b: WeekBlock, date: string, startMin: number, endMin: number) {
    const hhmm = fmtTime(startMin), hhmmEnd = fmtTime(endMin);
    const habitDay = b.kind === 'habit' && b.habit ? b.habit.date : null;
    const targetDay = date;
    if (habitDay) date = habitDay; // for the preview below the block stays on its own day until the move is saved
    const start = istInstant(date, hhmm).toISOString(), end = istInstant(date, hhmmEnd).toISOString();
    await edit(async () => {
      local((d) => ({ ...d, blocks: d.blocks.map((x) => (x.id === b.id ? { ...x, start, end } : x)) }));
      if (b.kind === 'event' && b.event) {
        if (!b.event.canEdit) { toast.error('This event is read-only.'); return; }
        const r = await updateEventAction(b.event.id, { summary: b.event.summary, description: b.event.description, location: b.event.location, allDay: false, start, end }, QUIET);
        if (!r.ok) toast.error(r.error);
        else toast.success('Event moved on Google Calendar.', r.data.logId ? { duration: 10000, action: { label: 'Undo', onClick: async () => { await edit(async () => { const u = await undoEventEditAction(r.data.logId!, QUIET); if (u.ok) toast.success(u.data); else toast.error(u.error); }); } } } : undefined);
      } else if (b.kind === 'task') {
        const r = await updateTaskAction(b.id, { due_date: date, due_at: start, duration_min: endMin - startMin }, QUIET);
        if (!r.ok) toast.error(r.error);
      } else if (b.kind === 'habit' && b.habit) {
        if (targetDay !== b.habit.date) {
          // dropped on another day: that day gets it, this day is skipped, so a 3-times-a-week habit still counts 3
          const r = await moveHabitOccurrenceAction(b.habit.id, b.habit.date, targetDay, hhmm, hhmmEnd, QUIET);
          if (!r.ok) toast.error(r.error);
          else toast.success(`${b.title} moved to ${targetDay}. ${b.habit.date} counts as skipped, so your streak is safe.`);
        } else {
          // only this day moves: other days keep the habit's own time, and past days keep what they had
          const r = await setHabitDayTimeAction(b.habit.id, b.habit.date, hhmm, hhmmEnd, QUIET);
          if (!r.ok) toast.error(r.error);
          else toast.success(`${b.title} moved to ${hhmm}–${hhmmEnd} for ${b.habit.date} only.`);
        }
      }
    });
  }

  async function menuAct(m: MenuTarget, a: MenuAction) {
    setMenu(null);
    if (a === 'tomorrow' && m.kind === 'habit') {
      await edit(async () => {
        const r = await moveHabitOccurrenceAction(m.id, m.date, addDays(m.date, 1), undefined, undefined, QUIET);
        if (!r.ok) toast.error(r.error);
        else toast.success(`${m.title} moved to tomorrow. Today counts as skipped, so your streak is safe.`);
      });
      return;
    }
    if (a === 'tomorrow' && m.start) {
      // the same time tomorrow: IST has no daylight saving, so a day is always 24 hours
      const from = { due_date: m.date, due_at: m.start };
      const to = { due_date: addDays(m.date, 1), due_at: new Date(Date.parse(m.start) + 86_400_000).toISOString() };
      await edit(async () => {
        local((d) => ({ ...d, blocks: d.blocks.map((x) => (x.id === m.id && x.kind === 'task' ? { ...x, start: to.due_at, end: new Date(Date.parse(x.end) + 86_400_000).toISOString() } : x)) }));
        const r = await updateTaskAction(m.id, to, QUIET);
        if (!r.ok) toast.error(r.error);
        else toast.success(`Moved ${m.title} to tomorrow, same time.`, { duration: 8000, action: { label: 'Undo', onClick: async () => { await edit(async () => { const u = await updateTaskAction(m.id, from, QUIET); if (!u.ok) toast.error(u.error); }); } } });
      });
      return;
    }
    await edit(async () => {
      if (m.kind === 'habit') {
        const state = a === 'toggle-task' || a === 'tomorrow' ? 'clear' : a;
        markHabit(m.id, m.date, state === 'clear' ? 'none' : state);
        const r = await setHabitDayAction(m.id, m.date, state, QUIET);
        if (!r.ok) toast.error(r.error);
      } else {
        markTask(m.id, { done: !m.done });
        const r = m.done ? await reopenTaskAction(m.id, QUIET) : await completeTaskAction(m.id, QUIET);
        if (!r.ok) toast.error(r.error);
      }
    });
  }

  async function toggleTask(id: string, done: boolean) {
    await edit(async () => {
      markTask(id, { done: !done });
      const r = done ? await reopenTaskAction(id, QUIET) : await completeTaskAction(id, QUIET);
      if (!r.ok) toast.error(r.error);
    });
  }

  /** the one circle: done, then missed, then skipped, then back to nothing */
  async function cycleHabit(habitId: string, date: string, mark: DayMark) {
    const next = nextMark(mark);
    await edit(async () => {
      markHabit(habitId, date, next);
      const r = await setHabitDayAction(habitId, date, next === 'none' ? 'clear' : next, QUIET);
      if (!r.ok) toast.error(r.error);
    });
  }

  const step = mode === 'day' ? 1 : 7;
  const days = useMemo(() => (mode === 'day' ? [focus] : Array.from({ length: 7 }, (_, i) => addDays(ws, i))), [mode, focus, ws]);
  const title = mode === 'day' ? `${DOW[(new Date(`${focus}T00:00:00Z`).getUTCDay() + 6) % 7]} ${focus}` : `${days[0].slice(5)} → ${addDays(days[0], 6).slice(5)}`;

  // visible hour range follows the content, never narrower than 6:00–22:00
  const visible = days.flatMap((d) => (data?.blocks ?? []).filter((b) => istParts(new Date(b.start)).date === d));
  const zoomed = row !== DEFAULT_ROW;
  const startH = zoomed ? 0 : Math.min(6, ...visible.map((b) => Math.floor(minutesOf(b.start) / 60)));
  const endH = zoomed ? 23 : Math.max(22, ...visible.map((b) => Math.ceil(minutesOf(b.end) / 60) || 0)) + 0;
  const hours = Array.from({ length: Math.max(1, Math.min(24, endH + 1) - startH) }, (_, i) => startH + i);
  const gridH = hours.length * row;
  // the further you zoom in, the finer the scale on the left: hourly, then 30, 15, 10 and 5 minutes
  const stepMin = scaleStep(row);
  const ticks = Array.from({ length: Math.ceil((hours.length * 60) / stepMin) }, (_, i) => startH * 60 + i * stepMin);
  const topOf = (min: number) => ((Math.max(startH * 60, min) - startH * 60) / 60) * row;

  // keep the minute under the fingers where it was while the scale changes
  useLayoutEffect(() => {
    const el = scrollRef.current, a = anchor.current;
    const grid = el?.querySelector('[data-timegrid]') as HTMLElement | null;
    if (!el || !a || !grid) return;
    const top = grid.getBoundingClientRect().top;
    const want = a.y - ((a.min - startH * 60) / 60) * row;
    el.scrollTop += top - want;
  }, [row, startH]);
  // remember where you scrolled to (per page and per widget), so a reload or a visit elsewhere does not throw you back to the top
  const scrollKey = initial ? 'lifeos:cal:scroll:page' : 'lifeos:cal:scroll:widget';
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { try { sessionStorage.setItem(scrollKey, String(Math.round(el.scrollTop))); } catch {} }); };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [scrollKey]);
  // on first showing, scroll so the current time sits in the middle of the view
  const centred = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const grid = el?.querySelector('[data-timegrid]') as HTMLElement | null;
    if (centred.current || !el || !grid || !data) return;
    centred.current = true;
    const saved = (() => { try { const v = sessionStorage.getItem(scrollKey); return v === null ? null : Number(v); } catch { return null; } })();
    if (saved !== null && Number.isFinite(saved)) { el.scrollTop = saved; return; } // back where you were
    const p = istParts();
    const nowMin = p.hour * 60 + p.minute;
    const gridTop = grid.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTop = Math.max(0, gridTop + topOf(nowMin) - el.clientHeight / 2);
  });
  const minuteAt = useCallback((clientY: number) => {
    const grid = scrollRef.current?.querySelector('[data-timegrid]') as HTMLElement | null;
    if (!grid) return null;
    const sh = rowRef.current === DEFAULT_ROW ? startH : 0;
    return { min: sh * 60 + ((clientY - grid.getBoundingClientRect().top) / rowRef.current) * 60, y: clientY };
  }, [startH]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let d0 = 0, row0 = 0;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) { d0 = dist(e.touches); row0 = rowRef.current; anchor.current = minuteAt((e.touches[0].clientY + e.touches[1].clientY) / 2); } else d0 = 0; };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault(); // two fingers zoom the calendar instead of the page
      setRow(row0 * (dist(e.touches) / d0));
    };
    const end = () => { d0 = 0; };
    const wheel = (e: WheelEvent) => { // trackpad pinch and ctrl + scroll
      if (!e.ctrlKey) return;
      e.preventDefault();
      anchor.current = minuteAt(e.clientY);
      setRow(rowRef.current * Math.exp(-e.deltaY * 0.01));
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); el.removeEventListener('wheel', wheel); };
  }, [minuteAt, setRow]);

  const focusToday = mode === 'day' ? (data?.focus ?? []).filter((f) => f.date === focus) : [];
  const bars = (data?.bars ?? []).filter((b) => b.to >= days[0] && b.from <= days[days.length - 1]);

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <div className="flex rounded-lg bg-muted p-0.5 text-xs">
          {(['day', 'week'] as const).map((m) => (
            <button key={m} onClick={() => chooseMode(m)} className={`rounded-md px-2.5 py-1 font-medium capitalize ${mode === m ? 'bg-card shadow-sm' : 'text-muted-foreground'}`}>{m}</button>
          ))}
        </div>
        <button onClick={() => setFocus(addDays(focus, -step))} className="rounded-md border px-2 py-1" aria-label={`Previous ${mode}`}>‹</button>
        <button onClick={() => setFocus(today)} className="rounded-md border px-2 py-1 text-xs">Today</button>
        <button onClick={() => setFocus(addDays(focus, step))} className="rounded-md border px-2 py-1" aria-label={`Next ${mode}`}>›</button>
        <span className="ml-1 font-medium">{title}</span>
        {loading && <span className="text-xs text-muted-foreground">loading…</span>}
        <span className="relative ml-auto">
          <button onClick={() => setTools((v) => !v)} aria-expanded={tools} aria-haspopup="menu" className={`rounded-md border px-2.5 py-1 text-xs font-medium ${tools ? 'bg-muted' : ''}`} title="Zoom, sync and add something new">{tools ? 'Close ▴' : 'Tools ▾'}</button>
          {tools && (
            <>
              <button type="button" aria-label="Close the tools menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setTools(false)} />
              <div role="menu" className="absolute right-0 z-40 mt-1.5 w-56 space-y-1 rounded-xl border bg-card p-2 shadow-xl">
                <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs">
                  <span className="text-muted-foreground">Zoom</span>
                  <span className="flex overflow-hidden rounded-md border" role="group" aria-label="Zoom">
                    <button onClick={() => { anchor.current = null; setRow(row / 1.5); }} className="px-2.5 py-1 hover:bg-muted" aria-label="Zoom out" title="Zoom out (or pinch)">−</button>
                    <button onClick={() => { anchor.current = null; setRow(fitRow); }} className="border-x px-2.5 py-1 hover:bg-muted" title="Fit the whole day on screen">Fit</button>
                    <button onClick={() => { anchor.current = null; setRow(row * 1.5); }} className="px-2.5 py-1 hover:bg-muted" aria-label="Zoom in" title="Zoom in down to 5 minutes (or pinch)">+</button>
                  </span>
                </div>
                <div role="group" aria-label="Show" className="rounded-lg px-2 py-1 text-xs">
                  <span className="text-muted-foreground">Show</span>
                  <div className="mt-1 flex flex-col gap-0.5">
                    {(Object.keys(CAL_SHOW_LABEL) as CalShow[]).map((k) => (
                      <button key={k} role="menuitemradio" aria-checked={show === k} onClick={() => setShow(k)} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${show === k ? 'bg-muted font-medium' : ''}`}>
                        <span className={`size-2 rounded-full border ${show === k ? 'border-primary bg-primary' : 'border-muted-foreground/50'}`} />{CAL_SHOW_LABEL[k]}
                      </button>
                    ))}
                  </div>
                </div>
                <button role="menuitemcheckbox" aria-checked={data?.hideLinked !== false} onClick={() => void toggleHideLinked()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted" title="When a task counts for a habit that day, show only the task, with the habit's name on it"><span className="w-3 text-xs">{data?.hideLinked !== false ? '✓' : ''}</span>Linked tasks replace habits</button>
                <a role="menuitem" href="/settings#gcal-sync" className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted" title="Stop syncing with Google Calendar, from today onward or entirely">Sync settings…</a>
                <button role="menuitem" onClick={() => { setTools(false); void syncTodayNow(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted" title="Sync only today's events with Google Calendar, both ways">Sync today</button>
                <button role="menuitem" onClick={() => { setTools(false); void syncNow(); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted" title="Fetch what changed in Google Calendar since the last sync">Sync Google</button>
                <button role="menuitem" onClick={() => { setTools(false); setDialog({ mode: 'create', date: focus, hour: Math.min(22, Math.max(startH, istParts().hour + 1)) }); }} className="block w-full rounded-lg bg-primary px-3 py-2 text-left text-sm font-medium text-primary-foreground">+ New</button>
              </div>
            </>
          )}
        </span>
      </div>

      {data?.sync?.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          Google Calendar is not syncing: {data.sync.error} <Link href="/settings" className="underline">Open Settings</Link>
        </div>
      )}
      {data && data.sync && !data.sync.error && data.sync.cached === 0 && data.blocks.every((b) => b.kind !== 'event') && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          No Google events stored yet. Press <b>Sync Google</b> to load them.
        </div>
      )}

      {focusToday.length > 0 && (
        <section aria-label="Focus habits" className="max-h-[35%] shrink-0 overflow-y-auto rounded-xl border border-amber-300/70 bg-card p-2 dark:border-amber-500/40">
          <h2 className="mb-1.5 flex items-baseline gap-2 px-1 text-xs font-semibold"><span><span className="text-amber-500">★</span> Focus</span><span className="font-normal text-muted-foreground">{focusToday.filter((f) => f.done).length} of {focusToday.filter((f) => !f.skipped).length} done</span></h2>
          <HabitOrderList listKey="habits-focus-calendar" quiet onSaved={() => void load(ws, true)} className="flex flex-col gap-1" items={focusToday.map((f) => ({ id: f.id, node: (
            <div data-warn={f.warn || undefined} className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border px-2 py-1 text-[13px] ${f.warn ? 'border-orange-400 bg-orange-50 dark:border-orange-500/60 dark:bg-orange-500/10' : 'border-border'} ${f.skipped ? 'opacity-50' : ''}`}>
              <Tick done={f.done} missed={f.missed} skipped={f.skipped} label={`${f.title}, focus: tap to change (done, missed, skipped, clear)`} title={f.done ? 'Done · tap: missed' : f.missed ? 'Missed · tap: skipped' : f.skipped ? 'Skipped · tap: clear' : 'Tap: done'} onClick={() => void cycleHabit(f.id, f.date, f.done ? 'done' : f.missed ? 'missed' : f.skipped ? 'skipped' : 'none')} />
              <button type="button" onClick={(e) => setMenu({ kind: 'habit', id: f.id, title: f.title, date: f.date, done: f.done, missed: f.missed, skipped: f.skipped, href: `/habits#habit-${f.id}`, x: e.clientX, y: e.clientY })} className={`min-w-0 flex-1 truncate text-left font-medium ${f.done ? 'line-through opacity-60' : ''}`}><FocusStar />{f.emoji ? `${f.emoji} ` : ''}{f.title}{f.time && <span className="ml-1.5 text-[11px] font-normal tabular-nums text-muted-foreground">{f.time}</span>}</button>
              {f.tasks?.length ? <span className="max-w-full truncate text-[11px] text-muted-foreground">via {f.tasks.join(', ')}</span> : null}
              {f.warn && f.missedOn && <span className="text-[11px] font-medium text-orange-700 dark:text-orange-300">Missed {missedWhen(f.missedOn, today)}. Never miss twice.</span>}
              <span className="shrink-0 text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400" title="Current streak and best streak">🔥{f.streak} <span className="font-normal text-muted-foreground">best {f.best}</span></span>
            </div>
          ) }))} />
        </section>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-card" style={{ overscrollBehavior: 'contain' }}>
        <div className="grid text-xs" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(${mode === 'week' ? 90 : 240}px, 1fr))`, minWidth: mode === 'week' ? 680 : 360 }}>
          <div className="sticky top-0 z-20 bg-card" />
          {days.map((d, i) => (
            <div key={d} className={`sticky top-0 z-20 border-l border-border bg-card px-2 py-1.5 text-center ${d === today ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
              {mode === 'week' ? `${DOW[i]} ${Number(d.slice(8))}` : 'Schedule'}
            </div>
          ))}

          {/* goals and projects as bars across the days they span */}
          <div className="bg-muted/40 px-1 py-1 text-[11px] text-muted-foreground">Goals &amp; projects</div>
          <div className="relative border-l border-border bg-muted/40" style={{ gridColumn: `span ${days.length}`, minHeight: Math.max(1, bars.length) * 24 + 6 }}>
            {bars.map((b, n) => {
              const f = Math.max(0, daysBetween(days[0], b.from)), t = Math.min(days.length - 1, daysBetween(days[0], b.to));
              return (
                <Link key={b.id} href={b.href} title={`${b.title} · ${b.from} → ${b.to}`}
                  className={`absolute truncate rounded px-1.5 py-0.5 text-[12px] font-semibold ${b.kind === 'goal' ? 'bg-indigo-500 text-white' : 'bg-indigo-200 text-indigo-900 dark:bg-indigo-500/30 dark:text-indigo-100'}`}
                  style={{ left: `calc(${(f / days.length) * 100}% + 2px)`, width: `calc(${((t - f + 1) / days.length) * 100}% - 4px)`, top: 3 + n * 24 }}>
                  {b.kind === 'goal' ? '🎯 ' : '📁 '}{b.title}
                </Link>
              );
            })}
          </div>

          {/* all-day events and things with no set time */}
          <div className="px-1 py-1 text-[11px] text-muted-foreground">All day / anytime</div>
          {days.map((d) => {
            const allDay = (data?.allDay ?? []).filter((a) => a.date === d);
            // in the day view a focus habit is in the Focus section above, not here as well
            const any = (data?.untimed ?? []).filter((u) => u.date === d && !(u.focus && mode === 'day'));
            return (
              <div key={d} className="flex flex-col gap-1 border-l border-border p-1">
                {allDay.map((a) => (
                  <button key={a.id} onClick={() => a.event && setDialog({ mode: 'edit', event: a.event })} className={`truncate rounded border px-1.5 py-0.5 text-left text-[12px] ${KIND.event}`}>{a.title}</button>
                ))}
                {any.map((u) => u.kind === 'habit' ? (
                  <div key={`h-${u.id}`} style={tinted(u.color)} className={`flex items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[12px] ${u.color ? '' : KIND.habit} ${u.done ? 'line-through opacity-60' : ''} ${u.skipped ? 'border-dashed line-through opacity-40' : ''}`}>
                    <Tick done={u.done} missed={!!u.missed} skipped={!!u.skipped} label={`${u.title}: tap to change (done, missed, skipped, clear)`} title={u.done ? 'Done · tap: missed' : u.missed ? 'Missed · tap: skipped' : u.skipped ? 'Skipped · tap: clear' : 'Tap: done'} onClick={() => void cycleHabit(u.id, d, u.done ? 'done' : u.missed ? 'missed' : u.skipped ? 'skipped' : 'none')} />
                    <button type="button" onClick={(e) => setMenu({ kind: 'habit', id: u.id, title: u.title, date: d, done: u.done, missed: !!u.missed, skipped: !!u.skipped, href: `/habits#habit-${u.id}`, x: e.clientX, y: e.clientY })} className="min-w-0 flex-1 truncate text-left">{u.focus ? <FocusStar className="mr-0.5" /> : <RepeatMark />}{u.emoji ? `${u.emoji} ` : ''}{u.title}</button>
                  </div>
                ) : (
                  <div key={`t-${u.id}`} style={tinted(u.color)} className={`flex items-center gap-1 truncate rounded border px-1.5 py-0.5 text-[12px] ${u.color ? '' : KIND.task} ${u.done ? 'line-through opacity-60' : ''}`}>
                    <Tick done={u.done} label={u.done ? `Reopen ${u.title}` : `Complete ${u.title}`} title={u.done ? 'Done · tap to reopen' : 'Mark done'} onClick={() => void toggleTask(u.id, u.done)} />
                    <Link href={u.href ?? '#'} className="min-w-0 flex-1 truncate">{u.title}</Link>
                    {u.countsFor && <HabitBadge c={u.countsFor} />}
                  </div>
                ))}
              </div>
            );
          })}

          {/* time grid */}
          <div data-timegrid className="relative" style={{ height: gridH }}>
            {ticks.map((m) => {
              const h = Math.floor(m / 60), mm = m % 60;
              return (
                <div key={m} className={`absolute right-1 -translate-y-1/2 tabular-nums ${mm === 0 ? 'text-[11px] font-medium text-muted-foreground' : 'text-[10px] text-muted-foreground/70'}`} style={{ top: ((m - startH * 60) / 60) * row }}>
                  {mm === 0 ? `${h === 0 ? 12 : h > 12 ? h - 12 : h}${h >= 12 && h < 24 ? 'p' : 'a'}` : `${h === 0 ? 12 : h > 12 ? h - 12 : h}:${String(mm).padStart(2, '0')}`}
                </div>
              );
            })}
          </div>
          {days.map((d) => {
            const dayBlocks = (data?.blocks ?? []).filter((b) => istParts(new Date(b.start)).date === d);
            const spans = dayBlocks.map((b) => ({ id: b.id, start: minutesOf(b.start), end: minutesOf(b.end) }));
            const cols = assignColumns(spans);
            const placed = new Map(cols.map((p) => [p.id, p]));
            const heights = blockHeights(spans, cols, row);
            return (
              <div key={d} data-daycol={d} className="relative cursor-cell border-l border-border" style={{ height: gridH }}
                onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); setDialog({ mode: 'create', date: d, hour: Math.min(23, startH + Math.floor((ev.clientY - r.top) / row)) }); }}>
                {ticks.map((m) => <div key={m} className={`absolute inset-x-0 border-t ${m % 60 === 0 ? 'border-foreground/20' : m % 30 === 0 ? 'border-foreground/[0.12]' : 'border-foreground/[0.07]'}`} style={{ top: ((m - startH * 60) / 60) * row }} />)}
                {dayBlocks.map((b) => <Block key={b.id} b={b} p={placed.get(b.id)} top={topOf(minutesOf(b.start))} height={heights.get(b.id) ?? 16} detailed={mode === 'day'} row={row} days={days} day={d} onMove={(bl, date, sMin, eMin) => void moveBlock(bl, date, sMin, eMin)} onEvent={(e) => setDialog({ mode: 'edit', event: e })} onHabit={(h, date, mark) => void cycleHabit(h, date, mark)} onMenu={(m) => setMenu(m)} onTask={(id, done) => void toggleTask(id, done)} />)}
                {d === today && (() => { const m = minutesOf(new Date().toISOString()); return m >= startH * 60 && m < (endH + 1) * 60 ? <div className="absolute inset-x-0 z-10 h-0.5 bg-red-500" style={{ top: topOf(m) }} /> : null; })()}
              </div>
            );
          })}
        </div>
      </div>
      {menu && <ActionMenu m={menu} onClose={() => setMenu(null)} onAct={(a) => void menuAct(menu, a)} />}
      <EventDialog target={dialog} onClose={() => setDialog(null)} onChanged={() => void load(ws, true)} />
    </div>
  );
}

function Block({ b, p, top, height, detailed, row, days, day, onMove, onEvent, onHabit, onMenu, onTask }: { b: WeekBlock; p?: { col: number; cols: number }; top: number; height: number; detailed: boolean; row: number; days: string[]; day: string; onMove: (b: WeekBlock, date: string, startMin: number, endMin: number) => void; onEvent: (e: NonNullable<WeekBlock['event']>) => void; onHabit: (id: string, date: string, mark: DayMark) => void; onMenu: (m: MenuTarget) => void; onTask: (id: string, done: boolean) => void }) {
  const [drag, setDrag] = useState<{ dx: number; dy: number; mode: 'move' | 'resize' } | null>(null);
  const justDragged = useRef(false);
  const cols = p?.cols ?? 1, col = p?.col ?? 0;
  const startMin = minutesOf(b.start), endMin = Math.max(minutesOf(b.end), startMin + 5);
  const preview = drag ? draggedRange(startMin, endMin, (drag.dy / row) * 60, drag.mode) : null;
  const shownTop = preview ? top + ((preview.start - startMin) / 60) * row : top;
  const shownH = preview ? Math.max(14, height + ((preview.end - preview.start - (endMin - startMin)) / 60) * row) : height;
  const style = { ...tinted(b.color), top: shownTop, height: shownH, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${(1 / cols) * 100}% - 4px)`, ...(drag?.mode === 'move' ? { transform: `translateX(${drag.dx}px)` } : {}), ...(drag ? { zIndex: 30, opacity: 0.85 } : {}) };
  const range = `${fmtTime(preview?.start ?? startMin)}–${fmtTime(preview?.end ?? endMin)}`;
  const cls = `absolute select-none [-webkit-touch-callout:none] overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[12px] leading-tight ${b.color ? '' : KIND[b.kind]} ${b.done ? 'opacity-60 line-through' : ''} ${b.habit?.skipped ? 'border-dashed opacity-40 [&_span]:line-through' : ''} ${drag ? 'cursor-grabbing shadow-lg' : 'cursor-grab'}`;

  // Press and drag a block to move it, or pull its bottom edge to change how long it lasts.
  // With a mouse (or the edge grip on touch) a drag starts at once; with a finger the block is picked up by
  // holding it for a moment, so ordinary swipes still scroll the calendar.
  function down(e: React.PointerEvent<HTMLElement>, mode: 'move' | 'resize') {
    if (e.button !== 0) return;
    e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    const colEl = (e.currentTarget as HTMLElement).closest('[data-daycol]') as HTMLElement | null;
    const colW = colEl?.getBoundingClientRect().width ?? 1;
    const commit = (x: number, y: number) => {
      const r = draggedRange(startMin, endMin, ((y - y0) / row) * 60, mode);
      const shift = mode === 'move' && days.length > 1 ? Math.round((x - x0) / colW) : 0;
      const date = days[Math.min(days.length - 1, Math.max(0, days.indexOf(day) + shift))] ?? day;
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 400);
      if (date === day && r.start === startMin && r.end === endMin) return;
      onMove(b, date, r.start, r.end);
    };

    if (e.pointerType === 'touch' && mode === 'move') {
      let armed = false, lx = x0, ly = y0;
      const timer = setTimeout(() => { armed = true; try { navigator.vibrate?.(15); } catch { /* not supported */ } setDrag({ dx: 0, dy: 0, mode }); }, 350);
      const stop = () => {
        clearTimeout(timer);
        window.removeEventListener('touchmove', onTouchMove);
        window.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('touchcancel', onTouchCancel);
      };
      function onTouchMove(ev: TouchEvent) {
        const t = ev.touches[0];
        lx = t.clientX; ly = t.clientY;
        if (!armed) { if (Math.hypot(lx - x0, ly - y0) > 8) stop(); return; } // a swipe: let the page scroll
        ev.preventDefault(); // picked up: the finger now moves the block, not the page
        setDrag({ dx: days.length > 1 ? lx - x0 : 0, dy: ly - y0, mode });
      }
      function onTouchEnd() { stop(); setDrag(null); if (armed) commit(lx, ly); }
      function onTouchCancel() { stop(); setDrag(null); }
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      window.addEventListener('touchend', onTouchEnd);
      window.addEventListener('touchcancel', onTouchCancel);
      return;
    }

    let moved = false;
    const onMoveEv = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      setDrag({ dx: days.length > 1 ? dx : 0, dy, mode });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMoveEv);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDrag(null);
      if (moved) commit(ev.clientX, ev.clientY);
    };
    window.addEventListener('pointermove', onMoveEv);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }
  const grip = <span onPointerDown={(e) => down(e, 'resize')} onClick={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize touch-none" aria-label="Drag to change duration" />;
  const noClickAfterDrag = (e: React.MouseEvent) => { if (justDragged.current) { e.preventDefault(); e.stopPropagation(); } };
  const label = (
    <>
      <span className="font-semibold">{b.event?.recurring ? '↻ ' : ''}{b.kind === 'habit' && (b.habit?.focus ? <FocusStar className="mr-0.5" /> : <RepeatMark />)}{b.habit?.emoji ? `${b.habit.emoji} ` : ''}{b.title}</span>{b.countsFor && <HabitBadge c={b.countsFor} />}
      {(detailed || shownH >= 40) && <span className="block text-[11px] opacity-70">{range}{b.kind === 'task' ? ' · task' : b.kind === 'habit' ? ' · habit' : ''}</span>}
    </>
  );
  const title = `${b.title} · ${range} — drag to move (press and hold on a touch screen), pull the bottom edge to resize`;
  if (b.href) return (
    <div className={`${cls} flex items-start gap-1`} style={style} title={title} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => down(e, 'move')} onClickCapture={noClickAfterDrag}>
      <Tick done={!!b.done} label={b.done ? `Reopen ${b.title}` : `Complete ${b.title}`} title={b.done ? 'Done · tap to reopen' : 'Mark done'} onClick={(e) => { e.stopPropagation(); onTask(b.id, !!b.done); }} />
      <button type="button" onClick={(e) => { e.stopPropagation(); onMenu({ kind: 'task', id: b.id, title: b.title, date: day, done: !!b.done, missed: false, href: b.href!, start: b.start, x: e.clientX, y: e.clientY }); }} className="min-w-0 flex-1 text-left">{label}</button>
      {grip}
    </div>
  );
  if (b.kind === 'habit' && b.habit) {
    const h = b.habit;
    return (
      <div className={`${cls} flex items-start gap-1`} style={style} title={title} onPointerDown={(e) => down(e, 'move')} onContextMenu={(e) => e.preventDefault()} onClickCapture={noClickAfterDrag}>
        <Tick done={!!b.done} missed={h.missed} skipped={h.skipped} label={`${b.title}: tap to change (done, missed, skipped, clear)`} title={b.done ? 'Done · tap: missed' : h.missed ? 'Missed · tap: skipped' : h.skipped ? 'Skipped · tap: clear' : 'Tap: done'} onClick={(e) => { e.stopPropagation(); onHabit(h.id, h.date, b.done ? 'done' : h.missed ? 'missed' : h.skipped ? 'skipped' : 'none'); }} />
        <button type="button" onClick={(e) => { e.stopPropagation(); onMenu({ kind: 'habit', id: h.id, title: b.title, date: h.date, done: !!b.done, missed: h.missed, skipped: h.skipped, href: `/habits#habit-${h.id}`, x: e.clientX, y: e.clientY }); }} className="min-w-0 flex-1 text-left">{label}</button>
        {grip}
      </div>
    );
  }
  return <button type="button" onPointerDown={(e) => down(e, 'move')} onContextMenu={(e) => e.preventDefault()} onClickCapture={noClickAfterDrag} onClick={(e) => { e.stopPropagation(); if (b.event) onEvent(b.event); }} className={cls} style={style} title={title}>{label}{grip}</button>;
}
