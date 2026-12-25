'use client';
// The blocks a page can hold: BlockNote's own text blocks (no images or files for now), "Why", the LifeOS widgets, and the
// placeholder for a block this version does not know.
import { BlockNoteSchema, defaultBlockSpecs, defaultProps, type BlockNoteEditor } from '@blocknote/core';
import { createReactBlockSpec } from '@blocknote/react';
import { Lightbulb } from 'lucide-react';
import { PLACEHOLDER, WHY, WIDGETS, type PageBlock, type WidgetSettings, type WidgetType } from '@/lib/page/doc';
import { Widget } from './widgets';
import { WidgetBoundary } from './WidgetFrame';

type AnyEditor = BlockNoteEditor<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- BlockNote's schema generics

/** Copies a block, with new ids all the way down, and puts the copy under it. */
export function duplicate(editor: AnyEditor, id: string) {
  const b = editor.getBlock(id);
  if (!b) return;
  const fresh = (x: PageBlock): PageBlock => ({ type: x.type, props: x.props, content: x.content, children: (x.children ?? []).map(fresh) });
  editor.insertBlocks([fresh(b as unknown as PageBlock)] as never, id, 'after');
}

function widgetSpec<T extends WidgetType>(type: T) {
  const d = WIDGETS[type];
  return createReactBlockSpec(
    { type, propSchema: { areaId: { default: '' }, filter: { default: d.filter }, limit: { default: d.limit }, collapsed: { default: d.collapsed }, backgroundColor: defaultProps.backgroundColor, ...(d.views ? { view: { default: 'list' } } : {}) }, content: 'none' },
    {
      render: ({ block, editor }) => (
        <div data-widget={type} contentEditable={false} className="my-1 w-full min-w-0 cursor-default">
          <WidgetBoundary name={d.title}>
            <Widget
              type={type}
              settings={block.props as WidgetSettings}
              onSettings={(props) => editor.updateBlock(block.id, { props } as never)}
              actions={{ up: () => editor.moveBlocksUp(block.id), down: () => editor.moveBlocksDown(block.id), duplicate: () => duplicate(editor, block.id), remove: () => { editor.removeBlocks([block.id]); } }}
            />
          </WidgetBoundary>
        </div>
      ),
      // copied out of the app, a widget is only its name: never live data
      toExternalHTML: () => <p>[{d.title}]</p>,
    },
  )();
}

const why = createReactBlockSpec(
  { type: WHY, propSchema: { backgroundColor: defaultProps.backgroundColor }, content: 'inline' },
  { render: ({ contentRef }) => (
    <div data-panel className="my-1 flex w-full items-start gap-3 rounded-xl bg-accent/60 px-4 py-3">
      <span contentEditable={false} className="mt-1 shrink-0 select-none text-muted-foreground"><Lightbulb className="size-4" aria-hidden /></span>
      <div ref={contentRef} className="min-w-0 flex-1 text-base" />
    </div>
  ) },
)();

const unknown = createReactBlockSpec(
  { type: PLACEHOLDER, propSchema: { data: { default: '' } }, content: 'none' },
  { render: () => <div data-widget="unknown" contentEditable={false} className="my-1 w-full rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">This block comes from a newer version of LifeOS. It is kept safe and will show again there.</div>, toExternalHTML: () => <p>[Block from a newer version]</p> },
)();

const { image: _i, video: _v, audio: _a, file: _f, ...textBlocks } = defaultBlockSpecs;
void _i; void _v; void _a; void _f;

export const pageSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...textBlocks, [WHY]: why, [PLACEHOLDER]: unknown,
    lifeNext: widgetSpec('lifeNext'), lifeGoals: widgetSpec('lifeGoals'), lifeProjects: widgetSpec('lifeProjects'), lifeTasks: widgetSpec('lifeTasks'),
    lifeHabits: widgetSpec('lifeHabits'), lifeOverdue: widgetSpec('lifeOverdue'), lifeProgress: widgetSpec('lifeProgress'), lifeBoard: widgetSpec('lifeBoard'),
    lifeDates: widgetSpec('lifeDates'), lifeBooks: widgetSpec('lifeBooks'), lifeHabitDay: widgetSpec('lifeHabitDay'), lifeAlarm: widgetSpec('lifeAlarm'),
  },
});
export type PageEditorInstance = typeof pageSchema.BlockNoteEditor;
export const KNOWN_BLOCKS: ReadonlySet<string> = new Set(Object.keys(pageSchema.blockSpecs));
export const KNOWN_INLINE: ReadonlySet<string> = new Set(Object.keys(pageSchema.inlineContentSpecs));
