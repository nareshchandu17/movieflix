# MovieFlix Security Audit and Remediation Requirements

**Baseline:** Supplied audit dated 2026-11-25.  
**Important:** Findings are historical and initially `UNVERIFIED`. Revalidate current code and deployment configuration.

## 1. Security priorities

The supplied audit reported these principal risks:

1. Public database mutation through seed routes.
2. Missing server-side administrator role checks.
3. Conditional passwordless credentials login and possible admin identity assignment.
4. Watch-party room authorization gaps.
5. Reaction upload and counter operations without proper principal binding.
6. Public proxy quota exposure.
7. Weak CSRF token binding.
8. Fail-open rate limiting.

Do not begin broad feature work while confirmed critical authorization and destructive mutation issues remain open.

## 2. Findings and required controls

### SEC-001 — Public seed/mutation endpoints

**Reported routes**
- `app/api/seed-narrative/route.ts`
- `app/api/seed-moments/route.ts`
- `app/api/seed-mood/route.ts`
- `app/api/seed-streaks/route.ts`

**Reported risk:** Unauthenticated callers may create, delete, or rewrite database records.

**Required investigation**
- Inspect every HTTP method and exported handler.
- Trace all database writes/deletes and indirect service calls.
- Search for all callers, scripts, CI jobs, and deployment dependencies.
- Determine whether these routes are deployed and reachable.

**Required remediation**
- Prefer removing production-facing seed routes and moving fixtures into controlled scripts or test setup.
- If an operational seed action is genuinely required, use a separate protected administrative mechanism with explicit environment gating, authorization, audit logging, and idempotency.
- Do not rely on obscurity, route naming, or GET semantics as protection.

**Acceptance**
- Anonymous production requests cannot mutate data.
- Ordinary authenticated users cannot invoke the operation.
- Tests cover every method and route variant.
- Production build/deployment cannot accidentally expose a test-only bypass.

**Current AUD-003 status (2026-11-25): VERIFIED**

The four route handlers were removed rather than replaced with a protected route. Repository-wide caller/search checks found no frontend, test, CI, package-script, or other code dependency on these endpoints. The existing mood-profile script remains outside the HTTP route surface.

Verification evidence:
- `tests/seed-route-exposure.test.ts` confirms all four route files remain absent.
- A production build lists none of the seed routes.
- Local `next start` verification returned `404` for anonymous `GET` requests and `403` for mutating methods.
- No live database or production endpoint was contacted.

### SEC-002 — Admin reaction moderation authorization

**Reported location:** `app/api/admin/reactions/route.ts`

**Reported risk:** Session existence is treated as sufficient authority.

**Required remediation**
- Resolve the authenticated principal on the server.
- Load role/permissions from an authoritative server-side source.
- Deny by default when role lookup fails or is ambiguous.
- Apply authorization to every read and write handler.
- Do not trust role values supplied by the browser or mutable client session fields unless cryptographically and authoritatively established.

**Acceptance**
- Anonymous: denied.
- Authenticated non-admin: denied.
- Authorized admin: permitted.
- Missing/invalid role record: denied.
- GET and mutation handlers tested independently.

### SEC-003 — Admin analytics authorization

**Reported location:** `app/api/admin/analytics/route.ts`

Apply the same server-side role policy as SEC-002. Protect all aggregate data and metadata, not just the page UI.

### SEC-004 — Passwordless test credentials provider

**Reported location:** `features/authentication/services/auth.ts`  
**Reported flag:** `DISABLE_CSRF_FOR_TESTING=true`

**Reported risk:** A test-only provider may accept arbitrary email and assign an administrator identity.

**Required investigation**
- Trace provider registration and `authorize` behavior.
- Check build-time and runtime environment gating.
- Inspect CI, preview, staging, and production environment configuration without exposing secret values.
- Determine whether the flag can be enabled accidentally.
- Verify whether any test account or admin identity is hardcoded.

**Required remediation**
- Remove the bypass from production-capable builds where feasible.
- Ensure test authentication is isolated to test execution and cannot be enabled by a single accidental production variable.
- Never derive administrator privileges from a caller-controlled email string.
- Fail deployment/startup safely if an unsafe test mode is enabled in production.

**Acceptance**
- Production cannot authenticate through the test-only provider.
- No arbitrary email can obtain an admin role.
- Tests prove production-mode provider exclusion and admin assignment rules.

**Severity note:** The supplied audit rated this P1 pending deployment verification. Escalate if the bypass is reachable in production.

### SEC-005 — Watch-party participant and private-room authorization

**Reported location:** `app/api/watchparty/route.ts`

**Required investigation**
- Trace legacy and current room models.
- Identify room discovery, join, read, update, and participant operations.
- Verify password checks and membership checks on every access path.
- Check whether a room code alone grants access.
- Inspect host/moderator permissions and removed-member behavior.

**Required remediation**
- Require authenticated membership for private room data.
- Validate room password through a secure join flow, not on every client-trusted request.
- Enforce participant/host permissions server-side for each operation.
- Avoid leaking participant lists, media metadata, or private room state to unauthorized users.

### SEC-006 — Reaction upload, like, and view principal binding

**Reported locations**
- `app/api/reactions/upload/route.ts`
- `app/api/reactions/[id]/like/route.ts`
- `app/api/reactions/[id]/view/route.ts`

**Required remediation**
- Require authentication for protected upload and mutation operations.
- Derive owner ID from the authenticated session.
- Validate upload type, size, and content constraints.
- Use ownership checks for update/delete.
- Deduplicate likes/views using a suitable unique key or atomic operation.
- Apply abuse controls and rate limits.
- Do not trust a client-supplied `userId` or counter increment.

### SEC-007 — CSRF protection

**Reported location:** `lib/csrf.ts`

The audit reported format/equality checks without robust signed session binding.

**Required investigation**
- Identify which routes use cookie-based authentication and which state-changing methods are exposed.
- Trace token creation, storage, validation, rotation, and expiry.
- Review origin/host checks and SameSite cookie configuration.
- Confirm whether framework/provider protections already apply; avoid duplicate or contradictory mechanisms.

**Required remediation**
- Use a well-understood synchronizer-token or signed double-submit approach appropriate to the app's session architecture.
- Bind validation to the relevant session/context.
- Validate origin where appropriate.
- Protect state-changing operations.
- Do not treat a syntactically valid token as proof of authenticity.

### SEC-008 — Rate limiting must not silently fail open

**Reported locations:** `lib/rateLimit.ts`, `lib/gateway/rate-limiter.ts`

**Required investigation**
- Identify routes protected by each limiter.
- Determine behavior on Redis timeout, missing configuration, malformed responses, and provider errors.
- Distinguish low-risk read endpoints from login, payment, upload, admin, and mutation endpoints.

**Required remediation**
- Define explicit fail-open/fail-closed policy per endpoint risk.
- For high-risk operations, do not silently bypass abuse controls when the limiter is unavailable.
- Return a controlled service-unavailable response when safe enforcement cannot be guaranteed.
- Emit structured, non-sensitive observability signals.

### SEC-009 — Public TMDB proxy quota exposure

**Reported location:** `tmdb-proxy/route.ts`

**Required investigation**
- Check path allowlisting, HTTP method allowlisting, query parameter validation, caching, and rate limiting.
- Verify that callers cannot access arbitrary upstream paths or amplify provider usage.
- Confirm server API keys are never exposed to clients.

**Required remediation**
- Allowlist supported upstream operations and parameters.
- Apply appropriate caching and abuse limits.
- Avoid becoming an unrestricted proxy.
- Keep provider secrets server-side.

## 3. Cross-cutting security requirements

Every API route must be assessed for:

- Authentication: who is calling?
- Authorization: may this principal perform this operation on this resource?
- Ownership: does the resource belong to this principal or an authorized tenant?
- Input validation: are path, query, body, and uploaded data validated?
- Output minimization: is sensitive data excluded?
- Abuse controls: are rate limits and quotas appropriate?
- Concurrency: can repeated or simultaneous requests violate invariants?
- Auditability: can sensitive administrative actions be traced safely?
- Failure behavior: does a dependency failure accidentally grant access?

## 4. Authorization test matrix

| Principal | Public read | Own resource | Other user's resource | Admin read | Admin mutation |
|---|---:|---:|---:|---:|---:|
| Anonymous | Per endpoint policy | Deny | Deny | Deny | Deny |
| Authenticated user | Per endpoint policy | Allow if policy permits | Deny | Deny | Deny |
| Admin | Per endpoint policy | Per policy | Per policy | Allow | Allow if explicitly permitted |
| Missing/invalid role | Per endpoint policy | Per policy | Deny | Deny | Deny |

The exact policy must be specified per endpoint. Do not infer that all authenticated users may access all records.

## 5. Security release gate

Do not declare a production release ready while any of the following are true:

- public destructive mutation endpoints remain reachable;
- admin operations lack server-side role enforcement;
- private room data can be read without membership/authorization;
- test-only authentication can grant production identities or privileges;
- payment verification can be bypassed;
- uploads/mutations lack ownership checks;
- high-risk rate limits silently disappear on infrastructure failure;
- secrets are exposed in client bundles or logs.

Record accepted residual risks explicitly. A passing build is not a security review.
