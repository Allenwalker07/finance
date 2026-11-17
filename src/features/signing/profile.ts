/** Reads the app's own provisioning profile (present in device builds, absent in the Simulator). */
import { File, Paths } from 'expo-file-system';

import { profileExpiry } from '../../domain/signing';

let cached: string | null | undefined;

/** Bytes as a Latin-1 string, in chunks (spreading ~12 KB into one call can exceed the engine's argument limit). */
function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return s;
}

export function installedProfileExpiry(): string | null {
  if (cached !== undefined) return cached;
  try {
    const f = new File(Paths.bundle, 'embedded.mobileprovision');
    cached = f.exists ? profileExpiry(latin1(f.bytesSync())) : null;
  } catch {
    cached = null;
  }
  return cached;
}
