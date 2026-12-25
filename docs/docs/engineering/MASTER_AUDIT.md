# MovieFlix Master Audit Baseline

**Baseline date:** 2026-11-25  
**Source:** User-supplied repository audit transcript.  
**Status:** Historical baseline; every finding begins as `UNVERIFIED` until checked against the current working tree.

## 1. Executive assessment

The supplied audit concluded that MovieFlix was **not production-ready** at the time of inspection.

The reported concerns cluster into five areas:

1. Security: missing server-side role/ownership authorization and publicly reachable mutation routes.
2. Product integrity: core features reportedly return demo media, fabricated AI content, mock account/payment behavior, or empty results.
3. Reliability: process-local jobs, fail-open rate limiting, non-atomic concurrent updates, and weak recovery behavior.
4. Architecture: duplicate/legacy implementations and unclear sources of truth.
5. Quality: limited end-to-end coverage, lint warnings, and a failing Node test import.

This assessment must not be treated as a current certification. Re-run the audit and validate each item before remediation.

## 2. Known architecture snapshot

The supplied audit described:

- Frontend: Next.js App Router, React 18, Zustand, SWR/TanStack Query, Tailwind.
- Backend: Next.js route handlers and domain services.
- Database: MongoDB/Mongoose.
- Authentication: NextAuth JWT, Google OAuth, conditional credentials provider.
- Real-time: Pusher private/presence channels.
- Payments: Razorpay plus development/mock paths.
- AI: Google Gemini with fallback behavior.
- Content metadata: TMDB.
- Storage: Cloudinary and local download storage.
- Cache/coordination: Upstash Redis.
- Deployment orientation: Vercel and GitHub Actions.
- Audit-reported API route count: 109.

Do not assume this list is exhaustive or still accurate. Confirm package versions, deployment target, route count, provider usage, and actual runtime paths in the current branch.

## 3. Feature status reported by the supplied audit

| Feature | Baseline status | Main concern |
|---|---|---|
| Google authentication | Present; conditional test risk | Test credentials path may be unsafe if enabled in deployment |
| Video playback | Reported broken/mock | Every title reportedly resolves to `/watchparty.mp4` |
| TMDB discovery | Present, partly variable | Cache/fallback behavior inconsistent |
| Watch history | Partial | Concurrent progress update race |
| Mood recommendations | Reported broken | Engine reportedly returns `[]` |
| AI facts | Mock fallback risk | Generic or fabricated fallback facts |
| AI suggestions | Mock fallback risk | Static Inception fallback |
| Watch parties | Partial | Legacy room authorization/lifecycle gaps |
| Chat | Present with caveats | Dead/local sync manager and reconnect gaps |
| Downloads | Reported mocked/incomplete | Synthetic repeated MP4 output |
| Subscriptions | Partial/mock paths | Real and mock payment flows coexist |
| Account settings | Reported mocked | Hardcoded identity and process-memory storage |
| Account management | Reported mocked | Fixed user identity |
| Admin analytics | Reported insecure | Session check without admin role |
| Reaction moderation | Reported insecure | Session check without admin role |
| Fan reactions | Partial/insecure | Upload ownership and counter deduplication gaps |
| Streaming limits | Incomplete | API enforcement reportedly not connected to actual player |

## 4. Baseline validation results

The supplied audit transcript reported the following:

| Check | Reported result | Interpretation |
|---|---|---|
| `npm run lint` | 0 errors, 811 warnings | Lint completed; warning count needs current recheck |
| `npx tsc --noEmit` | Passed | TypeScript check passed at audit time |
| `node --test tests/*.test.ts` | 37 passed, 1 failed | One test failed to import `lib/fan-reactions/validation` via extensionless Node path |
| `npm run build` | Passed; 117 static pages | Build completed at audit time |
| Cypress | Not run | E2E behavior remains unverified |

The agent must rerun checks before using these results as current status.

## 5. Main reported root-cause themes

### 5.1 Fake business behavior

The audit reported:
- one fixed local video asset for all watch pages;
- synthetic downloads created by repeating a demo MP4;
- hardcoded account settings and fixed account identity;
- fake subscription initiation and mock payment activation;
- AI fallback responses that can present fabricated content as real;
- mood recommendation code removed or returning no results;
- feedback route that logs rather than persists.

These are not merely polish defects. They undermine user trust and the truthfulness of the product's business operations.

### 5.2 Authorization and trust boundaries

The audit reported:
- public seed endpoints that mutate database state;
- admin routes checking authentication but not administrator role;
- legacy watch-party fallback lacking complete participant/password checks;
- conditional passwordless credentials behavior;
- reaction upload without authenticated ownership binding;
- public TMDB proxy quota exposure.

See `SECURITY_AUDIT.md`.

### 5.3 Durability and concurrency

The audit reported:
- download scheduling and timers in process memory;
- process-local deduplication;
- fail-open distributed rate limiting;
- non-atomic watch-progress updates;
- missing compound uniqueness for active stream records;
- no durable worker despite queue-named code;
- incomplete provider reconciliation for subscriptions.

See `PERFORMANCE_AUDIT.md`.

## 6. Audit limitations and confidence

The supplied transcript contains code inspection and command results, but it does not establish:

- production environment variable values;
- production database contents or indexes;
- live provider credentials and account configuration;
- actual deployed route exposure;
- real media licensing, source URLs, or entitlement policy;
- live Razorpay webhook configuration;
- production Redis behavior;
- full browser/E2E behavior;
- load-test results;
- whether later commits have already fixed any reported item.

Environment-dependent items must remain explicitly conditional until verified. Never infer that a secret is set or unset.

## 7. Required next action

Do not start a broad “fix everything” pass.

1. Run `git status` and identify the current branch/commit.
2. Re-run baseline checks.
3. Validate the P1 security issues first.
4. Update `BUG_TRACKER.md` from `UNVERIFIED` to `CONFIRMED`, `BLOCKED`, or `WONT_FIX` with evidence.
5. Follow `EXECUTION_PLAN.md` and `AI_WORKFLOW.md`.
