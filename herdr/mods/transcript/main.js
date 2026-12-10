// Markdown view of a Claude Code agent: its session transcript rendered as a
// chat (prompts, markdown answers, tool calls with results), with a message
// box that types into the agent's terminal through `hc send`.
//
// Two roles, one folder:
// - launcher: `mod.open:transcript` (ctrl-shift-m). Opens the view beside the
//   focused agent and zooms it, or flips between the view and its terminal.
// - view: a pane with props { terminal }.
// - follower: a layout block with props { follow: "<pickup role>", switch?: { stack, child, label } } shows
//   the agent whose terminal has label pickup=<role> and moves along when the role moves (office-board:
//   the manager's Chat in the stack `manager-pin`, beside mods/manager-pin's Answers). No pane bookkeeping;
//   `switch` adds a bar button that selects another child of a layout stack.
// Needs no local.json: it holds no user values (the role label is the board's, ~/.claude is Claude Code's).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextareaState, Textarea, TextView } from "gpui-base";
import { readFile } from "fs/promises";
import {
  props, run, hc, home, readTextFile, checking, theme, panes, terminals, focused,
  shared, setShared, closeOverlay, watchFolder,
} from "herdr";
import {
  newTranscript, feed, toolSummary, toolLabel, toolDetail, resultSummary,
  todoMarkdown, readDialog,
} from "./parse.js";

const MAP = "transcript.panes"; // terminal -> its view's pane
const PENDING = "transcript.pending"; // terminal whose new view should zoom itself
const PAGE = 120;

// One of each kind of record, for `herdr-app check`.
const SAMPLE = [
  { type: "ai-title", aiTitle: "Sample session" },
  { type: "user", uuid: "u1", message: { role: "user", content: "Fix the **failing** test" } },
  { type: "user", uuid: "u2", message: { role: "user", content: "<command-name>/model</command-name><command-args>opus</command-args>" } },
  { type: "assistant", uuid: "a1", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "Look at the model first." }] } },
  { type: "assistant", uuid: "a2", message: { role: "assistant", content: [{ type: "text", text: "I'll check the model.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```sql\nselect 1\n```" }] } },
  { type: "assistant", uuid: "a3", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "git status", description: "Show status" } }] } },
  { type: "user", uuid: "u3", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "On branch main\nnothing to commit" }] } },
  { type: "assistant", uuid: "a4", message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "src/model.sql", old_string: "a", new_string: "b" } }] } },
  { type: "user", uuid: "u4", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "error: not found", is_error: true }] } },
  { type: "assistant", uuid: "a5", message: { role: "assistant", content: [{ type: "tool_use", id: "t3", name: "TodoWrite", input: { todos: [{ content: "one", status: "completed" }, { content: "two", status: "in_progress" }] } }] } },
  { type: "assistant", uuid: "a6", message: { role: "assistant", content: [{ type: "tool_use", id: "t4", name: "mcp__claude_ai_Slack__search", input: { query: "x" } }] } },
  { type: "system", uuid: "s1", subtype: "compact_boundary" },
  { type: "user", uuid: "u5", message: { role: "user", content: "[Request interrupted by user]" } },
].map((r) => JSON.stringify(r)).join("\n") + "\n";

const slash = (p) => String(p || "").replace(/\\/g, "/");
const slug = (cwd) => String(cwd || "").replace(/[^a-zA-Z0-9]/g, "-");

// Role bands for the header (pickup label -> look). Plain agents (no label) get none.
const ROLES = {
  manager: { name: "Manager", fill: "#16281e", edge: "#7fdca8" },
  reviewer: { name: "Reviewer", fill: "#35202d", edge: "#f08fc0" },
  yes: { name: "Pool", fill: "#2a2214", edge: "#e0a15a" },
  pool: { name: "Pool", fill: "#2a2214", edge: "#e0a15a" },
};

// pickup label of a terminal (read on every render, so a role change recolours the band), or null.
function roleOf(terminal) {
  if (!terminal) return null;
  const t = terminals().find((x) => String(x.address ?? x.id) === String(terminal));
  const l = t?.labels;
  if (!l) return null;
  const v = Array.isArray(l)
    ? l.map((s) => String(s).split("=")).find(([k]) => k === "pickup")?.slice(1).join("=")
    : l.pickup;
  return ROLES[v] ? v : null;
}

// Address of the terminal labelled pickup=<role> (the board's roles), or null.
function followed(role) {
  const labelsOf = (x) => {
    const l = x?.labels;
    if (!l) return {};
    if (Array.isArray(l)) return Object.fromEntries(l.map((s) => String(s).split("=")).map(([k, ...v]) => [k, v.join("=")]));
    return l;
  };
  const t = terminals().find((x) => labelsOf(x).pickup === role);
  return t ? (t.address ?? t.id) : null;
}

// Show `pane` alone in its tab: unzoom whatever is zoomed, zoom it.
function zoomTo(pane) {
  const all = panes();
  const me = all.find((p) => p.pane === pane);
  if (!me) return;
  const zoomed = all.find((p) => p.tab === me.tab && p.zoomed);
  if (zoomed && zoomed.pane === pane) return;
  if (zoomed) run("pane.zoom", { pane: zoomed.pane });
  if (all.filter((p) => p.tab === me.tab).length > 1) run("pane.zoom", { pane });
  run("pane.focus", { pane });
}

function launch() {
  const f = focused();
  const all = panes();
  const map = shared(MAP) || {};
  const here = all.find((p) => p.pane === f?.pane);
  if (here?.mod === "transcript") {
    const term = Object.keys(map).find((k) => map[k] === here.pane);
    const tp = term && all.find((p) => p.terminal === term);
    if (tp) zoomTo(tp.pane);
    return;
  }
  if (!f?.terminal || !f?.pane) return;
  const existing = map[f.terminal] && all.find((p) => p.pane === map[f.terminal] && p.mod === "transcript");
  if (existing) {
    zoomTo(existing.pane);
    return;
  }
  setShared(PENDING, f.terminal);
  run("pane.split", { pane: f.pane, direction: "right", mod: "transcript", props: { terminal: f.terminal } });
}

export default class Transcript extends View {
  init(arg, cx) {
    const given = props() || arg || {};
    this.follow = given.follow || null;
    this.switcher = given.switch || null;
    this.resolvedAt = 0;
    // `herdr-app check` renders the view against a sample session instead.
    this.terminal = given.terminal || (checking() ? "check" : null) || (this.follow ? followed(this.follow) : null);
    if (!this.terminal && !this.follow) {
      // Launcher only when opened as an overlay (mod.open); a pane copy that
      // lost its props must never split again.
      this.stray = !given.overlay;
      if (given.overlay) {
        if (!checking()) launch();
        closeOverlay(given.overlay);
      }
      return;
    }
    this.tx = newTranscript();
    this.path = null;
    this.error = null;
    this.open = new Set(); // expanded item ids
    this.limit = PAGE;
    this.dialog = null;
    this.note = null;
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Message Claude…  (Enter sends, Shift+Enter new line)" });
    this.input.set_auto_grow(1, 8);
    this.input.on("submit", (e, cx2) => {
      if (e && e.shift) return;
      this.send(cx2);
    });
    if (checking()) {
      feed(this.tx, SAMPLE);
      this.open = new Set(this.tx.items.map((i) => i.id)); // draw every detail
      this.dialog = readDialog("Do you want to proceed?\n❯ 1. Yes\n  2. Yes, and don't ask again\n  3. No");
      return;
    }
    this.tick(cx);
    cx.timer.every(2000, (cx2) => this.tick(cx2));
    cx.timer.every(10000, (cx2) => this.load(cx2)); // in case a watch event is missed
  }

  // The followed role moved to another terminal (or went away): start over, the next tick finds its session.
  switchTo(terminal) {
    if (terminal === this.terminal) return;
    if (this.watching) this.watching.cancel();
    this.terminal = terminal;
    this.path = null;
    this.dir = null;
    this.tx = newTranscript();
    this.limit = PAGE;
    this.dialog = null;
    this.note = null;
    this.error = null;
    this.resolvedAt = 0;
  }

  // Who am I, which session, is a dialog up.
  tick(cx) {
    if (this.follow) {
      this.switchTo(followed(this.follow));
      if (!this.terminal) { cx.notify(); return; }
    } else this.register();
    cx.spawn(async (cx2) => {
      // A follower looks the session up every 10 s once found (a /clear starts a new one), not every 2 s.
      if (!this.follow || !this.path || Date.now() - this.resolvedAt >= 10000) {
        this.resolvedAt = Date.now();
        await this.resolve(cx2);
      }
      if (this.status() === "blocked") {
        try {
          const r = await hc(["read", this.terminal, "--lines", "40"]);
          this.dialog = readDialog((r && r.stdout) || "");
        } catch { this.dialog = null; }
      } else this.dialog = null;
      cx2.notify();
    });
  }

  // Record this view's pane in the shared map (the launcher toggles with it),
  // and zoom once if the launcher just made it.
  register() {
    const all = panes();
    const map = shared(MAP) || {};
    const tp = all.find((p) => p.terminal === this.terminal);
    let mine = map[this.terminal] && all.find((p) => p.pane === map[this.terminal] && p.mod === "transcript");
    if (!mine && tp) {
      const taken = new Set(Object.entries(map).filter(([k]) => k !== this.terminal).map(([, v]) => v));
      const free = all.filter((p) => p.mod === "transcript" && p.tab === tp.tab && !taken.has(p.pane));
      mine = free.length === 1 ? free[0] : free.find((p) => p.focused);
      if (mine) {
        setShared(MAP, { ...map, [this.terminal]: mine.pane });
        run("pane.rename", { pane: mine.pane, name: "Markdown view" });
      }
    }
    this.pane = mine ? mine.pane : null;
    if (this.pane && shared(PENDING) === this.terminal) {
      setShared(PENDING, null);
      zoomTo(this.pane);
    }
  }

  // terminal -> claude pid -> ~/.claude/sessions/<pid>.json -> transcript.
  async resolve(cx) {
    const term = this.terminal;
    try {
      const got = await hc(["get", term, "--json"]);
      if (term !== this.terminal) return; // switched by update() meanwhile
      const info = JSON.parse((got && got.stdout) || "{}");
      this.info = info;
      const fg = info.foreground;
      if (!fg || !/claude/i.test(fg.name || "")) {
        if (!this.path) this.error = "No Claude Code session in this terminal.";
        return;
      }
      const raw = await readTextFile(`${slash(home())}/.claude/sessions/${fg.pid}.json`);
      if (!raw) return;
      const s = JSON.parse(raw);
      const dir = `${slash(home())}/.claude/projects/${slug(s.cwd)}`;
      const path = `${dir}/${s.sessionId}.jsonl`;
      if (term !== this.terminal) return;
      if (path !== this.path) {
        this.path = path;
        this.dir = dir;
        this.error = null;
        this.tx = newTranscript();
        this.limit = PAGE;
        await this.load(cx, true);
        this.watch(cx, dir);
      }
    } catch (e) {
      if (!this.path) this.error = `Could not find the session: ${e}`;
    }
  }

  watch(cx, dir) {
    if (this.watching) this.watching.cancel();
    cx.spawn(async (cx2) => {
      while (this.dir === dir) {
        const w = watchFolder(dir);
        this.watching = w;
        const changed = await w;
        if (this.dir !== dir || !changed.length) return;
        if (changed.some((p) => slash(p) === dir || slash(p).endsWith(".jsonl"))) await this.load(cx2);
      }
    });
  }

  async load(cx, jump) {
    if (!this.path || this.loading) return;
    this.loading = true;
    try {
      const text = await readFile(this.path, "utf8");
      if (text.length < this.tx.consumed) this.tx = newTranscript();
      const atEnd = this.atEnd();
      const changed = feed(this.tx, text);
      if (changed || jump) {
        if (jump || atEnd) this.scroll.scroll_to_item(this.shownCount() + 1);
        cx.notify();
      }
    } catch (e) {
      this.error = `Could not read the transcript: ${e}`;
      cx.notify();
    } finally {
      this.loading = false;
    }
  }

  atEnd() {
    const o = this.scroll.offset(), v = this.scroll.viewport_size(), c = this.scroll.content_size();
    return c.height === 0 || o.y + v.height >= c.height - 60;
  }

  shownCount() {
    return Math.min(this.tx.items.length, this.limit);
  }

  status() {
    const t = terminals().find((x) => x.address === this.terminal);
    return t ? t.status : null;
  }

  send(cx) {
    const text = this.input.value().trim();
    if (!text) return;
    this.note = null;
    cx.spawn(async (cx2) => {
      try {
        const r = await hc(["send", this.terminal, text]);
        if (r && r.code === 0) {
          this.input.set_value("");
          this.scroll.scroll_to_item(this.shownCount() + 1);
        } else this.note = ((r && (r.stderr || r.stdout)) || "Could not send.").trim();
      } catch (e) {
        this.note = `Could not send: ${e}`;
      }
      cx2.notify();
    });
  }

  keys(list, cx) {
    cx.spawn(async (cx2) => {
      try { await hc(["keys", this.terminal, ...list]); } catch { /* next tick shows the state */ }
      cx2.notify();
    });
  }

  toggle(id, cx) {
    if (this.open.has(id)) this.open.delete(id);
    else this.open.add(id);
    cx.notify();
  }

  // ---- drawing ------------------------------------------------------------

  render(cx) {
    if (!this.terminal && this.follow) {
      const t = theme();
      return v_flex().id("tr-root").size_full().bg(t.background).text_color(t.foreground).text_size(13)
        .child(this.bar(t, null))
        .child(div().px(18).py(12).text_size(12).text_color(t.muted)
          .child(`No ${this.follow} yet. Give an agent the ${this.follow} role on the board.`));
    }
    if (!this.terminal) {
      if (!this.stray) return div();
      return div().size_full().p(12).text_size(12).text_color(theme().muted)
        .child("Markdown view without an agent. Close this pane and open it from an agent with Ctrl+Shift+M.");
    }
    const t = theme();
    const status = this.status();
    const items = this.tx.items;
    const start = Math.max(0, items.length - this.limit);
    const shown = items.slice(start);
    return v_flex().id("tr-root").size_full().bg(t.background).text_color(t.foreground).text_size(13)
      .child(this.bar(t, status))
      .child(
        v_flex().id("tr-scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(18).py(12).gap(10)
          .child(start > 0
            ? div().id("tr-more").text_color(t.accent).text_size(12).cursor_pointer().child(`Show ${Math.min(PAGE, start)} earlier`)
              .on_click((_e, cx2) => { this.limit += PAGE; cx2.notify(); })
            : div().text_size(11).text_color(t.dim).child(this.error || (this.path ? "Start of session" : "Looking for the session…")))
          .children(shown.map((it) => this.item(it, t)))
          .child(div().h(4)))
      .child(this.foot(t, status));
  }

  bar(t, status) {
    const color = { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle }[status] || t.dim;
    const label = { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" }[status] || (status || "");
    const who = this.follow ? `${this.follow[0].toUpperCase()}${this.follow.slice(1)}${this.terminal ? ` @${this.terminal}` : ""}` : "";
    const sw = this.switcher;
    const role = ROLES[this.follow || roleOf(this.terminal)] || null;
    return h_flex().h(30).flex_none().px(12).gap(8).items_center()
      .border_b(role ? 2 : 1).border_color(role ? role.edge : t.border).bg(role ? role.fill : t.chrome)
      .child(div().w(8).h(8).rounded(4).bg(color))
      .when(!!role, (el) => el.child(div().text_size(12).font_weight(700).text_color(role.edge).child(role.name)))
      .when(!!who && !role, (el) => el.child(div().text_size(12).font_semibold().child(who)))
      .child(div().text_size(12).text_color(color).child(label))
      .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child((this.tx && this.tx.title) || ""))
      .when(!!this.tx?.model, (el) => el.child(div().text_size(11).text_color(t.dim).child(this.tx.model.replace(/^claude-/, ""))))
      .when(status === "working", (el) => el.child(this.button("tr-stop", "Stop", t, (cx) => this.keys(["esc"], cx))))
      .when(!!this.terminal, (el) => el.child(this.button("tr-term", "Terminal", t, () => {
        const tp = panes().find((p) => p.terminal === this.terminal);
        if (tp) zoomTo(tp.pane);
      })))
      .when(!!sw?.stack && !!sw?.child, (el) => el.child(this.button("tr-switch", sw.label || "Back", t,
        () => run("layout.select", { stack: sw.stack, child: sw.child }))));
  }

  button(id, label, t, onClick, strong) {
    return div().id(id).px(8).h(22).flex().items_center().rounded(5).border(1)
      .border_color(strong ? t.accent : t.border).bg(strong ? t.accent : t.surface)
      .text_color(strong ? t.accent_foreground : t.foreground).text_size(12).cursor_pointer()
      .hover((s) => s.bg(strong ? t.accent : t.hover))
      .child(label)
      .on_click((_e, cx) => onClick(cx));
  }

  md(id, text) {
    return TextView.markdown(id, text).selectable(true).raw_html(false);
  }

  item(it, t) {
    const key = `tr-${it.id}`;
    switch (it.kind) {
      case "prompt":
        return div().id(key).p(10).rounded(8).bg(t.raised).border(1).border_color(t.border).child(this.md(`${key}-md`, it.text));
      case "command":
        return div().id(key).text_size(12).text_color(t.accent).child(`/${it.text.replace(/^\//, "")}`);
      case "note":
        return div().id(key).text_size(12).text_color(t.dim).child(this.md(`${key}-md`, it.text));
      case "divider":
        return h_flex().id(key).gap(8).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().h(1).bg(t.border)).child(it.text).child(div().flex_1().h(1).bg(t.border));
      case "text":
        return div().id(key).child(this.md(`${key}-md`, it.text));
      case "thinking": {
        const open = this.open.has(it.id) && it.text;
        return v_flex().id(key).gap(4)
          .child(div().id(`${key}-h`).text_size(12).text_color(t.dim).cursor_pointer().child(open ? "▾ Thinking" : "▸ Thinking")
            .on_click((_e, cx) => this.toggle(it.id, cx)))
          .when(!!open, (el) => el.child(div().pl(14).text_color(t.muted).child(this.md(`${key}-md`, it.text))));
      }
      case "tool":
        return this.tool(it, t, key);
      default:
        return div();
    }
  }

  tool(it, t, key) {
    if (it.name === "TodoWrite") {
      return v_flex().id(key).gap(4)
        .child(h_flex().gap(6).text_size(12).child(div().text_color(t.working).child("●")).child(div().font_semibold().child("Todos")))
        .child(div().pl(14).child(this.md(`${key}-md`, todoMarkdown(it))));
    }
    const open = this.open.has(it.id);
    const dot = !it.done ? t.dim : it.error ? t.blocked : t.working;
    const summary = toolSummary(it);
    return v_flex().id(key).gap(4)
      .child(h_flex().id(`${key}-h`).gap(6).items_center().text_size(12).cursor_pointer().hover((s) => s.bg(t.hover)).rounded(4)
        .child(it.done ? div().text_color(dot).child("●") : div().text_color(dot).frames(["◐", "◓", "◑", "◒"], 160))
        .child(div().font_semibold().child(toolLabel(it)))
        .child(div().flex_1().truncate().text_color(t.muted).child(summary))
        .child(div().text_size(11).text_color(it.error ? t.blocked : t.dim).child(resultSummary(it)))
        .on_click((_e, cx) => this.toggle(it.id, cx)))
      .when(open, (el) => el.child(div().pl(14).text_size(12).child(this.md(`${key}-md`, toolDetail(it) || "*no details*"))));
  }

  foot(t, status) {
    if (status === "blocked" && this.dialog) {
      const d = this.dialog;
      return v_flex().p(10).gap(8).border_t(1).border_color(t.blocked).bg(t.chrome)
        .child(div().text_size(12).font_semibold().text_color(t.blocked).child("Claude is waiting for you"))
        .child(div().max_h(220).overflow_y_scrollbar().id("tr-dialog").text_size(12).child(this.md("tr-dialog-md", "```\n" + d.screen.replace(/```/g, "ʼʼʼ") + "\n```")))
        .child(h_flex().gap(6).flex_wrap()
          .children(d.options.map((o) => this.button(`tr-opt-${o.key}`, `${o.key}. ${o.label}`.slice(0, 60), t, (cx) => this.keys([o.key], cx), o.key === "1")))
          .child(this.button("tr-esc", "Esc", t, (cx) => this.keys(["esc"], cx)))
          .child(this.button("tr-term2", "Open terminal", t, () => {
            const tp = panes().find((p) => p.terminal === this.terminal);
            if (tp) zoomTo(tp.pane);
          })));
    }
    return v_flex().p(10).gap(6).border_t(1).border_color(t.border).bg(t.chrome)
      .when(!!this.note, (el) => el.child(div().text_size(11).text_color(t.blocked).child(this.note)))
      .child(h_flex().gap(8).items_end()
        .child(div().flex_1().child(Textarea.new(this.input).w_full().px(10).py(8).rounded(8).border(1).border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground)))
        .child(this.button("tr-send", "Send", t, (cx) => this.send(cx), true)));
  }

  async close() {
    if (this.watching) this.watching.cancel();
  }
}
