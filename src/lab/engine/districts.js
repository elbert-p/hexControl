// Every connected group of k cells (a possible district), listed exactly once under its
// lowest cell in reading order (its "anchor").
//
// Redelmeier's algorithm: start at the anchor and keep adding neighbors that come after it,
// never adding a cell twice along one branch. Districts depend only on the shape, not the
// colors, so they're cached per shape (Reduce re-solves the same shape hundreds of times).
//
// Storage is flat for speed:
//   cells[d*k .. d*k+k)        cell indices of district d
//   masks[d*words .. +words)   the same cells as a bitset (32 cells per word)
//   start[a] .. start[a+1]     districts anchored at cell a

const LIMIT = 3_000_000; // beyond this the map is too big for the lab
const cache = new Map();

export function shapeDistricts(board) {
  const key = board.k + "|" + board.keys.join(";");
  let D = cache.get(key);
  if (!D) {
    D = enumerate(board);
    cache.set(key, D);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
  }
  return D;
}

function enumerate({ N, k, neighbors }) {
  const words = Math.max(1, Math.ceil(N / 32));
  let cap = 4096;
  let cells = new Int16Array(cap * k);
  let masks = new Uint32Array(cap * words);
  const start = new Int32Array(N + 1);
  const seen = new Uint8Array(N);
  const group = [];
  let count = 0;
  let truncated = false;
  let anchor = 0;

  const add = () => {
    if (count === LIMIT) return void (truncated = true);
    if (count === cap) {
      cap *= 2;
      const c2 = new Int16Array(cap * k);
      c2.set(cells);
      cells = c2;
      const m2 = new Uint32Array(cap * words);
      m2.set(masks);
      masks = m2;
    }
    for (let i = 0; i < k; i++) {
      const c = group[i];
      cells[count * k + i] = c;
      masks[count * words + (c >> 5)] |= 1 << (c & 31);
    }
    count++;
  };

  // untried: cells that may join the group next (all after the anchor, none used yet)
  const grow = (untried) => {
    while (untried.length && !truncated) {
      const c = untried.pop();
      group.push(c);
      if (group.length === k) add();
      else {
        const added = [];
        for (const n of neighbors[c])
          if (n > anchor && !seen[n]) {
            seen[n] = 1;
            added.push(n);
          }
        grow(untried.concat(added));
        for (const n of added) seen[n] = 0;
      }
      group.pop();
    }
  };

  for (anchor = 0; anchor < N; anchor++) {
    start[anchor] = count;
    if (k < 1 || k > N || truncated) continue;
    seen[anchor] = 1;
    grow([anchor]);
    seen[anchor] = 0;
  }
  start[N] = count;
  return { count, k, words, cells: cells.subarray(0, count * k), masks: masks.subarray(0, count * words), start, truncated };
}

/** Cell indices of district d. */
export const districtCells = (D, d) => Array.from(D.cells.subarray(d * D.k, d * D.k + D.k));
