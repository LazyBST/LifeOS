// What a page is made of, and the rules for storing one. No database, no editor and no React, so the server, the browser
// and the tests all share it. A page is a list of BlockNote blocks: the owner's text, the order of things, and each widget's
// type and settings. It never holds a copy of a task, habit, goal or project.

export const PAGE_SCHEMA_VERSION = 1;
export const MAX_PAGE_BYTES = 1_000_000;
const MAX_BLOCKS = 5000, MAX_DEPTH = 30;

export type PageBlock = { id?: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: PageBlock[] };
export type PageOwner = 'area' | 'goal' | 'project' | 'task' | 'journal';
export const PAGE_OWNERS: PageOwner[] = ['area', 'goal', 'project', 'task', 'journal'];
/** What a widget looks at, stored as its "areaId": an area's bare id, "goal:<id>" and so on, or "all" on a journal day. */
export const scopeOf = (type: PageOwner, id: string): string => (type === 'area' ? id : type === 'journal' ? 'all' : `${type}:${id}`);
export const scopeKind = (scope: string): PageOwner => (scope === 'all' ? 'journal' : scope.includes(':') ? (scope.split(':')[0] as PageOwner) : 'area');
export const scopeId = (scope: string): string => scope.split(':').at(-1)!;
/** A journal day's page is found by its date, as the day may have no entry yet. */
export const journalPageId = (date: string): string => `00000000-0000-4000-8000-0000${date.replaceAll('-', '')}`;
export const journalPageDate = (id: string): string | null => /^00000000-0000-4000-8000-0000(\d{4})(\d{2})(\d{2})$/.exec(id)?.slice(1).join('-') ?? null;

export const WHY = 'lifeWhy';
/** Stands in for a block this version of the app does not know; the original sits, untouched, in its `data`. */
export const PLACEHOLDER = 'lifeUnknown';

export type WidgetType = 'lifeNext' | 'lifeGoals' | 'lifeProjects' | 'lifeTasks' | 'lifeHabits' | 'lifeOverdue' | 'lifeProgress' | 'lifeBoard' | 'lifeDates' | 'lifeBooks' | 'lifeHabitDay' | 'lifeAlarm';
export type WidgetDef = { title: string; hint: string; filters?: Record<string, string>; filter: string; limit: number; collapsed: boolean; /** has a "how many to show" setting */ counted: boolean; /** can be shown as a list or a board */ views?: true; /** where it can be used; everywhere when absent */ on?: PageOwner[]; /** one of the page's own cards, drawn by the server */ card?: true; aliases: string[] };
export const WIDGETS: Record<WidgetType, WidgetDef> = {
  lifeNext: { title: 'Next step', hint: 'The one task to do next', filter: '', limit: 1, collapsed: false, counted: false, aliases: ['next', 'do', 'focus'] },
  lifeGoals: { title: 'Goals', hint: 'Goals with their progress and projects', filters: { open: 'Active and paused', active: 'Active', paused: 'Paused', all: 'All' }, filter: 'open', limit: 10, collapsed: false, counted: true, aliases: ['goal'], on: ['area'] },
  lifeProjects: { title: 'Projects', hint: 'Projects in this area', filters: { active: 'Active', paused: 'Paused', all: 'All' }, filter: 'active', limit: 10, collapsed: false, counted: true, views: true, aliases: ['project'], on: ['area', 'goal'] },
  lifeTasks: { title: 'Tasks', hint: 'Open tasks to tick, add and open', filters: { all: 'All', today: 'Today', upcoming: 'Upcoming', overdue: 'Overdue', nodate: 'No date' }, filter: 'all', limit: 10, collapsed: false, counted: true, views: true, aliases: ['task', 'todo', 'to-do', 'list'] },
  lifeHabits: { title: 'Habits', hint: 'Today’s ticks, streaks and this week', filters: { today: 'Due today', focus: 'Focus habits', all: 'All' }, filter: 'today', limit: 10, collapsed: false, counted: true, aliases: ['habit', 'streak'] },
  lifeOverdue: { title: 'Overdue and missed', hint: 'A folded count of what slipped', filter: '', limit: 10, collapsed: true, counted: true, aliases: ['overdue', 'missed', 'late'] },
  lifeProgress: { title: 'Progress', hint: 'Overall progress and the goals chart', filter: '', limit: 10, collapsed: false, counted: false, aliases: ['progress', 'chart'], on: ['area', 'goal', 'project'] },
  lifeBoard: { title: 'Task board', hint: 'The full board and list, with search and filters', filter: '', limit: 10, collapsed: false, counted: false, aliases: ['board', 'kanban', 'filters'] },
  lifeDates: { title: 'Deadlines', hint: 'Agreed, current and projected dates, and every slip', filter: '', limit: 10, collapsed: true, counted: false, card: true, aliases: ['deadline', 'dates', 'ledger', 'schedule'], on: ['goal', 'project', 'task'] },
  lifeBooks: { title: 'Books', hint: 'Books linked to this', filter: '', limit: 10, collapsed: true, counted: false, card: true, aliases: ['book', 'reading'], on: ['goal', 'project', 'task'] },
  lifeHabitDay: { title: 'Counts for a habit', hint: 'The habit this task ticks', filter: '', limit: 10, collapsed: false, counted: false, card: true, aliases: ['habit', 'counts', 'link'], on: ['task'] },
  lifeAlarm: { title: 'Reminder and calendar', hint: 'This task’s reminder and calendar event', filter: '', limit: 10, collapsed: true, counted: false, card: true, aliases: ['reminder', 'calendar', 'event'], on: ['task'] },
};
export const offeredOn = (type: WidgetType, owner: PageOwner): boolean => WIDGETS[type].on?.includes(owner) ?? true;
/** A task's tasks are its subtasks. */
export const titleOf = (type: WidgetType, scope: string): string => (type === 'lifeTasks' && scopeKind(scope) === 'task' ? 'Subtasks' : WIDGETS[type].title);
export const isWidget = (type: string): type is WidgetType => Object.hasOwn(WIDGETS, type);
export const LIMITS = [5, 10, 20, 50];

/** BlockNote's own block colours (each has a light and a dark version). Stored by name, never as a colour value. */
export const COLOURS = ['default', 'gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'] as const;
export type Colour = (typeof COLOURS)[number];

export type WidgetSettings = { areaId: string; filter: string; limit: number; collapsed: boolean; /** absent on pages saved before colours existed */ backgroundColor?: string; /** 'list' or 'board'; absent means list */ view?: string };
export function widgetBlock(type: WidgetType, areaId: string, over: Partial<WidgetSettings> = {}): PageBlock {
  const d = WIDGETS[type];
  return { id: crypto.randomUUID(), type, props: { areaId, filter: d.filter, limit: d.limit, collapsed: d.collapsed, ...over }, children: [] };
}
const textBlock = (type: string, text = ''): PageBlock => ({ id: crypto.randomUUID(), type, content: text ? [{ type: 'text', text, styles: {} }] : [], children: [] });

type Start = [WidgetType, Partial<WidgetSettings>?];
/** The widgets each kind of page starts with. Everything else is in the slash menu. */
const START: Record<PageOwner, { why: boolean; widgets: Start[] }> = {
  area: { why: true, widgets: [['lifeNext'], ['lifeGoals'], ['lifeProjects'], ['lifeTasks'], ['lifeHabits'], ['lifeOverdue']] },
  goal: { why: true, widgets: [['lifeProjects', { filter: 'all' }], ['lifeTasks'], ['lifeHabits'], ['lifeProgress', { collapsed: true }], ['lifeDates'], ['lifeBooks']] },
  project: { why: true, widgets: [['lifeTasks', { view: 'board' }], ['lifeHabits'], ['lifeDates'], ['lifeBooks']] },
  task: { why: false, widgets: [['lifeTasks'], ['lifeHabitDay'], ['lifeHabits'], ['lifeDates'], ['lifeBooks'], ['lifeAlarm']] },
  journal: { why: false, widgets: [] },
};
/** `text`: the notes the item already has. They come first, right under "Why". */
export function defaultPage(id: string, type: PageOwner = 'area', text: PageBlock[] = []): PageBlock[] {
  const { why, widgets } = START[type], scope = scopeOf(type, id);
  return [...(why ? [textBlock(WHY)] : []), ...text, ...(type === 'task' && !text.length ? [textBlock('paragraph')] : []), ...widgets.map(([t, over]) => widgetBlock(t, scope, over)), textBlock('paragraph')];
}

// ---- reading a page -------------------------------------------------------------

const inlineText = (c: unknown): string => {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (x && typeof x === 'object' ? ((x as { text?: string }).text ?? inlineText((x as { content?: unknown }).content)) : '')).join('');
  if (c && typeof c === 'object' && Array.isArray((c as { rows?: unknown }).rows)) {
    return (c as { rows: { cells: unknown[] }[] }).rows.map((r) => r.cells.map((cell) => inlineText(cell && typeof cell === 'object' && !Array.isArray(cell) ? (cell as { content?: unknown }).content : cell)).join(' | ')).join('\n');
  }
  return '';
};
/** only a blank line counts as nothing; a block this version does not know never does */
const isBlankLine = (b: PageBlock) => b.type === 'paragraph' && !inlineText(b.content).trim() && !b.children?.length;

/** One line per block, for showing two versions side by side. */
export function pageLines(blocks: PageBlock[], depth = 0): string[] {
  return blocks.flatMap((b) => {
    const own = isWidget(b.type) ? [`▦ ${WIDGETS[b.type].title}`] : b.type === PLACEHOLDER ? ['▦ Block from a newer version'] : b.type === 'divider' ? ['———'] : inlineText(b.content).split('\n').filter((l) => l.trim());
    return [...own.map((l) => `${'  '.repeat(depth)}${l}`), ...pageLines(b.children ?? [], depth + 1)];
  });
}

/** Same page? The order of keys does not matter (the database does not keep it), nor does an empty `children`. */
export function samePage(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== undefined && !(k === 'children' && Array.isArray(x) && !x.length)).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, norm(x)]));
    return v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

// ---- blocks this version does not know ------------------------------------------

const wrap = (b: PageBlock): PageBlock => ({ id: b.id ?? crypto.randomUUID(), type: PLACEHOLDER, props: { data: JSON.stringify(b) }, children: [] });
const knownInline = (c: unknown, known: ReadonlySet<string>): boolean => {
  if (Array.isArray(c)) return c.every((x) => typeof x === 'string' || (!!x && typeof x === 'object' && known.has((x as { type: string }).type) && knownInline((x as { content?: unknown }).content, known)));
  return true;
};
/** Before a page goes into the editor: anything it could not show becomes a placeholder holding the original. */
export function hideUnknown(blocks: PageBlock[], known: ReadonlySet<string>, inline: ReadonlySet<string> = new Set(['text', 'link'])): PageBlock[] {
  return blocks.map((b) => (!known.has(b.type) || !knownInline(b.content, inline) ? wrap(b) : { ...b, children: hideUnknown(b.children ?? [], known, inline) }));
}
/** Before a page is stored: every placeholder turns back into the block it stood for. */
export function restoreUnknown(blocks: PageBlock[]): PageBlock[] {
  return blocks.flatMap((b) => {
    const children = restoreUnknown(b.children ?? []);
    if (b.type !== PLACEHOLDER) return [{ ...b, children }];
    try {
      const original = JSON.parse(String(b.props?.data)) as PageBlock;
      // anything nested under the placeholder in the meantime follows it, so it cannot get lost
      if (original && typeof original === 'object' && typeof original.type === 'string') return [original, ...children];
    } catch { /* not readable: keep the placeholder itself */ }
    return [{ ...b, children }];
  });
}

// ---- checking a page before it is stored ------------------------------------------

/** Throws on anything that is not a page. Widgets keep their settings and nothing else, so no live data can slip in. */
export function checkPage(input: unknown): PageBlock[] {
  if (!Array.isArray(input)) throw new Error('This is not a page.');
  // Postgres cannot store a NUL character or half of an emoji
  const text = JSON.stringify(input).replace(/(\\\\)|\\u(?:0000|d[89a-f][0-9a-f]{2})/g, (_m, pair: string | undefined) => pair ?? '');
  if (new TextEncoder().encode(text).length > MAX_PAGE_BYTES) throw new Error('This page is too long to save.');
  let count = 0;
  const walk = (list: unknown, depth: number): PageBlock[] => {
    if (!Array.isArray(list)) throw new Error('A block’s children must be a list.');
    if (depth > MAX_DEPTH) throw new Error('Blocks are nested too deeply.');
    return list.map((raw) => {
      const b = raw as PageBlock;
      if (++count > MAX_BLOCKS) throw new Error('This page has too many blocks.');
      if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.type !== 'string' || !b.type || b.type.length > 100) throw new Error('A block has no type.');
      if (b.id !== undefined && (typeof b.id !== 'string' || b.id.length > 100)) throw new Error('A block has a bad id.');
      if (b.props !== undefined && (!b.props || typeof b.props !== 'object' || Array.isArray(b.props))) throw new Error('A block has bad settings.');
      if (b.content !== undefined && b.content !== null && typeof b.content !== 'string' && typeof b.content !== 'object') throw new Error('A block has bad text.');
      const children = walk(b.children ?? [], depth + 1);
      if (!isWidget(b.type)) return { ...b, children };
      const d = WIDGETS[b.type], p = b.props ?? {};
      return { id: b.id, type: b.type, children, props: {
        areaId: typeof p.areaId === 'string' ? p.areaId.slice(0, 100) : '',
        filter: typeof p.filter === 'string' && (d.filters ? Object.hasOwn(d.filters, p.filter) : p.filter === '') ? p.filter : d.filter,
        limit: typeof p.limit === 'number' && Number.isInteger(p.limit) && p.limit > 0 && p.limit <= 500 ? p.limit : d.limit,
        collapsed: typeof p.collapsed === 'boolean' ? p.collapsed : d.collapsed,
        // kept only when the page has it, so an older page is stored just as it was
        ...(p.backgroundColor === undefined ? {} : { backgroundColor: COLOURS.includes(p.backgroundColor as Colour) ? p.backgroundColor : 'default' }),
        ...(p.view === undefined || !d.views ? {} : { view: p.view === 'board' ? 'board' : 'list' }),
      } };
    });
  };
  return walk(restoreUnknown(walk(JSON.parse(text), 0)), 0);
}

// ---- reset ------------------------------------------------------------------------

/** The default layout again, with every word kept. On an area the text follows the widgets; elsewhere it leads, as on a new page. */
export function resetPage(blocks: PageBlock[], id: string, type: PageOwner = 'area'): PageBlock[] {
  // widgets go, but text nested inside or under one stays
  const textOnly = (list: PageBlock[]): PageBlock[] => list.flatMap((b) => (isWidget(b.type) ? textOnly(b.children ?? []) : [{ ...b, children: textOnly(b.children ?? []) }]));
  const text = textOnly(blocks).filter((b) => !isBlankLine(b) && !(b.type === WHY && !inlineText(b.content).trim() && !b.children?.length));
  if (type !== 'area' && !START[type].why) return defaultPage(id, type, text);
  const why = text.find((b) => b.type === WHY), rest = text.filter((b) => b !== why);
  const fresh = defaultPage(id, type, type === 'area' ? [] : rest);
  return [why ?? fresh[0], ...fresh.slice(1, -1), ...(type === 'area' ? rest : []), fresh.at(-1)!];
}
