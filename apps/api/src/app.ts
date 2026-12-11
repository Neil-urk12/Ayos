import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';

import type { Database } from './db/client';
import type { AppEnv } from './env';
import { session } from './lib/auth';
import { ApiError } from './lib/errors';
import { auth } from './routes/auth';
import { content } from './routes/content';
import { me } from './routes/me';
import { reportRoutes } from './routes/reports';
import { staffRoutes } from './routes/staff';

/**
 * Builds the API around a database. Workers make one per request from the env bindings
 * (src/index.ts); the tests pass a local SQLite database.
 */
export function createApp(getDb: (env: AppEnv['Bindings']) => Database) {
  const app = new Hono<AppEnv>();

  app.use(
    '*',
    cors({
      origin: (origin, c) => {
        const allowed = (c.env.CORS_ORIGINS ?? '')
          .split(',')
          .map((o: string) => o.trim())
          .filter(Boolean);
        return allowed.includes('*') || allowed.includes(origin) ? origin : null;
      },
      allowHeaders: ['authorization', 'content-type'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 86_400,
    }),
  );

  app.use('*', async (c, next) => {
    c.set('db', getDb(c.env));
    await next();
  });
  app.use('*', session);

  app.get('/', (c) => c.json({ name: 'ayos-api', ok: true }));
  app.route('/auth', auth);
  app.route('/me', me);
  app.route('/reports', reportRoutes);
  app.route('/staff', staffRoutes);
  app.route('/', content);

  app.notFound((c) => c.json({ error: { code: 'not-found', message: 'Not found.' } }, 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: { code: error.code, message: error.message } }, error.status);
    }
    if (error instanceof HTTPException) {
      return c.json({ error: { code: 'http-error', message: error.message } }, error.status);
    }
    console.error('[api] Unhandled error:', error);
    return c.json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500);
  });

  return app;
}
