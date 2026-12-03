import { describe, expect, it } from 'vitest';
import { fromPaise, inr, paiseOf, parseQuickEntry, toPaise } from '@/lib/domain/money-exact';
import { budgetState, cashFlow, change, groupSpend, periodOf, previousPeriod, type SummaryTx } from '@/lib/domain/money-summary';

describe('exact rupees', () => {
  it('reads amounts as whole paise without floating point', () => {
    expect(toPaise('450')).toBe(45000);
    expect(toPaise('₹1,20,000.25')).toBe(12000025);
    expect(toPaise(0.1)).toBe(10);
    expect(toPaise('19.99')).toBe(1999);
    expect(toPaise(1.005)).toBeNull(); // three decimals is not money
    for (const bad of ['', 'abc', '-5', '1.234', '12e3', 'NaN']) expect(toPaise(bad)).toBeNull();
    expect(paiseOf('450.10')).toBe(45010);
    expect(paiseOf(0.07 + 0.01)).toBe(8); // a float sum that is 0.08000000000000002 still lands on 8 paise
  });
  it('writes paise back as an exact decimal and groups lakhs the Indian way', () => {
    expect(fromPaise(45050)).toBe('450.50');
    expect(fromPaise(5)).toBe('0.05');
    expect(fromPaise(-1999)).toBe('-19.99');
    expect(inr(12345678)).toBe('₹1,23,456.78');
    expect(inr(45000)).toBe('₹450');
    expect(inr(-100050)).toBe('-₹1,000.50');
  });
  it('understands quick entries like "spent 450 on lunch"', () => {
    expect(parseQuickEntry('spent 450 on lunch')).toEqual({ amount: '450', description: 'lunch' });
    expect(parseQuickEntry('paid ₹1,200 for auto to office')).toEqual({ amount: '1200', description: 'auto to office' });
    expect(parseQuickEntry('coffee 120')).toEqual({ amount: '120', description: 'coffee' });
    expect(parseQuickEntry('bought 99.50 rupees groceries')).toEqual({ amount: '99.50', description: 'groceries' });
    expect(parseQuickEntry('lunch with the team')).toBeNull();
  });
});

const tx = (o: Partial<SummaryTx>): SummaryTx => ({ occurred_on: '2026-12-01', kind: 'expense', amount: 10000, my_share: null, category: 'Food', account: 'HDFC', labels: [], ...o });

describe('summaries', () => {
  it('groups spending by category, account or tag using my share, and ignores income and transfers', () => {
    const txs = [tx({}), tx({ amount: 30000, my_share: 15000, category: 'Rent', labels: ['Necessity'] }), tx({ kind: 'income', amount: 999999 }), tx({ kind: 'transfer', amount: 5000 })];
    const cat = groupSpend(txs, 'category');
    expect(cat.total).toBe(25000);
    expect(cat.rows).toEqual([{ name: 'Rent', paise: 15000, count: 1 }, { name: 'Food', paise: 10000, count: 1 }]);
    expect(groupSpend(txs, 'tag').rows.map((r) => r.name)).toEqual(['Necessity', 'Untagged']);
    expect(groupSpend(txs, 'account').rows[0]).toEqual({ name: 'HDFC', paise: 25000, count: 2 });
  });
  it('knows the previous period, week and month bounds, and percentage change', () => {
    expect(previousPeriod('2026-12-01', '2026-12-07')).toEqual({ from: '2026-11-24', to: '2026-11-30' });
    expect(periodOf('week', '2026-12-04')).toEqual({ from: '2026-11-30', to: '2026-12-06' }); // Friday
    expect(periodOf('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(change(150, 100)).toBe(50);
    expect(change(50, 0)).toBeNull();
  });
  it('cash flow never counts a transfer as income or spending', () => {
    expect(cashFlow([{ kind: 'income', amount: 100000 }, { kind: 'expense', amount: 30000 }, { kind: 'transfer', amount: 50000 }, { kind: 'settlement', amount: -5000 }])).toEqual({ income: 100000, expenses: 30000, settlements: -5000, transfers: 50000, net: 65000 });
  });
  it('budget status warns when near (80%) and over', () => {
    expect(budgetState(5000, 10000)).toEqual({ left: 5000, pct: 50, state: 'ok' });
    expect(budgetState(8000, 10000).state).toBe('near');
    expect(budgetState(10000, 10000).state).toBe('near');
    expect(budgetState(10001, 10000)).toMatchObject({ state: 'over', left: -1 });
  });
});
