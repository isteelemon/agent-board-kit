// The board layout's top bar: space picker, tabs coloured by the agent's board role, window buttons. The bar drags the
// window (layouts/board.json: window_drag). Made after Herdr's own `terminals-bar`, which has no tab colours, and uses
// that mod's icons; to go back, put "terminals-bar" into the layout's block `board-bar`. Colours: roles.js.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, terminals, run, theme, home, openOverlay, checking, window as win } from "herdr";
import { ROLE_COLOR, rolesByTerminal, tabRole } from "./roles.js";

const C = { tray: "#1d1f22", chip: "#252628", edge: "#383b40", shown: "#34373c", shownLine: "#4a4d53", hover: "#ffffff07", text: "#e8e9eb", soft: "#c4c6ca", dim: "#8b8f95" };
const CLEAR = "#00000000";
const icon = (name, size) => svg(`mods/terminals-bar/${name}.svg`).size(size);

// for `herdr-app check`: one tab per role, one without
const SAMPLE = {
  space: { id: "s", name: "sample", tabs: ["manager", "reviewer", "yes", ""].map((r, i) => ({ id: `t${i}`, name: `t${i} · ${r || "notes"}`, active: i === 1 })) },
  panes: [0, 1, 2, 3].map((i) => ({ tab: `t${i}`, terminal: `t${i}`, cwd: "C:/work", status: "working", program: {} })),
  terminals: ["manager", "reviewer", "yes", ""].map((r, i) => ({ address: `t${i}`, labels: { pickup: r } })),
};

const shortFolder = (cwd) => {
  const h = home();
  return !cwd ? "" : cwd === h ? "~" : cwd.startsWith(`${h}/`) ? `~${cwd.slice(h.length)}` : cwd;
};

// a press on a control is the control's, it must not drag the window or open its system menu
const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => cx.stop_propagation());

// the program's icon, with a dot for a status other than idle
function programTile(pane) {
  const g = pane?.program;
  const dot = pane?.status && pane.status !== "idle" ? theme()[pane.status] : null;
  return div().relative().flex_none().size(26).rounded(7).border_1().border_color("#ffffff14").bg(g?.tile ?? C.chip)
    .flex().items_center().justify_center()
    .when(!!g?.icon, (el) => el.child(g.tint ? svg(g.icon).size(15).text_color(g.color ?? C.text) : image(g.icon).w(15).h(15)))
    .when(!!dot, (el) => el.child(div().absolute().top(-4).right(-4).size(11).rounded_full().border_2().border_color(C.tray).bg(dot)));
}

const barButton = (id, name, go) => own(div()).id(id).flex_none().p(7).rounded(8).text_color(C.dim).cursor_pointer()
  .hover((s) => s.bg(C.chip).text_color(C.text)).on_click(go).child(icon(name, 17));
const windowButton = (id, name, command) => own(div()).id(id).flex_none().size(24).rounded_full().flex().items_center().justify_center()
  .bg(C.chip).text_color(C.dim).cursor_pointer().hover((s) => s.bg(C.edge).text_color(C.text)).on_click(() => run(command)).child(icon(name, 14));

export default class BoardTabs extends View {
  render() {
    const sample = checking();
    const space = sample ? SAMPLE.space : spaces().find((s) => s.active);
    if (!space) return div();
    const all = sample ? SAMPLE.panes : panes();
    const roles = rolesByTerminal(sample ? SAMPLE.terminals : terminals());
    const w = win() ?? {};
    return h_flex().size_full().gap(8).items_center()
      .when(w.platform === "macos" && w.titlebar === "none" && !w.fullscreen, (el) => el.pl(72)) // room for macOS's window buttons
      .child(own(h_flex()).id("bt-space").flex_none().h(30).pl(10).pr(12).gap(8).items_center().rounded_full().bg(C.chip)
        .cursor_pointer().text_size(13).text_color(C.dim).hover((s) => s.text_color(C.text))
        .on_click(() => openOverlay({ mod: "picker", kind: "popup", at: "top", offset: 40, width: 640, height: 0.8 }))
        .child(icon("stack", 15))
        .child(div().max_w(160).truncate().text_color(C.text).child(space.name)))
      .child(h_flex().flex_shrink(1).min_w(0).h(36).p(3).gap(3).rounded(16).bg(C.tray)
        .children(space.tabs.map((t) => this.tab(t, space, all, ROLE_COLOR[tabRole(t.id, all, roles)]))))
      .child(div().flex_1())
      .child(barButton("bt-keys", "command", () => run("app.palette")))
      .child(barButton("bt-new", "plus", () => run("tab.new", { space: space.id })))
      .when(!!w.buttons, (el) => el.child(h_flex().flex_none().pl(6).pr(4).gap(8)
        .child(windowButton("bt-min", "win-min", "window.minimize"))
        .child(windowButton("bt-max", w.maximized ? "win-restore" : "win-max", "window.maximize"))
        .child(windowButton("bt-close", "win-close", "window.close"))));
  }

  // color: ROLE_COLOR of the tab's role; undefined = no role, drawn grey as in Herdr's bar
  tab(t, space, all, color) {
    const mine = all.filter((p) => p.tab === t.id);
    const pane = mine.find((p) => p.focused) ?? mine.find((p) => p.program?.agent) ?? mine[0]; // the one the tab shows
    const where = shortFolder(pane?.cwd);
    const [bg, line] = t.active ? [color?.shownBg ?? C.shown, color?.shownLine ?? C.shownLine] : [color?.bg ?? CLEAR, color?.line ?? CLEAR];
    return own(h_flex()).id(`bt-${t.id}`).flex_shrink(1).w(260).min_w(0).h_full().pl(5).pr(12).gap(9).items_center().rounded(13)
      .border_1().border_color(line).bg(bg).cursor_pointer().text_size(13)
      .when(!t.active, (el) => el.hover((s) => (color ? s.border_color(color.text) : s.bg(C.hover))))
      .on_click(() => run("tab.select", { id: t.id }))
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: t.id, space: space.id } } }))
      .child(programTile(pane))
      .child(h_flex().min_w(0).gap(6).truncate()
        .child(div().flex_none().text_color(color?.text ?? (t.active ? C.text : C.soft)).child(t.name))
        .when(!!where, (el) => el.child(div().truncate().text_color(C.dim).child(where))));
  }
}
