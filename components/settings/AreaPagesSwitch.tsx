'use client';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { setAreaPagesAction } from '@/app/actions/settings';

export function AreaPagesSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial), [pending, start] = useTransition();
  const change = (next: boolean) => { setOn(next); start(async () => { const r = await setAreaPagesAction(next); if (r.ok) toast.success(next ? 'New area pages are on.' : 'The old area pages are back. Your notes are kept.'); else { setOn(!next); toast.error(r.error); } }); };
  return (
    <label className="flex items-start justify-between gap-4 text-sm">
      <span><span className="font-medium">New area pages</span><span className="block text-xs text-muted-foreground">Write anywhere on an area’s page, with your tasks, goals and habits between the text. Switching this off brings the old pages back and keeps everything you wrote.</span></span>
      <Switch checked={on} disabled={pending} onCheckedChange={change} aria-label="New area pages" />
    </label>
  );
}
