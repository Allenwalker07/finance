# Personal Finance Tracker — Implementation Plan

## Context

The user (a student with an iPhone and a Mac) wants a personal finance app for daily use. It is inspired by Money Manager but adds more personalisation, works offline, keeps accounting strictly correct and exports professional Excel workbooks.

**What the inspection found (read-only):**
- There is no existing finance project, so we start fresh. The user already knows TS and React.
- Real data exists in monthly expense sheets: a CSV with columns `DATE(dd/mm/yy), PLACE, AMOUNT, ACCOUNT, CATEGORY`, and a workbook (DATE, TIME, PLACE, AMOUNT, CATEGORY, an Excel table and a TOTAL row). What this data shows:
  - Most rows are **small UPI payments to named people and shops** (₹10–₹300).
  - Many rows are categorised as **"UNKNOWN"**.
  - Splits are frequent ("TAXI SPLIT", "AUTO SHARE", "BLINKIT ORDER SPLIT").
  - So the app needs: a **payee field**, **payee→category rules**, **fast splits** and an **importer for this exact format**.
- Tooling: Node 26 and git are installed. **Only the Command Line Tools are present, not full Xcode** (free to install, about 15 GB; 121 GB is free).

**Decisions confirmed by the user:**

| Decision | Choice |
|---|---|
| Budget | ₹0. No paid services. |
| Install path | Native iOS app signed with a **free Apple ID** through Xcode. It must be re-signed every 7 days. |
| Financial month | **1st of every month.** The setting still exists in the schema and can change later. |
| Spaces (Personal / Club / Trip) | **`space_id` in the schema now** (default Personal). Screens arrive in v1.1. |
| Visual direction | **Calm Ledger:** warm off-white or deep graphite, teal accent, Inter tabular numerals, airy spacing |

Once the user approves, this plan is saved as files under `/docs` of the new project, and a `CLAUDE.md` is created (see Deliverable 11). Those are the only file changes made before implementation starts.

---

## Deliverable 1 — Product Requirements (summary)

**Product.** A private, offline-first iPhone app for logging expenses, income and transfers in seconds. It keeps exact per-account balances, runs a budget with a transparent daily "safe to spend" figure, handles lending, borrowing and splits correctly, and closes each month with a reconciled, locked report and a professional Excel workbook. There is no server, no account and no bank connection.

**Primary use cases:**
1. Log a ₹40 vending-machine purchase in about 3 seconds.
2. See the combined balance, each account's balance and today's safe-to-spend figure at a glance.
3. Split a ₹600 taxi fare with 2 friends and track who still owes money.
4. Month-end: reconcile with the bank, review, lock the month, then export the Excel report and a backup.
5. Compare this month with last month or with the term, and find out why spending changed.
6. Back up to Drive or WhatsApp and restore on a new phone.

**Mandatory requirements:** everything in spec sections 3–14, 16 and 17, plus addendum items marked MVP in the feature placement table (Deliverable 12b).

**Global acceptance criteria:**
- Every figure shown is reproducible from the transaction rows and can be tapped through to them.
- Exported totals equal the totals shown in the app.
- The mandatory scenario test passes.
- No floating-point money arithmetic is used anywhere.
- The app works with networking disabled.
- Backup → wipe → restore reproduces identical balances and totals.

---

## Deliverable 2 — Technology Recommendation

| Criterion | **Expo (React Native) + TS** | Flutter | PWA |
|---|---|---|---|
| iOS app on a free Apple ID | ✅ `expo run:ios --device` via Xcode | ✅ same signing limits | ✅ no signing at all |
| Mobile UX, haptics, Face ID | ✅ native | ✅ native | ⚠️ no haptics, no real Face ID |
| Local notifications | ✅ expo-notifications (local, no push entitlement) | ✅ | ❌ no scheduled local notifications on iOS |
| Local database | ✅ expo-sqlite (SQLite, WAL, transactions) | ✅ drift/sqflite | ⚠️ OPFS/IndexedDB, can be evicted |
| .xlsx generation | ✅ ExcelJS (styles, tables, formulas, conditional formatting). No native charts. | ✅ Syncfusion XlsIO (has charts, community licence) | ✅ ExcelJS |
| Native share sheet | ✅ expo-sharing | ✅ | ✅ Web Share |
| The user's existing skills | ✅ TS/React | ❌ new language (Dart) | ✅ |
| Extensibility (widgets later, Android) | ✅ | ✅ | ❌ |

**Recommendation: Expo SDK (current stable) + TypeScript (strict) + Expo Router + expo-sqlite + Drizzle ORM.**

Why:
- It is a fully native iPhone app, which avoids the PWA limits on reminders, Face ID and haptics.
- The user can read and modify TypeScript.
- Expo provides first-party modules for everything we need. All of them work on a free Apple ID because none requires a paid-only entitlement.
- Flutter's only real advantage is native Excel charts through Syncfusion. That doesn't outweigh learning a new language, and we can add charts to ExcelJS output ourselves (see Deliverable 7).

**Libraries (all free and open source):**

| Concern | Library |
|---|---|
| Database | `expo-sqlite`, `drizzle-orm` + `drizzle-kit` (bundled SQL migrations) |
| Navigation | `expo-router` |
| Lists | `@shopify/flash-list` |
| Charts | `victory-native` (Skia) |
| Animation | `react-native-reanimated` |
| Gestures | `react-native-gesture-handler` |
| Excel | `exceljs`, with a `buffer` polyfill. **Phase 1 spike must prove it runs on Hermes on the device.** Fallback: a small in-house OOXML writer using `fflate`. |
| Zip and backups | `fflate` |
| Backup encryption | `@noble/ciphers` (XChaCha20-Poly1305) + `@noble/hashes` (scrypt, SHA-256) |
| Random bytes, UUID | `expo-crypto` |
| Files and sharing | `expo-file-system`, `expo-sharing`, `expo-document-picker` |
| Device features | `expo-notifications` (local only), `expo-local-authentication` (Face ID), `expo-secure-store` (Keychain), `expo-haptics`, `expo-quick-actions` (long-press icon) |
| Recap image | `react-native-view-shot` + `expo-media-library` (add-only permission) |
| Receipts (v1.1) | `expo-image-picker` |
| UI-only state | `zustand`. The database is always the source of truth. |
| Dates | `date-fns` (pure local-date maths) |

**Free Apple ID constraints (stated honestly):**
- The provisioning profile lasts **7 days**.
- A personal team can have at most 3 sideloaded apps on the device and register 10 App IDs per 7 days.
- No push notifications. Local notifications work.
- **Home-screen widgets are out of scope.** They need App Groups to share data, which personal teams can't reliably use.
- Re-signing means re-running the release build from the Mac. Data survives reinstalling **as long as the app is never deleted from the phone**.

---

## Deliverable 3 — System Architecture

```
UI (Expo Router screens, components, design system)
  │  hooks: useLiveQuery / useMonthSummary / ...   (read)
  │  commands: txService.create/update/delete ...  (write)
  ▼
Services (application layer, all writes go through here)
  transactionService · accountService · budgetService · debtService
  recurringService · periodService (close/lock) · importService
  exportService (xlsx) · backupService · notificationService · auditService
  │                                  │
  ▼                                  ▼
Domain (pure TS, no React, no IO, 100% unit-tested)
  money.ts (paise, parse, format en-IN, expression eval)
  period.ts (financial month/term/week boundaries)
  ledger.ts (balance & classification rules per type)
  summary.ts (monthly report), budget.ts (allowance, projection)
  compare.ts (MoM, % change with n/a), insights.ts (rule engine)
  suggest.ts (payee→category), split.ts, recurrence.ts
  │
  ▼
Data (Drizzle schema + repositories, SQL aggregates; expo-sqlite on device,
      better-sqlite3 in Node tests — same schema & migrations)
```

**Rules:**
- Screens never write SQL. Every mutation goes through a service.
- Each service write runs in **one SQLite transaction** that changes the row and writes an audit entry.
- Balances and totals are **never stored as running numbers**. They are computed from rows by SQL aggregates using indexes, so they cannot drift.
- Month-close snapshots are stored only for **comparison**, never as the source of truth.
- Reads use live queries that re-run when relevant tables change. Edits made anywhere update every screen.

**Platform modules:**
- `platform/notify.ts`: schedules local notifications and reschedules them all on app start (idempotent).
- `platform/lock.ts`: Face ID or PIN, with a timeout on app background.
- `platform/files.ts`: share and pick files.
- `platform/signing.ts`: reads the build timestamp embedded at build time and shows "re-sign in N days".

---

## Deliverable 4 — Database Schema (SQLite)

Conventions:
- Primary keys are `TEXT` UUIDv7, generated on the client.
- Money is `INTEGER` paise.
- Dates are `TEXT 'YYYY-MM-DD'` local calendar dates, so travelling between time zones never shifts them.
- Timestamps are `TEXT` ISO-8601 UTC.
- Rows are soft-deleted with `deleted_at`.
- Every table has `created_at` and `updated_at`.

```sql
accounts(id PK, name TEXT NOT NULL, type TEXT CHECK(type IN('bank','cash','wallet','savings','credit','other')),
  opening_balance INTEGER NOT NULL DEFAULT 0, opening_date TEXT NOT NULL, currency TEXT DEFAULT 'INR',
  icon TEXT, color TEXT, sort_order INTEGER, include_in_total INTEGER DEFAULT 1,
  archived_at TEXT, last_reconciled_at TEXT, last_reconciled_balance INTEGER, ...ts)

spaces(id PK, name, icon, color, is_personal INTEGER, archived_at, ...)   -- seeded: 'Personal'

categories(id PK, kind TEXT CHECK(kind IN('expense','income')), parent_id REFERENCES categories NULL,
  name, icon, color, sort_order, is_essential_default INTEGER NULL,
  income_class TEXT NULL CHECK(income_class IN('allowance','family','earned','gift','refund','other')),
  default_account_id NULL, archived_at, ...)          -- 2 levels max (category → subcategory)

people(id PK, name, phone NULL, note, archived_at, ...)   -- for lending/splits

transactions(
  id PK,
  type TEXT NOT NULL CHECK(type IN('expense','income','transfer','adjustment',
        'lend','borrow','repay_in','repay_out','write_off')),
  date TEXT NOT NULL, seq INTEGER NOT NULL,                     -- ordering within a day
  amount INTEGER NOT NULL,          -- cash moved, paise (>0; adjustment signed, ≠0)
  share_amount INTEGER NULL,        -- expense only: my consumption (≤ amount, or > when someone paid for me)
  account_id REFERENCES accounts NULL,        -- NULL only for "someone paid for me"
  to_account_id REFERENCES accounts NULL,     -- transfer only; ≠ account_id
  category_id REFERENCES categories NULL, person_id REFERENCES people NULL,
  space_id REFERENCES spaces NOT NULL DEFAULT 'personal',
  payee TEXT, description TEXT, notes TEXT,
  payment_method TEXT CHECK(IN('upi','cash','debit_card','credit_card','netbanking','wallet','other')) NULL,
  upi_ref TEXT, is_essential INTEGER NULL,
  orig_currency TEXT NULL, orig_amount INTEGER NULL, fx_rate_micros INTEGER NULL,  -- rate×1e6
  recurring_rule_id NULL, recurring_due_date NULL, import_batch_id NULL,
  flagged INTEGER DEFAULT 0, adjustment_reason TEXT NULL,
  created_at, updated_at, deleted_at,
  CHECK (type!='transfer' OR (to_account_id IS NOT NULL AND to_account_id!=account_id)),
  CHECK (type!='adjustment' OR adjustment_reason IS NOT NULL),
  CHECK (type IN('lend','borrow','repay_in','repay_out','write_off') = (person_id IS NOT NULL) OR type='expense'),
  UNIQUE(recurring_rule_id, recurring_due_date))
INDEX (date), (account_id,date), (to_account_id,date), (category_id,date), (person_id), (type,date), (payee)
-- partial indexes WHERE deleted_at IS NULL

splits(id PK, transaction_id REFERENCES transactions ON DELETE CASCADE, person_id, amount INTEGER>0,
  direction TEXT CHECK(IN('owed_to_me','i_owe')))          -- created by split expenses
tags(id PK, name UNIQUE COLLATE NOCASE, color); transaction_tags(transaction_id, tag_id, PK(both))
attachments(id PK, transaction_id, file_name, mime, bytes, sha256, created_at)   -- v1.1, files in Documents/attachments

budgets(id PK, period_key TEXT NULL,      -- NULL = default template; 'YYYY-MM' = override for that month
  scope TEXT CHECK(IN('total','category','account','essential','non_essential')),
  target_id NULL, amount INTEGER NOT NULL CHECK(amount>=0), space_id DEFAULT 'personal',
  UNIQUE(period_key, scope, target_id, space_id))
budget_alerts_sent(period_key, budget_id, threshold, PK(all))    -- prevents repeat alerts

recurring_rules(id PK, template_json, freq TEXT CHECK(IN('daily','weekly','monthly','yearly')),
  interval INTEGER DEFAULT 1, by_day INTEGER NULL, start_date, end_date NULL,
  mode TEXT CHECK(IN('remind','auto_post')) DEFAULT 'remind', is_subscription INTEGER,
  last_generated_through TEXT, paused_at, ...)

templates(id PK, name, template_json, use_count, last_used_at, pinned INTEGER, sort_order)
goals(id PK, name, target_amount, target_date NULL, linked_account_id NULL, archived_at)   -- sinking funds
goal_allocations(id PK, goal_id, date, amount INTEGER (signed), note)                         -- planning only

periods(period_key PK 'YYYY-MM', start_date, end_date, status CHECK(IN('open','closed')),
  closed_at, snapshot_json, snapshot_hash, last_export_at, last_export_fingerprint, reopened_count)
reconciliations(id PK, account_id, date, statement_balance, app_balance, adjustment_tx_id NULL, note)
no_spend_days(date PK, created_at)
payee_rules(payee_norm PK, category_id, account_id NULL, hits INTEGER, last_used_at)  -- learned + manual
audit_log(id PK, entity, entity_id, action CHECK(IN('create','update','delete','restore','reopen','close')),
  before_json, after_json, at)
drafts(key PK, json, updated_at)                -- autosaved quick-entry form
settings(key PK, value_json)                     -- month_start_day=1, theme, accent, lock, notif times...
backup_log(id PK, file_name, created_at, kind CHECK(IN('auto','manual','pre_restore','month_close')),
  shared_at NULL, sha256, schema_version)
saved_filters(id PK, name, filter_json)
```

**How history is preserved:**
- Accounts, categories, spaces and people are **archived, never hard-deleted** while any row references them. They are hidden from pickers but still appear in history, reports and exports.
- Deleting a transaction is a soft delete. It sits in "Recently deleted" for 30 days and is purged on app start after that. Restoring it is audited.
- Renaming a category changes past reports too, which is intended: reports use the current name. The audit log records the old name.
- Migrations are numbered SQL files run inside a transaction at startup. Before running a migration, the app takes an automatic `pre_migration` backup.

---

## Deliverable 5 — Screens (MVP)

**Navigation:** five tabs, `Home · Activity · [＋] · Reports · Plan`.
- The centre ＋ opens Quick Entry as a sheet.
- The avatar at the top-left of Home opens **Me**: Accounts, Categories, People, Export, Backup, Month Close, Settings, Verify data.
- The long-press app icon offers: Add expense, Add income, Transfer, Last template.

| Screen | Purpose / layout | Key actions | Empty / error states |
|---|---|---|---|
| **Onboarding (4 steps)** | Name or greeting → accounts (2 prefilled, e.g. "HDFC" and "Second account", plus an optional Cash wallet), each with an opening balance and the date it applies to → monthly budget (skippable) → optional app lock. Month start defaults to the 1st without asking. | Add or remove accounts; "Try with demo data" | Opening balance may be 0 or negative, with an explanation |
| **Home** | Hero "Today" card: safe-to-spend today, a month-progress ring (day X of N with % of budget), combined balance (privacy-maskable). Below it, configurable widgets: account cards, month income/expense/net, budget progress, projection, category donut, recent 5, upcoming 7 days, backup status. | Tap any figure to drill down; hide or reorder widgets in Edit Home | No transactions: "Log your first expense" CTA. No budget: "Set a budget to see safe-to-spend" |
| **Quick Entry (sheet)** | Type segmented control at top → large amount display (calculator expression, live result) → custom numeric keypad at the bottom, in thumb reach → chip rows: recent and frequent categories (scrolls to full grid), account chip (preselected and **highlighted** with "last used" or "default for Food"), date chip ("Today" by default; Yesterday and a picker) → optional description/payee field with a suggestion line ("Food · based on 6 'Swiggy' entries") → Save. Top 4 templates appear as chips; tapping one **fills** the form visibly, and a long-press saves it immediately with an undo toast showing account and date. | Save, "Save & add another", Split…, More fields (notes, tags, essential, method, UPI ref, currency) | Invalid expression shows an inline error. Amount 0 disables Save. Transfers need two different accounts. Duplicate warning: "Similar ₹80 Food entry at 1:02 pm — save anyway?" |
| **Transaction Detail / Edit** | Every field, its audit history ("edited 2×"), split lines, attachment (v1.1) | Edit, duplicate, delete (with undo toast), "Move to account…" | If the period is closed, a reopen confirmation appears before editing |
| **Activity** | FlashList grouped by day with daily totals. Search bar plus filter chips: type, account, category, tag, amount range, month or range, space. Saved filters. | Swipe right: duplicate. Swipe left: delete with undo. Tap: detail. Multi-select to recategorise. | "No matches. Clear filters" |
| **Account Detail** | Balance (recorded vs last verified, with date), monthly in/out/transfers, history list | Reconcile, edit, archive | Archived banner. Negative balance shown with a "−" sign and a warning icon |
| **Reconcile** | Enter the bank balance → the app shows the difference → shows unverified recent transactions to tick off → if still different, offers "Record adjustment" with a required reason | Save reconciliation | When there is no difference: "Verified ✓ on 11 Oct" |
| **Reports** | Month switcher (‹ Oct 2026 ›) plus range picker. Cards: summary (opening, income, expense, net, other movements, closing), category bars, essential vs non-essential, daily bar chart, largest transactions, accounts, budget vs actual. A "Compare" tab with any two months or a term. | Tap any chart element to see its transactions; Export this period | Empty month: "No transactions in Sep 2026", with zeros shown and percentages marked n/a |
| **Plan** | Budget overview (total, then categories), daily allowance explainer, projection explainer (v1.0 simple), upcoming recurring, goals (v1.1) | Edit budgets, "Can I afford this?" (v1.1) | No budget set: a guided CTA |
| **Budget Editor** | Total amount plus per-category amounts. "Apply to: this month only / every month" | Copy last month | Warning if the category sum exceeds the total (allowed, but flagged) |
| **Categories** | Expense and income tabs, drag to reorder, subcategories nested | Add, rename, icon and colour, archive, set default account, essential flag | Archived section is collapsed |
| **People & Debts** | Per person: net balance ("Rahul owes you ₹200"), history | Settle up (full or partial), copy reminder text, write off | "No one owes anything 🎉" |
| **Export** | Choose Monthly Report or Data Export → period (this month, last month, pick a month, range, all time) → filters (accounts, types) → **preview card** (period, count, income, expense, net, balances, validation ✓) → Generate → share sheet | Share, save to Files | Validation failure blocks export and shows the mismatch details |
| **Backup & Restore** | Last backup (local, and last shared off-device), list of the last 10 automatic backups, "Back up now", "Share backup", "Restore from file…" → preview (date, schema version, counts, balances, checksum ✓) → typed confirmation "REPLACE" | Toggle encryption passphrase | Corrupt file or bad checksum: refuse with a clear reason. Newer schema version: refuse, "Update the app first" |
| **Month Close wizard** | 6-step checklist (D.1) with progress | Lock and export | Can be resumed. Skipped steps are noted in the snapshot |
| **Monthly Recap** | Shareable card (D.3) | Save image | Fewer than 5 transactions: a simpler card |
| **Settings** | Theme (system, light, dark, AMOLED), accent (6 presets), greeting, defaults (account, entry type), notifications (daily time, weekly day, month-end), lock (Face ID, PIN, timeout, privacy mode), month start day, currency display | — | — |
| **Verify my data** | Recomputes every balance and every closed-month snapshot, checks foreign-key and orphan integrity, and runs `PRAGMA integrity_check` | Shows a ✓ list or the discrepancies with links | — |

---

## Deliverable 6 — Financial Calculation Specification

### 6.1 Per-type effects
These rules live in `ledger.ts` as a single table. Every report reads them from there.

| Type | Account balance | Income | Expenses (consumption) | Debts | Budget |
|---|---|---|---|---|---|
| expense | account −`amount` (if account set) | — | +`share_amount ?? amount` | split lines: `owed_to_me` raise a receivable. If paid by someone else (no account), `i_owe` raises a payable. | counts `share` |
| income (class allowance, family, earned, gift, other) | account +amount | +amount | — | — | — |
| income (class **refund**) | account +amount | **not income** | **reduces** that category's expense (net spend) | — | reduces spend |
| transfer | from −amount, to +amount | — | — | — | — |
| adjustment (signed) | account ±amount | — | — | — | — (listed separately as "Adjustments") |
| lend | account −amount | — | — | receivable +amount | — |
| borrow | account +amount | — | — | payable +amount | — |
| repay_in (a friend repays me) | account +amount | **not income** | — | receivable −amount | — |
| repay_out (I repay) | account −amount | — | **not expense** | payable −amount | — |
| write_off (a friend never pays) | none | — | +amount (category Gifts or Bad debt, chosen by the user) | receivable −amount | counts |

**Account balance:**
`Balance(a, asOf) = opening_balance(a) + Σ signed effects of non-deleted rows with date ≤ asOf`.

For ordinary rows this reduces to the user's formula: Opening + Income − Expenses + Transfers In − Transfers Out.

Transactions dated before an account's `opening_date` are rejected. The app explains why and offers to move the opening date earlier, which prevents double counting.

**Combined balance:** Σ over accounts with `include_in_total = 1`, including archived accounts, because their money still counts.

### 6.2 Period summary (financial month; start day 1 for now)

- `Income` = Σ income rows excluding refunds.
- `Expenses` = Σ expense share − Σ refunds + Σ write-offs.
- `Net cash flow` = Income − Expenses.
- `Opening combined` = combined balance as of `start − 1 day`. `Closing combined` = combined balance as of `end`.
- **Other money movements** = (Closing − Opening) − Net cash flow. This is shown broken down as: lent, borrowed, repayments in and out, split amounts fronted or owed, and adjustments. When there are no special transactions it is exactly 0, so `Closing = Opening + Income − Expenses` holds as the spec requires.
- Transfers cancel out in combined figures. Per account they appear as Transfers In and Transfers Out.
- "Personal" totals filter on the space's `is_personal` flag. Until v1.1 every row is Personal.
- Other derived figures:
  - Average daily expenditure = Expenses ÷ days elapsed in the period (to date for the current month, all days for a past month).
  - Highest-spending day = argmax of the daily sum.
  - Count = number of non-deleted rows.

### 6.3 Percent change
- `pct(base, cur)` = `(cur−base)/|base|`.
- If `base = 0 and cur ≠ 0` → "new" or "n/a". If both are 0 → "—".
- The absolute change is always shown. Percentages are rounded to 1 decimal place for display only.

### 6.4 Budgets and daily allowance (today counts as a remaining day)
- `D = end − today + 1`, always ≥ 1 within the period. On the last day, D = 1.
- `Committed` = remaining scheduled recurring expenses (remind mode) dated after today within the period. Deducting them is an **optional** setting, off by default in v1.0.
- `DailyAllowance = max(0, Budget − SpentBeforeToday − Committed) ÷ D`, floored to the paise.
- `SafeToSpendToday = DailyAllowance − SpentToday`. This can go negative and then shows "₹120 over today".
- Spending during the day therefore does not change the allowance until tomorrow, which keeps the number stable and easy to understand.
- Example: budget ₹12,000, spent before today ₹6,000, 10 days left including today → **₹600/day**. This is a unit test.
- Edge cases:
  - Remaining budget < 0 → allowance ₹0 with "Over budget by ₹X".
  - Budget = 0 → allowance ₹0.
  - No budget → the card shows a "Set budget" CTA.
  - Future-dated transactions count only once their date arrives.
  - Viewing a past month shows its final result, not an allowance.
- Alerts fire at 50, 75, 90 and 100% of each budget (configurable). Each alert fires **once per period**, tracked in `budget_alerts_sent`, and is evaluated after every write.

### 6.5 Projection (v1.0 simple, v1.1 range)
- Shown only after **≥ 7 elapsed days and ≥ 5 expense rows** in the period. Otherwise: "Not enough data yet".
- `Projected = Spent + Fixed_remaining + VariableRate × (D − 1) + (variable portion of today's remaining allowance)`. Simplified for v1.0: `Spent + Fixed_remaining + VariableRate × (D − 1)`.
- `VariableRate` = mean daily non-recurring spend over the last min(elapsed, 28) days, excluding rows flagged "one-off" and any single row larger than 3 × the median daily spend.
- v1.1 adds a range: low and high from the 25th and 75th percentile of daily spend.
- The projection is always labelled "Estimate". The explainer shows each term with its value.

### 6.6 Financial months and periods
- `periodFor(date, startDay)`: if `day(date) ≥ effectiveStart(month)` the period starts this month, otherwise it starts the previous month. `effectiveStart` = `min(startDay, daysInMonth)`.
- With a start day of 31, February's period starts on 28 Feb (29 Feb in a leap year).
- The period key is the month it starts in. With start day 1 the periods are simply calendar months. The general function is still unit-tested for days 1, 15, 28, 29, 30 and 31 across leap and non-leap years.
- Changing the start day redefines open periods only. Closed periods keep their stored `start_date` and `end_date`.
- Weeks run Monday to Sunday. A **term** is a named custom range of months.

### 6.7 Money handling
- Parsing works on the string: `"125.5"` → 12550 paise. More than 2 decimals is rejected.
- Expressions (`120+45+30`, `600/3`) are parsed by a tokenizer that handles `+ − × ÷ ( )` on paise. Division rounds half-up to the paise, and the remainder is shown for splits (₹100/3 → ₹33.34 + ₹33.33 + ₹33.33). There is no `eval` and no floating point.
- Display uses en-IN grouping (`₹1,25,000.50`). Decimals are hidden when they are .00. Amounts always carry a sign or icon (− expense, + income, ⇄ transfer), never colour alone.
- Foreign currency: The user enters the original amount and the rate. INR = `round(orig × rate_micros / 1e6)` using BigInt, and the user can override it to match the bank statement. All reports use INR.

---

## Deliverable 7 — Excel Export Design

**Engine:** ExcelJS (`workbook.xlsx.writeBuffer()` → base64 → `expo-file-system` → `expo-sharing`). The output is a genuine OOXML .xlsx, never a CSV.

**File names:** `Finance_2026-10_Report.xlsx`, `Finance_2026-10_Data.xlsx`, `Finance_2026-08-01_to_2026-10-31_Data.xlsx` and `Finance_All_Data_2026-10-11.xlsx`.

### Monthly Report workbook
1. **Cover:**
   - Title, period, generation timestamp, app and schema version, transaction count, and a data fingerprint (SHA-256 of sorted `id|updated_at`, first 12 characters).
   - Totals as app values: Opening, Income, Expenses, Net, Other movements, Closing.
   - An **integrity check cell**, e.g. `=IF(AND(ABS(SUM(tblTx[Income])-C12)<0.005, ...),"✔ OK","✖ MISMATCH")`.
   - The month's close status ("Closed 31 Oct; reopened 2 Nov").
2. **Overview:**
   - Opening, closing, income, expense, net, budget and remaining.
   - Category summary (`SUMIFS` over `tblTx`), account summary, essential vs non-essential.
   - A short month-over-month block.
3. **Transactions:** Excel table `tblTx`, one row per transaction.
   - Columns: ID, Date (a real Excel date, format `dd-mmm-yyyy`), Type, Amount, Income, Expense, Transfer, Category, Subcategory, Account, To account, Person, Payee, Payment method, UPI ref, Description, Notes, Essential, Tags, Space, Original currency or amount, Created, Updated.
   - Each transfer is **one row** with From and To accounts, and its value goes in the Transfer column only, never in Income or Expense.
4. **Expenses:** `tblExp` plus a category and subcategory summary with % of total.
5. **Income:** `tblInc` plus summaries by category, source (payee) and account. Refunds are listed separately.
6. **Accounts:** for each account, opening, income, expenses, transfers in and out, other movements, closing, last reconciled. Closing is computed with a formula from the other columns and cross-checked.
7. **Category Analysis:** totals, % of expenses, previous month, Δ, Δ% (or "n/a"), budget, variance.
8. **Budget vs Actual:** conditional formatting with fill plus a text status (✓ Under / ⚠ Near / ✖ Over): green below 75%, amber from 75% to under 100%, red at 100% or more.
9. **Daily Spending:** one row per day of the period (zero rows included) plus a **Weekly Summary** block.
10. **Month Comparison:** previous month and the same month last year if data exists. Where the baseline is zero, the cell shows "n/a".
11. **Lent & Borrowed** (when any rows exist): per-person opening, new, repaid and outstanding.
12. **Notes & Adjustments:** reconciliation adjustments with reasons, and **edits made after the last export of this period** (from `audit_log`, where `at > periods.last_export_at`).

### Data Export workbook
- A minimal cover sheet, `tblTx` (all fields, including `deleted` = FALSE only), plus the Accounts, Categories, People, Splits, Budgets and Recurring sheets as raw tables.
- Filters: period (month, range or all), accounts and types.

### Formatting
- Money is stored as a numeric **rupee** value (paise ÷ 100 is exact to two decimals in a double).
- Number format uses Indian grouping through a conditional custom format: `[>=10000000]"₹"##\,##\,##\,##0.00;[>=100000]"₹"##\,##\,##0.00;"₹"#,##0.00`. A separate variant is used for signed columns. This limitation is documented in Risks.
- Header rows are frozen, autofilters are on via Excel tables, column widths are set to fit the content, and the accent colour is used for table styles.
- Category colours appear as a narrow coloured cell beside the category name.
- Page setup: A4, landscape for wide sheets, fit to width, header and footer showing the period and page X of Y.

### Charts
- ExcelJS cannot write charts. In **v1.0**, workbooks have no native charts. The data tables are ready for charting, and the app itself has the charts.
- In **v1.1**, `xlsxCharts.ts` will post-process the zip with fflate, adding DrawingML chart parts from a small template set: daily column chart, category bar chart and income-vs-expense chart. If that proves fragile, the fallback is embedding PNG chart images, which ExcelJS supports.

### Validation (the export refuses to run if anything below fails)
1. The engine computes `Summary` for the period.
2. The workbook is built only from the same query result set.
3. The generated buffer is **parsed back** with ExcelJS. The row count, unique IDs (no duplicates), sums per type and per account, and opening and closing balances are all recomputed from the sheet rows.
4. Every value must match the engine **to the paise**. Otherwise the export shows a "Discrepancy found" screen with the differing figures and nothing is shared.

### Re-export and month locking
- Every export updates `periods.last_export_at` and the fingerprint.
- Re-exporting a month whose fingerprint has changed shows "This month changed since your last export on 1 Nov (3 edits)". The new file's cover sheet lists the previous export's fingerprint, and the Notes sheet lists the edits.
- Exporting the same unchanged month again produces an identical file apart from the timestamp. That is acceptable.

---

## Deliverable 8 — Security, Storage and Data Reliability

**Database:**
- `Documents/finance.db` with SQLite WAL, `foreign_keys=ON` and `synchronous=NORMAL` (FULL during restores and migrations).
- Each logical write is one transaction, so an interrupted write rolls back atomically.
- Transaction IDs are generated **when the form opens**, so a double tap triggers `INSERT … ON CONFLICT(id) DO NOTHING` and becomes a no-op. The Save button is also disabled while a write is in flight.

**Draft safety:** the quick-entry form autosaves to `drafts` with a 500 ms debounce. If the app is killed or the phone restarts mid-entry, the next launch offers "Continue your unsaved ₹250 expense?"

**At rest:**
- iOS Data Protection encrypts app files with the device passcode. Expo's default is "complete until first unlock".
- **We do not claim app-level database encryption in v1.0.**
- SQLCipher (expo-sqlite's `useSQLCipher` option, with the key in the Keychain via SecureStore) is a v1.1 option. The trade-off: if the key is lost, the data is lost, and backups mitigate that.

**App lock:**
- Optional Face ID (`expo-local-authentication`) with a PIN fallback. The PIN is stored as a scrypt hash in SecureStore.
- Lock timeout options: immediate, 1 minute or 5 minutes.
- The app shows a blur overlay in the app switcher.
- **Privacy mode** masks balances as ₹•••• until tapped.

**Backups:**
- Format: `Finance_Backup_2026-10-11_2130.fbak`, a zip containing:
  - `manifest.json`: format ID, schema version, app version, created_at, row counts per table, SHA-256 per file, and the summary balances.
  - `data.json`: every table, including soft-deleted rows and the audit log.
  - `attachments/` (v1.1).
- Optional passphrase encryption: scrypt (N=2^15) to derive the key, then XChaCha20-Poly1305. If the passphrase is forgotten, the backup is unrecoverable. The app states this plainly.
- **Automatic backups** run on app open if more than 24 hours have passed and changes exist, at month close, before migrations and before restores. The last 10 are kept in `Documents/backups/`. They are included in the iPhone's iCloud or Finder device backup if the user has that enabled.
- **Off-device:** "Share backup" opens the share sheet (Drive, WhatsApp, email or Files). Home and Settings show "Last off-device backup: N days ago" and warn after 7 days.
- **Restore** works in **replace mode only** (merging is skipped because it risks duplicates):
  1. Validate the zip, manifest, checksums and schema version. If the backup's schema is newer than the app's, refuse.
  2. Show a preview.
  3. Take an automatic `pre_restore` backup of the current data.
  4. Write into a **new database file**, run migrations up and verify the counts and balances against the manifest.
  5. Atomically swap the file in and reload.
  6. If any step fails, keep the old database untouched.

**Signing-expiry safeguard:**
- The build timestamp is embedded at build time.
- From day 5, a banner says "Reinstall from your Mac within 2 days to avoid interruption".
- Reinstalling over the existing app keeps all data. **Never delete the app**: doing so erases its data. The "How to install" guide says this in bold.

**Privacy:** no network calls at all. Analytics and crash SDKs are omitted. No SMS or notification reading (out of scope for privacy and permission reasons; iOS doesn't allow it anyway). No bank credentials.

**Main risks and mitigations:**

| Risk | Mitigation |
|---|---|
| App deleted, so data lost | Automatic backups plus the off-device reminder; the install guide warning |
| Profile expired while away from the Mac | Banner from day 5; optional SideStore on-device refresh, documented as an advanced option |
| Corrupt database | `PRAGMA integrity_check` in Verify; restore from automatic backups |
| Migration bug | Pre-migration backup; migration tests with fixture databases from every past schema version |
| Logic bug in totals | Pure domain module; property tests; Verify recomputes everything; export read-back validation |

---

## Deliverable 9 — Testing Strategy

**Tools:**
- **Jest** (`jest-expo` preset) for domain and service tests.
- **Drizzle on better-sqlite3** in Node for database and integration tests, using the same migrations.
- **fast-check** for property tests.
- **React Native Testing Library** for components.
- **Maestro** (free) for end-to-end flows on the iOS Simulator.
- A Python **openpyxl** script plus optional LibreOffice headless to independently open exported workbooks.

**Mandatory scenario** (`tests/scenarios/mandatory.test.ts`):
- Setup: A opens at ₹10,000 and B at ₹5,000. Then income ₹2,000 into A, an expense of ₹1,000 from A, and a transfer of ₹3,000 from A to B.
- Expected: A = ₹8,000, B = ₹8,000, combined ₹16,000, income ₹2,000, expenses ₹1,000, net ₹1,000, other movements 0, and transfers contribute 0 to income and expense.
- The test asserts all of these through the domain functions, the services on SQLite, the dashboard hook output **and** a generated workbook read back from the file.

**Scenario suite** (each is a test file and a fixture), covering every edge case in spec §16B:
- Moving a transaction to another account. Editing an old row. Deleting and undoing.
- Backdating into the previous month, including a closed one, which requires a reopen.
- Editing a transfer's amount and accounts, then deleting it.
- An empty month. Income only. Expenses only. Over budget. A negative balance.
- Changing an opening balance. Archiving an account or category and checking reports remain unchanged.
- Two identical rows on the same day, both kept.
- Repeated exports, which must be identical apart from metadata.
- Backup round-trip with an equality check across all tables.
- Importing the same file twice: the second import flags every row as a duplicate.
- Lend → partial repay → full repay, with income unchanged throughout.
- Split ₹600 three ways: expense share ₹200, receivable ₹400, then the friend settles.
- Leap years and month boundaries: 29 Feb 2028, transactions on the 31st, start-day variants.
- Recurring generation run twice gives exactly one row per due date (`UNIQUE` constraint).
- A simulated crash mid-transaction (a thrown error) leaves the database unchanged.
- A corrupt or truncated backup or import is rejected with nothing committed.
- Draft restore after the app is killed.
- Allowance cases: the ₹600 example, the last day, a negative remainder, a zero budget, no budget.
- Projection suppressed below 7 days of data.
- Percent change with a zero base gives "n/a".
- Expression parsing: `120+45+30` = 19500 paise, `0.1+0.2` = 30 paise exactly, `100/3` splits correctly.

**Property tests:**
- For random transaction sequences, Σ account balances − Σ opening = Income − Expenses + Other.
- Transfers never change combined totals.
- Recomputing balances from scratch always equals the incremental UI result.
- Export read-back totals always equal the engine's totals.

**Other suites:**
- **Migration tests:** a fixture database from each schema version is migrated to the latest and the counts and balances are verified.
- **UI and E2E tests (Maestro):** onboarding, quick-add under 5 taps, a split, edit with undo, month close, export (file created), backup and restore.
- **Offline:** the app is built with zero networking code (enforced by a lint rule against `fetch` outside dev tooling), and E2E runs in airplane mode on a device.

**Performance targets** (seeded with 10,000 transactions; measured on the Simulator and on the iPhone):

| Measure | Target |
|---|---|
| Cold start to interactive Home | < 1.5 s |
| Save a transaction to UI update | < 100 ms |
| Dashboard recompute | < 50 ms |
| Search or filter | < 150 ms |
| Activity scrolling | 60 fps |
| Monthly report export (≈300 rows) | < 2 s |
| Full data export (10k rows) | < 10 s |
| Backup (10k rows) | < 3 s |

---

## Deliverable 10 — Implementation Roadmap

### Cut line: "Week-1 of daily use" (Phases 0–2)
The user can start logging real money as soon as this ships:
- Accounts, including Cash, with opening balances.
- Default categories, quick entry, transfers, edit, delete with undo.
- Activity list with basic search.
- A simple Home: balances plus this month's income, expense and net.
- **Manual backup and restore.** This ships in week 1 because it is the safety net.
- App lock is optional.

Everything else grows on top of these features without needing data migrations.

| Phase | Features | Depends on | Main modules | Done when |
|---|---|---|---|---|
| **0. Setup & spikes** | Expo project in the project folder, TS strict, lint, Jest, git. Install Xcode. **Spikes:** (a) ExcelJS writes a styled .xlsx on Hermes and it opens in Excel or Numbers; (b) the free-account release build installs and runs on the iPhone; (c) expo-sqlite plus Drizzle migrations work. | — | `app.json`, `package.json`, `src/db/` | All three spikes pass on the real phone, or a fallback is chosen |
| **1. Foundation** | Design system (tokens, type, components), DB schema plus migrations, domain `money` and `period` modules, onboarding, tab shell, settings store | 0 | `src/design/`, `src/db/`, `src/domain/money.ts`, `period.ts`, `app/(onboarding)` | Money and period tests pass; onboarding creates accounts |
| **2. Transactions** | Quick entry (keypad, expression maths, chips, defaults, drafts, duplicate warning), expense, income, transfer and adjustment, edit, delete, undo, Recently deleted, audit log, Activity list plus search, account detail, basic Home, **manual backup and restore** | 1 | `src/services/transactionService.ts`, `ledger.ts`, `app/(tabs)/activity`, `components/QuickEntry/`, `backupService.ts` | **Mandatory scenario green**; edge cases 1–7, 11–15, 23 and 25 green. **the user starts daily use.** |
| **3. Dashboard & reports** | Hero Today card, widgets, drill-downs, Reports month view, charts, compare months, filters plus saved filters, tags, payee suggestions, CSV/XLSX **import** (documented template plus a preset for the user's existing CSV) | 2 | `summary.ts`, `compare.ts`, `suggest.ts`, `importService.ts`, `app/(tabs)/reports` | Every dashboard figure drills down to rows that sum to it (automated); importing April's CSV gives 109 rows and a correct total |
| **4. Budgets** | Total, category and essential budgets with overrides, daily allowance, simple projection, alerts, explainers | 3 | `budget.ts`, `budgetService.ts`, `app/(tabs)/plan` | Allowance and projection tests green, including all edge cases |
| **5. Excel, backups, month close** | Monthly report workbook, data export, preview plus read-back validation, automatic backups plus rotation and encryption, Month Close wizard, reconciliation, month locking and reopening, snapshots, Verify my data, Monthly Recap image | 4 | `src/export/`, `periodService.ts`, `app/close/`, `app/me/export` | Export tests (Deliverable 9) green; workbook opens cleanly in openpyxl, Numbers and Excel; restore round-trip is equal |
| **6. People, splits, recurring** | Lend, borrow, repay, write-off; split at entry plus settle up plus reminder text; recurring rules (remind and auto-post), upcoming list, subscription view; local notifications (daily nudge plus "No spending today", weekly check-in, month-end, budget alerts) | 5 | `debtService.ts`, `split.ts`, `recurrence.ts`, `notificationService.ts` | Edge cases 19 and 22 green; notifications reschedule idempotently |
| **7. Quality & polish** | Performance pass at 10k rows, accessibility audit (Dynamic Type, VoiceOver labels, 44 pt targets, reduced motion), AMOLED theme plus 6 accents, haptics, balance count-up, empty states, long-press icon shortcuts, demo dataset mode, security review, real-device testing | 6 | across the app | All performance targets met; Maestro suite green; zero known accounting bugs |
| **v1.1** | Spaces UI, sinking funds, "Can I afford this?", range forecast, committed-spend deduction, term view, receipts plus attachments in backups, native Excel charts, SQLCipher, overdraft warning, text-parse entry ("250 dinner from A") | v1.0 | — | — |

Each phase ends with:
- `npm test` green.
- New Maestro flows for its screens.
- A release build installed on the iPhone.
- `docs/CHANGELOG.md` updated.

---

## Deliverable 11 — Project Structure, CLAUDE.md and docs

```
finance/
  src/app/                  # expo-router screens (Expo SDK 57 convention)
    (onboarding)/  (tabs)/{index,activity,reports,plan}.tsx
    tx/[id].tsx  tx/new.tsx  account/[id].tsx  close/[period].tsx  me/...
  src/
    design/      tokens.ts (colour light/dark/amoled, type, space, radius, elevation), components/
    domain/      money.ts period.ts ledger.ts summary.ts budget.ts compare.ts insights.ts
                 suggest.ts split.ts recurrence.ts   ← pure, no imports from RN/db
    db/          schema.ts  migrations/0001_init.sql …  client.ts  repositories/
    services/    *Service.ts  (only writers; each write = 1 SQL transaction + audit)
    export/      workbook/monthlyReport.ts dataExport.ts styles.ts validate.ts
    backup/      format.ts crypto.ts restore.ts
    platform/    notify.ts lock.ts files.ts signing.ts haptics.ts
    hooks/       useLiveQuery.ts useMonthSummary.ts …
    demo/        seed.ts (deterministic generator)
  tests/         domain/ db/ services/ scenarios/ export/ fixtures/ e2e/(maestro yaml)
  scripts/       verify_xlsx.py  build-ios.sh
  docs/          PRD.md ARCHITECTURE.md ACCOUNTING_RULES.md SCHEMA.md EXPORT.md TESTING.md
                 ROADMAP.md TRACEABILITY.md INSTALL_IPHONE.md DESIGN_SYSTEM.md CHANGELOG.md
  CLAUDE.md
```

**Proposed `CLAUDE.md` contents:**
1. Stack and commands: `npm test`, `npm run test:e2e`, `npm run typecheck`, `npm run lint`, `./scripts/build-ios.sh` (release build to the device), `python3 scripts/verify_xlsx.py <file>`.
2. **Accounting rules:** a link to `docs/ACCOUNTING_RULES.md`, plus the non-negotiables:
   - Paise integers only.
   - Transfers are never income or expense.
   - Repayments are never income.
   - Balances are derived, not stored.
   - All writes go through services inside one transaction with an audit entry.
   - Soft deletes only.
3. Domain modules must stay pure. Any new figure needs a drill-down and a test.
4. Don't claim a feature works without a passing test plus a device check.
5. Migrations: never edit a shipped migration; add a fixture database for each new schema version.
6. No network calls. No new paid services.

---

## Deliverable 12 — Risks, open items and feature placement

### 12a. Risks

| Risk | Impact | Plan |
|---|---|---|
| 7-day free signing | The app can't open if the user forgets to re-sign | Banner from day 5, a one-command `build-ios.sh`, optional SideStore. |
| ExcelJS on Hermes | Export breaks | Phase 0 spike; fallback is a custom OOXML writer with fflate |
| Indian grouping in Excel | Custom format conditions are limited (2 conditions plus default; negatives need a variant) | Documented formats; signed columns use the variant; tested in Excel and Numbers |
| No native Excel charts in v1.0 | Spec asks for charts "where supported" | Charts live in the app; v1.1 injects chart XML |
| Deleting the app wipes data | Total data loss | Automatic backups, off-device reminder, bold warning in the install guide |
| Scope size | Burnout, quality drops | Strict cut line; v1.1 list |
| iOS limits | No widgets on a free account; background export not possible | Month-end reminder notification only, as the spec allows |

### 12b. Feature placement (main spec §15 plus the addendum)

**MVP (v1.0):**
- Light, dark and AMOLED themes, 6 accents.
- Customisable dashboard: show or hide plus reorder via a list, not drag-on-canvas.
- Templates and favourites, calculator amount field, smart defaults with visible state, duplicate warning.
- UPI payment method plus a UPI ref/payee field, rule-based suggestions with a stated reason, global search plus saved filters.
- Cash wallet plus ATM-withdrawal shortcut (a transfer bank→cash), reconciliation, month close wizard plus locking plus snapshots.
- Monthly Recap image, next-month budget copy-forward, weekly check-in, daily reminder plus no-spend day, gentle streaks.
- Lending, borrowing, splits (Phase 6), recurring plus upcoming list plus subscription tracker.
- Minimal multi-currency, import (template plus the user's CSV preset), automatic backups, audit log, Recently deleted, app lock plus privacy mode, Verify my data.
- Every Excel sheet in H.1–H.9 except native charts.
- Demo dataset mode: stored in a separate `demo.db` with a permanent "DEMO" banner. It never touches real data.

**v1.1:**
- Spaces UI and sinking funds/goals.
- "Can I afford this?" (cheap and useful, first in the queue).
- Forecast range, committed-spend deduction, low-balance warning, term view.
- Receipts plus attachments in backups, native Excel charts, SQLCipher.
- Text-parse quick entry: rule-based and offline; included only if the test corpus parses ≥ 95% correctly.

**Later:**
- Encrypted backup to iCloud Drive or Google Drive via the Files picker. This can be done manually today through the share sheet.
- Receipt OCR (Apple Vision on-device, private but a native module), debt and EMI planner, no-spend challenges, iPad layout.

**Skip:**
- Apple Watch app (needs a paid account in practice; high effort).
- Home-screen widgets (not possible on a free account).
- SMS or notification parsing (privacy concerns, and iOS doesn't allow it).
- Bank connections, AI APIs and cloud sync.

**Additional suggestions:**
- **Payee→category rules learned from history.** High value given that many rows in the existing sheets were "UNKNOWN". Low complexity, local data only. MVP.
- **"Uncategorised" inbox** in month close. MVP.
- **Bulk recategorise** in Activity. MVP.

### 12c. Assumptions made (no need to answer)
- 2 bank accounts plus an optional Cash account at setup.
- A single currency display (INR).
- Weeks start on Monday.
- English UI.
- Essential/non-essential defaults come from the category and can be overridden per transaction.
- Refunds net against category spend.
- Restore runs in replace mode only.

---

## Deliverable 13 — Requirements Traceability Matrix (condensed; the full version goes to `docs/TRACEABILITY.md`)

| Req | Module / screen | DB | Acceptance | Tests |
|---|---|---|---|---|
| §3 Transaction CRUD, duplicate, search, filter, sort | transactionService, Activity, Detail | transactions, tags | Every operation is audited and reflected everywhere | services/tx.test, e2e/tx.yaml |
| §3A Quick entry ≤ 3 taps, keypad, recents | QuickEntry | templates, drafts, payee_rules | Food expense in ≤ 3 taps after the amount | e2e/quick.yaml |
| §3B Integrity, no double insert, undo | services (tx + audit), ON CONFLICT | audit_log | Double tap gives 1 row; crash rolls back | scenarios/integrity |
| §4 Accounts, archive, balances | accountService, Account Detail | accounts | Mandatory scenario | scenarios/mandatory |
| §4B Reconciliation | Reconcile | reconciliations, adjustment rows | Adjustment requires a reason; verified date shown | services/reconcile |
| §5 Categories | Categories | categories | Archiving doesn't change past reports | scenarios/archive |
| §6, §6A Income classes | ledger.ts | categories.income_class | Repayments and refunds are not income | domain/ledger |
| §7 Lending, splits | debtService, People | people, splits | ₹600 split gives expense ₹200 and receivable ₹400 | scenarios/split, lend |
| §8 Monthly report, MoM | summary.ts, compare.ts, Reports | periods | Opening + Net + Other = Closing | property/summary |
| §9 Budgets, allowance, projection, alerts | budget.ts, Plan | budgets, budget_alerts_sent | ₹600/day example; edge cases | domain/budget |
| §10 Dashboard, drill-down, charts | Home, hooks | — | Every drill-down sum equals its figure | services/drilldown |
| §11 Excel report, data export, preview, validation | src/export | periods.last_export_* | Read-back equals the engine; opens in Excel | export/*.test, verify_xlsx.py |
| §12 Offline, persistence, backup, security | backup/, platform/lock | backup_log, settings | Round-trip equality; no network | backup/roundtrip, e2e/offline |
| §13 Recurring | recurrence.ts, recurringService | recurring_rules, UNIQUE(rule, due) | Opening the app twice gives no duplicate | scenarios/recurring |
| §14 Insights | insights.ts | — | Each insight links to its source rows | domain/insights |
| §15, Addendum B Design system, themes, accessibility | src/design | settings | Tokens only; VoiceOver labels on amounts | ui/a11y |
| C1 Month start day | period.ts | settings.month_start_day | Days 28–31 and leap-year tests | domain/period |
| C2 Templates | QuickEntry | templates | Values visible before save; undo | e2e/template |
| C3 Suggestions | suggest.ts | payee_rules | The reason is shown; override works | domain/suggest |
| C4 Spaces | schema now, UI v1.1 | spaces, space_id | Default Personal on every row | db/schema |
| C5 Cash wallet | accountService | accounts.type=cash | ATM shortcut creates a transfer | scenarios/cash |
| C7 Foreign currency | money.ts | orig_* columns | INR from rate with BigInt | domain/fx |
| D1–D4 Month close, lock, recap, plan | periodService, close/ | periods | Reopen logged; snapshot vs recompute | scenarios/close |
| D5–D7 Notifications, no-spend, streaks | notificationService | no_spend_days | Idempotent scheduling | services/notify |
| E Sinking funds, upcoming, subscriptions, afford | v1.1 / recurring | goals, recurring_rules | — | — |
| F2 Expression amounts | money.ts | — | `0.1+0.2` gives exactly 30 paise | domain/money |
| F4 Duplicate warning | transactionService | — | Prompts but doesn't block | services/dupe |
| G1–G5 Automatic backups, snapshot, audit, lock, verify | backup/, Verify | backup_log, audit_log | Verify reports all ✓ on clean data | scenarios/verify |
| H1–H9 Excel additions | export/ | — | Cover integrity cell shows OK | export/sheets |
| §16B 25 edge cases | scenario suite | — | Each case is a named test | tests/scenarios/* |

---

## J. Extra deliverables

**J1. Daily use story**

*Normal day:*
- 1:05 pm, canteen. The user unlocks the phone, taps the app icon (Face ID opens it instantly), then ＋.
- The user types `80` on the keypad. The "Canteen lunch" template chip is top-left. Tapping it fills Food › College meals and the HDFC chip (highlighted "default for Food"), with the date Today. Tap **Save**: a light haptic, then a "Saved ₹80 · Undo" toast. 3 taps, about 3 seconds.
- 6 pm: a ₹600 auto ride shared with 2 friends. ＋ → `600` → Transport › Auto → **Split** → add Rahul and Meera, equal shares → Save. The user's expense is ₹200, and ₹400 is now receivable.
- 9:30 pm notification: "Anything you haven't logged today?" The user either taps through, or chooses "No spending today" on a day with no spend.

*Normal week:* on Sunday at 7 pm, one notification: "This week ₹1,840 vs your usual ₹2,100. ₹5,200 budget left for 20 days (₹260/day). Food is up 18%, mostly Swiggy."

*Month-end (31 Oct):* a "Close October" card appears on Home.
1. **Reconcile:** The user enters the HDFC balance from the bank app; the app is off by ₹20. The user finds the unlogged vending purchase, and the difference becomes ₹0. Cash is counted and verified.
2. **Review:** 3 uncategorised rows, fixed via the suggestions.
3. **Debts:** Rahul still owes ₹200. Copy the reminder text and send it on WhatsApp.
4. **Recurring:** Jio recharge confirmed.
5. **Budget result:** ₹11,400 of ₹12,000 used, Recap shown.
6. **Lock & export:** copy the budget to November, lock October, then tap Export report + backup. The share sheet appears; save to Drive. About 4 minutes in total.

**J2. MVP cut line:** see Deliverable 10. Phases 0–2 come first, so daily use starts as early as possible.

**J3. Visual direction:** **Calm Ledger** (chosen).
- Background: `#F7F5F0` light, `#121416` dark, `#000000` AMOLED.
- Surface cards: `#FFFFFF` / `#1B1E21`.
- Accent: teal `#2F7D78`. Alternate accent presets: indigo, plum, amber, slate blue, forest.
- Semantic colours: income green `#2E7D4F` with a "+" sign and an arrow-down-in icon; expense ink `#B23A3A` with "−"; warning amber `#B7791F` with a ⚠ icon. All are checked for ≥ 4.5:1 contrast and colour-blind safety, and none relies on colour alone.
- Type: Inter with `fontVariant: ['tabular-nums']`. Scale: 12, 14, 16, 20, 28, 40 (hero amount). Weights: 400, 500 and 600.
- Spacing: 4, 8, 12, 16, 24, 32. Radii: 12 for cards, 20 for sheets, 999 for chips. Elevation: a soft single shadow in light mode, a border in dark mode.
- Icons: Phosphor (open-source, consistent).
- Motion: only the balance count-up, sheet transitions and the toast. All respect Reduce Motion.

**J4. Demo dataset** (`src/demo/seed.ts`):
- Deterministic (seeded PRNG), covering 1 Jul to 30 Sep 2026.
- Accounts: "HDFC" opening ₹18,000, "SBI" opening ₹6,500, and Cash opening ₹800.
- About 260 rows modelled on a student's typical spending:
  - Allowance ₹12,000 into HDFC on the 1st, plus a family gift in August.
  - Daily ₹10–₹150 UPI food and snack payments, Blinkit and Swiggy, auto and bus fares.
  - ₹299 monthly Jio recharge (recurring) and an Apple subscription.
  - Two ATM withdrawals (HDFC→Cash) and one HDFC→SBI transfer.
- Edge cases:
  - A ₹600 split with 2 people (one settles, one stays outstanding).
  - A lend of ₹1,000 with a partial repayment of ₹500.
  - A refund.
  - An AED expense at a fixed rate.
  - September goes over budget on Food.
  - A no-income week, 3 no-spend days, identical same-day rows, a reconciliation adjustment of −₹20.
- Budgets: ₹12,000 total, plus Food ₹4,500 and Transport ₹1,200.
- Expected totals per month are hard-coded in `tests/fixtures/demo_expected.json`, so the demo data doubles as an export regression test.

**J5. How to install and test on the iPhone (₹0):**
1. Install **Xcode** from the Mac App Store (free, about 15 GB, roughly an hour). Open it once, then sign in with your Apple ID under Settings › Accounts. This creates a free "Personal Team".
2. On the iPhone, turn on Settings › Privacy & Security › **Developer Mode** (requires a restart).
3. Day-to-day development runs in the **iOS Simulator** (free, no signing, fast reload).
4. To install on the phone:
   - Connect it by USB and trust the computer.
   - Run `./scripts/build-ios.sh`, which runs `npx expo run:ios --device --configuration Release`.
   - The first time, go to iPhone Settings › General › VPN & Device Management and trust your developer certificate.
   - The release build bundles everything, so the phone does not need the Mac afterwards.
5. **Every 7 days**, re-run step 4 (USB, or Wi-Fi once paired in Xcode › Devices). It takes about a minute and **keeps all data**. The app warns you from day 5.
6. ⚠️ **Never delete the app from the phone**: that erases its data. Keep off-device backups.
7. Limits: 7-day expiry, at most 3 sideloaded apps, no widgets, no push notifications (local reminders work), no App Store or TestFlight.
8. Optional upgrade with no code changes: the Apple Developer Program ($99/yr) gives TestFlight builds and widgets. Optional advanced route: SideStore refreshes on the phone over Wi-Fi without the Mac. It is fiddlier to set up.

**J6. Project hygiene:** after approval, create the project folder with `git init`, write the `docs/*.md` files from this plan, and add the `CLAUDE.md` described in Deliverable 11.

---

## Verification (how we will know it works)

- `npm test` runs:
  - the domain, database, service, property and scenario tests, including the **mandatory ₹16,000 scenario**;
  - the export read-back tests;
  - backup round-trip equality;
  - migration fixtures.
- `python3 scripts/verify_xlsx.py Finance_2026-09_Report.xlsx` independently checks, for the demo dataset, that:
  - date cells are real dates and money cells are numeric;
  - there are no duplicate IDs;
  - the totals equal `demo_expected.json`;
  - the integrity cell shows OK.
- Each workbook is also opened manually in Numbers on the Mac and the iPhone, and in Excel (free web version).
- `maestro test tests/e2e` runs on the iOS Simulator for onboarding, quick add, split, edit and undo, month close, export and restore.
- On the real iPhone after each phase:
  - airplane-mode run;
  - force-quit during entry, then check the draft is restored;
  - backup → share to Files → delete the database through the in-app "Reset" (not by deleting the app) → restore → Verify my data shows all ✓.
- Performance: seed 10,000 rows (`npm run seed:perf`) and check every target in Deliverable 9.
