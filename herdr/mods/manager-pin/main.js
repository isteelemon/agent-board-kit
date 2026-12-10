// Manager's reply: keeps the manager's answers readable beside the work area while the owner talks on.
// - Shows the newest *finished* answer of the agent with the board role `pickup=manager`. While the manager
//   works on a new question, the previous answer stays.
// - Answers are kept as copies in shared state (`managerpin.recent`, newest first), so a board /clear or a
//   restart does not lose them; ◀ ▶ step through them.
// - Pin keeps an answer (`managerpin.pins`) until the owner removes it with ×.
// Needs no local.json: it holds no user values (the role label is the board's, ~/.claude is Claude Code's).
// Session lookup as in mods/transcript: terminal -> `hc get --json` foreground pid ->
// ~/.claude/sessions/<pid>.json -> ~/.claude/projects/<cwd slug>/<sessionId>.jsonl.
// Polling: the 3 s tick only reads the terminal list (live data). The lookup (`hc get`) runs when the manager
// changes, while no session is found, after a new session file appeared in the folder (a /clear or restart
// starts one; the folder is shared with every agent in the same cwd, so only new files count), and when the
// watched file has been quiet for 30 s. File changes come from watchFolder.
// Stored copies are cut at 8k characters (parse.js STORE_MAX); the current session's answers show in full.
// Props `switch: { stack, child, label }` add a bar button that selects another child of a layout stack
// (office-board: "Chat", the manager's live session in mods/transcript, the default child of stack `manager-pin`).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { readFile, readdir } from "fs/promises";
import { hc, home, readTextFile, checking, theme, terminals, shared, setShared, watchFolder, props, run } from "herdr";
import { newSession, feed, finished, answer, cut, turnById, STORE_MAX } from "./parse.js";

const RECENT = "managerpin.recent";
const PINS = "managerpin.pins";
const KEEP_RECENT = 15;
const KEEP_PINS = 12;
const ROLE_LABEL = "pickup";
const RETRY_MS = 10000; // look up the session again: none found yet, or a new session file appeared
const QUIET_MS = 30000; // ... or the watched file has not changed for this long (a missed switch, a lost watch)

const SAMPLE = [
  { type: "user", uuid: "u1", timestamp: "2026-12-09T13:00:00Z", message: { content: "<hc from=\"t1\">Manager round: review TASK-7</hc>" } },
  { type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "Let me look." }, { type: "tool_use", id: "x", name: "Bash", input: {} }] } },
  { type: "assistant", uuid: "a2", timestamp: "2026-12-09T13:05:00Z", message: { content: [{ type: "text", text: "## TASK-7 review\n\n| AC | ok |\n|---|---|\n| #1 | yes |\n\n```sql\nselect 1\n```" }] } },
  { type: "user", uuid: "u2", message: { content: "please make a ticket for the follow-up" } },
].map((r) => JSON.stringify(r)).join("\n") + "\n";

const slash = (p) => String(p || "").replace(/\\/g, "/");
// Watch results come as \\?\C:\... on Windows: compare without that prefix, case-insensitively.
const norm = (p) => slash(p).replace(/^\/\/\?\//, "").toLowerCase();
const slug = (cwd) => String(cwd || "").replace(/[^a-zA-Z0-9]/g, "-");
const pad = (n) => String(n).padStart(2, "0");
const firstLine = (s) => String(s || "").split("\n").find((l) => l.trim()) || "";
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function when(ms) {
  if (!ms) return "";
  const d = new Date(ms), now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? hm : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${hm}`;
}

function labelsOf(x) {
  const l = x?.labels;
  if (!l) return {};
  if (Array.isArray(l)) return Object.fromEntries(l.map((s) => String(s).split("=")).map(([k, ...v]) => [k, v.join("=")]));
  return l;
}

function managerTerminal() {
  return terminals().find((x) => labelsOf(x)[ROLE_LABEL] === "manager") || null;
}

// Manager role band (same colours as the transcript mod's role table; a mod cannot import another mod's files).
const MANAGER_BAND = { fill: "#16281e", edge: "#7fdca8" };

export default class ManagerPin extends View {
  init(arg, cx) {
    this.switcher = (props() || arg || {}).switch || null;
    this.sel = null; // {kind: "recent" | "pin", id}; null follows the newest answer
    this.scroll = ScrollHandle.new();
    this.session = newSession();
    this.path = null;
    this.address = null;
    this.error = null;
    this.status = null;
    this.resolvedAt = 0; // last session lookup (`hc get`)
    this.changedAt = 0; // last time the session file grew
    this.recheck = false; // a new session file appeared in the folder
    this.watchRun = null; // token of the running watch loop; null when none runs
    if (checking()) {
      this.local = { recent: [], pins: [] };
      feed(this.session, SAMPLE);
      this.keep(finished(this.session, false), "check");
      return;
    }
    this.trimStored();
    this.tick(cx);
    cx.timer.every(3000, (cx2) => this.tick(cx2));
  }

  // State lives in shared.json (survives reloads and restarts); the check uses a local copy.
  get recent() { return this.local ? this.local.recent : (shared(RECENT) || []); }
  get pins() { return this.local ? this.local.pins : (shared(PINS) || []); }
  setRecent(v) { if (this.local) this.local.recent = v; else setShared(RECENT, v); }
  setPins(v) { if (this.local) this.local.pins = v; else setShared(PINS, v); }

  // Copies saved before STORE_MAX could hold 40k characters each; cut them once so shared.json stays small.
  trimStored() {
    const trim = (list) => (list.some((x) => cut(x.text) !== x.text) ? list.map((x) => ({ ...x, text: cut(x.text) })) : null);
    const recent = trim(this.recent);
    if (recent) this.setRecent(recent);
    const pins = trim(this.pins);
    if (pins) this.setPins(pins);
  }

  tick(cx) {
    const m = managerTerminal();
    const address = m ? (m.address ?? m.id) : null;
    let dirty = false;
    if (address !== this.address) {
      this.address = address;
      this.path = null;
      this.dir = null;
      this.session = newSession();
      this.resolvedAt = 0;
      this.recheck = false;
      if (this.watching) this.watching.cancel();
      dirty = true;
    }
    const status = m ? m.status : null;
    if (status !== this.status) { this.status = status; dirty = true; }
    if (!address) { if (dirty) cx.notify(); return; }
    const now = Date.now();
    const due = !this.path || this.recheck ? now - this.resolvedAt >= RETRY_MS
      : now - this.resolvedAt >= QUIET_MS && now - this.changedAt >= QUIET_MS;
    if (!due || this.resolving) {
      this.collect(); // the newest answer counts once the status leaves working/blocked
      if (dirty) cx.notify();
      return;
    }
    cx.spawn(async (cx2) => {
      await this.resolve(cx2);
      this.collect();
      cx2.notify();
    });
  }

  async resolve(cx) {
    const address = this.address;
    this.resolving = true;
    this.resolvedAt = Date.now();
    this.recheck = false;
    try {
      const got = await hc(["get", address, "--json"]);
      if (address !== this.address) return;
      const fg = JSON.parse((got && got.stdout) || "{}").foreground;
      if (!fg || !/claude/i.test(fg.name || "")) { this.error = "No Claude Code session in the manager's terminal."; return; }
      const raw = await readTextFile(`${slash(home())}/.claude/sessions/${fg.pid}.json`);
      if (!raw) return;
      const s = JSON.parse(raw);
      const dir = `${slash(home())}/.claude/projects/${slug(s.cwd)}`;
      const path = `${dir}/${s.sessionId}.jsonl`;
      this.error = null;
      if (address !== this.address) return;
      if (path !== this.path) {
        this.path = path;
        this.dir = dir;
        this.session = newSession();
        await this.load(cx);
        this.watch(cx, dir);
      } else if (!this.watchRun) {
        // The watch loop ended (e.g. an idle watch was reclaimed): catch up and watch again.
        await this.load(cx);
        this.watch(cx, dir);
      }
    } catch (e) {
      if (!this.path) this.error = `Could not find the manager's session: ${e}`;
    } finally {
      this.resolving = false;
    }
  }

  watch(cx, dir) {
    if (this.watching) this.watching.cancel();
    const run = {};
    this.watchRun = run;
    const live = () => this.watchRun === run && this.dir === dir;
    cx.spawn(async (cx2) => {
      try {
        // Session files already there; one that shows up later is new.
        const known = new Set();
        try { for (const n of await readdir(dir)) if (n.endsWith(".jsonl")) known.add(n.toLowerCase()); } catch {}
        while (live()) {
          const w = watchFolder(dir);
          this.watching = w;
          const changed = (await w).map(norm);
          if (!live() || !changed.length) return;
          const root = norm(dir);
          const file = `/${(this.path || "").split("/").pop().toLowerCase()}`;
          const mine = changed.some((p) => p === root || p.endsWith(file));
          // A new top-level session file (not a subagent's): a /clear or a restart may have started it.
          for (const p of changed) {
            const name = p.startsWith(`${root}/`) ? p.slice(root.length + 1) : "";
            if (name.endsWith(".jsonl") && !name.includes("/") && !known.has(name)) { known.add(name); this.recheck = true; }
          }
          if (changed.includes(root)) this.recheck = true;
          if (mine) {
            await this.load(cx2);
            this.collect();
            cx2.notify();
          }
        }
      } finally {
        if (this.watchRun === run) this.watchRun = null;
      }
    });
  }

  // Reads the session file and feeds the new tail. A change that arrives during a read is read right after it.
  async load() {
    if (!this.path) return;
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    try {
      do {
        this.again = false;
        const text = await readFile(this.path, "utf8");
        if (text.length < this.session.consumed) this.session = newSession();
        const before = this.session.consumed;
        feed(this.session, text);
        if (this.session.consumed !== before) this.changedAt = Date.now();
      } while (this.again);
    } catch (e) {
      this.error = `Could not read the manager's session: ${e}`;
    } finally {
      this.loading = false;
    }
  }

  collect() {
    const stopped = this.status !== "working" && this.status !== "blocked";
    this.keep(finished(this.session, stopped), this.address);
  }

  // Merge finished answers into the kept copies (newest first), without writing when nothing changed.
  keep(list, from) {
    if (!list.length) return;
    const recent = this.recent.slice();
    let changed = false;
    for (const a of list) {
      const i = recent.findIndex((r) => r.id === a.id);
      if (i >= 0) {
        if (recent[i].text !== a.text) { recent[i] = { ...recent[i], text: a.text, at: a.at ?? recent[i].at }; changed = true; }
        continue;
      }
      recent.push({ ...a, from });
      changed = true;
    }
    if (!changed) return;
    recent.sort((x, y) => (y.at || 0) - (x.at || 0));
    const kept = recent.slice(0, KEEP_RECENT);
    const newest = this.recent[0]?.id;
    this.setRecent(kept);
    if (!this.sel && kept[0]?.id !== newest) this.scroll.scroll_to_item(0);
  }

  // The answer on screen and where it sits.
  shown() {
    const recent = this.recent, pins = this.pins;
    if (this.sel?.kind === "pin") {
      const p = pins.find((x) => x.id === this.sel.id);
      if (p) return { item: p, pinned: true, index: -1 };
    }
    if (this.sel?.kind === "recent") {
      const i = recent.findIndex((x) => x.id === this.sel.id);
      if (i >= 0) return { item: recent[i], pinned: pins.some((p) => p.id === recent[i].id), index: i };
    }
    const item = recent[0] || null;
    return { item, pinned: !!item && pins.some((p) => p.id === item.id), index: item ? 0 : -1 };
  }

  pick(sel, cx) {
    this.sel = sel;
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  step(index, delta, cx) {
    const recent = this.recent;
    const j = Math.max(0, Math.min(recent.length - 1, (index < 0 ? 0 : index) + delta));
    this.pick(j === 0 ? null : { kind: "recent", id: recent[j].id }, cx);
  }

  togglePin(item, cx) {
    const pins = this.pins;
    if (pins.some((p) => p.id === item.id)) {
      this.setPins(pins.filter((p) => p.id !== item.id));
      if (this.sel?.kind === "pin" && this.sel.id === item.id) this.sel = this.recent.some((r) => r.id === item.id) ? { kind: "recent", id: item.id } : null;
    } else {
      this.setPins([{ ...item, pinnedAt: Date.now() }, ...pins].slice(0, KEEP_PINS));
      this.sel = { kind: "pin", id: item.id };
    }
    cx.notify();
  }

  unpin(id, cx) {
    this.setPins(this.pins.filter((p) => p.id !== id));
    if (this.sel?.kind === "pin" && this.sel.id === id) this.sel = null;
    cx.notify();
  }

  // ---- drawing ------------------------------------------------------------

  render() {
    const t = theme();
    const { item, pinned, index } = this.shown();
    return v_flex().id("mp-root").size_full().bg(t.background).text_color(t.foreground).text_size(13)
      .border_l(1).border_color(t.border)
      .child(this.bar(t, item, pinned, index))
      .when(this.pins.length > 0, (el) => el.child(this.pinStrip(t)))
      .when(!!item, (el) => el.child(this.promptLine(t, item)))
      .child(v_flex().id("mp-scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(16).py(12)
        .child(item
          ? TextView.markdown(`mp-md-${item.id}`, this.fullText(item)).selectable(true).raw_html(false)
          : div().text_size(12).text_color(t.muted).child(this.emptyText())));
  }

  // The stored copy is cut at STORE_MAX; an answer still in the current session shows in full.
  fullText(item) {
    const turn = turnById(this.session, item.id);
    return (turn && answer(turn)) || item.text;
  }

  emptyText() {
    if (!this.address && !checking()) return "No manager yet. Give an agent the manager role on the board (click its chip twice).";
    if (this.error) return this.error;
    return "Waiting for the manager's first finished answer.";
  }

  bar(t, item, pinned, index) {
    const st = this.status;
    const color = { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle }[st] || t.dim;
    const word = { working: "working", blocked: "needs you", done: "done", idle: "idle" }[st] || "";
    const n = this.recent.length;
    const onPin = this.sel?.kind === "pin";
    return h_flex().h(30).flex_none().px(10).gap(6).items_center().border_b(2).border_color(MANAGER_BAND.edge).bg(MANAGER_BAND.fill)
      .child(div().w(8).h(8).rounded(4).bg(color))
      .child(div().text_size(12).font_weight(700).text_color(MANAGER_BAND.edge).child("Manager"))
      .child(div().flex_1().truncate().text_size(11).text_color(t.muted)
        .child(this.address ? `@${this.address}${word ? ` · ${word}` : ""}` : "none"))
      .when(!onPin && n > 1, (el) => el
        .child(this.button("mp-older", "◀", t, (cx) => this.step(index, 1, cx), false, index >= n - 1))
        .child(div().text_size(11).text_color(t.muted).child(`${index + 1}/${n}`))
        .child(this.button("mp-newer", "▶", t, (cx) => this.step(index, -1, cx), false, index <= 0)))
      .when(!!this.sel, (el) => el.child(this.button("mp-latest", "Latest", t, (cx) => this.pick(null, cx))))
      .when(!!item, (el) => el.child(this.button("mp-pin", pinned ? "Unpin" : "Pin", t, (cx) => this.togglePin(item, cx), !pinned)))
      .when(!!this.switcher?.stack && !!this.switcher?.child, (el) => el.child(this.button("mp-switch", this.switcher.label || "Back", t,
        () => run("layout.select", { stack: this.switcher.stack, child: this.switcher.child }))));
  }

  pinStrip(t) {
    return h_flex().id("mp-pins").flex_none().px(10).py(6).gap(6).flex_wrap().border_b(1).border_color(t.border).bg(t.chrome)
      .children(this.pins.map((p) => {
        const on = this.sel?.kind === "pin" && this.sel.id === p.id;
        return h_flex().id(`mp-pin-${p.id}`).h(22).px(6).gap(4).items_center().rounded(5).border(1)
          .border_color(on ? t.accent : t.border).bg(on ? t.selected ?? t.surface : t.surface).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.pick({ kind: "pin", id: p.id }, cx))
          .child(div().text_size(11).text_color(t.accent).child("📌"))
          .child(div().max_w(180).truncate().text_size(11).child(clip(firstLine(p.prompt), 40)))
          .child(div().id(`mp-unpin-${p.id}`).px(2).text_size(11).text_color(t.dim).hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); this.unpin(p.id, cx); })
            .child("×"));
      }));
  }

  promptLine(t, item) {
    return h_flex().flex_none().px(16).pt(10).gap(8).items_start()
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).truncate().child(`› ${clip(item.prompt, 300)}`))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(when(item.at)));
  }

  button(id, label, t, onClick, strong, disabled) {
    return div().id(id).px(7).h(22).flex().items_center().rounded(5).border(1)
      .border_color(strong ? t.accent : t.border).bg(strong ? t.accent : t.surface)
      .text_color(disabled ? t.dim : strong ? t.accent_foreground : t.foreground).text_size(11.5)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(strong ? t.accent : t.hover)).on_click((_e, cx) => onClick(cx)))
      .child(label);
  }

  async close() {
    if (this.watching) this.watching.cancel();
  }
}
