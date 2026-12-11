import type { Database } from './db/client';
import type { UserRow } from './db/schema';

/**
 * Worker bindings. Set the secrets with `wrangler secret put <NAME>` (or .dev.vars locally);
 * see .dev.vars.example and README.md.
 */
export type Bindings = {
  /** libsql://<db>-<org>.turso.io (or http://127.0.0.1:8080 for `turso dev`). */
  TURSO_DATABASE_URL: string;
  /** Turso database token; empty for a local `turso dev` server. */
  TURSO_AUTH_TOKEN?: string;
  /** Comma-separated origins allowed to call the API from a browser (the staff dashboard). */
  CORS_ORIGINS?: string;
  /** Public URL of this API, for the password reset link. Defaults to the request's origin. */
  PUBLIC_API_URL?: string;

  /** Password reset email through Resend (https://resend.com). Without them no email is sent. */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;

  /** Firebase Cloud Messaging (HTTP v1) for status notifications, from a service account key. */
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;

  /** Photo embedding service (services/embedder). Without it photos aren't compared. */
  EMBEDDING_URL?: string;
  EMBEDDING_TOKEN?: string;
};

export type Variables = {
  db: Database;
  /** The signed-in user, set by the session middleware; null when there's no valid token. */
  user: UserRow | null;
  /** Hash of the bearer token, for sign-out. */
  sessionId: string | null;
};

export type AppEnv = { Bindings: Bindings; Variables: Variables };
