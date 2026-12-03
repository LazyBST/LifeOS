import { describe, expect, it, vi, beforeEach } from 'vitest';

const updates: { table: string; patch: unknown }[] = [];
let actionRow: Record<string, unknown> | null = null;
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => { const b: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'is', 'gte', 'lt', 'lte', 'ilike', 'order', 'limit', 'neq']) b[m] = () => b; b.update = (patch: unknown) => { updates.push({ table: t, patch }); return b; }; b.maybeSingle = async () => ({ data: actionRow }); b.then = (ok: (v: unknown) => unknown) => ok({ data: t === 'tasks' ? [{ id: 't1', title: 'Call Ravi', status: 'todo' }] : [], error: null }); return b; } }),
}));
const reminders = [{ id: 'r1', text: 'Drink water', remind_at: '2026-12-04T05:00:00.000Z', recurrence: null }, { id: 'r2', text: 'Drink tea', remind_at: '2026-12-04T06:00:00.000Z', recurrence: null }];
vi.mock('@/lib/domain/reminders', () => ({ listReminders: async () => reminders }));
vi.mock('@/lib/domain/journal', () => ({ getJournal: async () => ({ body_md: 'old', mood: 3 }), listJournal: async () => [], writeJournal: vi.fn(async () => ({ mood: 4 })) }));
const setPriority = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('@/lib/domain/priorities', () => ({ getPriorities: async () => [{ position: 1, text: 'Ship', task_id: null, done: false }, null, null], setPriority: (...a: unknown[]) => setPriority(...a) }));
vi.mock('@/lib/domain/areas', () => ({ areaByName: async () => null }));
vi.mock('@/lib/agent/resolver', () => ({ searchEntities: async () => [], resolveRef: async () => ({ kind: 'auto', pick: { id: 't1', title: 'Call Ravi' }, options: [] }) }));
vi.mock('@/lib/agent/audit', () => ({ latestActions: async () => [], markUndone: vi.fn() }));
vi.mock('@/lib/agent/tools/undo', () => ({ reverseOne: async () => 'Undid it' }));

import { miscTools2 } from '@/lib/agent/tools/misc2';
const tool = (n: string) => miscTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T03:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { updates.length = 0; setPriority.mockClear(); actionRow = null; });

describe('reminders, top 3, search and undo for the connector', () => {
  it('snooze and update find one reminder, ask when two match, and keep the old time for undo', async () => {
    expect((await run('reminder_snooze', { ref: 'Drink' })).message).toMatch(/Which reminder/);
    const r = await run('reminder_snooze', { ref: 'water', minutes: 30 });
    expect(updates[0]).toEqual({ table: 'reminders', patch: { remind_at: '2026-12-04T03:30:00.000Z' } });
    expect((r.data as { before: { inverse: { patch: { remind_at: string } }[] } }).before.inverse[0].patch.remind_at).toBe('2026-12-04T05:00:00.000Z');
    await run('reminder_update', { ref: 'tea', time: '18:30', repeat: 'daily' });
    expect(updates[1].patch).toEqual({ remind_at: '2026-12-04T13:00:00.000Z', recurrence: 'daily' });
    expect((await run('reminder_update', { ref: 'water' })).message).toMatch(/what to change/);
  });
  it('top3_clear empties all three slots and remembers them; link keeps the slot text', async () => {
    const r = await run('top3_clear', {});
    expect(setPriority).toHaveBeenCalledTimes(3);
    expect((r.data as { before: { items: unknown[] } }).before.items[0]).toMatchObject({ text: 'Ship' });
    await run('top3_link_task', { position: 1, task_ref: 'Ravi' });
    expect(setPriority).toHaveBeenLastCalledWith('2026-12-04', 1, 'Ship', 't1');
  });
  it('search_all looks across kinds and says what it found; undo_by_id refuses unknown or finished changes', async () => {
    const r = await run('search_all', { query: 'ravi', types: ['task', 'journal'] });
    expect(r.message).toMatch(/1 tasks/);
    expect((await run('undo_by_id', { id: 9 })).message).toMatch(/no change number 9/);
    actionRow = { id: 9, undone_at: '2026-12-04T01:00:00Z' };
    expect((await run('undo_by_id', { id: 9 })).message).toMatch(/already undone/);
    actionRow = { id: 9, tool: 'task_update', before: {}, undone_at: null };
    expect((await run('undo_by_id', { id: 9 })).message).toBe('Undid it');
  });
});
