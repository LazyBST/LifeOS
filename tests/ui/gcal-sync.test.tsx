// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SyncMode } from '@/lib/google/sync-mode-math';

const setSyncModeAction = vi.fn();
const refresh = vi.fn();
vi.mock('@/app/actions/gcal-sync', () => ({ setSyncModeAction: (...a: unknown[]) => setSyncModeAction(...a) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { GoogleCalendarSync } from '@/components/settings/GoogleCalendarSync';

const ON: SyncMode = { mode: 'on', from: null, hide_future: false };
beforeEach(() => { setSyncModeAction.mockReset(); refresh.mockClear(); });
afterEach(cleanup);

describe('Google Calendar sync control (Settings)', () => {
  it('offers the two ways to stop, and changes nothing until confirmed', () => {
    render(<GoogleCalendarSync initial={ON} today="2026-12-04" />);
    expect(screen.getByText(/Syncing both ways/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Stop syncing from today onward/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Stop syncing entirely/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Stop syncing from today onward/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setSyncModeAction).not.toHaveBeenCalled();
  });
  it('from today: asks whether imported future events stay or are hidden, defaulting to keep', async () => {
    setSyncModeAction.mockResolvedValue({ ok: true, data: { mode: 'from_today', from: '2026-12-04', hide_future: false } });
    render(<GoogleCalendarSync initial={ON} today="2026-12-04" />);
    fireEvent.click(screen.getByRole('button', { name: /Stop syncing from today onward/ }));
    expect(screen.getByText(/Days before today are not touched. Nothing is deleted/)).toBeTruthy();
    expect((screen.getByLabelText('Keep them in LifeOS') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Stop syncing from today' }));
    await waitFor(() => expect(setSyncModeAction).toHaveBeenCalledWith({ mode: 'from_today', hide_future: false }));
    await waitFor(() => expect(screen.getByTestId('sync-state').textContent).toMatch(/stopped from 2026-12-04 onward; events already imported stay visible/));
    expect(refresh).toHaveBeenCalled();
  });
  it('from today with "hide": sends hide_future true and never mentions deleting', async () => {
    setSyncModeAction.mockResolvedValue({ ok: true, data: { mode: 'from_today', from: '2026-12-04', hide_future: true } });
    render(<GoogleCalendarSync initial={ON} today="2026-12-04" />);
    fireEvent.click(screen.getByRole('button', { name: /Stop syncing from today onward/ }));
    fireEvent.click(screen.getByLabelText(/Hide them in LifeOS/));
    fireEvent.click(screen.getByRole('button', { name: 'Stop syncing from today' }));
    await waitFor(() => expect(setSyncModeAction).toHaveBeenCalledWith({ mode: 'from_today', hide_future: true }));
    expect(screen.queryByText(/delete the/i)).toBeNull();
  });
  it('entirely: confirms first, then turns sync off', async () => {
    setSyncModeAction.mockResolvedValue({ ok: true, data: { mode: 'off', from: null, hide_future: false } });
    render(<GoogleCalendarSync initial={ON} today="2026-12-04" />);
    fireEvent.click(screen.getByRole('button', { name: /Stop syncing entirely…/ }));
    expect(screen.getByText(/Everything already in LifeOS stays exactly as it is/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop syncing entirely' }));
    await waitFor(() => expect(setSyncModeAction).toHaveBeenCalledWith({ mode: 'off' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn sync back on' })).toBeTruthy());
  });
  it('when stopped it offers to turn sync back on, and to show or hide the imported events without moving the stop day', async () => {
    setSyncModeAction.mockResolvedValue({ ok: true, data: { mode: 'on', from: null, hide_future: false } });
    render(<GoogleCalendarSync initial={{ mode: 'from_today', from: '2026-12-01', hide_future: true }} today="2026-12-04" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show the imported events again' }));
    await waitFor(() => expect(setSyncModeAction).toHaveBeenCalledWith({ mode: 'from_today', hide_future: false, keep_from: true }));
  });
  it('shows an error and keeps the old state when saving fails', async () => {
    setSyncModeAction.mockResolvedValue({ ok: false, error: 'nope' });
    render(<GoogleCalendarSync initial={ON} today="2026-12-04" />);
    fireEvent.click(screen.getByRole('button', { name: /Stop syncing entirely…/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop syncing entirely' }));
    await waitFor(() => expect(setSyncModeAction).toHaveBeenCalled());
    expect(screen.getByText(/Syncing both ways/)).toBeTruthy();
  });
});
