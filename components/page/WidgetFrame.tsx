'use client';
import { Component, useState, type ReactNode } from 'react';
import { COLORS_DARK_MODE_DEFAULT, COLORS_DEFAULT } from '@blocknote/core';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { COLOURS, LIMITS, WIDGETS, scopeKind, titleOf, type WidgetSettings, type WidgetType } from '@/lib/page/doc';

export type WidgetActions = { up: () => void; down: () => void; duplicate: () => void; remove: () => void };

/** A widget that breaks shows this in its own place; the page, the other widgets and typing carry on. */
export class WidgetBoundary extends Component<{ children: ReactNode; name: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error(`Widget “${this.props.name}” failed`, e); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Problem text="This widget ran into a problem. The rest of the page is fine." onRetry={() => this.setState({ failed: false })} />;
  }
}

export function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return <p role="alert" className="py-1 text-sm text-muted-foreground">{text} <button type="button" onClick={onRetry} className="text-foreground underline underline-offset-2">Try again</button></p>;
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-1 text-sm text-muted-foreground">{children}</p>;
export const Loading = () => <div role="status" aria-label="Loading" className="space-y-2.5 py-1.5">{['w-3/5', 'w-4/5', 'w-2/5'].map((w) => <div key={w} className={`h-3.5 animate-pulse rounded bg-muted ${w}`} />)}</div>;

/** "Show more" adds to what the setting shows, for this visit only. */
export function useShown(limit: number): [number, () => void] {
  const [extra, setExtra] = useState(0);
  return [limit + extra, () => setExtra((n) => n + Math.max(10, limit))];
}
export function More({ total, shown, onMore }: { total: number; shown: number; onMore: () => void }) {
  if (total <= shown) return null;
  return <button type="button" onClick={onMore} className="mt-1 rounded-md px-1.5 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Show more ({total - shown})</button>;
}

const colourName = (c: string) => (c === 'gray' ? 'Grey' : c[0].toUpperCase() + c.slice(1));
/** Each colour as it will look in the theme that is on now. */
function Swatch({ colour }: { colour: string }) {
  const set = document.documentElement.classList.contains('dark') ? COLORS_DARK_MODE_DEFAULT : COLORS_DEFAULT;
  return <span aria-hidden className="size-4 shrink-0 rounded border border-foreground/15" style={{ background: set[colour]?.background }} />;
}

/** The title line, the fold, and the small menu every widget shares. */
export function WidgetFrame({ type, settings, onSettings, actions, count, extra, children }: {
  type: WidgetType; settings: WidgetSettings; onSettings: (patch: Partial<WidgetSettings>) => void; actions: WidgetActions; count?: ReactNode; /** shown at the right of the title line */ extra?: ReactNode; children: ReactNode;
}) {
  const known = WIDGETS[type], open = !settings.collapsed, title = titleOf(type, settings.areaId);
  // linked habits are all shown: there is nothing to filter or count
  const def = type === 'lifeHabits' && !['area', 'journal'].includes(scopeKind(settings.areaId)) ? { ...known, filters: undefined, counted: false } : known;
  const [near, setNear] = useState(false);
  return (
    <section aria-label={title} data-panel className="group/widget w-full min-w-0 rounded-xl px-3 py-2 transition-colors sm:px-4 sm:py-3">
      <div className="flex min-h-8 items-center gap-1">
        <button type="button" onClick={() => onSettings({ collapsed: open })} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium">
          <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
          <span className="truncate">{title}</span>
          {def.filters && settings.filter !== def.filter && <span className="shrink-0 text-xs font-normal text-muted-foreground">· {def.filters[settings.filter]}</span>}
          {count != null && <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{count}</span>}
        </button>
        {open && extra}
        <DropdownMenu onOpenChange={setNear}>
          <DropdownMenuTrigger aria-label={`${title} options`} className={`flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:size-10 ${near ? 'opacity-100' : 'opacity-0 group-hover/widget:opacity-100'}`}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48 [@media(pointer:coarse)]:[&_[role^=menuitem]]:py-2">
            {def.filters && <>
              <DropdownMenuGroup><DropdownMenuLabel>Show</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={settings.filter} onValueChange={(v) => onSettings({ filter: String(v) })}>{Object.entries(def.filters).map(([k, label]) => <DropdownMenuRadioItem key={k} value={k}>{label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
              </DropdownMenuGroup><DropdownMenuSeparator /></>}
            {def.counted && <>
              <DropdownMenuGroup><DropdownMenuLabel>How many</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={settings.limit} onValueChange={(v) => onSettings({ limit: Number(v) })}>{LIMITS.map((n) => <DropdownMenuRadioItem key={n} value={n}>{n}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
              </DropdownMenuGroup><DropdownMenuSeparator /></>}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Swatch colour={settings.backgroundColor ?? 'default'} />Colour</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-40 [@media(pointer:coarse)]:[&_[role^=menuitem]]:py-2">
                <DropdownMenuRadioGroup value={settings.backgroundColor ?? 'default'} onValueChange={(v) => onSettings({ backgroundColor: String(v) })}>{COLOURS.map((c) => <DropdownMenuRadioItem key={c} value={c}><Swatch colour={c} />{colourName(c)}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onClick={() => onSettings({ collapsed: open })}>{open ? 'Collapse' : 'Expand'}</DropdownMenuItem>
            <DropdownMenuItem onClick={actions.up}>Move up</DropdownMenuItem>
            <DropdownMenuItem onClick={actions.down}>Move down</DropdownMenuItem>
            <DropdownMenuItem onClick={actions.duplicate}>Duplicate</DropdownMenuItem>
            <DropdownMenuItem onClick={actions.remove}>Remove from page</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open && <div className="pt-1">{children}</div>}
    </section>
  );
}
