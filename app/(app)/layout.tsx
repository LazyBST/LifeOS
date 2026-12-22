import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { syncGoogleIfStale } from '@/lib/google/auto';
import { currentUser } from '@/lib/auth';
import { PageContextProvider } from '@/components/chat/page-context';
import { StatusProvider } from '@/components/status/StatusProvider';
import { listStatuses } from '@/lib/domain/statuses';
import { listAreas } from '@/lib/domain/areas';
import { AppShell } from '@/components/shell/AppShell';

// syncing Google can take a while on the first run; allow it the full minute
export const maxDuration = 60;

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect('/login');

  // refresh Google in the background after the page is sent; no scheduled job needed
  after(() => syncGoogleIfStale());
  // the two lookups do not depend on each other: ask for both at once
  const [statuses, areas] = await Promise.all([listStatuses(), listAreas()]);
  return (
    <StatusProvider statuses={statuses}>
      <PageContextProvider>
        <AppShell areas={areas}>{children}</AppShell>
      </PageContextProvider>
    </StatusProvider>
  );
}
