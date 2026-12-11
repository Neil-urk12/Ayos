import { and, eq, gt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';

import type { Database } from '../db/client';
import { sessions, users, type UserRow } from '../db/schema';
import type { AppEnv } from '../env';
import { newToken, sha256 } from './crypto';
import { denied, unauthenticated } from './errors';

/** Sessions last 60 days, then the app asks the person to sign in again. */
export const SESSION_TTL_MS = 60 * 24 * 60 * 60 * 1000;

export async function createSession(db: Database, userId: string) {
  const token = newToken();
  await db.insert(sessions).values({
    id: await sha256(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token;
}

/** Loads the user for the bearer token, if any. Never rejects: routes decide what they need. */
export const session: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('user', null);
  c.set('sessionId', null);
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (token) {
    const id = await sha256(token);
    const [row] = await c
      .get('db')
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (row && !row.user.disabled) {
      c.set('user', row.user);
      c.set('sessionId', id);
    }
  }
  await next();
};

export const isStaffRole = (user: UserRow | null) =>
  user?.role === 'staff' || user?.role === 'admin';

/** Signed in, guests included (Firestore rules' signedIn()). */
export function requireUser(c: Context<AppEnv>): UserRow {
  const user = c.get('user');
  if (!user) throw unauthenticated();
  return user;
}

/** Signed in with an account, not as a guest (isResident()). Staff count too, as in the rules. */
export function requireResident(c: Context<AppEnv>): UserRow {
  const user = requireUser(c);
  if (user.isAnonymous)
    throw denied('You don’t have permission to do that. Guests can’t send or join reports.');
  return user;
}

/** LGU staff: role 'staff' or 'admin' (isStaff()). */
export function requireStaff(c: Context<AppEnv>): UserRow {
  const user = requireUser(c);
  if (!isStaffRole(user)) throw denied('This account isn’t set up as LGU staff.');
  return user;
}

/** LGU admin: role 'admin' (isAdmin()). */
export function requireAdmin(c: Context<AppEnv>): UserRow {
  const user = requireUser(c);
  if (user.role !== 'admin') throw denied('Only LGU admins can do that.');
  return user;
}
