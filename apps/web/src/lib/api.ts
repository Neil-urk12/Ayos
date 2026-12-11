import { PUBLIC_API_URL } from '$app/env/public';

/** The Ayos API (apps/api). Set PUBLIC_API_URL in .env (see .env.example). */
const API_URL = (PUBLIC_API_URL ?? '').replace(/\/$/, '');

if (!API_URL) console.warn('[api] PUBLIC_API_URL is not set. Copy .env.example to .env.');

/** An error from the API; `code` is e.g. 'permission-denied' or 'auth/invalid-credential'. */
export class ApiError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly status = 0
	) {
		super(message);
		this.name = 'ApiError';
	}
}

const TOKEN_KEY = 'ayos.staff-session';

export function getToken() {
	try {
		return localStorage.getItem(TOKEN_KEY);
	} catch {
		return null;
	}
}

export function setToken(token: string | null) {
	try {
		if (token) localStorage.setItem(TOKEN_KEY, token);
		else localStorage.removeItem(TOKEN_KEY);
	} catch {
		// Private mode without storage: the session lasts until the tab closes.
	}
}

/** Calls the API with the staff session. Rejects with an ApiError. */
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
	const token = getToken();
	let response: Response;
	try {
		response = await fetch(`${API_URL}${path}`, {
			method,
			headers: {
				...(body !== undefined ? { 'content-type': 'application/json' } : {}),
				...(token ? { authorization: `Bearer ${token}` } : {})
			},
			body: body !== undefined ? JSON.stringify(body) : undefined
		});
	} catch (error) {
		throw new ApiError('unavailable', error instanceof Error ? error.message : 'Network error');
	}
	if (response.status === 204) return undefined as T;
	const data = (await response.json().catch(() => null)) as {
		error?: { code?: string; message?: string };
	} | null;
	if (!response.ok) {
		throw new ApiError(
			data?.error?.code ?? 'unknown',
			data?.error?.message ?? `Request failed (${response.status})`,
			response.status
		);
	}
	return data as T;
}

const refreshers = new Set<() => void>();

/** Reloads every polled query now, e.g. after a write. */
export function invalidate() {
	refreshers.forEach((refresh) => refresh());
}

/**
 * Loads now, then every `intervalMs` while the tab is visible, when it becomes visible again, and
 * on invalidate(), calling back when the result changed. Returns a function that stops.
 */
export function poll<T>(
	load: () => Promise<T>,
	onChange: (value: T) => void,
	onError: (error: Error) => void,
	intervalMs = 15_000
) {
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
			// Only when it changed, like a snapshot listener (the weights form reloads on change).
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
	const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
	const onVisibility = () => {
		if (visible()) void run();
	};
	void run();
	const timer = setInterval(() => {
		if (visible()) void run();
	}, intervalMs);
	if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
	refreshers.add(run);
	return () => {
		stopped = true;
		clearInterval(timer);
		if (typeof document !== 'undefined')
			document.removeEventListener('visibilitychange', onVisibility);
		refreshers.delete(run);
	};
}
