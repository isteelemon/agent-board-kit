// Taskboard: the owner's Backlog.md board (layout `board`), with workers, a reviewer and a manager.
// The reviewer does every Agent Review round (manager/REVIEWER.md). The manager only handles Agent_Comms
// (tools/comms_peek.py says when, manager/COMMS.md says how) and otherwise stays the owner's partner, so a finished
// task no longer clears its context. Pool workers never see messages. Two parts, by props().part:
//   "strip"  the slim bar over the board: Board / Stories switch, Answers / Terminal switch (which one the stack
//            `lower` under the board shows, shared taskboard.lower, ctrl-shift-y flips it;
//            left out on a tab without a terminal, pagetab.js), what waits for the owner, reviewer and manager, and
//            the Manager switch. Always shown, so it runs the automatic side while Manager is on:
//              - hands out free Ready tasks to free pool workers (claim.py, then a restart of the worker's Claude
//                with the model and effort claim.py names, and a one-line prompt),
//              - gives the reviewer one Agent Review task per round (a restart of its Claude with the ticket's model
//                override or its own default, then "Review round: review TASK-n"),
//              - gives the manager new Agent_Comms messages (/clear, then "Manager round: agent messages"),
//                in parallel with the reviewer's round (only with Agent_Comms on),
//              - moves a task the reviewer left in Agent Review to Waiting, so nothing hangs silently.
//            Handing out and watching cost no tokens: only reviews and messages wake an agent.
//   "board"  the agents (+ Agent opens a form: folder, supplier, role, model, effort, count; it starts Claude or another installed agent app (on its own model) in new tabs, one at a time, TASK-124; a click on a chip opens a menu: role, model, effort, TASK-125; on a worker's or the reviewer's chip the
//            model and effort tags show its default, models.js) and eight columns, To Be Refined .. Done. Cards
//            move To Do <-> Ready; Hand out; Go to agent; on YOUR REVIEW: the review outcome by colour with the AC, review.js; Open review (only with a vault: in the
//            mod file-editor when it is installed, notes.js, else Obsidian), Done, Send back (with a review note it opens
//            the feedback box: the review's decisions and suggestions to answer, written into the note, review.js). A card that belongs to a Jira story carries a chip with the story key and a
//            left stripe in the story colour; a chip row above the columns filters them by story (taskboard.storyFilter).
//            With the strip's Stories tab or ctrl-shift-j (shared taskboard.view = "stories") the same part shows the Stories
//            view instead: one folder per story card (label jira) with its progress, plus "No story"; a click
//            opens the folder's cards with their status, a back button returns (stories.js has the rule).
//            Every card: Details opens it read-only in a dialog (part "card", card.js); from there "Edit in web view"
//            opens the Backlog.md web view (description and AC only; status and assignee stay with this board and
//            claim.py), starting it if it isn't up.
// User values (paths, owner name, status names, vault, Agent_Comms) come from local.json (data.js loadConfig).
// Without it both parts show "not configured" and run nothing.
import { View, div } from "gpui-kit";
import CardView from "./card.js";
import { hasEditor, openInEditor } from "./notes.js";
import { v_flex, h_flex, Input, InputState, Popover, TextareaState, Textarea } from "gpui-base";
import { props, run, shared, setShared, watchFolder, nextCommand, setBadge, agents, panes, spaces, machines, terminals, hc, checking, openOverlay, focused, layout } from "herdr";
import { readyTabs, planTabSweep, sweepFinished } from "./sweep.js";
import { flagStaleClaims } from "./staleclaims.js";
import { isPageTab, isTallTab, findNode, tabCommands } from "./pagetab.js";
import { planNames, planTabNames } from "./names.js";
import { planTabOrder } from "./order.js";
import { parseLimit, effectiveLimit, planWaiting, dueNudges, markNudged, waitedText } from "./waiting.js";
import { sections, noJira } from "./themes.js";
import { UNSORTED_TOKEN, toggleTheme, cleanThemeSelection, filterByTheme, openCounts, showStoryRow, doneWindow, todoWindow } from "./themefilter.js";
import { storyFolders, storyGroups, compareIds, storyColor, filterTasks, toggleToken, cleanSelection, NO_STORY, isStory, storyKey, waitingCount } from "./stories.js";
import { reviewerRun, managerRun, REVIEWER_MODEL, fixedModel, runFor, runTag, modelChoices, isRunLabel, DEFAULT_MODEL, MODEL_LABEL, EFFORT_LABEL } from "./models.js";
import { APPS, CLAUDE, OPENCODE_MODEL, appName, ownModel, roleAllowed, withApp, formTag, ROLES, EFFORT_CHOICES, AGENT_COUNTS, folderChoices, newForm, formProblem, effectiveModel, effectiveCount, single, cleanFolder } from "./newagent.js";
import { MODELS } from "./models.js";
import { reviewInfo, feedbackItems, feedbackTemplate, feedbackBody, feedbackTitle, withFeedback, ARROW } from "./review.js";
import { agentsFor, agentWithWork, clearMarks } from "./release.js";
import {
  columns, loadConfig, readTasks, readThemes, moveTask, claim, release, workerPrompt, reviewerPrompt, reviewNote, openInObsidian,
  assignee, sortTasks, isFree, isIn, agentList, manager, managerFree, reviewer, reviewerFree, available, assignRole,
  sendFresh, sendRun, restartBlock, send, nudgePrompt, MOD, launchAgent, installedApps, setLabel, stamp, commsPrompt, commsPeek, configFrom,
  readCard, readReviewNote, changeReviewNote, backlog,
} from "./data.js";

const C = {
  bg: "#12161d", strip: "#161b24", card: "#1c2433", raised: "#253047", hover: "#222b3d", line: "#2c3548",
  text: "#e7eef8", soft: "#c3ccda", muted: "#8b97aa", dim: "#5d6879", accent: "#e0a15a",
  working: "#5ce08a", blocked: "#ffc14d", done: "#4fd6e8", idle: "#8b97aa", red: "#ef7a85",
  mgr: "#b69cf0", mgrBg: "#241d36", rev: "#f08fc0", revBg: "#35202d", waitBg: "#2a2416", ownerBg: "#1d2a24",
  story: "#8fb4ff", storyBg: "#1b2540",
};
const MODEL_COLOR = { opus: "#c99cf5", sonnet: "#7fc4f0", haiku: "#7fdca8" };
const MODEL_BG = { opus: "#2b2040", sonnet: "#18283a", haiku: "#17291f" };
const STATUS_COLOR = { working: C.working, blocked: C.blocked, done: C.done, idle: C.idle };
const COL_COLOR = {
  refine: C.story, todo: C.muted, ready: C.accent, in_progress: C.working, agent_review: C.rev, owner_review: C.blocked,
  waiting: C.blocked, done: C.done,
};
const PRIO_COLOR = { high: C.red, medium: C.accent, low: C.dim };
// YOUR REVIEW cards by review outcome (review.js): [colour, card background]
const REVIEW_LOOK = { ok: [C.working, "#16291d"], decide: [C.accent, "#2c2313"], missing: [C.red, "#33191e"], none: [C.idle, C.card] };
const MONO = "Geist Mono";
const SANS = "Geist";
const AUTO = "taskboard.auto"; // shared: Manager on (hand-out, reviews, messages)
const COUNTS = "taskboard.counts"; // shared: what the board part read last
const REVIEWING = "taskboard.reviewing"; // shared: {id, at} the task the reviewer reviews now
const MESSAGING = "taskboard.messaging"; // shared: {at} while the manager handles Agent_Comms messages
const NAMES = "taskboard.names"; // shared: {pane: {task, set, prev}} panes the strip named after their task (names.js)
const TAB_NAMES = "taskboard.tabNames"; // shared: {tab: name} tabs the strip named "<address> · TASK-n|role" (names.js, TASK-123)
const WAITING = "taskboard.waiting"; // shared: {task: {agent, since, nudged?}} Waiting tasks held by a non-manager agent (waiting.js)
const STALE_CLAIMS = "taskboard.staleClaims"; // shared: {task: {agent, since, reason, flagged, noted?}}
const HANDING_OUT = "taskboard.handingOut"; // shared: {agent: at} agents mid hand-out (claimed, restarting or being sent the prompt, TASK-68)
const WAIT_LIMIT = "taskboard.waitLimit"; // shared: minutes a worker may hold a Waiting task before the nudge
const FILTER = "taskboard.storyFilter"; // shared: [story card id | "none"] the columns show only these stories; [] = all
const THEME_FILTER = "taskboard.themeFilter"; // shared: [theme key | "~unsorted"] the columns show only these themes; [] = all
const VIEW = "taskboard.view"; // shared: "stories" while the board part shows the Stories view, else the columns
const LOWER = "taskboard.lower"; // shared: "terminal" while the stack `lower` shows the open tab's terminal, else the answers view
const LOWER_STACK = "lower"; // layouts/board.json: the stack under the board with the blocks below
const BOARD_BLOCK = "taskboard"; // layouts/board.json: the board part's block
const LOWER_CHILD = { answers: "answers", terminal: "work" };
const SAFETY_MS = 15000;
const AUTO_MS = 5000;
const NOTE_MAX = 90; // characters of a note the strip shows
const COOL_MS = 90000; // a worker just sent a task is left alone this long, while its status catches up
const GRACE_MS = 120000; // a reviewer or manager that never showed "working" counts as finished after this
const COMMS_MS = 60000; // Agent_Comms is peeked this often (and when the folder changes)
const COMMS_HOLD_MS = 30 * 60000; // a messages round that left its messages unseen isn't repeated for this long

const mono = (size, color, text) => div().font_family(MONO).text_size(size).text_color(color).child(text);
const dot = (color, size = 7) => div().w(size).h(size).flex_none().rounded(size).bg(color);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
// a round is still on while its agent works, or hasn't started yet (within GRACE_MS)
const stillOn = (r, list) => {
  const a = list.find((x) => x.address === r.agent);
  if (a?.status === "working" || a?.status === "blocked") { r.seenWorking = true; return true; }
  return !!a && !r.seenWorking && Date.now() - r.at < GRACE_MS;
};
// `herdr-app check` draws the board from these instead of local.json and Backlog.md (neutral values)
const SAMPLE_CFG = { owner_name: "Alex", board_dir: "C:/check/board", backlog_exe: "backlog", vault_dir: "C:/check/vault", agent_comms_dir: "C:/check/comms" };
const SAMPLE_TASKS = [
  { id: "TASK-1", title: "Sample to do", status: "To Do", priority: "low", labels: ["nice-to-have"] },
  { id: "TASK-2", title: "Sample ready", status: "Ready for Agent", priority: "high", acceptanceCriteriaCount: 2, acceptanceCriteriaCompleted: 0, labels: ["model-opus", "effort-high"] },
  { id: "TASK-3", title: "Sample blocked", status: "Ready for Agent", isReady: false, dependencies: ["TASK-4"] },
  { id: "TASK-4", title: "Sample in progress", status: "In Progress", assignees: ["@t1"], labels: ["rework"] },
  { id: "TASK-5", title: "Sample agent review", status: "Agent Review", assignees: ["@t2"] },
  { id: "TASK-6", title: "Sample owner review", status: "Alex Review", acceptanceCriteriaCount: 1, acceptanceCriteriaCompleted: 1 },
  { id: "TASK-7", title: "Sample message", status: "Alex Review", labels: ["agent-comms"] },
  { id: "TASK-8", title: "Sample waiting", status: "Waiting", assignees: ["@t3"] },
  { id: "TASK-9", title: "Sample done", status: "Done", updatedAt: "2026-01-01 10:00" },
  { id: "TASK-10", title: "ABC-101: Sample story", status: "Waiting", labels: ["jira"] },
  { id: "TASK-10.1", title: "Sample sub-task", status: "In Progress", parentTaskId: "TASK-10", assignees: ["@t4"] },
  { id: "TASK-11", title: "Sample fallback member (ABC-101)", status: "Done", updatedAt: "2026-01-02 10:00" },
  { id: "TASK-12", title: "Sample review with suggestions", status: "Alex Review" },
  { id: "TASK-13", title: "Sample review with a gap", status: "Alex Review" },
];
// review.js outcomes of the sample YOUR REVIEW cards: [card, note text]
const SAMPLE_REVIEWS = {
  "TASK-6": [{ implementationNotes: "Review: [[TASK-6 review]]. Verdict: Approve. No issues.", acceptanceCriteria: [{ index: 1, text: "Sample criterion", checked: true }] },
    "---\nverdict: Approve\n---\n## Decisions for you\n- Merge the branch?\n"],
  "TASK-12": [{ implementationNotes: "Review: [[TASK-12 review]]. Verdict: Approve with suggestions. One nit.", acceptanceCriteria: [{ index: 1, text: "Done part", checked: true }, { index: 2, text: "Open part", checked: false }] },
    "---\nverdict: Approve with suggestions\n---\n## Issues\n### Suggestions\n1. **Rename the helper.** It reads better.\n\n## Decisions for you\n- Merge the branch?\n\n## Checks for you\nRun check 1.\n"],
  "TASK-13": [{ implementationNotes: "Review: [[TASK-13 review]]. Verdict: Wait for author. Tests fail." }, null],
};
// a cx.timer wait, for the steps of an agent's restart (data.js restartClaude)
const sleeper = (cx) => (ms) => new Promise((done) => cx.timer.after(ms, () => done()));
// after a restart (data.js restartClaude): which app and model the agent runs now
const startTag = (run, started) => (started?.app ? `${started.app}, own model` : runTag(run)); // TASK-91
const oldest = (list) => list.slice().sort((a, b) => String(a.updatedAt ?? a.createdAt).localeCompare(String(b.updatedAt ?? b.createdAt)))[0];

export default class Taskboard extends View {
  init(_props, cx) {
    this.part = _props?.part ?? props()?.part ?? "board";
    if (this.part === "card") { this.cardView = new CardView(this, C); this.cardView.init(cx, SAMPLE_CFG); return; }
    this.editor = false; // board: the mod file-editor is installed, review notes open in herdr
    this.cfg = null; // loadConfig(): {ok: true, ...} once read; {ok: false, why} when not configured
    this.tasks = [];
    this.themes = []; // themes.json (themes.js): section order, titles, colours
    this.problem = null; // the board couldn't be read: shown, and the automation rests
    this.themeHint = null; // themes.json is broken: shown only, the automation goes on (TASK-88)
    this.note = null; // {text, bad, at}: the last action's outcome
    this.menu = null; // address of the agent whose chip menu is open
    this.busy = {}; // task id or agent -> true while an action runs
    this.cooling = {}; // worker -> ms until it may get another task
    this.when = null;
    this.reading = false;
    this.again = false;
    this.lastRead = 0;
    this.ticking = false;
    this.review = null; // strip: the reviewer's round {id, at, agent, seenWorking}
    this.round = null; // strip: the manager's messages round {files, at, agent, seenWorking}
    this.mgrWarned = null; // strip: the manager already told that it can't be restarted on Opus (address)
    this.comms = []; // strip: Agent_Comms files for the owner nobody handled yet
    this.commsHold = 0; // strip: no messages round before this (ms)
    this.limitInput = null; // strip: the Waiting limit's minutes field
    this.openStory = null; // board, Stories view: the open folder (story card id, or "none"); null = all folders
    this.expanded = new Set(); // board: ids of the cards opened to show all their facts
    this.cards = new Map(); // board: YOUR REVIEW card id -> {updated, task} (full card, read again when it changes)
    this.reviews = new Map(); // board: YOUR REVIEW card id -> review.js reviewInfo
    this.feedback = new Map(); // board: YOUR REVIEW card id -> its open feedback box {state, items} (review.js)
    this.doneOpen = false; // board: the Done column lists every card, not only the newest few
    this.todoOpen = false; // board: independent To Do window, collapsed on load
    this.form = null; // board: the open "+ Agent" form {folder, app, role, model, effort, count} (newagent.js), or null
    this.apps = [CLAUDE]; // board: the form's suppliers found on this machine (data.js installedApps)
    this.folderInput = null; // board: the form's folder field
    this.starting = false; // board: an agent is being started
    this.tabKind = null; // strip: {page, tall} of the open tab (pagetab.js); null before the first look
    if (this.part === "strip") {
      this.limitInput = InputState.new({ placeholder: "min", value: String(effectiveLimit(shared(WAIT_LIMIT), 5)) });
      this.limitInput.on("change", () => { // a valid number is kept; anything else leaves the old limit in force
        const n = this.fillingInput ? null : parseLimit(this.limitInput.value());
        if (n !== null && n !== shared(WAIT_LIMIT)) setShared(WAIT_LIMIT, n);
      });
      this.limitInput.on("blur", (_e, cx2) => { this.limitInput.set_value(String(this.waitLimit())); cx2.notify(); });
    }
    if (checking()) { // draw the configured board from samples; run no programs, start no timers
      this.cfg = configFrom(SAMPLE_CFG);
      this.tasks = SAMPLE_TASKS;
      for (const [id, [task, note]] of Object.entries(SAMPLE_REVIEWS)) this.reviews.set(id, reviewInfo(task, note));
      if (this.part === "board") { // one open feedback box, so the check draws it too
        const items = feedbackItems(SAMPLE_REVIEWS["TASK-12"][1]);
        const state = TextareaState.new({ value: feedbackTemplate(items) });
        state.set_auto_grow(3, 14);
        this.feedback.set("TASK-12", { state, items });
        this.expanded.add("TASK-12");
      }
      this.comms = ["sample.md"];
      this.apps = APPS.map(([v]) => v);
      return;
    }
    cx.spawn(async (cx) => {
      this.cfg = await loadConfig();
      cx.notify();
      if (!this.cfg.ok) return; // not configured: run nothing
      if (this.limitInput && shared(WAIT_LIMIT) == null) { this.fillingInput = true; this.limitInput.set_value(String(this.cfg.waitingLimit)); this.fillingInput = false; } // the config default, not stored as the owner's choice
      this.watch(cx);
      this.refresh(cx);
      if (this.part === "board") { this.editor = await hasEditor(); cx.notify(); }
      if (this.part === "strip" && this.cfg.comms) { this.watchComms(cx); this.peekComms(cx); }
    });
    cx.timer.every(1000, (cx) => {
      if (this.cfg?.ok && !this.reading && Date.now() - this.lastRead >= SAFETY_MS) this.refresh(cx);
      if (this.part === "strip" && this.cfg?.ok) this.orderTabs();
      cx.notify(); // agent statuses come from Herdr: redraw to follow them
    });
    if (this.part === "strip") {
      // a reload forgets the rounds; the reviewer's and manager's rules make a resend harmless. A stale HANDING_OUT
      // entry (herdr reloaded mid hand-out) would otherwise keep an agent out of every later hand-out for good.
      if (shared(REVIEWING)) setShared(REVIEWING, null);
      if (shared(MESSAGING)) setShared(MESSAGING, null);
      if (shared(HANDING_OUT)) setShared(HANDING_OUT, null);
      cx.timer.every(AUTO_MS, (cx) => this.autoTick(cx));
      cx.timer.every(COMMS_MS, (cx) => this.peekComms(cx));
    }
    cx.spawn(async (cx) => {
      for (;;) { this.command(String(await nextCommand()).replace(/^taskboard\./, ""), cx); cx.notify(); }
    });
  }

  get ok() { return !!this.cfg?.ok; }

  // ---- data ---------------------------------------------------------------------------------------------------

  watch(cx) {
    const dir = `${this.cfg.board}/backlog/tasks`;
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(dir); } catch { return; } // no folder: the safety read covers it
        this.refresh(cx);
      }
    });
  }

  // Agent_Comms: the folder changes (sync) or the minute passes -> peek again (no tokens)
  watchComms(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(this.cfg.comms); } catch { return; } // no folder: the timer covers it
        this.peekComms(cx);
      }
    });
  }

  peekComms(cx) {
    if (!this.ok || !this.cfg.comms || this.peeking) return;
    this.peeking = true;
    cx.spawn(async (cx) => {
      try { this.comms = await commsPeek(this.cfg); } catch (e) { this.say(`Agent_Comms: ${e.message ?? e}`, true); }
      this.peeking = false;
      cx.notify();
    });
  }

  refresh(cx) {
    if (!this.ok) return;
    if (this.reading) { this.again = true; return; }
    this.reading = true;
    this.again = false;
    cx.spawn(async (cx) => {
      try {
        this.tasks = await readTasks(this.cfg);
        const r = await readThemes(this.cfg);
        this.themes = r.themes;
        this.themeHint = r.why ?? null; // not this.problem: that would stop hand-outs and rounds (autoTick)
        this.problem = null;
        this.when = new Date().toTimeString().slice(0, 5);
      } catch (e) {
        this.problem = String(e.message ?? e).slice(0, 200);
      } finally {
        this.reading = false;
        this.lastRead = Date.now();
      }
      if (this.part === "board") { this.share(); await this.readReviews(); }
      if (this.part === "strip") {
        this.badge();
        try { this.sweep(cx); } catch (e) { this.say(`sweep: ${e.message ?? e}`, true); }
        if (!this.problem) { this.nameAgents(); this.trackWaiting(); await this.trackStaleClaims(); }
      }
      cx.notify();
      if (this.again) this.refresh(cx);
    });
  }

  // Strip only, including Manager off. Tabs are rechecked synchronously before closing;
  // terminal history runs at most once a minute, with a guard against overlapping reads.
  sweep(cx) {
    if (checking()) return;
    const key = "taskboard.staleTabs";
    const before = shared(key) ?? {};
    const now = Date.now();
    const plan = () => planTabSweep(readyTabs(spaces(), machines()), panes(),
      new Set(terminals().filter((t) => t.state === "live").map((t) => t.address)),
      before, now, this.cfg.tabSweepMinutes * 60000, focused()?.tab);
    const next = plan();
    if (JSON.stringify(next.records) !== JSON.stringify(before)) setShared(key, next.records);
    for (const id of next.toClose) {
      if (plan().toClose.includes(id)) run("tab.close", { id, confirmed: true });
    }
    if (this.sweeping || now - (this.lastSweep ?? 0) < 60000) return;
    this.sweeping = true;
    this.lastSweep = now;
    cx.spawn(async (cx) => {
      try {
        // Do not remove history still attached to a pane, or displayed in a peek/layout block.
        const protectedAddresses = () => new Set([...panes().map((p) => p.terminal),
          focused()?.terminal, focused()?.shown, focused()?.agent].filter(Boolean));
        await sweepFinished(hc, this.cfg.finishedMinutes * 60000, now, protectedAddresses);
      } catch (e) { this.say(`sweep: ${e.message ?? e}`, true); }
      finally { this.sweeping = false; cx.notify(); }
    });
  }

  count(key) { return this.ok ? this.tasks.filter((t) => isIn(this.cfg, t, key)).length : 0; }

  // Strip only, Manager off too. Unknown core state resets the grace clock rather than declaring holders dead.
  async trackStaleClaims() {
    if (this.trackingClaims || checking()) return;
    this.trackingClaims = true;
    try {
      const next = await flagStaleClaims(hc, (id) => readCard(this.cfg, id),
        (id, note) => backlog(this.cfg, ["task", "edit", id, "--append-notes", note]),
        this.tasks, shared(STALE_CLAIMS) ?? {}, this.cfg.statuses.in_progress,
        Date.now(), this.cfg.staleClaimMinutes * 60000);
      if (JSON.stringify(next) !== JSON.stringify(shared(STALE_CLAIMS) ?? {})) setShared(STALE_CLAIMS, next);
    } catch (e) {
      setShared(STALE_CLAIMS, e.records ?? null);
      this.say(`stale claims: ${e.message ?? e}`, true);
    } finally { this.trackingClaims = false; }
  }

  // Waiting, minus story cards: they never need the owner (TASK-49; new ones are imported to To Be Refined, TASK-116)
  waiting() { return this.ok ? waitingCount(this.tasks, this.cfg.statuses.waiting) : 0; }

  share() {
    const counts = { ready: this.tasks.filter((t) => isFree(this.cfg, t, this.tasks)).length, owner: this.count("owner_review"), waiting: this.waiting(), when: this.when, problem: this.problem };
    if (JSON.stringify(counts) !== JSON.stringify(shared(COUNTS) ?? {})) setShared(COUNTS, counts);
  }

  // the taskbar badge: what waits for the owner
  badge() {
    const n = this.count("owner_review") + this.waiting();
    if (n !== this.badged) { this.badged = n; setBadge(n ? String(n) : null); }
  }

  // strip only, after every board read (task files changed, or the safety read): each agent's pane is named after
  // the task it holds and gets its old name back when it holds none, so claim, hand-in and release all follow.
  // Its tab is called "<address> · TASK-n" (or "· <role>" without a task), unless named by hand (TASK-123).
  // Runs with Manager off too.
  nameAgents() {
    try {
      const before = shared(NAMES) ?? {};
      const holding = [this.cfg.statuses.in_progress, this.cfg.statuses.waiting];
      const { renames, records } = planNames(this.tasks, agents(), panes(), before, holding);
      for (const r of renames) run("pane.rename", { pane: r.pane, name: r.name });
      if (JSON.stringify(records) !== JSON.stringify(before)) setShared(NAMES, records);
      const tabsBefore = shared(TAB_NAMES) ?? {};
      const list = agentList(this.cfg, this.tasks).map((a) => ({ address: a.address, tab: a.tabId, role: a.role, holds: a.holds }));
      const tabs = planTabNames(list, spaces().flatMap((s) => s.tabs ?? []), tabsBefore);
      for (const r of tabs.renames) run("tab.rename", { id: r.tab, name: r.name });
      if (JSON.stringify(tabs.records) !== JSON.stringify(tabsBefore)) setShared(TAB_NAMES, tabs.records);
    } catch (e) {
      this.say(`naming agents: ${e.message ?? e}`, true);
    }
  }

  // strip only, every second: the agents' tabs stand manager, reviewer, pool, like the agent line (order.js). Only
  // moves when the order is off (a new agent, a changed role, a tab dragged elsewhere). Runs with Manager off too.
  orderTabs() {
    const list = agentList(this.cfg, this.tasks).map((a) => ({ tab: a.tabId, role: a.role }));
    for (const m of planTabOrder(spaces(), list)) run("tab.move", { id: m.tab, index: m.index });
  }

  // the Waiting limit in minutes: the strip's field (shared), else the config default
  waitLimit() { return effectiveLimit(shared(WAIT_LIMIT), this.cfg?.waitingLimit); }

  // strip only, after every board read: the clock of each Waiting task a non-manager agent holds (waiting.js).
  // Runs with Manager off too, so the card shows waiting-since either way; only the nudge needs Manager on.
  trackWaiting() {
    const list = agentList(this.cfg, this.tasks);
    const managers = list.filter((a) => a.role === "manager").map((a) => a.address);
    const before = shared(WAITING) ?? {};
    const next = planWaiting(this.tasks, before, this.cfg.statuses.waiting, managers, Date.now());
    if (JSON.stringify(next) !== JSON.stringify(before)) setShared(WAITING, next);
  }

  // Manager on: one prompt per Waiting episode to an agent that rests past the limit (summary into the notes, then
  // claim.py --park). A failed send is retried on the next tick; the record is marked only after it went out.
  async nudgeWaiting(cx) {
    const list = agentList(this.cfg, this.tasks);
    for (const n of dueNudges(shared(WAITING) ?? {}, list, this.waitLimit(), Date.now())) {
      if (this.cooling[n.agent] > Date.now()) continue;
      try {
        await send(n.agent, nudgePrompt(n.id, this.cfg.statuses.waiting, n.agent, `${this.cfg.python} -I ${this.cfg.board}/tools/claim.py`));
      } catch (e) { // a failed nudge must not stop the hand-out; it is retried on the next tick
        this.say(`${n.id}: nudge to @${n.agent} failed: ${e.message ?? e}`, true);
        continue;
      }
      setShared(WAITING, markNudged(shared(WAITING) ?? {}, n.id, Date.now()));
      this.say(`${n.id}: @${n.agent} waited over ${this.waitLimit()} min → asked to hand over and park`);
      cx.notify();
    }
  }

  // ---- actions ------------------------------------------------------------------------------------------------

  say(text, bad = false) { this.note = { text, bad, at: Date.now() }; }

  // key: the status key to move to; label: what the note says instead of the status name
  edit(cx, t, key, extra = [], label = null) {
    if (this.busy[t.id]) return;
    this.busy[t.id] = true;
    cx.spawn(async (cx) => {
      try { await moveTask(this.cfg, t.id, key, extra); this.say(`${t.id} → ${label ?? this.cfg.statuses[key]}`); } catch (e) { this.say(`${t.id}: ${e.message ?? e}`, true); }
      delete this.busy[t.id];
      this.refresh(cx);
      cx.notify();
    });
    cx.notify();
  }

  // claims taskId (or the next free task) for a free pool worker, restarts its Claude with the model and
  // effort claim.py names (or, from a claim.py without that line, the ticket's override, then the worker's default),
  // then sends it the prompt. A failed restart or send gives the task back and rests the worker for COOL_MS.
  // Which worker (release.js, TASK-83): for the next task the first one with a free task it may get (not one it
  // released); for a named task the first one that didn't release it, else the releaser.
  // The strip's auto side and the board's own clicks run as two Taskboard instances with separate this.busy, so
  // from the pick until this ends (success or failure) the agent is also marked in the shared key HANDING_OUT
  // (TASK-68): available() in the other instance excludes it, so a hand-out mid-restart can't pick it twice.
  async handOut(cx, taskId) {
    const free = available(agentList(this.cfg, this.tasks), this.cooling, shared(HANDING_OUT));
    if (!free.length) { this.say("No free worker in the pool. Click agents above the columns to add them.", true); cx.notify(); return false; }
    const named = taskId ? this.tasks.find((t) => t.id === taskId) : null;
    const pick = taskId ? agentsFor(free, named)[0] : agentWithWork(free, this.tasks.filter((t) => isFree(this.cfg, t, this.tasks)));
    if (!pick) { this.say(`Nothing in ${this.cfg.statuses.ready} for the free workers: they released what is there.`); cx.notify(); return false; }
    const agent = pick.address;
    const labels = pick.labels;
    this.busy[agent] = true;
    if (taskId) this.busy[taskId] = true;
    setShared(HANDING_OUT, { ...shared(HANDING_OUT), [agent]: Date.now() });
    cx.notify();
    let ok = false;
    try {
      const got = await claim(this.cfg, agent, taskId);
      if (!got.ok) {
        this.say(got.code === 3 ? (got.line || (taskId ? `${taskId} is no longer free.` : `Nothing free in ${this.cfg.statuses.ready}.`)) : `claim failed: ${got.line}`, got.code !== 3);
      } else {
        const run = got.run ?? runFor(this.tasks.find((t) => t.id === got.id), labels);
        this.say(`${got.id} → @${agent}: starting ${runTag(run)}…`);
        cx.notify();
        try {
          const started = await sendRun(agent, run, workerPrompt(got.id, agent, this.cfg), sleeper(cx));
          this.cooling[agent] = Date.now() + COOL_MS;
          this.say(`${got.id} → @${agent} (${startTag(run, started)})`);
          ok = true;
        } catch (e) {
          this.cooling[agent] = Date.now() + COOL_MS;
          await release(this.cfg, agent, got.id);
          this.say(`Couldn't start ${agent}; ${got.id} is back in ${this.cfg.statuses.ready}: ${e.message ?? e}`, true);
        }
      }
    } catch (e) {
      this.say(`hand-out failed: ${e.message ?? e}`, true);
    }
    delete this.busy[agent];
    if (taskId) delete this.busy[taskId];
    const left = { ...shared(HANDING_OUT) };
    delete left[agent];
    setShared(HANDING_OUT, left);
    this.refresh(cx);
    cx.notify();
    return ok;
  }

  // the strip's job while Manager is on: follow the running rounds, start the next ones, hand out work
  autoTick(cx) {
    if (!shared(AUTO) || this.ticking || !this.ok || this.problem) return;
    this.ticking = true;
    cx.spawn(async (cx) => {
      try {
        await this.followRounds(cx);
        await this.startRounds(cx);
        await this.nudgeWaiting(cx);
        // only when a free worker may get a free task: a task its releaser can't get waits for another worker
        if (agentWithWork(available(agentList(this.cfg, this.tasks), this.cooling, shared(HANDING_OUT)), this.tasks.filter((t) => isFree(this.cfg, t, this.tasks)))) await this.handOut(cx);
      } catch (e) {
        this.say(`manager: ${e.message ?? e}`, true);
      } finally {
        this.ticking = false;
        cx.notify();
      }
    });
  }

  async followRounds(cx) {
    const list = agentList(this.cfg, this.tasks);
    const m = this.round;
    if (m && !stillOn(m, list)) { // done when the messages it was sent for are no longer new
      const now = await commsPeek(this.cfg);
      const left = now.filter((f) => m.files.includes(f));
      if (left.length) { this.commsHold = Date.now() + COMMS_HOLD_MS; this.say(`The manager left ${left.length} message(s) unhandled; check its tab.`, true); }
      this.comms = now;
      this.round = null;
      setShared(MESSAGING, null);
    }
    const r = this.review;
    if (r && !stillOn(r, list)) { // the reviewer is gone or finished its round: the task must have left Agent Review
      const t = this.tasks.find((x) => x.id === r.id);
      if (t && isIn(this.cfg, t, "agent_review") && !this.reading) {
        await moveTask(this.cfg, t.id, "waiting", ["--append-notes", `The reviewer (@${r.agent}) ended its round on ${stamp()} without moving this task; check its tab.`]);
        this.say(`${t.id}: the reviewer left it in review → ${this.cfg.statuses.waiting}`, true);
        this.refresh(cx);
      }
      this.review = null;
      setShared(REVIEWING, null);
    }
  }

  // one round per agent at a time: the manager takes new messages, the reviewer the oldest Agent Review task
  async startRounds(cx) {
    const list = agentList(this.cfg, this.tasks);
    const m = this.cfg.comms && !this.round && managerFree(list);
    if (m && this.comms.length && Date.now() >= this.commsHold) {
      // the manager runs on Opus: a manager on another model (or one started by hand, no model_now) is restarted on
      // Opus first. The round starts with a fresh context anyway, so the restart loses nothing.
      const { run, restart } = managerRun(m.labels);
      const block = restart ? await restartBlock(m.address) : null;
      const prompt = commsPrompt(this.comms.length, this.cfg);
      let how = "";
      if (block?.skip) { // nothing to type into: wait, the next round checks again
        this.commsHold = Date.now() + COOL_MS;
        throw new Error(`messages round: manager @${m.address}: ${block.reason}`);
      }
      if (restart && !block) {
        try {
          await sendRun(m.address, run, prompt, sleeper(cx));
          how = ` (restarted on ${runTag(run)})`;
        } catch (e) {
          this.commsHold = Date.now() + COOL_MS; // not again on the next tick
          throw new Error(`couldn't restart the manager @${m.address} on Opus: ${e.message ?? e}`);
        }
      } else {
        if (block && this.mgrWarned !== m.address) { // said once per manager: the round runs on the model it has
          this.mgrWarned = m.address;
          this.say(`manager @${m.address} doesn't run Opus and can't be restarted (${block.reason}); start it on Opus by hand`, true);
        }
        await sendFresh(m.address, prompt);
      }
      this.round = { files: this.comms.slice(), at: Date.now(), agent: m.address, seenWorking: false };
      setShared(MESSAGING, { at: Date.now() });
      this.say(`${plural(this.comms.length, "message")} → manager @${m.address}${how}`);
      cx.notify();
    }
    const rv = !this.review && reviewerFree(list);
    const t = rv && !(this.cooling[rv.address] > Date.now()) && oldest(this.tasks.filter((x) => isIn(this.cfg, x, "agent_review")));
    if (!t) return;
    const run = reviewerRun(t, rv.labels); // always Opus (model-* label and chip ignored), effort as usual; no Opus cap for the reviewer
    let started;
    try {
      started = await sendRun(rv.address, run, reviewerPrompt(t.id, assignee(t), this.cfg), sleeper(cx));
    } catch (e) {
      this.cooling[rv.address] = Date.now() + COOL_MS; // not again on the next tick
      throw new Error(`couldn't start the reviewer for ${t.id}: ${e.message ?? e}`);
    }
    this.review = { id: t.id, at: Date.now(), agent: rv.address, seenWorking: false };
    setShared(REVIEWING, { id: t.id, at: Date.now() });
    this.say(`${t.id} → reviewer @${rv.address} (${startTag(run, started)})`);
    cx.notify();
  }

  // "+ Agent": open or close the form; the folder starts at the configured default (agent_default_folder)
  toggleForm(cx) {
    if (this.form) { this.form = null; cx.notify(); return; }
    this.form = newForm(this.cfg.agentFolder ?? "");
    if (!this.folderInput) {
      this.folderInput = InputState.new({ placeholder: "folder, e.g. C:/git/my-repo", value: this.form.folder });
      this.folderInput.on("change", () => { if (this.form && !this.fillingFolder) this.form.folder = this.folderInput.value(); });
    } else this.setFolder(this.form.folder);
    cx.spawn(async (cx) => { this.apps = await installedApps(); cx.notify(); }); // looked up on every open: one may be new
    cx.notify();
  }

  setFolder(f) { this.fillingFolder = true; this.folderInput.set_value(f); this.fillingFolder = false; if (this.form) this.form.folder = f; }

  startAgent(cx) {
    if (this.starting || !this.form) return;
    const form = { ...this.form, folder: cleanFolder(this.folderInput?.value() ?? this.form.folder) };
    const problem = formProblem(form);
    if (problem) { this.say(problem, true); cx.notify(); return; }
    // one after another: launchAgent takes the first new address as its agent, so two at once could swap labels
    const n = effectiveCount(form);
    const what = formTag(form);
    this.starting = true;
    this.say(n > 1 ? `Starting ${n} agents in ${form.folder}…` : `Starting an agent in ${form.folder}…`);
    cx.notify();
    cx.spawn(async (cx) => {
      const started = [];
      try {
        for (let i = 0; i < n; i++) {
          if (n > 1) { this.say(`Starting agent ${i + 1} of ${n} in ${form.folder}…`); cx.notify(); }
          started.push((await launchAgent(form, sleeper(cx))).address);
        }
        this.say(`Started ${started.map((a) => `@${a}`).join(", ")} in ${form.folder} (${what})`);
        this.form = null;
      } catch (e) {
        const done = started.length ? ` (started ${started.map((a) => `@${a}`).join(", ")} before that)` : "";
        this.say(`+ Agent: ${e.message ?? e}${done}`, true);
      }
      this.starting = false;
      cx.notify();
    });
  }

  // the form: folder (default from the config, running agents' folders to pick), supplier (only when there is more than
  // Claude), role, model, effort, count (1-4; one for reviewer and manager). Another supplier than Claude has no model or
  // effort here: it runs on the model set in its own settings.
  agentForm(agents) {
    const f = this.form;
    const folders = folderChoices(this.cfg.agentFolder, panes().filter((p) => p.terminal && agents.some((a) => a.address === p.terminal)).map((p) => p.cwd));
    const seg = (id, label, on, go, dim) => div().id(id).flex_none().px(8).py(2).rounded(5).border(1).border_color(on ? C.accent : C.line)
      .bg(on ? "#2a2214" : "#00000000").font_family(MONO).text_size(11).text_color(on ? C.accent : dim ? C.dim : C.soft)
      .cursor_pointer().hover((st) => st.opacity(0.85)).on_click((_e, cx) => { cx.stop_propagation(); go(cx); }).child(label);
    const row = (label, ...kids) => h_flex().gap(6).items_center().flex_wrap().child(div().w(60).flex_none().child(mono(10, C.dim, label))).children(kids);
    const fixed = fixedModel(f.role); // reviewer and manager: Opus, not a choice
    const own = ownModel(f);
    return v_flex().id("tb-agent-form").w_full().flex_none().gap(6).p(8).rounded(6).border(1).border_color(C.line).bg(C.strip)
      .child(row("FOLDER", Input.new(this.folderInput).id("tb-form-folder").w(420).h(22).px(6).rounded(5).border(1).border_color(C.line).bg(C.raised).text_size(11).text_color(C.text)))
      .when(folders.length > 0, (el) => el.child(row("", ...folders.map((d, i) => seg(`tb-form-dir-${i}`, d, cleanFolder(f.folder).toLowerCase() === d.toLowerCase(), () => this.setFolder(d))))))
      .when(this.apps.length > 1, (el) => el.child(row("SUPPLIER", ...APPS.filter(([v]) => this.apps.includes(v)).map(([v, l]) =>
        seg(`tb-form-app-${v}`, l, (f.app ?? CLAUDE) === v, (cx) => { this.form = withApp(f, v); cx.notify(); })))))
      .child(row("ROLE", ...ROLES.map(([v, l]) => seg(`tb-form-role-${v || "off"}`, l, f.role === v, (cx) => { if (roleAllowed(f, v)) { f.role = v; cx.notify(); } }, !roleAllowed(f, v))),
        ...(own ? [mono(10, C.dim, "reviewer and manager always run on Claude Opus")] : [])))
      .when(own, (el) => el.child(row("MODEL", mono(11, C.soft, `set in ${appName(f.app)} itself (use ${OPENCODE_MODEL})`))))
      .when(!own, (el) => el.child(row("MODEL", ...MODELS.map((m) => seg(`tb-form-model-${m}`, m, effectiveModel(f) === m, (cx) => { if (!fixed) { f.model = m; cx.notify(); } }, !!fixed)),
        ...(fixed ? [mono(10, C.dim, `the ${f.role} always runs on Opus`)] : [])))
        .child(row("EFFORT", ...EFFORT_CHOICES.map((e) => seg(`tb-form-effort-${e}`, e, f.effort === e, (cx) => { f.effort = e; cx.notify(); })))))
      .child(row("COUNT", ...AGENT_COUNTS.map((n) => seg(`tb-form-count-${n}`, String(n), effectiveCount(f) === n, (cx) => { if (!single(f.role)) { f.count = n; cx.notify(); } }, single(f.role))),
        ...(single(f.role) ? [mono(10, C.dim, "there is one reviewer and one manager")] : [])))
      .child(h_flex().gap(6).items_center()
        .child(div().w(60).flex_none())
        .child(this.btn("tb-form-go", this.starting ? "Starting…" : effectiveCount(f) > 1 ? `Start ${effectiveCount(f)} agents` : "Start agent", "go", (cx) => this.startAgent(cx), this.starting))
        .child(this.btn("tb-form-cancel", "Cancel", "plain", (cx) => { this.form = null; cx.notify(); })));
  }

  // the chip menu's role rows (data.js assignRole clears reviewer/manager from the agent that had it)
  chooseRole(cx, a, role, list) {
    this.menu = null;
    if (this.busy[a.address]) return;
    this.busy[a.address] = true;
    cx.spawn(async (cx) => {
      const r = await assignRole(a.address, role, list);
      if (r.code !== 0) this.say(`hc label ${a.address}: ${(r.stderr || r.stdout).trim()}`, true);
      delete this.busy[a.address];
      cx.notify();
    });
    cx.notify();
  }

  // a model or effort row in the chip menu: sets that label ("" clears it).
  // Takes effect at the agent's next hand-out or review round, when the board restarts its Claude.
  setRun(cx, a, key, value) {
    this.menu = null;
    if (this.busy[a.address]) return;
    this.busy[a.address] = true;
    cx.spawn(async (cx) => {
      const r = await setLabel(a.address, key, value);
      if (r.code !== 0) this.say(`hc label ${a.address}: ${(r.stderr || r.stdout).trim()}`, true);
      delete this.busy[a.address];
      cx.notify();
    });
    cx.notify();
  }

  // Details: the card, read-only, in a dialog (card.js)
  details(t) { openOverlay({ mod: MOD, kind: "dialog", width: 900, height: 0.88, props: { part: "card", id: t.id } }); }

  // YOUR REVIEW cards (not Agent_Comms ones): the full card, read again only when it changed, and the review note, read
  // on every refresh (the owner's feedback changes it without touching the card). A card that can't be read keeps what
  // it showed; one that left the column is forgotten.
  async readReviews() {
    const ids = new Set();
    for (const t of this.tasks) {
      if (!isIn(this.cfg, t, "owner_review") || (t.labels ?? []).includes("agent-comms")) continue;
      ids.add(t.id);
      try {
        const updated = t.updatedAt ?? t.updatedDate ?? null;
        let c = this.cards.get(t.id);
        if (!c || updated === null || c.updated !== updated) { c = { updated, task: await readCard(this.cfg, t.id) }; this.cards.set(t.id, c); }
        this.reviews.set(t.id, reviewInfo(c.task, await readReviewNote(this.cfg, t.id)));
      } catch { /* keep the last one */ }
    }
    for (const m of [this.cards, this.reviews]) for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id);
    for (const id of [...this.feedback.keys()]) if (!ids.has(id)) this.closeFeedback(id); // moved elsewhere (web view, CLI)
  }

  // a YOUR REVIEW card's outcome: level chip with its reasons, the reviewer's one-line summary, the AC with their state
  reviewBlock(rv, id) {
    const [fg] = REVIEW_LOOK[rv.level] ?? REVIEW_LOOK.none;
    const why = [...rv.why, ...(rv.decisions ? [`${rv.decisions} decision${rv.decisions > 1 ? "s" : ""}`] : [])];
    return v_flex().id(`rv-block-${id}`).w_full().gap(4)
      .child(h_flex().flex_wrap().gap(6).items_center()
        .child(h_flex().flex_none().gap(4).items_center().px(6).py(1).rounded(4).border(1).border_color(fg)
          .child(dot(fg, 6)).child(mono(10, fg, rv.text)))
        .when(!!rv.verdict && rv.level !== "ok", (el) => el.child(mono(10, C.soft, rv.verdict)))
        .when(why.length > 0, (el) => el.child(mono(10, C.muted, why.join(" · ")))))
      .when(!!rv.line, (el) => el.child(div().font_family(SANS).text_size(11).text_color(C.soft).child(rv.line)))
      .children(rv.ac.map((c) => h_flex().w_full().gap(5).items_start()
        .child(mono(11, c.checked ? C.working : C.accent, c.checked ? "☑" : "☐"))
        .child(div().flex_1().min_w(0).font_family(SANS).text_size(11).text_color(c.checked ? C.soft : C.text).child(`#${c.index} ${c.text}`))));
  }

  // Send back on a card with a review note: the feedback box, prefilled with what the review asks of the owner
  openFeedback(cx, t) {
    if (this.feedback.has(t.id)) { this.feedback.get(t.id).state.focus(); return; }
    const state = TextareaState.new({ placeholder: "What should change? Answer the items, or write freely." });
    state.set_auto_grow(3, 14);
    const f = { state, items: [] };
    this.feedback.set(t.id, f);
    this.expanded.add(t.id);
    cx.spawn(async (cx) => {
      const items = feedbackItems(await readReviewNote(this.cfg, t.id));
      if (this.feedback.get(t.id) !== f) return; // closed meanwhile
      f.items = items;
      if (!state.value().trim()) state.set_value(feedbackTemplate(items));
      state.focus();
      cx.notify();
    });
    cx.notify();
  }

  closeFeedback(id) {
    const f = this.feedback.get(id);
    if (!f) return;
    this.feedback.delete(id);
    f.state.release();
  }

  // action "back": the owner's text into the review note, then the card back to Ready with the rework label;
  // "done": the answers (if any) into the note, then Done. A note that can't be written moves nothing.
  sendFeedback(cx, t, action) {
    const f = this.feedback.get(t.id);
    if (!f || this.busy[t.id]) return;
    const body = feedbackBody(f.state.value(), f.items);
    if (action === "back" && !body) { this.say(`${t.id}: write what should change first`, true); cx.notify(); return; }
    const { owner, statuses: S } = this.cfg;
    const at = stamp();
    const title = feedbackTitle(owner, at, action === "back" ? "sent back" : "accepted");
    this.busy[t.id] = true;
    cx.spawn(async (cx) => {
      try {
        if (body) await changeReviewNote(this.cfg, t.id, (old) => withFeedback(old, { owner, at, action: action === "back" ? "sent back" : "accepted", body }));
        if (action === "back") {
          await moveTask(this.cfg, t.id, "ready", ["-a", "", "--add-label", "rework", ...clearMarks(t), "--append-notes",
            `Review findings (${owner}, ${at}): sent back by ${owner}. Read the "${title}" section in [[${t.id} review]] and the latest notes here; ask with -s "${S.waiting}" if it is unclear.`]);
        } else {
          await moveTask(this.cfg, t.id, "done", ["--remove-label", "rework", "--append-notes",
            `Approved by ${owner} on ${at}.${body ? ` Answers in the "${title}" section of [[${t.id} review]].` : ""}`]);
        }
        this.closeFeedback(t.id);
        this.say(`${t.id} → ${action === "back" ? "sent back with feedback" : S.done}`);
      } catch (e) { this.say(`${t.id}: ${e.message ?? e}`, true); }
      delete this.busy[t.id];
      this.refresh(cx);
      cx.notify();
    });
    cx.notify();
  }

  // the feedback box on a card; clicks inside it don't fold the card
  feedbackBox(t) {
    const f = this.feedback.get(t.id);
    const busy = !!this.busy[t.id];
    const hint = f.items.length ? `answer after ${ARROW}; unanswered lines are left out; free text anywhere` : "what should change, or notes on your decision";
    return v_flex().id(`fb-${t.id}`).w_full().gap(6).p(8).rounded(6).border(1).border_color(C.accent).bg(C.bg)
      .on_click((_e, cx) => cx.stop_propagation())
      .child(h_flex().gap(6).items_center().child(mono(10, C.accent, "YOUR FEEDBACK")).child(mono(10, C.muted, hint)))
      .child(Textarea.new(f.state).w_full().px(8).py(6).rounded(5).border(1).border_color(C.line).bg(C.card).text_size(12).text_color(C.text))
      .child(h_flex().flex_wrap().gap(6)
        .child(this.btn(`fbb-${t.id}`, "Send back with feedback", "go", (cx) => this.sendFeedback(cx, t, "back"), busy))
        .child(this.btn(`fbd-${t.id}`, `${this.cfg.statuses.done} ✓ with these answers`, "ok", (cx) => this.sendFeedback(cx, t, "done"), busy))
        .child(this.btn(`fbc-${t.id}`, "Cancel", "plain", (cx) => { this.closeFeedback(t.id); cx.notify(); }, busy)));
  }

  // Open review: the note in herdr's editor tab under the board, or in Obsidian (no editor, or asked for)
  openReview(cx, id, obsidian = false) {
    cx.spawn(async (cx) => {
      const path = reviewNote(this.cfg, id);
      const here = !obsidian && await hasEditor();
      const r = here ? await openInEditor(path) : await openInObsidian(this.cfg, path);
      this.say(r.ok ? `${id} review → ${here ? "editor" : "Obsidian"}` : `${id}: ${r.why}`, !r.ok);
      cx.notify();
    });
  }

  goTo(address) { run("agent.focus", { terminal: address }); }

  // the board part's two views: the status columns, or the Stories view (open: a folder to open there)
  storiesShown() { return shared(VIEW) === "stories"; }
  // the stack under the board: answers view (default) or the open tab's terminal. herdr keeps the stack's choice
  // itself; the shared key only tells the strip which tab to underline.
  lowerShown() { return shared(LOWER) === "terminal" ? "terminal" : "answers"; }
  // On a page tab (pagetab.js) there is nothing to switch: the stack shows the tab, the owner's choice stays as it was.
  showLower(which) {
    if (this.onPage()) return;
    run("layout.select", { stack: LOWER_STACK, child: LOWER_CHILD[which] });
    if (this.lowerShown() !== which) setShared(LOWER, which);
  }
  onPage() { return isPageTab(focused()?.tab, panes()); }
  // strip, on every draw: a page tab shows itself in the stack, a tall one (Agent usage) also hides the board above it;
  // leaving it brings the board and the owner's choice back. Only this may select a child of the stack or hide the board.
  followTab(cx) {
    if (checking()) return;
    const tab = focused()?.tab;
    const now = { page: isPageTab(tab, panes()), tall: isTallTab(tab, panes()) };
    const was = this.tabKind;
    if (was && was.page === now.page && was.tall === now.tall) return;
    this.tabKind = now;
    cx.spawn(async (cx) => { // commands run after the draw
      await cx.sleep(0);
      const hidden = findNode(layout(), BOARD_BLOCK)?.hidden === true;
      for (const [c, args] of tabCommands(was, now, { hidden, choice: LOWER_CHILD[this.lowerShown()], stack: LOWER_STACK, tabChild: LOWER_CHILD.terminal, board: BOARD_BLOCK })) run(c, args);
    });
  }
  showBoard() { if (this.storiesShown()) setShared(VIEW, "columns"); }
  showStories(open) {
    if (open !== undefined) this.openStory = open;
    if (!this.storiesShown()) setShared(VIEW, "stories");
  }

  // Every part gets every command: a shared switch (view, Manager) is flipped by the strip only, else the
  // two parts flip it twice and nothing changes (TASK-58). The board part keeps what needs its own state.
  command(c, cx) {
    if (this.part === "strip") {
      if (c === "board") this.showBoard();
      else if (c === "stories" || c === "toggle") { if (this.storiesShown()) this.showBoard(); else this.showStories(); }
      else if (c === "auto") { if (this.ok) setShared(AUTO, !shared(AUTO)); }
      else if (c === "lower") this.showLower(this.lowerShown() === "answers" ? "terminal" : "answers");
      else if (c === "answers" || c === "terminal") this.showLower(c);
    }
    if (c === "refresh" && this.ok) this.refresh(cx);
    else if (c === "handout" && this.part === "board" && this.ok) cx.spawn(async (cx) => { await this.handOut(cx); });
  }

  // ---- drawing ------------------------------------------------------------------------------------------------

  render(cx) {
    if (this.cardView) return this.cardView.render();
    if (this.cfg && !this.cfg.ok) return this.part === "strip" ? this.unconfiguredStrip() : this.unconfiguredBoard();
    if (this.part === "strip") { this.followTab(cx); return this.strip(); }
    return this.ok && shared(VIEW) === "stories" ? this.stories() : this.board();
  }

  unconfiguredStrip() {
    return h_flex().id("tb-strip").size_full().px(8).gap(10).items_center().bg(C.strip).border_b(1).border_color(C.line)
      .child(dot(C.blocked, 6))
      .child(mono(11, C.blocked, "Taskboard not configured, run install.py"))
      .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(C.dim).child(this.cfg.why));
  }

  unconfiguredBoard() {
    return v_flex().id("tb-board").size_full().bg(C.bg).px(14).py(14).gap(8)
      .child(div().font_family(SANS).text_size(15).text_color(C.text).child("Taskboard not configured"))
      .child(div().font_family(SANS).text_size(12).text_color(C.soft)
        .child("Run install.py from the agent board kit: it writes local.json beside this mod with the board folder, the Backlog.md program and the owner's name."))
      .child(mono(11, C.dim, this.cfg.why));
  }

  btn(id, label, kind, onClick, disabled = false) {
    const [bg, fg, border] = kind === "go" ? [C.accent, "#1a1206", C.accent] : kind === "on" ? [C.working, "#08180f", C.working]
      : kind === "ok" ? [C.working, "#08180f", C.working] : [C.raised, C.text, C.line];
    return div().id(id).flex_none().px(8).py(2).rounded(5).bg(bg).border(1).border_color(border).text_color(fg)
      .font_family(SANS).text_size(12).when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer().hover((st) => st.opacity(0.85))
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
      .child(label);
  }

  noteLine(el) { // one line in the strip: longer notes are cut with "…", so put hints before variable text
    const t = this.note?.text ?? "";
    return el.when(!!this.note && Date.now() - this.note.at < 20000, (e) => e.child(mono(11, this.note.bad ? C.red : C.working, t.length > NOTE_MAX ? `${t.slice(0, NOTE_MAX - 1)}…` : t)));
  }

  strip() {
    const ok = this.ok;
    const counts = shared(COUNTS) ?? {};
    const ready = counts.ready ?? (ok ? this.tasks.filter((t) => isFree(this.cfg, t, this.tasks)).length : 0);
    const owner = counts.owner ?? this.count("owner_review");
    const waiting = counts.waiting ?? this.waiting();
    const auto = Boolean(shared(AUTO));
    const list = ok ? agentList(this.cfg, this.tasks) : [];
    const pool = list.filter((a) => a.role === "pool");
    const freeN = available(pool, this.cooling, shared(HANDING_OUT)).length;
    const m = manager(list);
    const rv = reviewer(list);
    const reviewing = shared(REVIEWING);
    const messaging = shared(MESSAGING);
    const comms = ok && !!this.cfg.comms;
    const stories = shared(VIEW) === "stories";
    const lower = this.lowerShown();
    const page = this.onPage();
    const tab = (id, label, on, extra, go) => h_flex().id(`tb-${id}`).h_full().flex_none().px(10).gap(6).items_center().relative()
      .cursor_pointer().font_family(SANS).text_size(12).text_color(on ? C.text : C.muted).hover((st) => st.text_color(C.text))
      .on_click(go)
      .child(div().child(label))
      .children(extra)
      .child(div().absolute().bottom(0).left(6).right(6).h(2).rounded(1).bg(on ? C.accent : "#00000000"));
    const problem = this.problem ?? counts.problem;
    const pill = (n, text, color) => h_flex().gap(5).items_center().child(dot(color, 6)).child(mono(11, color, `${n} ${text}`));
    return this.noteLine(h_flex().id("tb-strip").size_full().px(8).gap(10).items_center().bg(C.strip).border_b(1).border_color(C.line)
      .child(tab("taskboard", "▦ Board", !stories,
        ready ? [div().px(5).rounded(8).bg(C.accent).text_color("#1a1206").text_size(10).font_weight(700).child(`${ready} ready`)] : [],
        () => this.showBoard()))
      .child(tab("stories", "▤ Stories", stories, [], () => this.showStories()))
      .child(div().w(1).h(14).bg(C.line))
      .when(!page, (el) => el
        .child(tab("answers", "≡ Answers", lower === "answers", [], () => this.showLower("answers")))
        .child(tab("terminal", "▭ Terminal", lower === "terminal", [], () => this.showLower("terminal")))
        .child(div().w(1).h(14).bg(C.line)))
      .when(owner > 0, (el) => el.child(pill(owner, "for your review", C.blocked)))
      .when(waiting > 0, (el) => el.child(pill(waiting, "waiting on you", C.blocked)))
      .when(comms && this.comms.length > 0, (el) => el.child(pill(this.comms.length, `new Agent_Comms ${this.comms.length === 1 ? "message" : "messages"}`, C.mgr)))
      .child(div().flex_1())
      .when(!!problem, (el) => el.child(mono(11, C.red, `backlog: ${String(problem).slice(0, 70)}`)))
      .when(!problem && !!this.themeHint, (el) => el.child(mono(11, C.red, "themes.json is broken, see the board"))))
      .child(mono(11, rv ? C.rev : C.dim, rv ? `reviewer @${rv.address}${reviewing?.id ? ` · reviewing ${reviewing.id}` : ` · ${rv.status}`}` : "no reviewer"))
      .child(mono(11, m ? C.mgr : C.dim, m ? `manager @${m.address}${messaging ? " · reading messages" : ` · ${m.status}`}` : "no manager"))
      .child(mono(11, C.dim, pool.length ? `pool ${freeN}/${pool.length} free` : "pool empty"))
      .child(mono(11, C.dim, "wait limit"))
      .child(Input.new(this.limitInput).id("tb-wait-limit").w(44).h(22).px(6).rounded(5).border(1).border_color(C.line).bg(C.raised).text_size(11).text_color(C.text))
      .child(mono(11, C.dim, "min"))
      .child(this.btn("tb-auto", auto ? "Manager: on" : "Manager: off", auto ? "on" : "plain", () => setShared(AUTO, !auto), !ok));
  }

  agentChip(a, list) {
    const color = STATUS_COLOR[a.status] ?? C.dim;
    const isMgr = a.role === "manager";
    const isRev = a.role === "reviewer";
    const tag = isMgr ? "manager" : isRev ? "reviewer" : a.holds ?? (a.role === "pool" ? "pool" : "+ role");
    const chip = h_flex().id(`ag-${a.address}`).flex_none().gap(6).px(8).py(3).rounded(6).items_center().cursor_pointer()
      .border(1).border_color(isMgr ? C.mgr : isRev ? C.rev : a.role === "pool" ? C.accent : C.line)
      .bg(isMgr ? C.mgrBg : isRev ? C.revBg : a.role === "pool" ? "#2a2214" : "#00000000")
      .hover((st) => st.bg(C.hover)).when(!!this.busy[a.address], (el) => el.opacity(0.5))
      .child(dot(color))
      .child(mono(11, C.text, a.address))
      .child(mono(11, C.muted, a.tabIndex != null ? String(a.tabIndex) : ""))
      .child(mono(10, isMgr ? C.mgr : isRev ? C.rev : a.holds ? C.working : a.role === "pool" ? C.accent : C.dim, tag))
      .when(!isMgr, (el) => el.children(this.runTags(a)));
    return Popover.new(`agm-${a.address}`).open(this.menu === a.address).anchor("top_left")
      .on_open_change((open, cx) => { this.menu = open ? a.address : (this.menu === a.address ? null : this.menu); cx.notify(); })
      .trigger(chip).content(this.chipMenu(a, list));
  }

  // one menu per chip (TASK-125): role, model and effort, the current value marked. Choosing Reviewer or Manager takes
  // the role from the agent that had it; the reviewer's model is fixed, so its menu shows it without a choice.
  chipMenu(a, list) {
    const row = (id, text, on, color, go) => h_flex().id(`${id}-${a.address}`).gap(6).px(8).py(2).items_center().cursor_pointer()
      .hover((st) => st.bg(C.hover)).on_click((_e, cx) => go(cx))
      .child(mono(11, on ? color : C.dim, on ? "●" : "○")).child(mono(11, on ? C.text : C.soft, text));
    const head = (text) => div().px(8).pt(4).font_family(MONO).text_size(10).text_color(C.muted).child(text);
    const cur = a.role === "manager" ? "manager" : a.role === "reviewer" ? "reviewer" : a.role === "pool" ? "yes" : "";
    const el = v_flex().py(4).min_w(150).rounded(6).border(1).border_color(C.line).bg(C.card)
      .child(head("role"))
      .children(ROLES.map(([v, l]) => row("mr-" + (v || "off"), l, cur === v, C.accent, (cx) => this.chooseRole(cx, a, v, list))));
    if (cur === "manager") return el;
    if (a.app) return el.child(head("model")).child(row("mm-own", `set in ${appName(a.app)}`, true, C.soft, () => {}));
    const models = modelChoices(a.role);
    el.child(head("model"));
    if (!models.length) el.child(row("mm-fixed", `${REVIEWER_MODEL} (fixed)`, true, MODEL_COLOR[REVIEWER_MODEL], () => {}));
    else el.children(models.map((m) => row("mm-" + m, m === DEFAULT_MODEL ? `${m} (default)` : m, (a.model ?? DEFAULT_MODEL) === m, MODEL_COLOR[m],
      (cx) => this.setRun(cx, a, MODEL_LABEL, m === DEFAULT_MODEL ? "" : m))));
    return el.child(head("effort"))
      .children(EFFORT_CHOICES.map((e) => row("me-" + e, e, (a.effort ?? "default") === e, C.soft, (cx) => this.setRun(cx, a, EFFORT_LABEL, e === "default" ? "" : e))));
  }

  // the model and effort tags on an agent's chip: its default (labels model= / effort=, dim when not set) and, when
  // the board last started it on another model (label model_now), that one. Shown only; the chip's menu changes them.
  // Another agent app than Claude shows its name instead: the board doesn't set its model.
  runTags(a) {
    if (a.app) return [div().id(`am-${a.address}`).flex_none().px(5).rounded(3).border(1).border_color(C.line)
      .font_family(MONO).text_size(10).text_color(C.soft).child(appName(a.app))];
    const fixed = a.role === "reviewer"; // the reviewer always runs on Opus; its chip tag is not a setting
    const model = fixed ? REVIEWER_MODEL : a.model ?? DEFAULT_MODEL;
    const tag = (id, text, color, bg, set) => div().id(id).flex_none().px(5).rounded(3).bg(set ? bg : "#00000000")
      .border(1).border_color(set ? color : C.line).font_family(MONO).text_size(10).text_color(set ? color : C.dim)
      .child(text);
    const tags = [
      tag(`am-${a.address}`, model, MODEL_COLOR[model], MODEL_BG[model], fixed || !!a.model),
      tag(`ae-${a.address}`, a.effort ?? "effort", C.soft, C.raised, !!a.effort),
    ];
    if (a.modelNow && a.modelNow !== model && !fixed) tags.push(mono(10, MODEL_COLOR[a.modelNow] ?? C.muted, `now ${a.modelNow}`));
    return tags;
  }

  // the story key chip on a card in the columns; a click opens the story's folder in the Stories view
  storyChip(t, g) {
    const col = storyColor(g.key ?? g.story);
    return div().id(`st-${t.id}`).flex_none().px(5).rounded(3).bg(col.bg).border(1).border_color(col.fg)
      .font_family(MONO).text_size(10).text_color(col.fg).cursor_pointer().hover((st) => st.opacity(0.8))
      .on_click((_e, cx) => { cx.stop_propagation(); this.showStories(g.story); cx.notify(); })
      .child(`▤ ${g.key ?? g.story}`);
  }

  // a ticket's model or effort override (labels model-* / effort-*, models.js) as a chip
  runChip(t, l) {
    const m = /^model-(\w+)$/.exec(l)?.[1];
    return div().id(`rl-${t.id}-${l}`).flex_none().px(5).rounded(3).bg(m ? MODEL_BG[m] : C.raised).border(1)
      .border_color(m ? MODEL_COLOR[m] : C.line).font_family(MONO).text_size(10).text_color(m ? MODEL_COLOR[m] : C.soft)
      .child(m ? `◆ ${m}` : `effort ${l.replace(/^effort-/, "")}`);
  }

  card(t, agents, reviewing, groups) {
    const cfg = this.cfg;
    const S = cfg.statuses;
    const owner = cfg.owner;
    const is = (key) => isIn(cfg, t, key);
    const who = assignee(t);
    const agent = who ? agents.find((a) => a.address === who) : null;
    const busy = this.busy[t.id];
    const facts = []; // chips, always shown
    const more = []; // compact card (TASK-108): priority, AC, blocked-by, review state show after a click on the card
    const g = groups?.get(t.id);
    if (g) facts.push(this.storyChip(t, g));
    if (noJira(t, this.themes, groups)) facts.push(div().flex_none().px(5).rounded(3).bg("#3b2a14").border(1).border_color("#e0a15a").font_family(MONO).text_size(10).text_color("#e0a15a").child("no Jira"));
    if (t.priority) more.push(h_flex().gap(4).items_center().child(dot(PRIO_COLOR[t.priority] ?? C.dim, 6)).child(mono(10, C.muted, t.priority)));
    if (t.acceptanceCriteriaCount) more.push(mono(10, t.acceptanceCriteriaCompleted === t.acceptanceCriteriaCount ? C.working : C.muted, `AC ${t.acceptanceCriteriaCompleted}/${t.acceptanceCriteriaCount}`));
    if (t.isReady === false) more.push(mono(10, C.red, `blocked by ${(t.dependencies ?? []).join(", ")}`));
    const LABEL_LOOK = { rework: ["#3b1d24", C.red], "nice-to-have": ["#152a40", "#6fb3f2"], "agent-comms": [C.mgrBg, C.mgr] }; // nice-to-have: filed by an agent, waits for the owner
    for (const l of t.labels ?? []) {
      if (isRunLabel(l)) { facts.push(this.runChip(t, l)); continue; }
      const [lb, lf] = LABEL_LOOK[l] ?? [C.raised, C.soft];
      facts.push(div().px(5).rounded(3).bg(lb).font_family(SANS).text_size(10).text_color(lf).child(l));
    }
    const wr = is("waiting") ? (shared(WAITING) ?? {})[t.id] : null;
    const stale = is("in_progress") ? (shared(STALE_CLAIMS) ?? {})[t.id] : null;
    if (stale?.flagged && stale.agent === who) facts.push(mono(10, C.red, `stale holder: ${stale.reason}`));
    if (wr) {
      facts.push(mono(10, C.blocked, waitedText(wr.since, Date.now())));
      if (wr.nudged) facts.push(mono(10, C.mgr, "nudged"));
    }
    if (is("agent_review")) more.push(mono(10, C.rev, reviewing?.id === t.id ? "reviewer reviewing…" : reviewer(agents) ? "queued for the reviewer" : "no reviewer: give an agent the role"));

    const note = reviewNote(cfg, t.id);
    const actions = [];
    if (busy) actions.push(mono(11, C.muted, "…"));
    else if (is("refine")) actions.push(this.btn(`tdr-${t.id}`, `→ ${S.todo}`, "plain", (cx) => this.edit(cx, t, "todo")));
    else if (is("todo")) actions.push(this.btn(`rd-${t.id}`, `→ ${S.ready}`, "plain", (cx) => this.edit(cx, t, "ready", clearMarks(t))));
    else if (is("ready")) {
      actions.push(this.btn(`ho-${t.id}`, "Hand out", "go", (cx) => cx.spawn(async (cx) => { await this.handOut(cx, t.id); }), !isFree(cfg, t, this.tasks)));
      actions.push(this.btn(`td-${t.id}`, `← ${S.todo}`, "plain", (cx) => this.edit(cx, t, "todo")));
    } else if (is("owner_review") && (t.labels ?? []).includes("agent-comms")) {
      actions.push(this.btn(`ok-${t.id}`, "Seen ✓", "ok", (cx) => this.edit(cx, t, "done", ["--append-notes", `Seen by ${owner} on ${stamp()}.`])));
    } else if (is("owner_review")) {
      if (note) {
        actions.push(this.btn(`rv-${t.id}`, "Open review", "go", (cx) => this.openReview(cx, t.id)));
      }
      actions.push(this.btn(`ok-${t.id}`, `${S.done} ✓`, "ok", (cx) => this.edit(cx, t, "done", ["--remove-label", "rework", "--append-notes", `Approved by ${owner} on ${stamp()}.`])));
      if (note) actions.push(this.btn(`sb-${t.id}`, "Send back", "plain", (cx) => this.openFeedback(cx, t), this.feedback.has(t.id)));
      else actions.push(this.btn(`sb-${t.id}`, "Send back", "plain", (cx) => this.edit(cx, t, "ready",
        ["-a", "", "--add-label", "rework", ...clearMarks(t), "--append-notes", `Review findings (${owner}, ${stamp()}): sent back by ${owner}. Read the latest notes here; ask with -s "${S.waiting}" if it is unclear.`], "sent back")));
    }
    if (is("owner_review") && note && this.editor) actions.push(this.btn(`ob-${t.id}`, "Obsidian", "plain", (cx) => this.openReview(cx, t.id, true)));
    if (agent && (is("in_progress") || is("waiting"))) actions.push(this.btn(`go-${t.id}`, "Go to agent", "plain", () => this.goTo(agent.address)));
    actions.push(this.btn(`dt-${t.id}`, "Details", "plain", () => this.details(t)));

    const open = this.expanded.has(t.id);
    const rv = is("owner_review") ? this.reviews.get(t.id) : null;
    const look = rv ? REVIEW_LOOK[rv.level] ?? REVIEW_LOOK.none : null;
    const bg = look ? look[1] : is("waiting") ? C.waitBg : is("owner_review") ? C.ownerBg : C.card;
    const stripe = g ? storyColor(g.key ?? g.story).fg : null;
    return h_flex().id(`card-${t.id}`).w_full().flex_none().rounded(6).overflow_hidden()
      .bg(bg).border(1).border_color(agent?.status === "blocked" ? C.blocked : look ? look[0] : C.line)
      .child(div().w(4).flex_none().self_stretch().bg(stripe ?? "#00000000"))
      .child(v_flex().flex_1().min_w(0).gap(5).px(10).py(8)
      .child(h_flex().w_full().gap(6).items_center()
        .child(mono(11, C.dim, t.id))
        .child(div().flex_1())
        .when(!!who, (el) => el.child(h_flex().gap(5).items_center()
          .when(!!agent, (e) => e.child(dot(STATUS_COLOR[agent.status] ?? C.dim, 6)))
          .child(mono(11, agent ? C.soft : C.muted, `@${who}`))
          .when(agent?.status === "blocked", (e) => e.child(mono(10, C.blocked, "asks you"))))))
      .child(div().font_family(SANS).text_size(13).text_color(C.text).child(t.title))
      .when(!!rv, (el) => el.child(this.reviewBlock(rv, t.id)))
      .when(this.feedback.has(t.id), (el) => el.child(this.feedbackBox(t)))
      .when(facts.length > 0, (el) => el.child(h_flex().flex_wrap().gap(8).items_center().children(facts)))
      .when(open && more.length > 0, (el) => el.child(h_flex().flex_wrap().gap(8).items_center().children(more)))
      .when(actions.length > 0, (el) => el.child(h_flex().flex_wrap().gap(6).children(open ? actions : actions.slice(0, 1)))))
      .cursor_pointer()
      .on_click((_e, cx) => { if (open) this.expanded.delete(t.id); else this.expanded.add(t.id); cx.notify(); });
  }

  // the theme chip row above the columns: All, one chip per theme in its colour with its open-card count, Unsorted;
  // multi-select, kept in the shared key THEME_FILTER (themefilter.js). View only: hand-out and counts ignore it.
  themeBar(selection, groups) {
    if (!this.themes.length) return null;
    const counts = openCounts(this.tasks, this.themes, groups, this.cfg.statuses.done);
    const chip = (id, label, fg, bg, on, go) => div().id(id).flex_none().px(7).py(1).rounded(4).border(1)
      .border_color(on ? fg : C.line).bg(on ? bg : "#00000000").font_family(MONO).text_size(10).text_color(on ? fg : C.muted)
      .cursor_pointer().hover((st) => st.opacity(0.8)).on_click((_e, cx) => { go(); cx.notify(); }).child(label);
    const toggle = (token) => setShared(THEME_FILTER, toggleTheme(selection, token));
    const sum = [...counts.values()].reduce((a, b) => a + b, 0);
    return h_flex().id("tb-theme-wrap").w_full().flex_none().gap(6).items_center()
      .child(mono(10, C.dim, "THEMES"))
      .child(h_flex().id("tb-theme").flex_1().min_w(0).gap(6).items_center().overflow_x_scrollbar()
        .child(chip("tf-all", `All (${sum})`, C.text, C.raised, !selection.length, () => setShared(THEME_FILTER, [])))
        .children(this.themes.map((th) => chip(`tf-${th.key}`, `${th.title} (${counts.get(th.key) ?? 0})`, th.color, `${th.color}26`, selection.includes(th.key), () => toggle(th.key))))
        .child(chip("tf-none", `Unsorted (${counts.get(UNSORTED_TOKEN) ?? 0})`, C.soft, C.raised, selection.includes(UNSORTED_TOKEN), () => toggle(UNSORTED_TOKEN))));
  }

  // the chip row above the columns: All, one chip per story card in its colour, No story; multi-select
  filterBar(selection, groups) {
    const stories = this.tasks.filter(isStory).sort((a, b) => compareIds(a.id, b.id));
    if (!stories.length) return null;
    const chip = (id, label, fg, bg, on, go) => div().id(id).flex_none().px(7).py(1).rounded(4).border(1)
      .border_color(on ? fg : C.line).bg(on ? bg : "#00000000").font_family(MONO).text_size(10).text_color(on ? fg : C.muted)
      .cursor_pointer().hover((st) => st.opacity(0.8)).on_click((_e, cx) => { go(); cx.notify(); }).child(label);
    const toggle = (token) => setShared(FILTER, toggleToken(selection, token));
    const none = this.tasks.filter((t) => !isStory(t) && !groups.has(t.id)).length;
    // like the agent row: the scroll row sits inside a flex_none wrapper, else it takes the free height and the columns get none
    return h_flex().id("tb-filter-wrap").w_full().flex_none().gap(6).items_center()
      .child(mono(10, C.dim, "STORIES"))
      .child(h_flex().id("tb-filter").flex_1().min_w(0).gap(6).items_center().overflow_x_scrollbar()
        .child(chip("sf-all", "All", C.text, C.raised, !selection.length, () => setShared(FILTER, [])))
        .children(stories.map((s) => {
          const col = storyColor(storyKey(s) ?? s.id);
          return chip(`sf-${s.id}`, `▤ ${storyKey(s) ?? s.id}`, col.fg, col.bg, selection.includes(s.id), () => toggle(s.id));
        }))
        .child(chip("sf-none", `No story (${none})`, C.soft, C.raised, selection.includes(NO_STORY), () => toggle(NO_STORY))));
  }

  board() {
    const ok = this.ok;
    const agents = ok ? agentList(this.cfg, this.tasks) : [];
    const freeTasks = ok ? this.tasks.filter((t) => isFree(this.cfg, t, this.tasks)) : [];
    const freeAgents = available(agents, this.cooling, shared(HANDING_OUT));
    const reviewing = shared(REVIEWING);
    const groups = ok ? storyGroups(this.tasks) : new Map();
    // theme filter first (themefilter.js), then the story filter; the story chips only count while their row shows
    const themeSel = ok ? cleanThemeSelection(shared(THEME_FILTER), this.themes) : [];
    const storyRow = showStoryRow(themeSel, this.themes);
    const selection = ok && storyRow ? cleanSelection(shared(FILTER), this.tasks) : [];
    const shown = ok ? filterTasks(filterByTheme(this.tasks, themeSel, this.themes, groups), selection, groups) : [];
    const column = ([key, status, label]) => {
      const all = sortTasks(shown.filter((t) => t.status === status), key, Infinity);
      const windowed = key === "done" || key === "todo";
      const expanded = key === "done" ? this.doneOpen : this.todoOpen;
      const limit = key === "done" ? this.cfg.doneShown : this.cfg.todoShown;
      const win = key === "done" ? doneWindow(all, limit, expanded) : key === "todo" ? todoWindow(all, limit, expanded)
        : { shown: all, total: all.length, hidden: 0, collapsible: false };
      const list = win.shown;
      const total = win.total;
      const secTotal = new Map(sections(all, this.themes, groups).map((x) => [x.theme?.key ?? null, x.tasks.length]));
      return v_flex().id(`col-${key}`).flex_1().min_w(0).min_h(0).gap(8)
        .child(h_flex().w_full().h(22).flex_none().gap(7).items_center()
          .child(dot(COL_COLOR[key]))
          .child(mono(11, key === "ready" || key === "owner_review" ? COL_COLOR[key] : C.muted, label))
          .child(div().px(5).rounded(8).bg(C.raised).font_family(MONO).text_size(10).text_color(C.muted)
            .child(windowed && total > list.length ? `${list.length} of ${total}` : String(total))))
        .child(v_flex().id(`list-${key}`).w_full().flex_1().min_h(0).gap(8).overflow_y_scrollbar()
          .children(sections(list, this.themes, groups).flatMap((sec) => [
            ...(sec.theme ? [h_flex().w_full().flex_none().gap(6).items_center().pt(2)
              .child(dot(sec.theme.color, 6)).child(mono(10, sec.theme.color, sec.theme.title.toUpperCase()))
              .child(mono(10, C.dim, secTotal.get(sec.theme.key) > sec.tasks.length ? `${sec.tasks.length} of ${secTotal.get(sec.theme.key)}` : String(sec.tasks.length)))] : []),
            ...sec.tasks.map((t) => this.card(t, agents, reviewing, groups)),
          ]))
          .when(win.collapsible, (el) => el.child(div().id(`${key}-toggle`).w_full().flex_none().py(4).flex().justify_center().cursor_pointer()
            .hover((st) => st.opacity(0.8)).font_family(MONO).text_size(11).text_color(C.accent)
            .on_click((_e, cx) => { if (key === "done") this.doneOpen = !this.doneOpen; else this.todoOpen = !this.todoOpen; cx.notify(); })
            .child(expanded ? `▴ only the newest ${limit}` : `▾ show all ${win.total} (${win.hidden} more)`)))
          .when(!list.length, (el) => el.child(div().py(14).w_full().flex().justify_center().font_family(SANS).text_size(12).text_color(C.dim)
            .child(key === "ready" ? "Move tasks here for agents." : "—"))));
    };
    return v_flex().id("tb-board").size_full().bg(C.bg).px(14).pt(10).pb(8).gap(10)
      .child(h_flex().w_full().flex_none().gap(6).items_center()
        .child(mono(10, C.dim, "AGENTS"))
        .child(h_flex().id("tb-agents").flex_1().min_w(0).gap(6).overflow_x_scrollbar()
          .children(agents.map((a) => this.agentChip(a, agents)))
          .when(!agents.length, (el) => el.child(mono(11, C.dim, "no agents running"))))
        .child(mono(10, C.dim, "click: pool → reviewer → manager → off · tags: model, effort"))
        .child(this.btn("tb-add-agent", this.form ? "× Agent" : "+ Agent", this.form ? "on" : "plain", (cx) => this.toggleForm(cx)))
        .child(this.btn("tb-next", `Hand out next${freeTasks.length ? ` (${freeTasks.length})` : ""}`, "go",
          (cx) => cx.spawn(async (cx) => { await this.handOut(cx); }), !freeTasks.length || !freeAgents.length)))
      .when(!!this.form && ok, (el) => el.child(this.agentForm(agents)))
      .when(!!this.problem, (el) => el.child(mono(11, C.red, `backlog: ${this.problem}`)))
      .when(!!this.themeHint, (el) => el.child(mono(11, C.red, this.themeHint)))
      .when(!!this.note && Date.now() - this.note.at < 20000, (el) => el.child(mono(11, this.note.bad ? C.red : C.working, this.note.text)))
      .when(ok, (el) => { const bar = this.themeBar(themeSel, groups); return bar ? el.child(bar) : el; })
      .when(ok && storyRow, (el) => { const bar = this.filterBar(selection, groups); return bar ? el.child(bar) : el; })
      // a plain flex row: h_flex centres its children, which would shrink each column to its header
      .child(div().w_full().flex_1().min_h(0).flex().flex_row().gap(10).children(ok ? columns(this.cfg).map(column) : []));
  }

  // ---- Stories view -------------------------------------------------------------------------------------------
  // One folder per story card (label jira) and a "No story" folder; a click drills into a folder (its cards with
  // their status), "← Stories" goes back. Grouping: stories.js. The columns view is untouched by it.

  progress(f, width = null) {
    const pct = f.total ? Math.round((100 * f.done) / f.total) : 0;
    return h_flex().gap(8).items_center().when(!width, (el) => el.w_full())
      .child(div().when(!!width, (el) => el.w(width)).when(!width, (el) => el.flex_1()).h(4).rounded(2).bg(C.raised)
        .child(div().h_full().rounded(2).w(`${pct}%`).bg(f.total && f.done === f.total ? C.done : C.working)))
      .child(mono(10, f.total && f.done === f.total ? C.done : C.muted, `${f.done} of ${f.total} done`));
  }

  folderTile(f) {
    const none = f.id === null;
    const closed = !none && f.status === this.cfg.statuses.done;
    const col = none ? null : storyColor(f.key ?? f.id);
    return v_flex().id(`fold-${f.id ?? "none"}`).w(270).flex_none().gap(6).px(10).py(8).rounded(6)
      .bg(C.card).border(1).border_color(none ? C.line : col.fg).when(closed, (el) => el.opacity(0.55))
      .cursor_pointer().hover((st) => st.bg(C.hover))
      .on_click((_e, cx) => { this.openStory = f.id ?? "none"; cx.notify(); })
      .child(h_flex().w_full().gap(6).items_center()
        .child(mono(12, none ? C.muted : col.fg, none ? "▸ —" : `▸ ${f.key ?? f.id}`))
        .child(div().flex_1())
        .when(!none, (el) => el.child(mono(10, C.dim, `${f.id} · ${f.status}`))))
      .child(div().font_family(SANS).text_size(13).text_color(none ? C.soft : C.text).child(f.title || f.id))
      .child(this.progress(f));
  }

  memberRow(m, agents) {
    const t = m.task;
    const key = columns(this.cfg).find(([, status]) => status === t.status)?.[0];
    const who = assignee(t);
    const agent = who ? agents.find((a) => a.address === who) : null;
    return h_flex().id(`mem-${t.id}`).w_full().flex_none().gap(10).px(10).py(6).rounded(5).items_center()
      .bg(isIn(this.cfg, t, "waiting") ? C.waitBg : isIn(this.cfg, t, "owner_review") ? C.ownerBg : C.card).border(1).border_color(C.line)
      .child(div().w(88).flex_none().child(mono(11, C.dim, t.id)))
      .child(div().flex_1().min_w(0).truncate().font_family(SANS).text_size(13).text_color(C.text).child(t.title))
      .when(!!m.how, (el) => el.child(mono(10, C.dim, m.how)))
      .when(!!who, (el) => el.child(h_flex().gap(5).items_center()
        .when(!!agent, (e) => e.child(dot(STATUS_COLOR[agent.status] ?? C.dim, 6)))
        .child(mono(11, agent ? C.soft : C.muted, `@${who}`))))
      .child(h_flex().w(130).flex_none().gap(6).items_center()
        .child(dot(COL_COLOR[key] ?? C.dim, 7))
        .child(mono(11, key ? C.soft : C.muted, t.status ?? "—")));
  }

  folderView(f, agents) {
    const none = f.id === null;
    const doneName = this.cfg.statuses.done;
    // "No story" holds the whole history: only the newest Done cards there, like the Done column
    const open = f.members.filter((m) => m.task.status !== doneName);
    const done = f.members.filter((m) => m.task.status === doneName);
    const shown = none ? open.concat(sortTasks(done.map((m) => m.task), "done", this.cfg.doneShown).map((task) => ({ task, how: null }))) : f.members;
    const hidden = f.members.length - shown.length;
    return v_flex().w_full().flex_1().min_h(0).gap(8)
      .child(h_flex().w_full().flex_none().gap(10).items_center()
        .child(this.btn("st-back", "← Stories", "plain", (cx) => { this.openStory = null; cx.notify(); }))
        .child(mono(13, none ? C.muted : storyColor(f.key ?? f.id).fg, none ? "No story" : (f.key ?? f.id)))
        .when(!none, (el) => el.child(div().min_w(0).truncate().font_family(SANS).text_size(14).text_color(C.text).child(f.title)))
        .when(!none, (el) => el.child(mono(10, C.dim, `${f.id} · ${f.status}`)))
        .child(div().flex_1())
        .child(this.progress(f, 120)))
      .child(v_flex().id(`fold-list-${f.id ?? "none"}`).w_full().flex_1().min_h(0).gap(6).overflow_y_scrollbar()
        .children(shown.map((m) => this.memberRow(m, agents)))
        .when(hidden > 0, (el) => el.child(mono(11, C.dim, `+ ${hidden} older ${doneName}`)))
        .when(!f.members.length, (el) => el.child(div().py(14).w_full().flex().justify_center().font_family(SANS).text_size(12).text_color(C.dim)
          .child(none ? "Every card belongs to a story." : "No cards for this story yet (create them with -p <story card>)."))));
  }

  stories() {
    const agents = agentList(this.cfg, this.tasks);
    const { folders, none } = storyFolders(this.tasks, this.cfg.statuses.done, columns(this.cfg).map(([, status]) => status));
    const open = this.openStory === "none" ? none : this.openStory ? folders.find((f) => f.id === this.openStory) ?? null : null;
    return v_flex().id("tb-stories-view").size_full().bg(C.bg).px(14).pt(10).pb(8).gap(10)
      .child(h_flex().w_full().flex_none().gap(10).items_center()
        .child(mono(10, C.dim, "STORIES"))
        .child(mono(10, C.muted, `${folders.length} ${folders.length === 1 ? "story" : "stories"} · ${none.total} without a story`))
        .child(div().flex_1())
        .child(mono(10, C.dim, "a story is a card with label jira; its cards are sub-tasks (-p) or name its key")))
      .when(!!this.problem, (el) => el.child(mono(11, C.red, `backlog: ${this.problem}`)))
      .when(!!this.themeHint, (el) => el.child(mono(11, C.red, this.themeHint)))
      .when(!!this.note && Date.now() - this.note.at < 20000, (el) => el.child(mono(11, this.note.bad ? C.red : C.working, this.note.text)))
      .child(open ? this.folderView(open, agents)
        : v_flex().id("st-folders").w_full().flex_1().min_h(0).overflow_y_scrollbar()
          .child(div().w_full().flex().flex_row().flex_wrap().gap(10)
            .children(folders.map((f) => this.folderTile(f)))
            .child(this.folderTile(none))));
  }
}
