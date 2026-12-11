import { ApiError } from './client';

/**
 * Thrown by signIn for LGU staff and admin accounts, which use the web dashboard instead.
 * The mobile app is for road users only.
 */
export const STAFF_ACCOUNT_CODE = 'auth/staff-account';
export const STAFF_ACCOUNT_MESSAGE =
  'This is a staff account. The mobile app is for road users only. Please access your staff account on the AYOS web dashboard.';
export const ADMIN_ACCOUNT_CODE = 'auth/admin-account';
export const ADMIN_ACCOUNT_MESSAGE =
  'This is an admin account. The mobile app is for road users only. Please access your admin account on the AYOS web dashboard.';

/** The sign-in error and message for each LGU account kind. */
export const lguAccountError = {
  staff: { code: STAFF_ACCOUNT_CODE, message: STAFF_ACCOUNT_MESSAGE },
  admin: { code: ADMIN_ACCOUNT_CODE, message: ADMIN_ACCOUNT_MESSAGE },
} as const;

const messages: Record<string, string> = {
  [STAFF_ACCOUNT_CODE]: STAFF_ACCOUNT_MESSAGE,
  [ADMIN_ACCOUNT_CODE]: ADMIN_ACCOUNT_MESSAGE,
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-email': 'Enter your email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/user-disabled': 'This account has been disabled. Contact your LGU for help.',
  'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/weak-password': 'Use a password with at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'permission-denied': 'Your profile could not be saved. Please try again.',
  unavailable: 'No internet connection. Check your connection and try again.',
  'deadline-exceeded': 'The server took too long to answer. Check your connection and try again.',
};

/** Turns an API error from sign-in or sign-up into a sentence to show the user. */
export function authErrorMessage(error: unknown): string {
  if (error instanceof ApiError && messages[error.code]) {
    return messages[error.code];
  }
  return 'Something went wrong. Please try again.';
}
