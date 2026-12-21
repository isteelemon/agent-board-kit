// Backlog.md as the task store, plus the agents' roles. Pure helpers and the few programs the board runs:
//   backlog task list --json / task edit       read the board, move cards
//   python -I tools/claim.py ...               claim a task for an agent (a lock file makes it atomic)
//   python -I tools/comms_peek.py              new Agent_Comms messages (only with Agent_Comms on)
//   hc label <t> pickup=yes|reviewer|manager   the roles: a pool worker, the reviewer (Agent Review rounds) or
//                                              the manager (Agent_Comms rounds, otherwise the owner's own partner)
//   hc label <t> model=… effort=… model_now=…  an agent's model and effort (models.js)
//   hc keys <t> / e x i t enter, hc get,       a fresh Claude for a hand-out or reviewer round: quit it, type
//   hc keys <t> c l a u d e … enter, hc send   `claude --model <x> [--effort <y>]` into the shell left behind, then the
//                                              one-line prompt (restartClaude)
//   hc keys <t> / c l e a r enter, hc send     a fresh context, then the one-line prompt (the manager's rounds)
//   tab.new {folder, argv}, hc label <t> …    the "+ Agent" form: a new tab running Claude or another agent app, then
//                                              its role and model labels (launchAgent, newagent.js)
//   where / which <app>                        which of the form's other agent apps are installed (installedApps)
//   hc run --bg ... backlog browser -p <port>  the Backlog.md web view behind Details (started once, kept running)
//
// Every user value comes from local.json beside main.js (written by install.py: the whole ~/.agent-board config,
// see docs/CONTRACT.md). Without it, or without a required key, the board shows "not configured". Status names
// come from `statuses` and are only ever used through their keys (refine, todo, ready, in_progress, agent_review,
// owner_review, waiting, done).
import { exec, hc, run, readTextFile, writeTextFile, appHome, home, terminals, agents } from "herdr";
import { APPS, CLAUDE, formProblem, tabArgs, labelPlan, appeared, previousHolders } from "./newagent.js";
import { byRole } from "./order.js";
import { parseThemes } from "./themes.js";
import { doneShown, todoShown } from "./themefilter.js";
import { parseLimit, DEFAULT_LIMIT_MIN } from "./waiting.js";
import { ageMinutes, TAB_SWEEP_MINUTES, DEFAULT_FINISHED_MINUTES } from "./sweep.js";
import { STALE_CLAIM_MINUTES } from "./staleclaims.js";
import { isRestarting } from "./release.js";
import { compareIds } from "./stories.js";
import { isIn, isHeld, isFree, opusTaken, waitsForOpus } from "./slots.js";
import { agentModel, agentEffort, agentModelNow, claimRun, startLine, typedKeys, typable, atPrompt, MODEL_NOW_LABEL } from "./models.js";

export { isIn, isHeld, isFree, opusTaken, waitsForOpus };

export const MOD = "taskboard"; // this mod's folder name under mods/ (rename here too if the folder is renamed)
export const ROLE_LABEL = "pickup"; // "yes" = pool worker, "reviewer" = the reviewer, "manager" = the manager
export const DONE_SHOWN = 12; // newest Done cards shown
const PRIO = { high: 0, medium: 1, low: 2 };
const REQUIRED = ["owner_name", "board_dir", "backlog_exe"];
export const STATUS_KEYS = ["refine", "todo", "ready", "in_progress", "agent_review", "owner_review", "waiting", "done"];

export const localJson = () => `${appHome().replace(/\\/g, "/")}/mods/${MOD}/local.json`;

const str = (v) => (typeof v === "string" && v.trim() ? v.trim().replace(/\\/g, "/") : null);
const dir = (v) => str(v)?.replace(/\/+$/, "") ?? null;
const port = (v) => { const n = typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN; return Number.isInteger(n) && n > 0 && n < 65536 ? n : null; };
export const BROWSER_PORT = 6420; // default of `browser_port`

// -> { ok: true, ...config } or { ok: false, why }. Never falls back to anyone's real paths.
export async function loadConfig() {
  const path = localJson();
  let raw = null;
  try { raw = await readTextFile(path); } catch { /* missing */ }
  if (!raw || !raw.trim()) return { ok: false, why: `${path} missing` };
  let cfg;
  try { cfg = JSON.parse(raw); } catch (e) { return { ok: false, why: `${path} is not valid JSON (${e.message ?? e})` }; }
  return configFrom(cfg, path);
}

// the parsed local.json -> the board's config (defaults filled in), or { ok: false, why } when a required key is missing
export function configFrom(cfg, path = "local.json") {
  const missing = REQUIRED.filter((k) => !str(cfg?.[k]));
  if (missing.length) return { ok: false, why: `${path} lacks ${missing.join(", ")}` };
  const owner = cfg.owner_name.trim();
  const given = cfg.statuses && typeof cfg.statuses === "object" ? cfg.statuses : {};
  const defaults = {
    refine: "To Be Refined", todo: "To Do", ready: "Ready for Agent", in_progress: "In Progress", agent_review: "Agent Review",
    owner_review: `${owner} Review`, waiting: "Waiting", done: "Done",
  };
  const statuses = Object.fromEntries(STATUS_KEYS.map((k) => [k, typeof given[k] === "string" && given[k].trim() ? given[k].trim() : defaults[k]]));
  return {
    ok: true,
    owner,
    board: dir(cfg.board_dir),
    backlog: str(cfg.backlog_exe),
    python: str(cfg.python) ?? "python",
    vault: dir(cfg.vault_dir), // null: no vault (no "Open review")
    vaultFolder: str(cfg.vault_backlog_folder)?.replace(/^\/+|\/+$/g, "") ?? "Backlog",
    comms: dir(cfg.agent_comms_dir), // null: Agent_Comms off (no peek, no messages round, no count)
    agentFolder: dir(cfg.agent_default_folder), // null: the "+ Agent" form starts empty, with the running agents' folders to pick from
    obsidian: str(cfg.obsidian_exe), // null: Windows uses the standard per-user install path (openInObsidian)
    browserPort: port(cfg.browser_port) ?? BROWSER_PORT, // the Backlog.md web view (Details)
    // set but not a port number: Details says so and starts nothing (unset or null = the default)
    doneShown: doneShown(cfg.done_shown), // Done column: newest cards listed while it is collapsed
    todoShown: todoShown(cfg.todo_shown), // To Do column: independent newest-card window
    browserPortBad: cfg.browser_port != null && port(cfg.browser_port) === null ? String(cfg.browser_port) : null,
    waitingLimit: parseLimit(cfg.waiting_limit_minutes) ?? DEFAULT_LIMIT_MIN, // minutes a worker may hold a Waiting task before the nudge (waiting.js)
    tabSweepMinutes: ageMinutes(cfg.empty_tab_minutes, TAB_SWEEP_MINUTES),
    finishedMinutes: ageMinutes(cfg.finished_terminal_minutes, DEFAULT_FINISHED_MINUTES),
    staleClaimMinutes: ageMinutes(cfg.stale_claim_minutes, STALE_CLAIM_MINUTES),
    statuses,
  };
}

// the eight columns in board order: [key, status name, column label]
export const columns = (cfg) => STATUS_KEYS.map((k) => [k, cfg.statuses[k], k === "owner_review" ? "YOUR REVIEW" : cfg.statuses[k].toUpperCase()]);

const lastLine = (s) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
export const stamp = () => { const d = new Date(); return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`; };

export async function backlog(cfg, args) {
  const r = await exec(cfg.backlog, args, { cwd: cfg.board, timeout: 30000 });
  if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || `backlog exited ${r.code}`);
  return r.stdout;
}

export async function readTasks(cfg) {
  const out = JSON.parse(await backlog(cfg, ["task", "list", "--json"]));
  return (out.tasks ?? []).filter((t) => !t.archived);
}

// <board_dir>/themes.json (themes.js); missing or broken = no themes, the board looks as before. -> { themes, why? }
export async function readThemes(cfg) {
  let raw = null;
  try { raw = await readTextFile(`${cfg.board}/themes.json`); } catch { return { themes: [] }; }
  return raw && raw.trim() ? parseThemes(raw) : { themes: [] };
}

// key: a status key (STATUS_KEYS), never a status name
export const moveTask = (cfg, id, key, extra = []) => backlog(cfg, ["task", "edit", id, "-s", cfg.statuses[key], ...extra]);

// the task claim.py reports ("CLAIMED TASK-n ..."); sub-task IDs stay whole (TASK-13.1, not TASK-13)
export const claimedId = (stdout) => /CLAIMED (TASK-\d+(?:\.\d+)*)/i.exec(stdout ?? "")?.[1] ?? null;

// claim.py: exit 0 claimed, 3 nothing free / not free, else an error. run: its "model=<x> effort=<y>" line, or
// null when it printed none (the caller falls back to models.js runFor)
export async function claim(cfg, agent, taskId) {
  const args = ["-I", `${cfg.board}/tools/claim.py`, "--agent", agent, ...(taskId ? ["--task", taskId] : [])];
  const r = await exec(cfg.python, args, { cwd: cfg.board, timeout: 60000 });
  const id = claimedId(r.stdout);
  return { ok: r.code === 0 && !!id, id, code: r.code, line: lastLine(r.stderr || r.stdout), run: claimRun(r.stdout) };
}

export async function release(cfg, agent, taskId) {
  await exec(cfg.python, ["-I", `${cfg.board}/tools/claim.py`, "--agent", agent, "--release", taskId], { cwd: cfg.board, timeout: 60000 });
}

export const workerPrompt = (id, agent, cfg) =>
  `Board task ${id} is assigned to you (@${agent}) and set to ${cfg.statuses.in_progress}. ` +
  `Read it with: backlog task view ${id.toLowerCase()} --plain - then work on it as "Agent pickup" in your CLAUDE.md says.`;

export const reviewerPrompt = (id, worker, cfg) =>
  `Review round: review ${id}${worker ? ` (worked by @${worker})` : ""}. Read ${cfg.board}/manager/REVIEWER.md and follow it.`;

export { nudgePrompt } from "./waiting.js";

export const commsPrompt = (n, cfg) =>
  `Manager round: agent messages (${n} new). Read ${cfg.board}/manager/COMMS.md and follow it.`;

// Agent_Comms messages for the owner that nobody handled yet (tools/comms_peek.py: read-only, marks nothing
// seen). Agent_Comms off: always none, comms_peek.py is not run.
export async function commsPeek(cfg) {
  if (!cfg.comms) return [];
  const r = await exec(cfg.python, ["-I", `${cfg.board}/tools/comms_peek.py`], { cwd: cfg.board, timeout: 20000 });
  if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || `comms_peek exited ${r.code}`);
  return JSON.parse(r.stdout).new ?? [];
}

// the reviewer's note for a task; null without a vault
export const reviewNote = (cfg, id) => (cfg.vault ? `${cfg.vault}/${cfg.vaultFolder}/Reviews/${id} review.md` : null);

// a YOUR REVIEW card's outcome (review.js reviewInfo) comes from the full card (AC, and the notes with the reviewer's
// verdict line) and from the review note (checks and decisions for the owner)
export const readCard = async (cfg, id) => JSON.parse(await backlog(cfg, ["task", "view", id.toLowerCase(), "--json"])).task;
export async function readReviewNote(cfg, id) {
  const path = reviewNote(cfg, id);
  if (!path) return null;
  try { return await readTextFile(path); } catch { return null; } // over 1 MiB or unreadable: no facts
}

// rewrites the review note with change(text) (review.js withFeedback). The write only lands on the text it read, so
// an edit made meanwhile (Obsidian, the reviewer) is never lost: it reads again, at most three times.
export async function changeReviewNote(cfg, id, change) {
  const path = reviewNote(cfg, id);
  if (!path) throw new Error("no vault configured");
  for (let i = 1; ; i++) {
    const old = await readTextFile(path);
    if (old == null) throw new Error(`no review note ${id} review.md`);
    try { await writeTextFile(path, change(old), old); return; } catch (e) { if (i >= 3) throw e; }
  }
}

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Opens a vault note in Obsidian. Resolves to { ok } or { ok: false, why } (note missing, launch failed).
// Windows: not via explorer.exe, which can open the Documents folder instead of handing the
// obsidian:// URI on. Obsidian.exe itself takes the URI; it is started through PowerShell's Start-Process so it runs
// detached (exec waits for the program to end, and a cold-started Obsidian would keep it waiting until the timeout).
// The exe is `obsidian_exe` from local.json, else the standard per-user install path.
// macOS / Linux: `open` / `xdg-open` hand the URI to the registered app.
export async function openInObsidian(cfg, path) {
  let text;
  try { text = await readTextFile(path); } catch { text = ""; } // unreadable (e.g. over 1 MiB) still counts as there
  if (text === null) return { ok: false, why: `no review note (${path.split("/").slice(-2).join("/")})` };
  const windows = /^[A-Za-z]:/.test(home());
  const uri = `obsidian://open?path=${encodeURIComponent(windows ? path.replace(/\//g, "\\") : path)}`;
  let r;
  try {
    if (windows) {
      const exe = cfg.obsidian ?? `${home().replace(/\\/g, "/")}/AppData/Local/Programs/Obsidian/Obsidian.exe`;
      // the error text goes out as UTF-8 bytes: PowerShell would write it in the OEM codepage (umlauts garbled)
      const script = `try { Start-Process -FilePath ${psQuote(exe.replace(/\//g, "\\"))} -ArgumentList ${psQuote(uri)} -ErrorAction Stop }` +
        ` catch { $b = [Text.Encoding]::UTF8.GetBytes($_.Exception.Message); [Console]::OpenStandardError().Write($b, 0, $b.Length); exit 2 }`;
      r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 20000 });
    } else {
      r = await exec(/^\/Users\//.test(home()) ? "open" : "xdg-open", [uri], { timeout: 20000 });
    }
  } catch (e) { return { ok: false, why: `${e.message ?? e}` }; }
  return r.code === 0 ? { ok: true } : { ok: false, why: lastLine(r.stderr || r.stdout) || `exit ${r.code}` };
}

// ---- the Backlog.md web view (Details) -------------------------------------------------------------------------
// Details opens a card in `backlog browser`, which edits description and AC through Backlog.md's own core and
// refuses stale saves. The server runs in a herdr-core terminal without a pane (hc run --bg, named
// BROWSER_TERMINAL, in the board folder), started by the first Details click when the port doesn't answer; it
// outlives the window, so later clicks find it running. Never with --non-interactive: that silently takes the next
// free port and the board would open the wrong one. Without it, a taken port makes backlog ask "[Y/n]" on its
// screen; ensureBrowser reads that, stops it and says so.
export const BROWSER_TERMINAL = "board-web-view";
const BROWSER_WAIT_MS = 20000;
const BROWSER_STEP_MS = 500;

const browserBase = (cfg) => `http://127.0.0.1:${cfg.browserPort}`;
export const browserUrl = (cfg, id) => `${browserBase(cfg)}/board/${encodeURIComponent(id)}`;

// "up": the web view answers; "other": something else answers on the port; "down": nothing answers;
// "silent": the port takes the connection but no answer comes within PROBE_MS. sleep(ms): a cx.timer wait.
// PROBE_MS stays well above 2 s: on Windows a refused connection to a closed local port takes about 2 s.
const PROBE_MS = 5000;
export async function browserState(cfg, sleep) {
  const probe = async () => {
    let r;
    try { r = await fetch(`${browserBase(cfg)}/`); } catch { return "down"; }
    try { return r.ok && (await r.text()).includes("Backlog.md") ? "up" : "other"; } catch { return "other"; }
  };
  return Promise.race([probe(), sleep(PROBE_MS).then(() => "silent")]);
}

const hcJson = async (args) => {
  // --json right after the subcommand: after "--" it would go to the started program (hc run ... -- backlog ...)
  const r = await hc([args[0], "--json", ...args.slice(1)]);
  let j = null; // hc writes its error object ({"error": {...}}) to stderr
  for (const s of [r.stdout, r.stderr]) { try { j = JSON.parse(s); break; } catch { /* not JSON */ } }
  return { code: r.code, j, line: j?.error?.message ?? lastLine(r.stderr || r.stdout) };
};

// -> { ok: true, started } once the web view answers, or { ok: false, why }. sleep(ms): a cx.timer wait.
export async function ensureBrowser(cfg, sleep) {
  if (cfg.browserPortBad !== null) return { ok: false, why: `browser_port "${cfg.browserPortBad}" is not a port number; fix it in the config` };
  const port = cfg.browserPort;
  const now = await browserState(cfg, sleep);
  if (now === "up") return { ok: true, started: false };
  if (now === "other") return { ok: false, why: `port ${port} is another program, not the web view; set browser_port` };
  if (now === "silent") return { ok: false, why: `port ${port} takes connections but doesn't answer; set browser_port` };
  const old = await hcJson(["get", BROWSER_TERMINAL]);
  const live = old.code === 0 && old.j?.state === "live"; // live: still starting, or asking about a taken port
  if (!live) {
    if (old.code === 0) await hc(["rm", BROWSER_TERMINAL]); // the last run's finished terminal
    const r = await hcJson(["run", "--bg", "--name", BROWSER_TERMINAL, "--no-parent", "--cwd", cfg.board, "--",
      cfg.backlog, "browser", "-p", String(port), "--no-open"]);
    if (r.code !== 0) return { ok: false, why: `couldn't start the web view: ${r.line || `hc exited ${r.code}`}` };
  }
  for (let i = 1; i * BROWSER_STEP_MS <= BROWSER_WAIT_MS; i++) {
    await sleep(BROWSER_STEP_MS);
    if (await browserState(cfg, sleep) === "up") return { ok: true, started: true };
    if (i % 2) continue; // the terminal is checked every second
    const screen = (await hc(["read", BROWSER_TERMINAL])).stdout ?? "";
    if (/already in use/i.test(screen)) {
      await hc(["kill", BROWSER_TERMINAL]);
      return { ok: false, why: `port ${port} is taken by another program; set browser_port` };
    }
    const g = await hcJson(["get", BROWSER_TERMINAL]);
    if (g.code !== 0 || g.j?.state !== "live") {
      return { ok: false, why: `web view stopped, see hc read ${BROWSER_TERMINAL}: ${lastLine(screen) || g.line || `exit ${g.j?.exit_code}`}` };
    }
  }
  await hc(["kill", BROWSER_TERMINAL]);
  return { ok: false, why: `the web view didn't answer on port ${port} within ${BROWSER_WAIT_MS / 1000} s` };
}

// ---- the board's view of tasks -------------------------------------------------------------------------------

export const assignee = (t) => (t.assignees ?? [])[0]?.replace(/^@/, "") ?? null;
const time = (t) => String(t.updatedAt ?? t.createdAt ?? "");

export function sortTasks(list, key, doneLimit = DONE_SHOWN) { // doneLimit: how many newest Done cards (Infinity = all)
  if (key === "done") return list.slice().sort((a, b) => time(b).localeCompare(time(a))).slice(0, doneLimit);
  if (key === "todo") return list.slice().sort((a, b) => time(b).localeCompare(time(a)) || compareIds(b.id, a.id)); // newest first, like Done
  if (key === "agent_review" || key === "owner_review") return list.slice().sort((a, b) => time(a).localeCompare(time(b))); // oldest first
  return list.slice().sort((a, b) => ((b.labels ?? []).includes("rework") - (a.labels ?? []).includes("rework"))
    || (PRIO[a.priority] ?? 3) - (PRIO[b.priority] ?? 3) || (a.ordinal ?? 1e12) - (b.ordinal ?? 1e12) || compareIds(a.id, b.id));
}

// ---- agents and roles ----------------------------------------------------------------------------------------

const labelsOf = (x) => {
  const l = x?.labels;
  if (!l) return {};
  if (Array.isArray(l)) return Object.fromEntries(l.map((s) => String(s).split("=")).map(([k, ...v]) => [k, v.join("=")]));
  return l;
};

// every agent Herdr shows, with its role and the board task it holds; manager, reviewer, pool, the rest (order.js)
export function agentList(cfg, tasks) {
  const labels = new Map(terminals().map((x) => [x.address ?? x.id, labelsOf(x)]));
  const held = new Map();
  for (const t of tasks) {
    const a = assignee(t);
    if (a && isHeld(cfg, t)) held.set(a, t.id);
  }
  return byRole(agents().map((a) => {
    const l = labels.get(a.address) ?? {};
    const v = l[ROLE_LABEL];
    return {
      address: a.address, status: a.status, tab: a.tab_name, tabId: a.tab, tabIndex: a.tab_index, space: a.space_name, program: a.program,
      role: v === "manager" ? "manager" : v === "reviewer" ? "reviewer" : v === "yes" ? "pool" : null, holds: held.get(a.address) ?? null,
      app: a.app && a.app !== CLAUDE ? a.app : null, // another agent app, on its own model (TASK-91); null = Claude
      labels: l, model: agentModel(l), effort: agentEffort(l), modelNow: agentModelNow(l), // models.js: null = not set
    };
  }));
}

const resting = (a) => a.status === "idle" || a.status === "done";
export const manager = (list) => list.find((a) => a.role === "manager") ?? null;
export const managerFree = (list) => { const m = manager(list); return m && resting(m) ? m : null; };
export const reviewer = (list) => list.find((a) => a.role === "reviewer") ?? null;
export const reviewerFree = (list) => { const r = reviewer(list); return r && resting(r) ? r : null; };

// free workers: in the pool, finished their turn, holding no board task, not mid hand-out (restarting: shared
// taskboard.handingOut, TASK-68) in the other taskboard part
export const available = (list, cooling, restarting) =>
  list.filter((a) => a.role === "pool" && resting(a) && !a.holds && !(cooling[a.address] > Date.now()) && !isRestarting(a.address, restarting));

// role "yes" | "reviewer" | "manager" | "" on an agent; a reviewer or manager first leaves the previous holder (previousHolders)
export async function assignRole(address, role, list) {
  for (const m of previousHolders(list, role, address)) await hc(["label", m.address, `${ROLE_LABEL}=`]);
  return hc(["label", address, `${ROLE_LABEL}=${role}`]);
}

// the form's suppliers on this machine (newagent.js APPS): Claude, and each other app whose command is on PATH
export async function installedApps() {
  const found = async (command) => {
    for (const finder of ["where", "which"]) { // Windows, else macOS and Linux
      try { return (await exec(finder, [command], { timeout: 5000 })).code === 0; } catch { /* no such finder here */ }
    }
    return false;
  };
  const out = [];
  for (const [app, , command] of APPS) if (app === CLAUDE || await found(command)) out.push(app);
  return out;
}

// the "+ Agent" form (newagent.js): a new tab running the form's agent app in its folder, then its labels. The new agent
// is the first address that wasn't there before; the app takes a few seconds to report as an agent. -> {address}. Throws
// with the reason (the tab stays open for the owner to see).
export async function launchAgent(form, sleep) {
  const problem = formProblem(form);
  if (problem) throw new Error(problem);
  const before = new Set(agents().map((a) => a.address));
  run("tab.new", tabArgs(form));
  let found = null;
  for (let waited = 0; !found; waited += 500) {
    if (waited >= LAUNCH_WAIT_MS) throw new Error(`no new agent within ${LAUNCH_WAIT_MS / 1000} s; see the new tab`);
    await sleep(500);
    found = appeared(before, agents());
  }
  const list = agentList({ statuses: {} }, []); // roles of the agents as they are now (no tasks: holds stays empty)
  for (const [key, value] of labelPlan(form)) {
    const r = key === ROLE_LABEL ? await assignRole(found.address, value, list) : await setLabel(found.address, key, value);
    if (r.code !== 0) throw new Error(`hc label ${found.address}: ${lastLine(r.stderr || r.stdout)}`);
  }
  return { address: found.address };
}
const LAUNCH_WAIT_MS = 30000;

// an agent's model or effort label (models.js); value "" clears it
export const setLabel = (address, key, value) => hc(["label", address, `${key}=${value}`]);

const keys = async (address, list) => {
  const k = await hc(["keys", address, ...list]);
  if (k.code !== 0) throw new Error(lastLine(k.stderr || k.stdout) || `hc keys exited ${k.code}`);
};

export const send = async (address, text) => {
  const r = await hc(["send", address, text]);
  if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || `hc send exited ${r.code}`);
};

// a fresh context (typed, so it is a command and not a message), then the prompt. The manager's rounds when it already
// runs Opus; otherwise the round restarts it on Opus first (main.js startRounds, models.js managerRun).
export async function sendFresh(address, text) {
  await keys(address, ["/", "c", "l", "e", "a", "r", "enter"]);
  await send(address, text);
}

// ---- restarting an agent's Claude with a model and effort ------------------------------------------------------
// Board agents run Claude Code inside a shell (herdr starts them as `powershell -NoExit -Command claude`, or a
// shell where `claude` was typed). Typing /exit ends Claude and leaves that shell's prompt; typing the start line
// there starts Claude again in the same terminal, pane and folder, with the flags for this session only. Typed
// with hc keys, not hc send: send wraps text in <hc> tags. A terminal whose program is Claude itself ends with it:
// that is reported, the board can't start it again.
const EXIT_WAIT_MS = 15000;
const PROMPT_WAIT_MS = 5000;
const START_WAIT_MS = 60000;
const STEP_MS = 500;
const isClaude = (j) => /^claude(\.exe)?$/i.test(j?.foreground?.name ?? "");
// an agent app other than Claude Code (hc get status.app, e.g. opencode; TASK-91): it runs its own model, so the board
// doesn't restart it, only starts a new session where it knows how and sends the prompt
const CLAUDE_APP = CLAUDE;
// Claude runs in the terminal: its foreground program is claude, or Claude Code reports as its app. A tab the "+ Agent"
// form opens shows the inner powershell as foreground while Claude runs (herdr's tab.new wraps the argv in a second
// powershell), so there only the status tells. After /exit both clear within ~1.5 s, nested or not (checked 2026-12-14).
const runsClaude = (j) => isClaude(j) || j?.status?.app === CLAUDE_APP;
const otherApp = (j) => (!isClaude(j) && j?.status?.app && j.status.app !== CLAUDE_APP ? String(j.status.app) : null);
const NEW_SESSION = { opencode: ["/", "n", "e", "w", "enter"] }; // hc keys per app; none known: the prompt only
const ready = (j) => j?.status?.app === CLAUDE_APP && (j.status.state === "idle" || j.status.state === "done");
// the terminal's own program is Claude (no shell around it): /exit would end the terminal, so the board can't restart it
const programIsClaude = (j) => /(^|[\\/])claude(\.exe)?$/i.test(String(j?.argv?.[0] ?? ""));

async function terminal(address) {
  const g = await hcJson(["get", address]);
  if (g.code !== 0 || !g.j) throw new Error(g.line || `hc get exited ${g.code}`);
  return g.j;
}

// run: { model, effort } (models.js). sleep(ms): a cx.timer wait. Resolves with {} once the new Claude waits for
// input and model_now is written. Throws with the reason otherwise (the caller gives the task back). The start line
// is built and checked before /exit, so a line hc keys can't type never leaves the agent in a bare shell (TASK-75).
export async function restartClaude(address, run, sleep) {
  let j = await terminal(address);
  if (!runsClaude(j)) throw new Error(`${address} doesn't run Claude Code (${j?.foreground?.name ?? "no program"})`);
  if (programIsClaude(j)) throw new Error(`${address}'s program is Claude itself, not a shell; the board can't restart it`);
  const line = startLine(run);
  if (!typable(line)) throw new Error(`can't type the start line for ${address} with hc keys: ${line}`);
  await keys(address, ["/", "e", "x", "i", "t", "enter"]);
  for (let waited = 0; runsClaude(j); waited += STEP_MS) {
    if (waited >= EXIT_WAIT_MS) throw new Error(`Claude in ${address} didn't quit within ${EXIT_WAIT_MS / 1000} s`);
    await sleep(STEP_MS);
    j = await terminal(address);
    if (j.state !== "live") throw new Error(`${address} ended with Claude (its program was Claude, not a shell); start it again by hand`);
  }
  // Claude stops reporting about a second before its process ends and the shell's prompt is back (measured 2026-12-17);
  // keys typed in between can go to the closing Claude ("claud" lost, the shell got "e --model opus"). So wait for the
  // prompt. A prompt atPrompt doesn't know: type after PROMPT_WAIT_MS, Claude has long ended by then.
  for (let waited = 0; waited < PROMPT_WAIT_MS && !atPrompt((await hc(["read", address])).stdout); waited += STEP_MS) await sleep(STEP_MS);
  await keys(address, [...typedKeys(line), "enter"]);
  for (let waited = 0; !ready(j); waited += STEP_MS) {
    if (waited >= START_WAIT_MS) throw new Error(`Claude in ${address} wasn't ready within ${START_WAIT_MS / 1000} s; see its tab`);
    if (j?.status?.state === "blocked" && runsClaude(j)) throw new Error(`Claude in ${address} asks something at start; see its tab`);
    await sleep(STEP_MS);
    j = await terminal(address);
    if (j.state !== "live") throw new Error(`${address} ended while starting Claude`);
  }
  const l = await hc(["label", address, `${MODEL_NOW_LABEL}=${run.model}`]);
  if (l.code !== 0) throw new Error(lastLine(l.stderr || l.stdout) || `hc label exited ${l.code}`);
  return {};
}

// before a restart: why the board can't restart this agent's Claude on another model, or null when it can. skip: no
// Claude runs there at all, so it gets nothing typed; otherwise Claude (or another app) runs but can't be restarted.
export async function restartBlock(address) {
  const j = await terminal(address);
  const app = otherApp(j);
  if (app) return { reason: `it runs ${app}, with its own model` };
  if (!runsClaude(j)) return { reason: `it doesn't run Claude Code (${j?.foreground?.name ?? "no program"})`, skip: true };
  if (programIsClaude(j)) return { reason: "its program is Claude itself, not a shell" };
  return null;
}

// a hand-out or reviewer round: a new Claude with the run's model and effort, then the prompt; -> {}. An agent on
// another app (otherApp) keeps running: a new session, then the prompt; -> { app }.
export async function sendRun(address, run, text, sleep) {
  const app = otherApp(await terminal(address));
  if (app) {
    if (NEW_SESSION[app]) {
      await keys(address, NEW_SESSION[app]);
      await sleep(1000);
    }
    await send(address, text);
    return { app };
  }
  const started = await restartClaude(address, run, sleep);
  await send(address, text);
  return started;
}
