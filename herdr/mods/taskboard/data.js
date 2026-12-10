// Backlog.md as the task store, plus the agents' roles. Pure helpers and the few programs the board runs:
//   backlog task list --json / task edit       read the board, move cards
//   python -I tools/claim.py ...               claim a task for an agent (a lock file makes it atomic)
//   python -I tools/comms_peek.py              new Agent_Comms messages (only with Agent_Comms on)
//   hc label <t> pickup=yes|reviewer|manager   the roles: a pool worker, the reviewer (Agent Review rounds) or
//                                              the manager (Agent_Comms rounds, otherwise the owner's own partner)
//   hc keys <t> / c l e a r enter, hc send     a fresh context, then the one-line prompt
//
// Every user value comes from local.json beside main.js (written by install.py: the whole ~/.agent-board config,
// see docs/CONTRACT.md). Without it, or without a required key, the board shows "not configured". Status names
// come from `statuses` and are only ever used through their keys (todo, ready, in_progress, agent_review,
// owner_review, waiting, done).
import { exec, hc, readTextFile, appHome, home, terminals, agents } from "herdr";

export const MOD = "taskboard"; // this mod's folder name under mods/ (rename here too if the folder is renamed)
export const ROLE_LABEL = "pickup"; // "yes" = pool worker, "reviewer" = the reviewer, "manager" = the manager
export const DONE_SHOWN = 12; // newest Done cards shown
const PRIO = { high: 0, medium: 1, low: 2 };
const REQUIRED = ["owner_name", "board_dir", "backlog_exe"];
export const STATUS_KEYS = ["todo", "ready", "in_progress", "agent_review", "owner_review", "waiting", "done"];

export const localJson = () => `${appHome().replace(/\\/g, "/")}/mods/${MOD}/local.json`;

const str = (v) => (typeof v === "string" && v.trim() ? v.trim().replace(/\\/g, "/") : null);
const dir = (v) => str(v)?.replace(/\/+$/, "") ?? null;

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
    todo: "To Do", ready: "Ready for Agent", in_progress: "In Progress", agent_review: "Agent Review",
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
    obsidian: str(cfg.obsidian_exe), // null: Windows uses the standard per-user install path (openInObsidian)
    statuses,
  };
}

// the seven columns in board order: [key, status name, column label]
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

// key: a status key (STATUS_KEYS), never a status name
export const moveTask = (cfg, id, key, extra = []) => backlog(cfg, ["task", "edit", id, "-s", cfg.statuses[key], ...extra]);

// the task claim.py reports ("CLAIMED TASK-n ..."); sub-task IDs stay whole (TASK-13.1, not TASK-13)
export const claimedId = (stdout) => /CLAIMED (TASK-\d+(?:\.\d+)*)/i.exec(stdout ?? "")?.[1] ?? null;

// claim.py: exit 0 claimed, 3 nothing free / not free, else an error
export async function claim(cfg, agent, taskId) {
  const args = ["-I", `${cfg.board}/tools/claim.py`, "--agent", agent, ...(taskId ? ["--task", taskId] : [])];
  const r = await exec(cfg.python, args, { cwd: cfg.board, timeout: 60000 });
  const id = claimedId(r.stdout);
  return { ok: r.code === 0 && !!id, id, code: r.code, line: lastLine(r.stderr || r.stdout) };
}

export async function release(cfg, agent, taskId) {
  await exec(cfg.python, ["-I", `${cfg.board}/tools/claim.py`, "--agent", agent, "--release", taskId], { cwd: cfg.board, timeout: 60000 });
}

export const workerPrompt = (id, agent, cfg) =>
  `Board task ${id} is assigned to you (@${agent}) and set to ${cfg.statuses.in_progress}. ` +
  `Read it with: backlog task view ${id.toLowerCase()} --plain - then work on it as "Agent pickup" in your CLAUDE.md says.`;

export const reviewerPrompt = (id, worker, cfg) =>
  `Review round: review ${id}${worker ? ` (worked by @${worker})` : ""}. Read ${cfg.board}/manager/REVIEWER.md and follow it.`;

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

// ---- the board's view of tasks -------------------------------------------------------------------------------

export const assignee = (t) => (t.assignees ?? [])[0]?.replace(/^@/, "") ?? null;
const time = (t) => String(t.updatedAt ?? t.createdAt ?? "");

export function sortTasks(list, key) {
  if (key === "done") return list.slice().sort((a, b) => time(b).localeCompare(time(a))).slice(0, DONE_SHOWN);
  if (key === "agent_review" || key === "owner_review") return list.slice().sort((a, b) => time(a).localeCompare(time(b))); // oldest first
  return list.slice().sort((a, b) => ((b.labels ?? []).includes("rework") - (a.labels ?? []).includes("rework"))
    || (PRIO[a.priority] ?? 3) - (PRIO[b.priority] ?? 3) || (a.ordinal ?? 1e12) - (b.ordinal ?? 1e12) || num(a.id) - num(b.id));
}
const num = (id) => Number(String(id).split("-").pop()) || 1e12;

export const isIn = (cfg, t, key) => t.status === cfg.statuses[key];
// a task an agent holds: In Progress or Waiting
export const isHeld = (cfg, t) => isIn(cfg, t, "in_progress") || isIn(cfg, t, "waiting");

// free = what claim.py would take: in Ready for Agent, dependencies done, nobody holds it
export const isFree = (cfg, t) => isIn(cfg, t, "ready") && t.isReady !== false && !(t.assignees ?? []).length;

// ---- agents and roles ----------------------------------------------------------------------------------------

const labelsOf = (x) => {
  const l = x?.labels;
  if (!l) return {};
  if (Array.isArray(l)) return Object.fromEntries(l.map((s) => String(s).split("=")).map(([k, ...v]) => [k, v.join("=")]));
  return l;
};

// every agent Herdr shows, with its role and the board task it holds
export function agentList(cfg, tasks) {
  const labels = new Map(terminals().map((x) => [x.address ?? x.id, labelsOf(x)]));
  const held = new Map();
  for (const t of tasks) {
    const a = assignee(t);
    if (a && isHeld(cfg, t)) held.set(a, t.id);
  }
  return agents().map((a) => {
    const v = labels.get(a.address)?.[ROLE_LABEL];
    return {
      address: a.address, status: a.status, tab: a.tab_name, space: a.space_name, program: a.program,
      role: v === "manager" ? "manager" : v === "reviewer" ? "reviewer" : v === "yes" ? "pool" : null, holds: held.get(a.address) ?? null,
    };
  });
}

const resting = (a) => a.status === "idle" || a.status === "done";
export const manager = (list) => list.find((a) => a.role === "manager") ?? null;
export const managerFree = (list) => { const m = manager(list); return m && resting(m) ? m : null; };
export const reviewer = (list) => list.find((a) => a.role === "reviewer") ?? null;
export const reviewerFree = (list) => { const r = reviewer(list); return r && resting(r) ? r : null; };

// free workers: in the pool, finished their turn, holding no board task
export const available = (list, cooling) =>
  list.filter((a) => a.role === "pool" && resting(a) && !a.holds && !(cooling[a.address] > Date.now()));

// off -> pool -> reviewer -> manager -> off; one reviewer and one manager at a time
export async function cycleRole(a, list) {
  const next = a.role === null ? "yes" : a.role === "pool" ? "reviewer" : a.role === "reviewer" ? "manager" : "";
  if (next === "manager" || next === "reviewer") {
    for (const m of list.filter((x) => x.role === next && x.address !== a.address)) await hc(["label", m.address, `${ROLE_LABEL}=`]);
  }
  return hc(["label", a.address, `${ROLE_LABEL}=${next}`]);
}

// a fresh context (typed, so it is a command and not a message), then the prompt
export async function sendFresh(address, text) {
  const k = await hc(["keys", address, "/", "c", "l", "e", "a", "r", "enter"]);
  if (k.code !== 0) throw new Error(lastLine(k.stderr || k.stdout) || `hc keys exited ${k.code}`);
  const r = await hc(["send", address, text]);
  if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || `hc send exited ${r.code}`);
}
