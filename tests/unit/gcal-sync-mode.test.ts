import { describe, expect, it, vi, beforeEach } from 'vitest';
import { describeSyncMode, dayOf, hiddenFrom, parseSyncMode, syncs, SYNC_ON, type SyncMode } from '@/lib/google/sync-mode-math';

const FROM: SyncMode = { mode: 'from_today', from: '2026-12-04', hide_future: false };
const OFF: SyncMode = { mode: 'off', from: null, hide_future: false };

describe('sync switch rules', () => {
  it('reads saved values safely and falls back to "on"', () => {
    expect(parseSyncMode(null)).toEqual(SYNC_ON);
    expect(parseSyncMode({ mode: 'weird' })).toEqual(SYNC_ON);
    expect(parseSyncMode({ mode: 'from_today' })).toEqual(SYNC_ON); // no stop day, so not a valid stop
    expect(parseSyncMode({ mode: 'from_today', from: '2026-12-04', hide_future: true })).toEqual({ mode: 'from_today', from: '2026-12-04', hide_future: true });
    expect(parseSyncMode({ mode: 'off', from: '2026-01-01' })).toEqual(OFF);
  });
  it('syncs everything when on, nothing when off, and only days before the stop day when stopped from today', () => {
    expect(syncs(SYNC_ON, '2030-01-01')).toBe(true);
    expect(syncs(OFF, '2020-01-01')).toBe(false);
    expect(syncs(FROM, '2026-12-03')).toBe(true);
    expect(syncs(FROM, '2026-12-04')).toBe(false);
    expect(syncs(FROM, '2027-01-01')).toBe(false);
    expect(syncs(FROM, null)).toBe(false); // a cancelled event has no day: not touched
    expect(syncs(SYNC_ON, null)).toBe(true);
  });
  it('works out the day in India time, for timestamps and all-day dates', () => {
    expect(dayOf('2026-12-04')).toBe('2026-12-04');
    expect(dayOf('2026-12-03T19:00:00Z')).toBe('2026-12-04'); // 00:30 IST
    expect(dayOf(undefined)).toBeNull();
  });
  it('hides only when stopped from today and hiding was chosen, from midnight of the stop day (India time)', () => {
    expect(hiddenFrom(FROM)).toBeNull();
    expect(hiddenFrom({ ...FROM, hide_future: true })).toBe('2026-12-03T18:30:00.000Z');
    expect(hiddenFrom(OFF)).toBeNull();
    expect(hiddenFrom(SYNC_ON)).toBeNull();
  });
  it('says in words what the switch is doing', () => {
    expect(describeSyncMode(SYNC_ON)).toMatch(/both ways/);
    expect(describeSyncMode(OFF)).toMatch(/Nothing is read/);
    expect(describeSyncMode(FROM)).toMatch(/from 2026-12-04 onward.*stay visible.*Earlier days are untouched/);
    expect(describeSyncMode({ ...FROM, hide_future: true })).toMatch(/are hidden/);
  });
});

// ---- the sync itself -------------------------------------------------------------------------------------------

let mode: SyncMode = SYNC_ON;
const ops: { table: string; op: string; arg: unknown }[] = [];
let outbox: { id: number; task_id: string; op: string; attempts: number; last_error: null; enqueued_at: string; done_at: null }[] = [];
let tasks: { id: string; due_date: string | null }[] = [];
let primaryEvents: Record<string, unknown>[] = [];
const listEvents = vi.fn(async (o: { calendarId: string }) => ({ events: o.calendarId === 'primary' ? primaryEvents : [], nextSyncToken: 'tok' }));
const pushed: string[] = [];

vi.mock('@/lib/google/sync-mode', () => ({ getSyncMode: async () => mode }));
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'is', 'in', 'gte', 'lt', 'order', 'limit', 'or']) b[m] = () => b;
    for (const m of ['upsert', 'insert', 'update', 'delete']) b[m] = (arg: unknown) => { ops.push({ table: t, op: m, arg }); return b; };
    b.maybeSingle = async () => ({ data: null });
    b.then = (ok: (v: unknown) => unknown) => ok({ data: t === 'gcal_outbox' ? outbox : t === 'tasks' ? tasks : [], error: null, count: 0 });
    return b;
  } }),
}));
vi.mock('@/lib/google/auth', () => ({ isConfigured: () => true, authedClient: async () => ({}) }));
vi.mock('@/lib/google/calendar', () => ({
  ensureLifeosCalendar: async () => 'lifeos-cal', ensurePrimaryCached: async () => 'primary', insertEvent: vi.fn(), patchEvent: vi.fn(), deleteEvent: vi.fn(),
  listEvents: (o: { calendarId: string }) => listEvents(o), httpStatus: () => undefined,
}));
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }));
vi.mock('@/lib/domain/tasks', () => ({ getTask: vi.fn(async (id: string) => { pushed.push(id); return null; }), createTask: vi.fn(), updateTask: vi.fn() }));

import { drainOutbox, pollCalendar } from '@/lib/google/sync';

const ev = (id: string, start: string, status = 'confirmed') => ({ id, status, summary: id, start: { dateTime: start }, end: { dateTime: start }, updated: '2026-12-01T00:00:00Z', etag: 'e', organizer: { self: true } });
const upserted = () => ops.filter((o) => o.table === 'calendar_events' && o.op === 'upsert').flatMap((o) => (o.arg as { google_event_id: string }[]).map((r) => r.google_event_id));

beforeEach(() => {
  mode = SYNC_ON; ops.length = 0; pushed.length = 0; listEvents.mockClear();
  outbox = [{ id: 1, task_id: 'past', op: 'upsert', attempts: 0, last_error: null, enqueued_at: '2026-12-01T00:00:00Z', done_at: null }, { id: 2, task_id: 'future', op: 'upsert', attempts: 0, last_error: null, enqueued_at: '2026-12-01T00:00:01Z', done_at: null }];
  tasks = [{ id: 'past', due_date: '2026-12-02' }, { id: 'future', due_date: '2026-12-09' }];
  primaryEvents = [ev('past-event', '2026-12-02T05:00:00Z'), ev('today-event', '2026-12-04T05:00:00Z'), ev('future-event', '2026-12-09T05:00:00Z'), { id: 'gone', status: 'cancelled' }];
});

describe('polling Google with the switch', () => {
  it('on: imports everything and applies cancellations', async () => {
    await pollCalendar();
    expect(upserted().sort()).toEqual(['future-event', 'past-event', 'today-event']);
    expect(ops.some((o) => o.table === 'calendar_events' && o.op === 'delete')).toBe(true);
  });
  it('off: reads nothing from Google and changes nothing', async () => {
    mode = OFF;
    const r = await pollCalendar();
    expect(listEvents).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
    expect(r).toEqual({ changed: 0, errors: [], cached: 0 });
  });
  it('from today: leaves events on or after the stop day alone, still reads earlier ones, and does not apply cancellations', async () => {
    mode = FROM;
    await pollCalendar();
    expect(upserted()).toEqual(['past-event']);
    expect(ops.some((o) => o.table === 'calendar_events' && (o.op === 'delete' || o.op === 'update'))).toBe(false);
  });
});

describe('sending changes to Google with the switch', () => {
  it('off: sends nothing', async () => {
    mode = OFF;
    expect(await drainOutbox()).toEqual({ pushed: 0, failed: 0 });
    expect(ops.filter((o) => o.table === 'gcal_outbox')).toEqual([]);
  });
  it('from today: only the task dated before the stop day goes out; the later one stays queued', async () => {
    mode = FROM;
    await drainOutbox();
    expect(pushed).toEqual(['past']);
    const done = ops.filter((o) => o.table === 'gcal_outbox' && o.op === 'update').map((o) => o.arg);
    expect(JSON.stringify(done)).not.toContain('"future"');
  });
});
