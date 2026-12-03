// Dev-only file API for the puzzle lab: GET/PUT /api/lab/saved ↔ lab-data/saved.json.
import { promises as fs } from "fs";
import path from "path";

const FILE = path.join(process.cwd(), "lab-data", "saved.json");

const json = (data, status = 200) => Response.json(data, { status });
const blocked = async (params) => {
  if (process.env.NODE_ENV !== "development") return json({ error: "lab is dev-only" }, 404);
  const [kind] = (await params).slug;
  return kind === "saved" ? null : json({ error: "unknown" }, 404);
};

export async function GET(_req, { params }) {
  const no = await blocked(params);
  if (no) return no;
  try {
    return json(JSON.parse(await fs.readFile(FILE, "utf8")));
  } catch {
    return json([]);
  }
}

export async function PUT(req, { params }) {
  const no = await blocked(params);
  if (no) return no;
  const items = await req.json();
  if (!Array.isArray(items)) return json({ error: "expected an array" }, 400);
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE + ".tmp", JSON.stringify(items, null, 1));
  await fs.rename(FILE + ".tmp", FILE);
  return json({ ok: true, count: items.length });
}
