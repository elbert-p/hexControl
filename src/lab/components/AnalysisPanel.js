"use client";
import { useEffect, useMemo, useState } from "react";
import s from "../lab.module.css";
import { Section, Metric, Stars, DiffChip, Progress, Toggle, Seg, cx, pct, fmt } from "./ui";
import { THINKER_PRESETS } from "../engine/thinker";

const HELP = {
  bait: "0–100. How strongly the answer forces players to break clumps up and bridge between them (split share, number of split clumps, bridged districts, hidden splits, web loops, shatter).",
  split: "Multi-cell clumps whose blues end up in 2+ districts. These look like one district but aren't — the bait.",
  shattered: "Split into as many districts as possible (min(size, wins needed)).",
  hidden: "Split even though the clump is small enough to fit one district — counting alone can't tell you, only geometry can. The sneakiest bait.",
  forced: "Bigger than one district can use (size > m + slack): counting proves it must be split.",
  free: "Winning districts made from a single clump (no bridge). These are the 'easy first moves' — 0 means none exist.",
  bridged: "Winning districts that join blues from 2+ separate clumps through red cells.",
  interlock: "Loops in the clump↔district web. ≥1 means clumps and districts depend on each other in a cycle, so you can't solve one clump at a time.",
  span: "Average distance between the farthest blues inside a winning district (long reach = counter-intuitive).",
  elong: "Average end-to-end length of winning districts (k-1 = a straight line).",
  slack: "Spare blue votes beyond W·m. 0 = every blue sits in a winning district at a bare majority and losing districts are all red.",
  ideas: "Distinct groupings of blue cells that win. Red-filler variations of the same grouping count as one.",
  raw: "Full partitions that win (includes red-filler variations).",
  traps: "Natural single-clump winning districts that are NOT in the answer. Depth = most wins you can still get after committing to one. Deep = you only find out at the last district.",
  near: "log10(partitions winning one district short ÷ winning partitions). Higher = many tempting near-solutions.",
  effort: "Smart mock player: districts drawn per successful solve (log2 relative to wins needed). Bands map to your game's difficulty names (Calibrate → Auto-tune refits them).",
  entry: "How many groups the best place to start allows (the blue with the fewest options, seeing pockets and counting votes). 1–4 = an obvious way in; 10+ = no foothold, you have to guess.",
  footholds: "Blues with 5 or fewer possible groups at the start — obvious places to begin. Linear maps have several; puzzle #8 has exactly one (and it doesn't look constrained); the 4–5★ maps have none.",
  typical: "Median number of groups a blue could join at the start. Higher = the board looks wide open.",
  guess: "Σ log2(options) over the steps of the answer, always starting from the most constrained blue. 0 = every step forced (linear).",
  survive: "How many more groups a wrong first guess survives before it visibly fails. 1 = caught right away; 3+ = you find out much later.",
  hidden: "Share of wrong guesses that only fail once you work on another blue or fill in the reds — not visible from a glance at the board.",
  late: "Share of the players' failures discovered only when filling in the rest of the map.",
  repeat: "Share of a player's failed attempts that repeated an earlier failed attempt exactly (looping on the bait).",
  catch: "Share of failed attempts where players kept this clump whole.",
};

const STATUS = {
  unique: ["Unique answer", s.bannerOk, "✓"],
  multi: ["Multiple answers", s.bannerWarn, "⚠"],
  none: ["No answer", s.bannerBad, "✕"],
  timeout: ["Solver timed out", s.bannerWarn, "…"],
  size: ["Cell count isn't a multiple of k", s.bannerBad, "✕"],
  blue: ["Not enough votes to win", s.bannerBad, "✕"],
  empty: ["Empty map", s.bannerIdle, "·"],
};

// One line per replay frame (the ringed blue = where the player is working, red = the problem).
function narrate(f) {
  switch (f.event) {
    case "place":
      return [`Works on the ringed blue: ${f.options} possible groups. Tries the ${f.rank ? ordinal(f.rank + 1) + " " : ""}most natural one.`];
    case "forced":
      return ["Only one group fits the ringed blue, so it's drawn."];
    case "reshape":
      return ["Same blue group, new red padding."];
    case "undo":
      return ["Takes that district back."];
    case "backjump":
      return [`Works out that district #${f.to + 1} caused it and backs up to it.`, "good"];
    case "dead":
      if (f.why === "blue") return ["Sees a blue (red) that can no longer get enough partners.", "bad"];
      if (f.why === "pocket") return ["Every way to group the ringed blue strands an area or wastes votes.", "bad"];
      if (f.why === "fill") return ["The leftover (red) can't be divided into districts.", "bad"];
      return ["Stuck: nothing left to draw.", "bad"];
    case "fillFail":
      return ["All wins drawn — fills in the rest…"];
    case "repad":
      return f.ok ? ["Reshuffles the red padding of the same groups — it works.", "good"] : ["Tries reshuffling the red padding — no luck."];
    case "restart":
      return ["Clears the board and starts somewhere else.", "bad"];
    case "solved":
      return ["Solved!", "good"];
    case "giveUp":
      return ["Gives up.", "bad"];
    default:
      return [f.event];
  }
}
const ordinal = (n) => (n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);

export default function AnalysisPanel({
  doc,
  quick,
  stale,
  deep,
  deepState,
  autoDeep,
  setAutoDeep,
  onRunDeep,
  ideaIndex,
  setIdeaIndex,
  setOverlay,
  setHighlight,
  rating,
  onRate,
  predicted,
  predictedPending,
  playerPreset,
  setPlayerPreset,
  replay,
  setReplay,
  onBestSwaps,
  swapsState,
}) {
  if (!quick) return <div className={cx(s.banner, s.bannerIdle)}>Analyzing…</div>;
  const st = quick.structure;
  const c = st?.counts;
  const info = quick.info;
  // A map still being set up in step 1 (too few blue votes) isn't an error in this workflow.
  const settingUp = quick.status === "blue";
  const [label, cls, icon] = settingUp
    ? [
        quick.info.B === 0
          ? "Blank map — step 2 colors it in"
          : `${quick.info.B}/${quick.info.W * quick.info.m} blue votes — step 2 fills in the rest`,
        s.bannerIdle,
        "⬡",
      ]
    : STATUS[quick.status] ?? ["…", s.bannerIdle, "·"];
  const human = deep?.human && !deep.human.empty ? deep.human : null;
  const traps = deep?.traps;

  return (
    <div style={{ opacity: stale ? 0.55 : 1, transition: "opacity .15s" }}>
      <div className={cx(s.banner, cls)}>
        <span>{icon}</span>
        <span>{label}</span>
        <span className={s.spacer} />
        <span className={s.bannerSub}>
          {quick.status === "multi" && `${quick.solve.ideas}${quick.solve.complete ? "" : "+"} ideas · `}
          {quick.solve ? `${quick.solve.ms}ms` : ""}
        </span>
      </div>

      <div className={s.tiles}>
        <Tile value={quick.bait != null ? Math.round(quick.bait) : "—"} label="Bait score" help={HELP.bait} />
        <Tile value={human ? <DiffChip label={human.difficulty.label} /> : deepState.running ? "…" : "—"} label={human ? `effort ${fmt(human.difficulty.index)}` : "Difficulty"} help={HELP.effort} />
        <Tile
          value={predicted != null ? `${predicted.toFixed(1)}★` : predictedPending ? "…" : "—"}
          label={predictedPending === "ratings" ? "Predicted (refitting)" : "Predicted"}
          help="Your taste model's prediction (needs ≥6 ratings). Uses the tuned player's numbers, the same ones the Batch tab uses."
        />
      </div>

      <div className={s.section}>
        <div className={s.row}>
          <span style={{ fontWeight: 600 }}>Your rating</span>
          <span className={s.spacer} />
          <Stars value={rating?.rating ?? null} onChange={(n) => onRate(n)} />
        </div>
        {rating && <p className={s.hint}>Saved {new Date(rating.ts).toLocaleString()} — ratings train the taste model.</p>}
      </div>

      {quick.status === "multi" && (
        <Section title="Answers" help={HELP.ideas}>
          <div className={s.chips} style={{ marginBottom: 6 }}>
            {quick.ideas.map((idea, i) => (
              <button
                key={i}
                className={cx(s.chip, s.chipButton, i === ideaIndex && s.chipBait)}
                onClick={() => {
                  setIdeaIndex(i);
                  setOverlay("answer");
                }}
              >
                Idea {i + 1}
              </button>
            ))}
          </div>
          <p className={s.hint}>Hatched cells change district between ideas. Use Swap tool or “Find fixes” to make it unique.</p>
          <button className={cx(s.btn, s.btnSmall)} style={{ marginTop: 6 }} onClick={onBestSwaps} disabled={swapsState.running}>
            {swapsState.running ? "Searching swaps…" : "Find fixes (try every swap)"}
          </button>
          {swapsState.running && <Progress value={swapsState.progress} />}
        </Section>
      )}

      {c && (
        <Section title="Bait & bridges" help="The structure of the answer's first idea.">
          <ClumpChips quick={quick} human={human} traps={traps} setHighlight={setHighlight} setOverlay={setOverlay} />
          <div style={{ marginTop: 8 }}>
            <Metric label="Split clumps" value={`${c.splitClumps} / ${c.multiClumps}`} bar={c.multiClumps ? c.splitClumps / c.multiClumps : 0} help={HELP.split} tone={c.multiClumps && c.splitClumps === c.multiClumps ? "good" : undefined} />
            <Metric label="Shattered" value={`${c.shatteredClumps} / ${c.multiClumps}`} help={HELP.shattered} />
            <Metric label="Hidden splits" value={c.hiddenSplits} help={HELP.hidden} tone={c.hiddenSplits ? "good" : undefined} />
            <Metric label="Forced splits" value={c.forcedSplits} help={HELP.forced} />
            <Metric label="Free districts" value={c.freeDistricts} help={HELP.free} tone={c.freeDistricts ? "bad" : "good"} />
            <Metric label="Bridged districts" value={`${c.bridgedDistricts} / ${c.winners}`} bar={c.winners ? c.bridgedDistricts / c.winners : 0} help={HELP.bridged} />
            <Metric label="Web interlock" value={c.interlock} help={HELP.interlock} tone={c.interlock ? "good" : undefined} />
            <Metric label="Bridge span" value={fmt(c.bridgeSpan)} help={HELP.span} />
            <Metric label="Winner length" value={`${fmt(c.winnerDiameter)} / ${info.k - 1}`} help={HELP.elong} />
          </div>
          <BaitWeb quick={quick} colorToWin={doc.colorToWin} setHighlight={setHighlight} />
        </Section>
      )}

      <Section
        title="Difficulty"
        right={
          <button className={cx(s.btn, s.btnSmall)} disabled={deepState.running || !quick.ideas?.length} onClick={onRunDeep}>
            {deepState.running ? "Running…" : "Run"}
          </button>
        }
      >
        <Toggle label="Auto-run after edits" checked={autoDeep} onChange={setAutoDeep} help="Traps, near-misses and mock players re-run whenever the map changes (k ≤ 7)." />
        <Seg
          label="Mock player"
          options={[{ value: "tuned", label: "tuned" }, ...Object.keys(THINKER_PRESETS).map((p) => ({ value: p, label: p }))]}
          value={playerPreset}
          onChange={setPlayerPreset}
          help="'tuned' = the player saved from the Calibrate tab (predictions always use it). The others are for comparison."
        />
        {deepState.running && (
          <div style={{ marginBottom: 8 }}>
            <span className={s.hint}>{deepState.phase}…</span>
            <Progress value={deepState.p} />
          </div>
        )}
        {human && (
          <>
            <Metric label="Players who solve" value={`${pct(human.solveRate)} of ${human.players}`} bar={human.solveRate} />
            <Metric label="Effort" value={<DiffChip label={human.difficulty.label} />} help={HELP.effort} />
            <Metric label="Districts drawn (median / p90)" value={`${human.moves.median} / ${human.moves.p90}`} />
            <Metric label="First-try solves" value={pct(human.firstTry)} />
            <Metric label="Repeat rate" value={pct(human.repeatRate)} help={HELP.repeat} />
            {human.lateShare != null && <Metric label="Failures found at the fill" value={pct(human.lateShare)} help={HELP.late} />}
          </>
        )}
        {deep?.profile && (
          <>
            <Metric label="Choices at the best entry" value={deep.profile.entryChoices} help={HELP.entry} tone={deep.profile.entryChoices >= 8 ? "good" : deep.profile.entryChoices <= 3 ? "bad" : undefined} />
            <Metric label="Footholds" value={deep.profile.footholds} help={HELP.footholds} tone={deep.profile.footholds === 0 ? "good" : deep.profile.footholds >= 3 ? "bad" : undefined} />
            <Metric label="Choices for a typical blue" value={deep.profile.typicalChoices} help={HELP.typical} />
            <Metric label="Guessing needed" value={`${fmt(deep.profile.guessBits)} bits · ${deep.profile.guesses} guess${deep.profile.guesses === 1 ? "" : "es"}`} help={HELP.guess} />
            <Metric label="Wrong groups survive" value={`${deep.profile.refuteDepth} group${deep.profile.refuteDepth === 1 ? "" : "s"}`} help={HELP.survive} />
            <Metric label="Dead ends hidden" value={pct(deep.profile.hiddenShare)} help={HELP.hidden} />
          </>
        )}
        {traps && (
          <>
            <Metric label="Tempting districts" value={traps.counts.tempting} help={HELP.traps} />
            <Metric label="Traps / deep traps" value={`${traps.counts.traps} / ${traps.counts.deepTraps}`} help={HELP.traps} tone={traps.counts.deepTraps ? "good" : undefined} />
            <Metric label="Free (correct) natural districts" value={traps.counts.correct} tone={traps.counts.correct ? "bad" : "good"} help="Single-clump districts that ARE part of the answer — an easy foothold." />
          </>
        )}
        {deep?.nearMiss && (
          <Metric
            label="Near-miss ratio"
            value={`${fmt(Math.log10(Math.max(1, deep.nearMiss.nearMisses)) - Math.log10(Math.max(1, deep.nearMiss.solutions)))}${deep.nearMiss.partial ? "+" : ""}`}
            help={HELP.near}
            title={`${deep.nearMiss.nearMisses.toLocaleString()} near-misses vs ${deep.nearMiss.solutions.toLocaleString()} solutions${deep.nearMiss.partial ? " (partial count)" : ""}`}
          />
        )}
        <Metric label="Search nodes" value={quick.solve?.nodes?.toLocaleString() ?? "—"} help="Exact solver effort (rough complexity proxy)." />
      </Section>

      {traps?.groups?.some((g) => !g.correct) && (
        <Section title="Top traps" collapsible help="Hover to outline on the board.">
          <div className={s.list}>
            {traps.groups
              .filter((g) => !g.correct && g.depth != null)
              .slice(0, 8)
              .map((g, i) => (
                <div
                  key={i}
                  className={s.listItem}
                  onMouseEnter={() => {
                    setOverlay("traps");
                    setHighlight({ cells: g.cells.map((ci) => quick.cells[ci].key), color: "#7c3aed" });
                  }}
                  onMouseLeave={() => setHighlight(null)}
                >
                  <span className={cx(s.chip, g.depth >= info.W - 1 && s.chipBait)}>
                    depth {g.depth}/{info.W - 1}
                  </span>
                  <span className={s.hint}>
                    clump of {quick.clumpSizes[g.clump]} · {g.blueCells.length} blues{g.wasteful ? " (wasteful)" : ""}
                  </span>
                </div>
              ))}
          </div>
        </Section>
      )}

      {human?.trace?.frames?.length > 0 && <Replay quick={quick} human={human} replay={replay} setReplay={setReplay} setOverlay={setOverlay} />}

      <Section title="Setup" collapsible defaultOpen={false}>
        <Metric label="Cells" value={`${info.N} (${info.R} districts of ${info.k})`} />
        <Metric label="Wins needed" value={`${info.W} of ${info.R}`} />
        <Metric label="Blues per win (m)" value={info.m} />
        <Metric label="Blue cells" value={info.B} />
        <Metric label="Spare votes (slack)" value={info.slack} help={HELP.slack} tone={info.slack === 0 ? "good" : undefined} />
        {quick.solve && <Metric label="Raw solutions" value={`${quick.solve.raw}${quick.solve.complete ? "" : "+"}`} help={HELP.raw} />}
        {c && <Metric label="Edges / hex (old metric)" value={fmt(c.edgesPerHex, 2)} />}
      </Section>
    </div>
  );
}

function Tile({ value, label, help }) {
  return (
    <div className={s.tile} title={help}>
      <div className={s.tileValue}>{value}</div>
      <div className={s.tileLabel}>{label}</div>
    </div>
  );
}

function ClumpChips({ quick, human, traps, setHighlight, setOverlay }) {
  const clumps = quick.structure?.clumps ?? [];
  const multi = clumps.filter((cl) => cl.size >= 2).sort((a, b) => b.size - a.size);
  const singles = clumps.length - multi.length;
  return (
    <div className={s.chips}>
      {multi.map((cl) => {
        const t = traps?.perClump?.[cl.id];
        const caught = human?.clumpCatch?.[cl.id];
        const tip = [
          `${cl.size} blues → ${cl.pieces} district${cl.pieces > 1 ? "s" : ""}`,
          cl.split ? (cl.hidden ? "hidden split" : "forced split") : "kept whole",
          t?.deepest != null ? `deepest trap: ${t.deepest}` : null,
          caught != null ? `players kept it whole in ${pct(caught)} of failures` : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <span
            key={cl.id}
            className={cx(s.chip, s.chipButton, cl.split ? s.chipBait : s.chipMuted)}
            title={tip}
            onMouseEnter={() => {
              setOverlay("clumps");
              setHighlight({ cells: cl.cells.map((ci) => quick.cells[ci].key), color: "#ff7a1a" });
            }}
            onMouseLeave={() => setHighlight(null)}
          >
            {cl.size}
            {cl.split ? ` ✂${cl.pieces}` : " ●"}
            {cl.hidden && " ?"}
            {caught != null && caught > 0.05 && <span style={{ opacity: 0.75 }}> · {pct(caught)}</span>}
          </span>
        );
      })}
      {singles > 0 && <span className={cx(s.chip, s.chipMuted)}>{singles} lone</span>}
    </div>
  );
}

/** Clumps (left) ↔ winning districts (right); line width = blues contributed. */
function BaitWeb({ quick, colorToWin, setHighlight }) {
  const data = useMemo(() => {
    const st = quick.structure;
    if (!st) return null;
    const winners = st.districts.filter((d) => d.win);
    const contrib = new Map();
    for (const d of winners)
      for (const ci of d.cells) {
        if (quick.cells[ci].color !== colorToWin) continue;
        const cl = quick.clumpOf[ci];
        const key = `${cl}|${d.id}`;
        contrib.set(key, (contrib.get(key) ?? 0) + 1);
      }
    const clumpIds = [...new Set([...contrib.keys()].map((k) => Number(k.split("|")[0])))].sort((a, b) => quick.clumpSizes[b] - quick.clumpSizes[a]);
    return { winners, contrib, clumpIds };
  }, [quick, colorToWin]);
  if (!data || !data.winners.length) return null;
  const { winners, contrib, clumpIds } = data;
  const rows = Math.max(clumpIds.length, winners.length);
  const H = rows * 24 + 16;
  const yC = (i) => 12 + ((i + 0.5) * (H - 24)) / clumpIds.length;
  const yD = (i) => 12 + ((i + 0.5) * (H - 24)) / winners.length;
  const split = (id) => quick.structure.clumps[id]?.split;
  return (
    <div style={{ marginTop: 10 }}>
      <div className={s.hint} style={{ marginBottom: 2 }}>
        Bait web — clumps → winning districts
      </div>
      <svg className={s.web} viewBox={`0 0 300 ${H}`} style={{ height: H }}>
        {[...contrib.entries()].map(([key, n]) => {
          const [cl, d] = key.split("|").map(Number);
          const ci = clumpIds.indexOf(cl);
          const di = winners.findIndex((w) => w.id === d);
          return (
            <path
              key={key}
              d={`M70 ${yC(ci)} C150 ${yC(ci)} 150 ${yD(di)} 230 ${yD(di)}`}
              stroke={split(cl) ? "#ff7a1a" : "#9aa3b8"}
              strokeWidth={1 + n * 1.6}
              fill="none"
              opacity={0.75}
            />
          );
        })}
        {clumpIds.map((cl, i) => {
          const size = quick.clumpSizes[cl];
          return (
            <g
              key={cl}
              onMouseEnter={() => setHighlight({ cells: quick.cells.filter((_, ci) => quick.clumpOf[ci] === cl).map((c) => c.key), color: "#ff7a1a" })}
              onMouseLeave={() => setHighlight(null)}
              style={{ cursor: "default" }}
            >
              <circle cx={56} cy={yC(i)} r={5 + Math.sqrt(size) * 2.4} fill={split(cl) ? "#fff3ea" : "#f3f5f9"} stroke={split(cl) ? "#ff7a1a" : "#9aa3b8"} strokeWidth={1.5} />
              <text x={56} y={yC(i) + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#1c2333">
                {size}
              </text>
              <text x={30} y={yC(i) + 4} textAnchor="end" fontSize={10} fill="#66708a">
                {size === 1 ? "lone" : split(cl) ? "split" : "whole"}
              </text>
            </g>
          );
        })}
        {winners.map((w, i) => (
          <g
            key={w.id}
            onMouseEnter={() => setHighlight({ cells: w.cells.map((ci) => quick.cells[ci].key), color: "#1e2340" })}
            onMouseLeave={() => setHighlight(null)}
          >
            <rect x={232} y={yD(i) - 9} width={44} height={18} rx={5} fill={w.free ? "#fde8e8" : "#e9edff"} stroke={w.free ? "#d23b3b" : "#4b63f0"} />
            <text x={254} y={yD(i) + 4} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#1c2333">
              ★ {w.sources.length}
            </text>
          </g>
        ))}
      </svg>
      <div className={s.hint}>★ n = clumps feeding that district (red = free district).</div>
    </div>
  );
}

function Replay({ quick, human, replay, setReplay, setOverlay }) {
  const frames = human.trace.frames;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const idx = Math.min(replay ?? frames.length - 1, frames.length - 1);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setReplay((i) => {
        const next = (i ?? -1) + 1;
        if (next >= frames.length) {
          setPlaying(false);
          return frames.length - 1;
        }
        return next;
      });
    }, 700 / speed);
    return () => clearInterval(t);
  }, [playing, speed, frames.length, setReplay]);
  const go = (i) => {
    setOverlay("players");
    setReplay(Math.max(0, Math.min(frames.length - 1, i)));
  };
  const attempt = frames.slice(0, idx + 1).filter((f) => f.event === "restart").length + 1;
  const from = Math.max(0, idx - 6);
  return (
    <Section title="Watch a player" help="Step through the median smart player: which blue they work on (ringed), the group they try, what tells them it's wrong (red), and how far they back up.">
      <div className={s.row} style={{ marginBottom: 6 }}>
        <button className={s.iconBtn} onClick={() => go(0)} title="Start">
          ⏮
        </button>
        <button className={s.iconBtn} onClick={() => go(idx - 1)} title="Back">
          ◀
        </button>
        <button
          className={s.iconBtn}
          onClick={() => {
            setOverlay("players");
            if (idx >= frames.length - 1) setReplay(0);
            setPlaying(!playing);
          }}
          title="Play"
        >
          {playing ? "⏸" : "▶"}
        </button>
        <button className={s.iconBtn} onClick={() => go(idx + 1)} title="Forward">
          ▶|
        </button>
        <button className={s.iconBtn} onClick={() => go(frames.length - 1)} title="End">
          ⏭
        </button>
        <button className={cx(s.btn, s.btnSmall)} onClick={() => setSpeed((v) => (v >= 4 ? 0.5 : v * 2))} title="Playback speed">
          {speed}×
        </button>
        <span className={s.spacer} />
        <span className={s.hint}>
          {idx + 1}/{frames.length}
        </span>
      </div>
      <input className={s.range} type="range" min={0} max={frames.length - 1} value={idx} onChange={(e) => go(Number(e.target.value))} />
      <p className={s.hint} style={{ margin: "4px 0 6px" }}>
        attempt {attempt} · {frames[idx].placed.length} district{frames[idx].placed.length === 1 ? "" : "s"} on board · {frames[idx].moves} drawn so far
        {!human.trace.solved && " · this player gives up"}
      </p>
      <div className={s.list}>
        {frames.slice(from, idx + 1).map((f, i) => {
          const [text, tone] = narrate(f);
          const at = from + i;
          return (
            <button
              key={at}
              className={cx(s.listItem, at === idx && s.listItemActive)}
              style={{ padding: "3px 6px", fontWeight: at === idx ? 600 : 400, color: tone === "bad" ? "var(--bad)" : tone === "good" ? "var(--ok)" : undefined }}
              onClick={() => go(at)}
            >
              <span className={s.mono} style={{ opacity: 0.5, marginRight: 6 }}>
                {at + 1}
              </span>
              {text}
            </button>
          );
        })}
      </div>
    </Section>
  );
}
