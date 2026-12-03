# Hex Lab

A dev-only map editor at **http://localhost:3000/lab** (`npm run dev`). Production builds don't
include it: `/lab` and `/api/lab` are `*.dev.js` files, which `next.config.mjs` only picks up
under `next dev`.

## What it does

- **Editor.** Paint flips a cell's color (drag to paint), Shape adds or removes cells, and Lock
  protects cells from Reduce. ⌘Z / ⇧⌘Z undo and redo, ⌘S saves.
- **Solutions.** Every edit re-solves the map. The banner shows the count. "Unique" means
  exactly one full solution: moving the reds around the same blue groups counts as a different
  solution, because players stumble into those too. Click a number (or press `[` `]`) to see each
  solution's districts; ★ marks the winners and losers are faded. Hatched cells change district
  between the solutions found, which is where to look when you want to cut solutions by hand.
- **Reduce.** Recolors the map until it has at most *N* solutions. It's the same idea as the
  game's `makeHardPuzzle` (change colors, re-solve), but aimed. Each step it scores every flip
  and blue↔red swap by how many of the listed solutions it kills (they no longer win enough
  districts), while never killing them all. It solves the best few for real and keeps the one
  that leaves the fewest. It never revisits a coloring, and when it stalls it goes back to its
  best map. The board shows the best map live; Stop keeps it. One Reduce is a single undo step.
  It doesn't pin an answer on purpose: if the only other solution re-splits the answer's all-red
  losing districts, it wins the same districts, and no recoloring that keeps the answer can break
  it. In testing it reached a unique map on all 48 test maps (24/8 to 42/7, both half-blue random
  maps and New-map style), usually within a few seconds and 8 s at worst. 49- to 56-cell maps took
  under 4 s.
- **New map.** The game's `generateMapData` makes the outline (round or stretched). It then colors
  exactly W·m + *spare* random cells blue, the minimum needed to win plus your spare votes.
- **Saved.** Save writes the map (name, notes, locks, solution count) to `lab-data/saved.json`.
  The Saved tab lists those maps plus the game's puzzles, and opens any of them in the editor.
  Play-test runs the real game component, and Export copies a `puzzleData.js` entry.

The 24 maps you rated in the old lab are in Saved, with their stars in the name and the old
lab's numbers in the notes.

## Files

| Path | What |
| --- | --- |
| `engine/board.js` | cells in reading order, neighbors, k / R / W / m / slack |
| `engine/districts.js` | every connected group of k cells (Redelmeier), cached per shape |
| `engine/solver.js` | counts and lists solutions (waste budget + piece check), and finds the hatched cells |
| `engine/reduce.js` | Reduce |
| `LabApp.js` | the editor |
| `components/HexBoard.js` | SVG board (solution borders, hatching, locks, add-cell slots) |
| `components/SavedView.js` | the Saved tab |
| `components/Dialogs.js` | Export and Play-test |
| `labWorker.js`, `useLabWorkers.js` | solver and Reduce run in a Web Worker |
| `store.js`, `api.js`, `../app/api/lab/[...slug]/route.dev.js` | document + undo history; `lab-data/saved.json` |

The engine is plain ES modules (no React), so you can run it in Node for experiments.

### Words

k = cells per district, R = N / k districts, W = ⌊R/2⌋ + 1 districts blue must win,
m = ⌊k/2⌋ + 1 blue cells to win one district, B = blue cells, **spare votes (slack) = B − W·m**.
The solver's main trick: a winning district wastes its blues beyond m and a losing one wastes
all of its blues. Total waste = B − m·wins, so blue wins exactly when total waste ≤ slack, and any
partial split that has already wasted more than that is dropped.

**For a 3-color mode**, this is the part to rethink. With three colors a district's winner
depends on how the other two colors split, so "m blues wins" no longer holds. The search itself
(first uncovered cell, try every district anchored there) and `districts.js` don't care about
colors and carry over unchanged. Replace the waste budget with whatever bound fits the new rule,
for example "wins so far + the most districts the rest could still win ≥ W".

## Where the exploration ended up

The old lab (generator, mock player, ratings model, batch tools) is in git at commit `3962b4a` if
you ever want it back. These are the ideas that held up.

**1. Count every full solution.** Counting only distinct blue groupings hid maps that are easy in
practice: if the reds can be shuffled around the same blue groups, players fall into one of the
variants. "Unique" should mean one full split.

**2. The best simple signal for a good map was how constrained the start is.** For each blue
cell, count its *groups*: the different sets of blue cells it could share a winning district with
(ignoring which reds pad it). A *foothold* is a blue with ≤ 5 groups at the start, an obvious
place to begin.

| Your stars | Maps | Footholds = 0 and the most constrained blue has ≥ 14 groups |
| --- | --- | --- |
| 5★ | 4 | 3 (#8 is the exception: one foothold, hidden in a wide-open board) |
| 4★ | 6 | 5 |
| 3★ | 6 | 3 |
| 2★ | 4 | 1 |
| 1★ | 4 | 0 (every one has an entry of ≤ 8 groups) |

The 1★ maps all had an obvious way in, after which the map unravels in order. The 4–5★ maps
offered no safe first move.

**3. Difficulty isn't fun.** The mock player (draws real districts, works on the most cramped
spot, checks only nearby, finds far-off mistakes late) matched the game's difficulty labels well:
0.85 rank agreement, 14 of 17 in the same band. It matched your stars much less well (0.53). Two
40/8 maps were "extreme" for the player but 2★ for you: a long grind from an obvious foothold.
The player was built around your observation that people are bad at cause and effect far ahead,
where a district that looks fine only fails several districts later. That is what sorts maps by
difficulty, but your stars followed the start of the map (point 2) more than the total effort.

**4. Zero spare votes.** Every rated map has slack 0: every blue sits in a winning district at a
bare majority and every losing district is all red. Spare votes multiply solutions fast.

**5. Size and outline.**

- 3–4 cells per district has almost no complexity: a blue has only 2–4 possible groups.
- 21/7 is rarely hard.
- 28/7 is the sweet spot for small but hard. One of your 4★ maps is 28/7.
- 32/8 and 40/8 are very hard, but slow to generate.
- 35/7 is the standard size.
- Round, compact outlines are hardest. Holes, lobes, necks and stretched outlines create forced
  moves and make maps easier.
- For a small puzzle that's still complex, use few, large districts on a compact outline, not
  unusual geometry.

**6. Generating unique maps.** What worked was:

- plant an answer, put exactly W·m blues in it, then break each other solution with swaps inside
  the answer's districts;
- fall back to "swap any blue and red, re-solve, simulated annealing";
- Reduce is a simpler, answer-free version of both.

Random colorings with spare votes have thousands to millions of solutions; fewer spare votes is
the fastest way down. That's why New map starts at W·m + 1 blues by default.

`lab-data/batches/` (gitignored) still holds the old generated batches if you want to look
through them. Nothing reads them any more.
