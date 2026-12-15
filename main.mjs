// Fastest Top-10 Word Frequency Sprint in Node (make.fun)
// Reads the single /input/<id>.in file, writes /output/<id>.out.
//
// Method: one pass over the raw bytes, no per-word allocation.
// - Words of 1-4 letters go to direct count arrays indexed by base-26
//   value; 1-3 letter words take a peek fast path.
// - Words of 5-12 letters are packed exactly into two 32-bit integers
//   (5 bits per letter, a=1..z=26, first letter most significant, zero
//   padding) and counted in a custom open-addressing hash table keyed on
//   that exact packed pair, so hash collisions can never merge two
//   different words. Numeric order of the packed pair is lexicographic
//   order, with a prefix word first (padding zeros sort below letters).
// - Words longer than 12 letters use a second hash table storing the
//   offset and length of the first occurrence; a probe hit is counted
//   only after every remaining byte matches. Their hash samples the
//   packed pair, the length and every fourth byte, which is enough to
//   spread them; sampling can only cost extra probes, never merge words.
// The top ten is selected by a count threshold, then lexicographic
// tie-breaking on the packed keys. The input is copied into a
// zero-padded Uint8Array so word scans need no bounds checks (the
// padding byte is never a letter). Tables are sized from the input
// length so growth is rare; growth is kept as a safety net.
import * as fs from 'node:fs';

function growShort(cap, oA, oB, oC, oLen, oSlots, oCount) {
  const ncap = cap << 1;
  const mask = ncap - 1;
  const A = new Int32Array(ncap);
  const B = new Int32Array(ncap);
  const C = new Uint32Array(ncap);
  const Len = new Uint8Array(ncap);
  const Slots = new Int32Array(ncap);
  let count = 0;
  for (let j = 0; j < oCount; j++) {
    const os = oSlots[j];
    const a = oA[os], b = oB[os];
    let h = Math.imul(a ^ (b << 1) ^ (b >>> 7), 2654435761 | 0);
    h ^= h >>> 13;
    let slot = h & mask;
    while (C[slot] !== 0) slot = (slot + 1) & mask;
    A[slot] = a;
    B[slot] = b;
    C[slot] = oC[os];
    Len[slot] = oLen[os];
    Slots[count++] = slot;
  }
  return [ncap, A, B, C, Len, Slots, count];
}

// Long-table records are interleaved: [a, b, h, off, len, count].
function growLong(cap, oT, oSlots, oCount) {
  const ncap = cap << 1;
  const mask = ncap - 1;
  const T = new Int32Array(ncap * 6);
  const Slots = new Int32Array(ncap);
  let count = 0;
  for (let j = 0; j < oCount; j++) {
    const os = oSlots[j];
    const h = oT[os * 6 + 2];
    let slot = (h ^ (h >>> 13)) & mask;
    while (T[slot * 6 + 5] !== 0) slot = (slot + 1) & mask;
    for (let k = 0; k < 6; k++) T[slot * 6 + k] = oT[os * 6 + k];
    Slots[count++] = slot;
  }
  return [ncap, T, Slots, count];
}

// Count one word of at most 4 letters in the direct arrays.
// DS holds the state: [counts, positions, packed keys, distinct count].
function addDirect(di, aN, DS) {
  const D = DS[0];
  if (D[di] === 0) {
    if (DS[3] === DS[1].length) {
      const np = new Int32Array(DS[1].length * 2); np.set(DS[1]); DS[1] = np;
      const na = new Int32Array(DS[2].length * 2); na.set(DS[2]); DS[2] = na;
    }
    DS[1][DS[3]] = di;
    DS[2][DS[3]] = aN;
    DS[3]++;
  }
  D[di]++;
}

// Insert or count one short word (5-12 letters) by its exact packed
// pair (aN, bN). S holds the table state:
// [sA, sB, sC, sLen, sSlots, count, cap, mask, limit]. Kept as its
// own function so the scan loop's bytecode stays small.
function addShort(aN, bN, len, S) {
  const imul = Math.imul;
  let sA = S[0], sB = S[1], sC = S[2];
  let hh = imul(aN ^ (bN << 1) ^ (bN >>> 7), 2654435761 | 0);
  hh ^= hh >>> 13;
  let slot = hh & S[7];
  for (;;) {
    if (sA[slot] === aN && sB[slot] === bN) { sC[slot]++; return; }
    if (sC[slot] === 0) {
      if (S[5] >= S[8]) {
        const g = growShort(S[6], sA, sB, sC, S[3], S[4], S[5]);
        S[6] = g[0]; S[7] = g[0] - 1; S[8] = (g[0] >> 1) + (g[0] >> 2);
        S[0] = g[1]; S[1] = g[2]; S[2] = g[3]; S[3] = g[4]; S[4] = g[5]; S[5] = g[6];
        sA = S[0]; sB = S[1]; sC = S[2];
        hh = imul(aN ^ (bN << 1) ^ (bN >>> 7), 2654435761 | 0); hh ^= hh >>> 13; slot = hh & S[7];
        continue;
      }
      sA[slot] = aN; sB[slot] = bN; sC[slot] = 1; S[3][slot] = len;
      S[4][S[5]++] = slot;
      return;
    }
    slot = (slot + 1) & S[7];
  }
}

// Insert or count one long word (over 12 letters) in the long table.
// L holds the table state: [records, slots, count, cap, mask, limit].
// Kept as its own function so tests without long words never pay to
// optimize this code. The hash samples the packed pair, the length and
// every fourth byte past the twelfth; a hit still needs the full byte
// comparison, so sampling can only cost extra probes.
function addLong(u, start, end, a, b, len, L) {
  const imul = Math.imul;
  let hh = imul(a ^ (b << 1) ^ (b >>> 7) ^ len, 2654435761 | 0);
  for (let j = start + 12; j < end; j += 4) hh = imul(hh, 31) + u[j];
  hh = imul(hh, 31) + u[end - 1];
  hh |= 0;
  let lT = L[0];
  let lMask = L[4];
  let slot = (hh ^ (hh >>> 13)) & lMask;
  for (;;) {
    const s6 = slot * 6;
    if (lT[s6 + 5] === 0) {
      if (L[2] >= L[5]) {
        const g = growLong(L[3], lT, L[1], L[2]);
        L[3] = g[0]; L[4] = g[0] - 1; L[5] = (g[0] >> 1) + (g[0] >> 2);
        L[0] = g[1]; L[1] = g[2]; L[2] = g[3];
        lT = L[0]; lMask = L[4];
        slot = (hh ^ (hh >>> 13)) & lMask;
        continue;
      }
      lT[s6] = a; lT[s6 + 1] = b; lT[s6 + 2] = hh;
      lT[s6 + 3] = start; lT[s6 + 4] = len; lT[s6 + 5] = 1;
      L[1][L[2]++] = slot;
      return;
    }
    if (lT[s6 + 4] === len && lT[s6] === a && lT[s6 + 1] === b && lT[s6 + 2] === hh) {
      const o = lT[s6 + 3];
      let same = u[o + len - 1] === u[start + len - 1];
      if (same) {
        let j = 12;
        const lim = len - 1;
        for (; j + 3 < lim; j += 4) {
          const x = u[o + j] | (u[o + j + 1] << 8) | (u[o + j + 2] << 16) | (u[o + j + 3] << 24);
          const y = u[start + j] | (u[start + j + 1] << 8) | (u[start + j + 2] << 16) | (u[start + j + 3] << 24);
          if (x !== y) { same = false; break; }
        }
        if (same) {
          for (; j < lim; j++) {
            if (u[o + j] !== u[start + j]) { same = false; break; }
          }
        }
      }
      if (same) { lT[s6 + 5]++; return; }
    }
    slot = (slot + 1) & lMask;
  }
}

// Scan u[0..n) and count every word. u must have zero padding after n.
function scan(u, n) {
  // Direct counts for 1-4 letter words: [0,26) len1, [26,702) len2,
  // [702,18278) len3, [18278,475254) len4.
  const DS = [new Uint32Array(475254), new Int32Array(65536), new Int32Array(65536), 0];

  // Hash table for 5-12 letter words, keyed on the packed pair (a, b).
  let sCap = 4096;
  while (sCap * 6 < n && sCap < 524288) sCap <<= 1;
  const S = [
    new Int32Array(sCap), new Int32Array(sCap), new Uint32Array(sCap),
    new Uint8Array(sCap), new Int32Array(sCap), 0,
    sCap, sCap - 1, (sCap >> 1) + (sCap >> 2),
  ];

  // Hash table for words longer than 12 letters (state for addLong).
  let lCap = 4096;
  while (lCap * 64 < n && lCap < 65536) lCap <<= 1;
  const L = [new Int32Array(lCap * 6), new Int32Array(lCap), 0, lCap, lCap - 1, (lCap >> 1) + (lCap >> 2)];

  let i = 0;
  while (i < n) {
    let c = u[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    // Peek fast paths for 1-, 2- and 3-letter words.
    const c2 = u[i + 1];
    if (c2 < 97 || c2 > 122) {
      addDirect(c - 97, (c - 96) << 25, DS);
      i++;
      continue;
    }
    const c3 = u[i + 2];
    if (c3 < 97 || c3 > 122) {
      addDirect(26 + (c - 97) * 26 + (c2 - 97), ((c - 96) << 25) | ((c2 - 96) << 20), DS);
      i += 2;
      continue;
    }
    const c4 = u[i + 3];
    if (c4 < 97 || c4 > 122) {
      addDirect(702 + ((c - 97) * 26 + (c2 - 97)) * 26 + (c3 - 97), ((c - 96) << 25) | ((c2 - 96) << 20) | ((c3 - 96) << 15), DS);
      i += 3;
      continue;
    }
    // Four letters are known. Pack them, then cascade over letters
    // 5-12 (a packs letters 1-6, b packs letters 7-12, 5 bits each,
    // sequential); past twelve letters a tight loop runs to the end.
    let a = ((c - 96) << 15) | ((c2 - 96) << 10) | ((c3 - 96) << 5) | (c4 - 96);
    let idx26 = (((c - 97) * 26 + (c2 - 97)) * 26 + (c3 - 97)) * 26 + (c4 - 97);
    let b = 0;
    let len = 4;
    i += 4;
    c = u[i];
    if (c >= 97 && c <= 122) {
      a = (a << 5) | (c - 96); i++; len = 5; c = u[i];
      if (c >= 97 && c <= 122) {
        a = (a << 5) | (c - 96); i++; len = 6; c = u[i];
        if (c >= 97 && c <= 122) {
          b = c - 96; i++; len = 7; c = u[i];
          if (c >= 97 && c <= 122) {
            b = (b << 5) | (c - 96); i++; len = 8; c = u[i];
            if (c >= 97 && c <= 122) {
              b = (b << 5) | (c - 96); i++; len = 9; c = u[i];
              if (c >= 97 && c <= 122) {
                b = (b << 5) | (c - 96); i++; len = 10; c = u[i];
                if (c >= 97 && c <= 122) {
                  b = (b << 5) | (c - 96); i++; len = 11; c = u[i];
                  if (c >= 97 && c <= 122) {
                    b = (b << 5) | (c - 96); i++; len = 12; c = u[i];
                    if (c >= 97 && c <= 122) {
                      do { i++; c = u[i]; } while (c >= 97 && c <= 122);
                      len = i - start;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    if (len === 4) {
      addDirect(18278 + idx26, a << 10, DS);
    } else if (len <= 12) {
      const aN = len <= 6 ? a << (5 * (6 - len)) : a;
      const bN = len <= 6 ? 0 : b << (5 * (12 - len));
      addShort(aN, bN, len, S);
    } else {
      addLong(u, start, i, a, b, len, L);
    }
  }
  return [DS[0], DS[1], DS[2], DS[3], S[0], S[1], S[2], S[3], S[4], S[5], L[0], L[1], L[2]];
}


// Select the top ten words directly from the scan state, without
// copying every distinct word into candidate arrays. A word is named
// by one integer index: [0, dCount) direct words, then short-table
// words, then long-table words. Ordering is count descending, then
// lexicographic ascending; the packed pair (a, b) compares numerically
// in lexicographic order for the first twelve letters, and only two
// long words sharing those need a byte comparison.
function selectTop(st, u) {
  const D = st[0], dPos = st[1], dA = st[2], dCount = st[3];
  const sA = st[4], sB = st[5], sC = st[6], sLen = st[7], sSlots = st[8], sCount = st[9];
  const lT = st[10], lSlots = st[11], lCount = st[12];
  const total = dCount + sCount + lCount;
  const sBase = dCount;
  const lBase = dCount + sCount;

  function countOf(x) {
    if (x < sBase) return D[dPos[x]];
    if (x < lBase) return sC[sSlots[x - sBase]];
    return lT[lSlots[x - lBase] * 6 + 5];
  }
  function aOf(x) {
    if (x < sBase) return dA[x];
    if (x < lBase) return sA[sSlots[x - sBase]];
    return lT[lSlots[x - lBase] * 6];
  }
  function bOf(x) {
    if (x < sBase) return 0;
    if (x < lBase) return sB[sSlots[x - sBase]];
    return lT[lSlots[x - lBase] * 6 + 1];
  }
  function lenOf(x) {
    if (x < sBase) {
      const pos = dPos[x];
      return pos < 26 ? 1 : pos < 702 ? 2 : pos < 18278 ? 3 : 4;
    }
    if (x < lBase) return sLen[sSlots[x - sBase]];
    return lT[lSlots[x - lBase] * 6 + 4];
  }

  function cmpLex(x, y) {
    const ax = aOf(x), ay = aOf(y);
    if (ax !== ay) return ax - ay;
    const bx = bOf(x), by = bOf(y);
    if (bx !== by) return bx - by;
    const lx = lenOf(x), ly = lenOf(y);
    // Equal packed pairs with a length of at most 12 mean the shorter
    // word is a prefix of the longer (or they are the same word).
    if (lx <= 12 || ly <= 12) return lx - ly;
    const ox = lT[lSlots[x - lBase] * 6 + 3];
    const oy = lT[lSlots[y - lBase] * 6 + 3];
    const lim = lx < ly ? lx : ly;
    for (let j = 12; j < lim; j++) {
      const d = u[ox + j] - u[oy + j];
      if (d !== 0) return d;
    }
    return lx - ly;
  }

  function cmpFull(x, y) {
    const cx = countOf(x), cy = countOf(y);
    if (cx !== cy) return cy - cx;
    return cmpLex(x, y);
  }

  if (total <= 10) {
    const order = [];
    for (let j = 0; j < total; j++) order.push(j);
    order.sort(cmpFull);
    return order;
  }
  // Threshold: the tenth-largest count, duplicates included. Walk the
  // three count sources directly instead of decoding every index.
  const top = [];
  function consider(c) {
    if (top.length < 10) {
      let p = top.length;
      top.push(c);
      while (p > 0 && top[p - 1] < c) { top[p] = top[p - 1]; p--; }
      top[p] = c;
    } else if (c > top[9]) {
      let p = 9;
      while (p > 0 && top[p - 1] < c) { top[p] = top[p - 1]; p--; }
      top[p] = c;
    }
  }
  for (let j = 0; j < dCount; j++) consider(D[dPos[j]]);
  for (let j = 0; j < sCount; j++) consider(sC[sSlots[j]]);
  for (let j = 0; j < lCount; j++) consider(lT[lSlots[j] * 6 + 5]);
  const T = top[9];
  const above = [];
  const ties = [];
  for (let j = 0; j < dCount; j++) {
    const c = D[dPos[j]];
    if (c > T) above.push(j);
    else if (c === T) ties.push(j);
  }
  for (let j = 0; j < sCount; j++) {
    const c = sC[sSlots[j]];
    if (c > T) above.push(sBase + j);
    else if (c === T) ties.push(sBase + j);
  }
  for (let j = 0; j < lCount; j++) {
    const c = lT[lSlots[j] * 6 + 5];
    if (c > T) above.push(lBase + j);
    else if (c === T) ties.push(lBase + j);
  }
  above.sort(cmpFull);
  // Fill the remaining places with the lexicographically smallest ties.
  // Most candidates lose to the current worst kept word on the packed
  // pair alone, so cache that word's pair and only fall back to the
  // full comparison when the pairs are equal.
  const need = 10 - above.length;
  const best = [];
  let worstA = 0, worstB = 0;
  for (let t = 0; t < ties.length; t++) {
    const j = ties[t];
    if (best.length < need) {
      let p = best.length;
      best.push(j);
      while (p > 0 && cmpLex(best[p - 1], j) > 0) { best[p] = best[p - 1]; p--; }
      best[p] = j;
      if (best.length === need) {
        worstA = aOf(best[need - 1]);
        worstB = bOf(best[need - 1]);
      }
    } else if (need > 0) {
      const aj = aOf(j);
      let less;
      if (aj !== worstA) less = aj < worstA;
      else {
        const bj = bOf(j);
        less = bj !== worstB ? bj < worstB : cmpLex(j, best[need - 1]) < 0;
      }
      if (less) {
        let p = need - 1;
        while (p > 0 && cmpLex(best[p - 1], j) > 0) { best[p] = best[p - 1]; p--; }
        best[p] = j;
        worstA = aOf(best[need - 1]);
        worstB = bOf(best[need - 1]);
      }
    }
  }
  return above.concat(best);
}

const CH = 'abcdefghijklmnopqrstuvwxyz';

function render(st, order, buf) {
  const D = st[0], dPos = st[1], dA = st[2], dCount = st[3];
  const sA = st[4], sB = st[5], sC = st[6], sLen = st[7], sSlots = st[8], sCount = st[9];
  const lT = st[10], lSlots = st[11];
  const sBase = dCount;
  const lBase = dCount + sCount;
  let out = '';
  for (let j = 0; j < order.length; j++) {
    const x = order[j];
    let w;
    let cnt;
    if (x < sBase) {
      const pos = dPos[x];
      const len = pos < 26 ? 1 : pos < 702 ? 2 : pos < 18278 ? 3 : 4;
      const a = dA[x];
      w = '';
      for (let g = 0; g < len; g++) w += CH[((a >> (25 - 5 * g)) & 31) - 1];
      cnt = D[pos];
    } else if (x < lBase) {
      const slot = sSlots[x - sBase];
      const len = sLen[slot];
      const a = sA[slot], b = sB[slot];
      w = '';
      const la = len < 6 ? len : 6;
      for (let g = 0; g < la; g++) w += CH[((a >> (25 - 5 * g)) & 31) - 1];
      for (let g = 6; g < len; g++) w += CH[((b >> (25 - 5 * (g - 6))) & 31) - 1];
      cnt = sC[slot];
    } else {
      const s6 = lSlots[x - lBase] * 6;
      w = buf.toString('latin1', lT[s6 + 3], lT[s6 + 3] + lT[s6 + 4]);
      cnt = lT[s6 + 5];
    }
    out += w + ' ' + cnt + '\n';
  }
  return out;
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const names = fs.readdirSync(inDir);
  let inName = names[0];
  for (let q = 0; q < names.length; q++) {
    if (names[q].endsWith('.in')) { inName = names[q]; break; }
  }
  const buf = fs.readFileSync(inDir + '/' + inName);
  const n = buf.length;
  const u = new Uint8Array(n + 16);
  u.set(buf);
  const st = scan(u, n);
  const order = selectTop(st, u);
  fs.writeFileSync(outDir + '/' + inName.replace(/\.in$/, '.out'), render(st, order, buf));
}

main();
