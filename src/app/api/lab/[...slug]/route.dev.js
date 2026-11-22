// Dev-only file API for the puzzle lab. Reads/writes JSON under ./lab-data:
//   ratings.json   your star ratings (+ metrics) — used to fit the taste model
//   settings.json  tuned mock-player parameters (shared with the batch script)
//   drafts.json    saved editor maps
//   gen-config.json generator settings exported for `npm run lab:batch`
//   batches/*.json  batch script output
import { promises as fs } from "fs";
import path from "path";

const ROOT = path.join(process.cwd(), "lab-data");
const FILES = {
  ratings: "ratings.json",
  settings: "settings.json",
  drafts: "drafts.json",
  "gen-config": "gen-config.json",
};

const json = (data, status = 200) => Response.json(data, { status });
const guard = () =>
  process.env.NODE_ENV === "development"
    ? null
    : json({ error: "lab is dev-only" }, 404);

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}
async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(data, null, 1));
  await fs.rename(tmp, file);
}
const safeName = (s) => String(s).replace(/[^a-zA-Z0-9._-]/g, "");
// serialize read-modify-write updates (parallel search workers can post finds at the same time)
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn, fn));

export async function GET(_req, { params }) {
  const blocked = guard();
  if (blocked) return blocked;
  const [kind, name] = (await params).slug;
  if (kind === "batches") {
    const dir = path.join(ROOT, "batches");
    if (!name) {
      let files = [];
      try {
        files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
      } catch {
        /* none yet */
      }
      const list = await Promise.all(
        files.map(async (f) => {
          const stat = await fs.stat(path.join(dir, f));
          const data = await readJson(path.join(dir, f), null);
          return {
            name: f.replace(/\.json$/, ""),
            count: data?.items?.length ?? 0,
            target: data?.target ?? null,
            done: !!data?.done,
            createdAt: data?.createdAt ?? null,
            mtime: stat.mtimeMs,
          };
        }),
      );
      return json(list.sort((a, b) => b.mtime - a.mtime));
    }
    const data = await readJson(path.join(dir, safeName(name) + ".json"), null);
    return data ? json(data) : json({ error: "not found" }, 404);
  }
  if (FILES[kind]) {
    const fallback = kind === "settings" || kind === "gen-config" ? {} : [];
    return json(await readJson(path.join(ROOT, FILES[kind]), fallback));
  }
  return json({ error: "unknown" }, 404);
}

export async function PUT(req, { params }) {
  const blocked = guard();
  if (blocked) return blocked;
  const [kind] = (await params).slug;
  if (!FILES[kind]) return json({ error: "unknown" }, 404);
  await writeJson(path.join(ROOT, FILES[kind]), await req.json());
  return json({ ok: true });
}

/**
 * POST /api/lab/ratings  { id, ... }   → upsert one rating (rating: null removes it)
 * POST /api/lab/finds    { items }     → append Lab search results to batches/finds-lab-<date>.json
 */
export async function POST(req, { params }) {
  const blocked = guard();
  if (blocked) return blocked;
  const [kind] = (await params).slug;
  if (kind === "finds") {
    const { items = [] } = await req.json();
    return serial(async () => {
      const name = `finds-lab-${new Date().toISOString().slice(0, 10)}`;
      const file = path.join(ROOT, "batches", name + ".json");
      const batch = await readJson(file, {
        name,
        createdAt: new Date().toISOString(),
        done: true,
        keep: "maps returned by Find maps in the Lab",
        items: [],
      });
      const have = new Set(batch.items.map((it) => it.id));
      for (const it of items)
        if (!have.has(it.id))
          batch.items.push({ ...it, index: batch.items.length + 1 });
      batch.target = batch.items.length;
      await writeJson(file, batch);
      return json({ ok: true, count: batch.items.length, name });
    });
  }
  if (kind !== "ratings") return json({ error: "unknown" }, 404);
  const item = await req.json();
  return serial(async () => {
    const file = path.join(ROOT, FILES.ratings);
    const all = await readJson(file, []);
    const idx = all.findIndex((r) => r.id === item.id);
    if (item.rating == null) {
      if (idx >= 0) all.splice(idx, 1);
    } else if (idx >= 0) all[idx] = { ...all[idx], ...item, ts: Date.now() };
    else all.push({ ...item, ts: Date.now() });
    await writeJson(file, all);
    return json({ ok: true, count: all.length });
  });
}
