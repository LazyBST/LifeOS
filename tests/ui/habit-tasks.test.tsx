// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { link, unlink, setHide } = vi.hoisted(() => ({ link: vi.fn(), unlink: vi.fn(), setHide: vi.fn() }));
vi.mock('@/app/actions/habit-tasks', () => ({ linkTaskToHabitAction: link, unlinkTaskFromHabitAction: unlink, setHideLinkedHabitsAction: setHide }));
vi.mock('@/app/actions/habits', () => ({ setHabitDayAction: vi.fn(), reorderHabitsAction: vi.fn(), moveHabitOccurrenceAction: vi.fn(), setHabitDayTimeAction: vi.fn() }));
vi.mock('@/app/actions/order', () => ({ saveOrderAction: vi.fn() }));
vi.mock('@/app/actions/tasks', () => ({ completeTaskAction: vi.fn(), reopenTaskAction: vi.fn(), updateTaskAction: vi.fn() }));
vi.mock('@/app/actions/google', () => ({ syncGoogleNowAction: vi.fn(), syncTodayAction: vi.fn() }));
vi.mock('@/app/actions/calevents', () => ({ updateEventAction: vi.fn(), undoEventEditAction: vi.fn(), createEventAction: vi.fn(), deleteEventAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { TaskHabitDayControl } from '@/components/tasks/TaskHabitDayControl';
import { CalendarWeek } from '@/components/dashboard/CalendarWeek';
import type { WeekData } from '@/lib/domain/calweek';
import { istDate } from '@/lib/time';
import { weekStart } from '@/lib/domain/lifecal-math';

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
beforeEach(() => { for (const f of [link, unlink, setHide]) f.mockReset().mockResolvedValue({ ok: true, data: null }); sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const options = [{ id: 'd', name: 'Daily', days: null }, { id: 'm', name: 'MWF', days: [1, 3, 5] }];

describe('the task page control', () => {
  it('links a task that has a day to a habit on that day', async () => {
    render(<TaskHabitDayControl taskId="t" day="2026-12-25" today="2026-12-25" linked={null} options={options} />);
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect((screen.getByText('Link') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Habit'), { target: { value: 'm' } });
    await act(async () => { fireEvent.click(screen.getByText('Link')); });
    expect(link).toHaveBeenCalledWith('m', 't', '2026-12-25');
  });
  it('asks for the day when the task has none, and offers only habits scheduled then', () => {
    render(<TaskHabitDayControl taskId="t" day={null} today="2026-12-25" linked={null} options={options} />);
    expect(screen.getByText('MWF')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-26' } }); // Saturday
    expect(screen.queryByText('MWF')).toBeNull();
    expect(screen.getByText('Daily')).toBeTruthy();
  });
  it('says what a linked task counts for, and unlinks it', async () => {
    render(<TaskHabitDayControl taskId="t" day="2026-12-25" today="2026-12-25" linked={{ habit: 'Daily', date: '2026-12-25', ticked: true }} options={[]} />);
    expect(screen.getByText(/Counts for/).textContent).toMatch(/Daily on .*ticked/);
    await act(async () => { fireEvent.click(screen.getByText('Unlink')); });
    expect(unlink).toHaveBeenCalledWith('t');
  });
});

describe('the calendar', () => {
  const day = istDate();
  const week = (hideLinked: boolean): WeekData => ({ weekStart: weekStart(day), blocks: [], allDay: [], bars: [], sync: null, hideLinked, untimed: [{ kind: 'task', id: 't', title: 'Sheet 4', date: day, done: false, ...(hideLinked ? { countsFor: { habit: 'DSA', ticked: true } } : {}) }, { kind: 'task', id: 'u', title: 'Other', date: day, done: false }] });
  it('puts a small badge with the habit\'s name on the linked task only, and the setting can be switched off', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true, data: week(false) }) })));
    render(<CalendarWeek initial={week(true)} />);
    expect(screen.getAllByTestId('counts-for').map((b) => b.textContent)).toEqual(['↻ DSA ✓']);
    fireEvent.click(screen.getByText(/Tools/));
    const item = screen.getByRole('menuitemcheckbox', { name: /Linked tasks replace habits/ });
    expect(item.getAttribute('aria-checked')).toBe('true');
    await act(async () => { fireEvent.click(item); });
    expect(setHide).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('counts-for')).toBeNull(); // redrawn with the setting off
  });
});
