// schedule_range (read) and schedule_shift (move a stretch of the day): the two tools that make "I overslept, move
// everything after 10 by two hours" and "what does my sleep look like this week" possible in one conversation.
import { hiddenFromIso, notHidden } from '@/lib/google/sync-mode';
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate, istInstant, istParts } from '@/lib/time';
import { updateTask } from '@/lib/domain/tasks';
import { updatePrimaryEvent } from '@/lib/google/events';
import { linkedTasks } from '@/lib/domain/habit-tasks';
import { habitDayTimes, habitStatuses, listHabits, setHabitDayTime } from '@/lib/domain/habits';
import { rowToInput, type CacheRow } from '@/lib/google/events-math';
import type { Task } from '@/lib/types/db';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour, India time');

const hm = (iso: string): string => { const p = istParts(new Date(iso)); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };
const bounds = (from: string, to: string) => ({ start: istInstant(from, '00:00').toISOString(), end: istInstant(addDays(to, 1), '00:00').toISOString() });

// ---- schedule_range ------------------------------------------------------------------------------------------

const rangeSchema = z.object({
  from: DATE.describe('first day, YYYY-MM-DD (India time)'),
  to: DATE.optional().describe('last day, inclusive; defaults to `from`'),
  query: z.string().optional().describe('only items whose title contains this, e.g. "sleep"'),
});

const scheduleRange: ToolDef<typeof rangeSchema> = {
  name: 'schedule_range',
  description:
    'Everything scheduled over one or more days: tasks (with time, length, status, when they were completed, and counts_for: the habit they count for that day) and calendar events. ' +
    'Use it for a morning briefing, to find free time, and to look back at a pattern (for example query "sleep" over the last 7 days to see when sleep tasks were done). Times are India time.',
  schema: rangeSchema,
  part: 2,
  handler: async (input) => {
    const to = input.to ?? input.from;
    if (to < input.from) return { message: '"to" is before "from".' };
    if ((new Date(to).getTime() - new Date(input.from).getTime()) / 86_400_000 > 62) return { message: 'Ask for at most about two months at a time.' };
    const { start, end } = bounds(input.from, to);
    const q = input.query?.trim().toLowerCase();
    const hide = await hiddenFromIso();
    const [tasks, done, events] = await Promise.all([
      admin().from('tasks').select('id,title,status,priority,due_date,due_at,duration_min,completed_at').is('deleted_at', null)
        .or(`and(due_at.gte.${start},due_at.lt.${end}),and(due_at.is.null,due_date.gte.${input.from},due_date.lte.${to})`).limit(500),
      admin().from('tasks').select('id,title,status,priority,due_date,due_at,duration_min,completed_at').is('deleted_at', null).gte('completed_at', start).lt('completed_at', end).limit(500),
      notHidden(admin().from('calendar_events').select('google_event_id,summary,starts_at,ends_at,all_day,can_edit').lt('starts_at', end).gte('starts_at', start).order('starts_at').limit(500), hide),
    ]);
    const seen = new Set<string>();
    const rows = [...(tasks.data ?? []), ...(done.data ?? [])].filter((t: { id: string }) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
    const keep = (title: string | null) => !q || (title ?? '').toLowerCase().includes(q);
    // which habit each task counts for on its day
    const linked = await linkedTasks(input.from, to);
    const habitName = new Map((linked.size ? await listHabits(true) : []).map((h) => [h.id, h.name]));
    const countsFor = new Map([...linked].flatMap(([key, ts]) => { const [habitId, date] = key.split('|'); return ts.map((t) => [t.id, { habit_id: habitId, habit: habitName.get(habitId) ?? null, date }] as const); }));
    const taskOut = rows.filter((t: { title: string }) => keep(t.title)).map((t: Pick<Task, 'id' | 'title' | 'status' | 'priority' | 'due_date' | 'due_at' | 'duration_min' | 'completed_at'>) => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      date: t.due_at ? istDate(new Date(t.due_at)) : t.due_date, time: t.due_at ? hm(t.due_at) : null, minutes: t.duration_min,
      completed: t.completed_at ? `${istDate(new Date(t.completed_at))} ${hm(t.completed_at)}` : null,
      ...(countsFor.has(t.id) ? { counts_for: countsFor.get(t.id) } : {}),
    })).sort((a, b) => `${a.date ?? ''} ${a.time ?? '99:99'}`.localeCompare(`${b.date ?? ''} ${b.time ?? '99:99'}`));
    const eventOut = ((events.data ?? []) as Pick<CacheRow, 'google_event_id' | 'summary' | 'starts_at' | 'ends_at' | 'all_day' | 'can_edit'>[]).filter((e) => keep(e.summary)).map((e) => ({
      id: e.google_event_id, title: e.summary, date: istDate(new Date(e.starts_at)), allDay: e.all_day,
      start: e.all_day ? null : hm(e.starts_at), end: e.all_day || !e.ends_at ? null : hm(e.ends_at), editable: e.can_edit,
    }));
    return { message: `${taskOut.length} task(s) and ${eventOut.length} calendar event(s) from ${input.from} to ${to}.`, data: { from: input.from, to, tasks: taskOut, events: eventOut } };
  },
};

// ---- schedule_shift ------------------------------------------------------------------------------------------

const shiftSchema = z.object({
  date: DATE.describe('the day to move, YYYY-MM-DD (India time)'),
  after: HHMM.optional().describe('only things starting at or after this time move; default is the whole day'),
  to: HHMM.optional().describe('only things starting before this time move; default is the rest of the day'),
  kinds: z.array(z.enum(['task', 'event', 'habit'])).optional().describe('which kinds to move; default tasks and events. Add habit to move habit times too.'),
  minutes: z.number().int().min(-720).max(720).refine((n) => n !== 0, 'minutes cannot be 0').describe('how far to move: +120 is two hours later, -30 is half an hour earlier'),
  skip: z.array(z.string()).optional().describe('ids (from the preview) to leave where they are'),
  apply: z.boolean().optional().describe('false or missing = only preview. Set true only after the user has agreed to the preview.'),
});

type Moved = { id: string; kind: 'task' | 'event' | 'habit'; title: string; from: string; to: string };

const scheduleShift: ToolDef<typeof shiftSchema> = {
  name: 'schedule_shift',
  description:
    'Move the timed tasks and editable calendar events on one day later or earlier by the same amount, from a given time onwards ("I overslept, push everything after 10:00 back two hours"). ' +
    'Always call it first without apply to get a preview, read the preview to the user, and call again with apply: true only once they agree. ' +
    'Anything that would run past midnight is not moved; it is listed so the user can decide (move to tomorrow, shorten, or drop). Undo with undo_last.',
  schema: shiftSchema,
  part: 2,
  handler: async (input) => {
    const { start: dayStart, end: dayEnd } = bounds(input.date, input.date);
    const from = input.after ? istInstant(input.date, input.after).toISOString() : dayStart;
    const until = input.to ? istInstant(input.date, input.to).toISOString() : dayEnd;
    const kinds = new Set(input.kinds ?? ['task', 'event']);
    const skip = new Set(input.skip ?? []);
    const ms = input.minutes * 60_000;
    const hide = await hiddenFromIso();
    const [tasks, events] = await Promise.all([
      admin().from('tasks').select('*').is('deleted_at', null).neq('status', 'done').gte('due_at', from).lt('due_at', until).order('due_at'),
      notHidden(admin().from('calendar_events').select('*').eq('all_day', false).gte('starts_at', from).lt('starts_at', until).order('starts_at'), hide),
    ]);
    const taskRows = kinds.has('task') ? ((tasks.data ?? []) as Task[]) : [];
    const eventRows = kinds.has('event') ? ((events.data ?? []) as CacheRow[]) : [];

    const plan: Moved[] = [], leftAlone: { id: string; title: string; why: string }[] = [];
    const toTask: Task[] = [], toEvent: CacheRow[] = [];
    const place = (id: string, kind: 'task' | 'event', title: string, atIso: string, durMin: number): boolean => {
      if (skip.has(id)) { leftAlone.push({ id, title, why: 'you asked to leave it' }); return false; }
      const moved = new Date(new Date(atIso).getTime() + ms);
      if (istDate(moved) !== input.date || istDate(new Date(moved.getTime() + durMin * 60_000 - 1)) !== input.date) {
        leftAlone.push({ id, title, why: `would run past midnight (${hm(moved.toISOString())})` });
        return false;
      }
      plan.push({ id, kind, title, from: hm(atIso), to: hm(moved.toISOString()) });
      return true;
    };
    for (const t of taskRows) if (place(t.id, 'task', t.title, t.due_at!, t.duration_min ?? 0)) toTask.push(t);
    for (const e of eventRows) {
      if (!e.can_edit) { leftAlone.push({ id: e.google_event_id, title: e.summary ?? '(no title)', why: 'not your event, so it cannot be edited here' }); continue; }
      const dur = e.ends_at ? Math.round((new Date(e.ends_at).getTime() - new Date(e.starts_at).getTime()) / 60_000) : 0;
      if (place(e.google_event_id, 'event', e.summary ?? '(no title)', e.starts_at, dur)) toEvent.push(e);
    }
    const toHabit: { id: string; name: string; start: string; end: string | null; prev: Record<string, unknown> | null }[] = [];
    if (kinds.has('habit')) {
      const [sts, overrides] = await Promise.all([habitStatuses(input.date), habitDayTimes(input.date, input.date)]);
      const lo = input.after ?? '00:00', hi = input.to ?? '24:00';
      for (const h of sts) {
        if (!h.due || h.done || h.skipped || h.missed) continue;
        const o = overrides.find((x) => x.habit_id === h.id);
        const st = (o?.start_time ?? h.start_time)?.slice(0, 5);
        if (!st || st < lo || st >= hi) continue;
        const en = (o?.end_time ?? h.end_time)?.slice(0, 5) ?? null;
        const mv = (t: string) => { const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + input.minutes; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
        const nextStart = Number(st.slice(0, 2)) * 60 + Number(st.slice(3, 5)) + input.minutes, nextEnd = en ? Number(en.slice(0, 2)) * 60 + Number(en.slice(3, 5)) + input.minutes : nextStart;
        if (skip.has(h.id)) { leftAlone.push({ id: h.id, title: h.name, why: 'you asked to leave it' }); continue; }
        if (nextStart < 0 || nextEnd >= 24 * 60) { leftAlone.push({ id: h.id, title: h.name, why: 'would run past midnight' }); continue; }
        plan.push({ id: h.id, kind: 'habit', title: h.name, from: st, to: mv(st) });
        toHabit.push({ id: h.id, name: h.name, start: mv(st), end: en ? mv(en) : null, prev: (o as Record<string, unknown> | undefined) ?? null });
      }
    }
    plan.sort((a, b) => a.from.localeCompare(b.from));
    const summary = `${plan.length} item(s) on ${input.date}${input.after ? ` from ${input.after}` : ''} ${input.minutes > 0 ? 'later' : 'earlier'} by ${Math.abs(input.minutes)} min`;

    if (!input.apply) {
      return { message: `Preview only, nothing changed. Would move ${summary}.${leftAlone.length ? ` ${leftAlone.length} would stay put.` : ''}`, data: { preview: true, minutes: input.minutes, move: plan, stay: leftAlone } };
    }

    const before: { tasks: Task[]; events: { id: string; input: ReturnType<typeof rowToInput> }[]; habits: { habit_id: string; day: string; row: Record<string, unknown> | null }[] } = { tasks: [], events: [], habits: [] };
    const after: { tasks: string[]; events: string[]; habits: string[] } = { tasks: [], events: [], habits: [] };
    const failed: { id: string; title: string; why: string }[] = [];
    for (const t of toTask) {
      try {
        const next = new Date(new Date(t.due_at!).getTime() + ms).toISOString();
        await updateTask(t.id, { due_at: next, due_date: istDate(new Date(next)) });
        before.tasks.push(t); after.tasks.push(t.id);
      } catch (e) { failed.push({ id: t.id, title: t.title, why: e instanceof Error ? e.message : String(e) }); }
    }
    for (const ev of toEvent) {
      try {
        const base = rowToInput(ev);
        await updatePrimaryEvent(ev.google_event_id, { ...base, start: new Date(new Date(ev.starts_at).getTime() + ms).toISOString(), end: new Date(new Date(ev.ends_at ?? ev.starts_at).getTime() + ms).toISOString() });
        before.events.push({ id: ev.google_event_id, input: base }); after.events.push(ev.google_event_id);
      } catch (e) { failed.push({ id: ev.google_event_id, title: ev.summary ?? '(no title)', why: e instanceof Error ? e.message : String(e) }); }
    }
    for (const h of toHabit) {
      try {
        await setHabitDayTime(h.id, input.date, h.start, h.end);
        before.habits.push({ habit_id: h.id, day: input.date, row: h.prev }); after.habits.push(h.id);
      } catch (e) { failed.push({ id: h.id, title: h.name, why: e instanceof Error ? e.message : String(e) }); }
    }
    const n = after.tasks.length + after.events.length + after.habits.length;
    return {
      message: `Moved ${n} item(s) on ${input.date} ${input.minutes > 0 ? 'later' : 'earlier'} by ${Math.abs(input.minutes)} min.${failed.length ? ` ${failed.length} failed.` : ''}${leftAlone.length ? ` ${leftAlone.length} left where they were.` : ''}`,
      data: n > 0 ? { before, after, moved: plan, stay: leftAlone, failed } : { moved: [], stay: leftAlone, failed },
    };
  },
};

export const scheduleTools: ToolDef[] = [scheduleRange as ToolDef, scheduleShift as ToolDef];
