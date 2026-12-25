'use client';
// Today's focus habits on one slim line: one habit at a time, swipe for the next. It is an ordinary sideways scroller that
// snaps, so the browser does the swiping and nothing sits between a finger and the tick. No reordering here (that is on the
// Habits page): press-and-hold to drag is what used to swallow taps.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';

export type FocusLineItem = { id: string; title: string; emoji: string | null; streak: number; done: boolean; skipped: boolean; /** its last scheduled day, when that was missed */ missedOn: string | null };
/** how long a ticked habit stays, with its Undo */
export const UNDO_MS = 3000;
const SLIDE_MS = 380;

export function FocusLine<T extends FocusLineItem>({ items, onTick, onUndo, onMenu }: {
  /** in the saved order; the done and skipped ones are left out here */ items: T[];
  /** marks it done; false when that could not be saved */ onTick: (item: T) => Promise<boolean>;
  /** gets the habit as it was before the tick */ onUndo: (before: T) => void;
  onMenu: (item: T, at: { x: number; y: number }) => void;
}) {
  // just ticked: still on the line, as it was before, until its Undo time is over
  const [leaving, setLeaving] = useState<ReadonlyMap<string, T>>(new Map());
  const shown = items.filter((i) => leaving.has(i.id) || (!i.done && !i.skipped));
  const ids = shown.map((i) => i.id), key = ids.join('|');
  const [current, setCurrent] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null), at = useRef(0), timers = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  const live = useRef({ ids, current }); live.current = { ids, current };

  const slideTo = useCallback((index: number, smooth = true) => {
    const el = box.current;
    if (!el) return;
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo?.({ left: index * el.clientWidth, behavior: smooth && !calm ? 'smooth' : 'instant' });
    at.current = index; setCurrent(live.current.ids[index] ?? null);
  }, []);
  const go = (by: number) => { const n = Math.min(ids.length - 1, Math.max(0, at.current + by)); if (n !== at.current) slideTo(n); };

  const step = useRef(go); step.current = go;
  // a trackpad: one sideways gesture is one habit, however wide the line is and however long the fingers' momentum runs on.
  // An up-and-down scroll is left to the page.
  const empty = !shown.length;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let sum = 0, moved = false, quiet: ReturnType<typeof setTimeout> | undefined;
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      clearTimeout(quiet); quiet = setTimeout(() => { sum = 0; moved = false; }, 160);
      sum += e.deltaX;
      if (!moved && Math.abs(sum) > 30) { moved = true; step.current(Math.sign(sum)); }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { clearTimeout(quiet); el.removeEventListener('wheel', wheel); };
  }, [empty]);

  // the list changed under the line: stay on the habit in view, or on the one that took its place
  useLayoutEffect(() => {
    const i = live.current.ids.indexOf(live.current.current ?? '');
    slideTo(i >= 0 ? i : Math.min(at.current, Math.max(0, live.current.ids.length - 1)), false);
  }, [key, slideTo]);
  useEffect(() => { const all = timers.current; return () => { for (const t of all.values()) t.forEach(clearTimeout); }; }, []);

  function onScroll() {
    const el = box.current;
    if (!el?.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== at.current && ids[i]) { at.current = i; setCurrent(ids[i]); }
  }

  const leave = (id: string) => { timers.current.get(id)?.forEach(clearTimeout); timers.current.delete(id); setLeaving((m) => { const n = new Map(m); n.delete(id); return n; }); };
  async function tick(item: T) {
    if (leaving.has(item.id)) return;
    setLeaving((m) => new Map(m).set(item.id, item));
    timers.current.set(item.id, [
      // slide on first, then take it off the line; if you swiped away meanwhile it just goes
      setTimeout(() => {
        const { ids: now, current: here } = live.current, i = now.indexOf(item.id);
        if (here === item.id && now.length > 1) slideTo(i + 1 < now.length ? i + 1 : 0);
      }, UNDO_MS),
      setTimeout(() => leave(item.id), UNDO_MS + SLIDE_MS),
    ]);
    if (!(await onTick(item))) leave(item.id);
  }

  if (!shown.length) return null;
  const arrow = 'pointer-events-auto flex h-7 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30';
  const place = Math.max(0, ids.indexOf(current ?? ''));
  return (
    <section aria-label="Focus habits" className="group/line relative w-full min-w-0 shrink-0 rounded-lg bg-card">
      <div
        ref={box} onScroll={onScroll} tabIndex={0} role="group" aria-roledescription="carousel" aria-label="One habit at a time. Use the arrow keys for the others."
        onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(e.key === 'ArrowRight' ? 1 : -1); } }}
        className="flex h-11 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-lg outline-none [scrollbar-width:none] focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-scrollbar]:hidden"
      >
        {shown.map((item) => {
          const before = leaving.get(item.id), done = !!before, off = item.id !== ids[place];
          return (
            <div key={item.id} data-focus-habit={item.id} aria-hidden={off || undefined} className="flex h-11 w-full shrink-0 snap-start snap-always items-center">
              <button type="button" role="checkbox" aria-checked={done} aria-label={`${item.title}: ${done ? 'done' : 'mark as done'}`} tabIndex={off ? -1 : 0} onClick={() => (before ? undefined : void tick(item))} className="group/tick flex size-11 shrink-0 items-center justify-center">
                <span className={`flex size-[22px] items-center justify-center rounded-full border-2 transition-colors ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-muted-foreground/60 text-transparent group-hover/tick:border-emerald-600'}`}><Check className="size-3.5" strokeWidth={3} /></span>
              </button>
              <button type="button" tabIndex={off ? -1 : 0} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(item, { x: e.clientX || r.left + 100, y: e.clientY || r.bottom }); }} className={`h-11 min-w-0 flex-1 truncate text-left text-sm font-medium ${done ? 'text-muted-foreground line-through' : ''}`}>{item.emoji ? `${item.emoji} ` : ''}{item.title}</button>
              {before
                ? <button type="button" tabIndex={off ? -1 : 0} onClick={() => { leave(item.id); onUndo(before); }} className="flex h-11 shrink-0 items-center px-3 text-sm font-semibold text-primary">Undo</button>
                : <>
                    {item.missedOn && <span role="img" aria-label="Missed last time" title="Missed last time" className="mx-1.5 size-2 shrink-0 rounded-full bg-orange-500" />}
                    <span className="shrink-0 pr-3 pl-1 text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400" aria-label={`Streak ${item.streak}`}>🔥{item.streak}</span>
                  </>}
              {shown.length > 1 && <span aria-hidden className="hidden w-14 shrink-0 [@media(hover:hover)]:block" />}
            </div>
          );
        })}
      </div>
      {shown.length > 1 && (
        <div className="pointer-events-none absolute inset-y-0 right-1 hidden items-center opacity-0 transition-opacity group-focus-within/line:opacity-100 group-hover/line:opacity-100 [@media(hover:hover)]:flex">
          <button type="button" aria-label="Previous focus habit" disabled={place === 0} onClick={() => go(-1)} className={arrow}><ChevronLeft className="size-4" /></button>
          <button type="button" aria-label="Next focus habit" disabled={place === ids.length - 1} onClick={() => go(1)} className={arrow}><ChevronRight className="size-4" /></button>
        </div>
      )}
    </section>
  );
}
