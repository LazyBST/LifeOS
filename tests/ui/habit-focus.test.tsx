// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const { setDay, checkin, update, reorder } = vi.hoisted(() => ({ setDay: vi.fn(), checkin: vi.fn(), update: vi.fn(), reorder: vi.fn() }));
vi.mock('@/app/actions/habits', () => ({ setHabitDayAction: setDay, checkinHabitAction: checkin, updateHabitAction: update, createHabitAction: vi.fn(), archiveHabitAction: vi.fn(), reorderHabitsAction: reorder, moveHabitOccurrenceAction: vi.fn(), setHabitDayTimeAction: vi.fn() }));
vi.mock('@/app/actions/order', () => ({ saveOrderAction: vi.fn() }));
vi.mock('@/app/actions/tasks', () => ({ completeTaskAction: vi.fn(), reopenTaskAction: vi.fn(), updateTaskAction: vi.fn() }));
vi.mock('@/app/actions/google', () => ({ syncGoogleNowAction: vi.fn(), syncTodayAction: vi.fn() }));
vi.mock('@/app/actions/calevents', () => ({ updateEventAction: vi.fn(), undoEventEditAction: vi.fn(), createEventAction: vi.fn(), deleteEventAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { HabitRow, type HabitRowData } from '@/components/habits/HabitRow';
import { HabitBoard } from '@/components/habits/HabitBoard';
import { HabitForm } from '@/components/habits/HabitForm';
import { CalendarWeek } from '@/components/dashboard/CalendarWeek';
import type { HabitStatus } from '@/lib/domain/habits';
import type { FocusItem, WeekData } from '@/lib/domain/calweek';
import { addDays, istDate } from '@/lib/time';
import { weekStart } from '@/lib/domain/lifecal-math';

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
const today = '2026-12-25';
const row = (o: Partial<HabitRowData> = {}): HabitRowData => ({ id: 'h1', name: 'Gym', emoji: null, kind: 'boolean', target: 1, unit: null, value: 0, done: false, streak: 0, longest: 9, schedule: 'Every day', today, week: Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i - 6), due: true, done: i < 5, missed: false })), ...o });
const warning = () => screen.queryByText(/Never miss twice/);

beforeEach(() => { for (const f of [setDay, checkin, update, reorder]) f.mockReset().mockResolvedValue({ ok: true, data: {} }); sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a habit row', () => {
  it('a focus habit has a star, its best streak, and a warning that goes as soon as today is ticked', async () => {
    render(<HabitRow h={row({ focus: true, missedOn: '2026-12-24' })} />);
    expect(screen.getByLabelText('Focus habit')).toBeTruthy();
    expect(screen.getByText('best 9')).toBeTruthy();
    expect(warning()).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByLabelText(/Gym today/)); });
    expect(warning()).toBeNull();
  });
  it('names the day when the last scheduled one was not yesterday, and correcting that day clears the warning', async () => {
    render(<HabitRow h={row({ focus: true, missedOn: '2026-12-21', week: row().week.map((d) => ({ ...d, done: false })) })} />);
    expect(warning()?.textContent).toBe('Missed on Monday. Never miss twice.');
    await act(async () => { fireEvent.click(screen.getByTitle(/^2026-12-21/)); });
    expect(warning()).toBeNull();
  });
  it('any other habit looks as before, even after a missed day', () => {
    render(<HabitRow h={row()} />);
    expect(screen.queryByLabelText('Focus habit')).toBeNull();
    expect(screen.queryByText('best 9')).toBeNull();
    expect(warning()).toBeNull();
  });
});

describe('the habits board', () => {
  const st = (id: string, time_of_day: string, is_focus = false) => ({ id, name: id, time_of_day, is_focus }) as unknown as HabitStatus;
  it('puts focus habits first in their own section, in the given order, and only there', () => {
    const list = [st('Late', 'evening', true), st('Early', 'morning', true), st('Read', 'morning')];
    render(<HabitBoard initialStatuses={list} areas={[]} rows={Object.fromEntries(list.map((s) => [s.id, row({ id: s.id, name: s.id, focus: s.is_focus })]))} />);
    const heads = screen.getAllByRole('heading', { level: 2 });
    expect(heads.map((h) => h.textContent?.trim())).toEqual(['★ Focus (2)', 'Morning (1)', 'Afternoon', 'Evening', 'No Type']);
    const names = within(heads[0].parentElement!).getAllByTitle('Details').filter((b) => b.textContent !== '⋯').map((b) => b.textContent);
    expect(names).toEqual(['★Late', '★Early']);
    expect(screen.getAllByText('Read')).toHaveLength(1);
  });
  it('has no Focus section when there are no focus habits', () => {
    render(<HabitBoard initialStatuses={[st('Read', 'morning')]} areas={[]} rows={{ Read: row({ id: 'Read' }) }} />);
    expect(screen.queryByText(/Focus/)).toBeNull();
  });
});

describe('the habit edit screen', () => {
  const habit = { id: 'h1', name: 'Gym', time_of_day: 'any', kind: 'boolean', target_value: 1, days_of_week: null, area_id: null, is_focus: false } as never;
  const open = () => render(<HabitForm open onOpenChange={() => undefined} mode="edit" habit={habit} areas={[]} onSaved={() => undefined} />);
  it('has a Focus habit toggle that is saved', async () => {
    open();
    fireEvent.click(screen.getByRole('switch', { name: 'Focus habit' }));
    await act(async () => { fireEvent.click(screen.getByText('Save changes')); });
    expect(update).toHaveBeenCalledWith('h1', expect.objectContaining({ is_focus: true }));
  });
  it('sends nothing about focus when it was not changed', async () => {
    open();
    await act(async () => { fireEvent.click(screen.getByText('Save changes')); });
    expect(update.mock.calls[0][1]).not.toHaveProperty('is_focus');
  });
});

describe('the calendar', () => {
  const day = istDate(), ws = weekStart(day);
  const f = (id: string, o: Partial<FocusItem> = {}): FocusItem => ({ id, title: id, emoji: null, date: day, time: null, done: false, missed: false, skipped: false, streak: 2, best: 7, missedOn: null, warn: false, ...o });
  const week = (): WeekData => ({ weekStart: ws, blocks: [], allDay: [], bars: [], sync: null, focus: [f('Gym', { warn: true, missedOn: addDays(day, -1), streak: 0 }), f('Read', { done: true })], untimed: [
    { kind: 'habit', id: 'Gym', title: 'Gym', date: day, done: false, focus: true }, { kind: 'habit', id: 'Floss', title: 'Floss', date: day, done: false }] });
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true, data: week() }) }))));

  const day1 = async (w = week()) => { vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true, data: w }) }))); localStorage.setItem('lifeos:cal:mode', 'day'); render(<CalendarWeek initial={w} />); return screen.findByRole('region', { name: 'Focus habits' }); };
  const names = () => [...document.querySelectorAll('[data-focus-habit]')].map((e) => e.getAttribute('data-focus-habit'));

  it('day view: one slim line in the saved order, without headings, counts or the warning sentence', async () => {
    const line = await day1({ ...week(), focus: [f('Gym', { warn: true, missedOn: addDays(day, -1), streak: 0 }), f('Read', { done: true }), f('Walk', { streak: 4 }), f('Rest', { skipped: true })] });
    expect(names()).toEqual(['Gym', 'Walk']); // done and skipped ones are not on it
    expect(line.textContent).toBe('Gym🔥0Walk🔥4');
    expect(line.querySelector('h1,h2,h3')).toBeNull(); expect(warning()).toBeNull();
    expect(within(line).getAllByRole('img', { name: 'Missed last time' })).toHaveLength(1);
    expect(screen.queryByLabelText('Drag to reorder')).toBeNull();
    expect(line.compareDocumentPosition(screen.getByText('Schedule')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('one tap marks it done with an Undo; then it leaves the line and shows below, where it can be unticked', async () => {
    const w = { ...week(), focus: [f('Gym'), f('Walk')] }, line = await day1(w);
    expect(screen.getAllByText('Gym')).toHaveLength(1); // on the line, so not repeated below
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    w.focus[0].done = true; w.untimed[0].done = true; // what the server answers from now on
    await act(async () => { fireEvent.click(within(line).getByRole('checkbox', { name: 'Gym: mark as done' })); });
    expect(setDay).toHaveBeenCalledWith('Gym', day, 'done', { quiet: true });
    expect(within(line).getByRole('checkbox', { name: 'Gym: done' })).toBeTruthy(); expect(within(line).getByText('Undo')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(3500); });
    vi.useRealTimers();
    expect(names()).toEqual(['Walk']);
    expect(screen.getByLabelText(/^Gym: tap to change/)).toBeTruthy();
  });
  it('Undo puts back what was there: nothing, a missed mark, or a part count', async () => {
    const line = await day1({ ...week(), focus: [f('A'), f('B', { missed: true }), f('C', { value: 2 })] });
    for (const n of ['A', 'B', 'C']) { await act(async () => { fireEvent.click(within(line).getByRole('checkbox', { name: `${n}: mark as done`, hidden: true })); }); await act(async () => { fireEvent.click(within(line).getByText('Undo')); }); }
    expect(setDay.mock.calls.map((c) => [c[0], c[2]])).toEqual([['A', 'done'], ['A', 'clear'], ['B', 'done'], ['B', 'missed'], ['C', 'done']]);
    expect(checkin).toHaveBeenCalledWith('C', { date: day, value: 2 }, { quiet: true });
    expect(names()).toEqual(['A', 'B', 'C']);
  });
  it('a tick that cannot be saved goes back at once', async () => {
    setDay.mockResolvedValue({ ok: false, error: 'No.' });
    const line = await day1({ ...week(), focus: [f('Gym')] });
    await act(async () => { fireEvent.click(within(line).getByRole('checkbox')); });
    expect(within(line).getByRole('checkbox', { name: 'Gym: mark as done' })).toBeTruthy(); expect(within(line).queryByText('Undo')).toBeNull();
  });
  it('tapping the name opens the same menu; no line when all are done, or on a day still to come', async () => {
    const line = await day1({ ...week(), focus: [f('Gym')] });
    fireEvent.click(within(line).getByText('Gym'));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['✓ Mark done', '✕ Mark missed', '– Skip this day', '→ Move to tomorrow', '↗ Open habit']);
    cleanup();
    localStorage.setItem('lifeos:cal:mode', 'day'); render(<CalendarWeek initial={{ ...week(), focus: [f('Gym', { done: true })] }} />);
    expect(screen.queryByRole('region', { name: 'Focus habits' })).toBeNull();
    cleanup(); sessionStorage.setItem('lifeos:cal:focus', addDays(day, 1));
    render(<CalendarWeek initial={{ ...week(), focus: [f('Gym', { date: addDays(day, 1) })] }} />);
    expect(screen.queryByRole('region', { name: 'Focus habits' })).toBeNull();
  });
  it('the empty tick circle has a colour of its own, so it can be seen without a mouse over it', async () => {
    await day1();
    const ring = screen.getByLabelText(/^Floss: tap to change/).querySelector('span')!;
    expect(ring.className).toMatch(/border-foreground/); expect(ring.className).not.toMatch(/border-current/);
  });
  it('week view: no section, but a focus habit wears the star and others keep the repeat mark', () => {
    localStorage.setItem('lifeos:cal:mode', 'week');
    render(<CalendarWeek initial={week()} />);
    expect(screen.queryByRole('region', { name: 'Focus habits' })).toBeNull();
    expect(screen.getAllByLabelText('Focus habit')).toHaveLength(1);
    expect(screen.getAllByTestId('habit-mark')).toHaveLength(1);
  });
});
