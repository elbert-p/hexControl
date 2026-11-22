"use client";
// Named worker channels. A new request on a busy channel terminates the old worker
// (engine calls are synchronous, so termination is the only way to cancel) and starts fresh.
import { useCallback, useEffect, useRef } from "react";

function createWorker() {
  return new Worker(new URL("./labWorker.js", import.meta.url));
}

export function useLabWorkers() {
  const channels = useRef({});

  const cancel = useCallback((name) => {
    const ch = channels.current[name];
    if (ch?.busy) {
      ch.worker.terminate();
      ch.reject?.(Object.assign(new Error("cancelled"), { cancelled: true }));
      channels.current[name] = null;
    }
  }, []);

  const run = useCallback(
    (name, type, payload, { onProgress } = {}) => {
      cancel(name);
      let ch = channels.current[name];
      if (!ch) {
        ch = { worker: createWorker(), busy: false, seq: 0 };
        channels.current[name] = ch;
      }
      const id = ++ch.seq;
      return new Promise((resolve, reject) => {
        ch.busy = true;
        ch.reject = reject;
        ch.worker.onmessage = (e) => {
          const d = e.data;
          if (d.id !== id) return;
          if ("progress" in d) {
            onProgress?.(d.progress);
            return;
          }
          ch.busy = false;
          ch.reject = null;
          if (d.error) reject(new Error(d.error));
          else resolve(d.result);
        };
        ch.worker.onerror = (err) => {
          ch.busy = false;
          channels.current[name] = null;
          reject(err instanceof Error ? err : new Error(err?.message || "worker error"));
        };
        ch.worker.postMessage({ id, type, payload });
      });
    },
    [cancel]
  );

  useEffect(() => {
    const chs = channels.current;
    return () => Object.values(chs).forEach((c) => c?.worker.terminate());
  }, []);

  return { run, cancel };
}

export const isCancel = (err) => !!err?.cancelled;
