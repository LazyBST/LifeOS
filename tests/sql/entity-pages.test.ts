import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshDb, rows } from './harness';
import { restOver } from './rest';

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/admin', () => ({ admin: () => h.client }));
vi.mock('@/lib/google/sync', () => ({ drainOutbox: async () => undefined }));
vi.mock('@/lib/google/habit-sync', () => ({ pushHabitCheckin: vi.fn(async () => false) }));
vi.mock('@/lib/google/auth', () => ({ isGoogleConnected: async () => false }));
vi.mock('@/lib/domain/reminders', async (o) => ({ ...(await o<object>()), syncTaskReminders: async () => undefined }));

import { newAccumulator, runTool } from '@/lib/agent/registry';
import { getVersion, listVersions, openPage, savePage, setEntityPages } from '@/lib/domain/page-docs';
import { setNotes } from '@/lib/domain/notes';
import { getJournal } from '@/lib/domain/journal';
import { isWidget, journalPageDate, journalPageId, resetPage, widgetBlock, type PageBlock, type PageOwner } from '@/lib/page/doc';
import { markdownFromBlocks } from '@/lib/page/markdown';

let db: PGlite;
const id = {} as Record<'goal' | 'project' | 'task' | 'journal', string>, DAY = '2026-12-25';
const insert = async (q: string) => (await rows<{ id: string }>(db, `${q} returning id`))[0].id;
const p = (text: string, props = {}): PageBlock => ({ id: crypto.randomUUID(), type: 'paragraph', props, content: [{ type: 'text', text, styles: {} }], children: [] });
const notes = async (t: PageOwner) => (t === 'journal' ? (await getJournal(DAY))?.body_md ?? null : (await rows<{ n: string }>(db, `select notes_md n from ${t}s where id = '${id[t as 'goal']}'`))[0].n);
const tool = (name: string, input: object) => runTool(name, input, { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date() } as never, newAccumulator(true));
const say = (l: PageBlock[]) => markdownFromBlocks(l);

beforeAll(async () => { db = await freshDb(); h.client = restOver(db); }, 60_000);
beforeEach(async () => {
  await db.exec('truncate page_documents, ui_state, tasks, projects, goals, journal_entries, agent_actions cascade');
  id.goal = await insert(`insert into goals (title, notes_md) values ('G', '* why\n* how')`);
  id.project = await insert(`insert into projects (title, goal_id, notes_md) values ('P', '${id.goal}', '')`);
  id.task = await insert(`insert into tasks (title, notes_md) values ('T', 'First line')`);
  id.journal = journalPageId(DAY);
});

describe('opening', () => {
  it.each(['goal', 'project', 'task', 'journal'] as const)('%s: starts from its notes, twice at once makes one page, and the notes are not touched', async (t) => {
    const before = await notes(t);
    const [a, b] = await Promise.all([openPage(t, id[t]), openPage(t, id[t])]);
    expect(a).toEqual(b); expect(await notes(t)).toBe(before);
    expect(say(a.content)).toBe({ goal: '- why\n- how', project: '', task: 'First line', journal: '' }[t]);
    expect(a.content.filter((x) => isWidget(x.type)).every((x) => x.props?.areaId === `${t}:${id[t]}`)).toBe(true);
    expect((await rows<{ o: string }>(db, 'select original_md o from page_documents'))[0].o).toBe(before ?? '');
  });
  it('refuses what is not there; looking at a journal day writes no entry', async () => {
    for (const t of ['goal', 'project', 'task'] as const) await expect(openPage(t, crypto.randomUUID())).rejects.toThrow('No such');
    await expect(openPage('journal', crypto.randomUUID())).rejects.toThrow('No such day');
    await openPage('journal', id.journal); expect(await getJournal(DAY)).toBeNull();
    expect(journalPageDate(id.journal)).toBe(DAY);
  });
});

describe('what is typed on the page is also in the notes', () => {
  it.each(['goal', 'project', 'task', 'journal'] as const)('%s', async (t) => {
    const { content } = await openPage(t, id[t]);
    const r = await savePage({ type: t, id: id[t], revision: 1, content: [...content, p('Typed here')] });
    expect(r).toMatchObject({ saved: true, page: { revision: 2 } }); expect(r.behind).toBeUndefined();
    expect(await notes(t)).toBe(say(r.page.content)); expect(await notes(t)).toMatch(/Typed here$/);
    expect((await openPage(t, id[t])).revision).toBe(2); // nothing to take in: these are its own words
  });
  it('folding, colouring or moving a widget never rewrites a note', async () => {
    const { content } = await openPage('goal', id.goal);
    await savePage({ type: 'goal', id: id.goal, revision: 1, content: [widgetBlock('lifeDates', `goal:${id.goal}`, { backgroundColor: 'blue' }), ...content] });
    expect(await notes('goal')).toBe('* why\n* how');
  });
  it('a journal day keeps its mood', async () => {
    await db.exec(`insert into journal_entries (entry_date, mood) values ('${DAY}', 4)`);
    const { content } = await openPage('journal', id.journal); await savePage({ type: 'journal', id: id.journal, revision: 1, content: [p('Good day'), ...content] });
    expect(await getJournal(DAY)).toMatchObject({ mood: 4, body_md: 'Good day' });
  });
});

describe('what Claude or another screen writes shows up on the page', () => {
  it('a note added through the connector goes under the text, keeps the rest as it is, and can be undone', async () => {
    const { content } = await openPage('task', id.task);
    await savePage({ type: 'task', id: id.task, revision: 1, content: [{ ...content[0], props: { backgroundColor: 'pink' } }, ...content.slice(1)] });
    await tool('task_add_note', { ref: id.task, text: '**Call** them back' });
    const noted = await notes('task'), page = await openPage('task', id.task);
    expect(say(page.content)).toBe('First line\n\n**Call** them back'); expect(page.content[0]).toMatchObject({ props: { backgroundColor: 'pink' } });
    expect(await notes('task')).toBe(noted); // taken in, not rewritten
    await tool('undo_last', {});
    const back = await openPage('task', id.task);
    expect(say(back.content)).toBe('First line'); expect(back.content[0]).toMatchObject({ props: { backgroundColor: 'pink' } }); expect(back.content.filter((x) => isWidget(x.type))).toHaveLength(6);
  });
  it('a journal entry written by Claude joins what was typed', async () => {
    const { content } = await openPage('journal', id.journal); await savePage({ type: 'journal', id: id.journal, revision: 1, content: [p('Mine'), ...content] });
    await tool('journal_create_or_update', { date: DAY, text: 'From Claude', mode: 'append' });
    expect(say((await openPage('journal', id.journal)).content)).toBe('Mine\n\nFrom Claude');
  });
  it('a note written while the page is being typed on is not overwritten, and nothing typed is lost', async () => {
    const { content } = await openPage('task', id.task);
    await setNotes('task', id.task, 'First line\n\nClaude was here');
    const r = await savePage({ type: 'task', id: id.task, revision: 1, content: [content[0], p('Typed meanwhile'), ...content.slice(1)] });
    expect(r).toMatchObject({ saved: true, behind: true }); expect(await notes('task')).toBe('First line\n\nClaude was here');
    const merged = await openPage('task', id.task);
    expect(say(merged.content)).toMatch(/Claude was here/);
    const kept = await getVersion('task', id.task, (await listVersions('task', id.task))[0].id); // the page as typed is in its history
    expect(say(kept)).toBe('First line\n\nTyped meanwhile');
  });
  it('old notes replaced elsewhere: the page follows, and the old words are in its history', async () => {
    await openPage('goal', id.goal); await setNotes('goal', id.goal, 'All new');
    const page = await openPage('goal', id.goal);
    expect(say(page.content)).toBe('All new'); expect(page.content.filter((x) => isWidget(x.type))).toHaveLength(6);
    const [v] = await listVersions('goal', id.goal); expect(v.reason).toBe('outside'); expect(say(await getVersion('goal', id.goal, v.id))).toBe('- why\n- how');
  });
});

it('reset keeps the words and puts them first', async () => {
  const { content } = await openPage('project', id.project);
  const out = resetPage([p('mine'), ...content.slice(3)], id.project, 'project');
  expect(out.map((b) => b.type)).toEqual(['lifeWhy', 'paragraph', 'lifeTasks', 'lifeHabits', 'lifeDates', 'lifeBooks', 'paragraph']);
  expect(resetPage([p('x')], id.journal, 'journal').map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
});

it('the migration can run twice, says so when it is missing, and its undo stops while there are layouts', async () => {
  const sql = (f: string) => fs.readFileSync(path.resolve(__dirname, '../../supabase', f), 'utf8'), UP = sql('migrations/0033_entity_pages.sql'), DOWN = sql('rollbacks/0033_entity_pages_down.sql');
  const d = await freshDb({ before: '0033_entity_pages.sql' });
  h.client = restOver(d);
  await expect(setEntityPages(true)).rejects.toThrow('0033_entity_pages.sql');
  const area = (await rows<{ id: string }>(d, 'select id from areas limit 1'))[0].id;
  const page = await openPage('area', area); await savePage({ type: 'area', id: area, revision: 1, content: [p('area note')] }); // areas work without it
  expect(page.revision).toBe(1);
  await d.exec(UP); await d.exec(UP);
  await setEntityPages(true);
  const g = (await rows<{ id: string }>(d, `insert into goals (title, notes_md) values ('G', 'words') returning id`))[0].id;
  await openPage('goal', g);
  await expect(d.exec(DOWN)).rejects.toThrow(/Stopped: 1 page/);
  await d.exec(DOWN.replace(`text := 'no'`, `text := 'yes'`)); await d.exec(DOWN);
  expect((await openPage('area', area)).content).toEqual([expect.objectContaining({ type: 'paragraph' })]);
  expect((await rows<{ n: string }>(d, 'select notes_md n from goals'))[0].n).toBe('words');
  await d.exec(UP);
  h.client = restOver(db);
}, 60_000);
