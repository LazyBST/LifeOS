'use client';
// The live data behind the widgets of a page: one request for all of them, shared, so a change made in one shows in the
// others. It sits outside the editor, because the editor throws a widget away and draws it again whenever it moves.
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { completeTaskAction, createTaskAction, updateTaskAction } from '@/app/actions/tasks';
import { setHabitDayAction } from '@/app/actions/habits';
import type { AreaData, WHabit, WTask } from '@/lib/page/widget-data';

const QUIET = { quiet: true };
/** Sent when a widget changed something, for the parts of the app that load their own data (the board, the calendar). */
export const WIDGETS_CHANGED = 'lifeos:widgets-changed';
export type Snapshot = { data: AreaData | null; error: string | null; /** ticked here since the page was opened: they stay in view, struck through, and can be unticked */ ticked: ReadonlyMap<string, WTask>; /** added here: always shown, however long the list */ added: ReadonlySet<string> };
const EMPTY: Snapshot = { data: null, error: null, ticked: new Map(), added: new Set() };

export class LiveStore {
  private snaps = new Map<string, Snapshot>();
  private asked = new Map<string, number>();
  private subs = new Set<() => void>();
  private busy = 0;

  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  get = (area: string): Snapshot => this.snaps.get(area) ?? EMPTY;
  private set(area: string, patch: Partial<Snapshot>) { this.snaps.set(area, { ...this.get(area), ...patch }); this.subs.forEach((f) => f()); }

  /** Load an area the first time a widget needs it. */
  need(area: string) { if (area && !this.asked.has(area)) void this.load(area); }
  reload = () => { for (const area of this.asked.keys()) void this.load(area); };
  async load(area: string) {
    const mine = (this.asked.get(area) ?? 0) + 1;
    this.asked.set(area, mine);
    let result: Partial<Snapshot>;
    try {
      const r = await fetch(`/api/pages/area/${area}/widgets`, { cache: 'no-store' });
      const j = (await r.json().catch(() => null)) as { ok: true; data: AreaData } | { ok: false; error: string } | null;
      result = j?.ok ? { data: j.data, error: null } : { error: j?.error ?? 'Could not load.' };
    } catch { result = { error: 'No connection.' }; }
    // an answer that was overtaken by a newer request, or by a change still being saved, would show old data
    if (this.asked.get(area) === mine && !this.busy) this.set(area, result);
  }

  /** Runs one change: shown at once, then saved, then everything is read again. */
  private async change(save: () => Promise<{ ok: boolean; error?: string }>, undoOnScreen: () => void): Promise<boolean> {
    this.busy++;
    let ok = false, error = 'No connection. Nothing was changed.';
    try { const r = await save(); ok = r.ok; if (!r.ok && r.error) error = r.error; } catch { /* offline */ }
    this.busy--;
    if (!ok) { undoOnScreen(); toast.error(error); }
    if (!this.busy) this.reload();
    if (ok) { window.dispatchEvent(new Event('lifeos:changed')); window.dispatchEvent(new Event(WIDGETS_CHANGED)); }
    return ok;
  }
  private mark(area: string, t: WTask, done: boolean) { const m = new Map(this.get(area).ticked); if (done) m.set(t.id, t); else m.delete(t.id); this.set(area, { ticked: m }); }

  tick = async (area: string, t: WTask) => {
    if (this.get(area).ticked.has(t.id)) return;
    this.mark(area, t, true);
    const ok = await this.change(() => completeTaskAction(t.id, QUIET), () => this.mark(area, t, false));
    if (ok) toast.success(`Done: ${t.title}`, { duration: 8000, action: { label: 'Undo', onClick: () => void this.untick(area, t) } });
  };
  /** Back to the status it had, which also takes back a habit tick this task made. */
  untick = (area: string, t: WTask) => { this.mark(area, t, false); return this.change(() => updateTaskAction(t.id, { status: t.status }, QUIET), () => this.mark(area, t, true)); };
  add = (area: string, title: string, due_date: string | null) => this.change(async () => {
    const r = await createTaskAction({ title, area_id: area, due_date }, QUIET);
    if (r.ok) this.set(area, { added: new Set(this.get(area).added).add(r.data.id) });
    return r;
  }, () => undefined);

  habit = (area: string, h: WHabit, done: boolean) => {
    const show = (next: Partial<WHabit>) => { const d = this.get(area).data; if (d?.habits.ok) this.set(area, { data: { ...d, habits: { ok: true, data: d.habits.data.map((x) => (x.id === h.id ? { ...x, ...next } : x)) } } }); };
    show(done ? { mark: 'done', value: h.target } : { mark: 'none', value: 0 });
    const today = this.get(area).data?.today ?? '';
    return this.change(() => setHabitDayAction(h.id, today, done ? 'done' : 'clear', QUIET), () => show(h));
  };
}

const Ctx = createContext<LiveStore | null>(null);
export function LiveProvider({ children, store }: { children: React.ReactNode; store?: LiveStore }) {
  const live = useMemo(() => store ?? new LiveStore(), [store]);
  useEffect(() => {
    let last = Date.now();
    const again = () => { last = Date.now(); live.reload(); };
    // back from another tab or app: things may have moved on
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 5000) again(); };
    window.addEventListener('lifeos:board-changed', again);
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('lifeos:board-changed', again); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [live]);
  return <Ctx.Provider value={live}>{children}</Ctx.Provider>;
}

export function useLive(area: string): Snapshot & { live: LiveStore } {
  const live = useContext(Ctx);
  if (!live) throw new Error('A widget needs a LiveProvider.');
  const snap = useSyncExternalStore(live.subscribe, () => live.get(area), () => EMPTY);
  useEffect(() => { live.need(area); }, [live, area]);
  return { ...snap, live };
}
