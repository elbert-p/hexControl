// Learn your taste: ridge regression from metric summaries to your 1–5 star ratings.
// Features are standardised, so weights are comparable ("+0.6 per std of bait score").
// With few ratings a model over every metric can't generalise, so the fit picks a small set
// greedily (whatever best predicts maps it hasn't seen, by leave-one-out) and only uses the
// full set when that predicts better.

export const FEATURES = [
  { key: "bait", label: "Bait score" },
  { key: "splitClumps", label: "Split clumps" },
  { key: "splitRatio", label: "Share of clumps split" },
  { key: "intactClumps", label: "Intact clumps" },
  { key: "hiddenSplits", label: "Hidden splits" },
  { key: "shatterAvg", label: "Shatter" },
  { key: "freeDistricts", label: "Free districts" },
  { key: "bridgedRatio", label: "Bridged districts" },
  { key: "interlock", label: "Bait-web interlock" },
  { key: "bridgeSpan", label: "Bridge span" },
  { key: "winnerDiameter", label: "Winner elongation" },
  { key: "singletons", label: "Lone blues" },
  { key: "maxClumpRatio", label: "Biggest clump ÷ m" },
  { key: "slack", label: "Spare votes" },
  { key: "N", label: "Map size" },
  { key: "deepTraps", label: "Deep traps" },
  { key: "trapDepth", label: "Trap depth" },
  { key: "nearMissLog", label: "Near-miss ratio (log)" },
  { key: "humanSolveRate", label: "Player solve rate" },
  { key: "humanEffort", label: "Player effort" },
  { key: "humanRepeat", label: "Player repeat rate" },
  { key: "humanLate", label: "Failures found only at the fill" },
  { key: "entryChoices", label: "Choices at the best entry" },
  { key: "entryLog", label: "Choices at the best entry (log)" },
  { key: "footholds", label: "Footholds (blues with ≤5 groups)" },
  { key: "typicalChoices", label: "Choices for a typical blue" },
  { key: "guessBits", label: "Guessing needed (bits)" },
  { key: "refuteLog", label: "Work to rule out wrong groups" },
  { key: "refuteDepth", label: "How long wrong groups survive" },
  { key: "forcedShare", label: "Forced steps" },
  { key: "hiddenShare", label: "Dead ends not visible at a glance" },
];

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / d;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

function ridge(X, y, lambda) {
  const d = X[0]?.length ?? 0;
  const A = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j ? lambda : 0)));
  const b = new Array(d).fill(0);
  for (let r = 0; r < X.length; r++)
    for (let i = 0; i < d; i++) {
      b[i] += X[r][i] * y[r];
      for (let j = 0; j < d; j++) A[i][j] += X[r][i] * X[r][j];
    }
  return d ? solveLinear(A, b) : [];
}

/** ratings: [{ rating, metrics }] */
export function fitRatings(ratings, { lambda = 2, maxFeatures = 4 } = {}) {
  const rows = ratings.filter((r) => r.metrics && Number.isFinite(r.rating));
  const n = rows.length;
  if (n < 6) return { n, ready: false, message: `Rate at least 6 maps to fit a model (${n} so far).` };
  // keep features present (non-null) in >= 80% of rows with some variance
  const feats = FEATURES.filter((f) => rows.filter((r) => r.metrics[f.key] != null).length >= 0.8 * n)
    .map((f) => {
      const vals = rows.map((r) => r.metrics[f.key]).filter((v) => v != null);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const std = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
      return { ...f, mean, std };
    })
    .filter((f) => f.std > 1e-9);
  const yMean = rows.reduce((a, r) => a + r.rating, 0) / n;
  const Xall = rows.map((r) => feats.map((f) => ((r.metrics[f.key] ?? f.mean) - f.mean) / f.std));
  const y = rows.map((r) => r.rating - yMean);
  const ssTot = y.reduce((a, v) => a + v * v, 0);
  const pick = (cols) => Xall.map((row) => cols.map((c) => row[c]));

  // leave-one-out R² (honest with few ratings)
  const loo = (cols, lam) => {
    if (!ssTot) return 0;
    const X = pick(cols);
    let ssRes = 0;
    for (let i = 0; i < n; i++) {
      const bi = ridge(X.filter((_, j) => j !== i), y.filter((_, j) => j !== i), lam);
      const pred = X[i].reduce((a, v, j) => a + v * bi[j], 0);
      ssRes += (y[i] - pred) ** 2;
    }
    return 1 - ssRes / ssTot;
  };

  // greedy forward selection
  let chosen = [];
  let bestScore = 0; // the intercept-only model scores 0
  const limit = Math.min(maxFeatures, Math.max(1, Math.floor(n / 3)));
  while (chosen.length < limit) {
    let cand = -1;
    let candScore = bestScore + 0.01;
    for (let c = 0; c < feats.length; c++) {
      if (chosen.includes(c)) continue;
      const sc = loo([...chosen, c], lambda);
      if (sc > candScore) {
        candScore = sc;
        cand = c;
      }
    }
    if (cand < 0) break;
    chosen.push(cand);
    bestScore = candScore;
  }
  // the full model, if it predicts better
  const all = feats.map((_, c) => c);
  let lam = lambda;
  let mode = "selected";
  for (const l of [2, 5, 20]) {
    const sc = loo(all, l);
    if (sc > bestScore + 0.02) {
      bestScore = sc;
      chosen = all;
      lam = l;
      mode = "all";
    }
  }
  if (!chosen.length) chosen = all; // nothing predicts yet: show the full fit, flagged by R² <= 0
  const beta = ridge(pick(chosen), y, lam);
  const corr = feats.map((f, j) => {
    const xs = Xall.map((row) => row[j]);
    const sx = Math.sqrt(xs.reduce((a, v) => a + v * v, 0));
    const sy = Math.sqrt(ssTot);
    return sx && sy ? xs.reduce((a, v, i) => a + v * y[i], 0) / (sx * sy) : 0;
  });
  return {
    n,
    ready: true,
    intercept: yMean,
    features: chosen.map((c, j) => ({ key: feats[c].key, label: feats[c].label, mean: feats[c].mean, std: feats[c].std, weight: beta[j], corr: corr[c] })),
    correlations: feats.map((f, j) => ({ key: f.key, label: f.label, corr: corr[j] })).sort((a, b) => Math.abs(b.corr) - Math.abs(a.corr)),
    looR2: chosen === all && mode !== "all" ? loo(all, lam) : bestScore,
    lambda: lam,
    mode: chosen === all ? "all" : "selected",
  };
}

export function predictRating(model, metrics) {
  if (!model?.ready || !metrics) return null;
  let s = model.intercept;
  for (const f of model.features) s += f.weight * (((metrics[f.key] ?? f.mean) - f.mean) / f.std);
  return Math.max(1, Math.min(5, s));
}
