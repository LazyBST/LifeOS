'use client';
// What each widget shows. They hold no data of their own: everything comes from the shared live store, and every change goes
// through the app's normal actions.
import { useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ChevronRight, Columns3, List, Plus } from 'lucide-react';
import { AddGoal } from '@/components/entity/AddGoal';
import { AddProject } from '@/components/entity/AddProject';
import { ProgressBar } from '@/components/entity/ProgressBar';
import { FocusStar } from '@/components/habits/FocusStar';
import { StatusLabel } from '@/components/status/StatusLabel';
import { Reorderable, applyOrder } from '@/components/widgets/Reorderable';
import { missedWhen } from '@/lib/domain/habit-focus';
import { addDays, dueLabel } from '@/lib/time';
import { WIDGETS, scopeId, scopeKind, type WidgetSettings, type WidgetType } from '@/lib/page/doc';
import { filterByStatus, habitsFor, nextSteps, slipped, tasksFor, when, type AreaData, type Part, type Step, type WGoal, type WHabit, type WTask } from '@/lib/page/widget-data';
import type { TaskFilters } from '@/lib/types/filters';
import { useLive, type Snapshot } from '../live';
import { Empty, Loading, More, Problem, WidgetBoundary, WidgetFrame, useShown, type WidgetActions } from '../WidgetFrame';
import { ProjectsBoard, TasksBoard } from './Boards';
import { CardsContext } from './cards';
import { TaskLine, Tick } from './TaskLine';

const ProgressChart = dynamic(() => import('@/components/entity/ProgressChart'), { ssr: false, loading: Loading });
const TaskViews = dynamic(() => import('@/components/tasks/TaskViews'), { ssr: false, loading: Loading });

const Card = ({ type }: { type: WidgetType }) => <>{useContext(CardsContext)[type] ?? <Empty>This belongs to another page, so there is nothing to show here.</Empty>}</>;

type BodyProps = { settings: WidgetSettings };
/** Waits for one part of the data, and says so in its own place when that part failed. */
function With<T>({ snap, pick, retry, children }: { snap: Snapshot; pick: (d: AreaData) => Part<T>; retry: () => void; children: (data: T, all: AreaData) => ReactNode }) {
  if (!snap.data) return snap.error ? <Problem text={snap.error} onRetry={retry} /> : <Loading />;
  const p = pick(snap.data);
  return p.ok ? <>{children(p.data, snap.data)}</> : <Problem text={`Could not load this. ${p.error}`} onRetry={retry} />;
}

/** Open tasks plus the ones ticked during this visit, which stay where they were. */
const withTicked = (open: WTask[], ticked: Snapshot['ticked']): WTask[] => [...open, ...[...ticked.values()].filter((t) => !open.some((o) => o.id === t.id))];

function Tasks({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [shown, more] = useShown(settings.limit);
  return (
    <With snap={snap} pick={(d) => d.tasks} retry={live.reload}>
      {(open, { today }) => {
        const list = tasksFor(withTicked(open, snap.ticked), settings.filter, today);
        const day = settings.filter === 'today' ? today : settings.filter === 'upcoming' ? addDays(today, 1) : null;
        return (
          <>
            {!list.length && settings.view !== 'board' && <Empty>{settings.filter === 'all' ? (scopeKind(settings.areaId) === 'task' ? 'No open subtasks.' : 'No open tasks.') : `Nothing under “${WIDGETS.lifeTasks.filters![settings.filter]}”.`}</Empty>}
            {settings.view === 'board' ? <TasksBoard tasks={list} ticked={snap.ticked} limit={settings.limit} area={settings.areaId} live={live} today={today} /> : <>
            {list.filter((t, i) => i < shown || snap.added.has(t.id)).map((t) => { const done = snap.ticked.has(t.id); return <TaskLine key={t.id} task={t} done={done} today={today} onTick={() => void (done ? live.untick(settings.areaId, t) : live.tick(settings.areaId, t))} />; })}
            <More total={list.length} shown={shown + list.slice(shown).filter((t) => snap.added.has(t.id)).length} onMore={more} />
            </>}
            {settings.filter !== 'overdue' && <AddTask hint={settings.filter === 'today' ? 'Add a task for today' : settings.filter === 'upcoming' ? 'Add a task for tomorrow' : scopeKind(settings.areaId) === 'task' ? 'Add a subtask' : 'Add a task'} onAdd={(title) => live.add(settings.areaId, title, day)} />}
          </>
        );
      }}
    </With>
  );
}

function AddTask({ hint, onAdd }: { hint: string; onAdd: (title: string) => Promise<boolean> }) {
  const [text, setText] = useState(''), [saving, setSaving] = useState<string[]>([]);
  async function submit() {
    const title = text.trim();
    if (!title) return;
    setText(''); setSaving((l) => [...l, title]);
    const ok = await onAdd(title);
    setSaving((l) => { const i = l.indexOf(title); return l.filter((_, n) => n !== i); });
    if (!ok) setText((now) => now || title); // not saved: give the words back
  }
  return (
    <>
    {saving.map((t, i) => <p key={i} className="py-1.5 pl-8 text-sm text-muted-foreground">{t}</p>)}
    <div className="flex items-center gap-1">
      <span className="-ml-1.5 flex size-9 shrink-0 items-center justify-center text-muted-foreground"><Plus className="size-4" /></span>
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } if (e.key === 'Escape') setText(''); }} placeholder={hint} aria-label={hint} enterKeyHint="done" autoComplete="off" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
    </div>
    </>
  );
}

const WHY_NEXT: Record<Step['why'], (t: WTask, today: string) => string> = {
  top3: () => 'In today’s Top 3', today: () => 'Due today', doing: () => 'Already in progress', coming: () => 'The most important of what is coming',
  overdue: () => 'The most important of what is waiting', resting: () => 'From something that is paused',
};
function Next({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [at, setAt] = useState(0);
  return (
    <With snap={snap} pick={(d) => d.tasks} retry={live.reload}>
      {(open, { today, top3 }) => {
        // a task ticked here gives way to the next one
        const steps = nextSteps(open.filter((t) => !snap.ticked.has(t.id)), top3, today);
        if (!steps.length) return <Empty>Nothing open here. Add a task when something comes up.</Empty>;
        const { task, why } = steps[at % steps.length];
        return (
          <div className="flex flex-wrap items-start gap-x-1">
            <Tick on={false} label={`Complete ${task.title}`} onClick={() => { setAt(0); void live.tick(settings.areaId, task); }} />
            <div className="min-w-0 flex-1 basis-3/5 py-0.5">
              <Link href={`/tasks/${task.id}`} draggable={false} className="break-words text-base font-medium hover:underline">{task.title}</Link>
              <p className="text-xs text-muted-foreground">{[WHY_NEXT[why](task, today), task.parent_title && `part of ${task.parent_title}`, task.project_title].filter(Boolean).join(' · ')}</p>
            </div>
            {steps.length > 1 && <button type="button" onClick={() => setAt((n) => (n + 1) % steps.length)} className="ml-6 shrink-0 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground max-sm:basis-full max-sm:text-left sm:ml-0">Show another</button>}
          </div>
        );
      }}
    </With>
  );
}

const Bar = ({ pct }: { pct: number }) => <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground"><span className="h-1 w-14 overflow-hidden rounded-full bg-muted sm:w-20"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, pct)}%` }} /></span><span className="w-8 text-right">{pct}%</span></span>;

/** The drag grip sits in the margin, so the rows line up with everything else. */
const GRIP_IN_MARGIN = 'flex flex-col -ml-[17px] [@media(pointer:coarse)]:ml-0';

function Goals({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [shown, more] = useShown(settings.limit);
  return (
    <With snap={snap} pick={(d) => d.goals} retry={live.reload}>
      {({ goals, order }, { today }) => {
        const list = applyOrder(filterByStatus(goals, settings.filter), order);
        return (
          <>
            {!list.length && <Empty>{goals.length ? `No goals under “${WIDGETS.lifeGoals.filters![settings.filter]}”.` : 'No goals in this area yet.'}</Empty>}
            <Reorderable orderKey={`area-goals-${settings.areaId}`} order={order} className={GRIP_IN_MARGIN} items={list.slice(0, shown).map((g) => ({ id: g.id, node: <GoalLine goal={g} today={today} /> }))} />
            <More total={list.length} shown={shown} onMore={more} />
            <div className="pt-1.5"><AddGoal areaId={settings.areaId} /></div>
          </>
        );
      }}
    </With>
  );
}

function GoalLine({ goal, today }: { goal: WGoal; today: string }) {
  const [open, setOpen] = useState(false);
  const inside = [
    ...goal.projects.map((p) => ({ id: p.id, node: <Row href={`/projects/${p.id}`} title={`${p.emoji ? `${p.emoji} ` : ''}${p.title}`} right={<><StatusLabel status={p.status} compact /><Bar pct={p.pct} /></>} /> })),
    ...goal.loose.map((t) => ({ id: t.id, node: <Row href={`/tasks/${t.id}`} title={t.title} right={<span className="text-xs text-muted-foreground">{dueLabel(t.due_date, today)}</span>} /> })),
  ];
  return (
    <div>
      <div className="flex items-center gap-1 rounded-lg hover:bg-muted/50">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} what is in ${goal.title}`} className="-ml-1.5 flex size-9 shrink-0 items-center justify-center text-muted-foreground"><ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} /></button>
        <Link href={`/goals/${goal.id}`} draggable={false} className="min-w-0 flex-1 truncate py-1.5 text-sm">{goal.emoji ? `${goal.emoji} ` : ''}{goal.title}</Link>
        {goal.status !== 'active' && <StatusLabel status={goal.status} compact />}
        <Bar pct={goal.pct} />
      </div>
      {open && <div className="pb-1 pl-7">{inside.length ? <Reorderable orderKey={`goal-items-${goal.id}`} order={goal.order} className={GRIP_IN_MARGIN} items={inside} /> : <Empty>Nothing here yet.</Empty>}</div>}
    </div>
  );
}
const Row = ({ href, title, right }: { href: string; title: string; right: ReactNode }) => (
  <Link href={href} draggable={false} className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 text-sm hover:bg-muted/50"><span className="min-w-0 truncate">{title}</span><span className="flex shrink-0 items-center gap-2">{right}</span></Link>
);

function Projects({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [shown, more] = useShown(settings.limit);
  return (
    <With snap={snap} pick={(d) => d.projects} retry={live.reload}>
      {(all) => {
        const goal = scopeKind(settings.areaId) === 'goal' ? scopeId(settings.areaId) : null, add = goal && <div className="pt-1.5"><AddProject goalId={goal} /></div>;
        if (settings.view === 'board') return <><ProjectsBoard projects={all} moved={snap.moved} filter={settings.filter} limit={settings.limit} area={settings.areaId} live={live} />{add}</>;
        const list = filterByStatus(all, settings.filter);
        return (
          <>
            {!list.length && <Empty>{all.length ? `No projects under “${WIDGETS.lifeProjects.filters![settings.filter]}”.` : goal ? 'No projects yet.' : 'No projects in this area yet. Add one from a goal.'}</Empty>}
            {goal
              ? <Reorderable orderKey={`goal-projects-${goal}`} order={all.map((p) => p.id)} className={GRIP_IN_MARGIN} items={list.slice(0, shown).map((p) => ({ id: p.id, node: <Row href={`/projects/${p.id}`} title={`${p.emoji ? `${p.emoji} ` : ''}${p.title}`} right={<>{p.status !== 'active' && <StatusLabel status={p.status} compact />}{p.open > 0 && <span className="text-xs tabular-nums text-muted-foreground">{p.open} open</span>}<Bar pct={p.pct} /></>} /> }))} />
              : list.slice(0, shown).map((p) => <Row key={p.id} href={`/projects/${p.id}`} title={`${p.emoji ? `${p.emoji} ` : ''}${p.title}`} right={<>{p.status !== 'active' && <StatusLabel status={p.status} compact />}{p.open > 0 && <span className="text-xs tabular-nums text-muted-foreground">{p.open} open</span>}<Bar pct={p.pct} /></>} />)}
            <More total={list.length} shown={shown} onMore={more} />
            {add}
          </>
        );
      }}
    </With>
  );
}

function Habits({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [shown, more] = useShown(settings.limit);
  return (
    <With snap={snap} pick={(d) => d.habits} retry={live.reload}>
      {(all) => {
        const list = habitsFor(all, settings.filter);
        return (
          <>
            {!list.length && <Empty>{!all.length ? 'No habits in this area yet.' : settings.filter === 'today' ? 'No habits are due today.' : 'No focus habits here.'}</Empty>}
            {list.slice(0, shown).map((h) => <HabitLine key={h.id} h={h} onTick={(done) => void live.habit(settings.areaId, h, done)} />)}
            <More total={list.length} shown={shown} onMore={more} />
          </>
        );
      }}
    </With>
  );
}
function HabitLine({ h, onTick }: { h: WHabit; onTick: (done: boolean) => void }) {
  const done = h.mark === 'done';
  return (
    <div data-habit={h.id} className="flex items-start gap-1 rounded-lg py-1 hover:bg-muted/50">
      <Tick on={done} mark={h.mark === 'missed' ? '✕' : h.mark === 'skipped' ? '–' : undefined} label={`${h.name} today: ${done ? 'done' : h.mark === 'none' ? 'not done' : h.mark}`} onClick={() => onTick(!done)} />
      <div className="min-w-0 flex-1 py-1 text-sm">
        <Link href={`/habits#habit-${h.id}`} draggable={false} className="break-words hover:underline">{h.focus && <FocusStar />}{h.emoji ? `${h.emoji} ` : ''}{h.name}</Link>
        {h.kind === 'count' && <span className="ml-1.5 text-xs text-muted-foreground">{h.value}/{h.target}{h.unit ? ` ${h.unit}` : ''}</span>}
        {h.linked.length > 0 && <span className="block truncate text-xs text-muted-foreground">Today’s task: {h.linked.map((t, i) => <span key={t.id}>{i > 0 && ', '}<Link href={`/tasks/${t.id}`} draggable={false} className={`hover:underline ${t.done ? 'line-through' : ''}`}>{t.title}</Link></span>)}</span>}
      </div>
      <span className="shrink-0 py-1 pr-1 text-xs tabular-nums text-muted-foreground" title="Done this week, out of the days it is due">{h.week}<span className="hidden sm:inline"> this week</span></span>
      <span className="w-9 shrink-0 py-1 pr-1 text-right text-xs tabular-nums text-muted-foreground" title="Current streak">{h.streak > 0 ? `🔥${h.streak}` : ''}</span>
    </div>
  );
}

function Overdue({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId), [shown, more] = useShown(settings.limit);
  return (
    <With snap={snap} pick={(d) => d.tasks} retry={live.reload}>
      {(open, all) => {
        const { habits } = slipped(all), tasks = tasksFor(withTicked(open, snap.ticked), 'overdue', all.today);
        if (!tasks.length && !habits.length) return <Empty>Nothing has slipped.</Empty>;
        return (
          <>
            {tasks.slice(0, shown).map((t) => { const done = snap.ticked.has(t.id); return <TaskLine key={t.id} task={t} done={done} today={all.today} onTick={() => void (done ? live.untick(settings.areaId, t) : live.tick(settings.areaId, t))} />; })}
            {habits.slice(0, Math.max(0, shown - tasks.length)).map((h) => <Row key={h.id} href={`/habits#habit-${h.id}`} title={`↻ ${h.emoji ? `${h.emoji} ` : ''}${h.name}`} right={<span className="text-xs text-muted-foreground">missed {missedWhen(h.missed_on!, all.today)}</span>} />)}
            <More total={tasks.length + habits.length} shown={shown} onMore={more} />
          </>
        );
      }}
    </With>
  );
}

function Progress({ settings }: BodyProps) {
  const { live, ...snap } = useLive(settings.areaId);
  return (
    <With snap={snap} pick={(d) => d.progress} retry={live.reload}>
      {({ pct, rows, color }) => (rows.length ? (
        <div className="space-y-3">
          <ProgressBar pct={pct} label="Overall progress" />
          <ProgressChart rows={rows} color={color} />
          <p className="text-xs text-muted-foreground">Share of estimated effort completed. Lighter bars are projects.</p>
        </div>
      ) : <Empty>Progress shows up here once this area has a goal.</Empty>)}
    </With>
  );
}

function Board({ settings }: BodyProps) {
  // the same saved view, and the same place for a new task, as the board on the older pages
  const kind = scopeKind(settings.areaId), id = scopeId(settings.areaId);
  const base = useMemo<TaskFilters>(() => ({ area: { area_id: id }, goal: { goal_id: id }, project: { project_id: id }, task: { parent_task_id: id }, journal: {} })[kind], [kind, id]);
  // only drawn once it is near the screen: the board loads its own list
  const [near, setNear] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { rootMargin: '300px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className="min-h-24 [--sticky-bg:var(--tint,var(--card))]">{near ? <TaskViews base={base} scope={kind === 'task' ? `subtasks:${id}` : kind === 'journal' ? 'journal' : `${kind}:${id}`} {...(kind === 'task' ? { createDefaults: { parent_task_id: id }, hidePresets: true, defaultPreset: 'all' as const } : {})} /> : <Loading />}</div>;
}

const BODY: Record<WidgetType, ComponentType<BodyProps>> = { lifeNext: Next, lifeGoals: Goals, lifeProjects: Projects, lifeTasks: Tasks, lifeHabits: Habits, lifeOverdue: Overdue, lifeProgress: Progress, lifeBoard: Board,
  lifeDates: () => <Card type="lifeDates" />, lifeBooks: () => <Card type="lifeBooks" />, lifeHabitDay: () => <Card type="lifeHabitDay" />, lifeAlarm: () => <Card type="lifeAlarm" />,
};
/** On a goal, project or task the habits are the linked ones, with the box to link and unlink them. */
const linkedHabits = (type: WidgetType, scope: string) => type === 'lifeHabits' && ['goal', 'project', 'task'].includes(scopeKind(scope));

/** The small number beside the title. */
function countFor(type: WidgetType, s: WidgetSettings, { data, ticked }: Snapshot): string | null {
  if (!data) return null;
  const { tasks, goals, projects, habits, today } = data;
  if (type === 'lifeTasks') return tasks.ok ? String(tasksFor(withTicked(tasks.data, ticked), s.filter, today).filter((t) => !ticked.has(t.id)).length) : null;
  if (type === 'lifeOverdue') { const o = slipped(data); return tasks.ok ? String(o.tasks.filter((t) => !ticked.has(t.id) && when(t, today) === 'overdue').length + o.habits.length) : null; }
  if (type === 'lifeHabits') { if (!habits.ok) return null; const l = habitsFor(habits.data, s.filter); return l.length ? `${l.filter((h) => h.mark === 'done').length} of ${l.length}` : null; }
  if (type === 'lifeGoals') return goals.ok ? String(filterByStatus(goals.data.goals, s.filter).length) : null;
  if (type === 'lifeProjects') return projects.ok ? String(filterByStatus(projects.data, s.filter).length) : null;
  return null;
}

function ViewSwitch({ board, onChange }: { board: boolean; onChange: (board: boolean) => void }) {
  const one = (on: boolean, label: string, Icon: typeof List, to: boolean) => <button type="button" onClick={() => onChange(to)} aria-pressed={on} aria-label={label} title={label} className={`flex size-7 items-center justify-center rounded-[5px] [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-10 ${on ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Icon className="size-3.5" /></button>;
  return <span role="group" aria-label="View" className="flex shrink-0 rounded-md bg-muted p-0.5">{one(!board, 'List', List, false)}{one(board, 'Board', Columns3, true)}</span>;
}

export function Widget({ type, settings, onSettings, actions }: { type: WidgetType; settings: WidgetSettings; onSettings: (patch: Partial<WidgetSettings>) => void; actions: WidgetActions }) {
  const card = WIDGETS[type].card || linkedHabits(type, settings.areaId);
  const { data, error, ticked, added, moved } = useLive(card ? '' : settings.areaId), snap = { data, error, ticked, added, moved };
  const Body = BODY[type];
  return (
    <WidgetFrame type={type} settings={settings} onSettings={onSettings} actions={actions} count={countFor(type, settings, snap)} extra={WIDGETS[type].views && <ViewSwitch board={settings.view === 'board'} onChange={(board) => onSettings({ view: board ? 'board' : 'list' })} />}>
      <WidgetBoundary name={WIDGETS[type].title}>{card ? <Card type={type} /> : <Body settings={settings} />}</WidgetBoundary>
    </WidgetFrame>
  );
}
