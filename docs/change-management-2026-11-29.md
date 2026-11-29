# 2026-11-29 変更管理・リリース候補

## 対象ブランチ

- `codex/release-candidate-20261129`
- ベース: `main` (`c3d7e43`)
- 本番Worker: `timedock` / D1: `timesheet-portal-prod`

## 変更分類

| 区分 | 主なファイル | 目的・影響 | 状態 |
|---|---|---|---|
| 帳票出力不具合 | `apps/api/src/attendance/export.ts`, `apps/api/src/routes/attendance.ts`, `apps/api/src/routes/admin.ts`, `apps/api/tests/attendance-export.test.ts`, `apps/api/src/excel/vba-functions.ts` | 操作対象ユーザーのカテゴリーと月次残業メモを正本から解決し、旧値の誤復活を防ぐ。ABC/Bees/ABCS/SPのExcel生成に影響。 | API build PASS、API test PASS、実ブラウザ/実ダウンロードは未検証 |
| 認証・セッション | `apps/api/src/auth/**`, `apps/api/src/index.ts`, `apps/web/src/main.tsx`, `apps/web/src/style.css`, `apps/api/tests/auth.test.ts`, `apps/api/tests/health.test.ts` | 8時間絶対期限、30分アイドル期限、警告、サーバー側失効、SameSite Strict、CSRF Origin/Referer、no-storeを適用。 | build/test PASS、時間経過E2E・複数タブ・スリープ復帰は未検証 |
| オンボーディング | `apps/api/migrations/0027_onboarding.sql`, `apps/api/src/routes/onboarding.ts`, `apps/api/src/routes/admin.ts`, `apps/web/src/OnboardingController.tsx`, `apps/web/src/main.tsx` | 設定・進捗・再実施をアカウント単位で管理。 | build/test PASS、既存/新規アカウントの本番画面確認は未検証 |
| メンテナンス管理 | `apps/api/migrations/0026_operations_announcements.sql`, `apps/api/src/operations/maintenance.ts`, `apps/api/src/routes/operations.ts`, `apps/web/src/main.tsx`, `apps/web/src/style.css` | サーバー正本の状態判定、管理画面、制限画面、管理者バナー。 | build/test PASS、開始・終了境界の本番E2Eは未検証 |
| お知らせ・通知 | `apps/api/src/routes/operations.ts`, `apps/web/src/main.tsx`, `apps/web/src/style.css`, migration 0026 | お知らせ、通知、既読、メンテナンス連携。 | build/test PASS、複数セッション同期は未検証 |
| UI・アニメーション | `apps/web/src/style.css`, `apps/web/src/Modal.tsx`, `apps/web/src/toast.ts`, `apps/web/src/main.tsx` | 共通モーダル、トースト、ページ・通知UI、レスポンシブ表示。 | web build PASS、PC/スマートフォン実画面は未検証 |
| その他の既存機能 | `apps/api/src/dashboard/**`, `apps/api/src/routes/dashboard.ts`, `apps/api/src/routes/expense-templates.ts`, `apps/api/src/attendance/presence.ts`, `apps/web/src/*` の勤怠/経費/ダッシュボード部 | ダッシュボード、経費テンプレート、共同参照、入力UIの累積変更。 | API/web build、API test PASS、全E2E未実施 |
| 退役・要確認 | `apps/api/src/routes/approvals.ts` の削除、`apps/api/outputs/`、`outputs/` | 承認ルートは退役仕様で、404回帰テストあり。出力物はローカル検証成果物でありWorkerには含めない。 | 削除は意図確認済み、生成物は未ステージ |

## デプロイ対象外

- `apps/api/outputs/` と `outputs/` のExcel/SQL成果物は、個人データ・検証データを含み得るためGitおよびWorkerデプロイへ含めない。
- D1 migrationはWorkerデプロイと分離する。本番の適用状況を確認し、未適用の場合は別承認を得るまで適用しない。

## 検証ゲート

- API typecheck/build: PASS
- Web typecheck/build: PASS
- API unit/integration tests: PASS (16 files, 70 passed, 2 skipped)
- `git diff --check`: PASS
- lint: `tsc --noEmit`相当のみ。独立lint設定は未確認。
- Playwright/実ブラウザ: 未検証
- D1 remote migration state: PASS（No migrations to apply）
- 本番Worker version: `734b9e35-81f3-4791-a32c-af9e68cda70a`
- 配信frontend asset: `index-B0dqJSwF.js`, `index-BoykmX_M.css` を本番ログイン画面で確認

## ロールバック

1. デプロイ前に直前Worker version IDを取得する。
2. 新Workerでhealthと主要APIを確認する。
3. 異常時はWranglerの既存version rollback手順で直前versionへ戻す。
4. D1 migrationを別途適用していない限り、コードのロールバックでDB変更は発生しない。

## セキュリティ確認の未完了項目

- 独立security-review subagentは実行環境障害でリポジトリを読めず、合格判定なし。
- 実ブラウザでの未認証URL、CSRF、複数タブ、睡眠/復帰、セッション警告、未保存データ警告は未検証。
- CSRFは同一オリジンのOriginまたはRefererを必須化し、API v1のprivate responseに`Cache-Control: no-store`を付与済み。コードレビューとテストで確認する。

## 本番反映

- Worker deploy: PASS（2026-11-29 JST）
- ヘルスチェック: PASS（`https://timedock.5029yousuke.workers.dev/health`）
- D1 migration apply: 未実施。remote list は「No migrations to apply」。
- 実画面: ログイン画面の表示と最新assetロードを確認。認証後の各業務画面、長時間セッション、複数タブは未検証。
