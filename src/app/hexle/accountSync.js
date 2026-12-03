// src/app/hexle/accountSync.js
// Keeps the signed-in account's Hexle data (profiles.hexle_history / hexle_daily /
// hexle_archive) in step with this device. Kept separate from the main profile upsert so
// that if the columns don't exist yet, the existing level-progress sync keeps working.

import { supabase } from "../../supabaseClient";
import {
  deviceProgress,
  mergeHexleHistory,
  mergeHexleProgress,
  readLocalHexle,
  writeLocalHexle,
} from "./daily";

let columnsMissing = false;
// hexle_archive was added after the other columns: until it exists, the archive stays on
// each device and everything else still syncs.
let archiveColumnMissing = false;

const isMissingColumn = (error) => error.code === "42703" || /column/i.test(error.message || "");

/** JSON with sorted object keys, so data that only differs in key order (jsonb reorders them) is equal. */
const canonical = (value) =>
  JSON.stringify(value ?? null, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v
  );
const same = (a, b) => canonical(a) === canonical(b);

async function fetchAccountHexle(userId) {
  const columns = `hexle_history, hexle_daily${archiveColumnMissing ? "" : ", hexle_archive"}`;
  const { data, error } = await supabase.from("profiles").select(columns).eq("id", userId).maybeSingle();
  if (error) {
    if (!archiveColumnMissing && isMissingColumn(error) && /hexle_archive/.test(error.message || "")) {
      archiveColumnMissing = true;
      console.warn("[hexle] profiles.hexle_archive is missing: the archive is only kept on this device.");
      return fetchAccountHexle(userId);
    }
    if (isMissingColumn(error)) columnsMissing = true;
    console.warn("[hexle] Could not read account Hexle data:", error.message);
    return null;
  }
  return {
    history: data?.hexle_history || {},
    daily: data?.hexle_daily || null,
    archive: data?.hexle_archive || {},
  };
}

/**
 * Merge account ⇄ device Hexle data and save the result to both sides.
 * `applyDaily`: also overwrite this device's in-progress day if the account's is further
 * along (done on load / sign-in, not while a game might be running in this tab).
 * Returns true if this device's localStorage changed.
 */
export async function syncHexleWithAccount(user, { applyDaily = false } = {}) {
  if (!user || columnsMissing) return false;
  try {
    const remote = await fetchAccountHexle(user.id);
    if (!remote) return false;
    const local = readLocalHexle();

    // Account wins for a day recorded on both (it was saved first).
    const history = mergeHexleHistory(remote.history, local.history);
    const progress = mergeHexleProgress(remote, local);
    const onDevice = deviceProgress(progress);

    let localChanged = false;
    if (!same(history, local.history)) {
      writeLocalHexle({ history });
      localChanged = true;
    }
    if (!same(onDevice.archive, local.archive)) {
      writeLocalHexle({ archive: onDevice.archive });
      localChanged = true;
    }
    if (applyDaily && onDevice.daily && !same(onDevice.daily, local.daily)) {
      writeLocalHexle({ daily: onDevice.daily });
      localChanged = true;
    }

    // Only send what changed: the archive can get large.
    const changes = {};
    if (!same(history, remote.history)) changes.hexle_history = history;
    if (!same(progress.daily, remote.daily)) changes.hexle_daily = progress.daily;
    if (!archiveColumnMissing && !same(progress.archive, remote.archive)) {
      changes.hexle_archive = progress.archive;
    }
    if (Object.keys(changes).length > 0) {
      const { error } = await supabase.from("profiles").upsert({ id: user.id, email: user.email, ...changes });
      if (error) console.warn("[hexle] Could not save Hexle data to account:", error.message);
    }
    return localChanged;
  } catch (err) {
    console.warn("[hexle] Account sync failed:", err);
    return false;
  }
}
