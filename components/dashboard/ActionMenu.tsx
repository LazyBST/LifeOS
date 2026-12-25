'use client';
import { useEffect } from 'react';
import Link from 'next/link';

/** What a tap on a habit or task opens a menu for. */
export type MenuTarget = { kind: 'habit' | 'task'; id: string; title: string; date: string; done: boolean; missed: boolean; skipped?: boolean; href: string; x: number; y: number; /** a timed task's start (ISO), for "move to tomorrow" */ start?: string };
export type MenuAction = 'done' | 'missed' | 'skipped' | 'clear' | 'toggle-task' | 'tomorrow';

/** Small action menu at the tap point: tick, mark missed, undo, open. Closes on any outside tap or Escape. */
export function ActionMenu({ m, onClose, onAct }: { m: MenuTarget; onClose: () => void; onAct: (a: MenuAction) => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const W = 200, left = Math.max(8, Math.min(m.x - W / 2, (typeof window === 'undefined' ? 400 : window.innerWidth) - W - 8));
  const top = Math.max(8, Math.min(m.y + 8, (typeof window === 'undefined' ? 600 : window.innerHeight) - 190));
  const item = 'flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted';
  return (
    <>
      <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div role="menu" className="fixed z-50 rounded-xl border bg-card p-1 shadow-xl" style={{ left, top, width: W }}>
        <div className="truncate px-3 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{m.title}</div>
        {m.kind === 'habit' ? (
          <>
            {m.done ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Undo done</button> : <button role="menuitem" className={item} onClick={() => onAct('done')}>✓ Mark done</button>}
            {m.missed ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Undo missed</button> : !m.done && <button role="menuitem" className={item} onClick={() => onAct('missed')}>✕ Mark missed</button>}
            {m.skipped ? <button role="menuitem" className={item} onClick={() => onAct('clear')}>↺ Bring this day back</button> : !m.done && <button role="menuitem" className={item} onClick={() => onAct('skipped')} title="Takes it off this day without breaking the streak">– Skip this day</button>}
            {!m.done && <button role="menuitem" className={item} onClick={() => onAct('tomorrow')} title="Today is skipped and tomorrow gets it instead">→ Move to tomorrow</button>}
          </>
        ) : (
          <>
            <button role="menuitem" className={item} onClick={() => onAct('toggle-task')}>{m.done ? '↺ Reopen' : '✓ Mark done'}</button>
            {m.start && <button role="menuitem" className={item} onClick={() => onAct('tomorrow')}>→ Move to tomorrow</button>}
          </>
        )}
        <Link role="menuitem" href={m.href} className={item} onClick={onClose}>↗ Open {m.kind}</Link>
      </div>
    </>
  );
}
