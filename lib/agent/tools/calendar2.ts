// Calendar and schedule tools for the connector: create/edit events, move one item to an exact time, find free time,
// and lay out a day. Times are India time, HH:MM and YYYY-MM-DD.
import { hiddenFromIso, notHidden } from '@/lib/google/sync-mode';
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate, istInstant, istParts } from '@/lib/time';
import { createPrimaryEvent, updatePrimaryEvent } from '@/lib/google/events';
import { rowToInput, type CacheRow } from '@/lib/google/events-math';
import { createTask, getTaskOrThrow, updateTask, type TaskPatch } from '@/lib/domain/tasks';
import { habitDayTimes, habitStatuses, setHabitDayTime } from '@/lib/domain/habits';
import { freeSlots, isIgnored, planDay, toHHMM, toMin, unmatched, type Span } from '@/lib/domain/free-time';
import type { Task } from '@/lib/types/db';
import { DATE, HHMM, apply, bad, inverse, isStop, pick, toDate, type Inverse } from './kit';

const minOfDay = (iso: string): number => { const p = istParts(new Date(iso)); return p.hour * 60 + p.minute; };

type Item = { kind: 'task' | 'event' | 'habit'; id: string; title: string; start: number; end: number };

/** Everything with a clock time on one day, as spans of minutes. */
export async function itemsOn(date: string): Promise<Item[]> {
  const from = istInstant(date, '00:00').toISOString(), to = istInstant(addDays(date, 1), '00:00').toISOString();
  const hide = await hiddenFromIso();
  const [tasks, events, statuses, overrides] = await Promise.all([
    admin().from('tasks').select('id,title,due_at,duration_min').is('deleted_at', null).neq('status', 'done').gte('due_at', from).lt('due_at', to),
    notHidden(admin().from('calendar_events').select('google_event_id,summary,starts_at,ends_at,all_day').eq('all_day', false).gte('starts_at', from).lt('starts_at', to), hide),
    habitStatuses(date), habitDayTimes(date, date),
  ]);
  const out: Item[] = [];
  for (const t of (tasks.data ?? []) as Pick<Task, 'id' | 'title' | 'due_at' | 'duration_min'>[]) { const s = minOfDay(t.due_at!); out.push({ kind: 'task', id: t.id, title: t.title, start: s, end: s + (t.duration_min ?? 30) }); }
  for (const e of (events.data ?? []) as Pick<CacheRow, 'google_event_id' | 'summary' | 'starts_at' | 'ends_at'>[]) { const s = minOfDay(e.starts_at); out.push({ kind: 'event', id: e.google_event_id, title: e.summary ?? '(no title)', start: s, end: e.ends_at ? Math.max(s + 1, minOfDay(e.ends_at)) : s + 30 }); }
  for (const h of statuses) {
    if (!h.due || h.skipped || h.missed) continue;
    const o = overrides.find((x) => x.habit_id === h.id);
    const start = o?.start_time ?? h.start_time, end = o?.end_time ?? h.end_time;
    if (start) out.push({ kind: 'habit', id: h.id, title: h.name, start: toMin(start), end: end ? toMin(end) : toMin(start) + 15 });
  }
  return out.sort((a, b) => a.start - b.start);
}

async function findEvent(ref: string): Promise<{ row: CacheRow } | { stop: ReturnType<typeof bad> }> {
  const now = new Date();
  const from = new Date(now.getTime() - 7 * 86_400_000).toISOString(), to = new Date(now.getTime() + 90 * 86_400_000).toISOString();
  const hide = await hiddenFromIso();
  const byId = await admin().from('calendar_events').select('*').eq('google_event_id', ref).maybeSingle();
  if (byId.data && !(hide && (byId.data as CacheRow).starts_at >= hide)) return { row: byId.data as CacheRow };
  const { data } = await notHidden(admin().from('calendar_events').select('*').gte('starts_at', from).lt('starts_at', to).ilike('summary', `%${ref.replace(/[\\%_]/g, (c) => `\\${c}`)}%`).order('starts_at').limit(6), hide);
  const rows = (data ?? []) as CacheRow[];
  if (!rows.length) return { stop: bad(`No calendar event matches "${ref}" in the last week or the next three months.`) };
  if (rows.length > 1) return { stop: { message: `Which event? ${rows.slice(0, 5).map((r, i) => `${i + 1}. ${r.summary} on ${istDate(new Date(r.starts_at))}`).join('; ')}. Ask the user, then repeat the call with the id.`, data: { choose_one: rows.slice(0, 5).map((r) => ({ id: r.google_event_id, title: r.summary, date: istDate(new Date(r.starts_at)) })) } } };
  return { row: rows[0] };
}

// ---- events --------------------------------------------------------------------------------------------------------

const eventCreateSchema = z.object({
  title: z.string().min(1).max(200).describe('event title'),
  date: z.string().describe('the day, YYYY-MM-DD or words like "tomorrow"'),
  start: HHMM.optional().describe('start time; leave out (with no end) for an all-day event'),
  end: HHMM.optional().describe('end time; default one hour after start'),
  description: z.string().max(2000).optional().describe('notes for the event'),
  location: z.string().max(300).optional().describe('where it is'),
});

const eventCreate: ToolDef<typeof eventCreateSchema> = {
  name: 'calendar_event_create', part: 2, schema: eventCreateSchema,
  description: 'Add an event to your Google Calendar.',
  handler: async (input, ctx) => {
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    if (input.end && !input.start) return bad('An end time needs a start time.');
    let ev;
    if (!input.start) ev = { summary: input.title, start: date, end: date, allDay: true, description: input.description ?? null, location: input.location ?? null };
    else {
      const end = input.end ?? toHHMM(Math.min(23 * 60 + 59, toMin(input.start) + 60));
      if (end <= input.start) return bad('The end must be after the start.');
      ev = { summary: input.title, start: istInstant(date, input.start).toISOString(), end: istInstant(date, end).toISOString(), allDay: false, description: input.description ?? null, location: input.location ?? null };
    }
    const r = await createPrimaryEvent(ev);
    return { message: `Added "${input.title}" on ${date}${input.start ? ` at ${input.start}` : ''}.`, data: { before: inverse([{ op: 'event_remove', id: r.id }]), after: { id: r.id } } };
  },
};

const eventUpdateSchema = z.object({
  ref: z.string().min(1).describe('the event: its id or (part of) its title'),
  title: z.string().min(1).max(200).optional().describe('new title'),
  date: z.string().optional().describe('new day'),
  start: HHMM.optional().describe('new start time'),
  end: HHMM.optional().describe('new end time'),
  description: z.string().max(2000).optional().describe('new notes'),
  location: z.string().max(300).optional().describe('new location'),
});

const eventUpdate: ToolDef<typeof eventUpdateSchema> = {
  name: 'calendar_event_update', part: 2, schema: eventUpdateSchema,
  description: 'Change an event you can edit: title, day, times, notes or location.',
  handler: async (input) => {
    const f = await findEvent(input.ref);
    if ('stop' in f) return f.stop;
    const row = f.row;
    if (!row.can_edit) return bad('That is not your event, so it cannot be edited here.');
    if (!(input.title || input.date || input.start || input.end || input.description !== undefined || input.location !== undefined)) return bad('Say what to change.');
    const base = rowToInput(row);
    const next = { ...base, summary: input.title ?? base.summary, description: input.description ?? base.description, location: input.location ?? base.location };
    if (!row.all_day && (input.date || input.start || input.end)) {
      const oldS = new Date(row.starts_at), oldE = new Date(row.ends_at ?? row.starts_at);
      const date = input.date ? toDate(input.date, { now: new Date() } as never) : istDate(oldS);
      if (!date) return bad(`Could not understand the date "${input.date}".`);
      const start = input.start ?? toHHMM(minOfDay(row.starts_at));
      const len = Math.max(15, Math.round((oldE.getTime() - oldS.getTime()) / 60_000));
      const end = input.end ?? toHHMM(Math.min(23 * 60 + 59, toMin(start) + len));
      if (end <= start) return bad('The end must be after the start.');
      next.start = istInstant(date, start).toISOString(); next.end = istInstant(date, end).toISOString();
    }
    await updatePrimaryEvent(row.google_event_id, next);
    return { message: `Updated "${next.summary}".`, data: { before: inverse([{ op: 'event_update', id: row.google_event_id, input: base as unknown as Record<string, unknown> }]), after: { id: row.google_event_id } } };
  },
};

// ---- move one item -------------------------------------------------------------------------------------------------

const moveSchema = z.object({
  kind: z.enum(['task', 'event']).describe('what to move'),
  ref: z.string().min(1).describe('the task or event: its id or (part of) its name'),
  date: z.string().optional().describe('the day to move it to; leave out to keep its day'),
  start: HHMM.describe('the new start time'),
  end: HHMM.optional().describe('the new end time; leave out to keep its length'),
});

const scheduleMoveItem: ToolDef<typeof moveSchema> = {
  name: 'schedule_move_item', part: 2, schema: moveSchema,
  description: 'Move one task or calendar event to an exact new day and time without touching the rest of the day (for "move my 1 pm task to 4 pm").',
  handler: async (input, ctx) => {
    if (input.kind === 'task') {
      const t = await pick('task', input.ref, ctx, 'task');
      if (isStop(t)) return t.stop;
      const before = await getTaskOrThrow(t.id);
      const date = input.date ? toDate(input.date, ctx) : (before.due_at ? istDate(new Date(before.due_at)) : before.due_date);
      if (!date) return bad('Which day? This task has no date yet.');
      const patch: Record<string, unknown> = { due_date: date, due_at: istInstant(date, input.start).toISOString() };
      if (input.end) { if (input.end <= input.start) return bad('The end must be after the start.'); patch.duration_min = toMin(input.end) - toMin(input.start); }
      await updateTask(t.id, patch as TaskPatch);
      return { message: `"${before.title}" is now ${date} at ${input.start}.`, touched: [{ type: 'task', id: t.id, title: before.title }], data: { before: inverse([{ op: 'task_patch', id: t.id, patch: { due_date: before.due_date, due_at: before.due_at, duration_min: before.duration_min } }]), after: patch } };
    }
    const f = await findEvent(input.ref);
    if ('stop' in f) return f.stop;
    const row = f.row;
    if (!row.can_edit) return bad('That is not your event, so it cannot be moved here.');
    if (row.all_day) return bad('That is an all-day event; use calendar_event_update to change its day.');
    const date = input.date ? toDate(input.date, ctx) : istDate(new Date(row.starts_at));
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const len = Math.max(15, Math.round((new Date(row.ends_at ?? row.starts_at).getTime() - new Date(row.starts_at).getTime()) / 60_000));
    const end = input.end ?? toHHMM(Math.min(23 * 60 + 59, toMin(input.start) + len));
    if (end <= input.start) return bad('The end must be after the start.');
    const base = rowToInput(row);
    await updatePrimaryEvent(row.google_event_id, { ...base, start: istInstant(date, input.start).toISOString(), end: istInstant(date, end).toISOString() });
    return { message: `"${row.summary}" is now ${date} at ${input.start}.`, data: { before: inverse([{ op: 'event_update', id: row.google_event_id, input: base as unknown as Record<string, unknown> }]), after: { date, start: input.start, end } } };
  },
};

// ---- free time and planning ----------------------------------------------------------------------------------------

const freeSchema = z.object({
  from: DATE.describe('first day'),
  to: DATE.optional().describe('last day, inclusive; default the same day (at most 14 days)'),
  duration_min: z.number().int().min(5).max(720).describe('how long a slot must be, in minutes'),
  earliest: HHMM.optional().describe('do not offer slots before this time; default 07:00'),
  latest: HHMM.optional().describe('do not offer slots after this time; default 22:00'),
});

const scheduleFree: ToolDef<typeof freeSchema> = {
  name: 'schedule_find_free_time', part: 2, schema: freeSchema,
  description: 'Open slots of at least a given length over a date range, around tasks, events and habit times.',
  handler: async (input) => {
    const to = input.to ?? input.from;
    if (to < input.from) return bad('"to" is before "from".');
    if ((Date.parse(to) - Date.parse(input.from)) / 86_400_000 > 14) return bad('Ask for at most 14 days at a time.');
    const lo = toMin(input.earliest ?? '07:00'), hi = toMin(input.latest ?? '22:00');
    const days: { date: string; slots: string[] }[] = [];
    for (let d = input.from; d <= to; d = addDays(d, 1)) {
      const busy: Span[] = (await itemsOn(d)).map((i) => ({ start: i.start, end: i.end }));
      days.push({ date: d, slots: freeSlots(busy, lo, hi, input.duration_min).map((s) => `${toHHMM(s.start)}-${toHHMM(s.end)}`) });
    }
    const n = days.reduce((a, d) => a + d.slots.length, 0);
    return { message: `${n} free slot(s) of ${input.duration_min}+ minutes.`, data: { days: days.filter((d) => d.slots.length) } };
  },
};

const planSchema = z.object({
  date: DATE.describe('the day to plan'),
  items: z.array(z.object({
    title: z.string().min(1).describe('what to do'),
    minutes: z.number().int().min(5).max(480).describe('how long it takes'),
    task_ref: z.string().optional().describe('an existing task to schedule (id or name); leave out to create a new task'),
  })).min(1).max(30).describe('the things to fit in, in the order to do them'),
  start: HHMM.describe('earliest start, for example 11:00'),
  end: HHMM.optional().describe('latest finish; default 22:00'),
  work_min: z.number().int().min(10).max(180).optional().describe('minutes of work before a break; default 50'),
  break_min: z.number().int().min(0).max(60).optional().describe('length of each break; default 10'),
  habits_in_breaks: z.array(z.string()).optional().describe('habits (ids or names) to slot into the breaks, one per break in order'),
  ignore_events: z.union([z.literal('none'), z.literal('all'), z.array(z.string()).min(1).max(30)]).optional().describe('calendar events the plan may overlap. "none" (default): events block time. "all": every event is ignored and planned over. A list of event ids or parts of titles ignores only those. Events are never moved, edited or removed.'),
  apply,
});

const schedulePlan: ToolDef<typeof planSchema> = {
  name: 'schedule_plan_day', part: 2, schema: planSchema,
  description: 'Propose a layout for part of a day: work items back to back with a break after every work_min, going around what is already scheduled, with habits placed in the breaks. ignore_events lets it plan over calendar events (all, or just some); the preview lists which events the plan overlaps. Events are never changed. Preview first; with apply: true it schedules the tasks (creating new ones) and the habit times.',
  handler: async (input, ctx) => {
    const lo = toMin(input.start), hi = toMin(input.end ?? '22:00');
    if (hi <= lo) return bad('The end must be after the start.');
    const existing = await itemsOn(input.date);
    // tasks being planned are not obstacles for themselves
    const items: { title: string; minutes: number; ref?: string; id?: string }[] = [];
    for (const it of input.items) {
      if (it.task_ref) { const t = await pick('task', it.task_ref, ctx, 'task'); if (isStop(t)) return t.stop; items.push({ title: t.title, minutes: it.minutes, ref: t.id, id: t.id }); }
      else items.push({ title: it.title, minutes: it.minutes });
    }
    const planned = new Set(items.map((i) => i.id).filter(Boolean));
    const ignored = existing.filter((e) => e.kind === 'event' && isIgnored(input.ignore_events, e));
    const busy = existing.filter((e) => !(e.kind === 'task' && planned.has(e.id)) && !(e.kind === 'event' && isIgnored(input.ignore_events, e))).map((e) => ({ start: e.start, end: e.end }));
    const { blocks, unplaced } = planDay(items, busy, lo, hi, input.work_min ?? 50, input.break_min ?? 10);
    const breaks = blocks.filter((b) => b.kind === 'break');
    const habits: { id: string; name: string }[] = [];
    for (const r of input.habits_in_breaks ?? []) { const h = await pick('habit', r, ctx, 'habit'); if (isStop(h)) return h.stop; habits.push({ id: h.id, name: h.title }); }
    const lines = blocks.map((b) => `${toHHMM(b.start)}–${toHHMM(b.end)} ${b.title}`);
    habits.slice(0, breaks.length).forEach((h, i) => { lines.push(`${toHHMM(breaks[i].start)}–${toHHMM(Math.min(breaks[i].end, breaks[i].start + 10))} ${h.name} (habit, in break ${i + 1})`); });
    const overlaps = ignored.filter((e) => blocks.some((b) => b.start < e.end && b.end > e.start)).map((e) => ({ id: e.id, title: e.title, time: `${toHHMM(e.start)}–${toHHMM(e.end)}` }));
    const noMatch = unmatched(input.ignore_events, existing.filter((e) => e.kind === 'event'));
    const summary = { layout: lines, overlaps_events: overlaps, ignore_entries_that_matched_nothing: noMatch, did_not_fit: unplaced.map((u) => u.title), habits_without_break: habits.slice(breaks.length).map((h) => h.name) };
    const overlapText = overlaps.length ? ` It overlaps ${overlaps.length} event(s) (${overlaps.map((o) => `${o.title} ${o.time}`).join(', ')}); they stay as they are.` : '';
    if (!input.apply) return { message: `Preview only, nothing changed. ${blocks.filter((b) => b.kind === 'work').length} item(s) from ${toHHMM(blocks[0]?.start ?? lo)}.${unplaced.length ? ` ${unplaced.length} would not fit.` : ''}${overlapText}${noMatch.length ? ` Nothing matched: ${noMatch.join(', ')}.` : ''}`, data: { preview: true, ...summary } };

    const inv: Inverse[] = [];
    for (const b of blocks.filter((x) => x.kind === 'work')) {
      const at = istInstant(input.date, toHHMM(b.start)).toISOString();
      if (b.ref) {
        const t = await getTaskOrThrow(b.ref);
        await updateTask(b.ref, { due_date: input.date, due_at: at, duration_min: b.end - b.start } as TaskPatch);
        inv.push({ op: 'task_patch', id: t.id, patch: { due_date: t.due_date, due_at: t.due_at, duration_min: t.duration_min } });
      } else {
        const t = await createTask({ title: b.title, due_date: input.date, due_at: at, duration_min: b.end - b.start });
        inv.push({ op: 'task_remove', id: t.id });
      }
    }
    for (const [i, h] of habits.slice(0, breaks.length).entries()) {
      const { data: prev } = await admin().from('habit_day_times').select('*').eq('habit_id', h.id).eq('day', input.date).maybeSingle();
      await setHabitDayTime(h.id, input.date, toHHMM(breaks[i].start), toHHMM(Math.min(breaks[i].end, breaks[i].start + 10)));
      inv.push({ op: 'habit_day_time', habit_id: h.id, day: input.date, row: (prev as Record<string, unknown> | null) ?? null });
    }
    return { message: `Planned ${blocks.filter((b) => b.kind === 'work').length} item(s) on ${input.date}.${unplaced.length ? ` ${unplaced.length} did not fit.` : ''}${overlapText}`, data: { before: inverse(inv), after: summary } };
  },
};

export const calendarTools2: ToolDef[] = [eventCreate, eventUpdate, scheduleMoveItem, scheduleFree, schedulePlan] as ToolDef[];
