import { api, ApiError, invalidate, poll, type Unsubscribe } from './client';

/** Written by the API when a resident reopens a report; staff don't see it as an LGU update. */
export const REOPEN_NOTE = 'Reopened after you said it is still broken';

/** Fields a resident sends when filing a report. Checked by the API (apps/api routes/reports.ts). */
export type NewReportFields = {
  title: string;
  category: string;
  street: string;
  area: string;
  reportedOn: string;
  receivedAt: string;
  danger: boolean;
  description: string;
  photoTone: string;
  map: { x: number; y: number };
  accuracy: number;
  /** GPS position and its geohash, for nearby queries (FR-04). */
  location: { latitude: number; longitude: number };
  geohash: string;
  /** Set when the resident saw a similar report and said it's a different problem (FR-10). */
  similarHint?: { reportId: string; choice: 'different' };
};

/** A resident's answer to "Is it still there?" (FR-11). */
export type Confirmation = 'still_there' | 'fixed';

/** A report as the API sends it: fields that aren't set are left out; times are epoch ms. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ReportData = Record<string, any>;
export type ReportSnapshot = { id: string; data: ReportData };

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Short, readable report ids like "AY-7KQ2MXP4". */
export function newReportId() {
  let suffix = '';
  // 8 characters: with 6, two of the first 10,000 reports share an id about 5% of the time.
  for (let i = 0; i < 8; i++) {
    suffix += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  }
  return `AY-${suffix}`;
}

const toSnapshots = (rows: ReportData[]): ReportSnapshot[] =>
  rows.map((data) => ({ id: String(data.id), data }));

// shortcut: every open report in the city loads on launch and on every poll (thumbnails up to
// 60 KB each); add a bounding box around the user if open reports near ~1,000.
/** Calls back with every unresolved report, and again when they change. */
export function watchOpenReports(
  onChange: (reports: ReportSnapshot[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return poll(() => api<ReportData[]>('GET', '/reports/open').then(toSnapshots), onChange, onError);
}

/** Calls back with these reports (the user's own, resolved ones included) as one list. */
export function watchReportsById(
  ids: string[],
  onChange: (reports: ReportSnapshot[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return poll(
    async () => {
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
      const results = await Promise.all(
        chunks.map((chunk) =>
          api<ReportData[]>('GET', `/reports?ids=${chunk.map(encodeURIComponent).join(',')}`),
        ),
      );
      return toSnapshots(results.flat());
    },
    onChange,
    onError,
  );
}

/** Calls back with the ids of every report the user filed or joined. */
export function watchJoinedReportIds(
  onChange: (ids: Set<string>) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return poll(
    () => api<string[]>('GET', '/me/report-ids').then((ids) => ids.sort()),
    (ids) => onChange(new Set(ids)),
    onError,
  );
}

/** Files the report with the user as its first supporter. */
export async function createReport(id: string, fields: NewReportFields) {
  const data = await api<ReportData>('POST', '/reports', { body: { id, ...fields } });
  invalidate();
  return data;
}

/** Adds the user to an existing report (reportCount + 1), from "looks the same" (FR-10). */
export async function joinReport(id: string) {
  await api('POST', `/reports/${encodeURIComponent(id)}/join`);
  invalidate();
}

/** Records the user's one answer for an issue group (its lead report). A second is refused. */
export async function confirmIssue(groupId: string, value: Confirmation) {
  await api('POST', `/reports/${encodeURIComponent(groupId)}/confirmation`, { body: { value } });
  invalidate();
}

/** Used until settings/priority loads, or when it has no valid radius. */
export const DEFAULT_SIMILAR_RADIUS_METRES = 30;

/**
 * Calls back with the duplicate radius staff set on the dashboard (settings/priority
 * duplicates.radiusMeters), so "already reported?" matches what staff are shown (FR-10).
 */
export function watchSimilarRadius(onChange: (metres: number) => void): Unsubscribe {
  return poll(
    async () => {
      const data = await api<{ duplicates?: { radiusMeters?: unknown } }>(
        'GET',
        '/settings/priority',
      );
      const metres = data?.duplicates?.radiusMeters;
      return typeof metres === 'number' && Number.isFinite(metres) && metres > 0
        ? metres
        : DEFAULT_SIMILAR_RADIUS_METRES;
    },
    onChange,
    () => onChange(DEFAULT_SIMILAR_RADIUS_METRES),
    5 * 60_000,
  );
}

/** Calls back with the user's answer for an issue group, or null if they haven't answered. */
export function watchConfirmation(
  groupId: string,
  onChange: (value: Confirmation | null) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return poll(
    () =>
      api<{ value: Confirmation | null }>(
        'GET',
        `/reports/${encodeURIComponent(groupId)}/confirmation`,
      ).then((r) => r.value),
    onChange,
    onError,
  );
}

/** The report this one was merged into, if any, read from the server. */
export async function mergedIntoOnServer(id: string): Promise<string | undefined> {
  const { mergedInto } = await api<{ mergedInto: string | null }>(
    'GET',
    `/reports/${encodeURIComponent(id)}/merged-into`,
  );
  return mergedInto ?? undefined;
}

/** Answers "LGU marked this fixed. Is it?" for a resolved report. */
export async function answerFix(id: string, fixed: boolean) {
  await api('POST', `/reports/${encodeURIComponent(id)}/answer-fix`, { body: { fixed } });
  invalidate();
}

const messages: Record<string, string> = {
  'permission-denied': 'You don’t have permission to do that. Guests can’t send or join reports.',
  unauthenticated: 'You were signed out. Sign in again and retry.',
  unavailable: 'No internet connection. Check your connection and try again.',
  'deadline-exceeded': 'The request timed out. Check your connection and try again.',
  'not-found': 'That report no longer exists.',
};

/** Turns an API error from a report write into a sentence to show the user. */
export function reportErrorMessage(error: unknown): string {
  if (error instanceof ApiError && messages[error.code]) {
    return messages[error.code];
  }
  return 'Something went wrong. Please try again.';
}
