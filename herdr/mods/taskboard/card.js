// The card view: one card, read-only, in a dialog over the board (main.js, part "card", props {part: "card", id}).
// It reads `backlog task view <id> --json` and follows changes of the board's task files. Editing stays in the
// Backlog.md web view ("Edit in web view": description and AC only). herdr can't show a web page inside its window.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { checking, closeOverlay, props, watchFolder } from "herdr";
import { backlog, browserUrl, configFrom, ensureBrowser, loadConfig, reviewNote } from "./data.js";
import { cardMarkdown } from "./cardtext.js";
import { noteExists } from "./notes.js";

const SAMPLE = {
  id: "TASK-1", title: "Sample card", status: "Waiting", priority: "low", labels: ["follow-up"], assignees: ["@t1"], dependencies: ["TASK-2"],
  description: "Sample text with a [[Sample note]].", acceptanceCriteria: [{ index: 1, text: "Sample criterion", checked: true }],
};

export default class CardView {
  // host: the Taskboard copy this view draws for (colours, buttons, openReview)
  constructor(host, C) { this.host = host; this.C = C; }

  init(cx, sampleCfg) {
    const p = props() ?? {};
    this.id = p.id;
    this.overlay = p.overlay ?? null;
    this.task = null;
    this.problem = null;
    this.note = null; // path of the review note, once it is known to be there
    this.busy = false; // the web view is opening
    if (checking()) { this.host.cfg = configFrom(sampleCfg); this.task = SAMPLE; this.text = cardMarkdown(SAMPLE); this.note = "sample"; return; }
    cx.spawn(async (cx) => {
      const cfg = this.host.cfg = await loadConfig();
      if (!cfg.ok) { this.problem = cfg.why; cx.notify(); return; }
      await this.read(cx);
      const note = reviewNote(cfg, this.id);
      if (await noteExists(note)) { this.note = note; cx.notify(); }
      for (;;) {
        try { await watchFolder(`${cfg.board}/backlog/tasks`); } catch { return; }
        await this.read(cx);
      }
    });
  }

  async read(cx) {
    try {
      this.task = JSON.parse(await backlog(this.host.cfg, ["task", "view", this.id.toLowerCase(), "--json"])).task;
      this.text = cardMarkdown(this.task);
      this.problem = null;
    } catch (e) { this.problem = String(e.message ?? e).slice(0, 300); }
    cx.notify();
  }

  close() { if (this.overlay) closeOverlay(this.overlay); }

  web(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await ensureBrowser(this.host.cfg, (ms) => new Promise((done) => cx.timer.after(ms, () => done())));
        if (r.ok) cx.open_url(browserUrl(this.host.cfg, this.id)); else this.problem = r.why;
      } catch (e) { this.problem = String(e.message ?? e); }
      this.busy = false;
      cx.notify();
    });
  }

  render() {
    const { C, host, task: t } = this;
    const small = (color, text) => div().flex_none().font_family("Geist Mono").text_size(11).text_color(color).child(text);
    const facts = !t ? [] : [
      small(C.accent, t.status),
      ...(t.priority ? [small(C.muted, t.priority)] : []),
      ...(t.assignees ?? []).map((a) => small(C.soft, a)),
      ...(t.labels ?? []).map((l) => div().flex_none().px(5).rounded(3).bg(C.raised).font_family("Geist").text_size(10).text_color(C.soft).child(l)),
      ...((t.dependencies ?? []).length ? [small(C.muted, `depends on ${t.dependencies.join(", ")}`)] : []),
    ];
    return v_flex().id("tb-card").size_full().min_h(0).bg(C.bg)
      .child(v_flex().flex_none().px(20).pt(14).pb(10).gap(8).border_b(1).border_color(C.line)
        .child(h_flex().gap(8).items_center()
          .child(small(C.dim, this.id ?? "TASK-1"))
          .child(div().flex_1())
          .when(!!this.note, (el) => el.child(host.btn("card-review", "Open review", "go", (cx) => { host.openReview(cx, this.id); this.close(); })))
          .child(host.btn("card-web", this.busy ? "Opening…" : "Edit in web view", "plain", (cx) => this.web(cx), this.busy))
          .child(host.btn("card-close", "Close", "plain", () => this.close())))
        .child(div().font_family("Geist").text_size(17).text_color(C.text).child(t?.title ?? "…"))
        .child(h_flex().flex_wrap().gap(8).items_center().children(facts))
        .when(!!this.problem, (el) => el.child(small(C.red, this.problem))))
      .child(div().id("tb-card-body").flex_1().min_h(0).overflow_y_scrollbar().px(20).py(14)
        .font_family("Geist").text_size(13).text_color(C.text)
        .when(!!t, (el) => el.child(TextView.markdown("tb-card-text", this.text).selectable(true).raw_html(false))));
  }
}
