// Puzzle generator: shape → planted answer → annealed coloring → uniqueness repair.
//
// 1. Shape: blob growth (compactness, real directional elongation, symmetry), lobes joined by
//    necks (chokepoints), or templates; optional holes; cell count snapped to a multiple of k.
// 2. Plant: split the shape into districts (compact ↔ snaky), pick the winners, put exactly
//    m blues in each winner (+ slack), none in losers. The planted partition is a valid
//    answer by construction, and every later move keeps it valid.
// 3. Anneal: swap a blue and a red *inside the same planted district* to maximise the target
//    score (bait clumps, everything split, no free districts, …).
// 4. Repair: while another answer exists, pick a swap that breaks it (cells in different
//    districts of the alternate answer) with the best target score, until unique.

import { makeRng } from "../../app/seededRandom.js";
import { DIRS, keyOf, makeBoard, hexDistance } from "./board.js";

/** Board view with a different coloring (keeps B / slack consistent). */
function withBlue(bd, blue) {
  let B = 0;
  for (let i = 0; i < bd.N; i++) B += blue[i];
  return { ...bd, blue, B, slack: B - bd.W * bd.m };
}
import { createContext } from "./regions.js";
import { solve } from "./solver.js";
import { structure, findClumps } from "./metrics.js";

export const DEFAULT_GEN = {
  regionSize: 7,
  colorToWin: 1,
  cells: 35,
  shape: {
    method: "blob", // blob | lobes | template | keep
    compactness: 0.45,
    elongation: 0,
    angle: 0,
    symmetry: "none", // none | mirror | mirror-h | rot2 | rot3 | rot6
    holes: 0,
    holeSize: 1,
    lobes: 3,
    neck: 2,
    template: "hexagon", // hexagon | rectangle | parallelogram | triangle | ring
    aspect: 1.4,
  },
  answer: {
    slack: 0,
    districtStyle: 0.35, // 0 compact … 1 snaky
    winnerLayout: "clustered", // clustered | spread | random
    baitAffinity: 0.6, // place winners' blues next to other winners' blues (builds clumps)
    bridgeAffinity: 0.5, // place blues far apart inside a district (forces bridges)
    planting: "junction", // junction (bait clumps across winner borders) | weighted
  },
  targets: {
    baitClumps: 2, // split clumps (size >= minBaitSize) wanted
    shatteredClumps: 0, // of those, clumps spread over as many districts as possible
    minBaitSize: 3,
    allClumpsSplit: true,
    noFreeDistricts: true,
    maxClumpSize: 10,
    hiddenWeight: 0.5,
    shatterWeight: 0.6,
    interlockWeight: 0.5,
    spanWeight: 0.3,
    singletonPenalty: 0.3,
  },
  search: { restarts: 60, annealSteps: 1200, repairSteps: 40, timeMs: 10000 },
  seed: "",
};

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------
const SQ3 = Math.sqrt(3);
const px = (q, r) => [SQ3 * (q + r / 2), 1.5 * r];
const parse = (key) => key.split(",").map(Number);
const nbrKeys = (q, r) => DIRS.map(([dq, dr]) => keyOf(q + dq, r + dr));

const SYMMETRY = {
  none: [],
  mirror: [(q, r) => [-q - r, r]],
  "mirror-h": [(q, r) => [q + r, -r]],
  rot2: [(q, r) => [-q, -r]],
  rot3: [(q, r) => [r, -q - r]],
  rot6: [(q, r) => [-r, q + r]],
};

function orbit(q, r, symmetry) {
  const gens = SYMMETRY[symmetry] ?? [];
  const out = new Map([[keyOf(q, r), [q, r]]]);
  const stack = [[q, r]];
  while (stack.length) {
    const [a, b] = stack.pop();
    for (const g of gens) {
      const [c, d] = g(a, b);
      const key = keyOf(c, d);
      if (!out.has(key)) {
        out.set(key, [c, d]);
        stack.push([c, d]);
      }
    }
  }
  return [...out.keys()];
}

function weightedPick(items, weights, rng) {
  let total = 0;
  for (const w of weights) total += w;
  let x = rng() * total;
  for (let i = 0; i < items.length; i++) {
    x -= weights[i];
    if (x <= 0) return items[i];
  }
  return items[items.length - 1];
}

function connected(S) {
  if (!S.size) return true;
  const start = S.values().next().value;
  const seen = new Set([start]);
  const st = [start];
  while (st.length) {
    const [q, r] = parse(st.pop());
    for (const n of nbrKeys(q, r)) if (S.has(n) && !seen.has(n)) {
      seen.add(n);
      st.push(n);
    }
  }
  return seen.size === S.size;
}

function frontierOf(S, forbidden) {
  const f = new Map();
  for (const key of S) {
    const [q, r] = parse(key);
    for (const n of nbrKeys(q, r)) if (!S.has(n) && !forbidden?.has(n)) f.set(n, (f.get(n) ?? 0) + 1);
  }
  return f;
}

function growBlob(S, target, { compactness = 0.5, elongation = 0, angle = 0, symmetry = "none", center = [0, 0] }, rng, forbidden) {
  const a = (angle * Math.PI) / 180;
  const [cx, cy] = px(center[0], center[1]);
  if (!S.size) for (const k of orbit(center[0], center[1], symmetry)) S.add(k);
  let guard = 0;
  while (S.size < target && guard++ < 5000) {
    const f = frontierOf(S, forbidden);
    if (!f.size) break;
    const items = [...f.keys()];
    const scale = 1 + Math.sqrt(S.size) / 1.5;
    const weights = items.map((key) => {
      const nIn = f.get(key);
      let w = Math.pow(nIn, 0.5 + 4 * compactness);
      if (elongation) {
        const [q, r] = parse(key);
        const [x, y] = px(q, r);
        const along = Math.abs((x - cx) * Math.cos(a) + (y - cy) * Math.sin(a));
        const across = Math.abs(-(x - cx) * Math.sin(a) + (y - cy) * Math.cos(a));
        w *= Math.exp((elongation * 2.4 * (along - across)) / scale);
      }
      return w + 1e-9;
    });
    const pick = weightedPick(items, weights, rng);
    const [q, r] = parse(pick);
    for (const k of orbit(q, r, symmetry)) if (!forbidden?.has(k)) S.add(k);
  }
  return S;
}

function hexLine(a, b) {
  const n = hexDistance({ q: a[0], r: a[1] }, { q: b[0], r: b[1] });
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = n ? i / n : 0;
    const fq = a[0] + (b[0] - a[0]) * t + 1e-6;
    const fr = a[1] + (b[1] - a[1]) * t + 1e-6;
    const fs = -fq - fr;
    let rq = Math.round(fq), rr = Math.round(fr), rs = Math.round(fs);
    const dq = Math.abs(rq - fq), dr = Math.abs(rr - fr), ds = Math.abs(rs - fs);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    out.push([rq, rr]);
  }
  return out;
}

function templateCells(t, target, aspect) {
  const make = (size) => {
    const out = [];
    if (t === "hexagon") {
      for (let q = -size; q <= size; q++)
        for (let r = Math.max(-size, -q - size); r <= Math.min(size, -q + size); r++) out.push([q, r]);
    } else if (t === "rectangle") {
      const h = size, w = Math.max(1, Math.round(aspect * size));
      for (let r = 0; r < h; r++) {
        const off = Math.floor(r / 2);
        for (let q = -off; q < w - off; q++) out.push([q, r]);
      }
    } else if (t === "parallelogram") {
      const h = size, w = Math.max(1, Math.round(aspect * size));
      for (let r = 0; r < h; r++) for (let q = 0; q < w; q++) out.push([q, r]);
    } else if (t === "triangle") {
      for (let q = 0; q < size; q++) for (let r = 0; q + r < size; r++) out.push([q, r]);
    } else if (t === "ring") {
      const inner = Math.max(0, Math.floor(size / 2) - 1);
      for (let q = -size; q <= size; q++)
        for (let r = Math.max(-size, -q - size); r <= Math.min(size, -q + size); r++) {
          const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
          if (d > inner) out.push([q, r]);
        }
    }
    return out;
  };
  let size = 1;
  while (make(size).length < target && size < 40) size++;
  return make(size).map(([q, r]) => keyOf(q, r));
}

function punchHoles(S, holes, holeSize, rng) {
  const forbidden = new Set();
  for (let h = 0; h < holes; h++) {
    for (let tries = 0; tries < 60; tries++) {
      const interior = [...S].filter((key) => {
        const [q, r] = parse(key);
        return nbrKeys(q, r).every((n) => S.has(n) && !forbidden.has(n));
      });
      if (!interior.length) break;
      const hole = [interior[Math.floor(rng() * interior.length)]];
      while (hole.length < holeSize) {
        const cand = [];
        for (const c of hole) {
          const [q, r] = parse(c);
          for (const n of nbrKeys(q, r)) if (interior.includes(n) && !hole.includes(n)) cand.push(n);
        }
        if (!cand.length) break;
        hole.push(cand[Math.floor(rng() * cand.length)]);
      }
      for (const c of hole) S.delete(c);
      if (connected(S)) {
        for (const c of hole) forbidden.add(c);
        break;
      }
      for (const c of hole) S.add(c);
    }
  }
  return forbidden;
}

function fitCount(S, target, rng, compactness, forbidden) {
  let guard = 0;
  while (S.size > target && guard++ < 2000) {
    const cands = [];
    const weights = [];
    for (const key of S) {
      const [q, r] = parse(key);
      const nIn = nbrKeys(q, r).filter((n) => S.has(n)).length;
      if (nIn >= 6) continue;
      cands.push(key);
      weights.push(Math.pow(7 - nIn, 2));
    }
    let removed = false;
    for (let t = 0; t < 30 && cands.length; t++) {
      const key = weightedPick(cands, weights, rng);
      S.delete(key);
      if (connected(S)) {
        removed = true;
        break;
      }
      S.add(key);
    }
    if (!removed) break;
  }
  guard = 0;
  while (S.size < target && guard++ < 2000) {
    const f = frontierOf(S, forbidden);
    if (!f.size) break;
    const items = [...f.keys()];
    const pick = weightedPick(items, items.map((k) => Math.pow(f.get(k), 1 + 2 * compactness)), rng);
    S.add(pick);
  }
  return S;
}

export function generateShape(opts, rng) {
  const sh = { ...DEFAULT_GEN.shape, ...opts.shape };
  const k = opts.regionSize;
  const target = Math.max(k, Math.round((opts.cells ?? 35) / k) * k);
  let S = new Set();
  let forbidden = null;
  if (sh.method === "template") {
    S = new Set(templateCells(sh.template, target, sh.aspect));
  } else if (sh.method === "lobes") {
    const L = Math.max(2, Math.min(6, sh.lobes | 0));
    const per = target / L;
    const centers = [[0, 0]];
    for (let i = 1; i < L; i++) {
      const base = centers[Math.floor(rng() * centers.length)];
      const ang = rng() * Math.PI * 2;
      const dist = Math.sqrt(per) * 1.05 + sh.neck;
      const fx = Math.cos(ang) * dist, fy = Math.sin(ang) * dist;
      // pixel → axial
      const r = Math.round(fy / 1.5);
      const q = Math.round(fx / SQ3 - r / 2);
      centers.push([base[0] + q, base[1] + r]);
    }
    centers.forEach((c, i) => {
      const lobe = growBlob(new Set(), per, { compactness: Math.max(0.6, sh.compactness), center: c }, rng);
      for (const key of lobe) S.add(key);
      if (i > 0) {
        // join to nearest earlier center through a 1-wide neck
        let best = centers[0];
        let bd = Infinity;
        for (let j = 0; j < i; j++) {
          const d = hexDistance({ q: c[0], r: c[1] }, { q: centers[j][0], r: centers[j][1] });
          if (d < bd) {
            bd = d;
            best = centers[j];
          }
        }
        for (const [q, r] of hexLine(c, best)) S.add(keyOf(q, r));
      }
    });
  } else {
    S = growBlob(new Set(), target, sh, rng);
  }
  if (sh.holes > 0) forbidden = punchHoles(S, sh.holes, Math.max(1, sh.holeSize | 0), rng);
  fitCount(S, target, rng, sh.compactness, forbidden);
  return [...S].map((key) => {
    const [q, r] = parse(key);
    return { q, r };
  });
}

// ---------------------------------------------------------------------------
// Planting
// ---------------------------------------------------------------------------

/** Random partition into districts of k by growth from the most constrained free cell. */
export function randomPartition(bd, rng, style = 0.3, attempts = 80, fixed = null) {
  const { N, k, R, adjStart, adj, cells } = bd;
  const owner = new Int32Array(N);
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  const freeOk = () => {
    mark.fill(0);
    for (let i = 0; i < N; i++) {
      if (owner[i] >= 0 || mark[i]) continue;
      let h = 0, t = 0;
      queue[t++] = i;
      mark[i] = 1;
      while (h < t) {
        const c = queue[h++];
        for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
          const n = adj[e];
          if (owner[n] < 0 && !mark[n]) {
            mark[n] = 1;
            queue[t++] = n;
          }
        }
      }
      if (t % k) return false;
    }
    return true;
  };
  const freeDeg = (c) => {
    let d = 0;
    for (let e = adjStart[c]; e < adjStart[c + 1]; e++) if (owner[adj[e]] < 0) d++;
    return d;
  };
  for (let attempt = 0; attempt < attempts; attempt++) {
    owner.fill(-1);
    const districts = fixed ? fixed.map((cs) => cs.slice()) : [];
    districts.forEach((cs, d) => cs.forEach((c) => (owner[c] = d)));
    let ok = !fixed || freeOk();
    for (let d = districts.length; d < R && ok; d++) {
      let best = [];
      let bestDeg = 99;
      for (let i = 0; i < N; i++) {
        if (owner[i] >= 0) continue;
        const dg = freeDeg(i);
        if (dg < bestDeg) {
          bestDeg = dg;
          best = [i];
        } else if (dg === bestDeg) best.push(i);
      }
      const seed = best[Math.floor(rng() * best.length)];
      let placed = null;
      for (let t = 0; t < 30 && !placed; t++) {
        const D = [seed];
        const inD = new Set(D);
        while (D.length < k) {
          const fr = new Map();
          for (const c of D)
            for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
              const n = adj[e];
              if (owner[n] < 0 && !inD.has(n)) fr.set(n, (fr.get(n) ?? 0) + 1);
            }
          if (!fr.size) break;
          const items = [...fr.keys()];
          const weights = items.map((n) => {
            const nIn = fr.get(n);
            const dist = hexDistance(cells[seed], cells[n]);
            const compactW = Math.pow(nIn, 3);
            const snakeW = (nIn === 1 ? 1 : 0.08) * Math.pow(1 + dist, 2);
            const corner = 1 + (0.6 * (6 - freeDeg(n))) / 6;
            return ((1 - style) * compactW + style * snakeW + 0.01) * corner;
          });
          const pick = weightedPick(items, weights, rng);
          D.push(pick);
          inD.add(pick);
        }
        if (D.length < k) continue;
        for (const c of D) owner[c] = d;
        if (freeOk()) placed = D;
        else for (const c of D) owner[c] = -1;
      }
      if (!placed) ok = false;
      else districts.push(placed);
    }
    if (ok) return districts;
  }
  return null;
}

function districtAdjacency(bd, districts) {
  const of = new Int32Array(bd.N);
  districts.forEach((cs, d) => cs.forEach((c) => (of[c] = d)));
  const adjD = districts.map(() => new Set());
  for (let c = 0; c < bd.N; c++)
    for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
      const n = bd.adj[e];
      if (of[n] !== of[c]) adjD[of[c]].add(of[n]);
    }
  return { of, adjD };
}

function chooseWinners(bd, districts, rng, layout) {
  const R = districts.length;
  const { adjD } = districtAdjacency(bd, districts);
  const order = [...Array(R).keys()].sort(() => rng() - 0.5);
  if (layout === "random") return new Set(order.slice(0, bd.W));
  const chosen = new Set([order[0]]);
  while (chosen.size < bd.W) {
    let cands;
    if (layout === "spread") {
      // farthest (graph distance) from chosen set
      const dist = new Array(R).fill(Infinity);
      const q = [...chosen];
      q.forEach((d) => (dist[d] = 0));
      for (let h = 0; h < q.length; h++) for (const n of adjD[q[h]]) if (dist[n] === Infinity) {
        dist[n] = dist[q[h]] + 1;
        q.push(n);
      }
      const maxD = Math.max(...order.filter((d) => !chosen.has(d)).map((d) => (dist[d] === Infinity ? 99 : dist[d])));
      cands = order.filter((d) => !chosen.has(d) && (dist[d] === Infinity ? 99 : dist[d]) === maxD);
    } else {
      cands = order.filter((d) => !chosen.has(d) && [...chosen].some((c) => adjD[c].has(d)));
      if (!cands.length) cands = order.filter((d) => !chosen.has(d));
    }
    chosen.add(cands[Math.floor(rng() * cands.length)]);
  }
  return chosen;
}

/** Several clustered picks; keep the one whose winners touch each other the most. */
function tightestWinners(bd, districts, rng, layout) {
  const { adjD } = districtAdjacency(bd, districts);
  let best = null;
  let bestScore = -1;
  for (let t = 0; t < 12; t++) {
    const w = [...chooseWinners(bd, districts, rng, layout === "spread" ? "clustered" : layout)];
    let score = 0;
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) if (adjD[w[i]].has(w[j])) score++;
    if (score > bestScore) {
      bestScore = score;
      best = w;
    }
  }
  return new Set(best);
}

/** Initial blues: exactly m per winner (+ slack spread), honoring locked cells. */
function plantBlues(bd, districts, winners, rng, answer, lockMap) {
  const { N, m, k } = bd;
  const slack = Math.max(0, answer.slack | 0);
  const { of } = districtAdjacency(bd, districts);
  const target = districts.map((_, d) => (winners.has(d) ? m : 0));
  // forced extras from locked blues
  let extrasLeft = slack;
  for (let d = 0; d < districts.length; d++) {
    const lockedBlue = districts[d].filter((c) => lockMap?.get(c) === 1).length;
    const lockedRed = districts[d].filter((c) => lockMap?.get(c) === 0).length;
    if (lockedBlue > target[d]) {
      const extra = lockedBlue - target[d];
      if (!winners.has(d) && lockedBlue >= m) return null;
      extrasLeft -= extra;
      target[d] = lockedBlue;
    }
    if (k - lockedRed < target[d]) return null;
  }
  if (extrasLeft < 0) return null;
  for (let tries = 0; extrasLeft > 0 && tries < 200; tries++) {
    const d = Math.floor(rng() * districts.length);
    const cap = winners.has(d) ? k - districts[d].filter((c) => lockMap?.get(c) === 0).length : m - 1;
    if (target[d] < cap) {
      target[d]++;
      extrasLeft--;
    }
  }
  if (extrasLeft > 0) return null;

  const blue = new Uint8Array(N);
  let failed = false;
  districts.forEach((cs, d) => {
    const locked = cs.filter((c) => lockMap?.has(c));
    locked.forEach((c) => (blue[c] = lockMap.get(c)));
    let need = target[d] - locked.filter((c) => lockMap.get(c) === 1).length;
    const free = cs.filter((c) => !lockMap?.has(c));
    // centre = cell minimising max distance within district
    let centre = cs[0];
    let bestEcc = Infinity;
    for (const a of cs) {
      const ecc = Math.max(...cs.map((b) => hexDistance(bd.cells[a], bd.cells[b])));
      if (ecc < bestEcc) {
        bestEcc = ecc;
        centre = a;
      }
    }
    const pool = free.slice();
    while (need > 0 && pool.length) {
      const weights = pool.map((c) => {
        let otherWin = 0;
        for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
          const n = bd.adj[e];
          if (of[n] !== d && winners.has(of[n])) otherWin++;
        }
        const far = hexDistance(bd.cells[c], bd.cells[centre]) / Math.max(1, bestEcc);
        return 1 + answer.baitAffinity * 4 * otherWin + answer.bridgeAffinity * 3 * far;
      });
      const pick = weightedPick(pool, weights, rng);
      blue[pick] = 1;
      pool.splice(pool.indexOf(pick), 1);
      need--;
    }
    if (need > 0) failed = true;
  });
  return failed ? null : blue;
}

// ---------------------------------------------------------------------------
// Scoring + search
// ---------------------------------------------------------------------------

export function targetEval(bd, districts, blue, T) {
  const b2 = withBlue(bd, blue);
  const st = structure(b2, districts, findClumps(b2));
  const c = st.counts;
  const baits = st.clumps.filter((cl) => cl.split && cl.size >= T.minBaitSize).length;
  // partial credit for split clumps still growing toward minBaitSize (smooth search landscape)
  const splitSizes = st.clumps.filter((cl) => cl.split).map((cl) => cl.size).sort((a, b) => b - a);
  let s = 0;
  for (let i = 0; i < Math.min(T.baitClumps, splitSizes.length); i++) s += 4 * Math.min(1, splitSizes[i] / T.minBaitSize);
  s += 0.5 * Math.max(0, baits - T.baitClumps);
  if (T.allClumpsSplit) s -= 3 * c.intactClumps;
  if (T.noFreeDistricts) s -= 3 * c.freeDistricts;
  s += T.hiddenWeight * Math.min(c.hiddenSplits, 3);
  s += T.shatterWeight * 2 * c.shatterAvg;
  s += T.interlockWeight * Math.min(c.interlock, 3);
  s += (T.spanWeight * 2 * c.bridgeSpan) / bd.k;
  s -= T.singletonPenalty * Math.max(0, c.singletons - bd.W);
  if (c.maxClump > T.maxClumpSize) s -= 2 * (c.maxClump - T.maxClumpSize);
  const S = T.shatteredClumps ?? 0;
  const shattered = st.clumps.filter((cl) => cl.shattered && cl.size >= T.minBaitSize).length;
  if (S > 0) {
    // partial credit: how far the best S clumps are toward being shattered (and big enough)
    const prog = st.clumps
      .filter((cl) => cl.size >= 2)
      .map((cl) => (cl.shatter ?? 0) * Math.min(1, cl.size / T.minBaitSize))
      .sort((a, b) => b - a);
    for (let i = 0; i < Math.min(S, prog.length); i++) s += 5 * prog[i];
  }
  const goals =
    shattered >= S &&
    baits >= T.baitClumps &&
    (!T.allClumpsSplit || c.intactClumps === 0) &&
    (!T.noFreeDistricts || c.freeDistricts === 0) &&
    c.maxClump <= T.maxClumpSize;
  return { score: s, goals, baits, shattered, counts: c };
}

function swapsInDistricts(districts, blue, lockMap) {
  const out = [];
  districts.forEach((cs) => {
    const bl = cs.filter((c) => blue[c] && !lockMap?.has(c));
    const rd = cs.filter((c) => !blue[c] && !lockMap?.has(c));
    for (const x of bl) for (const y of rd) out.push([x, y]);
  });
  return out;
}

function anneal(bd, districts, blue, T, steps, rng, lockMap) {
  let cur = blue.slice();
  let curEval = targetEval(bd, districts, cur, T);
  let best = cur.slice();
  let bestEval = curEval;
  const movable = districts.filter((cs) => {
    const free = cs.filter((c) => !lockMap?.has(c));
    return free.some((c) => cur[c]) && free.some((c) => !cur[c]);
  });
  if (!movable.length) return { blue: best, evalr: bestEval };
  for (let i = 0; i < steps; i++) {
    const temp = 1.2 * (1 - i / steps) + 0.02;
    const cs = movable[Math.floor(rng() * movable.length)];
    const bl = cs.filter((c) => cur[c] && !lockMap?.has(c));
    const rd = cs.filter((c) => !cur[c] && !lockMap?.has(c));
    if (!bl.length || !rd.length) continue;
    const x = bl[Math.floor(rng() * bl.length)];
    const y = rd[Math.floor(rng() * rd.length)];
    cur[x] = 0;
    cur[y] = 1;
    const ev = targetEval(bd, districts, cur, T);
    const delta = ev.score - curEval.score;
    if (delta >= 0 || rng() < Math.exp(delta / temp)) {
      curEval = ev;
      if (ev.score > bestEval.score) {
        bestEval = ev;
        best = cur.slice();
      }
    } else {
      cur[x] = 1;
      cur[y] = 0;
    }
  }
  return { blue: best, evalr: bestEval };
}

/**
 * Junction-first planting: grow each bait clump so it straddles several winning districts
 * (it must then be split). Shattered clumps touch every winner they can (min(size, W));
 * other bait clumps straddle two. The remaining blues become isolated cells, which forces
 * red bridges. Locked cells are respected (locked blues count toward the budgets).
 */
function plantJunctions(bd, districts, winners, rng, answer, T, lockMap) {
  const { N, m, k, W: Wn } = bd;
  const { of } = districtAdjacency(bd, districts);
  const blue = new Uint8Array(N);
  const owner = new Int32Array(N).fill(-1); // clump id per blue cell
  const budget = districts.map((_, d) => (winners.has(d) ? m : 0));
  let extras = Math.max(0, answer.slack | 0);
  const lockedRed = (c) => lockMap?.get(c) === 0;
  if (lockMap)
    for (const [c, col] of lockMap) {
      if (col !== 1) continue;
      blue[c] = 1;
      owner[c] = -1000 - c;
      if (budget[of[c]] > 0) budget[of[c]]--;
      else extras--; // beyond a winner's bare majority, or inside a loser → a spare vote
    }
  if (extras < 0) return null;
  for (let d = 0; d < districts.length; d++)
    if (!winners.has(d) && districts[d].filter((c) => blue[c]).length >= m) return null;

  const touchesOther = (c, id) => {
    for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
      const n = bd.adj[e];
      if (blue[n] && owner[n] !== id) return true;
    }
    return false;
  };
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  /**
   * Grow one clump of >= size cells spanning >= pieces winning districts: from a random start,
   * repeatedly add the shortest path (through free cells of winning districts, within each
   * district's blue budget) to a district not yet touched, then pad to the target size.
   */
  const buildClump = (id, size, pieces, maxSize) => {
    const usable = (c, take) =>
      !blue[c] && !lockedRed(c) && winners.has(of[c]) && budget[of[c]] - (take.get(of[c]) ?? 0) > 0 && !touchesOther(c, id);
    const starts = shuffle([...Array(N).keys()].filter((c) => usable(c, new Map())));
    for (const start of starts.slice(0, 40)) {
      const clump = [start];
      const inC = new Set(clump);
      const take = new Map([[of[start], 1]]);
      const add = (c) => {
        clump.push(c);
        inC.add(c);
        take.set(of[c], (take.get(of[c]) ?? 0) + 1);
      };
      let failed = false;
      while (take.size < pieces && !failed) {
        // multi-source BFS from the clump; costs are checked per district along the path
        const prev = new Map();
        const queue = [];
        for (const c of clump) prev.set(c, -1);
        for (const c of clump) queue.push(c);
        let hit = -1;
        for (let h = 0; h < queue.length && hit < 0; h++) {
          const x = queue[h];
          for (let e = bd.adjStart[x]; e < bd.adjStart[x + 1]; e++) {
            const n = bd.adj[e];
            if (prev.has(n) || !usable(n, take)) continue;
            prev.set(n, x);
            if (!take.has(of[n])) {
              hit = n;
              break;
            }
            queue.push(n);
          }
        }
        if (hit < 0) {
          failed = true;
          break;
        }
        const path = [];
        for (let c = hit; c !== -1 && !inC.has(c); c = prev.get(c)) path.push(c);
        // budget check for the whole path
        const extra = new Map();
        for (const c of path) extra.set(of[c], (extra.get(of[c]) ?? 0) + 1);
        for (const [d, n] of extra) if ((take.get(d) ?? 0) + n > budget[d]) failed = true;
        if (failed || clump.length + path.length > maxSize) {
          failed = true;
          break;
        }
        path.reverse().forEach(add);
      }
      if (failed || take.size < pieces) continue;
      while (clump.length < size) {
        const inside = [];
        for (const c of clump)
          for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
            const n = bd.adj[e];
            if (!inC.has(n) && take.has(of[n]) && usable(n, take)) inside.push(n);
          }
        if (!inside.length) break;
        add(inside[Math.floor(rng() * inside.length)]);
      }
      if (clump.length < size) continue;
      for (const c of clump) {
        blue[c] = 1;
        owner[c] = id;
        budget[of[c]]--;
      }
      return clump;
    }
    return null;
  };
  /** Pad an existing clump with neighbouring free cells in districts it already touches. */
  const padClump = (clump, id, size) => {
    const touched = new Set(clump.map((c) => of[c]));
    while (clump.length < size) {
      const cand = [];
      for (const c of clump)
        for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
          const n = bd.adj[e];
          if (!blue[n] && !lockedRed(n) && touched.has(of[n]) && budget[of[n]] > 0 && !touchesOther(n, id)) cand.push(n);
        }
      if (!cand.length) return;
      const c = cand[Math.floor(rng() * cand.length)];
      blue[c] = 1;
      owner[c] = id;
      budget[of[c]]--;
      clump.push(c);
    }
  };

  const S = Math.max(0, T.shatteredClumps ?? 0);
  const totalBaits = Math.max(T.baitClumps, S);
  let id = 0;
  // shattered clumps: big blobs cut across every winning district (like puzzle #8).
  // Build every skeleton first (just enough cells to touch all winners), then pad them —
  // padding first would swallow the only spot where the winners meet.
  const share = Math.max(1, Math.floor((m * Wn) / Math.max(1, totalBaits)));
  const skeletons = [];
  for (let i = 0; i < S; i++) {
    const sk = buildClump(id, Wn, Wn, Wn + 3);
    if (!sk) return null;
    skeletons.push({ id: id++, cells: sk });
  }
  for (const sk of skeletons) {
    const minSize = Math.max(T.minBaitSize, Wn);
    padClump(sk.cells, sk.id, Math.max(minSize, Math.min(share, minSize + Math.floor(rng() * Wn))));
  }
  for (let i = S; i < totalBaits; i++) buildClump(id++, T.minBaitSize + (rng() < 0.35 ? 1 : 0), 2, T.minBaitSize + 3);

  // remaining blues: isolated cells far from the district's other blues (forces bridges)
  for (const d of winners) {
    let guard = 0;
    while (budget[d] > 0 && guard++ < 50) {
      const cs = districts[d].filter((c) => !blue[c] && !lockedRed(c) && !touchesOther(c, -2));
      if (!cs.length) break;
      const weights = cs.map((c) => {
        let minD = Infinity;
        for (const b of districts[d]) if (blue[b]) minD = Math.min(minD, hexDistance(bd.cells[b], bd.cells[c]));
        return 1 + answer.bridgeAffinity * 2 * (minD === Infinity ? 1 : minD);
      });
      const c = weightedPick(cs, weights, rng);
      blue[c] = 1;
      owner[c] = -2 - c;
      budget[d]--;
    }
    // fall back to any free cell if isolation was impossible
    for (const c of districts[d])
      if (budget[d] > 0 && !blue[c] && !lockedRed(c)) {
        blue[c] = 1;
        budget[d]--;
      }
    if (budget[d] > 0) return null;
  }
  // spare votes: random free cells, keeping losers losing
  for (let t = 0; extras > 0 && t < 400; t++) {
    const d = Math.floor(rng() * districts.length);
    const cnt = districts[d].filter((c) => blue[c]).length;
    const cap = winners.has(d) ? k : m - 1;
    const free = districts[d].filter((c) => !blue[c] && !lockedRed(c));
    if (cnt < cap && free.length) {
      blue[free[Math.floor(rng() * free.length)]] = 1;
      extras--;
    }
  }
  return extras > 0 ? null : blue;
}

/**
 * Blob-first planting for shattered clumps (the structure of puzzle #8, generalized):
 *  1. grow S blue blobs, each made of W pieces (one per winning district), blobs kept apart;
 *  2. each winning district = its piece of every blob, joined by short red bridges, padded to k;
 *  3. top up each winner to exactly m blues with isolated cells; split the rest into losers.
 * Returns { districts, blue } or null. Winners are districts 0..W-1.
 */
function plantBlobs(bd, rng, answer, T, lockMap) {
  const { N, k, m, W: Wn, adjStart, adj } = bd;
  const S = Math.max(1, T.shatteredClumps | 0);
  if (S * Wn > Wn * m) return null;
  const nbrs = (c) => adj.subarray(adjStart[c], adjStart[c + 1]);
  const lockedRed = (c) => lockMap?.get(c) === 0;
  const lockedBlue = (c) => lockMap?.get(c) === 1;
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const cap = Math.max(1, Math.floor(m / S));

  for (let attempt = 0; attempt < 40; attempt++) {
    const blob = new Int32Array(N).fill(-1);
    const owner = new Int32Array(N).fill(-1);
    const blue = new Uint8Array(N);
    // piece sizes: size[i][j] = cells of blob j in winner i
    const size = Array.from({ length: Wn }, () => Array.from({ length: S }, () => 1 + Math.floor(rng() * cap)));
    for (let j = 0; j < S; j++) {
      let guard = 0;
      while (size.reduce((a, row) => a + row[j], 0) < T.minBaitSize && guard++ < 50) {
        const i = Math.floor(rng() * Wn);
        if (size[i][j] < cap && size[i].reduce((a, b) => a + b, 0) < m) size[i][j]++;
      }
    }
    const nearOther = (c, j) => nbrs(c).some((n) => blob[n] >= 0 && blob[n] !== j);
    const free = (c, j) => blob[c] < 0 && !lockedRed(c) && !nearOther(c, j);
    const dist = (c) => {
      // BFS distance to nearest existing blob cell (cheap: N small)
      let best = Infinity;
      for (let x = 0; x < N; x++) if (blob[x] >= 0) best = Math.min(best, hexDistance(bd.cells[x], bd.cells[c]));
      return best;
    };
    const pieces = Array.from({ length: S }, () => []);
    let ok = true;
    for (let j = 0; j < S && ok; j++) {
      let starts = [...Array(N).keys()].filter((c) => free(c, j));
      if (j > 0) {
        const want = 2 + Math.floor(rng() * 2);
        const near = starts.filter((c) => dist(c) === want);
        starts = near.length ? near : starts.filter((c) => dist(c) >= 2);
      }
      if (!starts.length) {
        ok = false;
        break;
      }
      for (let i = 0; i < Wn && ok; i++) {
        let seedCells;
        if (i === 0) seedCells = [pick(starts)];
        else {
          seedCells = [];
          for (let c = 0; c < N; c++) if (blob[c] === j) for (const n of nbrs(c)) if (free(n, j)) seedCells.push(n);
        }
        if (!seedCells.length) {
          ok = false;
          break;
        }
        const piece = [pick(seedCells)];
        blob[piece[0]] = j;
        while (piece.length < size[i][j]) {
          const fr = [];
          for (const c of piece) for (const n of nbrs(c)) if (free(n, j)) fr.push(n);
          if (!fr.length) {
            ok = false;
            break;
          }
          const c = pick(fr);
          blob[c] = j;
          piece.push(c);
        }
        pieces[j].push(piece);
      }
    }
    if (!ok) continue;

    // winning districts: piece of every blob, joined by red bridges
    const winnersCells = [];
    const order = [...Array(Wn).keys()].sort(() => rng() - 0.5);
    // pair each winner's pieces across blobs by proximity (greedy nearest matching)
    const pieceDist = (a, b) => Math.min(...a.flatMap((x) => b.map((y) => hexDistance(bd.cells[x], bd.cells[y]))));
    for (let j = 1; j < S; j++) {
      const left = pieces[j].slice();
      const matched = [];
      const ref = pieces[0].map((p0, w) => ({ w, p0 })).sort(() => rng() - 0.5);
      for (const { w, p0 } of ref) {
        let bi = 0;
        for (let x = 1; x < left.length; x++) if (pieceDist(p0, left[x]) < pieceDist(p0, left[bi])) bi = x;
        matched[w] = left.splice(bi, 1)[0];
      }
      pieces[j] = matched;
    }
    for (const w of order) {
      const members = new Set();
      for (let j = 0; j < S; j++) for (const c of pieces[j][w]) members.add(c);
      for (const c of members) owner[c] = w;
      const comp = (start) => {
        const seen = new Set([start]);
        const st = [start];
        while (st.length) {
          const x = st.pop();
          for (const n of nbrs(x)) if (members.has(n) && !seen.has(n)) {
            seen.add(n);
            st.push(n);
          }
        }
        return seen;
      };
      let guard = 0;
      while (ok && guard++ < 10) {
        const first = comp(members.values().next().value);
        if (first.size === members.size) break;
        // BFS through unowned non-blob cells to another component
        const prev = new Map();
        const queue = [...first];
        for (const c of first) prev.set(c, -1);
        let hit = -1;
        for (let h = 0; h < queue.length && hit < 0; h++) {
          for (const n of nbrs(queue[h])) {
            if (prev.has(n)) continue;
            if (members.has(n)) {
              prev.set(n, queue[h]);
              hit = n;
              break;
            }
            if (owner[n] >= 0 || blob[n] >= 0) continue;
            prev.set(n, queue[h]);
            queue.push(n);
          }
        }
        if (hit < 0) {
          ok = false;
          break;
        }
        for (let c = prev.get(hit); c !== -1 && !first.has(c); c = prev.get(c)) {
          members.add(c);
          owner[c] = w;
        }
        if (members.size > k) ok = false;
      }
      if (!ok) break;
      // pad with neighbouring free cells (prefer cells away from blobs)
      while (members.size < k) {
        const fr = [];
        for (const c of members) for (const n of nbrs(c)) if (owner[n] < 0 && blob[n] < 0) fr.push(n);
        if (!fr.length) {
          ok = false;
          break;
        }
        const c = pick(fr);
        members.add(c);
        owner[c] = w;
      }
      if (!ok) break;
      winnersCells[w] = [...members];
    }
    if (!ok) continue;

    for (let c = 0; c < N; c++) if (blob[c] >= 0) blue[c] = 1;
    // top up each winner to exactly m blues with isolated cells
    for (let w = 0; w < Wn && ok; w++) {
      let need = m - winnersCells[w].filter((c) => blue[c]).length;
      while (need > 0) {
        const cand = winnersCells[w].filter((c) => !blue[c] && !lockedRed(c) && !nbrs(c).some((n) => blue[n]));
        if (!cand.length) {
          ok = false;
          break;
        }
        blue[pick(cand)] = 1;
        need--;
      }
    }
    if (!ok) continue;

    const districts = randomPartition(bd, rng, answer.districtStyle, 30, winnersCells);
    if (!districts) continue;
    // spare votes go into losers (kept below a majority)
    let extras = Math.max(0, answer.slack | 0);
    for (let t = 0; extras > 0 && t < 400; t++) {
      const d = Wn + Math.floor(rng() * Math.max(1, districts.length - Wn));
      if (!districts[d]) break;
      const cnt = districts[d].filter((c) => blue[c]).length;
      const cand = districts[d].filter((c) => !blue[c] && !lockedRed(c));
      if (cnt < m - 1 && cand.length) {
        blue[pick(cand)] = 1;
        extras--;
      }
    }
    if (extras > 0) continue;
    // locks must hold exactly
    if (lockMap && [...lockMap].some(([c, col]) => (col === 1) !== !!blue[c])) continue;
    if ([...Array(N).keys()].some((c) => lockedBlue(c) && !blue[c])) continue;
    return { districts, blue };
  }
  return null;
}

function plantedKey(districts, blue) {
  return districts
    .map((cs) => cs.filter((c) => blue[c]).sort((a, b) => a - b).join(","))
    .filter(Boolean)
    .sort()
    .join("|");
}

function solveColoring(bd, blue, limits) {
  const b2 = withBlue(bd, blue);
  const ctx = createContext(b2);
  return solve(ctx, limits);
}

/** Kill alternate answers with in-district swaps, preferring high target score. */
function repairUnique(bd, districts, blue, T, steps, rng, lockMap, deadline) {
  let cur = blue.slice();
  const seen = new Set();
    for (let i = 0; i < steps && Date.now() < deadline; i++) {
    const res = solveColoring(bd, cur, { maxIdeas: 2, maxSolutions: 3000, timeMs: 1500, maxNodes: 3e6 });
    const key = plantedKey(districts, cur);
    const alt = res.ideas.find((idea) => idea.key !== key);
    if (!alt) return { blue: cur, unique: res.complete && res.ideas.length === 1, ideas: res.ideas.length, res };
    seen.add(cur.join(""));
    // districts of the alternate answer
    const altOf = new Int32Array(bd.N).fill(-1);
    const sol = alt.solutions[0];
    sol.forEach((ri, d) => {
      for (let j = 0; j < res.regs.k; j++) altOf[res.regs.cells[ri * res.regs.k + j]] = d;
    });
    const cands = swapsInDistricts(districts, cur, lockMap).filter(([x, y]) => altOf[x] !== altOf[y]);
    if (!cands.length) break;
    const scored = cands.map(([x, y]) => {
      cur[x] = 0;
      cur[y] = 1;
      const ev = targetEval(bd, districts, cur, T);
      // strongly prefer fixes that keep every target met (e.g. don't un-shatter a clump)
      const s = ev.score + (ev.goals ? 12 : 0) + rng() * 0.3;
      const sig = cur.join("");
      cur[x] = 1;
      cur[y] = 0;
      return { x, y, s, sig };
    });
    scored.sort((a, b) => b.s - a.s);
    const pick = scored.find((c) => !seen.has(c.sig)) ?? scored[0];
    cur[pick.x] = 0;
    cur[pick.y] = 1;
  }
  const res = solveColoring(bd, cur, { maxIdeas: 2, maxSolutions: 3000, timeMs: 1500 });
  return { blue: cur, unique: !!res && res.complete && res.ideas.length === 1, ideas: res?.ideas.length ?? 0, res };
}

/**
 * Free annealing: swap any blue/red pair (locks respected) and re-solve every step, so the
 * answer's districts can change too. Slower per step than in-district swaps, but it reaches
 * structures a fixed planted partition can't (e.g. two shattered clumps with one answer).
 */
function freeAnneal(bd, blue, T, rng, lockMap, deadline, maxSteps = 20000) {
  const evaluate = (b) => {
    const res = solveColoring(bd, b, { maxIdeas: 3, timeMs: 400, maxNodes: 4e5 });
    if (!res.ideas.length) return null;
    const districts = res.ideas[0].solutions[0].map((ri) => Array.from(res.regs.cells.subarray(ri * bd.k, ri * bd.k + bd.k)));
    const ev = targetEval(bd, districts, b, T);
    const unique = res.complete && res.ideas.length === 1;
    const score = ev.score + (unique ? 20 : -6 * (res.ideas.length - 1)) + (unique && ev.goals ? 50 : 0);
    return { score, unique, goals: ev.goals, districts, ideas: res.ideas.length };
  };
  let cur = Uint8Array.from(blue);
  let ev = evaluate(cur);
  if (!ev) return null;
  let best = { blue: cur.slice(), ...ev };
  const movable = [...Array(bd.N).keys()].filter((c) => !lockMap?.has(c));
  for (let step = 0; step < maxSteps && Date.now() < deadline; step++) {
    if (best.unique && best.goals) break;
    const cycle = (step % 500) / 500; // reheat every 500 steps so a chain doesn't freeze in one basin
    const temp = 2.5 * (1 - cycle) + 0.05;
    const bl = movable.filter((c) => cur[c]);
    const rd = movable.filter((c) => !cur[c]);
    if (!bl.length || !rd.length) break;
    const x = bl[Math.floor(rng() * bl.length)];
    const y = rd[Math.floor(rng() * rd.length)];
    cur[x] = 0;
    cur[y] = 1;
    const e2 = evaluate(cur);
    if (e2 && (e2.score >= ev.score || rng() < Math.exp((e2.score - ev.score) / temp))) {
      ev = e2;
      if (ev.score > best.score) best = { blue: cur.slice(), ...ev };
    } else {
      cur[x] = 1;
      cur[y] = 0;
    }
  }
  return best;
}

function toMapData(bd, blue) {
  return bd.cells.map((c, i) => ({ q: c.q, r: c.r, s: -c.q - c.r, color: blue[i] ? bd.colorToWin : 1 - bd.colorToWin }));
}

/**
 * Generate a puzzle.
 * @param opts     DEFAULT_GEN-shaped options (partial is fine)
 * @param baseMap  optional existing map [{q,r,color}] — its shape is kept (method "keep" / recolor / improve)
 * @param locks    optional { "q,r": color } cells whose color must not change
 * @param mode     "new" (new shape + answer) | "recolor" (keep shape, new answer) | "improve" (keep answer)
 */
export function generate(rawOpts = {}, { baseMap = null, locks = null, mode = "new", onProgress } = {}) {
  const opts = {
    ...DEFAULT_GEN, ...rawOpts,
    shape: { ...DEFAULT_GEN.shape, ...rawOpts.shape },
    answer: { ...DEFAULT_GEN.answer, ...rawOpts.answer },
    targets: { ...DEFAULT_GEN.targets, ...rawOpts.targets },
    search: { ...DEFAULT_GEN.search, ...rawOpts.search },
  };
  const seed = opts.seed || `${Date.now()}:${Math.random()}`;
  const rng = makeRng(seed);
  const t0 = Date.now();
  const deadline = t0 + opts.search.timeMs;
  const k = opts.regionSize;
  const T = opts.targets;
  const log = [];

  let shapeCells;
  if (baseMap && (mode !== "new" || opts.shape.method === "keep")) shapeCells = baseMap.map((c) => ({ q: c.q, r: c.r }));
  else shapeCells = generateShape(opts, rng);
  const bd = makeBoard(shapeCells.map((c) => ({ ...c, color: 1 - opts.colorToWin })), k, opts.colorToWin);
  if (!bd.divisible) {
    return { ok: false, error: `Shape has ${bd.N} cells — not a multiple of ${k}.`, seed };
  }
  const lockMap = new Map();
  if (locks) for (const [key, color] of Object.entries(locks)) {
    const i = bd.index.get(key);
    if (i !== undefined) lockMap.set(i, color === opts.colorToWin ? 1 : 0);
  }

  // improve: keep the current answer (first idea) as the planted partition
  let keepDistricts = null;
  let startBlue = null;
  if (mode === "improve" && baseMap) {
    const cur = makeBoard(baseMap, k, opts.colorToWin);
    const res = solve(createContext(cur), { maxIdeas: 4, timeMs: 3000 });
    if (res.ideas.length) {
      const sol = res.ideas[0].solutions[0];
      keepDistricts = sol.map((ri) => Array.from(res.regs.cells.subarray(ri * k, ri * k + k)));
      startBlue = cur.blue;
      log.push(`improving answer 1 of ${res.ideas.length}${res.complete ? "" : "+"}`);
    } else {
      log.push("current map has no answer → planting a new one");
    }
  }

  let best = null;
  let restarts = 0;
  // Planted restarts get the first 40% of the budget; if they haven't produced a unique map that
  // meets the targets, free annealing gets the rest. Measured: 42/7 unique 17% → 93%, 49/7 3% → 54%,
  // two shattered clumps 0 → ~0.3/CPU-min. search.freeAnneal: false disables it.
  const freePhase = !keepDistricts && opts.search.freeAnneal !== false;
  const plantDeadline = freePhase ? t0 + opts.search.timeMs * 0.4 : deadline;
  for (; restarts < opts.search.restarts && Date.now() < plantDeadline; restarts++) {
    onProgress?.({ phase: "restart", restart: restarts, best: best?.summary });
    const style =
      (T.shatteredClumps ?? 0) > 1 && restarts % 2 === 1 ? Math.min(1, opts.answer.districtStyle + 0.35) : opts.answer.districtStyle;
    // shattered targets: most restarts build the answer blob-first
    const blobFirst = !keepDistricts && (T.shatteredClumps ?? 0) > 0 && opts.answer.planting !== "weighted" && restarts % 3 !== 2;
    const planted = blobFirst ? plantBlobs(bd, rng, opts.answer, T, lockMap) : null;
    const districts = planted?.districts ?? keepDistricts ?? randomPartition(bd, rng, style);
    if (!districts) {
      log.push("could not split shape into districts");
      continue;
    }
    let blue;
    if (planted) blue = planted.blue;
    else if (startBlue && restarts === 0) blue = Uint8Array.from(startBlue);
    else {
      const winners = keepDistricts
        ? new Set(keepDistricts.map((cs, d) => (cs.filter((c) => startBlue?.[c]).length >= bd.m ? d : -1)).filter((d) => d >= 0))
        : (T.shatteredClumps ?? 0) > 0
          ? tightestWinners(bd, districts, rng, opts.answer.winnerLayout)
          : chooseWinners(bd, districts, rng, opts.answer.winnerLayout);
      if (winners.size < bd.W) for (let d = 0; winners.size < bd.W; d++) winners.add(d);
      // alternate junction-first and weighted planting across restarts (diversity)
      const wantsBait = T.baitClumps > 0 || (T.shatteredClumps ?? 0) > 0;
      const junction = opts.answer.planting !== "weighted" && wantsBait && restarts % 4 !== 3;
      blue = junction ? plantJunctions(bd, districts, winners, rng, opts.answer, T, lockMap) : null;
      if (!blue) blue = plantBlues(bd, districts, winners, rng, opts.answer, lockMap);
      if (!blue) {
        log.push("locked cells don't fit this partition, retrying");
        continue;
      }
    }
    const annealed = anneal(bd, districts, blue, T, opts.search.annealSteps, rng, lockMap);
    const repairSteps = opts.search.repairSteps + 10 * Math.max(0, bd.R - 5) + 20 * (T.shatteredClumps ?? 0);
    const rep = repairUnique(bd, districts, annealed.blue, T, repairSteps, rng, lockMap, deadline);
    const ev = targetEval(bd, districts, rep.blue, T);
    const total = (rep.unique ? 1000 : -50 * Math.max(0, rep.ideas - 1) - (rep.ideas === 0 ? 500 : 0)) + ev.score + (ev.goals ? 60 : 0);
    const summary = { unique: rep.unique, ideas: rep.ideas, goals: ev.goals, score: ev.score, baits: ev.baits, shattered: ev.shattered };
    if (!best || total > best.total) best = { total, blue: rep.blue, districts, summary, counts: ev.counts };
    if (rep.unique && ev.goals) break;
  }
  if (freePhase && best && !(best.summary.unique && best.summary.goals) && Date.now() < deadline) {
    const fa = freeAnneal(bd, best.blue, T, rng, lockMap, deadline);
    if (fa && (fa.unique || !best.summary.unique)) {
      const ev = targetEval(bd, fa.districts, fa.blue, T);
      const total = (fa.unique ? 1000 : -50 * Math.max(0, fa.ideas - 1)) + ev.score + (ev.goals ? 60 : 0);
      if (total > best.total) {
        best = { total, blue: fa.blue, districts: fa.districts, counts: ev.counts, summary: { unique: fa.unique, ideas: fa.ideas, goals: ev.goals, score: ev.score, baits: ev.baits, shattered: ev.shattered } };
        log.push("free annealing improved the result");
      }
    }
  }
  if (!best) return { ok: false, error: "No candidate found (try fewer locks or a different shape).", seed, log };
  return {
    ok: true,
    seed,
    mapData: toMapData(bd, best.blue),
    planted: best.districts.map((cs) => cs.map((i) => keyOf(bd.cells[i].q, bd.cells[i].r))),
    unique: best.summary.unique,
    ideas: best.summary.ideas,
    goalsMet: best.summary.goals,
    achieved: {
      baits: best.summary.baits,
      shattered: best.summary.shattered,
      intactClumps: best.counts.intactClumps,
      freeDistricts: best.counts.freeDistricts,
      maxClump: best.counts.maxClump,
    },
    score: best.summary.score,
    baits: best.summary.baits,
    restarts: restarts + 1,
    ms: Date.now() - t0,
    log,
  };
}

/** Random coloring with an exact blue count (W*m + slack). */
export function randomColors(mapData, regionSize, colorToWin, slack, seed) {
  const rng = makeRng(seed || `${Math.random()}`);
  const bd = makeBoard(mapData, regionSize, colorToWin);
  const want = Math.max(0, Math.min(bd.N, bd.W * bd.m + slack));
  const idx = [...Array(bd.N).keys()].sort(() => rng() - 0.5);
  const blue = new Uint8Array(bd.N);
  for (let i = 0; i < want; i++) blue[idx[i]] = 1;
  return toMapData(bd, blue);
}

// Internals exposed for diagnostics/tests (not used by the UI).
export const _internal = { plantBlobs, randomPartition, chooseWinners, plantJunctions, plantBlues, anneal, repairUnique, targetEval };
