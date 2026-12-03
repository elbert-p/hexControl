// Finds every way to split the map into connected districts of k cells where blue wins at
// least W of them. Every full split counts as its own solution, including ones that only move
// red cells around: players can stumble into any of them.
//
// The search takes the first uncovered cell (reading order), tries every district anchored
// there that doesn't overlap what's placed, and recurses. Two checks keep it fast:
//
//   Waste. A winning district wastes its blues beyond m; a losing district wastes all of its
//   blues. Total waste = B − m·wins, so blue wins ≥ W exactly when total waste ≤ slack.
//   A partial split that has already wasted more than slack is abandoned.
//
//   Pieces. If the uncovered cells fall apart into pieces whose size isn't a multiple of k,
//   nothing fits. Each piece can also win at most min(size / k, its blues / m) districts,
//   which gives a minimum waste for the rest of the board.
//
// Counting stops at `limit`: past a few thousand the exact number doesn't matter, and maps
// with lots of slack can have millions of solutions (every way to shuffle the reds counts).
import { makeBoard } from "./board.js";
import { shapeDistricts, districtCells } from "./districts.js";

/**
 * limit: stop counting here (complete = false means "at least `count`").
 * keep:  how many solutions to return (as arrays of district ids).
 */
export function solveBoard(board, { limit = 5000, keep = 100, timeMs = 5000 } = {}) {
  const { N, R, m, slack, blue, neighbors } = board;
  if (!board.divisible) return { count: 0, complete: true, solutions: [], reason: "size" };
  if (slack < 0) return { count: 0, complete: true, solutions: [], reason: "blue" };
  const D = shapeDistricts(board);
  if (D.truncated) return { count: 0, complete: false, solutions: [], reason: "big" };
  const { k, words, masks } = D;

  // waste of each district for these colors; keep only districts that fit the budget
  const waste = new Uint8Array(D.count);
  const useStart = new Int32Array(N + 1);
  const use = [];
  for (let a = 0; a < N; a++) {
    useStart[a] = use.length;
    for (let d = D.start[a]; d < D.start[a + 1]; d++) {
      let b = 0;
      for (let i = 0; i < k; i++) b += blue[D.cells[d * k + i]];
      waste[d] = b >= m ? b - m : b;
      if (waste[d] <= slack) use.push(d);
    }
  }
  useStart[N] = use.length;

  // covered cells at each depth; bits past N start set so "all covered" = every bit set
  const cov = new Uint32Array((R + 1) * words);
  for (let i = N; i < words * 32; i++) cov[i >> 5] |= 1 << (i & 31);
  const covered = (off, c) => (cov[off + (c >> 5)] >>> (c & 31)) & 1;
  const firstUncovered = (off) => {
    for (let w = 0; w < words; w++) {
      const free = ~cov[off + w];
      if (free) return (w << 5) + (31 - Math.clz32(free & -free));
    }
    return -1;
  };

  // minimum waste of the uncovered pieces, or -1 if a piece can't be split into districts
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  const piecesWaste = (off) => {
    mark.fill(0);
    let total = 0;
    for (let s = 0; s < N; s++) {
      if (mark[s] || covered(off, s)) continue;
      let head = 0;
      let tail = 0;
      let b = 0;
      queue[tail++] = s;
      mark[s] = 1;
      while (head < tail) {
        const c = queue[head++];
        b += blue[c];
        for (const n of neighbors[c])
          if (!mark[n] && !covered(off, n)) {
            mark[n] = 1;
            queue[tail++] = n;
          }
      }
      if (tail % k) return -1;
      total += b - Math.min(tail / k, Math.floor(b / m)) * m;
    }
    return total;
  };

  const chosen = new Int32Array(R);
  const solutions = [];
  const deadline = Date.now() + timeMs;
  let count = 0;
  let nodes = 0;
  let stop = false;
  let timedOut = false;

  const search = (depth, wasted) => {
    if ((++nodes & 1023) === 0 && Date.now() > deadline) {
      stop = timedOut = true;
      return;
    }
    const off = depth * words;
    const c = firstUncovered(off);
    if (c < 0) {
      count++;
      if (solutions.length < keep) solutions.push(Array.from(chosen.subarray(0, depth)));
      if (count >= limit) stop = true;
      return;
    }
    const rest = piecesWaste(off);
    if (rest < 0 || wasted + rest > slack) return;
    const next = off + words;
    for (let x = useStart[c]; x < useStart[c + 1]; x++) {
      const d = use[x];
      const w = wasted + waste[d];
      if (w > slack) continue;
      let clash = 0;
      for (let i = 0; i < words; i++) clash |= masks[d * words + i] & cov[off + i];
      if (clash) continue;
      for (let i = 0; i < words; i++) cov[next + i] = cov[off + i] | masks[d * words + i];
      chosen[depth] = d;
      search(depth + 1, w);
      if (stop) return;
    }
  };
  search(0, 0);

  return {
    count,
    complete: !stop,
    timedOut,
    solutions,
    D,
    reason: count ? null : timedOut ? "timeout" : "none",
  };
}

/** For the editor: solutions as cell keys, plus the cells whose district changes between them. */
export function solveMap({ mapData, regionSize, colorToWin = 1 }, { limit = 5000, keep = 200, timeMs = 8000 } = {}) {
  const t0 = Date.now();
  const board = makeBoard(mapData, regionSize, colorToWin);
  const { N, k, R, W, m, B, slack } = board;
  const res = solveBoard(board, { limit, keep, timeMs });
  const solutions = res.solutions.map((sol) =>
    sol.map((d) => {
      const cells = districtCells(res.D, d);
      const blues = cells.reduce((a, c) => a + board.blue[c], 0);
      return { cells: cells.map((c) => board.keys[c]), win: blues >= m };
    })
  );
  // a cell is "loose" if it isn't in the same district in every solution found
  const loose = [];
  if (solutions.length > 1) {
    const sig = solutions.map((sol) => {
      const of = new Map();
      for (const dist of sol) {
        const s = [...dist.cells].sort().join(";");
        for (const key of dist.cells) of.set(key, s);
      }
      return of;
    });
    for (const key of board.keys) if (sig.some((of) => of.get(key) !== sig[0].get(key))) loose.push(key);
  }
  return {
    count: res.count,
    complete: res.complete,
    reason: res.reason,
    solutions,
    loose,
    info: { N, k, R, W, m, B, slack, divisible: board.divisible },
    ms: Date.now() - t0,
  };
}
