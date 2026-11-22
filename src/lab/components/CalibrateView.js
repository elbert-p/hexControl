"use client";
import { useMemo, useState } from "react";
import s from "../lab.module.css";
import { Section, Slider, Toggle, DiffChip, Progress, Metric, cx, pct, fmt } from "./ui";
import { THINKER_PARAMS, THINKER_PRESETS, DEFAULT_THINKER, THINKER_BANDS } from "../engine/thinker";
import { spearman, LABEL_ORDER } from "../engine/tuner";
import { isCancel } from "../useLabWorkers";

const fmtParam = (p, v) => (v == null ? "—" : p.step >= 1 ? v : Number(v).toFixed(p.step < 0.1 ? 2 : 1));

export default function CalibrateView({ puzzles, ratings, run, cancel, settings, onSaveSettings }) {
  const saved = useMemo(() => ({ ...DEFAULT_THINKER, ...settings.thinker }), [settings.thinker]);
  const [params, setParams] = useState(saved);
  const [rows, setRows] = useState(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [useLibrary, setUseLibrary] = useState(true);
  const [useRatings, setUseRatings] = useState(true);
  const [players, setPlayers] = useState(24);
  const [savedFlag, setSavedFlag] = useState(false);
  const [tune, setTune] = useState(null); // { running, progress, result }
  const [trials, setTrials] = useState(60);
  const [ratingWeight, setRatingWeight] = useState(0.6);

  const items = useMemo(() => {
    const lib = useLibrary
      ? puzzles
          .filter((p) => Array.isArray(p.mapData) && p.regionSize <= 7)
          .map((p) => ({ id: `lib#${p.id}`, name: `#${p.id}`, label: p.difficulty, mapData: p.mapData, regionSize: p.regionSize, colorToWin: p.colorToWin ?? 1 }))
      : [];
    const rated = useRatings
      ? ratings.filter((r) => r.regionSize <= 7).map((r) => ({ id: r.id, name: r.name ?? r.id, rating: r.rating, mapData: r.mapData, regionSize: r.regionSize, colorToWin: r.colorToWin ?? 1 }))
      : [];
    return [...lib, ...rated];
  }, [puzzles, ratings, useLibrary, useRatings]);

  const start = () => {
    setRunning(true);
    setProgress(0);
    setRows([]);
    run("calibrate", "calibrate", { items, player: params, players }, {
      onProgress: (pr) => {
        setProgress(pr.p);
        setRows(pr.rows);
      },
    })
      .then((r) => {
        setRows(r);
        setRunning(false);
      })
      .catch((e) => {
        setRunning(false);
        if (!isCancel(e)) console.error(e);
      });
  };

  const startTune = () => {
    setTune({ running: true, progress: null, result: null });
    const w = ratings.length >= 3 ? { rating: ratingWeight, label: 1 - ratingWeight } : { rating: 0, label: 1 };
    run("tune", "tune", { items, base: params, options: { trials, sweeps: 2, players: 16, weights: w, seed: `tune:${Date.now()}` } }, {
      onProgress: (pr) => setTune((t) => ({ ...t, progress: pr })),
    })
      .then((result) => setTune({ running: false, result }))
      .catch((e) => {
        setTune((t) => ({ ...t, running: false }));
        if (!isCancel(e)) console.error(e);
      });
  };
  const applyTune = () => {
    const r = tune.result;
    setParams({ ...r.best.params, bands: r.bands, preset: "tuned" });
    setSavedFlag(false);
  };

  // ── agreement ────────────────────────────────────────────
  const byId = new Map((rows ?? []).map((r) => [r.id, r]));
  const joined = items.map((it) => ({ ...it, res: byId.get(it.id) })).filter((x) => x.res?.human && !x.res.human.empty);
  const libRows = joined.filter((x) => LABEL_ORDER.includes(x.label));
  const ratedRows = joined.filter((x) => x.rating != null);
  const effortOf = (x) => x.res.human.difficulty.index;
  const rhoLabel = libRows.length > 2 ? spearman(libRows.map((x) => LABEL_ORDER.indexOf(x.label)), libRows.map(effortOf)) : null;
  const rhoRating = ratedRows.length > 2 ? spearman(ratedRows.map((x) => x.rating), ratedRows.map(effortOf)) : null;
  const exact = libRows.filter((x) => x.res.human.difficulty.label === x.label).length;
  const within = libRows.filter((x) => Math.abs(LABEL_ORDER.indexOf(x.res.human.difficulty.label) - LABEL_ORDER.indexOf(x.label)) <= 1).length;
  const sorted = [...joined].sort((a, b) => effortOf(a) - effortOf(b));
  const maxIdx = Math.max(1, ...joined.map(effortOf));
  const bands = params.bands?.length ? params.bands : THINKER_BANDS;

  const groups = [...new Set(THINKER_PARAMS.map((p) => p.group))];
  const setP = (key) => (v) => {
    setSavedFlag(false);
    setParams((p) => ({ ...p, [key]: v, preset: "custom" }));
  };
  const changedFromSaved = THINKER_PARAMS.some((p) => params[p.key] !== saved[p.key]) || JSON.stringify(params.bands ?? null) !== JSON.stringify(saved.bands ?? null);

  const tp = tune?.progress;
  const tr = tune?.result;
  const maxSpread = Math.max(0.01, ...(tr?.importance ?? []).map((i) => i.spread));

  return (
    <div className={s.batch} style={{ gridTemplateColumns: "330px minmax(0,1fr) 340px" }}>
      <aside className={s.left}>
        <Section title="Smart player" help="A careful solver: counts votes, starts from the most constrained blue (usually on the edge), checks pockets before drawing, and only discovers some dead ends when it fills in the rest. Effort = districts drawn per solve.">
          <div className={s.row} style={{ flexWrap: "wrap", marginBottom: 8 }}>
            {Object.keys(THINKER_PRESETS).map((name) => (
              <button
                key={name}
                className={cx(s.btn, s.btnSmall)}
                onClick={() => {
                  setSavedFlag(false);
                  setParams({ ...DEFAULT_THINKER, ...THINKER_PRESETS[name], preset: name });
                }}
              >
                {name}
              </button>
            ))}
            <button className={cx(s.btn, s.btnSmall)} onClick={() => setParams(saved)} disabled={!settings.thinker} title="Reload the saved tuned player">
              saved
            </button>
          </div>
          <div className={s.row}>
            <button className={cx(s.btn, s.btnPrimary)} style={{ flex: 1 }} disabled={running || !items.length} onClick={start}>
              {running ? "Running…" : `Run on ${items.length} maps`}
            </button>
            <button
              className={s.btn}
              onClick={() => onSaveSettings({ ...settings, thinker: params }).then(() => setSavedFlag(true))}
              title="Saved to lab-data/settings.json. Every prediction (editor, Batch tab, batch script) uses this player; the Batch tab recomputes its numbers."
            >
              {savedFlag ? "Saved ✓" : changedFromSaved ? "Save as tuned •" : "Save as tuned"}
            </button>
          </div>
          {running && <Progress value={progress} />}
          <div style={{ marginTop: 8 }}>
            <Toggle label="Library puzzles (your difficulty labels)" checked={useLibrary} onChange={setUseLibrary} />
            <Toggle label={`Rated maps (${ratings.length} star ratings)`} checked={useRatings} onChange={setUseRatings} />
            <Slider label="Players per map" value={players} min={8} max={64} step={4} onChange={setPlayers} />
          </div>
        </Section>
        {groups.map((g) => (
          <Section key={g} title={g} collapsible>
            {THINKER_PARAMS.filter((p) => p.group === g).map((p) => {
              const imp = tr?.importance?.find((i) => i.key === p.key);
              return (
                <Slider
                  key={p.key}
                  label={
                    <>
                      {p.label}
                      {imp && imp.spread < 0.02 && <span className={cx(s.chip, s.chipMuted)} style={{ marginLeft: 4 }}>no effect</span>}
                    </>
                  }
                  help={p.help}
                  value={params[p.key]}
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  onChange={setP(p.key)}
                  format={(v) => fmtParam(p, v)}
                />
              );
            })}
          </Section>
        ))}
      </aside>

      <main className={s.gridScroll}>
        <div className={s.row} style={{ gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
          <div className={s.tile} style={{ minWidth: 150 }}>
            <div className={s.tileValue}>{rhoRating == null ? "—" : fmt(rhoRating, 2)}</div>
            <div className={s.tileLabel}>Agreement with your stars (Spearman ρ, effort vs ★)</div>
          </div>
          <div className={s.tile} style={{ minWidth: 150 }}>
            <div className={s.tileValue}>{rhoLabel == null ? "—" : fmt(rhoLabel, 2)}</div>
            <div className={s.tileLabel}>Agreement with library labels (ρ)</div>
          </div>
          <div className={s.tile} style={{ minWidth: 130 }}>
            <div className={s.tileValue}>{libRows.length ? `${exact}/${libRows.length}` : "—"}</div>
            <div className={s.tileLabel}>Same band · {libRows.length ? `${within} within one` : ""}</div>
          </div>
          <p className={s.hint} style={{ maxWidth: 380 }}>
            Bands (effort index): {bands.map((b) => `${b.label} < ${b.max == null || b.max === Infinity ? "∞" : b.max}`).join(", ")}. Good maps should come out hard because the player has no foothold and
            wrong groups survive — check that the 1★ maps sit low.
          </p>
        </div>
        {!rows ? (
          <div className={s.empty}>Run the smart player on your library puzzles and rated maps to see how its effort lines up with your labels and stars.</div>
        ) : (
          <table className={s.table}>
            <thead>
              <tr>
                <th>Map</th>
                <th>You</th>
                <th>Player</th>
                <th>Effort</th>
                <th>Solve</th>
                <th title="Groups the best entry point allows">Entry</th>
                <th title="Blues with ≤5 possible groups at the start">Footholds</th>
                <th title="Guessing needed along the answer (bits)">Guess</th>
                <th title="How many more groups a wrong guess survives">Survive</th>
                <th title="Failures found only when filling the rest">Late</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((x) => {
                const h = x.res.human;
                const pr = x.res.profile;
                const off = x.label ? LABEL_ORDER.indexOf(h.difficulty.label) - LABEL_ORDER.indexOf(x.label) : 0;
                return (
                  <tr key={x.id}>
                    <td style={{ fontWeight: 700, maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={x.name}>
                      {x.name}
                    </td>
                    <td>{x.rating != null ? <b>{"★".repeat(x.rating)}</b> : <DiffChip label={x.label} />}</td>
                    <td>
                      <DiffChip label={h.difficulty.label} />
                      {off !== 0 && x.label && <span className={s.hint}> {off > 0 ? `+${off}` : off}</span>}
                    </td>
                    <td>
                      <span className={s.inlineBar} style={{ width: `${(Math.max(0, effortOf(x)) / maxIdx) * 90}px` }} /> {fmt(effortOf(x))}
                    </td>
                    <td>{pct(h.solveRate)}</td>
                    <td>{pr?.entryChoices ?? "—"}</td>
                    <td>{pr?.footholds ?? "—"}</td>
                    <td>{pr ? fmt(pr.guessBits) : "—"}</td>
                    <td>{pr?.refuteDepth ?? "—"}</td>
                    <td>{pct(h.lateShare)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </main>

      <aside className={s.right}>
        <Section
          title="Auto-tune"
          help="Searches player settings that make the player's effort rank your maps the way you do: stars (rated maps) and difficulty labels (library). Random samples around the current settings, then one-setting-at-a-time sweeps. Every candidate sees the same player seeds."
        >
          <Slider label="Search size (random trials)" value={trials} min={10} max={200} step={10} onChange={setTrials} />
          <Slider
            label="Stars vs labels"
            value={ratingWeight}
            min={0}
            max={1}
            step={0.1}
            onChange={setRatingWeight}
            format={(v) => `${Math.round(v * 100)}% stars`}
            help="How much your star ratings count relative to the library's difficulty labels."
          />
          <div className={s.row}>
            {tune?.running ? (
              <button className={s.btn} style={{ flex: 1 }} onClick={() => cancel("tune")}>
                Stop
              </button>
            ) : (
              <button className={cx(s.btn, s.btnPrimary)} style={{ flex: 1 }} disabled={!items.length} onClick={startTune}>
                Auto-tune
              </button>
            )}
          </div>
          {tune?.running && tp && (
            <div style={{ marginTop: 8 }}>
              <Progress value={tp.done / tp.total} />
              <p className={s.hint}>
                {tp.phase} · {tp.done}/{tp.total} · best {fmt(tp.best?.score, 3)} (★ ρ {fmt(tp.best?.rhoRating, 2)}, labels ρ {fmt(tp.best?.rhoLabel, 2)})
              </p>
            </div>
          )}
          {tune?.running && !tp && <p className={s.hint}>Preparing maps…</p>}
          {ratings.length < 8 && <p className={s.hint}>With {ratings.length} star ratings the fit leans on the library labels; rate more maps for a sharper fit.</p>}
        </Section>
        {tr && (
          <>
            <Section title="Result">
              <Metric label="Score (weighted ρ)" value={`${fmt(tr.base.score, 2)} → ${fmt(tr.best.score, 2)}`} tone={tr.best.score > tr.base.score + 0.02 ? "good" : undefined} />
              <Metric label="★ agreement" value={`${fmt(tr.base.rhoRating, 2)} → ${fmt(tr.best.rhoRating, 2)}`} />
              <Metric label="Label agreement" value={`${fmt(tr.base.rhoLabel, 2)} → ${fmt(tr.best.rhoLabel, 2)}`} />
              <Metric label="Maps · evaluations" value={`${tr.maps} · ${tr.evals}`} />
              <p className={s.hint}>Bands refit to the labels: {tr.bands.map((b) => `${b.label} < ${b.max == null || b.max === Infinity ? "∞" : b.max}`).join(", ")}</p>
              <div className={s.row} style={{ marginTop: 6 }}>
                <button className={cx(s.btn, s.btnPrimary)} style={{ flex: 1 }} onClick={applyTune}>
                  Apply to sliders
                </button>
              </div>
              <p className={s.hint}>Then Run to check the table, and Save as tuned.</p>
            </Section>
            <Section title="Which settings matter" help="How much the score moves across each setting's range with everything else at the best values. Short bars: that setting doesn't change how the player ranks your maps (a candidate to ignore).">
              {tr.importance.map((i) => {
                const p = THINKER_PARAMS.find((x) => x.key === i.key);
                return (
                  <div key={i.key} className={s.metric} title={i.values.map((v) => `${fmtParam(p, v.value)}: ${v.score.toFixed(2)}`).join("  ")}>
                    <span className={s.metricLabel}>{i.label}</span>
                    <span className={s.metricValue}>
                      {fmtParam(p, tr.base.params[i.key])} → <b>{fmtParam(p, tr.best.params[i.key])}</b>
                    </span>
                    <div className={s.bar}>
                      <div className={s.barFill} style={{ width: `${(i.spread / maxSpread) * 100}%`, background: i.spread < 0.02 ? "var(--muted, #94a3b8)" : undefined }} />
                    </div>
                  </div>
                );
              })}
            </Section>
          </>
        )}
      </aside>
    </div>
  );
}
