"use client";
import { useState } from "react";
import s from "../lab.module.css";
import { Modal, cx } from "./ui";
import { puzzleSnippet, toMapData } from "../store";
import HexPuzzleWrapper from "../../components/HexPuzzleWrapper";
import { colorScheme } from "../../app/difficultyStyles";

const DIFFS = ["easy", "intermediate", "medium", "hard", "extreme"];

export function ExportDialog({ doc, onClose }) {
  const [id, setId] = useState("NEW");
  const [difficulty, setDifficulty] = useState("hard");
  const [copied, setCopied] = useState(null);
  const snippet = puzzleSnippet(doc, { id, difficulty });
  const json = JSON.stringify(toMapData(doc.cells));
  const copy = (txt, what) => {
    navigator.clipboard?.writeText(txt).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });
  };
  return (
    <Modal title="Export to puzzleData.js" onClose={onClose}>
      <div className={s.row} style={{ marginBottom: 10, gap: 12 }}>
        <label className={s.row}>
          id <input className={s.input} style={{ width: 90 }} value={id} onChange={(e) => setId(e.target.value)} />
        </label>
        <label className={s.row}>
          difficulty
          <select className={s.select} value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            {DIFFS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
      </div>
      <p className={s.hint} style={{ marginBottom: 6 }}>
        Set q/r/s to the level&apos;s position on the level-select map.
      </p>
      <textarea className={s.code} readOnly value={snippet} />
      <div className={s.row} style={{ marginTop: 8 }}>
        <button className={cx(s.btn, s.btnPrimary)} onClick={() => copy(snippet, "entry")}>
          {copied === "entry" ? "Copied ✓" : "Copy puzzle entry"}
        </button>
        <button className={s.btn} onClick={() => copy(json, "json")}>
          {copied === "json" ? "Copied ✓" : "Copy mapData JSON"}
        </button>
      </div>
    </Modal>
  );
}

export function PlayDialog({ doc, onClose }) {
  const [solvedAt, setSolvedAt] = useState(null);
  const [start] = useState(() => Date.now());
  const [round, setRound] = useState(0);
  return (
    <Modal
      title="Play-test"
      wide
      onClose={onClose}
      right={
        <>
          {solvedAt && <span style={{ color: "var(--ok)", fontWeight: 700 }}>Solved in {Math.round((solvedAt - start) / 1000)}s</span>}
          <button
            className={cx(s.btn, s.btnSmall)}
            onClick={() => {
              setSolvedAt(null);
              setRound((r) => r + 1);
            }}
          >
            Reset
          </button>
        </>
      }
    >
      <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "#c6e2e9", borderRadius: 10 }}>
        <HexPuzzleWrapper
          key={round}
          mapData={toMapData(doc.cells)}
          colorToWin={doc.colorToWin}
          colorScheme={colorScheme.hard}
          regionSize={doc.regionSize}
          puzzleId="lab-playtest"
          onSolved={() => setSolvedAt(Date.now())}
          onSolvedAnimationEnd={() => {}}
        />
      </div>
    </Modal>
  );
}
