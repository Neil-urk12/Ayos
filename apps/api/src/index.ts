/** Cloudflare Workers entry point. */
import { createApp } from './app';
import { createDb } from './db/client';

export default createApp((env) => createDb(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN));
