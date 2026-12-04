// Reading the focus-session log. Segments are tied to a task only by their label (the title shown when the timer
// started), so a task's sessions are the ones whose label matches its title, ignoring capitals. A break belongs to the
// task whose focus session came just before it in the same run. Pure: no database.

export type Seg = { id: string; run_id: string; kind: 'work' | 'break'; label: string | null; planned_sec: number; actual_sec: number; completed: boolean; started_at: string; ended_at: string; day: string };

export const NO_TASK = '(no task)';
export const norm = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();
const GENERIC = new Set(['', 'focus time', 'break']);

/** Who each segment counts for: a focus session by its label, a break by the focus session before it in its run. */
export function owners(segs: Seg[]): Map<string, string> {
  const out = new Map<string, string>();
  const canon = new Map<string, string>(); // one spelling per name, whatever the capitals
  const name = (label: string): string => { const k = norm(label); if (!canon.has(k)) canon.set(k, label.trim()); return canon.get(k)!; };
  const byRun = new Map<string, Seg[]>();
  for (const s of segs) byRun.set(s.run_id, [...(byRun.get(s.run_id) ?? []), s]);
  for (const run of byRun.values()) {
    run.sort((a, b) => a.started_at.localeCompare(b.started_at));
    let last: string | null = null;
    for (const s of run) {
      if (s.kind === 'work') { last = GENERIC.has(norm(s.label)) ? NO_TASK : name(s.label as string); out.set(s.id, last); }
      else out.set(s.id, !GENERIC.has(norm(s.label)) ? name(s.label as string) : last ?? NO_TASK); // a break logged for a named task keeps that name
    }
  }
  return out;
}

export type TaskTotals = { task: string; focus_min: number; break_min: number; breaks: number; sessions: number; completed_sessions: number };

const min = (sec: number) => Math.round(sec / 60);

export function totalsByTask(segs: Seg[], owner: Map<string, string>): TaskTotals[] {
  const m = new Map<string, { focus: number; brk: number; breaks: number; sessions: number; done: number }>();
  for (const s of segs) {
    const k = owner.get(s.id) ?? NO_TASK;
    const t = m.get(k) ?? { focus: 0, brk: 0, breaks: 0, sessions: 0, done: 0 };
    if (s.kind === 'work') { t.focus += s.actual_sec; t.sessions++; if (s.completed) t.done++; } else { t.brk += s.actual_sec; t.breaks++; }
    m.set(k, t);
  }
  return [...m].map(([task, t]) => ({ task, focus_min: min(t.focus), break_min: min(t.brk), breaks: t.breaks, sessions: t.sessions, completed_sessions: t.done })).sort((a, b) => b.focus_min - a.focus_min || a.task.localeCompare(b.task));
}

/** Keep the segments that belong to any of the given task titles (compared ignoring capitals). */
export function forTitles(segs: Seg[], titles: string[]): Seg[] {
  const want = new Set(titles.map(norm).filter((t) => t && !GENERIC.has(t)));
  const own = owners(segs);
  return segs.filter((s) => want.has(norm(own.get(s.id))));
}

export const grand = (rows: TaskTotals[]) => rows.reduce((a, r) => ({ focus_min: a.focus_min + r.focus_min, break_min: a.break_min + r.break_min, breaks: a.breaks + r.breaks, sessions: a.sessions + r.sessions }), { focus_min: 0, break_min: 0, breaks: 0, sessions: 0 });
