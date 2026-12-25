import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { clearProfileCookie } from "./lib/cookie-utils";
import {
  CSRF_COOKIE_NAME,
  csrfProtection,
  generateCSRFToken,
  shouldProtectFromCSRF,
  validateCSRFToken,
} from "./lib/csrf";
import {
  verifyProfileCookie,
  PROFILE_STATE_COOKIE_NAME,
} from "./lib/profile-cookie";

// ─────────────────────────────────────────────────────────────
// CSRF exempt paths
// NOTE: /api/profiles is intentionally NOT exempt — it requires
// a valid CSRF token for all state-changing methods.
// ─────────────────────────────────────────────────────────────
const CSRF_EXEMPT_PATHS = [
  "/api/payment/webhook", // External webhook validates its own signature
  "/api/auth",            // NextAuth handles its own CSRF
  "/api/content-engine/allocate",
];

const PROFILE_SKIP = [
  "/profiles",
  "/api/profiles",
  "/api/auth",
  "/_next",
  "/favicon",
  "/login",
  "/logout",
];

const PROTECTED_PROFILE_PATHS = [
  "/watch",
  "/account",
  "/downloads",
  "/for-you",
  "/taste-dna",
];

const suspiciousUserAgentPatterns = [
  /sqlmap/i,
  /nikto/i,
  /nmap/i,
  /masscan/i,
];

// ─────────────────────────────────────────────────────────────
// Content-Security-Policy — single authoritative definition
// next.config.js must NOT emit its own CSP header.
// ─────────────────────────────────────────────────────────────
function buildCSP(): string {
  const isDev = process.env.NODE_ENV !== "production";
  // 'unsafe-eval' only in dev (Next.js HMR requires it)
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    isDev ? "'unsafe-eval'" : "",
    "https://checkout.razorpay.com",
    "https://va.vercel-scripts.com",
    "https://js.pusher.com",
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    [
      "img-src 'self' data: blob:",
      "https://image.tmdb.org",
      "https://images.unsplash.com",
      "https://img.youtube.com",
      "https://i.ytimg.com",
      "https://res.cloudinary.com",
      "https://lh3.googleusercontent.com",
      "https://i.pravatar.cc",
      "https://i.imgur.com",
      "https://imgur.com",
    ].join(" "),
    "media-src 'self' blob: https:",
    [
      "connect-src 'self' https:",
      "wss:",
      "wss://*.pusher.com",
      "https://*.pusher.com",
      "https://api.razorpay.com",
      "https://checkout.razorpay.com",
      "https://sockjs.pusher.com",
      "https://vitals.vercel-insights.com",
    ].join(" "),
    "form-action 'self' https://accounts.google.com",
    [
      "frame-src 'self'",
      "https://www.youtube.com",
      "https://api.razorpay.com",
      "https://checkout.razorpay.com",
    ].join(" "),
  ].join("; ");
}

function getSecurityHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-XSS-Protection": "1; mode=block",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": buildCSP(),
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
  };
}

function applySecurityHeaders(response: NextResponse) {
  for (const [key, value] of Object.entries(getSecurityHeaders())) {
    response.headers.set(key, value);
  }
  return response;
}

function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

// ─────────────────────────────────────────────────────────────
// Upstash-backed edge rate limiter with in-process LRU fallback
// ─────────────────────────────────────────────────────────────
const MAX_FALLBACK_KEYS = 5_000;

interface RateRecord {
  count: number;
  resetTime: number;
}

function createEdgeRateLimiter(maxRequests: number, windowMs: number) {
  // Bounded in-process fallback (used only when Upstash is not configured)
  const store = new Map<string, RateRecord>();

  // Periodic cleanup to prevent unbounded growth
  if (typeof setInterval !== "undefined") {
    setInterval(() => {
      const now = Date.now();
      let deleted = 0;
      for (const [k, v] of store) {
        if (now > v.resetTime) {
          store.delete(k);
          if (++deleted >= 1_000) break; // cap work per tick
        }
      }
    }, windowMs).unref?.();
  }

  return async (key: string): Promise<{ limited: boolean; retryAfter: number }> => {
    const hasUpstash =
      process.env.UPSTASH_REDIS_REST_URL &&
      process.env.UPSTASH_REDIS_REST_TOKEN;

    if (hasUpstash) {
      try {
        // HTTP pipeline: INCR + EXPIRE (atomic enough for rate limiting)
        const url = process.env.UPSTASH_REDIS_REST_URL!;
        const token = process.env.UPSTASH_REDIS_REST_TOKEN!;
        const redisKey = `rl:${key}`;

        const pipeline = [["INCR", redisKey], ["EXPIRE", redisKey, Math.ceil(windowMs / 1000)]];
        const res = await fetch(`${url}/pipeline`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(pipeline),
        });

        if (res.ok) {
          const data: Array<{ result: number }> = await res.json();
          const count = data[0]?.result ?? 0;
          if (count > maxRequests) {
            return { limited: true, retryAfter: Math.ceil(windowMs / 1000) };
          }
          return { limited: false, retryAfter: 0 };
        }
        // Upstash unavailable — fall through to in-process
      } catch {
        // Fall through to in-process
      }
    }

    // In-process fallback
    const now = Date.now();
    let record = store.get(key);

    if (!record || now > record.resetTime) {
      // Evict oldest entry if at capacity
      if (!record && store.size >= MAX_FALLBACK_KEYS) {
        const first = store.keys().next().value;
        if (first) store.delete(first);
      }
      record = { count: 1, resetTime: now + windowMs };
      store.set(key, record);
      return { limited: false, retryAfter: 0 };
    }

    record.count += 1;
    if (record.count > maxRequests) {
      return {
        limited: true,
        retryAfter: Math.ceil((record.resetTime - now) / 1000),
      };
    }
    return { limited: false, retryAfter: 0 };
  };
}

const authRateLimiter = createEdgeRateLimiter(15, 15 * 60 * 1000);
const generalRateLimiter = createEdgeRateLimiter(100, 60 * 1000);

function setCsrfCookie(response: NextResponse, request: NextRequest) {
  const existingToken = request.cookies.get(CSRF_COOKIE_NAME)?.value ?? null;
  if (!validateCSRFToken(existingToken)) {
    response.cookies.set(CSRF_COOKIE_NAME, generateCSRFToken(), {
      httpOnly: false, // must be readable by client JS
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
  }
  return response;
}

// ─────────────────────────────────────────────────────────────
// Origin check — no wildcard, only exact configured origins
// ─────────────────────────────────────────────────────────────
function isAllowedApiOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser requests (server-to-server) pass

  try {
    const originUrl = new URL(origin);
    const originHost = originUrl.host;

    // 1. Same-origin — always allowed
    const requestHost =
      req.headers.get("x-forwarded-host") ||
      req.headers.get("host") ||
      req.nextUrl.host;
    if (requestHost && originHost === requestHost) return true;
  } catch {
    return false; // malformed origin
  }

  // 2. Explicit allowlist — NEXT_PUBLIC_APP_URL takes priority, then ALLOWED_ORIGINS
  const configured: string[] = [];

  if (process.env.NEXT_PUBLIC_APP_URL) {
    configured.push(process.env.NEXT_PUBLIC_APP_URL.trim());
  }

  const extra = process.env.ALLOWED_ORIGINS?.split(",")
    .map((v) => v.trim())
    .filter(Boolean) ?? [];
  configured.push(...extra);

  // Local dev fallback
  if (process.env.NODE_ENV !== "production") {
    configured.push("http://localhost:3000", "http://127.0.0.1:3000");
  }

  return configured.includes(origin);
}

// ─────────────────────────────────────────────────────────────
// Main proxy handler
// ─────────────────────────────────────────────────────────────
export async function proxy(req: NextRequest) {
  const startTime = Date.now();
  const { pathname } = req.nextUrl;
  const clientIp = getClientIp(req);

  try {
    // ── 1. CSRF protection ──────────────────────────────────
    // DISABLE_CSRF_FOR_TESTING is strictly forbidden in production
    // and only honoured when NODE_ENV === "test".
    const isCsrfBypassRequested =
      process.env.DISABLE_CSRF_FOR_TESTING === "true";

    if (process.env.NODE_ENV === "production" && isCsrfBypassRequested) {
      console.error(
        "Unsafe configuration: DISABLE_CSRF_FOR_TESTING=true is forbidden in production."
      );
      return applySecurityHeaders(
        NextResponse.json(
          {
            success: false,
            error: "Server configuration error.",
          },
          { status: 500 }
        )
      );
    }

    const isCsrfBypassAllowed =
      isCsrfBypassRequested && process.env.NODE_ENV === "test";

    if (
      !isCsrfBypassAllowed &&
      pathname.startsWith("/api/") &&
      shouldProtectFromCSRF(req.method)
    ) {
      const isExempt = CSRF_EXEMPT_PATHS.some((p) => pathname.startsWith(p));
      if (!isExempt) {
        const csrfResult = csrfProtection(req as unknown as Request);
        if (!csrfResult.valid) {
          return applySecurityHeaders(
            NextResponse.json(
              {
                success: false,
                error: "CSRF token validation failed.",
              },
              { status: 403 }
            )
          );
        }
      }
    }

    // ── 2. Rate limiting ────────────────────────────────────
    const isApiRoute = pathname.startsWith("/api");

    const isNextAuthReadRoute =
      req.method === "GET" &&
      (pathname.startsWith("/api/auth/session") ||
        pathname.startsWith("/api/auth/providers") ||
        pathname.startsWith("/api/auth/csrf"));

    const isAuthSensitivePath =
      !isNextAuthReadRoute &&
      (pathname.startsWith("/api/auth") ||
        pathname.includes("/login") ||
        pathname.includes("/password"));

    // Keep page navigations and HTML 404 responses out of the shared API
    // quota. Auth-sensitive paths retain their stricter dedicated limiter.
    const rateLimit = isAuthSensitivePath
      ? await authRateLimiter(`${clientIp}:${pathname}`)
      : isApiRoute
        ? await generalRateLimiter(clientIp)
        : { limited: false, retryAfter: 0 };

    if (rateLimit.limited) {
      return applySecurityHeaders(
        NextResponse.json(
          {
            success: false,
            error: "Too many requests. Please try again later.",
            retryAfter: rateLimit.retryAfter,
          },
          {
            status: 429,
            headers: {
              "Retry-After": rateLimit.retryAfter.toString(),
              "X-RateLimit-Remaining": "0",
            },
          }
        )
      );
    }

    // ── 3. Auth token ───────────────────────────────────────
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

    const isAuthPage = pathname.startsWith("/login");

    // Reject revoked or incomplete JWTs immediately (defense in depth alongside
    // server-side DB validation in NextAuth's jwt callback).
    const isNextAuthRoute = pathname.startsWith("/api/auth");
    if (token && !isNextAuthRoute) {
      const hasValidClaims =
        token.revoked !== true &&
        typeof token.id === "string" &&
        token.id.length > 0 &&
        typeof token.sessionId === "string" &&
        token.sessionId.length > 0 &&
        typeof token.sessionVersion === "number" &&
        Number.isInteger(token.sessionVersion) &&
        token.sessionVersion >= 1;

      if (!hasValidClaims) {
        if (isApiRoute) {
          return applySecurityHeaders(
            NextResponse.json(
              { error: "Session revoked or invalid" },
              { status: 401 }
            )
          );
        }
        const invalidSessionResponse =
          pathname === "/"
            ? NextResponse.next()
            : NextResponse.redirect(new URL("/", req.url));
        invalidSessionResponse.cookies.set("next-auth.session-token", "", {
          path: "/",
          maxAge: 0,
          httpOnly: true,
          sameSite: "lax",
        });
        invalidSessionResponse.cookies.set("__Secure-next-auth.session-token", "", {
          path: "/",
          maxAge: 0,
          httpOnly: true,
          sameSite: "lax",
          secure: true,
        });
        return applySecurityHeaders(
          clearProfileCookie(invalidSessionResponse)
        );
      }
    }

    if (token && isAuthPage) {
      return applySecurityHeaders(NextResponse.redirect(new URL("/", req.url)));
    }

    // ── 4. Origin check ─────────────────────────────────────
    if (isApiRoute) {
      const isNextAuthRoute = pathname.startsWith("/api/auth");
      if (!isNextAuthRoute && !isAllowedApiOrigin(req)) {
        return applySecurityHeaders(
          NextResponse.json({ error: "Origin not allowed" }, { status: 403 })
        );
      }

      const userAgent = req.headers.get("user-agent") || "";
      if (suspiciousUserAgentPatterns.some((p) => p.test(userAgent))) {
        console.warn("Suspicious user agent", { userAgent, ip: clientIp, path: pathname });
      }
    }

    // ── 5. Profile gate ─────────────────────────────────────
    if (token) {
      const shouldSkipProfileGate = PROFILE_SKIP.some((prefix) =>
        pathname.startsWith(prefix)
      );

      if (!shouldSkipProfileGate) {
        const activeProfileId = req.cookies.get("mf_active_profile")?.value;

        if (!activeProfileId) {
          // API routes must get JSON, not an HTML redirect
          if (isApiRoute) {
            return applySecurityHeaders(
              NextResponse.json(
                { error: "Active profile required" },
                { status: 403 }
              )
            );
          }
          const redirectResponse = NextResponse.redirect(
            new URL("/profiles/select", req.url)
          );
          return applySecurityHeaders(clearProfileCookie(redirectResponse));
        }

        // Verify HMAC-signed profile state cookie
        const isProtected = PROTECTED_PROFILE_PATHS.some((p) =>
          pathname.startsWith(p)
        );

        if (isProtected) {
          const rawState = req.cookies.get(PROFILE_STATE_COOKIE_NAME)?.value;
          const state = await verifyProfileCookie(rawState);

          // Cookie is signed-and-verified; check if this profile needs PIN
          const profileIdMismatch = state && state.profileId !== activeProfileId;
          const needsVerification =
            !state || profileIdMismatch || (state.secure && !state.verifiedAt);

          if (needsVerification) {
            if (isApiRoute) {
              return applySecurityHeaders(
                NextResponse.json(
                  { error: "Profile verification required" },
                  { status: 403 }
                )
              );
            }
            return applySecurityHeaders(
              NextResponse.redirect(new URL("/profiles/select", req.url))
            );
          }
        }
      }
    }

    const duration = Date.now() - startTime;
    if (duration > 1000) {
      console.warn("Slow proxy request", { path: pathname, duration, ip: clientIp });
    }

    return setCsrfCookie(applySecurityHeaders(NextResponse.next()), req);
  } catch (error) {
    console.error("Proxy error", {
      error: error instanceof Error ? error.message : "Unknown error",
      path: pathname,
      ip: clientIp,
    });

    return applySecurityHeaders(
      NextResponse.json({ error: "Internal server error" }, { status: 500 })
    );
  }
}

export default proxy;

export const config = {
  matcher: ["/((?!_next|favicon.ico|health).*)"],
};
