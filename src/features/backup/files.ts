/** Backup files on the phone: Documents/backups (included in iCloud/Finder device backups). */
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';

import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

import { createBackup, createBackupAsync, type BackupManifest } from '../../backup/backup';
import { autoBackupDue } from '../../backup/policy';
import type { Ctx } from '../../services/context';
import { dataSet } from '../../state/dataSet';
import { getBackupKey } from './keyStore';

export const KEEP_LOCAL = 10;

function dir(): Directory {
  const d = new Directory(Paths.document, 'backups');
  d.create({ intermediates: true, idempotent: true });
  return d;
}

export type LocalBackup = { name: string; uri: string; size: number; modified: number };

export function listLocalBackups(): LocalBackup[] {
  return dir()
    .list()
    .filter((f): f is File => f instanceof File && f.name.endsWith('.fbak'))
    .map((f) => ({ name: f.name, uri: f.uri, size: f.size ?? 0, modified: f.modificationTime ?? 0 }))
    .sort((a, b) => b.modified - a.modified || b.name.localeCompare(a.name));
}

export type BackupKind = 'manual' | 'auto' | 'pre_restore' | 'pre_migration' | 'month_close';

const PREFIX: Record<BackupKind, string> = {
  manual: 'Finance_Backup_',
  auto: 'Finance_Backup_',
  pre_restore: 'Finance_BeforeRestore_',
  pre_migration: 'Finance_BeforeUpdate_',
  month_close: 'Finance_MonthClose_',
};

type Written = { file: File; manifest: BackupManifest; encrypted: boolean };

const nativeSha256 = async (bytes: Uint8Array) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>));

/**
 * Write a backup into Documents/backups, record it, and keep only the newest KEEP_LOCAL files.
 * Encrypted with the Keychain key when backup encryption is on. Hashed natively (see createBackupAsync).
 */
export async function writeLocalBackup(ctx: Ctx, kind: BackupKind): Promise<Written> {
  // Demo and timing data must never rotate a real backup out of the folder.
  if (dataSet() !== 'real') throw new Error('Backups are off while you’re looking at demo data');
  return save(ctx, kind, await createBackupAsync(ctx, Constants.expoConfig?.version ?? '0', getBackupKey(), nativeSha256));
}

/** Synchronous, for the one place that can't wait: just before a schema migration at launch. */
function writeLocalBackupSync(ctx: Ctx, kind: BackupKind): Written {
  if (dataSet() !== 'real') throw new Error('Backups are off while you’re looking at demo data');
  return save(ctx, kind, createBackup(ctx, Constants.expoConfig?.version ?? '0', getBackupKey()));
}

function save(ctx: Ctx, kind: BackupKind, { bytes, manifest, fileName, encrypted }: ReturnType<typeof createBackup>): Written {
  const name = fileName.replace('Finance_Backup_', PREFIX[kind]);
  const file = new File(dir(), name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  ctx.db.run('INSERT INTO backup_log (id, file_name, created_at, kind, sha256, schema_version) VALUES (?,?,?,?,?,?)', [
    ctx.newId(),
    name,
    manifest.createdAt,
    kind,
    manifest.sha256['data.json'],
    manifest.schemaVersion,
  ]);
  for (const old of listLocalBackups().slice(KEEP_LOCAL)) new File(old.uri).delete();
  return { file, manifest, encrypted };
}

/** On app open: back up if the last one is over 24 hours old and anything changed since. Never throws. */
export async function maybeAutoBackup(ctx: Ctx): Promise<boolean> {
  if (dataSet() !== 'real') return false;
  try {
    const last = ctx.db.get<{ at: string | null }>('SELECT max(created_at) AS at FROM backup_log')?.at ?? null;
    const changed = ctx.db.get<{ at: string | null }>('SELECT max(at) AS at FROM audit_log')?.at ?? null;
    if (!autoBackupDue(last, changed, ctx.now())) return false;
    await writeLocalBackup(ctx, 'auto');
    return true;
  } catch (e) {
    console.warn('Automatic backup failed', e);
    return false;
  }
}

export function markShared(ctx: Ctx, fileName: string): void {
  ctx.db.run('UPDATE backup_log SET shared_at = ? WHERE file_name = ?', [ctx.now(), fileName]);
}

export function lastBackups(ctx: Ctx): { lastLocal: string | null; lastShared: string | null } {
  const r = ctx.db.get<{ lastLocal: string | null; lastShared: string | null }>(
    'SELECT max(created_at) AS lastLocal, max(shared_at) AS lastShared FROM backup_log',
  );
  return { lastLocal: r?.lastLocal ?? null, lastShared: r?.lastShared ?? null };
}

/**
 * Before a schema migration: a normal backup if the old schema can be read as a backup, otherwise
 * a raw copy of the database file (Documents/backups/Finance_BeforeUpdate_v<N>_<stamp>.db). Never throws.
 */
export function backupBeforeMigration(ctx: Ctx, fromVersion: number): void {
  try {
    writeLocalBackupSync(ctx, 'pre_migration');
  } catch (e) {
    console.warn('Pre-update backup failed; copying the database file instead', e);
    try {
      ctx.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const stamp = ctx.now().slice(0, 16).replace('T', '_').replace(':', '');
      new File(Paths.document, 'SQLite', 'finance.db').copy(new File(dir(), `Finance_BeforeUpdate_v${fromVersion}_${stamp}.db`));
    } catch (e2) {
      console.warn('Raw database copy failed too', e2);
    }
  }
}
