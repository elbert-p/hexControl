// Client for the dev-only /api/lab file store.
const BASE = "/api/lab";

async function req(path, opts) {
  const res = await fetch(`${BASE}/${path}`, { cache: "no-store", ...opts });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}
const body = (data) => ({ body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });

export const labApi = {
  get: (kind) => req(kind),
  put: (kind, data) => req(kind, { method: "PUT", ...body(data) }),
  rate: (item) => req("ratings", { method: "POST", ...body(item) }),
  saveFinds: (items) => req("finds", { method: "POST", ...body({ items }) }),
  batches: () => req("batches"),
  batch: (name) => req(`batches/${encodeURIComponent(name)}`),
};
