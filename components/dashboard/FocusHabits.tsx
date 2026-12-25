import { habitStatuses, inSavedOrder } from '@/lib/domain/habits';
import { istDate } from '@/lib/time';
import { FocusToday } from './FocusToday';

/** Today's focus habits on one slim line, above everything else on the dashboard. Nothing when there are none left. */
export async function FocusHabits() {
  const today = istDate();
  const focus = await inSavedOrder((await habitStatuses(today).catch(() => [])).filter((s) => s.is_focus && s.due));
  if (!focus.length) return null;
  return <FocusToday today={today} items={focus.map((s) => ({ id: s.id, title: s.name, emoji: s.emoji, streak: s.current_streak, done: s.done, skipped: s.skipped, missed: s.missed, missedOn: s.missed_on, ...(s.value > 0 && !s.done ? { value: s.value } : {}) }))} />;
}

export default FocusHabits;
