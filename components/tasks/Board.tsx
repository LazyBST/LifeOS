'use client';
import { useMemo } from 'react';
import { useStatuses } from '@/components/status/StatusProvider';
import { boardColumns } from '@/lib/types/statuses';
import type { TaskStatus } from '@/lib/types/db';
import type { TaskListItem } from '@/app/actions/tasks';
import { Kanban } from './Kanban';
import { TaskCard } from './TaskCard';
import type { QuickUpdate } from './QuickEdit';
import { InlineAddTask } from './InlineAddTask';
import type { TaskCreateInput } from './useTaskViewState';

export type BoardProps = {
  tasks: TaskListItem[];
  onMove: (id: string, status: TaskStatus, sortOrder?: number) => void;
  onComplete: (id: string) => void;
  onDelete?: (id: string) => void;
  onCreate: (input: TaskCreateInput) => void;
  onUpdate?: QuickUpdate;
  onSubtasksChanged?: () => void;
  createDefaults?: TaskCreateInput;
};

/** The full task board: every status, cards that can be edited in place, and a "Create" at the foot of each column. */
export function Board({ tasks, onMove, onComplete, onDelete, onCreate, onUpdate, onSubtasksChanged, createDefaults }: BoardProps) {
  const statuses = useStatuses();
  const defs = useMemo(() => boardColumns(statuses, 'task'), [statuses]);
  return (
    <Kanban
      items={tasks}
      columns={defs}
      onMove={onMove}
      onFinish={onComplete}
      card={(task, dragging) => (dragging ? <TaskCard task={task} dragging /> : <TaskCard task={task} onDelete={onDelete} onUpdate={onUpdate} onSubtasksChanged={onSubtasksChanged} />)}
      footer={(def) => <InlineAddTask variant="jira" onCreate={(title) => onCreate({ ...createDefaults, title, status: def.key })} />}
    />
  );
}

export default Board;
