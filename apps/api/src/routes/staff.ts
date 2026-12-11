/**
 * Staff dashboard writes (apps/web). These were client-side Firestore batches and transactions;
 * now each is one server transaction, so the group's members and counts are read where they're
 * written. An issue group is a lead report plus the reports merged into it (mergedInto == lead).
 */
import { zValidator } from '@hono/zod-validator';
import { eq, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import type { Tx } from '../db/client';
import { duplicateSuggestions, reports, type ReportRow, type Status } from '../db/schema';
import type { AppEnv } from '../env';
import { requireStaff } from '../lib/auth';
import { background } from '../lib/background';
import { conflict, invalid, notFound } from '../lib/errors';
import { notifyChanges, type ReportChange } from '../lib/notify';
import { report as toJson } from '../lib/serialize';
import { validate } from '../lib/validate';

type Patch = Partial<typeof reports.$inferInsert>;

/** The lead and every report merged into it, lead first. */
async function members(tx: Tx, groupId: string) {
  const rows = await tx
    .select()
    .from(reports)
    .where(or(eq(reports.id, groupId), eq(reports.mergedInto, groupId)));
  const lead = rows.find((r) => r.id === groupId);
  if (!lead) throw notFound(`${groupId} no longer exists.`);
  return [lead, ...rows.filter((r) => r.id !== groupId)];
}

async function apply(tx: Tx, row: ReportRow, patch: Patch): Promise<ReportChange> {
  const [after] = await tx.update(reports).set(patch).where(eq(reports.id, row.id)).returning();
  return { before: row, after };
}

/** Sends the notifications for these changes after the response, and answers with the rows. */
function done(c: Context<AppEnv>, changes: ReportChange[]) {
  const user = c.get('user');
  background(c, notifyChanges(c.env, c.get('db'), changes, user?.id ?? null));
  return c.json(changes.map((change) => toJson(change.after)));
}

const union = (list: string[] | null, id: string) => [...new Set([...(list ?? []), id])];

const staffName = (c: Context<AppEnv>) => {
  const user = c.get('user');
  return user?.fullName || user?.email || 'Staff';
};

/**
 * Date labels the mobile app shows as-is ("Nov 15", "Nov 15, 9:43 AM"). The dashboard formats
 * them in the LGU's local time and sends them, since the server runs in UTC.
 */
const labels = z.object({ day: z.string().max(50), dayTime: z.string().max(50) });

export const staffRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    requireStaff(c);
    await next();
  })
  /** Every report ever filed, for the queue, map, duplicate review and analytics. */
  .get('/reports', async (c) => {
    const rows = await c.get('db').select().from(reports);
    return c.json(rows.map(toJson));
  })
  /** Sets the status on the group and every merged report, so each resident sees it. */
  .post(
    '/groups/:id/status',
    zValidator(
      'json',
      z.object({ status: z.enum(['received', 'verified', 'in_progress', 'resolved']), labels }),
      validate,
    ),
    async (c) => {
      const groupId = c.req.param('id');
      const { status, labels: l } = c.req.valid('json');
      const now = new Date();
      const changes = await c.get('db').transaction(async (tx) => {
        const out: ReportChange[] = [];
        for (const member of await members(tx, groupId)) {
          const patch: Patch = { status };
          // Leaving Removed: put back the note from before the removal, then drop the saved state.
          if (member.status === 'removed') {
            Object.assign(patch, {
              statusNote: member.preRemoval?.statusNote ?? null,
              preRemoval: null,
              removedBy: null,
            });
          }
          if (status !== 'received' && !member.verifiedAt) {
            patch.verifiedAt = l.dayTime;
            patch.verifiedAtTs = now;
          }
          if (status === 'resolved') {
            // Resolving answers the residents' "Looks fixed" reports, so they're reviewed.
            if (member.id === groupId) patch.fixReviewedCount = member.confirmFixed;
            patch.resolvedOn = l.day;
            patch.resolvedAtTs = now;
            // The mobile app asks the reporter "LGU marked this fixed. Is it?"
            patch.awaitingConfirmation = true;
          } else {
            patch.resolvedOn = null;
            patch.resolvedAtTs = null;
            patch.awaitingConfirmation = null;
          }
          out.push(await apply(tx, member, patch));
        }
        return out;
      });
      return done(c, changes);
    },
  )
  .patch(
    '/reports/:id/severity',
    zValidator('json', z.object({ severity: z.number().int().min(1).max(5) }), validate),
    async (c) => {
      const [row] = await c
        .get('db')
        .update(reports)
        .set({ severity: c.req.valid('json').severity })
        .where(eq(reports.id, c.req.param('id')))
        .returning();
      if (!row) throw notFound();
      return c.json(toJson(row));
    },
  )
  /** Posts the update as the status note on every report in the group. */
  .post(
    '/groups/:id/update',
    zValidator('json', z.object({ note: z.string().trim().min(1).max(2000) }), validate),
    async (c) => {
      const { note } = c.req.valid('json');
      const changes = await c.get('db').transaction(async (tx) => {
        const out: ReportChange[] = [];
        for (const member of await members(tx, c.req.param('id'))) {
          out.push(await apply(tx, member, { statusNote: note }));
        }
        return out;
      });
      return done(c, changes);
    },
  )
  /**
   * Removes an invalid issue group (FR-20): every report in it becomes 'removed', with the
   * reason as the status note so reporters are told why. Restorable.
   */
  .post(
    '/groups/:id/remove',
    zValidator('json', z.object({ reason: z.string().trim().min(1).max(2000) }), validate),
    async (c) => {
      const { reason } = c.req.valid('json');
      const uid = c.get('user')!.id;
      const changes = await c.get('db').transaction(async (tx) => {
        const out: ReportChange[] = [];
        for (const member of await members(tx, c.req.param('id'))) {
          if (member.status === 'removed') continue;
          out.push(
            await apply(tx, member, {
              status: 'removed',
              statusNote: reason,
              preRemoval: { status: member.status, statusNote: member.statusNote ?? null },
              removedBy: uid,
            }),
          );
        }
        return out;
      });
      return done(c, changes);
    },
  )
  /** Undoes remove: puts back each report's status and note from before the removal. */
  .post('/groups/:id/restore', async (c) => {
    const changes = await c.get('db').transaction(async (tx) => {
      const out: ReportChange[] = [];
      for (const member of await members(tx, c.req.param('id'))) {
        if (member.status !== 'removed') continue;
        out.push(
          await apply(tx, member, {
            status: member.preRemoval?.status ?? 'received',
            statusNote: member.preRemoval?.statusNote ?? null,
            preRemoval: null,
            removedBy: null,
          }),
        );
      }
      return out;
    });
    return done(c, changes);
  })
  /** Clears the "Looks fixed" flag without resolving: staff checked and it's still broken. */
  .post('/groups/:id/dismiss-looks-fixed', async (c) => {
    const [row] = await c
      .get('db')
      .update(reports)
      .set({ fixReviewedCount: sql`${reports.confirmFixed}` })
      .where(eq(reports.id, c.req.param('id')))
      .returning();
    if (!row) throw notFound();
    return c.json(toJson(row));
  })
  /** Clears "Needs manual check" on these reports of the group: staff looked at the photos. */
  .post(
    '/groups/:id/photos-checked',
    zValidator('json', z.object({ reportIds: z.array(z.string()).min(1).max(200) }), validate),
    async (c) => {
      const { reportIds } = c.req.valid('json');
      const uid = c.get('user')!.id;
      const changes = await c.get('db').transaction(async (tx) => {
        const out: ReportChange[] = [];
        for (const member of await members(tx, c.req.param('id'))) {
          if (!reportIds.includes(member.id) || !member.imageAnalysis) continue;
          out.push(
            await apply(tx, member, {
              imageAnalysis: {
                ...member.imageAnalysis,
                status: 'checked',
                checkedBy: uid,
                updatedAt: Date.now(),
              },
            }),
          );
        }
        return out;
      });
      return c.json(changes.map((change) => toJson(change.after)));
    },
  )
  /** Splits a merged report back out into its own group. */
  .post(
    '/groups/:id/unmerge',
    zValidator('json', z.object({ reportId: z.string().min(1) }), validate),
    async (c) => {
      const groupId = c.req.param('id');
      const { reportId } = c.req.valid('json');
      const uid = c.get('user')!.id;
      const changes = await c.get('db').transaction(async (tx) => {
        const [child] = await tx.select().from(reports).where(eq(reports.id, reportId)).limit(1);
        if (!child) throw notFound(`${reportId} no longer exists.`);
        // Another staff member or a stale tab may have unmerged it already; subtracting its count
        // twice would leave the group undercounted.
        if (child.mergedInto !== groupId)
          throw conflict('failed-precondition', `${reportId} is no longer merged into ${groupId}.`);
        const [lead] = await tx.select().from(reports).where(eq(reports.id, groupId)).limit(1);
        if (!lead) throw notFound(`${groupId} no longer exists.`);

        const patch: Patch = {
          mergedInto: null,
          mergeScore: null,
          mergedBy: null,
          mergedAt: null,
          // Don't suggest the same match again in duplicate review.
          notDuplicateOf: union(child.notDuplicateOf, groupId),
        };
        // Put back the report's own status; the group's was copied over it on merge.
        const pre = child.preMerge;
        if (pre) {
          Object.assign(patch, {
            preMerge: null,
            status: pre.status,
            statusNote: pre.statusNote,
            assignedTo: pre.assignedTo,
            // Duplicate review never offers resolved reports, so these were never its own.
            resolvedOn: null,
            resolvedAtTs: null,
            awaitingConfirmation: null,
          } satisfies Patch);
          if (pre.verifiedAt) patch.verifiedAt = pre.verifiedAt;
          else Object.assign(patch, { verifiedAt: null, verifiedAtTs: null });
        }
        const out = [
          await apply(tx, child, patch),
          await apply(tx, lead, {
            reportCount: sql`${reports.reportCount} - ${child.reportCount}` as unknown as number,
          }),
        ];
        // Undoing a merge means the match was wrong; record that for the evaluation.
        const values = {
          reportId,
          candidateGroupId: groupId,
          decision: 'rejected' as const,
          unmerged: true,
          reviewedBy: uid,
          reviewedAt: new Date(),
        };
        await tx
          .insert(duplicateSuggestions)
          .values({ id: `${reportId}_${groupId}`, ...values })
          .onConflictDoUpdate({ target: duplicateSuggestions.id, set: values });
        return out;
      });
      return done(c, changes);
    },
  )
  /**
   * Staff's decision on a duplicate suggestion: merge the report into the group, say it's not a
   * duplicate, or flag it as a recurrence of a fixed issue. The decision and its evidence are
   * kept in duplicate_suggestions for the duplicate-detection evaluation.
   */
  .post(
    '/duplicates',
    zValidator(
      'json',
      z.object({
        reportId: z.string().min(1),
        groupId: z.string().min(1),
        decision: z.enum(['merged', 'rejected', 'recurrence']),
        metrics: z.object({
          imageSimilarity: z.number().nullable(),
          distanceMeters: z.number(),
          timeGapDays: z.number(),
          combinedScore: z.number(),
        }),
      }),
      validate,
    ),
    async (c) => {
      const { reportId, groupId, decision, metrics } = c.req.valid('json');
      if (reportId === groupId) throw invalid('A report can’t be its own duplicate.');
      const uid = c.get('user')!.id;
      const mergedBy = staffName(c);
      const changes = await c.get('db').transaction(async (tx) => {
        const [report] = await tx.select().from(reports).where(eq(reports.id, reportId)).limit(1);
        const [lead] = await tx.select().from(reports).where(eq(reports.id, groupId)).limit(1);
        if (!report) throw notFound(`${reportId} no longer exists.`);
        if (!lead) throw notFound(`${groupId} no longer exists.`);
        const out: ReportChange[] = [];

        if (decision === 'merged') {
          const fail = (message: string) => conflict('failed-precondition', message);
          // Merging into a report that is itself merged would hide this one from the queue.
          if (lead.mergedInto)
            throw fail(`${groupId} was merged into ${lead.mergedInto}. Review it again.`);
          // Merging would mark the new report fixed, with no way for its reporter to dispute it.
          if (lead.status === 'resolved')
            throw fail(`${groupId} is resolved. Use "Recurrence of a fixed issue" instead.`);
          // Another staff member merged it first; merging again would count it twice.
          if (report.mergedInto)
            throw fail(`${reportId} was already merged into ${report.mergedInto}.`);

          const children = await tx.select().from(reports).where(eq(reports.mergedInto, reportId));
          // The report follows the group's status from now on; its own values go in preMerge.
          const patch: Patch = {
            mergedInto: groupId,
            mergeScore: metrics.combinedScore.toFixed(2),
            mergedBy,
            mergedAt: new Date(),
            status: lead.status as Status,
            preMerge: {
              status: report.status,
              statusNote: report.statusNote ?? null,
              verifiedAt: report.verifiedAt ?? null,
              assignedTo: report.assignedTo ?? null,
            },
          };
          if (lead.statusNote) patch.statusNote = lead.statusNote;
          if (lead.verifiedAt) patch.verifiedAt = lead.verifiedAt;
          if (lead.assignedTo) patch.assignedTo = lead.assignedTo;
          // Anything already merged into the report moves with it. Take their counts back off
          // the report so a later unmerge subtracts only the report's own count.
          if (children.length > 0) {
            patch.reportCount =
              report.reportCount - children.reduce((n, child) => n + child.reportCount, 0);
          }
          out.push(await apply(tx, report, patch));
          for (const child of children) {
            out.push(await apply(tx, child, { mergedInto: groupId, status: lead.status }));
          }
          // reportCount on the group counts everyone in it; unmerge takes it back off.
          out.push(
            await apply(tx, lead, {
              reportCount: sql`${reports.reportCount} + ${report.reportCount}` as unknown as number,
            }),
          );
        } else if (decision === 'rejected') {
          out.push(
            await apply(tx, report, { notDuplicateOf: union(report.notDuplicateOf, groupId) }),
          );
        } else {
          out.push(await apply(tx, report, { recurrenceOf: groupId }));
        }

        const values = {
          reportId,
          candidateGroupId: groupId,
          imageSimilarity: metrics.imageSimilarity,
          distanceM: metrics.distanceMeters,
          timeGapDays: metrics.timeGapDays,
          combinedScore: metrics.combinedScore,
          decision: (
            { merged: 'confirmed', rejected: 'rejected', recurrence: 'recurrence' } as const
          )[decision],
          unmerged: null,
          reviewedBy: uid,
          reviewedAt: new Date(),
        };
        await tx
          .insert(duplicateSuggestions)
          .values({ id: `${reportId}_${groupId}`, ...values })
          .onConflictDoUpdate({ target: duplicateSuggestions.id, set: values });
        return out;
      });
      return done(c, changes);
    },
  );
