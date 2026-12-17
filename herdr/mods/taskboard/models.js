// Model and effort per board agent. Pure: no Herdr calls, so the rules are easy to follow and to check.
//
// Where the values come from:
//   - the agent's default: terminal labels model=sonnet|opus|haiku and effort=low|medium|high, set by clicking the
//     tags on its agent chip. Absent = Sonnet and Claude's default effort.
//   - a ticket's override: task labels model-opus|model-sonnet|model-haiku and effort-low|effort-medium|effort-high.
//   - at a hand-out: claim.py's line "model=<x> effort=<y>" (it applies the override and the Opus cap); a claim.py
//     without that line falls back to override, then agent default.
//   - at a reviewer round: the ticket's override, then the reviewer's default (no cap: the reviewer isn't counted).
//   - at a manager's messages round: Opus; restarted only when model_now isn't Opus (managerRun).
// The board applies them by restarting the agent's Claude with `claude --model <x> [--effort <y>]` (data.js
// restartClaude), never by typing /model or /effort: both save their value to ~/.claude/settings.json. It then
// writes the label model_now=<x>, so the chip shows what the agent runs now.

export const MODELS = ["sonnet", "opus", "haiku"];
export const EFFORTS = ["low", "medium", "high"];
export const DEFAULT_MODEL = "sonnet";
export const MODEL_LABEL = "model";
export const EFFORT_LABEL = "effort";
export const MODEL_NOW_LABEL = "model_now";

const pick = (v, list) => (list.includes(v) ? v : null);

// an agent's chip values from its terminal labels ({key: value}); null = not set
export const agentModel = (labels) => pick(labels?.[MODEL_LABEL], MODELS);
export const agentEffort = (labels) => pick(labels?.[EFFORT_LABEL], EFFORTS);
export const agentModelNow = (labels) => pick(labels?.[MODEL_NOW_LABEL], MODELS);

// the chip menu's model and effort rows; the menu clears a label with "" (Sonnet / Claude's default effort).
// Reviewer and manager run on a fixed model (fixedModel): their menu offers no model choice.
export const modelChoices = (role) => (fixedModel(role) ? [] : MODELS);

// a ticket's override labels -> { model, effort } (null where the ticket sets none)
export function taskOverride(task) {
  let model = null, effort = null;
  for (const l of task?.labels ?? []) {
    const m = /^model-(\w+)$/.exec(l);
    if (m && MODELS.includes(m[1])) model = m[1];
    const e = /^effort-(\w+)$/.exec(l);
    if (e && EFFORTS.includes(e[1])) effort = e[1];
  }
  return { model, effort };
}

// the run for a ticket on an agent without claim.py's say: the override beats the agent's default.
// effort "default" = no --effort flag (Claude's own default).
export function runFor(task, labels) {
  const o = taskOverride(task);
  return { model: o.model ?? agentModel(labels) ?? DEFAULT_MODEL, effort: o.effort ?? agentEffort(labels) ?? "default" };
}

// the reviewer's round: always Opus, whatever the ticket's model-* label or the reviewer's chip says (TASK-84).
// Effort as for any ticket: the ticket's effort-* label, else the reviewer's effort label, else default.
export const REVIEWER_MODEL = "opus";
// roles whose model is not a choice: the reviewer and the manager always run on Opus (+ Agent form, chip menu);
// null for every other role
export const fixedModel = (role) => (role === "reviewer" || role === "manager" ? REVIEWER_MODEL : null);

// the manager's messages round: Opus with the manager's effort label. restart: the board restarts its Claude first,
// because the label model_now doesn't say Opus (another model, or not set: started by hand); else /clear as before.
export function managerRun(labels) {
  const run = { model: REVIEWER_MODEL, effort: agentEffort(labels) ?? "default" };
  return { run, restart: agentModelNow(labels) !== run.model };
}
export function reviewerRun(task, labels) {
  return { ...runFor(task, labels), model: REVIEWER_MODEL };
}

// claim.py's line after a claim: "model=<sonnet|opus|haiku> effort=<low|medium|high|default>"; null when it has none
export function claimRun(stdout) {
  const m = /^\s*model=(sonnet|opus|haiku)\s+effort=(low|medium|high|default)\s*$/m.exec(stdout ?? "");
  return m ? { model: m[1], effort: m[2] } : null;
}

// ---- typing the start line (TASK-75) ----------------------------------------------------------------------------
// The start line is typed with `hc keys`, one key per character, not sent: hc send wraps its text in <hc from=...>
// tags, which a shell would try to run. hc keys (checked 2026-12-10) has keys for a-z, 0-9, "space" and
// . / - ' \ = , [ ]; a capital is shift+<letter> (a bare "Z" types z). It has none for " : _ ~ % $ @ ( ) +, and one
// unknown key fails the whole call, so Claude never restarts.
const TYPABLE = /^[A-Za-z0-9 .\/\\'=,\[\]-]*$/;
export const typable = (text) => TYPABLE.test(String(text));

// text as hc keys arguments: "space" for a blank, shift+<letter> for a capital, every other character as itself
export const typedKeys = (text) =>
  [...String(text)].map((c) => (c === " " ? "space" : /[A-Z]/.test(c) ? `shift+${c.toLowerCase()}` : c));

// the terminal's text ends in a shell prompt: PowerShell ("PS C:\work>", also with "(.venv) " before it), or bash and
// zsh ($, # or % standing alone; "week 6%" in a status line is not one)
export const atPrompt = (text) => {
  const last = String(text ?? "").split("\n").map((l) => l.trimEnd()).filter(Boolean).pop() ?? "";
  return /^(\(.*\) )?PS .*>$/.test(last) || /(^|\s)[$#%]$/.test(last);
};

// the command line that starts the agent's Claude for a run
export const startLine = (run) => `claude --model ${run.model}${run.effort && run.effort !== "default" ? ` --effort ${run.effort}` : ""}`;

// the run as a short tag for chips and notes, e.g. "opus", "sonnet · high"
export const runTag = (run) => `${run.model}${run.effort && run.effort !== "default" ? ` · ${run.effort}` : ""}`;

// card chips: model-* and effort-* labels
export const isRunLabel = (l) => /^model-(sonnet|opus|haiku)$/.test(l) || /^effort-(low|medium|high)$/.test(l);
