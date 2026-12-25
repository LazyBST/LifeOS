// The part of the Supabase client the app's domain code uses, answered by a real Postgres (PGlite) with the real
// migrations and triggers. Rows come back as JSON, the way the real API returns them.
import type { PGlite } from '@electric-sql/pglite';

type Row = Record<string, unknown>;
export function restOver(db: PGlite) {
  return {
    /** functions that return rows, called by argument name */
    rpc: async (fn: string, input: Row) => {
      const names = Object.keys(input), arg = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : v);
      try {
        const r = await db.query<{ r: Row }>(`select to_jsonb(x) as r from "${fn}"(${names.map((n, i) => `"${n}" => $${i + 1}`).join(', ')}) x`, names.map((n) => arg(input[n])));
        return { data: r.rows.map((x) => x.r), error: null };
      } catch (e) { const x = e as { message: string; code?: string }; return { data: null, error: { message: x.message, code: x.code } }; }
    },
    from: (table: string) => {
    const args: unknown[] = [], where: string[] = [], sorts: string[] = [];
    const $ = (v: unknown) => `$${args.push(v)}`;
    let kind: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select', body: Row[] = [], conflict = '', skip = false, one: 'one' | 'maybe' | null = null, lim = 1000, off = 0;
    const q: Record<string, unknown> = {};
    const add = (name: string, fn: (...a: never[]) => void) => { q[name] = (...a: never[]) => { fn(...a); return q; }; };
    for (const [n, op] of [['eq', '='], ['neq', '<>'], ['gte', '>='], ['lte', '<='], ['gt', '>'], ['lt', '<']] as const) add(n, (c: string, v: unknown) => { where.push(`"${c}" ${op} ${$(v)}`); });
    add('in', (c: string, v: unknown[]) => { where.push(v.length ? `"${c}" in (${v.map($).join(',')})` : 'false'); });
    add('is', (c: string) => { where.push(`"${c}" is null`); });
    add('not', (c: string) => { where.push(`"${c}" is not null`); });
    // "a.gte.1,and(b.is.null,c.lte.2)": either side of the commas, with and(...) groups
    add('or', (text: string) => {
      const split = (s: string): string[] => { const out: string[] = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; } return [...out, cur]; };
      const term = (s: string): string => {
        if (s.startsWith('and(')) return `(${split(s.slice(4, -1)).map(term).join(' and ')})`;
        const [c, op, ...v] = s.split('.');
        return op === 'is' ? `"${c}" is null` : `"${c}" ${({ gte: '>=', lte: '<=', lt: '<', gt: '>', eq: '=' } as Record<string, string>)[op]} ${$(v.join('.'))}`;
      };
      where.push(`(${split(text).map(term).join(' or ')})`);
    });
    // a plain list of columns is asked for by name, so a column that is not there is an error, as it is in the real API
    let cols = '*';
    add('select', (c?: string) => { if (c && /^[\w\s,]+$/.test(c)) cols = c.split(',').map((x) => `"${x.trim()}"`).join(', '); });
    add('order', (c: string, o?: { ascending?: boolean }) => { sorts.push(`"${c}" ${o?.ascending === false ? 'desc' : 'asc'}`); });
    add('limit', (n: number) => { lim = Math.min(1000, n); });
    add('range', (a: number, b: number) => { off = a; lim = Math.min(1000, b - a + 1); });
    add('single', () => { one = 'one'; }); add('maybeSingle', () => { one = 'maybe'; });
    add('insert', (r: Row | Row[]) => { kind = 'insert'; body = [r].flat() as Row[]; });
    add('upsert', (r: Row | Row[], o: { onConflict: string; ignoreDuplicates?: boolean }) => { kind = 'upsert'; body = [r].flat() as Row[]; conflict = o.onConflict; skip = !!o.ignoreDuplicates; });
    add('update', (r: Row) => { kind = 'update'; body = [r]; }); add('delete', () => { kind = 'delete'; });
    const run = async () => {
      const w = where.length ? ` where ${where.join(' and ')}` : '', t = `"${table}"`;
      let sql: string;
      if (kind === 'select') sql = `select to_jsonb(x) as r from (select ${cols} from ${t}${w}${sorts.length ? ` order by ${sorts.join(', ')}` : ''} limit ${lim} offset ${off}) x`;
      else if (kind === 'delete') sql = `delete from ${t}${w} returning to_jsonb(${t}) as r`;
      else {
        const cols = Object.keys(body[0]).filter((c) => body[0][c] !== undefined), list = cols.map((c) => `"${c}"`).join(', ');
        const from = `jsonb_populate_recordset(null::${t}, ${$(JSON.stringify(body))}::jsonb)`;
        if (kind === 'update') sql = `update ${t} set (${list}) = (select ${list.replace(/"(\w+)"/g, 'b."$1"')} from ${from} b)${w} returning to_jsonb(${t}) as r`;
        else sql = `insert into ${t} (${list}) select ${list} from ${from}${kind === 'upsert' ? ` on conflict (${conflict}) do ${skip ? 'nothing' : `update set ${cols.map((c) => `"${c}" = excluded."${c}"`).join(', ')}`}` : ''} returning to_jsonb(${t}) as r`;
      }
      try {
        const rows = (await db.query<{ r: Row }>(sql, args)).rows.map((x) => x.r);
        if (one === 'one' && rows.length !== 1) return { data: null, error: { message: `expected one row, got ${rows.length}`, code: 'PGRST116' } };
        return { data: one ? rows[0] ?? null : rows, error: null };
      } catch (e) { const x = e as { message: string; code?: string }; return { data: null, error: { message: x.message, code: x.code } }; }
    };
    q.then = (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => run().then(ok, no);
    return q;
  },
  };
}
