/**
 * FNV-1a (32-bit) followed by the murmur3 fmix32 finaliser. Not cryptographic: it only has to be
 * deterministic in every JS runtime (browser, Node, Deno) so client and server tie-breaks agree,
 * and well mixed so that seeds differing only in their last characters spread evenly.
 */
export function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
