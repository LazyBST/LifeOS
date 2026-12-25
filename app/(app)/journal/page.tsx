import { listAllJournal } from '@/lib/domain/journal';
import { istDate } from '@/lib/time';
import { JournalWorkspace } from '@/components/journal/JournalWorkspace';

export default async function JournalPage() {
  const entries = await listAllJournal();
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Journal</h1>
      <JournalWorkspace entries={entries} today={istDate()} />
    </div>
  );
}
