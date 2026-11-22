"use client";
// Player-dependent metrics (effort, solve rate, reasoning profile) for any map, cached per
// player settings and computed in background workers. The editor's predicted stars, the Batch
// tab and the ratings model all read from here, so the same map always gets the same numbers,
// and everything refreshes when you save a new tuned player.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hashString } from "../app/seededRandom.js";
import { isCancel } from "./useLabWorkers";
import { PLAYER_SIM } from "./engine/analyze";

const CHUNK = 4;
const MAX_SAVED = 4000;

export function playerKey(player) {
  const keys = Object.keys(player ?? {})
    .filter((k) => k !== "preset")
    .sort();
  return "p" + PLAYER_SIM.version + "-" + hashString(JSON.stringify(keys.map((k) => [k, player[k]]))).toString(36);
}

const storageKey = (pkey) => `hexlab:pm:${pkey}`;
function loadSaved(pkey) {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(storageKey(pkey)) || "{}")));
  } catch {
    return new Map();
  }
}

export function usePlayerMetrics(run, cancel, player, { workers = 2 } = {}) {
  const pkey = useMemo(() => playerKey(player), [player]);
  const st = useRef(null);
  const [version, setVersion] = useState(0);
  const [queued, setQueued] = useState(0);

  if (!st.current || st.current.key !== pkey) {
    st.current = { key: pkey, map: typeof window === "undefined" ? new Map() : loadSaved(pkey), queue: [], pending: new Set(), slots: new Array(workers).fill(false), saveTimer: null };
  }

  const save = useCallback(() => {
    const s = st.current;
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(() => {
      try {
        const entries = [...s.map.entries()].slice(-MAX_SAVED);
        localStorage.setItem(storageKey(s.key), JSON.stringify(Object.fromEntries(entries)));
      } catch {
        /* storage full or unavailable: the in-memory cache still works */
      }
    }, 800);
  }, []);

  const pump = useCallback(() => {
    const s = st.current;
    for (let slot = 0; slot < s.slots.length; slot++) {
      if (s.slots[slot] || !s.queue.length) continue;
      const items = s.queue.splice(0, CHUNK);
      s.slots[slot] = true;
      const key = s.key;
      run(`pm${slot}`, "playerMetrics", { items, player }, {
        onProgress: (pr) => {
          if (st.current.key !== key) return;
          st.current.map.set(pr.id, pr.metrics);
          st.current.pending.delete(pr.id);
          setVersion((v) => v + 1);
        },
      })
        .catch((e) => {
          if (!isCancel(e)) console.error(e);
        })
        .finally(() => {
          if (st.current.key !== key) return;
          // anything the worker didn't report (error) stops counting as pending
          for (const it of items) if (!st.current.map.has(it.id)) st.current.pending.delete(it.id);
          st.current.slots[slot] = false;
          setQueued(st.current.queue.length + st.current.pending.size);
          save();
          pump();
        });
    }
    setQueued(s.queue.length + s.pending.size);
  }, [run, player, save]);

  // new player → drop work for the old one
  useEffect(() => {
    for (let slot = 0; slot < workers; slot++) cancel(`pm${slot}`);
    setVersion((v) => v + 1);
    setQueued(0);
  }, [pkey, workers, cancel]);

  /** items: [{ id, mapData, regionSize, colorToWin }]; `front` puts them ahead of the queue. */
  const request = useCallback(
    (items, { front = false } = {}) => {
      const s = st.current;
      const fresh = items.filter((it) => it?.id && it.regionSize <= 8 && !s.map.has(it.id) && !s.pending.has(it.id));
      if (!fresh.length) return;
      for (const it of fresh) s.pending.add(it.id);
      const slim = fresh.map(({ id, mapData, regionSize, colorToWin }) => ({ id, mapData, regionSize, colorToWin: colorToWin ?? 1 }));
      s.queue = front ? [...slim, ...s.queue] : [...s.queue, ...slim];
      pump();
    },
    [pump]
  );

  const get = useCallback((id) => st.current.map.get(id), []);
  const has = useCallback((id) => st.current.map.has(id), []);
  return useMemo(() => ({ key: pkey, get, has, request, queued, version }), [pkey, get, has, request, queued, version]);
}

/** Saved metrics with the current player's numbers on top (null → still computing). */
export function mergeMetrics(pm, id, metrics) {
  if (!pm.has(id)) return null;
  const live = pm.get(id);
  return live ? { ...metrics, ...live } : metrics ?? null;
}
