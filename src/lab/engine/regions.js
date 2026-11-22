// Enumerates every connected set of k cells ("candidate district") exactly once,
// filed under its lowest-index cell (Redelmeier's algorithm). Shape regions are
// color-independent and cached per shape; colorize() attaches blue counts for a
// specific coloring and filters (e.g. waste <= budget) so solvers stay small.

import { regionWaste } from "./board.js";

export const REGION_LIMIT = 6_000_000;

export function enumerateShapeRegions(bd, limit = REGION_LIMIT) {
  const { N, k, words, adjStart, adj } = bd;
  let cap = 4096;
  let masks = new Uint32Array(cap * words);
  let cells = new Uint16Array(cap * k);
  let count = 0;
  let truncated = false;
  const anchorStart = new Int32Array(N + 1);
  const seen = new Uint8Array(N);
  const poly = new Int32Array(Math.max(1, k));
  let plen = 0;
  let anchor = 0;

  const grow = () => {
    cap *= 2;
    const m2 = new Uint32Array(cap * words);
    m2.set(masks);
    masks = m2;
    const c2 = new Uint16Array(cap * k);
    c2.set(cells);
    cells = c2;
  };
  const emit = () => {
    if (count >= limit) {
      truncated = true;
      return;
    }
    if (count === cap) grow();
    const mo = count * words;
    const co = count * k;
    for (let i = 0; i < k; i++) {
      const c = poly[i];
      masks[mo + (c >> 5)] |= 1 << (c & 31);
      cells[co + i] = c;
    }
    count++;
  };
  const rec = (untried) => {
    while (untried.length && !truncated) {
      const c = untried.pop();
      poly[plen++] = c;
      if (plen === k) emit();
      else {
        const added = [];
        for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
          const n = adj[e];
          if (n > anchor && !seen[n]) {
            seen[n] = 1;
            added.push(n);
          }
        }
        rec(untried.concat(added));
        for (let i = 0; i < added.length; i++) seen[added[i]] = 0;
      }
      plen--;
    }
  };

  if (k >= 1 && k <= N) {
    for (anchor = 0; anchor < N; anchor++) {
      anchorStart[anchor] = count;
      if (truncated) continue;
      seen[anchor] = 1;
      rec([anchor]);
      seen[anchor] = 0;
    }
  }
  anchorStart[N] = count;
  return {
    count, words, k,
    masks: masks.subarray(0, count * words),
    cells: cells.subarray(0, count * k),
    anchorStart, truncated,
  };
}

/** Blue count of every shape region for a coloring. */
export function regionBlues(shapeRegs, blue) {
  const { count, k, cells } = shapeRegs;
  const out = new Uint8Array(count);
  for (let ri = 0, co = 0; ri < count; ri++, co += k) {
    let b = 0;
    for (let i = 0; i < k; i++) b += blue[cells[co + i]];
    out[ri] = b;
  }
  return out;
}

/** Subset of shape regions (keeping anchor order) whose blue count passes keep(b). */
export function colorize(shapeRegs, blue, keep) {
  const { count, words, k, masks, cells, anchorStart } = shapeRegs;
  const N = anchorStart.length - 1;
  const blues = regionBlues(shapeRegs, blue);
  const idx = new Int32Array(count);
  const newStart = new Int32Array(N + 1);
  let kept = 0;
  for (let a = 0; a < N; a++) {
    newStart[a] = kept;
    for (let ri = anchorStart[a]; ri < anchorStart[a + 1]; ri++) if (keep(blues[ri])) idx[kept++] = ri;
  }
  newStart[N] = kept;
  const m2 = new Uint32Array(kept * words);
  const c2 = new Uint16Array(kept * k);
  const b2 = new Uint8Array(kept);
  for (let j = 0; j < kept; j++) {
    const ri = idx[j];
    for (let w = 0; w < words; w++) m2[j * words + w] = masks[ri * words + w];
    for (let i = 0; i < k; i++) c2[j * k + i] = cells[ri * k + i];
    b2[j] = blues[ri];
  }
  return {
    count: kept, words, k, masks: m2, cells: c2, blue: b2, anchorStart: newStart,
    srcIndex: idx.subarray(0, kept), truncated: shapeRegs.truncated,
  };
}

export function regionCells(regs, ri) {
  return Array.from(regs.cells.subarray(ri * regs.k, ri * regs.k + regs.k));
}

// ---------------------------------------------------------------------------
// Context: one board + lazily built region sets. Shape enumeration is cached
// across colorings (swap/flip impact, annealing, batch) via a small LRU.
// ---------------------------------------------------------------------------
const shapeCache = new Map();
const SHAPE_CACHE_SIZE = 6;

export function getShapeRegions(bd) {
  let s = shapeCache.get(bd.shapeKey);
  if (s) {
    shapeCache.delete(bd.shapeKey);
    shapeCache.set(bd.shapeKey, s);
    return s;
  }
  s = enumerateShapeRegions(bd);
  shapeCache.set(bd.shapeKey, s);
  while (shapeCache.size > SHAPE_CACHE_SIZE) shapeCache.delete(shapeCache.keys().next().value);
  return s;
}

export function createContext(bd) {
  const shape = getShapeRegions(bd);
  const byBudget = new Map();
  let winning = null;
  return {
    bd,
    shape,
    /** regions with waste <= budget (budget = slack is all a solver needs) */
    regs(budget = bd.slack) {
      const b = Math.max(-1, budget);
      let r = byBudget.get(b);
      if (!r) {
        r = colorize(shape, bd.blue, (blue) => regionWaste(blue, bd.m) <= b);
        byBudget.set(b, r);
      }
      return r;
    },
    /** regions a player could draw as a winning district (blue >= m) */
    winning(maxWaste = Infinity) {
      if (!winning || winning.maxWaste !== maxWaste) {
        winning = colorize(shape, bd.blue, (blue) => blue >= bd.m && blue - bd.m <= maxWaste);
        winning.maxWaste = maxWaste;
      }
      return winning;
    },
  };
}
