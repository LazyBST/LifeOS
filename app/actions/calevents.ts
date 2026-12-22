'use server';

import { revalidatePath } from 'next/cache';
/** Pass { quiet: true } when the caller already shows the change itself (the calendar does). */
export type SaveOptions = { quiet?: boolean };
const refresh = (opts?: SaveOptions) => { if (!opts?.quiet) revalidatePath('/'); };

import { requireUser } from '@/lib/auth';
import { createPrimaryEvent, deletePrimaryEvent, undoEdit, updatePrimaryEvent, type EditResult } from '@/lib/google/events';
import { pollCalendar } from '@/lib/google/sync';
import { type EventInput } from '@/lib/google/events-math';
import { type ActionResult, run } from './_result';

export async function createEventAction(input: EventInput, opts?: SaveOptions): Promise<ActionResult<EditResult>> {
  return run(async () => { await requireUser(); const r = await createPrimaryEvent(input); refresh(opts); return r; });
}
export async function updateEventAction(id: string, input: EventInput, opts?: SaveOptions): Promise<ActionResult<EditResult>> {
  return run(async () => { await requireUser(); const r = await updatePrimaryEvent(id, input); refresh(opts); return r; });
}
export async function deleteEventAction(id: string, opts?: SaveOptions): Promise<ActionResult<EditResult>> {
  return run(async () => { await requireUser(); const r = await deletePrimaryEvent(id); refresh(opts); return r; });
}
export async function undoEventEditAction(logId: number, opts?: SaveOptions): Promise<ActionResult<string>> {
  return run(async () => { await requireUser(); const m = await undoEdit(logId); refresh(opts); return m; });
}
/** "Sync now": pull the latest from Google instead of waiting for the next poll. */
export async function syncCalendarNowAction(): Promise<ActionResult<{ changed: number }>> {
  return run(async () => { await requireUser(); const r = await pollCalendar(); revalidatePath('/'); return r; });
}
