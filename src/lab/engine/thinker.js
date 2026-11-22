// Mock player.
//
// Plays the way people describe solving: counts votes, works on whatever looks most cramped
// (tight corners, reds walled off by blues, blues with few partners nearby), and draws a real
// district there — a winning group with its red padding, or a red district. Before drawing it
// checks only what a person sees: pockets it would strand (size, votes) and cells right next
// to the district it would cut off. Anything further away shows up later, when the player gets
// there or fills the rest; then it reshapes the district that boxed the cell in, removes it (or
// just the last one), or clears the board, remembering some of what failed.
//
// Because districts are drawn with real red padding, maps with many full solutions really are
// easier to stumble into. Effort = districts drawn per solve.
//
// reasoningProfile() (bottom) measures the map itself: footholds, how open the board looks,
// how much guessing the answer needs.

import { makeRng } from "../../app/seededRandom.js";
import { hexDistance, bitsKey } from "./board.js";
import { regionCells } from "./regions.js";
import { createPartitioner } from "./solver.js";
import { findClumps, perimeter } from "./metrics.js";

export const THINKER_PARAMS = [
  { key: "pocketSight", label: "Pocket sight", min: 0, max: 6, step: 1, group: "What they see",
    help: "Largest stranded area (in districts) they check for size and votes before drawing. 6 = any size." },
  { key: "pocketSense", label: "Checks pockets", min: 0, max: 1, step: 0.05, group: "What they see",
    help: "Chance they check the areas a district would strand before drawing it." },
  { key: "deadSight", label: "Sees cut-off cells", min: 0, max: 1, step: 0.05, group: "What they see",
    help: "Chance they notice a district would leave a cell right next to it with no possible district. Problems further away only show up later." },
  { key: "constraint", label: "Cramped first", min: 0, max: 4, step: 0.1, group: "Where they work",
    help: "Preference for the cell that looks most cramped: tight corners, reds walled off by blues, blues with few partners nearby." },
  { key: "edgePull", label: "Edge start", min: 0, max: 3, step: 0.1, group: "Where they work",
    help: "Preference for cells on the border." },
  { key: "flow", label: "Works nearby", min: 0, max: 3, step: 0.1, group: "Where they work",
    help: "Preference for cells next to the district they just drew." },
  { key: "loyalty", label: "Keeps clumps whole", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Pull toward winning districts that take a whole blue clump (the bait)." },
  { key: "cut", label: "Avoids cutting clumps", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Reluctance to split a clump between districts." },
  { key: "bridge", label: "Avoids bridging", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Reluctance to join separate blue pieces through red." },
  { key: "span", label: "Avoids long reach", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Reluctance to group blues that are far apart." },
  { key: "efficiency", label: "Avoids wasted votes", min: 0, max: 6, step: 0.1, group: "What looks right",
    help: "Only matters with spare votes: reluctance to win by more than needed or put blues in a losing district." },
  { key: "compact", label: "Neat shapes", min: 0, max: 3, step: 0.1, group: "What looks right",
    help: "Preference for round districts over snakes." },
  { key: "edgeHug", label: "Draws along the border", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Preference for districts that run along the edge of the map." },
  { key: "redGroups", label: "Spots red groups", min: 0, max: 4, step: 0.1, group: "What looks right",
    help: "Pull toward a red district that takes a whole group of reds walled off by blues." },
  { key: "temperature", label: "Randomness", min: 0.1, max: 3, step: 0.05, group: "What looks right",
    help: "How loosely they follow the preferences above." },
  { key: "reshape", label: "Reshapes", min: 0, max: 1, step: 0.05, group: "How they recover",
    help: "When stuck: chance to fix it by redrawing the district that boxed the cell in (same blues, different reds)." },
  { key: "insight", label: "Finds the culprit", min: 0, max: 1, step: 0.05, group: "How they recover",
    help: "When stuck: chance to remove the district that caused it instead of the last one drawn." },
  { key: "undoBias", label: "Undo instead of restart", min: 0, max: 1, step: 0.05, group: "How they recover",
    help: "When stuck: chance to remove one district instead of clearing the board." },
  { key: "memory", label: "Remembers dead ends", min: 0, max: 1, step: 0.05, group: "How they recover",
    help: "Chance to remember a district failed from a position, so they try something else next time." },
  { key: "learns", label: "Learns from mistakes", min: 0, max: 0.3, step: 0.01, group: "How they recover",
    help: "After each failure, the pull of clumps, bridges and reach fades by this fraction." },
  { key: "patience", label: "Patience (districts)", min: 50, max: 2000, step: 10, group: "How they recover",
    help: "Districts drawn before giving up." },
];

export const DEFAULT_THINKER = {
  pocketSight: 2, pocketSense: 0.9, deadSight: 0.8,
  constraint: 1.5, edgePull: 0.6, flow: 0.6,
  loyalty: 0.8, cut: 0.7, bridge: 0.9, span: 0.4, efficiency: 5, compact: 0.4, edgeHug: 0.6, redGroups: 1, temperature: 1,
  reshape: 0.8, insight: 0.4, undoBias: 0.85, memory: 0.85, learns: 0.1, patience: 600,
};

/**
 * Effort index = log2(districts drawn per solve / W). Bands use the game's difficulty names;
 * Calibrate → Auto-tune refits them to the library labels (saved with the player as `bands`).
 */
export const THINKER_BANDS = [
  { label: "easy", max: 1.5 },
  { label: "intermediate", max: 2.5 },
  { label: "medium", max: 3.5 },
  { label: "hard", max: 5 },
  { label: "extreme", max: Infinity },
];

export function thinkerDifficulty(effort, W, bands = THINKER_BANDS) {
  const index = Math.log2(Math.max(1, effort) / Math.max(1, W));
  const list = bands?.length ? bands.map((b) => ({ ...b, max: b.max ?? Infinity })) : THINKER_BANDS;
  const band = list.find((b) => index < b.max) ?? list[list.length - 1];
  return { index, label: band.label, effort };
}

// ─────────────────────────────────────────────────────────────────────────────
// Preparation (per board, shared by every simulated player and parameter set)
// ─────────────────────────────────────────────────────────────────────────────

export function prepareThinker(ctx, clumps = findClumps(ctx.bd)) {
  const { bd } = ctx;
  const { N, k, m } = bd;
  // winning districts with waste <= slack, grouped by their blue set
  const win = ctx.winning(Math.max(0, bd.slack));
  const groups = [];
  const gIndex = new Map();
  const groupOf = new Int32Array(win.count);
  const compact = new Float32Array(win.count);
  const edge = new Float32Array(win.count);
  let minP = Infinity;
  for (let j = 0; j < win.count; j++) {
    const cells = regionCells(win, j);
    const blues = cells.filter((c) => bd.blue[c]).sort((a, b) => a - b);
    const key = blues.join(",");
    let g = gIndex.get(key);
    if (g === undefined) {
      g = groups.length;
      gIndex.set(key, g);
      groups.push({ key, blues, variants: [] });
    }
    groupOf[j] = g;
    groups[g].variants.push(j);
    compact[j] = perimeter(bd, cells);
    minP = Math.min(minP, compact[j]);
    let e = 0;
    for (const c of cells) e += bd.boundary[c];
    edge[j] = e / k;
  }
  for (let j = 0; j < win.count; j++) compact[j] = (compact[j] - minP) / k;
  // natural padding first
  for (const grp of groups) grp.variants.sort((a, b) => compact[a] - 0.4 * edge[a] - (compact[b] - 0.4 * edge[b]));

  const sizeOf = clumps.list.map((c) => c.length);
  const blueGroups = Array.from({ length: N }, () => []);
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    const per = new Map();
    for (const b of grp.blues) per.set(clumps.of[b], (per.get(clumps.of[b]) ?? 0) + 1);
    let whole = 0;
    let cut = 0;
    for (const [id, cnt] of per) if (sizeOf[id] >= 2) cnt === sizeOf[id] ? whole++ : cut++;
    let span = 0;
    for (let a = 0; a < grp.blues.length; a++)
      for (let b = a + 1; b < grp.blues.length; b++) span = Math.max(span, hexDistance(bd.cells[grp.blues[a]], bd.cells[grp.blues[b]]));
    grp.whole = whole;
    grp.cut = cut;
    grp.pieces = per.size;
    grp.span = span / Math.max(1, k - 1);
    grp.waste = grp.blues.length - m;
    grp.clumps = [...per.keys()];
    for (const b of grp.blues) blueGroups[b].push(g);
  }
  return {
    ctx, bd, win, groups, groupOf, blueGroups, compact, edge, clumps,
    partitioner: createPartitioner(bd),
    cache: new Map(),
  };
}

const covered = (c, i) => (c[i >> 5] >>> (i & 31)) & 1;

/** Scratch buffers + the visible checks for one prepared board. */
function makeEye(prep) {
  const { bd, win } = prep;
  const { N, k, m, words, adjStart, adj, blue } = bd;
  const masks = win.masks;
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  const tmp = new Uint32Array(words);

  // waste lower bound over visible pockets (-1 if a visible pocket can't be divided)
  function pocketBound(c, sight) {
    mark.fill(0);
    let lb = 0;
    for (let i = 0; i < N; i++) {
      if (mark[i] || covered(c, i)) continue;
      let head = 0;
      let tail = 0;
      let b = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const x = queue[head++];
        b += blue[x];
        for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
          const nb = adj[e];
          if (!mark[nb] && !covered(c, nb)) {
            mark[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
      if (tail > sight) continue;
      if (tail % k) return -1;
      lb += b - Math.min(tail / k, Math.floor(b / m)) * m;
    }
    return lb;
  }
  const fits = (j, cov) => {
    const mo = j * words;
    for (let x = 0; x < words; x++) if (masks[mo + x] & cov[x]) return false;
    return true;
  };

  /**
   * What a player sees from a position (cached). Every open blue gets a rough count of the groups
   * it could still join (blues free, some padding fits, votes add up) — that's how people judge
   * which blue is most constrained. Blues with no group at all are "visibly dead". The careful
   * pocket check happens only for the blue they work on (strict()).
   */
  function look(cov) {
    const key = bitsKey(cov, 0, words);
    const hit = prep.cache.get(key);
    if (hit) return hit;
    let coveredCells = 0;
    let coveredBlue = 0;
    for (let i = 0; i < N; i++)
      if (covered(cov, i)) {
        coveredCells++;
        coveredBlue += blue[i];
      }
    const wins = coveredCells / k;
    const used = coveredBlue - wins * m;
    const budget = bd.slack - used;
    const looseOk = new Map();
    const loose = (g) => {
      let ok = looseOk.get(g);
      if (ok !== undefined) return ok;
      ok = false;
      const grp = prep.groups[g];
      if (grp.waste <= budget && grp.blues.every((x) => !covered(cov, x))) ok = grp.variants.some((j) => fits(j, cov));
      looseOk.set(g, ok);
      return ok;
    };
    const open = [];
    const dead = [];
    for (let b = 0; b < N; b++) {
      if (!blue[b] || covered(cov, b)) continue;
      let n = 0;
      for (const g of prep.blueGroups[b]) if (loose(g)) n++;
      if (n) open.push({ b, n });
      else dead.push(b);
    }
    const res = { key, open, dead, wins, used, budget, strict: new Map() };
    if (prep.cache.size > 60000) prep.cache.clear();
    prep.cache.set(key, res);
    return res;
  }

  /** Groups (with paddings) for blue b that pass the pocket check at this sight. */
  function strict(view, cov, b, sightDistricts) {
    const sk = b + "|" + sightDistricts;
    const hit = view.strict.get(sk);
    if (hit) return hit;
    const sight = sightDistricts >= 6 ? Infinity : sightDistricts * k;
    const opts = [];
    for (const g of prep.blueGroups[b]) {
      const grp = prep.groups[g];
      const left = view.budget - grp.waste;
      if (left < 0 || grp.blues.some((x) => covered(cov, x))) continue;
      const vs = [];
      for (const j of grp.variants) {
        if (!fits(j, cov)) continue;
        for (let x = 0; x < words; x++) tmp[x] = cov[x] | masks[j * words + x];
        const lb = pocketBound(tmp, sight);
        if (lb < 0 || lb > left) continue;
        vs.push(j);
      }
      if (vs.length) opts.push({ g, vs });
    }
    view.strict.set(sk, opts);
    return opts;
  }

  /** Leftover components that can't be divided into districts (for blame). */
  function badComponents(cov) {
    mark.fill(0);
    const comps = [];
    for (let i = 0; i < N; i++) {
      if (mark[i] || covered(cov, i)) continue;
      const cells = [];
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const x = queue[head++];
        cells.push(x);
        for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
          const nb = adj[e];
          if (!mark[nb] && !covered(cov, nb)) {
            mark[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
      comps.push(cells);
    }
    if (comps.length <= 1) return comps;
    return comps.filter((cells) => {
      const only = Uint32Array.from(cov);
      for (const other of comps) if (other !== cells) for (const c of other) only[c >> 5] |= 1 << (c & 31);
      return !prep.partitioner.can(only);
    });
  }

  return { look, strict, fits, badComponents, pocketBound };
}

// ─────────────────────────────────────────────────────────────────────────────
// One simulated player
// ─────────────────────────────────────────────────────────────────────────────

const DEAD_PENALTY = 3;
const popcount = (x) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Every drawable district (winning or not) with the features a player reacts to. */
function preparePlay(prep) {
  if (prep.play) return prep.play;
  const { ctx, bd, groups } = prep;
  const { N, k, m } = bd;
  const regs = ctx.regs(Math.max(0, bd.slack));
  const n = regs.count;
  const gIndex = new Map(groups.map((g, i) => [g.key, i]));
  const kind = new Int32Array(n); // >= 0 winning blue group · -1 all red · -2 losing with blues
  const waste = new Uint8Array(n);
  const compact = new Float32Array(n);
  const edge = new Float32Array(n);
  const perim = new Float32Array(n);
  let minP = Infinity;
  const cellCount = new Int32Array(N + 1);
  for (let j = 0; j < n; j++) {
    const cells = regionCells(regs, j);
    const b = regs.blue[j];
    waste[j] = b >= m ? b - m : b;
    if (b >= m)
      kind[j] =
        gIndex.get(
          cells
            .filter((c) => bd.blue[c])
            .sort((x, y) => x - y)
            .join(",")
        ) ?? -2;
    else kind[j] = b ? -2 : -1;
    perim[j] = perimeter(bd, cells);
    minP = Math.min(minP, perim[j]);
    let e = 0;
    for (const c of cells) {
      e += bd.boundary[c];
      cellCount[c + 1]++;
    }
    edge[j] = e / k;
  }
  for (let j = 0; j < n; j++) compact[j] = (perim[j] - minP) / k;
  // cell → districts containing it
  const cellStart = new Int32Array(N + 1);
  for (let c = 0; c < N; c++) cellStart[c + 1] = cellStart[c] + cellCount[c + 1];
  const fill = cellStart.slice(0, N);
  const cellList = new Int32Array(cellStart[N]);
  for (let j = 0; j < n; j++) for (let i = 0; i < k; i++) cellList[fill[regs.cells[j * k + i]]++] = j;
  const groupRegs = groups.map(() => []);
  for (let j = 0; j < n; j++) if (kind[j] >= 0) groupRegs[kind[j]].push(j);
  const blues = [];
  for (let c = 0; c < N; c++) if (bd.blue[c]) blues.push(c);
  const dist = new Uint8Array(N * N);
  for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) dist[a * N + b] = Math.min(255, hexDistance(bd.cells[a], bd.cells[b]));
  // red cells bordering each all-red district (it "takes the whole red group" once they're covered)
  const borderStart = new Int32Array(n + 1);
  const borderList = [];
  const inJ = new Int32Array(N).fill(-1);
  for (let j = 0; j < n; j++) {
    borderStart[j] = borderList.length;
    if (kind[j] !== -1) continue;
    for (let i = 0; i < k; i++) inJ[regs.cells[j * k + i]] = j;
    for (let i = 0; i < k; i++) {
      const c = regs.cells[j * k + i];
      for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
        const nb = bd.adj[e];
        if (inJ[nb] !== j && !bd.blue[nb] && !borderList.slice(borderStart[j]).includes(nb)) borderList.push(nb);
      }
    }
  }
  borderStart[n] = borderList.length;
  prep.play = { regs, n, kind, waste, compact, edge, cellStart, cellList, groupRegs, blues, dist, borderStart, borderList: Int32Array.from(borderList) };
  return prep.play;
}

export function runThinker(prep, P, rng, { trace = false } = {}) {
  const play = preparePlay(prep);
  const { bd, groups } = prep;
  const { N, k, words, slack, adjStart, adj, blue, boundary } = bd;
  const { regs, n, kind, waste, compact, edge, cellStart, cellList, groupRegs, blues, dist, borderStart, borderList } = play;
  const masks = regs.masks;
  const w = { ...P };
  const sight = P.pocketSight >= 6 ? Infinity : P.pocketSight * k;
  const R = Math.ceil(k / 2);

  // appeal of a district under the current (decaying) taste: blue grouping + shape
  const shapeU = new Float64Array(n);
  for (let j = 0; j < n; j++) shapeU[j] = -w.compact * compact[j] + w.edgeHug * edge[j] - (kind[j] === -2 ? w.efficiency * waste[j] + 1 : 0);
  let gu = [];
  const computeU = () => {
    gu = groups.map((g) => w.loyalty * g.whole - w.cut * g.cut - w.bridge * (g.pieces - 1) - w.span * g.span - w.efficiency * g.waste);
  };
  const U = (j) => (kind[j] >= 0 ? gu[kind[j]] : 0) + shapeU[j];
  computeU();

  const cov = Uint32Array.from(bd.pad);
  const tmp = new Uint32Array(words);
  const placed = [];
  let used = 0;
  let moves = 0;
  let fails = 0;
  let lateFails = 0;
  let repeats = 0;
  let restarts = 0;
  let solved = false;
  const failCount = new Map();
  const failedStates = new Set();
  const dead = new Map(); // state → Map(memKey → count)
  const frames = trace ? [] : null;

  const isCov = (c, i) => (c[i >> 5] >>> (i & 31)) & 1;
  const fits = (j, c) => {
    const mo = j * words;
    for (let x = 0; x < words; x++) if (masks[mo + x] & c[x]) return false;
    return true;
  };
  const cellsOf = (j) => regs.cells.subarray(j * k, j * k + k);
  const stateKey = (list = placed) => list.slice().sort((a, b) => a - b).join(",");
  const memKey = (j) => (kind[j] >= 0 ? "g" + kind[j] : "r" + j);
  const snap = (event, extra) => {
    if (frames && frames.length < 1500) frames.push({ event, placed: placed.slice(), moves, ...extra });
  };
  const place = (j) => {
    placed.push(j);
    for (let x = 0; x < words; x++) cov[x] |= masks[j * words + x];
    used += waste[j];
  };
  const removeAt = (idx) => {
    const j = placed.splice(idx, 1)[0];
    for (let x = 0; x < words; x++) cov[x] &= ~masks[j * words + x];
    used -= waste[j];
    return j;
  };

  // scratch for perception
  const mark = new Int32Array(N);
  const queue = new Int32Array(N);
  const comp = new Int32Array(N);
  const compSize = [];
  const redReg = new Int32Array(N);
  const redSize = [];
  const stamp = new Int32Array(N);
  let stampId = 0;

  // waste lower bound over stranded areas up to `sight` cells (-1 = an area can't be divided)
  function pocketBound(c) {
    mark.fill(0);
    let lb = 0;
    for (let i = 0; i < N; i++) {
      if (mark[i] || isCov(c, i)) continue;
      let head = 0;
      let tail = 0;
      let b = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const x = queue[head++];
        b += blue[x];
        for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
          const nb = adj[e];
          if (!mark[nb] && !isCov(c, nb)) {
            mark[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
      if (tail > sight) continue;
      if (tail % k) return -1;
      lb += b - Math.min(tail / k, Math.floor(b / bd.m)) * bd.m;
    }
    return lb;
  }
  // can cell c still be in some district (given coverage c2 and vote budget)?
  const alive = (cell, c2, budget) => {
    for (let i = cellStart[cell]; i < cellStart[cell + 1]; i++) {
      const j = cellList[i];
      if (waste[j] <= budget && fits(j, c2)) return true;
    }
    return false;
  };
  // what a person sees after drawing j: stranded pockets, and cells next to j left with nothing
  function looksOk(j, c, budget) {
    for (let x = 0; x < words; x++) tmp[x] = c[x] | masks[j * words + x];
    const left = budget - waste[j];
    if (rng() < w.pocketSense) {
      const lb = pocketBound(tmp);
      if (lb < 0 || lb > left) return false;
    }
    if (rng() < w.deadSight) {
      stampId++;
      for (const cell of cellsOf(j))
        for (let e = adjStart[cell]; e < adjStart[cell + 1]; e++) {
          const nb = adj[e];
          if (isCov(tmp, nb) || stamp[nb] === stampId) continue;
          stamp[nb] = stampId;
          if (!alive(nb, tmp, left)) return false;
        }
    }
    return true;
  }

  function perceive() {
    comp.fill(-1);
    redReg.fill(-1);
    compSize.length = 0;
    redSize.length = 0;
    for (let i = 0; i < N; i++) {
      if (isCov(cov, i)) continue;
      if (comp[i] < 0) {
        const id = compSize.length;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        comp[i] = id;
        while (head < tail) {
          const x = queue[head++];
          for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
            const nb = adj[e];
            if (comp[nb] < 0 && !isCov(cov, nb)) {
              comp[nb] = id;
              queue[tail++] = nb;
            }
          }
        }
        compSize.push(tail);
      }
      if (!blue[i] && redReg[i] < 0) {
        const id = redSize.length;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        redReg[i] = id;
        while (head < tail) {
          const x = queue[head++];
          for (let e = adjStart[x]; e < adjStart[x + 1]; e++) {
            const nb = adj[e];
            if (redReg[nb] < 0 && !blue[nb] && !isCov(cov, nb)) {
              redReg[nb] = id;
              queue[tail++] = nb;
            }
          }
        }
        redSize.push(tail);
      }
    }
  }

  // how cramped a cell looks (lower = fewer ways to use it)
  function room(c) {
    let freeNb = 0;
    for (let e = adjStart[c]; e < adjStart[c + 1]; e++) if (!isCov(cov, adj[e])) freeNb++;
    let r = Math.log2(1 + freeNb) + Math.log2(1 + compSize[comp[c]] / k);
    if (blue[c]) {
      let partners = 0;
      for (const b of blues) if (b !== c && !isCov(cov, b) && comp[b] === comp[c] && dist[b * N + c] <= R) partners++;
      r += Math.log2(1 + partners);
    } else r += Math.log2(1 + redSize[redReg[c]] / k);
    return r;
  }

  // a red district that takes a whole walled-off group of reds
  function neatRed(j) {
    for (let i = borderStart[j]; i < borderStart[j + 1]; i++) if (!isCov(cov, borderList[i])) return false;
    return true;
  }

  function minDist(cell, j) {
    let d = 255;
    const o = j * k;
    for (let i = 0; i < k; i++) d = Math.min(d, dist[regs.cells[o + i] * N + cell]);
    return d;
  }

  function remember(stateList, j) {
    if (rng() >= w.memory) return;
    const key = stateKey(stateList);
    if (!dead.has(key)) dead.set(key, new Map());
    const mk = memKey(j);
    dead.get(key).set(mk, (dead.get(key).get(mk) ?? 0) + 1);
  }

  // redraw the culprit with different reds (same blues) so `cell` gets room again
  function reshapeAt(idx, cell) {
    const j0 = placed[idx];
    const c2 = Uint32Array.from(cov);
    for (let x = 0; x < words; x++) c2[x] &= ~masks[j0 * words + x];
    const budget = slack - (used - waste[j0]);
    let alts;
    if (kind[j0] >= 0) alts = groupRegs[kind[j0]];
    else {
      // red: districts through the culprit's cell farthest from the problem that share half its cells
      let anchor = regs.cells[j0 * k];
      for (const c of cellsOf(j0)) if (dist[c * N + cell] > dist[anchor * N + cell]) anchor = c;
      alts = [];
      const need = Math.ceil(k / 2);
      for (let i = cellStart[anchor]; i < cellStart[anchor + 1]; i++) {
        const j = cellList[i];
        if (kind[j] !== kind[j0]) continue;
        let o = 0;
        for (let x = 0; x < words; x++) o += popcount(masks[j * words + x] & masks[j0 * words + x]);
        if (o >= need) alts.push(j);
      }
    }
    // best-looking alternatives first; a person tries a handful
    const ranked = alts.filter((j) => j !== j0 && waste[j] <= budget && fits(j, c2)).map((j) => [j, U(j)]);
    ranked.sort((a, b) => b[1] - a[1]);
    let best = -1;
    for (let t = 0; t < ranked.length && t < 30; t++) {
      const j = ranked[t][0];
      if (!looksOk(j, c2, budget)) continue;
      for (let x = 0; x < words; x++) tmp[x] = c2[x] | masks[j * words + x];
      if (!isCov(tmp, cell) && !alive(cell, tmp, budget - waste[j])) continue;
      best = j;
      break;
    }
    if (best < 0) return false;
    removeAt(idx);
    placed.splice(idx, 0, best);
    for (let x = 0; x < words; x++) cov[x] |= masks[best * words + x];
    used += waste[best];
    return true;
  }

  function stuck(cell) {
    fails++;
    const key = stateKey();
    if (failedStates.has(key)) repeats++;
    failedStates.add(key);
    for (const j of placed) failCount.set(j, (failCount.get(j) ?? 0) + 1);
    // the district that boxed this cell in (nearest; latest on ties)
    let culprit = -1;
    let cd = Infinity;
    placed.forEach((j, idx) => {
      const d = minDist(cell, j);
      if (d <= cd) {
        cd = d;
        culprit = idx;
      }
    });
    if (culprit >= 0 && culprit < placed.length - 1) lateFails++;
    for (const t of ["loyalty", "cut", "bridge", "span"]) w[t] *= 1 - w.learns;
    computeU();
    snap("stuck", { cell, culprit });
    if (!placed.length) return false;
    if (rng() < w.reshape && reshapeAt(culprit, cell)) {
      moves++;
      snap("reshape", { index: culprit });
      return true;
    }
    if (rng() < w.undoBias) {
      const idx = rng() < w.insight ? culprit : placed.length - 1;
      remember(placed.filter((_, i) => i !== idx), placed[idx]);
      removeAt(idx);
      snap("undo", { index: idx, culprit: idx === culprit && idx !== placed.length });
    } else {
      remember([], placed[0]);
      while (placed.length) removeAt(placed.length - 1);
      restarts++;
      snap("restart");
    }
    return true;
  }

  let last = null;
  for (let guard = 0; moves < P.patience && guard < P.patience * 6; guard++) {
    let full = true;
    for (let x = 0; x < words; x++)
      if (cov[x] !== 0xffffffff) {
        full = false;
        break;
      }
    if (full) {
      solved = true;
      snap("solved");
      break;
    }
    perceive();
    // where to work
    let focus = -1;
    let best = -Infinity;
    for (let c = 0; c < N; c++) {
      if (isCov(cov, c)) continue;
      let near = 0;
      if (last) near = 1 / Math.max(1, minDist(c, last));
      const sc = -w.constraint * room(c) + w.edgePull * boundary[c] + w.flow * near + 0.3 * rng();
      if (sc > best) {
        best = sc;
        focus = c;
      }
    }
    // what to draw there
    const budget = slack - used;
    const opts = [];
    for (let i = cellStart[focus]; i < cellStart[focus + 1]; i++) {
      const j = cellList[i];
      if (waste[j] <= budget && fits(j, cov)) opts.push(j);
    }
    const deadHere = dead.get(stateKey());
    const u = opts.map((j) => U(j) + (kind[j] === -1 && neatRed(j) ? w.redGroups : 0) - (deadHere ? DEAD_PENALTY * (deadHere.get(memKey(j)) ?? 0) : 0));
    let mx = -Infinity;
    for (const x of u) mx = Math.max(mx, x);
    const T = Math.max(0.05, w.temperature);
    const wt = u.map((x) => Math.exp((x - mx) / T));
    let tot = wt.reduce((a, b) => a + b, 0);
    let chosen = -1;
    let rank = 0;
    for (let tries = 0; tries < 80 && tot > 1e-12; tries++) {
      let r = rng() * tot;
      let i = 0;
      for (; i < wt.length - 1; i++) if ((r -= wt[i]) <= 0 && wt[i] > 0) break;
      if (!wt[i]) break;
      if (looksOk(opts[i], cov, budget)) {
        chosen = opts[i];
        rank = tries;
        break;
      }
      tot -= wt[i];
      wt[i] = 0;
    }
    if (chosen < 0) {
      if (!stuck(focus)) break;
      continue;
    }
    place(chosen);
    last = chosen;
    moves++;
    snap(kind[chosen] >= 0 ? "place" : "placeRed", { focus, options: opts.length, rejected: rank });
  }
  if (!solved) snap("giveUp");
  return { solved, moves, fails, lateFails, repeats, restarts, failCount, frames };
}

// ─────────────────────────────────────────────────────────────────────────────
// Many players → difficulty, heat, traps, a trace to watch
// ─────────────────────────────────────────────────────────────────────────────

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

export function simulateThinkers(ctx, params, { players = 24, seed = "mock", solutionKeys = new Set(), timeMs = 20000, onProgress, prep } = {}) {
  const { bd } = ctx;
  const P = { ...DEFAULT_THINKER, ...params };
  prep = prep ?? prepareThinker(ctx);
  const play = preparePlay(prep);
  if (!play.n) return { players: 0, solveRate: 0, empty: true };
  const t0 = Date.now();
  const results = [];
  for (let i = 0; i < players; i++) {
    if (Date.now() - t0 > timeMs && results.length >= 6) break;
    results.push(runThinker(prep, P, makeRng(`${seed}#${i}`)));
    if (onProgress && i % 4 === 3) onProgress((i + 1) / players);
  }
  const moves = results.map((r) => r.moves).sort((a, b) => a - b);
  const solved = results.filter((r) => r.solved);
  const totalFails = results.reduce((a, r) => a + r.fails, 0);
  const median = quantile(moves, 0.5);

  // where attempts die: districts on the board when a player got stuck
  const failAgg = new Map();
  for (const r of results) for (const [j, c] of r.failCount) failAgg.set(j, (failAgg.get(j) ?? 0) + c);
  const heat = new Float64Array(bd.N);
  const byGroup = new Map();
  for (const [j, c] of failAgg) {
    for (const cell of regionCells(play.regs, j)) heat[cell] += c;
    const g = play.kind[j];
    if (g >= 0) byGroup.set(g, (byGroup.get(g) ?? 0) + c);
  }
  const maxHeat = Math.max(1e-9, ...heat);
  const groupTotal = [...byGroup.values()].reduce((a, b) => a + b, 0);
  const topTraps = [...byGroup.entries()]
    .filter(([g]) => !solutionKeys.has(prep.groups[g].key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([g, c]) => ({ cells: regionCells(play.regs, play.groupRegs[g][0]), blueCells: prep.groups[g].blues, count: c, share: groupTotal ? c / groupTotal : 0 }));
  const clumpCatch = prep.clumps.list.map(() => 0);
  for (const [g, c] of byGroup) {
    const grp = prep.groups[g];
    for (const id of grp.clumps) {
      const cl = prep.clumps.list[id];
      if (cl.length >= 2 && cl.every((x) => grp.blues.includes(x))) clumpCatch[id] += c;
    }
  }

  // replay the player closest to the median
  let medianIdx = 0;
  let bestD = Infinity;
  results.forEach((r, i) => {
    const d = Math.abs(r.moves - median) + (r.solved ? 0 : 0.5);
    if (d < bestD) {
      bestD = d;
      medianIdx = i;
    }
  });
  const traced = runThinker(prep, P, makeRng(`${seed}#${medianIdx}`), { trace: true });
  const usedRegs = new Set();
  for (const f of traced.frames) for (const j of f.placed) usedRegs.add(j);
  const traceRegions = {};
  for (const j of usedRegs) traceRegions[j] = regionCells(play.regs, j);

  const effort = results.reduce((a, r) => a + r.moves, 0) / Math.max(0.5, solved.length);
  return {
    players: results.length,
    solveRate: solved.length / results.length,
    moves: { median, p25: quantile(moves, 0.25), p75: quantile(moves, 0.75), p90: quantile(moves, 0.9), mean: moves.reduce((a, b) => a + b, 0) / moves.length },
    firstTry: results.filter((r) => r.solved && r.fails === 0).length / results.length,
    repeatRate: totalFails ? results.reduce((a, r) => a + r.repeats, 0) / totalFails : 0,
    lateShare: totalFails ? results.reduce((a, r) => a + r.lateFails, 0) / totalFails : 0,
    failuresMedian: quantile(results.map((r) => r.fails).sort((a, b) => a - b), 0.5),
    restartsMean: results.reduce((a, r) => a + r.restarts, 0) / results.length,
    heat: Array.from(heat, (h) => h / maxHeat),
    topTraps,
    clumpCatch: clumpCatch.map((c) => (groupTotal ? c / groupTotal : 0)),
    trace: { frames: traced.frames, regions: traceRegions, solved: traced.solved, moves: traced.moves },
    difficulty: thinkerDifficulty(effort, bd.W, P.bands),
    ms: Date.now() - t0,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Reasoning profile: the puzzle's shape for a player who sees everything
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Walk the answer the way a careful solver would: at each step take the blue with the fewest
 * possible groups. Forced step = one option. Otherwise it's a guess; each wrong option is
 * explored exhaustively (same visible checks) to see how long it survives and how it dies.
 *
 *   entryChoices  options at the best first step (1 = obvious entry)
 *   guessBits     Σ log2(options) over the steps (how much guessing the answer needs)
 *   refuteCost    expected districts drawn on wrong options before the right one (random order)
 *   refuteDepth   deepest a wrong option gets before failing (in groups)
 *   footholds     blues with ≤ 5 possible groups at the start (obvious places to begin)
 *   typicalChoices median groups per blue at the start (how open the board looks)
 *   lateShare     share of wrong-option dead ends only found when filling the rest
 *   hiddenShare   share found only by working on the blue (or the fill), not at a glance
 */
export function reasoningProfile(prep, solutionKeys, { sight = 6, nodeCap = 6000, timeMs = 4000 } = {}) {
  const { bd, win, groups } = prep;
  const { W, words } = bd;
  const masks = win.masks;
  const eye = prep.eye ?? (prep.eye = makeEye(prep));
  const t0 = Date.now();
  let truncated = false;

  // same eyes as the player: rough focus, careful check only for the blue being worked on
  const focusOf = (view) => {
    let f = view.open[0];
    for (const o of view.open) if (o.n < f.n || (o.n === f.n && bd.boundary[o.b] > bd.boundary[f.b])) f = o;
    return f;
  };
  function explore(cov, depth, st) {
    if (st.nodes > nodeCap || Date.now() - t0 > timeMs) {
      truncated = true;
      return false;
    }
    st.maxDepth = Math.max(st.maxDepth, depth);
    const view = eye.look(cov);
    if (view.wins >= W) {
      if (prep.partitioner.can(cov)) return true;
      st.late++;
      return false;
    }
    if (view.dead.length > view.budget || !view.open.length) {
      st.early++;
      return false;
    }
    const opts = eye.strict(view, cov, focusOf(view).b, sight);
    if (!opts.length) st.mid++;
    for (const { vs } of opts) {
      for (const j of vs) {
        st.nodes++;
        const c2 = Uint32Array.from(cov);
        for (let x = 0; x < words; x++) c2[x] |= masks[j * words + x];
        if (explore(c2, depth + 1, st)) return true;
      }
    }
    return false;
  }
  const solvable = (cov) => explore(cov, 0, { nodes: 0, maxDepth: 0, late: 0, early: 0, mid: 0 });

  let cov = Uint32Array.from(bd.pad);
  // every blue's options at the start: footholds vs a wide-open board
  const startView = eye.look(cov);
  const startCounts = startView.open.map((o) => eye.strict(startView, cov, o.b, sight).length).sort((a, b) => a - b);
  const steps = [];
  let late = 0;
  let early = 0;
  let maxDepth = 0;
  let refuteCost = 0;
  let mid = 0;
  for (let step = 0; step < W; step++) {
    const view = eye.look(cov);
    if (view.wins >= W || !view.open.length) break;
    const f = focusOf(view);
    const opts = eye.strict(view, cov, f.b, sight);
    const right = opts.find((o) => solutionKeys.has(groups[o.g].key));
    let cost = 0;
    for (const o of opts) {
      if (o === right) continue;
      const st = { nodes: 0, maxDepth: 0, late: 0, early: 0, mid: 0 };
      for (const j of o.vs) {
        st.nodes++;
        const c2 = Uint32Array.from(cov);
        for (let x = 0; x < words; x++) c2[x] |= masks[j * words + x];
        explore(c2, 1, st);
      }
      cost += st.nodes;
      late += st.late;
      early += st.early;
      mid += st.mid;
      maxDepth = Math.max(maxDepth, st.maxDepth);
    }
    const n = opts.length;
    refuteCost += n > 1 ? cost / 2 : 0;
    steps.push({ blue: f.b, options: n, cost });
    if (!right) break;
    let next = null;
    for (const j of right.vs) {
      const c2 = Uint32Array.from(cov);
      for (let x = 0; x < words; x++) c2[x] |= masks[j * words + x];
      if (solvable(c2)) {
        next = c2;
        break;
      }
    }
    if (!next) break;
    cov = next;
  }
  const guesses = steps.filter((s) => s.options > 1);
  return {
    entryChoices: steps[0]?.options ?? 0,
    footholds: startCounts.filter((c) => c <= 5).length,
    typicalChoices: startCounts.length ? startCounts[startCounts.length >> 1] : 0,
    bestChoices: startCounts[0] ?? 0,
    guessBits: steps.reduce((a, s) => a + Math.log2(Math.max(1, s.options)), 0),
    guesses: guesses.length,
    forcedShare: steps.length ? 1 - guesses.length / steps.length : 1,
    refuteCost,
    refuteDepth: maxDepth,
    lateShare: late + early + mid ? late / (late + early + mid) : 0,
    hiddenShare: late + early + mid ? (late + mid) / (late + early + mid) : 0,
    steps,
    truncated,
    ms: Date.now() - t0,
  };
}
