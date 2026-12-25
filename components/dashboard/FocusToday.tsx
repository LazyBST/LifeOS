'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { checkinHabitAction, moveHabitOccurrenceAction, setHabitDayAction } from '@/app/actions/habits';
import { FocusLine, type FocusLineItem } from '@/components/habits/FocusLine';
import { addDays } from '@/lib/time';
import { ActionMenu, type MenuAction } from './ActionMenu';

export type FocusTodayItem = FocusLineItem & { missed: boolean; /** a part count so far */ value?: number };
type Mark = 'done' | 'missed' | 'skipped' | 'clear';
const QUIET = { quiet: true };

/** The dashboard's focus line: the same line and menu as the calendar's day view. */
export function FocusToday({ items: saved, today }: { items: FocusTodayItem[]; today: string }) {
  const router = useRouter();
  const [items, setItems] = useState(saved);
  useEffect(() => { setItems(saved); }, [saved]);
  const [menu, setMenu] = useState<{ item: FocusTodayItem; x: number; y: number } | null>(null);
  const show = (id: string, m: Mark) => setItems((l) => l.map((i) => (i.id === id ? { ...i, done: m === 'done', missed: m === 'missed', skipped: m === 'skipped' } : i)));

  // ticked or unticked in the calendar on this page
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ id: string; date: string; state: Mark }>).detail; if (d.date === today) show(d.id, d.state); };
    window.addEventListener('lifeos:habit-marked', h);
    return () => window.removeEventListener('lifeos:habit-marked', h);
  }, [today]);

  async function save(before: FocusTodayItem, m: Mark, work: () => Promise<{ ok: true } | { ok: false; error: string }>): Promise<boolean> {
    show(before.id, m);
    const r = await work().catch(() => ({ ok: false as const, error: 'No connection. Nothing was changed.' }));
    if (!r.ok) { setItems((l) => l.map((i) => (i.id === before.id ? before : i))); toast.error(r.error); return false; }
    window.dispatchEvent(new Event('lifeos:changed')); // the calendar on this page
    router.refresh(); // the habits card
    return true;
  }
  const mark = (item: FocusTodayItem, m: Mark) => save(item, m, () => setHabitDayAction(item.id, today, m, QUIET));
  const undo = (before: FocusTodayItem) => void (before.value ? save(before, 'clear', () => checkinHabitAction(before.id, { date: today, value: before.value }, QUIET)) : mark(before, before.missed ? 'missed' : 'clear'));
  function act(item: FocusTodayItem, a: MenuAction) {
    setMenu(null);
    if (a === 'tomorrow') void save(item, 'skipped', () => moveHabitOccurrenceAction(item.id, today, addDays(today, 1), undefined, undefined, QUIET)).then((ok) => ok && toast.success(`${item.title} moved to tomorrow. Today counts as skipped, so your streak is safe.`));
    else if (a !== 'toggle-task') void mark(item, a);
  }

  return (
    <>
      <FocusLine items={items} onTick={(i) => mark(i, 'done')} onUndo={undo} onMenu={(item, at) => setMenu({ item, ...at })} />
      {menu && <ActionMenu m={{ kind: 'habit', id: menu.item.id, title: menu.item.title, date: today, done: menu.item.done, missed: menu.item.missed, skipped: menu.item.skipped, href: `/habits#habit-${menu.item.id}`, x: menu.x, y: menu.y }} onClose={() => setMenu(null)} onAct={(a) => act(menu.item, a)} />}
    </>
  );
}
