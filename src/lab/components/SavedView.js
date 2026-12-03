"use client";
import { useMemo } from "react";
import s from "../lab.module.css";
import { MiniMap } from "./HexBoard";

const ORDER = ["easy", "intermediate", "medium", "hard", "extreme"];

const solutionsLabel = (item) =>
  item.solutions == null ? null : item.solutions === 1 && item.complete !== false ? "unique" : `${item.solutions}${item.complete === false ? "+" : ""} solutions`;

export default function SavedView({ saved, puzzles, onOpen, onOpenPuzzle, onDelete }) {
  const game = useMemo(
    () => puzzles.filter((p) => Array.isArray(p.mapData)).sort((a, b) => ORDER.indexOf(a.difficulty) - ORDER.indexOf(b.difficulty)),
    [puzzles]
  );
  return (
    <div className={s.page}>
      <h3 className={s.pageHead}>Saved maps ({saved.length})</h3>
      {!saved.length && <p className={s.hint}>Nothing saved yet. Use Save in the editor.</p>}
      <div className={s.cards}>
        {saved.map((item) => (
          <div key={item.id} className={s.card} onClick={() => onOpen(item)}>
            <MiniMap cells={item.cells} className={s.cardSvg} height={120} />
            <div className={s.cardTitle}>
              <span>{item.name}</span>
              <button
                className={s.iconBtn}
                title="Delete"
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Delete “${item.name}”?`)) onDelete(item.id);
                }}
              >
                🗑
              </button>
            </div>
            <div className={s.hint}>
              {item.cells.length} cells · {item.regionSize} per district
              {solutionsLabel(item) && ` · ${solutionsLabel(item)}`}
            </div>
            {item.note && <div className={s.cardNote}>{item.note}</div>}
          </div>
        ))}
      </div>

      <h3 className={s.pageHead}>Game puzzles ({game.length})</h3>
      <div className={s.cards}>
        {game.map((p) => (
          <div key={p.id} className={s.card} onClick={() => onOpenPuzzle(p)}>
            <MiniMap cells={p.mapData} className={s.cardSvg} height={120} />
            <div className={s.cardTitle}>
              <span>#{p.id}</span>
              <span className={s.hint}>{p.difficulty}</span>
            </div>
            <div className={s.hint}>
              {p.mapData.length} cells · {p.regionSize} per district
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
