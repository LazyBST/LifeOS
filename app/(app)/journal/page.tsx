import { listAllJournal } from '@/lib/domain/journal';
import { entityPagesOn } from '@/lib/domain/page-docs';
import { istDate } from '@/lib/time';
import { JournalWorkspace } from '@/components/journal/JournalWorkspace';

export default async function JournalPage() {
  const [entries, pages] = await Promise.all([listAllJournal(), entityPagesOn()]);
  return (
    <div data-full-page={pages || undefined} className={pages ? 'space-y-4 px-4 py-4 md:px-6 md:py-10 xl:px-12' : 'space-y-4 p-4'}>
      <h1 className="text-xl font-semibold">Journal</h1>
      <JournalWorkspace entries={entries} today={istDate()} pages={pages} />
    </div>
  );
}
