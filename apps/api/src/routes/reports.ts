/**
 * Resident-facing report endpoints. Each one does what firebase/firestore.rules allowed, as one
 * server-side transaction instead of a client batch the rules had to check.
 */
import { zValidator } from '@hono/zod-validator';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { confirmations, reportPhotos, reports, supporters, type ReportRow } from '../db/schema';
import type { AppEnv } from '../env';
import { analyzePhoto, embeddingEnabled, markPending } from '../lib/analysis';
import { requireResident, requireUser } from '../lib/auth';
import { background } from '../lib/background';
import { conflict, denied, notFound } from '../lib/errors';
import { notifyChanges, REOPEN_NOTE } from '../lib/notify';
import { report as toJson } from '../lib/serialize';
import { validate } from '../lib/validate';

/** Must stay in step with apps/mobile/src/lib/api/photos.ts. */
const MAX_PHOTO_CHARS = 900_000;
const MAX_THUMBNAIL_CHARS = 60_000;
const OPEN_STATUSES = ['received', 'verified', 'in_progress'] as const;

/** Photos are JPEG data URIs, never URLs, so a photo can't make devices fetch an outside address. */
const jpegDataUri = (max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (v) => v.startsWith('data:image/jpeg;base64,') && v.length > 23,
      'must be a JPEG data URI',
    );

const text = (max: number) => z.string().max(max);
const nameField = z.string().min(1).max(100);

/** Field set and types for a new report (validNewReport in the old rules). */
const newReport = z.object({
  id: z.string().regex(/^AY-[A-Z0-9]{6,12}$/),
  title: z.string().min(1).max(200),
  category: z.enum(['road', 'drainage', 'streetlight', 'sidewalk']),
  street: nameField,
  area: nameField,
  reportedOn: text(50),
  receivedAt: text(50),
  danger: z.boolean(),
  description: text(2000),
  photoTone: text(50),
  map: z.object({ x: z.number().finite(), y: z.number().finite() }),
  accuracy: z.number().finite(),
  location: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  geohash: z.string().min(5).max(12),
  similarHint: z
    .object({ reportId: z.string().min(1).max(20), choice: z.literal('different') })
    .optional(),
});

async function getReport(db: AppEnv['Variables']['db'], id: string) {
  const [row] = await db.select().from(reports).where(eq(reports.id, id)).limit(1);
  return row ?? null;
}

const isSupporter = async (db: AppEnv['Variables']['db'], reportId: string, uid: string) =>
  (
    await db
      .select({ uid: supporters.userId })
      .from(supporters)
      .where(and(eq(supporters.reportId, reportId), eq(supporters.userId, uid)))
      .limit(1)
  ).length > 0;

export const reportRoutes = new Hono<AppEnv>()
  /** Every unresolved report, for the map and list. */
  .get('/open', async (c) => {
    requireUser(c);
    const rows = await c
      .get('db')
      .select()
      .from(reports)
      .where(inArray(reports.status, [...OPEN_STATUSES]));
    return c.json(rows.map(toJson));
  })
  /** These reports (the user's own, resolved ones included): ?ids=a,b,c */
  .get('/', async (c) => {
    requireUser(c);
    const ids = (c.req.query('ids') ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 500);
    if (ids.length === 0) return c.json([]);
    const rows = await c.get('db').select().from(reports).where(inArray(reports.id, ids));
    return c.json(rows.map(toJson));
  })
  /** Files a report with the reporter as its first supporter. */
  .post('/', zValidator('json', newReport, validate), async (c) => {
    const user = requireResident(c);
    const { id, map, location, similarHint, ...fields } = c.req.valid('json');
    const db = c.get('db');
    try {
      await db.batch([
        db.insert(reports).values({
          ...fields,
          id,
          reporterId: user.id,
          reportCount: 1,
          status: 'received',
          mapX: map.x,
          mapY: map.y,
          latitude: location.latitude,
          longitude: location.longitude,
          similarHint: similarHint ?? null,
        }),
        db.insert(supporters).values({ reportId: id, userId: user.id }),
      ]);
    } catch {
      throw conflict('already-exists', 'A report with this id already exists.');
    }
    return c.json(toJson((await getReport(db, id))!), 201);
  })
  /**
   * Joins a report: reportCount + 1 and a supporter row, once per person. Not on a merged report
   * (its group's count wouldn't include the join), a resolved one (file a recurrence instead) or
   * one staff removed.
   */
  .post('/:id/join', async (c) => {
    const user = requireResident(c);
    const id = c.req.param('id');
    const result = await c.get('db').transaction(async (tx) => {
      const [row] = await tx.select().from(reports).where(eq(reports.id, id)).limit(1);
      if (!row) throw notFound('That report no longer exists.');
      if (row.mergedInto || row.status === 'resolved' || row.status === 'removed') throw denied();
      const [already] = await tx
        .select({ uid: supporters.userId })
        .from(supporters)
        .where(and(eq(supporters.reportId, id), eq(supporters.userId, user.id)))
        .limit(1);
      if (already) throw denied();
      await tx.insert(supporters).values({ reportId: id, userId: user.id, similarHint: 'same' });
      const [updated] = await tx
        .update(reports)
        .set({ reportCount: sql`${reports.reportCount} + 1` })
        .where(eq(reports.id, id))
        .returning();
      return updated;
    });
    return c.json(toJson(result));
  })
  /** The user's "Is it still there?" answer for an issue group, or null. */
  .get('/:id/confirmation', async (c) => {
    const user = requireUser(c);
    const [row] = await c
      .get('db')
      .select({ value: confirmations.value })
      .from(confirmations)
      .where(and(eq(confirmations.reportId, c.req.param('id')), eq(confirmations.userId, user.id)))
      .limit(1);
    return c.json({ value: row?.value ?? null });
  })
  /**
   * "Is it still there?" (FR-11): one answer per resident per issue group, added to the matching
   * counter. Only on a group's lead, and not on one staff removed.
   */
  .post(
    '/:id/confirmation',
    zValidator('json', z.object({ value: z.enum(['still_there', 'fixed']) }), validate),
    async (c) => {
      const user = requireResident(c);
      const id = c.req.param('id');
      const { value } = c.req.valid('json');
      const result = await c.get('db').transaction(async (tx) => {
        const [row] = await tx.select().from(reports).where(eq(reports.id, id)).limit(1);
        if (!row) throw notFound('That report no longer exists.');
        if (row.mergedInto || row.status === 'removed') throw denied();
        const [already] = await tx
          .select({ value: confirmations.value })
          .from(confirmations)
          .where(and(eq(confirmations.reportId, id), eq(confirmations.userId, user.id)))
          .limit(1);
        if (already) throw denied('You’ve already told the LGU about this issue.');
        await tx.insert(confirmations).values({ reportId: id, userId: user.id, value });
        const counter =
          value === 'still_there'
            ? { confirmStillThere: sql`${reports.confirmStillThere} + 1` }
            : { confirmFixed: sql`${reports.confirmFixed} + 1` };
        const [updated] = await tx
          .update(reports)
          .set(counter)
          .where(eq(reports.id, id))
          .returning();
        return updated;
      });
      return c.json(toJson(result));
    },
  )
  /**
   * "LGU marked this fixed. Is it?": the reporter or a supporter answers a resolved report.
   * Accepting changes nothing else; reopening sets the fixed note and clears resolvedOn.
   */
  .post(
    '/:id/answer-fix',
    zValidator('json', z.object({ fixed: z.boolean() }), validate),
    async (c) => {
      const user = requireResident(c);
      const id = c.req.param('id');
      const { fixed } = c.req.valid('json');
      const db = c.get('db');
      const { before, after } = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(reports).where(eq(reports.id, id)).limit(1);
        if (!row) throw notFound('That report no longer exists.');
        const [supporter] = await tx
          .select({ uid: supporters.userId })
          .from(supporters)
          .where(and(eq(supporters.reportId, id), eq(supporters.userId, user.id)))
          .limit(1);
        if (row.reporterId !== user.id && !supporter) throw denied();
        if (row.status !== 'resolved' || row.awaitingConfirmation !== true) throw denied();
        const [updated] = await tx
          .update(reports)
          .set(
            fixed
              ? { awaitingConfirmation: false }
              : {
                  awaitingConfirmation: false,
                  status: 'in_progress',
                  statusNote: REOPEN_NOTE,
                  resolvedOn: null,
                },
          )
          .where(eq(reports.id, id))
          .returning();
        return { before: row, after: updated };
      });
      background(c, notifyChanges(c.env, db, [{ before, after }], user.id));
      return c.json(toJson(after));
    },
  )
  /** The group this report was merged into, read fresh. */
  .get('/:id/merged-into', async (c) => {
    requireUser(c);
    const row = await getReport(c.get('db'), c.req.param('id'));
    if (!row) throw notFound('That report no longer exists.');
    return c.json({ mergedInto: row.mergedInto ?? null });
  })
  /** The report's photos, oldest first. */
  .get('/:id/photos', async (c) => {
    requireUser(c);
    const rows = await c
      .get('db')
      .select()
      .from(reportPhotos)
      .where(eq(reportPhotos.reportId, c.req.param('id')))
      .orderBy(asc(reportPhotos.createdAt), asc(reportPhotos.id));
    return c.json(
      rows.map((p) => ({
        id: p.id,
        uid: p.userId,
        data: p.data,
        createdAt: p.createdAt.getTime(),
      })),
    );
  })
  /**
   * Saves the user's photos as {uid}_0..{uid}_2. Anyone who filed or joined the report may add
   * up to 3, once: photos can't be replaced. The reporter's first photo starts the photo check.
   */
  .post(
    '/:id/photos',
    zValidator(
      'json',
      z.object({ photos: z.array(jpegDataUri(MAX_PHOTO_CHARS)).min(1).max(3) }),
      validate,
    ),
    async (c) => {
      const user = requireResident(c);
      const id = c.req.param('id');
      const db = c.get('db');
      const row = await getReport(db, id);
      if (!row) throw notFound('That report no longer exists.');
      if (!(await isSupporter(db, id, user.id))) throw denied();
      const { photos } = c.req.valid('json');
      try {
        await db.insert(reportPhotos).values(
          photos.map((data, i) => ({
            reportId: id,
            id: `${user.id}_${i}`,
            userId: user.id,
            data,
          })),
        );
      } catch {
        throw denied('You’ve already added photos to this report.');
      }
      if (row.reporterId === user.id && embeddingEnabled(c.env)) {
        // Written first, so a run that fails is left 'pending' and the dashboard flags it later.
        await markPending(db, id);
        background(c, analyzePhoto(c.env, db, id, photos[0]));
      }
      return c.body(null, 204);
    },
  )
  /** A small copy of the reporter's first photo, for lists and the map. */
  .put(
    '/:id/thumbnail',
    zValidator('json', z.object({ thumbnail: jpegDataUri(MAX_THUMBNAIL_CHARS) }), validate),
    async (c) => {
      const user = requireResident(c);
      const id = c.req.param('id');
      const db = c.get('db');
      const row = await getReport(db, id);
      if (!row) throw notFound('That report no longer exists.');
      if (row.reporterId !== user.id) throw denied();
      await db
        .update(reports)
        .set({ thumbnail: c.req.valid('json').thumbnail })
        .where(eq(reports.id, id));
      return c.body(null, 204);
    },
  );

export type { ReportRow };
