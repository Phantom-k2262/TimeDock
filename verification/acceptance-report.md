# Acceptance report

Status: BLOCKED — G0 scaffold only; application acceptance scenarios are not implemented yet.

G0 evidence: workspace typecheck, unit smoke tests, and build pass. This does not constitute a PASS for the 15 application acceptance cases.

| ID | Result | Command / reproduction | Evidence | Owner | Fix verification |
|---:|---|---|---|---|---|
| 1–15 | BLOCKED | Implementation and test harness not yet available | G0 scaffold only | P1–P4 / V1 | Pending G1/G2 |

## Operations / announcements feature — 2026-11-29

- Build: PASS (`corepack pnpm build`)
- API tests: PASS (16 files, 66 passed, 2 skipped)
- Web tests: PASS (10 files, 25 passed)
- Authenticated browser acceptance: BLOCKED; no usable test credentials were available in the shared browser session.
- Production D1 migration: PASS; `0026_operations_announcements.sql` applied remotely to `timesheet-portal-prod`.
- Production Worker deployment: PASS; latest version `a9272ac9-86b0-42f5-beb0-e72bba7140c2`.
- Production smoke test: PASS; `https://timedock.5029yousuke.workers.dev/health` returned `ok: true`.

## Follow-up quality changes — not yet deployed

- Notification center was moved into the authenticated header and made route-aware for SPA navigation.
- Announcement creation now exposes basic audience choices and submits them through the existing server-side audience resolver.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (25 passed).
- Deployment: NOT VERIFIED. Wrangler OAuth was blocked by the browser Turnstile/invalid-scope flow; the previously deployed version remains active.
- Authenticated browser acceptance for these changes: NOT VERIFIED.

## Maintenance screen follow-up — 2026-11-29

- Maintenance screen UI changes: implemented and build/test verified.
- Server-side state remains authoritative; countdown reaching zero triggers a status API check and does not itself unlock the application.
- Authenticated state-transition browser scenarios: NOT VERIFIED.
- Production deployment: NOT COMPLETED because Wrangler OAuth could not complete in the shared browser environment.

## Date and maintenance quality fixes — 2026-11-29

- JST conversion, legacy ISO-body localization, and minute/day duration formatting: PASS in automated tests.
- Running-vs-future maintenance grouping and current-status action label: implemented and build verified.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Production deployment: PASS; Worker version `71866048-2a6b-4253-ada7-88e0c27c02b3`.
- Production health smoke test: PASS (`/health` returned `ok: true`).
- Authenticated browser scenarios, maintenance transitions, notification persistence, and responsive visual checks: NOT VERIFIED due unavailable usable credentials.

## Maintenance reservation final quality fixes — 2026-11-29

- Invalid date order is now shown inline in the reservation modal; the modal remains open and the submit button is disabled while invalid or busy.
- API/network failures preserve entered values and distinguish validation/conflict errors from communication/system errors.
- Running maintenance can be extended through the management form; linked announcement/notification text is updated and before/after values are audited.
- Finished/cancelled notification entries are labeled as historical status instead of appearing as planned maintenance.
- Build: PASS; API tests: PASS (66 passed, 2 skipped); Web tests: PASS (28 passed); `git diff --check`: PASS.
- Production deployment: PASS; Worker version `8d48f84f-3304-486c-b101-1074fbbd5ab5`.
- Production health smoke test: PASS (`/health` returned `ok: true`).
- Live authenticated form interaction, maintenance transitions, API direct-access scenarios, multi-tab behavior, and responsive visual checks: NOT VERIFIED due unavailable usable credentials.

## Operations UI motion — 2026-11-29

- Shared CSS animations were added for page entry, list item entry, notification popover entry/exit classes, notification badges, and notification bell/button transitions.
- Maintenance administration and announcements use scoped page/card entry motion; the existing common modal animation remains the modal source of truth.
- Reduced-motion users receive static rendering, and the maintenance status recheck button now exposes a disabled `確認中…` state while checking.
- Automated verification: Build PASS; API tests PASS (66 passed, 2 skipped); Web tests PASS (28 passed); `git diff --check` PASS.
- Deployment: PASS; final Worker version `7816c452-fa13-4951-94d2-4168bd2fa9db`.
- Production health: PASS (`/health` returned `ok: true`).

## First-login onboarding foundation — 2026-11-29

| ID | 結果 | コマンド/再現手順 | 証跡 | 担当 | 修正確認 |
|---|---|---|---|---|---|
| O-01 | PASS | `corepack pnpm --dir apps/web build` | TypeScript/Vite build succeeded | Coordinator | Server-backed onboarding controller compiled |
| O-02 | PASS | `corepack pnpm --dir apps/api build` | API typecheck succeeded | Coordinator | Migration and routes typecheck |
| O-03 | PASS | Web/API Vitest | Web 28 passed; API 66 passed, 2 skipped | Coordinator | Existing regression suite remains green |
| O-04 | PASS | Remote D1 migration | `0027_onboarding.sql` applied | Coordinator | Existing users initialized completed/disabled; new account batch initializes pending/enabled |
| O-05 | PASS | Worker deployment + `/health` | Final version `3b1bcdd7-11c2-4ea6-b427-848898acc41c`; health `ok: true` | Coordinator | Production smoke check passed |
| O-06 | BLOCKED | Authenticated browser first-login, resume, required/defer, role/category tour, mobile, maintenance collision | No usable test credentials were available in the shared browser | V1 | Must be run before treating UI acceptance as complete |
| O-07 | PASS | Account-management onboarding settings UI | Production browser showed the onboarding column and settings section in both edit and create modals; enabled toggle updated status/progress with success toast | Coordinator | Worker `0456bbc5-d9a9-499e-a9e9-0c6db052ace8` |

## Onboarding account-management UI correction — 2026-11-29

- Root cause: previous implementation placed settings in a separate panel rather than the actual account create/edit modal, so the report and the production UI did not describe the same integration.
- Fixed API response mapping, account-list onboarding column, modal settings controls, rerun confirmation, and create-time default propagation.
- Browser acceptance PASS: authenticated production account list displayed `オンボーディング`; edit modal displayed enabled/required/status/progress/completion/rerun; create modal displayed enabled + pending + 0% defaults. Toggle interaction produced a success toast and was restored to its original state; no test account was created.
- Build/tests PASS: Web build, API build, Web 28 tests, API 66 tests with 2 skipped, and `git diff --check`.
- Deployment PASS: Worker `0456bbc5-d9a9-499e-a9e9-0c6db052ace8`; `/health` returned `ok: true`.
- Not verified: disposable-account creation and fresh-login tour execution, mobile visual acceptance, and multi-device resume.
- Authenticated browser animation, exit-animation interaction, and responsive visual acceptance: NOT VERIFIED due unavailable usable credentials.

## Proxy attendance export category fix — 2026-11-29

- Root cause confirmed: proxy UI category state and the submitted format could diverge because the request used the actor's `exportFormat`.
- Target-category-derived format selection is now used in the attendance page, while API authorization and target data resolution are explicitly separated.
- API-side category validation remains enabled; incompatible formats continue to be rejected.
- Automated verification: Build PASS; API tests PASS (66 passed, 2 skipped); Web tests PASS (28 passed); `git diff --check` PASS.
- Cross-category Excel download, read-only proxy export, and downloaded workbook-content checks: NOT VERIFIED without authenticated browser credentials.
- Production deployment: PASS; Worker version `61ecac2a-29f1-449d-849e-48cc9a3b87b2`.
- Production health: PASS (`/health` returned `ok: true`).

## Admin two-factor reset — 2026-12-11

Verifier: V1. V1 did not change application code under `apps/`, `packages/`, or style/source files. No findings file; no defect found.

| ID | Result | Command | Evidence |
|---|---|---|---|
| 2FA-RESET | PASS | Static review of `apps/api/src/routes/admin.ts`, `apps/web/src/main.tsx`, `apps/web/src/TwoFactorSettings.tsx`, `apps/web/src/twoFactorStatus.ts`, `apps/web/src/style.css`, `apps/api/tests/two-factor-reset.test.ts`, `apps/web/src/twoFactorReset.test.tsx` | `/admin/users` returns `AdminUsersPage`, which renders `AccountListPage`. The row menu calls `openTwoFactorReset(item)` and the edit modal calls `openTwoFactorReset(editing)`; both share `TwoFactorResetConfirm` → `confirmTwoFactorReset`. The reset `UPDATE` sets `two_factor_secret = NULL, two_factor_enrolled_at = NULL, updated_at = ?1` and does not assign `two_factor_required`. Audit `details_json` is `{ loginId, displayName, twoFactorRequired }` only. Sessions with `created_at` null or `<=` reset time are revoked. A second reset of an unenrolled user returns 409. Unauthorized callers get 403. |
| 2FA-RESET-API | PASS | `corepack pnpm --filter @timesheet/api exec vitest run tests/two-factor-reset.test.ts` | 1 file, 6 passed |
| 2FA-RESET-WEB | PASS | `corepack pnpm --filter @timesheet/web test -- src/twoFactorReset.test.tsx` | File argument accepted. 1 file, 4 passed (`vitest run src/twoFactorReset.test.tsx`) |
