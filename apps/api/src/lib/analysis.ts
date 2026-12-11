/**
 * FR-15 photo check, ported from the on_report_created Cloud Function. When the reporter's
 * first photo is saved: embed it (services/embedder, MobileNetV2), compare it with nearby open
 * issue groups, and save the similarity to each as imageScores on the report. The dashboard
 * combines it with distance and time gap. imageAnalysis.status says how it went; a failed or
 * stuck check shows staff "Needs manual check".
 */
import { and, eq, gte, inArray } from 'drizzle-orm';

import type { Database } from '../db/client';
import { embeddings, reports, type ImageAnalysis } from '../db/schema';
import type { Bindings } from '../env';
import { reportDistance } from './geo';
import { duplicateSettings } from './settings';

const DAY_MS = 24 * 60 * 60 * 1000;

export const embeddingEnabled = (env: Bindings) => Boolean(env.EMBEDDING_URL);

/** Cosine similarity of two unit vectors, clamped to 0–1 for the combined score. */
export function similarity(a: number[], b: number[]) {
  let dot = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) dot += a[i] * b[i];
  return Math.min(1, Math.max(0, dot));
}

const analysis = (status: ImageAnalysis['status'], error?: string): ImageAnalysis => ({
  status,
  updatedAt: Date.now(),
  ...(error ? { error } : {}),
});

async function embed(env: Bindings, dataUri: string) {
  const response = await fetch(`${env.EMBEDDING_URL!.replace(/\/$/, '')}/embed`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(env.EMBEDDING_TOKEN ? { authorization: `Bearer ${env.EMBEDDING_TOKEN}` } : {}),
    },
    body: JSON.stringify({ image: dataUri }),
  });
  if (!response.ok) throw new Error(`Embedding service answered ${response.status}`);
  return (await response.json()) as { vector: number[]; model: string };
}

/** Marks the report pending. Call in the request, before analyzePhoto runs in waitUntil. */
export async function markPending(db: Database, reportId: string) {
  await db
    .update(reports)
    .set({ imageAnalysis: analysis('pending') })
    .where(eq(reports.id, reportId));
}

export async function analyzePhoto(env: Bindings, db: Database, reportId: string, dataUri: string) {
  const setAnalysis = (value: ImageAnalysis, extra: Partial<typeof reports.$inferInsert> = {}) =>
    db
      .update(reports)
      .set({ imageAnalysis: value, ...extra })
      .where(eq(reports.id, reportId));

  let vector: number[];
  try {
    const result = await embed(env, dataUri);
    vector = result.vector;
    await db
      .insert(embeddings)
      .values({ reportId, vector, model: result.model })
      .onConflictDoUpdate({
        target: embeddings.reportId,
        set: { vector, model: result.model, createdAt: new Date() },
      });
  } catch (error) {
    console.error(`[analysis] Could not embed the photo for ${reportId}:`, error);
    await setAnalysis(analysis('failed', "Couldn't analyse the photo"));
    return;
  }

  try {
    const [report] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
    if (!report) return;
    const { radiusMeters, windowDays } = await duplicateSettings(db);
    // The extra day covers the dashboard's gap rounding down; it applies the exact window.
    const oldest = new Date(report.createdAt.getTime() - (windowDays + 1) * DAY_MS);
    const candidates = await db
      .select({
        id: reports.id,
        mapX: reports.mapX,
        mapY: reports.mapY,
        latitude: reports.latitude,
        longitude: reports.longitude,
        mergedInto: reports.mergedInto,
        status: reports.status,
      })
      .from(reports)
      .where(and(eq(reports.category, report.category), gte(reports.createdAt, oldest)));
    const nearby = candidates
      .filter(
        (g) =>
          g.id !== reportId &&
          !g.mergedInto &&
          g.status !== 'removed' &&
          reportDistance(report, g) <= radiusMeters,
      )
      .map((g) => g.id);

    const scores: Record<string, number> = {};
    if (nearby.length > 0) {
      const children = await db
        .select({ id: reports.id, mergedInto: reports.mergedInto })
        .from(reports)
        .where(inArray(reports.mergedInto, nearby));
      const members = new Map<string, string[]>(nearby.map((id) => [id, [id]]));
      for (const child of children) members.get(child.mergedInto!)?.push(child.id);
      const allIds = [...new Set([...members.values()].flat())];
      const vectors = new Map(
        (
          await db
            .select({ reportId: embeddings.reportId, vector: embeddings.vector })
            .from(embeddings)
            .where(inArray(embeddings.reportId, allIds))
        ).map((e) => [e.reportId, e.vector]),
      );
      // Every compared group, not just matches, so a low score can rule a match out too.
      for (const [groupId, ids] of members) {
        const groupVectors = ids.flatMap((id) => (vectors.has(id) ? [vectors.get(id)!] : []));
        if (groupVectors.length === 0) continue;
        scores[groupId] =
          Math.round(Math.max(...groupVectors.map((v) => similarity(vector, v))) * 10_000) / 10_000;
      }
    }
    await setAnalysis(
      analysis('done'),
      Object.keys(scores).length > 0 ? { imageScores: scores } : {},
    );
  } catch (error) {
    console.error(`[analysis] Could not compare ${reportId} with nearby groups:`, error);
    await setAnalysis(analysis('failed', "Couldn't compare with nearby reports"));
  }
}
