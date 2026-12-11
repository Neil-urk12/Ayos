import { createClient } from '@libsql/client';
import { eq } from 'drizzle-orm';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../src/app';
import { dbFromClient, type Database } from '../src/db/client';
import { users, type Role } from '../src/db/schema';
import type { Bindings } from '../src/env';

const migrations = join(import.meta.dirname, '..', 'drizzle');

/** A fresh SQLite file with the migrations applied, and the app on top of it. */
export async function setup(env: Partial<Bindings> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ayos-api-'));
  const client = createClient({ url: `file:${join(dir, 'test.db')}` });
  for (const file of readdirSync(migrations)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync(join(migrations, file), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim()) await client.execute(statement);
    }
  }
  const db = await dbFromClient(client);
  const app = createApp(() => db);
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException: () => undefined,
    props: {},
  };
  const bindings = { TURSO_DATABASE_URL: 'file:test', ...env } as Bindings;

  async function call(method: string, path: string, body?: unknown, token?: string) {
    const response = await app.request(
      path,
      {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      bindings,
      ctx as unknown as ExecutionContext,
    );
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  /** Signs up and signs in; returns the session token and uid. */
  async function account(email: string, role: Role = 'resident') {
    const signup = await call('POST', '/auth/signup', {
      email,
      password: 'correct horse',
      fullName: email.split('@')[0],
      lgu: 'Cebu City',
    });
    if (signup.status !== 201) throw new Error(JSON.stringify(signup.body));
    if (role !== 'resident')
      await db.update(users).set({ role }).where(eq(users.id, signup.body.uid));
    const login = await call('POST', '/auth/login', { email, password: 'correct horse' });
    return { token: login.body.token as string, uid: login.body.user.uid as string };
  }

  return { app, db: db as Database, call, account, settle: () => Promise.all(pending.splice(0)) };
}

export const JPEG = `data:image/jpeg;base64,${'A'.repeat(100)}`;

let next = 0;
export function newReport(overrides: Record<string, unknown> = {}) {
  next += 1;
  return {
    id: `AY-TEST${String(next).padStart(4, '0')}`,
    title: 'Road damage on Gorordo Ave',
    category: 'road',
    street: 'Gorordo Ave',
    area: 'Lahug',
    reportedOn: 'Dec 11',
    receivedAt: 'Dec 11, 9:41 AM',
    danger: false,
    description: 'Deep pothole',
    photoTone: '#ccc',
    map: { x: 0.44, y: 0.53 },
    accuracy: 5,
    location: { latitude: 10.3157, longitude: 123.8854 },
    geohash: 'wc3w2x',
    ...overrides,
  };
}
