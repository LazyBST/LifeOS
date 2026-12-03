// Daily and weekly reviews (with the money side) and spreading overdue tasks over the coming days.
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate, istInstant, istParts } from '@/lib/time';
import { habitStatuses } from '@/lib/domain/habits';
import { getPriorities } from '@/lib/domain/priorities';
import { listGoals } from '@/lib/domain/goals';
import { updateTask, type TaskPatch } from '@/lib/domain/tasks';
import { budgetStatus } from '@/lib/domain/budgeting';
import { fromPaise, inr, paiseOf } from '@/lib/domain/money-exact';
import { budgetState, change, periodOf, previousPeriod } from '@/lib/domain/money-summary';
import { freeSlots } from '@/lib/domain/free-time';
import type { Task } from '@/lib/types/db';
import { itemsOn } from './calendar2';
import { incomeBetween, spentOn, upcomingBills } from './money2';
import { DATE, apply, bad, inverse, toDate, type Inverse } from './kit';

async function money(from: string, to: string, today: string, billDays: number) {
  try {
    const month = periodOf('month', today);
    const [spent, income, bills, budgets] = await Promise.all([spentOn(from, to), incomeBetween(from, to), upcomingBills(today, billDays), budgetStatus(month.from, month.to).catch(() => ({ rows: [], ready: false }))]);
    const rows = budgets.rows.filter((r) => r.budget !== null).map((r) => ({ category: r.category, ...budgetState(paiseOf(r.spent), paiseOf(r.budget)) }));
    const left = rows.reduce((n, r) => n + Math.max(0, r.left), 0);
    return { spent: fromPaise(spent.total), entries: spent.count, income_received: fromPaise(income), budget_left_this_month: rows.length ? fromPaise(left) : undefined, budget_warnings: rows.filter((r) => r.state !== 'ok').map((r) => `${r.category} ${r.state === 'over' ? 'over' : `${r.pct}%`}`), upcoming_bills: { days: billDays, count: bills.items.length, going_out: fromPaise(bills.out), items: bills.items.slice(0, 8) } };
  } catch {
    return { unavailable: 'Money figures could not be read (run migration 0029 if this is new).' };
  }
}

async function tasksDone(from: string, to: string): Promise<string[]> {
  const { data } = await admin().from('tasks').select('title').is('deleted_at', null).gte('completed_at', istInstant(from, '00:00').toISOString()).lt('completed_at', istInstant(addDays(to, 1), '00:00').toISOString()).limit(200);
  return ((data ?? []) as { title: string }[]).map((t) => t.title);
}

async function overdueTasks(before: string): Promise<Pick<Task, 'id' | 'title' | 'due_date' | 'priority'>[]> {
  const { data } = await admin().from('tasks').select('id,title,due_date,priority').is('deleted_at', null).neq('status', 'done').lt('due_date', before).order('due_date').limit(200);
  return (data ?? []) as Pick<Task, 'id' | 'title' | 'due_date' | 'priority'>[];
}

const dailySchema = z.object({ date: z.string().optional().describe('the day to review; default today') });

const dailyReview: ToolDef<typeof dailySchema> = {
  name: 'daily_review', part: 3, schema: dailySchema,
  description: 'End-of-day review: tasks done, still overdue, habits done / missed / skipped / pending, top 3, and the money side (spent today, budget left, bills coming, income received).',
  handler: async (input, ctx) => {
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const today = istDate(ctx.now);
    const [done, overdue, habits, top3, m] = await Promise.all([tasksDone(date, date), overdueTasks(date), habitStatuses(date), getPriorities(date), money(date, date, today, 7)]);
    const due = habits.filter((h) => h.due);
    const hs = { done: due.filter((h) => h.done).map((h) => h.name), missed: due.filter((h) => h.missed).map((h) => h.name), skipped: due.filter((h) => h.skipped).map((h) => h.name), pending: due.filter((h) => !h.done && !h.missed && !h.skipped).map((h) => h.name) };
    const spent = 'spent' in m ? ` Spent ₹${m.spent}.` : '';
    return { message: `${date}: ${done.length} task(s) done, ${overdue.length} overdue; habits ${hs.done.length}/${due.length} done${hs.pending.length ? `, ${hs.pending.length} pending` : ''}.${spent}`, data: { date, tasks: { done_count: done.length, done: done.slice(0, 15), overdue_count: overdue.length, overdue: overdue.slice(0, 10).map((t) => ({ title: t.title, due: t.due_date })) }, habits: hs, top3: top3.filter(Boolean).map((p) => `${p!.text}${p!.done ? ' (done)' : ''}`), money: m } };
  },
};

const weeklySchema = z.object({ date: z.string().optional().describe('any day in the week to review (Monday to Sunday); default this week') });

const weeklyReview: ToolDef<typeof weeklySchema> = {
  name: 'weekly_review', part: 3, schema: weeklySchema,
  description: 'Weekly review: tasks completed and overdue, how each habit went with streaks, goal progress, and the money side (spent this week vs last, income received, budget left, bills coming).',
  handler: async (input, ctx) => {
    const day = toDate(input.date, ctx);
    if (!day) return bad(`Could not understand the date "${input.date}".`);
    const { from, to } = periodOf('week', day);
    const today = istDate(ctx.now);
    const end = to > today ? today : to;
    const prev = previousPeriod(from, to);
    const [done, overdue, goals, m, before] = await Promise.all([tasksDone(from, to), overdueTasks(today), listGoals({ status: ['active'] }), money(from, to, today, 7), spentOn(prev.from, prev.to).catch(() => null)]);
    const { data: ck } = await admin().from('habit_checkins').select('habit_id,checkin_date,value').gte('checkin_date', from).lte('checkin_date', end);
    const sts = await habitStatuses(end);
    const habits = sts.map((h) => {
      const rows = ((ck ?? []) as { habit_id: string; value: number }[]).filter((r) => r.habit_id === h.id);
      return { name: h.name, done: rows.filter((r) => Number(r.value) >= Number(h.target_value)).length, missed: rows.filter((r) => Number(r.value) === -1).length, skipped: rows.filter((r) => Number(r.value) === -2).length, streak: h.current_streak };
    }).filter((h) => h.done || h.missed || h.skipped);
    const { data: gt } = await admin().from('tasks').select('goal_id,status,estimate_min').is('deleted_at', null).in('goal_id', goals.map((g) => g.id)).limit(2000);
    const prog = goals.slice(0, 10).map((g) => { const ts = ((gt ?? []) as { goal_id: string; status: string; estimate_min: number | null }[]).filter((t) => t.goal_id === g.id); const w = (t: { estimate_min: number | null }) => t.estimate_min ?? 30; const tot = ts.reduce((n, t) => n + w(t), 0); return { goal: g.title, progress_pct: tot ? Math.round((ts.filter((t) => t.status === 'done').reduce((n, t) => n + w(t), 0) / tot) * 100) : 0, open_tasks: ts.filter((t) => t.status !== 'done').length }; });
    const spentNow = 'spent' in m ? paiseOf(m.spent) : 0;
    const delta = before ? change(spentNow, before.total) : null;
    return { message: `Week ${from} to ${to}: ${done.length} task(s) done, ${overdue.length} overdue.${'spent' in m ? ` Spent ₹${m.spent}${delta === null ? '' : ` (${delta >= 0 ? 'up' : 'down'} ${Math.abs(delta)}% on last week)`}, income received ₹${m.income_received}.` : ''}`, data: { from, to, tasks: { done_count: done.length, overdue_count: overdue.length }, habits, goals: prog, money: m, last_week_spent: before ? fromPaise(before.total) : undefined } };
  },
};

const resSchema = z.object({
  days: z.number().int().min(1).max(14).optional().describe('spread them over this many days starting today; default 7'),
  earliest: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('count free time from this time of day; default 09:00'),
  latest: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('until this time; default 20:00'),
  max_minutes_per_day: z.number().int().min(30).max(720).optional().describe('do not load a day with more than this many minutes of moved tasks; default 240'),
  apply,
});

const overdueReschedule: ToolDef<typeof resSchema> = {
  name: 'overdue_reschedule', part: 3, schema: resSchema,
  description: 'Take every overdue task and spread it over the coming days: most important first, only into days with free time. It sets a day, not a time. Preview first, then apply.',
  handler: async (input, ctx) => {
    const today = istDate(ctx.now), horizon = input.days ?? 7;
    const rank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
    const { data } = await admin().from('tasks').select('*').is('deleted_at', null).neq('status', 'done').lt('due_date', today).limit(200);
    const tasks = ((data ?? []) as Task[]).sort((a, b) => rank[a.priority] - rank[b.priority] || String(a.due_date).localeCompare(String(b.due_date))).slice(0, 60);
    if (!tasks.length) return bad('Nothing is overdue.');
    const lo = Number((input.earliest ?? '09:00').slice(0, 2)) * 60 + Number((input.earliest ?? '09:00').slice(3, 5));
    const hi = Number((input.latest ?? '20:00').slice(0, 2)) * 60 + Number((input.latest ?? '20:00').slice(3, 5));
    const cap = input.max_minutes_per_day ?? 240;
    const days: { date: string; room: number }[] = [];
    for (let i = 0; i < horizon; i++) {
      const date = addDays(today, i);
      const free = freeSlots((await itemsOn(date)).map((x) => ({ start: x.start, end: x.end })), lo, hi, 1).reduce((n, s) => n + (s.end - s.start), 0);
      let room = Math.min(cap, free);
      if (i === 0) { const p = istParts(ctx.now); room = Math.min(room, Math.max(0, hi - Math.max(lo, p.hour * 60 + p.minute))); }
      days.push({ date, room });
    }
    const plan: { id: string; title: string; from: string | null; to: string }[] = [], left: string[] = [];
    for (const t of tasks) {
      const need = t.duration_min ?? t.estimate_min ?? 30;
      const d = days.find((x) => x.room >= need);
      if (!d) { left.push(t.title); continue; }
      d.room -= need;
      plan.push({ id: t.id, title: t.title, from: t.due_date, to: d.date });
    }
    const byDay = days.map((d) => ({ date: d.date, tasks: plan.filter((p) => p.to === d.date).map((p) => p.title) })).filter((d) => d.tasks.length);
    if (!input.apply) return { message: `Preview only. Would spread ${plan.length} overdue task(s) over ${byDay.length} day(s).${left.length ? ` ${left.length} would not fit.` : ''}`, data: { preview: true, days: byDay, did_not_fit: left } };
    const inv: Inverse[] = [];
    for (const p of plan) {
      const t = tasks.find((x) => x.id === p.id)!;
      await updateTask(t.id, { due_date: p.to, due_at: null, original_due_date: t.original_due_date ?? t.due_date } as TaskPatch);
      inv.push({ op: 'task_patch', id: t.id, patch: { due_date: t.due_date, due_at: t.due_at, original_due_date: t.original_due_date ?? null } });
    }
    return { message: `Rescheduled ${plan.length} overdue task(s).${left.length ? ` ${left.length} did not fit.` : ''}`, data: plan.length ? { before: inverse(inv), after: { days: byDay, did_not_fit: left } } : { did_not_fit: left } };
  },
};
void DATE;

export const reviewTools: ToolDef[] = [dailyReview, weeklyReview, overdueReschedule] as ToolDef[];
