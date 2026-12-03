// Client for the dev-only /api/lab file store (lab-data/saved.json).
export async function loadSaved() {
  const res = await fetch("/api/lab/saved", { cache: "no-store" });
  if (!res.ok) throw new Error(`saved: ${res.status}`);
  return res.json();
}

export async function storeSaved(items) {
  const res = await fetch("/api/lab/saved", { method: "PUT", body: JSON.stringify(items), headers: { "Content-Type": "application/json" } });
  if (!res.ok) throw new Error(`saved: ${res.status}`);
}
