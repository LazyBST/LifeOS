import fs from 'node:fs';
import { COLORS_DARK_MODE_DEFAULT, COLORS_DEFAULT } from '@blocknote/core';
import { describe, expect, it } from 'vitest';
import { COLOURS } from '@/lib/page/doc';

const css = fs.readFileSync('components/page/page.css', 'utf8'), app = fs.readFileSync('app/globals.css', 'utf8');
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const root = (dark: boolean, name: string) => (dark ? app.slice(app.indexOf('.dark {')) : app.slice(app.indexOf(':root {'))).match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1];
/** what page.css sets on a coloured panel */
const panel = (dark: boolean, name: string) => css.split('\n').find((l) => l.startsWith(`${dark ? '.dark ' : ''}.life-page .bn-block-content[data-background-color] [data-panel] { --muted-foreground`))!.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1];

it('offers exactly the editor’s own colours, plus none, and has a style for each', () => {
  expect([...COLOURS]).toEqual(['default', ...Object.keys(COLORS_DEFAULT)]);
  for (const c of COLOURS.slice(1)) expect(css).toContain(`[data-background-color='${c}'] [data-panel] { --tint: var(--bn-highlight-${c}-background); }`);
});

describe.each([['light', false, COLORS_DEFAULT], ['dark', true, COLORS_DARK_MODE_DEFAULT]] as const)('on every colour in the %s theme', (_n, dark, set) => {
  it.each(Object.keys(set))('%s: text, grey labels, bars and ticks are easy to tell apart from it', (c) => {
    const bg = set[c].background;
    expect(contrast(root(dark, 'foreground'), bg), 'text').toBeGreaterThan(7);
    expect(contrast(panel(dark, 'muted-foreground'), bg), 'grey labels').toBeGreaterThan(4.5);
    expect(contrast(panel(dark, 'primary'), bg), 'progress bars').toBeGreaterThan(3);
  });
});
