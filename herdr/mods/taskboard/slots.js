// Which cards are free to claim, and the one Opus slot. Pure helpers (no herdr import) so tests/slots.test.mjs can run
// them under plain node; data.js re-exports them.
export const isIn = (cfg, t, key) => t.status === cfg.statuses[key];
// a task an agent holds: In Progress or Waiting
export const isHeld = (cfg, t) => isIn(cfg, t, "in_progress") || isIn(cfg, t, "waiting");

// free = what claim.py would take: in Ready for Agent, dependencies done, nobody holds it, not a story card (label jira)
// tasks (optional): the board's tasks; with them a model-opus task is not free while the Opus slot is taken (claim.py
// would exit 3 for it). Without them the slot is not checked.
export const isFree = (cfg, t, tasks) => isIn(cfg, t, "ready") && t.isReady !== false && !(t.assignees ?? []).length
  && !hasLabel(t, "jira") && !(tasks && waitsForOpus(cfg, t, tasks));

export const hasLabel = (t, label) => (t.labels ?? []).some((l) => String(l).toLowerCase() === label);
// claim.py opus_taken(): an In Progress task labelled run-opus holds the one Opus slot (the reviewer and manager never
// claim, so every holder here is a pool worker)
export const opusTaken = (cfg, tasks) => tasks.some((x) => isIn(cfg, x, "in_progress") && hasLabel(x, "run-opus"));
export const waitsForOpus = (cfg, t, tasks) => hasLabel(t, "model-opus") && opusTaken(cfg, tasks);
