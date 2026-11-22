// Fit the smart player's parameters to your judgments.
//
// Targets: star ratings (1–5) and the game's difficulty labels. The score is the rank agreement
// (Spearman ρ) between the player's effort and each target, averaged with weights. Search is
// random sampling around the current settings, then coordinate sweeps (one parameter at a time
// over its range). Every map uses the same player seeds for every candidate, so differences
// come from the parameters, not luck.
//
// Importance of a parameter = how much the score moves across its sweep with everything else at
// the best values. Near zero → that setting doesn't change how the player ranks your maps.

import { makeBoard } from "./board.js";
import { createContext } from "./regions.js";
import { prepareThinker, simulateThinkers, THINKER_PARAMS, THINKER_BANDS } from "./thinker.js";
import { makeRng } from "../../app/seededRandom.js";

export const LABEL_ORDER = ["easy", "intermediate", "medium", "hard", "extreme"];
const TUNED = THINKER_PARAMS.filter((p) => p.key !== "patience");

function rank(arr) {
  const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(arr.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let q = i; q <= j; q++) r[idx[q][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}
export function spearman(a, b) {
  if (a.length < 3) return 0;
  const ra = rank(a);
  const rb = rank(b);
  const n = a.length;
  const ma = ra.reduce((x, y) => x + y, 0) / n;
  const mb = rb.reduce((x, y) => x + y, 0) / n;
  let c = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    c += (ra[i] - ma) * (rb[i] - mb);
    va += (ra[i] - ma) ** 2;
    vb += (rb[i] - mb) ** 2;
  }
  return va && vb ? c / Math.sqrt(va * vb) : 0;
}

/** items: [{ id, mapData, regionSize, colorToWin, rating? , label? }] */
export function prepareTuning(items) {
  const out = [];
  for (const it of items) {
    const bd = makeBoard(it.mapData, it.regionSize, it.colorToWin ?? 1);
    if (!bd.divisible || bd.slack < 0 || bd.k > 7) continue;
    const ctx = createContext(bd);
    out.push({ ...it, ctx, prep: prepareThinker(ctx) });
  }
  return out;
}

export function evaluateParams(prepared, params, { players = 16, weights = { rating: 1, label: 0.6 } } = {}) {
  const rows = prepared.map((p) => {
    const sim = simulateThinkers(p.ctx, params, { players, seed: `tune:${p.id}`, prep: p.prep, timeMs: 4000 });
    // effort index (keeps ranking information past the patience cap via solve rate)
    const idx = sim.empty ? 0 : sim.difficulty.index - 0.5 * sim.solveRate;
    return { id: p.id, rating: p.rating ?? null, label: p.label ?? null, index: sim.difficulty?.index ?? 0, solveRate: sim.solveRate, score: idx };
  });
  const rated = rows.filter((r) => r.rating != null);
  const labeled = rows.filter((r) => r.label != null && LABEL_ORDER.includes(r.label));
  const rhoRating = rated.length >= 3 ? spearman(rated.map((r) => r.rating), rated.map((r) => r.score)) : null;
  const rhoLabel = labeled.length >= 3 ? spearman(labeled.map((r) => LABEL_ORDER.indexOf(r.label)), labeled.map((r) => r.score)) : null;
  let num = 0;
  let den = 0;
  if (rhoRating != null) {
    num += weights.rating * rhoRating;
    den += weights.rating;
  }
  if (rhoLabel != null) {
    num += weights.label * rhoLabel;
    den += weights.label;
  }
  return { score: den ? num / den : 0, rhoRating, rhoLabel, rows };
}

const clamp = (v, p) => {
  const x = Math.min(p.max, Math.max(p.min, v));
  return p.step >= 1 ? Math.round(x) : Math.round(x / p.step) * p.step;
};

/**
 * Search. onProgress({ phase, done, total, best, current }) after every evaluation.
 * Returns { best: { params, ...evaluation }, base, importance: [{ key, label, spread, values }], evals }.
 */
export function tunePlayer(items, baseParams, { trials = 60, sweeps = 2, players = 16, weights, seed = "tune", onProgress, deadline = Infinity } = {}) {
  const prepared = prepareTuning(items);
  const rng = makeRng(seed);
  const evalP = (params) => evaluateParams(prepared, params, { players, weights });
  let evals = 0;
  const grid = (p) => {
    const n = p.step >= 1 ? Math.min(7, p.max - p.min + 1) : 7;
    return Array.from({ length: n }, (_, i) => clamp(p.min + ((p.max - p.min) * i) / (n - 1), p));
  };
  const total = 1 + trials + sweeps * TUNED.reduce((a, p) => a + grid(p).length, 0);
  const base = { params: { ...baseParams }, ...evalP(baseParams) };
  evals++;
  let best = base;
  const report = (phase, current) => onProgress?.({ phase, done: evals, total, best: summarizeEval(best), current: summarizeEval(current) });
  report("start", base);

  // 1. random sampling: each parameter jittered around the current best (or drawn fresh)
  for (let t = 0; t < trials && Date.now() < deadline; t++) {
    const params = { ...best.params };
    for (const p of TUNED) {
      if (rng() < 0.5) continue;
      const span = p.max - p.min;
      params[p.key] = rng() < 0.3 ? clamp(p.min + rng() * span, p) : clamp(params[p.key] + (rng() - 0.5) * span * 0.4, p);
    }
    const ev = { params, ...evalP(params) };
    evals++;
    if (ev.score > best.score) best = ev;
    report("explore", ev);
  }

  // 2. coordinate sweeps; the last sweep also measures importance
  const importance = new Map();
  for (let s = 0; s < sweeps && Date.now() < deadline; s++) {
    for (const p of TUNED) {
      const values = [];
      for (const v of grid(p)) {
        if (Date.now() > deadline) break;
        const params = { ...best.params, [p.key]: v };
        const ev = v === best.params[p.key] ? best : { params, ...evalP(params) };
        if (ev !== best) evals++;
        values.push({ value: v, score: ev.score });
        if (ev.score > best.score + 1e-9) best = ev;
        report(`sweep ${s + 1}: ${p.label}`, ev);
      }
      if (values.length) importance.set(p.key, { key: p.key, label: p.label, group: p.group, values, spread: Math.max(...values.map((x) => x.score)) - Math.min(...values.map((x) => x.score)) });
    }
  }
  return {
    best: { ...best, params: best.params },
    base,
    importance: [...importance.values()].sort((a, b) => b.spread - a.spread),
    bands: fitBands(best.rows),
    evals,
    maps: prepared.length,
  };
}

function summarizeEval(ev) {
  return ev && { score: ev.score, rhoRating: ev.rhoRating, rhoLabel: ev.rhoLabel };
}

/** Effort-index thresholds that best separate the game's labels (monotone). */
export function fitBands(rows) {
  const labeled = rows.filter((r) => LABEL_ORDER.includes(r.label));
  if (labeled.length < 5) return THINKER_BANDS;
  const out = [];
  let lo = -Infinity;
  for (let i = 0; i < LABEL_ORDER.length - 1; i++) {
    const below = labeled.filter((r) => LABEL_ORDER.indexOf(r.label) <= i).map((r) => r.index);
    const above = labeled.filter((r) => LABEL_ORDER.indexOf(r.label) > i).map((r) => r.index);
    let bestT = THINKER_BANDS[i].max;
    let bestErr = Infinity;
    const cands = [...new Set([...below, ...above])].sort((a, b) => a - b);
    for (let c = 0; c < cands.length; c++) {
      const t = c + 1 < cands.length ? (cands[c] + cands[c + 1]) / 2 : cands[c] + 0.5;
      if (t <= lo) continue;
      const err = below.filter((x) => x >= t).length + above.filter((x) => x < t).length;
      if (err < bestErr) {
        bestErr = err;
        bestT = t;
      }
    }
    lo = Math.max(lo + 0.1, bestT);
    out.push({ label: LABEL_ORDER[i], max: Number(lo.toFixed(2)) });
  }
  out.push({ label: LABEL_ORDER[LABEL_ORDER.length - 1], max: Infinity });
  return out;
}
