/**
 * Firebase Cloud Messaging HTTP v1 from a Worker: signs a service-account JWT with Web Crypto,
 * swaps it for an access token, and sends one message per device token. Only FCM is used from
 * Firebase now; the mobile app still gets its device token from expo-notifications.
 */
import { b64url } from './crypto';

export type FcmConfig = { projectId: string; clientEmail: string; privateKey: string };

export type FcmMessage = {
  title: string;
  body: string;
  data: Record<string, string>;
  androidChannel: string;
};

let cached: { key: string; token: string; expiresAt: number } | null = null;

function pemToPkcs8(pem: string) {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

const json64 = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function accessToken(config: FcmConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.key === config.clientEmail && cached.expiresAt > now + 60)
    return cached.token;

  const header = json64({ alg: 'RS256', typ: 'JWT' });
  const claims = json64({
    iss: config.clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(config.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claims}`),
  );
  const assertion = `${header}.${claims}.${b64url(new Uint8Array(signature))}`;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`FCM auth failed: ${response.status} ${await response.text()}`);
  const { access_token, expires_in } = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };
  cached = { key: config.clientEmail, token: access_token, expiresAt: now + expires_in };
  return access_token;
}

/** Sends to every token; returns the tokens FCM says are no longer valid. */
export async function sendToTokens(
  config: FcmConfig,
  tokens: string[],
  message: FcmMessage,
): Promise<string[]> {
  if (tokens.length === 0) return [];
  const bearer = await accessToken(config);
  const url = `https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`;
  const stale: string[] = [];
  await Promise.all(
    tokens.map(async (token) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: message.title, body: message.body },
            data: message.data,
            android: {
              priority: 'HIGH',
              notification: { channel_id: message.androidChannel },
            },
          },
        }),
      });
      if (response.ok) return;
      const text = await response.text();
      // Same as firebase-admin's UnregisteredError / SenderIdMismatchError.
      if (/UNREGISTERED|SENDER_ID_MISMATCH/.test(text)) stale.push(token);
      else console.warn(`[fcm] Send failed (${response.status}):`, text.slice(0, 300));
    }),
  );
  return stale;
}
