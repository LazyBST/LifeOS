'use client';
// One page: its title, the editor, and everything around saving it. The editor itself is loaded in the browser only, and only
// when a page like this is opened.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { resetPage, scopeOf, type PageBlock, type PageOwner } from '@/lib/page/doc';
import { PageSaver, draftStore, draftVerdict, findDrafts, type Remote, type SaveStatus, type Send } from '@/lib/page/saver';
import { LiveProvider, WIDGETS_CHANGED } from './live';
import { CardsContext, type PageCards } from './widgets/cards';
import { ClashDialog, HistoryDialog } from './VersionDialogs';
import type { EditorHandle } from './PageEditor';

const PageEditor = dynamic(() => import('./PageEditor'), { ssr: false, loading: () => <PageSkeleton /> });

export function PageSkeleton() {
  return <div role="status" aria-label="Opening the page" className="space-y-4 md:px-[54px]">{['h-16 w-full', 'h-5 w-3/5', 'h-24 w-full', 'h-5 w-4/5', 'h-32 w-full'].map((c) => <div key={c} className={`animate-pulse rounded-xl bg-muted/70 ${c}`} />)}</div>;
}

export async function pageRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/pages/${path}`, { cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json' } }); } catch { throw new Error('No connection.'); }
  const j = (await r.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string } | null;
  if (!j?.ok) throw new Error(j?.error ?? 'Could not reach LifeOS.');
  return j.data as T;
}

const LABEL: Record<SaveStatus, string> = { saved: 'Saved', unsaved: 'Saving…', saving: 'Saving…', failed: 'Not saved', clash: 'Not saved' };
type Opened = { server: Remote; content: PageBlock[]; /** text found on this device that the server does not have */ draft: 'use' | 'ask' | null; draftKey?: string };

type PageViewProps = {
  type: PageOwner; id: string;
  /** an area shows its name; the others bring a header of their own, drawn by the server */
  title?: string; color?: string; header?: ReactNode; /** where this sits: area, goal, project */ trail?: ReactNode;
  /** cards drawn by the server, shown inside their widgets */ cards?: PageCards;
  /** part of a larger screen (the journal) */ embedded?: boolean;
  /** after the words were stored */ onSaved?: () => void;
};
const NO_CARDS: PageCards = {};

export function PageView({ type, id, title, color, header, trail, cards = NO_CARDS, embedded, onSaved }: PageViewProps) {
  const router = useRouter();
  const path = `${type}/${id}`, page = `${type}:${id}`;
  const [opened, setOpened] = useState<Opened | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('saved'), [clash, setClash] = useState<Remote | null>(null), [why, setWhy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'reset' | 'history'>(null);
  const editor = useRef<EditorHandle | null>(null), saver = useRef<PageSaver | null>(null);

  const open = useCallback(async () => {
    setProblem(null);
    try {
      const server = await pageRequest<Remote>(path);
      for (const { key, draft } of findDrafts(localStorage, page)) {
        const verdict = draftVerdict(draft, server);
        if (verdict === 'drop') { localStorage.removeItem(key); continue; }
        // left where it is until the server has it, or the other version was chosen
        setOpened({ server, content: draft.content, draft: verdict, draftKey: key });
        return;
      }
      setOpened({ server, content: server.content, draft: null });
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not open the page.'); }
  }, [path, page]);
  useEffect(() => { void open(); }, [open]);

  // the editor is on screen: from here on changes are watched and saved
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    if (!opened || !ready) return;
    const send: Send = async ({ revision, content, reason, closing }) => {
      const body = JSON.stringify({ revision, content, reason });
      // browsers let a closing page finish a request only up to 64 KB; beyond that the copy on this device is what counts
      const r = await pageRequest<{ saved: boolean; page: Remote; behind?: true }>(path, { method: 'PUT', body, keepalive: closing && new Blob([body]).size < 60_000 });
      if (r.behind) behind = true; // Claude wrote a note meanwhile: taken in as soon as the cursor is out of the text
      if (r.saved && !closing) saved.current?.();
      return r;
    };
    let behind = false;
    const mine = draftStore(localStorage, page, crypto.randomUUID());
    const drafts = { write: mine.write, clear: () => { mine.clear(); if (opened.draftKey) localStorage.removeItem(opened.draftKey); } };
    const s = new PageSaver({ revision: opened.server.revision, read: () => editor.current!.read(), send, drafts, onStatus: (st, c) => { setStatus(st); setClash(c); setWhy(s.error); } });
    saver.current = s;
    if (opened.draft === 'use') { s.changed(); void s.flush(); toast.success('Your unsaved text is back.'); }
    if (opened.draft === 'ask') { s.changed(); s.found(opened.server); }

    const look = async () => { // back on this page: show what was changed elsewhere, unless there is something unsaved here
      if (s.pending || s.status !== 'saved') return;
      const now = await pageRequest<Remote>(path).catch(() => null);
      if (!now || now.revision <= s.revision || s.pending || s.status !== 'saved') return;
      editor.current?.show(now.content); s.adopt(now);
    };
    const onLeave = (e: FocusEvent) => { if (behind && !(e.relatedTarget as Element | null)?.closest?.('.life-page')) { behind = false; void look(); } };
    document.addEventListener('focusout', onLeave);
    const onVisible = () => { if (document.visibilityState === 'hidden') void s.flush(true); else void look(); };
    const onHide = () => void s.flush(true), onOnline = () => void s.flush();
    document.addEventListener('visibilitychange', onVisible); window.addEventListener('pagehide', onHide); window.addEventListener('online', onOnline); window.addEventListener('focus', look);
    return () => {
      document.removeEventListener('focusout', onLeave); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pagehide', onHide); window.removeEventListener('online', onOnline); window.removeEventListener('focus', look);
      s.stop(); saver.current = null;
    };
  }, [opened, ready, path, page]);
  const saved = useRef(onSaved);
  useEffect(() => { saved.current = onSaved; }, [onSaved]);
  // the header and the server's cards follow what a widget changed: progress, subtask counts, linked habits
  const follows = !!header;
  useEffect(() => {
    if (!follows) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const again = () => { clearTimeout(t); t = setTimeout(() => router.refresh(), 500); };
    window.addEventListener(WIDGETS_CHANGED, again); window.addEventListener('lifeos:board-changed', again);
    return () => { clearTimeout(t); window.removeEventListener(WIDGETS_CHANGED, again); window.removeEventListener('lifeos:board-changed', again); };
  }, [follows, router]);
  const onChange = useCallback(() => saver.current?.changed(), []);

  /** Puts another version of the page on screen and saves it; the page as it was goes into the history. */
  function swap(blocks: PageBlock[], reason: 'reset' | 'restore', said: string) {
    const before = editor.current!.read();
    const put = (b: PageBlock[], r: 'reset' | 'restore') => { editor.current?.show(b); saver.current?.changed(r); void saver.current?.flush(); };
    put(blocks, reason);
    toast.success(said, { duration: 12_000, action: { label: 'Undo', onClick: () => put(before, 'restore') } });
  }
  async function keepTheirs() {
    const s = saver.current, theirs = s?.clash;
    if (!s || !theirs) return;
    try { await pageRequest(`${path}/versions`, { method: 'POST', body: JSON.stringify({ revision: theirs.revision, content: editor.current!.read() }) }); }
    catch (e) { toast.error(`Nothing was changed. ${e instanceof Error ? e.message : ''}`); return; }
    editor.current!.show(theirs.content); s.tookTheirs();
  }

  const controls = (
    <div className="flex shrink-0 items-center gap-3">
      <span role="status" aria-label="Saving" title={status === 'failed' ? `${why ?? ''} Your text is kept on this device and will be sent again.`.trim() : undefined} className={`shrink-0 text-xs ${status === 'failed' || status === 'clash' ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>{opened ? LABEL[status] : ''}</span>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="Page options" disabled={!ready} className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><MoreHorizontal className="size-4" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onClick={() => setDialog('history')}>Earlier versions</DropdownMenuItem>
          {type !== 'journal' && <DropdownMenuItem onClick={() => setDialog('reset')}>Reset to default layout</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  return (
    <LiveProvider>
      <CardsContext.Provider value={cards}>
      <div {...(embedded ? {} : { 'data-full-page': true })} className={embedded ? 'w-full' : `w-full px-4 pb-10 md:px-6 xl:px-12 ${header ? 'pt-3 md:pt-6' : 'pt-6 md:pt-14'}`}>
        {header || embedded ? (
          <div className="mb-5 space-y-2 md:px-[54px]">
            <div className="flex items-center justify-between gap-3"><div className="min-w-0 flex-1">{trail}</div>{controls}</div>
            {header}
          </div>
        ) : (
          <header className="mb-5 flex items-center gap-3 md:px-[54px]">
            <span className="size-3 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
            <h1 className="min-w-0 flex-1 truncate text-2xl md:text-3xl">{title}</h1>
            {controls}
          </header>
        )}

        {problem && !opened ? (
          <div role="alert" className="rounded-xl border px-4 py-6 text-sm md:mx-[54px]"><p>Could not open this page. {problem}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => void open()}>Try again</Button></div>
        ) : opened ? <PageEditor scope={scopeOf(type, id)} embedded={embedded} initial={opened.content} onChange={onChange} onReady={onReady} handle={editor} /> : <PageSkeleton />}
      </div>

      <Dialog open={dialog === 'reset'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Reset to the default layout?</DialogTitle><DialogDescription>The widgets go back to their starting order and settings. Everything you wrote stays. No task, habit, goal or project is changed.</DialogDescription></DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            <Button onClick={() => { setDialog(null); swap(resetPage(editor.current!.read(), id, type), 'reset', type === 'area' ? 'Back to the default layout. Your text is below.' : 'Back to the default layout. Your text is at the top.'); }}>Reset layout</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialog === 'history' && <HistoryDialog path={path} onClose={() => setDialog(null)} onRestore={(b) => { setDialog(null); swap(b, 'restore', 'Restored. The page as it was is in “Earlier versions”.'); }} />}
      {clash && <ClashDialog mine={() => editor.current!.read()} theirs={clash} onMine={() => void saver.current?.keepMine()} onTheirs={() => void keepTheirs()} />}
      </CardsContext.Provider>
    </LiveProvider>
  );
}
