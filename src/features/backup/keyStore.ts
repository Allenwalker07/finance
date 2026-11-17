/**
 * The backup encryption key, kept in the iPhone Keychain (never in the database or a backup), so
 * automatic backups can be encrypted without asking for the passphrase. Only the derived key and
 * its salt are stored, not the passphrase. "This device only": it isn't copied to a new phone.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import * as SecureStore from 'expo-secure-store';

import type { BackupKey } from '../../backup/crypto';

const ITEM = 'backup_key_v1';
const OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export function getBackupKey(): BackupKey | null {
  const v = SecureStore.getItem(ITEM, OPTS);
  if (!v) return null;
  const { salt, key } = JSON.parse(v) as { salt: string; key: string };
  return { salt: hexToBytes(salt), key: hexToBytes(key) };
}

export function setBackupKey(k: BackupKey): void {
  SecureStore.setItem(ITEM, JSON.stringify({ salt: bytesToHex(k.salt), key: bytesToHex(k.key) }), OPTS);
}

export async function clearBackupKey(): Promise<void> {
  await SecureStore.deleteItemAsync(ITEM, OPTS);
}
