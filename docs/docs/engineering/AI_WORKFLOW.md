# Mandatory AI Coding Workflow

This document governs every AI coding IDE or agent working in MovieFlix. It is intentionally strict to prevent broad, expensive, poorly verified edit sessions.

## 1. Operating mode

Default to **one issue or one tightly coupled issue group per work session**.

The agent must not:
- audit and modify the entire repository in one pass;
- fix unrelated warnings while implementing a security issue;
- rewrite architecture without an approved migration plan;
- make speculative changes based only on a previous report;
- claim production readiness from a successful build;
- mark tracker items verified without test evidence;
- replace real behavior with mocks, static responses, hardcoded identities, or fake success;
- delete files or endpoints without checking imports, callers, routes, tests, and deployment dependencies.

## 2. Required context loading

At the start of a task:

1. Read this file.
2. Read `README.md`.
3. Read the exact issue entry in `BUG_TRACKER.md`.
4. Read only the relevant sections of `MASTER_AUDIT.md`, `SECURITY_AUDIT.md`, `PERFORMANCE_AUDIT.md`, `ARCHITECTURE.md`, and `REGRESSION_TESTS.md`.
5. Inspect the current Git status and branch.
6. Inspect the current implementation and its callers. Do not rely solely on the audit snapshot.

Do not reread the entire repository unless the issue genuinely crosses module boundaries. If it does, state why and name the extra boundaries being inspected.

## 3. Four mandatory gates

### Gate A — Investigation (read-only)

Before editing, produce a concise investigation note containing:

- Issue ID and current status.
- Exact files and symbols involved.
- Reproduction steps or evidence.
- Actual request/data/control flow.
- Root cause, distinguished from symptoms.
- Authentication and authorization implications.
- Data integrity and concurrency implications.
- Dependencies and affected callers.
- Existing tests and missing tests.
- Whether the baseline finding is still valid.

**No file edits during this gate.**

If the issue cannot be reproduced or the audit evidence no longer applies, do not force the old fix. Update the tracker with the new evidence and stop or propose a revised issue.

### Gate B — Implementation plan (approval before edits)

Write a bounded plan:

1. Exact files expected to change.
2. Exact behavior to change.
3. Behavior that must remain unchanged.
4. Data/model/API compatibility implications.
5. Security controls required.
6. Tests to add or update.
7. Rollback or migration concerns.
8. Risks and unresolved product decisions.

Keep scope limited to the issue. If new unrelated issues are discovered, record them separately; do not silently expand scope.

### Gate C — Implementation

Implementation rules:

- Fix the root cause, not merely the visible symptom.
- Follow existing project conventions unless they are themselves the verified cause.
- Validate untrusted input at the server boundary.
- Derive identity from the authenticated server session/token, never from client-supplied user IDs.
- Enforce ownership and role checks on every protected server operation.
- Use database constraints/atomic operations for invariants that must survive concurrent requests.
- Treat external providers and Redis/database/network calls as fallible.
- Set bounded timeouts and handle failures explicitly.
- Never report a payment, upload, download, AI result, or persistence operation as successful before the authoritative operation succeeds.
- Avoid logging secrets, tokens, payment details, or unnecessary personal data.
- Do not add dependencies without explaining why an existing capability is insufficient.
- Do not alter environment files or secrets. Document required variable names only.
- Do not change public API contracts without checking all consumers and documenting compatibility.

### Gate D — Verification (independent of implementation)

Run the narrowest relevant tests first, then broader checks where appropriate:

- targeted unit tests;
- route/service integration tests;
- authorization tests;
- concurrency/idempotency tests where relevant;
- lint;
- typecheck;
- production build;
- end-to-end tests for critical user flows when the local environment supports them.

For every command, report whether it passed, failed, was blocked, or was not run. Include useful failure output. Never claim a test ran if it did not.

A build passing does not establish:
- correct authorization;
- correct payment provider state;
- correct media source;
- durable background processing;
- correct data ownership;
- production environment safety;
- end-to-end user workflow correctness.

## 4. Required completion report

At the end of each issue session, report:

```text
Issue:
Previous status:
Current status:

Root cause confirmed:
Files changed:
Behavior changed:
Behavior deliberately not changed:

Tests added/updated:
Commands executed:
Results:
Tests not run and why:

Security implications:
Data migration / deployment requirements:
Remaining risks:
Suggested next issue:
```

Update `FIX_LOG.md` and `BUG_TRACKER.md` only with evidence-backed information.

## 5. Git and change safety

Before editing:

```bash
git status --short
git branch --show-current
git diff --stat
```

If the working tree has user changes, do not overwrite, reset, stash, or discard them without explicit permission.

Use a focused branch for a meaningful remediation batch, for example:

```bash
git switch -c fix/admin-authorization
```

Before implementation, create a checkpoint if the user agrees and the working tree is ready:

```bash
git add <intended-files>
git commit -m "chore: checkpoint before <issue-id>"
```

After implementation, inspect:

```bash
git diff --check
git diff --stat
git diff
```

Never run destructive Git commands such as `reset --hard`, `clean -fd`, or force-push as an automatic recovery strategy.

## 6. Scope and token-efficiency rules

- Work from issue IDs and the relevant document sections.
- Use search to locate callers and references; open only relevant files and necessary surrounding context.
- Do not repeatedly regenerate a full audit.
- Maintain a short handoff in the issue tracker or fix log.
- Ask one focused question only when a product decision or external dependency prevents safe progress.
- If the issue is too large, split it into independently testable sub-issues before coding.
- Prefer one complete, verified vertical slice over many partially implemented files.

## 7. Handling mocks, fallbacks, and unavailable providers

Every fallback must be classified:

- **Safe resilience fallback:** preserves truthful semantics and clearly reports degraded behavior.
- **Test-only fixture:** isolated from production and explicitly enabled in tests.
- **Unsafe fake fallback:** fabricates business success, content, payment, identity, or persistence.

Unsafe fake fallbacks must not be retained as production behavior.

When a provider is unavailable:
- return a truthful, typed error or degraded state;
- do not fabricate a result;
- do not activate entitlements or report persistence;
- log a correlation ID and safe diagnostic metadata;
- provide retry behavior only when it is safe and bounded.

## 8. Definition of done

An issue is `VERIFIED` only when:

1. The root cause was confirmed in the current code.
2. The approved scope was implemented.
3. The relevant regression test fails before the fix or otherwise demonstrates the expected behavior.
4. The relevant test passes after the fix.
5. Security and ownership boundaries are tested where applicable.
6. No known critical regression is introduced.
7. Required lint/typecheck/build checks pass, or exceptions are explicitly documented.
8. Documentation and tracker entries reflect the actual result.
9. Deployment steps, migrations, and environment requirements are documented.
