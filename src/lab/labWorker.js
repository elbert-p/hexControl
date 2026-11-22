// Web Worker entry for the lab: every heavy engine call runs here.
// Protocol: { id, type, payload } → { id, progress } … { id, result } | { id, error }
import { analyzeQuick, analyzeDeep, summarize, playerMetrics } from "./engine/analyze.js";
import { tunePlayer } from "./engine/tuner.js";
import { generate, generateShape, randomColors } from "./engine/generator.js";
import { checkRequirements } from "./engine/requirements.js";
import { makeRng } from "../app/seededRandom.js";
import { swapImpact, flipImpact, bestSwaps } from "./engine/impact.js";

const handlers = {
  quick: (p) => analyzeQuick(p),

  deep: (p, progress) => analyzeDeep(p, { ...p.options, onProgress: progress }),

  /** quick + deep + summary (used when saving a rating) */
  full: (p, progress) => {
    const quick = analyzeQuick(p);
    const deep = quick.ideas?.length ? analyzeDeep(p, { ...p.options, onProgress: progress }) : null;
    return { quick, deep, metrics: summarize(quick, deep) };
  },

  generate: (p, progress) => {
    const res = generate(p.opts, { baseMap: p.baseMap, locks: p.locks, mode: p.mode, onProgress: progress });
    if (res.ok) res.quick = analyzeQuick({ mapData: res.mapData, regionSize: p.opts.regionSize, colorToWin: p.opts.colorToWin });
    return res;
  },

  generateMany: (p, progress) => {
    const out = [];
    for (let i = 0; i < p.count; i++) {
      const seed = `${p.seed || Date.now()}:${i}`;
      const res = generate({ ...p.opts, seed }, { baseMap: p.baseMap, locks: p.locks, mode: p.mode });
      if (res.ok) {
        res.quick = analyzeQuick({ mapData: res.mapData, regionSize: p.opts.regionSize, colorToWin: p.opts.colorToWin });
        out.push(res);
      }
      progress({ phase: "candidates", p: (i + 1) / p.count, done: i + 1, partial: out.slice() });
    }
    return out;
  },

  randomColors: (p) => randomColors(p.mapData, p.regionSize, p.colorToWin, p.slack, p.seed),

  /** step 1: outline only (every cell gets the losing color) */
  shape: (p) => {
    const seed = p.opts.seed || `${Date.now()}:${Math.random()}`;
    const cells = generateShape(p.opts, makeRng(seed));
    return { seed, cells: cells.map(({ q, r }) => ({ q, r, color: 1 - p.opts.colorToWin })) };
  },

  /**
   * step 2: keep generating until stopped (the page terminates the worker). Every finished map is
   * re-analyzed from scratch and checked against the requirements; matches and the per-try
   * report stream back as progress events.
   */
  searchLoop: (p, progress) => {
    const { opts, req, baseMap, locks, mode, seedBase, worker, workers, timeMs, player } = p;
    const t0 = Date.now();
    for (let i = worker; Date.now() - t0 < timeMs; i += workers) {
      const seed = `${seedBase}:${i}`;
      const res = generate({ ...opts, seed }, { baseMap, locks, mode });
      const event = { tried: 1, seed };
      if (!res.ok) event.error = res.error;
      else {
        const input = { mapData: res.mapData, regionSize: opts.regionSize, colorToWin: opts.colorToWin };
        const quick = analyzeQuick(input);
        let deep = null;
        let report = checkRequirements(quick, null, req);
        if (report.passCheap && report.needsDeep) {
          deep = analyzeDeep(input, { player, players: 24, traps: false, nearMiss: false, human: report.wantsPlayers, seed: "search" });
          report = checkRequirements(quick, deep, req);
        }
        event.report = { met: report.met, total: report.total, checks: report.checks.map(({ key, label, ok }) => ({ key, label, ok })) };
        if (report.pass) {
          const answer = [];
          quick.ideas[0]?.districtOf.forEach((d, ci) => (answer[d] ??= []).push(quick.cells[ci].key));
          event.found = {
            seed,
            answer,
            shattered: (quick.structure?.clumps ?? []).filter((c) => c.shattered && c.size >= req.minClumpSize).length,
            mapData: res.mapData,
            bait: quick.bait,
            metrics: summarize(quick, deep),
            checks: event.report.checks,
          };
        }
      }
      progress(event);
    }
    return { done: true };
  },

  swapImpact: (p, progress) => swapImpact(p.mapData, p.regionSize, p.colorToWin, p.source, p.locks, { onProgress: progress }),
  flipImpact: (p, progress) => flipImpact(p.mapData, p.regionSize, p.colorToWin, p.locks, { onProgress: progress }),
  bestSwaps: (p, progress) => bestSwaps(p.mapData, p.regionSize, p.colorToWin, p.locks, { limit: p.limit ?? 12, onProgress: progress }),

  /** player-dependent metrics for a list of maps: [{ id, mapData, regionSize, colorToWin }] */
  playerMetrics: (p, progress) => {
    const out = {};
    p.items.forEach((item, i) => {
      out[item.id] = playerMetrics(item, p.player, { seed: item.id });
      progress({ id: item.id, metrics: out[item.id], done: i + 1 });
    });
    return out;
  },

  /** mock players + reasoning profile over a list of maps (Calibrate table) */
  calibrate: (p, progress) => {
    const rows = [];
    p.items.forEach((item, i) => {
      const d = analyzeDeep(item, { player: p.player, players: p.players, seed: item.id, traps: false, nearMiss: false });
      rows.push({
        id: item.id,
        human: d.human ? { ...d.human, heat: undefined, trace: undefined, topTraps: undefined, clumpCatch: undefined } : null,
        profile: d.profile ? { ...d.profile, steps: undefined } : null,
      });
      progress({ phase: "calibrate", p: (i + 1) / p.items.length, rows: rows.slice() });
    });
    return rows;
  },

  /** fit player parameters to ratings + labels */
  tune: (p, progress) => {
    let last = 0;
    return tunePlayer(p.items, p.base, {
      ...p.options,
      onProgress: (pr) => {
        if (Date.now() - last < 250 && pr.done < pr.total) return;
        last = Date.now();
        progress(pr);
      },
    });
  },
};

self.onmessage = (e) => {
  const { id, type, payload } = e.data;
  const progress = (value) => self.postMessage({ id, progress: value });
  try {
    const fn = handlers[type];
    if (!fn) throw new Error(`unknown task ${type}`);
    self.postMessage({ id, result: fn(payload, progress) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.stack || err) });
  }
};
