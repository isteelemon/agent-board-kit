// The usage clock pane: the 5-hour session limit as a dial, and the next shift as a neon sign beside it.
// Its own pane next to the work area (like the manager's panes), not part of the office floor.
// - The dial fills with the 5h used % (green < 50, yellow < 80, red >= 80); the sign shows the local time the
//   5h window resets ("NEXT SHIFT") and the weekly used %.
// - Data: <board_dir>/usage/usage.json (docs/CONTRACT.md section 14), board_dir from this mod's local.json.
//   No local.json, usage_clock false or no file: the pane says so and draws nothing.
// - Without fresh data (no board agent running) everything greys out and the label reads "as of HH:MM".

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, readTextFile, appHome } from "herdr";
import { parseUsage, usageView, GREY } from "./usage.js";

const DOTS = 20;
const DIAL = 112; // dial diameter
const DOT = 4; // dot radius
const SIGN_W = 124, SIGN_H = 84;

const line = (text, color, size, bold = false) =>
  div().text_size(size).text_color(color).font_weight(bold ? 700 : 400).child(text);

export default class UsageClock extends View {
  init(arg, cx) {
    this.usage = null; // usage.json (usage.js)
    cx.spawn(async (cx2) => { await this.readUsage(); cx2.notify(); });
    cx.timer.every(15000, (cx2) => cx2.spawn(async (cx3) => { await this.readUsage(); cx3.notify(); }));
    cx.timer.every(5000, (cx2) => cx2.notify()); // ages and colours stay live between reads
  }

  // A failed or half-written read keeps the last value (usage.js greys it once it is old).
  async readUsage() {
    let board = "";
    try {
      const cfg = JSON.parse(await readTextFile(`${appHome().replace(/\\/g, "/")}/mods/usage-clock/local.json`));
      if (cfg.usage_clock !== false && typeof cfg.board_dir === "string") board = cfg.board_dir.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    } catch { /* not configured */ }
    if (!board) { this.usage = null; return; }
    try { this.usage = parseUsage(await readTextFile(`${board}/usage/usage.json`)) ?? this.usage; } catch { /* no file yet */ }
  }

  render() {
    const t = theme();
    const v = usageView(this.usage, Date.now());
    if (!v.has) {
      return v_flex().id("uc-root").size_full().bg(t.background).items_center().justify_center().p(12)
        .text_size(12).text_color(t.muted).child("No usage data: board agents write it while they run.");
    }
    const lit = v.pct === null ? 0 : Math.round((v.pct / 100) * DOTS);
    const R = DIAL / 2 - 8;
    const dots = Array.from({ length: DOTS }, (_, i) => {
      const a = (i / DOTS) * 2 * Math.PI - Math.PI / 2; // starts at twelve o'clock, runs clockwise
      return div().absolute().left(DIAL / 2 + R * Math.cos(a) - DOT).top(DIAL / 2 + R * Math.sin(a) - DOT)
        .w(DOT * 2).h(DOT * 2).rounded(DOT).bg(i < lit ? v.color : "#2c3644");
    });
    const dial = div().w(DIAL).h(DIAL).rounded(DIAL / 2).bg("#141a22").border(1).border_color("#3a4656")
      .tooltip(v.stale ? `5-hour limit, as of ${v.asOf}` : "5-hour session limit used")
      .children(dots)
      .child(div().absolute().left(0).top(DIAL / 2 - 11).w(DIAL).h(22).flex().justify_center()
        .text_size(18).font_weight(700).text_color(v.color)
        .child(v.pct === null ? "–" : `${Math.round(v.pct)}%`));

    const tube = v.stale ? GREY : "#ff4fd8", glow = v.stale ? "#3a4656" : "#7a1f63", time = v.stale ? GREY : "#5ff7ff";
    const sign = v_flex().w(SIGN_W).h(SIGN_H).px(8).py(4).justify_center().gap(4).rounded(7).bg("#0b0b12")
      .border(2).border_color(tube)
      .child(line(v.stale ? `as of ${v.asOf}` : "NEXT SHIFT", tube, 12))
      .child(line(v.shift, time, 26, true))
      .child(line(v.week === null ? "Week –" : `Week ${v.week}%`, v.stale ? GREY : "#ffe14f", 12));
    const ring = v_flex().p(4).rounded(11).border(1).border_color(glow).child(sign);

    return v_flex().id("uc-root").size_full().bg(t.background).items_center().justify_center()
      .child(h_flex().gap(12).items_center().child(dial).child(ring));
  }
}
