// The Waiting limit (TASK-95). Pure: no Herdr calls.
//
// A board worker that needs the owner sets its task to Waiting and stops, but keeps the task, so the hand-out never
// gives it new work. The strip therefore watches Waiting tasks that a non-manager agent holds:
//   - shared key taskboard.waiting = { "TASK-n": { agent, since, nudged? } }: the moment the strip first saw the task
//     held in Waiting (Backlog.md has no "entered Waiting at"), and when it nudged the agent. The record goes when the
//     task leaves Waiting or loses its assignee; a later Waiting episode starts a new clock (planWaiting).
//   - shared key taskboard.waitLimit = minutes: set in the strip's input field, default from the kit config
//     (`waiting_limit_minutes`, 5).
//   - with Manager on, once the limit has passed and the agent rests (not working / blocked), it gets ONE prompt per
//     episode (dueNudges, nudgePrompt): write a hand-over summary into the notes, then `claim.py --park TASK-n`.

export const DEFAULT_LIMIT_MIN = 5;
export const LIMIT_MAX_MIN = 24 * 60;

const addr = (t) => (t.assignees ?? [])[0]?.replace(/^@/, "") ?? null;

// the strip's input text -> whole minutes (1..LIMIT_MAX_MIN), or null when it isn't one
export function parseLimit(text) {
  const s = String(text ?? "").trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= LIMIT_MAX_MIN ? n : null;
}

// the limit in effect: the shared value if it is valid, else the config default, else DEFAULT_LIMIT_MIN
export const effectiveLimit = (shared, cfgDefault) => parseLimit(shared) ?? parseLimit(cfgDefault) ?? DEFAULT_LIMIT_MIN;

// tasks: the board; records: the shared record; waiting: the name of the waiting status; managers: addresses of the
// manager agents (never nudged); now: ms. -> the new records (a fresh object; records itself is not changed).
// A record whose agent changed (the task was handed to someone else while Waiting) starts over.
export function planWaiting(tasks, records, waiting, managers, now) {
  const out = {};
  const skip = new Set((managers ?? []).map((m) => String(m).toLowerCase()));
  for (const t of tasks) {
    const who = addr(t);
    if (t.status !== waiting || !who || skip.has(who.toLowerCase())) continue;
    const old = records?.[t.id];
    out[t.id] = old && old.agent === who ? old : { agent: who, since: now };
  }
  return out;
}

// agents: agentList entries ({address, status}); limitMin: minutes. -> [{ id, agent }] to nudge now: limit passed,
// not nudged yet, the agent rests (idle / done, so not working or blocked)
export function dueNudges(records, agents, limitMin, now) {
  const due = [];
  for (const [id, r] of Object.entries(records ?? {})) {
    if (r.nudged || now - r.since < limitMin * 60000) continue;
    const a = (agents ?? []).find((x) => x.address === r.agent);
    if (a && (a.status === "idle" || a.status === "done")) due.push({ id, agent: r.agent });
  }
  return due;
}

// the record with the nudge marked
export const markNudged = (records, id, now) => (records?.[id] ? { ...records, [id]: { ...records[id], nudged: now } } : records);

// "waiting 7m" / "waiting 1h 05m" for the card
export function waitedText(since, now) {
  const m = Math.max(0, Math.floor((now - since) / 60000));
  return m < 60 ? `waiting ${m}m` : `waiting ${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

// the one-line prompt for hc send (no line breaks: hc send types it as one message)
// claim: the full command that runs claim.py (python -I <board>/tools/claim.py); bare claim.py when not given
export const nudgePrompt = (id, waiting, agent, claim = "claim.py") =>
  `Waiting limit: ${id} has been in ${waiting} for a while and holds you. Append a hand-over summary to its notes ` +
  `(what is done, what is open, the exact question for the owner, branch and worktree), then run: ` +
  `${claim} --agent ${agent} --park ${id}. After that, stop.`;
