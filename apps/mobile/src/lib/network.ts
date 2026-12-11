import { API_URL } from './api/client';

/**
 * Whether the app can reach the API right now. A report sent offline would fail after the form
 * closed, so checking first lets the report form say "No connection" and keep the draft instead.
 *
 * Any HTTP answer from the API counts as online; only a network failure or no answer within
 * `timeoutMs` counts as offline. No native module needed, so it works in Expo Go, dev builds,
 * the APK and on the web.
 */
const PROBE_URL = `${API_URL}/`;

export async function isOnline(timeoutMs = 5000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // no-cors: on the web an opaque answer is still an answer; native ignores it.
    await fetch(PROBE_URL, {
      method: 'HEAD',
      cache: 'no-store',
      mode: 'no-cors',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const NO_CONNECTION_MESSAGE =
  'No connection. Your report is still here. Check your internet and tap Send again.';
