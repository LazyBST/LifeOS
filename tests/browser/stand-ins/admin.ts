// Test copy only (see ../README.md): the database client, answered by an in-memory Postgres with the real migrations and the
// newest backup. Never part of the deployed app.
import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { restOver } from '../../sql/rest';

if (process.env.LIFEOS_TEST_COPY !== '1') throw new Error('Test copy only.');
const root = process.cwd();

async function start(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  await db.exec(`create schema if not exists auth; create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create role authenticated; create role anon;`);
  const dir = path.join(root, 'supabase/migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const backups = path.join(root, 'data/backups');
  const last = fs.readdirSync(backups).filter((d) => fs.existsSync(path.join(backups, d, 'manifest.json'))).sort((a, b) => a.slice(0, 13).localeCompare(b.slice(0, 13))).at(-1);
  if (!last) throw new Error('No backup to copy.');
  await db.exec('set session_replication_role = replica');
  const { rows: tables } = await db.query<{ t: string }>(`select table_name t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
  for (const { t } of tables) {
    const file = path.join(backups, last, `${t}.json`);
    if (!fs.existsSync(file)) continue;
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as object[];
    await db.exec(`delete from "${t}"`);
    if (!data.length) continue;
    const { rows } = await db.query<{ c: string }>(`select column_name c from information_schema.columns where table_name = $1 and table_schema = 'public' and is_generated = 'NEVER'`, [t]);
    const cols = rows.map((r) => r.c).filter((c) => c in data[0]).map((c) => `"${c}"`).join(', ');
    await db.query(`insert into "${t}" (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::"${t}", $1::jsonb)`, [JSON.stringify(data)]);
  }
  // ids handed out from here on follow the copied ones
  const { rows: seqs } = await db.query<{ t: string; c: string; s: string }>(`select c.table_name t, c.column_name c, pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) s from information_schema.columns c join information_schema.tables x on x.table_name = c.table_name and x.table_schema = 'public' and x.table_type = 'BASE TABLE' where c.table_schema = 'public' and pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) is not null`);
  for (const { t, c, s } of seqs) await db.query(`select setval('${s}', greatest(1, (select coalesce(max("${c}"), 1) from "${t}")))`);
  await db.exec('set session_replication_role = default');
  return db;
}

const g = globalThis as unknown as { lifeosTestCopy?: Promise<PGlite> };
const ready = () => (g.lifeosTestCopy ??= start());
const client = restOver({ query: async (sql: string, args: unknown[]) => (await ready()).query(sql, args) } as unknown as PGlite);
export const admin = () => client;
