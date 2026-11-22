// "What if" tools: the effect of flipping one cell or swapping two cells' colors.
// Swaps keep the blue count (and slack) — at slack 0 a single flip always breaks the puzzle,
// so swaps are the useful edit there.

import { makeBoard, keyOf } from "./board.js";
import { createContext } from "./regions.js";
import { solve } from "./solver.js";
import { structure, findClumps, baitScore } from "./metrics.js";

export function quickEval(mapData, regionSize, colorToWin) {
  const bd = makeBoard(mapData, regionSize, colorToWin);
  const ctx = createContext(bd);
  const r = solve(ctx, { maxIdeas: 3, maxSolutions: 2000, timeMs: 1500, maxNodes: 3e6 });
  let bait = null;
  let counts = null;
  if (r.ideas.length >= 1) {
    const sol = r.ideas[0].solutions[0];
    const ds = sol.map((ri) => Array.from(r.regs.cells.subarray(ri * bd.k, ri * bd.k + bd.k)));
    const st = structure(bd, ds, findClumps(bd));
    counts = st.counts;
    bait = baitScore(counts);
  }
  const status = !r.ideas.length ? (r.complete ? "none" : "timeout") : r.ideas.length === 1 && r.complete ? "unique" : "multi";
  return { status, ideas: r.ideas.length, complete: r.complete, bait, counts, slack: bd.slack };
}

const keyOfCell = (c) => keyOf(c.q, c.r);

function withColors(mapData, changes) {
  return mapData.map((c) => {
    const k = keyOfCell(c);
    return k in changes ? { ...c, color: changes[k] } : c;
  });
}

/** Swap `sourceKey` with every opposite-colored, unlocked cell. */
export function swapImpact(mapData, regionSize, colorToWin, sourceKey, locks = {}, { timeMs = 15000, onProgress } = {}) {
  const src = mapData.find((c) => keyOfCell(c) === sourceKey);
  if (!src) return { source: sourceKey, results: {} };
  const t0 = Date.now();
  const targets = mapData.filter((c) => c.color !== src.color && !(keyOfCell(c) in locks));
  const results = {};
  targets.forEach((t, i) => {
    if (Date.now() - t0 > timeMs) return;
    const key = keyOfCell(t);
    results[key] = quickEval(withColors(mapData, { [sourceKey]: t.color, [key]: src.color }), regionSize, colorToWin);
    if (onProgress && i % 4 === 3) onProgress((i + 1) / targets.length);
  });
  return { source: sourceKey, results, complete: Object.keys(results).length === targets.length };
}

/** Flip every unlocked cell on its own. */
export function flipImpact(mapData, regionSize, colorToWin, locks = {}, { timeMs = 15000, onProgress } = {}) {
  const t0 = Date.now();
  const results = {};
  mapData.forEach((c, i) => {
    const key = keyOfCell(c);
    if (key in locks || Date.now() - t0 > timeMs) return;
    results[key] = quickEval(withColors(mapData, { [key]: 1 - c.color }), regionSize, colorToWin);
    if (onProgress && i % 4 === 3) onProgress((i + 1) / mapData.length);
  });
  return { results, complete: Object.keys(results).length === mapData.length - Object.keys(locks).length };
}

/**
 * Try every blue↔red swap; return the best variations (unique first, then bait score).
 * If the current map isn't unique, swaps that make it unique rank first.
 */
export function bestSwaps(mapData, regionSize, colorToWin, locks = {}, { limit = 12, timeMs = 20000, onProgress } = {}) {
  const t0 = Date.now();
  const base = quickEval(mapData, regionSize, colorToWin);
  const blues = mapData.filter((c) => c.color === colorToWin && !(keyOfCell(c) in locks));
  const reds = mapData.filter((c) => c.color !== colorToWin && !(keyOfCell(c) in locks));
  const total = blues.length * reds.length;
  const out = [];
  let done = 0;
  outer: for (const b of blues) {
    for (const r of reds) {
      if (Date.now() - t0 > timeMs) break outer;
      const kb = keyOfCell(b);
      const kr = keyOfCell(r);
      const map = withColors(mapData, { [kb]: r.color, [kr]: b.color });
      const ev = quickEval(map, regionSize, colorToWin);
      done++;
      if (ev.status === "unique" || (base.status !== "unique" && ev.status === "multi" && ev.ideas < base.ideas)) {
        out.push({ swap: [kb, kr], mapData: map, ...ev, delta: ev.bait != null && base.bait != null ? ev.bait - base.bait : null });
      }
      if (onProgress && done % 10 === 0) onProgress(done / total);
    }
  }
  out.sort((a, b) => (a.status === "unique" ? 0 : 1) - (b.status === "unique" ? 0 : 1) || (b.bait ?? -1) - (a.bait ?? -1));
  return { base, variations: out.slice(0, limit), tried: done, total, complete: done === total };
}
