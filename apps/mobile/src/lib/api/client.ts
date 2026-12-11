import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

/**
 * The Ayos API (apps/api, Hono on Cloudflare Workers). Set EXPO_PUBLIC_API_URL in .env.local.
 * Expo only inlines env vars read as `process.env.EXPO_PUBLIC_X` literally.
 */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/$/, '');

if (!API_URL) {
  console.warn('[api] EXPO_PUBLIC_API_URL is not set. Copy .env.example to .env.local.');
}

/**
 * An error from the API. `code` uses the Firebase codes the app already had messages for
 * ('permission-denied', 'auth/invalid-credential', 'unavailable', ...).
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const isApiError = (error: unknown, code?: string): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);

const TOKEN_KEY = 'ayos.session';
const REQUEST_TIMEOUT_MS = 20_000;

let token: string | null = null;

/** The saved session token, read once at startup. */
export async function loadToken() {
  token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  return token;
}

export async function setToken(next: string | null) {
  token = next;
  if (next) await AsyncStorage.setItem(TOKEN_KEY, next);
  else await AsyncStorage.removeItem(TOKEN_KEY);
}

type Options = { body?: unknown; signal?: AbortSignal };

/** Calls the API with the session token. Rejects with an ApiError. */
export async function api<T = unknown>(
  method: string,
  path: string,
  { body }: Options = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    throw controller.signal.aborted
      ? new ApiError('deadline-exceeded', 'The request timed out.')
      : new ApiError('unavailable', error instanceof Error ? error.message : 'Network error');
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string };
  } | null;
  if (!response.ok) {
    if (data?.error?.code === 'unauthenticated') onUnauthenticated?.();
    throw new ApiError(
      data?.error?.code ?? 'unknown',
      data?.error?.message ?? `Request failed (${response.status})`,
      response.status,
    );
  }
  return data as T;
}

let onUnauthenticated: (() => void) | undefined;

/** Called when the API says the session is gone (expired, signed out elsewhere). */
export function setUnauthenticatedHandler(handler: (() => void) | undefined) {
  onUnauthenticated = handler;
}

// ---------------------------------------------------------------------------------------------
// Polling: stands in for Firestore's onSnapshot listeners.
// ---------------------------------------------------------------------------------------------

const POLL_INTERVAL_MS = 20_000;
const refreshers = new Set<() => void>();

/** Reloads every polled query now, e.g. after a write. */
export function invalidate() {
  refreshers.forEach((refresh) => refresh());
}

export type Unsubscribe = () => void;

/**
 * Loads now, then again every `intervalMs` while the app is in the foreground, when it comes
 * back to the foreground, and on invalidate(). Calls back only when the result changed.
 */
export function poll<T>(
  load: () => Promise<T>,
  onChange: (value: T) => void,
  onError: (error: Error) => void,
  intervalMs = POLL_INTERVAL_MS,
): Unsubscribe {
  let stopped = false;
  let running = false;
  let again = false;
  let last: string | undefined;

  const run = async () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const value = await load();
      const key = JSON.stringify(value);
      if (!stopped && key !== last) {
        last = key;
        onChange(value);
      }
    } catch (error) {
      if (!stopped) onError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      running = false;
      if (again) {
        again = false;
        void run();
      }
    }
  };

  void run();
  const timer = setInterval(() => {
    if (AppState.currentState === 'active') void run();
  }, intervalMs);
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') void run();
  });
  refreshers.add(run);
  return () => {
    stopped = true;
    clearInterval(timer);
    appState.remove();
    refreshers.delete(run);
  };
}
