"use client";
import { useEffect, useMemo, useState } from "react";
import s from "../lab.module.css";
import { MiniMap } from "./HexBoard";
import { Stars, DiffChip, Section, Metric, Toggle, Slider, cx, pct, fmt } from "./ui";
import { labApi } from "../api";
import { predictRating } from "../engine/ratings";
import { makeDoc } from "../store";
import { mergeMetrics } from "../usePlayerMetrics";

const SORTS = [
  ["score", "Generator score"],
  ["predicted", "Predicted ★"],
  ["bait", "Bait score"],
  ["effort", "Player effort"],
  ["unrated", "Unrated first"],
  ["rating", "Your rating"],
];
const DIFFS = ["any", "easy", "intermediate", "medium", "hard", "extreme"];

function answerMaps(item) {
  if (!item.answer) return {};
  const districtOf = new Map();
  item.answer.forEach((keys, d) => keys.forEach((k) => districtOf.set(k, d)));
  const color = new Map(item.mapData.map((c) => [`${c.q},${c.r}`, c.color]));
  const m = Math.floor(item.regionSize / 2) + 1;
  const winners = item.answer.map((keys) => keys.filter((k) => color.get(k) === item.colorToWin).length >= m);
  return { districtOf, winners };
}

export default function BatchView({ ratings, model, pm, onRateItem, onOpen }) {
  const [list, setList] = useState([]);
  const [active, setActive] = useState(null);
  const [data, setData] = useState(null);
  const [selId, setSelId] = useState(null); // follows the map, not its position, while the list re-sorts
  const [sort, setSort] = useState("predicted");
  const [uniqueOnly, setUniqueOnly] = useState(true);
  const [minBait, setMinBait] = useState(0);
  const [diff, setDiff] = useState("any");
  const [showAnswer, setShowAnswer] = useState(false);
  const [error, setError] = useState(null);

  const refresh = () =>
    labApi
      .batches()
      .then((l) => {
        setList(l);
        setError(null);
        if (!active && l.length) setActive(l[0].name);
      })
      .catch((e) => setError(String(e.message || e)));
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    const load = () =>
      labApi.batch(active).then((d) => {
        if (stop) return;
        setData(d);
        if (!d.done) setTimeout(load, 4000);
      });
    load().catch(() => {});
    return () => {
      stop = true;
    };
  }, [active]);

  // stored metrics came from whatever player ran the batch; the current tuned player's numbers
  // are computed in the background and replace them (same numbers the editor uses)
  useEffect(() => {
    if (!data?.items) return;
    pm.request(data.items.filter((it) => it.metrics?.unique !== 0 && it.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, pm.key]);
  const ratingById = useMemo(() => new Map(ratings.map((r) => [r.id, r])), [ratings]);
  const items = useMemo(() => {
    if (!data?.items) return [];
    let arr = data.items.map((it) => {
      const live = mergeMetrics(pm, it.id, it.metrics);
      const metrics = live ?? it.metrics;
      return { ...it, metrics, live: !!live, predicted: live && !model.pending ? predictRating(model, metrics) : null, myRating: ratingById.get(it.id)?.rating ?? null };
    });
    if (uniqueOnly) arr = arr.filter((it) => it.metrics?.unique);
    if (minBait) arr = arr.filter((it) => (it.metrics?.bait ?? 0) >= minBait);
    if (diff !== "any") arr = arr.filter((it) => it.metrics?.difficulty === diff);
    const key = {
      score: (it) => it.score ?? 0,
      predicted: (it) => it.predicted ?? it.score ?? 0,
      bait: (it) => it.metrics?.bait ?? 0,
      effort: (it) => it.metrics?.humanEffort ?? 0,
      unrated: (it) => (it.myRating == null ? 1000 : 0) + (it.predicted ?? 0),
      rating: (it) => it.myRating ?? -1,
    }[sort];
    return arr.sort((a, b) => key(b) - key(a));
  }, [data, model, pm, ratingById, uniqueOnly, minBait, diff, sort]);

  const found = items.findIndex((it) => it.id === selId);
  const sel = found >= 0 ? found : 0;
  const cur = items[Math.min(sel, items.length - 1)];
  const setSel = (f) => {
    const i = typeof f === "function" ? f(sel) : f;
    setSelId(items[Math.max(0, Math.min(items.length - 1, i))]?.id ?? null);
  };
  const waiting = items.filter((it) => !it.live).length;
  const rate = (it, n) =>
    onRateItem(
      { id: it.id, name: `${active} #${it.index}`, mapData: it.mapData, regionSize: it.regionSize, colorToWin: it.colorToWin, source: `batch:${active}`, metrics: it.metrics },
      n,
      it.metrics
    );

  useEffect(() => {
    const onKey = (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName) || e.metaKey || e.ctrlKey) return;
      if (!items.length) return;
      const cols = Math.max(1, Math.floor((document.getElementById("batch-grid")?.clientWidth ?? 800) / 200));
      if (e.key === "ArrowRight") setSel((i) => Math.min(items.length - 1, i + 1));
      else if (e.key === "ArrowLeft") setSel((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowDown") setSel((i) => Math.min(items.length - 1, i + cols));
      else if (e.key === "ArrowUp") setSel((i) => Math.max(0, i - cols));
      else if (/^[1-5]$/.test(e.key) && cur) {
        rate(cur, Number(e.key));
        if (sort !== "unrated") setSel(sel + 1);
      } else if (e.key === "0" && cur) rate(cur, null);
      else if (e.key.toLowerCase() === "a") setShowAnswer((v) => !v);
      else if (e.key === "Enter" && cur) openCur();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const openCur = () =>
    cur &&
    onOpen(
      makeDoc({ name: `${active} #${cur.index}`, regionSize: cur.regionSize, colorToWin: cur.colorToWin, cells: cur.mapData })
    );

  const ratedCount = ratings.length;
  const topFeatures = model?.ready ? [...model.features].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 8) : [];
  const maxW = Math.max(0.01, ...topFeatures.map((f) => Math.abs(f.weight)));

  return (
    <div className={s.batch}>
      <aside className={s.left}>
        <Section title="Batches" right={<button className={cx(s.btn, s.btnSmall)} onClick={refresh}>↻</button>}>
          {error && <p className={s.hint}>Couldn&apos;t load batches: {error}</p>}
          {!list.length && !error && (
            <p className={s.hint}>
              No batches yet. Save a config from Generate → <i>Save as batch config</i>, then run:
              <br />
              <span className={s.mono}>npm run lab:batch -- --count 200</span>
            </p>
          )}
          <div className={s.list}>
            {list.map((b) => (
              <button
                key={b.name}
                className={cx(s.listItem, active === b.name && s.listItemActive)}
                onClick={() => {
                  setActive(b.name);
                  setSel(0);
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{b.name}</div>
                  <div className={s.hint}>
                    {b.count}
                    {b.target ? `/${b.target}` : ""} maps {b.done ? "" : "· running"}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </Section>
        <Section title="Your taste model" help="Ridge regression from map metrics to your star ratings. Weights are per standard deviation; leave-one-out R² shows how well it predicts maps it hasn't seen.">
          {!model?.ready ? (
            <p className={s.hint}>{model?.message ?? "Rate maps to train it."}</p>
          ) : (
            <>
              <Metric label="Ratings" value={model.n} />
              {model.pending > 0 && <p className={s.hint}>Refitting with the tuned player… {model.pending} rating{model.pending === 1 ? "" : "s"} left.</p>}
              <Metric label="Leave-one-out R²" value={fmt(model.looR2, 2)} tone={model.looR2 > 0.3 ? "good" : model.looR2 < 0 ? "bad" : undefined} />
              <p className={s.hint}>
                {model.mode === "selected"
                  ? `Uses the ${model.features.length} metric${model.features.length === 1 ? "" : "s"} that best predict ratings it hasn't seen (more ratings → more metrics).`
                  : "Uses every metric (ridge)."}
              </p>
              <div style={{ marginTop: 8 }}>
                {topFeatures.map((f) => (
                  <div key={f.key} className={s.metric} title={`corr ${fmt(f.corr, 2)}`}>
                    <span className={s.metricLabel}>{f.label}</span>
                    <span className={s.metricValue} style={{ color: f.weight >= 0 ? "var(--ok)" : "var(--bad)" }}>
                      {f.weight >= 0 ? "+" : ""}
                      {fmt(f.weight, 2)}
                    </span>
                    <div className={s.bar}>
                      <div className={s.barFill} style={{ width: `${(Math.abs(f.weight) / maxW) * 100}%`, background: f.weight >= 0 ? "var(--ok)" : "var(--bad)" }} />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <p className={s.hint} style={{ marginTop: 6 }}>
            {ratedCount} rating{ratedCount === 1 ? "" : "s"} in lab-data/ratings.json. The batch script uses this model with <span className={s.mono}>--sort predicted</span>.
          </p>
        </Section>
        <Section title="Keys">
          <p className={s.hint}>
            ←↑→↓ select · 1–5 rate · 0 clear · A answer · Enter open in editor
          </p>
        </Section>
      </aside>

      <main className={s.center} style={{ gridTemplateRows: "auto 1fr" }}>
        <div className={s.filterBar}>
          <label className={s.row}>
            Sort
            <select className={s.select} style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className={s.row}>
            Difficulty
            <select className={s.select} style={{ width: "auto" }} value={diff} onChange={(e) => setDiff(e.target.value)}>
              {DIFFS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <div style={{ width: 160 }}>
            <Slider label="Min bait" value={minBait} min={0} max={100} step={5} onChange={setMinBait} />
          </div>
          <Toggle label="Unique only" checked={uniqueOnly} onChange={setUniqueOnly} />
          <Toggle label="Show answers" checked={showAnswer} onChange={setShowAnswer} />
          <span className={s.spacer} />
          {waiting > 0 && <span className={s.hint}>updating player numbers: {waiting} left · </span>}
          <span className={s.hint}>
            {items.length} shown{data?.items ? ` of ${data.items.length}` : ""}
          </span>
        </div>
        <div className={s.gridScroll} id="batch-grid">
          {!items.length ? (
            <div className={s.empty}>{data ? "No maps match these filters." : "Pick a batch on the left."}</div>
          ) : (
            <div className={s.cards}>
              {items.map((it, i) => {
                const am = showAnswer ? answerMaps(it) : {};
                return (
                  <div key={it.id + i} className={cx(s.card, i === sel && s.cardActive)} onClick={() => setSel(i)} onDoubleClick={openCur}>
                    <MiniMap cells={it.mapData} districtOf={am.districtOf} winners={am.winners} className={s.cardSvg} height={120} />
                    <div className={s.cardRow}>
                      <Stars small value={it.myRating} onChange={(n) => rate(it, n)} />
                      <span className={s.spacer} />
                      <span className={s.hint} title={it.live ? "predicted rating (tuned player)" : "computing with the tuned player…"}>
                        {it.predicted != null ? `${it.predicted.toFixed(1)}★` : it.live ? "" : "…"}
                      </span>
                    </div>
                    <div className={s.cardRow}>
                      <span className={s.chip}>bait {it.metrics?.bait != null ? Math.round(it.metrics.bait) : "—"}</span>
                      <DiffChip label={it.metrics?.difficulty} />
                      <span className={cx(s.chip, it.metrics?.freeDistricts ? s.chipBad : s.chipMuted)}>
                        ✂ {it.metrics?.splitClumps}/{it.metrics?.multiClumps}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <aside className={s.right}>
        {cur ? (
          <>
            <div className={s.section}>
              <MiniMap cells={cur.mapData} {...answerMaps(cur)} className={s.board} height={280} />
              <div className={s.row} style={{ marginTop: 8 }}>
                <Stars value={cur.myRating} onChange={(n) => rate(cur, n)} />
                <span className={s.spacer} />
                <button className={cx(s.btn, s.btnPrimary)} onClick={openCur}>
                  Open in editor
                </button>
              </div>
            </div>
            <Section title="Metrics">
              <Metric label="Answer" value={cur.metrics?.unique ? "unique" : `${cur.metrics?.ideas} ideas`} tone={cur.metrics?.unique ? "good" : "bad"} />
              <Metric label="Bait score" value={fmt(cur.metrics?.bait, 0)} />
              <Metric label="Split clumps" value={`${cur.metrics?.splitClumps} / ${cur.metrics?.multiClumps}`} />
              <Metric label="Hidden splits" value={cur.metrics?.hiddenSplits} />
              <Metric label="Free districts" value={cur.metrics?.freeDistricts} tone={cur.metrics?.freeDistricts ? "bad" : "good"} />
              <Metric label="Bridged" value={pct(cur.metrics?.bridgedRatio)} />
              <Metric label="Interlock" value={cur.metrics?.interlock} />
              <Metric label="Deep traps" value={cur.metrics?.deepTraps ?? "—"} />
              <Metric label="Choices at best entry" value={cur.metrics?.entryChoices ?? "—"} />
              <Metric label="Footholds" value={cur.metrics?.footholds ?? "—"} />
              <Metric label="Guessing needed" value={cur.metrics?.guessBits != null ? `${fmt(cur.metrics.guessBits)} bits` : "—"} />
              <Metric label="Wrong groups survive" value={cur.metrics?.refuteDepth ?? "—"} />
              <Metric label="Players solve" value={pct(cur.metrics?.humanSolveRate)} />
              <Metric label="Effort" value={<span><DiffChip label={cur.metrics?.difficulty} /> {fmt(cur.metrics?.humanEffort)}</span>} />
              {cur.predicted != null && <Metric label="Predicted" value={`${cur.predicted.toFixed(1)}★`} />}
              <Metric label="Repeat rate" value={pct(cur.metrics?.humanRepeat)} />
              <Metric label="Cells / k / slack" value={`${cur.metrics?.N} / ${cur.metrics?.k} / ${cur.metrics?.slack}`} />
              {cur.seed && <p className={s.hint} style={{ marginTop: 6 }}>seed {cur.seed}</p>}
            </Section>
          </>
        ) : (
          <div className={s.empty}>Select a map</div>
        )}
      </aside>
    </div>
  );
}
