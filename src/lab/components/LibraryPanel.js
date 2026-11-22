"use client";
import { useMemo, useState } from "react";
import s from "../lab.module.css";
import { Section, DiffChip, cx } from "./ui";
import { MiniMap } from "./HexBoard";
import { makeDoc, docFromPuzzle } from "../store";

const ORDER = ["easy", "intermediate", "medium", "hard", "extreme"];

export default function LibraryPanel({ puzzles, drafts, onLoad, onSaveDraft, onDeleteDraft, docName }) {
  const [name, setName] = useState("");
  const [paste, setPaste] = useState("");
  const [err, setErr] = useState(null);
  const playable = useMemo(
    () => puzzles.filter((p) => Array.isArray(p.mapData)).sort((a, b) => ORDER.indexOf(a.difficulty) - ORDER.indexOf(b.difficulty)),
    [puzzles]
  );

  const importText = () => {
    try {
      // accept JSON or the JS object-literal style used in puzzleData.js
      const txt = paste.trim().replace(/,\s*$/, "");
      const val = txt.startsWith("{") || txt.startsWith("[") ? new Function(`return (${txt});`)() : JSON.parse(txt);
      const isArr = Array.isArray(val);
      const cells = isArr ? val : val.mapData;
      if (!Array.isArray(cells) || !cells.every((c) => Number.isFinite(c.q) && Number.isFinite(c.r))) throw new Error("No mapData found");
      onLoad(
        makeDoc({
          name: isArr ? "Imported" : `#${val.id ?? "imported"}`,
          regionSize: (!isArr && val.regionSize) || 7,
          colorToWin: isArr ? 1 : val.colorToWin ?? 1,
          cells: cells.map((c) => ({ q: c.q, r: c.r, color: c.color ? 1 : 0 })),
        })
      );
      setErr(null);
      setPaste("");
    } catch (e) {
      setErr(String(e.message || e));
    }
  };

  return (
    <div>
      <Section title="Save draft" help="Drafts are stored in lab-data/drafts.json.">
        <div className={s.row}>
          <input className={s.input} placeholder={docName} value={name} onChange={(e) => setName(e.target.value)} />
          <button
            className={cx(s.btn, s.btnPrimary)}
            onClick={() => {
              onSaveDraft(name || docName);
              setName("");
            }}
          >
            Save
          </button>
        </div>
      </Section>

      <Section title={`Drafts (${drafts.length})`}>
        {!drafts.length && <p className={s.hint}>Nothing saved yet.</p>}
        <div className={s.list}>
          {drafts.map((d, i) => (
            <div key={i} className={s.listItem} onClick={() => onLoad(makeDoc(d.doc))}>
              <MiniMap cells={d.doc.cells} height={44} className={s.listThumb} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{d.doc.name}</div>
                <div className={s.hint}>
                  {d.doc.cells.length} cells · k={d.doc.regionSize} · {new Date(d.ts).toLocaleDateString()}
                </div>
              </div>
              <button
                className={s.iconBtn}
                title="Delete draft"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteDraft(i);
                }}
              >
                🗑
              </button>
            </div>
          ))}
        </div>
      </Section>

      <Section title={`Game puzzles (${playable.length})`} help="From src/app/puzzleData.js. Generated letter levels aren't listed.">
        <div className={s.list}>
          {playable.map((p) => (
            <div key={p.id} className={s.listItem} onClick={() => onLoad(docFromPuzzle(p))}>
              <MiniMap cells={p.mapData} height={44} className={s.listThumb} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700 }}>#{p.id}</div>
                <div className={s.hint}>
                  {p.mapData.length} cells · k={p.regionSize}
                </div>
              </div>
              <DiffChip label={p.difficulty} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Import">
        <textarea className={s.code} style={{ height: 90 }} placeholder="Paste mapData JSON or a puzzleData entry" value={paste} onChange={(e) => setPaste(e.target.value)} />
        <div className={s.row} style={{ marginTop: 6 }}>
          <button className={s.btn} disabled={!paste.trim()} onClick={importText}>
            Load
          </button>
          {err && <span className={s.hint} style={{ color: "var(--bad)" }}>{err}</span>}
        </div>
      </Section>
    </div>
  );
}
