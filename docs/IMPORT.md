# Importing transactions

Settings › Import from a spreadsheet, or the ⤓ button on Reports. CSV and Excel (.xlsx) are supported.
Nothing is saved until you tap **Import** on the preview. The import is then written in one
transaction (all rows or none) and can be undone as a whole from the Import screen.

## Layouts the importer recognises

The header row is found automatically in the first 15 rows, so title rows above it (like
"EXPENSE REPORT" in the Feb workbook) are skipped. Headers are matched case-insensitively.

### 1. Finance template (`Finance_Import_Template.csv`, shared from the Import screen)

| Column | Required | Notes |
|---|---|---|
| `date` | yes | `YYYY-MM-DD` or day-first `DD/MM/YYYY`, `DD/MM/YY`, `5 Apr 2026` |
| `type` | yes | `expense`, `income` or `transfer` |
| `amount` | yes | Positive, up to 2 decimals. `₹`, `Rs.` and commas are fine |
| `account` | yes* | App account name (*one is picked in the preview if missing or unknown) |
| `to account` | transfers | Destination account |
| `category` | no | App category name, e.g. `Food & Dining`, `Allowance`, `Refunds & cashback` |
| `subcategory` | no | e.g. `Cafes` |
| `payee` | no | Who you paid or who paid you |
| `note` | no | Free text |
| `tags` | no | Separated by `;`, e.g. `trip;work` |

Unknown category names fall back to the payee's usual category, else Uncategorised (expenses) or
Other income, and the preview says so.

### 2. Expense sheet (monthly sheets)

`DATE, PLACE, AMOUNT, ACCOUNT, CATEGORY` (April CSV) or `DATE, TIME, PLACE, AMOUNT, CATEGORY`
(Feb workbook). `PLACE` becomes the payee. Free-text categories are mapped by rules
(`src/domain/importer.ts`, `RULES`), for example:

| Sheet category | App category |
|---|---|
| `CREDIT` | **Refunds & cashback** (money in that reduces spending; friends paying back their share) |
| `UNKNOWN` | The payee's usual category (from the app's history and this file), else Uncategorised |
| `BAKERY`, `VENDING MACHINE`, `BUTTERMILK`, `SANDWICH`… | Food & Dining › Snacks |
| `FOOD & DRINKS`, `FOOD`, `LUNCH`… | Food & Dining |
| `TAXI SPLIT` / `AUTO SHARE` / `BUS` | Transport › Taxi / Auto-rickshaw / Bus, tagged `#split` for SPLIT/SHARE |
| `BLINKIT ORDER SPLIT`, `GROCERIES` | Groceries |
| `PRINTING SHOP` | Education › Printing |
| `WASHING MACHINE` | Health & Personal Care › Laundry |
| `JAM ROOM SHARE`, `ENTERTAINMENT` | Entertainment |

Every mapping can be changed in the preview: another expense category, money in (refund or income),
"usual category for each payee", or "don't import".

### 3. Any other spreadsheet

Needs a date column and an `amount` column (or `debit`/`credit` columns). Without a `type` column,
positive amounts are expenses; negative amounts are refused with an explanation, because a minus
sign is ambiguous.

## Rules

- **Exact money.** Amounts are parsed as text into integer paise; spreadsheet numbers are accepted
  only when they are whole paise.
- **Dates are day-first** (Indian style): `05/04/26` is 5 April 2026.
- **TOTAL rows** (`TOTAL`, `Grand total`) are not imported; they are checked against the rows. If
  the TOTAL covers only the first rows (the formula wasn't extended), the preview explains this.
- **Rows that can't be imported** (missing amount, bad date…) are listed with their row number and
  left out; everything else can still be imported.
- **Duplicates.** A row matching an existing transaction (same date, type, amount and payee) is left
  out by default; matching is by count, so three identical ₹10 rows against two existing ones adds
  one. Importing the same file again flags every row and warns that the file was imported before.
- **Rows before an account's opening balance date** go to an archived `<account> · history`
  account that is excluded from the combined total. They count in their month's income, spending
  and reports, but they cannot change today's balance, which the opening balance already reflects.
  In that month's report the cash side shows under "Other money movements → In accounts outside
  your total".
- **Undo** moves every row of the import to Recently deleted (each can still be restored there).
