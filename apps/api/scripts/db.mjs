// Shared by the scripts: a libSQL client from TURSO_DATABASE_URL / TURSO_AUTH_TOKEN.
import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.error('Set TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN) first. See apps/api/README.md.');
  process.exit(1);
}

export const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
