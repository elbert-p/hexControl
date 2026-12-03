"use client";
import { useMemo } from "react";
import s from "../lab.module.css";
import { DIRS, keyOf, hexPoints, center, viewBoxFor, boundaryEdges, anchorCell } from "../geometry";

export const CELL = { 1: "#8c9bff", 0: "#ff9b9b" };
const INK = "#1e2340";

function Edges({ edges, stroke, width }) {
  if (!edges.length) return null;
  const d = edges.map(({ line: [x1, y1, x2, y2] }) => `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`).join("");
  return <path d={d} stroke={stroke} strokeWidth={width} strokeLinecap="round" fill="none" />;
}

/**
 * solution: [{ cells: [key], win }] drawn as district borders (losers faded, ★ on winners).
 * loose: Set of keys hatched (their district changes between solutions).
 */
export default function HexBoard({ cells, locks = {}, solution, loose, tool, hoverKey, onHover, onCellDown, onCellEnter, onGhostDown }) {
  const byKey = useMemo(() => new Map(cells.map((c) => [keyOf(c.q, c.r), c])), [cells]);

  // empty slots next to the map (Shape tool adds cells there)
  const ghosts = useMemo(() => {
    if (tool !== "shape") return [];
    const out = new Map();
    for (const c of cells)
      for (const [dq, dr] of DIRS) {
        const k = keyOf(c.q + dq, c.r + dr);
        if (!byKey.has(k)) out.set(k, { q: c.q + dq, r: c.r + dr });
      }
    if (!cells.length) out.set("0,0", { q: 0, r: 0 });
    return [...out.values()];
  }, [tool, cells, byKey]);

  const viewBox = useMemo(() => viewBoxFor(ghosts.length ? [...cells, ...ghosts] : cells), [cells, ghosts]);

  const districts = useMemo(() => {
    if (!solution) return null;
    const of = new Map();
    solution.forEach((d, i) => d.cells.forEach((key) => of.set(key, i)));
    // only draw a solution that matches the cells on the board
    if (cells.some((c) => !of.has(keyOf(c.q, c.r)))) return null;
    const stars = solution.filter((d) => d.win).map((d) => anchorCell(d.cells.map((key) => byKey.get(key))));
    return { of, edges: boundaryEdges(cells, (key) => of.get(key)), stars };
  }, [solution, cells, byKey]);

  return (
    <svg className={s.board} viewBox={viewBox} preserveAspectRatio="xMidYMid meet" onPointerLeave={() => onHover?.(null)}>
      <defs>
        <pattern id="lab-hatch" width="0.35" height="0.35" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.35" stroke="#c27c0e" strokeWidth="0.12" />
        </pattern>
      </defs>

      {cells.map((c) => {
        const key = keyOf(c.q, c.r);
        return (
          <polygon
            key={key}
            points={hexPoints(c.q, c.r, 0.985)}
            fill={CELL[c.color]}
            stroke={hoverKey === key ? INK : "#ffffff"}
            strokeWidth={hoverKey === key ? 0.08 : 0.05}
            style={{ cursor: "pointer" }}
            onPointerDown={(e) => {
              e.preventDefault();
              onCellDown?.(key);
            }}
            onPointerEnter={(e) => {
              onHover?.(key);
              if (e.buttons === 1) onCellEnter?.(key);
            }}
          />
        );
      })}

      <g pointerEvents="none">
        {districts &&
          cells.map((c) => {
            const key = keyOf(c.q, c.r);
            return solution[districts.of.get(key)].win ? null : <polygon key={`f${key}`} points={hexPoints(c.q, c.r, 0.985)} fill="#fff" opacity={0.55} />;
          })}
        {loose &&
          cells
            .filter((c) => loose.has(keyOf(c.q, c.r)))
            .map((c) => <polygon key={`h${c.q},${c.r}`} points={hexPoints(c.q, c.r, 0.985)} fill="url(#lab-hatch)" />)}
        {districts && <Edges edges={districts.edges} stroke={INK} width={0.13} />}
        {districts?.stars.map((c) => {
          const [x, y] = center(c.q, c.r);
          return (
            <text key={`s${c.q},${c.r}`} x={x} y={y + 0.17} textAnchor="middle" fontSize={0.55} fill="#b7791f">
              ★
            </text>
          );
        })}
        {Object.keys(locks).map((key) => {
          const c = byKey.get(key);
          if (!c) return null;
          const [x, y] = center(c.q, c.r);
          return (
            <g key={`l${key}`} transform={`translate(${x + 0.3} ${y - 0.42})`}>
              <rect x={-0.17} y={-0.02} width={0.34} height={0.26} rx={0.05} fill={INK} />
              <path d="M-0.1 0 V-0.08 A0.1 0.1 0 0 1 0.1 -0.08 V0" stroke={INK} strokeWidth={0.06} fill="none" />
            </g>
          );
        })}
      </g>

      {ghosts.map((g) => (
        <polygon
          key={`g${g.q},${g.r}`}
          points={hexPoints(g.q, g.r, 0.9)}
          fill="rgba(75,99,240,0.04)"
          stroke="#9aa3b8"
          strokeWidth={0.04}
          strokeDasharray="0.12 0.1"
          style={{ cursor: "copy" }}
          onPointerDown={(e) => {
            e.preventDefault();
            onGhostDown?.(g.q, g.r);
          }}
          onPointerEnter={(e) => {
            if (e.buttons === 1) onGhostDown?.(g.q, g.r);
          }}
        />
      ))}
    </svg>
  );
}

/** Small read-only map for lists. */
export function MiniMap({ cells, className, height = 92 }) {
  const viewBox = useMemo(() => viewBoxFor(cells, 0.8), [cells]);
  return (
    <svg className={className} viewBox={viewBox} preserveAspectRatio="xMidYMid meet" style={{ height }}>
      {cells.map((c) => (
        <polygon key={keyOf(c.q, c.r)} points={hexPoints(c.q, c.r, 0.97)} fill={CELL[c.color]} />
      ))}
    </svg>
  );
}
