// Focus sessions for the connector: read them (per task, day, project), see them inside a task, and start, stop or log a
// break by voice. Sessions are tied to a task only by name (the label the timer carried), so matching is by title.
import 'server-only';
import { z } from 'zod';
import type { ToolDef } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate, istInstant, istParts } from '@/lib/time';
import { breadcrumbFor, getTaskOrThrow, listSubtasks } from '@/lib/domain/tasks';
import { getRun, logSegment, saveRun } from '@/lib/domain/pomodoro';
import { segmentOf, startRun, type PomoTimer } from '@/lib/domain/pomodoro-math';
import { grand, norm, owners, totalsByTask, type Seg } from '@/lib/domain/pomodoro-report';
import { HHMM, bad, cursor, inverse, isStop, paged, pick, toDate } from './kit';

const hm = (iso: string) => { const p = istParts(new Date(iso)); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };
const MIGRATE = 'Pomodoro history is not set up yet. Run supabase/migrations/0019_pomodoro.sql.';
const NAME_NOTE = 'Sessions are matched to a task by its name (the timer remembers the name, not the task), so a renamed task or two tasks with the same name can mix.';
const like = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

async function sameName(title: string): Promise<number> {
  const { data } = await admin().from('tasks').select('id').is('deleted_at', null).ilike('title', like(title)).limit(5);
  return (data ?? []).length;
}

// ---- pomodoro_sessions ---------------------------------------------------------------------------------------------

const sessionsSchema = z.object({
  task: z.string().optional().describe('only this task (id or name); matched by the task\'s name'),
  project: z.string().optional().describe('only the tasks of this project (id or name)'),
  from: z.string().optional().describe('first day, YYYY-MM-DD or words; default today'),
  to: z.string().optional().describe('last day; default the same as from (at most 92 days)'),
  kind: z.enum(['focus', 'break']).optional().describe('list only focus sessions or only breaks (totals still cover both)'),
  ...cursor,
});

const pomodoroSessions: ToolDef<typeof sessionsSchema> = {
  name: 'pomodoro_sessions', part: 3, schema: sessionsSchema,
  description: 'Focus sessions and breaks over a day or range, each with its task, start and end time, type and minutes, plus totals per task (focus minutes, break minutes, number of breaks). A break counts for the task whose focus session came just before it.',
  handler: async (input, ctx) => {
    const from = toDate(input.from, ctx), to = toDate(input.to ?? input.from, ctx);
    if (!from || !to || to < from) return bad('Could not understand the dates.');
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 92) return bad('Ask for at most about three months at a time.');
    let titles: string[] | null = null, scope = '';
    const notes: string[] = [];
    if (input.task) {
      const t = await pick('task', input.task, ctx, 'task');
      if (isStop(t)) return t.stop;
      titles = [t.title]; scope = t.title;
      if ((await sameName(t.title)) > 1) notes.push(`More than one task is called "${t.title}"; their sessions are counted together.`);
    }
    if (input.project) {
      const p = await pick('project', input.project, ctx, 'project');
      if (isStop(p)) return p.stop;
      const { data } = await admin().from('tasks').select('title').eq('project_id', p.id).is('deleted_at', null).limit(500);
      const ts = ((data ?? []) as { title: string }[]).map((x) => x.title);
      titles = titles ? titles.filter((x) => ts.some((y) => norm(y) === norm(x))) : ts;
      scope = scope || p.title;
    }
    const { data, error } = await admin().from('pomodoro_segments').select('*').gte('day', from).lte('day', to).order('started_at').limit(3000);
    if (error) return bad(/pomodoro_segments/.test(error.message) ? MIGRATE : error.message);
    const all = (data ?? []) as Seg[];
    const own = owners(all);
    const want = titles ? new Set(titles.map(norm)) : null;
    const kept = want ? all.filter((s) => want.has(norm(own.get(s.id)))) : all;
    const rows = totalsByTask(kept, own);
    const g = grand(rows);
    const listed = kept.filter((s) => !input.kind || (input.kind === 'focus') === (s.kind === 'work')).reverse();
    const page = paged(listed, input.limit ?? 15, input.offset ?? 0);
    const span = from === to ? from : `${from} to ${to}`;
    const message = !kept.length
      ? `No focus sessions${scope ? ` for ${scope}` : ''} on ${span}.`
      : `${scope ? `${scope}: ` : ''}${g.focus_min} focus min and ${g.break_min} break min over ${g.sessions} session${g.sessions === 1 ? '' : 's'} and ${g.breaks} break${g.breaks === 1 ? '' : 's'}${!scope && rows.length > 1 ? ` across ${rows.length} tasks` : ''} (${span}).${page.next_offset ? ` Next offset ${page.next_offset}.` : ''}`;
    return {
      message,
      data: {
        from, to, matched_by_name: true, note: NAME_NOTE, notes: notes.length ? notes : undefined,
        totals: { ...g, tasks: rows },
        sessions: { total: page.total, next_offset: page.next_offset, items: page.items.map((s) => ({ date: s.day, task: own.get(s.id), kind: s.kind === 'work' ? 'focus' : 'break', start: hm(s.started_at), end: hm(s.ended_at), minutes: Math.round(s.actual_sec / 60), planned_min: Math.round(s.planned_sec / 60), finished: s.completed })) },
      },
    };
  },
};

// ---- task_get_full -------------------------------------------------------------------------------------------------

const fullSchema = z.object({ ref: z.string().min(1).describe('the task: its id or (part of) its name') });

const taskGetFull: ToolDef<typeof fullSchema> = {
  name: 'task_get_full', part: 3, schema: fullSchema,
  description: 'One task in full: its details, place in goal and project, subtasks, and a summary of its focus sessions (focus minutes so far against the estimate, number of breaks).',
  handler: async (input, ctx) => {
    const t = await pick('task', input.ref, ctx, 'task');
    if (isStop(t)) return t.stop;
    const task = await getTaskOrThrow(t.id);
    const [bc, subs] = await Promise.all([breadcrumbFor(task), listSubtasks(task.id)]);
    let pomodoro: Record<string, unknown> = { unavailable: MIGRATE };
    const { data: mine, error } = await admin().from('pomodoro_segments').select('*').ilike('label', like(task.title.trim())).limit(2000);
    if (!error) {
      const own0 = (mine ?? []) as Seg[];
      const runs = [...new Set(own0.map((s) => s.run_id))];
      const more = runs.length ? await admin().from('pomodoro_segments').select('*').in('run_id', runs.slice(0, 200)).limit(4000) : { data: [] };
      const all = Array.from(new Map([...own0, ...((more.data ?? []) as Seg[])].map((s) => [s.id, s])).values());
      const own = owners(all);
      const kept = all.filter((s) => norm(own.get(s.id)) === norm(task.title));
      const g = grand(totalsByTask(kept, own));
      const last = kept.map((s) => s.day).sort().pop();
      pomodoro = { ...g, finished_sessions: kept.filter((s) => s.kind === 'work' && s.completed).length, last_session: last ?? null, estimate_min: task.estimate_min ?? null, ...(task.estimate_min ? { of_estimate_pct: Math.round((g.focus_min / task.estimate_min) * 100) } : {}), matched_by_name: true };
      if ((await sameName(task.title)) > 1) pomodoro.note = `More than one task is called "${task.title}"; their sessions are counted together.`;
    }
    const focus = typeof pomodoro.focus_min === 'number' ? pomodoro.focus_min : null;
    return {
      message: `${task.title} (${task.status}${task.due_date ? `, due ${task.due_date}` : ''}). ${focus === null ? 'No focus data.' : `${focus} focus min so far over ${pomodoro.sessions} session(s), ${pomodoro.breaks} break(s).`}${subs.length ? ` ${subs.filter((s) => s.status === 'done').length} of ${subs.length} subtasks done.` : ''}`,
      data: {
        task: { id: task.id, title: task.title, status: task.status, priority: task.priority, due_date: task.due_date, due_at: task.due_at, duration_min: task.duration_min, estimate_min: task.estimate_min, tags: task.tags, notes: task.notes_md.slice(0, 1500) },
        path: bc.path || undefined, subtasks: subs.slice(0, 30).map((s) => ({ id: s.id, title: s.title, status: s.status })), pomodoro,
      },
    };
  },
};

// ---- start, stop, log a break --------------------------------------------------------------------------------------

const startSchema = z.object({
  task: z.string().optional().describe('the task to focus on (id or name); leave out for plain "Focus time"'),
  focus_min: z.number().int().min(5).max(120).optional().describe('length of each focus session in minutes, default 25'),
  break_min: z.number().int().min(0).max(60).optional().describe('length of the break after each session, default 5'),
  sessions: z.number().int().min(1).max(12).optional().describe('how many focus sessions, default 1'),
});

const pomodoroStart: ToolDef<typeof startSchema> = {
  name: 'pomodoro_start', part: 3, schema: startSchema,
  description: 'Start the shared timer: a focus session (25 minutes by default) on a task. It is refused if a timer is already running. The timer runs for every device; the finished parts are written to history when an app is open, so keep the app open or reopen it.',
  handler: async (input, ctx) => {
    const doc = await getRun();
    const cur = doc.timer as unknown as PomoTimer | null;
    if (cur && cur.status !== 'done') return bad(`A timer is already ${cur.status === 'paused' ? 'paused' : 'running'} on "${cur.label}". Stop it first.`);
    let label = 'Focus time';
    if (input.task) { const t = await pick('task', input.task, ctx, 'task'); if (isStop(t)) return t.stop; label = t.title; }
    const workMin = input.focus_min ?? 25, breakMin = input.break_min ?? 5, repeats = input.sessions ?? 1;
    const runId = crypto.randomUUID();
    const timer = startRun({ workMin, breakMin, repeats }, Date.now(), runId, label);
    const r = await saveRun(timer as unknown as Record<string, unknown>, doc.ver, `mcp-${runId}`);
    if (!r.ok) return bad('The timer was changed on another device just now. Try again.');
    return { message: `Started ${workMin} minutes of focus${input.task ? ` on ${label}` : ''}${repeats > 1 ? `, ${repeats} sessions` : ''}. It runs on every device and is recorded when an app is open.`, data: { before: inverse([{ op: 'pomodoro_clear', run_id: runId }]), after: { run_id: runId, label, focus_min: workMin, break_min: breakMin, sessions: repeats } } };
  },
};

const noArgs = z.object({});

const pomodoroStop: ToolDef<typeof noArgs> = {
  name: 'pomodoro_stop', part: 3, schema: noArgs,
  description: 'Stop the running timer and save what was done so far in the current focus session or break.',
  handler: async () => {
    const doc = await getRun();
    const timer = doc.timer as unknown as PomoTimer | null;
    if (!timer || timer.status === 'done') return bad('No timer is running.');
    const now = Date.now();
    const seg = segmentOf(timer, now, false);
    let segmentId: string | null = null;
    if (seg.actual_sec >= 1) {
      await logSegment(seg);
      const { data } = await admin().from('pomodoro_segments').select('id').eq('run_id', seg.run_id).eq('started_at', seg.started_at).eq('kind', seg.kind).maybeSingle();
      segmentId = (data as { id: string } | null)?.id ?? null;
    }
    const r = await saveRun(null, doc.ver, `mcp-stop-${now}`);
    if (!r.ok) return bad('The timer was changed on another device just now. Try again.');
    const mins = Math.round(seg.actual_sec / 60);
    return { message: `Stopped. ${mins} minute${mins === 1 ? '' : 's'} of ${timer.phase === 'work' ? 'focus' : 'break'} saved${timer.label && timer.phase === 'work' ? ` for ${timer.label}` : ''}.`, data: { before: inverse([...(segmentId ? [{ op: 'row_remove' as const, table: 'pomodoro_segments', id: segmentId }] : []), { op: 'pomodoro_restore', timer: timer as unknown as Record<string, unknown> }]), after: { minutes: mins, kind: timer.phase } } };
  },
};

const breakSchema = z.object({
  minutes: z.number().int().min(1).max(180).describe('how long the break was, in minutes'),
  task: z.string().optional().describe('the task it belongs to (id or name); leave out for a plain break'),
  date: z.string().optional().describe('the day it happened; default today (India time)'),
  start: HHMM.optional().describe('when it started; default: it just ended'),
});

const pomodoroLogBreak: ToolDef<typeof breakSchema> = {
  name: 'pomodoro_log_break', part: 3, schema: breakSchema,
  description: 'Log a break that already happened (for example "log a 10-minute break"). It ends now unless you give a start time.',
  handler: async (input, ctx) => {
    const day = toDate(input.date, ctx);
    if (!day) return bad(`Could not understand the date "${input.date}".`);
    const now = ctx.now.getTime();
    const started = input.start ? istInstant(day, input.start).getTime() : now - input.minutes * 60_000;
    const ended = started + input.minutes * 60_000;
    if (ended > now + 60_000) return bad('A break cannot end in the future.');
    let label = 'Break', runId: string = crypto.randomUUID();
    if (input.task) {
      const t = await pick('task', input.task, ctx, 'task');
      if (isStop(t)) return t.stop;
      label = t.title;
      const { data: last } = await admin().from('pomodoro_segments').select('run_id').eq('kind', 'work').ilike('label', like(t.title)).order('started_at', { ascending: false }).limit(1);
      if (last?.length) runId = (last[0] as { run_id: string }).run_id;
    }
    const startIso = new Date(started).toISOString();
    const { data: twin } = await admin().from('pomodoro_segments').select('id').eq('kind', 'break').eq('actual_sec', input.minutes * 60).gte('ended_at', new Date(now - 120_000).toISOString()).ilike('label', like(label)).limit(1);
    if (twin?.length && !input.start) return { message: `That ${input.minutes}-minute break was just logged. Nothing new added.`, data: { duplicate: true } };
    await logSegment({ run_id: runId, kind: 'break', label, planned_sec: input.minutes * 60, actual_sec: input.minutes * 60, paused_sec: 0, pauses: 0, completed: true, started_at: startIso, ended_at: new Date(ended).toISOString() });
    const { data } = await admin().from('pomodoro_segments').select('id').eq('run_id', runId).eq('started_at', startIso).eq('kind', 'break').maybeSingle();
    const id = (data as { id: string } | null)?.id;
    return { message: `Logged a ${input.minutes}-minute break${input.task ? ` for ${label}` : ''}${day !== istDate(ctx.now) || input.start ? ` on ${day} at ${hm(startIso)}` : ''}.`, data: id ? { before: inverse([{ op: 'row_remove', table: 'pomodoro_segments', id }]), after: { id, minutes: input.minutes } } : { minutes: input.minutes } };
  },
};
void addDays;

export const pomodoroTools: ToolDef[] = [pomodoroSessions, taskGetFull, pomodoroStart, pomodoroStop, pomodoroLogBreak] as ToolDef[];
