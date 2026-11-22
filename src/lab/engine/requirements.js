// "What the map must have" — used by the Lab's step 2 search and by the batch script.
//
// requirementsToOpts()  turns requirements into generator targets (so the search aims for them)
// checkRequirements()   independently verifies a finished map (a map is only returned if every
//                       check passes; generator self-reports are never trusted).

export const DIFFICULTY_ORDER = ["easy", "intermediate", "medium", "hard", "extreme"];

export const DEFAULT_REQ = {
  base: "map", // "map": keep the editor map's shape + locked cells · "new": new shape every try
  solutions: 1, // 1 = unique · 2/3 = at most that many ideas · 0 = any
  shattered: 2, // clumps spread over as many winning districts as possible
  split: 0, // clumps split over 2+ districts (shattered ones count too)
  minClumpSize: 3, // only clumps with at least this many blues count as bait
  noFree: false, // no winning district made from a single clump (conflicts with 2+ shattered when W > 3)
  allSplit: false, // no multi-cell clump stays whole
  slack: 0, // spare blue votes
  difficulty: "any", // minimum mock-player difficulty, or "any"
  footholds: -1, // at most this many blues with ≤5 possible groups at the start (-1 = any)
  minTypical: 0, // a typical blue can join at least this many groups at the start (0 = any)
  // search
  want: 3,
  minutes: 3,
  workers: 3,
  tryTime: 6, // seconds per generation attempt
  // advanced generator knobs
  districtStyle: 0.35,
  planting: "junction",
  maxClumpSize: 10,
};

export function requirementsToOpts(genOpts, req, { regionSize, colorToWin, cells }) {
  return {
    ...genOpts,
    regionSize,
    colorToWin,
    cells,
    answer: { ...genOpts.answer, slack: req.slack, districtStyle: req.districtStyle, planting: req.planting },
    targets: {
      ...genOpts.targets,
      baitClumps: Math.max(req.split, req.shattered),
      shatteredClumps: req.shattered,
      minBaitSize: req.minClumpSize,
      allClumpsSplit: req.allSplit,
      noFreeDistricts: req.noFree,
      maxClumpSize: req.maxClumpSize,
    },
    search: { ...genOpts.search, timeMs: req.tryTime * 1000, restarts: 120 },
  };
}

/**
 * @param quick analyzeQuick result   @param deep analyzeDeep result (only for difficulty / footholds / entry)
 * @returns { pass, passCheap, needsDeep, checks: [{ key, label, ok }], met, total }
 */
export function checkRequirements(quick, deep, req) {
  const checks = [];
  const st = quick?.structure;
  const c = st?.counts;
  const ideas = quick?.solve?.ideas ?? 0;
  const complete = !!quick?.solve?.complete;
  const unique = quick?.status === "unique";

  if (req.solutions === 1) checks.push({ key: "solutions", label: unique ? "unique" : ideas ? `${ideas}${complete ? "" : "+"} answers` : "no answer", ok: unique });
  else if (req.solutions > 1)
    checks.push({ key: "solutions", label: `${ideas}${complete ? "" : "+"} answer${ideas === 1 ? "" : "s"}`, ok: ideas >= 1 && complete && ideas <= req.solutions });
  else checks.push({ key: "solutions", label: ideas ? "solvable" : "no answer", ok: ideas >= 1 });

  const big = (st?.clumps ?? []).filter((cl) => cl.size >= req.minClumpSize);
  if (req.shattered > 0) {
    const n = big.filter((cl) => cl.shattered).length;
    checks.push({ key: "shattered", label: `shattered ${n}/${req.shattered}`, ok: n >= req.shattered });
  }
  if (req.split > 0) {
    const n = big.filter((cl) => cl.split).length;
    checks.push({ key: "split", label: `split ${n}/${req.split}`, ok: n >= req.split });
  }
  if (req.noFree) checks.push({ key: "free", label: `free ${c ? c.freeDistricts : "?"}`, ok: !!c && c.freeDistricts === 0 });
  if (req.allSplit) checks.push({ key: "allSplit", label: `intact ${c ? c.intactClumps : "?"}`, ok: !!c && c.intactClumps === 0 });
  const slack = quick?.info?.slack;
  checks.push({ key: "slack", label: `spare votes ${slack ?? "?"}`, ok: slack === req.slack });

  const wantsPlayers = !!req.difficulty && req.difficulty !== "any";
  const pr = deep?.profile;
  if (req.footholds >= 0)
    checks.push({ key: "footholds", label: pr ? `footholds ${pr.footholds}` : "footholds ?", ok: !!pr && pr.footholds <= req.footholds, pending: !pr });
  if (req.minTypical > 0)
    checks.push({ key: "typical", label: pr ? `typical blue ${pr.typicalChoices}` : "typical ?", ok: !!pr && pr.typicalChoices >= req.minTypical, pending: !pr });
  const needsDeep = wantsPlayers || req.footholds >= 0 || req.minTypical > 0;
  if (wantsPlayers) {
    const label = deep?.human && !deep.human.empty ? deep.human.difficulty.label : null;
    checks.push({
      key: "difficulty",
      label: label ?? "difficulty ?",
      ok: !!label && DIFFICULTY_ORDER.indexOf(label) >= DIFFICULTY_ORDER.indexOf(req.difficulty),
      pending: !label,
    });
  }
  const cheap = checks.filter((x) => !["difficulty", "footholds", "typical"].includes(x.key));
  return {
    checks,
    needsDeep,
    wantsPlayers,
    passCheap: cheap.every((x) => x.ok),
    pass: checks.every((x) => x.ok),
    met: checks.filter((x) => x.ok).length,
    total: checks.length,
  };
}
