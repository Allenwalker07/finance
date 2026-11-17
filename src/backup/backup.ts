/**
 * Complete application backup (not an Excel export): every table, including soft-deleted rows and
 * the audit log, in a zip with a manifest, schema version and SHA-256 checksum.
 *
 * Restore = replace. It validates the file first, then replaces all data inside ONE database
 * transaction and re-verifies counts and balances against the manifest before committing — any
 * mismatch rolls back and the existing data is untouched. Merging is deliberately not offered
 * (it is the main source of duplicate records).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { balances } from '../domain/ledger';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import { schemaVersion } from '../db/migrate';
import type { Db, SqlValue } from '../db/types';
import { audit, type Ctx } from '../services/context';
import { loadLedger } from '../services/transactionService';
import { encryptBackup, isEncryptedBackup, type BackupKey } from './crypto';

export const BACKUP_FORMAT = 'finance-backup';
export const BACKUP_FORMAT_VERSION = 1;

/** Insert order respects foreign keys (FKs are also deferred during restore). */
export const BACKUP_TABLES = [
  'settings',
  'spaces',
  'accounts',
  'categories',
  'people',
  'recurring_rules',
  'transactions',
  'splits',
  'tags',
  'transaction_tags',
  'attachments',
  'budgets',
  'budget_alerts_sent',
  'templates',
  'goals',
  'goal_allocations',
  'periods',
  'reconciliations',
  'no_spend_days',
  'payee_rules',
  'audit_log',
  'saved_filters',
  'backup_log',
  'import_batches',
] as const;

export interface BackupSummary {
  combinedBalance: number;
  transactionCount: number;
  accounts: { id: string; name: string; balance: number }[];
  firstDate: string | null;
  lastDate: string | null;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  counts: Record<string, number>;
  sha256: { 'data.json': string };
  summary: BackupSummary;
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

/** The file is a passphrase-protected backup: ask for the passphrase, then `decryptBackup` and parse again. */
export class EncryptedBackupError extends BackupError {
  constructor() {
    super('This backup is protected with a passphrase.');
    this.name = 'EncryptedBackupError';
  }
}

function summarizeDb(db: Db): BackupSummary {
  const { accounts, txs } = loadLedger(db);
  const bal = balances(accounts, txs);
  const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM accounts').map((a) => [a.id, a.name]));
  const range = db.get<{ first: string | null; last: string | null }>(
    'SELECT min(date) AS first, max(date) AS last FROM transactions WHERE deleted_at IS NULL',
  );
  return {
    combinedBalance: bal.combined,
    transactionCount: txs.length,
    accounts: accounts.map((a) => ({ id: a.id, name: names.get(a.id) ?? '', balance: bal.byAccount.get(a.id) ?? 0 })),
    firstDate: range?.first ?? null,
    lastDate: range?.last ?? null,
  };
}

type BackupResult = { bytes: Uint8Array; manifest: BackupManifest; fileName: string; encrypted: boolean };

/** Every table plus the summary, read in one transaction so they form a consistent snapshot. */
function snapshot(ctx: Ctx): { dataBytes: Uint8Array; counts: Record<string, number>; summary: BackupSummary } {
  const data: Record<string, Record<string, SqlValue>[]> = {};
  const counts: Record<string, number> = {};
  const summary = ctx.db.transaction((db) => {
    for (const t of BACKUP_TABLES) {
      data[t] = db.all<Record<string, SqlValue>>(`SELECT * FROM ${t}`);
      counts[t] = data[t].length;
    }
    return summarizeDb(db);
  });
  return { dataBytes: strToU8(JSON.stringify({ tables: data })), counts, summary };
}

function finish(ctx: Ctx, appVersion: string, key: BackupKey | null | undefined, snap: ReturnType<typeof snapshot>, dataSha256: string): BackupResult {
  const createdAt = ctx.now();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: schemaVersion(ctx.db),
    appVersion,
    createdAt,
    counts: snap.counts,
    sha256: { 'data.json': dataSha256 },
    summary: snap.summary,
  };
  // Level 1: on the phone's JavaScript engine level 6 took a second longer at 10,000 rows for a
  // slightly smaller file.
  const plain = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)), 'data.json': snap.dataBytes }, { level: 1 });
  const stamp = createdAt.slice(0, 16).replace('T', '_').replace(':', '');
  return { bytes: key ? encryptBackup(plain, key) : plain, manifest, fileName: `Finance_Backup_${stamp}.fbak`, encrypted: !!key };
}

/** A complete backup. With `key`, the zip is encrypted (see crypto.ts); the manifest is then inside it. */
export function createBackup(ctx: Ctx, appVersion: string, key?: BackupKey | null): BackupResult {
  const snap = snapshot(ctx);
  return finish(ctx, appVersion, key, snap, bytesToHex(sha256(snap.dataBytes)));
}

/**
 * The same backup, hashed by `digest` (the phone's native SHA-256: the pure-JS one took 5 s for
 * 10,000 rows on Hermes, the native one 9 ms). The data is still read synchronously, in one snapshot.
 */
export async function createBackupAsync(ctx: Ctx, appVersion: string, key: BackupKey | null | undefined, digest: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<BackupResult> {
  const snap = snapshot(ctx);
  return finish(ctx, appVersion, key, snap, bytesToHex(await digest(snap.dataBytes)));
}

export interface ParsedBackup {
  manifest: BackupManifest;
  tables: Record<string, Record<string, SqlValue>[]>;
}

/** Validate a backup file completely without touching the database. Throws BackupError with a readable reason. */
export function parseBackup(bytes: Uint8Array): ParsedBackup {
  if (isEncryptedBackup(bytes)) throw new EncryptedBackupError();
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new BackupError('This file is not a Finance backup (it could not be opened as a backup archive).');
  }
  if (!files['manifest.json'] || !files['data.json']) throw new BackupError('This file is not a Finance backup (manifest or data missing).');
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(files['manifest.json']));
  } catch {
    throw new BackupError('The backup manifest is damaged.');
  }
  if (manifest.format !== BACKUP_FORMAT) throw new BackupError('This file is not a Finance backup.');
  if (manifest.formatVersion > BACKUP_FORMAT_VERSION || manifest.schemaVersion > LATEST_SCHEMA_VERSION)
    throw new BackupError('This backup was made by a newer version of the app. Update the app first.');
  const digest = bytesToHex(sha256(files['data.json']));
  if (digest !== manifest.sha256?.['data.json']) throw new BackupError('The backup is damaged: its checksum does not match. Nothing was changed.');
  let tables: Record<string, Record<string, SqlValue>[]>;
  try {
    tables = JSON.parse(strFromU8(files['data.json'])).tables;
  } catch {
    throw new BackupError('The backup data is damaged.');
  }
  for (const t of BACKUP_TABLES) {
    const n = tables[t]?.length ?? 0;
    if (n !== (manifest.counts[t] ?? 0)) throw new BackupError(`The backup is incomplete (${t}: expected ${manifest.counts[t]}, found ${n}).`);
  }
  return { manifest, tables };
}

/**
 * Replace all data with the backup's. Atomic: on any failure (constraint, count or balance
 * mismatch) everything rolls back and the current data stays exactly as it was.
 */
export function restoreBackup(ctx: Ctx, parsed: ParsedBackup): BackupSummary {
  const { manifest, tables } = parsed;
  return ctx.db.transaction((db) => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of [...BACKUP_TABLES].reverse()) db.run(`DELETE FROM ${t}`);
    for (const t of BACKUP_TABLES) {
      const columns = new Set(db.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name));
      for (const row of tables[t] ?? []) {
        const cols = Object.keys(row).filter((c) => columns.has(c)); // tolerate columns added by later migrations
        db.run(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => row[c]));
      }
      const n = db.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)!.n;
      if (n !== (manifest.counts[t] ?? 0)) throw new BackupError(`Restore check failed for ${t}; nothing was changed.`);
    }
    const restored = summarizeDb(db);
    if (restored.combinedBalance !== manifest.summary.combinedBalance || restored.transactionCount !== manifest.summary.transactionCount)
      throw new BackupError('Restored balances do not match the backup; nothing was changed.');
    audit(db, ctx, 'backup', manifest.createdAt, 'restore', null, { createdAt: manifest.createdAt, counts: manifest.counts });
    return restored;
  });
}

export { summarizeDb };
