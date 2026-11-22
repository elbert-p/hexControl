// Editor document + undo history + small persistence helpers.
import { hashString } from "../app/seededRandom.js";

/** doc = { name, regionSize, colorToWin, cells: [{q, r, color}], locks: { "q,r": color } } */
export function makeDoc({ name = "Untitled", regionSize = 7, colorToWin = 1, cells = [], locks = {} } = {}) {
  return { name, regionSize, colorToWin, cells: cells.map(({ q, r, color }) => ({ q, r, color })), locks: { ...locks } };
}

export function docFromPuzzle(p) {
  return makeDoc({ name: `#${p.id}`, regionSize: p.regionSize, colorToWin: p.colorToWin ?? 1, cells: p.mapData });
}

export const toMapData = (cells) => cells.map(({ q, r, color }) => ({ q, r, s: -q - r, color }));

export function mapSignature(doc) {
  const cells = doc.cells
    .map((c) => `${c.q},${c.r},${c.color}`)
    .sort()
    .join(";");
  return `${doc.regionSize}|${doc.colorToWin}|${cells}`;
}

/** Stable id for a map (ratings are keyed by it). */
export function mapId(mapData, regionSize, colorToWin) {
  const sig = mapSignature({ regionSize, colorToWin, cells: mapData });
  return "m" + hashString(sig).toString(36) + hashString(sig + "#").toString(36);
}

export function historyReducer(state, action) {
  switch (action.type) {
    case "set":
      return { past: [...state.past.slice(-199), state.present], present: action.doc, future: [] };
    case "replace":
      return { ...state, present: action.doc };
    case "edit": {
      // fn(present) → next doc; transient edits (drag) don't add history entries
      const next = action.fn(state.present);
      if (!next || next === state.present) return state;
      if (action.transient) return { ...state, present: next };
      return { past: [...state.past.slice(-199), state.present], present: next, future: [] };
    }
    case "undo":
      if (!state.past.length) return state;
      return { past: state.past.slice(0, -1), present: state.past[state.past.length - 1], future: [state.present, ...state.future] };
    case "redo":
      if (!state.future.length) return state;
      return { past: [...state.past, state.present], present: state.future[0], future: state.future.slice(1) };
    default:
      return state;
  }
}

export function loadLocal(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
export function saveLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full / private mode */
  }
}

/** puzzleData.js-style entry, ready to paste. */
export function puzzleSnippet(doc, { id = "NEW", difficulty = "hard", q = 0, r = 0 } = {}) {
  const md = toMapData(doc.cells)
    .map((c) => `{q:${c.q},r:${c.r},s:${c.s},color:${c.color}}`)
    .join(",");
  return `{
  id: "${id}",
  q: ${q},
  r: ${r},
  s: ${-q - r},
  difficulty: "${difficulty}",
  mapData: [${md}],
  colorToWin: ${doc.colorToWin},
  regionSize: ${doc.regionSize},
},`;
}
