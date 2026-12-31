// Deterministic 11-char synthetic ID compatible with Avren's videoId regex /^[A-Za-z0-9_-]{11}$/.
// Uses fast Web Crypto-free FNV-1a double hash (sync, works everywhere in <0.01ms).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function clientSyntheticId(prefix: "sv" | "dz" | "au" | "lc" | "ar", rawId: string): string {
  const s = prefix + ":" + rawId;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  let out = "";
  let v = (BigInt(h1) << 32n) | BigInt(h2);
  for (let i = 0; i < 8; i++) {
    out += B64[Number(v & 63n)];
    v >>= 6n;
  }
  return `${prefix}_${out}`;
}
