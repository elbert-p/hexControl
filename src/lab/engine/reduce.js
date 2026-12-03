// Reduce: recolor cells until the map has between 1 and `target` solutions.
//
// Same idea as the game's makeHardPuzzle (change colors and re-solve until the count is
// right), but aimed instead of random:
//
//   1. No solution yet → flip random red cells to blue until there is one.
//   2. Each step, take the solutions the solver listed (up to 60) and score every possible
//      move (flip one cell, or swap a blue and a red) by how many of them it kills (a solution
//      dies when it no longer wins W districts), then by how many winning districts it takes
//      from them. Moves that would kill every known solution are skipped. Solve the best few
//      moves for real and keep the one that leaves the fewest solutions.
//      While the count is in the thousands (too many to compare), it first removes spare
//      blue votes: the best-scoring blue → red flip.
//   3. A coloring is never visited twice, so it can't loop. After a long run without
//      progress it goes back to the best map seen and continues from there.
//
// There is deliberately no fixed "answer" to protect: if the only other solution re-splits
// the answer's all-red losing districts, it wins exactly the same districts, and no recoloring
// that keeps the answer can ever break it.
//
// Locked cells never change. Returns the best map it saw.
import { makeBoard, recolor, toMapData } from "./board.js";
import { solveBoard } from "./solver.js";
import { districtCells } from "./districts.js";
import { makeRng } from "../../app/seededRandom.js";

const CAP = 5000; // counting stops here
const SAMPLE = 60; // listed solutions used to score moves
const TRIES = 6; // moves solved per step
const PATIENCE = 30; // steps without progress before going back to the best map

export function reduce({ mapData, regionSize, colorToWin = 1, target = 1, locks = {}, timeMs = 60000, maxSteps = 2000, seed }, { onProgress } = {}) {
  const t0 = Date.now();
  const deadline = t0 + timeMs;
  const rng = makeRng(seed ?? String(Math.random()));
  const board = makeBoard(mapData, regionSize, colorToWin);
  const { N, k, m, W } = board;
  if (!board.divisible) return { ok: false, error: `${N} cells isn't a multiple of ${k}.` };
  const free = board.keys.map((key) => !(key in locks));
  const original = board.blue.slice();
  const blue = board.blue.slice();
  const shuffle = (xs) => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs;
  };
  const solve = (limit = CAP) => solveBoard(recolor(board, blue), { limit, keep: SAMPLE, timeMs: Math.max(250, deadline - Date.now()) });
  const apply = (move) => move.forEach((c) => (blue[c] = 1 - blue[c])); // a move = the cells it flips
  const coloring = () => blue.join("");

  let res = solve();
  let best = null;
  let step = 0;
  const done = () => best && best.res.complete && best.res.count <= target;
  const progress = () => {
    // only exact counts can replace the best (a capped or timed-out count is a lower bound)
    if (res.count >= 1 && (!best || (res.complete && (!best.res.complete || res.count < best.res.count)))) best = { blue: blue.slice(), res };
    if (best) onProgress?.({ step, solutions: best.res.count, more: !best.res.complete, mapData: toMapData(board, best.blue) });
  };
  const finish = (error) => {
    const b = best ?? { blue, res };
    return {
      ok: b.res.count >= 1,
      error: error ?? null,
      mapData: toMapData(board, b.blue),
      solutions: b.res.count,
      more: !b.res.complete,
      reached: !!done(),
      steps: step,
      changed: b.blue.reduce((a, x, i) => a + (x !== original[i] ? 1 : 0), 0),
      ms: Date.now() - t0,
    };
  };
  if (res.reason === "big") return finish("Too many possible districts for this size.");

  // 1. make it solvable
  while (res.count === 0) {
    const reds = shuffle([...Array(N).keys()].filter((c) => !blue[c] && free[c]));
    if (!reds.length || Date.now() > deadline) return finish("Couldn't make it solvable.");
    apply([reds[0]]);
    step++;
    res = solve();
  }
  progress();

  // 2. kill the known solutions, one move at a time
  const seen = new Set([coloring()]);
  let stale = 0;
  let bestCount = best.res.count;
  while (!done() && step < maxSteps && Date.now() < deadline) {
    step++;
    // each known solution: district of every cell, votes per district, districts won
    const known = res.solutions.map((sol) => {
      const of = new Int32Array(N);
      const votes = sol.map((d, i) => districtCells(res.D, d).reduce((a, c) => ((of[c] = i), a + blue[c]), 0));
      return { of, votes, wins: votes.filter((v) => v >= m).length };
    });
    const everyKnown = res.complete && known.length === res.count;
    // how many known solutions a move kills, and how many winning districts it takes from them
    const score = (move) => {
      let kills = 0;
      let lost = 0;
      for (const sol of known) {
        let wins = sol.wins;
        const touched = new Map();
        for (const c of move) touched.set(sol.of[c], (touched.get(sol.of[c]) ?? 0) + (blue[c] ? -1 : 1));
        for (const [d, delta] of touched) wins += (sol.votes[d] + delta >= m) - (sol.votes[d] >= m);
        if (wins < W) kills++;
        lost += Math.max(0, sol.wins - wins);
      }
      return { kills, lost };
    };
    // every move: single flips, and blue ↔ red swaps (keep the blue count)
    const blues = [];
    const reds = [];
    for (let c = 0; c < N; c++) if (free[c]) (blue[c] ? blues : reds).push(c);
    const moves = [...blues.map((c) => [c]), ...reds.map((c) => [c])];
    for (const x of blues) for (const y of reds) moves.push([x, y]);
    const scored = [];
    for (const mv of shuffle(moves)) {
      const { kills, lost } = score(mv);
      if (everyKnown && kills === known.length) continue; // would leave no solution
      apply(mv);
      const fresh = !seen.has(coloring());
      apply(mv);
      if (fresh) scored.push({ mv, kills, lost });
    }
    scored.sort((a, b) => b.kills - a.kills || b.lost - a.lost);
    if (!res.complete) {
      // thousands of solutions: too many to compare, so first take away spare blue votes
      const cut = scored.find((x) => x.mv.length === 1 && blue[x.mv[0]]);
      if (cut) {
        apply(cut.mv);
        const r = solve();
        seen.add(coloring());
        if (r.count >= 1) {
          res = r;
          stale = 0;
          progress();
          continue;
        }
        apply(cut.mv);
      }
    }
    let pick = null;
    for (const { mv } of scored.slice(0, TRIES)) {
      apply(mv);
      const r = solve(pick ? pick.r.count : CAP); // complete ⇒ fewer than the best so far
      apply(mv);
      if (r.count >= 1 && (r.complete || !pick)) pick = { mv, r };
      if ((pick?.r.complete && pick.r.count <= target) || Date.now() > deadline) break;
    }
    if (pick) {
      apply(pick.mv);
      res = pick.r;
      seen.add(coloring());
      progress();
    }
    if (best.res.count < bestCount) {
      bestCount = best.res.count;
      stale = 0;
    } else if (!pick || ++stale >= PATIENCE) {
      // stuck: back to the best map (its neighbors already tried are remembered)
      stale = 0;
      if (!pick && coloring() === best.blue.join("")) break;
      best.blue.forEach((x, i) => (blue[i] = x));
      res = best.res;
    }
  }
  return finish(done() ? null : `Stopped at ${best.res.count}${best.res.complete ? "" : "+"} solutions.`);
}
