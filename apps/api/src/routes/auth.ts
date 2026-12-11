/**
 * Accounts and sessions, replacing Firebase Auth: email/password, guests (anonymous sign-in),
 * sign-out and password reset. Sessions are bearer tokens; only their SHA-256 is stored.
 */
import { zValidator } from '@hono/zod-validator';
import { and, eq, gt } from 'drizzle-orm';
import { Hono } from 'hono';
import { html } from 'hono/html';
import { z } from 'zod';

import { passwordResets, sessions, users } from '../db/schema';
import type { AppEnv } from '../env';
import { createSession, requireUser } from '../lib/auth';
import { hashPassword, newId, newToken, sha256, verifyPassword } from '../lib/crypto';
import { background } from '../lib/background';
import { sendEmail } from '../lib/email';
import { ApiError, conflict, invalid } from '../lib/errors';
import { profile, sessionUser } from '../lib/serialize';
import { validate } from '../lib/validate';

const MIN_PASSWORD = 8;
const RESET_TTL_MS = 60 * 60 * 1000;

const email = z
  .string()
  .trim()
  .max(254)
  .transform((v) => v.toLowerCase());
const name = z.string().trim().min(1).max(100);

const badCredentials = () =>
  new ApiError(401, 'auth/invalid-credential', 'Email or password is incorrect.');

function checkEmail(value: string) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    throw new ApiError(400, 'auth/invalid-email', 'Enter a valid email address.');
}

function checkPassword(value: string) {
  if (value.length < MIN_PASSWORD)
    throw new ApiError(400, 'auth/weak-password', 'Use a password with at least 8 characters.');
}

export const auth = new Hono<AppEnv>()
  /** Creates a resident account and its profile together, so neither exists without the other. */
  .post(
    '/signup',
    zValidator(
      'json',
      z.object({ email, password: z.string().max(200), fullName: name, lgu: name }),
      validate,
    ),
    async (c) => {
      const body = c.req.valid('json');
      checkEmail(body.email);
      checkPassword(body.password);
      const db = c.get('db');
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, body.email))
        .limit(1);
      if (existing)
        throw conflict(
          'auth/email-already-in-use',
          'An account with this email already exists. Sign in instead.',
        );
      const id = newId();
      try {
        await db.insert(users).values({
          id,
          email: body.email,
          passwordHash: await hashPassword(body.password),
          fullName: body.fullName,
          lgu: body.lgu,
          role: 'resident',
        });
      } catch {
        throw conflict(
          'auth/email-already-in-use',
          'An account with this email already exists. Sign in instead.',
        );
      }
      return c.json({ uid: id }, 201);
    },
  )
  .post(
    '/login',
    zValidator('json', z.object({ email, password: z.string().max(200) }), validate),
    async (c) => {
      const { email: address, password } = c.req.valid('json');
      if (!address) throw new ApiError(400, 'auth/missing-email', 'Enter your email address.');
      if (!password) throw new ApiError(400, 'auth/missing-password', 'Enter your password.');
      const db = c.get('db');
      const [user] = await db.select().from(users).where(eq(users.email, address)).limit(1);
      const ok = await verifyPassword(password, user?.passwordHash ?? null);
      if (!user || !ok) throw badCredentials();
      if (user.disabled)
        throw new ApiError(403, 'auth/user-disabled', 'This account has been disabled.');
      const token = await createSession(db, user.id);
      return c.json({ token, user: sessionUser(user), profile: profile(user) });
    },
  )
  /** Guests can browse reports but can't file, join or confirm them. */
  .post('/guest', async (c) => {
    const db = c.get('db');
    const [user] = await db.insert(users).values({ id: newId(), isAnonymous: true }).returning();
    const token = await createSession(db, user.id);
    return c.json({ token, user: sessionUser(user), profile: null });
  })
  .post('/logout', async (c) => {
    const id = c.get('sessionId');
    if (id) await c.get('db').delete(sessions).where(eq(sessions.id, id));
    return c.body(null, 204);
  })
  /** The signed-in account and its profile. */
  .get('/me', (c) => {
    const user = requireUser(c);
    return c.json({ user: sessionUser(user), profile: profile(user) });
  })
  /**
   * Emails a reset link. Always answers 204, so it can't be used to find out who has an account.
   */
  .post('/password-reset', zValidator('json', z.object({ email }), validate), async (c) => {
    const { email: address } = c.req.valid('json');
    if (!address) throw new ApiError(400, 'auth/missing-email', 'Enter your email address.');
    checkEmail(address);
    const db = c.get('db');
    const [user] = await db.select().from(users).where(eq(users.email, address)).limit(1);
    if (user && !user.disabled) {
      const token = newToken();
      await db.insert(passwordResets).values({
        id: await sha256(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      });
      const base = c.env.PUBLIC_API_URL?.replace(/\/$/, '') || new URL(c.req.url).origin;
      const link = `${base}/auth/reset-password?token=${encodeURIComponent(token)}`;
      background(
        c,
        sendEmail(c.env, {
          to: address,
          subject: 'Reset your AYOS password',
          text: `Someone asked to reset the password for your AYOS account.\n\nSet a new password here (the link works for 1 hour):\n${link}\n\nIf it wasn't you, ignore this email.`,
        }),
      );
    }
    return c.body(null, 204);
  })
  /** The page the emailed link opens. */
  .get('/reset-password', (c) => {
    const token = c.req.query('token') ?? '';
    return c.html(resetPage(token));
  })
  .post('/reset-password', async (c) => {
    const form = c.req.header('content-type')?.includes('application/json')
      ? await c.req.json<{ token?: string; password?: string }>()
      : Object.fromEntries((await c.req.formData()).entries());
    const token = String(form.token ?? '');
    const password = String(form.password ?? '');
    const isForm = !c.req.header('content-type')?.includes('application/json');
    const db = c.get('db');
    try {
      checkPassword(password);
      const [reset] = await db
        .select()
        .from(passwordResets)
        .where(
          and(eq(passwordResets.id, await sha256(token)), gt(passwordResets.expiresAt, new Date())),
        )
        .limit(1);
      if (!reset) throw invalid('This reset link has expired or was already used.');
      await db.batch([
        db
          .update(users)
          .set({ passwordHash: await hashPassword(password), updatedAt: new Date() })
          .where(eq(users.id, reset.userId)),
        db.delete(passwordResets).where(eq(passwordResets.userId, reset.userId)),
        // Signs out every device that had the old password.
        db.delete(sessions).where(eq(sessions.userId, reset.userId)),
      ]);
    } catch (error) {
      if (isForm && error instanceof ApiError) return c.html(resetPage(token, error.message), 400);
      throw error;
    }
    return isForm ? c.html(donePage()) : c.body(null, 204);
  });

const page = (body: unknown) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>AYOS · Reset password</title>
        <style>
          body {
            font-family: system-ui, sans-serif;
            max-width: 26rem;
            margin: 3rem auto;
            padding: 0 1rem;
            color: #0f172a;
          }
          input,
          button {
            font: inherit;
            width: 100%;
            padding: 0.6rem;
            margin-top: 0.5rem;
            box-sizing: border-box;
          }
          button {
            background: #0f766e;
            color: white;
            border: 0;
            border-radius: 6px;
          }
          .error {
            color: #b91c1c;
          }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`;

function resetPage(token: string, error?: string) {
  return page(
    html`<h1>Set a new password</h1>
      ${error ? html`<p class="error">${error}</p>` : ''}
      <form method="post" action="/auth/reset-password">
        <input type="hidden" name="token" value="${token}" />
        <label
          >New password (at least ${MIN_PASSWORD} characters)
          <input
            type="password"
            name="password"
            minlength="${MIN_PASSWORD}"
            required
            autocomplete="new-password"
          />
        </label>
        <button type="submit">Save password</button>
      </form>`,
  );
}

function donePage() {
  return page(
    html`<h1>Password changed</h1>
      <p>Go back to the AYOS app and sign in with your new password.</p>`,
  );
}
