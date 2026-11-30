import Link from 'next/link';
import { SetPageContext } from '@/components/chat/page-context';
import { TransactionsExplorer } from '@/components/money/TransactionsExplorer';
import { CategoriesDialog } from '@/components/money/CategoriesDialog';
import { ImportDialog } from '@/components/money/ImportDialog';
import { FindTransfers } from '@/components/money/FindTransfers';
import { Amt } from '@/components/money/Amt';
import { accountBalances, listAccounts, listCategories, listLabels } from '@/lib/domain/money';

/** All transactions with filters. Every cell is editable in place. */
export default async function TransactionsPage() {
  const [categories, accounts, labels, balances] = await Promise.all([listCategories(), listAccounts(), listLabels(), accountBalances()]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <SetPageContext ctx={{ route: '/money/transactions', entity_type: 'none' }} />
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Transactions</h1>
        <div className="flex items-center gap-2">
          <CategoriesDialog categories={categories} labels={labels} />
          <ImportDialog />
          <FindTransfers />
          <Link href="/money" className="rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">← Money</Link>
        </div>
      </div>
      {balances.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Account balances">
          {balances.map((a) => (
            <div key={a.id} className="min-w-[8.5rem] rounded-xl border bg-card px-3 py-2">
              <div className="truncate text-xs text-muted-foreground">{a.name}</div>
              <div className={`text-lg font-semibold leading-tight tabular-nums ${a.balance < 0 ? 'text-red-600 dark:text-red-400' : ''}`}><Amt value={a.balance} /></div>
            </div>
          ))}
          {balances.length > 1 && (
            <div className="min-w-[8.5rem] rounded-xl border border-dashed px-3 py-2">
              <div className="text-xs text-muted-foreground">Total</div>
              <div className="text-lg font-semibold leading-tight tabular-nums"><Amt value={balances.reduce((n, a) => n + a.balance, 0)} /></div>
            </div>
          )}
        </div>
      )}
      <TransactionsExplorer categories={categories.map((c) => ({ id: c.id, name: c.name }))} accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} labels={labels} />
    </div>
  );
}
