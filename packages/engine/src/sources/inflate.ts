/**
 * Unpacks part of a deflate stream (RFC 1951, the usual packing inside a zip) in a small, fixed amount of memory: one
 * 256 KB block and the 32 KB before it that the format looks back on, two decoding tables, and the bytes asked for. The platform's own
 * `DecompressionStream` leaves the unpacked file in buffers until they are collected, and one 113 MB file took the
 * `markets` function over its memory limit (Dec 25, 2026).
 */
const WINDOW = 32_768;
const BLOCK = 262_144;
/** The longest repeat the format can write. */
const LONGEST = 258;
/** Past this the buffer is handed over; a repeat may still run to its end. */
const FULL = WINDOW + BLOCK;
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Fills `table` so that the next `bits` input bits give `symbol << 4 | code length` (0 = no such code). Returns `bits`. */
function build(lengths: Uint8Array, n: number, table: Uint16Array): number {
  const count = new Uint16Array(16);
  let bits = 1;
  for (let i = 0; i < n; i++) if (lengths[i]) { count[lengths[i]]++; if (lengths[i] > bits) bits = lengths[i]; }
  const next = new Uint32Array(16);
  let code = 0;
  for (let l = 1; l <= 15; l++) {
    code = (code + count[l - 1]) << 1;
    next[l] = code;
    if (code + count[l] > 1 << l) throw new Error("packed data has a bad code table");
  }
  const size = 1 << bits;
  table.fill(0, 0, size);
  for (let s = 0; s < n; s++) {
    const l = lengths[s];
    if (!l) continue;
    let c = next[l]++;
    let r = 0;
    for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; } // codes are packed first bit first
    for (let i = r; i < size; i += 1 << l) table[i] = (s << 4) | l;
  }
  return bits;
}

/**
 * Bytes `from` to `to` of the unpacked data. Stops as soon as it has them. Throws when the
 * data ends early or its structure is broken; a changed byte that still reads as valid data is not noticed, because a
 * zip's checksum covers the whole file and only part of it is unpacked.
 */
export function inflateRange(src: Uint8Array, from: number, to: number): Uint8Array {
  const out = new Uint8Array(to - from);
  inflateBlocks(src, to, (block, at) => {
    const lo = Math.max(from - at, 0);
    const hi = Math.min(to - at, block.length);
    if (hi > lo) out.set(block.subarray(lo, hi), at + lo - from);
    return true;
  });
  return out;
}

/**
 * Unpacks the first `to` bytes, handing them over in order, a block at a time, with each block's place in the data.
 * `each` must copy what it keeps: the block is written over next. It returns false to stop early.
 */
export function inflateBlocks(src: Uint8Array, to: number, each: (block: Uint8Array, at: number) => boolean): void {
  const win = new Uint8Array(WINDOW + BLOCK + LONGEST);
  const lit = new Uint16Array(WINDOW);
  const dist = new Uint16Array(WINDOW);
  const lengths = new Uint8Array(320);
  let pos = 0; // next input byte
  let hold = 0; // input bits not used yet, and how many
  let have = 0;
  let w = 0; // place in the buffer
  let fresh = 0; // where the bytes not handed over yet start
  let base = 0; // unpacked bytes before the buffer's start
  let on = true;
  const flush = () => {
    if (w > fresh) on = each(win.subarray(fresh, w), base + fresh);
    const drop = Math.max(w - WINDOW, 0);
    win.copyWithin(0, drop, w);
    base += drop;
    w -= drop;
    fresh = w;
  };
  const need = (n: number) => {
    while (have < n) {
      if (pos >= src.length + 4) throw new Error("packed data ended early"); // a code may be looked up past the last byte
      hold |= (pos < src.length ? src[pos] : 0) << have;
      pos++;
      have += 8;
    }
  };
  const take = (n: number) => {
    if (!n) return 0;
    need(n);
    const v = hold & ((1 << n) - 1);
    hold >>>= n;
    have -= n;
    return v;
  };
  const symbol = (table: Uint16Array, bits: number) => {
    if (have < bits) need(bits);
    const e = table[hold & ((1 << bits) - 1)];
    if (!e) throw new Error("packed data has a bad code");
    hold >>>= e & 15;
    have -= e & 15;
    return e >> 4;
  };
  while (on && base + w < to) {
    const last = take(1);
    const kind = take(2);
    if (kind === 3) throw new Error("packed data has a bad block");
    if (kind === 0) {
      const spare = have & 7;
      hold >>>= spare;
      have -= spare;
      const n = take(16);
      if ((take(16) ^ 0xffff) !== n) throw new Error("packed data has a bad block");
      for (let i = 0; i < n && on; i++) { win[w++] = take(8); if (w >= FULL) flush(); }
    } else {
      let nl = 288, nd = 30;
      if (kind === 1) {
        lengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288).fill(5, 288, 318);
      } else {
        nl = take(5) + 257; nd = take(5) + 1;
        const nc = take(4) + 4;
        lengths.fill(0);
        for (let i = 0; i < nc; i++) lengths[ORDER[i]] = take(3);
        const cb = build(lengths, 19, lit);
        lengths.fill(0);
        for (let i = 0; i < nl + nd;) {
          const s = symbol(lit, cb);
          if (s < 16) { lengths[i++] = s; continue; }
          if (s === 16 && i === 0) throw new Error("packed data has a bad code table");
          const v = s === 16 ? lengths[i - 1] : 0;
          let r = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7);
          if (i + r > nl + nd) throw new Error("packed data has a bad code table");
          while (r--) lengths[i++] = v;
        }
      }
      const lb = build(lengths, nl, lit);
      const db = build(lengths.subarray(nl, nl + nd), nd, dist);
      while (on && base + w < to) {
        // most of the work: the same steps as below with every value at hand, while there is input to spare
        let p = pos, h = hold, n = have, q = w;
        const lm = (1 << lb) - 1, dm = (1 << db) - 1, safe = src.length - 8, room = Math.min(FULL, to - base);
        let ended = false;
        while (p < safe && q < room) {
          while (n < 15) { h |= src[p++] << n; n += 8; }
          let e = lit[h & lm];
          if (!e) throw new Error("packed data has a bad code");
          h >>>= e & 15; n -= e & 15;
          const s = e >> 4;
          if (s < 256) { win[q++] = s; continue; }
          if (s === 256) { ended = true; break; }
          if (s > 285) throw new Error("packed data has a bad code");
          let x = LEN_BITS[s - 257];
          while (n < 20) { h |= src[p++] << n; n += 8; } // 5 more bits of length and 15 of distance
          const len = LEN_BASE[s - 257] + (h & ((1 << x) - 1));
          h >>>= x; n -= x;
          e = dist[h & dm];
          if (!e || e >> 4 > 29) throw new Error("packed data has a bad code");
          h >>>= e & 15; n -= e & 15;
          x = DIST_BITS[e >> 4];
          while (n < x) { h |= src[p++] << n; n += 8; }
          const d = DIST_BASE[e >> 4] + (h & ((1 << x) - 1));
          h >>>= x; n -= x;
          if (d > base + q) throw new Error("packed data has a bad distance");
          if (len > 40 && d >= len) { win.copyWithin(q, q - d, q - d + len); q += len; } else for (const end = q + len; q < end; q++) win[q] = win[q - d];
        }
        pos = p; hold = h; have = n; w = q;
        if (w >= FULL) flush();
        if (ended) break;
        if (!on || base + w >= to || pos < safe) continue;
        const s = symbol(lit, lb);
        if (s < 256) { win[w++] = s; if (w >= FULL) flush(); continue; }
        if (s === 256) break;
        if (s > 285) throw new Error("packed data has a bad code");
        const len = LEN_BASE[s - 257] + take(LEN_BITS[s - 257]);
        const ds = symbol(dist, db);
        if (ds > 29) throw new Error("packed data has a bad code");
        const d = DIST_BASE[ds] + take(DIST_BITS[ds]);
        if (d > base + w) throw new Error("packed data has a bad distance");
        // a long repeat is copied in one go; one that overlaps itself has to go byte by byte
        if (len > 24 && d >= len) { win.copyWithin(w, w - d, w - d + len); w += len; } else for (const end = w + len; w < end; w++) win[w] = win[w - d];
        if (w >= FULL) flush();
      }
    }
    if (pos - (have >> 3) > src.length) throw new Error("packed data ended early");
    if (on && last && base + w < to) throw new Error("packed data ended early");
  }
  if (on) flush();
}
