// Saving a page from the browser. Knows nothing about the editor or React: it is told "something changed" and how to read the
// page, and takes care of the rest: wait for a pause in typing, keep unsaved text on this device, send it, retry when that
// fails, and stop to ask when the page changed somewhere else.
import { samePage, type PageBlock } from './doc';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'failed' | 'clash';
export type Remote = { revision: number; content: PageBlock[]; updated_at: string };
export type Draft = { revision: number; content: PageBlock[]; at: number };
export type SendReason = 'edit' | 'reset' | 'restore' | 'conflict';
/** Sends a page. `closing` means the browser tab may be gone before the answer comes. Throws when it could not be delivered. */
export type Send = (o: { revision: number; content: PageBlock[]; reason: SendReason; closing: boolean }) => Promise<{ saved: boolean; page: Remote }>;
export type DraftStore = { write: (d: Draft) => void; clear: () => void };

export const SAVE_AFTER = 1000, DRAFT_AFTER = 300, SAVE_AT_LEAST_EVERY = 10_000;
const RETRY = [2000, 5000, 15_000, 30_000];

export class PageSaver {
  status: SaveStatus = 'saved';
  /** the other version, while the owner is choosing */
  clash: Remote | null = null;
  /** why the last save failed, in words */
  error: string | null = null;
  private dirty = false;
  private reason: SendReason = 'edit';
  private inFlight = false;
  private tries = 0;
  private firstChange = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(private o: { revision: number; read: () => PageBlock[]; send: Send; drafts: DraftStore; onStatus: (s: SaveStatus, clash: Remote | null) => void }) {}

  get revision() { return this.o.revision; }
  /** is there anything the server does not have yet? */
  get pending() { return this.dirty || this.inFlight; }

  private say(s: SaveStatus) { if (s !== this.status || s === 'clash') { this.status = s; if (!this.stopped) this.o.onStatus(s, this.clash); } }
  private clear() { if (this.saveTimer) clearTimeout(this.saveTimer); if (this.draftTimer) clearTimeout(this.draftTimer); this.saveTimer = this.draftTimer = null; }
  private keepDraft() { if (this.draftTimer) clearTimeout(this.draftTimer); this.draftTimer = null; this.o.drafts.write({ revision: this.o.revision, content: this.o.read(), at: Date.now() }); }

  /** Call on every edit; cheap, so it can run on every key press. */
  changed(reason: SendReason = 'edit') {
    if (!this.dirty) this.firstChange = Date.now();
    this.dirty = true;
    if (reason !== 'edit') this.reason = reason;
    if (!this.draftTimer) this.draftTimer = setTimeout(() => this.keepDraft(), DRAFT_AFTER);
    if (this.status === 'clash') return; // kept on this device until a version is chosen
    if (this.status !== 'failed') this.say('unsaved');
    // a pause in typing, but someone who never pauses is saved every ten seconds too
    this.later(Math.min(SAVE_AFTER, Math.max(0, this.firstChange + SAVE_AT_LEAST_EVERY - Date.now())));
  }
  private later(ms: number) { if (this.saveTimer) clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => void this.flush(), ms); }

  /** Save now, if there is anything to save. */
  async flush(closing = false): Promise<void> {
    if (!this.dirty) return;
    if (closing) this.keepDraft(); // whatever happens to the request, the text is on this device
    if (this.status === 'clash') return;
    if (this.inFlight) return; // the answer picks up what was typed meanwhile
    this.clear();
    const content = this.o.read(), reason = this.reason;
    this.dirty = false; this.reason = 'edit'; this.inFlight = true;
    if (!closing) this.o.drafts.write({ revision: this.o.revision, content, at: Date.now() });
    this.say('saving');
    try {
      const r = await this.o.send({ revision: this.o.revision, content, reason, closing });
      this.inFlight = false; this.tries = 0;
      // not saved, yet the page over there is exactly ours: an earlier attempt arrived and only its answer got lost
      if (r.saved || samePage(r.page.content, content)) {
        this.o.revision = r.page.revision; this.error = null;
        if (this.dirty) { this.keepDraft(); this.say('unsaved'); this.later(SAVE_AFTER); } else { this.o.drafts.clear(); this.say('saved'); }
        return;
      }
      this.dirty = true;
      this.found(r.page);
    } catch (e) {
      this.error = e instanceof Error ? e.message : null;
      this.inFlight = false; this.dirty = true;
      if (reason !== 'edit') this.reason = reason;
      this.keepDraft();
      this.say('failed');
      this.later(RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    }
  }

  /** The page changed somewhere else while there are changes here: nothing is sent until the owner chooses. */
  found(page: Remote) { this.clear(); this.keepDraft(); this.clash = page; this.say('clash'); }

  /** Keep what is on this screen. The other version goes into the history (the server does that for 'conflict'). */
  async keepMine(): Promise<void> {
    if (!this.clash) return;
    this.o.revision = this.clash.revision; this.clash = null; this.dirty = true; this.reason = 'conflict'; this.status = 'unsaved';
    await this.flush();
  }
  /** Take the other version; the caller puts it on screen and has already stored ours in the history. */
  tookTheirs(): void { if (!this.clash) return; const c = this.clash; this.clash = null; this.adopt(c); }

  /** The screen now shows this stored page. */
  adopt(page: Remote) { this.clear(); this.o.revision = page.revision; this.error = null; this.dirty = false; this.reason = 'edit'; this.tries = 0; this.o.drafts.clear(); this.say('saved'); }

  /** The editor is closing while the app stays open: send what is left, from a last reading, as the editor will be gone. */
  stop() {
    this.stopped = true;
    const last = this.dirty ? this.o.read() : null;
    if (last) this.o.read = () => last;
    this.clear();
    void this.flush(true);
  }
}

// ---- unsaved text on this device ------------------------------------------------------

const PREFIX = 'lifeos:page:';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Each open tab keeps its own copy, so two tabs never overwrite each other's unsaved text. */
export function draftStore(store: Store, page: string, tab: string): DraftStore {
  const key = `${PREFIX}${page}:${tab}`;
  return {
    write: (d) => { try { store.setItem(key, JSON.stringify(d)); } catch { /* storage full or switched off: saving still works */ } },
    clear: () => { try { store.removeItem(key); } catch { /* same */ } },
  };
}

/** Unsaved text left on this device for a page, newest first. */
export function findDrafts(store: Store, page: string): { key: string; draft: Draft }[] {
  const out: { key: string; draft: Draft }[] = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(`${PREFIX}${page}:`)) continue;
      try {
        const d = JSON.parse(store.getItem(key) ?? '') as Draft;
        if (Array.isArray(d.content) && typeof d.revision === 'number') out.push({ key, draft: d });
      } catch { /* not ours or cut short */ }
    }
  } catch { /* no storage */ }
  return out.sort((a, b) => b.draft.at - a.draft.at);
}

/**
 * What to do with unsaved text found on opening a page. `drop`: the server already has it. `use`: nobody saved since, so it
 * simply carries on. `ask`: the page changed elsewhere in the meantime.
 */
export function draftVerdict(draft: Draft, server: Remote): 'drop' | 'use' | 'ask' {
  if (samePage(draft.content, server.content)) return 'drop';
  return draft.revision === server.revision ? 'use' : 'ask';
}
