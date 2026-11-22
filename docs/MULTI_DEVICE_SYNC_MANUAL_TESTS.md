# Multi-Device Sync — Manual Verification Steps

## Why manual steps are needed

The Cypress E2E setup (`cypress/e2e/smoke_test.cy.ts`) uses a single browser context and cannot verify real-time propagation between two independent browser sessions. Cross-browser synchronization requires two separate, authenticated sessions. This document records the exact steps to verify the behavior that automated tests cannot cover.

---

## Prerequisites

- A running local server: `npm run dev` (port 3000)
- Pusher credentials set in `.env.local` (confirmed: `PUSHER_APP_ID=2157834`, cluster `ap2`)
- Two browsers, or one browser + one private/incognito window
- One registered MovieFlix account with at least one profile selected
- MongoDB accessible (Atlas cluster configured in `MONGODB_URI`)

---

## Test 1 — Real-Time Progress Sync Between Two Devices

**Objective:** Verify that when Device A saves watch progress, Device B receives it without a page refresh.

**Steps:**

1. Open Browser A and sign in as User X.
2. Select a profile (e.g., "Main Profile").
3. Navigate to any movie/series detail page.
4. Open Browser B (incognito or a different browser) and sign in as the same User X.
5. Select the same profile.
6. In Browser A, open the browser DevTools console.
7. Run the following snippet to simulate saving progress:
   ```js
   fetch('/api/history/progress', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({
       contentId: 'test-content-1',
       progress: 600,
       duration: 3600,
       contentType: 'movie',
       deviceId: document.cookie.match(/mf_device_id=([^;]+)/)?.[1] || 'device-a',
       device: 'web',
       quality: 'auto',
     })
   }).then(r => r.json()).then(console.log)
   ```
8. In Browser B's DevTools console, check for a Pusher event:
   ```js
   // If the SyncIndicator is mounted and shows a channel subscription,
   // you should see a console log or the sync indicator briefly show "Syncing..."
   ```
9. In Browser B, run:
   ```js
   fetch('/api/history/progress?contentId=test-content-1').then(r => r.json()).then(console.log)
   ```

**Expected result:**
- Browser B's `/api/history/progress` returns `progress: 600` within ~1 second of Browser A's save (Pusher delivery).
- The SyncIndicator in Browser B briefly shows "Syncing..." then returns to "Synced".

**If Pusher is unavailable:**
- Browser B's progress will only update after the 30-second polling interval fires.
- The SyncIndicator will show "Polling sync (no real-time)" — not "Synced".

---

## Test 2 — Device Revocation

**Objective:** Verify that a revoked device can no longer save or retrieve sync data.

**Steps:**

1. Sign in on Browser A and Browser B as the same user.
2. Note the `mf_device_id` cookie value in Browser B's DevTools → Application → Cookies.
3. In Browser A, navigate to the Device Manager (Settings → Devices, or wherever `DeviceManager` is surfaced).
4. Find Browser B's device entry and click the revoke (logout) button.
5. In Browser B, attempt to save progress:
   ```js
   fetch('/api/history/progress', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({ contentId: 'test-2', progress: 100, duration: 3600, contentType: 'movie' })
   }).then(r => r.json()).then(console.log)
   ```

**Expected result:**
- The save request in step 5 returns `success: true` (the endpoint is session-authenticated, not device-authenticated — revocation removes the device tracking record but does not invalidate the NextAuth JWT).
- The device no longer appears in the Device Manager list in Browser A.
- Browser B's `SyncIndicator` will stop showing the device in the connected-devices count after the next 30s poll.

**Note:** Full session invalidation on device revocation requires a JWT denylist (Redis-backed). This is documented in `app/api/devices/logout/route.ts` as a known limitation.

---

## Test 3 — Profile Isolation

**Objective:** Verify progress saved on Profile A is not visible on Profile B of the same account.

**Steps:**

1. Sign in as User X. You have two profiles: "Main" and "Kids".
2. Select "Main". Save progress for content ID `550`:
   ```js
   fetch('/api/history/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({ contentId: '550', progress: 900, duration: 7200, contentType: 'movie' }) })
   .then(r => r.json()).then(console.log)
   ```
3. Switch profile to "Kids" via `/profiles/select`.
4. Query progress for the same content:
   ```js
   fetch('/api/history/progress?contentId=550').then(r => r.json()).then(console.log)
   ```

**Expected result:**
- Step 4 returns `data: null` — the Kids profile has no progress for content 550.
- Step 2's progress is isolated to the Main profile only.

---

## Test 4 — Missing Profile UI Guidance

**Objective:** Verify `ContinueWatchingSection` shows a "Choose Profile" link when authenticated but no profile is selected.

**Steps:**

1. Sign in as User X.
2. Delete the `mf_active_profile` cookie manually in DevTools → Application → Cookies.
3. Navigate to the home page (`/`).

**Expected result:**
- The proxy redirects to `/profiles/select` because `mf_active_profile` is missing (see `proxy.ts` lines 211–213).
- Alternatively, if navigation reaches a page that renders `ContinueWatchingSection`, the section shows "Select a profile to see your watch progress" with a "Choose Profile" button linking to `/profiles/select`.
- The section does NOT show a blank space or an error.

---

## Test 5 — Resume After Relogin

**Objective:** Verify progress saved before logout is accessible after signing back in.

**Steps:**

1. Sign in as User X, select a profile.
2. Save progress for content `123` (use the DevTools snippet from Test 1).
3. Sign out completely.
4. Sign in again as the same User X, select the same profile.
5. Query:
   ```js
   fetch('/api/history/continue').then(r => r.json()).then(console.log)
   ```

**Expected result:**
- Content `123` appears in the continue watching list with `progress: 600` (or whatever was saved in step 2).
- Data is not lost across sessions — it came from MongoDB, not localStorage.

---

## Automated vs Manual — Summary

| Scenario | Automated (node:test) | Automated (Cypress) | Manual only |
|---|---|---|---|
| Progress conflict resolution logic | ✅ 40 unit tests | — | — |
| Profile ownership validation logic | ✅ unit tests | — | — |
| Auth guard (401/403) logic | ✅ unit tests | — | — |
| Pusher channel naming safety | ✅ unit tests | — | — |
| Home page loads | — | ✅ smoke test | — |
| Real-time Pusher propagation between 2 browsers | ❌ | ❌ | ✅ Test 1 above |
| Device revocation effect on second session | ❌ | ❌ | ✅ Test 2 above |
| Profile isolation (end-to-end DB) | ❌ | ❌ | ✅ Test 3 above |
| Missing profile UI guidance | ❌ | ❌ | ✅ Test 4 above |
| Resume after relogin (end-to-end DB) | ❌ | ❌ | ✅ Test 5 above |

**These manual tests have NOT been executed as part of this automated run. They document the steps needed to verify behaviors that cannot be confirmed without a running server and two live browser sessions.**
