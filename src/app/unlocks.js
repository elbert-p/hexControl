// Which levels a player can open. Shared by Level Select (what can be clicked) and the
// puzzle page (what a direct link may load), so the two can't disagree.

export function hexKey(q, r, s) {
  return `${q},${r},${s}`;
}

const DIRECTIONS = [
  [1, 0, -1],
  [1, -1, 0],
  [0, -1, 1],
  [-1, 0, 1],
  [-1, 1, 0],
  [0, 1, -1],
];

function neighborKeys({ q, r, s }) {
  return DIRECTIONS.map(([dq, dr, ds]) => hexKey(q + dq, r + dr, s + ds));
}

// The "?" level stays hidden until all of these are completed.
const MYSTERY_PREREQS = ["6", "7", "9", "11", "13"];

export function isVisible(puzzle, completed) {
  return (
    puzzle.id !== "?" ||
    completed.includes("?") ||
    MYSTERY_PREREQS.every((id) => completed.includes(id))
  );
}

/**
 * A visible level is playable when it's completed or next to a completed level.
 * With nothing completed, only the first level (Level 0) is.
 */
export function isUnlocked(puzzle, completed, puzzles) {
  if (!isVisible(puzzle, completed)) return false;
  if (completed.includes(puzzle.id)) return true;

  const completedKeys = new Set(
    puzzles.filter((p) => completed.includes(p.id)).map((p) => hexKey(p.q, p.r, p.s))
  );
  if (completedKeys.size === 0) return puzzle.id === puzzles[0].id;
  return neighborKeys(puzzle).some((k) => completedKeys.has(k));
}
