// Reminders (edit, snooze), journal (write, list), the day's top 3 (clear, link a task), search across everything, and
// the change history with undo by id.
import { hiddenFromIso, notHidden } from '@/lib/google/sync-mode';
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { istDate, istInstant } from '@/lib/time';
import { getJournal, listJournal, writeJournal } from '@/lib/domain/journal';
import { getPriorities, setPriority } from '@/lib/domain/priorities';
import { listReminders } from '@/lib/domain/reminders';
import { areaByName } from '@/lib/domain/areas';
import { searchEntities } from '../resolver';
import { latestActions, markUndone } from '../audit';
import { reverseOne } from './undo';
import type { AgentAction, Reminder } from '@/lib/types/db';
import { DATE, HHMM, bad, cursor, inverse, isStop, paged, pick, toDate } from './kit';

// ---- reminders -----------------------------------------------------------------------------------------------------

async function findReminder(ref: string): Promise<{ r: Reminder } | { stop: ReturnType<typeof bad> }> {
  const all = await listReminders({ pending: true });
  const q = ref.trim().toLowerCase();
  const hits = all.filter((r) => r.id === ref.trim() || r.text.toLowerCase().includes(q));
  if (!hits.length) return { stop: bad(`No pending reminder matches "${ref}".`) };
  if (hits.length > 1) return { stop: { message: `Which reminder? ${hits.slice(0, 5).map((r, i) => `${i + 1}. ${r.text}`).join('; ')}. Repeat the call with the id.`, data: { choose_one: hits.slice(0, 5).map((r) => ({ id: r.id, title: r.text, at: r.remind_at })) } } };
  return { r: hits[0] };
}

const remUpdateSchema = z.object({
  ref: z.string().min(1).describe('the reminder: its id or (part of) its text'),
  text: z.string().min(1).max(300).optional().describe('new text'),
  date: z.string().optional().describe('new day, YYYY-MM-DD or words'),
  time: HHMM.optional().describe('new time, India time'),
  repeat: z.enum(['none', 'daily', 'weekdays', 'weekly']).optional().describe('how often it repeats; none = once'),
});

const reminderUpdate: ToolDef<typeof remUpdateSchema> = {
  name: 'reminder_update', part: 2, schema: remUpdateSchema,
  description: 'Change a pending reminder: its text, day, time or repeat.',
  handler: async (input, ctx) => {
    const f = await findReminder(input.ref);
    if ('stop' in f) return f.stop;
    const r = f.r;
    const patch: Record<string, unknown> = {};
    if (input.text) patch.text = input.text;
    if (input.date || input.time) {
      const date = input.date ? toDate(input.date, ctx) : istDate(new Date(r.remind_at));
      if (!date) return bad(`Could not understand the date "${input.date}".`);
      const t = input.time ?? new Date(new Date(r.remind_at).getTime() + 330 * 60_000).toISOString().slice(11, 16);
      patch.remind_at = istInstant(date, t).toISOString();
    }
    if (input.repeat) patch.recurrence = input.repeat === 'none' ? null : input.repeat;
    if (!Object.keys(patch).length) return bad('Say what to change.');
    const { error } = await admin().from('reminders').update(patch).eq('id', r.id);
    if (error) return bad(error.message);
    return { message: `Updated the reminder "${(patch.text as string) ?? r.text}".`, data: { before: inverse([{ op: 'row_patch', table: 'reminders', id: r.id, patch: { text: r.text, remind_at: r.remind_at, recurrence: r.recurrence } }]), after: patch } };
  },
};

const snoozeSchema = z.object({ ref: z.string().min(1).describe('the reminder: its id or (part of) its text'), minutes: z.number().int().min(1).max(10080).optional().describe('how long to snooze, default 10 minutes') });

const reminderSnooze: ToolDef<typeof snoozeSchema> = {
  name: 'reminder_snooze', part: 2, schema: snoozeSchema,
  description: 'Push a pending reminder later by some minutes (default 10), counted from now.',
  handler: async (input, ctx) => {
    const f = await findReminder(input.ref);
    if ('stop' in f) return f.stop;
    const at = new Date(ctx.now.getTime() + (input.minutes ?? 10) * 60_000).toISOString();
    const { error } = await admin().from('reminders').update({ remind_at: at }).eq('id', f.r.id);
    if (error) return bad(error.message);
    return { message: `Snoozed "${f.r.text}" for ${input.minutes ?? 10} minutes.`, data: { before: inverse([{ op: 'row_patch', table: 'reminders', id: f.r.id, patch: { remind_at: f.r.remind_at } }]), after: { remind_at: at } } };
  },
};

// ---- journal -------------------------------------------------------------------------------------------------------

const jWriteSchema = z.object({
  text: z.string().min(1).max(10000).describe('what to write'),
  date: z.string().optional().describe('the day; default today'),
  mood: z.number().int().min(1).max(5).optional().describe('mood 1 (low) to 5 (great)'),
  mode: z.enum(['append', 'replace']).optional().describe('append (default) keeps what is there; replace overwrites the day\'s entry'),
});

const journalWrite: ToolDef<typeof jWriteSchema> = {
  name: 'journal_create_or_update', part: 2, schema: jWriteSchema,
  description: 'Write to a day\'s journal (adds to the end by default) and optionally set the mood.',
  handler: async (input, ctx) => {
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const before = await getJournal(date);
    const after = await writeJournal({ date, body_md: input.text, mood: input.mood, mode: input.mode });
    return { message: `Journal ${input.mode === 'replace' ? 'replaced' : 'updated'} for ${date}.`, data: { before: { date, before: before ? before.body_md : null, mood: before?.mood ?? null }, after: { date, mood: after.mood } } };
  },
};

const jListSchema = z.object({ from: z.string().describe('first day, YYYY-MM-DD or words'), to: z.string().optional().describe('last day; default today'), ...cursor });

const journalList: ToolDef<typeof jListSchema> = {
  name: 'journal_list', part: 2, schema: jListSchema,
  description: 'Journal entries over a date range, newest first, with the start of each.',
  handler: async (input, ctx) => {
    const from = toDate(input.from, ctx), to = toDate(input.to, ctx);
    if (!from || !to) return bad('Could not understand the dates.');
    const rows = (await listJournal(from, to)).sort((a, b) => b.entry_date.localeCompare(a.entry_date));
    const page = paged(rows, input.limit ?? 10, input.offset ?? 0);
    return { message: `${page.total} entr${page.total === 1 ? 'y' : 'ies'}.`, data: { ...page, items: page.items.map((e) => ({ date: e.entry_date, mood: e.mood, text: e.body_md.slice(0, 300) })) } };
  },
};

// ---- top 3 ---------------------------------------------------------------------------------------------------------

const t3Day = z.object({ day: z.enum(['today', 'tomorrow']).optional().describe('which day; default today') });
const dayOf = (d: 'today' | 'tomorrow' | undefined, now: Date) => (d === 'tomorrow' ? istDate(new Date(now.getTime() + 86_400_000)) : istDate(now));

const top3Clear: ToolDef<typeof t3Day> = {
  name: 'top3_clear', part: 2, schema: t3Day,
  description: 'Empty the top-3 list for a day.',
  handler: async (input, ctx) => {
    const date = dayOf(input.day, ctx.now);
    const before = await getPriorities(date);
    if (!before.some(Boolean)) return bad('The top 3 is already empty.');
    for (const p of [1, 2, 3] as const) await setPriority(date, p, '');
    return { message: `Cleared the top 3 for ${date}.`, data: { before: { date, items: before }, after: { date, items: [] } } };
  },
};

const t3LinkSchema = z.object({ position: z.number().int().min(1).max(3).describe('which slot, 1 to 3'), task_ref: z.string().min(1).describe('the task to link: its id or name'), day: z.enum(['today', 'tomorrow']).optional().describe('which day; default today') });

const top3Link: ToolDef<typeof t3LinkSchema> = {
  name: 'top3_link_task', part: 2, schema: t3LinkSchema,
  description: 'Link a top-3 slot to a task, so ticking one completes the other. An empty slot takes the task\'s title.',
  handler: async (input, ctx) => {
    const t = await pick('task', input.task_ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const date = dayOf(input.day, ctx.now);
    const before = await getPriorities(date);
    await setPriority(date, input.position as 1 | 2 | 3, before[input.position - 1]?.text || t.title, t.id);
    return { message: `Slot ${input.position} is linked to "${t.title}".`, data: { before: { date, items: before }, after: { date, position: input.position, task: t.id } } };
  },
};

// ---- search across everything --------------------------------------------------------------------------------------

const searchAllSchema = z.object({
  query: z.string().min(1).describe('what to look for'),
  types: z.array(z.enum(['goal', 'project', 'task', 'habit', 'event', 'journal', 'reminder'])).optional().describe('what to search; default everything'),
  status: z.string().optional().describe('only goals, projects and tasks with this status'),
  goal_ref: z.string().optional().describe('only tasks and projects under this goal'),
  project_ref: z.string().optional().describe('only tasks in this project'),
  area: z.string().optional().describe('only things in this area (name)'),
  date_from: DATE.optional().describe('for events, journal and reminders: on or after this day'),
  date_to: DATE.optional().describe('for events, journal and reminders: on or before this day'),
  include_done: z.boolean().optional().describe('include finished things'),
  limit: z.number().int().min(1).max(30).optional().describe('at most this many per kind, default 8'),
});

const searchAll: ToolDef<typeof searchAllSchema> = {
  name: 'search_all', part: 2, schema: searchAllSchema,
  description: 'Search tasks, goals, projects, habits, calendar events, journal entries and reminders by text, with filters for status, goal, project, area and dates. The older search tool still works for names only.',
  handler: async (input, ctx) => {
    const kinds = new Set(input.types ?? ['goal', 'project', 'task', 'habit', 'event', 'journal', 'reminder']);
    const limit = input.limit ?? 8;
    const like = `%${input.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const out: Record<string, unknown[]> = {};
    let goal_id: string | undefined, project_id: string | undefined, area_id: string | undefined;
    if (input.goal_ref) { const g = await pick('goal', input.goal_ref, ctx, 'goal'); if (isStop(g)) return g.stop; goal_id = g.id; }
    if (input.project_ref) { const p = await pick('project', input.project_ref, ctx, 'project'); if (isStop(p)) return p.stop; project_id = p.id; }
    if (input.area) { const a = await areaByName(input.area); if (!a) return bad(`No area called "${input.area}".`); area_id = a.id; }

    for (const [kind, table] of [['task', 'tasks'], ['goal', 'goals'], ['project', 'projects']] as const) {
      if (!kinds.has(kind)) continue;
      let q = admin().from(table).select(kind === 'task' ? 'id,title,status,due_date,goal_id,project_id,area_id' : 'id,title,status,area_id' + (kind === 'project' ? ',goal_id' : '')).is('deleted_at', null).ilike('title', like);
      if (input.status) q = q.eq('status', input.status); else if (!input.include_done) q = q.neq('status', 'done');
      if (area_id) q = q.eq('area_id', area_id);
      if (goal_id && kind !== 'goal') q = q.eq('goal_id', goal_id);
      if (project_id && kind === 'task') q = q.eq('project_id', project_id);
      if (project_id && kind === 'project') q = q.eq('id', project_id);
      if (goal_id && kind === 'goal') q = q.eq('id', goal_id);
      const { data } = await q.limit(limit);
      out[`${kind}s`] = data ?? [];
    }
    if (kinds.has('habit') && !goal_id && !project_id) {
      const hits = (await searchEntities(input.query, ['habit'], { limit })).filter(() => true);
      out.habits = hits.map((h) => ({ id: h.id, name: h.title }));
    }
    if (kinds.has('event')) {
      let q = notHidden(admin().from('calendar_events').select('google_event_id,summary,starts_at').ilike('summary', like).order('starts_at'), await hiddenFromIso());
      if (input.date_from) q = q.gte('starts_at', istInstant(input.date_from, '00:00').toISOString());
      if (input.date_to) q = q.lt('starts_at', istInstant(new Date(Date.parse(input.date_to) + 86_400_000).toISOString().slice(0, 10), '00:00').toISOString());
      const { data } = await q.limit(limit);
      out.events = ((data ?? []) as { google_event_id: string; summary: string; starts_at: string }[]).map((e) => ({ id: e.google_event_id, title: e.summary, date: istDate(new Date(e.starts_at)) }));
    }
    if (kinds.has('journal')) {
      let q = admin().from('journal_entries').select('entry_date,mood,body_md').ilike('body_md', like).order('entry_date', { ascending: false });
      if (input.date_from) q = q.gte('entry_date', input.date_from);
      if (input.date_to) q = q.lte('entry_date', input.date_to);
      const { data } = await q.limit(limit);
      out.journal = ((data ?? []) as { entry_date: string; mood: number | null; body_md: string }[]).map((j) => ({ date: j.entry_date, mood: j.mood, text: j.body_md.slice(0, 200) }));
    }
    if (kinds.has('reminder')) {
      let q = admin().from('reminders').select('id,text,remind_at').is('cancelled_at', null).ilike('text', like).order('remind_at');
      if (input.date_from) q = q.gte('remind_at', istInstant(input.date_from, '00:00').toISOString());
      const { data } = await q.limit(limit);
      out.reminders = data ?? [];
    }
    const n = Object.values(out).reduce((a, v) => a + v.length, 0);
    return { message: n ? `${n} match(es): ${Object.entries(out).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k}`).join(', ')}.` : `Nothing matched "${input.query}".`, data: out };
  },
};

// ---- history and undo ----------------------------------------------------------------------------------------------

const historySchema = z.object({ limit: z.number().int().min(1).max(30).optional().describe('how many recent changes, default 10') });

const undoHistory: ToolDef<typeof historySchema> = {
  name: 'undo_history', part: 2, schema: historySchema,
  description: 'The last changes made through the assistant, newest first, with an id for each so one can be undone with undo_by_id.',
  handler: async (input) => {
    const rows = await latestActions(input.limit ?? 10);
    return { message: rows.length ? `${rows.length} recent change(s).` : 'Nothing to undo.', data: rows.map((a) => ({ id: a.id, tool: a.tool, at: a.created_at, what: JSON.stringify(a.input ?? {}).slice(0, 120) })) };
  },
};

const undoByIdSchema = z.object({ id: z.number().int().positive().describe('the id from undo_history') });

const undoById: ToolDef<typeof undoByIdSchema> = {
  name: 'undo_by_id', part: 2, schema: undoByIdSchema,
  description: 'Undo one specific change from undo_history, even if newer changes exist.',
  handler: async (input) => {
    const { data } = await admin().from('agent_actions').select('*').eq('id', input.id).maybeSingle();
    const a = data as AgentAction | null;
    if (!a) return bad(`There is no change number ${input.id}.`);
    if (a.undone_at) return bad('That change was already undone.');
    try { const msg = await reverseOne(a); await markUndone(a.id); return { message: msg }; }
    catch (e) { return bad(`Could not undo it: ${e instanceof Error ? e.message : String(e)}`); }
  },
};

const activitySchema = z.object({ from: z.string().optional().describe('first day, YYYY-MM-DD or words; default today'), to: z.string().optional().describe('last day; default the same as from'), ...cursor });

const activityLog: ToolDef<typeof activitySchema> = {
  name: 'activity_log', part: 2, schema: activitySchema,
  description: 'What changed over a day or a week: tasks completed, and the changes made through the assistant. For end-of-day reviews.',
  handler: async (input, ctx) => {
    const from = toDate(input.from, ctx), to = toDate(input.to ?? input.from, ctx);
    if (!from || !to || to < from) return bad('Could not understand the dates.');
    const start = istInstant(from, '00:00').toISOString(), end = istInstant(new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10), '00:00').toISOString();
    const [done, acts] = await Promise.all([
      admin().from('tasks').select('title,completed_at').is('deleted_at', null).gte('completed_at', start).lt('completed_at', end).order('completed_at').limit(200),
      admin().from('agent_actions').select('id,tool,created_at,undone_at').gte('created_at', start).lt('created_at', end).order('id', { ascending: false }).limit(200),
    ]);
    const page = paged(((acts.data ?? []) as { id: number; tool: string; created_at: string; undone_at: string | null }[]), input.limit ?? 20, input.offset ?? 0);
    return { message: `${(done.data ?? []).length} task(s) completed and ${page.total} change(s) made from ${from} to ${to}.`, data: { completed: ((done.data ?? []) as { title: string; completed_at: string }[]).map((t) => t.title), changes: { ...page, items: page.items.map((a) => ({ id: a.id, tool: a.tool, at: a.created_at, undone: !!a.undone_at })) } } };
  },
};

export const miscTools2: ToolDef[] = [reminderUpdate, reminderSnooze, journalWrite, journalList, top3Clear, top3Link, searchAll, undoHistory, undoById, activityLog] as ToolDef[];
