import { api, ApiError, getToken, setToken } from '#lib/api.ts';

const NOT_STAFF =
	'This account isn’t set up as LGU staff. Ask an administrator to grant staff access.';

const messages: Record<string, string> = {
	'auth/invalid-email': 'Enter a valid email address.',
	'auth/missing-email': 'Enter your email address.',
	'auth/missing-password': 'Enter your password.',
	'auth/invalid-credential': 'Email or password is incorrect.',
	'auth/user-disabled': 'This account has been disabled.',
	'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
	unavailable: 'No internet connection. Check your connection and try again.'
};

export function authErrorMessage(error: unknown): string {
	if (error instanceof ApiError && messages[error.code]) return messages[error.code];
	if (error instanceof Error && error.message === NOT_STAFF) return NOT_STAFF;
	return 'Something went wrong. Please try again.';
}

export interface StaffUser {
	uid: string;
	email: string | null;
	displayName: string | null;
	role: 'resident' | 'staff' | 'admin';
}

/**
 * Staff session. Staff: role 'staff' or 'admin' on the account (set with
 * `pnpm --filter api set-role`). Admin: role 'admin'. The API checks the same.
 */
class StaffAuth {
	user = $state<StaffUser | null>(null);
	isStaff = $derived(this.user?.role === 'staff' || this.user?.role === 'admin');
	/** LGU admin: may edit priority weights. */
	isAdmin = $derived(this.user?.role === 'admin');
	/** False until a saved session has been restored (or ruled out). */
	ready = $state(false);

	signedIn = $derived(this.user !== null && this.isStaff);
	displayName = $derived(this.user?.displayName || this.user?.email || 'Staff');

	#started = false;

	init() {
		if (this.#started) return;
		this.#started = true;
		if (!getToken()) {
			this.ready = true;
			return;
		}
		api<{ user: StaffUser }>('GET', '/auth/me')
			.then(({ user }) => {
				this.user = user;
			})
			.catch((error) => {
				if (error instanceof ApiError && error.code === 'unauthenticated') setToken(null);
				else console.warn('[auth] Could not restore the session:', error);
			})
			.finally(() => {
				this.ready = true;
			});
	}

	async signIn(email: string, password: string) {
		const { token, user } = await api<{ token: string; user: StaffUser }>('POST', '/auth/login', {
			email: email.trim(),
			password
		});
		if (user.role !== 'staff' && user.role !== 'admin') {
			setToken(token);
			await this.signOut();
			throw new Error(NOT_STAFF);
		}
		setToken(token);
		this.user = user;
	}

	async signOut() {
		await api('POST', '/auth/logout').catch(() => undefined);
		setToken(null);
		this.user = null;
	}
}

export const staff = new StaffAuth();
