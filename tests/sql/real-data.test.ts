import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, test } from 'vitest';
import { freshDb, rows } from './harness';
import { habitStreak } from '../../lib/domain/progress';

// Runs migration 0031 (and its rollback) on a copy of your own data, from the newest complete backup on this machine
// (git-ignored, so this is skipped anywhere else), and proves that nothing already there changes.
const ROOT = path.resolve(__dirname, '../../data/backups');
const dir = fs.existsSync(ROOT) ? fs.readdirSync(ROOT).filter((d) => fs.existsSync(path.join(ROOT, d, 'manifest.json'))).sort().map((d) => path.join(ROOT, d)).at(-1) : undefined;
const sql = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../supabase', p), 'utf8');
const TABLES = ['areas', 'statuses', 'goals', 'projects', 'tasks', 'habits', 'habit_checkins', 'habit_day_times', 'habit_links', 'ui_state', 'task_events'];

async function copyOfRealData(before: string): Promise<PGlite> {
  const db = await freshDb({ before });
  await db.exec('set session_replication_role = replica'); // load rows exactly as saved, without triggers touching them
  for (const t of TABLES) {
    await db.exec(`delete from "${t}"`);
    const saved = JSON.parse(fs.readFileSync(path.join(dir!, `${t}.json`), 'utf8')) as object[];
    const cols = (await rows<{ c: string }>(db, `select column_name c from information_schema.columns where table_name = '${t}' and table_schema = 'public' and is_generated = 'NEVER'`)).map((r) => `"${r.c}"`).filter((c) => !saved[0] || c.slice(1, -1) in saved[0]);
    if (saved.length) await db.query(`insert into "${t}" (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::"${t}", $1::jsonb)`, [JSON.stringify(saved)]);
    expect((await rows<{ n: number }>(db, `select count(*)::int n from "${t}"`))[0].n, t).toBe(saved.length);
  }
  await db.exec('set session_replication_role = default');
  return db;
}

/** Every saved row (without the new column) and every habit's streaks, as of several days. */
async function picture(db: PGlite) {
  const prints: Record<string, unknown> = {};
  for (const t of TABLES) prints[t] = (await rows(db, `select count(*)::int n, md5(string_agg(r, '|' order by r)) h from (select (to_jsonb(x) - 'source_task_id')::text r from "${t}" x) y`))[0];
  const habits = await rows<{ id: string; days_of_week: number[] | null; target: number }>(db, 'select id, days_of_week, target_value::float target from habits order by id');
  const checks = await rows<{ habit_id: string; d: string; v: number }>(db, 'select habit_id, checkin_date::text d, value::float v from habit_checkins');
  const last = checks.map((c) => c.d).sort().at(-1)!;
  const streaks = habits.map((h) => {
    const mine = Object.fromEntries(checks.filter((c) => c.habit_id === h.id).map((c) => [c.d, c.v]));
    return [last, '2026-12-24', '2026-12-01', '2026-11-15'].map((today) => habitStreak({ today, daysOfWeek: h.days_of_week, target: h.target, checkins: Object.fromEntries(Object.entries(mine).filter(([d]) => d <= today)) }));
  });
  return { prints, streaks, counts: habits.map((h) => checks.filter((c) => c.habit_id === h.id).length) };
}

describe.skipIf(!dir)('migration 0031 on a copy of the real data', () => {
  test('every habit, task, check-in and streak is the same after it, after running it twice, and after the rollback', async () => {
    const db = await copyOfRealData('0031_habit_instance_tasks.sql');
    const before = await picture(db);
    expect(before.counts.reduce((a, b) => a + b, 0)).toBeGreaterThan(100); // there is something to compare
    const up = sql('migrations/0031_habit_instance_tasks.sql');
    await db.exec(up);
    expect(await picture(db)).toEqual(before);
    expect(await rows(db, 'select 1 from habit_instance_tasks')).toHaveLength(0);
    expect(await rows(db, 'select 1 from habit_checkins where source_task_id is not null')).toHaveLength(0);
    await db.exec(up);
    expect(await picture(db)).toEqual(before);
    await db.exec(sql('rollbacks/0031_habit_instance_tasks_down.sql'));
    expect(await picture(db)).toEqual(before);
    expect(await rows(db, `select 1 from information_schema.columns where column_name = 'source_task_id' and table_name = 'habit_checkins'`)).toHaveLength(0);
    await db.exec(up); // and forward again
  }, 60_000);
});

// Every table in the backup, not only the ones a page shows.
describe.skipIf(!dir)('migration 0032 on a copy of the real data', () => {
  test('every table keeps the same rows after it, after running it twice, after making every page, and after the rollback', async () => {
    const db = await copyOfRealData('0032_page_documents.sql'); // the pages themselves are covered by the next test
    const saved = JSON.parse(fs.readFileSync(path.join(dir!, 'manifest.json'), 'utf8')) as { tables: { table: string; rows: number }[] };
    const all = (await rows<{ t: string }>(db, `select table_name t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`)).map((r) => r.t);
    const others = saved.tables.map((t) => t.table).filter((t) => !TABLES.includes(t) && all.includes(t));
    await db.exec('set session_replication_role = replica');
    for (const t of others) {
      await db.exec(`delete from "${t}"`);
      const data = JSON.parse(fs.readFileSync(path.join(dir!, `${t}.json`), 'utf8')) as object[];
      if (!data.length) continue;
      const cols = (await rows<{ c: string }>(db, `select column_name c from information_schema.columns where table_name = '${t}' and table_schema = 'public' and is_generated = 'NEVER'`)).map((r) => r.c).filter((c) => c in data[0]).map((c) => `"${c}"`);
      await db.query(`insert into "${t}" (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::"${t}", $1::jsonb)`, [JSON.stringify(data)]);
    }
    await db.exec('set session_replication_role = default');
    const look = async () => { const out: Record<string, unknown> = {}; for (const t of all) out[t] = (await rows(db, `select count(*)::int n, md5(string_agg(r, '|' order by r)) h from (select to_jsonb(x)::text r from "${t}" x) y`))[0]; return out; };
    const copied = await look();
    for (const t of saved.tables) if (all.includes(t.table)) expect((copied[t.table] as { n: number }).n, t.table).toBe(t.rows); // the copy is complete
    await db.exec(`delete from ui_state where key = 'area-pages'`); // the undo script switches the pages off on purpose
    const before = await look();
    const up = sql('migrations/0032_page_documents.sql'), down = sql('rollbacks/0032_page_documents_down.sql');
    await db.exec(up); expect(await look()).toEqual(before);
    await db.exec(up); expect(await look()).toEqual(before);
    await db.exec(`insert into page_documents (owner_type, owner_id, content) select 'area', id, '[]' from areas`);
    expect(await look()).toEqual(before);
    await expect(db.exec(down)).rejects.toThrow(/Stopped: 5 page/);
    await db.exec(down.replace(`text := 'no'`, `text := 'yes'`)); expect(await look()).toEqual(before);
    await db.exec(up); expect(await look()).toEqual(before);
  }, 60_000);
});

describe.skipIf(!dir || !fs.existsSync(path.join(dir ?? '', 'page_documents.json')))('migration 0033 on a copy of the real data', () => {
  test('your area pages, notes and journal are the same after it, after running it twice, and after the rollback', async () => {
    const db = await copyOfRealData('0033_entity_pages.sql');
    await db.exec('set session_replication_role = replica');
    for (const t of ['journal_entries', 'page_documents', 'page_document_versions']) {
      const data = JSON.parse(fs.readFileSync(path.join(dir!, `${t}.json`), 'utf8')) as object[];
      const cols = Object.keys(data[0]).map((c) => `"${c}"`);
      await db.query(`insert into "${t}" (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::"${t}", $1::jsonb)`, [JSON.stringify(data)]);
    }
    await db.exec('set session_replication_role = default');
    const look = async () => Object.fromEntries(await Promise.all([...TABLES, 'journal_entries', 'page_documents', 'page_document_versions'].map(async (t) => [t, (await rows(db, `select count(*)::int n, md5(string_agg(r, '|' order by r)) h from (select (to_jsonb(x) - 'text_md' - 'original_md')::text r from "${t}" x) y`))[0]])));
    const before = await look(), up = sql('migrations/0033_entity_pages.sql');
    expect((before.page_documents as { n: number }).n).toBeGreaterThan(0);
    await db.exec(up); expect(await look()).toEqual(before);
    await db.exec(up); expect(await look()).toEqual(before);
    await db.exec(sql('rollbacks/0033_entity_pages_down.sql')); expect(await look()).toEqual(before);
    await db.exec(up); expect(await look()).toEqual(before);
  }, 60_000);
});
