# MovieFlix Regression and Acceptance Test Plan

This document defines minimum behavior that must be verified as issues are fixed. Adapt exact test tools to the repository's current setup; do not assume a framework is installed without checking.

## 1. Test layers

- **Unit:** pure validation, authorization policy, source resolution, billing calculations.
- **Integration:** route handlers with database/provider boundaries controlled by test fixtures.
- **Concurrency:** simultaneous requests against the actual persistence semantics.
- **End-to-end:** browser journeys across authentication, playback, account, payment, watch party, and downloads.
- **Deployment/configuration:** production mode must not expose test-only behavior.

Tests should exercise production functions and route handlers. Avoid tests that only validate a duplicate mock implementation.

## 2. Security acceptance tests

| ID | Scenario | Expected result |
|---|---|---|
| SEC-T01 | Anonymous request to each seed route | Denied/not exposed; no database mutation |
| SEC-T02 | Authenticated non-admin requests admin analytics | Denied |
| SEC-T03 | Authenticated non-admin requests reaction moderation GET | Denied |
| SEC-T04 | Authenticated non-admin attempts reaction moderation mutation | Denied; no state change |
| SEC-T05 | Admin requests authorized admin operation | Allowed according to policy |
| SEC-T06 | Missing/invalid role record | Denied by default |
| SEC-T07 | Production-mode authentication with test provider flag | Test provider unavailable; no passwordless bypass |
| SEC-T08 | Arbitrary email attempts to obtain admin identity | Denied |
| SEC-T09 | Non-member requests private watch-party details | Denied; no private metadata leak |
| SEC-T10 | Member joins password-protected room without valid proof | Denied |
| SEC-T11 | Reaction upload without session | Denied |
| SEC-T12 | User attempts to modify another user's reaction | Denied |
| SEC-T13 | Repeated like/view requests | Counter follows documented deduplication policy |
| SEC-T14 | TMDB proxy receives disallowed path/method/parameters | Rejected |
| SEC-T15 | Redis unavailable during high-risk rate-limited action | Explicit safe failure/degraded response; no silent bypass |
| SEC-T16 | Invalid/expired/wrong-session CSRF token | State-changing request rejected |

## 3. Playback and download tests

| ID | Scenario | Expected result |
|---|---|---|
| MED-T01 | Two different movie IDs resolve | Distinct authorized sources or explicit unavailable result |
| MED-T02 | Different episodes resolve | Correct episode-specific source |
| MED-T03 | Missing source for a title | Honest unavailable state; no demo asset substitution |
| MED-T04 | User lacks required entitlement | Playback denied or upgrade state shown |
| MED-T05 | Expired media URL | Refresh/re-resolve safely or show controlled failure |
| MED-T06 | Download requested without a real source | `SOURCE_UNAVAILABLE` or equivalent; no synthetic media |
| MED-T07 | Download completes | File metadata matches real source; integrity validation passes |
| MED-T08 | Download worker restarts mid-job | Job recovers or reaches explicit terminal state |
| MED-T09 | Duplicate download request | Idempotent behavior according to product policy |
| MED-T10 | User requests another user's private download | Denied |

## 4. Account and data ownership tests

| ID | Scenario | Expected result |
|---|---|---|
| ACC-T01 | User reads own settings | Own persisted settings returned |
| ACC-T02 | User updates own settings | Change persists after process restart |
| ACC-T03 | User supplies another user ID | Ignored or rejected; identity comes from session |
| ACC-T04 | User reads another account | Denied |
| ACC-T05 | Missing user database record | Controlled onboarding/not-found behavior; no fixed mock identity |
| ACC-T06 | Concurrent settings updates | Defined conflict behavior; no silent corruption |

## 5. Payment and subscription tests

| ID | Scenario | Expected result |
|---|---|---|
| PAY-T01 | Create order for authenticated user | Real provider order associated with correct user |
| PAY-T02 | Invalid payment signature | Rejected; no entitlement activation |
| PAY-T03 | Valid verified payment | Correct entitlement state recorded |
| PAY-T04 | Duplicate webhook event | Idempotent; no duplicate entitlement/transaction |
| PAY-T05 | Webhook arrives before client callback | Server reconciliation reaches correct state |
| PAY-T06 | Client claims payment success without provider proof | No entitlement activation |
| PAY-T07 | Subscription cancellation requested | Provider cancellation initiated and result reconciled |
| PAY-T08 | Provider cancellation fails | Local state does not falsely claim provider cancellation completed |
| PAY-T09 | Mock payment mode in production | Impossible or safely blocked |
| PAY-T10 | Provider timeout during order creation | No fabricated success; safe retry/idempotency behavior |

## 6. Mood and AI tests

| ID | Scenario | Expected result |
|---|---|---|
| AI-T01 | Valid mood request | Recommendations generated from real supported data |
| AI-T02 | No matching results | Honest empty state, not fake recommendations |
| AI-T03 | Mood feedback submitted | Persisted against authenticated user/content |
| AI-T04 | Feedback references invalid content | Rejected |
| AI-T05 | Gemini unavailable | Explicit degraded state; no fabricated factual claims |
| AI-T06 | AI response violates expected schema | Validation failure handled safely |
| AI-T07 | Static fallback content exists | Clearly identified as test fixture or removed from production behavior |

## 7. Concurrency and reliability tests

| ID | Scenario | Expected result |
|---|---|---|
| REL-T01 | Concurrent watch-progress updates | Defined monotonic/conflict invariant preserved |
| REL-T02 | Concurrent stream reservations at limit | Limit is never exceeded |
| REL-T03 | Duplicate job enqueue | Idempotent job identity |
| REL-T04 | Worker crashes during job | Job lease/recovery policy works |
| REL-T05 | Redis cache write fails | Failure is observable; response semantics remain correct |
| REL-T06 | MongoDB unavailable | Controlled error; no false success |
| REL-T07 | TMDB rate limit | Bounded retry/cache/degraded behavior |
| REL-T08 | Pusher disconnect/reconnect | Client resynchronizes authoritative state |
| REL-T09 | Duplicate provider webhook | No duplicate side effects |
| REL-T10 | Multiple application instances process same work | Distributed idempotency/locking prevents duplicate effects |

## 8. Critical end-to-end journeys

At minimum, automate:

1. Google sign-in → authenticated home → sign-out.
2. Non-admin user attempts admin page/API → denied.
3. Admin opens analytics and moderates a reaction → authorized.
4. User opens movie details → playback source/entitlement decision → player state.
5. User opens series → selects season/episode → correct source/unavailable state.
6. User updates account settings → refresh/relogin → settings persist.
7. User starts checkout → provider confirmation/webhook → entitlement updates.
8. User cancels subscription → provider and local state reconcile.
9. User creates/joins private watch party → unauthorized user cannot inspect room.
10. User uploads reaction → owner can manage it; other users cannot.
11. User requests download → durable job → completion/failure state survives refresh.
12. User submits mood feedback → stored record can be retrieved under ownership policy.

## 9. Baseline test failure to revisit

The supplied audit reported one Node test failure:

`fan-reactions-validation.test.ts` could not import `lib/fan-reactions/validation` using an extensionless Node test module path.

Reproduce on the current branch. Fix the module-resolution strategy consistently with the repository's TypeScript/runtime configuration. Do not patch only the test with an arbitrary path if production/test module conventions remain inconsistent.

## 10. Test evidence format

For each issue, record:
- test name and file;
- command executed;
- environment (test/local/preview);
- setup and fixture;
- expected result;
- actual result;
- pass/fail;
- relevant output or CI link.

Never report an E2E test as passing if only a unit test or build was run.
