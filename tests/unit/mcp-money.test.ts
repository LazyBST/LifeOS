import { describe, expect, it, vi, beforeEach } from 'vitest';

type Call = { table: string; op: string; arg: unknown };
const calls: Call[] = [];
let rowsFor: Record<string, unknown[]> = {};
vi.mock('@/lib/supabase/admin', () => ({
  admin: () => ({ from: (t: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq', 'is', 'gte', 'lte', 'lt', 'in', 'or', 'order', 'limit', 'ilike', 'contains', 'range']) b[m] = () => b;
    for (const m of ['update', 'insert', 'upsert']) b[m] = (arg: unknown) => { calls.push({ table: t, op: m, arg }); return b; };
    b.maybeSingle = async () => ({ data: (rowsFor[t] ?? [])[0] ?? null });
    b.single = async () => ({ data: { id: 'new-' + t, ...(calls.filter((c) => c.table === t).slice(-1)[0]?.arg as object) }, error: null });
    b.then = (ok: (v: unknown) => unknown) => ok({ data: rowsFor[t] ?? [], error: null });
    return b;
  } }),
}));
const addExpense = vi.fn(async (i: Record<string, unknown>) => ({ id: 'tx1', category_name: 'Food', account_name: 'HDFC', ...i }));
const addIncome = vi.fn(async (i: Record<string, unknown>) => ({ id: 'tx2', category_name: 'Salary', account_name: 'HDFC', ...i }));
const addTransfer = vi.fn(async (_i: Record<string, unknown>) => ({ id: 'tx3' }));
const setHabitDay = vi.fn(async (..._a: unknown[]) => undefined);
let habits: { id: string; name: string; target_value: number }[] = [];
vi.mock('@/lib/domain/money', () => ({
  accountByName: async (n: string) => (/hdfc/i.test(n) ? { id: 'a1', name: 'HDFC' } : /fed/i.test(n) ? { id: 'a2', name: 'Federal' } : null),
  categoryByName: async (n: string) => (/food/i.test(n) ? { id: 'c1', name: 'Food' } : null),
  listAccounts: async () => [{ id: 'a1', name: 'HDFC' }, { id: 'a2', name: 'Federal' }], listCategories: async () => [{ id: 'c1', name: 'Food' }],
  addExpense: (...a: [Record<string, unknown>]) => addExpense(...a), addIncome: (...a: [Record<string, unknown>]) => addIncome(...a), addTransfer: (...a: [Record<string, unknown>]) => addTransfer(...a),
  createAccount: async (i: { name: string }) => ({ id: 'na', name: i.name }), createCategory: async (n: string) => ({ id: 'nc', name: n }), renameCategory: vi.fn(),
  updateTransaction: vi.fn(async () => ({})),
}));
vi.mock('@/lib/domain/budgeting', () => ({ budgetStatus: async () => ({ ready: true, rows: [{ category: 'Food', budget: 5000, spent: 4200 }, { category: 'Rent', budget: 20000, spent: 21000 }] }), createScheduled: vi.fn(), setBudget: vi.fn() }));
vi.mock('@/lib/domain/habits', () => ({ listHabits: async () => habits, setHabitDay: (...a: unknown[]) => setHabitDay(...a) }));
vi.mock('@/lib/domain/areas', () => ({ areaByName: async () => null }));
vi.mock('@/lib/agent/resolver', () => ({ resolveRef: async () => ({ kind: 'none' }) }));

import { moneyTools2 } from '@/lib/agent/tools/money2';
const tool = (n: string) => moneyTools2.find((t) => t.name === n)!;
const ctx = { page: { route: '/', entity_type: 'none' }, channel: 'web', recent: [], now: new Date('2026-12-04T06:00:00Z') } as never;
const run = (n: string, input: unknown) => tool(n).handler(tool(n).schema.parse(input), ctx);
beforeEach(() => { calls.length = 0; rowsFor = {}; habits = [{ id: 'hw', name: 'Track Wallet and Expenses', target_value: 1 }]; addExpense.mockClear(); addIncome.mockClear(); addTransfer.mockClear(); setHabitDay.mockClear(); });

describe('money tools for the connector', () => {
  it('quick entry "spent 450 on lunch" records the exact amount and checks in the tracking habit', async () => {
    const r = await run('expense_create', { text: 'spent 450 on lunch' });
    expect(addExpense).toHaveBeenCalledWith(expect.objectContaining({ amount: 450, description: 'lunch', date: '2026-12-04' }));
    expect(setHabitDay).toHaveBeenCalledWith('hw', '2026-12-04', 'done');
    expect(r.message).toMatch(/Recorded ₹450 on lunch.*Checked in "Track Wallet and Expenses"/);
    const inv = (r.data as { before: { inverse: { op: string }[] } }).before.inverse.map((o) => o.op);
    expect(inv).toEqual(['row_patch', 'habit_day']);
  });
  it('keeps paise exact, rejects bad amounts, and a share bigger than the bill', async () => {
    await run('expense_create', { amount: '1,299.95', description: 'shoes' });
    expect(addExpense).toHaveBeenCalledWith(expect.objectContaining({ amount: 1299.95 }));
    for (const amount of ['12.345', 'abc', '0']) expect((await run('expense_create', { amount })).message).toMatch(/not a rupee amount/);
    expect((await run('expense_create', { amount: 100, my_share: 150 })).message).toMatch(/cannot be more/);
    expect((await run('expense_create', { description: 'x' })).message).toMatch(/How much/);
    expect(addExpense).toHaveBeenCalledTimes(1);
  });
  it('a repeated call within two minutes does not add a second entry', async () => {
    rowsFor.transactions = [{ id: 'old', occurred_on: '2026-12-04', amount: 450 }];
    const r = await run('expense_create', { amount: 450, description: 'lunch' });
    expect(r.message).toMatch(/Already recorded/);
    expect(addExpense).not.toHaveBeenCalled();
  });
  it('"nothing spent today" checks in the habit unless something was spent', async () => {
    const r = await run('expense_none_today', {});
    expect(setHabitDay).toHaveBeenCalledWith('hw', '2026-12-04', 'done');
    expect(r.message).toMatch(/Checked in/);
    setHabitDay.mockClear();
    rowsFor.transactions = [{ id: 'x' }];
    expect((await run('expense_none_today', {})).message).toMatch(/not a no-spend day/);
    expect(setHabitDay).not.toHaveBeenCalled();
  });
  it('void sets voided_at and deleted_at together, never removes the row, and undo puts it back', async () => {
    rowsFor.transactions = [{ id: '11111111-1111-1111-1111-111111111111', kind: 'expense', description: 'Lunch', amount: 450, occurred_on: '2026-12-03' }];
    const r = await run('expense_void', { ref: '11111111-1111-1111-1111-111111111111', reason: 'entered twice' });
    const u = calls.find((c) => c.op === 'update')!;
    expect(u.arg).toMatchObject({ void_reason: 'entered twice' });
    expect(u.arg).toHaveProperty('voided_at');
    expect(u.arg).toHaveProperty('deleted_at');
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
    expect((r.data as { before: { inverse: { patch: unknown }[] } }).before.inverse[0].patch).toEqual({ voided_at: null, void_reason: null, deleted_at: null });
  });
  it('pending income is recorded as owed, not as money in the account', async () => {
    const r = await run('income_create', { amount: 100000, source: 'Deel', status: 'pending', date: '2026-12-10', tds_amount: 10000 });
    expect(addIncome).not.toHaveBeenCalled();
    expect(calls.find((c) => c.table === 'expected_income' && c.op === 'insert')!.arg).toMatchObject({ source: 'Deel', amount: '100000.00', tds_deducted: true, tds_amount: '10000.00', expected_on: '2026-12-10' });
    expect(r.message).toMatch(/not in your balance/);
    await run('income_create', { amount: 100000, source: 'Deel' });
    expect(addIncome).toHaveBeenCalledWith(expect.objectContaining({ amount: 100000 }));
  });
  it('accounts keep only the last four digits', async () => {
    expect((await run('account_create', { name: 'New card', kind: 'card', last4: '4111111111111111' })).message).toMatch(/last four digits/);
    expect((await run('account_update', { ref: 'HDFC', last4: '123456' })).message).toMatch(/last four digits/);
    expect((await run('account_create', { name: 'New card', kind: 'card', last4: '4111' })).message).toMatch(/Added the account/);
  });
  it('transfers need two real accounts and say they are not spending', async () => {
    expect((await run('transfer_create', { amount: 5000, from: 'HDFC', to: 'nowhere' })).message).toMatch(/No account called "nowhere"/);
    const r = await run('transfer_create', { amount: 5000, from: 'HDFC', to: 'Federal' });
    expect(addTransfer).toHaveBeenCalledWith(expect.objectContaining({ amount: 5000, from_account_id: 'a1', to_account_id: 'a2' }));
    expect(r.message).toMatch(/Moved ₹5,000 from HDFC to Federal/);
  });
  it('budget status warns near and over, in exact paise', async () => {
    const r = await run('budget_status', {});
    const items = (r.data as { items: { category: string; state: string; left: string }[] }).items;
    expect(items.find((i) => i.category === 'Food')).toMatchObject({ state: 'near', left: '800.00' });
    expect(items.find((i) => i.category === 'Rent')).toMatchObject({ state: 'over', left: '-1000.00' });
    expect(r.message).toMatch(/Rent is over/);
  });
  it('has no tool that deletes or restores', () => {
    expect(moneyTools2.map((t) => t.name).filter((n) => /delete|remove|restore|unvoid/.test(n))).toEqual([]);
  });
});
