// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/app/actions/calweek', () => ({ getCalendarWeekAction: vi.fn(async () => ({ ok: true, data: { blocks: [], allDay: [], bars: [], untimed: [], sync: null, weekStart: '2026-10-26' } })) }));
vi.mock('@/app/actions/pomodoro', () => ({
  logPomodoroSegmentAction: vi.fn(async () => ({ ok: true, data: null })),
  focusDayAction: vi.fn(async () => ({ ok: true, data: { date: '2026-10-26', ready: true, segments: [], plannedWorkMin: 0, summary: { workSessions: 0, workStarted: 0, pauses: 0, pausedSec: 0, workSec: 0, breakSec: 0, allottedSec: 0, coverage: null, focusShare: null }, week: [] } })),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

import { PomodoroRoot } from '@/components/pomodoro/PomodoroRoot';

// a stand-in for /api/pomodoro/run: one shared timer with a version number
let server: { timer: unknown; ver: number; saves: { timer: { status?: string } | null; baseVer: number }[] };
beforeEach(() => {
  server = { timer: null, ver: 0, saves: [] };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const received = Date.now();
    let body: Record<string, unknown>;
    if (init?.method === 'POST') {
      const req = JSON.parse(String(init.body)) as { timer: { status?: string } | null; baseVer: number; op: string };
      server.saves.push({ timer: req.timer, baseVer: req.baseVer });
      if (req.baseVer !== server.ver) body = { ok: false, doc: { timer: server.timer, ver: server.ver } };
      else { server.timer = req.timer; server.ver += 1; body = { ok: true, ver: server.ver }; }
    } else body = { ok: true, timer: server.timer, ver: server.ver };
    return { ok: true, json: async () => ({ ...body, received, sent: Date.now() }) } as Response;
  }));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

describe('PomodoroRoot', () => {
  it('shows a timer that was started on another device and saves what you do to the shared copy', async () => {
    const remote = { runId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', cfg: { workMin: 25, breakMin: 5, repeats: null }, phase: 'work', cycle: 1, phaseStartedAt: Date.now() - 5 * 60_000, pausedAt: null, pausedMs: 0, pauses: 0, label: 'Laptop task', status: 'running', doneWork: 0, focusedSec: 0 };
    server.timer = remote; server.ver = 7;
    render(<PomodoroRoot />);
    await act(async () => {});
    await screen.findByLabelText('Open the timer'); // the round timer appears on this device
    fireEvent.click(screen.getByLabelText('Open the timer'));
    fireEvent.click(await screen.findByLabelText('Pause'));
    await act(async () => {});
    expect(server.saves.at(-1)?.timer?.status).toBe('paused');
    expect(server.saves.at(-1)?.baseVer).toBe(7); // saved on top of the version it saw
    expect(server.ver).toBe(8);
  });
  it('shows the clock icon, asks for work, break and repeats, then runs, pauses and stops', async () => {
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('Start a Pomodoro'));
    await screen.findByText('How long is a work session?');
    screen.getByText('How long is a break?');
    screen.getByText('Until I stop');
    fireEvent.click(screen.getByText('Repeat a set number'));
    fireEvent.click(screen.getByText('Start'));
    await act(async () => {});
    screen.getByText('25:00');
    screen.getByText(/Focus 1 of 4/);
    fireEvent.click(screen.getByLabelText('Pause'));
    screen.getByLabelText('Resume');
    expect(JSON.parse(localStorage.getItem('lifeos:pomo:timer2')!).timer.status).toBe('paused');
    fireEvent.click(screen.getByLabelText('Full screen'));
    await screen.findByLabelText('Exit full screen');
    fireEvent.click(screen.getByLabelText('Exit full screen'));
    fireEvent.click(screen.getByLabelText('Stop'));
    await screen.findByLabelText('Start a Pomodoro');
    expect(JSON.parse(localStorage.getItem('lifeos:pomo:timer2')!).timer).toBeNull();
  });
  it('can be hidden and brought back', async () => {
    render(<PomodoroRoot />);
    await act(async () => {});
    act(() => { window.dispatchEvent(new CustomEvent('lifeos:pomodoro', { detail: 'hide' })); });
    expect(screen.queryByLabelText('Start a Pomodoro')).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent('lifeos:pomodoro', { detail: 'show' })); });
    screen.getByLabelText('Start a Pomodoro');
  });

  it('while setting up it shows when the whole run would end, and updates as the numbers change', async () => {
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('Start a Pomodoro'));
    await screen.findByText('How long is a work session?');
    expect(screen.getByTestId('planned-end').textContent).toMatch(/No end time/); // "until I stop" is the default
    fireEvent.click(screen.getByText('Repeat a set number'));
    const inputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    const [work, brk, times] = inputs;
    fireEvent.change(work, { target: { value: '50' } });
    fireEvent.change(brk, { target: { value: '10' } });
    fireEvent.change(times, { target: { value: '3' } });
    const text = screen.getByTestId('planned-end').textContent!;
    expect(text).toMatch(/2 h 50 min in all/); // 3 x 50 + 2 breaks of 10, no break after the last
    expect(text).toMatch(/3 × 50 min of work with 10 min breaks/);
    expect(text).toMatch(/ends about \d{1,2}:\d{2} (am|pm)/);
    fireEvent.change(times, { target: { value: '1' } });
    expect(screen.getByTestId('planned-end').textContent).toMatch(/50 min in all/);
  });
  it('while it runs it shows when it started and when it should end, and the end moves when focus is extended', async () => {
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('Start a Pomodoro'));
    await screen.findByText('How long is a work session?');
    fireEvent.click(screen.getByText('Repeat a set number'));
    const [work, brk, times] = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    fireEvent.change(work, { target: { value: '25' } }); fireEvent.change(brk, { target: { value: '5' } }); fireEvent.change(times, { target: { value: '2' } });
    fireEvent.click(screen.getByText('Start'));
    await act(async () => {});
    const before = screen.getByTestId('timeline').textContent!;
    expect(before).toMatch(/^Started \d{1,2}:\d{2} (am|pm) · ends about \d{1,2}:\d{2} (am|pm)$/);
    const endOf = (t: string) => t.split('ends about ')[1];
    fireEvent.click(screen.getByLabelText('Extend the focus session by 20 minutes'));
    await act(async () => {});
    const after = screen.getByTestId('timeline').textContent!;
    expect(endOf(after)).not.toBe(endOf(before)); // 20 minutes later
    fireEvent.click(screen.getByLabelText('Pause'));
    expect(screen.getByTestId('timeline').textContent).toMatch(/\(moves while paused\)/);
  });

  it('shows the start for a timer that began before start times were saved: exact in the first session, "about" later', async () => {
    const base = { runId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', cfg: { workMin: 25, breakMin: 5, repeats: 4 }, phase: 'work', pausedAt: null, pausedMs: 0, pauses: 0, label: 'x', status: 'running' };
    server.timer = { ...base, cycle: 1, phaseStartedAt: Date.now() - 5 * 60_000 }; server.ver = 1;
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(await screen.findByLabelText('Open the timer'));
    expect((await screen.findByTestId('timeline')).textContent).toMatch(/^Started \d{1,2}:\d{2} (am|pm) · ends about/);
    cleanup(); localStorage.clear();
    server.timer = { ...base, cycle: 3, phaseStartedAt: Date.now() - 5 * 60_000 }; server.ver = 2;
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(await screen.findByLabelText('Open the timer'));
    expect((await screen.findByTestId('timeline')).textContent).toMatch(/^Started about \d{1,2}:\d{2} (am|pm) · ends about/);
  });

  it('the setup form scrolls on a short screen and keeps the Start button in reach', async () => {
    render(<PomodoroRoot />);
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('Start a Pomodoro'));
    await screen.findByText('How long is a work session?');
    const dialog = document.querySelector('[data-slot="dialog-content"]') as HTMLElement;
    expect(dialog.className).toMatch(/max-h-\[92dvh\]/);
    expect(dialog.className).toMatch(/overflow-y-auto/);
    const footer = screen.getByTestId('setup-footer');
    expect(footer.className).toMatch(/sticky/);
    expect(footer.contains(screen.getByText('Start'))).toBe(true);
  });
});
