import { SetPageContext } from '@/components/chat/page-context';
import { CalendarWeek } from '@/components/dashboard/CalendarWeek';
import { weekData } from '@/lib/domain/calweek';
import { weekStart } from '@/lib/domain/lifecal-math';
import { istDate } from '@/lib/time';

/** Your calendar on a page of its own: week or day, with drag and drop. The current week arrives with the page, so there is
 *  something to look at straight away instead of an empty grid that fills in after a second request. */
export default async function CalendarPage() {
  const initial = await weekData(weekStart(istDate())).catch(() => null);
  return (
    <div className="flex h-[calc(100dvh-4.5rem)] flex-col gap-3 p-3 sm:p-6 md:h-dvh">
      <SetPageContext ctx={{ route: '/calendar', entity_type: 'none' }} />
      <h1 className="text-xl font-semibold">Calendar</h1>
      <div className="min-h-0 flex-1"><CalendarWeek initial={initial} /></div>
    </div>
  );
}
