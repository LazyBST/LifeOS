'use client';
// Keeps the editor's hands off the widgets inside it.
//  * Clicks and keys inside a widget belong to the widget: they never move the cursor in the text, select the block or delete it.
//  * Backspace next to a widget selects it first. A second Backspace removes it. (By default one press deletes it at once.)
import { createExtension } from '@blocknote/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { PLACEHOLDER, isWidget } from '@/lib/page/doc';

const inWidget = (e: Event) => (e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement)?.closest('[data-widget]') ?? null;
const INTERACTIVE = 'a,button,input,select,textarea,label,[role="button"],[role="menuitem"],[tabindex]:not([tabindex="-1"])';
const guarded = (type: string) => isWidget(type) || type === PLACEHOLDER;

/** The editor leaves an event alone when this returns true; the widget still gets it. */
const leave = (_view: EditorView, e: Event) => !!inWidget(e);

export const widgetGuard = createExtension(({ editor }) => ({
  key: 'lifeosWidgetGuard',
  prosemirrorPlugins: [new Plugin({
    key: new PluginKey('lifeosWidgetGuard'),
    props: {
      handleDOMEvents: {
        mousedown: (_view, e) => {
          const widget = inWidget(e);
          if (!widget) return false;
          // a press on the widget's plain surface must not put the cursor somewhere in the text
          const hit = (e.target as Element).closest(INTERACTIVE);
          if (!hit || !widget.contains(hit)) e.preventDefault();
          return true;
        },
        click: leave, dblclick: leave, touchstart: leave, touchend: leave, keydown: leave, keyup: leave, keypress: leave, beforeinput: leave, compositionstart: leave, compositionupdate: leave, compositionend: leave,
        copy: leave, cut: leave, paste: leave, contextmenu: leave,
        dragstart: (_view, e) => { if (!inWidget(e)) return false; e.preventDefault(); return true; }, // a link inside a widget is not a block
      },
      handleKeyDown: (view, e) => {
        if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.metaKey || e.ctrlKey || e.altKey) return false;
        const { selection } = view.state;
        if (selection instanceof NodeSelection || !selection.empty) return false;
        const { $from } = selection, back = e.key === 'Backspace';
        if (back ? $from.parentOffset > 0 : $from.parentOffset < $from.parent.content.size) return false;
        const at = editor.getTextCursorPosition();
        if (back && at.block.type !== 'paragraph') return false; // a heading or list item turns into plain text first
        if (!back && at.block.children.length) return false;
        const next = back ? at.prevBlock : at.nextBlock;
        if (!next || !guarded(next.type)) return false;
        editor.setTextCursorPosition(next.id);
        return true;
      },
    },
  })],
}));
