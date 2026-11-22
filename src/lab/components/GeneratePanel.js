"use client";
import s from "../lab.module.css";
import { Section, Slider, Seg, Toggle, Stepper, Progress, Help, cx } from "./ui";
import { DIFFICULTY_ORDER } from "../engine/requirements";

const REGION_SIZES = [3, 4, 5, 6, 7, 8, 9, 10];
const fmtTime = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

function StepHead({ n, title, sub, done }) {
  return (
    <div className={s.stepHead}>
      <span className={cx(s.stepNum, done && s.stepDone)}>{done ? "✓" : n}</span>
      <div>
        <div className={s.stepTitle}>{title}</div>
        {sub && <div className={s.hint}>{sub}</div>}
      </div>
    </div>
  );
}

export default function GeneratePanel({
  doc,
  onDocMeta,
  opts,
  setOpts,
  req,
  setReq,
  shapeBusy,
  onGenerateShape,
  onLockBlue,
  onUnlockAll,
  onClearColors,
  search,
  onFind,
  onStop,
  more,
}) {
  const k = doc.regionSize;
  const setShape = (key) => (value) => setOpts((o) => ({ ...o, shape: { ...o.shape, [key]: value } }));
  const setR = (key) => (value) => setReq((r) => ({ ...r, [key]: value }));
  const sh = opts.shape;

  const N = doc.cells.length;
  const locked = Object.keys(doc.locks).length;
  const lockedBlue = Object.values(doc.locks).filter((c) => c === doc.colorToWin).length;
  const useMap = req.base === "map";
  const sizeN = useMap ? N : opts.cells;
  const R = Math.floor(sizeN / k);
  const W = Math.floor(R / 2) + 1;
  const m = Math.floor(k / 2) + 1;
  const sizeOk = sizeN > 0 && sizeN % k === 0;
  const running = search?.running;
  const elapsed = search ? (search.endedAt ?? search.now ?? Date.now()) - search.startedAt : 0;

  return (
    <div>
      {/* ── STEP 1 ───────────────────────────────────────── */}
      <div className={s.step}>
        <StepHead n={1} title="Map" sub="Make the outline, then tune it on the board." done={N > 0 && sizeOk && useMap} />
        <Seg
          label="Cells per district"
          options={REGION_SIZES.map((n) => ({ value: n, label: String(n) }))}
          value={k}
          onChange={(v) => onDocMeta({ regionSize: v })}
        />
        <Slider
          label="Cells"
          value={opts.cells}
          min={k * 3}
          max={k * 11}
          step={k}
          onChange={(v) => setOpts((o) => ({ ...o, cells: v }))}
          format={(v) => `${v} · ${Math.round(v / k)} districts, win ${Math.floor(Math.round(v / k) / 2) + 1}`}
        />
        <Seg
          label="Outline"
          options={[
            { value: "blob", label: "Blob" },
            { value: "lobes", label: "Lobes" },
            { value: "template", label: "Template" },
          ]}
          value={sh.method === "keep" ? "blob" : sh.method}
          onChange={setShape("method")}
        />
        <Section title="Outline options" collapsible defaultOpen={false}>
          {sh.method !== "lobes" && sh.method !== "template" && (
            <>
              <Slider label="Compactness" value={sh.compactness} min={0} max={1} step={0.05} onChange={setShape("compactness")} left="stringy" right="round" format={(v) => v.toFixed(2)} />
              <Slider label="Elongation" value={sh.elongation} min={0} max={1} step={0.05} onChange={setShape("elongation")} format={(v) => v.toFixed(2)} />
              {sh.elongation > 0 && <Slider label="Direction" value={sh.angle} min={0} max={150} step={30} onChange={setShape("angle")} format={(v) => `${v}°`} />}
            </>
          )}
          {sh.method === "lobes" && (
            <>
              <Stepper label="Lobes" value={sh.lobes} min={2} max={6} onChange={setShape("lobes")} />
              <Slider label="Neck length" value={sh.neck} min={0} max={5} step={1} onChange={setShape("neck")} help="Lobes are joined by 1-wide necks (chokepoints)." />
            </>
          )}
          {sh.method === "template" && (
            <>
              <Seg options={["hexagon", "rectangle", "parallelogram", "triangle", "ring"].map((t) => ({ value: t, label: t.slice(0, 4) }))} value={sh.template} onChange={setShape("template")} />
              {(sh.template === "rectangle" || sh.template === "parallelogram") && (
                <Slider label="Aspect" value={sh.aspect} min={0.5} max={3} step={0.1} onChange={setShape("aspect")} format={(v) => v.toFixed(1)} />
              )}
            </>
          )}
          <Seg
            label="Symmetry"
            options={[
              { value: "none", label: "None" },
              { value: "mirror", label: "↔" },
              { value: "mirror-h", label: "↕" },
              { value: "rot2", label: "180°" },
              { value: "rot3", label: "120°" },
              { value: "rot6", label: "60°" },
            ]}
            value={sh.symmetry}
            onChange={setShape("symmetry")}
          />
          <div className={s.row}>
            <div style={{ flex: 1 }}>
              <Stepper label="Holes" value={sh.holes} min={0} max={5} onChange={setShape("holes")} />
            </div>
            <div style={{ flex: 1 }}>
              <Stepper label="Size" value={sh.holeSize} min={1} max={3} onChange={setShape("holeSize")} />
            </div>
          </div>
          <Seg
            label="Color to win"
            options={[
              { value: 1, label: "Blue" },
              { value: 0, label: "Red" },
            ]}
            value={doc.colorToWin}
            onChange={(v) => onDocMeta({ colorToWin: v })}
          />
        </Section>
        <button className={cx(s.btn, s.btnBlock)} disabled={shapeBusy || running} onClick={onGenerateShape} title="New outline; every cell starts as the losing color">
          {shapeBusy ? "Making map…" : "⬡ Generate map"}
        </button>
        <div className={s.callout}>
          <b>Tune it on the board:</b> <span className={s.kbd}>S</span> Shape adds/removes cells · <span className={s.kbd}>P</span> Paint +{" "}
          <span className={s.kbd}>L</span> Lock keeps cells you want. Unlocked colors are replaced in step 2.
        </div>
        <div className={s.row} style={{ flexWrap: "wrap", marginTop: 6 }}>
          <button className={cx(s.btn, s.btnSmall)} onClick={onLockBlue} title="Lock every cell that is currently the winning color">
            🔒 Lock blue cells
          </button>
          <button className={cx(s.btn, s.btnSmall)} onClick={onUnlockAll} disabled={!locked}>
            Unlock all
          </button>
          <button className={cx(s.btn, s.btnSmall)} onClick={onClearColors} title="Set every unlocked cell to the losing color">
            Clear colors
          </button>
        </div>
        <p className={s.hint} style={{ marginTop: 6 }}>
          This map: {N} cells · {k} per district{N % k ? <b style={{ color: "var(--bad)" }}> · not a multiple of {k}</b> : ` · ${Math.floor(N / k)} districts`}
          {locked ? ` · ${locked} locked (${lockedBlue} blue)` : ""}
        </p>
      </div>

      {/* ── STEP 2 ───────────────────────────────────────── */}
      <div className={s.step}>
        <StepHead n={2} title="Requirements" sub="What every returned map must have." />
        <Seg
          label="Start from"
          options={[
            { value: "map", label: "This map + 🔒", title: "Keep the outline and locked cells of the map on the board" },
            { value: "new", label: "New map each try", title: "A fresh outline (step 1 settings) for every attempt" },
          ]}
          value={req.base}
          onChange={setR("base")}
        />
        <div className={cx(s.callout, !sizeOk && s.calloutBad)} style={{ marginBottom: 10 }}>
          {sizeOk ? (
            <>
              <b>{sizeN} cells</b> · <b>{k}</b> per district → {R} districts, win {W} with {m}+ votes each
              {useMap && locked ? ` · ${locked} locked` : ""}
            </>
          ) : (
            <>Cell count {sizeN} isn&apos;t a multiple of {k}. Fix the map (Shape tool) or change cells per district.</>
          )}
        </div>
        <Seg
          label="Solutions"
          help="Distinct answers (ways of grouping the blue votes). Red-filler variations count as one."
          options={[
            { value: 1, label: "Exactly 1" },
            { value: 2, label: "≤ 2" },
            { value: 3, label: "≤ 3" },
            { value: 0, label: "Any" },
          ]}
          value={req.solutions}
          onChange={setR("solutions")}
        />
        <Stepper
          label="Shattered clumps ≥"
          value={req.shattered}
          min={0}
          max={4}
          onChange={setR("shattered")}
          help={`A clump split over as many winning districts as possible (min(size, ${W})) — like the 8-blob in #8. The hardest requirement.`}
        />
        <Stepper label="Split clumps ≥" value={req.split} min={0} max={6} onChange={setR("split")} help="Clumps split over 2+ districts (shattered ones count)." />
        <Stepper label="Clumps count from" value={req.minClumpSize} min={2} max={8} onChange={setR("minClumpSize")} help="Only clumps with at least this many blues count toward split/shattered." />
        <Toggle label="No free districts" checked={req.noFree} onChange={setR("noFree")} help="Every winning district joins 2+ clumps through red." />
        <Toggle label="Every clump split" checked={req.allSplit} onChange={setR("allSplit")} />
        <Stepper label="Spare votes" value={req.slack} min={0} max={4} onChange={setR("slack")} help="Blues beyond the bare minimum. 0 = pure logic." />
        <div className={s.field}>
          <div className={s.fieldLabel}>
            <span className={s.row}>
              Difficulty at least <Help text="Checked with mock players (the 'tuned' one if saved in Calibrate). Adds ~1s per candidate." />
            </span>
          </div>
          <select className={s.select} value={req.difficulty} onChange={(e) => setR("difficulty")(e.target.value)}>
            <option value="any">any</option>
            {DIFFICULTY_ORDER.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className={s.field}>
          <div className={s.fieldLabel}>
            <span className={s.row}>
              Footholds at most{" "}
              <Help text="Blues with 5 or fewer possible groups at the start — obvious places to begin. Your 1★ maps have 1–3; #6 and the 4–5★ maps have 0; #8 and #13 have exactly 1 (a key blue that doesn't look constrained). Checked in milliseconds." />
            </span>
          </div>
          <select className={s.select} value={req.footholds} onChange={(e) => setR("footholds")(Number(e.target.value))}>
            <option value={-1}>any</option>
            <option value={0}>0 — no easy way in</option>
            <option value={1}>1 — a single key blue</option>
            <option value={2}>2</option>
          </select>
        </div>
        <div className={s.field}>
          <div className={s.fieldLabel}>
            <span className={s.row}>
              Typical blue&apos;s choices ≥{" "}
              <Help text="Median number of groups a blue could join at the start (how open the board looks). On 35-cell k=7 maps your 1★ maps have 17–19; #6, #8 and the 4–5★ maps have 28–50. Smaller k means smaller numbers." />
            </span>
          </div>
          <select className={s.select} value={req.minTypical} onChange={(e) => setR("minTypical")(Number(e.target.value))}>
            <option value={0}>any</option>
            {[15, 20, 25, 30, 40].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Section title="Generator tuning" collapsible defaultOpen={false}>
          <Slider label="District shape" value={req.districtStyle} min={0} max={1} step={0.05} onChange={setR("districtStyle")} left="compact" right="snaky" format={(v) => v.toFixed(2)} />
          <Seg
            label="Planting"
            options={[
              { value: "junction", label: "Bait-first" },
              { value: "weighted", label: "Weighted" },
            ]}
            value={req.planting}
            onChange={setR("planting")}
          />
          <Stepper label="Max clump size" value={req.maxClumpSize} min={2} max={20} onChange={setR("maxClumpSize")} />
          <Slider label="Time per try" value={req.tryTime} min={2} max={30} step={1} onChange={setR("tryTime")} format={(v) => `${v}s`} />
        </Section>

        <div className={s.findBox}>
          <div className={s.row} style={{ gap: 10, flexWrap: "wrap" }}>
            <Stepper label="Find" value={req.want} min={1} max={8} onChange={setR("want")} />
            <span className={s.hint}>maps</span>
          </div>
          <Slider label="Time limit" value={req.minutes} min={0.5} max={20} step={0.5} onChange={setR("minutes")} format={(v) => `${v} min`} />
          <Stepper label="Parallel workers" value={req.workers} min={1} max={8} onChange={setR("workers")} help="Each worker is a separate thread." />
          {!running ? (
            <button className={cx(s.btn, s.btnPrimary, s.btnBlock)} disabled={!sizeOk && useMap} onClick={onFind}>
              ▶ Find maps
            </button>
          ) : (
            <button className={cx(s.btn, s.btnBlock)} onClick={onStop}>
              ■ Stop
            </button>
          )}
          {search && <SearchStatus search={search} elapsed={elapsed} req={req} />}
        </div>
      </div>

      <Section title="More" collapsible defaultOpen={false}>{more}</Section>
    </div>
  );
}

function SearchStatus({ search, elapsed, req }) {
  const { running, tried, found, closest, limitMs, errors } = search;
  const rate = tried / Math.max(1, elapsed / 1000);
  return (
    <div style={{ marginTop: 8 }}>
      <div className={s.row}>
        <b>{running ? "Searching…" : found.length >= req.want ? "Done" : found.length ? "Stopped" : "No match yet"}</b>
        <span className={s.spacer} />
        <span className={s.hint}>
          {fmtTime(elapsed)} · {tried} tries · {rate.toFixed(1)}/s
        </span>
      </div>
      {running && <Progress value={Math.min(1, elapsed / limitMs)} />}
      <div className={s.row} style={{ marginTop: 6 }}>
        <span className={cx(s.chip, found.length ? s.chipOk : s.chipMuted)}>
          found {found.length}/{search.want}
        </span>
        {!!errors && <span className={cx(s.chip, s.chipBad)}>{errors} failed tries</span>}
      </div>
      {closest && found.length < search.want && (
        <div style={{ marginTop: 6 }}>
          <div className={s.hint}>Closest so far ({closest.met}/{closest.total}):</div>
          <div className={s.chips} style={{ marginTop: 3 }}>
            {closest.checks.map((c) => (
              <span key={c.key} className={cx(s.chip, c.ok ? s.chipOk : s.chipBad)}>
                {c.ok ? "✓" : "✗"} {c.label}
              </span>
            ))}
          </div>
        </div>
      )}
      {search.missCounts && tried >= 12 && !found.length && <Advice search={search} req={req} />}
      {found.length > 0 && <p className={s.hint} style={{ marginTop: 6 }}>Results are in the strip under the board — click one to open it.</p>}
    </div>
  );
}

/** After a dozen tries with no hit, say which requirement is the bottleneck. */
function Advice({ search, req }) {
  const entries = Object.entries(search.missCounts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return null;
  const [key, n] = entries[0];
  const share = Math.round((100 * n) / search.tried);
  const W = search.W ?? 3;
  let tip = "";
  if (key === "shattered") {
    tip =
      req.shattered >= 2
        ? `Two shattered clumps is the rarest target — expect roughly one map per minute or two with 4 workers. ${
            req.noFree && W > 3 ? "With 4+ winning districts it usually leaves one winner free, so turn off “No free districts”. " : ""
          }Locks make it harder; 1 shattered + 2 split is much faster.`
        : "Try snakier districts (Generator tuning) or fewer locked cells.";
  } else if (key === "free") tip = req.shattered >= 2 && W > 3 ? "Shattered clumps of 3 can't reach every winner here — turn off “No free districts”." : "Turn off “No free districts” or ask for more split clumps.";
  else if (key === "solutions") tip = "Uniqueness is the bottleneck — give each try more time (Generator tuning) or allow ≤ 2 answers.";
  else if (key === "split") tip = "Lower “Clumps count from” or allow spare votes.";
  else if (key === "difficulty") tip = "Lower the difficulty bar or tune the mock player in Calibrate.";
  else if (key === "footholds" || key === "typical") tip = "Most maps have an obvious way in. Ask for more shattered clumps, snakier districts, or allow one foothold.";
  else if (key === "slack") tip = "Locked blue cells may force spare votes; unlock some or allow spare votes.";
  return (
    <p className={s.hint} style={{ marginTop: 6 }}>
      <b>Bottleneck:</b> {key} failed in {share}% of tries. {tip}
    </p>
  );
}
