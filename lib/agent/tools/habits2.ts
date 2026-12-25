// Habit tools for the connector: skip, miss, bulk updates, one-day reschedules, history, bringing a habit back.
import 'server-only';
import { z } from 'zod';
import type { ToolDef, ToolOutcome } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate } from '@/lib/time';
import { areaByName } from '@/lib/domain/areas';
import {
  checkinsBetween, habitDueOn, habitStatuses, listArchivedHabits, listHabits, reorderHabits, setHabitDay, setHabitDayTime, streakFor, unarchiveHabit, type DayState,
} from '@/lib/domain/habits';
import { markOf } from '@/lib/domain/habit-state';
import { HHMM, apply, bad, inverse, isStop, pick, toDate, type Inverse } from './kit';

const DAY = z.string().optional().describe('the day, YYYY-MM-DD or words like "yesterday"; default today. Cannot be in the future.');

async function priorDay(habitId: string, date: string): Promise<Inverse> {
  const { data } = await admin().from('habit_checkins').select('value,note').eq('habit_id', habitId).eq('checkin_date', date).maybeSingle();
  return { op: 'habit_day', habit_id: habitId, date, value: data ? Number(data.value) : null, note: (data?.note as string | null | undefined) ?? null };
}

const oneDaySchema = z.object({ ref: z.string().min(1).describe('the habit: its id or name'), date: DAY });

function oneDay(name: 'habit_skip' | 'habit_miss', state: DayState, doing: string, description: string): ToolDef<typeof oneDaySchema> {
  return {
    name, description, schema: oneDaySchema, part: 2,
    handler: async (input, ctx) => {
      const h = await pick('habit', input.ref, ctx, 'habit');
      if (isStop(h)) return h.stop;
      const date = toDate(input.date, ctx);
      if (!date) return bad(`Could not understand the date "${input.date}".`);
      const before = await priorDay(h.id, date);
      await setHabitDay(h.id, date, state);
      return { message: `${h.title} ${doing} for ${date}.`, touched: [{ type: 'habit', id: h.id, title: h.title }], data: { before: inverse([before]), after: { habit: h.id, date, state } } };
    },
  };
}

const habitSkip = oneDay('habit_skip', 'skipped', 'marked skipped (the streak is kept)', 'Mark one habit as skipped on a day: it does not count as a miss and the streak is kept.');
const habitMiss = oneDay('habit_miss', 'missed', 'marked missed', 'Mark one habit as missed on a day, so it stops showing as pending and the streak ends there.');

const bulkSchema = z.object({
  habits: z.array(z.string()).optional().describe('habit ids or names; leave out to use the filters instead'),
  time_of_day: z.enum(['morning', 'afternoon', 'evening', 'any']).optional().describe('filter: only habits at that time of day'),
  area: z.string().optional().describe('filter: only habits in this area (by name)'),
  due_only: z.boolean().optional().describe('filter: only habits due that day. Default true.'),
  action: z.enum(['done', 'skip', 'miss', 'clear']).describe('what to set: done = check in, skip, miss, or clear back to undecided'),
  date: DAY,
  apply,
});

const habitBulk: ToolDef<typeof bulkSchema> = {
  name: 'habit_bulk_update',
  description: 'Set several habits at once for one day, for example "skip all morning habits today". Preview first (default), then call again with apply: true.',
  schema: bulkSchema, part: 2,
  handler: async (input, ctx) => {
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    let targets: { id: string; name: string }[] = [];
    if (input.habits?.length) {
      for (const r of input.habits) {
        const h = await pick('habit', r, ctx, 'habit');
        if (isStop(h)) return h.stop;
        targets.push({ id: h.id, name: h.title });
      }
    } else {
      const area = input.area ? await areaByName(input.area) : null;
      if (input.area && !area) return bad(`No area called "${input.area}".`);
      targets = (await habitStatuses(date))
        .filter((h) => (input.due_only ?? true ? h.due : true) && (!input.time_of_day || h.time_of_day === input.time_of_day) && (!area || h.area_id === area.id))
        .map((h) => ({ id: h.id, name: h.name }));
    }
    if (!targets.length) return bad('No habits match.');
    const state: DayState = input.action === 'done' ? 'done' : input.action === 'skip' ? 'skipped' : input.action === 'miss' ? 'missed' : 'clear';
    const verb = { done: 'checked in', skip: 'skipped', miss: 'marked missed', clear: 'cleared' }[input.action];
    if (!input.apply) return { message: `Preview only. Would mark ${targets.length} habit(s) as ${verb} on ${date}: ${targets.map((t) => t.name).join(', ')}.`, data: { preview: true, date, habits: targets.map((t) => t.name) } };
    const before: Inverse[] = [];
    const failed: string[] = [];
    for (const t of targets) {
      try { before.push(await priorDay(t.id, date)); await setHabitDay(t.id, date, state); }
      catch (e) { before.pop(); failed.push(`${t.name}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    const n = targets.length - failed.length;
    const out: ToolOutcome = { message: `${n} habit(s) ${verb} on ${date}.${failed.length ? ` ${failed.length} failed.` : ''}`, data: n ? { before: inverse(before), after: { date, action: input.action, habits: targets.map((t) => t.name), failed } } : { failed } };
    return out;
  },
};

const rescheduleSchema = z.object({
  ref: z.string().min(1).describe('the habit: its id or name'),
  date: z.string().describe('the day whose time changes, YYYY-MM-DD or words'),
  start: HHMM.describe('new start time that day'),
  end: HHMM.optional().describe('new end time that day; leave out for no end'),
});

const habitReschedule: ToolDef<typeof rescheduleSchema> = {
  name: 'habit_reschedule_instance',
  description: "Move one habit's time on one day to a new start and end, without changing its usual time or any other day.",
  schema: rescheduleSchema, part: 2,
  handler: async (input, ctx) => {
    const h = await pick('habit', input.ref, ctx, 'habit');
    if (isStop(h)) return h.stop;
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    if (input.end && input.end <= input.start) return bad('The end must be after the start.');
    const { data: prev } = await admin().from('habit_day_times').select('*').eq('habit_id', h.id).eq('day', date).maybeSingle();
    await setHabitDayTime(h.id, date, input.start, input.end ?? null);
    return { message: `${h.title} on ${date} now ${input.start}${input.end ? `–${input.end}` : ''}.`, touched: [{ type: 'habit', id: h.id, title: h.title }], data: { before: inverse([{ op: 'habit_day_time', habit_id: h.id, day: date, row: (prev as Record<string, unknown> | null) ?? null }]), after: { date, start: input.start, end: input.end ?? null } } };
  },
};

const unarchiveSchema = z.object({ name: z.string().min(1).describe('name (or part of the name) of the archived habit, or its id') });

const habitUnarchive: ToolDef<typeof unarchiveSchema> = {
  name: 'habit_unarchive',
  description: 'Bring back a habit that was archived.',
  schema: unarchiveSchema, part: 2,
  handler: async (input) => {
    const q = input.name.trim().toLowerCase();
    const found = (await listArchivedHabits()).filter((h) => h.id === input.name.trim() || h.name.toLowerCase().includes(q));
    if (!found.length) return bad(`No archived habit matches "${input.name}".`);
    if (found.length > 1) return { message: `Which one? ${found.slice(0, 5).map((h, i) => `${i + 1}. ${h.name}`).join('; ')}. Repeat the call with the id.`, data: { choose_one: found.slice(0, 5).map((h) => ({ id: h.id, title: h.name })) } };
    const h = await unarchiveHabit(found[0].id);
    return { message: `${h.name} is back.`, touched: [{ type: 'habit', id: h.id, title: h.name }], data: { before: inverse([{ op: 'habit_patch', id: h.id, patch: { archived_at: found[0].archived_at } }]), after: { id: h.id } } };
  },
};

const historySchema = z.object({
  ref: z.string().optional().describe('one habit (id or name); leave out for all active habits'),
  from: z.string().describe('first day, YYYY-MM-DD or words like "7 days ago"'),
  to: z.string().optional().describe('last day; default today'),
});

const habitHistory: ToolDef<typeof historySchema> = {
  name: 'habit_history',
  description: 'How habits went over a date range (at most 120 days): done, missed, skipped and not-decided days, completion rate and streaks. For one habit it also lists each day.',
  schema: historySchema, part: 2,
  handler: async (input, ctx) => {
    const from = toDate(input.from, ctx), to = toDate(input.to, ctx);
    if (!from || !to) return bad('Could not understand the dates.');
    if (to < from) return bad('"to" is before "from".');
    if ((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000 > 120) return bad('Ask for at most 120 days.');
    let habits = await listHabits();
    if (input.ref) {
      const h = await pick('habit', input.ref, ctx, 'habit');
      if (isStop(h)) return h.stop;
      habits = habits.filter((x) => x.id === h.id);
    }
    const rows = await checkinsBetween(from, to, input.ref ? habits[0]?.id : undefined);
    const today = istDate(ctx.now);
    const out = [];
    for (const h of habits) {
      const by = new Map(rows.filter((r) => r.habit_id === h.id).map((r) => [r.checkin_date, Number(r.value)]));
      let done = 0, missed = 0, skipped = 0, open = 0, due = 0;
      const days: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const mark = markOf(by.get(d), Number(h.target_value));
        if (mark === 'done') done++; else if (mark === 'missed') missed++; else if (mark === 'skipped') skipped++;
        if (habitDueOn(h, d) || mark !== 'none') { due++; if (mark === 'none' && d < today) open++; }
        if (input.ref && (mark !== 'none' || habitDueOn(h, d))) days.push(`${d} ${mark === 'none' ? (d < today ? 'not done' : 'pending') : mark}`);
      }
      const counted = done + missed + open;
      const s = await streakFor(h, to > today ? today : to);
      out.push({ name: h.name, due, done, missed, skipped, not_decided: open, rate: counted ? Math.round((done / counted) * 100) : null, current_streak: s.current, longest_streak: s.longest, ...(input.ref ? { days } : {}) });
    }
    return { message: `${out.length} habit(s) from ${from} to ${to}.`, data: { from, to, habits: out } };
  },
};

const reorderSchema = z.object({ habits: z.array(z.string()).min(2).max(50).describe('habit ids or names in the order they should appear, first at the top. Habits you leave out keep their places.') });

const habitReorder: ToolDef<typeof reorderSchema> = {
  name: 'habit_reorder',
  description: 'Put habits in a given order, for example the focus habits. The habits named swap places among themselves; all the others stay where they are. To move just one habit, use habit_update with sort_order.',
  schema: reorderSchema, part: 2,
  handler: async (input, ctx) => {
    const picked: { id: string; title: string }[] = [];
    for (const r of input.habits) {
      const h = await pick('habit', r, ctx, 'habit');
      if (isStop(h)) return h.stop;
      if (picked.some((p) => p.id === h.id)) return bad(`"${h.title}" is in the list twice.`);
      picked.push(h);
    }
    const { before, after } = await reorderHabits(picked.map((p) => p.id));
    const order = picked.map((p) => ({ name: p.title, sort_order: after.indexOf(p.id) + 1 }));
    if (before.join() === after.join()) return { message: 'They are already in that order.', data: { order } };
    return { message: `New order: ${picked.map((p) => p.title).join(', ')}.`, data: { before: inverse([{ op: 'habit_order', ids: before }]), after: { order } } };
  },
};

export const habitTools2: ToolDef[] = [habitReorder, habitSkip, habitMiss, habitBulk, habitReschedule, habitUnarchive, habitHistory] as ToolDef[];
