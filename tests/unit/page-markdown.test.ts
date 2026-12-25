import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { blocksFromMarkdown, markdownFromBlocks, mergeText } from '@/lib/page/markdown';
import { widgetBlock, type PageBlock } from '@/lib/page/doc';

const round = (md: string) => markdownFromBlocks(blocksFromMarkdown(md));
describe('notes to blocks and back', () => {
  it.each([
    'Plain line\nand the next one', '# Big\n\n### Small', '- a\n  - b\n    - c\n- d', '1. one\n2. two\n   - under two', '- [x] done\n- [ ] open', '> quoted\n> twice', '---',
    'Some **bold**, *italic*, ~~gone~~, `code` and a [link](https://a.b/c)', '```js\nconst a = 1;\n\n# not a heading\n```', '| a | b |\n| --- | --- |\n| 1 | 2 |', 'https://a.b/c?d=1&e=2', 'A & B < C "q"', '2*3*4 and a_b_c',
  ])('%s', (md) => { expect(round(md)).toBe(md); });
  it('is steady: converting again changes nothing more', () => {
    for (const md of ['* a\n* b\n\n+ c', 'Title\n===\ntext', '   indented\n\n\n\nfar apart', '1) x\n2) y', '<b>html</b> & ![pic](x.png)', '**bold **text', '- a\n\n  second paragraph\n- b', '2026. A year\n\n#tag']) expect(round(round(md))).toBe(round(md));
  });
  it('makes the editor’s own blocks', () => {
    expect(blocksFromMarkdown('- [x] a\n1. b\n\n## c').map((b) => [b.type, b.props])).toEqual([['checkListItem', { checked: true }], ['numberedListItem', undefined], ['heading', { level: 2 }]]);
    expect(blocksFromMarkdown('')).toEqual([]);
  });
  it('widgets, colours and empty lines are not part of the words', () => {
    expect(markdownFromBlocks([{ type: 'paragraph', content: [] }, widgetBlock('lifeTasks', 'x'), { type: 'lifeWhy', content: 'Because', props: { backgroundColor: 'red' } }, { type: 'toggleListItem', content: 'T', children: [{ type: 'paragraph', content: 'in' }] }])).toBe('Because\n\n- T\n  in');
  });
});

describe('notes changed outside the page', () => {
  const p = (text: string, backgroundColor = 'default'): PageBlock => ({ id: text, type: 'paragraph', props: { backgroundColor }, content: [{ type: 'text', text, styles: {} }], children: [] });
  const w = widgetBlock('lifeTasks', 'x'), show = (l: PageBlock[]) => l.map((b) => (b.type === 'lifeTasks' ? '[tasks]' : markdownFromBlocks([b]) || '·'));
  const page = [p('one', 'blue'), w, p('two'), p('')];
  it('an added note goes under the text; everything else stays the very same block', () => {
    const out = mergeText(page, 'one\n\ntwo\n\n**new** from Claude');
    expect(show(out)).toEqual(['one', '[tasks]', 'two', '**new** from Claude', '·']); expect(out[0]).toBe(page[0]); expect(out[2]).toBe(page[2]);
  });
  it('a note taken back again goes, and only that', () => { const added = mergeText(page, 'one\n\ntwo\n\nnew'); expect(mergeText(added, 'one\n\ntwo')).toEqual(page); });
  it('a changed line is replaced in its place; cleared notes leave the widgets', () => {
    expect(show(mergeText(page, 'one\n\nTWO'))).toEqual(['one', '[tasks]', 'TWO', '·']); expect(show(mergeText(page, 'ONE\n\ntwo'))).toEqual(['ONE', '[tasks]', 'two', '·']);
    expect(show(mergeText(page, ''))).toEqual(['[tasks]', '·']); expect(show(mergeText([w, p('')], 'first'))).toEqual(['first', '[tasks]', '·']);
  });
  it('the same words in another Markdown spelling change nothing', () => { const list = blocksFromMarkdown('- a\n- b'); expect(mergeText(list, '* a\n* b\n')).toEqual(list); });
  it('a widget inside a replaced toggle is kept', () => { expect(show(mergeText([{ type: 'toggleListItem', content: 'T', children: [w] }], 'U'))).toEqual(['U', '[tasks]']); });
});

// every real note on this machine's newest backup (git-ignored, so skipped anywhere else)
const ROOT = path.resolve(__dirname, '../../data/backups');
const dir = fs.existsSync(ROOT) ? fs.readdirSync(ROOT).filter((d) => fs.existsSync(path.join(ROOT, d, 'manifest.json'))).sort().at(-1) : undefined;
describe.skipIf(!dir)('every real note and journal entry', () => {
  const read = (f: string, k: string) => (JSON.parse(fs.readFileSync(path.join(ROOT, dir!, `${f}.json`), 'utf8')) as Record<string, string>[]).map((r) => r[k]).filter((t) => t?.trim());
  const words = (s: string) => s.replace(/[*_~`#>|\\-]+|^\s*\d+[.)]/gm, ' ').split(/\s+/).filter(Boolean).join(' ');
  it.each([['goals', 'notes_md'], ['projects', 'notes_md'], ['tasks', 'notes_md'], ['journal_entries', 'body_md']])('%s: no word is lost or moved', (f, k) => {
    const all = read(f, k); expect(all.length).toBeGreaterThan(0);
    all.forEach((md, i) => { if (words(round(md)) !== words(md)) throw new Error(`note ${i} of ${f} changed`); if (round(round(md)) !== round(md)) throw new Error(`note ${i} of ${f} is not steady`); });
  });
});
