import { eq } from 'drizzle-orm';

import type { Database } from '../db/client';
import { settings } from '../db/schema';

/** Defaults match DEFAULT_SETTINGS in apps/web/src/lib/state/settings.svelte.ts. */
export const DEFAULT_SETTINGS = {
  weights: { severity: 0.35, safety: 0.3, age: 0.15, reports: 0.2 },
  criticalThreshold: 80,
  duplicates: {
    radiusMeters: 30,
    windowDays: 30,
    threshold: 0.75,
    distanceWeight: 0.6,
    timeWeight: 0.4,
  },
};

export async function readSettings(db: Database, id: string) {
  const [row] = await db.select().from(settings).where(eq(settings.id, id)).limit(1);
  return row?.data ?? null;
}

const num = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** The part of settings/priority the photo check needs to pick nearby groups. */
export async function duplicateSettings(db: Database) {
  const data = await readSettings(db, 'priority');
  const d = (data?.duplicates ?? {}) as Record<string, unknown>;
  return {
    radiusMeters: num(d.radiusMeters, DEFAULT_SETTINGS.duplicates.radiusMeters),
    windowDays: num(d.windowDays, DEFAULT_SETTINGS.duplicates.windowDays),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep merge, like Firestore's setDoc(..., { merge: true }). */
export function mergeDeep(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] =
      isPlainObject(value) && isPlainObject(out[key])
        ? mergeDeep(out[key] as Record<string, unknown>, value)
        : value;
  }
  return out;
}
