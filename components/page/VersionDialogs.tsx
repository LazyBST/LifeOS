'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { pageLines, type PageBlock } from '@/lib/page/doc';
import type { Remote } from '@/lib/page/saver';
import { formatDate, istParts } from '@/lib/time';
import { pageRequest } from './PageView';

const stamp = (iso: string) => { const p = istParts(new Date(iso)); return `${formatDate(p.date)}, ${p.time}`; };

/** A page as plain lines; the ones the other version does not have are marked. */
function Lines({ blocks, other, label }: { blocks: PageBlock[]; other?: PageBlock[]; label: string }) {
  const there = other && new Set(pageLines(other).map((l) => l.trim())), lines = pageLines(blocks);
  return (
    <div role="group" aria-label={label} tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border px-3 py-2 text-sm">
      {lines.length ? lines.map((l, i) => <div key={i} className={there && !there.has(l.trim()) ? '-mx-1 rounded bg-accent px-1' : ''}>{l}</div>) : <span className="text-muted-foreground">An empty page</span>}
    </div>
  );
}

/** The page was changed elsewhere while there were changes here. It cannot be waved away: one version has to be chosen. */
export function ClashDialog({ mine, theirs, onMine, onTheirs }: { mine: () => PageBlock[]; theirs: Remote; onMine: () => void; onTheirs: () => void }) {
  const [here] = useState(mine);
  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>This page was changed somewhere else</DialogTitle><DialogDescription>Choose the version to keep. The other one goes into “Earlier versions”, so nothing is lost. Lines that differ are marked.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-2"><p className="text-sm font-medium">On this screen</p><Lines blocks={here} other={theirs.content} label="On this screen" /><Button className="w-full" onClick={onMine}>Keep this one</Button></div>
          <div className="min-w-0 space-y-2"><p className="text-sm font-medium">Saved elsewhere, {stamp(theirs.updated_at)}</p><Lines blocks={theirs.content} other={here} label="Saved elsewhere" /><Button variant="outline" className="w-full" onClick={onTheirs}>Keep that one</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Version = { id: number; reason: 'edit' | 'reset' | 'restore' | 'conflict' | 'outside'; saved_at: string };
const REASON: Record<Version['reason'], string> = { edit: 'While editing', reset: 'Before a reset', restore: 'Before a restore', conflict: 'Not chosen when two versions differed', outside: 'Before notes from elsewhere came in' };
export function HistoryDialog({ path, onClose, onRestore }: { path: string; onClose: () => void; onRestore: (b: PageBlock[]) => void }) {
  const [list, setList] = useState<Version[] | null>(null), [error, setError] = useState<string | null>(null), [look, setLook] = useState<{ v: Version; blocks: PageBlock[] } | null>(null);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Could not load.');
  useEffect(() => { pageRequest<Version[]>(`${path}/versions`).then(setList, fail); }, [path]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{look ? stamp(look.v.saved_at) : 'Earlier versions'}</DialogTitle><DialogDescription>{look ? REASON[look.v.reason] : 'The last 50 are kept. Restoring one keeps the page as it is now in this list.'}</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {look ? (
          <>
            <Lines blocks={look.blocks} label="This version" />
            <DialogFooter><Button variant="outline" onClick={() => setLook(null)}>Back</Button><Button onClick={() => onRestore(look.blocks)}>Restore this version</Button></DialogFooter>
          </>
        ) : list ? (
          <ul className="max-h-80 overflow-auto">
            {!list.length && <li className="text-sm text-muted-foreground">None yet. The first one is kept when you start editing.</li>}
            {list.map((v) => <li key={v.id}><button type="button" onClick={() => { setError(null); pageRequest<PageBlock[]>(`${path}/versions?v=${v.id}`).then((blocks) => setLook({ v, blocks }), fail); }} className="flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-muted"><span>{stamp(v.saved_at)}</span><span className="text-xs text-muted-foreground">{REASON[v.reason]}</span></button></li>)}
          </ul>
        ) : !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      </DialogContent>
    </Dialog>
  );
}
