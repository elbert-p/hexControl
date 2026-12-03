"use client";
// Hex Lab: a map editor with a solver. Draw or generate a map, see every solution, and let
// Reduce recolor it until it has as few solutions as you want. Save maps to lab-data/saved.json.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import s from "./lab.module.css";
import puzzles from "../app/puzzleData";
import generateMapData from "../app/generateMapData";
import HexBoard from "./components/HexBoard";
import SavedView from "./components/SavedView";
import { ExportDialog, PlayDialog } from "./components/Dialogs";
import { cx, Section, Seg, Stepper } from "./components/ui";
import { useLabWorkers, isCancel } from "./useLabWorkers";
import { historyReducer, makeDoc, docFromPuzzle, mapSignature, toMapData, loadLocal, saveLocal } from "./store";
import { loadSaved, storeSaved } from "./api";
import { keyOf } from "./geometry";

const TOOLS = [
  { id: "paint", label: "Paint", icon: "🖌", key: "p", hint: "Click a cell to flip its color · drag to paint." },
  { id: "shape", label: "Shape", icon: "⬡", key: "s", hint: "Click a cell to remove it · click a dashed slot to add one." },
  { id: "lock", label: "Lock", icon: "🔒", key: "l", hint: "Click to lock / unlock. Reduce never changes locked cells." },
];
const SHAPES = [
  { value: "round", label: "Round", spread: 0.5, bias: 0 },
  { value: "stretched", label: "Stretched", spread: 0.2, bias: 0.5 },
];

function initialHistory() {
  const p8 = puzzles.find((p) => p.id === "8");
  return { past: [], present: p8 ? docFromPuzzle(p8) : makeDoc(), future: [] };
}

export default function LabApp() {
  const [hist, dispatch] = useReducer(historyReducer, null, initialHistory);
  const doc = hist.present;
  const { run, cancel } = useLabWorkers();

  const [mode, setMode] = useState("editor");
  const [tool, setTool] = useState("paint");
  const [hoverKey, setHoverKey] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [hydrated, setHydrated] = useState(false);
  const [solved, setSolved] = useState(null); // { sig, data }
  const [solIndex, setSolIndex] = useState(0);
  const [showLoose, setShowLoose] = useState(true);
  const [target, setTarget] = useState(1);
  const [reducing, setReducing] = useState(null); // { running, step, solutions, mapData, result }
  const [newMap, setNewMap] = useState({ districts: 5, spare: 1, shape: "round" });
  const [saved, setSaved] = useState([]);
  const [savedFlash, setSavedFlash] = useState(false);

  // ── persistence ───────────────────────────────────────────
  useEffect(() => {
    const d = loadLocal("hexlab:doc", null);
    if (d?.cells?.length) dispatch({ type: "replace", doc: makeDoc(d) });
    const prefs = loadLocal("hexlab:prefs", {});
    if (prefs.mode) setMode(prefs.mode);
    if (prefs.target) setTarget(prefs.target);
    if (prefs.newMap) setNewMap((n) => ({ ...n, ...prefs.newMap }));
    if (prefs.showLoose != null) setShowLoose(prefs.showLoose);
    // leftovers from the old lab (cached mock-player numbers etc.)
    try {
      for (const key of Object.keys(localStorage)) if (/^hexlab:(pm:|gen$|req$)/.test(key)) localStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
    setHydrated(true);
    loadSaved().then(setSaved).catch(() => {});
  }, []);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:doc", doc);
  }, [doc, hydrated]);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:prefs", { mode, target, newMap, showLoose });
  }, [mode, target, newMap, showLoose, hydrated]);

  // ── solve on every change ─────────────────────────────────
  const sig = useMemo(() => mapSignature(doc), [doc]);
  const payload = useMemo(() => ({ mapData: toMapData(doc.cells), regionSize: doc.regionSize, colorToWin: doc.colorToWin }), [doc]);
  useEffect(() => {
    const t = setTimeout(() => {
      run("solve", "solve", payload)
        .then((data) => {
          setSolved({ sig, data });
          setSolIndex(0);
        })
        .catch((err) => !isCancel(err) && console.error(err));
    }, 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const current = solved?.sig === sig ? solved.data : null;
  const sol = current?.solutions?.[Math.min(solIndex, current.solutions.length - 1)];

  // ── editing ───────────────────────────────────────────────
  const running = !!reducing?.running;
  const drag = useRef(null);
  useEffect(() => {
    const up = () => (drag.current = null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  const edit = useCallback((fn, transient = false) => dispatch({ type: "edit", fn, transient }), []);
  const setCellColor = (key, color, transient) =>
    edit((d) => {
      if (key in d.locks) return d;
      const c = d.cells.find((x) => keyOf(x.q, x.r) === key);
      if (!c || c.color === color) return d;
      return { ...d, cells: d.cells.map((x) => (x === c ? { ...x, color } : x)) };
    }, transient);
  const removeCell = (key, transient) =>
    edit((d) => {
      if (!d.cells.some((x) => keyOf(x.q, x.r) === key)) return d;
      const locks = { ...d.locks };
      delete locks[key];
      return { ...d, cells: d.cells.filter((x) => keyOf(x.q, x.r) !== key), locks };
    }, transient);
  const addCell = (q, r, transient) =>
    edit((d) => (d.cells.some((x) => x.q === q && x.r === r) ? d : { ...d, cells: [...d.cells, { q, r, color: 1 - d.colorToWin }] }), transient);
  const setLock = (key, on, transient) =>
    edit((d) => {
      const c = d.cells.find((x) => keyOf(x.q, x.r) === key);
      if (!c || key in d.locks === on) return d;
      const locks = { ...d.locks };
      if (on) locks[key] = c.color;
      else delete locks[key];
      return { ...d, locks };
    }, transient);

  const cellByKey = useMemo(() => new Map(doc.cells.map((c) => [keyOf(c.q, c.r), c])), [doc.cells]);
  const onCellDown = (key) => {
    const c = cellByKey.get(key);
    if (!c || running) return;
    if (tool === "paint") {
      drag.current = { tool, color: 1 - c.color };
      setCellColor(key, 1 - c.color);
    } else if (tool === "shape") {
      drag.current = { tool: "remove" };
      removeCell(key);
    } else if (tool === "lock") {
      const on = !(key in doc.locks);
      drag.current = { tool, on };
      setLock(key, on);
    }
  };
  const onCellEnter = (key) => {
    const d = drag.current;
    if (!d || running) return;
    if (d.tool === "paint") setCellColor(key, d.color, true);
    else if (d.tool === "remove") removeCell(key, true);
    else if (d.tool === "lock") setLock(key, d.on, true);
  };
  const onGhostDown = (q, r) => {
    if (running) return;
    if (drag.current?.tool === "add") addCell(q, r, true);
    else {
      drag.current = { tool: "add" };
      addCell(q, r);
    }
  };
  const setMeta = (meta) => dispatch({ type: "set", doc: { ...doc, ...meta } });

  // ── new map: the game's generator for the outline, exactly W·m + spare blue cells ──
  const onNewMap = () => {
    const k = doc.regionSize;
    const N = newMap.districts * k;
    const shape = SHAPES.find((x) => x.value === newMap.shape) ?? SHAPES[0];
    let cells = [];
    for (let i = 0; i < 50 && cells.length !== N; i++) cells = generateMapData(N, shape.spread, shape.bias, 0);
    const W = Math.floor(newMap.districts / 2) + 1;
    const blues = Math.min(N, W * (Math.floor(k / 2) + 1) + newMap.spare);
    const order = cells.map((_, i) => i).sort(() => Math.random() - 0.5);
    const isBlue = new Set(order.slice(0, blues));
    dispatch({
      type: "set",
      doc: makeDoc({
        name: `New ${N}/${k}`,
        regionSize: k,
        colorToWin: doc.colorToWin,
        cells: cells.map((c, i) => ({ q: c.q, r: c.r, color: isBlue.has(i) ? doc.colorToWin : 1 - doc.colorToWin })),
      }),
    });
  };

  // ── reduce ────────────────────────────────────────────────
  const startReduce = () => {
    const base = doc;
    setReducing({ running: true, step: 0 });
    run("reduce", "reduce", { ...payload, target, locks: doc.locks, timeMs: 120000 }, { onProgress: (p) => setReducing((r) => (r?.running ? { ...r, ...p } : r)) })
      .then((res) => {
        setReducing({ running: false, result: res });
        if (res.ok && res.changed) dispatch({ type: "set", doc: { ...base, cells: res.mapData.map(({ q, r, color }) => ({ q, r, color })) } });
      })
      .catch((err) => !isCancel(err) && setReducing({ running: false, result: { error: String(err.message || err) } }));
  };
  const stopReduce = () => {
    const r = reducing;
    cancel("reduce");
    setReducing({ running: false, result: r?.mapData ? { ok: true, stopped: true, solutions: r.solutions, more: r.more, steps: r.step } : { stopped: true } });
    if (r?.mapData) dispatch({ type: "set", doc: { ...doc, cells: r.mapData.map(({ q, r: rr, color }) => ({ q, r: rr, color })) } });
  };

  // ── saved maps ────────────────────────────────────────────
  const persist = (next) => {
    setSaved(next);
    storeSaved(next).catch((err) => console.error(err));
  };
  const onSave = (asCopy = false) => {
    const id = !asCopy && doc.savedId ? doc.savedId : `s${Date.now().toString(36)}`;
    const item = {
      id,
      name: asCopy ? `${doc.name} copy` : doc.name,
      note: doc.note ?? "",
      regionSize: doc.regionSize,
      colorToWin: doc.colorToWin,
      cells: doc.cells,
      locks: doc.locks,
      solutions: current ? current.count : null,
      complete: current ? current.complete : null,
      savedAt: Date.now(),
    };
    persist(saved.some((x) => x.id === id) ? saved.map((x) => (x.id === id ? item : x)) : [item, ...saved]);
    dispatch({ type: "replace", doc: { ...doc, name: item.name, savedId: id } });
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1500);
  };
  const savedEntry = saved.find((x) => x.id === doc.savedId);
  const dirty = !savedEntry || mapSignature(savedEntry) !== sig || savedEntry.name !== doc.name || (savedEntry.note ?? "") !== (doc.note ?? "") || JSON.stringify(savedEntry.locks ?? {}) !== JSON.stringify(doc.locks);
  const openDoc = (d) => {
    dispatch({ type: "set", doc: d });
    setReducing(null);
    setMode("editor");
  };

  // ── keyboard ──────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        onSave();
      } else if (e.key === "Escape") setDialog(null);
      else if (!mod && mode === "editor" && !dialog) {
        const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
        if (t) setTool(t.id);
        if (e.key === "[") setSolIndex((i) => Math.max(0, i - 1));
        if (e.key === "]") setSolIndex((i) => Math.min((current?.solutions.length ?? 1) - 1, i + 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const info = current?.info;
  const shownCells = running && reducing.mapData ? reducing.mapData : doc.cells;
  const hoverHint = hoverKey && (sol ? `(${hoverKey}) · district ${sol.findIndex((d) => d.cells.includes(hoverKey)) + 1}` : `(${hoverKey})`);

  return (
    <div className={s.app}>
      <header className={s.topbar}>
        <div className={s.brand}>
          <svg className={s.brandHex} viewBox="-1.1 -1.1 2.2 2.2">
            <polygon points="0.87,-0.5 0.87,0.5 0,1 -0.87,0.5 -0.87,-0.5 0,-1" fill="#8c9bff" stroke="#4b63f0" strokeWidth="0.12" />
          </svg>
          Hex Lab
        </div>
        <div className={s.tabs}>
          {[
            ["editor", "Editor"],
            ["saved", `Saved (${saved.length})`],
          ].map(([id, label]) => (
            <button key={id} className={cx(s.tab, mode === id && s.tabActive)} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
        </div>
        {mode === "editor" && (
          <>
            <input className={s.docName} value={doc.name} onChange={(e) => dispatch({ type: "replace", doc: { ...doc, name: e.target.value } })} />
            <button className={s.iconBtn} title="Undo (⌘Z)" disabled={!hist.past.length || running} onClick={() => dispatch({ type: "undo" })}>
              ↶
            </button>
            <button className={s.iconBtn} title="Redo (⇧⌘Z)" disabled={!hist.future.length || running} onClick={() => dispatch({ type: "redo" })}>
              ↷
            </button>
            <span className={s.spacer} />
            <button className={cx(s.btn, s.btnPrimary)} onClick={() => onSave()} disabled={running || !doc.cells.length} title={doc.savedId ? "Update this saved map (⌘S)" : "Save to lab-data/saved.json (⌘S)"}>
              {savedFlash ? "Saved ✓" : doc.savedId && !dirty ? "Saved" : "Save"}
            </button>
            {doc.savedId && (
              <button className={s.btn} onClick={() => onSave(true)} disabled={running}>
                Save copy
              </button>
            )}
            <button className={s.btn} onClick={() => setDialog("play")} disabled={!doc.cells.length || running}>
              ▶ Play-test
            </button>
            <button className={s.btn} onClick={() => setDialog("export")}>
              Export
            </button>
          </>
        )}
      </header>

      {mode === "editor" ? (
        <div className={s.editor}>
          <main className={s.center}>
            <div className={s.toolbar}>
              <div className={s.toolGroup}>
                {TOOLS.map((t) => (
                  <button key={t.id} className={cx(s.toolBtn, tool === t.id && s.toolActive)} onClick={() => setTool(t.id)} title={`${t.label} (${t.key.toUpperCase()})`}>
                    <span>{t.icon}</span>
                    {t.label}
                  </button>
                ))}
              </div>
              {Object.keys(doc.locks).length > 0 && (
                <button className={cx(s.btn, s.btnSmall)} onClick={() => setMeta({ locks: {} })} disabled={running}>
                  Unlock all
                </button>
              )}
            </div>
            <div className={s.boardWrap}>
              <HexBoard
                cells={shownCells}
                locks={doc.locks}
                solution={running ? null : sol}
                loose={!running && showLoose && current?.loose?.length ? new Set(current.loose) : null}
                tool={running ? null : tool}
                hoverKey={hoverKey}
                onHover={setHoverKey}
                onCellDown={onCellDown}
                onCellEnter={onCellEnter}
                onGhostDown={onGhostDown}
              />
              <div className={s.boardHint}>{running ? "Reducing… the board shows the best map so far." : hoverHint || TOOLS.find((t) => t.id === tool)?.hint}</div>
            </div>
          </main>

          <aside className={s.side}>
            <Status current={current} stale={!current} />

            <Section title="Solutions" right={current?.solutions.length > 1 && <span className={s.hint}>[ ] to step</span>}>
              {current?.solutions.length ? (
                <>
                  <div className={s.chips}>
                    {current.solutions.map((_, i) => (
                      <button key={i} className={cx(s.chip, i === solIndex && s.chipActive)} onClick={() => setSolIndex(i)}>
                        {i + 1}
                      </button>
                    ))}
                  </div>
                  {current.count > current.solutions.length && <p className={s.hint}>Showing the first {current.solutions.length}.</p>}
                  {current.solutions.length > 1 && (
                    <label className={s.check}>
                      <input type="checkbox" checked={showLoose} onChange={(e) => setShowLoose(e.target.checked)} />
                      Hatch cells whose district changes between solutions ({current.loose.length})
                    </label>
                  )}
                </>
              ) : (
                <p className={s.hint}>{current ? "Nothing to show." : "Solving…"}</p>
              )}
            </Section>

            <Section title="Reduce">
              <p className={s.hint} style={{ marginBottom: 8 }}>
                Recolors cells until the map has at most this many solutions. Each step it tries the flips and blue↔red swaps that kill the most of the current solutions and keeps the one that leaves the fewest. Locked cells stay.
              </p>
              <Stepper label="Max solutions" value={target} min={1} max={20} onChange={setTarget} />
              <div className={s.row} style={{ marginTop: 8 }}>
                {running ? (
                  <button className={s.btn} onClick={stopReduce}>
                    Stop (keep best)
                  </button>
                ) : (
                  <button className={cx(s.btn, s.btnPrimary)} onClick={startReduce} disabled={!info?.divisible}>
                    Reduce
                  </button>
                )}
                <span className={s.hint}>
                  {running
                    ? `step ${reducing.step ?? 0} · best ${reducing.solutions ?? "…"}${reducing.more ? "+" : ""}`
                    : reducing?.result
                      ? reducing.result.error && !reducing.result.ok
                        ? reducing.result.error
                        : `${reducing.result.stopped ? "Stopped" : reducing.result.reached ? "Done" : "Gave up"}: ${reducing.result.solutions}${reducing.result.more ? "+" : ""} solution${reducing.result.solutions === 1 ? "" : "s"}${reducing.result.changed != null ? `, ${reducing.result.changed} cells changed` : ""}`
                      : null}
                </span>
              </div>
            </Section>

            <Section title="Map">
              <Stepper label="Cells per district" value={doc.regionSize} min={2} max={12} onChange={(v) => setMeta({ regionSize: v })} />
              <div className={s.fieldLabel} style={{ marginTop: 8 }}>
                <span>Color that must win</span>
                <Seg
                  options={[
                    { value: 1, label: "Blue" },
                    { value: 0, label: "Red" },
                  ]}
                  value={doc.colorToWin}
                  onChange={(v) => setMeta({ colorToWin: v })}
                />
              </div>
              <textarea className={s.note} placeholder="Notes (saved with the map)" value={doc.note ?? ""} onChange={(e) => dispatch({ type: "replace", doc: { ...doc, note: e.target.value } })} />
            </Section>

            <Section title="New map">
              <Stepper label="Districts" value={newMap.districts} min={2} max={9} onChange={(v) => setNewMap({ ...newMap, districts: v })} />
              <Stepper
                label="Spare blue votes"
                title="Blue cells beyond the minimum needed to win. 0 = every blue must sit in a winning district at a bare majority."
                value={newMap.spare}
                min={0}
                max={6}
                onChange={(v) => setNewMap({ ...newMap, spare: v })}
              />
              <div className={s.fieldLabel} style={{ marginTop: 8 }}>
                <span>Outline</span>
                <Seg options={SHAPES} value={newMap.shape} onChange={(v) => setNewMap({ ...newMap, shape: v })} />
              </div>
              <button className={cx(s.btn, s.btnBlock)} style={{ marginTop: 8 }} onClick={onNewMap} disabled={running}>
                New random map ({newMap.districts * doc.regionSize} cells)
              </button>
            </Section>
          </aside>
        </div>
      ) : (
        <SavedView
          saved={saved}
          puzzles={puzzles}
          onOpen={(item) => openDoc(makeDoc({ ...item, savedId: item.id }))}
          onOpenPuzzle={(p) => openDoc(docFromPuzzle(p))}
          onDelete={(id) => persist(saved.filter((x) => x.id !== id))}
        />
      )}

      {dialog === "export" && <ExportDialog doc={doc} onClose={() => setDialog(null)} />}
      {dialog === "play" && <PlayDialog doc={doc} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Status({ current }) {
  if (!current) return <div className={cx(s.banner, s.bannerIdle)}>Solving…</div>;
  const { count, complete, reason, info, ms } = current;
  const facts = info.divisible ? `${info.N} cells · ${info.R} districts of ${info.k} · blue needs ${info.W} wins (${info.m}+ votes each) · ${info.B} blue, ${info.slack >= 0 ? `${info.slack} spare` : `${-info.slack} short`}` : null;
  let tone = s.bannerWarn;
  let text = `${count.toLocaleString()}${complete ? "" : "+"} solutions`;
  if (reason === "size") [tone, text] = [s.bannerBad, `${info.N} cells isn't a multiple of ${info.k}`];
  else if (reason === "blue") [tone, text] = [s.bannerBad, `Not enough blue: ${info.B} cells, needs ${info.W * info.m}`];
  else if (reason === "big") [tone, text] = [s.bannerBad, "Too many possible districts to solve"];
  else if (reason === "timeout") [tone, text] = [s.bannerBad, "Solver timed out"];
  else if (!count) [tone, text] = [s.bannerBad, "No solution"];
  else if (count === 1 && complete) [tone, text] = [s.bannerOk, "✓ Unique: exactly one solution"];
  return (
    <div className={cx(s.banner, tone)}>
      <div>
        <div>{text}</div>
        {facts && <div className={s.bannerSub}>{facts}</div>}
      </div>
      <span className={s.spacer} />
      <span className={s.bannerSub}>{ms}ms</span>
    </div>
  );
}
