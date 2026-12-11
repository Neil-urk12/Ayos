import type { Bindings } from '../env';

/** Sends through Resend's HTTP API. Returns false (and logs) when email isn't configured. */
export async function sendEmail(
  env: Bindings,
  message: { to: string; subject: string; text: string },
): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    console.warn('[email] RESEND_API_KEY / EMAIL_FROM not set; not sending:', message.subject);
    return false;
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, ...message }),
  });
  if (!response.ok) {
    console.error('[email] Send failed:', response.status, await response.text());
    return false;
  }
  return true;
}
