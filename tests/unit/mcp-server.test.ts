import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ admin: () => { throw new Error('no database in this test'); } }));
vi.mock('@/lib/google/events', () => ({ updatePrimaryEvent: vi.fn() }));

import { handle, listTools, MCP_TOOLS } from '@/lib/mcp/server';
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
    for (const bad of ['expense_add', 'income_add', 'settle', 'wallet', 'finance_summary', 'book_add', 'notes_append', 'journal_write', 'goal_delete', 'project_delete', 'task_delete']) expect(names).not.toContain(bad);
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
    expect(tools.find((t) => t.name === 'schedule_range')!.annotations.readOnlyHint).toBe(true);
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
