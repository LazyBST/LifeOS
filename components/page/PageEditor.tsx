'use client';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BlockNoteEditor } from '@blocknote/core';
import { SideMenuExtension, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core/extensions';
import { en } from '@blocknote/core/locales';
import {
  BlockColorsItem, DragHandleMenu, FormattingToolbar, FormattingToolbarController, RemoveBlockItem, SideMenu, SideMenuController, SuggestionMenuController, TableColumnHeaderItem, TableRowHeaderItem,
  getDefaultReactSlashMenuItems, getFormattingToolbarItems, useBlockNoteEditor, useComponentsContext, useCreateBlockNote, useEditorChange, useExtensionState, useUIMode, type DefaultReactSuggestionItem,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import './page.css';
import { ArrowDown, ArrowUp, Bell, BookOpen, CalendarClock, CheckSquare, Link2, CircleDot, Columns3, Flag, FolderKanban, History, Lightbulb, Repeat, TrendingUp } from 'lucide-react';
import { WHY, WIDGETS, hideUnknown, offeredOn, restoreUnknown, scopeKind, titleOf, widgetBlock, type PageBlock, type WidgetType } from '@/lib/page/doc';
import { widgetGuard } from './guard';
import { KNOWN_BLOCKS, KNOWN_INLINE, duplicate, pageSchema, type PageEditorInstance } from './schema';

/** How the page around the editor reads it and puts a stored version on screen. */
export type EditorHandle = { read: () => PageBlock[]; show: (blocks: PageBlock[]) => void };

const readable = (blocks: PageBlock[]) => { try { BlockNoteEditor.create({ schema: pageSchema, initialContent: blocks as never }); return true; } catch { return false; } };
/** Ready for the editor: unknown blocks become placeholders, and so does any single block the editor cannot read. */
function forEditor(blocks: PageBlock[]): PageBlock[] {
  const list = hideUnknown(blocks, KNOWN_BLOCKS, KNOWN_INLINE);
  if (!list.length) return [{ type: 'paragraph' }];
  return readable(list) ? list : list.map((b) => (readable([b]) ? b : hideUnknown([b], new Set())[0]));
}

const ICONS: Record<WidgetType, typeof Flag> = { lifeNext: CircleDot, lifeGoals: Flag, lifeProjects: FolderKanban, lifeTasks: CheckSquare, lifeHabits: Repeat, lifeOverdue: History, lifeProgress: TrendingUp, lifeBoard: Columns3, lifeDates: CalendarClock, lifeBooks: BookOpen, lifeHabitDay: Link2, lifeAlarm: Bell };
function lifeItems(editor: PageEditorInstance, scope: string): DefaultReactSuggestionItem[] {
  const put = (b: PageBlock) => { const { type, props } = b; insertOrUpdateBlockForSlashMenu(editor, { type, props } as never); };
  return [
    { title: 'Why', subtext: 'Why this matters, in your own words', aliases: ['why', 'reason', 'callout'], group: 'LifeOS', icon: <Lightbulb className="size-4" />, onItemClick: () => put({ type: WHY }) },
    ...(Object.keys(WIDGETS) as WidgetType[]).filter((t) => offeredOn(t, scopeKind(scope))).map((type) => { const d = WIDGETS[type], Icon = ICONS[type]; return { title: titleOf(type, scope), subtext: d.hint, aliases: ['lifeos', ...d.aliases], group: 'LifeOS', icon: <Icon className="size-4" />, onItemClick: () => put(widgetBlock(type, scope)) }; }),
  ];
}

/** The menu on a block's handle, with the moves a finger cannot drag. */
function BlockMenu() {
  const editor = useBlockNoteEditor(), Components = useComponentsContext()!;
  const id = useExtensionState(SideMenuExtension, { editor, selector: (s) => s?.blockId });
  const item = (label: string, run: (id: string) => void) => <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => { if (id && editor.getBlock(id)) run(id); }}>{label}</Components.Generic.Menu.Item>;
  return (
    <DragHandleMenu>
      {item('Move up', (b) => editor.moveBlocksUp(b))}
      {item('Move down', (b) => editor.moveBlocksDown(b))}
      {item('Duplicate', (b) => duplicate(editor, b))}
      <RemoveBlockItem>Delete</RemoveBlockItem>
      <BlockColorsItem>Colours</BlockColorsItem>
      <TableRowHeaderItem>Header row</TableRowHeaderItem>
      <TableColumnHeaderItem>Header column</TableColumnHeaderItem>
    </DragHandleMenu>
  );
}
const PageSideMenu = () => <SideMenu dragHandleMenu={BlockMenu} />;

/** The usual formatting buttons; above a phone's keyboard, also the moves for the block the cursor is in. */
function PageToolbar() {
  const editor = useBlockNoteEditor(), Components = useComponentsContext()!, phone = useUIMode() === 'mobile';
  const move = (up: boolean) => { const { block } = editor.getTextCursorPosition(); if (up) editor.moveBlocksUp(block.id); else editor.moveBlocksDown(block.id); };
  if (!phone) return <FormattingToolbar />;
  return (
    <FormattingToolbar>
      <Components.FormattingToolbar.Button key="up" className="bn-button" label="Move up" mainTooltip="Move up" icon={<ArrowUp className="size-4" />} onClick={() => move(true)} />
      <Components.FormattingToolbar.Button key="down" className="bn-button" label="Move down" mainTooltip="Move down" icon={<ArrowDown className="size-4" />} onClick={() => move(false)} />
      {getFormattingToolbarItems()}
    </FormattingToolbar>
  );
}

/** Follows the app's light or dark theme. */
function useDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const look = () => setDark(document.documentElement.classList.contains('dark'));
    const mo = new MutationObserver(look);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    look();
    return () => mo.disconnect();
  }, []);
  return dark;
}

export default function PageEditor({ scope, initial, embedded, onChange, onReady, handle }: { scope: string; /** part of a larger screen: no empty space under the text */ embedded?: boolean; initial: PageBlock[]; onChange: () => void; onReady: () => void; handle: RefObject<EditorHandle | null> }) {
  const dark = useDark(), quiet = useRef(false);
  const start = useMemo(() => forEditor(initial), []); // eslint-disable-line react-hooks/exhaustive-deps -- only the first content; later versions come through handle.show
  const editor = useCreateBlockNote({
    schema: pageSchema, initialContent: start as never, animations: false, extensions: [widgetGuard()],
    tables: { headers: true, splitCells: true, cellBackgroundColor: true, cellTextColor: true },
    dictionary: { ...en, color_picker: { ...en.color_picker, colors: { ...en.color_picker.colors, default: 'Default', gray: 'Grey' } }, placeholders: { ...en.placeholders, default: 'Write something, or type “/”', emptyDocument: 'Write something, or type “/”', [WHY]: 'Why does this matter to you?' } },
  });
  useEditorChange(() => { if (!quiet.current) onChange(); }, editor);
  useEffect(() => {
    handle.current = {
      read: () => restoreUnknown(editor.document as unknown as PageBlock[]),
      show: (blocks) => { quiet.current = true; try { editor.replaceBlocks(editor.document, forEditor(blocks) as never); } finally { quiet.current = false; } },
    };
    onReady();
  }, [editor, handle, onReady]);

  return (
    <div className="life-page" data-embedded={embedded || undefined}>
      <BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} formattingToolbar={false} slashMenu={false} sideMenu={false} filePanel={false} comments={false} emojiPicker={false}>
        <SuggestionMenuController triggerCharacter="/" shouldOpen={(s) => !s.selection.$from.parent.type.isInGroup('tableContent')} getItems={async (q) => filterSuggestionItems([...lifeItems(editor, scope), ...getDefaultReactSlashMenuItems(editor)], q)} />
        <SideMenuController sideMenu={PageSideMenu} />
        <FormattingToolbarController formattingToolbar={PageToolbar} />
      </BlockNoteView>
    </div>
  );
}
