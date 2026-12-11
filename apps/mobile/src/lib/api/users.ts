import { api } from './client';

/** Residents sign up as 'resident'; 'staff' and 'admin' are set by the LGU for its accounts. */
export type UserRole = 'resident' | 'staff' | 'admin';

/** The signed-in account. Guests (isAnonymous) have no email and no profile. */
export type SessionUser = {
  uid: string;
  email: string | null;
  isAnonymous: boolean;
  displayName: string | null;
  role: UserRole;
};

/** The resident's profile. Times are epoch milliseconds. */
export type UserProfile = {
  uid: string;
  fullName: string;
  email: string;
  lgu: string;
  role: UserRole;
  createdAt: number | null;
  updatedAt: number | null;
};

export type Session = { token: string; user: SessionUser; profile: UserProfile | null };

export const signUp = (input: { email: string; password: string; fullName: string; lgu: string }) =>
  api<{ uid: string }>('POST', '/auth/signup', { body: input });

export const signIn = (email: string, password: string) =>
  api<Session>('POST', '/auth/login', { body: { email, password } });

export const signInAsGuest = () => api<Session>('POST', '/auth/guest');

export const signOut = () => api('POST', '/auth/logout');

export const currentUser = () =>
  api<{ user: SessionUser; profile: UserProfile | null }>('GET', '/auth/me');

/** Emails a reset link; the API answers the same whether or not the account exists. */
export const sendPasswordReset = (email: string) =>
  api('POST', '/auth/password-reset', { body: { email } });
