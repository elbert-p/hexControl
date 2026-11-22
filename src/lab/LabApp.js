"use client";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import s from "./lab.module.css";
import puzzles from "../app/puzzleData";
import HexBoard, { MiniMap } from "./components/HexBoard";
import GeneratePanel from "./components/GeneratePanel";
import LibraryPanel from "./components/LibraryPanel";
import AnalysisPanel from "./components/AnalysisPanel";
import BatchView from "./components/BatchView";
import CalibrateView from "./components/CalibrateView";
import { ExportDialog, PlayDialog, HelpDialog } from "./components/Dialogs";
import { cx, Progress } from "./components/ui";
import { useLabWorkers, isCancel } from "./useLabWorkers";
import { historyReducer, makeDoc, docFromPuzzle, mapSignature, toMapData, mapId, loadLocal, saveLocal } from "./store";
import { labApi } from "./api";
import { DEFAULT_GEN } from "./engine/generator";
import { DEFAULT_REQ, requirementsToOpts } from "./engine/requirements";
import { THINKER_PRESETS, DEFAULT_THINKER } from "./engine/thinker";
import { usePlayerMetrics, mergeMetrics } from "./usePlayerMetrics";
import { fitRatings, predictRating } from "./engine/ratings";
import { summarize, PLAYER_SIM } from "./engine/analyze";
import { keyOf } from "./geometry";

const OVERLAYS = [
  { id: "map", label: "Map" },
  { id: "answer", label: "Answer" },
  { id: "clumps", label: "Clumps" },
  { id: "traps", label: "Traps" },
  { id: "players", label: "Players" },
  { id: "impact", label: "Impact" },
];
const TOOLS = [
  { id: "paint", label: "Paint", icon: "🖌", key: "p" },
  { id: "shape", label: "Shape", icon: "⬡", key: "s" },
  { id: "lock", label: "Lock", icon: "🔒", key: "l" },
  { id: "swap", label: "Swap", icon: "⇄", key: "w" },
  { id: "inspect", label: "Inspect", icon: "🔍", key: "i" },
];
const LEGEND = {
  answer: [["#1e2340", "district border"], ["#b7791f", "★ winning district"], ["#ffffff", "faded = losing"]],
  clumps: [["#ff7a1a", "split clump (bait)"], ["#3b4252", "clump kept whole"]],
  traps: [["#ff7a1a", "cells in deep traps"], ["#7c3aed", "hovered trap"]],
  players: [["#c0127e", "where mock players fail"], ["#7c3aed", "replay: districts drawn"], ["#f59e0b", "replay: blue they work on"], ["#ef4444", "replay: the problem"]],
  impact: [["#22c55e", "still unique (bait score)"], ["#f59e0b", "more answers"], ["#64748b", "no answer"]],
};

const mergeGen = (saved) => ({
  ...DEFAULT_GEN,
  ...saved,
  shape: { ...DEFAULT_GEN.shape, ...saved?.shape },
  answer: { ...DEFAULT_GEN.answer, ...saved?.answer },
  targets: { ...DEFAULT_GEN.targets, ...saved?.targets },
  search: { ...DEFAULT_GEN.search, ...saved?.search },
});

function initialHistory() {
  const p8 = puzzles.find((p) => p.id === "8");
  return { past: [], present: p8 ? docFromPuzzle(p8) : makeDoc(), future: [] };
}

export default function LabApp() {
  const [hist, dispatch] = useReducer(historyReducer, null, initialHistory);
  const doc = hist.present;
  const { run, cancel } = useLabWorkers();

  const [mode, setMode] = useState("editor");
  const [leftTab, setLeftTab] = useState("generate");
  const [overlay, setOverlay] = useState("answer");
  const [tool, setTool] = useState("paint");
  const [ideaIndex, setIdeaIndex] = useState(0);
  const [hoverKey, setHoverKey] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [hydrated, setHydrated] = useState(false);

  const [quickRes, setQuickRes] = useState(null);
  const [deepRes, setDeepRes] = useState(null);
  const [deepState, setDeepState] = useState({ running: false });
  const [autoDeep, setAutoDeep] = useState(true);
  const [replay, setReplay] = useState(null);
  const [impact, setImpact] = useState(null);
  const [strip, setStrip] = useState(null); // { kind, title, items, running, progress }
  const [swapsState, setSwapsState] = useState({ running: false });

  const [genOpts, setGenOpts] = useState(() => mergeGen(null));
  const [gen, setGen] = useState({ running: false });
  const [req, setReq] = useState(DEFAULT_REQ);
  const [shapeBusy, setShapeBusy] = useState(false);
  const [search, setSearch] = useState(null);
  const searchRef = useRef(null);

  const [settings, setSettings] = useState({});
  const [playerPreset, setPlayerPreset] = useState("tuned");
  const [ratings, setRatings] = useState([]);
  const [drafts, setDrafts] = useState([]);

  // ── persistence ───────────────────────────────────────────
  useEffect(() => {
    const saved = loadLocal("hexlab:doc", null);
    if (saved?.cells?.length) dispatch({ type: "replace", doc: makeDoc(saved) });
    const g = loadLocal("hexlab:gen", null);
    if (g) setGenOpts(mergeGen(g));
    const savedReq = loadLocal("hexlab:req", null);
    if (savedReq) setReq({ ...DEFAULT_REQ, ...savedReq });
    const prefs = loadLocal("hexlab:prefs", {});
    if (prefs.overlay) setOverlay(prefs.overlay);
    if (prefs.autoDeep != null) setAutoDeep(prefs.autoDeep);
    if (prefs.playerPreset) setPlayerPreset(THINKER_PRESETS[prefs.playerPreset] ? prefs.playerPreset : "tuned");
    if (prefs.mode) setMode(prefs.mode);
    setHydrated(true);
    labApi.get("settings").then(setSettings).catch(() => {});
    labApi.get("ratings").then(setRatings).catch(() => {});
    labApi.get("drafts").then(setDrafts).catch(() => {});
  }, []);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:doc", doc);
  }, [doc, hydrated]);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:gen", genOpts);
  }, [genOpts, hydrated]);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:req", req);
  }, [req, hydrated]);
  useEffect(() => {
    if (hydrated) saveLocal("hexlab:prefs", { overlay, autoDeep, playerPreset, mode });
  }, [overlay, autoDeep, playerPreset, mode, hydrated]);

  // The reference player (Calibrate → "Save as tuned") drives every prediction; the editor can
  // show a different preset's players for comparison.
  const referencePlayer = useMemo(() => ({ ...DEFAULT_THINKER, ...settings.thinker }), [settings.thinker]);
  const playerParams = useMemo(
    () => (playerPreset === "tuned" || !THINKER_PRESETS[playerPreset] ? referencePlayer : { ...DEFAULT_THINKER, ...THINKER_PRESETS[playerPreset], preset: playerPreset }),
    [playerPreset, referencePlayer]
  );
  const pm = usePlayerMetrics(run, cancel, referencePlayer);

  // ── analysis ──────────────────────────────────────────────
  const sig = useMemo(() => mapSignature(doc), [doc]);
  const currentId = useMemo(() => mapId(doc.cells, doc.regionSize, doc.colorToWin), [doc]);
  const payload = useMemo(() => ({ mapData: toMapData(doc.cells), regionSize: doc.regionSize, colorToWin: doc.colorToWin }), [doc]);

  useEffect(() => {
    const t = setTimeout(() => {
      run("quick", "quick", payload)
        .then((data) => setQuickRes({ sig, data }))
        .catch((err) => !isCancel(err) && console.error(err));
    }, 80);
    setImpact((imp) => (imp && imp.sig !== sig ? null : imp));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const runDeep = useCallback(() => {
    const thisSig = sig;
    setDeepState({ running: true, phase: "traps", p: 0 });
    run("deep", "deep", { ...payload, options: { player: playerParams, players: PLAYER_SIM.players, seed: currentId } }, {
      onProgress: (pr) => setDeepState({ running: true, phase: pr.phase, p: pr.p }),
    })
      .then((data) => {
        setDeepRes({ sig: thisSig, data });
        setDeepState({ running: false });
        setReplay(null);
      })
      .catch((err) => {
        if (!isCancel(err)) {
          console.error(err);
          setDeepState({ running: false, error: String(err) });
        }
      });
  }, [run, sig, payload, playerParams, currentId]);

  const quickCurrent = quickRes?.sig === sig;
  useEffect(() => {
    if (!quickCurrent || !autoDeep) return;
    if (!quickRes.data.ideas?.length || doc.regionSize > 7) return;
    runDeep();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickRes, autoDeep, playerParams]);

  const quick = quickRes?.data ?? null;
  const deep = deepRes && quickRes && deepRes.sig === quickRes.sig ? deepRes.data : null;
  useEffect(() => setIdeaIndex(0), [quickRes]);

  // ── editing ───────────────────────────────────────────────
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
      if (!c || (key in d.locks) === on) return d;
      const locks = { ...d.locks };
      if (on) locks[key] = c.color;
      else delete locks[key];
      return { ...d, locks };
    }, transient);

  const startSwapImpact = (key) => {
    const thisSig = sig;
    setOverlay("impact");
    setImpact({ sig: thisSig, mode: "swap", source: key, results: null, running: true, baseBait: quick?.bait });
    run("impact", "swapImpact", { ...payload, source: key, locks: doc.locks }, { onProgress: (p) => setImpact((i) => i && { ...i, progress: p }) })
      .then((res) => setImpact((i) => (i?.source === key ? { ...i, results: res.results, running: false } : i)))
      .catch((err) => !isCancel(err) && console.error(err));
  };
  const runFlipImpact = () => {
    const thisSig = sig;
    setOverlay("impact");
    setImpact({ sig: thisSig, mode: "flip", source: null, results: null, running: true, baseBait: quick?.bait });
    run("impact", "flipImpact", { ...payload, locks: doc.locks }, { onProgress: (p) => setImpact((i) => i && { ...i, progress: p }) })
      .then((res) => setImpact((i) => (i?.mode === "flip" ? { ...i, results: res.results, running: false } : i)))
      .catch((err) => !isCancel(err) && console.error(err));
  };

  const cellByKey = useMemo(() => new Map(doc.cells.map((c) => [keyOf(c.q, c.r), c])), [doc.cells]);
  const onCellDown = (key) => {
    const c = cellByKey.get(key);
    if (!c) return;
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
    } else if (tool === "swap") {
      const src = impact?.mode === "swap" ? cellByKey.get(impact.source) : null;
      if (src && key !== impact.source && src.color !== c.color && !(key in doc.locks)) {
        const sk = impact.source;
        edit((d) => ({
          ...d,
          cells: d.cells.map((x) => {
            const k = keyOf(x.q, x.r);
            return k === sk ? { ...x, color: c.color } : k === key ? { ...x, color: src.color } : x;
          }),
        }));
        setImpact(null);
        setOverlay("answer");
      } else if (!(key in doc.locks)) startSwapImpact(key);
    }
  };
  const onCellEnter = (key) => {
    const d = drag.current;
    if (!d) return;
    if (d.tool === "paint") setCellColor(key, d.color, true);
    else if (d.tool === "remove") removeCell(key, true);
    else if (d.tool === "lock") setLock(key, d.on, true);
  };
  const onGhostDown = (q, r) => {
    if (drag.current?.tool === "add") addCell(q, r, true);
    else {
      drag.current = { tool: "add" };
      addCell(q, r);
    }
  };

  const [stripSel, setStripSel] = useState(null);
  const loadDoc = (d, { keepStrip = false } = {}) => {
    dispatch({ type: "set", doc: d });
    if (!keepStrip) setStrip(null);
    setOverlay((o) => (o === "impact" || o === "map" ? "answer" : o));
  };

  // ── generation ────────────────────────────────────────────
  const fullOpts = requirementsToOpts(genOpts, req, { regionSize: doc.regionSize, colorToWin: doc.colorToWin, cells: doc.cells.length });
  const onGenerate = (genMode) => {
    setGen({ running: true, label: "Searching…", progress: 0 });
    const budget = genOpts.search.timeMs;
    const t0 = Date.now();
    const timer = setInterval(() => setGen((g) => (g.running ? { ...g, progress: Math.min(0.98, (Date.now() - t0) / budget) } : g)), 200);
    run(
      "gen",
      "generate",
      { opts: fullOpts, baseMap: payload.mapData, locks: doc.locks, mode: genMode },
      { onProgress: (pr) => setGen((g) => ({ ...g, label: pr.best ? `Try ${pr.restart + 1} · best: ${pr.best.unique ? "unique" : `${pr.best.ideas} answers`}${pr.best.goals ? ", targets met" : ""}` : `Try ${pr.restart + 1}` })) }
    )
      .then((res) => {
        clearInterval(timer);
        setGen({ running: false, result: res });
        if (res.ok) {
          dispatch({ type: "set", doc: { ...doc, name: genMode === "improve" ? doc.name : `Gen ${String(res.seed).slice(-6)}`, cells: res.mapData.map(({ q, r, color }) => ({ q, r, color })), locks: genMode === "new" && genOpts.shape.method !== "keep" ? {} : doc.locks } });
          setOverlay("answer");
        }
      })
      .catch((err) => {
        clearInterval(timer);
        if (!isCancel(err)) setGen({ running: false, result: { ok: false, error: String(err.message || err) } });
      });
  };
  // ── step 1: outline ───────────────────────────────────────
  const onGenerateShape = () => {
    setShapeBusy(true);
    run("gen", "shape", { opts: { ...genOpts, shape: { ...genOpts.shape, method: genOpts.shape.method === "keep" ? "blob" : genOpts.shape.method }, regionSize: doc.regionSize, colorToWin: doc.colorToWin } })
      .then((res) => {
        dispatch({ type: "set", doc: { ...doc, name: `Map ${String(res.seed).slice(-5)}`, cells: res.cells, locks: {} } });
        setReq((r) => ({ ...r, base: "map" }));
        setOverlay("map");
        setTool("shape");
      })
      .catch((err) => !isCancel(err) && console.error(err))
      .finally(() => setShapeBusy(false));
  };
  const onLockBlue = () =>
    edit((d) => {
      const locks = { ...d.locks };
      for (const c of d.cells) if (c.color === d.colorToWin) locks[keyOf(c.q, c.r)] = c.color;
      return { ...d, locks };
    });
  const onUnlockAll = () => edit((d) => ({ ...d, locks: {} }));
  const onClearColors = () =>
    edit((d) => ({ ...d, cells: d.cells.map((c) => (keyOf(c.q, c.r) in d.locks ? c : { ...c, color: 1 - d.colorToWin })) }));

  // ── step 2: requirement search (parallel workers, stops when enough maps are found) ──
  const stopSearch = useCallback(() => {
    const S = searchRef.current;
    if (!S) return;
    for (let w = 0; w < S.workers; w++) cancel(`search${w}`);
    if (S.running) {
      S.running = false;
      S.endedAt = Date.now();
      setSearch({ ...S });
      setStrip((st) => (st?.kind === "found" ? { ...st, running: false } : st));
    }
  }, [cancel]);

  const onFind = () => {
    stopSearch();
    const useMap = req.base === "map";
    const workers = Math.max(1, req.workers);
    const size = { regionSize: doc.regionSize, colorToWin: doc.colorToWin, cells: useMap ? doc.cells.length : genOpts.cells };
    const opts = requirementsToOpts(genOpts, req, size);
    if (!useMap && opts.shape.method === "keep") opts.shape = { ...opts.shape, method: "blob" };
    const S = {
      id: Date.now(),
      running: true,
      startedAt: Date.now(),
      now: Date.now(),
      limitMs: req.minutes * 60000,
      want: req.want,
      workers,
      tried: 0,
      errors: 0,
      found: [],
      closest: null,
      missCounts: {},
      seen: new Set(),
      base: req.base,
      locks: useMap ? doc.locks : {},
      baseDoc: useMap ? doc : null,
      k: doc.regionSize,
      ctw: doc.colorToWin,
      W: Math.floor(Math.floor(size.cells / doc.regionSize) / 2) + 1,
    };
    searchRef.current = S;
    setSearch({ ...S });
    setStrip({ kind: "found", title: `Found maps (0/${S.want})`, items: [], running: true, progress: 0 });
    setStripSel(null);
    const common = {
      opts,
      req,
      baseMap: useMap ? payload.mapData : null,
      locks: useMap ? doc.locks : null,
      mode: useMap ? "recolor" : "new",
      seedBase: S.id.toString(36),
      workers,
      timeMs: S.limitMs,
      player: playerParams,
    };
    let alive = workers;
    const onEvent = (ev) => {
      if (searchRef.current !== S || !S.running) return;
      S.tried += ev.tried ?? 0;
      if (ev.error) S.errors++;
      if (ev.report) {
        if (!S.closest || ev.report.met > S.closest.met) S.closest = ev.report;
        for (const c of ev.report.checks) if (!c.ok) S.missCounts[c.key] = (S.missCounts[c.key] ?? 0) + 1;
      }
      if (ev.found) {
        const id = mapId(ev.found.mapData, S.k, S.ctw);
        if (!S.seen.has(id)) {
          S.seen.add(id);
          S.found.push(ev.found);
          // keep every find on disk (Batch tab → finds-lab-<date>) so nothing is lost
          labApi
            .saveFinds([
              {
                id,
                seed: `${S.base === "map" ? "your map" : "new map"} · ${ev.found.seed}`,
                mapData: ev.found.mapData,
                regionSize: S.k,
                colorToWin: S.ctw,
                answer: ev.found.answer,
                metrics: { ...ev.found.metrics, shattered: ev.found.shattered },
                checks: ev.found.checks,
                score: ev.found.bait,
              },
            ])
            .catch(() => {});
        }
      }
      S.now = Date.now();
      setSearch({ ...S });
      setStrip((st) => (st?.kind === "found" ? { ...st, items: S.found.slice(), title: `Found maps (${S.found.length}/${S.want})` } : st));
      if (S.found.length >= S.want) stopSearch();
    };
    const done = () => {
      if (--alive === 0 && searchRef.current === S) stopSearch();
    };
    for (let w = 0; w < workers; w++)
      run(`search${w}`, "searchLoop", { ...common, worker: w }, { onProgress: onEvent })
        .then(done)
        .catch((err) => {
          if (!isCancel(err)) console.error(err);
          done();
        });
  };
  useEffect(() => {
    if (!search?.running) return;
    const t = setInterval(() => setSearch((st) => (st?.running ? { ...st, now: Date.now() } : st)), 1000);
    return () => clearInterval(t);
  }, [search?.running]);

  const onBestSwaps = () => {
    setSwapsState({ running: true, progress: 0 });
    setStrip({ kind: "variations", title: "Swap fixes", items: [], running: true, progress: 0 });
    run("strip", "bestSwaps", { ...payload, locks: doc.locks, limit: 12 }, {
      onProgress: (p) => {
        setSwapsState({ running: true, progress: p });
        setStrip((st) => st && { ...st, progress: p });
      },
    })
      .then((res) => {
        setSwapsState({ running: false });
        setStrip((st) => st && { ...st, running: false, items: res.variations.map((v) => ({ mapData: v.mapData, quick: null, status: v.status, bait: v.bait, swap: v.swap, ideas: v.ideas })) });
      })
      .catch((err) => {
        setSwapsState({ running: false });
        if (!isCancel(err)) console.error(err);
      });
  };
  const onRandomColors = () => {
    run("misc", "randomColors", { ...payload, slack: genOpts.answer.slack, seed: Math.random().toString(36) }).then((md) =>
      dispatch({ type: "set", doc: { ...doc, cells: md.map(({ q, r, color }) => ({ q, r, color })), locks: {} } })
    );
  };

  // ── ratings / drafts / settings ───────────────────────────
  // Ratings are refit with the current reference player's numbers (saved metrics keep the
  // player-independent parts), so predictions follow every re-calibration.
  useEffect(() => {
    pm.request(ratings.map(({ id, mapData, regionSize, colorToWin }) => ({ id, mapData, regionSize, colorToWin })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratings, pm.key]);
  const ratingsLive = useMemo(() => ratings.map((r) => ({ ...r, metrics: mergeMetrics(pm, r.id, r.metrics) ?? r.metrics, live: pm.has(r.id) })), [ratings, pm]);
  const ratingsPending = ratingsLive.filter((r) => !r.live && r.regionSize <= 8).length;
  const model = useMemo(() => ({ ...fitRatings(ratingsLive), pending: ratingsPending }), [ratingsLive, ratingsPending]);
  const rating = ratings.find((r) => r.id === currentId);
  useEffect(() => {
    if (quickCurrent && quick?.ideas?.length) pm.request([{ id: currentId, ...payload }], { front: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, quickCurrent, pm.key]);
  const metricsNow = quick && quickCurrent ? mergeMetrics(pm, currentId, summarize(quick, deep)) : null;
  const predicted = metricsNow && !ratingsPending ? predictRating(model, metricsNow) : null;

  const refreshRatings = () => labApi.get("ratings").then(setRatings).catch(() => {});
  const saveRating = async (item, stars, metrics) => {
    setRatings((rs) => {
      const rest = rs.filter((r) => r.id !== item.id);
      return stars == null ? rest : [...rest, { ...item, rating: stars, metrics: metrics ?? item.metrics, ts: Date.now() }];
    });
    await labApi.rate(stars == null ? { id: item.id, rating: null } : { ...item, rating: stars, metrics });
    refreshRatings();
  };
  const onRate = async (stars) => {
    const item = { id: currentId, name: doc.name, mapData: payload.mapData, regionSize: doc.regionSize, colorToWin: doc.colorToWin, source: "editor" };
    if (stars == null) return saveRating(item, null);
    let metrics = deep ? summarize(quick, deep) : null;
    if (!metrics) metrics = (await run("rate", "full", { ...payload, options: { player: referencePlayer, players: PLAYER_SIM.players, seed: currentId } })).metrics;
    metrics = mergeMetrics(pm, currentId, metrics) ?? metrics;
    saveRating(item, stars, metrics);
  };

  const saveDraft = (name) => {
    const next = [{ doc: { ...doc, name }, ts: Date.now() }, ...drafts].slice(0, 200);
    setDrafts(next);
    dispatch({ type: "replace", doc: { ...doc, name } });
    labApi.put("drafts", next).catch(() => {});
  };
  const deleteDraft = (i) => {
    const next = drafts.filter((_, j) => j !== i);
    setDrafts(next);
    labApi.put("drafts", next).catch(() => {});
  };
  const [configSaved, setConfigSaved] = useState(false);
  const saveGenConfig = () => {
    const useMap = req.base === "map";
    const size = { regionSize: doc.regionSize, colorToWin: doc.colorToWin, cells: useMap ? doc.cells.length : genOpts.cells };
    labApi
      .put("gen-config", {
        ...requirementsToOpts(genOpts, req, size),
        requirements: req,
        baseMap: useMap ? payload.mapData : null,
        locks: useMap ? doc.locks : null,
      })
      .then(() => {
        setConfigSaved(true);
        setTimeout(() => setConfigSaved(false), 2000);
      })
      .catch(() => {});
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
        return;
      }
      if (mod) return;
      if (e.key === "Escape") {
        setDialog(null);
        setImpact(null);
        return;
      }
      if (mode !== "editor" || dialog) return;
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
      const n = Number(e.key);
      if (n >= 1 && n <= OVERLAYS.length) setOverlay(OVERLAYS[n - 1].id);
      if (e.key.toLowerCase() === "g" && !shapeBusy && !search?.running) onGenerateShape();
      if (e.key.toLowerCase() === "f" && !search?.running) onFind();
      if (e.key === "?") setDialog("help");
      if (e.key === "[") setIdeaIndex((i) => Math.max(0, i - 1));
      if (e.key === "]") setIdeaIndex((i) => Math.min((quick?.ideas?.length ?? 1) - 1, i + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // replay frame → districts (keys) + where the player is looking / what went wrong
  const replayFrame = overlay === "players" && replay != null && deep?.human?.trace && quick ? deep.human.trace.frames[Math.min(replay, deep.human.trace.frames.length - 1)] : null;
  const replayDistricts = useMemo(
    () => replayFrame && replayFrame.placed.map((j) => deep.human.trace.regions[j].map((ci) => quick.cells[ci]?.key).filter(Boolean)),
    [replayFrame, deep, quick]
  );
  const replayMarks = useMemo(() => {
    if (!replayFrame) return null;
    const keyOfCell = (ci) => quick.cells[ci]?.key;
    const problem = replayFrame.event === "dead" ? (replayFrame.cells ?? (replayFrame.cell != null ? [replayFrame.cell] : [])) : replayFrame.event === "fillFail" ? replayFrame.cells ?? [] : [];
    return { focus: replayFrame.focus != null ? keyOfCell(replayFrame.focus) : null, problem: problem.map(keyOfCell).filter(Boolean) };
  }, [replayFrame, quick]);

  const hint = boardHint({ tool, impact, quick, overlay, hoverKey, deep, doc });

  return (
    <div className={s.app}>
      <header className={s.topbar}>
        <div className={s.brand}>
          <svg className={s.brandHex} viewBox="-1.1 -1.1 2.2 2.2">
            <polygon points="0.87,-0.5 0.87,0.5 0,1 -0.87,0.5 -0.87,-0.5 0,-1" fill="#8c9bff" stroke="#4b63f0" strokeWidth="0.12" />
          </svg>
          Hex Lab
        </div>
        <div className={s.modeTabs}>
          {[
            ["editor", "Editor"],
            ["batch", "Batch & ratings"],
            ["calibrate", "Calibrate players"],
          ].map(([id, label]) => (
            <button key={id} className={cx(s.modeTab, mode === id && s.modeTabActive)} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
        </div>
        {mode === "editor" && (
          <>
            <input className={s.docName} value={doc.name} onChange={(e) => dispatch({ type: "replace", doc: { ...doc, name: e.target.value } })} />
            <button className={s.iconBtn} title="Undo (⌘Z)" disabled={!hist.past.length} onClick={() => dispatch({ type: "undo" })}>
              ↶
            </button>
            <button className={s.iconBtn} title="Redo (⇧⌘Z)" disabled={!hist.future.length} onClick={() => dispatch({ type: "redo" })}>
              ↷
            </button>
          </>
        )}
        <span className={s.spacer} />
        {mode === "editor" && (
          <>
            <button className={s.btn} onClick={() => setDialog("play")} disabled={!doc.cells.length}>
              ▶ Play-test
            </button>
            <button className={s.btn} onClick={() => setDialog("export")}>
              Export
            </button>
          </>
        )}
        <button className={s.iconBtn} title="Help (?)" onClick={() => setDialog("help")}>
          ?
        </button>
      </header>

      {mode === "editor" && (
        <div className={s.editor}>
          <aside className={s.left}>
            <div className={s.panelTabs}>
              {[
                ["generate", "Generate"],
                ["library", "Library"],
              ].map(([id, label]) => (
                <button key={id} className={cx(s.panelTab, leftTab === id && s.panelTabActive)} onClick={() => setLeftTab(id)}>
                  {label}
                </button>
              ))}
            </div>
            {leftTab === "generate" ? (
              <GeneratePanel
                doc={doc}
                onDocMeta={(meta) => dispatch({ type: "set", doc: { ...doc, ...meta } })}
                opts={genOpts}
                setOpts={setGenOpts}
                req={req}
                setReq={setReq}
                shapeBusy={shapeBusy}
                onGenerateShape={onGenerateShape}
                onLockBlue={onLockBlue}
                onUnlockAll={onUnlockAll}
                onClearColors={onClearColors}
                search={search}
                onFind={onFind}
                onStop={stopSearch}
                more={
                  <>
                    <div className={s.row} style={{ flexWrap: "wrap", gap: 6 }}>
                      <button className={cx(s.btn, s.btnSmall)} disabled={gen.running || !quick?.ideas?.length} onClick={() => onGenerate("improve")} title="Keep this map's answer; swap colors inside its districts to hit the requirements and stay unique">
                        {gen.running ? "Improving…" : "Improve current answer"}
                      </button>
                      <button className={cx(s.btn, s.btnSmall)} onClick={onRandomColors} title="Random colors with exactly W·m + spare votes blues">
                        Random colors
                      </button>
                      <button className={cx(s.btn, s.btnSmall)} onClick={saveGenConfig} title="Write map + requirements to lab-data/gen-config.json for npm run lab:batch">
                        {configSaved ? "Saved ✓" : "Save as batch config"}
                      </button>
                    </div>
                    {gen.result && !gen.running && (
                      <p className={s.hint} style={{ marginTop: 6 }}>
                        Improve: {gen.result.ok ? `${gen.result.unique ? "unique" : `${gen.result.ideas} answers`}, ${gen.result.goalsMet ? "targets met" : "targets missed"}` : gen.result.error}
                      </p>
                    )}
                    <p className={s.hint} style={{ marginTop: 6 }}>
                      Batch: <span className={s.mono}>npm run lab:batch -- --count 50</span> uses the saved map + requirements.
                    </p>
                  </>
                }
              />
            ) : (
              <LibraryPanel puzzles={puzzles} drafts={drafts} onLoad={loadDoc} onSaveDraft={saveDraft} onDeleteDraft={deleteDraft} docName={doc.name} />
            )}
          </aside>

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
              <div className={s.toolGroup}>
                {OVERLAYS.map((o, i) => (
                  <button key={o.id} className={cx(s.toolBtn, overlay === o.id && s.toolActive)} onClick={() => setOverlay(o.id)} title={`${o.label} overlay (${i + 1})`}>
                    {o.label}
                  </button>
                ))}
              </div>
              {overlay === "impact" && (
                <button className={cx(s.btn, s.btnSmall)} onClick={runFlipImpact} title="Flip each cell on its own (changes the blue count)">
                  Flip map
                </button>
              )}
              <button className={cx(s.btn, s.btnSmall)} onClick={onBestSwaps} disabled={swapsState.running || !quick?.ideas?.length} title="Try every blue↔red swap and show the best variations">
                Variations
              </button>
            </div>

            <div className={s.boardWrap}>
              <HexBoard
                cells={doc.cells}
                locks={doc.locks}
                quick={quick}
                deep={deep}
                overlay={overlay}
                ideaIndex={ideaIndex}
                tool={tool}
                impact={impact}
                highlight={highlight}
                replayDistricts={replayDistricts}
                replayMarks={replayMarks}
                hoverKey={hoverKey}
                onHover={setHoverKey}
                onCellDown={onCellDown}
                onCellEnter={onCellEnter}
                onGhostDown={onGhostDown}
              />
              {LEGEND[overlay] && (
                <div className={s.boardLegend}>
                  {LEGEND[overlay].map(([color, label]) => (
                    <span key={label}>
                      <span className={s.swatch} style={{ background: color, border: "1px solid #cfd6e2" }} />
                      {label}
                    </span>
                  ))}
                </div>
              )}
              {hint && <div className={s.boardHint}>{hint}</div>}
              {impact?.running && (
                <div style={{ position: "absolute", left: 20, right: 20, top: 4 }}>
                  <Progress value={impact.progress ?? 0} />
                </div>
              )}
            </div>

            {strip && (
              <div className={s.strip}>
                <div className={s.stripTitle}>
                  {strip.title}
                  <button
                    className={s.iconBtn}
                    title="Close"
                    onClick={() => {
                      if (strip.kind === "found") stopSearch();
                      setStrip(null);
                    }}
                    style={{ transform: "rotate(90deg)" }}
                  >
                    ✕
                  </button>
                </div>
                {strip.running && !strip.items.length && strip.kind !== "found" && (
                  <div style={{ alignSelf: "center", width: 220 }}>
                    <span className={s.hint}>Working…</span>
                    <Progress value={strip.progress} />
                  </div>
                )}
                {strip.kind === "found" && searchRef.current?.baseDoc && (
                  <button
                    className={cx(s.thumb, stripSel === "base" && s.thumbActive)}
                    style={{ width: 110 }}
                    onClick={() => {
                      setStripSel("base");
                      loadDoc(searchRef.current.baseDoc, { keepStrip: true });
                      setOverlay("map");
                    }}
                    title="Back to the step-1 map you searched from"
                  >
                    <MiniMap cells={searchRef.current.baseDoc.cells} className={s.thumbSvg} />
                    <div className={s.thumbMeta}>
                      <span className={cx(s.chip, s.chipMuted)}>↩ base map</span>
                    </div>
                  </button>
                )}
                {strip.items.map((it, i) => (
                  <button
                    key={i}
                    className={cx(s.thumb, strip.kind === "found" && stripSel === i && s.thumbActive)}
                    onClick={() => {
                      setStripSel(i);
                      loadDoc(
                        {
                          ...doc,
                          name: strip.kind === "variations" ? `${doc.name} ⇄` : strip.kind === "found" ? `Found ${i + 1}` : `Gen ${String(it.seed ?? i).slice(-6)}`,
                          cells: it.mapData.map(({ q, r, color }) => ({ q, r, color })),
                          locks: strip.kind === "found" ? searchRef.current?.locks ?? {} : doc.locks,
                        },
                        { keepStrip: strip.kind === "found" }
                      );
                    }}
                  >
                    <MiniMap cells={it.mapData} className={s.thumbSvg} />
                    <div className={s.thumbMeta}>
                      {strip.kind === "found" ? (
                        <>
                          <span className={cx(s.chip, s.chipOk)}>{it.metrics?.unique ? "unique" : `${it.metrics?.ideas} answers`}</span>
                          {it.checks?.find((c) => c.key === "shattered") && <span className={cx(s.chip, s.chipBait)}>{it.checks.find((c) => c.key === "shattered").label}</span>}
                          <span className={s.chip}>bait {it.bait != null ? Math.round(it.bait) : "—"}</span>
                          {it.metrics?.difficulty && <span className={s.chip}>{it.metrics.difficulty}</span>}
                        </>
                      ) : strip.kind === "candidates" ? (
                        <>
                          <span className={cx(s.chip, it.unique ? s.chipOk : s.chipBad)}>{it.unique ? "unique" : `${it.ideas}×`}</span>
                          <span className={s.chip}>bait {it.quick?.bait != null ? Math.round(it.quick.bait) : "—"}</span>
                          {it.goalsMet && <span className={cx(s.chip, s.chipOk)}>✓</span>}
                        </>
                      ) : (
                        <>
                          <span className={cx(s.chip, it.status === "unique" ? s.chipOk : s.chipBad)}>{it.status === "unique" ? "unique" : `${it.ideas}×`}</span>
                          <span className={s.chip}>bait {it.bait != null ? Math.round(it.bait) : "—"}</span>
                        </>
                      )}
                    </div>
                  </button>
                ))}
                {strip.running && strip.kind === "found" && <span className={s.hint} style={{ alignSelf: "center" }}>{strip.items.length ? "still searching…" : "searching — matches appear here"}</span>}
                {!strip.running && !strip.items.length && <span className={s.hint} style={{ alignSelf: "center" }}>Nothing found.</span>}
              </div>
            )}
          </main>

          <aside className={s.right}>
            <AnalysisPanel
              doc={doc}
              quick={quick}
              stale={!quickCurrent}
              deep={deep}
              deepState={deepState}
              autoDeep={autoDeep}
              setAutoDeep={setAutoDeep}
              onRunDeep={runDeep}
              ideaIndex={ideaIndex}
              setIdeaIndex={setIdeaIndex}
              setOverlay={setOverlay}
              setHighlight={setHighlight}
              rating={rating}
              onRate={onRate}
              predicted={predicted}
              predictedPending={quickCurrent && quick?.ideas?.length ? (!metricsNow ? "player" : ratingsPending ? "ratings" : null) : null}
              playerPreset={playerPreset}
              setPlayerPreset={setPlayerPreset}
              replay={replay}
              setReplay={setReplay}
              onBestSwaps={onBestSwaps}
              swapsState={swapsState}
            />
          </aside>
        </div>
      )}

      {mode === "batch" && (
        <BatchView
          ratings={ratings}
          model={model}
          pm={pm}
          onRateItem={saveRating}
          onOpen={(d) => {
            loadDoc(d);
            setMode("editor");
          }}
        />
      )}
      {mode === "calibrate" && (
        <CalibrateView
          puzzles={puzzles}
          ratings={ratings}
          run={run}
          cancel={cancel}
          settings={settings}
          onSaveSettings={(next) => {
            setSettings(next);
            setPlayerPreset("tuned");
            return labApi.put("settings", next);
          }}
        />
      )}

      {dialog === "export" && <ExportDialog doc={doc} suggested={deep?.human?.difficulty?.label} onClose={() => setDialog(null)} />}
      {dialog === "play" && <PlayDialog doc={doc} onClose={() => setDialog(null)} />}
      {dialog === "help" && <HelpDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function boardHint({ tool, impact, quick, overlay, hoverKey, deep, doc }) {
  if (hoverKey && quick?.cells) {
    const i = quick.cells.findIndex((c) => c.key === hoverKey);
    if (i >= 0) {
      const parts = [`(${hoverKey})`];
      const cl = quick.clumpOf[i];
      if (cl >= 0) parts.push(`clump of ${quick.clumpSizes[cl]}`);
      const idea = quick.ideas?.[0];
      if (idea) parts.push(`district ${idea.districtOf[i] + 1}${idea.winners[idea.districtOf[i]] ? " ★" : ""}`);
      if (deep?.traps) parts.push(`trap heat ${Math.round(deep.traps.heat[i] * 100)}%`);
      if (deep?.human?.heat) parts.push(`player heat ${Math.round(deep.human.heat[i] * 100)}%`);
      if (hoverKey in doc.locks) parts.push("🔒 locked");
      const r = impact?.results?.[hoverKey];
      if (r) parts.push(`swap → ${r.status}${r.bait != null ? ` (bait ${Math.round(r.bait)})` : ""}`);
      return parts.join(" · ");
    }
  }
  if (tool === "swap") return impact?.source ? "Green = still unique (number = bait score), amber = more answers, grey = no answer. Click a cell to swap; Esc to cancel." : "Pick a cell to preview swapping its color with every other cell.";
  if (tool === "shape") return "Click a cell to remove it · click a dashed slot to add one (cell count must be a multiple of k).";
  if (tool === "lock") return "Click to lock/unlock cells. Locked cells keep their color in Recolor and Improve.";
  if (tool === "paint") return overlay === "impact" ? null : "Click a cell to flip its color · drag to paint.";
  return null;
}
