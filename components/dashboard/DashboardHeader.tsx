import { formatDate, istDate } from '@/lib/time';

/** The page title and today's date. */
export function DashboardHeader() {
  const today = istDate();
  return (
    <div>
      <h1 className="text-lg font-semibold">Dashboard</h1>
      <p className="text-sm text-muted-foreground">{formatDate(today)}</p>
    </div>
  );
}

export default DashboardHeader;
