/**
 * UUIDv7 identifiers: time-ordered, generated on the device. A transaction's id is created when
 * the entry form opens, so a repeated Save of the same form can never insert a second row.
 */
type RandomBytes = (n: number) => Uint8Array;

let randomBytes: RandomBytes = (n) => {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!c?.getRandomValues) throw new Error('No secure random source configured; call setRandomSource()');
  return c.getRandomValues(new Uint8Array(n));
};

/** On the phone, wire this to expo-crypto's getRandomBytes at startup. */
export function setRandomSource(fn: RandomBytes) {
  randomBytes = fn;
}

export function uuidv7(nowMs: number = Date.now()): string {
  const b = randomBytes(16);
  let ts = nowMs;
  for (let i = 5; i >= 0; i--) {
    b[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  b[6] = (b[6] & 0x0f) | 0x70; // version 7
  b[8] = (b[8] & 0x3f) | 0x80; // variant
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Cryptographically secure random bytes from the configured source (expo-crypto on the phone). */
export function secureRandomBytes(n: number): Uint8Array {
  return randomBytes(n);
}
