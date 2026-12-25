'use client';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { setAreaPagesAction, setEntityPagesAction } from '@/app/actions/settings';

const KINDS = {
  area: { save: setAreaPagesAction, label: 'New area pages', about: 'Write anywhere on an area’s page, with your tasks, goals and habits between the text. Switching this off brings the old pages back and keeps everything you wrote.', on: 'New area pages are on.', off: 'The old area pages are back. Your notes are kept.' },
  entity: { save: setEntityPagesAction, label: 'New goal, project, task and journal pages', about: 'The same kind of page for goals, projects, tasks and journal days. What you type is also kept in their notes, so Claude can read it, and what Claude writes shows up on the page. Switching this off brings the old pages back.', on: 'New goal, project, task and journal pages are on.', off: 'The old pages are back. Your notes are kept.' },
};

export function PagesSwitch({ kind, initial }: { kind: keyof typeof KINDS; initial: boolean }) {
  const k = KINDS[kind], [on, setOn] = useState(initial), [pending, start] = useTransition();
  const change = (next: boolean) => { setOn(next); start(async () => { const r = await k.save(next); if (r.ok) toast.success(next ? k.on : k.off); else { setOn(!next); toast.error(r.error); } }); };
  return (
    <label className="flex items-start justify-between gap-4 text-sm">
      <span><span className="font-medium">{k.label}</span><span className="block text-xs text-muted-foreground">{k.about}</span></span>
      <Switch checked={on} disabled={pending} onCheckedChange={change} aria-label={k.label} />
    </label>
  );
}
