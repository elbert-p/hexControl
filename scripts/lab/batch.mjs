#!/usr/bin/env node
// Batch puzzle generation for the Hex Lab.
//
//   npm run lab:batch -- --count 200
//
// Reads generator settings from lab-data/gen-config.json (Generate → "Save as batch config")
// and the tuned smart player from lab-data/settings.json (Calibrate → "Save as tuned").
// Writes lab-data/batches/<name>.json as it goes; open the Lab's "Batch & ratings" tab to
// browse and rate results while it runs.
//
// Options:
//   --count N        maps to keep (default 100)
//   --name NAME      output name (default batch-YYYYMMDD-HHMM)
//   --config FILE    generator config JSON (default lab-data/gen-config.json)
//   --threads N      worker threads (default: CPU cores - 1)
//   --players N      mock players per map (default 24 = what the Lab uses, 0 = skip)
//   --keep MODE      requirements | unique | goals | all
//                    (default: requirements if the saved config has them, else unique)
//   --time S         generation time budget per map, seconds
//   --k N  --cells N --slack N --baits N    quick overrides of the config
//   --max-tries N    give up after this many attempts (default count * 6)
//   --seed S         base seed (default: time-based)
//   --new-shapes     ignore the saved map outline; grow a new shape every try

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { fitRatings, predictRating } from "../../src/lab/engine/ratings.js";
import { playerMetrics } from "../../src/lab/engine/analyze.js";
import { DEFAULT_THINKER } from "../../src/lab/engine/thinker.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = path.join(ROOT, "lab-data");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

const args = parseArgs(process.argv.slice(2));
if (args.help || args.h) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 23).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}

const count = Number(args.count ?? 100);
const keep = args.keep ?? null; // resolved after the config is read
const threads = Math.max(1, Number(args.threads ?? Math.max(1, os.cpus().length - 1)));
const players = Number(args.players ?? 24);
const maxTries = Number(args["max-tries"] ?? count * 6);
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
const name = String(args.name ?? `batch-${stamp}`).replace(/[^a-zA-Z0-9._-]/g, "");
const baseSeed = String(args.seed ?? Date.now().toString(36));

const configFile = args.config ? path.resolve(args.config) : path.join(DATA, "gen-config.json");
const config = readJson(configFile, {});
if (args.k) config.regionSize = Number(args.k);
if (args.cells) config.cells = Number(args.cells);
if (args.slack != null) config.answer = { ...config.answer, slack: Number(args.slack) };
if (args.baits != null) config.targets = { ...config.targets, baitClumps: Number(args.baits) };
if (args.time) config.search = { ...config.search, timeMs: Number(args.time) * 1000 };
config.regionSize ??= 7;
const keepMode = keep ?? (config.requirements ? "requirements" : "unique");
if (config.baseMap && !args["new-shapes"]) config.cells = config.baseMap.length;
else delete config.baseMap;
config.colorToWin ??= 1;

const settings = readJson(path.join(DATA, "settings.json"), {});
const player = settings.thinker ?? null; // null → engine default (sharp)
// Refit the taste model with the current player's numbers for each rated map (same seed as
// the Lab), so the ranking here matches the Lab's predicted stars.
const ratings = readJson(path.join(DATA, "ratings.json"), []).map((r) => {
  const live = r.regionSize <= 8 ? playerMetrics(r, { ...DEFAULT_THINKER, ...(player ?? {}) }, { seed: r.id }) : null;
  return live ? { ...r, metrics: { ...r.metrics, ...live } } : r;
});
const model = fitRatings(ratings);

const outDir = path.join(DATA, "batches");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${name}.json`);
const batch = {
  name,
  createdAt: new Date().toISOString(),
  target: count,
  done: false,
  config,
  player,
  keep: keepMode,
  items: [],
};
let lastWrite = 0;
const write = (force = false) => {
  if (!force && Date.now() - lastWrite < 1500) return;
  lastWrite = Date.now();
  const tmp = outFile + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(batch));
  fs.renameSync(tmp, outFile);
};

console.log(`Hex Lab batch "${name}": ${count} maps, k=${config.regionSize}, ${config.cells ?? 35} cells${config.baseMap ? " (saved map shape + locks)" : ""}, keep=${keepMode}, ${threads} threads, ${players} mock players/map`);
console.log(`  config: ${fs.existsSync(configFile) ? path.relative(ROOT, configFile) : "engine defaults"} · player: ${player ? "tuned (lab-data/settings.json)" : "default sharp"}${model.ready ? ` · taste model: ${model.n} ratings` : ""}`);
console.log(`  output: ${path.relative(ROOT, outFile)}\n`);

let nextTry = 0;
let tries = 0;
let kept = 0;
let rejected = 0;
const t0 = Date.now();
let finished = 0;

const progress = () => {
  const el = (Date.now() - t0) / 1000;
  const rate = kept / Math.max(1, el);
  const eta = rate > 0 ? Math.round((count - kept) / rate) : null;
  process.stdout.write(`\r  kept ${kept}/${count} · tried ${tries} · rejected ${rejected} · ${el.toFixed(0)}s${eta != null ? ` · eta ${eta}s` : ""}      `);
};

function finish() {
  batch.done = true;
  write(true);
  progress();
  const ranked = [...batch.items]
    .map((it) => ({ it, p: predictRating(model, it.metrics) }))
    .sort((a, b) => (b.p ?? b.it.metrics.bait ?? 0) - (a.p ?? a.it.metrics.bait ?? 0))
    .slice(0, 10);
  console.log(`\n\nDone in ${((Date.now() - t0) / 1000).toFixed(0)}s. Top ${ranked.length} by ${model.ready ? "predicted rating" : "bait score"}:`);
  for (const { it, p } of ranked) {
    const m = it.metrics;
    console.log(
      `  #${String(it.index).padEnd(4)} bait ${String(Math.round(m.bait ?? 0)).padStart(3)} · split ${m.splitClumps}/${m.multiClumps} · free ${m.freeDistricts} · ${m.difficulty ?? "—"}${p != null ? ` · ${p.toFixed(1)}★` : ""}`
    );
  }
  console.log(`\nOpen http://localhost:3000/lab → "Batch & ratings" to browse and rate.`);
  process.exit(0);
}

const workerUrl = new URL("./batchWorker.mjs", import.meta.url);
for (let w = 0; w < threads; w++) {
  const worker = new Worker(workerUrl, { workerData: { config, player, players } });
  const feed = () => {
    if (kept >= count || nextTry >= maxTries) {
      worker.terminate();
      if (++finished === threads) finish();
      return;
    }
    const i = nextTry++;
    worker.postMessage({ seed: `${baseSeed}:${i}` });
  };
  worker.on("message", (msg) => {
    tries++;
    if (msg.error) {
      rejected++;
    } else {
      const ok =
        keepMode === "all" ||
        (keepMode === "requirements" && msg.meetsRequirements) ||
        (keepMode === "unique" && msg.unique) ||
        (keepMode === "goals" && msg.unique && msg.goalsMet);
      if (kept >= count) {
        // finished in flight after the target was reached — not a rejection
      } else if (ok) {
        kept++;
        batch.items.push({ index: batch.items.length + 1, ...msg });
        write();
      } else rejected++;
    }
    progress();
    feed();
  });
  worker.on("error", (err) => {
    console.error("\nworker error:", err);
    if (++finished === threads) finish();
  });
  feed();
}

process.on("SIGINT", () => {
  console.log("\nInterrupted — saving what we have.");
  finish();
});
