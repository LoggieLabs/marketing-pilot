/**
 * Plain contact-form submission to this site's own /api/contact Pages
 * Function, which forwards it by email (Resend). Same-origin, no third-party
 * endpoint in the browser.
 *
 * This replaced the client-side-encrypted intake path in December 2026: that
 * path depended on @omnituum/secure-intake-client, whose runtime import could
 * never resolve in the deployed bundle, so the form had never worked in
 * production (it failed closed on every submit). The encrypted path's code is
 * still in the tree (lib/requestAccess.ts, lib/env.ts, functions/api/intake.ts)
 * but nothing imports it.
 *
 * Fail-closed rule carried over: on any failure the caller gets ok:false and
 * must say nothing was sent. No alternative transport, no retry that hides an
 * error.
 */

export interface ContactFormData {
  email: string;
  note: string;
}

export interface SubmitResult {
  ok: boolean;
  error?: string;
}

const FAILED =
  "That did not send — nothing was submitted. Try again, or email hello@loggielabs.com.";

export async function submitContact(
  data: ContactFormData,
  honeypot?: string,
): Promise<SubmitResult> {
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: data.email, note: data.note, hp: honeypot ?? '' }),
    });
    const body = (await res.json().catch(() => null)) as SubmitResult | null;
    if (res.ok && body?.ok) return { ok: true };
    return { ok: false, error: body?.error || FAILED };
  } catch {
    return { ok: false, error: FAILED };
  }
}
