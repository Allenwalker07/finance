# Requirements Traceability

## Deliverable 13 — Requirements Traceability Matrix (condensed; the full version goes to `docs/TRACEABILITY.md`)

| Req | Module / screen | DB | Acceptance | Tests |
|---|---|---|---|---|
| §3 Transaction CRUD, duplicate, search, filter, sort | transactionService, Activity, Detail | transactions, tags | Every operation is audited and reflected everywhere | services/transactions, services/organise, e2e/transactions.yaml, e2e/reports.yaml |
| §3A Quick entry ≤ 3 taps, keypad, recents | QuickEntry | templates, drafts, payee_rules | Food expense in ≤ 3 taps after the amount | e2e/quick.yaml |
| §3B Integrity, no double insert, undo | services (tx + audit), ON CONFLICT | audit_log | Double tap gives 1 row; crash rolls back | scenarios/integrity |
| §4 Accounts, archive, balances | accountService, Account Detail | accounts | Mandatory scenario | scenarios/mandatory |
| §4B Reconciliation | reconcileService, Reconcile screen, Account detail | reconciliations, adjustment rows | Adjustment requires a reason; verified date shown; refused in a closed month | services/period (reconciliation), e2e/close.yaml |
| §5 Categories | Categories | categories | Archiving doesn't change past reports | scenarios/archive |
| §6, §6A Income classes | ledger.ts | categories.income_class | Repayments and refunds are not income | domain/ledger |
| §7 Lending, splits | domain/split.ts, ledger.debtEffects, peopleService, Split sheet, People, Person, Debt | people, splits | ₹600 split gives expense ₹200 and receivable ₹400; lend → partial → full repay leaves income at ₹0; splits must add up | domain/split, services/people, features/splitForm, e2e/people.yaml |
| §8 Monthly report, MoM | summary.ts, compare.ts, Reports | periods | Opening + Net + Other = Closing | domain/summary (property), services/drilldown, e2e/reports.yaml |
| §9 Budgets, allowance, projection, alerts | budget.ts, budgetService, budgetAlertService, planQueries, Plan, Budget Editor, explainer | budgets, budget_alerts_sent | ₹600/day example; edge cases; each alert once per period; every Plan figure drills down | domain/budget, services/budget, features/planFormat, e2e/plan.yaml |
| §9 Safe to spend from spending accounts (ACCOUNTING_RULES §6.4a, user request 2026-10-29) | budget.ts `spendingAllowance`, spendingService, recurringService `billsDue`, format `safeToSpendView`, Home, Plan, explainer, Settings › Spending accounts, Sunday check-in | settings `spending_accounts` (no migration) | HDFC-only example; transfers inside the set; confirmed bills; bills over balance; opened today; audited; drill-downs on Home and Plan | services/spending, e2e/spending.yaml |
| §10 Dashboard, drill-down, charts | Home, hooks | — | Every drill-down sum equals its figure | services/drilldown, domain/summary, e2e/reports.yaml |
| §11 Excel report, data export, preview, validation | src/export, exportQueries, Export screen | periods.last_export_* | Read-back equals the engine to the paisa; tampered files refused; opens in Excel and Numbers with the integrity cell OK | export/report.test, verify_xlsx.py (openpyxl), e2e/close.yaml |
| §12 Offline, persistence, backup, security | backup/ (crypto, policy), features/backup, Keychain key, features/lock (app lock), lint rule against network APIs, docs/SECURITY.md | backup_log, settings | Round-trip equality; encrypted backups refuse a wrong passphrase or any changed byte; no network; lock re-asks after the chosen time away | backup/backup.test, backup/policy.test, features/lock.test, e2e/close.yaml, e2e/demo.yaml |
| §13 Recurring | domain/recurrence.ts, recurringService, Recurring screens | recurring_rules, UNIQUE(rule, due) | Running auto-post twice gives no duplicate; never posts into a closed month; reminders confirm or skip once | domain/recurrence, services/recurring, e2e/people.yaml |
| §14 Insights | insights.ts | — | Each insight links to its source rows | domain/insights |
| §15, Addendum B Design system, themes, accessibility | src/design (a11y.ts: Reduce Motion, VoiceOver, large text) | settings | Tokens only; VoiceOver labels on amounts; icons hidden from VoiceOver; 44 pt targets; layouts checked at the largest text size; count-up off with Reduce Motion | design/contrast, e2e/* |
| Performance (Deliverable 9) | services/ledgerCache, export/xlsxReader, createBackupAsync, Activity paging, dev/perf + scripts/perf.sh | perf.db | Every target at 10,000 rows on the Simulator and the iPhone | services/ledgerCache, export/reader, demo/perf, tests/perf |
| Demo dataset (J4) | demo/seed, state/dataSet | demo.db | Deterministic; never touches real data; banner on every screen | demo/seed (fixture demo_expected.json), e2e/demo.yaml |
| Home Screen quick actions | modules/home-actions, plugins/withHomeActions, features/homeActions | — | Add expense / income / transfer / search, including from a cold start | manual on the iPhone |
| C1 Month start day | period.ts | settings.month_start_day | Days 28–31 and leap-year tests | domain/period |
| C2 Templates | QuickEntry | templates | Values visible before save; undo | e2e/template |
| C3 Suggestions | suggest.ts | payee_rules | The reason is shown; override works | services/organise, e2e/reports.yaml |
| C4 Spaces | schema now, UI v1.1 | spaces, space_id | Default Personal on every row | db/schema |
| Import CSV/XLSX (template + the user's sheets) | importer.ts, importService, Import | import_batches, accounts.history_of | a stale TOTAL row is explained; one transaction per import; undo per batch | domain/import, services/import |
| C5 Cash wallet | accountService | accounts.type=cash | ATM shortcut creates a transfer | scenarios/cash |
| C7 Foreign currency | money.ts | orig_* columns | INR from rate with BigInt | domain/fx |
| D1–D4 Month close, lock, recap, plan | periodService, Close wizard, Recap, domain/recap | periods, budgets (pinned) | Every write to a closed month refused; budgets pinned; reopen logged; snapshot vs recompute | services/period, domain/recap, e2e/close.yaml |
| D5–D7 Notifications, no-spend, streaks | domain/notify.ts, features/notify/scheduler, notifyQueries | no_spend_days | Idempotent scheduling (same plan → no changes); local only, no push entitlement | domain/notify, services/notify, e2e/people.yaml |
| E Sinking funds, upcoming, subscriptions, afford | upcoming + subscriptions: recurringService (v1.0); funds and afford: v1.1 | goals, recurring_rules | Subscriptions show cost per month and year; recurring bills feed the projection | services/recurring, domain/budget |
| F2 Expression amounts | money.ts | — | `0.1+0.2` gives exactly 30 paise | domain/money |
| F4 Duplicate warning | transactionService | — | Prompts but doesn't block | services/dupe |
| G1–G5 Automatic backups, snapshot, audit, lock, verify | backup/policy, features/backup, verifyService, Verify screen | backup_log, audit_log | Verify reports all ✓ on clean data and catches altered rows and snapshots | services/verify, backup/policy, e2e/close.yaml |
| H1–H9 Excel additions | export/reportWorkbook (12 sheets) | — | Cover integrity cell shows OK in Excel and Numbers | export/report.test, verify_xlsx.py |
| §16B 25 edge cases | scenario suite | — | Each case is a named test | tests/scenarios/* |

---

