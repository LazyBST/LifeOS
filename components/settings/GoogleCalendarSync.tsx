'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { setSyncModeAction, type SyncChange } from '@/app/actions/gcal-sync';
import { describeSyncMode, type SyncMode } from '@/lib/google/sync-mode-math';

/** Turn Google Calendar sync off by hand: from today onward, or entirely. Past events are never touched or deleted. */
export function GoogleCalendarSync({ initial, today }: { initial: SyncMode; today: string }) {
  const router = useRouter();
  const [mode, setMode] = useState(initial);
  const [step, setStep] = useState<null | 'from_today' | 'off'>(null);
  const [hide, setHide] = useState(false);
  const [pending, start] = useTransition();

  const apply = (change: SyncChange, done: string) =>
    start(async () => {
      const r = await setSyncModeAction(change);
      if (!r.ok) { toast.error(r.error || 'Could not change the sync setting'); return; }
      setMode(r.data);
      setStep(null);
      toast.success(done);
      router.refresh();
    });

  return (
    <div id="gcal-sync" className="mt-3 rounded-lg border px-3 py-2 text-sm">
      <div className="font-medium">Calendar sync</div>
      <p className="text-xs text-muted-foreground" data-testid="sync-state">{describeSyncMode(mode)}</p>

      {mode.mode === 'on' && step === null && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { setHide(false); setStep('from_today'); }}>Stop syncing from today onward…</Button>
          <Button variant="outline" size="sm" onClick={() => setStep('off')}>Stop syncing entirely…</Button>
        </div>
      )}

      {step === 'from_today' && (
        <div className="mt-2 space-y-2 rounded-md bg-muted/50 p-2 text-xs" role="group" aria-label="Stop syncing from today onward">
          <p>From <b>{today}</b> onward nothing is read from or sent to Google Calendar. Days before today are not touched. Nothing is deleted.</p>
          <p className="font-medium">Events already imported for today and later:</p>
          <label className="flex items-start gap-2"><input type="radio" name="gcal-hide" checked={!hide} onChange={() => setHide(false)} /><span>Keep them in LifeOS</span></label>
          <label className="flex items-start gap-2"><input type="radio" name="gcal-hide" checked={hide} onChange={() => setHide(true)} /><span>Hide them in LifeOS (they stay saved, and come back if you turn sync on again)</span></label>
          <div className="flex gap-2">
            <Button size="sm" disabled={pending} onClick={() => apply({ mode: 'from_today', hide_future: hide }, 'Sync stopped from today onward.')}>Stop syncing from today</Button>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setStep(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {step === 'off' && (
        <div className="mt-2 space-y-2 rounded-md bg-muted/50 p-2 text-xs" role="group" aria-label="Stop syncing entirely">
          <p>Nothing will be read from or sent to Google Calendar at all. Everything already in LifeOS stays exactly as it is, and nothing is deleted.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={pending} onClick={() => apply({ mode: 'off' }, 'Sync is off.')}>Stop syncing entirely</Button>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setStep(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {mode.mode !== 'on' && (
        <div className="mt-2 flex flex-wrap gap-2">
          {mode.mode === 'from_today' && (
            <Button variant="outline" size="sm" disabled={pending} onClick={() => apply({ mode: 'from_today', hide_future: !mode.hide_future, keep_from: true }, mode.hide_future ? 'Imported events are visible again.' : 'Imported events are hidden.')}>
              {mode.hide_future ? 'Show the imported events again' : 'Hide the imported events'}
            </Button>
          )}
          <Button size="sm" disabled={pending} onClick={() => apply({ mode: 'on' }, 'Sync is back on. Changes from Google will be read again.')}>Turn sync back on</Button>
        </div>
      )}
    </div>
  );
}

export default GoogleCalendarSync;
