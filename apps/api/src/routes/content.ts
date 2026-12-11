/** Road safety tips and settings documents. */
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';

import { settings, tips } from '../db/schema';
import type { AppEnv } from '../env';
import { isStaffRole, requireAdmin, requireUser } from '../lib/auth';
import { denied } from '../lib/errors';
import { mergeDeep, readSettings } from '../lib/settings';
import { validate } from '../lib/validate';

const range = (min: number, max: number) => z.number().finite().min(min).max(max);

/**
 * What admins may write to settings/priority from the weights page: same ranges as its inputs.
 * Fields it doesn't send (distanceWeight, timeWeight, ...) are kept by the merge.
 */
const priorityPatch = z
  .object({
    weights: z
      .object({
        severity: range(0, 1),
        safety: range(0, 1),
        age: range(0, 1),
        reports: range(0, 1),
      })
      .partial(),
    criticalThreshold: range(50, 100),
    duplicates: z
      .object({
        threshold: range(0.5, 0.99),
        radiusMeters: range(10, 200),
        windowDays: range(7, 90),
        distanceWeight: range(0, 1),
        timeWeight: range(0, 1),
        imageWeight: range(0, 1),
      })
      .partial(),
  })
  .partial();

export const content = new Hono<AppEnv>()
  /** Every tip, guests included. LGU admins edit them in the database until FR-21 has a screen. */
  .get('/tips', async (c) => {
    requireUser(c);
    const rows = await c
      .get('db')
      .select({
        id: tips.id,
        audience: tips.audience,
        order: tips.order,
        icon: tips.icon,
        category: tips.category,
        title: tips.title,
        body: tips.body,
      })
      .from(tips);
    return c.json(rows);
  })
  /**
   * settings/priority (weights and duplicate thresholds) is readable by anyone signed in: the app
   * reads duplicates.radiusMeters. Any other settings document is staff-only.
   */
  .get('/settings/:id', async (c) => {
    const user = requireUser(c);
    const id = c.req.param('id');
    if (id !== 'priority' && !isStaffRole(user)) throw denied();
    return c.json((await readSettings(c.get('db'), id)) ?? {});
  })
  .patch('/settings/priority', zValidator('json', priorityPatch, validate), async (c) => {
    requireAdmin(c);
    const db = c.get('db');
    const current = (await readSettings(db, 'priority')) ?? {};
    const data = mergeDeep(current, c.req.valid('json'));
    await db
      .insert(settings)
      .values({ id: 'priority', data })
      .onConflictDoUpdate({ target: settings.id, set: { data, updatedAt: new Date() } });
    return c.json(data);
  });
