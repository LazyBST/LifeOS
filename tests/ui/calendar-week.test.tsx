// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WeekData } from '@/lib/domain/calweek';
import { addDays, istDate } from '@/lib/time';
import { weekStart as mondayOf } from '@/lib/domain/lifecal-math';

const completeTaskAction = vi.fn();
const reopenTaskAction = vi.fn();
vi.mock('@/app/actions/tasks', () => ({ completeTaskAction: (...a: unknown[]) => completeTaskAction(...a), reopenTaskAction: (...a: unknown[]) => reopenTaskAction(...a), updateTaskAction: vi.fn() }));
vi.mock('@/app/actions/habits', () => ({ moveHabitOccurrenceAction: vi.fn(), setHabitDayAction: vi.fn(), setHabitDayTimeAction: vi.fn() }));
vi.mock('@/app/actions/google', () => ({ syncGoogleNowAction: vi.fn(), syncTodayAction: vi.fn() }));
vi.mock('@/app/actions/calevents', () => ({ updateEventAction: vi.fn(), undoEventEditAction: vi.fn(), createEventAction: vi.fn(), deleteEventAction: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { CalendarWeek } from '@/components/dashboard/CalendarWeek';

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

const today = istDate();
const ws = mondayOf(today);
const week = (weekStart: string, title = 'Write report', done = false): WeekData => ({ weekStart, blocks: [], allDay: [], bars: [], sync: null, untimed: [{ kind: 'task', id: 't1', title, date: weekStart, done, href: '/tasks/t1' }] });

let served: Record<string, WeekData> = {};
const fetchMock = vi.fn(async (url: string) => {
  const w = new URL(url, 'http://x').searchParams.get('ws')!;
  return { json: async () => ({ ok: true, data: served[w] ?? week(w, `Week of ${w}`) }) } as Response;
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear(); completeTaskAction.mockReset(); reopenTaskAction.mockReset();
  served = {};
  try { sessionStorage.clear(); localStorage.clear(); } catch {}
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the calendar feels instant', () => {
  it('shows the week that came with the page without asking for it again', async () => {
    render(<CalendarWeek initial={week(ws)} />);
    expect(screen.getByText('Write report')).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ticking a task changes it on screen before the server answers, with no "loading", then refreshes quietly once', async () => {
    let finish!: () => void;
    completeTaskAction.mockReturnValue(new Promise((r) => { finish = () => r({ ok: true, data: {} }); }));
    served[ws] = week(ws, 'Write report', true);
    render(<CalendarWeek initial={week(ws)} />);
    fireEvent.click(screen.getByLabelText('Complete Write report'));
    expect(screen.getByLabelText('Reopen Write report')).toBeTruthy(); // changed at once
    expect(screen.queryByText('loading…')).toBeNull();
    expect(completeTaskAction).toHaveBeenCalledWith('t1', { quiet: true }); // and the server is told not to redraw the page
    expect(fetchMock).not.toHaveBeenCalled(); // no refresh while the save is still running
    await act(async () => { finish(); await new Promise((r) => setTimeout(r, 20)); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Reopen Write report')).toBeTruthy();
    expect(screen.queryByText('loading…')).toBeNull();
  });

  it('a refresh that was already on its way never undoes an edit made after it started', async () => {
    let finish!: () => void;
    completeTaskAction.mockReturnValue(new Promise((r) => { finish = () => r({ ok: true, data: {} }); }));
    let release!: () => void;
    fetchMock.mockImplementationOnce(() => new Promise((r) => { release = () => r({ json: async () => ({ ok: true, data: week(ws, 'Write report', false) }) } as Response); }));
    render(<CalendarWeek initial={week(ws)} />);
    // a slow background refresh (from returning to the tab) is in flight...
    await act(async () => { window.dispatchEvent(new Event('lifeos:changed')); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // ...you tick the task...
    fireEvent.click(screen.getByLabelText('Complete Write report'));
    expect(screen.getByLabelText('Reopen Write report')).toBeTruthy();
    // ...the old refresh arrives still showing the task open: it must be ignored
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByLabelText('Reopen Write report')).toBeTruthy();
    served[ws] = week(ws, 'Write report', true);
    await act(async () => { finish(); await new Promise((r) => setTimeout(r, 20)); });
    await waitFor(() => expect(screen.getByLabelText('Reopen Write report')).toBeTruthy());
  });

  it('a week already seen opens at once, and going forward quietly fetches the next ones', async () => {
    served[addDays(ws, 7)] = week(addDays(ws, 7), 'Next week task');
    render(<CalendarWeek initial={week(ws)} />);
    fireEvent.click(screen.getByLabelText('Next week'));
    await waitFor(() => expect(screen.getByText('Next week task')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Previous week'));
    expect(screen.getByText('Write report')).toBeTruthy(); // from memory, no waiting
    expect(screen.queryByText('loading…')).toBeNull();
  });

  it('comes back to the day you were on after a reload', async () => {
    sessionStorage.setItem('lifeos:cal:focus', addDays(today, 7));
    render(<CalendarWeek initial={week(ws)} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`ws=${mondayOf(addDays(today, 7))}`), expect.anything()));
  });

  it('tells a habit from a task by one faint repeat mark before its name, and nothing else about the look changes', () => {
    const d = week(ws);
    d.untimed.push({ kind: 'habit', id: 'h1', title: 'Stretch', date: ws, done: false, color: '#10b981' });
    d.untimed[0] = { ...d.untimed[0], color: '#10b981' } as WeekData['untimed'][number];
    render(<CalendarWeek initial={d} />);
    const habit = screen.getByLabelText(/Stretch: tap to change/).closest('div[style]') as HTMLElement;
    const task = screen.getByLabelText('Complete Write report').closest('div[style]') as HTMLElement;
    expect(habit.querySelector('[data-testid="habit-mark"]')?.textContent).toBe('↻');
    expect(task.querySelector('[data-testid="habit-mark"]')).toBeNull();
    // same round tick and same solid coloured edge for both
    expect(screen.getByLabelText('Complete Write report').firstElementChild!.className).toMatch(/rounded-full/);
    expect(screen.getByLabelText(/Stretch: tap to change/).firstElementChild!.className).toMatch(/rounded-full/);
    expect(habit.style.borderLeft).toMatch(/solid/);
    expect(task.style.borderLeft).toMatch(/solid/);
  });
});
