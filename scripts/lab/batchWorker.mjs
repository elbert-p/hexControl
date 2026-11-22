// Worker thread for scripts/lab/batch.mjs: generate one map per message, analyze it fully.
import { parentPort, workerData } from "node:worker_threads";
import { generate } from "../../src/lab/engine/generator.js";
import { analyzeQuick, analyzeDeep, summarize } from "../../src/lab/engine/analyze.js";
import { DEFAULT_THINKER } from "../../src/lab/engine/thinker.js";
import { mapId } from "../../src/lab/store.js";
import { checkRequirements } from "../../src/lab/engine/requirements.js";

const { config, player, players } = workerData;
const { requirements, baseMap, locks } = config;
const playerParams = { ...DEFAULT_THINKER, ...(player ?? {}) };

parentPort.on("message", ({ seed }) => {
  try {
    const res = generate({ ...config, seed }, baseMap ? { baseMap, locks, mode: "recolor" } : {});
    if (!res.ok) {
      parentPort.postMessage({ error: res.error, seed });
      return;
    }
    const input = { mapData: res.mapData, regionSize: config.regionSize, colorToWin: config.colorToWin };
    const id = mapId(res.mapData, config.regionSize, config.colorToWin);
    const quick = analyzeQuick(input);
    const wantDeep = requirements ? checkRequirements(quick, null, requirements).passCheap : quick.status === "unique";
    // seed = map id: the Lab computes the same player numbers for this map
    const deep = wantDeep ? analyzeDeep(input, { player: playerParams, players, human: players > 0, seed: id }) : null;
    const report = requirements ? checkRequirements(quick, deep, requirements) : null;
    parentPort.postMessage({
      id,
      seed,
      mapData: res.mapData,
      regionSize: config.regionSize,
      colorToWin: config.colorToWin,
      answer: res.planted,
      unique: quick.status === "unique",
      goalsMet: res.goalsMet,
      meetsRequirements: report ? report.pass : null,
      checks: report ? report.checks.map(({ key, label, ok }) => ({ key, label, ok })) : null,
      score: res.score,
      metrics: summarize(quick, deep),
    });
  } catch (err) {
    parentPort.postMessage({ error: String(err?.stack || err), seed });
  }
});
