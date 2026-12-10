import { View, div } from "gpui-kit";
import { K, setScale } from "./scale.js";
import { InputState } from "gpui-base";
import { agents, spaces, panes, terminals, demoOn, DEMO_READS } from "./source.js";
import { theme as appTheme } from "herdr";
import {
  props, run, shared, setShared, exec, hc, checking, layout, nextCommand,
  knownAgents, openOverlay, closeOverlay, setWindowTitle, setBadge, setAgentOrder, settings, notify, appHome, readTextFile,
} from "herdr";
import { readdir } from "fs/promises";
import { ARCHIVE_STORE, archivedIds, loadArchive, persistArchive, planArchive, planRestore, planSweep } from "./archive.js";
import { officeStatus, C, applyTheme, cleanTheme, registerThemes, hasTheme, themeIds } from "./theme.js";
import { assignCasts, castByIndex, castIndex, helperCast, pickCast } from "./identity.js";
import { assignSeats, moveSeat, swallowsClick } from "./seats.js";
import { assignRooms, boardRooms, intoRooms } from "./rooms.js";
import { buildPeople, groupsOf, cwdKey, withShells, helpersByParent, newHirePane } from "./people.js";
import { dirtArgs, countDirt } from "./dirt.js";
import { exitPlan } from "./exit.js";
import { parseGauge } from "./head.js";
import { readAsk } from "./ask.js";
import { LABEL, readPerms, violations, noticeText, settle, cardRecord, recordFor, seedGrants, pruneGrants } from "./permissions.js";
import { PS_ARGS, parseProcessTable, paneProcesses } from "./ps.js";
import { runningCommand } from "./process.js";
import { notices } from "./notices.js";
import { Clocks, dayKey } from "./punch.js";
import { matches } from "./filter.js";
import { parseUsage } from "./usage.js";
import { answerText, deliver, deliverKeys, stillSameMenu } from "./send.js";
import { drawFloor, drawHeader, drawRail, drawPane, drawHire, drawStandup, drawSpaces, drawDesks, drawThemes } from "./draw.js";
import { findNode, floorCollapsed, rememberSplit, collapseArgs, expandPlan, TOP_ID } from "./collapse.js";

const PUNCH_STORE = "office.punch.v1";
const SINCE_STORE = "office.since.v1";
const CAST_STORE = "office.cast.v1";
const SEAT_STORE = "office.seats.v1";
const CATALOG_STORE = "office.catalog.v1";
const LOUNGE_STORE = "office.lounge.v1";
const GRANT_STORE = "office.grants.v1";
// The open split, so Collapse can put it back. The collapsed height itself
// is a layout click (Herdr keeps those), not this file. The rail copy writes
// it: local storage is per mod props, and the button lives on the rail.
const FLOOR_STORE = "office.floor.v1";

// The installed-agent list is slow to build (knownAgents() probes every program),
// so it is looked up once by the floor in the background, kept in shared state
// and local storage, and the Hire dialog shows that copy at once.
function cachedCatalog() {
  const live = shared("office.catalog");
  if (Array.isArray(live)) return live;
  const saved = readJson(CATALOG_STORE);
  return Array.isArray(saved) ? saved : null;
}

// What the person set on each agent's card (see cardRecord in
// permissions.js): shared between the office's views, kept in local storage.
// Null until the floor has seeded it once from the labels.
function cardGrants() {
  const live = shared("office.grants");
  if (live && typeof live === "object") return live;
  const saved = readJson(GRANT_STORE);
  return saved && typeof saved === "object" ? saved : null;
}

function saveGrants(grants) {
  setShared("office.grants", grants);
  writeJson(GRANT_STORE, grants);
}

function readJson(key) {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* the day book is a convenience, not a record */
  }
}

export default class Office extends View {
  init(initial, cx) {
    const given = initial || props() || {};
    this.role = given.role || "floor";
    this.paneId = given.pane || null;
    this.spaceId = given.space || null;
    this.width = 1200;
    this.height = 460;
    this.selected = null;
    this.loungeW = null;
    this.loungeSeats = new Map();
    // Desk drag: a press on a desk, then a drag once it has moved 6px.
    this.deskPress = null;
    this.deskDrag = null;
    this.dragClick = null;
    this.scene = null;
    // The card's own keyboard target: Y / N / S / A answer, Esc closes.
    this.cardFocus = this.role === "floor" && cx && typeof cx.focus_handle === "function" ? cx.focus_handle() : null;
    this.drag = null;
    this.dragged = false;
    this.replyFor = null;
    this.replyText = "";
    this.note = null;
    this.hovered = false;
    this.notice = 0;
    this.catalog = null;
    this.catalogError = null;
    this.casts = {};
    this.seats = {};
    this.since = {};
    this.dirt = new Map();
    this.heads = new Map();
    this.commands = new Map();
    this.sniffing = false;
    this.clocks = null;
    this.ticks = 0;
    this.refreshing = false;
    this.usage = null; // usage.json (usage.js), read every 30 s
    this.title = "";
    this.reading = false;
    this.trust = null;
    this.model = null;

    if (this.role === "floor" || this.role === "standup") {
      const placeholder = this.role === "standup" ? "a job for everyone idle" : "answer in words";
      this.replyInput = InputState.new({ placeholder });
      this.replyInput.on("change", (_e, cx2) => {
        this.replyText = this.replyInput.value();
        cx2.notify();
      });
    }
    if (this.role === "hire") {
      this.nameInput = InputState.new({ placeholder: "tab name (optional)" });
      this.agentNameInput = InputState.new({ placeholder: "agent name (optional)" });
    }
    if (this.role === "rail") {
      this.filterInput = InputState.new({ placeholder: "filter names, tabs, status…" });
      this.filterInput.on("change", () => {
        setShared("office.filter", this.filterInput.value() || "");
      });
    }
    if (checking()) return;

    // One listener. office.floor is delivered to every shown copy that asks,
    // so only the rail (the strip that stays when the floor is collapsed) asks.
    if (this.role === "rail") {
      cx.spawn(async (cx2) => {
        for (;;) {
          let command = "";
          try {
            command = await nextCommand();
          } catch {
            return;
          }
          if (command === "floor") this.toggleFloor();
          else if (command === "theme-next") this.nextThemeId();
          else if (command.startsWith("theme-") && hasTheme(command.slice(6))) setShared("office.theme", command.slice(6));
          cx2.notify();
        }
      });
      return;
    }

    if (this.role === "hire") {
      this.catalog = cachedCatalog();
      if (this.catalog) return;
      cx.spawn(async (cx2) => {
        try {
          this.catalog = await knownAgents();
          setShared("office.catalog", this.catalog);
          writeJson(CATALOG_STORE, this.catalog);
        } catch {
          this.catalogError = "Could not list agents.";
        }
        cx2.notify();
      });
      return;
    }
    if (this.role !== "floor") return;

    // localStorage is per mod props, so only this floor copy reads and writes
    // the archive. The picker updates shared state; the next tick stores it.
    let savedText = null;
    try {
      if (typeof localStorage !== "undefined") savedText = localStorage.getItem(ARCHIVE_STORE);
    } catch {
      savedText = null;
    }
    const restored = loadArchive(savedText, shared("office.archive"));
    if (restored.replace) setShared("office.archive", restored.list);
    this.savedArchive = restored.snapshot;

    const lounge = readJson(LOUNGE_STORE);
    if (lounge && Number.isFinite(lounge.w)) this.loungeW = lounge.w;
    const castSaved = readJson(CAST_STORE);
    const seatSaved = readJson(SEAT_STORE);
    if (castSaved && typeof castSaved === "object") this.casts = castSaved;
    if (seatSaved && typeof seatSaved === "object") this.seats = seatSaved;
    const sinceSaved = readJson(SINCE_STORE);
    if (sinceSaved && sinceSaved.day === dayKey() && sinceSaved.entries) this.since = sinceSaved.entries;
    this.clocks = new Clocks();
    const punch = readJson(PUNCH_STORE);
    if (punch && punch.day === dayKey() && punch.snapshot) this.clocks.restore(punch.snapshot);
    // A desk to open the card on at start (screenshots).
    if (typeof given.selected === "string") this.selected = given.selected;
    // Demo floor: made-up people, nothing read or sent (see source.js).
    setShared("office.demo", given.demo === true);
    setShared("office.allowSend", given.send === true && given.demo !== true);
    // What happens to a helper started against its parent's permissions:
    // "show" (flag it, the default) or "end" (stop and remove it).
    setShared("office.enforce", given.enforce === "end" ? "end" : "show");
    if (given.demo === true) {
      for (const [address, read] of Object.entries(DEMO_READS.heads)) this.heads.set(address, { gauge: read.gauge, askFp: read.ask ? read.ask.fp : null, ask: read.ask || null });
      for (const [address, label] of Object.entries(DEMO_READS.commands)) this.commands.set(address, label);
      for (const [cwd, counts] of Object.entries(DEMO_READS.dirt)) this.dirt.set(cwdKey(null, cwd), counts);
    }
    cx.timer.every(2000, (cx2) => this.tick(cx2));
    cx.spawn(async (cx2) => { await this.readUsage(); cx2.notify(); });
    // Themes: the shipped folders and the person's own, now and every few seconds.
    this.findThemes(cx);
    cx.timer.every(5000, (cx2) => this.findThemes(cx2));
    // Warm the Hire list now, and again every ten minutes for new installs.
    const warm = (c) => c.spawn(async () => {
      try {
        const list = await knownAgents();
        if (Array.isArray(list)) {
          setShared("office.catalog", list);
          writeJson(CATALOG_STORE, list);
        }
      } catch {
        /* the dialog looks it up itself if there is no copy */
      }
    });
    if (!Array.isArray(shared("office.catalog"))) {
      const saved = readJson(CATALOG_STORE);
      if (Array.isArray(saved)) setShared("office.catalog", saved);
    }
    warm(cx);
    cx.timer.every(600000, (cx2) => warm(cx2));
    cx.spawn(async (cx2) => {
      await this.refreshSlow();
      this.publish();
      cx2.notify();
    });
  }

  async close() {
    if (this.role === "floor") this.persist();
  }

  // on_size_change reports window points; the office draws in the app's
  // zoomed points, so at zoom 1.2 the floor would look 20% bigger than it
  // is (and people placed from its height would float off the lounge).
  resized(size, cx) {
    let zoom = 1;
    try {
      const z = Number(settings()?.zoom);
      if (Number.isFinite(z) && z > 0.3 && z < 4) zoom = z;
    } catch {
      /* no settings: assume 1 */
    }
    const width = Math.round((size?.width || 0) / zoom);
    const height = Math.round((size?.height || 0) / zoom);
    if (!width || !height || (width === this.width && height === this.height)) return;
    this.width = width;
    this.zoom = zoom;
    this.height = height;
    cx.notify();
  }

  // Everyone with a desk: agents and plain terminals.
  everyone() {
    return withShells(agents(), panes(), spaces());
  }

  ensure() {
    const list = this.everyone();
    const addresses = list.map((a) => a.address).filter(Boolean);
    this.casts = assignCasts(addresses, this.casts || {});
    const bySpace = new Map();
    for (const agent of list) {
      if (!agent?.address) continue;
      if (!bySpace.has(agent.space)) bySpace.set(agent.space, []);
      bySpace.get(agent.space).push(agent.address);
    }
    this.seats = assignSeats(bySpace, this.seats || {}).saved;
    const now = Date.now();
    const since = { ...(this.since || {}) };
    for (const agent of list) {
      if (!agent?.address) continue;
      const status = officeStatus(agent.status);
      const prev = since[agent.address];
      if (!prev || prev.status !== status) since[agent.address] = { status, at: now, assumed: !prev };
    }
    this.since = since;
  }

  peopleNow() {
    this.ensure();
    return buildPeople({
      agents: this.everyone(),
      spaces: spaces(),
      panes: panes(),
      casts: this.casts,
      seats: this.seats,
      since: this.since,
      dirt: this.dirt,
      heads: this.heads,
      commands: this.commands,
      now: Date.now(),
    });
  }

  floorModel() {
    const hidden = archivedIds(shared("office.archive"));
    const all = this.peopleNow().filter((person) => !hidden.has(person.space));
    const query = typeof shared("office.filter") === "string" ? shared("office.filter") : "";
    const visible = intoRooms(all.filter((person) => matches(person, query, "")), boardRooms(terminals()));
    const roomMap = assignRooms(spaces());
    let groups = groupsOf(visible, spaces(), roomMap);
    if (!groups.length) {
      const active = spaces().find((s) => s.active) || spaces()[0];
      const tint = active && roomMap.get(active.id) || null;
      groups = [{ id: active?.id || "", name: active?.name || "office", tint, people: [] }];
    }
    const selected = all.find((person) => person.address === this.selected) || null;
    const shift = selected && this.clocks ? this.clocks.desk(selected.address) : null;
    setAgentOrder(visible.map((person) => person.address));
    return {
      all,
      visible,
      groups,
      selected,
      shift,
      allowSend: shared("office.allowSend") === true,
      helpers: this.helperMap(),
      enforce: shared("office.enforce") === "end" ? "end" : "show",
    };
  }

  tick(cx) {
    this.ensure();
    if (this.clocks) {
      const people = this.peopleNow();
      this.clocks.observe(people.map((person) => ({
        id: person.id,
        status: person.clockStatus,
        since: person.since,
      })));
    }
    this.ticks += 1;
    this.sweepArchive();
    this.nameHires();
    if (this.ticks % 15 === 0) this.persist();
    this.publish();
    this.readBlocked(cx);
    this.watchHelpers(cx);
    if (this.ticks % 2 === 0) this.readCommands(cx);
    if (this.ticks % 15 === 0) {
      cx.spawn(async (cx2) => {
        await this.readUsage();
        await this.refreshSlow();
        this.publish();
        cx2.notify();
      });
    }
    cx.notify();
  }

  // The session-limit file of the board's usage statusline (docs/CONTRACT.md section 14): <board_dir>/usage/usage.json,
  // board_dir from this mod's local.json. No local.json, usage_clock false or no file: no clock.
  async readUsage() {
    let board = "";
    try {
      const cfg = JSON.parse(await readTextFile(`${appHome().replace(/\\/g, "/")}/mods/office/local.json`));
      if (cfg.usage_clock !== false && typeof cfg.board_dir === "string") board = cfg.board_dir.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    } catch { /* not configured */ }
    if (!board) { this.usage = null; return; }
    // a failed or half-written read keeps the last value (greyed by usage.js once it is old)
    try { this.usage = parseUsage(await readTextFile(`${board}/usage/usage.json`)) ?? this.usage; } catch { /* no file yet */ }
  }

  async refreshSlow() {
    if (this.refreshing || demoOn()) return;
    this.refreshing = true;
    try {
      const people = this.peopleNow();
      const seen = new Set();
      for (const person of people) {
        if (!person.cwd || seen.has(cwdKey(person.machine, person.cwd))) continue;
        seen.add(cwdKey(person.machine, person.cwd));
        const key = cwdKey(person.machine, person.cwd);
        try {
          const result = await exec("git", dirtArgs(person.cwd), {
            cwd: person.cwd,
            on: person.machine,
            timeout: 4000,
          });
          this.dirt.set(key, result && (result.stdout || result.code === 0) ? countDirt(result.stdout) : null);
        } catch {
          this.dirt.set(key, null);
        }
      }
      for (const person of people.slice(0, 20)) {
        try {
          const result = await hc(["read", person.address, "--lines", "40"]);
          this.storeRead(person, result && result.stdout);
        } catch {
          this.heads.set(person.address, { gauge: null, askFp: null, ask: null });
        }
      }
    } finally {
      this.refreshing = false;
    }
  }

  // One read of a screen: the context gauge for everyone, and for a blocked
  // agent the question, the last few lines and the keys that would answer it.
  storeRead(person, text) {
    const asked = person.status === "blocked" ? readAsk(text || "") : null;
    // An approval menu can push the status bar out of the lines read; keep the
    // last gauge rather than going back to "not read yet".
    const prev = this.heads.get(person.address);
    this.heads.set(person.address, {
      gauge: parseGauge(text) || (prev ? prev.gauge : null),
      askFp: asked ? asked.fp : null,
      ask: asked,
    });
  }

  // A raised hand is read every tick rather than every 30 seconds, so the
  // bubble and the card show the question as soon as it is asked.
  readBlocked(cx) {
    if (this.reading || checking() || demoOn()) return;
    const blocked = agents().filter((a) => officeStatus(a.status) === "blocked").slice(0, 8);
    for (const list of helpersByParent(terminals(), panes(), 12).values()) {
      for (const h of list) if (officeStatus(h.status) === "blocked" && !h.address.includes("/")) blocked.push({ address: h.address });
    }
    if (!blocked.length) return;
    this.reading = true;
    cx.spawn(async (cx2) => {
      try {
        for (const agent of blocked) {
          try {
            const result = await hc(["read", agent.address, "--lines", "40"]);
            this.storeRead({ address: agent.address, status: "blocked" }, result && result.stdout);
          } catch {
            /* the next tick tries again */
          }
        }
      } finally {
        this.reading = false;
      }
      cx2.notify();
    });
  }

  // What a working desk is running (`npm test`, `git rebase`), so the monitor
  // can say it. One ps for the floor, then each working agent's foreground pid
  // from `hc get`, then herdr-office's tree walk and allowlist. This computer
  // only: pids from another machine's agents mean nothing in this table.
  readCommands(cx) {
    if (this.sniffing || checking() || demoOn()) return;
    const working = this.peopleNow().filter((p) => p.status === "working" && !p.machine).slice(0, 12);
    // Sub-agents too, whatever their status: a helper running a plain command
    // reports none, and its laptop (draw.js) is how you see it is busy.
    for (const list of helpersByParent(terminals(), panes()).values()) {
      for (const helper of list) if (!helper.address.includes("/")) working.push({ address: helper.address });
    }
    if (!working.length) {
      if (this.commands.size) this.commands.clear();
      return;
    }
    this.sniffing = true;
    cx.spawn(async (cx2) => {
      try {
        const ps = await exec("/bin/ps", PS_ARGS, { timeout: 2000 });
        const table = parseProcessTable((ps && ps.stdout) || "");
        const keep = new Set();
        for (const person of working) {
          keep.add(person.address);
          try {
            const got = await hc(["get", person.address, "--json"]);
            const fg = JSON.parse((got && got.stdout) || "{}").foreground;
            const reported = fg && Number.isInteger(fg.pid)
              ? [{ pid: fg.pid, name: fg.name, argv0: fg.name, argv: Array.isArray(fg.argv) ? fg.argv : [] }]
              : [];
            const label = runningCommand(paneProcesses({ foreground_processes: reported }, table));
            if (label) this.commands.set(person.address, label);
            else this.commands.delete(person.address);
          } catch {
            /* keeps what it last said rather than blanking mid-build */
          }
        }
        for (const address of [...this.commands.keys()]) if (!keep.has(address)) this.commands.delete(address);
      } catch {
        /* no table this pass */
      } finally {
        this.sniffing = false;
      }
      cx2.notify();
    });
  }

  async freshChoice(address, stale) {
    if (!stale?.menu) return stale;
    const result = await hc(["read", address, "--lines", "40"]);
    return stillSameMenu(stale, readAsk((result && result.stdout) || "").choice);
  }

  publish() {
    const people = this.peopleNow();
    const meta = {};
    for (const person of people) {
      meta[person.address] = {
        files: person.dirt ? person.dirt.files : null,
        conflicts: person.dirt ? person.dirt.conflicts : null,
        used: person.head ? person.head.used : null,
        model: person.model || null,
        branch: person.branch || null,
        dir: person.dir || "",
      };
    }
    const notes = notices({ people }).map((note) => ({ text: note.text, id: note.ids[0] || null }));
    setShared("office.meta", meta);
    setShared("office.notices", notes);
    setShared("office.cast", { ...this.casts });
    const blocked = people.filter((person) => person.status === "blocked").length;
    const title = blocked ? `Herdr Office · ${blocked} need you` : `Herdr Office · ${people.length} desks`;
    if (title !== this.title) {
      this.title = title;
      setWindowTitle(title);
      setBadge(blocked ? String(blocked) : null);
    }
  }

  persist() {
    if (checking()) return;
    writeJson(CAST_STORE, this.casts || {});
    writeJson(SEAT_STORE, this.seats || {});
    writeJson(SINCE_STORE, { day: dayKey(), entries: this.since || {} });
    if (this.clocks) writeJson(PUNCH_STORE, { day: dayKey(), snapshot: this.clocks.snapshot() });
  }

  // Floor copy, every tick: close spaces archived past the limit, bring one
  // back when an agent in it needs you, and keep the list in storage.
  sweepArchive(now = Date.now()) {
    if (checking() || demoOn()) return;
    const plan = planSweep(shared("office.archive"), spaces(), agents(), now);
    for (const command of plan.commands) run(command.name, command.args);
    for (const notice of plan.notices) notify(notice);
    if (plan.changed) setShared("office.archive", plan.list);
    this.storeArchive();
  }

  storeArchive() {
    const stored = persistArchive(shared("office.archive"), this.savedArchive);
    if (!stored) return;
    writeJson(ARCHIVE_STORE, stored.value);
    this.savedArchive = stored.snapshot;
  }

  // Dragging a desk to another seat in its space. Office-only order: the
  // seat numbers in local storage, nothing in Herdr changes. Pointer
  // positions come from the floor's world element, in drawn pixels, and the
  // layout is in unscaled units, hence / K.
  pressDesk(address, space, e) {
    this.dragClick = null;
    this.deskPress = { address, space, x: e?.position?.x ?? 0, y: e?.position?.y ?? 0 };
  }

  moveDesk(e, cx) {
    const press = this.deskPress;
    if (!press) return;
    const x = e?.position?.x;
    const y = e?.position?.y;
    // Only the start of a drag is decided here; which desk it is over comes
    // from the desks themselves (overDesk), so there is no pointer math to
    // get wrong under the office's scale.
    if (this.deskDrag) return;
    if (Math.hypot((x ?? 0) - press.x, (y ?? 0) - press.y) < 10) return;
    // Kept so a drag that leaves the floor can put everything back.
    this.deskDrag = { address: press.address, space: press.space, before: this.seats };
    cx.notify();
  }

  // Live reorder: passing over another desk in the same space moves the
  // dragged desk into its seat right away, and the desks in between slide
  // over. The layout itself shows where it will land.
  overDesk(address, space, on, cx) {
    const drag = this.deskDrag;
    if (!drag || !on || space !== drag.space || address === drag.address) return;
    this.seats = moveSeat(this.seats, drag.space, drag.address, address);
    cx.notify();
  }

  dropDesk(cx) {
    const drag = this.deskDrag;
    this.deskPress = null;
    if (!drag) return;
    this.deskDrag = null;
    // Only a drag that really moved a desk swallows the click that follows.
    this.dragClick = { moved: this.seats !== drag.before, at: Date.now() };
    writeJson(SEAT_STORE, this.seats);
    if (cx) cx.notify();
  }

  cancelDeskDrag(cx) {
    if (!this.deskPress && !this.deskDrag) return;
    if (this.deskDrag && this.deskDrag.before) this.seats = this.deskDrag.before;
    this.deskPress = null;
    this.deskDrag = null;
    if (cx) cx.notify();
  }

  // The release at the end of a drag is not also a click.
  consumeDragClick() {
    // A click means the button came back up: no press is pending any more.
    this.deskPress = null;
    const swallow = swallowsClick(this.dragClick);
    this.dragClick = null;
    return swallow;
  }

  // Dragging the lounge edge. Positions are window coordinates; only the
  // difference from where the press started matters.
  startLoungeDrag(e, width, cx) {
    this.drag = { x: e?.position?.x ?? 0, w: width };
    this.dragged = false;
    cx.notify();
  }

  moveLoungeDrag(e, cx) {
    if (!this.drag) return;
    const x = e?.position?.x;
    if (!Number.isFinite(x)) return;
    // The pointer moves in real pixels; the lounge width is in unscaled units.
    const w = Math.round(this.drag.w + (x - this.drag.x) / (this.scaleNow || K));
    if (w !== this.loungeW) {
      this.loungeW = w;
      this.dragged = true;
      cx.notify();
    }
  }

  // True when a drag just ended, so the release is not also a click on the floor.
  endLoungeDrag(cx) {
    if (!this.drag) return false;
    const was = this.dragged;
    this.drag = null;
    this.dragged = false;
    if (Number.isFinite(this.loungeW)) writeJson(LOUNGE_STORE, { w: this.loungeW });
    if (cx) cx.notify();
    return was;
  }

  pin(address, cx) {
    if (this.selected === address) return;
    this.selected = address;
    this.exiting = null;
    this.note = null;
    cx.notify();
  }

  // Helpers per parent, with what each runs, how long it has been in its
  // status, and for a blocked one what it asks (read like any blocked agent).
  helperMap() {
    const now = Date.now();
    const out = new Map();
    for (const [parent, list] of helpersByParent(terminals(), panes(), 12)) {
      // Looks unique at the desk: not the parent's, not a sibling's.
      const taken = new Set([this.casts && Number.isInteger(this.casts[parent]) ? castByIndex(this.casts[parent]).id : null]);
      out.set(parent, list.map((h) => {
        const look = helperCast(h.address, taken);
        taken.add(look.id);
        const status = officeStatus(h.status);
        const seen = this.since[h.address];
        if (!seen || seen.status !== status) this.since[h.address] = { status, at: now, assumed: !seen };
        const read = this.heads.get(h.address);
        const asking = status === "blocked" && read && read.ask ? read.ask : null;
        return {
          ...h,
          status,
          command: this.commands.get(h.address) || null,
          statusMs: now - this.since[h.address].at,
          // The name the starter gave it (`hc run --name`), if any.
          title: h.name || null,
          name: h.name || h.program?.name || h.address,
          programName: h.program?.name || "",
          cast: look.id,
          ask: asking ? asking.ask : null,
          askCommand: asking ? asking.command : [],
          said: asking ? asking.said : [],
          choice: asking ? asking.choice : null,
          helper: true,
          notAllowed: this.violations ? this.violations.get(h.address) || null : null,
        };
      }));
    }
    return out;
  }

  // Open the parent's card drilled into one helper.
  openHelper(parent, address, cx) {
    this.selected = parent;
    this.drill = address;
    this.note = null;
    this.takeKeys(address || parent);
    if (cx) cx.notify();
  }

  back(cx) {
    this.drill = null;
    this.ending = null;
    this.note = null;
    if (cx) cx.notify();
  }

  // End a helper: stop its program and remove it. Two presses, because it
  // kills the process and its unread output goes with it.
  endHelper(address, cx) {
    if (this.ending !== address) {
      this.ending = address;
      this.note = null;
      if (cx) cx.notify();
      return;
    }
    this.ending = null;
    if (demoOn() || !cx) return;
    cx.spawn(async (cx2) => {
      try {
        await hc(["kill", String(address)]);
      } catch {
        /* already gone is fine */
      }
      let ok = false;
      try {
        const r = await hc(["rm", String(address)]);
        ok = !!r && r.code === 0;
      } catch {
        ok = false;
      }
      this.drill = null;
      this.note = ok ? "Helper ended." : "Could not end it.";
      cx2.notify();
    });
  }

  // Exit an agent at a desk: close its pane, which ends its terminal. Two
  // presses, as with a helper's End; the card says first what will happen,
  // including when the space closes too (exit.js has the cases).
  exitAgent(person, cx) {
    if (!person) return;
    if (this.exiting !== person.address) {
      this.exiting = person.address;
      this.note = null;
      if (cx) cx.notify();
      return;
    }
    this.exiting = null;
    if (demoOn()) {
      this.note = "Demo: nobody exits.";
      if (cx) cx.notify();
      return;
    }
    // Looked up again by address: the card may have been drawn before its
    // pane moved or closed.
    const now = this.personOf(person.address);
    if (!now) {
      this.clear(cx);
      return;
    }
    const plan = exitPlan(now, spaces());
    if (plan.kind === "pane") run("pane.close", { pane: plan.pane });
    if (plan.kind === "space") run("space.close", { id: plan.id, confirmed: true });
    if (plan.kind !== "terminal") {
      this.clear(cx);
      return;
    }
    if (!cx) return;
    cx.spawn(async (cx2) => {
      try {
        await hc(["kill", String(now.address)]);
      } catch {
        /* already gone is fine */
      }
      let ok = false;
      try {
        const r = await hc(["rm", String(now.address)]);
        ok = !!r && r.code === 0;
      } catch {
        ok = false;
      }
      if (ok) this.clear(cx2);
      else {
        this.note = "Could not end it.";
        cx2.notify();
      }
    });
  }

  cancelExit(cx) {
    this.exiting = null;
    if (cx) cx.notify();
  }

  cancelEnd(cx) {
    this.ending = null;
    if (cx) cx.notify();
  }

  // Give a helper its own tab, and so its own desk (Herdr's terminal.keep,
  // the "Keep" in its peek). The card goes back to the parent.
  promoteHelper(address, cx) {
    if (!demoOn()) run("terminal.keep", { terminal: address, place: "tab" });
    this.drill = null;
    this.note = "Promoted to a desk.";
    if (cx) cx.notify();
  }

  // A sub-agent has no pane: peek at it over the tab (Keep there makes it one).
  // Herdr's own peek, but from the office-peek clone, whose button says
  // "promote to desk" instead of "keep": a window with that bar over the
  // helper's live terminal.
  peekHelper(address, cx) {
    if (!demoOn()) {
      openOverlay({
        kind: "window",
        key: `office-peek-${address}`,
        width: 0.6,
        height: 0.55,
        layout: {
          type: "column",
          children: [
            { type: "block", size: { px: 32 }, content: { mod: "office-peek", props: { terminal: address } } },
            { type: "block", content: { terminal: address } },
          ],
        },
      });
    }
    if (cx) cx.notify();
  }

  // The card takes the keyboard while it shows someone who needs you, so a
  // bare Y or N answers them instead of going to whatever pane had focus.
  takeKeys(address) {
    const person = this.personOf(address);
    if (this.cardFocus && person && person.status === "blocked") {
      this.cardFocus.focus();
      return true;
    }
    return false;
  }

  cardKey(e, cx) {
    const key = e?.keystroke || e?.key || "";
    const address = this.drill || this.selected;
    if (!address) return;
    if (key === "escape") { this.clear(cx); cx.stop_propagation(); return; }
    const kind = key === "y" ? "approve" : key === "n" ? "deny" : key === "s" ? "s" : null;
    if (kind) { cx.stop_propagation(); this.answer(address, kind, cx); return; }
    if (key === "shift-a" || key === "A") { cx.stop_propagation(); if (this.trust) this.confirmTrust(cx); else this.armTrust(address, cx); }
  }

  // A click focuses the agent and shows no card, which was getting in the
  // way. The card opens for a double-click (`card`), for someone who needs
  // you (it is where Y / N live), and when one is already open it follows
  // the click to the new agent.
  focusAgent(address, cx, card = false) {
    const who0 = this.personOf(address);
    const open = card || !!this.selected || (who0 && who0.status === "blocked");
    this.selected = open ? address : null;
    this.exiting = null;
    this.drill = null;
    // Always show their terminal, like any other agent: the pane below
    // switches to them and the focus frame moves. Someone with a hand up then
    // gets the keyboard back on the card, so a bare Y or N answers them
    // (agent.focus is fire and forget, so give it a moment first).
    if (!demoOn()) run("agent.focus", { terminal: address });
    const who = this.personOf(address);
    if (this.cardFocus && who && who.status === "blocked") {
      setTimeout(() => {
        if (this.selected === address && !this.drill) this.takeKeys(address);
      }, 250);
    }
    if (cx) cx.notify();
  }

  clear(cx) {
    this.selected = null;
    this.exiting = null;
    this.drill = null;
    this.replyFor = null;
    this.note = null;
    if (cx) cx.notify();
  }

  openHire(space) {
    openOverlay({
      mod: "office",
      props: { role: "hire", space: space || null },
      kind: "dialog",
      width: 420,
      height: 560,
      frame: "none",
    });
  }

  // The header's space picker. The header block's `spaceFolder` prop, when
  // set, is where + New space starts (else Herdr's default: the focused
  // terminal's folder, else home).
  openSpaces() {
    const folder = typeof props()?.spaceFolder === "string" ? props().spaceFolder : null;
    openOverlay({ mod: "office", props: { role: "spaces", folder }, kind: "popup", width: 260, frame: "none" });
  }

  closePicker() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  // Both open Herdr's prompt, which runs the command with the typed name.
  renameSpace(id) {
    const space = spaces().find((s) => s.id === id);
    this.closePicker();
    if (!space || demoOn()) return;
    this.askName("Rename space", space.named ? space.name : "", { name: "space.rename", args: { id } }, "Empty: named after its folder again.");
  }

  // Archive: put its tabs away and stop drawing it. Its terminals keep
  // running. Showing it would undo the settle, so another space is shown
  // first; the last space is never archived.
  archiveSpace(id, now = Date.now()) {
    if (demoOn()) return this.closePicker();
    const plan = planArchive(shared("office.archive"), spaces(), id, now);
    if (!plan.ok) {
      if (plan.notice) notify(plan.notice);
      return this.closePicker();
    }
    for (const command of plan.commands) run(command.name, command.args);
    setShared("office.archive", plan.list);
    this.closePicker();
  }

  restoreSpace(id) {
    this.closePicker();
    if (demoOn()) return;
    const plan = planRestore(shared("office.archive"), spaces(), id);
    for (const command of plan.commands) run(command.name, command.args);
    setShared("office.archive", plan.list);
  }

  // Delete now ends every terminal in it, so this never passes `confirmed`:
  // Herdr's own dialog asks first. The archive entry drops out on the floor's
  // next tick once the space is gone.
  deleteSpace(id) {
    this.closePicker();
    if (!id || demoOn()) return;
    run("space.close", { id });
  }

  newSpace() {
    const folder = props()?.folder;
    this.closePicker();
    if (demoOn()) return;
    this.askName("New space", "", { name: "space.new", args: folder ? { folder } : {} }, "Empty: named after its folder.");
  }

  themeId() {
    const id = shared("office.theme");
    return typeof id === "string" && hasTheme(id) ? id : "dark";
  }

  // The next look in the menu's order (the command `office.theme-next`).
  nextThemeId() {
    const ids = themeIds();
    setShared("office.theme", ids[(ids.indexOf(this.themeId()) + 1) % ids.length]);
  }

  openThemes(cx) {
    this.findThemes(cx);
    openOverlay({ mod: "office", props: { role: "themes" }, kind: "popup", width: 260, frame: "none" });
  }

  pickTheme(id) {
    setShared("office.theme", id);
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  // Reads the theme folders: the ones that ship with the mod and the person's
  // own in <app home>/office-themes. Cheap, so it runs at start, whenever the
  // picker opens, and every few seconds from the rail so an edited theme.json
  // shows up on its own.
  findThemes(cx) {
    if (this.finding || !cx) return;
    this.finding = true;
    cx.spawn(async (cx2) => {
      let changed = false;
      try {
        const home = appHome();
        const found = [];
        for (const base of ["mods/office/themes", "office-themes"]) {
          let names = [];
          // Local edit: list with the runtime's readdir (there is no /bin/ls on
          // Windows); fall back to /bin/ls elsewhere.
          try {
            names = (await readdir(`${home}/${base}`)).map((n) => String(n).trim()).filter(Boolean);
          } catch {
            try {
              const listing = await exec("/bin/ls", ["-1", `${home}/${base}`], { timeout: 3000 });
              names = listing.code === 0 ? listing.stdout.split("\n").map((n) => n.trim()).filter(Boolean) : [];
            } catch {
              names = [];
            }
          }
          for (const id of names) {
            let text = null;
            try { text = await readTextFile(`${home}/${base}/${id}/theme.json`); } catch { continue; }
            if (!text) continue;
            let raw = null;
            try { raw = JSON.parse(text); } catch { continue; }
            const spec = cleanTheme(raw, id, `${base}/${id}`);
            if (spec) found.push(spec);
          }
        }
        // Later folders win, so a person's theme can replace a shipped one.
        changed = registerThemes(found);
      } finally {
        this.finding = false;
        if (changed) cx2.notify();
      }
    });
  }

  openDesks() {
    openOverlay({ mod: "office", props: { role: "desks" }, kind: "popup", width: 280, frame: "none" });
  }

  pickDesk(address) {
    run("agent.focus", { terminal: address });
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  pickSpace(id) {
    run("space.select", { id });
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  openStandup() {
    openOverlay({
      mod: "office",
      props: { role: "standup" },
      kind: "dialog",
      width: 440,
      height: 280,
      frame: "none",
    });
  }

  closeHire() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  hireName() {
    const raw = this.nameInput ? String(this.nameInput.value() || "") : "";
    return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);
  }

  hireAgentName() {
    const raw = this.agentNameInput ? String(this.agentNameInput.value() || "") : "";
    return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
  }

  // Start a hire with tab.new, then give its pane the agent name, if one was
  // typed. tab.new does not say which pane it made, so the space's tabs are
  // noted first and the new one is found after. If it is not there yet, the
  // floor copy (which keeps ticking after this dialog closes) finishes it.
  hire(args, space) {
    const name = this.hireAgentName();
    const tabs = (space?.tabs || []).map((t) => t.id);
    run("tab.new", args);
    if (!name || !space?.id || demoOn()) return;
    const pending = { space: space.id, tabs, name, at: Date.now() };
    const pane = newHirePane(spaces(), panes(), pending);
    if (pane) run("pane.rename", { pane, name });
    else setShared("office.hireNames", [...(shared("office.hireNames") || []), pending]);
  }

  // Floor copy, every tick: name the hires that have shown up since; give up
  // on one after 30 seconds (the tab failed to start or was closed).
  nameHires() {
    const list = shared("office.hireNames");
    if (!Array.isArray(list) || !list.length) return;
    const now = Date.now();
    const left = [];
    for (const pending of list) {
      const pane = newHirePane(spaces(), panes(), pending);
      if (pane) run("pane.rename", { pane, name: pending.name });
      else if (now - (pending.at || 0) < 30000) left.push(pending);
    }
    setShared("office.hireNames", left);
  }

  // Herdr's own rename prompt for that person's pane: the name the floor,
  // the card and the pane header show. An empty name gives the cast name back.
  renameAgent(address, cx) {
    const person = this.personOf(address);
    if (person?.pane && !demoOn()) {
      this.askName("Rename agent", person.name, { name: "pane.rename", args: { pane: person.pane } }, `Empty: ${person.castName} again.`);
    }
    if (cx) cx.notify();
  }

  // The card's Look row: give this agent that look (and its cast name, unless
  // they have been renamed). Office-only, kept with the other looks.
  pickLook(address, index, cx) {
    this.casts = pickCast(this.casts, address, index);
    this.ensure();
    writeJson(CAST_STORE, this.casts);
    if (cx) cx.notify();
  }

  // An agent's permissions: its labels, never more than the card set, with
  // a change the person just made shown at once while hc label is on its way.
  permsOf(address) {
    return { ...this.settled(address).perms, ...(this.permPending && this.permPending.get(address) || {}) };
  }

  // What the labels give beyond the card (a grant made with hc label, maybe
  // by the agent itself), in words; empty when they agree.
  permsOutside(address) {
    if (this.permPending && this.permPending.has(address)) return [];
    return this.settled(address).extra;
  }

  // The labels settled against the card's record. The demo floor, and a
  // floor that has not seeded its record yet, take the labels at their word.
  settled(address) {
    const t = terminals().find((x) => x.address === address);
    const grants = demoOn() ? null : cardGrants();
    if (!grants) {
      const perms = readPerms(t && t.labels);
      return { perms, said: perms, extra: [] };
    }
    return settle(t && t.labels, cardRecord(grants, t));
  }

  // Note the person's choice on the card: an agent's permissions, or (with
  // perms null) that a helper is kept.
  recordGrant(address, perms, extra) {
    if (demoOn() || checking()) return;
    const t = terminals().find((x) => x.address === address);
    // Before the floor's first seed, start from the labels as they are, so
    // the other agents keep what they had.
    const grants = { ...(cardGrants() || seedGrants(terminals())) };
    const old = cardRecord(grants, t) || {};
    grants[address] = perms
      ? recordFor(t, perms, old.allowed ? { allowed: true, ...(extra || {}) } : extra)
      : { ...old, created: t && t.created_ms != null ? t.created_ms : null, ...(extra || {}) };
    saveGrants(grants);
  }

  // The card's Hire / Talk switches. Records the choice, writes the labels
  // where they differ from it, then (with sending on, and never into an
  // agent that is waiting on the person) tells the agent in one line what
  // changed from what its labels said.
  setPerm(address, change, cx) {
    const { perms, said } = this.settled(address);
    const before = { ...perms, ...(this.permPending && this.permPending.get(address) || {}) };
    const after = { ...before, ...change };
    if (!this.permPending) this.permPending = new Map();
    this.permPending.set(address, after);
    this.recordGrant(address, after);
    if (cx) cx.notify();
    if (demoOn() || !cx) return;
    cx.spawn(async (cx2) => {
      const args = [];
      if (after.hire !== said.hire) args.push(`${LABEL.hire}=${after.hire}`);
      if (after.max !== said.max) args.push(`${LABEL.max}=${after.max}`);
      if (after.talk !== said.talk) args.push(`${LABEL.talk}=${after.talk}`);
      let ok = true;
      if (args.length) {
        try {
          const r = await hc(["label", String(address), ...args]);
          ok = !!r && r.code === 0;
        } catch {
          ok = false;
        }
      }
      if (!ok) {
        this.permPending.delete(address);
        this.note = "Could not save that permission.";
        cx2.notify();
        return;
      }
      const text = noticeText(said, after);
      const who = this.personOf(address);
      if (text && shared("office.allowSend") === true && who && who.status !== "blocked") {
        await deliver((a) => hc(a), address, text, true);
        this.note = "Saved, and told the agent.";
      } else {
        this.note = text ? "Saved. Sending is off, so the agent was not told." : "Saved.";
      }
      // terminals() now carries the labels; drop the optimistic copy.
      setTimeout(() => { if (this.permPending) this.permPending.delete(address); }, 4000);
      cx2.notify();
    });
  }

  // A grant made outside the card: keep it (the card takes the labels'
  // values), or undo it (the labels go back to what the card set).
  keepOutside(address, cx) {
    this.setPerm(address, this.settled(address).said, cx);
  }

  undoOutside(address, cx) {
    this.setPerm(address, {}, cx);
  }

  // Keep a helper that was started against the rules.
  allowHelper(address, cx) {
    if (!this.violations) this.violations = new Map();
    this.violations.delete(address);
    this.recordGrant(address, null, { allowed: true });
    if (cx) cx.notify();
    if (demoOn() || !cx) return;
    cx.spawn(async (cx2) => {
      try { await hc(["label", String(address), `${LABEL.allowed}=1`]); } catch { /* next tick shows it again */ }
      cx2.notify();
    });
  }

  // Every tick: which helpers were started against their parent's
  // permissions, as the card set them (a label an agent wrote itself does
  // not count). With enforce "end", those are stopped and removed once, but
  // only when the labels agree: a helper flagged only because of a grant
  // made outside the card is shown, never ended, since that grant may be the
  // person's own from another Herdr client.
  watchHelpers(cx) {
    if (checking() || demoOn()) return;
    const list = terminals();
    let grants = cardGrants();
    if (!grants && list.length) {
      grants = seedGrants(list);
      saveGrants(grants);
    }
    const pruned = pruneGrants(grants, list);
    if (pruned !== grants) {
      grants = pruned;
      saveGrants(grants);
    } else if (grants && !shared("office.grants")) {
      // Loaded from local storage: share it so the views stop re-reading it.
      setShared("office.grants", grants);
    }
    this.violations = violations(list, grants || undefined);
    if (shared("office.enforce") !== "end" || !this.violations.size) return;
    const byLabels = violations(list);
    if (!this.ended) this.ended = new Set();
    for (const [address, reason] of this.violations) {
      if (this.ended.has(address) || !byLabels.has(address)) continue;
      this.ended.add(address);
      cx.spawn(async (cx2) => {
        try { await hc(["kill", String(address)]); } catch { /* already gone */ }
        try { await hc(["rm", String(address)]); } catch { /* already gone */ }
        this.note = `Ended a helper: ${reason}.`;
        cx2.notify();
      });
    }
  }

  // Herdr's own rename prompt, opened with the current name filled in (and
  // selected), so editing starts from it. Save runs the rename command.
  askName(title, value, command, hint) {
    openOverlay({
      mod: "prompt",
      props: { title, value: value || "", hint, command },
      kind: "dialog",
      width: 420,
    });
  }

  renameTab(address, cx) {
    const person = this.personOf(address);
    if (person?.tab && !demoOn()) {
      this.askName("Rename tab", person.tabName, { name: "tab.rename", args: { id: person.tab } }, "Empty: called by its number again.");
    }
    if (cx) cx.notify();
  }

  // A shell in the space's folder, no agent: the hire picks their own directory.
  pickTerminal() {
    const space = spaces().find((s) => s.id === this.spaceId) || spaces().find((s) => s.active);
    const args = { focus: true };
    const name = this.hireName();
    if (name) args.name = name;
    if (space?.id) args.space = space.id;
    if (space?.folder) args.folder = space.folder;
    this.hire(args, space);
    this.closeHire();
  }

  pickAgent(agent) {
    if (!agent || !Array.isArray(agent.run)) return;
    const space = spaces().find((s) => s.id === this.spaceId) || spaces().find((s) => s.active);
    const args = { argv: agent.run, focus: true };
    const name = this.hireName();
    if (name) args.name = name;
    if (space?.id) args.space = space.id;
    if (space?.folder) args.folder = space.folder;
    this.hire(args, space);
    this.closeHire();
  }

  personOf(address) {
    const person = (this.model?.all || this.peopleNow()).find((item) => item.address === address);
    if (person) return person;
    for (const list of this.helperMap().values()) {
      const h = list.find((item) => item.address === address);
      if (h) return h;
    }
    return null;
  }

  answer(address, kind, cx) {
    this.selected = address;
    this.exiting = null;
    if (kind === "s") {
      this.replyFor = address;
      this.note = null;
      if (cx) cx.notify();
      return;
    }
    const person = this.personOf(address);
    if (!person || person.status !== "blocked") {
      this.note = "They are not waiting on you.";
      if (cx) cx.notify();
      return;
    }
    if (!demoOn()) run("agent.focus", { terminal: address });
    if (shared("office.allowSend") !== true) {
      this.note = "Sending is off. Focused them.";
      if (cx) cx.notify();
      return;
    }
    if (!cx) return;
    if (kind === "words") {
      const text = answerText(this.replyText);
      if (!text) {
        this.note = "Nothing to send.";
        cx.notify();
        return;
      }
      cx.spawn(async (cx2) => {
        const result = await deliver((args) => hc(args), address, text, true);
        this.note = result.ok ? `answered ${person.name}` : `could not answer ${person.name}`;
        if (result.ok && this.clocks) this.clocks.answer();
        cx2.notify();
      });
      return;
    }
    const choice = person.choice;
    if (!choice) {
      this.note = `still reading ${person.name}'s screen, try again in a second`;
      cx.notify();
      return;
    }
    cx.spawn(async (cx2) => {
      let live = choice;
      try {
        live = await this.freshChoice(address, choice);
      } catch {
        live = null;
      }
      if (!live) {
        this.note = `could not confirm ${person.name}'s prompt, so nothing was sent`;
        cx2.notify();
        return;
      }
      const keys = kind === "approve" ? live.approve : live.deny;
      const result = await deliverKeys((args) => hc(args), address, keys, shared("office.allowSend") === true);
      this.note = result.ok ? `sent ${keys.join(" ")} to ${person.name}` : `could not answer ${person.name}`;
      if (result.ok && this.clocks) this.clocks.answer();
      cx2.notify();
    });
  }

  // "Yes, and don't ask again" changes what the agent does from now on, so it
  // takes two presses, and both the digit/walk and the label are checked again
  // right before sending. Ported from herdr-office armTrust / confirmTrust.
  armTrust(address, cx) {
    const person = this.personOf(address);
    this.selected = address;
    this.exiting = null;
    if (!person || person.status !== "blocked" || !person.choice?.always) {
      this.note = "Their prompt does not offer a \"don't ask again\".";
    } else {
      this.trust = { address, name: person.name, keys: person.choice.always.keys, label: person.choice.always.label, menu: person.choice.menu || null };
      this.note = null;
    }
    if (cx) cx.notify();
  }

  cancelTrust(cx) {
    this.trust = null;
    if (cx) cx.notify();
  }

  confirmTrust(cx) {
    const armed = this.trust;
    if (!armed || !cx) return;
    this.trust = null;
    const person = this.personOf(armed.address);
    if (!person || person.status !== "blocked") {
      this.note = `${armed.name} is not waiting on you any more`;
      cx.notify();
      return;
    }
    if (!demoOn()) run("agent.focus", { terminal: armed.address });
    if (shared("office.allowSend") !== true) {
      this.note = "Sending is off. Focused them.";
      cx.notify();
      return;
    }
    cx.spawn(async (cx2) => {
      let live = person.choice;
      if (armed.menu) {
        try {
          live = await this.freshChoice(armed.address, armed);
        } catch {
          live = null;
        }
      }
      const now = live?.always;
      if (!now || now.label !== armed.label || (!armed.menu && now.keys.join() !== armed.keys.join())) {
        this.note = `${armed.name}'s prompt changed, so nothing was sent`;
        cx2.notify();
        return;
      }
      const keys = armed.menu ? now.keys : armed.keys;
      const result = await deliverKeys((args) => hc(args), armed.address, keys, shared("office.allowSend") === true);
      this.note = result.ok ? `granted: ${armed.label}` : `could not answer ${armed.name}`;
      if (result.ok && this.clocks) this.clocks.answer();
      cx2.notify();
    });
  }

  sendStandup(cx) {
    if (shared("office.allowSend") !== true) {
      this.note = "Sending is off.";
      cx.notify();
      return;
    }
    const text = answerText(this.replyText);
    if (!text) {
      this.note = "Write the job first.";
      cx.notify();
      return;
    }
    const idle = agents().filter((agent) => agent.status === "idle").slice(0, 12);
    cx.spawn(async (cx2) => {
      let sent = 0;
      for (const agent of idle) {
        const result = await deliver((args) => hc(args), agent.address, text, shared("office.allowSend") === true);
        if (result.ok) sent += 1;
      }
      this.note = `Sent to ${sent}.`;
      cx2.notify();
    });
  }

  // True when the floor band is pinned to the rail. Read during render so the
  // button follows layout() (including a collapse Herdr restored at start).
  floorIsCollapsed() {
    try {
      return floorCollapsed(layout());
    } catch {
      return false;
    }
  }

  // Collapse pins office-top to the rail. Expand puts back the split that was
  // saved first, or the layout file's weights when nothing was saved.
  toggleFloor() {
    if (checking()) return;
    let root = null;
    try {
      root = layout();
    } catch {
      return;
    }
    if (!findNode(root, TOP_ID)) return;
    if (floorCollapsed(root)) {
      for (const args of expandPlan(readJson(FLOOR_STORE))) run("layout.resize", args);
      return;
    }
    const saved = rememberSplit(root);
    if (saved) writeJson(FLOOR_STORE, saved);
    run("layout.resize", collapseArgs());
  }

  render() {
    // The look: whatever theme is saved, applied before anything draws.
    let app = null;
    try { app = appTheme(); } catch { /* no app theme to follow */ }
    applyTheme(this.themeId(), app);
    // Padding under the panes, as wide as the gaps beside them.
    if (this.role === "foot") return div().size_full().bg(C.foot);
    // Only the floor shrinks to fit; every other view is drawn at K.
    if (this.role !== "floor") setScale(K);
    if (this.role === "header") return drawHeader(this);
    if (this.role === "rail") return drawRail(this);
    if (this.role === "pane") return drawPane(this);
    if (this.role === "hire") return drawHire(this);
    if (this.role === "standup") return drawStandup(this);
    if (this.role === "spaces") return drawSpaces(this);
    if (this.role === "desks") return drawDesks(this);
    if (this.role === "themes") return drawThemes(this);
    this.model = this.floorModel();
    return drawFloor(this.model, this);
  }
}
