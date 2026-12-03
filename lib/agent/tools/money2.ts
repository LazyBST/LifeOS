// Money tools for the connector: expenses, income (received and pending), categories, accounts, transfers, budgets,
// recurring payments, summaries, savings goals. Create, read and update only: nothing is ever deleted. A wrong entry is
// voided (it leaves every total but stays in history). Amounts travel as exact rupees (see money-exact.ts).
import 'server-only';
import { z } from 'zod';
import type { ToolDef, ToolOutcome } from '../types';
import { admin } from '@/lib/supabase/admin';
import { addDays, istDate } from '@/lib/time';
import {
  accountByName, addExpense, addIncome, addTransfer, categoryByName, createAccount, createCategory, listAccounts, listCategories, renameCategory,
} from '@/lib/domain/money';
import { budgetStatus, createScheduled, setBudget } from '@/lib/domain/budgeting';
import { occurrences, type Frequency } from '@/lib/domain/money-forecast-math';
import { fromPaise, inr, paiseOf, parseQuickEntry, toPaise } from '@/lib/domain/money-exact';
import { budgetState, cashFlow, change, groupSpend, periodOf, previousPeriod, type SummaryTx } from '@/lib/domain/money-summary';
import { listHabits, setHabitDay } from '@/lib/domain/habits';
import { areaByName } from '@/lib/domain/areas';
import { DATE, apply, bad, cursor, inverse, isStop, paged, pick, toDate, type Inverse } from './kit';

const MIGRATION = 'Run supabase/migrations/0029_connector_money.sql in Supabase first.';
const isMissing = (m: string) => /column|relation|does not exist|schema cache|violates check constraint "accounts_kind/i.test(m);
const fail = (what: string, m: string): ToolOutcome => bad(isMissing(m) ? `${what}: ${MIGRATION}` : `${what}: ${m}`);

const RUPEES = z.union([z.string(), z.number()]);
const rupees = (what: string) => RUPEES.describe(`${what}, in rupees, at most 2 decimals, for example 450 or "1,200.50"`);
const money = (v: string | number | undefined): number | null | undefined => (v === undefined ? undefined : toPaise(v));
const NOT_MONEY = 'That is not a rupee amount. Use numbers with at most 2 decimals, like 450 or 1200.50.';
const METHODS = z.enum(['upi', 'card', 'cash', 'netbanking', 'wallet', 'other']);
const DAY = z.string().optional().describe('the day, YYYY-MM-DD or words like "yesterday"; default today');
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

type Tx = { id: string; occurred_on: string; kind: string; description: string | null; category_id: string | null; account_id: string | null; amount: number; my_share: number | null; counterparty: string | null; note: string | null; labels?: string[]; merchant?: string | null; payment_method?: string | null; goal_id?: string | null; project_id?: string | null; area_id?: string | null; voided_at?: string | null; void_reason?: string | null; deleted_at?: string | null; to_account_id?: string | null; created_at: string };

const line = (t: Tx, cats: Map<string, string>, accs: Map<string, string>) => ({
  id: t.id, date: t.occurred_on, kind: t.kind, amount: fromPaise(paiseOf(t.amount)), my_share: t.my_share == null ? undefined : fromPaise(paiseOf(t.my_share)),
  description: t.description, merchant: t.merchant ?? undefined, category: t.category_id ? cats.get(t.category_id) : undefined, account: t.account_id ? accs.get(t.account_id) : undefined,
  method: t.payment_method ?? undefined, tags: t.labels?.length ? t.labels : undefined, voided: t.voided_at ? (t.void_reason ?? true) : undefined,
});

async function names() {
  const [cats, accs] = await Promise.all([listCategories(), listAccounts(true)]);
  return { cats: new Map(cats.map((c) => [c.id, c.name])), accs: new Map(accs.map((a) => [a.id, a.name])) };
}

async function resolveLinks(input: { goal_ref?: string; project_ref?: string; area?: string }, ctx: Parameters<ToolDef['handler']>[1]): Promise<{ goal_id?: string; project_id?: string; area_id?: string } | { stop: ToolOutcome }> {
  const out: { goal_id?: string; project_id?: string; area_id?: string } = {};
  if (input.goal_ref) { const g = await pick('goal', input.goal_ref, ctx, 'goal'); if (isStop(g)) return g; out.goal_id = g.id; }
  if (input.project_ref) { const p = await pick('project', input.project_ref, ctx, 'project'); if (isStop(p)) return p; out.project_id = p.id; }
  if (input.area) { const a = await areaByName(input.area); if (!a) return { stop: bad(`No area called "${input.area}".`) }; out.area_id = a.id; }
  return out;
}

/** Fields the base money functions do not know; saved right after. A missing migration does not lose the entry. */
async function saveExtras(id: string, extras: Record<string, unknown>): Promise<string | null> {
  const clean = Object.fromEntries(Object.entries(extras).filter(([, v]) => v !== undefined));
  if (!Object.keys(clean).length) return null;
  const { error } = await admin().from('transactions').update(clean).eq('id', id);
  return error ? (isMissing(error.message) ? `The extra details were not saved. ${MIGRATION}` : error.message) : null;
}

/** An identical entry made in the last two minutes means this call is a repeat: nothing new is created. */
async function recentTwin(kind: string, date: string, amountPaise: number, description: string | null): Promise<Tx | null> {
  let q = admin().from('transactions').select('*').eq('kind', kind).eq('occurred_on', date).eq('amount', fromPaise(amountPaise)).is('deleted_at', null).gte('created_at', ago(2));
  q = description ? q.eq('description', description) : q.is('description', null);
  const { data } = await q.limit(1);
  return ((data ?? [])[0] as Tx | undefined) ?? null;
}

const TRACK = /track.*(wallet|expense)|wallet.*expense/i;

/** Logging spending (or "nothing spent") checks in the "Track Wallet and Expenses" habit for that day. */
async function checkInTracker(date: string): Promise<{ inv: Inverse[]; name: string } | null> {
  if (date > istDate()) return null;
  const h = (await listHabits()).find((x) => TRACK.test(x.name));
  if (!h) return null;
  const { data } = await admin().from('habit_checkins').select('value,note').eq('habit_id', h.id).eq('checkin_date', date).maybeSingle();
  if (data && Number(data.value) >= Number(h.target_value)) return null;
  await setHabitDay(h.id, date, 'done');
  return { name: h.name, inv: [{ op: 'habit_day', habit_id: h.id, date, value: data ? Number(data.value) : null, note: (data?.note as string | null | undefined) ?? null }] };
}

async function findTx(ref: string, kinds: string[]): Promise<{ t: Tx } | { stop: ToolOutcome }> {
  const q = ref.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
    const { data } = await admin().from('transactions').select('*').eq('id', q).in('kind', kinds).is('deleted_at', null).maybeSingle();
    return data ? { t: data as Tx } : { stop: bad('No such entry.') };
  }
  const like = `%${q.replace(/[\\%_,()]/g, ' ')}%`;
  const { data } = await admin().from('transactions').select('*').in('kind', kinds).is('deleted_at', null).gte('occurred_on', addDays(istDate(), -120)).or(`description.ilike.${like},note.ilike.${like}`).order('occurred_on', { ascending: false }).limit(6);
  const rows = (data ?? []) as Tx[];
  if (!rows.length) return { stop: bad(`No entry matches "${ref}" in the last four months.`) };
  if (rows.length > 1) return { stop: { message: `Which one? ${rows.slice(0, 5).map((r, i) => `${i + 1}. ${r.description ?? r.kind} ${inr(paiseOf(r.amount))} on ${r.occurred_on}`).join('; ')}. Ask the user, then repeat the call with the id.`, data: { choose_one: rows.slice(0, 5).map((r) => ({ id: r.id, title: r.description, amount: fromPaise(paiseOf(r.amount)), date: r.occurred_on })) } } };
  return { t: rows[0] };
}

// ---- expenses ------------------------------------------------------------------------------------------------------

const extra = {
  merchant: z.string().max(120).optional().describe('who was paid, for example Zomato'),
  payment_method: METHODS.optional().describe('how it was paid'),
  tags: z.array(z.string().max(40)).max(10).optional().describe('tags, for example Necessity or Luxury'),
  goal_ref: z.string().optional().describe('link it to a goal (id or name)'),
  project_ref: z.string().optional().describe('link it to a project (id or name)'),
  area: z.string().optional().describe('link it to an area (name)'),
};

const expCreateSchema = z.object({
  amount: rupees('amount paid').optional(),
  text: z.string().max(200).optional().describe('quick entry instead of amount, for example "spent 450 on lunch"'),
  description: z.string().max(200).optional().describe('what it was for'),
  category: z.string().optional().describe('category name; guessed from the description if left out'),
  date: DAY,
  account: z.string().optional().describe('account name; the default account if left out'),
  my_share: rupees('your own part when the bill was split').optional(),
  counterparty: z.string().max(80).optional().describe('who else was involved when it was split'),
  ...extra,
});

const expenseCreate: ToolDef<typeof expCreateSchema> = {
  name: 'expense_create', part: 3, schema: expCreateSchema,
  description: 'Record an expense. Say an amount, or give quick text like "spent 450 on lunch". It also checks in the "Track Wallet and Expenses" habit for that day.',
  handler: async (input, ctx) => {
    let amountText = input.amount, description = input.description ?? null;
    if (amountText === undefined && input.text) {
      const q = parseQuickEntry(input.text);
      if (!q) return bad('I could not find an amount in that. Say it like "spent 450 on lunch".');
      amountText = q.amount; description = description ?? q.description;
    }
    if (amountText === undefined) return bad('How much was it?');
    const paise = toPaise(amountText);
    if (paise === null || paise === 0) return bad(NOT_MONEY);
    const share = money(input.my_share);
    if (share === null) return bad(NOT_MONEY);
    if (share !== undefined && share > paise) return bad('Your share cannot be more than the amount paid.');
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const links = await resolveLinks(input, ctx);
    if ('stop' in links) return links.stop;
    const twin = await recentTwin('expense', date, paise, description);
    if (twin) return { message: `Already recorded: ${inr(paise)}${description ? ` on ${description}` : ''}. Nothing new added.`, data: { id: twin.id, duplicate: true } };
    const t = await addExpense({ amount: Number(fromPaise(paise)), description, category: input.category, date, account: input.account, my_share: share === undefined ? undefined : Number(fromPaise(share)), counterparty: input.counterparty, labels: input.tags, raw_text: input.text ?? null });
    const warn = await saveExtras(t.id, { merchant: input.merchant, payment_method: input.payment_method, ...links });
    const tracked = await checkInTracker(date);
    const inv: Inverse[] = [{ op: 'row_patch', table: 'transactions', id: t.id, patch: { deleted_at: new Date().toISOString() } }, ...(tracked?.inv ?? [])];
    return {
      message: `Recorded ${inr(paise)}${description ? ` on ${description}` : ''}${t.category_name ? ` under ${t.category_name}` : ''} from ${t.account_name ?? 'no account'}.${tracked ? ` Checked in "${tracked.name}".` : ''}${warn ? ` ${warn}` : ''}`,
      touched: [], data: { before: inverse(inv), after: { id: t.id, amount: fromPaise(paise), date } },
    };
  },
};

const noneSchema = z.object({ date: DAY });
const expenseNone: ToolDef<typeof noneSchema> = {
  name: 'expense_none_today', part: 3, schema: noneSchema,
  description: 'Confirm that nothing was spent on a day (default today). It checks in the "Track Wallet and Expenses" habit.',
  handler: async (input, ctx) => {
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const { data } = await admin().from('transactions').select('id').eq('kind', 'expense').eq('occurred_on', date).is('deleted_at', null).limit(1);
    if (data?.length) return bad(`Something was already spent on ${date}, so it is not a no-spend day.`);
    const tracked = await checkInTracker(date);
    if (!tracked) return { message: `Noted: nothing spent on ${date}. (There is no "Track Wallet and Expenses" habit to check in, or it is already done.)` };
    return { message: `Nothing spent on ${date}. Checked in "${tracked.name}".`, data: { before: inverse(tracked.inv), after: { date } } };
  },
};

const listFilters = {
  from: z.string().optional().describe('first day, YYYY-MM-DD or words; default the start of this month'),
  to: z.string().optional().describe('last day; default today'),
  category: z.string().optional().describe('only this category'),
  account: z.string().optional().describe('only this account'),
  tag: z.string().optional().describe('only this tag'),
  q: z.string().optional().describe('description or merchant contains this text'),
  min: rupees('smallest amount').optional(),
  max: rupees('largest amount').optional(),
  include_void: z.boolean().optional().describe('also show voided entries (marked as such)'),
  ...cursor,
};

async function listTx(kind: 'expense' | 'income' | 'transfer', input: { from?: string; to?: string; category?: string; account?: string; tag?: string; q?: string; min?: string | number; max?: string | number; include_void?: boolean; limit?: number; offset?: number }, ctx: Parameters<ToolDef['handler']>[1]): Promise<ToolOutcome> {
  const from = input.from ? toDate(input.from, ctx) : `${istDate(ctx.now).slice(0, 8)}01`, to = toDate(input.to, ctx);
  if (!from || !to) return bad('Could not understand the dates.');
  const lo = money(input.min), hi = money(input.max);
  if (lo === null || hi === null) return bad(NOT_MONEY);
  let q = admin().from('transactions').select('*').eq('kind', kind).gte('occurred_on', from).lte('occurred_on', to).order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000);
  q = input.include_void ? q.or('deleted_at.is.null,voided_at.not.is.null') : q.is('deleted_at', null);
  if (input.category) { const c = await categoryByName(input.category); if (!c) return bad(`No category called "${input.category}".`); q = q.eq('category_id', c.id); }
  if (input.account) { const a = await accountByName(input.account); if (!a) return bad(`No account called "${input.account}".`); q = q.eq('account_id', a.id); }
  if (input.tag) q = q.contains('labels', [input.tag]);
  if (input.q) { const like = `%${input.q.replace(/[\\%_,()]/g, ' ')}%`; q = q.or(`description.ilike.${like},merchant.ilike.${like}`); }
  const { data, error } = await q;
  if (error) return fail('Could not read the entries', error.message);
  let rows = (data ?? []) as Tx[];
  if (lo !== undefined && lo !== null) rows = rows.filter((r) => paiseOf(r.amount) >= lo);
  if (hi !== undefined && hi !== null) rows = rows.filter((r) => paiseOf(r.amount) <= hi);
  const live = rows.filter((r) => !r.voided_at);
  const total = live.reduce((n, r) => n + (kind === 'expense' ? paiseOf(r.my_share ?? r.amount) : paiseOf(r.amount)), 0);
  const { cats, accs } = await names();
  const page = paged(rows, input.limit ?? 15, input.offset ?? 0);
  return { message: `${live.length} ${kind} entr${live.length === 1 ? 'y' : 'ies'} from ${from} to ${to}, ${inr(total)} in total${kind === 'expense' ? ' (your share)' : ''}.${page.next_offset ? ` Next offset ${page.next_offset}.` : ''}`, data: { from, to, sum: fromPaise(total), ...page, items: page.items.map((r) => line(r, cats, accs)) } };
}

const expListSchema = z.object(listFilters);
const expenseList: ToolDef<typeof expListSchema> = { name: 'expense_list', part: 3, schema: expListSchema, description: 'Expenses over a date range with filters, newest first, with the total (your share when split).', handler: (input, ctx) => listTx('expense', input, ctx) };

const patchFields = {
  amount: rupees('new amount').optional(),
  description: z.string().max(200).optional().describe('new description'),
  category: z.string().optional().describe('new category name'),
  date: z.string().optional().describe('new day'),
  account: z.string().optional().describe('new account name'),
  ...extra,
};

async function patchTx(t: Tx, input: Record<string, unknown> & { amount?: string | number; my_share?: string | number; description?: string; category?: string; date?: string; account?: string; merchant?: string; payment_method?: string; tags?: string[]; goal_ref?: string; project_ref?: string; area?: string; note?: string }, ctx: Parameters<ToolDef['handler']>[1]): Promise<ToolOutcome> {
  const { updateTransaction } = await import('@/lib/domain/money');
  const patch: Record<string, unknown> = {};
  if (input.amount !== undefined) { const p = toPaise(input.amount); if (p === null || p === 0) return bad(NOT_MONEY); patch.amount = Number(fromPaise(p)); }
  if (input.my_share !== undefined) { const p = toPaise(input.my_share); if (p === null) return bad(NOT_MONEY); patch.my_share = Number(fromPaise(p)); }
  if (input.description !== undefined) patch.description = input.description;
  if (input.note !== undefined) patch.note = input.note;
  if (input.category) { const c = await categoryByName(input.category); if (!c) return bad(`No category called "${input.category}".`); patch.category_id = c.id; }
  if (input.account) { const a = await accountByName(input.account); if (!a) return bad(`No account called "${input.account}".`); patch.account_id = a.id; }
  if (input.date) { const d = toDate(input.date, ctx); if (!d) return bad(`Could not understand the date "${input.date}".`); patch.occurred_on = d; }
  if (input.tags) patch.labels = input.tags;
  const links = await resolveLinks(input, ctx);
  if ('stop' in links) return links.stop;
  const extras = { merchant: input.merchant, payment_method: input.payment_method, ...links };
  if (!Object.keys(patch).length && !Object.values(extras).some((v) => v !== undefined)) return bad('Say what to change.');
  const before = Object.fromEntries(Object.keys({ ...patch, ...extras }).map((k) => [k === 'labels' ? 'labels' : k, (t as unknown as Record<string, unknown>)[k] ?? null]));
  try { if (Object.keys(patch).length) await updateTransaction(t.id, patch as never); } catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
  const warn = await saveExtras(t.id, extras);
  return { message: `Updated ${t.description ?? t.kind}.${warn ? ` ${warn}` : ''}`, data: { before: inverse([{ op: 'row_patch', table: 'transactions', id: t.id, patch: before }]), after: { id: t.id, ...patch, ...extras } } };
}

const expUpdateSchema = z.object({ ref: z.string().min(1).describe('the expense: its id or (part of) its description'), my_share: rupees('your share').optional(), note: z.string().max(500).optional().describe('a note'), ...patchFields });
const expenseUpdate: ToolDef<typeof expUpdateSchema> = {
  name: 'expense_update', part: 3, schema: expUpdateSchema,
  description: 'Correct an expense: amount, description, category, day, account, merchant, payment method, tags, links.',
  handler: async (input, ctx) => { const f = await findTx(input.ref, ['expense']); return 'stop' in f ? f.stop : patchTx(f.t, input, ctx); },
};

const voidSchema = z.object({ ref: z.string().min(1).describe('the entry: its id or (part of) its description'), reason: z.string().max(200).optional().describe('why it is void, for example "entered twice"') });
function voidTool(name: string, kinds: string[], what: string): ToolDef<typeof voidSchema> {
  return {
    name, part: 3, schema: voidSchema,
    description: `Mark a wrong ${what} as void: it drops out of balances and totals but stays in history (expense_list/income_list with include_void). It is not deleted.`,
    handler: async (input) => {
      const f = await findTx(input.ref, kinds);
      if ('stop' in f) return f.stop;
      const now = new Date().toISOString();
      const { error } = await admin().from('transactions').update({ voided_at: now, void_reason: input.reason ?? null, deleted_at: now }).eq('id', f.t.id);
      if (error) return fail('Could not void it', error.message);
      return { message: `Voided ${f.t.description ?? what} (${inr(paiseOf(f.t.amount))} on ${f.t.occurred_on}). It no longer counts in totals.`, data: { before: inverse([{ op: 'row_patch', table: 'transactions', id: f.t.id, patch: { voided_at: null, void_reason: null, deleted_at: null } }]), after: { id: f.t.id, voided: true } } };
    },
  };
}
const expenseVoid = voidTool('expense_void', ['expense'], 'expense');
const incomeVoidTx = voidTool('income_void', ['income'], 'income entry');

// ---- income --------------------------------------------------------------------------------------------------------

const incCreateSchema = z.object({
  amount: rupees('amount (the gross amount when pending with TDS)'),
  source: z.string().min(1).max(120).describe('who it is from, for example Deel'),
  description: z.string().max(200).optional().describe('what it was for'),
  status: z.enum(['received', 'pending']).optional().describe('received (default) adds it to your balance now; pending only records that you are owed it'),
  date: z.string().optional().describe('received: the day it arrived. pending: the day it is expected'),
  account: z.string().optional().describe('account it lands in; the default account if left out'),
  category: z.string().optional().describe('category, for example Salary'),
  tds_deducted: z.boolean().optional().describe('tax (TDS) is or will be deducted from it'),
  tds_amount: rupees('the TDS amount').optional(),
  recurring: z.boolean().optional().describe('it comes regularly (use recurring_create for the schedule itself)'),
  goal_ref: z.string().optional().describe('link it to a goal (id or name)'),
  note: z.string().max(500).optional().describe('a note'),
});

const incomeCreate: ToolDef<typeof incCreateSchema> = {
  name: 'income_create', part: 3, schema: incCreateSchema,
  description: 'Record income you received, or money you are still owed (pending) with an expected day and TDS.',
  handler: async (input, ctx) => {
    const paise = toPaise(input.amount);
    if (paise === null || paise === 0) return bad(NOT_MONEY);
    const tds = money(input.tds_amount);
    if (tds === null || (tds !== undefined && tds > paise)) return bad('The TDS must be a rupee amount no bigger than the income.');
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const links = await resolveLinks({ goal_ref: input.goal_ref }, ctx);
    if ('stop' in links) return links.stop;
    if (input.status === 'pending') {
      const { data: dup } = await admin().from('expected_income').select('id').eq('source', input.source).eq('amount', fromPaise(paise)).eq('status', 'pending').gte('created_at', ago(2)).limit(1);
      if (dup?.length) return { message: `Already recorded as pending. Nothing new added.`, data: { id: dup[0].id, duplicate: true } };
      const acc = input.account ? await accountByName(input.account) : null;
      const { data, error } = await admin().from('expected_income').insert({ source: input.source, amount: fromPaise(paise), expected_on: input.date ? date : null, tds_deducted: input.tds_deducted ?? tds !== undefined, tds_amount: tds === undefined ? null : fromPaise(tds), recurring: input.recurring ?? false, goal_id: links.goal_id ?? null, account_id: acc?.id ?? null, note: input.note ?? input.description ?? null }).select('id').single();
      if (error) return fail('Could not save it', error.message);
      return { message: `Noted: ${input.source} owes you ${inr(paise)}${input.date ? `, expected ${date}` : ''}${tds ? `, with ${inr(tds)} TDS` : ''}. It is not in your balance until it is received.`, data: { before: inverse([{ op: 'row_patch', table: 'expected_income', id: data.id, patch: { status: 'void', void_reason: 'undone' } }]), after: { id: data.id } } };
    }
    const description = input.description ?? input.source;
    const twin = await recentTwin('income', date, paise, description);
    if (twin) return { message: `Already recorded: ${inr(paise)} from ${input.source}. Nothing new added.`, data: { id: twin.id, duplicate: true } };
    const t = await addIncome({ amount: Number(fromPaise(paise)), description, category: input.category, date, account: input.account, note: input.note ?? (tds ? `TDS ${inr(tds)} deducted` : null) });
    const warn = await saveExtras(t.id, { merchant: input.source, goal_id: links.goal_id });
    return { message: `Recorded ${inr(paise)} from ${input.source} into ${t.account_name ?? 'no account'}.${warn ? ` ${warn}` : ''}`, data: { before: inverse([{ op: 'row_patch', table: 'transactions', id: t.id, patch: { deleted_at: new Date().toISOString() } }]), after: { id: t.id, amount: fromPaise(paise), date } } };
  },
};

const incListSchema = z.object({ status: z.enum(['received', 'pending', 'all']).optional().describe('received (default), pending (still owed to you) or all'), ...listFilters });
const incomeList: ToolDef<typeof incListSchema> = {
  name: 'income_list', part: 3, schema: incListSchema,
  description: 'Income over a date range. With status pending it lists what you are still owed, with expected days and TDS, and the total.',
  handler: async (input, ctx) => {
    const status = input.status ?? 'received';
    const out: { received?: ToolOutcome; pending?: unknown } = {};
    if (status !== 'pending') out.received = await listTx('income', input, ctx);
    if (status !== 'received') {
      const { data, error } = await admin().from('expected_income').select('*').eq('status', 'pending').order('expected_on', { nullsFirst: false });
      if (error) return fail('Could not read pending income', error.message);
      const rows = (data ?? []) as { id: string; source: string; amount: number; expected_on: string | null; tds_deducted: boolean; tds_amount: number | null; note: string | null }[];
      const total = rows.reduce((n, r) => n + paiseOf(r.amount), 0), tds = rows.reduce((n, r) => n + paiseOf(r.tds_amount), 0);
      out.pending = { total: fromPaise(total), tds_total: fromPaise(tds), you_will_receive: fromPaise(total - tds), items: rows.map((r) => ({ id: r.id, source: r.source, amount: fromPaise(paiseOf(r.amount)), expected: r.expected_on, tds: r.tds_deducted ? fromPaise(paiseOf(r.tds_amount)) : undefined, overdue: r.expected_on ? r.expected_on < istDate(ctx.now) : false })) };
      if (status === 'pending') return { message: rows.length ? `${rows.length} pending: ${inr(total)} owed to you${tds ? `, ${inr(tds)} of it TDS` : ''}.` : 'Nobody owes you any pending income.', data: out.pending };
    }
    return status === 'received' ? out.received! : { message: `${out.received!.message} Plus pending income.`, data: { received: out.received!.data, pending: out.pending } };
  },
};

const incUpdateSchema = z.object({ ref: z.string().min(1).describe('the income: its id or (part of) its description or source; for pending income its source'), amount: rupees('new amount').optional(), description: z.string().max(200).optional().describe('new description'), category: z.string().optional().describe('new category'), date: z.string().optional().describe('new day (for pending: the expected day)'), account: z.string().optional().describe('new account'), tds_amount: rupees('new TDS amount (pending income only)').optional(), tds_deducted: z.boolean().optional().describe('TDS applies (pending income only)'), note: z.string().max(500).optional().describe('a note'), goal_ref: z.string().optional().describe('link it to a goal') });
const incomeUpdate: ToolDef<typeof incUpdateSchema> = {
  name: 'income_update', part: 3, schema: incUpdateSchema,
  description: 'Correct an income entry, or a pending one (expected day, amount, TDS).',
  handler: async (input, ctx) => {
    const { data: pend } = await admin().from('expected_income').select('*').eq('status', 'pending').ilike('source', `%${input.ref.replace(/[\\%_]/g, ' ')}%`).limit(3);
    if (pend?.length === 1 && !/^[0-9a-f-]{36}$/i.test(input.ref)) {
      const p = pend[0] as { id: string; amount: number; expected_on: string | null; tds_amount: number | null; tds_deducted: boolean; note: string | null; source: string };
      const patch: Record<string, unknown> = {};
      if (input.amount !== undefined) { const a = toPaise(input.amount); if (a === null || a === 0) return bad(NOT_MONEY); patch.amount = fromPaise(a); }
      if (input.tds_amount !== undefined) { const a = toPaise(input.tds_amount); if (a === null) return bad(NOT_MONEY); patch.tds_amount = fromPaise(a); patch.tds_deducted = true; }
      if (input.tds_deducted !== undefined) patch.tds_deducted = input.tds_deducted;
      if (input.date) { const d = toDate(input.date, ctx); if (!d) return bad(`Could not understand the date "${input.date}".`); patch.expected_on = d; }
      if (input.note !== undefined) patch.note = input.note;
      if (!Object.keys(patch).length) return bad('Say what to change.');
      const { error } = await admin().from('expected_income').update(patch).eq('id', p.id);
      if (error) return fail('Could not update it', error.message);
      return { message: `Updated the pending income from ${p.source}.`, data: { before: inverse([{ op: 'row_patch', table: 'expected_income', id: p.id, patch: Object.fromEntries(Object.keys(patch).map((k) => [k, (p as unknown as Record<string, unknown>)[k] ?? null])) }]), after: patch } };
    }
    const f = await findTx(input.ref, ['income']);
    return 'stop' in f ? f.stop : patchTx(f.t, input, ctx);
  },
};

const recvSchema = z.object({ ref: z.string().min(1).describe('the pending income: its id or (part of) its source'), amount: rupees('what actually arrived; default the expected amount minus TDS').optional(), date: DAY, account: z.string().optional().describe('account it landed in; default the one on the pending entry or the default account') });
const incomeReceived: ToolDef<typeof recvSchema> = {
  name: 'income_mark_received', part: 3, schema: recvSchema,
  description: 'Mark pending income as received: it becomes real income in an account and leaves the "owed to you" list.',
  handler: async (input, ctx) => {
    const { data } = await admin().from('expected_income').select('*').eq('status', 'pending').or(`id.eq.${/^[0-9a-f-]{36}$/i.test(input.ref) ? input.ref : '00000000-0000-0000-0000-000000000000'},source.ilike.%${input.ref.replace(/[\\%_,()]/g, ' ')}%`).limit(5);
    const rows = (data ?? []) as { id: string; source: string; amount: number; tds_amount: number | null; account_id: string | null }[];
    if (!rows.length) return bad(`No pending income matches "${input.ref}".`);
    if (rows.length > 1) return { message: `Which one? ${rows.map((r, i) => `${i + 1}. ${r.source} ${inr(paiseOf(r.amount))}`).join('; ')}. Repeat the call with the id.`, data: { choose_one: rows.map((r) => ({ id: r.id, title: r.source, amount: fromPaise(paiseOf(r.amount)) })) } };
    const p = rows[0];
    const got = input.amount !== undefined ? toPaise(input.amount) : paiseOf(p.amount) - paiseOf(p.tds_amount);
    if (got === null || got <= 0) return bad(NOT_MONEY);
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const accName = input.account ?? (p.account_id ? (await names()).accs.get(p.account_id) : undefined);
    const t = await addIncome({ amount: Number(fromPaise(got)), description: p.source, date, account: accName, category: 'Salary' });
    await saveExtras(t.id, { merchant: p.source });
    await admin().from('expected_income').update({ status: 'received', received_transaction_id: t.id }).eq('id', p.id);
    return { message: `${p.source}: ${inr(got)} received into ${t.account_name ?? 'no account'}.`, data: { before: inverse([{ op: 'row_patch', table: 'transactions', id: t.id, patch: { deleted_at: new Date().toISOString() } }, { op: 'row_patch', table: 'expected_income', id: p.id, patch: { status: 'pending', received_transaction_id: null } }]), after: { id: t.id } } };
  },
};

const incomeVoidPending: ToolDef<typeof voidSchema> = {
  name: 'income_void_pending', part: 3, schema: voidSchema,
  description: 'Mark pending income as void (for example it will never be paid). It is not deleted.',
  handler: async (input) => {
    const { data } = await admin().from('expected_income').select('id,source,amount').eq('status', 'pending').ilike('source', `%${input.ref.replace(/[\\%_]/g, ' ')}%`).limit(4);
    if (!data?.length) return bad(`No pending income matches "${input.ref}".`);
    if (data.length > 1) return { message: `Which one? ${data.map((r, i) => `${i + 1}. ${r.source}`).join('; ')}. Repeat with a more exact name.`, data: { choose_one: data.map((r) => ({ id: r.id, title: r.source })) } };
    await admin().from('expected_income').update({ status: 'void', void_reason: input.reason ?? null }).eq('id', data[0].id);
    return { message: `Voided the pending income from ${data[0].source}.`, data: { before: inverse([{ op: 'row_patch', table: 'expected_income', id: data[0].id, patch: { status: 'pending', void_reason: null } }]), after: { id: data[0].id } } };
  },
};

// ---- categories and accounts ---------------------------------------------------------------------------------------

const noArgs = z.object({});
const categoryList: ToolDef<typeof noArgs> = {
  name: 'category_list', part: 3, schema: noArgs, description: 'All expense categories.',
  handler: async () => { const c = await listCategories(); return { message: `${c.length} categories.`, data: c.map((x) => x.name) }; },
};
const catCreateSchema = z.object({ name: z.string().min(1).max(60).describe('name of the new category') });
const categoryCreate: ToolDef<typeof catCreateSchema> = {
  name: 'category_create', part: 3, schema: catCreateSchema, description: 'Create a new category.',
  handler: async (input) => {
    try { const c = await createCategory(input.name); return { message: `Created the category "${c.name}".`, data: { before: inverse([{ op: 'row_remove', table: 'categories', id: c.id }]), after: { id: c.id } } }; }
    catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
  },
};
const catUpdateSchema = z.object({ ref: z.string().min(1).describe('the category to rename'), name: z.string().min(1).max(60).describe('the new name') });
const categoryUpdate: ToolDef<typeof catUpdateSchema> = {
  name: 'category_update', part: 3, schema: catUpdateSchema, description: 'Rename a category. Everything in it keeps its entries.',
  handler: async (input) => {
    const c = await categoryByName(input.ref);
    if (!c) return bad(`No category called "${input.ref}".`);
    try { await renameCategory(c.id, input.name); return { message: `Renamed "${c.name}" to "${input.name.trim()}".`, data: { before: inverse([{ op: 'row_patch', table: 'categories', id: c.id, patch: { name: c.name } }]), after: { name: input.name.trim() } } }; }
    catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
  },
};

const accountList: ToolDef<typeof noArgs> = {
  name: 'account_list', part: 3, schema: noArgs, description: 'Your wallets, banks and cards with their current balances.',
  handler: async () => {
    const [accs, bal] = await Promise.all([listAccounts(), admin().from('v_account_balances').select('id,balance')]);
    const by = new Map(((bal.data ?? []) as { id: string; balance: number }[]).map((b) => [b.id, paiseOf(b.balance)]));
    const total = [...by.values()].reduce((a, b) => a + b, 0);
    return { message: `${accs.length} account(s), ${inr(total)} in total.`, data: accs.map((a) => ({ name: a.name, kind: (a as { kind?: string }).kind, last4: a.number_last4 ?? undefined, balance: fromPaise(by.get(a.id) ?? 0), default: a.is_default || undefined })) };
  },
};

const LAST4 = z.string().describe('the last four digits at most, for example 4521. Never a full number.');
const last4Ok = (s: string | undefined) => s === undefined || /^\d{1,4}$/.test(s.trim());
const LAST4_MSG = 'Only the last four digits can be stored, never a full card or account number.';
const accCreateSchema = z.object({ name: z.string().min(1).max(60).describe('account name, for example HDFC or GPay'), kind: z.enum(['wallet', 'bank', 'card', 'other']).optional().describe('what it is; default bank'), last4: LAST4.optional(), opening_balance: rupees('balance it starts with').optional(), is_default: z.boolean().optional().describe('use it when no account is named') });
const accountCreate: ToolDef<typeof accCreateSchema> = {
  name: 'account_create', part: 3, schema: accCreateSchema, description: 'Add a wallet, bank account or card by name (last four digits at most).',
  handler: async (input) => {
    if (!last4Ok(input.last4)) return bad(LAST4_MSG);
    const ob = money(input.opening_balance);
    if (ob === null) return bad(NOT_MONEY);
    if (await accountByName(input.name)) { const ex = await accountByName(input.name); if (ex && ex.name.toLowerCase() === input.name.trim().toLowerCase()) return bad(`There is already an account called "${ex.name}".`); }
    const a = await createAccount({ name: input.name.trim(), opening_balance: ob === undefined ? 0 : Number(fromPaise(ob)), is_default: input.is_default });
    const { error } = await admin().from('accounts').update({ ...(input.kind ? { kind: input.kind } : {}), ...(input.last4 ? { number_last4: input.last4.trim() } : {}) }).eq('id', a.id);
    return { message: `Added the account "${a.name}".${error ? ` ${isMissing(error.message) ? MIGRATION : error.message}` : ''}`, data: { before: inverse([{ op: 'row_remove', table: 'accounts', id: a.id }]), after: { id: a.id } } };
  },
};
const accUpdateSchema = z.object({ ref: z.string().min(1).describe('the account: its name'), name: z.string().min(1).max(60).optional().describe('new name'), kind: z.enum(['wallet', 'bank', 'card', 'other']).optional().describe('what it is'), last4: LAST4.optional(), archived: z.boolean().optional().describe('true hides the account from lists; false brings it back'), is_default: z.boolean().optional().describe('make it the default account') });
const accountUpdate: ToolDef<typeof accUpdateSchema> = {
  name: 'account_update', part: 3, schema: accUpdateSchema, description: 'Rename an account or change its kind, last four digits, default flag, or archive it (never deleted).',
  handler: async (input) => {
    if (!last4Ok(input.last4)) return bad(LAST4_MSG);
    const a = await accountByName(input.ref);
    if (!a) return bad(`No account called "${input.ref}".`);
    const patch: Record<string, unknown> = {};
    if (input.name) patch.name = input.name.trim();
    if (input.kind) patch.kind = input.kind;
    if (input.last4) patch.number_last4 = input.last4.trim();
    if (input.archived !== undefined) patch.archived_at = input.archived ? new Date().toISOString() : null;
    if (input.is_default) patch.is_default = true;
    if (!Object.keys(patch).length) return bad('Say what to change.');
    if (input.is_default) await admin().from('accounts').update({ is_default: false }).neq('id', a.id);
    const { error } = await admin().from('accounts').update(patch).eq('id', a.id);
    if (error) return fail('Could not update the account', error.message);
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (a as unknown as Record<string, unknown>)[k] ?? null]));
    return { message: `Updated the account "${a.name}".`, data: { before: inverse([{ op: 'row_patch', table: 'accounts', id: a.id, patch: before }]), after: patch } };
  },
};

// ---- transfers -----------------------------------------------------------------------------------------------------

const trSchema = z.object({ amount: rupees('amount moved'), from: z.string().describe('the account it leaves (name)'), to: z.string().describe('the account it goes to (name)'), date: DAY, note: z.string().max(200).optional().describe('what it was for') });
const transferCreate: ToolDef<typeof trSchema> = {
  name: 'transfer_create', part: 3, schema: trSchema,
  description: 'Move money between two of your own accounts. It is not counted as spending or income.',
  handler: async (input, ctx) => {
    const paise = toPaise(input.amount);
    if (paise === null || paise === 0) return bad(NOT_MONEY);
    const [from, to] = await Promise.all([accountByName(input.from), accountByName(input.to)]);
    if (!from) return bad(`No account called "${input.from}".`);
    if (!to) return bad(`No account called "${input.to}".`);
    const date = toDate(input.date, ctx);
    if (!date) return bad(`Could not understand the date "${input.date}".`);
    const twin = await recentTwin('transfer', date, paise, input.note ?? null);
    if (twin && twin.account_id === from.id) return { message: 'Already recorded. Nothing new added.', data: { id: twin.id, duplicate: true } };
    try {
      const t = await addTransfer({ amount: Number(fromPaise(paise)), from_account_id: from.id, to_account_id: to.id, date, description: input.note ?? null });
      return { message: `Moved ${inr(paise)} from ${from.name} to ${to.name}.`, data: { before: inverse([{ op: 'row_patch', table: 'transactions', id: t.id, patch: { deleted_at: new Date().toISOString() } }]), after: { id: t.id } } };
    } catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
  },
};
const trListSchema = z.object(listFilters);
const transferList: ToolDef<typeof trListSchema> = { name: 'transfer_list', part: 3, schema: trListSchema, description: 'Transfers between your accounts over a date range.', handler: (input, ctx) => listTx('transfer', input, ctx) };

// ---- budgets -------------------------------------------------------------------------------------------------------

const budSetSchema = z.object({ category: z.string().min(1).describe('the category'), monthly_amount: rupees('the budget for each month') });
const budgetSet: ToolDef<typeof budSetSchema> = {
  name: 'budget_set', part: 3, schema: budSetSchema, description: 'Set the monthly budget for one category.',
  handler: async (input) => {
    const p = toPaise(input.monthly_amount);
    if (p === null || p === 0) return bad(NOT_MONEY);
    const c = await categoryByName(input.category);
    if (!c) return bad(`No category called "${input.category}".`);
    const { data: prev } = await admin().from('budgets').select('monthly_amount').eq('category_id', c.id).maybeSingle();
    try { await setBudget(c.id, Number(fromPaise(p))); } catch (e) { return fail('Could not set the budget', e instanceof Error ? e.message : String(e)); }
    return { message: `${c.name} budget is ${inr(p)} a month.`, data: { before: inverse([{ op: 'budget', category_id: c.id, amount: prev ? Number(prev.monthly_amount) : null }]), after: { category: c.name, monthly: fromPaise(p) } } };
  },
};
const budStatusSchema = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('the month, YYYY-MM; default this month') });
const budgetStatusTool: ToolDef<typeof budStatusSchema> = {
  name: 'budget_status', part: 3, schema: budStatusSchema,
  description: 'Each budgeted category for a month: spent, left, percent used, and a warning when near (80%) or over.',
  handler: async (input, ctx) => {
    const { from, to } = periodOf('month', input.month ? `${input.month}-01` : istDate(ctx.now));
    const { rows, ready } = await budgetStatus(from, to);
    if (!ready) return bad('Budgets are not set up yet. Run supabase/migrations/0016_budgets_scheduled_payments.sql.');
    const items = rows.filter((r) => r.budget !== null).map((r) => { const b = paiseOf(r.budget), s = paiseOf(r.spent); return { category: r.category, budget: fromPaise(b), spent: fromPaise(s), ...(() => { const st = budgetState(s, b); return { left: fromPaise(st.left), used_pct: st.pct, state: st.state }; })() }; });
    const warn = items.filter((i) => i.state !== 'ok');
    return { message: items.length ? `${items.length} budget(s) for ${from.slice(0, 7)}.${warn.length ? ` Watch out: ${warn.map((w) => `${w.category} ${w.state === 'over' ? 'is over' : `is at ${w.used_pct}%`}`).join(', ')}.` : ' All on track.'}` : 'No budgets are set.', data: { month: from.slice(0, 7), items } };
  },
};

// ---- recurring payments --------------------------------------------------------------------------------------------

type Sched = { id: string; name: string; kind: 'expense' | 'income'; amount: number; frequency: Frequency; next_due: string; end_date: string | null; active: boolean; note: string | null; category_id: string | null; account_id: string | null };
const FREQ = z.enum(['once', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly']);

async function findSched(ref: string): Promise<{ s: Sched } | { stop: ToolOutcome }> {
  const { data } = await admin().from('scheduled_payments').select('*').is('deleted_at', null).ilike('name', `%${ref.replace(/[\\%_]/g, ' ')}%`).limit(5);
  const rows = (data ?? []) as Sched[];
  if (!rows.length) return { stop: bad(`No recurring payment matches "${ref}".`) };
  const exact = rows.find((r) => r.name.toLowerCase() === ref.trim().toLowerCase());
  if (rows.length > 1 && !exact) return { stop: { message: `Which one? ${rows.map((r, i) => `${i + 1}. ${r.name}`).join('; ')}. Repeat with the exact name.`, data: { choose_one: rows.map((r) => ({ id: r.id, title: r.name })) } } };
  return { s: exact ?? rows[0] };
}

const recCreateSchema = z.object({ name: z.string().min(1).max(100).describe('what it is, for example Netflix or Rent'), amount: rupees('amount each time'), kind: z.enum(['expense', 'income']).optional().describe('expense (default) or income'), frequency: FREQ.optional().describe('how often; default monthly'), next_due: z.string().describe('the next day it falls on'), end_date: DATE.optional().describe('the last day it can fall on'), category: z.string().optional().describe('category'), account: z.string().optional().describe('account'), note: z.string().max(300).optional().describe('a note') });
const recurringCreate: ToolDef<typeof recCreateSchema> = {
  name: 'recurring_create', part: 3, schema: recCreateSchema, description: 'Add a recurring payment or subscription (or recurring income).',
  handler: async (input, ctx) => {
    const p = toPaise(input.amount);
    if (p === null) return bad(NOT_MONEY);
    const due = toDate(input.next_due, ctx);
    if (!due) return bad(`Could not understand the date "${input.next_due}".`);
    if (input.end_date && input.end_date < due) return bad('The end date is before the first payment.');
    const { data: dup } = await admin().from('scheduled_payments').select('id').is('deleted_at', null).ilike('name', input.name.trim()).eq('amount', fromPaise(p)).eq('next_due', due).limit(1);
    if (dup?.length) return { message: `"${input.name}" is already there. Nothing new added.`, data: { id: dup[0].id, duplicate: true } };
    const cat = input.category ? await categoryByName(input.category) : null;
    const acc = input.account ? await accountByName(input.account) : null;
    if (input.category && !cat) return bad(`No category called "${input.category}".`);
    if (input.account && !acc) return bad(`No account called "${input.account}".`);
    try {
      const s = await createScheduled({ name: input.name, kind: input.kind ?? 'expense', amount: Number(fromPaise(p)), frequency: input.frequency ?? 'monthly', next_due: due, end_date: input.end_date ?? null, category_id: cat?.id ?? null, account_id: acc?.id ?? null, note: input.note ?? null });
      return { message: `Added "${s.name}": ${inr(p)} ${s.frequency}, next on ${due}.`, data: { before: inverse([{ op: 'row_patch', table: 'scheduled_payments', id: s.id, patch: { deleted_at: new Date().toISOString() } }]), after: { id: s.id } } };
    } catch (e) { return fail('Could not add it', e instanceof Error ? e.message : String(e)); }
  },
};
const recUpdateSchema = z.object({ ref: z.string().min(1).describe('the recurring payment: its name'), name: z.string().min(1).max(100).optional().describe('new name'), amount: rupees('new amount').optional(), frequency: FREQ.optional().describe('new frequency'), next_due: z.string().optional().describe('new next day'), end_date: DATE.optional().describe('new last day'), category: z.string().optional().describe('new category'), account: z.string().optional().describe('new account'), note: z.string().max(300).optional().describe('new note') });
const recurringUpdate: ToolDef<typeof recUpdateSchema> = {
  name: 'recurring_update', part: 3, schema: recUpdateSchema, description: 'Change a recurring payment: name, amount, frequency, next day, end day, category, account.',
  handler: async (input, ctx) => {
    const f = await findSched(input.ref);
    if ('stop' in f) return f.stop;
    const patch: Record<string, unknown> = {};
    if (input.name) patch.name = input.name.trim();
    if (input.amount !== undefined) { const p = toPaise(input.amount); if (p === null) return bad(NOT_MONEY); patch.amount = fromPaise(p); }
    if (input.frequency) patch.frequency = input.frequency;
    if (input.next_due) { const d = toDate(input.next_due, ctx); if (!d) return bad(`Could not understand the date "${input.next_due}".`); patch.next_due = d; }
    if (input.end_date) patch.end_date = input.end_date;
    if (input.note !== undefined) patch.note = input.note;
    if (input.category) { const c = await categoryByName(input.category); if (!c) return bad(`No category called "${input.category}".`); patch.category_id = c.id; }
    if (input.account) { const a = await accountByName(input.account); if (!a) return bad(`No account called "${input.account}".`); patch.account_id = a.id; }
    if (!Object.keys(patch).length) return bad('Say what to change.');
    const { error } = await admin().from('scheduled_payments').update(patch).eq('id', f.s.id);
    if (error) return bad(error.message.includes('check') ? 'The end date cannot be before the next payment.' : error.message);
    return { message: `Updated "${f.s.name}".`, data: { before: inverse([{ op: 'row_patch', table: 'scheduled_payments', id: f.s.id, patch: Object.fromEntries(Object.keys(patch).map((k) => [k, (f.s as unknown as Record<string, unknown>)[k] ?? null])) }]), after: patch } };
  },
};
const pauseSchema = z.object({ ref: z.string().min(1).describe('the recurring payment: its name'), paused: z.boolean().optional().describe('true (default) pauses it; false resumes it') });
const recurringPause: ToolDef<typeof pauseSchema> = {
  name: 'recurring_pause', part: 3, schema: pauseSchema, description: 'Pause a recurring payment (it keeps its details and stops showing as upcoming), or resume it.',
  handler: async (input) => {
    const f = await findSched(input.ref);
    if ('stop' in f) return f.stop;
    const paused = input.paused ?? true;
    if (f.s.active === !paused) return bad(`"${f.s.name}" is already ${paused ? 'paused' : 'active'}.`);
    await admin().from('scheduled_payments').update({ active: !paused }).eq('id', f.s.id);
    return { message: `"${f.s.name}" is ${paused ? 'paused' : 'active again'}.`, data: { before: inverse([{ op: 'row_patch', table: 'scheduled_payments', id: f.s.id, patch: { active: f.s.active } }]), after: { active: !paused } } };
  },
};
const recListSchema = z.object({ include_paused: z.boolean().optional().describe('also show paused ones') });
const recurringList: ToolDef<typeof recListSchema> = {
  name: 'recurring_list', part: 3, schema: recListSchema, description: 'Recurring payments and subscriptions with amounts, how often and the next day, and what they add up to per month.',
  handler: async (input) => {
    let q = admin().from('scheduled_payments').select('*').is('deleted_at', null).order('next_due');
    if (!input.include_paused) q = q.eq('active', true);
    const { data, error } = await q;
    if (error) return fail('Could not read them', error.message);
    const rows = (data ?? []) as Sched[];
    const perMonth = rows.filter((r) => r.active && r.kind === 'expense').reduce((n, r) => n + Math.round(paiseOf(r.amount) * ({ weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12, once: 0 }[r.frequency])), 0);
    return { message: `${rows.length} recurring payment(s), about ${inr(perMonth)} a month going out.`, data: rows.map((r) => ({ name: r.name, kind: r.kind, amount: fromPaise(paiseOf(r.amount)), frequency: r.frequency, next: r.next_due, ends: r.end_date ?? undefined, paused: !r.active || undefined })) };
  },
};
const upSchema = z.object({ days: z.union([z.literal(7), z.literal(30)]).optional().describe('look ahead 7 or 30 days; default 7') });

export async function upcomingBills(from: string, days: number): Promise<{ items: { name: string; kind: string; amount: string; date: string; overdue: boolean }[]; out: number; in: number }> {
  const to = addDays(from, days);
  const { data } = await admin().from('scheduled_payments').select('*').is('deleted_at', null).eq('active', true);
  const items = ((data ?? []) as Sched[]).flatMap((s) => occurrences({ ...s, amount: paiseOf(s.amount) / 100 }, from, to)).sort((a, b) => a.date.localeCompare(b.date));
  return { items: items.map((o) => ({ name: o.name, kind: o.kind, amount: fromPaise(Math.round(o.amount * 100)), date: o.date, overdue: o.overdue })), out: items.filter((o) => o.kind === 'expense').reduce((n, o) => n + Math.round(o.amount * 100), 0), in: items.filter((o) => o.kind === 'income').reduce((n, o) => n + Math.round(o.amount * 100), 0) };
}

const billsUpcoming: ToolDef<typeof upSchema> = {
  name: 'bills_upcoming', part: 3, schema: upSchema, description: 'Payments due in the next 7 or 30 days (overdue ones included), and what leaves your account.',
  handler: async (input, ctx) => {
    const days = input.days ?? 7;
    const r = await upcomingBills(istDate(ctx.now), days);
    return { message: r.items.length ? `${r.items.length} payment(s) in the next ${days} days: ${inr(r.out)} going out${r.in ? `, ${inr(r.in)} coming in` : ''}.` : `Nothing due in the next ${days} days.`, data: r.items };
  },
};

// ---- summaries -----------------------------------------------------------------------------------------------------

async function summaryTxs(from: string, to: string): Promise<SummaryTx[]> {
  const { cats, accs } = await names();
  const out: SummaryTx[] = [];
  for (let page = 0; page < 20; page++) {
    const { data, error } = await admin().from('transactions').select('occurred_on,kind,amount,my_share,category_id,account_id,labels').is('deleted_at', null).gte('occurred_on', from).lte('occurred_on', to).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { occurred_on: string; kind: string; amount: number; my_share: number | null; category_id: string | null; account_id: string | null; labels: string[] | null }[]) {
      out.push({ occurred_on: r.occurred_on, kind: r.kind, amount: paiseOf(r.amount), my_share: r.my_share == null ? null : paiseOf(r.my_share), category: r.category_id ? cats.get(r.category_id) ?? null : null, account: r.account_id ? accs.get(r.account_id) ?? null : null, labels: r.labels ?? [] });
    }
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

/** What I spent (my share) on one day, for the reviews. */
export async function spentOn(from: string, to: string): Promise<{ total: number; count: number }> {
  const g = groupSpend(await summaryTxs(from, to), 'none');
  return { total: g.total, count: g.count };
}

/** Income received over a range, in paise. */
export async function incomeBetween(from: string, to: string): Promise<number> {
  return cashFlow((await summaryTxs(from, to)).filter((t) => t.kind === 'income')).income;
}

const sumSchema = z.object({
  period: z.enum(['day', 'week', 'month']).optional().describe('a whole day, week (Mon-Sun) or month containing `date`; or give from and to instead'),
  date: z.string().optional().describe('a day in that period; default today'),
  from: z.string().optional().describe('first day of a custom range'),
  to: z.string().optional().describe('last day of a custom range'),
  group_by: z.enum(['category', 'account', 'tag', 'none']).optional().describe('how to split it; default category'),
  compare: z.boolean().optional().describe('compare with the period just before (default true)'),
});
const spendSummary: ToolDef<typeof sumSchema> = {
  name: 'spend_summary', part: 3, schema: sumSchema,
  description: 'What you spent (your share) over a day, week, month or any range, split by category, account or tag, compared with the period before. Transfers and income are not spending.',
  handler: async (input, ctx) => {
    let from: string | null, to: string | null;
    if (input.from) { from = toDate(input.from, ctx); to = toDate(input.to, ctx); }
    else { const p = periodOf(input.period ?? 'month', toDate(input.date, ctx) ?? istDate(ctx.now)); from = p.from; to = p.to; }
    if (!from || !to || to < from) return bad('Could not understand the dates.');
    const group = input.group_by ?? 'category';
    const prev = previousPeriod(from, to);
    const [now, before] = await Promise.all([summaryTxs(from, to), input.compare === false ? Promise.resolve(null) : summaryTxs(prev.from, prev.to)]);
    const g = groupSpend(now, group), pg = before ? groupSpend(before, group) : null;
    const delta = pg ? change(g.total, pg.total) : null;
    const prevBy = new Map((pg?.rows ?? []).map((r) => [r.name, r.paise]));
    return {
      message: `${inr(g.total)} spent from ${from} to ${to} over ${g.count} entr${g.count === 1 ? 'y' : 'ies'}${pg ? (delta === null ? `; nothing in the period before` : `; ${delta >= 0 ? 'up' : 'down'} ${Math.abs(delta)}% from ${inr(pg.total)} before`) : ''}.${g.rows[0] && group !== 'none' ? ` Most on ${g.rows[0].name}: ${inr(g.rows[0].paise)}.` : ''}`,
      data: { from, to, total: fromPaise(g.total), previous: pg ? { from: prev.from, to: prev.to, total: fromPaise(pg.total), change_pct: delta } : undefined, rows: g.rows.slice(0, 15).map((r) => ({ name: r.name, amount: fromPaise(r.paise), entries: r.count, before: pg ? fromPaise(prevBy.get(r.name) ?? 0) : undefined })) },
    };
  },
};
const flowSchema = z.object({ from: z.string().optional().describe('first day; default the start of this month'), to: z.string().optional().describe('last day; default today'), compare: z.boolean().optional().describe('compare with the period before (default true)') });
const cashFlowReport: ToolDef<typeof flowSchema> = {
  name: 'cash_flow_report', part: 3, schema: flowSchema,
  description: 'Money in, money out and the net over a range, with the pending income still owed to you. Transfers between your accounts are shown separately and are not income or spending.',
  handler: async (input, ctx) => {
    const from = input.from ? toDate(input.from, ctx) : `${istDate(ctx.now).slice(0, 8)}01`, to = toDate(input.to, ctx);
    if (!from || !to || to < from) return bad('Could not understand the dates.');
    const prev = previousPeriod(from, to);
    const [now, before, pend] = await Promise.all([summaryTxs(from, to), input.compare === false ? Promise.resolve(null) : summaryTxs(prev.from, prev.to), admin().from('expected_income').select('amount,tds_amount').eq('status', 'pending')]);
    const f = cashFlow(now), pf = before ? cashFlow(before) : null;
    const owed = ((pend.data ?? []) as { amount: number; tds_amount: number | null }[]).reduce((n, r) => n + paiseOf(r.amount) - paiseOf(r.tds_amount), 0);
    return { message: `From ${from} to ${to}: ${inr(f.income)} in, ${inr(f.expenses)} out, net ${inr(f.net)}${pf ? ` (before: ${inr(pf.net)})` : ''}.${owed ? ` ${inr(owed)} more is owed to you.` : ''}`, data: { from, to, income: fromPaise(f.income), expenses: fromPaise(f.expenses), settlements: fromPaise(f.settlements), net: fromPaise(f.net), transfers_not_counted: fromPaise(f.transfers), owed_to_you: fromPaise(owed), previous: pf ? { from: prev.from, to: prev.to, income: fromPaise(pf.income), expenses: fromPaise(pf.expenses), net: fromPaise(pf.net) } : undefined } };
  },
};

// ---- savings goals -------------------------------------------------------------------------------------------------

type Sav = { id: string; name: string; target_amount: number; saved_amount: number; target_date: string | null; goal_id: string | null; status: string };
async function findSav(ref: string): Promise<{ s: Sav } | { stop: ToolOutcome }> {
  const { data, error } = await admin().from('savings_goals').select('*').neq('status', 'dropped').ilike('name', `%${ref.replace(/[\\%_]/g, ' ')}%`).limit(5);
  if (error) return { stop: fail('Could not read savings goals', error.message) };
  const rows = (data ?? []) as Sav[];
  if (!rows.length) return { stop: bad(`No savings goal matches "${ref}".`) };
  const exact = rows.find((r) => r.name.toLowerCase() === ref.trim().toLowerCase());
  if (rows.length > 1 && !exact) return { stop: { message: `Which one? ${rows.map((r, i) => `${i + 1}. ${r.name}`).join('; ')}. Repeat with the exact name.`, data: { choose_one: rows.map((r) => ({ id: r.id, title: r.name })) } } };
  return { s: exact ?? rows[0] };
}
const savView = (s: Sav, today: string) => {
  const t = paiseOf(s.target_amount), v = paiseOf(s.saved_amount), left = Math.max(0, t - v);
  const months = s.target_date ? Math.max(1, Math.round((Date.parse(s.target_date) - Date.parse(today)) / (30 * 86_400_000))) : null;
  return { name: s.name, target: fromPaise(t), saved: fromPaise(v), left: fromPaise(left), progress_pct: Math.min(100, Math.round((v / t) * 100)), target_date: s.target_date ?? undefined, per_month_needed: months && left ? fromPaise(Math.ceil(left / months)) : undefined, status: s.status };
};
const savCreateSchema = z.object({ name: z.string().min(1).max(100).describe('what you are saving for'), target_amount: rupees('how much you want to reach'), target_date: DATE.optional().describe('by when'), saved_amount: rupees('what you already have').optional(), goal_ref: z.string().optional().describe('link it to a goal (id or name)') });
const savingsCreate: ToolDef<typeof savCreateSchema> = {
  name: 'savings_goal_create', part: 3, schema: savCreateSchema, description: 'Start a savings goal with a target amount and date.',
  handler: async (input, ctx) => {
    const t = toPaise(input.target_amount), saved = input.saved_amount === undefined ? 0 : toPaise(input.saved_amount);
    if (t === null || t === 0 || saved === null) return bad(NOT_MONEY);
    const links = await resolveLinks({ goal_ref: input.goal_ref }, ctx);
    if ('stop' in links) return links.stop;
    const { data, error } = await admin().from('savings_goals').insert({ name: input.name.trim(), target_amount: fromPaise(t), saved_amount: fromPaise(saved), target_date: input.target_date ?? null, goal_id: links.goal_id ?? null }).select('*').single();
    if (error) return fail('Could not save it', error.message);
    return { message: `Savings goal "${input.name}": ${inr(t)}${input.target_date ? ` by ${input.target_date}` : ''}.`, data: { before: inverse([{ op: 'row_patch', table: 'savings_goals', id: data.id, patch: { status: 'dropped' } }]), after: savView(data as Sav, istDate(ctx.now)) } };
  },
};
const savAddSchema = z.object({ ref: z.string().min(1).describe('the savings goal: its name'), amount: rupees('amount put aside now (use a minus sign to take some out is not allowed; use savings_goal_update)') });
const savingsAdd: ToolDef<typeof savAddSchema> = {
  name: 'savings_goal_add', part: 3, schema: savAddSchema, description: 'Add money you have put aside to a savings goal and show the progress.',
  handler: async (input, ctx) => {
    const p = toPaise(input.amount);
    if (p === null || p === 0) return bad(NOT_MONEY);
    const f = await findSav(input.ref);
    if ('stop' in f) return f.stop;
    const next = paiseOf(f.s.saved_amount) + p;
    const done = next >= paiseOf(f.s.target_amount);
    await admin().from('savings_goals').update({ saved_amount: fromPaise(next), ...(done ? { status: 'done' } : {}) }).eq('id', f.s.id);
    const v = savView({ ...f.s, saved_amount: next / 100 }, istDate(ctx.now));
    return { message: `${f.s.name}: ${inr(next)} of ${inr(paiseOf(f.s.target_amount))} (${v.progress_pct}%).${done ? ' Goal reached!' : ''}`, data: { before: inverse([{ op: 'row_patch', table: 'savings_goals', id: f.s.id, patch: { saved_amount: fromPaise(paiseOf(f.s.saved_amount)), status: f.s.status } }]), after: v } };
  },
};
const savUpdateSchema = z.object({ ref: z.string().min(1).describe('the savings goal: its name'), name: z.string().min(1).max(100).optional().describe('new name'), target_amount: rupees('new target').optional(), saved_amount: rupees('set what you have saved so far').optional(), target_date: DATE.optional().describe('new target day'), goal_ref: z.string().optional().describe('link it to a goal'), status: z.enum(['active', 'done', 'dropped']).optional().describe('active, done or dropped (never deleted)') });
const savingsUpdate: ToolDef<typeof savUpdateSchema> = {
  name: 'savings_goal_update', part: 3, schema: savUpdateSchema, description: 'Change a savings goal: name, target, amount saved, date, link, or mark it done or dropped.',
  handler: async (input, ctx) => {
    const f = await findSav(input.ref);
    if ('stop' in f) return f.stop;
    const patch: Record<string, unknown> = {};
    if (input.name) patch.name = input.name.trim();
    if (input.target_amount !== undefined) { const p = toPaise(input.target_amount); if (p === null || p === 0) return bad(NOT_MONEY); patch.target_amount = fromPaise(p); }
    if (input.saved_amount !== undefined) { const p = toPaise(input.saved_amount); if (p === null) return bad(NOT_MONEY); patch.saved_amount = fromPaise(p); }
    if (input.target_date) patch.target_date = input.target_date;
    if (input.status) patch.status = input.status;
    if (input.goal_ref) { const l = await resolveLinks({ goal_ref: input.goal_ref }, ctx); if ('stop' in l) return l.stop; patch.goal_id = l.goal_id; }
    if (!Object.keys(patch).length) return bad('Say what to change.');
    await admin().from('savings_goals').update(patch).eq('id', f.s.id);
    return { message: `Updated "${f.s.name}".`, data: { before: inverse([{ op: 'row_patch', table: 'savings_goals', id: f.s.id, patch: Object.fromEntries(Object.keys(patch).map((k) => [k, (f.s as unknown as Record<string, unknown>)[k] ?? null])) }]), after: patch } };
  },
};
const savListSchema = z.object({ include_done: z.boolean().optional().describe('also show finished goals') });
const savingsList: ToolDef<typeof savListSchema> = {
  name: 'savings_goal_list', part: 3, schema: savListSchema, description: 'Savings goals with target, saved so far, progress and what is needed per month.',
  handler: async (input, ctx) => {
    let q = admin().from('savings_goals').select('*').neq('status', 'dropped').order('target_date', { nullsFirst: false });
    if (!input.include_done) q = q.eq('status', 'active');
    const { data, error } = await q;
    if (error) return fail('Could not read savings goals', error.message);
    const items = ((data ?? []) as Sav[]).map((s) => savView(s, istDate(ctx.now)));
    return { message: items.length ? `${items.length} savings goal(s).` : 'No savings goals yet.', data: items };
  },
};

export const moneyTools2: ToolDef[] = [
  expenseCreate, expenseNone, expenseList, expenseUpdate, expenseVoid,
  incomeCreate, incomeList, incomeUpdate, incomeReceived, incomeVoidTx, incomeVoidPending,
  categoryList, categoryCreate, categoryUpdate, accountList, accountCreate, accountUpdate,
  transferCreate, transferList, budgetSet, budgetStatusTool,
  recurringCreate, recurringUpdate, recurringPause, recurringList, billsUpcoming,
  spendSummary, cashFlowReport, savingsCreate, savingsAdd, savingsUpdate, savingsList,
] as ToolDef[];
void apply; // preview/apply is for the bulk tools; nothing here changes many entries at once
