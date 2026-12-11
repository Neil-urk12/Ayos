/**
 * Status-change and update notifications to reporters (FR-12, FR-20). Ported from the
 * notify_reporters Cloud Function (functions/main.py, notify.py): after a report changes, tell
 * everyone who filed or joined it, except whoever made the change.
 */
import { and, eq, inArray } from 'drizzle-orm';

import type { Database } from '../db/client';
import { pushTokens, supporters, type ReportRow } from '../db/schema';
import type { Bindings } from '../env';
import { sendToTokens } from './fcm';

export const STATUS_LABELS: Record<string, string> = {
  received: 'Received',
  verified: 'Verified',
  in_progress: 'In progress',
  resolved: 'Resolved',
  removed: 'Removed',
};

/** Written by a resident reopening their report, not an LGU update, so it isn't announced. */
export const REOPEN_NOTE = 'Reopened after you said it is still broken';

/** Android notification channel the app creates (apps/mobile/src/lib/notifications.ts). */
export const ANDROID_CHANNEL = 'status-updates';

export type Notice = { title: string; body: string };

type ReportFields = Partial<Pick<ReportRow, 'title' | 'status' | 'statusNote' | 'mergedInto'>>;

/** What to tell reporters about this update, or null if it isn't worth a notification. */
export function describeChange(before: ReportFields, after: ReportFields): Notice | null {
  const title = after.title || 'Your report';
  const status = after.status;
  const note = (after.statusNote ?? '').trim();
  const oldNote = (before.statusNote ?? '').trim();

  if (after.mergedInto && after.mergedInto !== before.mergedInto) {
    return {
      title: `${title}: combined with ${after.mergedInto}`,
      body: "LGU staff found the same problem reported by others. You'll get its updates now.",
    };
  }

  if (status && status !== before.status && STATUS_LABELS[status]) {
    const label = STATUS_LABELS[status];
    const body =
      status === 'resolved'
        ? 'The LGU marked it fixed. Is it? Open the report to confirm.'
        : note && note !== REOPEN_NOTE
          ? note
          : `Status changed to ${label}.`;
    return { title: `${title}: ${label}`, body };
  }

  if (note && note !== oldNote && note !== REOPEN_NOTE) {
    return { title: `${title}: update from the LGU`, body: note };
  }
  return null;
}

/** Everyone who filed or joined the report, minus whoever made the change. */
export function recipients(
  reporterId: string | null | undefined,
  supporterIds: string[],
  actorId: string | null,
): string[] {
  const seen: string[] = [];
  for (const uid of [reporterId, ...supporterIds]) {
    if (uid && uid !== actorId && !seen.includes(uid)) seen.push(uid);
  }
  return seen;
}

export type ReportChange = { before: ReportRow; after: ReportRow };

/** Sends the notifications for these changes. Run it with waitUntil, after the write. */
export async function notifyChanges(
  env: Bindings,
  db: Database,
  changes: ReportChange[],
  actorId: string | null,
) {
  const { FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY } = env;
  if (!FCM_PROJECT_ID || !FCM_CLIENT_EMAIL || !FCM_PRIVATE_KEY) return;
  const config = {
    projectId: FCM_PROJECT_ID,
    clientEmail: FCM_CLIENT_EMAIL,
    privateKey: FCM_PRIVATE_KEY,
  };

  for (const { before, after } of changes) {
    const notice = describeChange(before, after);
    if (!notice) continue;
    try {
      const supporterRows = await db
        .select({ userId: supporters.userId })
        .from(supporters)
        .where(eq(supporters.reportId, after.id));
      const uids = recipients(
        after.reporterId,
        supporterRows.map((s) => s.userId),
        actorId,
      );
      if (uids.length === 0) continue;
      const rows = await db
        .select({ userId: pushTokens.userId, token: pushTokens.token })
        .from(pushTokens)
        .where(inArray(pushTokens.userId, uids));
      if (rows.length === 0) continue;

      const stale = await sendToTokens(
        config,
        rows.map((r) => r.token),
        { ...notice, data: { reportId: after.id }, androidChannel: ANDROID_CHANNEL },
      );
      for (const token of stale) {
        const owner = rows.find((r) => r.token === token);
        if (owner) {
          await db
            .delete(pushTokens)
            .where(and(eq(pushTokens.userId, owner.userId), eq(pushTokens.token, token)));
        }
      }
    } catch (error) {
      console.error(`[notify] Could not notify about ${after.id}:`, error);
    }
  }
}
