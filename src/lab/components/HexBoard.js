"use client";
import { useMemo } from "react";
import s from "../lab.module.css";
import { DIRS, keyOf, hexPoints, center, viewBoxFor, boundaryEdges, anchorCell } from "../geometry";

export const CELL = { 1: "#8c9bff", 0: "#ff9b9b" };
const INK = "#1e2340";
const BAIT = "#ff7a1a";
const TRAP = "#7c3aed";
const IMPACT = { unique: "#22c55e", multi: "#f59e0b", none: "#64748b", timeout: "#cbd5e1" };

function Edges({ edges, stroke, width, dash, opacity = 1 }) {
  if (!edges.length) return null;
  const d = edges.map(({ line: [x1, y1, x2, y2] }) => `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`).join("");
  return <path d={d} stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeDasharray={dash} opacity={opacity} fill="none" />;
}

function Badge({ cell, text, fill = "#fff", color = INK, r = 0.42 }) {
  const [x, y] = center(cell.q, cell.r);
  return (
    <g pointerEvents="none">
      <circle cx={x} cy={y} r={r} fill={fill} stroke={color} strokeWidth={0.06} />
      <text x={x} y={y + 0.15} textAnchor="middle" fontSize={0.46} fontWeight={700} fill={color}>
        {text}
      </text>
    </g>
  );
}

export default function HexBoard({
  cells,
  locks = {},
  quick,
  deep,
  overlay = "answer",
  ideaIndex = 0,
  tool,
  impact,
  highlight,
  replayDistricts,
  replayMarks,
  hoverKey,
  onHover,
  onCellDown,
  onCellEnter,
  onGhostDown,
}) {
  const keyIdx = useMemo(() => {
    const m = new Map();
    quick?.cells?.forEach((c, i) => m.set(c.key, i));
    return m;
  }, [quick]);
  const byKey = useMemo(() => new Map(cells.map((c) => [keyOf(c.q, c.r), c])), [cells]);

  const idea = quick?.ideas?.[Math.min(ideaIndex, (quick?.ideas?.length ?? 1) - 1)];
  const districtOfKey = (key) => {
    const i = keyIdx.get(key);
    return i === undefined || !idea ? undefined : idea.districtOf[i];
  };
  const clumpOfKey = (key) => {
    const i = keyIdx.get(key);
    return i === undefined ? undefined : quick.clumpOf[i];
  };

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

  // ── overlay layers ──────────────────────────────────────────
  const layers = useMemo(() => {
    const L = { fills: [], edges: [], badges: [], texts: [] };
    if (!quick || !quick.cells) return L;

    const districtEdges = idea ? boundaryEdges(cells, districtOfKey) : [];

    if (overlay === "answer" && idea) {
      cells.forEach((c) => {
        const key = keyOf(c.q, c.r);
        const d = districtOfKey(key);
        if (d !== undefined && !idea.winners[d]) L.fills.push({ key, c, fill: "#ffffff", opacity: 0.55 });
        const i = keyIdx.get(key);
        if (quick.ideas.length > 1 && quick.variance?.[i]) L.fills.push({ key, c, fill: "url(#lab-hatch)", opacity: 1 });
      });
      L.edges.push({ edges: districtEdges, stroke: INK, width: 0.13 });
      // star on winners
      const groups = new Map();
      cells.forEach((c) => {
        const d = districtOfKey(keyOf(c.q, c.r));
        if (d === undefined) return;
        if (!groups.has(d)) groups.set(d, []);
        groups.get(d).push(c);
      });
      for (const [d, members] of groups) if (idea.winners[d]) L.badges.push({ cell: anchorCell(members), text: "★", r: 0.36, color: "#b7791f" });
    }

    if (overlay === "clumps") {
      if (idea) L.edges.push({ edges: districtEdges, stroke: INK, width: 0.07, opacity: 0.55 });
      const clumps = quick.structure?.clumps;
      const sizes = quick.clumpSizes ?? [];
      const split = (id) => clumps?.[id]?.split;
      const multi = boundaryEdges(cells, (key) => {
        const id = clumpOfKey(key);
        return id >= 0 && sizes[id] >= 2 ? id : null;
      });
      L.edges.push({ edges: multi.filter((e) => split(clumpOfKey(e.key))), stroke: BAIT, width: 0.16 });
      L.edges.push({ edges: multi.filter((e) => !split(clumpOfKey(e.key))), stroke: "#3b4252", width: 0.13 });
      const members = new Map();
      cells.forEach((c) => {
        const id = clumpOfKey(keyOf(c.q, c.r));
        if (id >= 0 && sizes[id] >= 2) {
          if (!members.has(id)) members.set(id, []);
          members.get(id).push(c);
        }
      });
      for (const [id, ms] of members)
        L.badges.push({ cell: anchorCell(ms), text: sizes[id], color: split(id) ? "#b44d00" : "#3b4252" });
    }

    if (overlay === "traps" && deep?.traps) {
      deep.traps.heat.forEach((h, i) => {
        if (h > 0.02) {
          const c = quick.cells[i];
          L.fills.push({ key: c.key, c, fill: BAIT, opacity: 0.15 + 0.6 * h });
        }
      });
      if (idea) L.edges.push({ edges: districtEdges, stroke: INK, width: 0.05, opacity: 0.3 });
    }

    if (overlay === "players" && deep?.human?.heat) {
      deep.human.heat.forEach((h, i) => {
        if (h > 0.02) {
          const c = quick.cells[i];
          L.fills.push({ key: c.key, c, fill: "#c0127e", opacity: (replayDistricts?.length ? 0.45 : 1) * (0.1 + 0.55 * h) });
        }
      });
    }

    if (overlay === "impact" && impact?.results) {
      for (const [key, r] of Object.entries(impact.results)) {
        const c = byKey.get(key);
        if (!c) continue;
        L.fills.push({ key, c, fill: IMPACT[r.status] ?? "#ccc", opacity: r.status === "unique" ? 0.7 : 0.55 });
        if (r.status === "unique" && r.bait != null) L.texts.push({ c, text: Math.round(r.bait), bold: impact.baseBait != null && r.bait > impact.baseBait });
        if (r.status === "multi") L.texts.push({ c, text: `×${r.ideas}${r.complete ? "" : "+"}` });
      }
    }
    return L;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quick, deep, overlay, idea, cells, impact, keyIdx, byKey, replayDistricts]);

  const replayEdges = useMemo(() => {
    if (!replayDistricts?.length) return [];
    const of = new Map();
    replayDistricts.forEach((ks, d) => ks.forEach((k) => of.set(k, d)));
    return boundaryEdges(
      cells.filter((c) => of.has(keyOf(c.q, c.r))),
      (k) => of.get(k)
    );
  }, [replayDistricts, cells]);
  const replaySet = useMemo(() => new Set((replayDistricts ?? []).flat()), [replayDistricts]);

  const highlightEdges = useMemo(() => {
    if (!highlight?.cells?.length) return [];
    const set = new Set(highlight.cells);
    return boundaryEdges(
      cells.filter((c) => set.has(keyOf(c.q, c.r))),
      () => 1
    );
  }, [highlight, cells]);

  return (
    <svg className={s.board} viewBox={viewBox} preserveAspectRatio="xMidYMid meet" onPointerLeave={() => onHover?.(null)}>
      <defs>
        <pattern id="lab-hatch" width="0.35" height="0.35" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="0.35" height="0.35" fill="rgba(255,255,255,0)" />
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
            style={{ cursor: tool === "inspect" ? "help" : "pointer" }}
            onPointerDown={(e) => {
              e.preventDefault();
              onCellDown?.(key, e);
            }}
            onPointerEnter={(e) => {
              onHover?.(key);
              if (e.buttons === 1) onCellEnter?.(key, e);
            }}
          />
        );
      })}

      <g pointerEvents="none">
        {layers.fills.map((f, i) => (
          <polygon key={`f${i}`} points={hexPoints(f.c.q, f.c.r, 0.985)} fill={f.fill} opacity={f.opacity} />
        ))}
        {replayDistricts &&
          cells
            .filter((c) => replaySet.has(keyOf(c.q, c.r)))
            .map((c) => <polygon key={`rp${c.q},${c.r}`} points={hexPoints(c.q, c.r, 0.985)} fill={TRAP} opacity={0.18} />)}
        {layers.edges.map((e, i) => (
          <Edges key={`e${i}`} {...e} />
        ))}
        <Edges edges={replayEdges} stroke={TRAP} width={0.16} />
        {replayMarks?.problem?.map((key) => {
          const c = byKey.get(key);
          return c ? <polygon key={`rx${key}`} points={hexPoints(c.q, c.r, 0.9)} fill="#ef4444" opacity={0.55} /> : null;
        })}
        {replayMarks?.focus && byKey.get(replayMarks.focus) && (
          <polygon points={hexPoints(byKey.get(replayMarks.focus).q, byKey.get(replayMarks.focus).r, 0.72)} fill="none" stroke="#f59e0b" strokeWidth={0.17} />
        )}
        <Edges edges={highlightEdges} stroke={highlight?.color ?? TRAP} width={0.17} dash="0.25 0.16" />
        {impact?.source && byKey.get(impact.source) && (
          <polygon points={hexPoints(byKey.get(impact.source).q, byKey.get(impact.source).r, 0.8)} fill="none" stroke={INK} strokeWidth={0.16} />
        )}
        {layers.badges.map((b, i) => (
          <Badge key={`b${i}`} {...b} />
        ))}
        {layers.texts.map((t, i) => {
          const [x, y] = center(t.c.q, t.c.r);
          return (
            <text key={`t${i}`} x={x} y={y + 0.14} textAnchor="middle" fontSize={0.4} fontWeight={t.bold ? 800 : 600} fill={INK}>
              {t.text}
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

/** Small read-only map for galleries. districtOf: Map(key → district) optional. */
export function MiniMap({ cells, districtOf, winners, className, height = 92 }) {
  const viewBox = useMemo(() => viewBoxFor(cells, 0.8), [cells]);
  const edges = useMemo(() => (districtOf ? boundaryEdges(cells, (k) => districtOf.get(k)) : []), [cells, districtOf]);
  return (
    <svg className={className} viewBox={viewBox} preserveAspectRatio="xMidYMid meet" style={{ height }}>
      {cells.map((c) => {
        const key = keyOf(c.q, c.r);
        const d = districtOf?.get(key);
        return (
          <g key={key}>
            <polygon points={hexPoints(c.q, c.r, 0.97)} fill={CELL[c.color]} />
            {winners && d !== undefined && !winners[d] && <polygon points={hexPoints(c.q, c.r, 0.97)} fill="#fff" opacity={0.5} />}
          </g>
        );
      })}
      <Edges edges={edges} stroke={INK} width={0.14} />
    </svg>
  );
}
