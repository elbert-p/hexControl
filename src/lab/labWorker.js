// Web Worker: runs the solver and Reduce off the main thread.
import { solveMap } from "./engine/solver.js";
import { reduce } from "./engine/reduce.js";

self.onmessage = ({ data: { id, type, payload } }) => {
  try {
    let result;
    if (type === "solve") result = solveMap(payload);
    else if (type === "reduce") result = reduce(payload, { onProgress: (progress) => self.postMessage({ id, progress }) });
    else throw new Error(`unknown job ${type}`);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: String(err?.stack || err) });
  }
};
