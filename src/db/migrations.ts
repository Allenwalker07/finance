/**
 * Schema migrations, applied in order and tracked with PRAGMA user_version.
 * NEVER edit a migration after it has been installed on the phone — add a new one.
 * 0001 shipped to the iPhone on 2026-10-11 and is frozen. 0002 (import batches, Phase 3) shipped on 2026-10-16 and is frozen.
 */
export type Migration = { version: number; name: string; sql: string };

const TS = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL`;

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE spaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, color TEXT,
  is_personal INTEGER NOT NULL DEFAULT 1 CHECK (is_personal IN (0,1)),
  archived_at TEXT, ${TS});

CREATE TABLE accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  type TEXT NOT NULL CHECK (type IN ('bank','cash','wallet','savings','credit','other')),
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (typeof(opening_balance) = 'integer'),
  opening_date TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'INR',
  icon TEXT, color TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
  include_in_total INTEGER NOT NULL DEFAULT 1 CHECK (include_in_total IN (0,1)),
  archived_at TEXT, last_reconciled_at TEXT, last_reconciled_balance INTEGER, ${TS});

CREATE TABLE categories (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  parent_id TEXT REFERENCES categories(id), name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  icon TEXT, color TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
  is_essential_default INTEGER CHECK (is_essential_default IN (0,1)),
  income_class TEXT CHECK (income_class IN ('allowance','family','earned','gift','refund','other')),
  default_account_id TEXT REFERENCES accounts(id),
  archived_at TEXT, ${TS},
  CHECK (kind = 'income' OR income_class IS NULL),
  CHECK (kind = 'expense' OR parent_id IS NOT NULL OR income_class IS NOT NULL));
CREATE INDEX idx_categories_parent ON categories(parent_id);

CREATE TABLE people (
  id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK (length(trim(name)) > 0), phone TEXT, note TEXT,
  archived_at TEXT, ${TS});

CREATE TABLE recurring_rules (
  id TEXT PRIMARY KEY, template_json TEXT NOT NULL,
  freq TEXT NOT NULL CHECK (freq IN ('daily','weekly','monthly','yearly')),
  interval INTEGER NOT NULL DEFAULT 1 CHECK (interval >= 1), by_day INTEGER,
  start_date TEXT NOT NULL, end_date TEXT,
  mode TEXT NOT NULL DEFAULT 'remind' CHECK (mode IN ('remind','auto_post')),
  is_subscription INTEGER NOT NULL DEFAULT 0, last_generated_through TEXT, paused_at TEXT, ${TS});

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('expense','income','transfer','adjustment','lend','borrow','repay_in','repay_out','write_off')),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer'),
  share_amount INTEGER CHECK (share_amount IS NULL OR (typeof(share_amount) = 'integer' AND share_amount >= 0)),
  account_id TEXT REFERENCES accounts(id),
  to_account_id TEXT REFERENCES accounts(id),
  category_id TEXT REFERENCES categories(id),
  person_id TEXT REFERENCES people(id),
  space_id TEXT NOT NULL DEFAULT 'personal' REFERENCES spaces(id),
  payee TEXT, description TEXT, notes TEXT,
  payment_method TEXT CHECK (payment_method IN ('upi','cash','debit_card','credit_card','netbanking','wallet','other')),
  upi_ref TEXT, is_essential INTEGER CHECK (is_essential IN (0,1)),
  orig_currency TEXT, orig_amount INTEGER, fx_rate_micros INTEGER,
  recurring_rule_id TEXT REFERENCES recurring_rules(id), recurring_due_date TEXT,
  import_batch_id TEXT, flagged INTEGER NOT NULL DEFAULT 0, adjustment_reason TEXT,
  ${TS}, deleted_at TEXT,
  CHECK (CASE WHEN type = 'adjustment' THEN amount <> 0 ELSE amount > 0 END),
  CHECK (CASE WHEN type = 'transfer' THEN to_account_id IS NOT NULL AND to_account_id <> account_id ELSE to_account_id IS NULL END),
  CHECK (type IN ('expense','write_off') OR account_id IS NOT NULL),
  CHECK (type <> 'write_off' OR account_id IS NULL),
  CHECK (type = 'expense' OR share_amount IS NULL),
  CHECK (type <> 'expense' OR account_id IS NOT NULL OR share_amount IS NOT NULL),
  CHECK (type <> 'adjustment' OR length(trim(coalesce(adjustment_reason,''))) > 0),
  CHECK (type NOT IN ('lend','borrow','repay_in','repay_out','write_off') OR person_id IS NOT NULL),
  CHECK ((orig_currency IS NULL) = (orig_amount IS NULL) AND (orig_amount IS NULL) = (fx_rate_micros IS NULL)),
  UNIQUE (recurring_rule_id, recurring_due_date));
CREATE INDEX idx_tx_date ON transactions(date) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_account ON transactions(account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_to_account ON transactions(to_account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_category ON transactions(category_id, date) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_person ON transactions(person_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_payee ON transactions(payee COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE INDEX idx_tx_deleted ON transactions(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE splits (
  id TEXT PRIMARY KEY, transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id),
  amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer' AND amount > 0),
  direction TEXT NOT NULL CHECK (direction IN ('owed_to_me','i_owe')));
CREATE INDEX idx_splits_tx ON splits(transaction_id);
CREATE INDEX idx_splits_person ON splits(person_id);

CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT);
CREATE TABLE transaction_tags (
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id));

CREATE TABLE attachments (
  id TEXT PRIMARY KEY, transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE budgets (
  id TEXT PRIMARY KEY, period_key TEXT,
  scope TEXT NOT NULL CHECK (scope IN ('total','category','account','essential','non_essential')),
  target_id TEXT, amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer' AND amount >= 0),
  space_id TEXT NOT NULL DEFAULT 'personal' REFERENCES spaces(id), ${TS},
  CHECK ((scope IN ('category','account')) = (target_id IS NOT NULL)));
CREATE UNIQUE INDEX uq_budgets ON budgets(coalesce(period_key,''), scope, coalesce(target_id,''), space_id);
CREATE TABLE budget_alerts_sent (period_key TEXT NOT NULL, budget_id TEXT NOT NULL, threshold INTEGER NOT NULL,
  sent_at TEXT NOT NULL, PRIMARY KEY (period_key, budget_id, threshold));

CREATE TABLE templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, template_json TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0, last_used_at TEXT, pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0, ${TS});

CREATE TABLE goals (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  target_date TEXT, linked_account_id TEXT REFERENCES accounts(id), archived_at TEXT, ${TS});
CREATE TABLE goal_allocations (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id), date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer' AND amount <> 0), note TEXT, created_at TEXT NOT NULL);

CREATE TABLE periods (
  period_key TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at TEXT, snapshot_json TEXT, snapshot_hash TEXT,
  last_export_at TEXT, last_export_fingerprint TEXT, reopened_count INTEGER NOT NULL DEFAULT 0);

CREATE TABLE reconciliations (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), date TEXT NOT NULL,
  statement_balance INTEGER NOT NULL, app_balance INTEGER NOT NULL,
  adjustment_tx_id TEXT REFERENCES transactions(id), note TEXT, created_at TEXT NOT NULL);

CREATE TABLE no_spend_days (date TEXT PRIMARY KEY, created_at TEXT NOT NULL);

CREATE TABLE payee_rules (
  payee_norm TEXT PRIMARY KEY, category_id TEXT REFERENCES categories(id), account_id TEXT REFERENCES accounts(id),
  hits INTEGER NOT NULL DEFAULT 0, manual INTEGER NOT NULL DEFAULT 0, last_used_at TEXT);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create','update','delete','restore','purge','reopen','close')),
  before_json TEXT, after_json TEXT, at TEXT NOT NULL);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id, at);
CREATE INDEX idx_audit_at ON audit_log(at);

CREATE TABLE drafts (key TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, filter_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE backup_log (
  id TEXT PRIMARY KEY, file_name TEXT NOT NULL, created_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('auto','manual','pre_restore','pre_migration','month_close')),
  shared_at TEXT, sha256 TEXT NOT NULL, schema_version INTEGER NOT NULL);
`,
  },
  {
    version: 2,
    name: 'import_batches',
    sql: `
CREATE TABLE import_batches (
  id TEXT PRIMARY KEY, file_name TEXT NOT NULL, file_sha256 TEXT NOT NULL, preset TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0), created_at TEXT NOT NULL, undone_at TEXT);
CREATE INDEX idx_tx_import_batch ON transactions(import_batch_id) WHERE import_batch_id IS NOT NULL;
-- Imported rows dated before an account's opening balance go to an archived "history" account
-- that is excluded from totals, so they count in old months' reports without changing today's balance.
ALTER TABLE accounts ADD COLUMN history_of TEXT REFERENCES accounts(id);
CREATE INDEX idx_tx_tags_tag ON transaction_tags(tag_id);
`,
  },
  {
    version: 3,
    name: 'account_min_balance',
    sql: `
-- The bank's required minimum balance (paise). Left out of Home's combined balance and safe to spend.
ALTER TABLE accounts ADD COLUMN min_balance INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(min_balance) = 'integer' AND min_balance >= 0);
`,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
