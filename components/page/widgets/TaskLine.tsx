'use client';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { istTime, dueLabel } from '@/lib/time';
import type { WTask } from '@/lib/page/widget-data';

/** A round tick with a comfortable touch area around it. */
export function Tick({ on, label, onClick, mark }: { on: boolean; label: string; onClick: () => void; /** missed or skipped by hand */ mark?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={onClick} className="group/tick -my-1 -ml-1.5 flex size-9 shrink-0 items-center justify-center [@media(pointer:coarse)]:size-11 [@media(pointer:coarse)]:-ml-3">
      <span className={`flex size-5 items-center justify-center rounded-full border text-[11px] transition-colors ${on ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-input text-muted-foreground group-hover/tick:border-emerald-500'}`}>{on ? <Check className="size-3" strokeWidth={3} /> : mark}</span>
    </button>
  );
}

export function TaskLine({ task, done, today, onTick, note }: { task: WTask; done: boolean; today: string; onTick: () => void; note?: string }) {
  const due = task.due_date ? `${dueLabel(task.due_date, today)}${task.due_at ? `, ${istTime(new Date(task.due_at))}` : ''}` : null;
  const about = [note, task.parent_title && `part of ${task.parent_title}`, task.project_title, task.subtasks > 0 && `${task.subtasks} ${task.subtasks === 1 ? 'subtask' : 'subtasks'}`].filter(Boolean).join(' · ');
  return (
    <div data-task={task.id} className="flex items-start gap-1 rounded-lg py-1 hover:bg-muted/50">
      <Tick on={done} label={`${done ? 'Reopen' : 'Complete'} ${task.title}`} onClick={onTick} />
      <Link href={`/tasks/${task.id}`} draggable={false} className="flex min-w-0 flex-1 items-baseline gap-3 py-1 text-sm">
        <span className="min-w-0 flex-1">
          <span className={`break-words ${done ? 'text-muted-foreground line-through' : ''}`}>{task.title}</span>
          {(about || task.habit) && <span className="block truncate text-xs text-muted-foreground">{about}{about && task.habit ? ' · ' : ''}{task.habit && `↻ ${task.habit}`}</span>}
        </span>
        {due && <span className="shrink-0 pr-1 text-xs tabular-nums text-muted-foreground">{due}</span>}
      </Link>
    </div>
  );
}
