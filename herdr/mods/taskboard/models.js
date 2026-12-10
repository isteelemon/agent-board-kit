// Model and effort per board agent. Pure: no Herdr calls, so the rules are easy to follow and to check.
//
// Where the values come from:
//   - the agent's default: terminal labels model=sonnet|opus|haiku and effort=low|medium|high, set by clicking the
//     tags on its agent chip. Absent = Sonnet and Claude's default effort.
//   - a ticket's override: task labels model-opus|model-sonnet|model-haiku and effort-low|effort-medium|effort-high.
//   - at a hand-out: claim.py's line "model=<x> effort=<y>" (it applies the override and the Opus cap); a claim.py
//     without that line falls back to override, then agent default.
//   - at a reviewer round: the ticket's override, then the reviewer's default (no cap: the reviewer isn't counted).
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

// a chip click: model (unset = Sonnet) -> opus -> haiku -> unset; effort unset -> low -> medium -> high -> unset.
// "" clears the label.
export const nextModel = (cur) => (cur === "opus" ? "haiku" : cur === "haiku" ? "" : "opus");
export const nextEffort = (cur) => (cur === "low" ? "medium" : cur === "medium" ? "high" : cur === "high" ? "" : "low");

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
// unknown key fails the whole call, so Claude never restarts. An absolute Windows path (C:/...) can't be typed at
// all: the settings path is typed relative to the agent's working folder, and when that still can't be typed the
// agent starts without --settings (the usage clock is optional; a hand-out must never fail because of it).
const TYPABLE = /^[A-Za-z0-9 .\/\\'=,\[\]-]*$/;
export const typable = (text) => TYPABLE.test(String(text));

// text as hc keys arguments: "space" for a blank, shift+<letter> for a capital, every other character as itself
export const typedKeys = (text) =>
  [...String(text)].map((c) => (c === " " ? "space" : /[A-Z]/.test(c) ? `shift+${c.toLowerCase()}` : c));

const drive = (p) => (/^[A-Za-z]:/.test(p) ? p[0].toLowerCase() : null);
const segments = (p) => p.split("/").filter((s) => s && s !== ".");

// path `to` relative to folder `from`, with forward slashes; null when there is none (another drive, a relative
// input, `..` inside, or `to` is `from` itself or above it). Drive-letter paths compare case-insensitively.
export function relativePath(from, to) {
  if (!from || !to) return null;
  const f = String(from).replace(/\\/g, "/"), t = String(to).replace(/\\/g, "/");
  const win = drive(f) !== null || drive(t) !== null;
  if (win ? drive(f) === null || drive(f) !== drive(t) : !f.startsWith("/") || !t.startsWith("/")) return null;
  const a = segments(win ? f.slice(2) : f), b = segments(win ? t.slice(2) : t);
  if (a.includes("..") || b.includes("..")) return null;
  const same = (x, y) => (win ? x.toLowerCase() === y.toLowerCase() : x === y);
  let i = 0;
  while (i < a.length && i < b.length && same(a[i], b[i])) i++;
  if (i === b.length) return null;
  return [...Array(a.length - i).fill(".."), ...b.slice(i)].join("/");
}

// the --settings value to type for an agent whose shell is in folder `cwd`: the path relative to it, in single
// quotes if it holds a space; null when it can't be typed (no relative path, or a character hc keys lacks)
export function settingsArg(settings, cwd) {
  const rel = settings ? relativePath(cwd, settings) : null;
  if (!rel || rel.includes("'")) return null;
  const arg = /\s/.test(rel) ? `'${rel}'` : rel;
  return typable(arg) ? arg : null;
}

// the command line that starts the agent's Claude for a run
// `settingsArg` (optional): the typed value of `--settings <file>` (settingsArg above), a Claude settings file for
// this session only: the board's usage statusline (board/tools/usage_statusline.py), so ~/.claude/settings.json
// stays untouched.
export const startLine = (run, settingsArg = null) => `claude --model ${run.model}${run.effort && run.effort !== "default" ? ` --effort ${run.effort}` : ""}${settingsArg ? ` --settings ${settingsArg}` : ""}`;

// the run as a short tag for chips and notes, e.g. "opus", "sonnet · high"
export const runTag = (run) => `${run.model}${run.effort && run.effort !== "default" ? ` · ${run.effort}` : ""}`;

// card chips: model-* and effort-* labels
export const isRunLabel = (l) => /^model-(sonnet|opus|haiku)$/.test(l) || /^effort-(low|medium|high)$/.test(l);
