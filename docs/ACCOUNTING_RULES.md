# Accounting Rules (authoritative)

> Extracted from PLAN.md, Deliverable 6. Any change here must be accompanied by tests.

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

### 6.4a Safe to spend from spending accounts (added 2026-10-29, at the user's request)
When any accounts are chosen as **spending accounts** (Settings › Spending accounts, e.g. HDFC but not the SBI and cash being saved), safe to spend comes from the money in them instead of the budget. Budgets and alerts are unaffected. Code: `domain/budget.ts` `spendingAllowance`; tests: `tests/services/spending.test.ts`.
- `StartBalance` = the chosen accounts at the start of today: opening balances dated up to today, plus every row dated before today. Drills down as a `balance` figure with `startOf: today`.
- `Bills` = every recurring due date not yet recorded or skipped, from the first unhandled one through the end of the period (so a reminder not confirmed yet is still owed), counted by what it takes out of the chosen accounts. A transfer between two chosen accounts takes nothing; income adds, so it isn't a bill. Paused rules don't count.
- `Available = StartBalance − Bills`; `D` as in 6.4.
- `DailyAmount = max(0, Available) ÷ D`, floored to the paise. Fixed for the whole day.
- `MoneyOutToday` = for each row dated today, what it takes out of the chosen accounts in total (incoming money counts as 0, a transfer between two of them as 0). Drills down as an `outflow` figure.
- `SafeToSpendToday = DailyAmount − MoneyOutToday`; it can go negative ("₹120 over today").
- Money coming in today (income, a refund, a transfer from savings) is shared out from tomorrow, when it's part of StartBalance.
- Available < 0 → ₹0 a day, with "Bills due need ₹X more than HDFC has".
- An archived account drops out of the set; when none are left, the budget's allowance (6.4) is used again.
- The Sunday check-in quotes the same Available, D and DailyAmount.

### 6.4b Minimum balance (added 2026-12-01, at the user's request)
An account can have a **minimum balance** the bank requires (`accounts.min_balance`, paise, ≥ 0; migration 0003; set on the account's page). It is money in the account that isn't yours to spend. Code: `domain/ledger.ts` `balances` / `belowMinimum`, `domain/budget.ts` `spendingAllowance`; tests: `tests/services/minBalance.test.ts`.
- **Home's combined balance** = Σ balances of accounts in the total − Σ their minimums (`balances().available`). It drills down as a `balance` figure with `lessMinimums`: opening balances + rows − "Minimum balance kept".
- **Below minimum**: an account in the total whose balance is under its minimum is flagged on Home ("⚠ HDFC is ₹200 below its ₹500 minimum") and in its row. Its shortfall makes the combined balance lower still; it is never clamped.
- **Safe to spend from spending accounts** (6.4a): `Available = StartBalance − Bills − Minimums` of the chosen accounts; the explainer lists each minimum as a line.
- **Unchanged**: account balances, reports (opening and closing balances), exports, backups and their integrity check all use the money actually in the accounts. The budget's daily allowance (6.4) doesn't use balances, so a minimum doesn't change it.
- Changing a minimum changes no past figure, so it isn't blocked by closed months. It is audited.

### 6.4c "Can I afford this?" (v1.1, added 2026-12-05)
Checks an amount spent **today** against whichever safe to spend is in use (6.4a when spending accounts are chosen, otherwise the total budget's 6.4). Nothing is saved. Code: `domain/budget.ts` `affordBase` / `canAfford`; tests: `tests/domain/afford.test.ts`, `tests/services/afford.test.ts`.
- `Left` = what's left for the rest of the month after today's spending so far: `Available − MoneyOutToday` (6.4a) or `Budget − SpentBeforeToday − Committed − SpentToday` (6.4).
- `LeftAfter = Left − Amount`; `D` as in 6.4.
- Verdict:
  - **Fits today** when `Amount ≤ SafeToSpendToday`. Later days are never lowered by it (property-tested).
  - **Later days get less** when it's more than today's safe to spend but `LeftAfter ≥ 0`. The screen shows `max(0, LeftAfter) ÷ (D − 1)` a day, floored to the paisa, next to today's daily amount.
  - **Not this month** when `LeftAfter < 0`; the shortfall is `−LeftAfter`.
- On the last day (`D = 1`) there are no later days: it either fits today or it doesn't.
- The predicted later-day amount is exactly tomorrow's allowance once the purchase is recorded, unless something else changes (money coming in today, a bill, an edit). The service test records the purchase and checks this in both modes.
- "Left" opens the safe-to-spend explainer, whose terms drill down to their rows.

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

