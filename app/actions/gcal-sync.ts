'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth';
import { getSyncMode, setSyncMode } from '@/lib/google/sync-mode';
import type { SyncMode } from '@/lib/google/sync-mode-math';
import { type ActionResult, run } from './_result';

/**
 * The Google Calendar sync switch. This is for the Settings screen only: no connector or chat tool wraps these
 * actions, so an assistant cannot turn syncing off, hide events or change this by itself.
 */
export type SyncChange = { mode: 'on' } | { mode: 'off' } | { mode: 'from_today'; hide_future: boolean; keep_from?: boolean };

export async function getSyncModeAction(): Promise<ActionResult<SyncMode>> {
  return run(async () => {
    await requireUser();
    return getSyncMode(true);
  });
}

export async function setSyncModeAction(change: SyncChange): Promise<ActionResult<SyncMode>> {
  return run(async () => {
    await requireUser();
    const cur = await getSyncMode(true);
    const next = await setSyncMode(change.mode === 'from_today' ? { mode: 'from_today', hide_future: change.hide_future === true, from: change.keep_from && cur.mode === 'from_today' ? cur.from ?? undefined : undefined } : { mode: change.mode });
    revalidatePath('/', 'layout');
    return next;
  });
}
