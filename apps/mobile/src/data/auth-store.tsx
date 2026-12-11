import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { lguAccountError } from '../lib/api/auth-errors';
import {
  ApiError,
  isApiError,
  loadToken,
  setToken,
  setUnauthenticatedHandler,
} from '../lib/api/client';
import * as accounts from '../lib/api/users';
import type { SessionUser, UserProfile } from '../lib/api/users';
import { registerForPushNotifications, unregisterPushToken } from '../lib/notifications';

export type SignUpInput = {
  fullName: string;
  email: string;
  lgu: string;
  password: string;
};

type AuthContextValue = {
  user: SessionUser | null;
  /**
   * Use this for route guards. Stays false for the whole sign-up, which ends signed
   * out, so the create-account screen stays in control of where the user goes next.
   */
  signedIn: boolean;
  /** True when browsing as a guest; guests have no profile. */
  isGuest: boolean;
  /** The resident's profile; null while loading or for guests. */
  profile: UserProfile | null;
  /** True once the profile request has answered for this user, even with no profile or an error. */
  profileLoaded: boolean;
  /** True until a saved session has been restored (or ruled out). */
  initializing: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signInAsGuest: () => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  /** Why the app signed the user out on its own (a staff account), for the sign-in screen. */
  accessNotice: string | null;
  clearAccessNotice: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const PUSH_TOKEN_REMOVE_TIMEOUT_MS = 5_000;
/** The last signed-in account and profile, so the app opens signed in while offline. */
const CACHE_KEY = 'ayos.session-user';

/** Rejects with a 'deadline-exceeded' ApiError if `promise` takes too long. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiError('deadline-exceeded', 'Timed out.')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

type LguAccount = 'admin' | 'staff';

/** 'admin' or 'staff' for an LGU role, else null (a road user). */
const lguRole = (role: string | null | undefined): LguAccount | null =>
  role === 'admin' ? 'admin' : role === 'staff' ? 'staff' : null;

type Cached = { user: SessionUser; profile: UserProfile | null };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Cached | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [signingUp, setSigningUp] = useState(false);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);
  const user = session?.user ?? null;
  const profile = session?.profile ?? null;

  const clearSession = async () => {
    setSession(null);
    setProfileLoaded(false);
    await setToken(null).catch(() => undefined);
    await AsyncStorage.removeItem(CACHE_KEY).catch(() => undefined);
  };

  const saveSession = async (next: Cached) => {
    setSession(next);
    setProfileLoaded(true);
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(next)).catch(() => undefined);
  };

  // Restore the saved session: show the cached account straight away (works offline), then
  // check it with the API. Only a 401 signs the user out; a network error keeps them in.
  useEffect(() => {
    let cancelled = false;
    setUnauthenticatedHandler(() => {
      void clearSession();
    });
    (async () => {
      const token = await loadToken();
      if (!token) return;
      const cached = await AsyncStorage.getItem(CACHE_KEY)
        .then((raw) => (raw ? (JSON.parse(raw) as Cached) : null))
        .catch(() => null);
      if (cached && !cancelled && !lguRole(cached.user.role)) setSession(cached);
      try {
        const fresh = await accounts.currentUser();
        if (cancelled) return;
        // A staff session from before this check existed, or an account made staff since:
        // sign it out. signIn checks new sign-ins.
        const lgu = lguRole(fresh.user.role);
        if (lgu) {
          setAccessNotice(lguAccountError[lgu].message);
          await accounts.signOut().catch(() => undefined);
          await clearSession();
          return;
        }
        await saveSession(fresh);
      } catch (error) {
        if (!cancelled && !isApiError(error, 'unauthenticated')) setProfileLoaded(true);
      }
    })().finally(() => {
      if (!cancelled) setInitializing(false);
    });
    return () => {
      cancelled = true;
      setUnauthenticatedHandler(undefined);
    };
  }, []);

  // This phone's FCM token, saved for the signed-in resident so they get status updates.
  const pushToken = useRef<string | null>(null);
  const uid = user && !user.isAnonymous && !lguRole(user.role) ? user.uid : null;
  useEffect(() => {
    // Guests have no profile, and staff accounts are signed out on restore.
    if (!uid) return;
    let cancelled = false;
    registerForPushNotifications()
      .then((token) => {
        if (!cancelled && token) pushToken.current = token;
      })
      .catch((error) => console.warn('[auth] Could not turn on notifications:', error));
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const value: AuthContextValue = {
    user,
    signedIn: user !== null && !signingUp && !lguRole(user.role),
    isGuest: user?.isAnonymous ?? false,
    profile,
    profileLoaded: user !== null && profileLoaded,
    initializing,
    signIn: async (email, password) => {
      setAccessNotice(null);
      const next = await accounts.signIn(email.trim(), password);
      // LGU staff and admins work on the web dashboard only; the mobile app is for road users.
      const lgu = lguRole(next.user.role);
      if (lgu) {
        await setToken(next.token);
        await accounts.signOut().catch(() => undefined);
        await setToken(null);
        const { code, message } = lguAccountError[lgu];
        throw new ApiError(code, message);
      }
      await setToken(next.token);
      await saveSession({ user: next.user, profile: next.profile });
    },
    signInAsGuest: async () => {
      const next = await accounts.signInAsGuest();
      await setToken(next.token);
      await saveSession({ user: next.user, profile: null });
    },
    signUp: async ({ fullName, email, lgu, password }) => {
      setSigningUp(true);
      try {
        // The account and its profile are created together. It doesn't sign in, so the user
        // lands on the sign-in screen and logs in with the password they just chose.
        await accounts.signUp({
          fullName: fullName.trim(),
          email: email.trim(),
          lgu: lgu.trim(),
          password,
        });
      } finally {
        setSigningUp(false);
      }
    },
    signOut: async () => {
      // Stop notifications to this phone first: once signed out, the token can't be removed.
      const saved = pushToken.current;
      pushToken.current = null;
      // shortcut: offline, the token stays and this phone keeps getting that user's
      // notifications until FCM or a later sign-in replaces it.
      if (saved) {
        await withTimeout(unregisterPushToken(saved), PUSH_TOKEN_REMOVE_TIMEOUT_MS).catch(
          () => undefined,
        );
      }
      await withTimeout(accounts.signOut(), PUSH_TOKEN_REMOVE_TIMEOUT_MS).catch(() => undefined);
      await clearSession();
    },
    resetPassword: async (email) => {
      await accounts.sendPasswordReset(email.trim());
    },
    accessNotice,
    clearAccessNotice: () => setAccessNotice(null),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
