import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/supabase/admin', () => ({ admin: () => { throw new Error('no database in this test'); } }));
vi.mock('@/lib/google/events', () => ({ updatePrimaryEvent: vi.fn(), createPrimaryEvent: vi.fn(), deletePrimaryEvent: vi.fn() }));
import { listTools } from '@/lib/mcp/server';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

describe('the Google Calendar sync switch is manual only', () => {
  it('no connector tool is about syncing, hiding or unsyncing', () => {
    expect(listTools().map((t) => t.name).filter((n) => /sync|unsync|hide|disconnect/.test(n))).toEqual([]);
  });
  it('nothing the assistant runs can change the switch: the action and the setter are not imported by the tools or the connector', () => {
    for (const f of [...files('lib/agent'), ...files('lib/mcp'), ...files('app/api/mcp'), ...files('app/api/chat')].filter((x) => /\.tsx?$/.test(x))) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/gcal-sync|setSyncMode|setUiState\([^)]*gcal-sync/);
    }
  });
  it('the assistant tools only ever read the switch, to hide what you hid (hiddenFromIso / notHidden)', () => {
    for (const f of files('lib/agent')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from '@\/lib\/google\/sync-mode'/g)) expect(src.slice(Math.max(0, m.index! - 80), m.index!)).toMatch(/hiddenFromIso|notHidden/);
    }
  });
});
