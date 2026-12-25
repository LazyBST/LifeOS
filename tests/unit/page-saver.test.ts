import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageSaver, draftStore, draftVerdict, findDrafts, type Remote, type SaveStatus } from '@/lib/page/saver';
import type { PageBlock } from '@/lib/page/doc';

const page = (t: string): PageBlock[] => [{ id: '1', type: 'paragraph', content: t }];
class Mem { m = new Map<string, string>(); get length() { return this.m.size; } key(i: number) { return [...this.m.keys()][i] ?? null; } getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }

/** A server with the real rule: it only takes a save that is based on the latest revision. */
function setup(start = page('start')) {
  const server = { revision: 1, content: start, updated_at: 't' } as Remote, sent: { reason: string; closing: boolean; text: unknown }[] = [];
  const net = { down: false, loseAnswer: false, hold: null as Promise<void> | null };
  const mem = new Mem(), screen = { text: 'start' }, seen: SaveStatus[] = [];
  const saver = new PageSaver({
    revision: 1, read: () => page(screen.text), drafts: draftStore(mem, 'area:a', 'tab1'), onStatus: (s) => seen.push(s),
    send: async (o) => {
      sent.push({ reason: o.reason, closing: o.closing, text: o.content[0].content });
      if (net.hold) await net.hold;
      if (net.down) throw new Error('offline');
      const ok = o.revision === server.revision;
      if (ok) { server.revision++; server.content = o.content; }
      if (net.loseAnswer) { net.loseAnswer = false; throw new Error('lost'); }
      return { saved: ok, page: { ...server } };
    },
  });
  const type = (t: string) => { screen.text = t; saver.changed(); };
  return { server, sent, net, mem, screen, seen, saver, type };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('autosave', () => {
  it('waits for a second without typing, then saves once and forgets the copy on this device', async () => {
    const s = setup();
    s.type('a'); await wait(600); s.type('ab'); await wait(900);
    expect(s.sent).toHaveLength(0);
    expect(findDrafts(s.mem, 'area:a')[0].draft.content).toEqual(page('ab')); // already safe on the device
    await wait(200);
    expect(s.sent.map((x) => x.text)).toEqual(['ab']);
    expect(s.seen).toEqual(['unsaved', 'saving', 'saved']);
    expect(s.mem.length).toBe(0);
  });
  it('someone who never pauses is still saved every ten seconds', async () => {
    const s = setup();
    for (let i = 0; i < 24; i++) { s.type(`t${i}`); await wait(500); }
    expect(s.sent.length).toBeGreaterThanOrEqual(1);
  });
  it('typing while a save is on its way is saved right after, on top of it', async () => {
    const s = setup(); let go = () => {}; s.net.hold = new Promise((r) => { go = r; });
    s.type('one'); await wait(1000); s.type('two'); s.net.hold = null; go(); await wait(1100);
    expect(s.sent.map((x) => x.text)).toEqual(['one', 'two']);
    expect(s.server).toMatchObject({ revision: 3, content: page('two') });
  });
  it('leaving sends at once', async () => {
    const s = setup(); s.type('bye'); s.saver.stop(); s.screen.text = 'editor is gone'; await wait(0);
    expect(s.sent).toEqual([{ reason: 'edit', closing: true, text: 'bye' }]);
    expect(s.server.content).toEqual(page('bye'));
  });
});

describe('when a save fails', () => {
  it('says so, keeps the text here, and retries until it works', async () => {
    const s = setup(); s.net.down = true;
    s.type('kept'); await wait(1000);
    expect(s.saver.status).toBe('failed'); expect(s.saver.error).toBe('offline');
    expect(findDrafts(s.mem, 'area:a')[0].draft).toMatchObject({ revision: 1, content: page('kept') });
    await wait(2000); expect(s.sent).toHaveLength(2);
    s.net.down = false; await wait(5000);
    expect(s.saver.status).toBe('saved'); expect(s.server.content).toEqual(page('kept')); expect(s.mem.length).toBe(0);
  });
  it('a save that arrived but whose answer got lost is not mistaken for a clash', async () => {
    const s = setup(); s.net.loseAnswer = true;
    s.type('x'); await wait(1000); expect(s.saver.status).toBe('failed');
    await wait(2000);
    expect(s.saver.status).toBe('saved'); expect(s.saver.revision).toBe(2);
  });
  it('after a reload the text is found again and carries on', () => {
    const s = setup(); s.net.down = true; s.type('reload me'); void s.saver.flush(true);
    const [{ draft }] = findDrafts(s.mem, 'area:a');
    expect(draftVerdict(draft, s.server)).toBe('use');
    expect(draftVerdict(draft, { ...s.server, content: page('reload me'), revision: 2 })).toBe('drop');
    expect(draftVerdict(draft, { ...s.server, content: page('other'), revision: 2 })).toBe('ask');
  });
});

describe('changed in another tab or on the phone', () => {
  const clash = async () => { const s = setup(); s.server.revision = 5; s.server.content = page('phone'); s.type('laptop'); await wait(1000); return s; };
  it('nothing is overwritten, and nothing more is sent until a version is chosen', async () => {
    const s = await clash();
    expect(s.saver.status).toBe('clash'); expect(s.saver.clash?.content).toEqual(page('phone'));
    s.type('laptop more'); await wait(60_000);
    expect(s.sent).toHaveLength(1); expect(s.server.content).toEqual(page('phone'));
    expect(findDrafts(s.mem, 'area:a')[0].draft.content).toEqual(page('laptop more'));
  });
  it('keep mine: saved over the latest revision, marked so the other version is kept in the history', async () => {
    const s = await clash(); await s.saver.keepMine();
    expect(s.sent.at(-1)).toMatchObject({ reason: 'conflict', text: 'laptop' });
    expect(s.server).toMatchObject({ revision: 6, content: page('laptop') }); expect(s.saver.status).toBe('saved');
  });
  it('keep theirs: carries on from their revision', async () => {
    const s = await clash(); s.saver.tookTheirs(); s.type('phone + more'); await wait(1000);
    expect(s.server).toMatchObject({ revision: 6, content: page('phone + more') }); expect(s.mem.length).toBe(0);
  });
});

it('two tabs keep separate copies; a full or broken store is survived', () => {
  const mem = new Mem();
  draftStore(mem, 'area:a', 't1').write({ revision: 1, content: page('1'), at: 1 }); draftStore(mem, 'area:a', 't2').write({ revision: 1, content: page('2'), at: 2 });
  draftStore(mem, 'area:b', 't1').write({ revision: 1, content: page('b'), at: 3 }); mem.setItem('lifeos:page:area:a:bad', '{');
  expect(findDrafts(mem, 'area:a').map((d) => d.draft.content[0].content)).toEqual(['2', '1']);
  const full = { ...mem, setItem: () => { throw new Error('quota'); } } as never;
  expect(() => draftStore(full, 'a', 'b').write({ revision: 1, content: [], at: 1 })).not.toThrow();
});
