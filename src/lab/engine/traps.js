// Traps: "natural" winning districts a player is drawn to (all blues from one clump, no
// bridge) that are NOT part of the answer, and how deep each one lets you get.
//
// depth = most winning districts achievable after committing to the trap (the trap counts).
//   W-1 → "deep trap": you only find out at the very last district.
//   0   → the rest can't even be divided into districts (noticed immediately).

import { perimeter } from "./metrics.js";
import { maxWins } from "./solver.js";
import { regionCells } from "./regions.js";

export function analyzeTraps(ctx, solveResult, clumps, { timeMs = 6000, regionsPerGroup = 12 } = {}) {
  const { bd } = ctx;
  const { m, W, N } = bd;
  const deadline = Date.now() + timeMs;
  const win = ctx.winning();

  // blue sets of every winning district in every known idea → "correct" groups
  const correct = new Set();
  for (const idea of solveResult.ideas) {
    for (const part of idea.key.split("|")) {
      if (part.split(",").length >= m) correct.add(part);
    }
  }

  const groups = new Map();
  for (let j = 0; j < win.count; j++) {
    const cells = regionCells(win, j);
    const blues = cells.filter((c) => bd.blue[c]).sort((a, b) => a - b);
    const src = clumps.of[blues[0]];
    if (!blues.every((c) => clumps.of[c] === src)) continue; // needs a bridge → not "natural"
    const key = blues.join(",");
    let g = groups.get(key);
    if (!g) {
      g = { key, clump: src, blueCells: blues, regions: [], correct: correct.has(key) };
      groups.set(key, g);
    }
    g.regions.push({ shapeIndex: win.srcIndex[j], cells, perim: perimeter(bd, cells) });
  }

  let complete = true;
  const out = [];
  for (const g of groups.values()) {
    g.regions.sort((a, b) => a.perim - b.perim);
    let best = null;
    let depth = null;
    if (!g.correct) {
      for (const reg of g.regions.slice(0, regionsPerGroup)) {
        if (Date.now() > deadline) {
          complete = false;
          break;
        }
        const d = maxWins(ctx, [reg.shapeIndex], { fromWins: W - 1, timeMs: 800 });
        if (d === null) {
          complete = false;
          continue;
        }
        const dd = Math.max(0, d);
        if (depth === null || dd > depth) {
          depth = dd;
          best = reg;
        }
        if (depth >= W - 1) break;
      }
    }
    out.push({
      key: g.key,
      clump: g.clump,
      blueCells: g.blueCells,
      cells: (best ?? g.regions[0]).cells,
      variants: g.regions.length,
      correct: g.correct,
      depth,
      wasteful: g.blueCells.length > m,
    });
  }
  out.sort((a, b) => (a.correct - b.correct) || (b.depth ?? -1) - (a.depth ?? -1) || a.blueCells.length - b.blueCells.length);

  const traps = out.filter((g) => !g.correct && g.depth !== null);
  const heat = new Float64Array(N);
  for (const t of traps) {
    const w = W > 1 ? t.depth / (W - 1) : 0;
    for (const c of t.cells) heat[c] += w * w;
  }
  const maxHeat = Math.max(1e-9, ...heat);

  const perClump = clumps.list.map((cells, id) => {
    const gs = out.filter((g) => g.clump === id);
    const ts = gs.filter((g) => !g.correct && g.depth !== null);
    return {
      clump: id,
      size: cells.length,
      tempting: gs.length,
      traps: ts.length,
      deepest: ts.length ? Math.max(...ts.map((t) => t.depth)) : null,
      free: gs.some((g) => g.correct),
    };
  });

  return {
    groups: out.slice(0, 60),
    perClump,
    counts: {
      tempting: out.length,
      correct: out.filter((g) => g.correct).length,
      traps: traps.length,
      deepTraps: traps.filter((t) => t.depth >= W - 1).length,
      maxDepth: traps.length ? Math.max(...traps.map((t) => t.depth)) : 0,
      avgDepth: traps.length ? traps.reduce((a, t) => a + t.depth, 0) / traps.length : 0,
    },
    heat: Array.from(heat, (h) => h / maxHeat),
    complete,
  };
}
