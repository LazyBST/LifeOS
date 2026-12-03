import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ admin: () => { throw new Error('no database in this test'); } }));
vi.mock('@/lib/google/events', () => ({ updatePrimaryEvent: vi.fn() }));

import { handle, listTools, MCP_TOOLS } from '@/lib/mcp/server';
import { resetLimit } from '@/lib/mcp/http';
import { POST } from '@/app/api/mcp/[key]/route';
import { POST as POST_HEADER } from '@/app/api/mcp/route';

describe('connector (MCP) server', () => {
  it('introduces itself with working instructions and the tools capability', async () => {
    const r = (await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))!;
    const res = r.result as { protocolVersion: string; capabilities: object; instructions: string };
    expect(res.protocolVersion).toBe('2025-06-18');
    expect(res.capabilities).toHaveProperty('tools');
    expect(res.instructions).toMatch(/schedule_shift/);
  });
  it('lists only the allowed tools, with object schemas, and never money tools', async () => {
    const tools = listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_today', 'schedule_range', 'schedule_shift', 'task_update', 'undo_last']));
    for (const n of names) expect(MCP_TOOLS.has(n)).toBe(true);
    for (const bad of ['expense_add', 'income_add', 'settle', 'wallet', 'finance_summary', 'notes_append', 'journal_write', 'goal_delete', 'project_delete', 'task_delete']) expect(names).not.toContain(bad);
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
    expect(tools.find((t) => t.name === 'schedule_range')!.annotations.readOnlyHint).toBe(true);
  });
  it('every connector tool follows the house rules: real tool, snake_case, no delete or restore, every new parameter described', () => {
    const LEGACY = new Set(['get', 'get_today', 'search', 'goal_create', 'goal_update', 'project_create', 'project_update', 'task_create', 'task_update', 'task_complete', 'task_reopen', 'task_list', 'habit_create', 'habit_update', 'habit_checkin', 'habit_status', 'journal_get', 'reminder_create', 'reminder_cancel', 'reminder_list', 'schedule_range', 'schedule_shift', 'top3_get', 'top3_set', 'top3_toggle', 'undo_last', 'book_list', 'book_add', 'book_update', 'book_log_reading']);
    const listed = listTools();
    expect([...MCP_TOOLS].filter((n) => !listed.some((t) => t.name === n))).toEqual([]); // every allowed name exists
    expect(listed.length).toBeGreaterThan(100);
    for (const t of listed) {
      expect(t.name).toMatch(/^[a-z0-9]+(_[a-z0-9]+)+$|^(get|search)$/);
      expect(t.name).not.toMatch(/delete|remove|restore|purge|destroy|unvoid/);
      expect(t.description.length).toBeGreaterThan(15);
      if (LEGACY.has(t.name)) continue;
      const props = (t.inputSchema.properties ?? {}) as Record<string, { description?: string }>;
      const undescribed = Object.entries(props).filter(([, v]) => !v.description).map(([k]) => k);
      expect({ tool: t.name, undescribed }).toEqual({ tool: t.name, undescribed: [] });
    }
    for (const n of LEGACY) expect(n === 'task_delete').toBe(false);
  });
  it('answers notifications with nothing, and refuses unknown or bad calls', async () => {
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    const unknown = (await handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'wallet', arguments: {} } }))!;
    expect((unknown.result as { isError: boolean }).isError).toBe(true);
    const bad = (await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'schedule_shift', arguments: { date: 'tomorrow', minutes: 0 } } }))!;
    expect(JSON.stringify(bad.result)).toMatch(/Bad input/);
  });
  it('the address is the key: wrong or missing secret gets a 404', async () => {
    const call = (key: string) => POST(new Request('http://x/api/mcp/' + key, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }) as never, { params: Promise.resolve({ key }) });
    delete process.env.MCP_SECRET;
    expect((await call('a'.repeat(40))).status).toBe(404); // switched off
    process.env.MCP_SECRET = 's'.repeat(40);
    expect((await call('wrong')).status).toBe(404);
    expect((await call('s'.repeat(40))).status).toBe(200);
    process.env.MCP_SECRET = 'short';
    expect((await call('short')).status).toBe(404); // too short to be safe
    delete process.env.MCP_SECRET;
  });
  it('slows a flood of calls down with a 429 instead of running them all', async () => {
    process.env.MCP_SECRET = 's'.repeat(40);
    resetLimit();
    const ping = () => POST_HEADER(new Request('http://x/api/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + 's'.repeat(40) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }) as never);
    let last = 200;
    for (let i = 0; i < 95; i++) last = (await ping()).status;
    expect(last).toBe(429);
    resetLimit();
    expect((await ping()).status).toBe(200);
    delete process.env.MCP_SECRET;
  });
  it('also accepts the secret as a bearer token or API key header, and nothing else', async () => {
    process.env.MCP_SECRET = 's'.repeat(40);
    const ping = (headers: Record<string, string>) => POST_HEADER(new Request('http://x/api/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }) as never);
    expect((await ping({ authorization: 'Bearer ' + 's'.repeat(40) })).status).toBe(200);
    expect((await ping({ 'x-api-key': 's'.repeat(40) })).status).toBe(200);
    expect((await ping({ authorization: 'Bearer nope' })).status).toBe(404);
    expect((await ping({})).status).toBe(404);
    delete process.env.MCP_SECRET;
  });
});
