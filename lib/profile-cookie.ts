/**
 * Edge-compatible HMAC-SHA256 signed profile cookie utility.
 * Uses crypto.subtle — available in Next.js Edge Runtime and Node.js 20+.
 *
 * Cookie payload: { profileId, verifiedAt, secure }
 * Cookie name: mf_profile_state
 */

const COOKIE_NAME = "mf_profile_state";
const ALGORITHM = { name: "HMAC", hash: "SHA-256" };

function getSecret(): string {
  const secret =
    process.env.PROFILE_COOKIE_SECRET ||
    process.env.CSRF_SECRET;
  if (!secret) {
    throw new Error(
      "PROFILE_COOKIE_SECRET (or CSRF_SECRET) is not set. Cannot sign profile cookies."
    );
  }
  return secret;
}

async function importKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    ALGORITHM,
    false,
    ["sign", "verify"]
  );
}

function base64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function base64urlDecode(str: string): ArrayBuffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export interface ProfileCookiePayload {
  profileId: string;
  verifiedAt: number; // unix ms
  secure: boolean;    // whether this profile has a PIN
}

/**
 * Creates a signed cookie value: base64url(payload).base64url(signature)
 */
export async function signProfileCookie(
  payload: ProfileCookiePayload
): Promise<string> {
  const secret = getSecret();
  const key = await importKey(secret);
  const enc = new TextEncoder();
  const data = base64url(enc.encode(JSON.stringify(payload)).buffer);
  const sig = base64url(
    await crypto.subtle.sign(ALGORITHM, key, enc.encode(data))
  );
  return `${data}.${sig}`;
}

/**
 * Verifies and returns the payload, or null if invalid/tampered.
 */
export async function verifyProfileCookie(
  value: string | undefined | null
): Promise<ProfileCookiePayload | null> {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot === -1) return null;

  const data = value.slice(0, dot);
  const sig = value.slice(dot + 1);

  try {
    const secret = getSecret();
    const key = await importKey(secret);
    const enc = new TextEncoder();
    const valid = await crypto.subtle.verify(
      ALGORITHM,
      key,
      base64urlDecode(sig),
      enc.encode(data)
    );
    if (!valid) return null;

    const raw = new TextDecoder().decode(base64urlDecode(data));
    const payload = JSON.parse(raw) as ProfileCookiePayload;

    // Reject cookies older than 7 days
    if (Date.now() - payload.verifiedAt > 7 * 24 * 60 * 60 * 1000) return null;

    return payload;
  } catch {
    return null;
  }
}

export { COOKIE_NAME as PROFILE_STATE_COOKIE_NAME };
