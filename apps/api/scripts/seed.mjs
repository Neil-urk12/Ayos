// Fills a fresh database with the starting data the apps read:
//   tips               the road safety tips from apps/mobile/src/data/default-tips.json
//   settings/priority  default priority weights and duplicate thresholds
// Existing data is left alone, so it's safe to run again.
//
// Usage, from apps/api (after `pnpm db:migrate`):
//   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... pnpm seed
import { readFile } from 'node:fs/promises';

import { db } from './db.mjs';

// Keep in sync with DEFAULT_SETTINGS in src/lib/settings.ts and apps/web settings.svelte.ts.
const DEFAULT_SETTINGS = {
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

const tipsFile = new URL('../../mobile/src/data/default-tips.json', import.meta.url);
const tips = JSON.parse(await readFile(tipsFile, 'utf8'));

const { rows } = await db.execute('SELECT count(*) AS n FROM tips');
if (Number(rows[0].n) === 0) {
  await db.batch(
    tips.map((tip) => ({
      sql: 'INSERT INTO tips (id, audience, "order", icon, category, title, body, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      args: [
        tip.id,
        tip.audience ?? 'all',
        tip.order ?? 0,
        tip.icon ?? 'shield',
        tip.category ?? '',
        tip.title ?? '',
        tip.body ?? '',
        Date.now(),
      ],
    })),
    'write',
  );
  console.log(`Added ${tips.length} tips.`);
} else {
  console.log('tips already has rows; left unchanged.');
}

const inserted = await db.execute({
  sql: 'INSERT INTO settings (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING',
  args: ['priority', JSON.stringify(DEFAULT_SETTINGS), Date.now()],
});
console.log(
  inserted.rowsAffected
    ? 'Added settings/priority with default weights and thresholds.'
    : 'settings/priority already exists; left unchanged.',
);
