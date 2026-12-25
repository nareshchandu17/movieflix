# MovieFlix Performance, Reliability, and Scalability Audit

**Baseline:** Supplied audit dated 2026-11-25.  
**Status:** Reported findings are historical and initially `UNVERIFIED`.

This document covers more than page speed. It includes durability, concurrency, provider resilience, and correctness under multiple application instances.

## 1. Reported risks

| ID | Risk | Reported location | Why it matters |
|---|---|---|---|
| PERF-001 | Download jobs/timers are process-local | `lib/downloads/engine.ts` | Serverless restarts or instance changes can lose job state |
| PERF-002 | Global dedupe registry may be process-local | Content engine registry | Multiple instances may process the same work |
| PERF-003 | Rate limiters fail open | `lib/rateLimit.ts`, `lib/gateway/rate-limiter.ts` | Abuse controls may disappear during Redis failure |
| PERF-004 | Watch progress update is not atomic | `history/progress/route.ts` | Concurrent requests can overwrite newer progress |
| PERF-005 | Active stream record lacks compound uniqueness | `ActiveStream` model | Concurrent reservations can exceed limits or create duplicates |
| PERF-006 | Redis cache writes fail silently | `lib/redis.ts` | Stale/missing cache behavior becomes invisible |
| PERF-007 | External APIs have inconsistent resilience | TMDB/Gemini/Razorpay/Pusher/Cloudinary services | Slow or failing providers can cascade into user-facing failures |
| PERF-008 | Pusher events may not replay after reconnect | Realtime services | Users can miss state changes during disconnection |
| PERF-009 | No durable worker identified | Download/background processing | Long-running work is tied to request/instance lifecycle |
| PERF-010 | Duplicate domain implementations | Account/payment/watch-party modules | Different code paths may disagree about state |

## 2. Background jobs and downloads

### Required design properties

A durable job system should provide:

- persisted job state;
- a durable queue or database-backed scheduling mechanism;
- idempotent job handlers;
- bounded retries with backoff;
- dead-letter or terminal-failure handling;
- lease/lock expiry and recovery for abandoned jobs;
- progress that can be queried after worker restart;
- concurrency and per-user quota enforcement;
- cancellation semantics;
- observability for queue depth, age, retries, failures, and processing duration.

Do not select Redis/BullMQ or another queue merely because it is familiar. First confirm the deployment platform, worker availability, operational budget, and whether a persistent worker can run. Vercel request handlers should not be assumed to be durable background workers.

### Download correctness

A download must only be reported as successful when:
- a real authorized source exists;
- source identity matches the requested content;
- transfer completed;
- file size and/or checksum validation succeeds where available;
- metadata describes the actual file;
- ownership and quota are enforced.

If no real asset exists, return a clear unavailable state. Do not synthesize a media file from a demo asset.

## 3. Concurrency and data invariants

### Watch progress

The invariant must be defined first. For example, if the product intends to preserve the furthest watched position, a stale request must not reduce progress. Implement this using an atomic database operation or another concurrency-safe strategy rather than a read-then-write race.

Tests must issue concurrent requests with different positions and verify the invariant.

### Active streams

If a user is allowed a limited number of simultaneous streams:
- define the unique identity of a stream reservation;
- use database constraints or atomic reservation logic;
- account for expired/stale heartbeats;
- prevent two concurrent requests from both observing an available slot and exceeding the limit;
- test races across separate application instances where possible.

A pre-read followed by an insert is not sufficient to guarantee a concurrency invariant.

### Idempotency

Payment webhooks, download creation, likes/views, and other retryable operations must tolerate duplicate delivery. Use provider event IDs or domain-specific idempotency keys with durable storage and appropriate uniqueness constraints.

## 4. Redis behavior

Redis must have an explicit responsibility per feature:
- cache;
- rate-limit coordination;
- queue/job coordination;
- ephemeral presence;
- distributed locks, if genuinely needed.

For each responsibility, document:
- key format and TTL;
- data durability expectations;
- behavior on timeout/unavailability;
- whether fallback is safe;
- metrics/logging;
- recovery and cleanup behavior.

Do not use Redis as the sole durable source of truth for user, payment, entitlement, or completed download records unless the architecture explicitly provides the required persistence guarantees.

Silent cache write failures should be observable. A cache miss may be safe; a rate-limit or lock failure may not be.

## 5. External provider resilience

For TMDB, Gemini, Razorpay, Pusher, and Cloudinary, inspect:

- connection and request timeouts;
- retry policy and retryable status codes;
- exponential backoff and jitter;
- request idempotency;
- response schema validation;
- rate-limit handling;
- circuit breaking or load shedding where justified;
- fallback semantics;
- structured telemetry;
- secret handling.

Never retry non-idempotent payment or mutation operations blindly. Use provider idempotency and reconciliation.

## 6. Observability requirements

At minimum, define metrics or structured events for:

- API latency and error rate by route;
- external provider latency/errors/rate limits;
- Redis latency/errors;
- MongoDB query latency and pool pressure;
- queue depth, oldest job age, retries, and dead-letter count;
- download completion/failure and transfer integrity;
- payment order, capture, webhook, and reconciliation outcomes;
- authentication/authorization denials;
- stream reservation conflicts;
- cache hit/miss and write failures.

Logs must not contain passwords, raw tokens, full payment credentials, or unnecessary personal data.

## 7. Performance verification

Do not optimize based on intuition alone. Capture:
- baseline measurement;
- workload and environment;
- p50/p95/p99 latency where applicable;
- throughput;
- error rate;
- resource consumption;
- correctness under load.

Performance improvements must not weaken security, durability, or correctness.
