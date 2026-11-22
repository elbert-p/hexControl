# Hex Lab

A dev-only puzzle workshop at **http://localhost:3000/lab** (`npm run dev`). Production builds
don't include it: `/lab` and `/api/lab` are `*.dev.js` files, which `next.config.mjs` only
recognizes under `next dev`.

## Modes

- **Editor**: the Generate panel works in two steps.
  1. **Map**: choose cells and cells per district, then generate an outline. Tune it on the
     board: Shape adds or removes cells, Paint + Lock fix cells you want kept ("Lock blue cells"
     locks everything you painted).
  2. **Requirements**: set solutions (exactly 1 / ≤2 / ≤3 / any), shattered clumps, split
     clumps, the clump size threshold, no free districts, every clump split, spare votes and a
     minimum mock-player difficulty. Then **Find maps**. Parallel workers keep generating
     (from your map + locks, or a new outline each try) until they have N maps that pass every
     check. Results appear under the board; "Base map" jumps back to your step-1 map. If
     nothing is found, it shows the closest miss and the bottleneck requirement.

  Every edit re-runs the analysis: unique answer?, bait structure, traps, the smart player and
  its reasoning profile. **Players** overlay → *Watch a player* steps through one simulated
  solve with a line of narration per step (ringed = the blue they're working on, red = what
  told them it was wrong). You can also try swap variations, rate a map, play-test it in the
  real game component, and export a `puzzleData.js` entry.
- **Batch & ratings**: browse output from `npm run lab:batch` and rate it with keys 1–5.
  Ratings train a taste model that predicts your stars from the metrics. Player numbers are
  recomputed in the background with the current tuned player, so predictions here, in the
  editor and in the batch script always agree and follow every re-calibration.
- **Calibrate players**: run the smart player on the library puzzles (your difficulty labels)
  and your rated maps (your stars). **Auto-tune** searches player settings whose effort ranks
  the maps the way you do, refits the difficulty bands, and shows which settings matter and
  which have no effect. Apply, check the table, then **Save as tuned**.

### The smart player

It solves like a careful person: counts votes, starts from the blue that looks most
constrained (often on the edge), decides which blues go together, pads the district with cells
no other blue needs, and checks the pockets it would strand before drawing. What it can't do is
see far ahead: a wrong group often looks fine until another blue runs out of partners or the
leftover reds won't divide. Then it reshapes, backs up (to the culprit if it can tell which
district caused it), and eventually clears the board and starts somewhere else.

The reasoning profile measures the map itself (same eyes, but always taking the most
constrained blue):

| Metric | Meaning |
| --- | --- |
| Choices at the best entry | groups the best starting blue allows (1–4 = obvious way in) |
| Footholds | blues with ≤ 5 possible groups at the start |
| Choices for a typical blue | median groups per blue at the start (how open the board looks) |
| Guessing needed | Σ log2(options) along the answer; 0 = every step forced (linear) |
| Wrong groups survive | how many more groups a wrong guess survives before it visibly fails |
| Dead ends hidden | share of wrong guesses that only fail when working another blue or filling the rest |

On the first 11 ratings, the linear 1★ maps have several footholds with 2–8 choices; the 4–5★
maps have no foothold under 10 and 14–22 choices at the best entry. Puzzle #8 has exactly one
foothold (5 groups) that doesn't look constrained, and every other blue has 13+.

### How hard are the requirements?

From a parameter sweep plus a hunt for multi-shattered maps (7 threads, 6-second tries, about
5,400 tries in all). Every try ends with free annealing if the planted attempt didn't already
produce a unique map that meets the targets.

| Requirement | Rate |
| --- | --- |
| Unique + 2 split clumps, 35/7 | ~50 maps per CPU-minute |
| Unique on 42/7 · 49/7 | ~13.5 · ~4 per CPU-minute (no free annealing: 1.7 · 0.3) |
| Unique + 1 shattered clump, 35/7 | ~30 per CPU-minute |
| Unique + 2 shattered clumps | 0.25–0.45 per CPU-minute (40/5 best) |
| Unique + 3 shattered clumps | none found in ~350 tries at 36/6 and 42/7 |

With 4+ winning districts, two shattered clumps of 3 usually leave one winner "free", so
"No free districts" is off by default. Every map Find maps returns is also saved to
`lab-data/batches/finds-lab-<date>.json`, so you can browse it in the Batch tab.

## Batch

```bash
# in the Lab: Generate → More → "Save as batch config"
# (saves the map outline, locked cells and requirements to lab-data/gen-config.json)
npm run lab:batch -- --count 200            # keeps maps that meet the requirements
npm run lab:batch -- --count 50 --new-shapes   # ignore the saved outline
npm run lab:batch -- --count 50 --k 7 --cells 49 --baits 3 --keep goals --time 20
npm run lab:batch -- --help
```

Output goes to `lab-data/batches/<name>.json` (gitignored). The Batch tab reloads it while it
runs.

## Files

| Path | What |
| --- | --- |
| `engine/board.js` | board model, bitsets, waste bound |
| `engine/regions.js` | enumerates every connected district (Redelmeier), cached per shape |
| `engine/solver.js` | exact solver: ideas, max-wins, near-miss histogram, partition check |
| `engine/metrics.js` | clumps, split/hidden/forced, free districts, bait web, bait score |
| `engine/traps.js` | tempting single-clump districts and their trap depth |
| `engine/thinker.js` | smart mock player (parameters, presets, replay trace, difficulty bands) + reasoning profile |
| `engine/tuner.js` | fits player settings to your stars and labels; setting importance |
| `engine/generator.js` | shapes → planted answer (bait-first / blob-first) → anneal → uniqueness repair → free annealing |
| `engine/requirements.js` | step-2 requirements → generator targets, and the pass/fail check |
| `engine/impact.js` | flip/swap previews, best-swap variations |
| `engine/ratings.js` | ridge regression from metrics to your ratings (picks a small feature set by leave-one-out) |
| `engine/analyze.js` | quick / deep analysis + flat metric summary |
| `labWorker.js`, `useLabWorkers.js` | all engine work runs in Web Workers |
| `usePlayerMetrics.js` | per-map player numbers, cached per tuned player (localStorage) |
| `../app/api/lab/[...slug]/route.dev.js` | reads/writes `lab-data/*.json` |
| `../../scripts/lab/batch.mjs` | multi-threaded batch generator |

`lab-data/ratings.json`, `settings.json` and `drafts.json` are small. Commit them if you want
your ratings and tuned player kept in the repo.

The engine is plain ES modules with no React, so the game could later swap
`src/app/solvePuzzle.js` for `engine/solver.js`. That solver is 100–500× faster and gives the
same solution counts on every library puzzle. Re-check seeded Hexle output before switching.
