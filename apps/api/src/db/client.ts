import type { Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql/web';

import * as schema from './schema';

export function createDb(url: string, authToken?: string) {
  return drizzle({ connection: { url, authToken: authToken || undefined }, schema });
}

/** Wraps an existing client; used by the tests with a local SQLite file. */
export async function dbFromClient(client: Client) {
  const { drizzle: drizzleNode } = await import('drizzle-orm/libsql');
  return drizzleNode(client, { schema }) as unknown as Database;
}

export type Database = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
