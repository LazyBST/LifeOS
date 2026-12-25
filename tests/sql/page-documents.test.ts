import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshDb, rows } from './harness';
import { restOver } from './rest';

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/admin', () => ({ admin: () => h.client }));

import { areaPagesOn, getPage, getVersion, keepAside, listVersions, openPage, savePage, setAreaPages } from '@/lib/domain/page-docs';
import { resetPage, samePage, widgetBlock, type PageBlock } from '@/lib/page/doc';

const sql = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../supabase', p), 'utf8');
const UP = sql('migrations/0032_page_documents.sql'), DOWN = sql('rollbacks/0032_page_documents_down.sql');
let db: PGlite, area: string;
const p = (text: string): PageBlock => ({ id: text, type: 'paragraph', props: { textAlignment: 'left' }, content: [{ type: 'text', text, styles: { bold: true } }], children: [] });
const save = (revision: number, content: unknown, reason?: 'edit' | 'reset' | 'restore' | 'conflict') => savePage({ type: 'area', id: area, revision, content, reason });

beforeAll(async () => { db = await freshDb(); h.client = restOver(db); area = (await rows<{ id: string }>(db, `select id from areas where name = 'Business'`))[0].id; }, 60_000);
beforeEach(async () => { await db.exec('truncate page_documents, ui_state cascade'); });

describe('opening', () => {
  it('makes the page once, even when opened twice at the same moment, and never touches an edited one', async () => {
    const [a, b] = await Promise.all([openPage('area', area), openPage('area', area)]);
    expect(a).toEqual(b);
    await save(1, [p('mine')]);
    expect((await openPage('area', area)).content).toEqual([p('mine')]);
    expect(await rows(db, 'select 1 from page_documents')).toHaveLength(1);
  });
  it('refuses an area that does not exist, and other owners for now', async () => {
    await expect(openPage('area', crypto.randomUUID())).rejects.toThrow('No such area');
    await expect(openPage('goal', area)).rejects.toThrow('Only areas');
  });
});

describe('saving', () => {
  it('what comes back is exactly what was saved: text, order, nesting and widget settings', async () => {
    await openPage('area', area);
    const page = [p('first'), widgetBlock('lifeTasks', area, { filter: 'upcoming', limit: 50, collapsed: true }), { ...p('outer'), children: [p('inner')] }, { id: 'n', type: 'newBlock', props: { x: [1, { y: null }] }, content: { z: 1 }, children: [] }];
    expect((await save(1, page)).saved).toBe(true);
    const back = await getPage('area', area);
    expect(back?.revision).toBe(2); expect(samePage(back?.content, page)).toBe(true);
  });
  it('a save based on an old revision changes nothing and returns the current page', async () => {
    await openPage('area', area); await save(1, [p('phone')]);
    const r = await save(1, [p('laptop')]);
    expect(r.saved).toBe(false); expect(r.page).toMatchObject({ revision: 2, content: [p('phone')] });
    expect((await getPage('area', area))?.content).toEqual([p('phone')]);
  });
  it('two saves at the same moment: one wins, the other is told', async () => {
    await openPage('area', area);
    const r = await Promise.all([save(1, [p('a')]), save(1, [p('b')])]);
    expect(r.map((x) => x.saved).sort()).toEqual([false, true]);
  });
  it('an unchanged page keeps its revision; a bad one is refused', async () => {
    const { content } = await openPage('area', area);
    expect((await save(1, content)).page.revision).toBe(1);
    await expect(save(1, { not: 'a page' })).rejects.toThrow('not a page');
  });
});

describe('earlier versions', () => {
  it('one per ten minutes of editing, one before every reset or restore, and the last 50', async () => {
    const { content } = await openPage('area', area);
    await save(1, [p('a')]); await save(2, [p('b')]);
    expect(await listVersions('area', area)).toHaveLength(1);
    await db.exec(`update page_document_versions set saved_at = now() - interval '11 minutes'`);
    await save(3, [p('c')]);
    const reset = resetPage([p('c')], area);
    await save(4, reset, 'reset');
    const v = await listVersions('area', area);
    expect(v.map((x) => x.reason)).toEqual(['reset', 'edit', 'edit']);
    expect(await getVersion('area', area, v[0].id)).toEqual([p('c')]);
    expect(samePage(await getVersion('area', area, v[2].id), content)).toBe(true);
    for (let i = 5; i < 60; i++) await save(i, [p(`r${i}`)], 'restore');
    expect(await listVersions('area', area)).toHaveLength(50);
  });
  it('colours are stored, and an earlier version brings its own back', async () => {
    await openPage('area', area);
    const page = (backgroundColor: string) => [{ ...widgetBlock('lifeGoals', area, { backgroundColor }) }, { ...p('note'), props: { backgroundColor } }];
    await save(1, page('blue')); await save(2, page('pink'), 'reset');
    const colours = (l?: PageBlock[]) => l?.map((b) => b.props?.backgroundColor);
    expect(colours((await getPage('area', area))?.content)).toEqual(['pink', 'pink']);
    expect(colours(await getVersion('area', area, (await listVersions('area', area))[0].id))).toEqual(['blue', 'blue']);
  });
  it('the version not chosen in a clash is kept too', async () => {
    await openPage('area', area); await keepAside('area', area, 1, [p('laptop')]);
    const [v] = await listVersions('area', area);
    expect(v.reason).toBe('conflict'); expect(await getVersion('area', area, v.id)).toEqual([p('laptop')]);
  });
});

describe('the switch and the migration', () => {
  it('is off at first; switching it off keeps the notes', async () => {
    expect(await areaPagesOn()).toBe(false);
    await setAreaPages(true); expect(await areaPagesOn()).toBe(true);
    await openPage('area', area); await save(1, [p('kept')]);
    await setAreaPages(false); expect(await areaPagesOn()).toBe(false);
    expect((await getPage('area', area))?.content).toEqual([p('kept')]);
  });
  it('is owner-only like every other table', async () => {
    const r = await rows<{ t: string; on: boolean; pol: string }>(db, `select c.relname t, c.relrowsecurity "on", p.polname pol from pg_class c join pg_policy p on p.polrelid = c.oid where c.relname like 'page_document%' order by 1`);
    expect(r).toEqual([{ t: 'page_document_versions', on: true, pol: 'owner_all' }, { t: 'page_documents', on: true, pol: 'owner_all' }]);
  });
  it('the undo script stops while there are notes, and works once told to go ahead', async () => {
    const d = await freshDb();
    await d.exec(UP); // a second run is harmless
    await d.exec(`insert into page_documents (owner_type, owner_id, content) select 'area', id, '[]' from areas limit 1`);
    await expect(d.exec(DOWN)).rejects.toThrow(/Stopped: 1 page/);
    expect(await rows(d, 'select 1 from page_documents')).toHaveLength(1);
    await d.exec(DOWN.replace(`text := 'no'`, `text := 'yes'`));
    expect(await rows(d, `select 1 from pg_class where relname like 'page_document%'`)).toHaveLength(0);
    await d.exec(DOWN); // and again, with nothing left to undo
    h.client = restOver(d);
    await expect(setAreaPages(true)).rejects.toThrow('0032_page_documents.sql');
    h.client = restOver(db);
  }, 60_000);
});
