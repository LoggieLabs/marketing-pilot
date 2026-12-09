/**
 * POST /api/contact — plaintext contact form, delivered by email via Resend.
 *
 * This replaces the encrypted intake path for the homepage form. The browser
 * sends { email, note, hp } as JSON; this function validates it and forwards
 * one email to CONTACT_TO_EMAIL through Resend's REST API. Nothing is stored
 * here — no D1, no KV beyond the transient rate-limit counters.
 *
 * The Resend call and the env-var convention (RESEND_API_KEY, from/to
 * addresses, email-shape check) are ported from
 * sites/atlas-enrollment/lib/notifications/resend-adapter.ts and lib/env.ts.
 * The origin allow-list, honeypot handling, size caps and per-IP rate limit
 * are the same as functions/api/intake.ts.
 *
 * Fail-closed rule: if the delivery configuration is missing or Resend
 * refuses the send, the caller gets an error and must NOT pretend success.
 * Never log the submitted email address or message.
 */

interface Env {
  /** Resend API key. Set in Cloudflare Pages env — never committed. */
  RESEND_API_KEY?: string;
  /** Where submissions are delivered. */
  CONTACT_TO_EMAIL?: string;
  /** Verified Resend sender, e.g. forms@loggielabs.com. */
  CONTACT_FROM_EMAIL?: string;
  ALLOWED_ORIGINS?: string;
  INTAKE_IP_SALT?: string;
  /** Optional KV namespace used for per-IP rate limiting. Absent in local dev. */
  INTAKE_RATE?: KVNamespace;
}

const RESEND_API = "https://api.resend.com/emails";

// Rate limit: submissions allowed per IP per window.
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_SECONDS = 600;

// Max request body size. The form is one email address and a short note.
const MAX_BODY_SIZE = 32 * 1024;
const MAX_NOTE_LENGTH = 10_000;

// Same shape check the atlas-enrollment env module applies to recipients.
const EMAIL_SHAPE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

interface ContactBody {
  email: string;
  note?: string;
  hp?: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const corsHeaders = getCorsHeaders(request, env.ALLOWED_ORIGINS);

  if (!isOriginAllowed(request, env.ALLOWED_ORIGINS)) {
    return jsonResponse({ ok: false, error: "Origin not allowed" }, 403, corsHeaders);
  }

  try {
    // Content-Length is advisory (a chunked request bypasses it); the real
    // bound is the read-then-check below plus Cloudflare's own body cap.
    const contentLength = request.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_BODY_SIZE) {
      return jsonResponse({ ok: false, error: "Payload too large" }, 413, corsHeaders);
    }

    let body: ContactBody;
    try {
      const raw = await request.text();
      if (raw.length > MAX_BODY_SIZE) {
        return jsonResponse({ ok: false, error: "Payload too large" }, 413, corsHeaders);
      }
      body = JSON.parse(raw) as ContactBody;
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, corsHeaders);
    }

    if (typeof body.email !== "string" || !EMAIL_SHAPE.test(body.email.trim())) {
      return jsonResponse({ ok: false, error: "Enter a valid email address." }, 400, corsHeaders);
    }
    const note = typeof body.note === "string" ? body.note : "";
    if (note.length > MAX_NOTE_LENGTH) {
      return jsonResponse({ ok: false, error: "Message too long" }, 413, corsHeaders);
    }

    // Honeypot: a non-empty value is a bot. Answer 201 so the bot cannot
    // distinguish rejection from success.
    if (typeof body.hp === "string" && body.hp.length > 0) {
      return jsonResponse({ ok: true, status: "created" }, 201, corsHeaders);
    }

    // The rate limit is part of the delivery configuration: without it this
    // would be an unlimited relay into the inbox and the provider quota, so
    // its absence refuses sends exactly like a missing API key (IR-109
    // review, blocking finding 1).
    if (!env.INTAKE_RATE || !env.INTAKE_IP_SALT) {
      console.error("[contact] rate limit not configured (missing INTAKE_RATE or INTAKE_IP_SALT)");
      return jsonResponse(
        { ok: false, error: "The form isn't available right now. Email hello@loggielabs.com instead." },
        503,
        corsHeaders
      );
    }

    // Per-IP rate limit, transient only (TTL'd KV counter; the IP is salted
    // and hashed, never stored with the submission — there is no submission
    // store at all on this path). KV read-then-put is non-atomic and
    // eventually consistent, so the cap is best-effort under a burst.
    const ip = request.headers.get("cf-connecting-ip") || null;
    const ipHash = ip ? await hashIp(ip, env.INTAKE_IP_SALT) : null;
    if (ipHash) {
      const key = `rl:contact:${ipHash}`;
      const seen = parseInt((await env.INTAKE_RATE.get(key)) || "0", 10);
      if (seen >= RATE_LIMIT_MAX) {
        return jsonResponse(
          { ok: false, error: "Too many submissions. Try again later." },
          429,
          corsHeaders
        );
      }
      await env.INTAKE_RATE.put(key, String(seen + 1), {
        expirationTtl: RATE_LIMIT_WINDOW_SECONDS,
      });
    }

    // Fail closed when delivery is not configured.
    if (!env.RESEND_API_KEY || !env.CONTACT_TO_EMAIL || !env.CONTACT_FROM_EMAIL) {
      console.error("[contact] delivery not configured (missing env)");
      return jsonResponse(
        { ok: false, error: "The form isn't available right now. Email hello@loggielabs.com instead." },
        503,
        corsHeaders
      );
    }

    const submittedAt = new Date().toISOString();
    const response = await fetch(RESEND_API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.CONTACT_FROM_EMAIL,
        to: [env.CONTACT_TO_EMAIL],
        reply_to: body.email.trim(),
        subject: "loggielabs.com — mainnet interest form",
        text:
          `From: ${body.email.trim()}\n` +
          `Received: ${submittedAt}\n\n` +
          (note.trim() ? note.trim() : "(no message)"),
      }),
    });

    if (!response.ok) {
      // Log the provider status only — never the submission contents.
      console.error(`[contact] resend delivery failed status=${response.status}`);
      return jsonResponse(
        { ok: false, error: "That did not send. Try again, or email hello@loggielabs.com." },
        502,
        corsHeaders
      );
    }

    return jsonResponse({ ok: true, status: "created" }, 201, corsHeaders);
  } catch (err) {
    console.error("[contact] handler error:", err instanceof Error ? err.message : "unknown");
    return jsonResponse({ ok: false, error: "Internal error" }, 500, corsHeaders);
  }
};

export const onRequestOptions: PagesFunction<Env> = async (context) => {
  const corsHeaders = getCorsHeaders(context.request, context.env.ALLOWED_ORIGINS);
  if (!isOriginAllowed(context.request, context.env.ALLOWED_ORIGINS)) {
    return new Response(null, { status: 403, headers: corsHeaders });
  }
  return new Response(null, { status: 204, headers: corsHeaders });
};

/** Same policy as functions/api/intake.ts. */
function isOriginAllowed(request: Request, allowedOrigins?: string): boolean {
  if (!allowedOrigins) return true;
  const allowed = allowedOrigins.split(",").map((o) => o.trim()).filter(Boolean);
  if (allowed.includes("*")) return true;
  const origin = request.headers.get("origin");
  if (!origin) return true; // same-origin form post
  return allowed.includes(origin);
}

async function hashIp(ip: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(ip + salt);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getCorsHeaders(request: Request, allowedOrigins?: string): Headers {
  const origin = request.headers.get("origin") || "";
  const headers = new Headers();
  let allowOrigin = "*";
  if (allowedOrigins) {
    const allowed = allowedOrigins.split(",").map((o) => o.trim());
    if (allowed.includes("*")) {
      allowOrigin = "*";
    } else if (allowed.includes(origin)) {
      allowOrigin = origin;
    } else {
      allowOrigin = "null";
    }
  }
  headers.set("Access-Control-Allow-Origin", allowOrigin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Access-Control-Max-Age", "86400");
  if (allowedOrigins) {
    headers.set("Vary", "Origin");
  }
  return headers;
}

function jsonResponse(data: unknown, status: number, headers: Headers): Response {
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(data), { status, headers });
}
