import { listAreas, areaSlug, areaColor } from '@/lib/domain/areas';
import { Sidebar, type NavArea } from '@/components/shell/Sidebar';
import { BottomNav } from '@/components/shell/BottomNav';
import { PomodoroRoot } from '@/components/pomodoro/PomodoroRoot';

/**
 * Server component: desktop sidebar + mobile bottom nav + page
 * content. Fetches the Areas once here so both nav variants share the
 * same list.
 */
export async function AppShell({ children, areas: given }: { children: React.ReactNode; areas?: Awaited<ReturnType<typeof listAreas>> }) {
  const areas = given ?? (await listAreas());
  const navAreas: NavArea[] = areas.map((area) => ({
    id: area.id,
    name: area.name,
    slug: areaSlug(area.name),
    color: areaColor(area),
  }));

  return (
    <div className="flex min-h-dvh">
      <Sidebar areas={navAreas} />
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        {/* a page marked data-full-page (the area pages) runs edge to edge on a plain sheet; every other page keeps its margins */}
        <main className="min-w-0 flex-1 pb-16 has-[[data-full-page]]:bg-card md:pb-0"><div className="mx-auto w-full lg:w-[90%] lg:has-[[data-full-page]]:w-full">{children}</div></main>
        <BottomNav />
      </div>
      <PomodoroRoot />
    </div>
  );
}

export default AppShell;
