/** The signed-in resident's own profile and device tokens (was users/{uid}). */
import { zValidator } from '@hono/zod-validator';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { pushTokens, supporters, users } from '../db/schema';
import type { AppEnv } from '../env';
import { requireResident, requireUser } from '../lib/auth';
import { profile } from '../lib/serialize';
import { validate } from '../lib/validate';

/** Most device tokens kept per account; the oldest is dropped past this. */
const MAX_PUSH_TOKENS = 10;

const name = z.string().trim().min(1).max(100);
const token = z.object({ token: z.string().min(1).max(4096) });

export const me = new Hono<AppEnv>()
  /** Users may change their name and LGU; email, role and createdAt are locked. */
  .patch(
    '/profile',
    zValidator('json', z.object({ fullName: name, lgu: name }), validate),
    async (c) => {
      const user = requireResident(c);
      const [updated] = await c
        .get('db')
        .update(users)
        .set({ ...c.req.valid('json'), updatedAt: new Date() })
        .where(eq(users.id, user.id))
        .returning();
      return c.json(profile(updated));
    },
  )
  /** Ids of every report the user filed or joined. */
  .get('/report-ids', async (c) => {
    const user = requireUser(c);
    const rows = await c
      .get('db')
      .select({ reportId: supporters.reportId })
      .from(supporters)
      .where(eq(supporters.userId, user.id));
    return c.json(rows.map((r) => r.reportId));
  })
  /** Saves this phone's FCM token for status notifications. */
  .post('/push-tokens', zValidator('json', token, validate), async (c) => {
    const user = requireResident(c);
    const db = c.get('db');
    await db
      .insert(pushTokens)
      .values({ userId: user.id, token: c.req.valid('json').token })
      .onConflictDoNothing();
    const keep = await db
      .select({ token: pushTokens.token })
      .from(pushTokens)
      .where(eq(pushTokens.userId, user.id))
      .orderBy(asc(pushTokens.createdAt))
      .then((rows) => rows.slice(-MAX_PUSH_TOKENS).map((r) => r.token));
    await db
      .delete(pushTokens)
      .where(and(eq(pushTokens.userId, user.id), notInArray(pushTokens.token, keep)));
    return c.body(null, 204);
  })
  /** Stops notifications to this phone. Called before signing out. */
  .delete('/push-tokens', zValidator('json', token, validate), async (c) => {
    const user = requireUser(c);
    await c
      .get('db')
      .delete(pushTokens)
      .where(and(eq(pushTokens.userId, user.id), eq(pushTokens.token, c.req.valid('json').token)));
    return c.body(null, 204);
  });
