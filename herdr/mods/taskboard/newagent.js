// The "+ Agent" form (TASK-124): pure rules, no Herdr calls (data.js launchAgent runs them, main.js draws the form).
// An agent started here is a tab running `powershell -NoExit -Command claude --model <m> [--effort <e>]` in the chosen
// folder: the same shell-with-Claude shape the hand-out restart expects (data.js restartClaude), so the new agent can
// later be restarted on another model like any other. Roles, model and effort are terminal labels, as on the chips.
// The form's supplier picks another agent app instead (APPS): that one starts as `powershell -NoExit -Command <app>` on
// the model set in its own config (OpenCode 2.5.1's interactive mode has no --model flag; the form names the model to
// set there, a temporary b.chat caching workaround), so it gets only its role labels.
import { MODELS, EFFORTS, DEFAULT_MODEL, fixedModel, MODEL_LABEL, EFFORT_LABEL, MODEL_NOW_LABEL, startLine } from "./models.js";

export const ROLE_LABEL = "pickup"; // same label as data.js ROLE_LABEL (kept here so this file stays import-free of Herdr)
export const ROLES = [["", "Off"], ["yes", "Pool"], ["reviewer", "Reviewer"], ["manager", "Manager"]];
export const EFFORT_CHOICES = ["default", ...EFFORTS]; // "default" = no --effort flag

// the suppliers: [status.app as herdr reports it, name on the form, command]. Claude is always offered, the others only
// when their command is found (data.js installedApps).
export const CLAUDE = "claude-code";
export const OPENCODE_MODEL = "bchat/gpt-6.1-sol"; // shown on the form as the model to set in the OpenCode config, not passed
export const APPS = [[CLAUDE, "Claude", "claude"], ["opencode", "OpenCode", "opencode"]];
export const appName = (app) => APPS.find(([v]) => v === app)?.[1] ?? String(app);
export const ownModel = (form) => (form.app ?? CLAUDE) !== CLAUDE; // runs on the model set in the app itself
// reviewer and manager always run on Claude Opus, so another app can only be a pool worker or Off
export const roleAllowed = (form, role) => !(ownModel(form) && fixedModel(role));
// the form after a click on a supplier: a role that supplier can't take falls back to Pool
export const withApp = (form, app) => {
  const next = { ...form, app };
  return roleAllowed(next, next.role) ? next : { ...next, role: "yes" };
};

// folders as written: forward slashes, no \\?\ prefix, no trailing slash (except a drive root such as C:/)
export const cleanFolder = (f) => {
  const s = String(f ?? "").trim().replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
  return s.length > 3 ? s.replace(/\/+$/, "") : s;
};

// the form's folder quick picks: the configured default first, then the folders of the running agents; no repeats
// (case-insensitive: Windows paths), none empty
export function folderChoices(defaultFolder, agentFolders) {
  const seen = new Set();
  const out = [];
  for (const f of [defaultFolder, ...agentFolders]) {
    const c = cleanFolder(f);
    if (c && !seen.has(c.toLowerCase())) { seen.add(c.toLowerCase()); out.push(c); }
  }
  return out;
}

// how many agents one Start launches (one after another, same folder, role, model and effort)
export const AGENT_COUNTS = [1, 2, 3, 4];

// a new form's values. Reviewer and manager always run on Opus (models.js fixedModel).
export const newForm = (folder) => ({ folder: cleanFolder(folder), app: CLAUDE, role: "yes", model: DEFAULT_MODEL, effort: "default", count: 1 });
export const effectiveModel = (form) => fixedModel(form.role) ?? form.model;
// reviewer and manager exist once, so they start one agent whatever the count says
export const single = (role) => role === "reviewer" || role === "manager";
export const effectiveCount = (form) => (single(form.role) ? 1 : form.count ?? 1);

// null when the form can start an agent, else the reason
export function formProblem(form) {
  if (!cleanFolder(form.folder)) return "Pick or type a folder";
  if (!AGENT_COUNTS.includes(effectiveCount(form))) return `Unknown count ${form.count}`;
  if (!APPS.some(([v]) => v === (form.app ?? CLAUDE))) return `Unknown supplier ${form.app}`;
  if (!MODELS.includes(form.model)) return `Unknown model ${form.model}`;
  if (!EFFORT_CHOICES.includes(form.effort)) return `Unknown effort ${form.effort}`;
  if (!ROLES.some(([v]) => v === form.role)) return `Unknown role ${form.role}`;
  if (!roleAllowed(form, form.role)) return `The ${form.role} always runs on Claude Opus`;
  return null;
}

// the arguments of herdr's tab.new for the form
export function tabArgs(form) {
  const line = ownModel(form) ? APPS.find(([v]) => v === form.app)[2] : startLine({ model: effectiveModel(form), effort: form.effort });
  return { folder: cleanFolder(form.folder), focus: true, argv: ["powershell", "-NoExit", "-Command", line] };
}

// the labels to set on the new agent's terminal: [key, value]. An empty value clears a label (role Off, effort default).
// Another app than Claude gets its role only: the board neither knows nor sets its model.
export function labelPlan(form) {
  if (ownModel(form)) return [[ROLE_LABEL, form.role]];
  const model = effectiveModel(form);
  return [
    [ROLE_LABEL, form.role],
    [MODEL_LABEL, model === DEFAULT_MODEL ? "" : model],
    [EFFORT_LABEL, form.effort === "default" ? "" : form.effort],
    [MODEL_NOW_LABEL, model],
  ];
}

// the form as a short text for the board's note, e.g. "Pool, opus · high" or "Pool, OpenCode, own model"
export function formTag(form) {
  const role = ROLES.find(([v]) => v === form.role)?.[1];
  if (ownModel(form)) return `${role}, ${appName(form.app)}, own model`;
  return `${role}, ${effectiveModel(form)}${form.effort !== "default" ? ` · ${form.effort}` : ""}`;
}

// the agent that appeared since `before` (a Set of addresses): the first address not in it; null while there is none
export const appeared = (before, current) => current.find((a) => !before.has(a.address)) ?? null;

// reviewer and manager exist once: the agents that hold the role the new (or re-roled) agent takes over
export const previousHolders = (list, role, address) =>
  single(role) ? list.filter((x) => x.role === role && x.address !== address) : [];
