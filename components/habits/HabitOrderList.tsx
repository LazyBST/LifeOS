'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { reorderHabitsAction } from '@/app/actions/habits';
import { Reorderable, type ReorderItem } from '@/components/widgets/Reorderable';

/**
 * Habits that can be dragged into order. `items` arrive already in the saved order; a drop saves the new order of just
 * these habits, and every other habit keeps its place. `quiet` + `onSaved` is for screens that refresh themselves.
 */
export function HabitOrderList({ listKey, items, className, grid, quiet, onSaved }: { listKey: string; items: ReorderItem[]; className?: string; grid?: boolean; quiet?: boolean; onSaved?: () => void }) {
  const [attempt, setAttempt] = useState(0); // a failed save starts the list again from the saved order
  return (
    <Reorderable key={attempt} orderKey={listKey} items={items} className={className} grid={grid} onReorder={async (ids) => {
      const r = await reorderHabitsAction(ids, quiet ? { quiet: true } : undefined);
      if (!r.ok) { toast.error(r.error); setAttempt((n) => n + 1); return; }
      onSaved?.();
    }} />
  );
}
