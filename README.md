# Ayos

Community issue reporting. Residents report local problems from the mobile app and track them on a map. Staff review reports and merge duplicates from the web dashboard.

## Structure

| Path                | What                                                              |
| ------------------- | ----------------------------------------------------------------- |
| `apps/mobile`       | Resident app: Expo + Expo Router (React Native)                   |
| `apps/web`          | Staff dashboard: SvelteKit                                        |
| `apps/api`          | Backend: Hono on Cloudflare Workers, Drizzle ORM, Turso (SQLite)  |
| `services/embedder` | Optional photo embedding service for duplicate detection (Python) |

Firebase is only used for push notifications (Firebase Cloud Messaging).

## Setup

Requires Node and pnpm.

```bash
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars    # Turso database URL and token
cp apps/mobile/.env.example apps/mobile/.env.local   # EXPO_PUBLIC_API_URL
cp apps/web/.env.example apps/web/.env               # PUBLIC_API_URL
```

See `apps/api/README.md` to create the database, run migrations and deploy.

## Scripts

Run from the repo root:

```bash
pnpm api         # start the API (wrangler dev, http://localhost:8787)
pnpm mobile      # start the Expo dev server
pnpm web         # start the SvelteKit dev server
pnpm test:api    # API tests
pnpm set-role <email> staff   # give an account LGU dashboard access
pnpm lint        # lint all apps
pnpm fmt         # format with oxfmt (fmt:check to verify)
```
