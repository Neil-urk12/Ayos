import type { ReportRow, UserRow } from '../db/schema';

const time = (value: Date | null | undefined) => (value ? value.getTime() : undefined);

/** Drops undefined and null, the way a Firestore document simply lacks a field. */
function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>;
}

/** The signed-in account, for the apps' auth state. */
export function sessionUser(user: UserRow) {
  return {
    uid: user.id,
    email: user.email,
    isAnonymous: user.isAnonymous,
    displayName: user.fullName,
    role: user.role,
  };
}

/** The users/{uid} profile the apps showed; null for guests, who have none. */
export function profile(user: UserRow) {
  if (user.isAnonymous) return null;
  return {
    uid: user.id,
    fullName: user.fullName ?? '',
    email: user.email ?? '',
    lgu: user.lgu ?? '',
    role: user.role,
    createdAt: time(user.createdAt) ?? null,
    updatedAt: time(user.updatedAt) ?? null,
  };
}

/**
 * A report in the shape of the old reports/{id} document: `map` and `location` as objects,
 * times as epoch ms, and fields that aren't set left out.
 */
export function report(row: ReportRow) {
  const {
    mapX,
    mapY,
    latitude,
    longitude,
    createdAt,
    verifiedAtTs,
    resolvedAtTs,
    mergedAt,
    ...rest
  } = row;
  return compact({
    ...rest,
    map: { x: mapX, y: mapY },
    location: latitude !== null && longitude !== null ? { latitude, longitude } : undefined,
    createdAt: time(createdAt),
    verifiedAtTs: time(verifiedAtTs),
    resolvedAtTs: time(resolvedAtTs),
    mergedAt: time(mergedAt),
  });
}

export type ReportJson = ReturnType<typeof report>;
