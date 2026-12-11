import type { Context } from 'hono';

/**
 * Runs work after the response, like a Cloud Functions trigger did: waitUntil on Workers.
 * Without an execution context (tests, Node), it still runs, unawaited.
 */
export function background(c: Context, work: Promise<unknown>) {
  const safe = work.catch((error) => console.error('[background]', error));
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    // No ExecutionContext outside Workers; the promise runs on its own.
  }
}
