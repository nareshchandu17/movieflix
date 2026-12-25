# MovieFlix Architecture and System Boundaries

**Source:** Architecture details observed/reported in the supplied 2026-11-25 audit.  
**Caution:** This is a provisional map. Confirm it against package files, imports, runtime configuration, route handlers, and deployment settings before making architectural changes.

## 1. Known high-level shape

```mermaid
flowchart TD
    Browser["Browser / React UI"] --> App["Next.js App Router"]
    App --> Auth["NextAuth JWT / session"]
    App --> Routes["Next.js API route handlers"]
    Routes --> Services["Domain services"]
    Services --> Mongo["MongoDB / Mongoose"]
    Services --> TMDB["TMDB"]
    Services --> Gemini["Google Gemini"]
    Services --> Pusher["Pusher"]
    Services --> Razorpay["Razorpay"]
    Services --> Cloudinary["Cloudinary"]
    Services --> Redis["Upstash Redis"]
    Services --> Storage["Download / media storage"]
```

## 2. Reported technology inventory

| Layer | Reported technology | Verify |
|---|---|---|
| UI | Next.js App Router, React 18, Tailwind | package versions and app structure |
| Client state/data | Zustand, SWR/TanStack Query | actual usage and ownership |
| API | Next.js route handlers | route inventory and shared middleware |
| Authentication | NextAuth JWT, Google OAuth, conditional credentials | providers, callbacks, session claims |
| Database | MongoDB/Mongoose | models, indexes, connection lifecycle |
| Realtime | Pusher private/presence channels | auth endpoint, event contracts, reconnect |
| Payments | Razorpay and mock-development paths | canonical payment flow and webhook |
| AI | Gemini and fallback behavior | provider calls, schemas, fallback policy |
| Content metadata | TMDB | proxy, caching, rate limits |
| Upload/storage | Cloudinary and local storage | production storage path and ownership |
| Cache/coordination | Upstash Redis | actual use, TTLs, failure policy |
| Deployment | Vercel-oriented build and GitHub Actions | actual target and worker constraints |

## 3. Sources of truth that must be explicit

Before refactoring, identify one authoritative source for each domain:

| Domain | Required source of truth |
|---|---|
| User identity | Authenticated server-side session mapped to persistent user record |
| Roles/permissions | Authoritative server-side user/role record or trusted claims with controlled issuance |
| Account settings | Persistent database record scoped to authenticated user |
| Subscription state | Reconciled provider state plus durable local entitlement record |
| Payment state | Verified provider order/payment/webhook records |
| Movie/series metadata | TMDB and/or explicitly maintained metadata cache |
| Playback source | Authorized, real media source provider/storage record |
| Download job state | Durable job store/queue, not process memory alone |
| Download asset | Real authorized asset and its verified metadata |
| Watch progress | Persistent per-user/content record with concurrency-safe updates |
| Watch-party membership | Persistent room and participant records with server-enforced authorization |
| Mood feedback | Persistent feedback record with validated user/content references |

If the current code has multiple competing sources, document the conflict and create a separate consolidation issue. Do not choose a source by guessing.

## 4. Domain boundaries to inspect

### Authentication and authorization
- provider registration;
- callbacks and JWT/session construction;
- session-to-user mapping;
- role lookup;
- middleware and API route guards;
- test-only auth paths.

### Content discovery
- TMDB client and proxy;
- query/path allowlists;
- caching and cache invalidation;
- fallback and rate-limit behavior;
- movie/series model mapping.

### Playback and entitlements
- watch page source resolution;
- movie versus episode resolution;
- subscription/entitlement check;
- stream-limit reservation;
- media provider and URL expiry;
- player error and unavailable states.

### Downloads
- source resolver;
- job lifecycle;
- durable scheduling;
- quota/ownership;
- file storage and integrity;
- retry/cancel/recovery.

### Payments and subscriptions
- order creation;
- signature verification;
- webhook signature and replay handling;
- entitlement activation;
- cancellation at provider;
- reconciliation and duplicate event handling.

### Realtime/watch parties/chat
- Pusher authentication;
- room membership;
- private channel authorization;
- event schema and persistence;
- reconnect/resynchronization;
- legacy route/model compatibility.

### AI features
- Gemini client;
- prompt and response validation;
- fallback semantics;
- mood scoring;
- feedback persistence;
- quota and abuse controls.

## 5. Duplicate implementation warning

The supplied audit reported overlapping implementations for accounts, subscriptions/payments, and watch parties. Before deleting or consolidating any path:

1. Search all imports and route callers.
2. Inspect frontend usage and external integrations.
3. Inspect database models and existing records.
4. Determine which path is canonical in production.
5. Add compatibility tests.
6. Plan data migration if schemas differ.
7. Remove legacy paths only after consumers are migrated.

## 6. Architecture decisions log

Add decisions here only after investigation and approval:

| Date | Decision | Context | Alternatives considered | Consequences |
|---|---|---|---|---|
| TBD | TBD | TBD | TBD | TBD |
