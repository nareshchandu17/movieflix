# MovieFlix Remediation Execution Plan

This roadmap orders work by risk and dependency. It is not a promise that every item can be completed in a fixed number of days. Each issue must pass the workflow gates in `AI_WORKFLOW.md`.

## Phase 0 — Re-establish the current baseline

**Goal:** Avoid fixing stale findings or overwriting existing work.

Tasks:
- Record current branch, commit, and clean/dirty working tree.
- Re-run lint, typecheck, tests, and production build.
- Validate each P1 security finding.
- Check current deployment target and environment-mode safeguards.
- Update issue statuses with evidence.

Exit criteria:
- Current baseline is documented.
- Every P1 issue is `CONFIRMED`, `BLOCKED`, or `WONT_FIX`.
- No issue is marked fixed based only on the historical audit.

## Phase 1 — Close security boundaries

Suggested order:
1. AUD-003: seed/mutation endpoints.
2. AUD-004 and AUD-005: admin authorization.
3. AUD-006: test-only/passwordless authentication.
4. AUD-014: watch-party access control.
5. AUD-015: reaction ownership and deduplicated counters.
6. AUD-027: TMDB proxy allowlisting and quota controls.
7. AUD-016 and AUD-017: CSRF and rate-limiter failure policy.

Exit criteria:
- Authorization matrix tests pass.
- Anonymous destructive access is denied.
- Non-admin users cannot access admin operations.
- Private room data is protected.
- Test authentication cannot grant production identity/privileges.
- Rate-limit and CSRF behavior is explicit and tested.

## Phase 2 — Restore truthful core product behavior

Suggested order:
1. AUD-001: playback source resolution.
2. AUD-002: real download source and integrity.
3. AUD-007 and AUD-008: persistent user-scoped account/settings behavior.
4. AUD-011, AUD-012, AUD-013: canonical payment/subscription lifecycle.
5. AUD-009 and AUD-010: mood recommendations and feedback persistence.
6. AUD-021 and AUD-022: remove fabricated AI fallbacks.

Exit criteria:
- Every success response corresponds to a real completed operation.
- Missing media/provider configuration produces an honest unavailable/degraded state.
- User data is scoped to authenticated identity.
- Payment entitlements follow verified provider events.
- AI output is validated and not presented as verified fact when it is not.

**Product blockers:** Playback and downloads require an approved real media source, rights/authorization model, and storage/provider decision. Do not invent or scrape unauthorized media sources.

## Phase 3 — Durability, concurrency, and provider reliability

Suggested order:
1. AUD-020: durable download/background job design.
2. AUD-018: atomic watch progress.
3. AUD-019: active-stream uniqueness/reservation.
4. AUD-023: Redis failure observability.
5. AUD-025: distributed deduplication.
6. AUD-029: realtime reconnect/replay strategy.
7. AUD-030: external provider timeout/retry policy.
8. AUD-026 and AUD-031: consolidate duplicate models and add migration discipline.

Exit criteria:
- Job state survives worker/process restart.
- Concurrent requests preserve domain invariants.
- Duplicate events are idempotent.
- Provider outages produce controlled behavior.
- Domain source-of-truth decisions are documented.

## Phase 4 — Quality, documentation, and product polish

Tasks:
- Fix the failing Node test import with a project-consistent module strategy.
- Reduce lint warnings in focused batches without unrelated churn.
- Replace tests that only test copied mock logic with tests of production modules.
- Add critical E2E flows.
- Remove stale README/config/comments.
- Add metrics, logs, dashboards, and alerts.
- Improve UX only after core behavior is reliable.

Exit criteria:
- Critical user journeys have E2E coverage.
- Documentation matches the deployed architecture.
- No unexplained lint/type/build failures remain.
- Operational signals exist for critical dependencies.

## Release gate

A release candidate must have:
- no open confirmed P0/P1 security issue;
- playback/payment/account/download behavior verified against real providers or explicitly disabled with honest UX;
- tested authorization and ownership boundaries;
- tested webhook idempotency and reconciliation;
- durable handling for any long-running work;
- passing relevant unit/integration/E2E tests;
- current environment configuration reviewed;
- rollback and migration steps documented.

A successful `npm run build` alone is not a release gate.
