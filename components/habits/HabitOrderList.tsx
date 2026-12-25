'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { reorderHabitsAction } from '@/app/actions/habits';
import { Reorderable, type ReorderItem } from '@/components/widgets/Reorderable';

/**
 * Habits that can be dragged into order. `items` arrive already in the saved order; a drop saves the new order of just
 * these habits, and every other habit keeps its place.
 */
export function HabitOrderList({ listKey, items, className, grid }: { listKey: string; items: ReorderItem[]; className?: string; grid?: boolean }) {
  const [attempt, setAttempt] = useState(0); // a failed save starts the list again from the saved order
  return (
    <Reorderable key={attempt} orderKey={listKey} items={items} className={className} grid={grid} onReorder={async (ids) => {
      const r = await reorderHabitsAction(ids);
      if (!r.ok) { toast.error(r.error); setAttempt((n) => n + 1); }
    }} />
  );
}
