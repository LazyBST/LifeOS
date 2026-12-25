import 'server-only';
import { sendPush, type PushPayload } from '@/lib/push/send';
import { getConfig } from '@/lib/domain/config';
import { istParts } from '@/lib/time';

export type Notification = PushPayload & {
  /** sent even in quiet hours (22:30-07:00); the nightly review and explicit reminders set this */
  bypassQuietHours?: boolean;
};

/** 22:30 to 07:00 IST (spec section 8). */
export function inQuietHours(now = new Date()): boolean {
  const { hour, minute } = istParts(now);
  const mins = hour * 60 + minute;
  return mins >= 22 * 60 + 30 || mins < 7 * 60;
}

/** The single delivery path for every proactive message: a push to the installed app, unless push is off or it is quiet hours. */
export async function notify(n: Notification): Promise<{ push: string }> {
  const cfg = await getConfig();
  if (!cfg.push_enabled) return { push: 'push disabled in settings' };
  if (inQuietHours() && !n.bypassQuietHours) return { push: 'suppressed: quiet hours' };
  const res = await sendPush({ title: n.title, body: n.body, tag: n.tag, url: n.url, actions: n.actions, id: n.id });
  return { push: res.skipped ?? `sent to ${res.sent} device(s)` };
}
