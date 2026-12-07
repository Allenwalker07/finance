# Finance — project rules

Personal, offline-first iPhone finance tracker for one user. The full plan is in `docs/PLAN.md`. Also read `AGENTS.md`, which has the Expo-specific rules: always use `npx expo install`, never edit `ios/` by hand, and check the SDK 57 docs instead of relying on memory.

## Stack
- Expo SDK 57, React Native 0.86, TypeScript (strict), Expo Router. Routes live in `src/app/`.
- expo-sqlite behind a thin **synchronous** `Db` interface (`src/db/types.ts`): `src/db/expoDb.ts` (one connection, JSI sync API) on the phone, `tests/helpers/nodeDb.ts` (Node's built-in `node:sqlite`) in tests. Both share `makeDb`, so they run identical SQL and transaction logic. Drizzle was dropped.
  - **Why sync** (measured on the iPhone, Release build): each `await` costs ~2–6 ms, a sync statement ~0.03 ms. An async save took 84–264 ms; a sync one takes **0.42 ms**.
  - Don't reintroduce `await` in the data or service layers. `db.transaction(fn)` must be synchronous; it throws if `fn` returns a Promise.
  - Never use `withExclusiveTransactionAsync`: it opens a new connection per call (~3 s on the phone), and `foreign_keys` was off on those connections.
- `plugins/withSceneLifecycle.js` wires Expo's `ExpoAppSceneDelegate` (iOS 27 kills apps without the UIScene life cycle at launch). Keep it until Expo's template does this itself.
- **Ledger cache** (`src/services/ledgerCache.ts`): `loadLedger` / `loadReportLedger` return in-memory rows, refreshed per changed row via TEMP triggers (installed by `initDatabase`; not part of the schema, so no migration). It caches rows, never results; it only advances outside transactions. Treat returned arrays and objects as read-only. `tests/services/ledgerCache.test.ts` checks it against a full reload after random writes and rollbacks.
- **Hermes performance** (measured in Phase 7 at 10,000 rows):
  - Every `await` and every `setImmediate` / `queueMicrotask` costs ~4.5 ms, while a resolved Promise's `.then` costs ~0.02 ms. Keep loops free of `await`.
  - Don't make `setImmediate` faster globally: React's scheduler uses it, and the app overflowed its stack at launch.
  - Lazy regexes (`[\s\S]*?`) over large strings overflow Hermes' native stack. Scan with `indexOf` (see `src/export/xlsxReader.ts`).
  - Pure-JS SHA-256 took 5 s on a 16 MB backup; `expo-crypto`'s native `digest` took 9 ms (`createBackupAsync`).
  - ExcelJS's reader (JSZip + async SAX) took 62 s to read back a 10k-row export, so read-back uses our own `xlsxReader` (2 s).
  - Keep `exceljs` a static import: its bundled core-js replaces the global Promise when evaluated.
- Migrations live in `src/db/migrations.ts`, tracked with `PRAGMA user_version`. Never edit one that has shipped to the phone. **0001, 0002 and 0003 are frozen** (installed on the iPhone 2026-10-11, 2026-10-16 and 2026-12-01; 0003 adds `accounts.min_balance`); every schema change needs a new migration plus a migration test.
- ExcelJS for .xlsx files, fflate for zip, @noble/* for backup encryption. Exports are written only from a model in `src/services/exportQueries.ts` and read back by `src/export/validate.ts` before they can be shared; keep both in step when adding columns.
- Debts come from one rule, `ledger.debtEffects` (lend/borrow/repay/write-off plus split lines). Lending, borrowing, repayments and refunds display as neutral "money out / money in" (`Money` kinds `out`/`in`), never as expense or income.
- Notifications are local only (expo-notifications). `plugins/withoutPushEntitlement.js` must stay FIRST in app.json's plugins: expo-notifications adds the push entitlement, which a free Apple ID can't sign. Check `ios/Finance/Finance.entitlements` is empty after a prebuild.
- Safe to spend has two modes: the budget's daily allowance (`ACCOUNTING_RULES.md` §6.4), or, when spending accounts are chosen (setting `spending_accounts`, `services/spendingService.ts`), the money in those accounts minus bills still due (§6.4a). Home, Plan, the explainer and the Sunday check-in all go through `features/plan/format.ts` `safeToSpendView` or the same service. "Can I afford this?" (`/afford`, §6.4c) uses the same two modes via `domain/budget.ts` `affordBase`.
- Closed months (`periods.status = 'closed'`) must never change: any new write path that can affect a past month's figures needs a `PeriodClosedError` check (see transactionService, accountService, budgetService).
- No backend, no network calls, no paid services. `eslint.config.js` fails on `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and HTTP libraries in `src/` and `modules/`. Security review: `docs/SECURITY.md`.
- Home Screen quick actions: static items in Info.plist (`plugins/withHomeActions.js`), reported by the local module `modules/home-actions`. It stores the action because, with the UIScene life cycle, a cold-start action arrives before JS runs. `expo-quick-actions` loses those, so don't use it.
- App lock (`src/features/lock/`): Face ID with the iPhone passcode as the fallback. Settings live in the Keychain, not the database.

## Commands
- `npm test`: Jest, with tests in `tests/` (domain, db, services). Node 22+ is required for `node:sqlite`.
- `npm run test:perf`: export and backup timing at 10,000 rows (`tests/perf`), not part of `npm test`. Node on the M4: report 0.2 s, 10k-row data export 1.3 s, backup 0.2 s.
- `./scripts/perf.sh sim|device`: the Deliverable 9 targets on the Simulator or the iPhone, against a separate 10,000-row `perf.db`, opened with the `-FinanceDataSet perf -FinanceAutoPerf 1` launch arguments (read through `Settings`, i.e. NSUserDefaults). It launches twice: the first run creates the data, the second measures a cold start. Results go to `build/perf-<target>.json`. Never touches `finance.db`.
- Demo data (`src/demo/seed.ts`) opens in a separate `demo.db`, rebuilt each time and deleted on exit. While it (or `perf.db`) is open, backups, restores and notifications are off and a banner shows on every screen (`src/state/dataSet.ts`). Its totals are pinned in `tests/fixtures/demo_expected.json`; after a deliberate seed change, run `UPDATE_DEMO_FIXTURE=1 npx jest tests/demo`.
- `npm run typecheck`: runs app and tests separately; tests have their own `tests/tsconfig.json` because TS 6 no longer auto-includes `@types`.
- `npm run lint`
- `npm run test:e2e`: Maestro UI flows in `tests/e2e/` against a Release build on the iPhone 17 Simulator (`npx expo run:ios --configuration Release --device <sim UDID> --no-bundler`). Maestro comes from the `mobile-dev-inc/tap` Homebrew tap; the plain `maestro` cask is an unrelated product. Xcode 27 has no Simulator.app; the simulator window is `open /Applications/Xcode.app/Contents/Applications/DeviceHub.app`. `hideKeyboard` fails on iOS 27, so flows use `pressKey: Enter`.
- `./scripts/build-ios.sh`: tests, then a Release build installed on the iPhone (xcodebuild with `-allowProvisioningUpdates`, so an expired free-account profile is replaced automatically; `expo run:ios` can't do that). Free Apple ID (team AB3PTVTRK6 in app.json), so re-run every 7 days. The phone must be unlocked for the auto-launch, and a newly created certificate must be trusted once in Settings › General › VPN & Device Management.
- Automatic renewal: `./scripts/install-auto-refresh.sh` (once; `--remove` to undo) installs a LaunchAgent that runs `scripts/auto-refresh.sh` hourly inside a small AppleScript app, "Finance Refresh", because macOS (TCC) blocks background jobs from reading `~/Desktop`; that app needs Desktop access allowed once. It renews (tests, build, install, no launch; `FINANCE_NO_LAUNCH=1`) when the installed profile expires within 48 h and the phone is reachable by cable or Wi-Fi, first moves this app's cached profile out of `~/Library/Developer/Xcode/UserData/Provisioning Profiles` (Xcode reuses a cached profile until it expires, so renewing early wouldn't extend it), records the real expiry from `embedded.mobileprovision`, and sends a Mac notification on success, failure, or when the phone can't be reached on the last day. `scripts/auto-refresh.sh --status` shows the expiry; log in `~/Library/Logs/FinanceRefresh.log`. It builds the working tree, so a broken test blocks renewal.
- `python3 -I scripts/verify_xlsx.py <file> [...]`: independent openpyxl check of exported workbooks (dates, numbers, unique ids; for a Monthly Report also the integrity cell, cover totals vs rows, and each account's columns). Needs openpyxl in a venv. `EXPORT_XLSX_DIR=<dir> npx jest tests/export` writes sample workbooks to check.
- Maestro: the Simulator's English–Hindi keyboard can swallow the first tap outside it (seen on Continue, Finish setup and Alert.prompt buttons). Close the keyboard first (tap a title, or `pressKey: Enter` for prompts); a freshly erased Simulator doesn't do it.
- Maestro: don't use `clearKeychain` (it breaks the Simulator's keyboard taps for later runs). The backup key lives in the Keychain and survives reinstalls, so flows handle an existing key instead.
- Device diagnostics: the app writes `Documents/device-check.json` while the spike screen exists. Read it with `xcrun devicectl device copy from --device <UDID> --domain-type appDataContainer --domain-identifier com.allenc.finance --source Documents/device-check.json --destination <file>`.

## Accounting rules (non-negotiable; full spec in `docs/ACCOUNTING_RULES.md`)
1. Money is stored as **integer paise**. No floating-point arithmetic on money anywhere, including the amount expression parser.
2. **Transfers are never income or expense.** One row per transfer, with `account_id` as the source and `to_account_id` as the destination.
3. **Repayments (`repay_in` / `repay_out`), lend and borrow are never income or expense.** Refunds offset category spend and are not income.
4. Expenses count `share_amount ?? amount`. Account balances move by `amount`.
5. **Balances and totals are derived** from rows by `src/domain/ledger.ts` (the single implementation of the rules; SQL only filters and loads). Never store running balances. Snapshots exist only for comparison.
6. Every write goes through `src/services/*`, inside **one SQLite transaction**, and writes an `audit_log` entry. Screens never write SQL.
7. Deletes are soft deletes (`deleted_at`), purged after 30 days. Archived accounts and categories stay visible in history and reports.
8. Dates are local `YYYY-MM-DD` strings. The financial month starts on day 1 (configurable via `period.ts`).
9. Every figure shown must have a drill-down to its rows, and a test proving that the rows sum to the figure.

## UI rules
- Build screens only from `src/design/` (tokens + components). No raw colours or font sizes in screens. `tests/design/contrast.test.ts` enforces WCAG AA for every theme × accent.
- Look (2026-11-16 redesign): iOS-native. System typeface only, no bundled fonts (SF Pro for text, SF Rounded via `fontFamily: 'ui-rounded'` for titles, headings and big figures); grouped backgrounds with flat white cards (no shadows or borders), continuous corners (`borderCurve: 'continuous'`), capsule buttons, sentence-case section headers. `design/hero.tsx` has the accent gradient (`HeroCard`, `Avatar`, `HeroTile`): two stops per accent in `ACCENTS[..].hero`, always with white text (`onHero` / `onHeroMuted` tones, `Money onHero`), so warnings on it use ⚠ and words, never colour. Grouped lists use `ListRow` + `IconTile` + `<Divider inset={ROW_INSET} />`; `TINTS` are for icon tiles only, never text.
- Navigation: native tabs (Home · Activity · Reports · Plan) plus a floating ＋ (`AddButton`) that opens `/entry` as a card modal. Avoid `formSheet`: react-native-screens takes over the first ScrollView inside it, which blanked one screen and mis-positioned the chip rows on another. Icons are SF Symbol names.
- `Screen` modes: default (tab page), `modal` (card modal, no status-bar inset), `inSheet` (formSheet, no ScrollView, because iOS sheets don't size one), `footerAboveKeyboard` (short forms whose button must stay reachable).
- Money is shown only through `<Money>`: sign or icon for every kind, tabular digits, a VoiceOver label ("Expense 80 rupees"). On iOS, Maestro matches that label, not the visible text.
- Every input gets a `testID`. VoiceOver labels must match the visible words.
- Calm by default (2026-12-06): one lead number per card; hide cards that are empty, zero or only alarming on day 1; technical detail (reconciliation, data requirements, diagnostics) goes one tap deeper, never away. Write for someone who has never kept accounts.
- Quiet chrome (2026-12-07): shadows are neutral, never accent-coloured glows; one colour per meaning (a category is its dot, not dot and glyph); big amounts use passbook figures (paise small, via `Money`); titles name the period, not a greeting; no full stop on a one-line caption.
- Data in screens comes from `useLiveQuery`, which re-runs after every committed write while its screen is on view (a hidden tab, or a screen under a sheet, catches up when shown). Unchanged parts of a result keep their identity (`state/share.ts`), so a component whose data didn't change doesn't re-render. Query results are read-only: never sort or modify them in place. Route files in `src/app/` export only the screen; helpers live in `src/features/`.

## Working rules
- `src/domain/` is pure TypeScript. It must not import React, React Native or the database.
- Don't call a feature done without passing tests and a check on the device or simulator. Report failures honestly.
- Implement the MVP (Phases 0–7 in `docs/PLAN.md`) before v1.1 items.
- Update `docs/CHANGELOG.md` at the end of each phase.
