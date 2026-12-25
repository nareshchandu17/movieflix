# MovieFlix Canonical Bug and Remediation Tracker

> All items below originate from the 2026-11-25 supplied audit. Initial status is `UNVERIFIED`. Confirm current code before implementation. Do not treat the issue descriptions as proof that the bug still exists.

## Status definitions

`UNVERIFIED` · `CONFIRMED` · `IN_PROGRESS` · `BLOCKED` · `FIXED_UNVERIFIED` · `VERIFIED` · `WONT_FIX`

## P0 — Critical

The supplied audit did not identify a fully verified P0 issue. It identified a conditional passwordless authentication risk that could become critical if enabled in production. See SEC-006.

## P1 — High

| ID | Area | Reported issue | Known location(s) | Initial status |
|---|---|---|---|---|
| AUD-001 | Playback | All titles reportedly use one demo MP4 | `app/watch/[id]/page.tsx` | CONFIRMED |
| AUD-002 | Downloads | Synthetic repeated demo MP4 used when real asset absent | `lib/downloads/sourceResolver.ts`, `lib/downloads/config.ts` | CONFIRMED |
| AUD-003 | Seed routes | Public routes reportedly mutate/delete/recreate database data | `app/api/seed-narrative/route.ts`, `seed-moments/route.ts`, `seed-mood/route.ts`, `seed-streaks/route.ts` | VERIFIED |
| AUD-004 | Admin | Reaction moderation reportedly checks session only, not admin role | `app/api/admin/reactions/route.ts` | CONFIRMED |
| AUD-005 | Admin | Analytics reportedly exposed to any authenticated user | `app/api/admin/analytics/route.ts` | CONFIRMED |
| AUD-006 | Authentication | Passwordless test credentials path may be enabled by environment flag | `features/authentication/services/auth.ts` | BLOCKED |
| AUD-007 | Account settings | Hardcoded user and in-process settings storage | `app/api/settings/route.ts` | CONFIRMED |
| AUD-008 | Account management | Fixed mock user used for account operations | `app/api/account-mongoose/route.ts` | CONFIRMED |
| AUD-009 | Recommendations | Mood engine reportedly returns an empty list | `features/ai/services/moodEngine.ts` | CONFIRMED |
| AUD-010 | Recommendations | Mood feedback reportedly logs rather than persists | `app/api/mood-engine/feedback/route.ts` | CONFIRMED |
| AUD-011 | Payments | Legacy subscribe route reportedly creates fake pending payments | `app/api/subscribe/route.ts` | CONFIRMED |
| AUD-012 | Payments | Mock payment path may persist fake payment/activation state | `features/payments/services/razorpay.ts`, `app/api/payment/verify/route.ts` | CONFIRMED |
| AUD-013 | Payments | Cancellation reportedly does not cancel provider subscription | `app/api/payment/subscription/route.ts` | CONFIRMED |
| AUD-014 | Watch parties | Legacy room fallback reportedly lacks complete participant/password authorization | `app/api/watchparty/route.ts` | CONFIRMED |
| AUD-015 | Reactions | Upload/counters reportedly lack principal binding and deduplication | `app/api/reactions/upload/route.ts`, `app/api/reactions/[id]/like/route.ts`, `.../view/route.ts` | CONFIRMED |

## P2 — Medium

| ID | Area | Reported issue | Known location(s) | Initial status |
|---|---|---|---|---|
| AUD-016 | CSRF | Token validation reportedly checks format/equality but lacks signed session/origin binding | `lib/csrf.ts` | CONFIRMED |
| AUD-017 | Rate limiting | Distributed rate limiters reportedly fail open | `lib/rateLimit.ts`, `lib/gateway/rate-limiter.ts` | CONFIRMED |
| AUD-018 | Watch history | Concurrent progress updates may race | `history/progress/route.ts` | CONFIRMED |
| AUD-019 | Streaming | Active stream records reportedly lack compound unique index | `ActiveStream` model | CONFIRMED |
| AUD-020 | Downloads | Job scheduling/timers are process-local and not durable | `lib/downloads/engine.ts` | CONFIRMED |
| AUD-021 | AI | Gemini fallback facts may be generic or fabricated | `features/ai/services/geminiService.ts` | CONFIRMED |
| AUD-022 | AI insights | Series insight route reportedly returns fabricated fallback data | `ai-insights/series/route.ts` | CONFIRMED |
| AUD-023 | Redis | Cache writes reportedly fail silently | `lib/redis.ts` | CONFIRMED |
| AUD-024 | Billing | Upgrade calculation assumes a 30-day month | `billing/upgrade/route.ts` | CONFIRMED |
| AUD-025 | Deduplication | Global content dedupe registry may be process-local | `services/content-engine/deduplication-registry.ts` | CONFIRMED |
| AUD-026 | Architecture | Duplicate account/payment/watch-party implementations can drift | Multiple modules | CONFIRMED |
| AUD-027 | TMDB | Proxy may allow broad public quota consumption | `tmdb-proxy/route.ts` | CONFIRMED |
| AUD-028 | Chat | Local chat sync manager reportedly contains placeholder server sync | `chatPersistence.ts` | CONFIRMED |
| AUD-029 | Realtime | Pusher events reportedly not persisted/replayed after reconnect | Pusher event handlers/services | CONFIRMED |
| AUD-030 | External APIs | Inconsistent timeout/retry/circuit-breaker behavior | External provider services | CONFIRMED |
| AUD-031 | Migrations | No migration framework/coverage identified | Repository-wide | CONFIRMED |

## P3 — Low / maintenance

| ID | Area | Reported issue | Initial status |
|---|---|---|---|
| AUD-032 | Quality | 811 ESLint warnings, primarily unused imports/variables | CONFIRMED |
| AUD-033 | Documentation | README claims outdated technologies/behavior | CONFIRMED |
| AUD-034 | Configuration | Security headers duplicated across middleware and Next config | CONFIRMED |
| AUD-035 | Documentation | Comments claim absent or removed functionality | CONFIRMED |
| AUD-036 | Configuration | Stale `NEXT_PUBLIC_SOCKET_URL` documentation after Pusher migration | CONFIRMED |
| AUD-037 | Tests | Tests reportedly simulate helpers instead of importing production implementations | CONFIRMED |

## Additional findings discovered during baseline revalidation

| ID | Area | Finding | Location | Status |
|---|---|---|---|---|
| AUD-038 | Entitlements | Access-check route never authenticates and uses a fixed `temp-user-id` | `app/api/access/check/route.ts` | CONFIRMED |
| AUD-039 | Watch-party security | Private-room passwords are stored as plaintext and compared directly | `features/watch-party/models/WatchPartyRoom.ts`, `app/api/pusher/watchparty/join/route.ts` | CONFIRMED |
| AUD-040 | Upload abuse | Cloudinary signed-upload parameters are issued by an unauthenticated POST route | `app/api/upload-signature/route.ts` | CONFIRMED |
| AUD-041 | Seed fixture credentials | Public seed route stores static fixture passwords in new user records | `app/api/seed-streaks/route.ts` | CONFIRMED |

## Mock / hardcoded behavior inventory

| ID | Reported behavior | Related issue |
|---|---|---|
| MOCK-001 | Fixed `/watchparty.mp4` playback source | AUD-001 |
| MOCK-002 | Synthetic MP4 built by repeating demo asset | AUD-002 |
| MOCK-003 | Hardcoded John Doe/settings in memory | AUD-007 |
| MOCK-004 | Fixed `john.doe@example.com` account identity | AUD-008 |
| MOCK-005 | Fixed `temp-user-id` and random payment ID | AUD-011 |
| MOCK-006 | Inception suggestion and synthetic AI facts | AUD-021 |
| MOCK-007 | Mood engine always returns `[]` | AUD-009 |
| MOCK-008 | Static series insights fallback | AUD-022 |
| MOCK-009 | Console-only mood feedback | AUD-010 |
| MOCK-010 | Public seed fixtures in route handlers | AUD-003 |
| MOCK-011 | Mock payment verification/activation | AUD-012 |
| MOCK-012 | Fixed 30-day billing month | AUD-024 |
| MOCK-013 | Mock Pusher test task | Verify current Cypress configuration |
| MOCK-014 | Placeholder chat server synchronization | AUD-028 |

## 2026-11-25 baseline revalidation

- Validated commit: `2707dcb9568914a7190934e38410e21391bf33ea`
- Current branch: `main`
- Working tree: dirty only by untracked documentation/artifact paths (`docs/PLACE-IN-DOCS.md` and `docs/docs/`); no tracked source changes were made during baseline validation.
- `npm run lint`: pass, 0 errors, 811 warnings.
- `npx tsc --noEmit`: pass.
- `node --test tests/*.test.ts`: 37 pass, 1 fail due to `ERR_MODULE_NOT_FOUND` for `lib/fan-reactions/validation` in `tests/fan-reactions-validation.test.ts`.
- `npm run build`: pass, compiled successfully and generated 117 static pages.

### P1 evidence summary

- `AUD-001`: Confirmed by `app/watch/[id]/page.tsx`, which assigns every watch URL `"/watchparty.mp4"`.
- `AUD-002`: Confirmed by `lib/downloads/sourceResolver.ts` and `lib/downloads/config.ts`, which synthesize a repeated demo-MP4 file when a real source is unavailable.
- `AUD-003`: Confirmed by unauthenticated mutating GET handlers in all four seed routes.
- `AUD-004`: Confirmed; admin reaction GET/PATCH handlers authenticate a session but do not require `session.user.role === "admin"`.
- `AUD-005`: Confirmed; admin analytics checks session existence only.
- `AUD-006`: Blocked at deployment verification: source clearly registers the passwordless provider only when `DISABLE_CSRF_FOR_TESTING === "true"` and assigns `admin@example.com` admin identity, but deployed environment values were not inspected.
- `AUD-007`: Confirmed; `app/api/settings/route.ts` contains hardcoded `mockUser` identity and process-memory settings.
- `AUD-008`: Confirmed; `app/api/account-mongoose/route.ts` contains a fixed mock user and fixed user ID.
- `AUD-009`: Confirmed; `features/ai/services/moodEngine.ts` explicitly reports logic removed and returns `[]`.
- `AUD-010`: Confirmed; mood feedback is only logged and returns a success response.
- `AUD-011`: Confirmed; legacy subscribe route uses `temp-user-id` and generates a random pending transaction ID.
- `AUD-012`: Confirmed; Razorpay development fallback creates mock orders/refunds and the verification route activates mock captures.
- `AUD-013`: Confirmed; subscription cancellation only updates local `cancelAtPeriodEnd` and does not call a Razorpay cancellation API.
- `AUD-014`: Confirmed; legacy `WatchPartyRoom` fallback returns room/media metadata without legacy or Pusher participant/password checks.
- `AUD-015`: Confirmed; upload route has no session binding and like/view routes increment counters without deduplication or authentication.

### P2/P3 revalidation summary

- `AUD-016`–`AUD-019`: Confirmed from direct source evidence.
- `AUD-020`: Confirmed; download jobs use process-global maps/timers and scheduling.
- `AUD-021`: Confirmed; Gemini failure/no-key paths return static Inception suggestions and generic facts with `success: true`.
- `AUD-022`: Confirmed; series insight route returns static fallback insight objects.
- `AUD-023`: Confirmed; Redis cache/write operations catch failures and return null/disabled behavior without a durable error contract.
- `AUD-024`: Confirmed; upgrade calculation explicitly divides annual/monthly prices by `30`.
- `AUD-025`: Confirmed; content deduplication uses an in-process `Map`.
- `AUD-026`: Confirmed; separate legacy and canonical account/payment/watch-party implementations remain reachable.
- `AUD-027`: Confirmed; TMDB proxy forwards arbitrary upstream paths and uses public rate controls rather than a strict operation allowlist.
- `AUD-028`: Confirmed; chat persistence server synchronization is explicitly a placeholder.
- `AUD-029`: Confirmed as incomplete replay; chat is durable, but most Pusher room/player/reaction events are transient event delivery.
- `AUD-030`: Confirmed; provider timeout/retry/circuit-breaker behavior varies and is inconsistent.
- `AUD-031`: Confirmed; no migration framework or migration coverage was identified.
- `AUD-032`: Confirmed by the current lint result.
- `AUD-033`–`AUD-037`: Confirmed by direct source/document/test evidence.

## Issue update template

Copy this for every issue when validating it:

```markdown
### AUD-XXX — <short title>

- Status: UNVERIFIED
- Priority: P1/P2/P3
- Validated commit:
- Validator:
- Evidence:
- Reproduction:
- Root cause:
- Affected callers/data:
- Security impact:
- Planned change:
- Tests required:
- Dependencies/blockers:
- Verification result:
- Deployment/migration notes:
- Related issues:
```

## Rules for issue closure

- `FIXED_UNVERIFIED`: code changed, verification incomplete.
- `VERIFIED`: acceptance criteria and regression tests passed; evidence and commands recorded in `FIX_LOG.md`.
- `BLOCKED`: name the exact missing dependency or product decision.
- `WONT_FIX`: include risk acceptance, rationale, and approver.
- Never delete an issue because it was inconvenient or because a related file was refactored.
