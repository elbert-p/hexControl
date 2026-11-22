// Exact solvers over precomputed region sets.
//
// search()            DFS: lowest uncovered cell picks the anchor; prunes by waste budget and
//                     by uncovered components (size % k, and blue votes that can't be used).
// solve()             all winning partitions, grouped into "ideas" (same grouping of blue cells;
//                     red filler variations collapse into one idea).
// maxWins()           most districts winnable given some districts already placed (trap depth).
// wasteHistogram()    memoized count of partitions by waste → solutions & near-misses.
// createPartitioner() can these uncovered cells be split into districts at all? (no colors)

import { lowestUncovered, makeComponentBound, regionWaste, bitsKey, isSet } from "./board.js";

export function createSearch(bd, regs) {
  const { N, words, m, R } = bd;
  const depthMax = R + 2;
  const cov = new Uint32Array((depthMax + 1) * words);
  const chosen = new Int32Array(depthMax + 1);
  const { masks, anchorStart } = regs;
  const rw = new Uint8Array(regs.count);
  for (let i = 0; i < regs.count; i++) rw[i] = regionWaste(regs.blue[i], m);
  const bound = makeComponentBound(bd);

  function run({ budget, startCov = null, startWaste = 0, maxNodes = Infinity, deadline = Infinity, onSolution }) {
    cov.set(startCov ?? bd.pad, 0);
    let nodes = 0;
    let stopped = false;
    let aborted = false;
    const rec = (d, waste) => {
      if ((++nodes & 1023) === 0 && (nodes > maxNodes || Date.now() > deadline)) {
        aborted = stopped = true;
        return;
      }
      const off = d * words;
      const c = lowestUncovered(cov, off, words);
      if (c < 0 || c >= N) {
        if (onSolution(chosen, d, waste)) stopped = true;
        return;
      }
      const lb = bound(cov, off);
      if (lb < 0 || waste + lb > budget) return;
      const noff = off + words;
      for (let ri = anchorStart[c], end = anchorStart[c + 1]; ri < end; ri++) {
        const w2 = waste + rw[ri];
        if (w2 > budget) continue;
        const mo = ri * words;
        let clash = 0;
        for (let w = 0; w < words; w++) clash |= masks[mo + w] & cov[off + w];
        if (clash) continue;
        for (let w = 0; w < words; w++) cov[noff + w] = cov[off + w] | masks[mo + w];
        chosen[d] = ri;
        rec(d + 1, w2);
        if (stopped) return;
      }
    };
    rec(0, startWaste);
    return { nodes, aborted, stopped };
  }
  return { run, chosen };
}

/** Key identifying a solution's grouping of blue cells (ignores red filler). */
export function ideaKey(regs, regionIdx, blue) {
  const k = regs.k;
  const parts = [];
  for (const ri of regionIdx) {
    const bl = [];
    for (let i = 0; i < k; i++) {
      const c = regs.cells[ri * k + i];
      if (blue[c]) bl.push(c);
    }
    if (bl.length) parts.push(bl.sort((a, b) => a - b).join(","));
  }
  return parts.sort().join("|");
}

function addPart(part, suffix) {
  if (!part) return suffix;
  if (!suffix) return part;
  const parts = suffix.split("|");
  parts.push(part);
  parts.sort();
  return parts.join("|");
}

/**
 * All winning partitions, grouped into ideas (distinct blue groupings).
 *
 * Two strategies:
 *  1. Plain enumeration — fastest, and stops as soon as more than maxIdeas ideas appear.
 *  2. If (1) drowns in red-filler variants of the same few ideas (raw cap hit), a memoized
 *     pass counts ideas exactly (see solveMemo).
 */
export function solve(ctx, { maxIdeas = 24, maxNodes = 2e7, timeMs = 6000, rawCap = 4000 } = {}) {
  const { bd } = ctx;
  const t0 = Date.now();
  if (!bd.divisible || bd.slack < 0 || bd.N === 0) {
    return {
      ideas: [], raw: 0, nodes: 0, ms: 0, complete: true,
      reason: !bd.divisible ? "size" : bd.slack < 0 ? "blue" : "empty",
    };
  }
  const regs = ctx.regs(bd.slack);
  const search = createSearch(bd, regs);
  const ideas = new Map();
  let raw = 0;
  let tooManyIdeas = false;
  let rawCapped = false;
  const res = search.run({
    budget: bd.slack,
    maxNodes,
    deadline: t0 + timeMs,
    onSolution: (chosen, d) => {
      raw++;
      const regionIdx = Array.from(chosen.subarray(0, d));
      const key = ideaKey(regs, regionIdx, bd.blue);
      let idea = ideas.get(key);
      if (!idea) {
        idea = { key, count: 0, solutions: [regionIdx] };
        ideas.set(key, idea);
      }
      idea.count++;
      if (ideas.size > maxIdeas) return (tooManyIdeas = true);
      if (raw >= rawCap) return (rawCapped = true);
      return false;
    },
  });
  if (rawCapped && !tooManyIdeas) {
    return solveMemo(ctx, { maxIdeas, maxNodes, timeMs: Math.max(500, timeMs - (Date.now() - t0)), t0 });
  }
  return {
    ideas: [...ideas.values()],
    raw,
    nodes: res.nodes,
    ms: Date.now() - t0,
    complete: !res.aborted && !tooManyIdeas,
    aborted: res.aborted,
    regs,
    reason: ideas.size ? null : res.aborted ? "timeout" : "none",
  };
}

/**
 * Memoized on the covered set (+ waste spent when slack > 0): each state returns the set of
 * idea-suffixes reachable from it with completion counts. Red-filler variations reach the same
 * states, so they collapse instead of being enumerated one by one — idea counts are exact even
 * when a map has millions of raw solutions. One representative partition per idea is rebuilt.
 */
export function solveMemo(ctx, { maxIdeas = 24, maxNodes = 2e7, timeMs = 6000, t0 = Date.now() } = {}) {
  const { bd } = ctx;
  const { words, N, m, R, slack } = bd;
  const budget = slack;
  const regs = ctx.regs(budget);
  const { masks, anchorStart, k } = regs;
  const rw = new Uint8Array(regs.count);
  const part = new Array(regs.count);
  for (let ri = 0; ri < regs.count; ri++) {
    rw[ri] = regionWaste(regs.blue[ri], m);
    if (!regs.blue[ri]) {
      part[ri] = "";
      continue;
    }
    const bl = [];
    for (let i = 0; i < k; i++) {
      const c = regs.cells[ri * k + i];
      if (bd.blue[c]) bl.push(c);
    }
    part[ri] = bl.sort((a, b) => a - b).join(",");
  }
  const bound = makeComponentBound(bd);
  const cov = new Uint32Array((R + 3) * words);
  cov.set(bd.pad, 0);
  const memo = new Map();
  const EMPTY = new Map([["", { count: 1, ri: -1 }]]);
  const deadline = Date.now() + timeMs;
  let nodes = 0;
  let aborted = false;
  let overflow = false;
  const stateKey = (off, waste) => (budget > 0 ? bitsKey(cov, off, words) + "#" + waste : bitsKey(cov, off, words));

  const go = (d, waste) => {
    const off = d * words;
    const c = lowestUncovered(cov, off, words);
    if (c < 0 || c >= N) return EMPTY;
    const key = stateKey(off, waste);
    const hit = memo.get(key);
    if (hit) return hit;
    const out = new Map();
    if (aborted) return out;
    if ((++nodes & 511) === 0 && (nodes > maxNodes || Date.now() > deadline)) {
      aborted = true;
      return out;
    }
    const lb = bound(cov, off);
    if (lb >= 0 && waste + lb <= budget) {
      const noff = off + words;
      for (let ri = anchorStart[c], end = anchorStart[c + 1]; ri < end; ri++) {
        const w2 = waste + rw[ri];
        if (w2 > budget) continue;
        const mo = ri * words;
        let clash = 0;
        for (let w = 0; w < words; w++) clash |= masks[mo + w] & cov[off + w];
        if (clash) continue;
        for (let w = 0; w < words; w++) cov[noff + w] = cov[off + w] | masks[mo + w];
        const sub = go(d + 1, w2);
        for (const [sk, v] of sub) {
          const ik = addPart(part[ri], sk);
          let e = out.get(ik);
          if (!e) {
            if (out.size > maxIdeas) {
              overflow = true;
              continue;
            }
            e = { count: 0, ri, next: sk };
            out.set(ik, e);
          }
          e.count += v.count;
        }
        if (aborted) break;
      }
    }
    if (!aborted) memo.set(key, out);
    return out;
  };
  const root = go(0, 0);

  // rebuild one partition per idea by following stored choices
  const rebuild = (ideaK) => {
    const out = [];
    const c = Uint32Array.from(bd.pad);
    let waste = 0;
    let entry = root.get(ideaK);
    let guard = 0;
    while (entry && entry.ri >= 0 && guard++ <= R) {
      out.push(entry.ri);
      for (let w = 0; w < words; w++) c[w] |= masks[entry.ri * words + w];
      waste += rw[entry.ri];
      if (lowestUncovered(c, 0, words) < 0) break;
      cov.set(c, 0);
      const next = memo.get(stateKey(0, waste));
      entry = next?.get(entry.next);
    }
    return out;
  };
  const ideas = [...root.entries()].map(([key, e]) => ({ key, count: e.count, solutions: [rebuild(key)] }));
  return {
    ideas,
    raw: ideas.reduce((a, i) => a + i.count, 0),
    nodes,
    states: memo.size,
    ms: Date.now() - t0,
    complete: !aborted && !overflow,
    aborted,
    regs,
    reason: ideas.length ? null : aborted ? "timeout" : "none",
  };
}

/** Fast check used inside generators: number of ideas, capped. */
export function countIdeas(ctx, cap = 2, { maxNodes = 3e6, timeMs = 3000 } = {}) {
  const r = solve(ctx, { maxIdeas: cap - 1, maxSolutions: 4000, maxNodes, timeMs });
  return { ideas: r.ideas.length, complete: r.complete, result: r };
}

/**
 * Most winning districts achievable with `placed` regions (indices into ctx.shape) fixed.
 * Returns -1 if the rest can't even be partitioned. Search starts at `fromWins` and goes down.
 */
export function maxWins(ctx, placed, { fromWins, timeMs = 1500, maxNodes = 2e6 } = {}) {
  const { bd, shape } = ctx;
  const { words, m, B, W } = bd;
  const startCov = Uint32Array.from(bd.pad);
  let placedWaste = 0;
  for (const ri of placed) {
    let b = 0;
    for (let w = 0; w < words; w++) startCov[w] |= shape.masks[ri * words + w];
    for (let i = 0; i < shape.k; i++) b += bd.blue[shape.cells[ri * shape.k + i]];
    placedWaste += regionWaste(b, m);
  }
  const deadline = Date.now() + timeMs;
  for (let wins = fromWins ?? W; wins >= 0; wins--) {
    const budget = B - m * wins;
    if (budget < placedWaste) continue;
    const regs = ctx.regs(budget);
    const search = createSearch(bd, regs);
    let found = false;
    const res = search.run({
      budget, startCov, startWaste: placedWaste, maxNodes, deadline,
      onSolution: () => ((found = true), true),
    });
    if (found) return wins;
    if (res.aborted) return null; // unknown
  }
  return -1;
}

/** Histogram over waste (<= budget) of all partitions. Memoized on the covered set. */
export function wasteHistogram(ctx, budget, { timeMs = 4000, maxStates = 1.2e6 } = {}) {
  const { bd } = ctx;
  const { words, R, m, N } = bd;
  const regs = ctx.regs(budget);
  const { masks, anchorStart } = regs;
  const rw = new Uint8Array(regs.count);
  for (let i = 0; i < regs.count; i++) rw[i] = regionWaste(regs.blue[i], m);
  const bound = makeComponentBound(bd);
  const cov = new Uint32Array((R + 3) * words);
  cov.set(bd.pad, 0);
  const memo = new Map();
  const zero = new Float64Array(budget + 1);
  const t0 = Date.now();
  let aborted = false;
  let calls = 0;
  const go = (d) => {
    const off = d * words;
    const c = lowestUncovered(cov, off, words);
    if (c < 0 || c >= N) {
      const h = new Float64Array(budget + 1);
      h[0] = 1;
      return h;
    }
    const key = bitsKey(cov, off, words);
    const hit = memo.get(key);
    if (hit) return hit;
    if (aborted) return zero;
    if ((++calls & 255) === 0 && (Date.now() - t0 > timeMs || memo.size > maxStates)) {
      aborted = true;
      return zero;
    }
    const h = new Float64Array(budget + 1);
    const lb = bound(cov, off);
    if (lb >= 0 && lb <= budget) {
      const noff = off + words;
      for (let ri = anchorStart[c]; ri < anchorStart[c + 1]; ri++) {
        const w0 = rw[ri];
        const mo = ri * words;
        let clash = 0;
        for (let w = 0; w < words; w++) clash |= masks[mo + w] & cov[off + w];
        if (clash) continue;
        for (let w = 0; w < words; w++) cov[noff + w] = cov[off + w] | masks[mo + w];
        const sub = go(d + 1);
        for (let x = 0; x + w0 <= budget; x++) if (sub[x]) h[x + w0] += sub[x];
      }
    }
    if (!aborted) memo.set(key, h);
    return h;
  };
  const hist = go(0);
  return { hist: Array.from(hist), aborted, states: memo.size };
}

/**
 * Partition feasibility without precomputed regions (districts grown on the fly).
 * can(cov) → true if the uncovered cells split into connected districts of k.
 */
export function createPartitioner(bd) {
  const { N, k, words, adjStart, adj, R } = bd;
  const depthMax = R + 2;
  const stack = new Uint32Array((depthMax + 1) * words);
  const seen = new Uint8Array((depthMax + 1) * N);
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  const memo = new Map();

  function compsOk(off) {
    mark.fill(0);
    for (let i = 0; i < N; i++) {
      if (mark[i] || isSet(stack, off, i)) continue;
      let head = 0, tail = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const c = queue[head++];
        for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
          const n = adj[e];
          if (!mark[n] && !isSet(stack, off, n)) {
            mark[n] = 1;
            queue[tail++] = n;
          }
        }
      }
      if (tail % k) return false;
    }
    return true;
  }

  function can(d) {
    const off = d * words;
    const c = lowestUncovered(stack, off, words);
    if (c < 0 || c >= N) return true;
    const key = bitsKey(stack, off, words);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    if (!compsOk(off)) {
      memo.set(key, false);
      return false;
    }
    const sOff = d * N;
    const poly = new Int32Array(k);
    let plen = 0;
    let found = false;
    const noff = off + words;
    const rec = (untried) => {
      while (untried.length && !found) {
        const x = untried.pop();
        poly[plen++] = x;
        if (plen === k) {
          for (let w = 0; w < words; w++) stack[noff + w] = stack[off + w];
          for (let i = 0; i < k; i++) stack[noff + (poly[i] >> 5)] |= 1 << (poly[i] & 31);
          if (can(d + 1)) found = true;
        } else {
          const added = [];
          for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
            const n = adj[e];
            if (n > c && !seen[sOff + n] && !isSet(stack, off, n)) {
              seen[sOff + n] = 1;
              added.push(n);
            }
          }
          rec(untried.concat(added));
          for (let i = 0; i < added.length; i++) seen[sOff + added[i]] = 0;
        }
        plen--;
      }
    };
    seen[sOff + c] = 1;
    rec([c]);
    seen[sOff + c] = 0;
    memo.set(key, found);
    return found;
  }

  return {
    /** cov: Uint32Array(words) with covered bits (pad bits must be set) */
    can(cov) {
      stack.set(cov, 0);
      return can(0);
    },
    clear() {
      memo.clear();
    },
  };
}
