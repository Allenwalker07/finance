# Security review (Phase 7, 2026-10-28)

Scope: the app as built for one person's iPhone, with no backend. The threats that matter are:
- someone holding the unlocked phone;
- the app-switcher snapshot;
- a malicious file or link opened in the app;
- backups and exports leaving the phone;
- dependencies.

## What protects the data

| Area | Protection | Where |
|---|---|---|
| At rest | iOS Data Protection (files encrypted with the device passcode; Expo default "until first unlock"). App-level database encryption (SQLCipher) is a v1.1 option, not claimed. | — |
| App lock | Optional Face ID, with the iPhone passcode as the fallback (no separate app PIN to forget). Asks at launch and after 0, 1 or 5 minutes away. Turning it on or off needs Face ID or the passcode. Settings live in the Keychain ("this device only"), so demo data can't switch it off. | `features/lock/` |
| App switcher | While the lock is on, the app is covered whenever it's inactive, so no figures appear in the snapshot. | `AppLockGate` |
| Privacy mode | Balances show as ₹•••• until tapped. | Home, Settings |
| Backups | Optional passphrase encryption: scrypt (N=2^15) + XChaCha20-Poly1305 with an authenticated header. Only the derived key is stored, in the Keychain ("after first unlock, this device only"). A wrong passphrase or any changed byte is refused. | `backup/crypto.ts`, `features/backup/keyStore.ts` |
| Restore | Validates zip, manifest, SHA-256, schema version, row counts and balances before committing. Runs in one transaction, so any failure leaves the data untouched. Column names from the file are checked against the real table columns before being used in SQL. | `backup/backup.ts` |
| Exports | Read back and checked before sharing. Only the latest workbook is kept in the cache folder. Demo exports are named `DEMO_…`. | `export/`, `features/export/files.ts` |
| Demo and timing data | Separate database files (`demo.db`, `perf.db`). Backups, notifications and restores are off while they're open. A banner on every screen. | `state/dataSet.ts` |

## Checks made

- **No network:**
  - No networking code in the app. A lint rule now fails the build on `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and on HTTP or update libraries (`eslint.config.js`).
  - App Transport Security is on (`NSAllowsArbitraryLoads = false`).
  - No analytics or crash SDKs.
  - Notifications are local only, with no push entitlement (`ios/Finance/Finance.entitlements` is empty).
- **SQL injection:** every query takes user values as `?` parameters. The only interpolated names are constants (table lists) or column names checked against `PRAGMA table_info` (restore).
- **Links (`finance://…`):**
  - No route writes financial data because of its link parameters. The only write on opening a screen is the unsaved-entry draft, which isn't audited and changes no figures.
  - The performance check ignores `?auto=1` unless the timing database was opened by a launch argument from the Mac. On real data it is read-only.
- **Files opened by the user** (backups, imports): parsed defensively. A corrupt or truncated file is refused with nothing changed (tests: `backup.test.ts`, `import.test.ts`).
- **Secrets:** no passphrase is ever stored, only the derived backup key, in the Keychain. Passphrase fields have iOS AutoFill off.
- **Logs:** warnings carry error messages only, never amounts or names.

## Accepted risks

- **No app-level database encryption:** someone with a jailbroken or forensically imaged phone that has been unlocked since boot could read `finance.db`. SQLCipher is planned for v1.1.
- **Unencrypted backups by default:** the Backup screen explains this and offers encryption. Shared backups go wherever the user sends them.
- **Notification previews:** they can show amounts ("₹5,200 left for 20 days") on the lock screen. iOS hides previews until unlock by default on Face ID iPhones (Settings › Notifications › Show Previews).
- **Dependencies (`npm audit --omit=dev`, 2026-10-28):**
  - 4 high and 7 moderate advisories.
  - Shipped in the app:
    - `decode-uri-component` (via expo-router): a malformed `finance://` link could make the app spin until it's closed. No data is exposed. The fixed version is ESM-only and breaks Expo Router's `query-string@7`, so it waits for an Expo Router update.
    - `uuid` inside ExcelJS: only affects v3/v5/v6 with a caller-supplied buffer, which ExcelJS doesn't use.
  - The rest (`@expo/cli`, `zod`, `node-forge`, `xcode`) are Mac-side build tools and aren't in the app.
- **Signing:** the free Apple ID profile expires every 7 days. Home warns 2 days ahead. Reinstalling keeps data; deleting the app erases it.
