// Pure money maths for the connector: spending summaries with a comparison to the previous period, cash flow, budget
// status. Every amount here is whole paise.
import { addDays, daysBetween } from '@/lib/time';

export type SummaryTx = { occurred_on: string; kind: string; amount: number; my_share: number | null; category: string | null; account: string | null; labels: string[] };

export type Group = 'category' | 'account' | 'tag' | 'none';
export type Row = { name: string; paise: number; count: number };

/** What an expense cost me: my share when the bill was split, else the whole amount. */
export const mine = (t: Pick<SummaryTx, 'amount' | 'my_share'>): number => (t.my_share ?? t.amount);

export function groupSpend(txs: SummaryTx[], group: Group): { total: number; count: number; rows: Row[] } {
  const map = new Map<string, Row>();
  let total = 0, count = 0;
  for (const t of txs) {
    if (t.kind !== 'expense') continue;
    const p = mine(t);
    total += p; count++;
    const keys = group === 'category' ? [t.category ?? 'Uncategorised'] : group === 'account' ? [t.account ?? 'No account'] : group === 'tag' ? (t.labels.length ? t.labels : ['Untagged']) : ['All spending'];
    for (const k of keys) { const r = map.get(k) ?? { name: k, paise: 0, count: 0 }; r.paise += p; r.count++; map.set(k, r); }
  }
  return { total, count, rows: [...map.values()].sort((a, b) => b.paise - a.paise) };
}

/** The period just before [from, to], the same number of days long. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const days = daysBetween(from, to) + 1;
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

/** [from, to] for a word: day, week (Monday to Sunday), month, containing `date`. */
export function periodOf(kind: 'day' | 'week' | 'month', date: string): { from: string; to: string } {
  if (kind === 'day') return { from: date, to: date };
  if (kind === 'month') {
    const [y, m] = date.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
  }
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return { from: addDays(date, -dow), to: addDays(date, 6 - dow) };
}

export const change = (now: number, before: number): number | null => (before === 0 ? null : Math.round(((now - before) / before) * 100));

export type Flow = { income: number; expenses: number; settlements: number; net: number; transfers: number };

/** Cash that came in and went out. Transfers between own accounts are counted separately and never as either. */
export function cashFlow(txs: Pick<SummaryTx, 'kind' | 'amount'>[]): Flow {
  let income = 0, expenses = 0, settlements = 0, transfers = 0;
  for (const t of txs) {
    if (t.kind === 'income') income += t.amount;
    else if (t.kind === 'expense') expenses += t.amount;
    else if (t.kind === 'settlement') settlements += t.amount;
    else if (t.kind === 'transfer') transfers += t.amount;
  }
  return { income, expenses, settlements, transfers, net: income - expenses + settlements };
}

export type BudgetState = 'ok' | 'near' | 'over';
export function budgetState(spent: number, budget: number): { left: number; pct: number; state: BudgetState } {
  const pct = budget > 0 ? Math.round((spent / budget) * 100) : 0;
  return { left: budget - spent, pct, state: spent > budget ? 'over' : pct >= 80 ? 'near' : 'ok' };
}
