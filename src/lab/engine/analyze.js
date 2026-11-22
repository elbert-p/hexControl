// Orchestration used by the Lab worker and the batch script.
//
// analyzeQuick  — runs on every edit (solve, ideas, structure, bait score). Milliseconds for k<=7.
// analyzeDeep   — traps, near-misses, smart mock players + reasoning profile. Hundreds of ms.
// playerMetrics — just the player-dependent numbers, deterministic for (map, player). The editor's
//                 prediction, the Batch tab and the ratings model all use it, so they agree.
// summarize     — flat numeric metrics (ratings model, batch sorting, cards).

import { makeBoard, keyOf } from "./board.js";
import { createContext } from "./regions.js";
import { solve, wasteHistogram } from "./solver.js";
import { structure, findClumps, baitScore } from "./metrics.js";
import { analyzeTraps } from "./traps.js";
import { prepareThinker, simulateThinkers, reasoningProfile, DEFAULT_THINKER } from "./thinker.js";

const MAX_IDEAS_SHOWN = 8;
/**
 * Players per map everywhere a prediction is made (editor, batch tab, batch script).
 * Bump `version` when the player or its metrics change, so cached numbers are recomputed.
 */
export const PLAYER_SIM = { players: 24, version: 4 };

function solutionKeysOf(res) {
  const keys = new Set();
  for (const idea of res.ideas) for (const part of idea.key.split("|")) keys.add(part);
  return keys;
}

function partitionCells(regs, sol, k) {
  return sol.map((ri) => Array.from(regs.cells.subarray(ri * k, ri * k + k)));
}

export function analyzeQuick({ mapData, regionSize, colorToWin = 1 }, { timeMs = 6000 } = {}) {
  const t0 = Date.now();
  const bd = makeBoard(mapData, regionSize, colorToWin);
  const info = { N: bd.N, k: bd.k, R: bd.R, W: bd.W, m: bd.m, B: bd.B, slack: bd.slack, divisible: bd.divisible };
  const cells = bd.cells.map((c) => ({ q: c.q, r: c.r, color: c.color, key: keyOf(c.q, c.r) }));
  const clumps = findClumps(bd);
  const base = { cells, info, clumpOf: Array.from(clumps.of), clumpSizes: clumps.list.map((c) => c.length) };
  if (!bd.N) return { ...base, status: "empty", ideas: [], ms: 0 };
  if (!bd.divisible) return { ...base, status: "size", ideas: [], ms: 0 };
  if (bd.slack < 0) return { ...base, status: "blue", ideas: [], ms: 0 };

  const ctx = createContext(bd);
  const res = solve(ctx, { maxIdeas: 24, maxSolutions: 6000, timeMs });
  const ideas = res.ideas.slice(0, MAX_IDEAS_SHOWN).map((idea) => {
    const ds = partitionCells(res.regs, idea.solutions[0], bd.k);
    const districtOf = new Array(bd.N).fill(-1);
    ds.forEach((cs, d) => cs.forEach((c) => (districtOf[c] = d)));
    return {
      key: idea.key,
      count: idea.count,
      districtOf,
      winners: ds.map((cs) => cs.filter((c) => bd.blue[c]).length >= bd.m),
    };
  });

  // cells whose district differs between ideas (where the ambiguity lives)
  const variance = new Array(bd.N).fill(0);
  if (ideas.length > 1) {
    for (let c = 0; c < bd.N; c++) {
      const sig = (idea) => idea.districtOf.map((d, i) => (d === idea.districtOf[c] ? i : -1)).filter((i) => i >= 0).join(",");
      const s0 = sig(ideas[0]);
      if (ideas.some((idea) => sig(idea) !== s0)) variance[c] = 1;
    }
  }

  let st = null;
  let bait = null;
  if (ideas.length) {
    const ds = partitionCells(res.regs, res.ideas[0].solutions[0], bd.k);
    st = structure(bd, ds, clumps);
    bait = baitScore(st.counts);
  }
  const status = !res.ideas.length ? (res.complete ? "none" : "timeout") : res.ideas.length === 1 && res.complete ? "unique" : "multi";
  return {
    ...base,
    status,
    solve: { ideas: res.ideas.length, raw: res.raw, complete: res.complete, nodes: res.nodes, ms: res.ms, reason: res.reason },
    ideas,
    variance,
    structure: st && { counts: st.counts, districts: st.districts, clumps: st.clumps, edges: st.edges },
    bait,
    ms: Date.now() - t0,
  };
}

export function analyzeDeep(
  { mapData, regionSize, colorToWin = 1 },
  { player = DEFAULT_THINKER, players = PLAYER_SIM.players, seed = "lab", traps = true, human = true, nearMiss = true, profile = true, onProgress } = {}
) {
  const t0 = Date.now();
  const bd = makeBoard(mapData, regionSize, colorToWin);
  if (!bd.divisible || bd.slack < 0 || !bd.N) return { skipped: true };
  const ctx = createContext(bd);
  const res = solve(ctx, { maxIdeas: 24, maxSolutions: 6000, timeMs: 6000 });
  if (!res.ideas.length) return { skipped: true, reason: "no answer" };
  const clumps = findClumps(bd);
  const out = { ms: 0 };
  if (traps) {
    onProgress?.({ phase: "traps", p: 0 });
    out.traps = analyzeTraps(ctx, res, clumps, { timeMs: bd.k <= 7 ? 6000 : 15000 });
  }
  if (nearMiss) {
    onProgress?.({ phase: "near-miss", p: 0 });
    const h = wasteHistogram(ctx, bd.slack + bd.m, { timeMs: bd.k <= 7 ? 3000 : 6000 });
    const sols = h.hist.slice(0, bd.slack + 1).reduce((a, b) => a + b, 0);
    out.nearMiss = { solutions: sols, nearMisses: h.hist[bd.slack + bd.m] ?? 0, partial: h.aborted };
  }
  const keys = solutionKeysOf(res);
  const prep = (human || profile) && prepareThinker(ctx, clumps);
  if (profile) {
    onProgress?.({ phase: "reasoning", p: 0 });
    out.profile = reasoningProfile(prep, keys);
  }
  if (human) {
    onProgress?.({ phase: "players", p: 0 });
    out.human = simulateThinkers(ctx, player, {
      players,
      seed,
      solutionKeys: keys,
      prep,
      onProgress: (p) => onProgress?.({ phase: "players", p }),
    });
  }
  out.ms = Date.now() - t0;
  return out;
}

/**
 * The numbers that depend on the mock player (+ the reasoning profile, which older saved
 * metrics lack). Same players and seed everywhere → the same prediction everywhere.
 */
export function playerMetrics({ mapData, regionSize, colorToWin = 1 }, player, { seed, players = PLAYER_SIM.players } = {}) {
  const bd = makeBoard(mapData, regionSize, colorToWin);
  if (!bd.N || !bd.divisible || bd.slack < 0) return null;
  const ctx = createContext(bd);
  const res = solve(ctx, { maxIdeas: 24, maxSolutions: 6000, timeMs: 6000 });
  if (!res.ideas.length) return null;
  const keys = solutionKeysOf(res);
  const prep = prepareThinker(ctx);
  const human = simulateThinkers(ctx, player, { players, seed, solutionKeys: keys, prep });
  const profile = reasoningProfile(prep, keys);
  return { ...humanSummary(human), ...profileSummary(profile) };
}

function humanSummary(h) {
  h = h && !h.empty ? h : null;
  return {
    humanSolveRate: h?.solveRate ?? null,
    humanEffort: h?.difficulty?.index ?? null,
    humanRepeat: h?.repeatRate ?? null,
    humanFirstTry: h?.firstTry ?? null,
    humanLate: h?.lateShare ?? null,
    difficulty: h?.difficulty?.label ?? null,
  };
}

function profileSummary(p) {
  return {
    entryChoices: p?.entryChoices ?? null,
    entryLog: p ? Math.log2(Math.max(1, p.entryChoices)) : null,
    footholds: p?.footholds ?? null,
    typicalChoices: p?.typicalChoices ?? null,
    guessBits: p?.guessBits ?? null,
    refuteLog: p ? Math.log2(1 + p.refuteCost) : null,
    refuteDepth: p?.refuteDepth ?? null,
    forcedShare: p?.forcedShare ?? null,
    hiddenShare: p?.hiddenShare ?? null,
  };
}

const log10 = (x) => Math.log10(Math.max(1, x));

/** Flat numeric summary of an analysis (nulls where not computed). */
export function summarize(quick, deep) {
  const c = quick?.structure?.counts;
  const info = quick?.info ?? {};
  const t = deep?.traps?.counts;
  const h = deep?.human && !deep.human.empty ? deep.human : null;
  const nm = deep?.nearMiss;
  return {
    N: info.N ?? null,
    k: info.k ?? null,
    slack: info.slack ?? null,
    unique: quick?.status === "unique" ? 1 : 0,
    ideas: quick?.solve?.ideas ?? 0,
    bait: quick?.bait ?? null,
    clumps: c?.clumps ?? null,
    multiClumps: c?.multiClumps ?? null,
    singletons: c?.singletons ?? null,
    maxClumpRatio: c && info.m ? c.maxClump / info.m : null,
    splitClumps: c?.splitClumps ?? null,
    intactClumps: c?.intactClumps ?? null,
    splitRatio: c ? (c.multiClumps ? c.splitClumps / c.multiClumps : 0) : null,
    shatterAvg: c?.shatterAvg ?? null,
    hiddenSplits: c?.hiddenSplits ?? null,
    forcedSplits: c?.forcedSplits ?? null,
    freeDistricts: c?.freeDistricts ?? null,
    bridgedRatio: c ? (c.winners ? c.bridgedDistricts / c.winners : 0) : null,
    interlock: c?.interlock ?? null,
    bridgeSpan: c?.bridgeSpan ?? null,
    winnerDiameter: c?.winnerDiameter ?? null,
    edgesPerHex: c?.edgesPerHex ?? null,
    searchLog: quick?.solve ? log10(quick.solve.nodes) : null,
    tempting: t?.tempting ?? null,
    deepTraps: t?.deepTraps ?? null,
    trapDepth: t && info.W > 1 ? t.avgDepth / (info.W - 1) : null,
    nearMissLog: nm ? log10(nm.nearMisses) - log10(nm.solutions) : null,
    ...(deep?.profile ? profileSummary(deep.profile) : {}),
    ...(h ? humanSummary(h) : { humanSolveRate: null, humanEffort: null, humanRepeat: null, humanFirstTry: null, difficulty: null }),
  };
}
