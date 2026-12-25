# MovieFlix Engineering Control Center

> **Purpose:** This folder is the shared engineering source of truth for AI coding IDEs and human contributors working on MovieFlix.
>
> **Baseline source:** Repository audit supplied on **2026-11-25**. The audit is a snapshot, not proof that every finding still exists. Revalidate each finding against the current working tree before changing code.

## Read this first

1. Read [`AI_WORKFLOW.md`](./AI_WORKFLOW.md) before doing any repository work.
2. Read [`ARCHITECTURE.md`](./ARCHITECTURE.md) to understand the current known system boundaries.
3. Read [`MASTER_AUDIT.md`](./MASTER_AUDIT.md) for the audit baseline and feature status.
4. Select a single issue from [`BUG_TRACKER.md`](./BUG_TRACKER.md).
5. Read the relevant security, performance, and regression documents before implementing.
6. Follow the implementation and verification gates in `AI_WORKFLOW.md`.
7. Record evidence in [`FIX_LOG.md`](./FIX_LOG.md), update the tracker, and add regression coverage.

## Documents

| File | Responsibility |
|---|---|
| `AI_WORKFLOW.md` | Mandatory rules and repeatable workflow for coding agents |
| `MASTER_AUDIT.md` | Executive baseline, architecture summary, feature inventory, audit limitations |
| `BUG_TRACKER.md` | Canonical issue register with priorities, dependencies, and status |
| `SECURITY_AUDIT.md` | Security findings, trust boundaries, authorization requirements |
| `PERFORMANCE_AUDIT.md` | Reliability, scalability, caching, concurrency, and performance risks |
| `ARCHITECTURE.md` | Known architecture, system boundaries, data flow, unknowns to verify |
| `EXECUTION_PLAN.md` | Phased remediation order and exit criteria |
| `REGRESSION_TESTS.md` | Required test scenarios and acceptance criteria |
| `FIX_LOG.md` | Evidence-backed record of changes and verification |

## Status vocabulary

Use only these statuses in the tracker:

- `UNVERIFIED`: Reported by the baseline audit but not yet checked in the current working tree.
- `CONFIRMED`: Reproduced or verified in the current working tree.
- `IN_PROGRESS`: An approved implementation is underway.
- `BLOCKED`: Cannot safely proceed because a dependency, product decision, credential, or infrastructure is missing.
- `FIXED_UNVERIFIED`: Code changed, but required verification has not passed.
- `VERIFIED`: Fix and required regression checks passed with evidence.
- `WONT_FIX`: Explicitly accepted with documented rationale and owner approval.

Do not mark an issue `VERIFIED` because code was edited, the agent says it is done, or the build passes alone.

## Important baseline validation facts

The supplied audit reported:

- `npm run lint`: completed with 0 errors and 811 warnings.
- `npx tsc --noEmit`: passed.
- Node tests: 37 passed, 1 failed because `fan-reactions-validation.test.ts` could not import `lib/fan-reactions/validation` using the extensionless Node test module path.
- `npm run build`: compiled and generated 117 static pages.
- Cypress end-to-end suite: not run.
- A delegated subagent attempt failed because the requested model backend was unsupported. This is a tooling failure, not a code finding.

These are historical results from the supplied audit. Re-run commands on the current branch before relying on them.

## Non-negotiable engineering principles

- Production behavior must be real, persistent, authenticated, authorized, observable, and testable.
- Never silently replace unavailable functionality with fabricated success, fake data, synthetic media, or a permissive fallback.
- Never weaken authorization, validation, rate limits, payment verification, or entitlement checks to make a test pass.
- Do not assume a route is safe because it is obscure or named `seed`, `internal`, `admin`, or `test`.
- Preserve working behavior. Make the smallest safe change that fixes the verified root cause.
- Do not invent product requirements, provider credentials, media rights, streaming sources, or deployment configuration.
- If a required product decision or real provider is absent, document the blocker and fail safely.
