import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

/** One thing a task change did to a habit's day, with what was there before, so the assistant's undo can put it back. */
export type CheckinState = { value: number; note: string | null; source_task_id: string | null } | null;
export type HabitEffect =
  | { kind: 'link'; habit_id: string; date: string; task_id: string; /** was it linked before? */ was: boolean }
  | { kind: 'checkin'; habit_id: string; date: string; before: CheckinState; after: CheckinState };

type Log = { effects: HabitEffect[]; notes: string[] };
const store = new AsyncLocalStorage<Log>();

/** Run something and collect everything it did to habits along the way, however deep the change was made. */
export async function trackHabitEffects<T>(work: () => Promise<T>): Promise<Log & { result: T }> {
  const log: Log = { effects: [], notes: [] };
  const result = await store.run(log, work);
  return { ...log, result };
}
export const recordEffect = (e: HabitEffect): void => { store.getStore()?.effects.push(e); };
/** A short sentence for the person, added to the assistant's answer. */
export const noteEffect = (text: string): void => { store.getStore()?.notes.push(text); };
