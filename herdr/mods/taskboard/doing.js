// What each agent works on, for the office's task bubble. Pure: no Herdr calls.
//
// shared key taskboard.doing = { [address]: "TASK-n · few title keywords" }, written by the strip part:
//   - a worker holding a board task (assignee @<address>, status in_progress),
//   - the reviewer during its round: "Review TASK-n · keywords",
//   - the manager during a messages round: "Agent_Comms".
// Only the task, never thinking steps or tool activity. The office shows it as a quiet bubble over the agent; its
// own "needs your OK" bubble for a blocked agent wins.

const STOP = new Set(["a", "an", "the", "of", "for", "to", "in", "on", "at", "and", "or", "with", "by", "from", "each",
  "its", "it", "is", "be", "what", "which", "that", "this", "into", "as", "per", "via"]);
export const KEYWORDS_MAX = 24;

// "Office view: task bubble above each agent (what it works on)" -> "Office view task bubble"
export function keywords(title, max = KEYWORDS_MAX) {
  const words = String(title ?? "").replace(/\([^)]*\)/g, " ").replace(/[:;,.!?"'`]/g, " ").split(/\s+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  let out = "";
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > max) break;
    out = next;
  }
  return out || words[0]?.slice(0, max) || "";
}

const line = (prefix, t) => { const k = t ? keywords(t.title) : ""; return k ? `${prefix} · ${k}` : prefix; };

// tasks: the board; review: the strip's reviewer round {id, agent} or null; round: the manager's {agent} or null;
// inProgress: the name of the in_progress status (config `statuses`)
export function planDoing(tasks, review, round, inProgress) {
  const doing = {};
  for (const t of tasks) {
    const who = (t.assignees ?? [])[0]?.replace(/^@/, "");
    if (who && t.status === inProgress && !doing[who]) doing[who] = line(t.id, t);
  }
  if (review?.agent) doing[review.agent] = line(`Review ${review.id}`, tasks.find((t) => t.id === review.id));
  if (round?.agent) doing[round.agent] = "Agent_Comms";
  return doing;
}
