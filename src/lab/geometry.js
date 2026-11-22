// Pointy-top hex geometry for the lab's SVG boards (matches the game's layout).
export const SQ3 = Math.sqrt(3);
export const DIRS = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
export const keyOf = (q, r) => `${q},${r}`;
export const parseKey = (k) => k.split(",").map(Number);

export const center = (q, r) => [SQ3 * (q + r / 2), 1.5 * r];

const CORNERS = Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 180) * (60 * i - 30);
  return [Math.cos(a), Math.sin(a)];
});
// edge facing DIRS[d] runs between these corners
const EDGE = DIRS.map((_, d) => [(d + 5) % 6, d]);

export function hexPoints(q, r, scale = 1) {
  const [x, y] = center(q, r);
  return CORNERS.map(([cx, cy]) => `${(x + cx * scale).toFixed(3)},${(y + cy * scale).toFixed(3)}`).join(" ");
}

export function edgeLine(q, r, d, scale = 1) {
  const [x, y] = center(q, r);
  const [a, b] = EDGE[d];
  return [x + CORNERS[a][0] * scale, y + CORNERS[a][1] * scale, x + CORNERS[b][0] * scale, y + CORNERS[b][1] * scale];
}

export function viewBoxFor(cells, pad = 1.2) {
  if (!cells.length) return "-3 -3 6 6";
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cells) {
    const [x, y] = center(c.q, c.r);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return `${minX - pad} ${minY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}`;
}

/** Edges where `groupOf(key)` differs from the neighbor's (or no neighbor). */
export function boundaryEdges(cells, groupOf, { skip } = {}) {
  const has = new Set(cells.map((c) => keyOf(c.q, c.r)));
  const out = [];
  for (const c of cells) {
    const key = keyOf(c.q, c.r);
    const g = groupOf(key);
    if (g === undefined || g === null || skip?.(key)) continue;
    DIRS.forEach(([dq, dr], d) => {
      const nk = keyOf(c.q + dq, c.r + dr);
      if (!has.has(nk) || groupOf(nk) !== g) out.push({ key, d, line: edgeLine(c.q, c.r, d) });
    });
  }
  return out;
}

/** The member cell closest to the group's centroid (label anchor). */
export function anchorCell(members) {
  let sx = 0, sy = 0;
  for (const c of members) {
    const [x, y] = center(c.q, c.r);
    sx += x;
    sy += y;
  }
  sx /= members.length;
  sy /= members.length;
  let best = members[0];
  let bd = Infinity;
  for (const c of members) {
    const [x, y] = center(c.q, c.r);
    const d = (x - sx) ** 2 + (y - sy) ** 2;
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}
