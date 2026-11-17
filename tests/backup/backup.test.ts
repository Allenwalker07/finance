import { sha256 } from '@noble/hashes/sha2.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { BACKUP_TABLES, BackupError, createBackup, createBackupAsync, EncryptedBackupError, parseBackup, restoreBackup } from '../../src/backup/backup';
import { decryptBackup, deriveBackupKey, isEncryptedBackup, WrongPassphraseError } from '../../src/backup/crypto';
import { completeOnboarding } from '../../src/services/onboardingService';
import { createTx, deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function populated() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'SBI', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const [A, B] = ctx.db.all<{ id: string }>('SELECT id FROM accounts ORDER BY sort_order').map((a) => a.id);
  createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-10-01', amount: 1_200_000, accountId: A, categoryId: categoryId(ctx, 'Allowance') });
  createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-03', amount: 8_000, accountId: A, categoryId: categoryId(ctx, 'College meals'), description: 'Canteen' });
  createTx(ctx, { id: ctx.newId(), type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: A, toAccountId: B });
  const gone = ctx.newId();
  createTx(ctx, { id: gone, type: 'expense', date: '2026-10-05', amount: 999, accountId: B, categoryId: categoryId(ctx, 'Snacks') });
  deleteTx(ctx, gone);
  return ctx;
}

const dump = (ctx: ReturnType<typeof testCtx>, exclude: string[] = []) =>
  Object.fromEntries(
    BACKUP_TABLES.filter((t) => !exclude.includes(t)).map((t) => [t, ctx.db.all(`SELECT * FROM ${t} ORDER BY rowid`)]),
  );

describe('backup round trip', () => {
  it('restores every table exactly, including deleted rows and history', () => {
    const src = populated();
    const { bytes, manifest, fileName } = createBackup(src, '1.0.0');
    expect(fileName).toMatch(/^Finance_Backup_\d{4}-\d{2}-\d{2}_\d{4}\.fbak$/);
    expect(manifest.summary.combinedBalance).toBe(1_500_000 + 1_200_000 - 8_000);
    expect(manifest.summary.transactionCount).toBe(3);

    const dst = testCtx(); // fresh install on a "new phone"
    const restored = restoreBackup(dst, parseBackup(bytes));
    expect(restored.combinedBalance).toBe(manifest.summary.combinedBalance);
    expect(dump(dst, ['audit_log'])).toEqual(dump(src, ['audit_log']));
    // the audit log keeps all original history plus one "restore" entry
    expect(dst.db.get<{ n: number }>('SELECT count(*) n FROM audit_log')!.n).toBe(manifest.counts.audit_log + 1);
  });

  it('replaces rather than merges: restoring twice never duplicates', () => {
    const src = populated();
    const parsed = parseBackup(createBackup(src, '1.0.0').bytes);
    const dst = testCtx();
    restoreBackup(dst, parsed);
    restoreBackup(dst, parsed);
    expect(dst.db.get<{ n: number }>('SELECT count(*) n FROM transactions')!.n).toBe(4);
  });
});

describe('backup validation (nothing changes on failure)', () => {
  const rezip = (bytes: Uint8Array, edit: (files: Record<string, Uint8Array>) => void) => {
    const files = unzipSync(bytes);
    edit(files);
    return zipSync(files);
  };

  it('rejects a file that is not a backup', () => {
    expect(() => parseBackup(strToU8('DATE,PLACE,AMOUNT\n01/04/26,BLINKIT,284'))).toThrow(BackupError);
  });

  it('detects tampering via the checksum', () => {
    const { bytes } = createBackup(populated(), '1.0.0');
    const bad = rezip(bytes, (f) => {
      f['data.json'] = strToU8(strFromU8(f['data.json']).replace('"amount":8000', '"amount":800'));
    });
    expect(() => parseBackup(bad)).toThrow(/checksum/);
  });

  it('refuses backups from a newer app version', () => {
    const { bytes } = createBackup(populated(), '1.0.0');
    const newer = rezip(bytes, (f) => {
      const m = JSON.parse(strFromU8(f['manifest.json']));
      m.schemaVersion = 99;
      f['manifest.json'] = strToU8(JSON.stringify(m));
    });
    expect(() => parseBackup(newer)).toThrow(/newer version/);
  });

  it('rolls back completely if the restored data does not add up', () => {
    const src = populated();
    const parsed = parseBackup(createBackup(src, '1.0.0').bytes);
    parsed.manifest.summary.combinedBalance += 1; // simulate a manifest/data disagreement
    const dst = populated();
    const before = dump(dst);
    expect(() => restoreBackup(dst, parsed)).toThrow(/do not match/);
    expect(dump(dst)).toEqual(before);
  });
});

describe('passphrase-encrypted backups', () => {
  it('round-trips with the right passphrase; the plain manifest is not readable without it', async () => {
    const src = populated();
    const key = await deriveBackupKey('correct horse battery');
    const { bytes, manifest, encrypted } = createBackup(src, '1.0.0', key);
    expect(encrypted).toBe(true);
    expect(isEncryptedBackup(bytes)).toBe(true);
    expect(() => parseBackup(bytes)).toThrow(EncryptedBackupError);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(['encrypted.json', 'payload.bin']); // no balances in the clear
    expect(strFromU8(unzipSync(bytes)['encrypted.json'])).not.toContain('combinedBalance');

    const parsed = parseBackup(await decryptBackup(bytes, 'correct horse battery'));
    expect(parsed.manifest.summary).toEqual(manifest.summary);
    const dst = testCtx();
    restoreBackup(dst, parsed);
    expect(dump(dst, ['audit_log'])).toEqual(dump(src, ['audit_log']));
  });

  it('a wrong passphrase or a single changed byte is refused', async () => {
    const src = populated();
    const key = await deriveBackupKey('correct horse battery');
    const { bytes } = createBackup(src, '1.0.0', key);
    await expect(decryptBackup(bytes, 'correct horse batterY')).rejects.toThrow(WrongPassphraseError);
    const files = unzipSync(bytes);
    files['payload.bin'][100] ^= 1;
    await expect(decryptBackup(zipSync(files), 'correct horse battery')).rejects.toThrow(WrongPassphraseError);
    const header = unzipSync(bytes);
    header['encrypted.json'] = strToU8(strFromU8(header['encrypted.json']).replace('"version":1', '"version":1 '));
    await expect(decryptBackup(zipSync(header), 'correct horse battery')).rejects.toThrow(WrongPassphraseError); // header is authenticated
  });

  it('reusing the stored key is safe: every file gets a fresh nonce', async () => {
    const src = populated();
    const key = await deriveBackupKey('correct horse battery');
    const nonce = (b: Uint8Array) => JSON.parse(strFromU8(unzipSync(b)['encrypted.json'])).nonce;
    expect(nonce(createBackup(src, '1.0.0', key).bytes)).not.toBe(nonce(createBackup(src, '1.0.0', key).bytes));
  });

  it('needs at least 8 characters', async () => {
    await expect(deriveBackupKey('short')).rejects.toThrow('at least 8');
  });
});

describe('createBackupAsync', () => {
  it('hashes with the given digest and produces the same, valid backup', async () => {
    const src = populated();
    const sync = createBackup(src, '1.0.0');
    const viaDigest = await createBackupAsync(src, '1.0.0', null, async (b) => sha256(b));
    expect(viaDigest.manifest.sha256).toEqual(sync.manifest.sha256);
    expect(parseBackup(viaDigest.bytes).manifest.counts).toEqual(sync.manifest.counts);
  });
});
