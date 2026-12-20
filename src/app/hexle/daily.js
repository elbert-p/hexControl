// src/app/hexle/daily.js
// Everything about the daily Hexle that isn't UI: dates, deterministic puzzle maps,
// progress persistence (today's and the archive's), history/stats and the share text.

import puzzles from "../puzzleData";
import runPuzzleWorker, { verifyPuzzleMap } from "../runPuzzleWorker";
import {
  claimRemote,
  fetchRemoteMap,
  fetchRemoteStatus,
  genVersion,
  isRemoteAvailable,
  uploadRemoteMap,
} from "./puzzleStore";

/** Generators used for today's gauntlet, in play order. */
export const DAILY_PUZZLE_IDS = ["A", "B", "C", "D", "E"];
export const DAILY_PUZZLES = DAILY_PUZZLE_IDS.map((id) => puzzles.find((p) => p.id === id));
export const DAILY_COUNT = DAILY_PUZZLE_IDS.length;

/**
 * The Beginner Hexle is the first few puzzles of the same daily gauntlet: same maps, same
 * progress state and same clock, so finishing them in either version completes Beginner.
 */
export const BEGINNER_COUNT = 3;

export const HEXLE_MODES = {
  full: { id: "full", count: DAILY_COUNT, path: "/hexle", name: "Hexle" },
  // headerName: the page title ("Beginner #32"); `name` is still used for results and sharing
  beginner: { id: "beginner", count: BEGINNER_COUNT, path: "/hexle/beginner", name: "Beginner Hexle", headerName: "Beginner" },
};

/** Hexle #1 is this local date. */
export const HEXLE_EPOCH = "2026-11-19";

const STATE_KEY = "hexleDaily"; // today's progress
const ARCHIVE_KEY = "hexleArchive"; // every other day's progress
const MAPS_KEY = "hexleMaps";
const HISTORY_KEY = "hexleHistory";

/**
 * The puzzle definitions (generator settings, region size, color to win...) a day is played
 * with. Every per-day lookup goes through here, so old days can later be pinned to the
 * settings they were first played with — a list of dated entries picked from here — instead
 * of changing whenever A–E are tweaked. For now every day uses the current A–E.
 */
export function hexlePuzzlesFor(dateKey) {
  return DAILY_PUZZLES;
}

/* ─────────────────────────── dates ─────────────────────────── */

const pad = (n) => String(n).padStart(2, "0");

export const isDateKey = (k) => typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k);

/** A Date's local calendar day as YYYY-MM-DD. */
export function toDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local calendar date as YYYY-MM-DD (the day rolls over at local midnight). */
export function getTodayKey(date = new Date()) {
  return toDateKey(date);
}

/** Local midnight at the start of a date key's day. */
export function fromDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** The date key `days` days after (or before, if negative) another. */
export function addDays(dateKey, days) {
  const date = fromDateKey(dateKey);
  return toDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
}

/** Whole-day index for a date key; uses UTC math so DST can't skew day differences. */
export function dayIndex(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function getHexleNumber(dateKey) {
  return dayIndex(dateKey) - dayIndex(HEXLE_EPOCH) + 1;
}

export function msUntilLocalMidnight(now = new Date()) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** Whether a past day's Hexle can be opened from the archive: Hexle #1 up to yesterday. */
export function isArchiveDate(dateKey, todayKey = getTodayKey()) {
  if (!isDateKey(dateKey) || dateKey < HEXLE_EPOCH || dateKey >= todayKey) return false;
  return toDateKey(fromDateKey(dateKey)) === dateKey; // a real calendar day (not e.g. 11-31)
}

/** Link to a day's Hexle: today's is the plain page, a past day's opens it from the archive. */
export function hexleUrl(mode = "full", dateKey = null) {
  const { path } = HEXLE_MODES[mode] ?? HEXLE_MODES.full;
  return dateKey && dateKey !== getTodayKey() ? `${path}?date=${dateKey}` : path;
}

/* ─────────────────────────── formatting ─────────────────────────── */

/** m:ss, or h:mm:ss past an hour. */
export function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** hh:mm:ss, used for the "next Hexle" countdown. */
export function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** A day in words, e.g. "Wednesday, November 25" (with the year when it isn't this one). */
export function formatHexleDate(dateKey) {
  const date = fromDateKey(dateKey);
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
  });
}

/* ─────────────────────────── storage helpers ─────────────────────────── */

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.error(`Failed to read ${key}:`, err);
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`Failed to write ${key}:`, err);
  }
}

function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch (err) {
    console.error(`Failed to remove ${key}:`, err);
  }
}

/* ─────────────────────────── daily maps ─────────────────────────── */
// Lookup order: memory → this device's cache → shared Supabase cache (verified) → generate
// locally (and upload for everyone else). Maps live in their own localStorage key, written
// only here, so they never race with the timer's frequent progress writes.

const POLL_REMOTE_MS = 5000; // while generating, check whether someone else finished first
const CLAIM_TTL_MS = 10 * 60 * 1000; // a "generating" claim older than this is abandoned

const memoryMaps = {}; // `${date}:${id}` -> { map, attempt }
const pendingMaps = {}; // `${date}:${id}` -> { promise, generating, listeners }
const badRemote = new Set(); // remote rows that failed verification this session

const seedFor = (dateKey, id) => `hexle:${dateKey}:${id}`;
const puzzleFor = (dateKey, id) => hexlePuzzlesFor(dateKey).find((p) => p.id === id);

/** Which generator version a day's puzzle `index` comes from (shared-cache key, board stamp). */
export function mapVersion(dateKey, index) {
  return genVersion(hexlePuzzlesFor(dateKey)[index]?.generationSettings);
}

function readStoredMaps(dateKey) {
  const stored = readJSON(MAPS_KEY, null);
  return stored && stored.date === dateKey
    ? { maps: stored.maps || {}, attempts: stored.attempts || {} }
    : { maps: {}, attempts: {} };
}

function getCachedEntry(dateKey, id) {
  const mem = memoryMaps[`${dateKey}:${id}`];
  if (mem) return mem;
  const stored = readStoredMaps(dateKey);
  return stored.maps[id] ? { map: stored.maps[id], attempt: stored.attempts[id] ?? null } : null;
}

export function getCachedDailyMap(dateKey, id) {
  return getCachedEntry(dateKey, id)?.map ?? null;
}

function cacheMap(dateKey, id, entry) {
  memoryMaps[`${dateKey}:${id}`] = entry;
  // Only today's puzzles are kept on the device; other days' live in Supabase.
  if (dateKey !== getTodayKey()) return;
  const stored = readStoredMaps(dateKey);
  writeJSON(MAPS_KEY, {
    date: dateKey,
    maps: { ...stored.maps, [id]: entry.map },
    attempts: { ...stored.attempts, [id]: entry.attempt },
  });
}

/** Download a shared map and verify it really is this day's seeded puzzle. */
async function fetchVerifiedRemote(dateKey, id, version) {
  const key = `${dateKey}:${id}`;
  if (badRemote.has(key)) return null;
  const remote = await fetchRemoteMap(dateKey, id, version);
  if (!remote) return null;
  const settings = puzzleFor(dateKey, id).generationSettings;
  if (await verifyPuzzleMap(settings, seedFor(dateKey, id), remote.map, remote.attempt)) return remote;
  console.warn(`[hexle] Ignoring invalid shared map for ${key}`);
  badRemote.add(key);
  return null;
}

async function resolveMap(dateKey, id, entry) {
  const settings = puzzleFor(dateKey, id).generationSettings;
  const version = genVersion(settings);

  const remote = await fetchVerifiedRemote(dateKey, id, version);
  if (remote) return remote;

  // Nobody has shared it yet: generate it here...
  entry.generating = true;
  entry.listeners.forEach((fn) => fn());

  const controller = new AbortController();
  let pollTimer;
  const local = runPuzzleWorker(settings, seedFor(dateKey, id), { signal: controller.signal }).then(
    ({ puzzleMap, attempt }) => {
      uploadRemoteMap(dateKey, id, version, puzzleMap, attempt); // share it (fire and forget)
      return { map: puzzleMap, attempt };
    }
  );
  local.catch(() => {}); // the race below reports errors; avoid unhandled rejections after abort

  // ...but keep checking whether another player finishes it first.
  const shared = new Promise((resolve) => {
    const tick = async () => {
      if (controller.signal.aborted || !isRemoteAvailable()) return;
      const found = await fetchVerifiedRemote(dateKey, id, version);
      if (found && !controller.signal.aborted) resolve(found);
      else if (!controller.signal.aborted) pollTimer = setTimeout(tick, POLL_REMOTE_MS);
    };
    pollTimer = setTimeout(tick, POLL_REMOTE_MS);
  });

  try {
    return await Promise.race([local, shared]);
  } finally {
    clearTimeout(pollTimer);
    controller.abort(); // stops whichever lost the race
  }
}

/**
 * Resolve a day's map for a generator id. `onGenerating` is called if (and when) the map
 * has to be generated on this device, as opposed to loaded from a cache.
 */
export function getDailyMap(dateKey, id, { onGenerating } = {}) {
  const key = `${dateKey}:${id}`;
  const cached = getCachedEntry(dateKey, id);
  if (cached) return Promise.resolve(cached.map);

  let entry = pendingMaps[key];
  if (!entry) {
    entry = { generating: false, listeners: new Set() };
    pendingMaps[key] = entry;
    entry.promise = resolveMap(dateKey, id, entry)
      .then((result) => {
        cacheMap(dateKey, id, result);
        return result.map;
      })
      .finally(() => {
        delete pendingMaps[key];
      });
  }
  if (onGenerating) {
    if (entry.generating) onGenerating();
    else entry.listeners.add(onGenerating);
  }
  return entry.promise;
}

/** Kick off loading of every puzzle for the day (no-op for ones already cached). */
export function prefetchDailyMaps(dateKey) {
  hexlePuzzlesFor(dateKey).forEach(({ id }) => {
    getDailyMap(dateKey, id).catch((err) => console.error(`Hexle ${id} generation failed:`, err));
  });
}

/** Local date keys for today and the following days. */
export function upcomingDateKeys(days, now = new Date()) {
  return Array.from({ length: days }, (_, d) =>
    getTodayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d))
  );
}

/**
 * Make sure the shared cache holds every daily puzzle for the coming week, closest day
 * first. Runs one puzzle at a time, in one tab per browser, and claims each puzzle so
 * other open sites don't generate the same one.
 */
async function prefetchUpcoming(days) {
  const dates = upcomingDateKeys(days);
  const status = await fetchRemoteStatus(dates);
  if (!status) return; // shared cache unavailable: don't spend CPU on future days

  for (const dateKey of dates) {
    for (const puzzle of hexlePuzzlesFor(dateKey)) {
      if (!isRemoteAvailable()) return;
      const version = genVersion(puzzle.generationSettings);
      const row = status.get(`${dateKey}:${puzzle.id}:${version}`);
      if (row?.done) continue;
      if (row && Date.now() - row.claimedAt < CLAIM_TTL_MS) continue; // someone else is on it

      // Already generated on this device (e.g. today's, before the upload landed)?
      const cached = getCachedEntry(dateKey, puzzle.id);
      if (cached) {
        // (Maps cached before attempts were recorded can't be verified; let another site share it.)
        if (Number.isInteger(cached.attempt)) {
          await uploadRemoteMap(dateKey, puzzle.id, version, cached.map, cached.attempt);
        }
        continue;
      }

      if (!(await claimRemote(dateKey, puzzle.id, version, row ? row.claimedAt : null))) continue;
      try {
        await getDailyMap(dateKey, puzzle.id); // generates + uploads (or finds it shared meanwhile)
      } catch (err) {
        console.warn(`[hexle] Prefetch of ${dateKey} ${puzzle.id} failed:`, err);
      }
    }
  }
}

let upcomingStarted = false;
export function startUpcomingPrefetch({ days = 7, delayMs = 4000 } = {}) {
  if (upcomingStarted || typeof window === "undefined") return;
  upcomingStarted = true;
  const run = () =>
    navigator.locks?.request
      ? navigator.locks.request("hexle-upcoming-prefetch", () => prefetchUpcoming(days))
      : prefetchUpcoming(days);
  setTimeout(() => {
    Promise.resolve()
      .then(run)
      .catch((err) => console.warn("[hexle] Upcoming prefetch failed:", err));
  }, delayMs);
}

/* ─────────────────────────── progress state ─────────────────────────── */
// One state per day: { date, times: [ms × 5], solutions: [board | null × 5],
//   draft: { index, selections } | null, gen: [map version | null × 5] }.
// A board is a solved puzzle's regions (`[]` when it was solved before boards were kept) and
// `gen` the generator version its map came from. Today's state has its own small slot
// (written every clock tick); every other day's — archive games, and finished days kept for
// review — lives in the archive, { [date]: state }.

export function emptyDailyState(dateKey) {
  return {
    date: dateKey,
    times: Array(DAILY_COUNT).fill(0),
    solutions: Array(DAILY_COUNT).fill(null),
    draft: null,
    gen: Array(DAILY_COUNT).fill(null),
  };
}

/** A stored state with any missing fields filled in, or null if it isn't one. */
function cleanDaily(daily) {
  if (!daily || !isDateKey(daily.date) || !Array.isArray(daily.times) || !Array.isArray(daily.solutions)) {
    return null;
  }
  return { ...emptyDailyState(daily.date), ...daily };
}

export const totalTime = (times) => times.reduce((sum, t) => sum + (t || 0), 0);
export const solvedCount = (state) => state.solutions.filter(Boolean).length;
const boardCount = (state) => state.solutions.filter((b) => Array.isArray(b) && b.length > 0).length;
/** Whether the first `count` puzzles are solved (all of them by default). */
export const isDailyDone = (state, count = DAILY_COUNT) =>
  state.solutions.slice(0, count).every(Boolean);
/** Index of the first unsolved puzzle among the first `count`, or -1 when they're all solved. */
export const currentDailyIndex = (state, count = DAILY_COUNT) =>
  state.solutions.slice(0, count).findIndex((s) => !s);
export const hasStartedDaily = (state) =>
  totalTime(state.times) > 0 || state.solutions.some(Boolean);

/** How far one version (the first `count` puzzles) of a day's progress got. */
export function versionProgress(state, count) {
  const times = state.times.slice(0, count);
  const solved = state.solutions.slice(0, count).filter(Boolean).length;
  return {
    done: solved === count,
    started: totalTime(times) > 0 || solved > 0,
    solved,
    total: totalTime(times),
  };
}

/** How many puzzles the longest finished version covers: 5 (full), 3 (Beginner) or 0. */
export function finishedCount(state) {
  const counts = Object.values(HEXLE_MODES).map((m) => m.count).sort((a, b) => b - a);
  return counts.find((count) => isDailyDone(state, count)) ?? 0;
}

/**
 * The progress worth keeping: the newer day, else more puzzles solved, else more boards
 * saved, else more time played.
 */
export function pickHexleDaily(a, b) {
  const x = cleanDaily(a);
  const y = cleanDaily(b);
  if (!x || !y) return x || y;
  if (x.date !== y.date) return x.date > y.date ? x : y;
  if (solvedCount(x) !== solvedCount(y)) return solvedCount(x) > solvedCount(y) ? x : y;
  if (boardCount(x) !== boardCount(y)) return boardCount(x) > boardCount(y) ? x : y;
  return totalTime(x.times) >= totalTime(y.times) ? x : y;
}

function readArchive() {
  const archive = readJSON(ARCHIVE_KEY, {});
  return archive && typeof archive === "object" && !Array.isArray(archive) ? archive : {};
}

/**
 * Keep the slot for today only: a day left in it from before midnight (unfinished, or
 * finished and kept for review) moves into the archive. Returns today's stored state, if any.
 */
function settleDailySlot(todayKey) {
  const slot = cleanDaily(readJSON(STATE_KEY, null));
  if (!slot || slot.date === todayKey) return slot;
  if (hasStartedDaily(slot)) {
    const archive = readArchive();
    archive[slot.date] = pickHexleDaily(archive[slot.date], slot);
    writeJSON(ARCHIVE_KEY, archive);
  }
  removeKey(STATE_KEY);
  return null;
}

/** A day's state from what's stored for it (if anything), with its history filled in. */
function stateFor(dateKey, stored, history) {
  const state = cleanDaily(stored);
  return withHistoryResults(state?.date === dateKey ? state : emptyDailyState(dateKey), history);
}

/** A day's progress: today's from its slot, any other day's from the archive. */
export function loadDailyState(dateKey) {
  const todayKey = getTodayKey();
  const slot = settleDailySlot(todayKey);
  return stateFor(dateKey, dateKey === todayKey ? slot : readArchive()[dateKey], loadHistory());
}

export function saveDailyState(state) {
  const todayKey = getTodayKey();
  settleDailySlot(todayKey);
  if (state.date === todayKey) writeJSON(STATE_KEY, state);
  else writeJSON(ARCHIVE_KEY, { ...readArchive(), [state.date]: state });
}

/** `state` with puzzle `index` solved as `board`, noting which map version it was solved on. */
export function markSolved(state, index, board) {
  if (state.solutions[index]) return state;
  const solutions = [...state.solutions];
  solutions[index] = board;
  const gen = [...(state.gen ?? [])];
  gen[index] = mapVersion(state.date, index);
  return { ...state, solutions, gen, draft: null };
}

/**
 * A solved puzzle's board, if it can be shown on its map: null when it wasn't saved (solved
 * before boards were kept) or was solved on a map the day's settings no longer generate.
 */
export function reviewBoard(state, index) {
  const board = state.solutions[index];
  if (!Array.isArray(board) || board.length === 0) return null;
  const gen = state.gen?.[index];
  return gen && gen !== mapVersion(state.date, index) ? null : board;
}

/* ─────────────────────────── history & stats ─────────────────────────── */
// { [dateKey]: { total, times: [ms × 3 or 5], archive?: true } }, one entry per day with at
// least the Beginner puzzles finished. `times` covers the longest finished version, so a day
// finished in Beginner and then in full is upgraded in place and never counts twice.
// `archive` marks a day only ever finished from the archive (after its day): it counts for
// everything but streaks.

export function loadHistory() {
  return readJSON(HISTORY_KEY, {});
}

const entryLength = (entry) => (Array.isArray(entry?.times) ? entry.times.length : 0);
const historyEntry = ({ total, times }, late) => ({ total, times, ...(late && { archive: true }) });

/**
 * Days finished before boards were kept (or on a device whose boards haven't synced) only
 * have their times in the history: mark those puzzles solved with an empty board, so the day
 * opens as finished (and a day with only the Beginner finished continues at puzzle 4).
 */
function withHistoryResults(state, history) {
  const entry = history[state.date];
  const count = Math.min(entryLength(entry), DAILY_COUNT);
  if (state.solutions.slice(0, count).every(Boolean)) return state;
  const solutions = [...state.solutions];
  const times = [...state.times];
  for (let i = 0; i < count; i++) {
    if (!solutions[i]) {
      solutions[i] = [];
      times[i] = Number.isFinite(entry.times[i]) ? entry.times[i] : 0;
    }
  }
  const draft = state.draft && state.draft.index < count ? null : state.draft;
  return { ...state, solutions, times, draft };
}

/**
 * Record a day's progress in the history once a version is finished. Idempotent: the first
 * result for a version wins, and finishing a longer version replaces a shorter one. Solved
 * puzzles never gain time, so the first times are the same either way. `archive`: finished
 * from the archive, so it doesn't count toward streaks (unless a version of it already did).
 */
export function recordCompletion(state, { archive = false } = {}) {
  const history = loadHistory();
  const count = finishedCount(state);
  const existing = history[state.date];
  if (count > entryLength(existing)) {
    const times = state.times.slice(0, count);
    const late = archive && (!existing || existing.archive === true);
    history[state.date] = historyEntry({ total: totalTime(times), times }, late);
    writeJSON(HISTORY_KEY, history);
  }
  return history;
}

const average = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const minimum = (arr) => (arr.length ? Math.min(...arr) : null);

/**
 * Stats for the version covering the first `count` puzzles, as seen from the results of
 * `dateKey` (today's, or an archive day's). Played and streaks are shared by both versions
 * (any day with at least the Beginner finished); streaks only count days finished on the day
 * itself, back from today. Total times only count days where this version was finished;
 * per-puzzle averages use every day that puzzle was solved.
 */
export function getHexleStats(dateKey = getTodayKey(), count = DAILY_COUNT) {
  const history = loadHistory();
  const dates = Object.keys(history).filter(
    (k) => isDateKey(k) && Number.isFinite(history[k]?.total) && entryLength(history[k]) >= BEGINNER_COUNT
  );
  const streakDays = new Set(dates.filter((k) => !history[k].archive).map(dayIndex));
  const today = dayIndex(getTodayKey());

  // Like Wordle, a streak stays alive until a full day is missed.
  let currentStreak = 0;
  const streakEnd = streakDays.has(today) ? today : today - 1;
  while (streakDays.has(streakEnd - currentStreak)) currentStreak++;

  let maxStreak = 0;
  let run = 0;
  let prev = null;
  [...streakDays].sort((a, b) => a - b).forEach((d) => {
    run = prev !== null && d === prev + 1 ? run + 1 : 1;
    maxStreak = Math.max(maxStreak, run);
    prev = d;
  });

  const entries = dates.map((k) => history[k]);
  const otherEntries = dates.filter((k) => k !== dateKey).map((k) => history[k]);
  const perPuzzle = (list, i) => list.map((e) => e.times?.[i]).filter(Number.isFinite);

  // This version's total for each day it was finished (a full day's first 3 count for Beginner).
  const versionTotals = (list) =>
    list.filter((e) => entryLength(e) >= count).map((e) => totalTime(e.times.slice(0, count)));
  const totals = versionTotals(entries);
  const otherTotals = versionTotals(otherEntries);
  const dayEntry = history[dateKey] ?? null;
  const dayTotal = entryLength(dayEntry) >= count ? totalTime(dayEntry.times.slice(0, count)) : null;
  const puzzleIndexes = Array.from({ length: count }, (_, i) => i);

  return {
    played: dates.length,
    currentStreak,
    maxStreak,
    avgTotal: average(totals),
    bestTotal: minimum(totals),
    avgPerPuzzle: puzzleIndexes.map((i) => average(perPuzzle(entries, i))),
    bestPerPuzzle: puzzleIndexes.map((i) => minimum(perPuzzle(entries, i))),
    // Averages over every *other* day, for the "vs your average" comparison.
    prevAvgPerPuzzle: puzzleIndexes.map((i) => average(perPuzzle(otherEntries, i))),
    isPersonalBest: dayTotal !== null && otherTotals.length > 0 && dayTotal < Math.min(...otherTotals),
  };
}

/* ─────────────────────────── archive calendar ─────────────────────────── */

/**
 * Every Hexle day from #1 to today, oldest first: how far each version got, and `finished`,
 * the longest version finished (5, 3 or 0).
 */
export function getArchiveDays() {
  const todayKey = getTodayKey();
  const slot = settleDailySlot(todayKey);
  const archive = readArchive();
  const history = loadHistory();
  const days = [];
  for (let date = HEXLE_EPOCH; date <= todayKey; date = addDays(date, 1)) {
    const state = stateFor(date, date === todayKey ? slot : archive[date], history);
    days.push({
      date,
      number: getHexleNumber(date),
      isToday: date === todayKey,
      finished: finishedCount(state),
      full: versionProgress(state, DAILY_COUNT),
      beginner: versionProgress(state, BEGINNER_COUNT),
    });
  }
  return days;
}

/* ─────────────────────────── sharing ─────────────────────────── */

const DIFFICULTY_EMOJI = {
  easy: "🟩",
  intermediate: "🟨",
  medium: "🟧",
  hard: "🟥",
  extreme: "🟪",
};

/** Share text for the puzzles in `times` (all 5, or the Beginner's first 3). */
export function buildShareText(dateKey, times, url, name = HEXLE_MODES.full.name) {
  const dayPuzzles = hexlePuzzlesFor(dateKey);
  const lines = [`${name} #${getHexleNumber(dateKey)} ⏱️ ${formatTime(totalTime(times))}`];
  times.forEach((t, i) => {
    lines.push(`${DIFFICULTY_EMOJI[dayPuzzles[i]?.difficulty] ?? "⬜"} ${formatTime(t)}`);
  });
  if (url) lines.push(url);
  return lines.join("\n");
}

/* ─────────────────────────── account sync helpers ─────────────────────────── */
// Everything the account stores about the Hexle: completed-day history, today's progress and
// the archive (every other day's progress).

export const HEXLE_STORAGE_KEYS = [HISTORY_KEY, STATE_KEY, ARCHIVE_KEY];

function cleanHistory(history) {
  const out = {};
  if (!history || typeof history !== "object") return out;
  Object.entries(history).forEach(([date, entry]) => {
    if (isDateKey(date) && Number.isFinite(entry?.total) && Array.isArray(entry.times)) {
      out[date] = historyEntry({ total: entry.total, times: entry.times.slice(0, DAILY_COUNT) }, entry.archive === true);
    }
  });
  return out;
}

/**
 * Union of two histories. For a day in both, the longer entry wins (full beats Beginner),
 * else `primary`; the day stays a streak day if either side finished it on the day itself.
 */
export function mergeHexleHistory(primary, secondary) {
  const merged = cleanHistory(secondary);
  Object.entries(cleanHistory(primary)).forEach(([date, entry]) => {
    const other = merged[date];
    const longer = entryLength(entry) >= entryLength(other) ? entry : other;
    merged[date] = historyEntry(longer, entry.archive && (!other || other.archive));
  });
  return merged;
}

/**
 * Merge two sides' progress ({ daily, archive }), keeping every day either has (the
 * further-along state wins, else `primary`'s). `daily` is the newest day — what the account's
 * hexle_daily column has always held — and `archive` every other day.
 */
export function mergeHexleProgress(primary, secondary) {
  const days = {};
  const add = (raw) => {
    const state = cleanDaily(raw);
    if (state && hasStartedDaily(state)) days[state.date] = pickHexleDaily(days[state.date], state);
  };
  [primary, secondary].forEach(({ daily, archive }) => {
    add(daily);
    if (archive && typeof archive === "object") Object.values(archive).forEach(add);
  });
  const newest = pickHexleDaily(primary.daily, secondary.daily);
  const daily = newest ? days[newest.date] ?? newest : null;
  if (daily) delete days[daily.date];
  return { daily, archive: days };
}

/** How this device stores merged progress: today's in its slot, every other day in the archive. */
export function deviceProgress({ daily, archive }, todayKey = getTodayKey()) {
  if (!daily || daily.date === todayKey) return { daily, archive };
  if (!hasStartedDaily(daily)) return { daily: null, archive };
  return { daily: null, archive: { ...archive, [daily.date]: pickHexleDaily(archive[daily.date], daily) } };
}

export function readLocalHexle() {
  settleDailySlot(getTodayKey());
  return { history: loadHistory(), daily: readJSON(STATE_KEY, null), archive: readArchive() };
}

export function writeLocalHexle({ history, daily, archive }) {
  if (history) writeJSON(HISTORY_KEY, history);
  if (daily) writeJSON(STATE_KEY, daily);
  if (archive) writeJSON(ARCHIVE_KEY, archive);
}
