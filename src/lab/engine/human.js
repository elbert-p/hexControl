// Mock human solver.
//
// People think "which blue cells go together", then draw a sensible shape around them and
// nudge red cells when the leftover doesn't fit. So a simulated player chooses *blue groups*
// (a set of blues that can win a district), one at a time, each with a utility built from
// features a person reacts to:
//   + keeps a whole clump together      − cuts a clump in two
//   − joins blue pieces through red     − reaches far between its blue cells
//   − wastes votes (> bare majority)    + big/salient clump
// plus the best-looking shape for it (compact, near the edge). Groups are sampled with
// softmax(utility / temperature). Perception is imperfect: stranded pockets, area sizes and
// vote shortfalls are noticed only with some probability. If the leftover won't divide, they
// try re-padding their districts (paddingSkill). When stuck they undo or restart, remember
// dead ends only sometimes (→ loops on the same idea) and slowly gain insight (clump loyalty
// and bridge blindness decay after each failure).
//
// Moves = districts drawn (+1 per re-padding). The median player is recorded as a trace.

import { makeRng } from "../../app/seededRandom.js";
import { createPartitioner } from "./solver.js";
import { findClumps, perimeter } from "./metrics.js";
import { hexDistance, lowestUncovered } from "./board.js";
import { regionCells } from "./regions.js";

export const PLAYER_PARAMS = [
  { key: "efficiency", label: "Vote efficiency", min: 0, max: 6, step: 0.1, group: "Taste",
    help: "How strongly they avoid wasting votes (winning a district with more than a bare majority)." },
  { key: "clumpLoyalty", label: "Clump loyalty", min: 0, max: 4, step: 0.1, group: "Taste",
    help: "Pull toward putting a whole blue clump into one district." },
  { key: "cutAversion", label: "Cut aversion", min: 0, max: 4, step: 0.1, group: "Taste",
    help: "Reluctance to cut a blue clump between districts." },
  { key: "bridgeBlindness", label: "Bridge blindness", min: 0, max: 5, step: 0.1, group: "Taste",
    help: "Penalty per extra blue piece joined through red. High = rarely sees districts that link separate clumps." },
  { key: "spanBlindness", label: "Long-reach blindness", min: 0, max: 4, step: 0.1, group: "Taste",
    help: "Penalty for districts whose blue cells are far apart." },
  { key: "compactness", label: "Compactness bias", min: 0, max: 3, step: 0.1, group: "Taste",
    help: "Preference for round districts over snakes (also picks the padding they draw)." },
  { key: "salience", label: "Big-clump pull", min: 0, max: 3, step: 0.1, group: "Taste",
    help: "Attraction to the largest clumps (where people start)." },
  { key: "edgePull", label: "Edge start", min: 0, max: 2, step: 0.1, group: "Taste",
    help: "Tendency to work inward from the border." },
  { key: "temperature", label: "Randomness", min: 0.1, max: 3, step: 0.05, group: "Taste",
    help: "Softmax temperature. Low = always picks the most appealing idea (very repetitive)." },
  { key: "pocketSense", label: "Sees stranded pockets", min: 0, max: 1, step: 0.05, group: "Perception",
    help: "Chance to notice a district would strand an area smaller than a district." },
  { key: "modSense", label: "Checks area sizes", min: 0, max: 1, step: 0.05, group: "Perception",
    help: "Chance to notice a leftover area isn't a multiple of the district size." },
  { key: "voteCounting", label: "Counts votes", min: 0, max: 1, step: 0.05, group: "Perception",
    help: "Chance to notice there won't be enough blue left for the remaining wins." },
  { key: "paddingSkill", label: "Re-padding skill", min: 0, max: 1, step: 0.05, group: "Recovery",
    help: "When the leftover won't divide: chance to fix it by reshaping red padding (keeping the same blue groups)." },
  { key: "memory", label: "Remembers dead ends", min: 0, max: 1, step: 0.05, group: "Recovery",
    help: "Chance to remember a blue group failed from a position. Low = loops on the same mistake." },
  { key: "undoBias", label: "Undo instead of restart", min: 0, max: 1, step: 0.05, group: "Recovery",
    help: "When stuck: chance to undo the last district instead of clearing the board." },
  { key: "insight", label: "Insight rate", min: 0, max: 0.3, step: 0.005, group: "Recovery",
    help: "After each failure, loyalty/cut/bridge/reach biases shrink by this fraction." },
  { key: "maxMoves", label: "Patience (districts)", min: 30, max: 1500, step: 10, group: "Recovery",
    help: "Districts drawn before giving up." },
];

export const PLAYER_PRESETS = {
  novice: {
    efficiency: 1.5, clumpLoyalty: 2.0, cutAversion: 2.0, bridgeBlindness: 2.8, spanBlindness: 1.2,
    compactness: 1.2, salience: 1.0, edgePull: 0.3, temperature: 0.6,
    pocketSense: 0.6, modSense: 0.25, voteCounting: 0.25,
    paddingSkill: 0.5, memory: 0.35, undoBias: 0.55, insight: 0.02, maxMoves: 300,
  },
  casual: {
    efficiency: 3.0, clumpLoyalty: 1.3, cutAversion: 1.3, bridgeBlindness: 1.8, spanBlindness: 0.8,
    compactness: 0.9, salience: 0.8, edgePull: 0.3, temperature: 0.6,
    pocketSense: 0.85, modSense: 0.5, voteCounting: 0.55,
    paddingSkill: 0.8, memory: 0.65, undoBias: 0.6, insight: 0.06, maxMoves: 300,
  },
  expert: {
    efficiency: 5.0, clumpLoyalty: 0.7, cutAversion: 0.7, bridgeBlindness: 0.9, spanBlindness: 0.4,
    compactness: 0.5, salience: 0.4, edgePull: 0.2, temperature: 0.7,
    pocketSense: 0.97, modSense: 0.85, voteCounting: 0.9,
    paddingSkill: 0.95, memory: 0.9, undoBias: 0.7, insight: 0.1, maxMoves: 300,
  },
};

export const DEFAULT_PLAYER = { preset: "casual", ...PLAYER_PRESETS.casual };

const TASTE_DECAY = ["clumpLoyalty", "cutAversion", "bridgeBlindness", "spanBlindness"];
const DEAD_PENALTY = 3;

/** Per-board precomputation shared by all simulated players. */
export function preparePlayers(ctx, clumps = findClumps(ctx.bd), padWeights = PLAYER_PRESETS.casual) {
  const { bd } = ctx;
  const { k, m, N } = bd;
  const win = ctx.winning(k <= 7 ? Infinity : 1);
  const n = win.count;
  const clumpSize = clumps.list.map((c) => c.length);

  // group regions by their blue set
  const groupIndex = new Map();
  const groupOf = new Int32Array(n);
  const groups = [];
  const compact = new Float32Array(n);
  const edge = new Float32Array(n);
  let minPerim = Infinity;
  const perims = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const cells = regionCells(win, j);
    const blues = cells.filter((c) => bd.blue[c]).sort((a, b) => a - b);
    const key = blues.join(",");
    let g = groupIndex.get(key);
    if (g === undefined) {
      g = groups.length;
      groupIndex.set(key, g);
      groups.push({ key, blues, variants: [] });
    }
    groupOf[j] = g;
    groups[g].variants.push(j);
    perims[j] = perimeter(bd, cells);
    minPerim = Math.min(minPerim, perims[j]);
    let e = 0;
    for (const c of cells) e += bd.boundary[c];
    edge[j] = e / k;
  }
  for (let j = 0; j < n; j++) compact[j] = (perims[j] - minPerim) / k;

  const G = groups.length;
  const F = {
    waste: new Float32Array(G), whole: new Float32Array(G), cut: new Float32Array(G),
    bridge: new Float32Array(G), span: new Float32Array(G), salience: new Float32Array(G),
  };
  const inSet = new Uint8Array(N);
  groups.forEach((grp, g) => {
    const { blues } = grp;
    const perClump = new Map();
    for (const c of blues) perClump.set(clumps.of[c], (perClump.get(clumps.of[c]) ?? 0) + 1);
    let whole = 0, cut = 0, sal = 0;
    for (const [id, cnt] of perClump) {
      const size = clumpSize[id];
      if (size >= 2) {
        if (cnt === size) whole++;
        else cut++;
      }
      sal = Math.max(sal, size);
    }
    for (const c of blues) inSet[c] = 1;
    let pieces = 0;
    const seen = new Set();
    for (const b of blues) {
      if (seen.has(b)) continue;
      pieces++;
      const st = [b];
      seen.add(b);
      while (st.length) {
        const c = st.pop();
        for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
          const nb = bd.adj[e];
          if (inSet[nb] && !seen.has(nb)) {
            seen.add(nb);
            st.push(nb);
          }
        }
      }
    }
    for (const c of blues) inSet[c] = 0;
    let span = 0;
    for (let a = 0; a < blues.length; a++)
      for (let b = a + 1; b < blues.length; b++) span = Math.max(span, hexDistance(bd.cells[blues[a]], bd.cells[blues[b]]));
    F.waste[g] = blues.length - m;
    F.whole[g] = whole;
    F.cut[g] = cut;
    F.bridge[g] = Math.max(0, pieces - 1);
    F.span[g] = span / Math.max(1, k - 1);
    F.salience[g] = Math.min(3, sal / m);
    grp.clumps = [...perClump.keys()];
  });

  // padding preference: best-looking shapes first
  const padU = new Float32Array(n);
  for (let j = 0; j < n; j++) padU[j] = -padWeights.compactness * compact[j] + padWeights.edgePull * edge[j];
  for (const grp of groups) grp.variants.sort((a, b) => padU[b] - padU[a]);

  return { ctx, bd, win, n, G, groups, groupOf, F, padU, clumps };
}

function groupUtilities(prep, w, out) {
  const { F, G } = prep;
  for (let g = 0; g < G; g++) {
    out[g] =
      -w.efficiency * F.waste[g] +
      w.clumpLoyalty * F.whole[g] -
      w.cutAversion * F.cut[g] -
      w.bridgeBlindness * F.bridge[g] -
      w.spanBlindness * F.span[g] +
      w.salience * F.salience[g];
  }
}

function runPlayer(prep, params, rng, partitioner, recordTrace) {
  const { bd, win, G, groups, groupOf, padU } = prep;
  const { words, W, m, N, k } = bd;
  const w = { ...params };
  const Ug = new Float64Array(G);
  const P = new Float64Array(G);
  const firstVar = new Int32Array(G);
  groupUtilities(prep, w, Ug);
  const cov = Uint32Array.from(bd.pad);
  const placed = []; // region indices into win
  let wins = 0;
  let blueLeft = bd.B;
  let moves = 0;
  let failures = 0;
  let repeats = 0;
  let solved = false;
  const failedStates = new Set();
  const dead = new Map();
  const failCount = new Map(); // group -> count
  const frames = recordTrace ? [] : null;
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  const tmp = new Uint32Array(words);

  const groupKey = (arr) => arr.map((j) => groupOf[j]).sort((a, b) => a - b).join(",");
  const snapshot = (event) => {
    if (frames && frames.length < 800) frames.push({ placed: placed.slice(), event, moves });
  };
  const avail = (j, c) => {
    const mo = j * words;
    for (let x = 0; x < words; x++) if (win.masks[mo + x] & c[x]) return false;
    return true;
  };

  const pockets = (c) => {
    mark.fill(0);
    let smallest = Infinity;
    let badMod = false;
    for (let i = 0; i < N; i++) {
      if (mark[i] || ((c[i >> 5] >>> (i & 31)) & 1)) continue;
      let head = 0, tail = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const x = queue[head++];
        for (let e = bd.adjStart[x]; e < bd.adjStart[x + 1]; e++) {
          const nb = bd.adj[e];
          if (!mark[nb] && !((c[nb >> 5] >>> (nb & 31)) & 1)) {
            mark[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
      smallest = Math.min(smallest, tail);
      if (tail % k) badMod = true;
    }
    return { smallest, badMod };
  };

  const place = (j) => {
    placed.push(j);
    for (let x = 0; x < words; x++) cov[x] |= win.masks[j * words + x];
    wins++;
    blueLeft -= win.blue[j];
  };
  const unplace = () => {
    const j = placed.pop();
    for (let x = 0; x < words; x++) cov[x] &= ~win.masks[j * words + x];
    wins--;
    blueLeft += win.blue[j];
  };

  // Keep the same blue groups, look for a padding that makes the leftover divisible.
  const repad = () => {
    const gs = placed.map((j) => groupOf[j]);
    const c = Uint32Array.from(bd.pad);
    const pick = [];
    let budget = 4000;
    const rec = (i) => {
      if (--budget < 0) return false;
      if (i === gs.length) return partitioner.can(c);
      for (const v of groups[gs[i]].variants) {
        if (!avail(v, c)) continue;
        for (let x = 0; x < words; x++) c[x] |= win.masks[v * words + x];
        pick.push(v);
        if (rec(i + 1)) return true;
        pick.pop();
        for (let x = 0; x < words; x++) c[x] &= ~win.masks[v * words + x];
      }
      return false;
    };
    if (!rec(0)) return false;
    while (placed.length) unplace();
    for (const v of pick) place(v);
    return true;
  };

  // Swap the last district for another padding of the same blue group that leaves the
  // leftover looking healthy. Each padding is tried at most once per position.
  const reshapeTried = new Map();
  const reshapeLast = () => {
    const last = placed[placed.length - 1];
    const g = groupOf[last];
    const key = groupKey(placed.slice(0, -1)) + "|" + g;
    if (!reshapeTried.has(key)) reshapeTried.set(key, new Set([last]));
    const tried = reshapeTried.get(key);
    unplace();
    for (const v of groups[g].variants) {
      if (tried.has(v) || !avail(v, cov)) continue;
      tried.add(v);
      for (let x = 0; x < words; x++) tmp[x] = cov[x] | win.masks[v * words + x];
      if (lowestUncovered(tmp, 0, words) >= 0) {
        const pk = pockets(tmp);
        if (pk.smallest < k || pk.badMod) continue;
      }
      place(v);
      return true;
    }
    place(last);
    return false;
  };

  const fail = (reason) => {
    failures++;
    const key = groupKey(placed);
    if (failedStates.has(key)) repeats++;
    failedStates.add(key);
    for (const j of placed) failCount.set(groupOf[j], (failCount.get(groupOf[j]) ?? 0) + 1);
    // Remembering is soft: a failed idea becomes much less appealing from that position,
    // but can be revisited (people do come back to ideas they wrote off too early).
    if (placed.length && rng() < w.memory) {
      const prefix = groupKey(placed.slice(0, -1));
      if (!dead.has(prefix)) dead.set(prefix, new Map());
      const g = groupOf[placed[placed.length - 1]];
      dead.get(prefix).set(g, (dead.get(prefix).get(g) ?? 0) + 1);
    }
    for (const key2 of TASTE_DECAY) w[key2] *= 1 - w.insight;
    groupUtilities(prep, w, Ug);
    snapshot(reason);
    if (placed.length && rng() < w.undoBias) {
      unplace();
      if (reason === "fill" && placed.length && rng() < 0.4) unplace();
      snapshot("undo");
    } else {
      while (placed.length) unplace();
      snapshot("restart");
    }
  };

  while (moves < w.maxMoves) {
    if (wins >= W) {
      if (partitioner.can(cov)) {
        solved = true;
        snapshot("solved");
        break;
      }
      if (rng() < w.paddingSkill && repad()) {
        moves++;
        snapshot("repad");
        solved = true;
        snapshot("solved");
        break;
      }
      fail("fill");
      continue;
    }
    const deadHere = dead.get(groupKey(placed));
    let maxU = -Infinity;
    for (let g = 0; g < G; g++) {
      P[g] = 0;
      firstVar[g] = -1;
      for (const v of groups[g].variants) {
        if (avail(v, cov)) {
          firstVar[g] = v;
          break;
        }
      }
      if (firstVar[g] < 0) continue;
      const u = Ug[g] + padU[firstVar[g]] - (deadHere ? DEAD_PENALTY * (deadHere.get(g) ?? 0) : 0);
      P[g] = u; // temporarily store utility
      if (u > maxU) maxU = u;
    }
    let total = 0;
    for (let g = 0; g < G; g++) {
      if (firstVar[g] < 0) {
        P[g] = 0;
        continue;
      }
      P[g] = Math.exp((P[g] - maxU) / w.temperature);
      total += P[g];
    }
    let chosen = -1;
    for (let tries = 0; tries < 60 && total > 1e-300; tries++) {
      let r = rng() * total;
      let g = 0;
      for (; g < G; g++) {
        if (!P[g]) continue;
        r -= P[g];
        if (r <= 0) break;
      }
      if (g >= G) break;
      const needAfter = (W - wins - 1) * m;
      let ok = -1;
      if (!(blueLeft - groups[g].blues.length < needAfter && rng() < w.voteCounting)) {
        // try a few paddings of this group, best-looking first
        let tried = 0;
        for (const v of groups[g].variants) {
          if (tried >= 40) break;
          if (!avail(v, cov)) continue;
          tried++;
          for (let x = 0; x < words; x++) tmp[x] = cov[x] | win.masks[v * words + x];
          if (lowestUncovered(tmp, 0, words) >= 0) {
            const pk = pockets(tmp);
            if (pk.smallest < k && rng() < w.pocketSense) continue;
            if (pk.badMod && rng() < w.modSense) continue;
          }
          ok = v;
          break;
        }
      }
      if (ok < 0) {
        total -= P[g];
        P[g] = 0;
        continue;
      }
      chosen = ok;
      break;
    }
    if (chosen < 0) {
      if (!placed.length) break; // nothing drawable at all
      // Before abandoning the last idea, a player reshapes that district (same blues).
      if (rng() < w.paddingSkill && reshapeLast()) {
        moves++;
        snapshot("reshape");
        continue;
      }
      fail("stuck");
      continue;
    }
    place(chosen);
    moves++;
    snapshot("place");
  }
  return { solved, moves: solved ? moves : Math.max(moves, w.maxMoves), rawMoves: moves, failures, repeats, failCount, frames };
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

/** Difficulty uses the game's own names, from effort = districts drawn per successful solve. */
export const DIFFICULTY_BANDS = [
  { label: "easy", max: 2.5 },
  { label: "intermediate", max: 4 },
  { label: "medium", max: 6 },
  { label: "hard", max: 9 },
  { label: "extreme", max: Infinity },
];

export function difficultyFromEffort(effort, W) {
  const index = Math.log2(Math.max(1, effort) / Math.max(1, W));
  const band = DIFFICULTY_BANDS.find((b) => index < b.max) ?? DIFFICULTY_BANDS[DIFFICULTY_BANDS.length - 1];
  return { index, label: band.label, effort };
}

/**
 * Simulate `players` mock humans. solutionKeys: blue-set keys of correct winning districts
 * (so trap reporting can exclude districts that belong to the answer).
 */
export function simulatePlayers(ctx, params, { players = 40, seed = "mock", solutionKeys = new Set(), timeMs = 20000, onProgress, prep } = {}) {
  const { bd } = ctx;
  prep = prep ?? preparePlayers(ctx, undefined, params);
  const t0 = Date.now();
  const nPlayers = bd.k <= 7 ? players : Math.min(players, 16);
  const results = [];
  const partitioner = createPartitioner(bd);
  if (prep.n === 0) return { players: 0, solveRate: 0, empty: true };
  for (let i = 0; i < nPlayers; i++) {
    if (Date.now() - t0 > timeMs && results.length >= 5) break;
    results.push(runPlayer(prep, params, makeRng(`${seed}#${i}`), partitioner, false));
    if (onProgress && i % 5 === 4) onProgress((i + 1) / nPlayers);
  }
  const moves = results.map((r) => r.moves).sort((a, b) => a - b);
  const solved = results.filter((r) => r.solved);
  const totalFailures = results.reduce((a, r) => a + r.failures, 0);
  const totalRepeats = results.reduce((a, r) => a + r.repeats, 0);
  const median = quantile(moves, 0.5);

  // failure heat per cell (best-looking padding of each failed group)
  const failAgg = new Map();
  for (const r of results) for (const [g, c] of r.failCount) failAgg.set(g, (failAgg.get(g) ?? 0) + c);
  const heat = new Float64Array(bd.N);
  for (const [g, c] of failAgg) for (const cell of regionCells(prep.win, prep.groups[g].variants[0])) heat[cell] += c;
  const maxHeat = Math.max(1e-9, ...heat);
  const topTraps = [...failAgg.entries()]
    .filter(([g]) => !solutionKeys.has(prep.groups[g].key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([g, c]) => ({
      cells: regionCells(prep.win, prep.groups[g].variants[0]),
      blueCells: prep.groups[g].blues,
      count: c,
      share: totalFailures ? c / totalFailures : 0,
    }));

  // how often failed attempts kept each multi-cell clump whole (the bait "catch rate")
  const clumpCatch = prep.clumps.list.map(() => 0);
  for (const [g, c] of failAgg) {
    const grp = prep.groups[g];
    for (const id of grp.clumps) {
      const cl = prep.clumps.list[id];
      if (cl.length >= 2 && cl.every((x) => grp.blues.includes(x))) clumpCatch[id] += c;
    }
  }

  let medianIdx = 0;
  let best = Infinity;
  results.forEach((r, i) => {
    const d = Math.abs(r.moves - median);
    if (d < best) {
      best = d;
      medianIdx = i;
    }
  });
  const traced = runPlayer(prep, params, makeRng(`${seed}#${medianIdx}`), partitioner, true);
  const used = new Set();
  for (const f of traced.frames) for (const j of f.placed) used.add(j);
  const traceRegions = {};
  for (const j of used) traceRegions[j] = regionCells(prep.win, j);

  const solveRate = solved.length / results.length;
  return {
    players: results.length,
    solveRate,
    moves: {
      median,
      p25: quantile(moves, 0.25),
      p75: quantile(moves, 0.75),
      p90: quantile(moves, 0.9),
      mean: moves.reduce((a, b) => a + b, 0) / moves.length,
    },
    firstTry: results.filter((r) => r.solved && r.failures === 0).length / results.length,
    repeatRate: totalFailures ? totalRepeats / totalFailures : 0,
    failuresMedian: quantile(results.map((r) => r.failures).sort((a, b) => a - b), 0.5),
    heat: Array.from(heat, (h) => h / maxHeat),
    topTraps,
    clumpCatch: clumpCatch.map((c) => (totalFailures ? c / totalFailures : 0)),
    trace: { frames: traced.frames, regions: traceRegions, solved: traced.solved, moves: traced.rawMoves },
    // censored-data estimate: total districts drawn by everyone / number of solves
    difficulty: difficultyFromEffort(results.reduce((a, r) => a + r.rawMoves, 0) / Math.max(0.5, solved.length), bd.W),
    ms: Date.now() - t0,
  };
}
