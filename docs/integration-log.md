# Integration log

## 2026-11-16 — G0 scaffold

- Coordinator created the pnpm workspace, shared contract package, API health endpoint, initial D1 migration, and V1 verification plan.
- No parallel agent execution is claimed; the repository was not yet a Git worktree when work began.
- Dependencies were installed with Corepack pnpm 9.15.4. The environment does not expose a standalone `pnpm` shim, so workspace scripts were invoked as `corepack pnpm -r ...`.
- `corepack pnpm -r typecheck`: PASS
- `corepack pnpm -r test`: PASS (API health and Web scaffold tests; shared package has no test files yet)
- `corepack pnpm -r build`: PASS

## 2026-11-29 — Operations, maintenance, announcements, notifications

- Added D1 migration `0026_operations_announcements.sql` for maintenance schedules, announcements, audience snapshots, and per-user site notifications.
- Added server-side maintenance middleware and operations routes; member/verifier business APIs return `503 MAINTENANCE_MODE` while system administrator/operator bypass.
- Added maintenance admin/holding screens, announcements page, and a persistent notification center with per-user read state.
- Added JST normalization for `datetime-local` maintenance inputs and fixed announcement notification read routing.
- `corepack pnpm build`: PASS
- API tests: PASS (16 files, 66 passed, 2 skipped)
- Web tests: PASS (10 files, 25 passed)
- Authenticated browser acceptance: BLOCKED (no usable test credentials available).
- Production D1 migration: PASS (`0026_operations_announcements.sql`, remote `timesheet-portal-prod`).
- Production Worker deployment: PASS (version `e47156ef-b206-4103-aef7-fff20820be29`).
- Production health smoke test: PASS (`https://timedock.5029yousuke.workers.dev/health`).

## 2026-11-29 — Operations quality fixes

- Fixed post-submit form reset by retaining the form element before asynchronous API work; added busy-state double-submit prevention.
- Added maintenance schedule duplicate suppression and synchronized linked maintenance announcements/notifications on edit, cancellation, and finish.
- Added modal-based maintenance reservation, split active/history sections, received/sent announcement tabs, and safe user-facing error messages.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (25 passed).
- Worker deployment: PASS (version `a9272ac9-86b0-42f5-beb0-e72bba7140c2`).
- Production health smoke test: PASS.

## 2026-11-29 — Notification/header and audience follow-up

- Moved the notification center into the authenticated shared header instead of rendering it as a fixed root sibling; the existing bell icon is used and the notification polling lifecycle now follows SPA route changes.
- Added basic server-validated audience choices to the announcement creation modal (all users, workers, verifiers, and categories); the selected audience is submitted to the existing audience resolver.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (25 passed).
- Deployment of this follow-up is pending: Wrangler OAuth was blocked by the browser Turnstile/invalid-scope flow, so the previous deployed version remains active.

## 2026-11-29 — Maintenance screen follow-up

- Added a standalone maintenance card with maintenance icon, JST start/end display, client-side one-second countdown, server recheck at expiry, visibility-resume recheck, and unified actions.
- Kept the existing server-side maintenance gate and added maintenance name, end time, remaining time, and management link to the administrator/operator banner.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (25 passed).
- Deployment: NOT COMPLETED. Wrangler OAuth opened the Cloudflare login flow but could not complete in the shared browser environment; previous production version remains active.

## 2026-11-29 — Maintenance and notification date-quality fixes

- Added shared JST date formatting and minute/day-aware duration formatting across maintenance, announcements, and notifications.
- Localized legacy UTC ISO timestamps at render time; newly generated maintenance announcement bodies use JST display values while DB/API timestamps remain ISO UTC.
- Separated running maintenance from future schedules; running maintenance is shown in current status and the finish action is labeled `メンテナンスを終了`.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed).
- Production Worker deployment: PASS; version `71866048-2a6b-4253-ada7-88e0c27c02b3`.
- Production health smoke test: PASS; `/health` returned `ok: true`.

## 2026-11-29 — First-login onboarding foundation

- Added D1-backed per-account onboarding state with pending/in-progress/deferred/completed statuses, independent enabled/required flags, current step, timestamps, and tour version.
- Added migration `0027_onboarding.sql`; existing accounts are initialized as disabled/completed so the new tour is not unexpectedly forced. New account creation inserts the onboarding row in the same D1 batch as the account credentials.
- Added authenticated status/progress APIs and account-manager settings APIs. Progress updates are idempotent and server-backed; the frontend only uses session storage to suppress repeated deferred popups within the current browser session.
- Added a declarative React tour controller with role/category filtering, route-aware target discovery, bounded missing-target handling, spotlight/popover UI, resume-by-step, required/defer behavior, completion confirmation, mobile layout, and reduced-motion support.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Production D1 migration: PASS; `0027_onboarding.sql` applied to `timesheet-portal-prod`.
- Production Worker deployment: PASS; final version `3b1bcdd7-11c2-4ea6-b427-848898acc41c`.
- Production health smoke test: PASS; `/health` returned `ok: true`.
- Authenticated first-login tour, account-admin settings UI, mobile visual acceptance, cross-device resume, and maintenance/onboarding interaction: NOT VERIFIED due unavailable usable credentials. Account-admin settings API is present; the existing compressed account edit form still needs a dedicated UI insertion pass.
- Authenticated browser acceptance: NOT VERIFIED because no usable credentials were available in the shared browser session.

## 2026-11-29 — Maintenance reservation final quality fixes

- Reworked maintenance reservation/edit form state so validation errors remain inside the modal, input values are retained on API/network errors, and the modal closes only after a successful mutation.
- Added client-side validation for required fields, chronological order, past reservations, and overlapping schedules; API validation remains authoritative and now rejects past create/edit ranges.
- Added explicit edit/extension flow for running maintenance, with confirmation context, overlap validation, linked announcement/notification updates, and audit details containing before/after values.
- Historical maintenance notifications now show a status marker and finished/cancelled notifications no longer retain the misleading planned title.
- Added scoped modal sizing and management-section spacing without changing the shared modal defaults.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Production Worker deployment: PASS; version `8d48f84f-3304-486c-b101-1074fbbd5ab5`.
- Production health smoke test: PASS; `/health` returned `ok: true`.
- Authenticated browser interaction and responsive visual acceptance: NOT VERIFIED due unavailable usable credentials.

## 2026-11-29 — Operations UI motion

- Added shared, CSS-only page-enter, list-item, popover, badge, and button motion definitions scoped to maintenance, announcements, notifications, and the maintenance screen.
- Reused the existing modal animation and avoided animation on polling-driven banner/countdown state so periodic updates do not replay the whole page transition.
- Added `prefers-reduced-motion` overrides and a loading state for the maintenance status recheck action.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Production Worker deployment: PASS; final version `7816c452-fa13-4951-94d2-4168bd2fa9db`.
- Production health smoke test: PASS; `/health` returned `ok: true`.
- Authenticated browser animation and responsive visual acceptance: NOT VERIFIED due unavailable usable credentials.

## 2026-11-29 — Proxy attendance export category fix

- Root cause: the attendance page displayed the selected subject's category but submitted the authenticated actor's persisted `exportFormat`, so switching from SP to ABCS (or the reverse) could send a format invalid for the target.
- The page now derives export formats and the selected format from the target category and resets an incompatible selection when the subject changes.
- The individual attendance export and validation APIs now resolve Actor and Target separately. Authorization remains actor-based; category, allowed formats, validation, template selection, data queries, workbook mapping, and filename generation use the target subject.
- Existing Excel generation, formula recalculation, VBA preservation, and bulk ZIP paths were not rewritten.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Authenticated cross-category browser download and downloaded workbook content verification: NOT VERIFIED due unavailable usable credentials.
- Production Worker deployment: PASS; version `61ecac2a-29f1-449d-849e-48cc9a3b87b2`.
- Production health smoke test: PASS; `/health` returned `ok: true`.

## 2026-11-29 — Account onboarding settings UI verification/fix

- Root cause: the earlier UI pass exposed onboarding settings as a separate management panel below the account list; it was not integrated into the account create/edit modal. The API and migration existed, but the prior completion report overstated the UI integration.
- The admin users query now returns onboarding status fields, the account list has an `オンボーディング` status column, and the shared modal contains the enabled/required controls, localized status, progress, completion date, and confirmed rerun action.
- New-account creation sends `onboardingEnabled` and `onboardingRequired`; the API initializes the `user_onboarding` row atomically with the user/password records. Existing accounts remain disabled/completed by migration policy and can be explicitly enabled by an administrator.
- Production browser verification: PASS. The deployed account list showed the onboarding column; the edit modal showed the onboarding section; toggling enabled produced the existing success toast and updated status/progress; the create modal showed enabled/pending/0% defaults. No test account was created.
- Automated verification: Web build PASS; API build PASS; Web tests PASS (28 passed); API tests PASS (66 passed, 2 skipped); `git diff --check` PASS.
- Production deployment: PASS; Worker version `0456bbc5-d9a9-499e-a9e9-0c6db052ace8`.
- Production health: PASS (`/health` returned `ok: true`).
- Not verified: creating a real account end-to-end, rerun through a fresh login, mobile visual layout, and onboarding tour completion across multiple devices. These require a disposable test account and credentials.

## 2026-12-11 — Restore admin two-factor reset

- Root cause: the onboarding account screen replaced the routed `AccountListPage`. Reset remained only in unused `LegacyAccountListPage` and `LegacyAdminUsersPageCurrent`. `POST /api/v1/admin/users/:id/2fa/reset` was still mounted, but it forced `two_factor_required = 1` and wrote no audit event.
- The live edit modal and row menu now call one `openTwoFactorReset` / `confirmTwoFactorReset` flow. Reset clears the TOTP secret and enrollment, deletes recovery codes, revokes sessions created at or before the reset, preserves the required flag, password, category, role, and onboarding, and audits actor, target, and time without secrets.
- Enrollment status is separate from the required flag: enrolled, not enrolled, or pending re-enrollment when a `two_factor_reset` audit exists. The account modal keeps a fixed header and footer and scrolls only its body.
- Implementer and verifier were separated. V1 reviewed the diff and re-ran the focused tests without changing application code. Record: `verification/acceptance-report.md` ID `2FA-RESET`.
- Automated verification: API typecheck/build PASS; Web typecheck/build PASS; API tests PASS (76 passed, 2 skipped); Web tests PASS (32 passed); focused API 6 passed; focused Web 4 passed; `git diff --check` PASS.
- No D1 migration, R2 change, secret change, or production data deletion.
- Production Worker deployment: PASS; version `81684878-4e51-42c3-9006-8b6a8f08e7a5`; assets `index-BDTB_LIm.js` and `index-BuFh0ED3.css`.
- Production health: PASS (`https://timedock.5029yousuke.workers.dev/health` returned `ok: true`).
- Production asset check: the deployed script contains the reset button label, confirmation copy, success toast, and onboarding section.
- Authenticated production modal click: NOT VERIFIED. The browser session was unauthenticated by the time the account list loaded, and no real user was reset. Desktop and phone layout were verified on a local preview using the deployed stylesheet.
