// Structural "interestingness" metrics of a solution.
//
// clump          connected group of blue cells (what a player sees as "a group of votes").
// split clump    a clump whose blues end up in 2+ districts (bait: looks like one district).
// shattered      a clump split into as many districts as possible (min(size, W)).
// forced split   size > m + slack: counting alone proves it must be split.
// hidden split   split although it *could* fit one district by count → geometry forces it.
// free district  a winning district whose blues all come from a single clump (no bridge).
// bait web       bipartite graph clumps ↔ winning districts. "interlock" = its cycle rank:
//                how many independent loops tie clumps and districts together (needs
//                global reasoning; 0 = can be solved clump by clump).

import { hexDistance } from "./board.js";

export function findClumps(bd) {
  const { N, blue, adjStart, adj } = bd;
  const of = new Int32Array(N).fill(-1);
  const list = [];
  for (let i = 0; i < N; i++) {
    if (!blue[i] || of[i] !== -1) continue;
    const id = list.length;
    const members = [];
    const st = [i];
    of[i] = id;
    while (st.length) {
      const c = st.pop();
      members.push(c);
      for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
        const n = adj[e];
        if (blue[n] && of[n] === -1) {
          of[n] = id;
          st.push(n);
        }
      }
    }
    list.push(members.sort((a, b) => a - b));
  }
  return { of, list };
}

function piecesWithin(bd, cellsSet, subset) {
  // number of connected pieces formed by `subset` using adjacency inside cellsSet
  const seen = new Set();
  let pieces = 0;
  for (const s of subset) {
    if (seen.has(s)) continue;
    pieces++;
    const st = [s];
    seen.add(s);
    while (st.length) {
      const c = st.pop();
      for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) {
        const n = bd.adj[e];
        if (cellsSet.has(n) && subset.has(n) && !seen.has(n)) {
          seen.add(n);
          st.push(n);
        }
      }
    }
  }
  return pieces;
}

function maxPairDistance(bd, list) {
  let d = 0;
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) d = Math.max(d, hexDistance(bd.cells[list[i]], bd.cells[list[j]]));
  return d;
}

/**
 * @param districtsCells array of arrays of cell indices (a full partition)
 */
export function structure(bd, districtsCells, clumps = findClumps(bd)) {
  const { N, m, W, k, slack } = bd;
  const districtOf = new Int32Array(N).fill(-1);
  districtsCells.forEach((cs, d) => cs.forEach((c) => (districtOf[c] = d)));

  const districts = districtsCells.map((cs, d) => {
    const set = new Set(cs);
    const blueCells = cs.filter((c) => bd.blue[c]);
    const sources = [...new Set(blueCells.map((c) => clumps.of[c]))];
    const win = blueCells.length >= m;
    return {
      id: d,
      cells: cs,
      blue: blueCells.length,
      win,
      sources,
      bluePieces: blueCells.length ? piecesWithin(bd, set, new Set(blueCells)) : 0,
      span: maxPairDistance(bd, blueCells),
      diameter: maxPairDistance(bd, cs),
      free: win && sources.length === 1,
    };
  });
  const winners = districts.filter((d) => d.win);

  const clumpInfo = clumps.list.map((cells, id) => {
    const ds = [...new Set(cells.map((c) => districtOf[c]))];
    const size = cells.length;
    const maxPieces = Math.max(1, Math.min(size, W));
    const split = size >= 2 && ds.length >= 2;
    const forced = size > m + Math.max(0, slack);
    return {
      id,
      size,
      cells,
      districts: ds,
      pieces: ds.length,
      split,
      shattered: size >= 2 && ds.length === maxPieces && maxPieces > 1,
      shatter: size >= 2 && maxPieces > 1 ? (ds.length - 1) / (maxPieces - 1) : null,
      forced,
      hidden: split && !forced,
    };
  });
  const multi = clumpInfo.filter((c) => c.size >= 2);
  const splitClumps = multi.filter((c) => c.split);

  // Bait web: clumps ↔ winning districts
  const edges = [];
  for (const d of winners) for (const s of d.sources) edges.push([s, d.id]);
  const nodes = new Map();
  const parent = [];
  const nodeId = (key) => {
    if (!nodes.has(key)) {
      nodes.set(key, parent.length);
      parent.push(parent.length);
    }
    return nodes.get(key);
  };
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const [c, d] of edges) {
    const a = find(nodeId("c" + c));
    const b = find(nodeId("d" + d));
    if (a !== b) parent[a] = b;
  }
  for (const d of winners) nodeId("d" + d.id);
  const comps = new Set(parent.map((_, i) => find(i))).size;
  const interlock = edges.length - nodes.size + comps;

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const shatterVals = multi.map((c) => c.shatter).filter((v) => v !== null);

  const counts = {
    clumps: clumps.list.length,
    multiClumps: multi.length,
    singletons: clumps.list.length - multi.length,
    maxClump: Math.max(0, ...clumps.list.map((c) => c.length)),
    splitClumps: splitClumps.length,
    intactClumps: multi.length - splitClumps.length,
    shatteredClumps: multi.filter((c) => c.shattered).length,
    shatterAvg: avg(shatterVals),
    forcedSplits: splitClumps.filter((c) => c.forced).length,
    hiddenSplits: splitClumps.filter((c) => c.hidden).length,
    freeDistricts: winners.filter((d) => d.free).length,
    bridgedDistricts: winners.filter((d) => d.sources.length >= 2).length,
    winners: winners.length,
    sourcesPerWinner: avg(winners.map((d) => d.sources.length)),
    webComponents: comps,
    interlock,
    bridgeSpan: avg(winners.map((d) => d.span)),
    winnerDiameter: avg(winners.map((d) => d.diameter)),
    loserBlues: districts.filter((d) => !d.win).reduce((a, d) => a + d.blue, 0),
    edgesPerHex: districts.reduce((a, d) => a + perimeter(bd, d.cells), 0) / N,
  };
  return { districts, clumps: clumpInfo, counts, edges, districtOf: Array.from(districtOf), clumpOf: Array.from(clumps.of) };
}

export function perimeter(bd, cells) {
  const set = new Set(cells);
  let p = 6 * cells.length;
  for (const c of cells) for (let e = bd.adjStart[c]; e < bd.adjStart[c + 1]; e++) if (set.has(bd.adj[e])) p--;
  return p;
}

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

/** Bait score (0–100): how strongly the answer forces players to break up clumps and bridge. */
export const BAIT_WEIGHTS = {
  splitRatio: 25, // share of multi-cell clumps that get split
  multiBait: 20, // number of split clumps (saturates at 3)
  bridged: 25, // share of winning districts that join separate clumps
  hidden: 10, // splits not provable by counting (saturates at 2)
  interlock: 10, // bait web loops (saturates at 2)
  shatter: 10, // average shatter of multi-cell clumps
};

export function baitScore(counts, weights = BAIT_WEIGHTS) {
  if (!counts) return 0;
  const parts = {
    splitRatio: counts.multiClumps ? counts.splitClumps / counts.multiClumps : 0,
    multiBait: Math.min(counts.splitClumps, 3) / 3,
    bridged: counts.winners ? counts.bridgedDistricts / counts.winners : 0,
    hidden: Math.min(counts.hiddenSplits, 2) / 2,
    interlock: Math.min(counts.interlock, 2) / 2,
    shatter: counts.shatterAvg,
  };
  let s = 0;
  let total = 0;
  for (const key of Object.keys(weights)) {
    s += weights[key] * (parts[key] ?? 0);
    total += weights[key];
  }
  return total ? (100 * s) / total : 0;
}
