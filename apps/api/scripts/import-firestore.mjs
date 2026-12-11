// One-off copy of the Firebase project into Turso: Auth accounts, users, reports and their
// photos/supporters/confirmations, tips, settings, duplicateSuggestions and embeddings.
// Rows that already exist are left alone, so it's safe to run again.
//
// Passwords can't be copied (Firebase keeps them hashed with its own scrypt), so imported
// accounts have none: people sign in once with "Forgot password?" (set RESEND_API_KEY and
// EMAIL_FROM on the Worker first). Guest (anonymous) accounts aren't copied.
//
// Usage, from apps/api, after `pnpm db:migrate`:
//   GOOGLE_APPLICATION_CREDENTIALS=path/to/service-account.json \
//   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... pnpm import-firestore
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { db } from './db.mjs';

initializeApp({ credential: applicationDefault() });
const fs = getFirestore();
const auth = getAuth();

const ms = (value) =>
  value?.toMillis ? value.toMillis() : typeof value === 'number' ? value : null;
const json = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
const bool = (value) => (value === undefined || value === null ? null : value ? 1 : 0);

async function insertAll(statements, label) {
  for (let i = 0; i < statements.length; i += 100) {
    await db.batch(statements.slice(i, i + 100), 'write');
  }
  console.log(`${label}: ${statements.length}`);
}

// Auth accounts + users/{uid} profiles + FCM tokens.
const profiles = new Map((await fs.collection('users').get()).docs.map((d) => [d.id, d.data()]));
const userRows = [];
const tokenRows = [];
let pageToken;
do {
  const page = await auth.listUsers(1000, pageToken);
  for (const u of page.users) {
    if (!u.email) continue; // guests
    const p = profiles.get(u.uid) ?? {};
    const role =
      p.role === 'admin' || p.role === 'staff'
        ? p.role
        : u.customClaims?.staff
          ? 'staff'
          : 'resident';
    userRows.push({
      sql: `INSERT INTO users (id, email, password_hash, is_anonymous, disabled, full_name, lgu, role, created_at, updated_at)
            VALUES (?, ?, NULL, 0, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      args: [
        u.uid,
        u.email.toLowerCase(),
        u.disabled ? 1 : 0,
        p.fullName ?? u.displayName ?? null,
        p.lgu ?? null,
        role,
        ms(p.createdAt) ?? Date.parse(u.metadata.creationTime),
        ms(p.updatedAt) ?? Date.now(),
      ],
    });
    for (const token of p.fcmTokens ?? []) {
      tokenRows.push({
        sql: 'INSERT INTO push_tokens (user_id, token, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
        args: [u.uid, token, Date.now()],
      });
    }
  }
  pageToken = page.pageToken;
} while (pageToken);
await insertAll(userRows, 'users');
await insertAll(tokenRows, 'push tokens');

// Reports and their subcollections.
const reportRows = [];
const childRows = [];
for (const doc of (await fs.collection('reports').get()).docs) {
  const r = doc.data();
  const imageAnalysis = r.imageAnalysis
    ? { ...r.imageAnalysis, updatedAt: ms(r.imageAnalysis.updatedAt) ?? undefined }
    : null;
  reportRows.push({
    sql: `INSERT INTO reports (id, reporter_id, title, category, street, area, report_count, status,
            reported_on, received_at, danger, description, photo_tone, map_x, map_y, accuracy,
            latitude, longitude, geohash, similar_hint, thumbnail, created_at, status_note,
            assigned_to, verified_at, verified_at_ts, resolved_on, resolved_at_ts,
            awaiting_confirmation, pre_removal, removed_by, severity, merged_into, merge_score,
            merged_by, merged_at, pre_merge, not_duplicate_of, recurrence_of, image_scores,
            image_analysis, confirm_still_there, confirm_fixed, fix_reviewed_count)
          VALUES (${Array(44).fill('?').join(', ')}) ON CONFLICT DO NOTHING`,
    args: [
      doc.id,
      r.reporterId ?? '',
      r.title ?? '',
      r.category ?? 'road',
      r.street ?? '',
      r.area ?? '',
      r.reportCount ?? 1,
      r.status ?? 'received',
      r.reportedOn ?? '',
      r.receivedAt ?? '',
      r.danger ? 1 : 0,
      r.description ?? '',
      r.photoTone ?? '',
      r.map?.x ?? 0.5,
      r.map?.y ?? 0.5,
      r.accuracy ?? null,
      r.location?.latitude ?? null,
      r.location?.longitude ?? null,
      r.geohash ?? null,
      json(r.similarHint),
      r.thumbnail ?? null,
      ms(r.createdAt) ?? Date.now(),
      r.statusNote ?? null,
      r.assignedTo ?? null,
      r.verifiedAt ?? null,
      ms(r.verifiedAtTs),
      r.resolvedOn ?? null,
      ms(r.resolvedAtTs),
      bool(r.awaitingConfirmation),
      json(r.preRemoval),
      r.removedBy ?? null,
      r.severity ?? null,
      r.mergedInto ?? null,
      r.mergeScore ?? null,
      r.mergedBy ?? null,
      ms(r.mergedAt),
      json(r.preMerge),
      json(r.notDuplicateOf),
      r.recurrenceOf ?? null,
      json(r.imageScores),
      json(imageAnalysis),
      r.confirmStillThere ?? 0,
      r.confirmFixed ?? 0,
      r.fixReviewedCount ?? null,
    ],
  });
  for (const p of (await doc.ref.collection('photos').get()).docs) {
    const d = p.data();
    childRows.push({
      sql: 'INSERT INTO report_photos (report_id, id, user_id, data, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
      args: [doc.id, p.id, d.uid ?? '', d.data ?? '', ms(d.createdAt) ?? Date.now()],
    });
  }
  for (const s of (await doc.ref.collection('supporters').get()).docs) {
    const d = s.data();
    childRows.push({
      sql: 'INSERT INTO supporters (report_id, user_id, joined_at, similar_hint) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
      args: [doc.id, s.id, ms(d.joinedAt) ?? Date.now(), d.similarHint ?? null],
    });
  }
  for (const c of (await doc.ref.collection('confirmations').get()).docs) {
    const d = c.data();
    childRows.push({
      sql: 'INSERT INTO confirmations (report_id, user_id, value, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
      args: [doc.id, c.id, d.value, ms(d.createdAt) ?? Date.now()],
    });
  }
}
await insertAll(reportRows, 'reports');
await insertAll(childRows, 'photos, supporters and confirmations');

await insertAll(
  (await fs.collection('tips').get()).docs.map((d) => {
    const t = d.data();
    return {
      sql: 'INSERT INTO tips (id, audience, "order", icon, category, title, body, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
      args: [
        d.id,
        t.audience ?? 'all',
        t.order ?? 0,
        t.icon ?? 'shield',
        t.category ?? '',
        t.title ?? '',
        t.body ?? '',
        ms(t.updatedAt) ?? Date.now(),
      ],
    };
  }),
  'tips',
);

await insertAll(
  (await fs.collection('settings').get()).docs.map((d) => {
    const { updatedAt, ...data } = d.data();
    return {
      sql: 'INSERT INTO settings (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      args: [d.id, JSON.stringify(data), ms(updatedAt) ?? Date.now()],
    };
  }),
  'settings',
);

await insertAll(
  (await fs.collection('duplicateSuggestions').get()).docs.map((d) => {
    const s = d.data();
    return {
      sql: `INSERT INTO duplicate_suggestions (id, report_id, candidate_group_id, image_similarity, distance_m,
              time_gap_days, combined_score, decision, unmerged, reviewed_by, reviewed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      args: [
        d.id,
        s.reportId ?? '',
        s.candidateGroupId ?? '',
        s.imageSimilarity ?? null,
        s.distanceM ?? null,
        s.timeGapDays ?? null,
        s.combinedScore ?? null,
        s.decision,
        bool(s.unmerged),
        s.reviewedBy ?? '',
        ms(s.reviewedAt) ?? Date.now(),
      ],
    };
  }),
  'duplicate suggestions',
);

await insertAll(
  (await fs.collection('embeddings').get()).docs.map((d) => {
    const e = d.data();
    return {
      sql: 'INSERT INTO embeddings (report_id, vector, model, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
      args: [d.id, JSON.stringify(e.vector ?? []), e.model ?? '', ms(e.createdAt) ?? Date.now()],
    };
  }),
  'embeddings',
);

console.log('Done.');
