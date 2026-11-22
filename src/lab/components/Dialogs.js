"use client";
import { useState } from "react";
import s from "../lab.module.css";
import { Modal, cx } from "./ui";
import { puzzleSnippet, toMapData } from "../store";
import HexPuzzleWrapper from "../../components/HexPuzzleWrapper";
import { colorScheme } from "../../app/difficultyStyles";

const DIFFS = ["easy", "intermediate", "medium", "hard", "extreme"];

export function ExportDialog({ doc, suggested, onClose }) {
  const [id, setId] = useState("NEW");
  const [difficulty, setDifficulty] = useState(suggested ?? "hard");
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
        {suggested && <span className={s.hint}>mock players say: {suggested}</span>}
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

const SHORTCUTS = [
  ["P", "Paint tool — click toggles a cell's color, drag paints"],
  ["S", "Shape tool — click a cell to remove it, a dashed slot to add one"],
  ["L", "Lock tool — locked cells keep their color in Recolor / Improve"],
  ["W", "Swap tool — pick a cell, see what swapping it with each other cell does, click to swap"],
  ["I", "Inspect — hover only"],
  ["1–6", "Overlays: Map, Answer, Clumps, Traps, Players, Impact"],
  ["G", "Step 1: generate a new map outline"],
  ["F", "Step 2: find maps that meet the requirements"],
  ["⌘/Ctrl Z, ⇧⌘Z", "Undo / redo"],
  ["[ ]", "Previous / next answer idea (when ambiguous)"],
];

const GLOSSARY = [
  ["Clump", "A connected group of blue cells — what a player sees as \"a group of votes\"."],
  ["Bait clump (split)", "A clump whose blues the answer spreads over 2+ districts. It looks like one district's worth of votes."],
  ["Hidden split", "A split clump small enough to fit one district, so counting doesn't reveal it must be split — only the geometry does."],
  ["Free district", "A winning district made from a single clump with no red bridge. An easy foothold; your favourite puzzles have none."],
  ["Bait web / interlock", "Graph of clumps → winning districts. Loops (interlock ≥ 1) mean you can't solve it one clump at a time."],
  ["Spare votes (slack)", "Blues beyond W·m. At 0 every blue must sit in a winning district at a bare majority and losers are all red."],
  ["Idea", "A distinct way of grouping the blue cells. Red-filler variants are the same idea."],
  ["Trap / depth", "A natural single-clump district that isn't in the answer; depth = wins still reachable after committing to it."],
  ["Smart player", "A simulated careful solver: counts votes, starts from the most constrained blue, checks pockets before drawing, and only finds some dead ends when it fills in the rest. Watch it in the Players overlay; tune it (or Auto-tune it to your stars) in Calibrate."],
  ["Effort", "Districts drawn per successful solve by mock players, mapped onto your difficulty names."],
];

export function HelpDialog({ onClose }) {
  return (
    <Modal title="Hex Lab — quick reference" onClose={onClose}>
      <h4 style={{ margin: "0 0 6px" }}>Workflow</h4>
      <ol style={{ margin: "0 0 12px 18px", padding: 0, color: "var(--muted)" }}>
        <li>Step 1: generate a map outline (or load a game puzzle / draft). Reshape it, paint and lock cells you want kept.</li>
        <li>Step 2: set requirements (solutions, shattered/split clumps, difficulty…) and Find maps — results appear under the board.</li>
        <li>Read Bait &amp; bridges on a result: split clumps, free districts, the bait web.</li>
        <li>Use Swap (W) on any cell to see which swaps keep the answer unique (green), break it (grey) or add answers (amber).</li>
        <li>Check Difficulty: traps, mock players, and “Watch a player” to see where people get stuck.</li>
        <li>Rate it ★ — ratings train the taste model. Play-test, then Export.</li>
      </ol>
      <h4 style={{ margin: "0 0 6px" }}>Shortcuts</h4>
      <table className={s.table} style={{ marginBottom: 12 }}>
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}>
              <td style={{ width: 120 }}>
                <span className={s.kbd} style={{ fontSize: 12 }}>
                  {k}
                </span>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 style={{ margin: "0 0 6px" }}>Glossary</h4>
      <dl className={s.glossary}>
        {GLOSSARY.map(([t, d]) => (
          <div key={t}>
            <dt>{t}</dt>
            <dd>{d}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
