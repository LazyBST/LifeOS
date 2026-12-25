// What the widgets on a page show, and the rules for choosing and ordering it. Read fresh from the real tables each time and
// never stored with the page. Pure, so the server, the browser and the tests share it.
import type { LinkedTask } from '@/lib/domain/habit-tasks';
import type { Priority } from '@/lib/types/db';

export type Part<T> = { ok: true; data: T } | { ok: false; error: string };
export type WTask = {
  id: string; title: string; status: string; priority: Priority; due_date: string | null; due_at: string | null;
  goal_id: string | null; project_id: string | null; parent_task_id: string | null; parent_title: string | null; project_title: string | null;
  sort_order: number; /** open subtasks */ subtasks: number; /** its status counts as in progress */ doing: boolean;
  /** under a paused or dropped goal or project */ resting: boolean; /** the habit it counts for */ habit: string | null;
};
export type WProject = { id: string; goal_id: string; title: string; emoji: string | null; status: string; pct: number; open: number };
export type WGoal = { id: string; title: string; emoji: string | null; status: string; target_date: string | null; pct: number; projects: WProject[]; loose: { id: string; title: string; due_date: string | null }[]; order: string[] };
export type WHabit = {
  id: string; name: string; emoji: string | null; kind: 'boolean' | 'count'; target: number; unit: string | null; value: number;
  mark: 'done' | 'missed' | 'skipped' | 'none'; due: boolean; focus: boolean; streak: number; /** "2 of 5" */ week: string; missed_on: string | null; linked: LinkedTask[];
};
export type WProgress = { pct: number; color: string; rows: { id: string; name: string; kind: 'goal' | 'project'; pct: number; doneH: number; totalH: number }[] };
export type AreaData = {
  today: string; tasks: Part<WTask[]>; /** tasks in today's Top 3, in order */ top3: string[];
  goals: Part<{ goals: WGoal[]; order: string[] }>; projects: Part<WProject[]>; habits: Part<WHabit[]>; progress: Part<WProgress>;
};

const isOver = (s: string) => s === 'done' || s === 'dropped';
export function filterByStatus<T extends { status: string }>(list: T[], filter: string): T[] {
  if (filter === 'all') return list;
  if (filter === 'paused') return list.filter((x) => x.status === 'paused');
  if (filter === 'open') return list.filter((x) => !isOver(x.status));
  return list.filter((x) => !isOver(x.status) && x.status !== 'paused');
}

const byPriority = (a: WTask, b: WTask) => a.priority.localeCompare(b.priority);
const byPlace = (a: WTask, b: WTask) => a.sort_order - b.sort_order;
/** timed first, in order of the clock */
const clock = (t: WTask) => (t.due_at ? Date.parse(t.due_at) : Number.MAX_SAFE_INTEGER);
const byTime = (a: WTask, b: WTask) => clock(a) - clock(b);
export const when = (t: { due_date: string | null }, today: string): 'today' | 'upcoming' | 'nodate' | 'overdue' => (!t.due_date ? 'nodate' : t.due_date === today ? 'today' : t.due_date > today ? 'upcoming' : 'overdue');
const PLACE = { today: 0, upcoming: 1, nodate: 2, overdue: 3 };

/**
 * The tasks one widget shows. Today, then what is coming, then undated, and overdue last, so the page never opens with what
 * slipped. Under "All" and "No date" a subtask is counted on its parent; with a day of its own it is listed too.
 */
export function tasksFor(list: WTask[], filter: string, today: string): WTask[] {
  const here = new Set(list.map((t) => t.id));
  return list
    .filter((t) => (filter === 'all' || filter === 'nodate' ? !t.parent_task_id || !here.has(t.parent_task_id) : true))
    .filter((t) => filter === 'all' || when(t, today) === filter)
    .sort((a, b) => {
      const x = when(a, today), y = when(b, today);
      if (x !== y) return PLACE[x] - PLACE[y];
      const day = x === 'overdue' ? (b.due_date ?? '').localeCompare(a.due_date ?? '') : (a.due_date ?? '').localeCompare(b.due_date ?? '');
      return day || byTime(a, b) || byPriority(a, b) || byPlace(a, b);
    });
}

export type Step = { task: WTask; why: 'top3' | 'today' | 'doing' | 'coming' | 'overdue' | 'resting' };
/**
 * What to do next, best first: today's Top 3; due today (timed first); in progress; the highest priority of what is coming or
 * undated; the highest priority overdue. Work under a paused or dropped goal or project comes after everything else. A task
 * with open subtasks gives way to the first of them.
 */
export function nextSteps(list: WTask[], top3: string[], today: string): Step[] {
  const kids = new Map<string, WTask[]>();
  for (const t of list) if (t.parent_task_id) kids.set(t.parent_task_id, [...(kids.get(t.parent_task_id) ?? []), t]);
  const here = new Set(list.map((t) => t.id));
  const reason = (t: WTask): Step['why'] => (top3.includes(t.id) ? 'top3' : t.resting ? 'resting' : t.due_date === today ? 'today' : t.doing ? 'doing' : when(t, today) === 'overdue' ? 'overdue' : 'coming');
  const RANK: Record<Step['why'], number> = { top3: 0, today: 1, doing: 2, coming: 3, overdue: 4, resting: 5 };
  const ranked = list.map((task) => ({ task, why: reason(task) }))
    // an ordinary subtask only comes up through its parent
    .filter(({ task, why }) => !task.parent_task_id || !here.has(task.parent_task_id) || why === 'top3' || why === 'today' || why === 'doing')
    .sort((a, b) => {
      if (a.why !== b.why) return RANK[a.why] - RANK[b.why];
      if (a.why === 'top3') return top3.indexOf(a.task.id) - top3.indexOf(b.task.id);
      if (a.why === 'today') return byTime(a.task, b.task) || byPriority(a.task, b.task) || byPlace(a.task, b.task);
      const day = a.why === 'overdue' ? (b.task.due_date ?? '').localeCompare(a.task.due_date ?? '') : (a.task.due_date ?? '9').localeCompare(b.task.due_date ?? '9');
      return byPriority(a.task, b.task) || day || byPlace(a.task, b.task);
    });
  const seen = new Set<string>(), out: Step[] = [];
  for (const { task, why } of ranked) {
    let t = task;
    for (let i = 0; i < 5; i++) { const first = [...(kids.get(t.id) ?? [])].sort(byPlace)[0]; if (!first) break; t = first; }
    if (!seen.has(t.id)) { seen.add(t.id); out.push({ task: t, why }); }
  }
  return out;
}

export const habitsFor = (list: WHabit[], filter: string): WHabit[] => (filter === 'focus' ? list.filter((h) => h.focus) : filter === 'today' ? list.filter((h) => h.due) : list);
export const slipped = (d: AreaData): { tasks: WTask[]; habits: WHabit[] } => ({
  tasks: d.tasks.ok ? tasksFor(d.tasks.data, 'overdue', d.today) : [],
  habits: d.habits.ok ? d.habits.data.filter((h) => h.missed_on !== null) : [],
});
