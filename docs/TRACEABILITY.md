# Requirements Traceability

From PLAN.md Deliverable 13. Test paths are under `tests/` (`.test.ts` left off). Maestro flows (`e2e/*.yaml`) run on the Simulator from the Mac; a flow marked *not yet run* was written without a Simulator and hasn't passed there yet.

Last checked against the repository on 2026-12-05.

| Req | Module / screen | DB | Acceptance | Tests |
|---|---|---|---|---|
| §3 Transaction CRUD, duplicate, search, filter, sort | transactionService, Activity, Detail | transactions, tags | Every operation is audited and reflected everywhere | services/transactions, services/organise, e2e/transactions.yaml, e2e/reports.yaml |
| §3A Quick entry ≤ 3 taps, keypad, recents | app/entry, features/entry, entryService | drafts, payee_rules | Food expense in ≤ 3 taps after the amount | services/entry, features/keypad, e2e/quick.yaml (*not yet run*) |
| §3B Integrity, no double insert, undo | services (tx + audit), ON CONFLICT | audit_log | Double tap gives 1 row; crash rolls back | scenarios/integrity, services/transactions |
| §4 Accounts, archive, balances | accountService, Account Detail | accounts | Mandatory scenario; archived accounts keep their history | scenarios/mandatory, scenarios/archive |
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
| §14 Insights | **Not built.** There is no `insights.ts`; Home's top categories and Reports' largest rows and Compare cover part of it, with drill-downs | — | Each insight links to its source rows | none yet |
| §15, Addendum B Design system, themes, accessibility | src/design (a11y.ts: Reduce Motion, VoiceOver, large text) | settings | Tokens only; VoiceOver labels on amounts; icons hidden from VoiceOver; 44 pt targets; layouts checked at the largest text size; count-up off with Reduce Motion | design/contrast, e2e/* |
| Performance (Deliverable 9) | services/ledgerCache, export/xlsxReader, createBackupAsync, Activity paging, dev/perf + scripts/perf.sh | perf.db | Every target at 10,000 rows on the Simulator and the iPhone | services/ledgerCache, export/reader, demo/perf, tests/perf |
| Demo dataset (J4) | demo/seed, state/dataSet | demo.db | Deterministic; never touches real data; banner on every screen | demo/seed (fixture demo_expected.json), e2e/demo.yaml |
| Home Screen quick actions | modules/home-actions, plugins/withHomeActions, features/homeActions | — | Add expense / income / transfer / search, including from a cold start | manual on the iPhone |
| C1 Month start day | period.ts | settings.month_start_day | Days 28–31 and leap-year tests | domain/period |
| C2 Templates | **Not built.** Only the `templates` table exists (it is backed up); there is no screen or service | templates | Values visible before save; undo | none yet |
| C3 Suggestions | suggest.ts | payee_rules | The reason is shown; override works | services/organise, e2e/reports.yaml |
| C4 Spaces | schema now, UI v1.1 | spaces, space_id | Default Personal on every row | db/migrate |
| Import CSV/XLSX (template + the user's sheets) | importer.ts, importService, Import | import_batches, accounts.history_of | a stale TOTAL row is explained; one transaction per import; undo per batch | domain/import, services/import |
| C5 Cash wallet | accountService | accounts.type=cash | An ATM withdrawal is a transfer (no dedicated ATM button: it's saved from the Transfer tab) | scenarios/cash |
| C7 Foreign currency | money.ts `convertToPaise` (no entry screen for it yet) | orig_* columns | INR from rate with BigInt | domain/money |
| D1–D4 Month close, lock, recap, plan | periodService, Close wizard, Recap, domain/recap | periods, budgets (pinned) | Every write to a closed month refused; budgets pinned; reopen logged; snapshot vs recompute | services/period, domain/recap, e2e/close.yaml |
| D5–D7 Notifications, no-spend, streaks | domain/notify.ts, features/notify/scheduler, notifyQueries | no_spend_days | Idempotent scheduling (same plan → no changes); local only, no push entitlement | domain/notify, services/notify, e2e/people.yaml |
| E Sinking funds, upcoming, subscriptions, afford | upcoming + subscriptions: recurringService (v1.0); "Can I afford this?" `/afford`, `affordBase` (v1.1, ACCOUNTING_RULES §6.4c); sinking funds: not built | goals, recurring_rules | Subscriptions show cost per month and year; recurring bills feed the projection; afford uses the same two modes as safe to spend | services/recurring, domain/budget, services/afford, e2e/afford.yaml |
| Minimum balance per account | accountService `setMinBalance`, ledger `belowMinimum`, Home, Account detail | accounts.min_balance (migration 0003) | Home's total leaves minimums out and drills down to them | services/minBalance |
| Low-balance warning (v1.1, ACCOUNTING_RULES §6.4d) | domain/lowBalance, lowBalanceService, recurringService `plannedMoves`, Home card, entry save prompt | — (no migration) | First day under the minimum (or ₹0) in the next 30 days, named and dated; start + steps = balance; the save prompt warns only when a row makes it worse and never blocks | domain/lowBalance, services/lowBalance, features/lowBalanceFormat, e2e/lowbalance.yaml (*not yet run*) |
| Swipe between tabs | features/nav/useTabSwipe | — | Swipes move one tab; ends and other screens ignore them | features/tabSwipe, e2e/swipe.yaml |
| F2 Expression amounts | money.ts | — | `0.1+0.2` gives exactly 30 paise | domain/money |
| F4 Duplicate warning | transactionService | — | Prompts but doesn't block | services/entry |
| G1–G5 Automatic backups, snapshot, audit, lock, verify | backup/policy, features/backup, verifyService, Verify screen | backup_log, audit_log | Verify reports all ✓ on clean data and catches altered rows and snapshots | services/verify, backup/policy, e2e/close.yaml |
| H1–H9 Excel additions | export/reportWorkbook (12 sheets) | — | Cover integrity cell shows OK in Excel and Numbers | export/report.test, verify_xlsx.py |
| §16B 25 edge cases | scenario suite | — | Each case is a named test | scenarios/edgeCases (cases 1–25), with scenarios/mandatory, integrity, archive and cash |

## The 25 edge cases (§16B)

The spec's §16B text isn't in the repository, so the numbering follows the order of the scenario list in PLAN.md Deliverable 9. Each is a named test in `tests/scenarios/edgeCases.test.ts`.

1. Moving a transaction to another account
2. Editing an old row (that month and later balances change, earlier ones don't)
3. Deleting and undoing
4. Backdating into the previous month, and into a closed one only after reopening
5. Editing a transfer's amount and accounts, then deleting it
6. An empty month, income only, expenses only
7. Over budget
8. A negative balance
9. Changing an opening balance
10. Archiving an account and a category leaves reports unchanged
11. Two identical rows on the same day, both kept
12. Repeated exports are identical apart from metadata
13. Backup round-trip equal across all tables
14. Importing the same file twice flags every row as a duplicate
15. Lend → partial repay → full repay, income unchanged
16. ₹600 split three ways, then a friend settles
17. Leap years and month boundaries (29 Feb 2028, the 31st, start days 1–31)
18. Recurring generation run twice gives one row per due date (`UNIQUE` constraint)
19. A crash mid-transaction leaves the database unchanged
20. A corrupt or truncated backup or import is rejected with nothing committed
21. Draft restore after the app is killed (also in `e2e/quick.yaml`)
22. Allowance: the ₹600 example, the last day, a negative remainder, a zero budget, no budget
23. Projection suppressed below 7 days of data
24. Percent change from a zero base shows "n/a"
25. Expression amounts: `120+45+30`, `0.1+0.2`, `100/3`
