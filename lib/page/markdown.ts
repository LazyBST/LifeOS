// Notes as Markdown <-> page blocks. The text of a goal, project, task or journal page is also kept in that item's own notes, so
// the Claude connector, the reviews and the search read what was typed on the page, and what they write shows up on the page.
import { marked, type Token, type Tokens } from 'marked';
import { PLACEHOLDER, isWidget, type PageBlock } from './doc';

type Inline = { type: 'text'; text: string; styles: Record<string, true> } | { type: 'link'; href: string; content: Inline[] };
const id = () => crypto.randomUUID();
const block = (type: string, content?: unknown, props?: Record<string, unknown>, children: PageBlock[] = []): PageBlock => ({ id: id(), type, ...(props ? { props } : {}), ...(content === undefined ? {} : { content }), children });

// ---- Markdown to blocks ------------------------------------------------------------

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!);
function inline(tokens: Token[] | undefined, styles: Record<string, true> = {}): Inline[] {
  const out: Inline[] = [];
  const put = (text: string, st = styles) => {
    if (!text) return;
    const last = out.at(-1);
    if (last?.type === 'text' && JSON.stringify(last.styles) === JSON.stringify(st)) last.text += text; else out.push({ type: 'text', text, styles: { ...st } });
  };
  const add = (list: Inline[]) => { for (const x of list) if (x.type === 'text') put(x.text, x.styles); else out.push(x); };
  for (const t of tokens ?? []) {
    if (t.type === 'strong') add(inline(t.tokens, { ...styles, bold: true }));
    else if (t.type === 'em') add(inline(t.tokens, { ...styles, italic: true }));
    else if (t.type === 'del') add(inline(t.tokens, { ...styles, strike: true }));
    else if (t.type === 'codespan') put((t as Tokens.Codespan).text, { ...styles, code: true });
    else if (t.type === 'br') put('\n');
    // a bare address stays plain text; the editor makes it a link again
    else if (t.type === 'link' && (t as Tokens.Link).raw !== (t as Tokens.Link).text) out.push({ type: 'link', href: (t as Tokens.Link).href, content: inline(t.tokens, styles) });
    else if (t.type === 'text' && (t as Tokens.Text).tokens?.length) add(inline((t as Tokens.Text).tokens, styles));
    else if (t.type === 'text' || t.type === 'escape') put(decode((t as Tokens.Text).text));
    else if (t.type !== 'checkbox') put(t.raw); // anything else (HTML, an image) is kept as the characters it was
  }
  return out;
}

function fromTokens(tokens: Token[]): PageBlock[] {
  return tokens.flatMap((t): PageBlock[] => {
    switch (t.type) {
      case 'space': case 'def': return t.type === 'def' ? [block('paragraph', [{ type: 'text', text: t.raw.trim(), styles: {} }])] : [];
      case 'heading': return [block('heading', inline(t.tokens), { level: Math.min(6, (t as Tokens.Heading).depth) })];
      case 'hr': return [block('divider')];
      case 'code': return [block('codeBlock', [{ type: 'text', text: (t as Tokens.Code).text, styles: {} }], { language: (t as Tokens.Code).lang?.split(/\s/)[0] || 'text' })];
      case 'blockquote': { // paragraphs in a quote are one quote; anything richer follows as blocks of its own
        const inside = fromTokens(t.tokens ?? []), text = inside.filter((b) => b.type === 'paragraph');
        return [...(text.length ? [block('quote', text.flatMap((b, i) => [...(i ? [{ type: 'text', text: '\n', styles: {} }] : []), ...(b.content as Inline[])]))] : []), ...inside.filter((b) => b.type !== 'paragraph')];
      }
      case 'list': {
        const l = t as Tokens.List;
        return l.items.map((it) => {
          const own = it.tokens.findIndex((x) => x.type === 'text' || x.type === 'paragraph'), rest = it.tokens.filter((x, i) => i !== own && x.type !== 'checkbox');
          const type = it.task ? 'checkListItem' : l.ordered ? 'numberedListItem' : 'bulletListItem';
          return block(type, own >= 0 ? inline([it.tokens[own]].flatMap((x) => (x as Tokens.Text).tokens ?? [x])) : [], it.task ? { checked: !!it.checked } : undefined, fromTokens(rest));
        });
      }
      case 'table': {
        const tb = t as Tokens.Table;
        return [block('table', { type: 'tableContent', headerRows: 1, rows: [tb.header, ...tb.rows].map((r) => ({ cells: r.map((c) => inline(c.tokens)) })) })];
      }
      case 'paragraph': case 'text': return [block('paragraph', inline(t.tokens ?? [t]))];
      default: return t.raw.trim() ? [block('paragraph', [{ type: 'text', text: t.raw.trim(), styles: {} }])] : [];
    }
  });
}
export const blocksFromMarkdown = (md: string): PageBlock[] => (md.trim() ? fromTokens(marked.lexer(md)) : []);

// ---- blocks to Markdown ------------------------------------------------------------

function inlineMd(c: unknown): string {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return (c as Inline[]).map((x) => {
    if (typeof x === 'string') return x;
    if (x.type === 'link') return `[${inlineMd(x.content)}](${x.href})`;
    const s = x.styles ?? {}, [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.text ?? '')!;
    if (!text) return x.text ?? '';
    const marks = s.code ? '`' : `${s.bold ? '**' : ''}${s.italic ? '*' : ''}${s.strike ? '~~' : ''}`;
    return `${before}${marks}${text}${[...marks.match(/\*\*|~~|[*`]/g) ?? []].reverse().join('')}${after}`;
  }).join('');
}
const LIST = new Set(['bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem']);
const cellMd = (c: unknown) => inlineMd(c && typeof c === 'object' && !Array.isArray(c) ? (c as { content?: unknown }).content : c).replace(/\n/g, ' ').replace(/\|/g, '\\|');

/** One block as Markdown; '' for a widget, an empty line, or a block that holds no text. */
function blockMd(b: PageBlock, number = 1): string {
  const kids = (indent: string) => { const inner = markdownFromBlocks(b.children ?? []); return inner ? `\n${inner.split('\n').map((l) => (l ? indent + l : l)).join('\n')}` : ''; };
  if (isWidget(b.type) || b.type === PLACEHOLDER) return markdownFromBlocks(b.children ?? []);
  if (b.type === 'divider') return '---';
  if (b.type === 'table') {
    const rows = ((b.content as { rows?: { cells: unknown[] }[] })?.rows ?? []).map((r) => `| ${r.cells.map(cellMd).join(' | ')} |`);
    return rows.length ? [rows[0], `|${' --- |'.repeat((b.content as { rows: { cells: unknown[] }[] }).rows[0].cells.length)}`, ...rows.slice(1)].join('\n') : '';
  }
  const text = inlineMd(b.content);
  if (LIST.has(b.type)) {
    const mark = b.type === 'numberedListItem' ? `${number}. ` : b.type === 'checkListItem' ? `- [${b.props?.checked ? 'x' : ' '}] ` : '- ', pad = b.type === 'numberedListItem' ? '   ' : '  ';
    return text.trim() || b.children?.length ? `${mark}${text.replace(/\n/g, `\n${pad}`)}${kids(pad)}` : '';
  }
  const below = markdownFromBlocks(b.children ?? []);
  const own = !text.trim() ? '' : b.type === 'heading' ? `${'#'.repeat(Number(b.props?.level) || 1)} ${text.replace(/\n/g, ' ')}` : b.type === 'quote' ? text.split('\n').map((l) => `> ${l}`).join('\n') : b.type === 'codeBlock' ? `\`\`\`${b.props?.language && b.props.language !== 'text' ? String(b.props.language) : ''}\n${text}\n\`\`\`` : text;
  return [own, below].filter(Boolean).join('\n\n');
}

/** The words of a page as Markdown. Widgets, colours and empty lines are left out. */
export function markdownFromBlocks(blocks: PageBlock[]): string {
  let out = '', last = '', n = 0;
  for (const b of blocks) {
    n = b.type === 'numberedListItem' ? n + 1 : 0;
    const md = blockMd(b, n || 1);
    if (!md) continue;
    out += `${!out ? '' : LIST.has(b.type) && last === b.type ? '\n' : '\n\n'}${md}`;
    last = b.type;
  }
  return out;
}

// ---- a change made outside the page --------------------------------------------------

/**
 * The page with its words brought up to date with notes that were changed elsewhere: Claude added a note, or an older screen
 * was used. Lines that are the same keep their block as it is (its colour, its place between the widgets); only what differs
 * is replaced or added. Widgets always stay.
 */
export function mergeText(page: PageBlock[], notes: string): PageBlock[] {
  const next = blocksFromMarkdown(notes), nextMd = next.map((b) => blockMd(b));
  const mine = page.flatMap((b, at) => { const md = isWidget(b.type) || b.type === PLACEHOLDER ? '' : blockMd(b); return md ? [{ at, md }] : []; });
  let head = 0, tail = 0;
  while (head < mine.length && head < next.length && mine[head].md === nextMd[head]) head++;
  while (tail < mine.length - head && tail < next.length - head && mine[mine.length - 1 - tail].md === nextMd[next.length - 1 - tail]) tail++;
  const gone = new Set(mine.slice(head, mine.length - tail).map((m) => m.at)), added = next.slice(head, next.length - tail);
  // where the first replaced line was, else right after the last line that stayed, else above the page's first text or widget
  const put = gone.size ? Math.min(...gone) : head ? mine[head - 1].at + 1 : tail ? mine[mine.length - tail].at : page.findIndex((b) => isWidget(b.type)) >= 0 ? page.findIndex((b) => isWidget(b.type)) : 0;
  const widgetsIn = (b: PageBlock): PageBlock[] => (b.children ?? []).flatMap((c) => (isWidget(c.type) || c.type === PLACEHOLDER ? [c] : widgetsIn(c)));
  const out: PageBlock[] = [];
  for (let i = 0; i <= page.length; i++) {
    if (i === put) out.push(...added);
    if (i < page.length) out.push(...(gone.has(i) ? widgetsIn(page[i]) : [page[i]]));
  }
  return out;
}
