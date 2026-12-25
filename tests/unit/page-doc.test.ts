import { describe, expect, it } from 'vitest';
import { PLACEHOLDER, WHY, checkPage, defaultPage, hideUnknown, pageLines, resetPage, restoreUnknown, samePage, widgetBlock, type PageBlock } from '@/lib/page/doc';

const A = '11111111-1111-4111-8111-111111111111';
const p = (text: string, children: PageBlock[] = []): PageBlock => ({ id: text, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children });
const types = (b: PageBlock[]) => b.map((x) => x.type);
const KNOWN = new Set(['paragraph', 'heading', PLACEHOLDER, WHY, 'lifeTasks']);

describe('the starting page', () => {
  it('has the agreed order, with the last widget folded', () => {
    const d = defaultPage(A);
    expect(types(d)).toEqual([WHY, 'lifeNext', 'lifeGoals', 'lifeProjects', 'lifeTasks', 'lifeHabits', 'lifeOverdue', 'paragraph']);
    expect(d[6].props).toEqual({ areaId: A, filter: '', limit: 10, collapsed: true });
    expect(new Set(d.map((b) => b.id)).size).toBe(8);
  });
});

describe('checking a page', () => {
  it('keeps text, order and settings exactly', () => {
    const page = [p('one', [p('nested')]), widgetBlock('lifeTasks', A, { filter: 'overdue', limit: 50, collapsed: true }), p('two')];
    expect(samePage(checkPage(page), page)).toBe(true);
  });
  it('a widget keeps only its settings: live data never gets in', () => {
    const w = widgetBlock('lifeTasks', A);
    const [out] = checkPage([{ ...w, props: { ...w.props, tasks: [{ title: 'secret' }] }, content: 'copy', extra: 1 }]);
    expect(out).toEqual({ ...w });
    expect(JSON.stringify(out)).not.toMatch(/secret|copy/);
  });
  it('a colour is kept; an unknown one falls back; an older page without one is stored just as it was', () => {
    const w = (over: object) => checkPage([{ ...widgetBlock('lifeTasks', A), props: { ...widgetBlock('lifeTasks', A).props, ...over } }])[0].props;
    expect(w({ backgroundColor: 'blue' })).toMatchObject({ backgroundColor: 'blue' });
    expect(w({ backgroundColor: 'url(x)' })).toMatchObject({ backgroundColor: 'default' });
    expect(w({})).not.toHaveProperty('backgroundColor');
  });
  it('the board view is kept for Tasks and Projects only', () => {
    const w = (type: 'lifeTasks' | 'lifeHabits', view: string) => checkPage([{ ...widgetBlock(type, A), props: { ...widgetBlock(type, A).props, view } }])[0].props?.view;
    expect(w('lifeTasks', 'board')).toBe('board'); expect(w('lifeTasks', 'x')).toBe('list'); expect(w('lifeHabits', 'board')).toBeUndefined();
  });
  it('bad settings fall back; bad shapes are refused', () => {
    const w = { ...widgetBlock('lifeTasks', A), props: { areaId: 5, filter: 'constructor', limit: -1, collapsed: 'x' } };
    expect(checkPage([w])[0].props).toEqual({ areaId: '', filter: 'all', limit: 10, collapsed: false });
    for (const bad of [null, {}, 'x', [1], [{}], [{ type: 5 }], [{ type: 'paragraph', props: [] }], [{ type: 'paragraph', children: {} }], [{ type: 'paragraph', content: 4 }], [null]]) expect(() => checkPage(bad)).toThrow();
    expect(() => checkPage([p('x'.repeat(1_100_000))])).toThrow(/too long/);
    let deep = p('end'); for (let i = 0; i < 40; i++) deep = p('d', [deep]);
    expect(() => checkPage([deep])).toThrow(/nested/);
  });
  it('drops characters the database refuses, and leaves lookalikes and emoji alone', () => {
    const text = (s: string) => (checkPage([p(s)])[0].content as { text: string }[])[0].text;
    expect(text('a\u0000b')).toBe('ab');
    expect(text('a\ud83db')).toBe('ab');
    expect(text('😀 \\u0000 \\ud83d')).toBe('😀 \\u0000 \\ud83d');
  });
});

describe('blocks this version does not know', () => {
  const future: PageBlock = { id: 'f', type: 'futureChart', props: { a: { deep: [1] } }, content: { odd: true }, children: [p('inside')] };
  it('become placeholders and come back untouched, wherever they sit', () => {
    const page = [p('a', [future]), future, { ...p('b'), content: [{ type: 'mention', props: { user: 'x' } }] }, { ...p('l'), content: [{ type: 'link', href: 'https://a.b', content: [{ type: 'text', text: 'l', styles: {} }] }] }];
    const shown = hideUnknown(page, KNOWN);
    expect(shown.map((b) => b.type)).toEqual(['paragraph', PLACEHOLDER, PLACEHOLDER, 'paragraph']);
    expect(shown[0].children![0].type).toBe(PLACEHOLDER);
    expect(samePage(restoreUnknown(shown), page)).toBe(true);
    expect(samePage(checkPage(shown), page)).toBe(true); // the server does it too, so a placeholder is never what gets stored
  });
  it('an unreadable placeholder stays, and text nested under one is kept', () => {
    const broken = { id: 'x', type: PLACEHOLDER, props: { data: '{oops' }, children: [] };
    expect(checkPage([broken])).toEqual([broken]);
    const [w] = hideUnknown([future], KNOWN);
    expect(restoreUnknown([{ ...w, children: [p('added')] }]).map((b) => b.id)).toEqual(['f', 'added']);
  });
});

describe('reset to the default layout', () => {
  it('keeps every word, puts Why first, and brings all widgets back once', () => {
    const why = { ...p('because'), type: WHY };
    const page = [p('intro'), widgetBlock('lifeTasks', A, { limit: 50 }), p('toggle', [widgetBlock('lifeGoals', A), p('kept')]), { ...widgetBlock('lifeBoard', A), children: [p('under')] }, why, p('')];
    const out = resetPage(page, A);
    expect(types(out)).toEqual([WHY, 'lifeNext', 'lifeGoals', 'lifeProjects', 'lifeTasks', 'lifeHabits', 'lifeOverdue', 'paragraph', 'paragraph', 'paragraph', 'paragraph']);
    expect(out[0]).toMatchObject({ id: 'because' });
    expect(pageLines(out).filter((l) => !l.includes('▦')).map((l) => l.trim())).toEqual(['because', 'intro', 'toggle', 'kept', 'under']);
  });
  it('never drops a block this version does not know, nor a divider or a table', () => {
    const page: PageBlock[] = [{ id: 'f', type: 'futureChart', props: { a: 1 }, children: [] }, { id: 'd', type: 'divider', children: [] }, { id: 't', type: 'table', content: { type: 'tableContent', rows: [] }, children: [] }];
    expect(types(resetPage(page, A)).slice(7)).toEqual(['futureChart', 'divider', 'table', 'paragraph']);
  });
});

it('page lines read text, tables and widgets', () => {
  const table = { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[{ type: 'text', text: 'a' }], { type: 'tableCell', content: [{ type: 'text', text: 'b' }] }] }] } };
  expect(pageLines([p('x', [p('y')]), table, widgetBlock('lifeHabits', A)])).toEqual(['x', '  y', 'a | b', '▦ Habits']);
});
