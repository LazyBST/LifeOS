'use client';
// The board view of the Tasks and Projects widgets, on the same board the Task board uses.
import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { MoreVertical } from 'lucide-react';
import { Kanban } from '@/components/tasks/Kanban';
import { useStatuses } from '@/components/status/StatusProvider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { dueLabel, istTime } from '@/lib/time';
import { WIDGETS } from '@/lib/page/doc';
import { boardColumns, statusFor, statusesFor, type StatusDef } from '@/lib/types/statuses';
import { filterByStatus, type WProject, type WTask } from '@/lib/page/widget-data';
import type { LiveStore, Snapshot } from '../live';

// a press on the menu is not the start of a drag
const noDrag = { onMouseDown: (e: React.SyntheticEvent) => e.stopPropagation(), onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() };

/** A light card: its name opens it, and "Move to" does what a drag does. */
function Card({ href, title, columns, status, onMoveTo, dragging, children, dim }: { href: string; title: string; columns: StatusDef[]; status: string; onMoveTo: (status: string) => void; dragging: boolean; children?: ReactNode; dim?: boolean }) {
  return (
    <div
      data-card={title}
      // pressing and holding picks the card up; the browser's own menu for the link would take the finger away
      onContextMenu={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') e.preventDefault(); }}
      className={`group/card flex select-none items-start gap-1 rounded-lg bg-card py-2 pl-3 pr-1 text-sm text-card-foreground shadow-[0_1px_1px_rgba(9,30,66,0.25),0_0_1px_rgba(9,30,66,0.31)] [-webkit-touch-callout:none] ${dragging ? 'rotate-2 shadow-lg' : 'cursor-grab'}`}
    >
      <div className="min-w-0 flex-1 py-0.5">
        <Link href={href} draggable={false} className={`line-clamp-3 break-words leading-5 ${dim ? 'text-muted-foreground line-through' : ''}`}>{title}</Link>
        {children}
      </div>
      <span {...noDrag} className="shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`Move ${title} to`} title="Move to…" className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover/card:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:-my-1 [@media(pointer:coarse)]:size-11"><MoreVertical className="size-4" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44 [@media(pointer:coarse)]:[&_[role=menuitem]]:py-2.5">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {columns.filter((c) => c.key !== status).map((c) => <DropdownMenuItem key={c.key} onClick={() => onMoveTo(c.key)}><span className="size-2 shrink-0 rounded-full" style={{ background: c.color }} />{c.label}</DropdownMenuItem>)}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );
}

export function TasksBoard({ tasks, ticked, limit, area, live, today }: { /** already filtered, with the ones ticked here */ tasks: WTask[]; ticked: Snapshot['ticked']; limit: number; area: string; live: LiveStore; today: string }) {
  const statuses = useStatuses(), columns = useMemo(() => boardColumns(statuses, 'task'), [statuses]);
  const doneKey = columns.find((c) => c.category === 'done')?.key ?? 'done';
  // a task ticked during this visit sits in the finished column; it remembers the status it had for Undo
  const items = tasks.map((t) => (ticked.has(t.id) ? { ...t, status: doneKey } : t));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const move = (id: string, status: string, order?: number) => {
    const t = byId.get(id);
    if (!t) return;
    if (statusFor(statuses, status).category === 'done') { if (!ticked.has(id)) void live.tick(area, t); return; }
    void live.moveTask(area, t, status, order, statusFor(statuses, status).label);
  };
  return (
    <Kanban
      items={items} columns={columns} limit={limit} onMove={move} onFinish={(id) => move(id, doneKey)}
      footer={(c) => (c.key === doneKey && !items.some((t) => t.status === doneKey) ? <p className="px-1.5 text-xs text-muted-foreground">Drop a task here to finish it.</p> : null)}
      card={(t, dragging) => {
        const about = [t.due_date && `${dueLabel(t.due_date, today)}${t.due_at ? `, ${istTime(new Date(t.due_at))}` : ''}`, t.parent_title && `part of ${t.parent_title}`, t.project_title, t.subtasks > 0 && `${t.subtasks} ${t.subtasks === 1 ? 'subtask' : 'subtasks'}`, t.habit && `↻ ${t.habit}`].filter(Boolean).join(' · ');
        return <Card href={`/tasks/${t.id}`} title={t.title} columns={columns} status={t.status} onMoveTo={(s) => move(t.id, s)} dragging={dragging} dim={t.status === doneKey}>{about && <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{about}</span>}</Card>;
      }}
    />
  );
}

/** Being worked on first, then paused, then finished, then given up. */
const PLACE = (s: StatusDef) => (s.key === 'active' ? 0 : s.category === 'done' ? 3 : s.key === 'dropped' ? 4 : s.category === 'inactive' ? 2 : 1);

export function ProjectsBoard({ projects, moved, filter, limit, area, live }: { projects: WProject[]; moved: Snapshot['moved']; filter: string; limit: number; area: string; live: LiveStore }) {
  const statuses = useStatuses(), columns = useMemo(() => [...statusesFor(statuses, 'project')].sort((a, b) => PLACE(a) - PLACE(b)), [statuses]);
  const [ask, setAsk] = useState<{ project: WProject; to: StatusDef } | null>(null);
  const kept = new Set(filterByStatus(projects, filter).map((p) => p.id));
  // one moved during this visit stays in view, even where the filter would now hide it
  const items = projects.filter((p) => kept.has(p.id) || moved.has(p.id)).map((p) => ({ ...p, sort_order: 0 }));
  const move = (id: string, status: string) => {
    const project = projects.find((p) => p.id === id), to = statusFor(statuses, status);
    if (!project || project.status === status) return;
    if (to.category === 'done' || to.key === 'dropped') setAsk({ project, to }); else void live.moveProject(area, project, status, to.label);
  };
  return (
    <>
      <Kanban
        items={items} columns={columns} limit={limit} unordered onMove={move}
        footer={(c) => { const n = projects.filter((p) => p.status === c.key && !kept.has(p.id) && !moved.has(p.id)).length; return n ? <p className="px-1.5 text-xs text-muted-foreground">{n} hidden by “{WIDGETS.lifeProjects.filters![filter]}”</p> : null; }}
        card={(p, dragging) => (
          <Card href={`/projects/${p.id}`} title={`${p.emoji ? `${p.emoji} ` : ''}${p.title}`} columns={columns} status={p.status} onMoveTo={(s) => move(p.id, s)} dragging={dragging} dim={p.status === 'dropped'}>
            <span className="mt-1.5 flex items-center gap-2 text-xs tabular-nums text-muted-foreground"><span className="h-1 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, p.pct)}%` }} /></span>{p.pct}%{p.open > 0 && <span>· {p.open} open</span>}</span>
          </Card>
        )}
      />
      <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ask?.to.category === 'done' ? 'Complete' : 'Drop'} “{ask?.project.title}”?</DialogTitle>
            <DialogDescription>{ask?.to.category === 'done' ? 'It will be marked as done.' : 'It will be marked as given up. It is not deleted.'}{ask && ask.project.open > 0 ? ` Its ${ask.project.open} open ${ask.project.open === 1 ? 'task stays' : 'tasks stay'} open.` : ''} You can move it back at any time.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button>
            <Button onClick={() => { if (ask) void live.moveProject(area, ask.project, ask.to.key, ask.to.label); setAsk(null); }}>{ask?.to.category === 'done' ? 'Complete project' : 'Drop project'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
