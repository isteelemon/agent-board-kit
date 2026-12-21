// Stale In Progress holders: flag, never reassign unfinished work automatically.
// A successful core snapshot is required: agent status "done" is not terminal "finished".
export const STALE_CLAIM_MINUTES = 5;
const holder = (t) => (t.assignees ?? [])[0]?.replace(/^@/, "") ?? null;

export function planStaleClaims(tasks, terminals, records, working, now, graceMs) {
  if (!Array.isArray(terminals) || terminals.some((t) => !t || typeof t.address !== "string"
      || !["live", "finished"].includes(t.state))) throw new Error("hc ls lacks a complete terminal snapshot");
  const states = new Map(terminals.map((t) => [t.address, t.state]));
  const next = {};
  for (const t of tasks) {
    const agent = holder(t);
    if (t.archived || t.status !== working || !agent || (t.assignees ?? []).length !== 1) continue;
    const state = states.get(agent);
    if (state === "live") continue;
    const reason = state === "finished" ? "terminal finished" : "terminal missing from core snapshot";
    const old = records?.[t.id];
    const r = old?.agent === agent && Number.isFinite(old.since) && old.since <= now
      ? { ...old, reason } : { agent, reason, since: now };
    r.flagged = now - r.since >= graceMs;
    next[t.id] = r;
  }
  return next;
}

// Injected IO keeps tests off the live board. Re-read each card before appending its one-time episode note.
export async function flagStaleClaims(hc, readTask, appendNote, tasks, records, working, now, graceMs) {
  const result = await hc(["ls", "--all", "--json"]);
  if (result.code !== 0) throw new Error((result.stderr || result.stdout || "hc ls failed").trim());
  const next = planStaleClaims(tasks, JSON.parse(result.stdout).terminals, records, working, now, graceMs);
  for (const [id, r] of Object.entries(next)) {
    if (!r.flagged || r.noted) continue;
    try {
      const current = await readTask(id);
      if (!current || current.archived || current.status !== working || holder(current) !== r.agent
          || (current.assignees ?? []).length !== 1) { delete next[id]; continue; }
      await appendNote(id, `Stale holder @${r.agent}: ${r.reason}; observed unavailable since ` +
        `${new Date(r.since).toISOString()}, grace ${graceMs / 60000} minutes. ` +
        "Flagged for owner review; status and assignee preserved. Release explicitly if appropriate.");
      r.noted = true;
    } catch (e) {
      const error = new Error(`stale holder note ${id}: ${e.message ?? e}`);
      error.records = next; // keep flags and successful notes; retry the failed note without another grace
      throw error;
    }
  }
  return next;
}
