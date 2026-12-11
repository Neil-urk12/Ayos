# Ayos API

Hono API on Cloudflare Workers, with Drizzle ORM on Turso (libSQL / SQLite). Replaces the
Firebase backend: Auth, Firestore (and its security rules) and the Cloud Functions.

| Firebase                                                                | Here                                                                                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Firebase Auth (email/password, anonymous guests, `staff` claim)         | `src/routes/auth.ts`: bearer-token sessions, guests, password reset by email; `users.role` for staff/admin |
| Firestore collections                                                   | Tables in `src/db/schema.ts`, migrations in `drizzle/`                                                     |
| `firestore.rules`                                                       | Checks in each route (`src/routes/*.ts`), covered by `test/api.test.ts`                                    |
| Client-side batches and transactions (join, confirm, merge, unmerge, …) | One server transaction per endpoint                                                                        |
| `onSnapshot` listeners                                                  | Polling in the apps (`apps/mobile/src/lib/api/client.ts`, `apps/web/src/lib/api.ts`)                       |
| `notify_reporters` function                                             | `src/lib/notify.ts` + `src/lib/fcm.ts` (FCM HTTP v1), run with `waitUntil`                                 |
| `on_report_created` function                                            | `src/lib/analysis.ts`; the MobileNetV2 step is `services/embedder`                                         |

## Setup

```bash
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars    # fill in the Turso URL and token
```

Create the database with the [Turso CLI](https://docs.turso.tech/cli/introduction):

```bash
turso db create ayos
turso db show ayos --url           # TURSO_DATABASE_URL
turso db tokens create ayos        # TURSO_AUTH_TOKEN
```

Apply the migrations and seed tips and `settings/priority` (from `apps/api`, with
`TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` set in the shell):

```bash
pnpm db:migrate
pnpm seed
```

For a local database instead: `turso dev --db-file local.db`, then
`TURSO_DATABASE_URL=http://127.0.0.1:8080` with no token.

## Scripts

Run from `apps/api`:

```bash
pnpm dev                    # wrangler dev on http://localhost:8787
pnpm test                   # vitest against a temporary SQLite file
pnpm typecheck
pnpm db:generate            # new migration after editing src/db/schema.ts
pnpm db:migrate             # apply migrations to TURSO_DATABASE_URL
pnpm set-role <email> staff # or admin / resident: LGU dashboard access
pnpm import-firestore       # one-off copy of the Firebase data (see the script's header)
```

## Deploy to Cloudflare Workers

```bash
npx wrangler login
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN
pnpm deploy
```

Then set `CORS_ORIGINS` in `wrangler.jsonc` to the dashboard's origin, and point the apps at
the Worker URL (`EXPO_PUBLIC_API_URL`, `PUBLIC_API_URL`).

Optional features, each off until its settings are there:

- **Password reset email**: `RESEND_API_KEY` (secret), `EMAIL_FROM` and `PUBLIC_API_URL`
  (vars). Without them the reset request is accepted but no email is sent.
- **Push notifications**: `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` from a
  Firebase service account key (Project settings > Service accounts). The app still gets its
  device token through FCM, so keep the Firebase project for messaging only.
- **Photo similarity**: `EMBEDDING_URL` (var) and `EMBEDDING_TOKEN` (secret) for
  `services/embedder`. Without them the dashboard suggests duplicates from distance and time.

## Moving existing data

`pnpm import-firestore` copies accounts, profiles, reports, photos, supporters,
confirmations, tips, settings, duplicate decisions, embeddings and device tokens. Firebase
password hashes can't be carried over, so existing users set a new password once with
"Forgot password?" (needs the reset email set up). LGU roles carry over from `users.role` or
the `staff` claim.
