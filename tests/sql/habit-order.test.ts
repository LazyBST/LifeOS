import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, test } from 'vitest';
import { freshDb, rows } from './harness';

const FILE = '0030_habit_focus_order.sql';
const up = fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations', FILE), 'utf8');
const down = fs.readFileSync(path.resolve(__dirname, '../../supabase/rollbacks/0030_habit_focus_order_down.sql'), 'utf8');

/** Two mornings dragged into a new order, an evening list never touched, and one habit the saved list does not know. */
async function seeded(): Promise<PGlite> {
  const db = await freshDb({ before: FILE });
  await db.exec(`insert into habits (name, time_of_day, created_at) values
    ('m-old', 'morning', '2026-01-01'), ('m-mid', 'morning', '2026-01-02'), ('m-new', 'morning', '2026-01-03'),
    ('any-1', 'any', '2026-01-01'), ('eve-2', 'evening', '2026-01-05'), ('eve-1', 'evening', '2026-01-04'), ('aft-1', 'afternoon', '2026-01-09');
    insert into ui_state (key, value) select 'order:habits-morning', jsonb_build_array((select id from habits where name='m-mid'), (select id from habits where name='m-old'));
    insert into ui_state (key, value) values ('order:habits-evening', '"not a list"');`);
  return db;
}
const order = async (db: PGlite) => (await rows<{ name: string; sort_order: number }>(db, 'select name, sort_order from habits order by sort_order')).map((r) => `${r.sort_order} ${r.name}`);
const SHOWN = ['1 m-mid', '2 m-old', '3 m-new', '4 aft-1', '5 eve-1', '6 eve-2', '7 any-1'];

describe('migration 0030: focus flag and one saved order', () => {
  test('takes over the order on screen (saved lists first, then by age), with nothing marked focus', async () => {
    const db = await seeded();
    await db.exec(up);
    expect(await order(db)).toEqual(SHOWN);
    expect(await rows(db, 'select 1 from habits where is_focus')).toHaveLength(0);
  });
  test('running it again changes nothing, even after a reorder; a habit added without an order goes to the end', async () => {
    const db = await seeded();
    await db.exec(up);
    await db.exec(`update habits set sort_order = 0.5 where name = 'any-1'; insert into habits (name) values ('from-a-script');`);
    await db.exec(up);
    const now = (await order(db)).map((x) => x.split(' ')[1]);
    expect(now[0]).toBe('any-1');
    expect(now.at(-1)).toBe('from-a-script');
  });
  test('the rollback removes the columns and hands the current order back to the older lists', async () => {
    const db = await seeded();
    await db.exec(up);
    await db.exec(`update habits set sort_order = 0 where name = 'm-new';`); // dragged to the top since
    await db.exec(down);
    const cols = await rows<{ column_name: string }>(db, `select column_name from information_schema.columns where table_name='habits' and column_name in ('is_focus','sort_order')`);
    expect(cols).toHaveLength(0);
    const saved = await rows<{ name: string }>(db, `select h.name from ui_state u cross join lateral jsonb_array_elements_text(u.value) with ordinality x(id, n) join habits h on h.id::text = x.id where u.key = 'order:habits-morning' order by x.n`);
    expect(saved.map((r) => r.name)).toEqual(['m-new', 'm-mid', 'm-old']);
    await db.exec(up); // and it can go forward again without moving anything
    expect((await order(db)).map((x) => x.split(' ')[1])).toEqual(['m-new', 'm-mid', 'm-old', 'aft-1', 'eve-1', 'eve-2', 'any-1']);
  });
});
