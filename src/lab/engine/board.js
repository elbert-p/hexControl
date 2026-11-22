// Board model + hex/bitset helpers shared by every engine module.
//
// Terminology used across the lab:
//   k  = hexes per district (regionSize)        R = number of districts (N / k)
//   W  = winning districts needed (majority)    m = blue hexes needed to win one district
//   B  = blue ("color to win") hexes on the map
//   slack = B - W*m  → spare blue votes. 0 means every blue must sit in a winning
//           district at a bare majority and every losing district is all red.
//   waste of a district = blues beyond m (winner) or all its blues (loser).
//           Any partition has waste = B - m*wins, so "wins >= W" <=> "waste <= slack".
//
// Cells are sorted top-to-bottom / left-to-right. Solvers rely on that order: the
// lowest-index uncovered cell always anchors the next district.

export const DIRS = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
export const keyOf = (q, r) => `${q},${r}`;

export function hexDistance(a, b) {
  return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
}

export function regionWaste(blue, m) {
  return blue >= m ? blue - m : blue;
}

export function makeBoard(mapData, regionSize, colorToWin = 1) {
  const cells = mapData
    .map((c) => ({ q: c.q, r: c.r, color: c.color }))
    .sort((a, b) => a.r - b.r || a.q - b.q);
  const N = cells.length;
  const index = new Map();
  cells.forEach((c, i) => index.set(keyOf(c.q, c.r), i));

  const adjStart = new Int32Array(N + 1);
  const adjList = [];
  let boundary = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    adjStart[i] = adjList.length;
    for (const [dq, dr] of DIRS) {
      const j = index.get(keyOf(cells[i].q + dq, cells[i].r + dr));
      if (j !== undefined) adjList.push(j);
    }
    if (adjList.length - adjStart[i] < 6) boundary[i] = 1;
  }
  adjStart[N] = adjList.length;
  const adj = Int32Array.from(adjList);

  const blue = new Uint8Array(N);
  let B = 0;
  for (let i = 0; i < N; i++) {
    blue[i] = cells[i].color === colorToWin ? 1 : 0;
    B += blue[i];
  }
  const k = regionSize;
  const R = Math.floor(N / k);
  const W = Math.floor(R / 2) + 1;
  const m = Math.floor(k / 2) + 1;
  const words = Math.max(1, Math.ceil(N / 32));
  // Bits >= N are pre-set so "fully covered" == every word is all ones.
  const pad = new Uint32Array(words);
  for (let i = N; i < words * 32; i++) pad[i >> 5] |= 1 << (i & 31);

  return {
    cells, N, index, adjStart, adj, boundary, blue, B, k, R, W, m,
    slack: B - W * m,
    words, pad, colorToWin,
    divisible: N > 0 && N % k === 0,
    shapeKey: cells.map((c) => keyOf(c.q, c.r)).join(";") + "|" + k,
  };
}

/** Same shape, different colors (blue per board index). Shares geometry arrays. */
export function recolorBoard(bd, blueArr) {
  let B = 0;
  for (let i = 0; i < bd.N; i++) B += blueArr[i];
  const cells = bd.cells.map((c, i) => ({ ...c, color: blueArr[i] ? bd.colorToWin : 1 - bd.colorToWin }));
  return { ...bd, cells, blue: blueArr, B, slack: B - bd.W * bd.m };
}

export function boardToMapData(bd) {
  return bd.cells.map((c) => ({ q: c.q, r: c.r, s: -c.q - c.r, color: c.color }));
}

export const ctz = (x) => 31 - Math.clz32(x & -x);

/** Lowest uncovered cell in a bitset stored at arr[off .. off+words). -1 when full. */
export function lowestUncovered(arr, off, words) {
  for (let w = 0; w < words; w++) {
    const inv = ~arr[off + w];
    if (inv) return (w << 5) + ctz(inv);
  }
  return -1;
}

export function isSet(arr, off, i) {
  return (arr[off + (i >> 5)] >>> (i & 31)) & 1;
}

export function bitsKey(arr, off, words) {
  let s = "";
  for (let w = 0; w < words; w++) s += arr[off + w].toString(36) + ".";
  return s;
}

/** Waste lower bound from uncovered components (-1 if a component size isn't a multiple of k). */
export function makeComponentBound(bd) {
  const { N, k, m, adjStart, adj, blue } = bd;
  const mark = new Uint8Array(N);
  const queue = new Int32Array(N);
  return function componentBound(cov, off) {
    mark.fill(0);
    let lb = 0;
    for (let i = 0; i < N; i++) {
      if (mark[i] || ((cov[off + (i >> 5)] >>> (i & 31)) & 1)) continue;
      let head = 0, tail = 0, size = 0, b = 0;
      queue[tail++] = i;
      mark[i] = 1;
      while (head < tail) {
        const c = queue[head++];
        size++;
        b += blue[c];
        for (let e = adjStart[c]; e < adjStart[c + 1]; e++) {
          const n = adj[e];
          if (!mark[n] && !((cov[off + (n >> 5)] >>> (n & 31)) & 1)) {
            mark[n] = 1;
            queue[tail++] = n;
          }
        }
      }
      if (size % k) return -1;
      const wins = Math.min(size / k, Math.floor(b / m));
      lb += b - wins * m;
    }
    return lb;
  };
}
