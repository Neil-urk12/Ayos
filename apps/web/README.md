# Ayos staff dashboard

SvelteKit app for LGU staff: the priority queue, duplicate review, and the priority weights
page. Built as a static single-page app (`build/`) for any static host, such as Cloudflare
Pages. It talks to the Ayos API (`apps/api`). See the root `README.md` for the whole monorepo.

## Setup

```sh
cp .env.example .env   # PUBLIC_API_URL: the API's URL
```

Add the dashboard's origin to `CORS_ORIGINS` on the API (`apps/api/wrangler.jsonc`).
Staff accounts sign up like residents, then get access with
`pnpm --filter api set-role <email> staff` (or `admin`).

## Scripts

Run from `apps/web`:

```sh
pnpm dev         # dev server
pnpm build       # static build into build/
pnpm check       # svelte-check
pnpm lint        # eslint
pnpm test        # vitest
```

Data changes are checked by the API's tests (`pnpm --filter api test`).
