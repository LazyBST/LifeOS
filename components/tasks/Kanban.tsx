'use client';
// The one board: columns by status, cards that can be dragged between and within them. The Task board shows its full task
// cards on it; the Tasks and Projects widgets show lighter ones.
import { useMemo, useState, type ReactNode } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { StatusIcon, statusVars } from '@/components/status/StatusBadge';
import type { StatusDef } from '@/lib/types/statuses';

export type KanbanItem = { id: string; status: string; sort_order: number };
export type KanbanProps<T extends KanbanItem> = {
  items: T[];
  columns: StatusDef[];
  card: (item: T, dragging: boolean) => ReactNode;
  /** dropped in another column, or at another place in its own; `order` is its new sort_order there */
  onMove: (id: string, status: string, order: number) => void;
  /** dropped on a finished column from an open one. Without it a finished column is a column like any other. */
  onFinish?: (id: string) => void;
  /** columns are kept in the order of `items`, and a drop within a column does nothing */
  unordered?: boolean;
  /** under the cards of a column */
  footer?: (column: StatusDef) => ReactNode;
  /** most cards shown per column; the rest are counted, and shown on request */
  limit?: number;
};

const finished = (d?: StatusDef) => d?.category === 'done';

export function Kanban<T extends KanbanItem>({ items, columns: defs, card, onMove, onFinish, unordered, footer, limit }: KanbanProps<T>) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // on a touch screen a card is picked up by pressing and holding, so swiping still scrolls the board
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const keys = useMemo(() => defs.map((d) => d.key), [defs]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const columns = useMemo(() => {
    const byStatus: Record<string, T[]> = Object.fromEntries(keys.map((k) => [k, []]));
    for (const t of items) (byStatus[t.status] ??= []).push(t);
    if (!unordered) for (const k of keys) byStatus[k].sort((a, b) => a.sort_order - b.sort_order);
    return byStatus;
  }, [items, keys, unordered]);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveId(null);
    if (!over) return;
    const activeId = String(active.id);
    const item = items.find((t) => t.id === activeId);
    if (!item) return;

    const overData = over.data.current as { status?: string } | undefined;
    const destStatus = overData?.status ?? (keys.includes(String(over.id)) ? String(over.id) : item.status);
    const def = (k: string) => defs.find((d) => d.key === k);

    if (onFinish && finished(def(destStatus))) {
      if (!finished(def(item.status))) onFinish(activeId);
      return;
    }
    if (unordered) {
      if (destStatus !== item.status) onMove(activeId, destStatus, item.sort_order);
      return;
    }

    const destList = columns[destStatus].filter((t) => t.id !== activeId);
    const overIndex = destList.findIndex((t) => t.id === over.id);
    // dragging down inside a column drops the card AFTER the one it is over (dragging up drops it before)
    const src = columns[item.status] ?? [];
    const movedDown = destStatus === item.status && src.findIndex((t) => t.id === activeId) < src.findIndex((t) => t.id === over.id);
    let newOrder: number;
    if (overIndex === -1) {
      newOrder = destList.length ? destList[destList.length - 1].sort_order + 1 : Date.now() / 1000;
    } else if (movedDown) {
      const prev = destList[overIndex];
      const next = destList[overIndex + 1];
      newOrder = next ? (prev.sort_order + next.sort_order) / 2 : prev.sort_order + 1;
    } else {
      const prev = destList[overIndex - 1];
      const next = destList[overIndex];
      newOrder = prev ? (prev.sort_order + next.sort_order) / 2 : next.sort_order - 1;
    }
    if (destStatus === item.status && newOrder === item.sort_order) return;
    onMove(activeId, destStatus, newOrder);
  }

  const active = activeId ? items.find((t) => t.id === activeId) : undefined;
  return (
    <DndContext sensors={sensors} onDragStart={(e) => setActiveId(String(e.active.id))} onDragCancel={() => setActiveId(null)} onDragEnd={handleDragEnd}>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {defs.map((def) => <Column key={def.key} def={def} items={columns[def.key] ?? []} card={card} footer={footer} limit={limit} />)}
      </div>
      <DragOverlay>{active ? card(active, true) : null}</DragOverlay>
    </DndContext>
  );
}

function Column<T extends KanbanItem>({ def, items, card, footer, limit = Infinity }: { def: StatusDef; items: T[] } & Pick<KanbanProps<T>, 'card' | 'footer' | 'limit'>) {
  const { setNodeRef, isOver } = useDroppable({ id: def.key, data: { status: def.key } });
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <div
      ref={setNodeRef}
      data-column={def.key}
      style={statusVars(def)}
      className={`flex min-h-40 min-w-[240px] flex-1 basis-0 flex-col gap-2 rounded-lg p-2 pt-3 transition-shadow
        bg-[color-mix(in_srgb,var(--st-bg)_70%,white)] dark:bg-[color-mix(in_srgb,var(--st)_11%,var(--card))]
        ${isOver ? 'ring-2 ring-[#4c9aff]' : ''}`}
    >
      <div className="flex items-center gap-1.5 px-1.5">
        <StatusIcon status={def} className="size-3.5" />
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--st-fg)] dark:text-[var(--st)]">
          {def.label}
        </span>
        <span className="rounded-full bg-white/60 px-1.5 text-xs font-semibold text-[var(--st-fg)] dark:bg-white/10 dark:text-[var(--st)]">{items.length}</span>
      </div>
      <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div className="flex flex-col gap-2">
          {shown.map((t) => <SortableCard key={t.id} id={t.id} status={t.status}>{card(t, false)}</SortableCard>)}
        </div>
      </SortableContext>
      {items.length > shown.length && <button type="button" onClick={() => setAll(true)} className="rounded-md px-1.5 py-1.5 text-left text-xs font-medium text-[var(--st-fg)] hover:bg-black/5 dark:text-[var(--st)] dark:hover:bg-white/10">+{items.length - shown.length} more</button>}
      {footer?.(def)}
    </div>
  );
}

function SortableCard({ id, status, children }: { id: string; status: string; children: ReactNode }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id, data: { status } });
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }} {...attributes} {...listeners}>{children}</div>;
}
