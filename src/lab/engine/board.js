// The board: cells in reading order (top → bottom, left → right) with neighbor lists.
//
// Words used across the lab ("blue" = the color that has to win, colorToWin):
//   k  cells per district (regionSize)       R  districts (N / k)
//   W  districts blue must win (majority)    m  blue cells needed to win one district
//   B  blue cells on the map                 slack = B − W·m (spare blue votes)
import { DIRS, keyOf } from "../geometry.js";

export function makeBoard(mapData, regionSize, colorToWin = 1) {
  const cells = mapData.map(({ q, r, color }) => ({ q, r, color })).sort((a, b) => a.r - b.r || a.q - b.q);
  const N = cells.length;
  const index = new Map(cells.map((c, i) => [keyOf(c.q, c.r), i]));
  const neighbors = cells.map((c) => DIRS.map(([dq, dr]) => index.get(keyOf(c.q + dq, c.r + dr))).filter((j) => j !== undefined));
  const blue = cells.map((c) => (c.color === colorToWin ? 1 : 0));
  const B = blue.reduce((a, b) => a + b, 0);
  const k = regionSize;
  const R = Math.floor(N / k);
  const W = Math.floor(R / 2) + 1;
  const m = Math.floor(k / 2) + 1;
  return {
    cells, N, index, neighbors, blue, B, k, R, W, m, colorToWin,
    slack: B - W * m,
    divisible: N > 0 && N % k === 0,
    keys: cells.map((c) => keyOf(c.q, c.r)),
  };
}

/** Same shape, new colors (blue[i] = 1 if cell i is blue). */
export function recolor(board, blue) {
  const B = blue.reduce((a, b) => a + b, 0);
  return { ...board, blue, B, slack: B - board.W * board.m };
}

/** Back to the game's mapData format. */
export function toMapData(board, blue = board.blue) {
  return board.cells.map((c, i) => ({ q: c.q, r: c.r, s: -c.q - c.r, color: blue[i] ? board.colorToWin : 1 - board.colorToWin }));
}
