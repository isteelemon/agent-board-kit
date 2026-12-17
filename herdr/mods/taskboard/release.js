// Released tasks and the hand-out (TASK-83). Pure: no Herdr calls.
//
// claim.py --release gives a task back to the ready column and adds the label released-<agent>; its next-task pick
// then never gives that task to the same agent again. Both releases carry it: an agent that can't finish a task, and
// the board after a failed start. Without it the auto hand-out handed the task straight back to the agent that had
// just released it, which released it again, in a loop (TASK-75 bounced four times in five minutes).
// The board follows the same rule:
//   - the auto hand-out and "Hand out next" only ask a free agent that has a ready task it may get, so the releaser,
//     often the first free agent, no longer blocks the others (and claim.py isn't run every tick for nothing);
//   - "Hand out" on one card prefers an agent that didn't release it, else the releaser (claim.py --task claims it
//     for anyone: a hand-out by name is the owner's choice);
//   - the owner moving a card to the ready column (→ Ready, Send back) clears the marks: a fresh start for everyone.

export const RELEASED = "released-";

const lower = (v) => String(v ?? "").toLowerCase();
const isMark = (l) => lower(l).startsWith(RELEASED);

// the agents that released task t (addresses, lowercase)
export const releasedBy = (t) => (t?.labels ?? []).filter(isMark).map((l) => lower(l).slice(RELEASED.length));

// true when the next-task pick may give task t to agent address (claim.py released_by, inverted)
export const mayGet = (t, address) => !releasedBy(t).includes(lower(address));

// free agents ({ address, ... }) in hand-out order for one named task: those that didn't release it first
export const agentsFor = (agents, t) => [...agents.filter((a) => mayGet(t, a.address)), ...agents.filter((a) => !mayGet(t, a.address))];

// the first free agent that may get one of the free tasks from the next-task pick; null when there is none
export const agentWithWork = (agents, freeTasks) => agents.find((a) => freeTasks.some((t) => mayGet(t, a.address))) ?? null;

// backlog task edit arguments that clear the marks, for a move into the ready column by the owner; [] without marks
export function clearMarks(t) {
  const marks = (t?.labels ?? []).filter(isMark).map(String);
  return marks.length ? ["--remove-label", marks.join(",")] : [];
}

// TASK-68: from the moment an agent is chosen for a hand-out until its restart (or send) ends, success or failure,
// it is marked in the shared key taskboard.handingOut ({address: at}, main.js handOut). The strip's auto hand-out
// and the board's "Hand out" run as two Taskboard instances with their own this.busy/this.cooling, so without this
// a click on one side during the other's restart (data.js restartClaude, up to tens of seconds) could pick the same
// agent a second time. data.js available() calls this to exclude a marked agent.
export const isRestarting = (address, restarting) => !!(restarting && restarting[address]);
