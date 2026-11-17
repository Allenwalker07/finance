#!/usr/bin/env python3
"""Independent check of an exported workbook using openpyxl (not ExcelJS).

Usage: python3 -I scripts/verify_xlsx.py <file.xlsx> [more.xlsx ...]

For every workbook: opens as a real xlsx; the Transactions sheet has the tblTx table and a frozen
header; dates are real dates; money cells are numbers; IDs are unique.
For a Monthly Report (it has an Overview sheet): the cover's integrity cell says OK, and the cover's
totals equal the sums recomputed here from the Transactions rows, to the paisa:
  Income = sum(Income), Expenses = sum(Expense),
  Other = sum(Other movement) + opening balances added,
  Opening + Income - Expenses + Other = Closing.
Each account on the Accounts sheet: Opening + In - Out ... = Closing (the sheet's formula), and
the formula's cached value equals the app's closing.
"""
import sys
from collections import Counter
from datetime import datetime
from decimal import Decimal

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl is not installed: python3 -m venv .venv && .venv/bin/pip install openpyxl")

MONEY = ["Amount", "Income", "Expense", "Transfer", "Other movement"]


def paise(v):
    return int((Decimal(str(v)) * 100).to_integral_value())


def check(path: str) -> list:
    errors = []
    wb = openpyxl.load_workbook(path)  # formulas as written
    values = openpyxl.load_workbook(path, data_only=True)  # cached results
    ws = wb["Transactions"]
    if ws.freeze_panes != "A2":
        errors.append(f"Transactions header not frozen (freeze_panes={ws.freeze_panes})")
    rows = list(ws.iter_rows(min_row=1, values_only=True))
    header = list(rows[0])
    col = {name: i for i, name in enumerate(header) if name}
    data = [r for r in rows[1:] if r[col["ID"]]]
    if data and "tblTx" not in ws.tables:
        errors.append("Excel table tblTx missing")
    ids = Counter(r[col["ID"]] for r in data)
    dupes = [i for i, n in ids.items() if n > 1]
    if dupes:
        errors.append(f"duplicate IDs: {dupes}")
    sums = Counter()
    for r in data:
        rid = r[col["ID"]]
        if not isinstance(r[col["Date"]], datetime):
            errors.append(f"{rid}: date is {type(r[col['Date']]).__name__}, not a date")
        for m in MONEY:
            if m not in col:
                continue
            v = r[col[m]]
            if not isinstance(v, (int, float)):
                errors.append(f"{rid}: {m} is not numeric ({v!r})")
            else:
                sums[m] += paise(v)
    print(f"{path}: {len(data)} rows; " + ", ".join(f"{k}=₹{Decimal(v) / 100}" for k, v in sums.items()))

    if "Overview" in wb.sheetnames:  # a Monthly Report (the data export has no Overview)
        cover = {r[0]: r[1] for r in values["Cover"].iter_rows(values_only=True) if r and r[0]}
        need = ["Opening balance", "Income", "Expenses", "Other money movements", "of which opening balances added", "Closing balance", "Integrity check"]
        missing = [k for k in need if k not in cover]
        if missing:
            errors.append(f"cover is missing {missing}")
        else:
            if cover["Integrity check"] != "✔ OK":
                errors.append(f"integrity cell says {cover['Integrity check']!r}")
            c = {k: paise(cover[k]) for k in need[:-1]}
            if c["Income"] != sums["Income"]:
                errors.append(f"cover income {c['Income']} != rows {sums['Income']}")
            if c["Expenses"] != sums["Expense"]:
                errors.append(f"cover expenses {c['Expenses']} != rows {sums['Expense']}")
            if c["Other money movements"] != sums["Other movement"] + c["of which opening balances added"]:
                errors.append("cover other movements != rows + opening balances added")
            if c["Opening balance"] + c["Income"] - c["Expenses"] + c["Other money movements"] != c["Closing balance"]:
                errors.append("opening + income - expenses + other != closing")
        acc = values["Accounts"]
        for r in acc.iter_rows(min_row=4, values_only=True):
            if not r[0] or not isinstance(r[3], (int, float)):
                continue
            o, i, e, tin, tout, oth, closing, app = (paise(x) for x in r[3:11])
            if o + i - e + tin - tout + oth != closing or closing != app or r[11] != "✔":
                errors.append(f"account {r[0]}: columns don't add up to closing")
    return errors


def main(paths) -> int:
    failed = False
    for p in paths:
        errs = check(p)
        for e in errs:
            print("FAIL:", e)
        print("OK" if not errs else "FAILED")
        failed = failed or bool(errs)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
