// Empty tabs and finished terminal history. Pure rules and an injected hc runner; no Herdr imports.
export const TAB_SWEEP_MINUTES = 5;
export const DEFAULT_FINISHED_MINUTES = 24 * 60;

export function ageMinutes(v, fallback) {
  const n = typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 && n <= 30 * 24 * 60 ? n : fallback;
}

// Missing terminals are meaningful only after that machine's layout has loaded.
export function readyTabs(spaceList, machineList) {
  const ready = new Set((machineList ?? []).filter((m) => m.layout === "ready").map((m) => m.name));
  return (spaceList ?? []).filter((s) => ready.has(s.machine)).flatMap((s) => s.tabs ?? []);
}

// Preserve page/mixed tabs, selected tabs in every space, and unknown pane snapshots.
// A truly empty tab (zero panes) counts too. Looking at it resets its grace period.
export function planTabSweep(tabs, paneList, liveAddresses, records, now, graceMs, shown) {
  const next = {};
  const toClose = [];
  for (const t of tabs ?? []) {
    const here = (paneList ?? []).filter((p) => p.tab === t.id);
    if (t.active || t.id === shown || here.some((p) => p.mod || !p.terminal)
        || here.some((p) => liveAddresses.has(p.terminal)) || here.length !== t.panes) continue;
    const old = records?.[t.id];
    const since = Number.isFinite(old) && old <= now ? old : now;
    next[t.id] = since;
    if (now - since >= graceMs) toClose.push(t.id);
  }
  return { toClose, records: next };
}

export function staleFinished(terminals, ageMs, now) {
  return (terminals ?? [])
    .filter((t) => t.state === "finished" && typeof t.address === "string"
      && Number.isFinite(t.finished_ms) && t.finished_ms >= 0 && now - t.finished_ms >= ageMs)
    .map((t) => t.address);
}

async function json(hc, args) {
  const r = await hc(args);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `hc exited ${r.code}`).trim());
  return JSON.parse(r.stdout);
}

// CLI ls omits finished_ms: get each finished record before deciding its age.
// No kill, never interpret agent status "done" as terminal state "finished".
export async function sweepFinished(hc, ageMs, now, protectedAddresses) {
  const list = await json(hc, ["ls", "--all", "--json"]);
  if (!Array.isArray(list.terminals)) throw new Error("hc ls lacks terminals");
  const removed = [];
  const errors = [];
  for (const t of list.terminals) {
    if (t.state !== "finished" || typeof t.address !== "string" || protectedAddresses().has(t.address)) continue;
    let operation = "get";
    try {
      const detail = await json(hc, ["get", "--json", t.address]);
      if (detail.address !== t.address || !staleFinished([detail], ageMs, now).length
          || protectedAddresses().has(t.address)) continue;
      operation = "rm";
      const r = await hc(["rm", t.address]); // core refuses a terminal that became live again
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || `hc rm exited ${r.code}`).trim());
      removed.push(t.address);
    } catch (e) { errors.push(`${t.address} (${operation}): ${e.message ?? e}`); }
  }
  if (errors.length) throw new Error(errors.join("; "));
  return removed;
}
