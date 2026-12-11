/**
 * Turso / libSQL (SQLite) schema. Replaces the Firestore collections the apps used:
 *
 *   users/{uid}                         -> users (+ push_tokens for users/{uid}.fcmTokens)
 *   reports/{id}                        -> reports
 *   reports/{id}/photos/{uid}_{n}       -> report_photos
 *   reports/{id}/supporters/{uid}       -> supporters
 *   reports/{id}/confirmations/{uid}    -> confirmations
 *   tips/{id}                           -> tips
 *   settings/{id}                       -> settings
 *   duplicateSuggestions/{id}           -> duplicate_suggestions
 *   embeddings/{reportId}               -> embeddings
 *
 * Firebase Auth accounts and sessions live in users, sessions and password_resets.
 * Times are stored as epoch milliseconds.
 */
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const ms = (name: string) => integer(name, { mode: 'timestamp_ms' });
const bool = (name: string) => integer(name, { mode: 'boolean' });

export type Role = 'resident' | 'staff' | 'admin';
export type Category = 'road' | 'drainage' | 'streetlight' | 'sidewalk';
export type Status = 'received' | 'verified' | 'in_progress' | 'resolved' | 'removed';
export type ConfirmationValue = 'still_there' | 'fixed';

export type ImageAnalysis = {
  status: 'pending' | 'done' | 'failed' | 'checked';
  error?: string;
  /** Epoch ms. */
  updatedAt?: number;
  checkedBy?: string;
};

export type PreRemoval = { status: Status; statusNote: string | null };
export type PreMerge = {
  status: Status;
  statusNote: string | null;
  verifiedAt: string | null;
  assignedTo: string | null;
};

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    /** Null for guests (Firebase anonymous sign-in). Stored lower-cased. */
    email: text('email'),
    /** pbkdf2$<iterations>$<salt b64>$<hash b64>; null for guests and imported accounts. */
    passwordHash: text('password_hash'),
    isAnonymous: bool('is_anonymous').notNull().default(false),
    disabled: bool('disabled').notNull().default(false),
    fullName: text('full_name'),
    lgu: text('lgu'),
    /** 'staff' and 'admin' are LGU accounts; set with `pnpm --filter api set-role`. */
    role: text('role').$type<Role>().notNull().default('resident'),
    createdAt: ms('created_at').notNull().default(now),
    updatedAt: ms('updated_at').notNull().default(now),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 of the bearer token, so a database leak doesn't leak live sessions. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: ms('expires_at').notNull(),
    createdAt: ms('created_at').notNull().default(now),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const passwordResets = sqliteTable('password_resets', {
  /** SHA-256 of the emailed token. */
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ms('expires_at').notNull(),
});

/** One row per device FCM token (was users/{uid}.fcmTokens). */
export const pushTokens = sqliteTable(
  'push_tokens',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    createdAt: ms('created_at').notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.userId, t.token] })],
);

export const reports = sqliteTable(
  'reports',
  {
    /** "AY-7KQ2MXP4", made by the mobile app. */
    id: text('id').primaryKey(),
    reporterId: text('reporter_id').notNull(),
    title: text('title').notNull(),
    category: text('category').$type<Category>().notNull(),
    street: text('street').notNull(),
    area: text('area').notNull(),
    reportCount: integer('report_count').notNull().default(1),
    status: text('status').$type<Status>().notNull().default('received'),
    reportedOn: text('reported_on').notNull(),
    receivedAt: text('received_at').notNull(),
    danger: bool('danger').notNull().default(false),
    description: text('description').notNull().default(''),
    photoTone: text('photo_tone').notNull().default(''),
    mapX: real('map_x').notNull(),
    mapY: real('map_y').notNull(),
    accuracy: real('accuracy'),
    latitude: real('latitude'),
    longitude: real('longitude'),
    geohash: text('geohash'),
    /** FR-10: the similar report the resident said is a different problem. */
    similarHint: text('similar_hint', { mode: 'json' }).$type<{
      reportId: string;
      choice: 'different';
    }>(),
    /** 240 px JPEG data URI of the reporter's first photo. */
    thumbnail: text('thumbnail'),
    createdAt: ms('created_at').notNull().default(now),

    // Staff fields.
    statusNote: text('status_note'),
    assignedTo: text('assigned_to'),
    verifiedAt: text('verified_at'),
    verifiedAtTs: ms('verified_at_ts'),
    resolvedOn: text('resolved_on'),
    resolvedAtTs: ms('resolved_at_ts'),
    awaitingConfirmation: bool('awaiting_confirmation'),
    preRemoval: text('pre_removal', { mode: 'json' }).$type<PreRemoval>(),
    removedBy: text('removed_by'),
    severity: integer('severity'),
    mergedInto: text('merged_into'),
    mergeScore: text('merge_score'),
    mergedBy: text('merged_by'),
    mergedAt: ms('merged_at'),
    preMerge: text('pre_merge', { mode: 'json' }).$type<PreMerge>(),
    notDuplicateOf: text('not_duplicate_of', { mode: 'json' }).$type<string[]>(),
    recurrenceOf: text('recurrence_of'),
    imageScores: text('image_scores', { mode: 'json' }).$type<Record<string, number>>(),
    imageAnalysis: text('image_analysis', { mode: 'json' }).$type<ImageAnalysis>(),
    confirmStillThere: integer('confirm_still_there').notNull().default(0),
    confirmFixed: integer('confirm_fixed').notNull().default(0),
    fixReviewedCount: integer('fix_reviewed_count'),
  },
  (t) => [
    index('reports_status_idx').on(t.status),
    index('reports_merged_into_idx').on(t.mergedInto),
    index('reports_category_created_idx').on(t.category, t.createdAt),
  ],
);

export const reportPhotos = sqliteTable(
  'report_photos',
  {
    reportId: text('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    /** {uid}_{n}, n = 0..2: the fixed ids are what cap each person at 3 photos. */
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    /** JPEG data URI, never a URL, so a photo can't make devices fetch an outside address. */
    data: text('data').notNull(),
    createdAt: ms('created_at').notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.reportId, t.id] })],
);

export const supporters = sqliteTable(
  'supporters',
  {
    reportId: text('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    joinedAt: ms('joined_at').notNull().default(now),
    /** 'same': joined from the duplicate check's "looks the same" (FR-10). */
    similarHint: text('similar_hint').$type<'same'>(),
  },
  (t) => [
    primaryKey({ columns: [t.reportId, t.userId] }),
    index('supporters_user_idx').on(t.userId),
  ],
);

export const confirmations = sqliteTable(
  'confirmations',
  {
    reportId: text('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    value: text('value').$type<ConfirmationValue>().notNull(),
    createdAt: ms('created_at').notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.reportId, t.userId] })],
);

export const tips = sqliteTable('tips', {
  id: text('id').primaryKey(),
  audience: text('audience').notNull().default('all'),
  order: integer('order').notNull().default(0),
  icon: text('icon').notNull().default('shield'),
  category: text('category').notNull().default(''),
  title: text('title').notNull().default(''),
  body: text('body').notNull().default(''),
  updatedAt: ms('updated_at').notNull().default(now),
});

/** settings/priority and friends: one JSON document per id. */
export const settings = sqliteTable('settings', {
  id: text('id').primaryKey(),
  data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  updatedAt: ms('updated_at').notNull().default(now),
});

/** One row per reviewed duplicate suggestion ({reportId}_{groupId}). */
export const duplicateSuggestions = sqliteTable('duplicate_suggestions', {
  id: text('id').primaryKey(),
  reportId: text('report_id').notNull(),
  candidateGroupId: text('candidate_group_id').notNull(),
  imageSimilarity: real('image_similarity'),
  distanceM: real('distance_m'),
  timeGapDays: real('time_gap_days'),
  combinedScore: real('combined_score'),
  decision: text('decision').$type<'confirmed' | 'rejected' | 'recurrence'>().notNull(),
  unmerged: bool('unmerged'),
  reviewedBy: text('reviewed_by').notNull(),
  reviewedAt: ms('reviewed_at').notNull().default(now),
});

/** Photo embeddings for the duplicate check (FR-15). */
export const embeddings = sqliteTable('embeddings', {
  reportId: text('report_id')
    .primaryKey()
    .references(() => reports.id, { onDelete: 'cascade' }),
  vector: text('vector', { mode: 'json' }).$type<number[]>().notNull(),
  model: text('model').notNull(),
  createdAt: ms('created_at').notNull().default(now),
});

export type UserRow = typeof users.$inferSelect;
export type ReportRow = typeof reports.$inferSelect;
