/**
 * Optional passphrase encryption for backups (Deliverable 8): scrypt (N = 2^15, r = 8, p = 1) derives a
 * 256-bit key, and XChaCha20-Poly1305 encrypts the whole plain backup zip. The header is bound into
 * the authentication tag, so changing any byte of the file, or using the wrong passphrase, fails.
 * There is no recovery: a forgotten passphrase means the backup can't be opened.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { secureRandomBytes } from '../db/ids';

export const ENCRYPTED_FORMAT = 'finance-backup-encrypted';
export const KDF_PARAMS = { N: 2 ** 15, r: 8, p: 1, dkLen: 32 } as const;
export const MIN_PASSPHRASE = 8;

export interface BackupKey {
  salt: Uint8Array;
  key: Uint8Array;
}

interface Header {
  format: typeof ENCRYPTED_FORMAT;
  version: 1;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: 'xchacha20-poly1305';
  nonce: string;
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase doesn’t open this backup (or the file is damaged). Nothing was changed.');
    this.name = 'WrongPassphraseError';
  }
}

const normalize = (passphrase: string) => strToU8(passphrase.normalize('NFKC'));

/** Slow on purpose (about a second or more on a phone); yields to the UI while it runs. */
export async function deriveBackupKey(passphrase: string, salt: Uint8Array = secureRandomBytes(16)): Promise<BackupKey> {
  if (passphrase.normalize('NFKC').length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters`);
  const { N, r, p, dkLen } = KDF_PARAMS;
  return { salt, key: await scryptAsync(normalize(passphrase), salt, { N, r, p, dkLen, asyncTick: 20 }) };
}

/** Wrap a plain backup zip. Each file gets a fresh nonce, so reusing the stored key is safe. */
export function encryptBackup(plain: Uint8Array, k: BackupKey): Uint8Array {
  const nonce = secureRandomBytes(24);
  const header: Header = {
    format: ENCRYPTED_FORMAT,
    version: 1,
    kdf: { name: 'scrypt', N: KDF_PARAMS.N, r: KDF_PARAMS.r, p: KDF_PARAMS.p, salt: bytesToHex(k.salt) },
    cipher: 'xchacha20-poly1305',
    nonce: bytesToHex(nonce),
  };
  const headerBytes = strToU8(JSON.stringify(header));
  const payload = xchacha20poly1305(k.key, nonce, headerBytes).encrypt(plain);
  return zipSync({ 'encrypted.json': headerBytes, 'payload.bin': payload }, { level: 0 });
}

function readHeader(bytes: Uint8Array): { header: Header; headerBytes: Uint8Array; payload: Uint8Array } | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'encrypted.json' || f.name === 'payload.bin' });
  } catch {
    return null;
  }
  if (!files['encrypted.json'] || !files['payload.bin']) return null;
  try {
    const header = JSON.parse(strFromU8(files['encrypted.json'])) as Header;
    return header.format === ENCRYPTED_FORMAT ? { header, headerBytes: files['encrypted.json'], payload: files['payload.bin'] } : null;
  } catch {
    return null;
  }
}

export function isEncryptedBackup(bytes: Uint8Array): boolean {
  return readHeader(bytes) !== null;
}

/** The plain backup zip inside an encrypted one. Throws WrongPassphraseError on any mismatch. */
export async function decryptBackup(bytes: Uint8Array, passphrase: string): Promise<Uint8Array> {
  const h = readHeader(bytes);
  if (!h) throw new Error('This is not an encrypted Finance backup');
  const { kdf } = h.header;
  if (h.header.version !== 1 || kdf.name !== 'scrypt' || h.header.cipher !== 'xchacha20-poly1305') throw new Error('This backup was made by a newer version of the app. Update the app first.');
  const key = await scryptAsync(normalize(passphrase), hexToBytes(kdf.salt), { N: kdf.N, r: kdf.r, p: kdf.p, dkLen: 32, asyncTick: 20 });
  try {
    return xchacha20poly1305(key, hexToBytes(h.header.nonce), h.headerBytes).decrypt(h.payload);
  } catch {
    throw new WrongPassphraseError();
  }
}
