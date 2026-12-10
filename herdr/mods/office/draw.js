// First: scales this mod's builders (see scale.js).
import { K, MIN_K, setScale } from "./scale.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { run, shared, props, window as osWindow } from "herdr";
import { archiveList, archivedIds, daysLeft, ARCHIVE_DAYS } from "./archive.js";
import { agents, spaces, panes } from "./source.js";
import { C, statusOf, officeStatus, themeLabel, themeIds, themeSpec, art, hasArt, rugFill, roomColor, arrangement, arcDepthNow, roleArt, propsOn, isFlat, aftOn, servesNow, labelFor } from "./theme.js";
import { truncate, formatDuration, safeId, dirBase, fnv } from "./text.js";
import { dirtWords, dirtBadge } from "./dirt.js";
import { headWords, headBadge, pressure, HEAD_TINT } from "./head.js";
import { layoutFloor, wallDrop, COUCH_BOTTOM } from "./place.js";
import { screenRow, FRAME_MS, SCREEN_W, starRow, STAR_ROWS, STAR_MS } from "./screens.js";
import { chatLine, pickScript, oneConversation } from "./chatter.js";
import { activityOf, activityProp, deskProps, deskProp } from "./props.js";
import { castByIndex, castIndex, CAST } from "./identity.js";
import { HIRE, TALK, TALK_WORDS, MAX_LIMIT, inForce } from "./permissions.js";
import { withShells, personName } from "./people.js";
import { floorToggleSpec } from "./collapse.js";
import { exitPlan } from "./exit.js";
import { usageView, GREY } from "./usage.js";

const castBody = (id) => CAST.find((c) => c.id === id)?.body || "#c8cdd8";

function stop(el) {
  return el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

function iconOf(program, size) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).text_color(C.soft) : image(program.icon).size(size);
}

// The look and the desks list, at the right of the header.
function themeButton(view) {
  return stop(h_flex().id("theme-switch").px(8).h(24).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(C.hover))
    .tooltip("Change the look")
    .on_click((_e, cx) => view.openThemes(cx))
    .child(div().text_size(11).text_color(C.soft).child(`◐ ${themeLabel(view.themeId())} ▾`)));
}

function desksButton(view) {
  return stop(h_flex().id("desks-switch").px(8).h(24).gap(4).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(C.hover))
    .on_click(() => view.openDesks())
    .child(div().text_size(11).text_color(C.soft).child(`${withShells(agents(), panes(), spaces()).length} desks ▾`)));
}

export function drawHeader(view) {
  const os = osWindow();
  const mac = os?.platform === "macos" && !os?.fullscreen;
  return h_flex().id("office-header").size_full().items_center().px(12).gap(10).bg(C.header).text_color(C.ink)
    .when(mac, (el) => el.pl(78))
    .child(div().text_size(13).font_weight(800).child("HERDR OFFICE"))
    .child(spaceButton(view))
    .child(div().flex_1())
    .child(themeButton(view))
    .child(desksButton(view))
    .when(!!os?.buttons, (el) => el.child(windowButtons(os)));
}

// One button, the shown space, opening a list of every space.
function spaceButton(view) {
  const active = spaces().find((s) => s.active);
  return stop(h_flex().id("space-switch").px(10).h(24).gap(6).items_center().rounded(12).bg(C.chip)
    .cursor_pointer().hover((s) => s.bg(C.hover))
    .on_click(() => view.openSpaces())
    .child(div().text_size(11).font_weight(600).text_color(C.ink).child(truncate(active?.name || "space", 20)))
    .child(div().text_size(10).text_color(C.dim).child(((n) => `${n > 1 ? n + " " : ""}▾`)(spaces().filter((s) => !archivedIds(shared("office.archive")).has(s.id)).length))));
}

export function drawSpaces(view) {
  const archive = archiveList(shared("office.archive"));
  const hidden = archivedIds(archive);
  // Numbered from every space: Herdr's ⌃1-⌃9 count archived ones too.
  const rows = spaces().map((space, i) => [space, i]).filter(([space]) => !hidden.has(space.id)).map(([space, i]) => {
    const st = space.status ? statusOf(space.status) : null;
    return stop(h_flex().id(`pick-space-${safeId(space.id)}`).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .bg(space.active ? C.chip : "#00000000")
      .hover((s) => s.bg(C.pick))
      .on_click(() => view.pickSpace(space.id))
      .child(div().size(7).rounded(4).bg(st ? st.fg : C.faint))
      .child(div().flex_1().text_size(12).font_weight(space.active ? 700 : 500).text_color(C.ink).child(truncate(space.name || "space", 22)))
      .child(stop(div().id(`rename-space-${safeId(space.id)}`).w(20).h(20).flex().items_center().justify_center().rounded(4)
        .text_size(11).text_color(C.dim).cursor_pointer().hover((s) => s.bg(C.hover).text_color(C.ink))
        .on_click((_e, cx) => { cx.stop_propagation(); view.renameSpace(space.id); })
        .child("✎")))
      .child(smallKey(`archive-space-${safeId(space.id)}`, "archive", C.dim, () => view.archiveSpace(space.id)))
      .child(div().w(18).text_size(10).text_color(C.dim).child(i < 8 ? `⌃${i + 1}` : "")));
  });
  const add = stop(h_flex().id("new-space").h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(C.pick))
    .on_click(() => view.newSpace())
    .child(div().w(7).text_size(12).text_color(C.good).child("+"))
    .child(div().flex_1().text_size(12).font_weight(600).text_color(C.good).child("New space"))
    .child(div().text_size(10).text_color(C.dim).child(props()?.folder ? dirBase(props().folder) || "" : "")));
  const now = Date.now();
  const live = new Map(spaces().map((sp) => [sp.id, sp]));
  const kept = archive.filter((e) => live.has(e.id));
  const archivedRows = kept.map((entry) => h_flex().id(`archived-${safeId(entry.id)}`).h(28).px(10).gap(6).items_center().rounded(6)
    .child(div().flex_1().text_size(12).text_color(C.soft).child(truncate(live.get(entry.id).name || entry.name || "space", 16)))
    .child(div().text_size(10).text_color(C.dim).child(`${daysLeft(entry, now)}d left`))
    .child(smallKey(`restore-space-${safeId(entry.id)}`, "restore", C.good, () => view.restoreSpace(entry.id)))
    .child(smallKey(`delete-space-${safeId(entry.id)}`, "delete", C.bad, () => view.deleteSpace(entry.id))));
  return v_flex().id("office-spaces").w_full().p(6).gap(2).rounded(10).bg(C.card).border(1).border_color(C.line)
    .children(rows)
    .child(div().h(1).mx(4).my(2).bg(C.line))
    .child(add)
    .when(archivedRows.length > 0, (el) => el
      .child(div().h(1).mx(4).my(2).bg(C.line))
      .child(div().px(10).pt(2).text_size(10).font_weight(700).text_color(C.dim).child(`ARCHIVED · deleted after ${ARCHIVE_DAYS} days`))
      .children(archivedRows));
}

// A small text button inside a picker row; the row's own click is stopped.
function smallKey(id, label, color, action) {
  return stop(div().id(id).px(5).h(18).flex().items_center().rounded(4).text_size(10).text_color(color).cursor_pointer()
    .hover((s) => s.bg(C.hover))
    .on_click((_e, cx) => { cx.stop_propagation(); action(); })
    .child(label));
}

export function drawThemes(view) {
  const current = view.themeId();
  const base = themeSpec("dark");
  const rows = themeIds().map((id) => {
    const spec = themeSpec(id);
    const c = { ...(base?.c || {}), ...(spec?.c || {}) };
    const s = { ...(spec?.s || {}) };
    const chip = (color) => div().w(10).h(14).rounded(2).bg(color).border(1).border_color("#00000033");
    const colors = spec?.swatch?.length ? spec.swatch : [c.floor || C.floor, c.desk || C.desk, c.ink || C.ink, s.blocked || "#ffc14d"];
    const swatch = id === "auto"
      ? div().w(46).h(14).text_size(11).text_color(C.soft).child("◐")
      : h_flex().gap(2).flex_none().w(46).children(colors.map(chip));
    return stop(h_flex().id(`pick-theme-${safeId(id)}`).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .bg(id === current ? C.chip : "#00000000")
      .hover((s2) => s2.bg(C.pick))
      .on_click(() => view.pickTheme(id))
      .child(swatch)
      .child(div().flex_1().text_size(12).font_weight(id === current ? 700 : 500).text_color(C.ink).child(themeLabel(id)))
      .child(div().text_size(11).text_color(C.good).child(id === current ? "✓" : "")));
  });
  return v_flex().id("office-themes").w_full().p(6).gap(2).rounded(10).bg(C.card).border(1).border_color(C.line).children(rows)
    .child(div().h(1).mx(4).my(2).bg(C.line))
    .child(div().px(10).py(4).text_size(10).text_color(C.dim).child("Add your own in office-themes/"));
}

export function drawDesks(view) {
  const all = withShells(agents(), panes(), spaces());
  // The same names as on the floor: a renamed pane's name, else the cast name
  // the office gave them (the floor shares its casts as office.cast).
  const casts = shared("office.cast") || {};
  const paneOf = new Map(panes().filter((p) => p && p.terminal).map((p) => [p.terminal, p]));
  const rows = [];
  for (const space of spaces()) {
    const mine = all.filter((a) => a.space === space.id);
    if (!mine.length) continue;
    rows.push(div().id(`desks-head-${safeId(space.id)}`).px(10).pt(6).h(22).text_size(10).font_weight(700).text_color(C.dim).child(truncate(space.name || "space", 26)));
    for (const a of mine) {
      const st = statusOf(a.status);
      const name = personName(a, paneOf.get(a.address), castByIndex(casts[a.address]));
      rows.push(stop(h_flex().id(`pick-desk-${safeId(a.address)}`).h(28).px(10).gap(8).items_center().rounded(6).cursor_pointer()
        .bg(a.focused ? C.chip : "#00000000")
        .hover((s) => s.bg(C.pick))
        .on_click(() => view.pickDesk(a.address))
        .child(div().size(7).rounded(4).bg(st.fg))
        .child(div().flex_1().text_size(12).font_weight(a.focused ? 700 : 500).text_color(C.ink).child(truncate(name, 20)))
        .child(div().text_size(10).text_color(C.dim).child(truncate(a.tab_name || (a.status === "shell" ? "shell" : ""), 16)))));
    }
  }
  if (!rows.length) rows.push(div().p(10).text_size(12).text_color(C.dim).child("No desks"));
  return v_flex().id("office-desks").w_full().p(6).gap(2).rounded(10).bg(C.card).border(1).border_color(C.line).children(rows);
}

function spaceChips() {
  const hidden = archivedIds(shared("office.archive"));
  const list = spaces().filter((s) => !hidden.has(s.id));
  const shown = list.slice(0, 4);
  const chips = shown.map((space) => stop(div().id(`space-${safeId(space.id)}`).px(8).h(22).flex().items_center().rounded(11)
    .bg(space.active ? C.hover : C.chip)
    .text_size(11).font_weight(600).text_color(space.active ? C.ink : C.soft)
    .cursor_pointer()
    .on_click(() => run("space.select", { id: space.id }))
    .child(truncate(space.name || "space", 16))));
  if (list.length > shown.length) chips.push(div().text_size(11).text_color(C.dim).child(`+${list.length - shown.length}`));
  return chips;
}

function windowButtons(os) {
  const btn = (id, label, command) => stop(div().id(id).w(22).h(22).flex().items_center().justify_center()
    .rounded(4).text_size(12).text_color(C.soft).cursor_pointer()
    .hover((s) => s.bg(C.hover))
    .on_click(() => run(command))
    .child(label));
  return h_flex().gap(2).children([
    btn("win-min", "–", "window.minimize"),
    btn("win-max", os?.maximized ? "❐" : "□", "window.maximize"),
    btn("win-close", "×", "window.close"),
  ]);
}

export function drawRail(view) {
  const active = spaces().find((s) => s.active);
  const tab = active?.tabs?.find((t) => t.active);
  return h_flex().id("office-rail").size_full().items_center().px(10).gap(8).bg(C.header)
    .child(div().text_size(12).text_color(C.soft).child(`${truncate(active?.name || "space", 18)}  /  ${truncate(tab?.name || "tab", 18)}`))
    .child(Input.new(view.filterInput).id("office-filter").w(280).h(24).px(8).rounded(6).border(1).border_color(C.line).bg(C.input).text_size(12).text_color(C.ink))
    .child(stop(div().id("hire-btn").px(10).h(24).flex().items_center().rounded(6).bg("#2f6d4f").text_size(12).font_weight(700).text_color("#e9fff3").cursor_pointer()
      .on_click(() => view.openHire(active?.id || null))
      .child("+ Hire")))
    .child(stop(div().id("standup-btn").px(10).h(24).flex().items_center().rounded(6).bg(C.chip).text_size(12).font_weight(600).text_color(C.ink).cursor_pointer()
      .on_click(() => view.openStandup())
      .child("Standup")))
    .child(div().flex_1())
    .child(floorToggle(view));
}

// Far right of the Hire / Standup bar. A chevron, not a word: up collapses
// the floor, down brings it back. The hover tooltip and the screen-reader
// label say which.
function floorToggle(view) {
  const collapsed = typeof view.floorIsCollapsed === "function" && view.floorIsCollapsed();
  const spec = floorToggleSpec(collapsed);
  const color = collapsed ? "#e0a15a" : C.ink;
  return stop(div().id("floor-toggle").size(24).flex().items_center().justify_center().rounded(6).cursor_pointer()
    .role("button")
    .accessibility_label(spec.label)
    .tooltip(spec.label)
    .bg(collapsed ? "#3a2c18" : C.chip)
    .hover((s) => s.bg(collapsed ? "#4a3820" : C.hover))
    .on_click(() => view.toggleFloor())
    .child(svg(spec.icon).size(14).text_color(color)));
}

export function drawPane(view) {
  const pane = panes().find((p) => p.pane === view.paneId);
  if (!pane) return div().id("office-pane-empty");
  const meta = (shared("office.meta") || {})[pane.terminal] || {};
  const st = pane.status ? statusOf(pane.status === "working" || pane.status === "blocked" || pane.status === "done" || pane.status === "idle" ? pane.status : "unsure") : null;
  const name = pane.name || pane.program?.name || "Terminal";
  return h_flex().id(`office-pane-${safeId(pane.pane)}`).size_full().px(10).gap(8).items_center().bg("#141a22")
    .on_hover((on, cx) => { view.hovered = on; cx.notify(); })
    .on_click(() => run("pane.focus", { pane: pane.pane }))
    .when(!!pane.program, (el) => el.child(iconOf(pane.program, 14)))
    .child(div().font_weight(700).text_size(12).text_color(C.ink).child(truncate(name, 22)))
    .child(div().flex_1())
    .when(!!meta.branch, (el) => el.child(div().text_size(11).text_color(C.soft).child(truncate(meta.branch, 24))))
    .when(!!meta.dir, (el) => el.child(div().text_size(11).text_color(C.dim).child(meta.dir)))
    .when(meta.files > 0, (el) => el.child(div().text_size(11).font_weight(700).text_color(meta.conflicts > 0 ? "#ef6b43" : C.soft).child(dirtBadge(meta.files))))
    .when(meta.used != null, (el) => el.child(div().text_size(11).font_weight(700).text_color(HEAD_TINT[pressure(meta.used)] || C.dim).child(headBadge(meta.used))))
    .when(!!st, (el) => el.child(div().px(6).h(18).flex().items_center().rounded(5).text_size(10).font_weight(700).text_color(st.fg).child(st.label)))
    .when(view.hovered, (el) => el
      .child(paneButton(`split-${safeId(pane.pane)}`, "split", () => run("pane.split", { pane: pane.pane, direction: "right" })))
      .child(paneButton(`zoom-${safeId(pane.pane)}`, pane.zoomed ? "unzoom" : "zoom", () => run("pane.zoom", { pane: pane.pane })))
      .child(paneButton(`close-${safeId(pane.pane)}`, "close", () => run("pane.close", { pane: pane.pane }))));
}

function paneButton(id, label, action) {
  return stop(div().id(id).px(6).h(18).flex().items_center().rounded(4).text_size(10).text_color(C.soft).cursor_pointer()
    .hover((s) => s.bg(C.hover))
    .on_click((_e, cx) => { cx.stop_propagation(); action(); })
    .child(label));
}

// What they are asking, over their head. Same text the TUI's speech bubble
// shows (bubbleText): the question with the "(y/n)" taken off.
function bubble(person) {
  return div().absolute().top(-30).left(-22).w(152).px(8).py(4).rounded(8).bg(C.bubble).border(1).border_color(C.bubbleEdge)
    .text_size(10).font_weight(700).text_color(C.bubbleInk)
    .child(truncate(person.bubble || "needs your OK", 30));
}

// Local addition: the board task they work on, as a quieter bubble in
// the same place ("TASK-n · keywords", "Review TASK-n · …", "Agent_Comms").
// The taskboard strip publishes it in shared key taskboard.doing; only the
// task, never thinking or tool activity. The blocked bubble above wins.
const doingOf = (person) => { const d = shared("taskboard.doing"); return d && typeof d[person.address] === "string" ? d[person.address] : null; };

function taskBubble(text) {
  return div().absolute().top(-20).left(-14).w(136).px(7).py(3).rounded(7).bg(C.card).border(1).border_color(C.line)
    .text_size(9).text_color(C.soft).whitespace_nowrap().overflow_hidden()
    .child(truncate(text, 30));
}

// The raised arm, drawn apart from the body so it can wave. Measured off the
// hand SVGs (viewBox 80x96 drawn at 68x80): the arm is x 58..70, the hand is a
// circle at (64, 22). The body art is the same pose with that arm taken out.
// A small nameplate: the name in a pill, its border in the status color, so
// the status is still there at a glance without a separate label.
const FOCUS = "#e0a15a";

// A small mark after the name for what the agent may do: + hire, ⇄ talk,
// and ? when its labels give it more than the card set.
function permMarks(view, address) {
  if (!view || typeof view.permsOf !== "function") return "";
  const p = view.permsOf(address);
  const outside = typeof view.permsOutside === "function" && view.permsOutside(address).length > 0;
  return `${p.hire !== "off" ? " +" : ""}${p.talk !== "off" ? " ⇄" : ""}${outside ? " ?" : ""}`;
}

function nameTag(person, selected, view) {
  const st = statusOf(person.status);
  return div().px(8).h(18).flex().items_center().rounded(9).bg(person.focused ? "#3a2c18" : selected ? C.chip : "#141a24")
    .border(person.focused ? 2 : 1).border_color(person.focused ? FOCUS : st.fg)
    .text_size(11).font_weight(700).text_color(selected ? C.ink : C.soft)
    .child(truncate(person.name, 16) + permMarks(view, person.address));
}

function wavingArm(person, id) {
  const color = castBody(person.cast);
  return div().id(`arm-${id}`).absolute().left(46).w(16).h(30)
    .loop("top", { from: 14, to: 4, period: 360 })
    .child(div().absolute().left(3).top(6).w(10).h(20).rounded(5).bg(color))
    .child(div().id(`palm-${id}`).absolute().top(0).size(14).rounded(7).bg(color)
      .loop("left", { from: -3, to: 6, period: 240 }));
}

function personToken(person, spot, model, view) {
  const id = safeId(person.address);
  const st = statusOf(person.status);
  const blocked = person.status === "blocked";
  const doing = blocked ? null : doingOf(person); // the blocked bubble wins
  const seated = spot.where === "desk";
  // At the desk the hands are on the keyboard (deskArt), so the body is drawn
  // without its resting arms; otherwise there would be four hands.
  const lounging = spot.where === "lounge";
  // On an errand they hold what they went for (a book from the shelf, a
  // coffee from the machine); otherwise their usual lounge activity. The coffee
  // is whatever the theme's machine serves (noodles in the Noodle Bar, cocoa at
  // the North Pole).
  const fetched = !lounging ? null : spot.errand ? spot.errand.carry || null : activityOf(person.address);
  const activity = fetched === "coffee" ? servesNow() : fetched;
  const walking = !!spot.walk && spot.walk.moving;
  const pose = blocked ? "wave"
    : seated && person.status === "working" ? "type"
      : lounging ? (activity === "nap" ? "doze" : "sit")
        : spot.pose;
  // Seated and lounging people are drawn smaller: the desk needs room for the
  // monitor, the couch for a neighbour.
  const scale = seated || spot.where === "lounge" ? 0.8 : 1;
  const body = div().id(`bob-${id}`).relative().w(Math.round(72 * scale)).h(Math.round(80 * scale))
    .loop("top", blocked
      ? { from: 0, to: -10, period: 620 }
      : walking
        ? { from: 0, to: -4, period: 440 }
        : person.status === "working"
        ? { from: 0, to: 2, period: 520 }
        : { from: 0, to: 3, period: 2800 })
    .when(blocked, (el) => el.child(wavingArm(person, id)))
    .child(image(art(`${person.cast}-${pose}`)).absolute().left(Math.round(2 * scale)).top(0).w(Math.round(68 * scale)).h(Math.round(80 * scale)))
    // Held in front of the body, so drawn after it.
    .when(!!activity && activity !== "nap", (el) => el.child(activityProp(activity, id)));
  // A walk: as long as the distance needs at a stroll, after a small delay
  // of their own (see walkFor), the same for both axes so the path is straight.
  const pace = { duration: spot.walk ? spot.walk.dur : 900, delay: spot.walk ? spot.walk.delay : 0, easing: "ease-in-out" };
  const card = v_flex().id(spot.bottom != null ? `whoin-${id}` : `who-${id}`)
    .w(108).items_center().cursor_pointer()
    // Seated people are part of their desk: pressing them drags it too.
    .when(seated, (el) => el
      .on_mouse_down("left", (e, _cx) => view.pressDesk(person.address, person.space, e))
      .on_mouse_up("left", (_e, cx) => view.dropDesk(cx)))
    .on_click((e, cx) => { cx.stop_propagation(); if (view.consumeDragClick()) return; view.focusAgent(person.address, cx, (e && e.click_count >= 2) === true); })
    .when(blocked, (el) => el.child(bubble(person)))
    .when(!!doing, (el) => el.child(taskBubble(doing)))
    .child(body)
    // Just the name off the desk: the tab name is already under their desk
    // (deskArt), and seated people have both there instead.
    .when(!seated, (el) => el
      .child(nameTag(person, model.selected?.address === person.address, view)));
  // Lounge spots are measured up from the floor's bottom. "bottom" cannot be
  // animated, so the token sits on the bottom edge and is lifted by a
  // relative top offset, which can.
  if (spot.bottom != null) {
    return div().id(`who-${id}`).absolute().left(spot.x).bottom(0).w(108)
      .transition("left", pace)
      .child(card.relative().top(-spot.bottom).transition("top", pace));
  }
  return card.absolute().left(spot.x).top(spot.y).transition("left", pace).transition("top", pace);
}

// Still on their way somewhere (so a desk does not show their hands yet).
function walkingNow(view, address) {
  const w = view.walks && view.walks.get(address);
  return !!w && Date.now() < w.at + w.delay + w.dur;
}

// How a person's latest move should be drawn: remembered per person so a
// walk keeps its pace across redraws. Slow (WALK_SPEED units a second), each
// person setting off after their own short delay so a crowd does not move as
// one. Desk-to-desk moves (a drag) stay quick.
const WALK_SPEED = 55;
function walkFor(view, address, spot, now) {
  if (!view.walks) view.walks = new Map();
  const frame = spot.bottom != null ? "b" : "t";
  const v = frame === "b" ? spot.bottom : spot.y;
  const key = `${frame}|${Math.round(spot.x)}|${Math.round(v)}`;
  const prev = view.walks.get(address);
  if (!prev) {
    const w = { key, x: spot.x, v, frame, where: spot.where, dur: 900, delay: 0, at: now - 10000 };
    view.walks.set(address, w);
    return w;
  }
  if (prev.key !== key) {
    const dv = prev.frame === frame ? v - prev.v : 160;
    const dist = Math.hypot(spot.x - prev.x, dv);
    // Only walks within the lounge are a slow stroll. Moves on the office
    // floor (back to a desk after an approval, up to the front) stay brisk,
    // and a desk drag is quicker still.
    const stroll = prev.where === "lounge" && spot.where === "lounge";
    const drag = prev.where === "desk" && spot.where === "desk";
    const w = {
      key, x: spot.x, v, frame, where: spot.where, at: now,
      dur: drag ? 260 : stroll ? Math.round(Math.min(8000, Math.max(1100, (dist / WALK_SPEED) * 1000))) : 900,
      delay: stroll ? fnv(`${address}|${key}`) % 1500 : 0,
    };
    view.walks.set(address, w);
    return w;
  }
  return prev;
}

// Two rows of twelve cells, the TUI's monitor. A working desk whose job is
// known shows it on the top row with the chugging bar underneath; otherwise the
// status screen from screens.js, cycled natively with .frames().
const CHUG = "▁▂▃▄▅▆▇▆▅▄▃▂";
const chugFrames = () => [0, 1, 2, 3].map((f) => {
  const shift = (f * 3) % CHUG.length;
  return CHUG.slice(shift) + CHUG.slice(0, shift);
});
const centered = (text) => {
  const t = String(text || "").slice(0, SCREEN_W);
  const left = Math.floor((SCREEN_W - t.length) / 2);
  return " ".repeat(left) + t + " ".repeat(SCREEN_W - t.length - left);
};

function monitorText(person, id) {
  const st = statusOf(person.status);
  const mono = (el) => el.font_family("Geist Mono").text_size(8).whitespace_nowrap();
  if (person.status === "shell") {
    return v_flex().items_start()
      .child(mono(div()).text_color(st.fg).child("$"))
      .child(mono(div().id(`cur-${id}`)).text_color(st.fg).frames(["▌", " "], 520));
  }
  if (person.status === "idle" || person.status === "done") {
    const rows = [];
    for (let r = 0; r < STAR_ROWS; r += 1) {
      rows.push(mono(div().id(`star${r}-${id}`)).text_size(6).text_color("#dfe8ff").frames(starRow(r), STAR_MS));
    }
    return v_flex().children(rows);
  }
  if (person.status === "working" && person.command) {
    return v_flex()
      .child(mono(div()).font_weight(700).text_color(C.ink).child(centered(person.command)))
      .child(mono(div().id(`chug-${id}`)).text_color(st.fg).frames(chugFrames(), FRAME_MS));
  }
  return v_flex()
    .child(mono(div().id(`scr0-${id}`)).text_color(st.fg).frames(screenRow(person.status, 0), FRAME_MS))
    .child(mono(div().id(`scr1-${id}`)).text_color(st.fg).frames(screenRow(person.status, 1), FRAME_MS));
}

// The desk faces you and the person sits behind it on the left, like the TUI's
// cubicles: the desk front covers their lower half, two hands tap on the
// keyboard while they work, and the monitor on the right shows what is going on.
// A sub-agent (started with `hc run`) sitting at the front corner of the desk
// of whoever started it: a small blob in a look of its own, bobbing while it
// works, a ! while it needs you. Clicking it peeks at its terminal.
// Sub-agents (started with `hc run`) stand in front of the desk of whoever
// started them, spread across it, up to three side by side. Busy (its
// agent says working, or it runs a command; a plain command reports no
// status) bobs; a ! means it needs you; otherwise it dozes, faded. What each
// one runs is in the agent's card. Clicking one opens it there.
// Three across the whole desk front, 64px apart so their labels have room;
// more show as +N on the last label.
const HELPERS_SHOWN = 3;

function helperState(helper) {
  const st = officeStatus(helper.status);
  return { st, busy: st === "working" || (!!helper.command && st !== "blocked" && st !== "done") };
}

function helperBlob(helper, i, view, more = 0) {
  const id = safeId(helper.address);
  const cast = helper.cast || castByIndex(castIndex(helper.address)).id;
  const { st, busy } = helperState(helper);
  const pose = st === "blocked" ? "hand" : busy ? "sit" : "doze";
  // Lower than the desk front's top, so they stand in front of it with
  // room under them for their label.
  const top = 52;
  // Its name if whoever started it gave one (`hc run --name lint`), else
  // what it runs.
  const label = helper.title || helper.command || "";
  return stop(div().id(`helper-${id}`).absolute().left(3 + i * 64).w(30).h(34).cursor_pointer()
    .on_click((_e, cx) => { cx.stop_propagation(); view.openHelper(helper.parent, helper.address, cx); })
    // Busy and idle are placed the same way (a loop) so they line up exactly;
    // idle just breathes slowly instead of bobbing.
    .loop("top", busy ? { from: top, to: top - 3, period: 480 + i * 70 } : { from: top - 1, to: top - 2, period: 3200 })
    .child(image(art(`${cast}-${pose}`)).w(30).h(34).opacity(busy || st === "blocked" ? 1 : 0.7))
    // A one-liner under each: what it runs, else its name.
    // Both labels stay inside the card's frame (desk-local -14..178).
    .when(!!label, (el) => el.child(div().absolute().top(33).left(-15).w(60).flex().justify_center()
      .child(div().px(3).rounded(4).bg("#10141bcc").font_family("Geist Mono").text_size(8).font_weight(700)
        .text_color(busy ? statusOf("working").fg : st === "blocked" ? statusOf("blocked").fg : C.dim).whitespace_nowrap()
        .child(truncate(label, more > 0 ? 6 : 10) + (more > 0 ? ` +${more}` : "")))))
    .when(st === "blocked", (el) => el.child(div().absolute().top(-12).left(11).text_size(12).font_weight(800).text_color(statusOf("blocked").fg).child("!")))
    // Started against its parent's permissions: a red ring and a tag.
    .when(!!helper.notAllowed, (el) => el
      .child(div().absolute().left(-3).top(-3).w(36).h(40).rounded(18).border(2).border_color("#f06a6a"))
      .child(div().absolute().top(-14).left(-10).w(50).flex().justify_center()
        .child(div().px(3).rounded(4).bg("#3a1a1a").text_size(8).font_weight(800).text_color("#ffb4b4").child("not allowed")))));
}


function deskArt(desk, person, view, helpers = [], space = null) {
  const st = statusOf(person.status);
  const typing = person.status === "working";
  const here = typing || person.status === "shell";
  const id = safeId(person.address);
  const color = castBody(person.cast);
  const [propA, propB] = deskProps(person.address);
  const dragging = view.deskDrag && view.deskDrag.address === person.address;
  const deskPic = roleArt("desk", desk.role);
  const monitorPic = roleArt("monitor", desk.role);
  const themedDesk = !!deskPic;
  const flat = themedDesk && isFlat(desk.role);
  // Where a flat console's status line goes: in the desk's recess, or for the
  // tactical station in the slot of its long rail.
  const readout = desk.role === "tactical" ? { left: 28, top: 23, w: 108 } : { left: 32, top: 55, w: 100 };
  const themedMonitor = !!monitorPic && !flat;
  return div().id(`desk-${id}`).absolute().left(desk.x + 4).top(desk.y + 4).w(164).h(128).cursor_pointer()
    // Desks slide to their new seat after a drop.
    .transition("left", { duration: 260, easing: "ease-in-out" })
    .transition("top", { duration: 260, easing: "ease-in-out" })
    .when(dragging, (el) => el.opacity(0.7))
    // The aft tactical bank: a long console wrapped around its officer, this
    // desk set into the middle of it. Drawn first, so everything else stands in it.
    .when(desk.role === "tactical" && hasArt("tactical-bank"), (el) => el
      .child(image(art("tactical-bank")).absolute().left(-52).top(6).w(268).h(96)))
    .on_mouse_down("left", (e, _cx) => view.pressDesk(person.address, space, e))
    // Every release ends the press, wherever it lands; a move with no
    // button down must never start a drag.
    .on_mouse_up("left", (_e, cx) => view.dropDesk(cx))
    .on_hover((on, cx) => view.overDesk(person.address, space, on, cx))
    .when(!!view.deskDrag && view.deskDrag.space !== space, (el) => el.cursor_not_allowed())
    .on_click((e, cx) => { cx.stop_propagation(); if (view.consumeDragClick()) return; view.focusAgent(person.address, cx, (e && e.click_count >= 2) === true); })
    // Their pane has the keyboard: Herdr's own focus color, as on the pane
    // border below. On screen but not focused (a split tab): a faint outline.
    .when(person.focused || person.shown, (el) => el.child(div().absolute().left(-14).top(-18).w(192).h(148).rounded(12)
      .border(person.focused ? 2 : 1).border_color(person.focused ? FOCUS : C.faint)
      .bg(person.focused ? "#e0a15a12" : "#00000000")))
    // A theme's own monitor (a CRT, a slim console display) is drawn around
    // the screen, which stays where it was, so the text and status ring fit.
    .when(themedMonitor, (el) => el.child(image(monitorPic).absolute().left(58).top(-8).w(86).h(56)))
    .when(!flat, (el) => el.child(div().absolute().left(68).top(0).w(66).h(36).rounded(themedMonitor ? 6 : 3).bg(C.screen).border(2).border_color(here ? st.fg : C.faint)
      .px(3).py(3).overflow_hidden()
      .child(monitorText(person, id))))
    .when(!themedMonitor && !flat, (el) => el.child(div().absolute().left(98).top(36).w(6).h(4).bg(C.faint)))
    // Asleep: the Zzz floats over their empty desk, not over them in the lounge.
    .when(person.status === "idle" || person.status === "unsure", (el) => el.child(
      div().id(`zzz-${id}`).absolute().left(14).top(4).text_size(12).font_weight(700).text_color(C.dim)
        .loop("opacity", { from: 0.3, to: 1, period: 1600 })
        .loop("top", { from: 18, to: 6, period: 1600 })
        .frames(["z", "z Z", "z Z z", "z Z z"], 600),
    ))
    .when(!themedDesk, (el) => el.child(div().absolute().left(0).top(40).w(164).h(10).rounded(2).bg(C.desk)))
    .when(themedDesk, (el) => el.child(image(deskPic).absolute().left(0).top(40).w(164).h(34)))
    // A flat console has no monitor: its status line is set into the desk, in the
    // recess the picture leaves for it (x 30 to 134, y 54 to 71 of the card).
    .when(flat, (el) => el.child(div().absolute().left(readout.left).top(readout.top).w(readout.w).h(15).rounded(3).bg(C.screen).border(2).border_color(here ? st.fg : C.faint)
      .px(4).overflow_hidden().child(monitorText(person, id))))
    .when(propsOn(), (el) => el
      .child(deskProp(propA, 42, 41, `${id}-a`, typing))
      .child(deskProp(propB, 142, 41, `${id}-b`, typing)))
    .child(div().absolute().left(12).top(42).w(28).h(5).rounded(1).bg("#2a3140"))
    // Only once they have had time to walk over: the desk is drawn at once
    // but the person takes 900ms to get there.
    .when(typing && person.statusMs >= 1000 && !walkingNow(view, person.address), (el) => el
      .child(div().id(`tapl-${id}`).absolute().left(12).w(9).h(5).rounded(3).bg(color).loop("top", { from: 40, to: 37, period: 260 }))
      .child(div().id(`tapr-${id}`).absolute().left(31).w(9).h(5).rounded(3).bg(color).loop("top", { from: 37, to: 40, period: 310 })))
    .when(!themedDesk, (el) => el
      .child(div().absolute().left(6).top(50).w(152).h(22).rounded(2).bg(C.deskFront))
      .child(div().absolute().left(64).top(55).w(28).h(2).rounded(1).bg("#5a4630"))
      .child(div().absolute().left(64).top(63).w(28).h(2).rounded(1).bg("#5a4630")))
    .children(helpers.slice(0, HELPERS_SHOWN).map((helper, i) => helperBlob(helper, i, view,
      i === HELPERS_SHOWN - 1 ? Math.max(0, helpers.length - HELPERS_SHOWN) : 0)))
    // Name and tab at the bottom of the (taller) desk card.
    .child(v_flex().absolute().left(0).top(93).w(164).items_center().pb(4)
      .child(nameTag(person, false, view))
      .when(!!person.tabName, (row) => row.child(div().text_size(9).text_color(C.dim).child(truncate(person.tabName, 20)))));
}


// The card's content: a column the card types fill (detailCard, helperCard).
// cardFrame puts it on the floor.
function cardShell() {
  return v_flex().w_full().p(12).gap(6);
}

// The card itself, pinned to the floor's top right and as tall as what is on
// it. It sits in a clear column down the floor's right edge, which scrolls
// when the card is taller than the floor. Built like the floor's own scroll:
// a box with a fixed size (top to bottom of the floor) holding a full-size
// scroller, so the card inside keeps its natural height.
function cardFrame(view, body) {
  return div().absolute().right(12).top(12).bottom(12).w(268)
    .child(div().id("office-detail-scroll").size_full().overflow_y_scrollbar()
      .child(div().id("office-detail").w_full().rounded(12)
        .when(!!view.cardFocus, (el) => el.track_focus(view.cardFocus).on_key_down((e, cx) => view.cardKey(e, cx)))
        .on_click((_e, cx) => cx.stop_propagation())
        .on_mouse_down_out((_e, cx) => view.clear(cx))
        .bg(C.card).border(1).border_color(C.line)
        .child(body)));
}

const helperBusy = (h) => h.status === "working" || (!!h.command && h.status !== "blocked" && h.status !== "done");
const helperPose = (h) => (h.status === "blocked" ? "hand" : helperBusy(h) ? "type" : "doze");
const helperWord = (h) => (h.status === "blocked" ? "NEEDS YOU" : helperBusy(h) ? "BUSY" : statusOf(h.status).label);
const helperColor = (h) => (h.status === "blocked" ? statusOf("blocked").fg : helperBusy(h) ? statusOf("working").fg : C.dim);

// The helpers section of an agent's card: one row each; a row drills in.
function helperRows(helpers, view) {
  return v_flex().gap(2).mt(4).pt(6).border_t(1).border_color(C.line)
    .child(div().text_size(10).font_weight(700).text_color(C.dim).child(`helpers · ${helpers.length}`))
    .children(helpers.map((h) => stop(h_flex().id(`hrow-${safeId(h.address)}`).h(30).px(4).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(C.chip))
      .on_click((_e, cx) => { cx.stop_propagation(); view.openHelper(h.parent, h.address, cx); })
      .child(image(art(`${h.cast}-${helperPose(h)}`)).w(18).h(22))
      .child(v_flex().flex_1()
        .child(div().text_size(11).font_weight(700).text_color(C.ink).child(truncate(h.name, 20)))
        .child(div().font_family("Geist Mono").text_size(9).text_color(C.soft).child(h.command ? truncate(h.command, 22) : "—")))
      .child(v_flex().items_end()
        .child(div().text_size(9).font_weight(700).text_color(helperColor(h)).child(helperWord(h)))
        .child(div().text_size(9).text_color(C.dim).child(formatDuration(h.statusMs) || "0s")))
      .child(div().text_size(11).text_color(C.dim).child("›")))));
}

// One helper's own card, reached from its parent's. ← goes back.
function helperCard(parent, h, model, view) {
  const id = safeId(h.address);
  return cardShell()
    .child(h_flex().items_center().gap(8)
      .child(stop(div().id("detail-back").px(4).cursor_pointer().text_color(C.soft).on_click((_e, cx) => { cx.stop_propagation(); view.back(cx); }).child("←")))
      .child(image(art(`${h.cast}-${helperPose(h)}`)).w(30).h(36))
      .child(v_flex().flex_1().gap(1)
        .child(div().text_size(14).font_weight(800).text_color(C.ink).child(truncate(h.name, 18)))
        .child(div().text_size(11).font_weight(700).text_color(helperColor(h)).child(helperWord(h))))
      .child(stop(div().id("detail-close").px(6).cursor_pointer().text_color(C.dim).on_click((_e, cx) => view.clear(cx)).child("×"))))
    .child(line("helper of", parent.name))
    .child(line("status", `${helperWord(h)} for ${formatDuration(h.statusMs) || "0s"}`))
    .child(line("program", h.programName || "—"))
    .child(line("running", h.command || "—"))
    .when(!!h.notAllowed, (el) => el.child(v_flex().gap(4).mt(2).p(6).rounded(6).bg("#3a1a1a").border(1).border_color("#f06a6a")
      .child(div().text_size(11).font_weight(700).text_color("#ffb4b4").child(`Started against the rules: ${h.notAllowed}.`))
      .child(h_flex().gap(6)
        .child(wideKey(`allow-${id}`, "Allow this one", C.good, (cx) => view.allowHelper(h.address, cx)))
        .child(wideKey(`deny-${id}`, "End it", C.bad, (cx) => view.endHelper(h.address, cx))))))
    .when(h.status === "blocked", (el) => el.child(askBlock(h, model, view, id)))
    .child(h_flex().mt(4).gap(6)
      .child(wideKey(`peek-${id}`, "Peek at terminal", C.soft, () => view.peekHelper(h.address)))
      .child(wideKey(`promote-${id}`, "Promote to desk", C.good, (cx) => view.promoteHelper(h.address, cx))))
    .child(view.ending === h.address
      ? h_flex().gap(6).items_center()
        .child(wideKey(`end-ok-${id}`, "End it (stops and removes)", C.bad, (cx) => view.endHelper(h.address, cx)))
        .child(wideKey(`end-no-${id}`, "Cancel", C.dim, (cx) => view.cancelEnd(cx)))
      : h_flex().child(wideKey(`end-${id}`, "End", C.bad, (cx) => view.endHelper(h.address, cx))))
    .when(!!view.note, (el) => el.child(div().text_size(11).text_color(C.bubbleInk).child(view.note)));
}

function detailCard(model, view) {
  const person = model.selected;
  if (!person) return null;
  const helpers = (model.helpers && model.helpers.get(person.address)) || [];
  const drilled = view.drill ? helpers.find((h) => h.address === view.drill) : null;
  if (drilled) return helperCard(person, drilled, model, view);
  const st = statusOf(person.status);
  const shift = model.shift;
  const id = safeId(person.address);
  // A press anywhere else, including a terminal pane below, puts it away
  // (cardFrame). Pressing a person reopens it on release, so that still works.
  return cardShell()
    .child(h_flex().items_center().gap(8)
      .child(image(art(`${person.cast}-${person.status === "blocked" ? "hand" : person.status === "idle" || person.status === "unsure" ? "doze" : "sit"}`)).w(36).h(42))
      .child(v_flex().flex_1().gap(1)
        .child(div().text_size(14).font_weight(800).text_color(C.ink).child(`${truncate(person.name, 20)}  ${person.programName}`))
        .child(div().text_size(11).font_weight(700).text_color(st.fg).child(st.label)))
      .child(stop(div().id("detail-close").px(6).cursor_pointer().text_color(C.dim).on_click((_e, cx) => view.clear(cx)).child("×"))))
    .child(renameRow("name", person.name === person.castName ? person.name : `${person.name} (${person.castName})`, `rename-agent-${id}`,
      () => view.renameAgent(person.address)))
    .child(line("status", `${st.label} for ${person.assumed ? "~" : ""}${formatDuration(person.statusMs) || "0s"}`))
    .when(!!shift, (el) => el.child(line("clock", `${formatDuration(shift.onShift)} on shift`)))
    .child(renameRow("tab", person.tabName || "—", `rename-${id}`, () => view.renameTab(person.address)))
    .child(lookRow(person, view))
    .child(permsBlock(person, model, view, id))
    .child(line("branch", person.branch || "—"))
    .child(line("changes", dirtWords(person.dirt) || "not read yet"))
    .child(line("context", headWords(person.head) || "not read yet"))
    .when(!!person.model, (el) => el.child(line("model", person.model)))
    .when(person.status === "blocked", (el) => el.child(askBlock(person, model, view, id)))
    .when(view.replyFor === person.address && !!view.replyInput, (el) => el.child(
      v_flex().gap(6).mt(4)
        .child(Input.new(view.replyInput).h(30).px(8).rounded(6).border(1).border_color(C.line).bg(C.input).text_size(12).text_color(C.ink))
        .child(wideKey(`card-send-${id}`, model.allowSend ? "Send words" : "Sending is off", C.bubbleInk, (cx) => view.answer(person.address, "words", cx))),
    ))
    .when(helpers.length > 0, (el) => el.child(helperRows(helpers, view)))
    .child(exitRow(person, helpers, view, id))
    .when(!!view.note, (el) => el.child(div().text_size(11).text_color(C.bubbleInk).child(view.note)));
}

// The other end of + Hire, last on the card. Two presses: the first says what
// will happen (its pane closes and the program in it ends), the second does it.
function exitRow(person, helpers, view, id) {
  const base = v_flex().gap(4).mt(4).pt(6).border_t(1).border_color(C.line);
  if (view.exiting !== person.address) {
    return base.child(h_flex().child(wideKey(`exit-${id}`, "Exit agent", C.bad, (cx) => view.exitAgent(person, cx))));
  }
  const warn = [
    person.status === "working" ? "It is working right now." : null,
    person.dirt && person.dirt.files > 0 ? `Uncommitted changes (${person.dirt.files} ${person.dirt.files === 1 ? "file" : "files"}) stay on disk.` : null,
    // Herdr ends a closed pane's dependent children; only ones started with
    // --outlive-parent keep running. Helpers with their own pane are desks,
    // not listed here.
    helpers.length ? `${helpers.length === 1 ? "Its helper ends" : `Its ${helpers.length} helpers end`} with it, unless started to outlive it.` : null,
  ].filter(Boolean);
  const plan = exitPlan(person, spaces());
  if (plan?.kind === "space") warn.unshift(`It is the last pane in ${truncate(plan.name || "its space", 18)}: the space closes too.`);
  return base
    .child(div().text_size(11).text_color("#ffb4b4").child(`Close ${truncate(person.name, 16)}'s pane and end ${person.programName || "its program"}?`))
    .children(warn.map((w) => div().text_size(10).text_color(C.soft).child(w)))
    .child(h_flex().gap(6).items_center()
      .child(wideKey(`exit-ok-${id}`, plan?.kind === "space" ? "Exit and close the space" : "Exit (ends its terminal)", C.bad, (cx) => view.exitAgent(person, cx)))
      .child(wideKey(`exit-no-${id}`, "Cancel", C.dim, (cx) => view.cancelExit(cx))));
}

const keyWords = (keys) => (keys || []).join(" ");

// The TUI card's blocked section: what they are stuck on, what they last said,
// and the keys each answer will send, read off their screen before you press.
function askBlock(person, model, view, id) {
  const choice = person.choice;
  const armed = view.trust && view.trust.address === person.address ? view.trust : null;
  const block = v_flex().gap(4).mt(4).pt(6).border_t(1).border_color(C.line)
    .child(div().text_size(10).font_weight(700).text_color(C.bubbleInk).child("stuck on"))
    .child(div().text_size(12).text_color(C.ink).child(person.ask ? truncate(person.ask, 160) : "could not spot the question"));
  if (person.askCommand && person.askCommand.length) {
    const box = v_flex().mt(2).px(6).py(4).rounded(4).bg(C.screen).border(1).border_color(C.line);
    for (const [i, row] of person.askCommand.entries()) {
      box.child(div().font_family("Geist Mono").text_size(11).text_color(i ? C.soft : C.ink).child(truncate(row, 90)));
    }
    block.child(box);
  }
  if (person.said && person.said.length) {
    block.child(div().mt(2).text_size(10).font_weight(700).text_color(C.dim).child("last said"));
    for (const said of person.said) block.child(div().text_size(11).text_color(C.soft).child(truncate(said, 120)));
  }
  if (!choice) return block.child(div().text_size(10).text_color(C.dim).child("reading their screen…"));
  block.child(h_flex().gap(6).mt(4).flex_wrap().children([
    wideKey(`card-y-${id}`, "Y", C.good, (cx) => view.answer(person.address, "approve", cx)),
    wideKey(`card-n-${id}`, "N", C.bad, (cx) => view.answer(person.address, "deny", cx)),
    wideKey(`card-s-${id}`, "S words", C.bubbleInk, (cx) => view.answer(person.address, "s", cx)),
  ]));
  if (choice.always) {
    block.child(armed
      ? h_flex().gap(6).items_center()
        .child(wideKey(`card-A-ok-${id}`, `Confirm: ${truncate(choice.always.label, 26)}`, "#ffd27a", (cx) => view.confirmTrust(cx)))
        .child(wideKey(`card-A-no-${id}`, "Cancel", C.dim, (cx) => view.cancelTrust(cx)))
      : wideKey(`card-A-${id}`, `A always · ${truncate(choice.always.label, 30)}`, "#ffd27a", (cx) => view.armTrust(person.address, cx)));
  }
  return block.child(div().text_size(9).text_color(C.dim).child(model.allowSend
    // The keys each button sends stay visible, just out of the buttons.
    ? `press Y or N · Y sends ${keyWords(choice.approve)} · N sends ${keyWords(choice.deny)}`
    : `Y ${keyWords(choice.approve)} · N ${keyWords(choice.deny)} · sending is off, buttons focus only`));
}

// A row of choices, the current one filled.
function choices(id, options, current, label, pick) {
  return h_flex().gap(3).flex_wrap().children(options.map((opt) => {
    const on = opt === current;
    return stop(div().id(`${id}-${opt}`).px(6).h(18).flex().items_center().rounded(4).cursor_pointer()
      .bg(on ? "#2f6d4f" : C.card).border(1).border_color(on ? C.good : C.line)
      .text_size(10).font_weight(on ? 700 : 500).text_color(on ? "#e9fff3" : C.soft)
      .hover((s2) => s2.bg(on ? "#2f6d4f" : C.chip))
      .on_click((_e, cx) => { cx.stop_propagation(); pick(opt, cx); })
      .child(label(opt)));
  }));
}

// What this agent may do: hire helpers (and how many), talk to whom. Saved
// as labels on its terminal; the last line says what is actually in force,
// which is "asked" and "watched", never "blocked" (Herdr has no gate).
// The switches show what the card set; a grant made outside it (hc label,
// maybe by the agent itself) is shown under them, to keep or undo.
function permsBlock(person, model, view, id) {
  const p = view.permsOf(person.address);
  const outside = typeof view.permsOutside === "function" ? view.permsOutside(person.address) : [];
  const hireWord = { off: "Off", helpers: "Helpers" };
  const talkWord = { off: "Off", family: "Family", space: "Space", all: "Anyone" };
  return v_flex().gap(5).mt(4).pt(6).border_t(1).border_color(C.line)
    .child(div().text_size(10).font_weight(700).text_color(C.dim).child("permissions"))
    .child(h_flex().gap(8).items_center()
      .child(div().w(64).flex_none().text_size(11).text_color(C.dim).child("hire"))
      .child(choices(`hire-${id}`, HIRE, p.hire, (o) => hireWord[o], (o, cx) => view.setPerm(person.address, { hire: o }, cx)))
      .when(p.hire !== "off", (el) => el.child(h_flex().gap(3).items_center()
        .child(stop(div().id(`max-dn-${id}`).px(5).h(18).flex().items_center().rounded(4).bg(C.card).text_size(11).text_color(C.soft).cursor_pointer()
          .on_click((_e, cx) => { cx.stop_propagation(); view.setPerm(person.address, { max: Math.max(1, p.max - 1) }, cx); }).child("−")))
        .child(div().text_size(11).font_weight(700).text_color(C.ink).child(`${p.max}`))
        .child(stop(div().id(`max-up-${id}`).px(5).h(18).flex().items_center().rounded(4).bg(C.card).text_size(11).text_color(C.soft).cursor_pointer()
          .on_click((_e, cx) => { cx.stop_propagation(); view.setPerm(person.address, { max: Math.min(MAX_LIMIT, p.max + 1) }, cx); }).child("+"))))))
    .child(h_flex().gap(8).items_center()
      .child(div().w(64).flex_none().text_size(11).text_color(C.dim).child("talk"))
      .child(choices(`talk-${id}`, TALK, p.talk, (o) => talkWord[o], (o, cx) => view.setPerm(person.address, { talk: o }, cx))))
    .when(outside.length > 0, (el) => el.child(v_flex().gap(4).p(6).rounded(6).bg("#3a1a1a").border(1).border_color("#f06a6a")
      .child(div().text_size(10).font_weight(700).text_color("#ffb4b4")
        .child(`Its labels also say: ${outside.join(", ")}. Not set on this card, so not counted.`))
      .child(h_flex().gap(6)
        .child(wideKey(`perm-keep-${id}`, "Keep it", C.good, (cx) => view.keepOutside(person.address, cx)))
        .child(wideKey(`perm-undo-${id}`, "Undo it", C.bad, (cx) => view.undoOutside(person.address, cx))))))
    .child(div().text_size(9).text_color(C.dim).child(`${TALK_WORDS[p.talk]}. ${inForce(p, model.enforce)}`));
}

// Pick a look: the seven blobs, the current one ringed. Clicking one gives it
// to this agent; whoever had it gets the next free one.
function lookRow(person, view) {
  return h_flex().gap(8).items_center()
    .child(div().w(64).flex_none().text_size(11).text_color(C.dim).child("look"))
    .child(h_flex().flex_1().gap(2).children(CAST.map((cast, i) => {
      const on = cast.id === person.cast;
      return stop(div().id(`look-${safeId(person.address)}-${cast.id}`).w(24).h(26).rounded(6).cursor_pointer()
        .border(on ? 2 : 1).border_color(on ? C.ink : "#00000000")
        .hover((s2) => s2.bg(C.chip))
        .on_click((_e, cx) => { cx.stop_propagation(); view.pickLook(person.address, i, cx); })
        .child(image(art(`${cast.id}-sit`)).w(20).h(23).ml(1)));
    })));
}

// A card row with a Rename key: Herdr asks for the new name.
function renameRow(k, v, id, action) {
  return h_flex().gap(8).items_center()
    .child(div().w(64).flex_none().text_size(11).text_color(C.dim).child(k))
    .child(div().flex_1().text_size(11).text_color(C.ink).child(truncate(String(v ?? "—"), 22)))
    .child(stop(div().id(id).px(6).h(18).flex().items_center().rounded(4).text_size(10).text_color(C.soft).cursor_pointer()
      .hover((s) => s.bg(C.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); action(); cx.notify(); })
      .child("Rename")));
}

// Keys in a fixed-width column so every value starts at the same x.
function line(k, v) {
  return h_flex().gap(8)
    .child(div().w(64).flex_none().text_size(11).text_color(C.dim).child(k))
    .child(div().flex_1().text_size(11).text_color(C.ink).child(truncate(String(v ?? "—"), 28)));
}

function wideKey(id, label, color, action) {
  return stop(div().id(id).px(6).h(20).flex().items_center().rounded(4).bg("#241e12").border(1).border_color(color)
    .text_size(10).font_weight(700).text_color(color).cursor_pointer()
    .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
    .child(label));
}

// The backdrop pictures are drawn on this canvas (see make-starship-art.mjs).
const BACKDROP_W = 1600;
const BACKDROP_H = 900;
// Room kept above the rooms for a theme's viewscreen.
const VIEWSCREEN_PAD = 150;
const VIEWSCREEN_RATIO = 5.5;

// The wall clock: a ring of dots lit in proportion to the 5h used % (green/yellow/red, grey without fresh data),
// the % in its middle; next to it the poster "Shift change HH:MM" and the weekly %.
const DOTS = 20;
function usageWall(spot, v) {
  // Dots, text and paddings scale with the spot: S = 1 at the TASK-64 size (clock 52), 2 now.
  const S = spot.clock / 52, dot = 2 * S, R = spot.clock / 2 - 5 * S, lit = v.pct === null ? 0 : Math.round((v.pct / 100) * DOTS);
  const dots = Array.from({ length: DOTS }, (_, i) => {
    const a = (i / DOTS) * 2 * Math.PI - Math.PI / 2; // starts at twelve o'clock, runs clockwise
    return div().absolute().left(spot.clock / 2 + R * Math.cos(a) - dot).top(spot.clock / 2 + R * Math.sin(a) - dot).w(dot * 2).h(dot * 2).rounded(dot).bg(i < lit ? v.color : "#2c3644");
  });
  // The next-shift neon sign beside the dial, vertically centred on it. Pink tube for the label, cyan for the time;
  // grey when there is no fresh data (its label then reads "as of HH:MM").
  const sx = spot.x + spot.clock + spot.gap, sy = spot.y + (spot.clock - spot.h) / 2;
  const tube = v.stale ? GREY : "#ff4fd8", glow = v.stale ? "#3a4656" : "#7a1f63", time = v.stale ? GREY : "#5ff7ff";
  const line = (text, color, size, bold = false) => div().text_size(size * S).text_color(color).font_weight(bold ? 700 : 400).child(text);
  return div().id("usage-wall").absolute().left(0).top(0)
    .tooltip(v.stale ? `5-hour limit, as of ${v.asOf}` : "5-hour session limit used")
    .child(div().absolute().left(spot.x).top(spot.y).w(spot.clock).h(spot.clock).rounded(spot.clock / 2).bg("#141a22").border(1).border_color("#3a4656")
      .children(dots)
      .child(div().absolute().left(0).top(spot.clock / 2 - 7 * S).w(spot.clock).h(14 * S).flex().justify_center().text_size(10 * S).font_weight(700).text_color(v.color)
        .child(v.pct === null ? "–" : `${Math.round(v.pct)}%`)))
    // outer ring = the glow of the tube
    .child(div().absolute().left(sx - 3 * S).top(sy - 3 * S).w(spot.posterW + 6 * S).h(spot.h + 6 * S).rounded(8 * S).border(S).border_color(glow))
    .child(v_flex().absolute().left(sx).top(sy).w(spot.posterW).h(spot.h).p(4 * S).justify_center().rounded(6 * S).bg("#0b0b12").border(S).border_color(tube)
      .child(line(v.stale ? `as of ${v.asOf}` : "NEXT SHIFT", tube, 6.5))
      .child(line(v.shift, time, 12, true))
      .child(line(v.week === null ? "Week –" : `Week ${v.week}%`, v.stale ? GREY : "#ffe14f", 5.5)));
}

export function drawFloor(model, view) {
  // Layout works in unscaled units; the builders scale everything. At the
  // normal size K, unless the pane is too short for the office: then the
  // floor shrinks (down to MIN_K) until it fits, and grows back when there
  // is room. Twice, because a smaller scale fits more desks per row.
  const lay = (k) => layoutFloor({ width: view.width / k, height: view.height / k, groups: model.groups, arrange: arrangement(), arcDepth: arcDepthNow(), topPad: hasArt("viewscreen") && arrangement() !== "bridge" ? VIEWSCREEN_PAD : 0, loungeW: view.loungeW, loungeSeats: view.loungeSeats, wander: { now: Date.now(), asleep: (address) => activityOf(address) === "nap" } });
  // The largest scale that fits: a smaller scale can fit more desks per row
  // and need fewer rows, so "shrink by the overflow" overshoots. A short
  // binary search over [MIN_K, K] finds the biggest one that fits.
  // "Fits" means fits at the app's zoom: view.height is in zoomed points (the
  // pane divided by the zoom, see main.js), so a zoomed-in app never draws the
  // floor taller than its pane, which would push its bottom (a bridge's
  // viewscreen, the bottom row of desks) out of sight. Zooming in still makes
  // the office bigger while the pane has room for it; once the floor fills
  // its pane, only the terminals grow.
  const room = view.height;
  const fits = (k) => { const sc = lay(k); return { sc, ok: sc.contentH * k <= room + 1 }; };
  let k = K;
  let best = fits(K);
  if (!best.ok) {
    let lo = MIN_K;
    let hi = K;
    let found = null;
    for (let i = 0; i < 7; i += 1) {
      const mid = (lo + hi) / 2;
      const t = fits(mid);
      if (t.ok) { found = { k: mid, t }; lo = mid; } else hi = mid;
    }
    if (found) { k = found.k; best = found.t; } else { k = MIN_K; best = fits(MIN_K); }
  }
  k = setScale(k);
  let scene = best.sc;
  view.scaleNow = k;
  view.scene = scene;
  const drag = view.deskDrag;
  // At least the pane's height (min_h_full) and at least the content's, so
  // the bottom-anchored lounge, couch and rugs always have a real bottom.
  const world = div().id("office-world").relative().w_full().min_h_full().h(scene.contentH)
    .on_mouse_move((e, cx) => view.moveDesk(e, cx))
    .on_mouse_up("left", (_e, cx) => view.dropDesk(cx))
    .on_hover((on, cx) => { if (!on) view.cancelDeskDrag(cx); })
    .when(!!drag, (el) => el.cursor_grabbing())
    .child(div().absolute().left(scene.lounge.x).top(scene.lounge.y).w(scene.lounge.w).when(scene.fits, (el) => el.bottom(12 + (scene.lift || 0))).when(!scene.fits, (el) => el.h(scene.lounge.h)).rounded(16).bg(C.lounge).border(1).border_color(C.loungeEdge))
    .child(div().absolute().left(scene.lounge.x + 12).top(scene.lounge.y + 8).text_size(10).font_weight(700).text_color(C.dim).child(labelFor("lounge", "Lounge").toUpperCase()))
    // The coffee machine stands on a small table.
    .child(div().absolute().left(scene.coffee.x - 6).top(scene.coffee.y + scene.coffee.h - 6).w(scene.coffee.w + 12).h(7).rounded(2).bg(C.desk))
    .child(div().absolute().left(scene.coffee.x - 2).top(scene.coffee.y + scene.coffee.h + 1).w(5).h(26).bg(C.deskFront))
    .child(div().absolute().left(scene.coffee.x + scene.coffee.w - 3).top(scene.coffee.y + scene.coffee.h + 1).w(5).h(26).bg(C.deskFront))
    .child(image(art("coffee")).absolute().left(scene.coffee.x).top(scene.coffee.y).w(scene.coffee.w).h(scene.coffee.h))
    // Steam off the mug: two soft wisps that rise and fade, out of step.
    .child(div().id("steam-a").absolute().left(scene.coffee.x + 12).w(3).h(7).rounded(2).bg("#9bb7c9")
      .loop("top", { from: scene.coffee.y + 54, to: scene.coffee.y + 42, period: 2200 })
      .loop("opacity", { from: 0.6, to: 0, period: 2200 }))
    .child(div().id("steam-b").absolute().left(scene.coffee.x + 17).w(3).h(6).rounded(2).bg("#9bb7c9")
      .loop("top", { from: scene.coffee.y + 52, to: scene.coffee.y + 38, period: 2900 })
      .loop("opacity", { from: 0.5, to: 0, period: 2900 }))
    .child(image(art("shelf")).absolute().left(scene.shelf.x).top(scene.shelf.y).w(scene.shelf.w).h(scene.shelf.h))
    // The session-limit clock and its poster on the wall between the coffee machine and the shelf (usage.js)
    .when(!!scene.usage && !!view.usage, (el) => el.child(usageWall(scene.usage, usageView(view.usage, Date.now()))))
    // A theme's viewscreen: the big screen at the front of the bridge.
    .when(!!scene.bridge && hasArt("viewscreen"), (el) => {
      const b = scene.bridge;
      const vh = b.h;
      const vw = Math.min(b.w * 0.8, vh * VIEWSCREEN_RATIO);
      return el.child(image(art("viewscreen")).absolute().left(b.x + (b.w - vw) / 2).top(b.y).w(vw).h(vh));
    })
    // The couch is drawn from shapes (same colors as couch.svg) so it can be
    // as wide as the lounge with one cushion under each seat: the svg keeps
    // its shape and its two cushions, so wider seats missed them.
    .child(div().absolute().left(scene.couch.x + 8).bottom(scene.couch.bottom + 22).w(scene.couch.w - 16).h(36).rounded(12).bg(C.couchBack))
    .child(div().absolute().left(scene.couch.x + 4).bottom(scene.couch.bottom + 10).w(scene.couch.w - 8).h(28).rounded(10).bg(C.couch))
    .children((scene.couchSeats || []).map((c) => div().absolute().left(c - 28).bottom(scene.couch.bottom + 16).w(56).h(18).rounded(6).bg(C.couchSeat)))
    .child(div().absolute().left(scene.couch.x + 2).bottom(scene.couch.bottom + 10).w(18).h(30).rounded(8).bg(C.couchArm))
    .child(div().absolute().left(scene.couch.x + scene.couch.w - 20).bottom(scene.couch.bottom + 10).w(18).h(30).rounded(8).bg(C.couchArm));

  for (const rug of scene.rugs) {
    const tint = rug.tint || { fill: "#222a38", edge: "#3c4a60" };
    // A theme's backdrop is centered in each room, cropped to it, behind the room's
    // tinted panel. Images are fitted inside their box, so it is sized to cover
    // the room (a room's size is what the panel below is given).
    if (hasArt("backdrop")) {
      const worldW = view.width / k;
      const worldH = Math.max(view.height / k, scene.contentH);
      const rw = rug.last ? worldW - rug.x - 12 : rug.w;
      const rh = rug.bottomRow && scene.fits ? worldH - rug.y - 12 : rug.h;
      const fit = Math.max(rw / BACKDROP_W, rh / BACKDROP_H);
      const iw = BACKDROP_W * fit;
      const ih = BACKDROP_H * fit;
      world.child(div().absolute().left(rug.x + 1).top(rug.y + 1).w(rw - 2).h(rh - 2).rounded(15).overflow_hidden()
        .child(image(art("backdrop")).absolute().left((rw - 2 - iw) / 2).top((rh - 2 - ih) / 2).w(iw).h(ih)));
    }
    world.child(div().absolute().left(rug.x).top(rug.y)
      .when(rug.last, (el) => el.right(12)).when(!rug.last, (el) => el.w(rug.w))
      .when(rug.bottomRow && scene.fits, (el) => el.bottom(12)).when(!(rug.bottomRow && scene.fits), (el) => el.h(rug.h)).rounded(16).bg(rugFill(tint.fill)).border(tint.border || 1).border_color(roomColor(tint.edge)));
    // The back wall: one long panel across the room behind the back row, its ends
    // curving forward, built from thin slices along its outline. An odd number of
    // equal slices, so the panel and its seams mirror about the room's middle.
    if (rug.aft && aftOn()) {
      const { aft } = rug;
      const at = (x) => aft.top + 18 + wallDrop(aft.points, x);
      const span = aft.x1 - aft.x0;
      const count = Math.max(1, Math.round(span / 3)) | 1;
      const slice = span / count;
      const mid = (count - 1) / 2;
      for (let i = 0; i < count; i += 1) {
        const x = aft.x0 + i * slice;
        // Each slice spans both ends of its stretch of curve (the higher end is its
        // top, and it is as tall as the drop), so the trim reads as one unbroken
        // curve instead of stairs.
        const here = Math.round(at(x));
        const next = Math.round(at(x + slice));
        const top = Math.min(here, next);
        const step = Math.abs(next - here);
        const seam = (i - mid) % 30 === 0;
        world.child(div().absolute().left(x).top(top).w(slice + 1).h(36 + step).bg(seam ? C.line : C.aft));
        world.child(div().absolute().left(x).top(top).w(slice + 1).h(2.4 + step).bg(C.aftTrim));
        world.child(div().absolute().left(x).top(top + 14).w(slice + 1).h(1.6 + step).bg(C.aftGlow).opacity(0.55));
      }
    }
    world.child(div().absolute().left(rug.x + 12).top(rug.y + 6).text_size(10).font_weight(700).text_color(tint.label || C.soft).child(truncate(String(rug.name || "space").toUpperCase(), 28)));
    // A bridge room has its own viewscreen at the front of the room.
    if (rug.screen && hasArt("viewscreen")) {
      world.child(image(art("viewscreen")).absolute().left(rug.screen.x).top(rug.screen.y).w(rug.screen.w).h(rug.screen.h));
    }
    // The command chair, when the theme has one.
    if (rug.chair && hasArt("chair")) {
      world.child(image(art("chair")).absolute().left(rug.chair.x).top(rug.chair.y).w(rug.chair.w).h(rug.chair.h));
    }
  }
  // Seated people go down before the desks so the desk is drawn in front of them.
  const seated = (person) => scene.spots[person.address]?.where === "desk";
  const nowMs = Date.now();
  const walking = (person, spot) => {
    const w = walkFor(view, person.address, spot, nowMs);
    return { ...w, moving: nowMs < w.at + w.delay + w.dur };
  };
  for (const person of model.visible) {
    if (seated(person)) world.child(personToken(person, { ...scene.spots[person.address], walk: walking(person, scene.spots[person.address]) }, model, view));
  }
  for (const rug of scene.rugs) {
    for (const desk of rug.desks) {
      const person = model.visible.find((p) => p.address === desk.address);
      if (person) world.child(deskArt(desk, person, view, model.helpers ? model.helpers.get(person.address) || [] : [], rug.id));
    }
  }
  // Pairs on the couch get a script; the first talks, the second answers.
  // Neighbours by seat number, not list order, so the pairs match who is
  // actually sitting together.
  // One conversation in the lounge at a time, so it can be followed: a
  // visit if anyone is on one (the visitor talks first), else the couch pairs
  // take turns, a different pair each round (chatter.js).
  const visits = [];
  const seen = new Set();
  for (const person of model.visible) {
    const spot = scene.spots[person.address];
    if (!spot || !spot.talkWith || seen.has(person.address)) continue;
    const visitor = spot.errand && spot.errand.away ? person.address : spot.talkWith;
    const host = visitor === person.address ? spot.talkWith : person.address;
    if (!scene.spots[visitor] || !scene.spots[host]) continue;
    visits.push([visitor, host]);
    seen.add(visitor);
    seen.add(host);
  }
  visits.sort((p, q) => p[0].localeCompare(q[0]));
  const couch = model.visible.filter((p) => scene.spots[p.address]?.seat === "couch" && !seen.has(p.address))
    .sort((a, b) => scene.spots[a.address].chat - scene.spots[b.address].chat);
  const couchPairs = [];
  for (let i = 0; i + 1 < couch.length; i += 2) couchPairs.push([couch[i].address, couch[i + 1].address]);
  const pair = oneConversation(visits, couchPairs, nowMs);
  if (pair) {
    const script = pickScript(pair[0], pair[1]);
    scene.spots[pair[0]] = { ...scene.spots[pair[0]], talk: chatLine(script, 0) };
    scene.spots[pair[1]] = { ...scene.spots[pair[1]], talk: chatLine(script, 1) };
  }
  const talkers = [];
  for (const person of model.visible) {
    const spot = scene.spots[person.address];
    if (!spot || seated(person)) continue;
    const walk = walking(person, spot);
    world.child(personToken(person, { ...spot, walk }, model, view));
    if (spot.talk && !walk.moving && spot.bottom != null) talkers.push({ person, spot });
  }
  // Speech on top of everyone, so a neighbour or a name tag never covers it.
  // The bubble is edged in the speaker's own color with a tail down to them.
  // Above the speaker when it fits under the lounge's top edge (clear of the
  // LOUNGE label), else below them with the tail pointing up.
  const loungeTop = (scene.worldH || scene.contentH) - scene.lounge.y - 26;
  for (const { person, spot } of talkers) {
    const color = castBody(person.cast);
    const above = spot.bottom + 86;
    const fits = above + 28 <= loungeTop;
    const tail = div().absolute().left(0).right(0).flex().justify_center()
      .child(div().w(10).h(6).bg(color).rounded(3));
    world.child(div().absolute().left(spot.x - 36).bottom(fits ? above : Math.max(4, spot.bottom - 26)).w(180).flex().justify_center()
      .child(div().relative().px(8).py(3).rounded(9).bg("#f4f1ea").border(2).border_color(color)
        .text_size(10).font_weight(600).text_color("#2a2418").whitespace_nowrap()
        .child(spot.talk)
        // The tail, part of the bubble so the two never come apart.
        .child(fits ? tail.bottom(-6) : tail.top(-6))));
  }
  // Drag handle on the lounge's right edge. Drawn last so the people at the
  // first desk, whose boxes overlap this edge, do not swallow the press.
  world.child((div().id("lounge-grip").absolute().left(scene.lounge.x + scene.lounge.w + 1).top(scene.lounge.y + 16).w(10)
    .when(scene.fits, (el) => el.bottom(16)).when(!scene.fits, (el) => el.h(Math.max(40, scene.lounge.h - 32)))
    .flex().justify_center().cursor_col_resize()
    .hover((s2) => s2.bg(C.line))
    .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); view.startLoungeDrag(e, scene.lounge.w, cx); })
    .child(div().w(2).h_full().rounded(1).bg(view.drag ? "#e0a15a" : C.line))));
  if (!model.all.length) {
    world.child(div().absolute().left(scene.lounge.w + 48).top(80).text_size(14).text_color(C.soft).child("No agents yet. + Hire below starts one."));
  }

  // Clicking empty floor puts the card away; people and desks stop the click.
  const root = div().id("office-floor").relative().size_full().bg(C.floor)
    .on_size_change((size, cx) => view.resized(size, cx))
    .on_click((_e, cx) => { if (view.consumeDragClick()) return; if (!view.endLoungeDrag(cx)) view.clear(cx); })
    .on_mouse_move((e, cx) => view.moveLoungeDrag(e, cx))
    .on_mouse_up("left", (_e, cx) => { view.endLoungeDrag(cx); view.dropDesk(cx); })
    .child(div().size_full().overflow_y_scrollbar().child(world));
  if (model.selected) {
    const body = detailCard(model, view);
    if (body) root.child(cardFrame(view, body));
  }
  return root;
}

export function drawHire(view) {
  const spaceId = view.spaceId;
  const space = spaces().find((s) => s.id === spaceId) || spaces().find((s) => s.active);
  const catalog = Array.isArray(view.catalog) ? view.catalog : null;
  return v_flex().id("office-hire").size_full().p(16).gap(10).bg(C.card).text_color(C.ink)
    .child(h_flex().items_center().justify_between()
      .child(div().text_size(16).font_weight(800).child("Hire"))
      .child(stop(div().id("hire-close").cursor_pointer().text_color(C.dim).on_click(() => view.closeHire()).child("close"))))
    .child(div().text_size(12).text_color(C.soft).child(space ? `New tab in ${truncate(space.name || "this space", 32)} · ${dirBase(space.folder) || "home"}` : "New tab in the current space"))
    .when(!!view.nameInput, (el) => el.child(Input.new(view.nameInput).id("hire-name").h(30).px(8).rounded(6).border(1).border_color(C.line).bg(C.input).text_size(12).text_color(C.ink)))
    .when(!!view.agentNameInput, (el) => el.child(Input.new(view.agentNameInput).id("hire-agent-name").h(30).px(8).rounded(6).border(1).border_color(C.line).bg(C.input).text_size(12).text_color(C.ink)))
    .child(div().flex_1().overflow_y_scrollbar().child(catalogBody(catalog, view)));
}

function catalogBody(catalog, view) {
  if (view.catalogError) return div().text_size(12).text_color(C.bad).child(view.catalogError);
  if (!catalog) return div().text_size(12).text_color(C.dim).child("Looking up agents…");
  const installed = catalog.filter((a) => a && a.installed && Array.isArray(a.run));
  const missing = catalog.filter((a) => a && !a.installed);
  // A plain shell first: cd wherever you want, then start the agent yourself.
  // Once it runs, Herdr detects it and it takes a desk like any other hire.
  const terminal = stop(h_flex().id("hire-terminal").h(36).px(8).items_center().gap(8).rounded(8).cursor_pointer()
    .hover((s) => s.bg(C.chip))
    .on_click(() => view.pickTerminal())
    .child(div().size(16).text_size(13).font_weight(700).text_color(C.soft).child(">_"))
    .child(div().text_size(13).font_weight(600).child("Terminal"))
    .child(div().text_size(11).text_color(C.dim).child("pick your own directory"))
    .child(div().flex_1())
    .child(div().text_size(11).text_color(C.good).child("open")));
  const rows = [terminal, ...installed.map((agent, i) => stop(h_flex().id(`hire-${i}`).h(36).px(8).items_center().gap(8).rounded(8).cursor_pointer()
    .hover((s) => s.bg(C.chip))
    .on_click(() => view.pickAgent(agent))
    .child(iconOf(agent, 16) || div().size(16))
    .child(div().text_size(13).font_weight(600).child(agent.name || agent.key || "agent"))
    .child(div().flex_1())
    .child(div().text_size(11).text_color(C.good).child("start"))))];
  for (const agent of missing.slice(0, 6)) {
    rows.push(h_flex().h(32).px(8).items_center().gap(8)
      .child(div().text_size(12).text_color(C.dim).child(agent.name || agent.key || "agent"))
      .child(div().flex_1())
      .child(div().text_size(11).text_color(C.faint).child("not installed")));
  }
  return v_flex().gap(4).children(rows);
}

export function drawStandup(view) {
  const idle = agents().filter((a) => a.status === "idle");
  const casts = shared("office.cast") || {};
  const send = shared("office.allowSend") === true;
  const names = idle.map((a) => personName(a, null, castByIndex(casts[a.address])));
  return v_flex().id("office-standup").size_full().p(16).gap(10).bg(C.card).text_color(C.ink)
    .child(h_flex().justify_between().items_center()
      .child(div().text_size(16).font_weight(800).child("Standup"))
      .child(stop(div().id("standup-close").cursor_pointer().text_color(C.dim).on_click(() => view.closeHire()).child("close"))))
    .child(div().text_size(12).text_color(C.soft).child(idle.length ? `Idle: ${names.join(", ")}` : "Nobody is idle."))
    .child(div().text_size(12).text_color(send ? C.bubbleInk : C.dim).child(send
      ? "This types the same line into each idle terminal."
      : "Sending is off. Set the floor prop send to true after you have checked it. Nothing is typed."))
    .when(!!view.replyInput, (el) => el.child(Input.new(view.replyInput).h(34).px(8).rounded(6).border(1).border_color(C.line).bg(C.input).text_size(12).text_color(C.ink)))
    .child(stop(div().id("standup-send").px(12).h(32).flex().items_center().rounded(8).bg(send ? "#2f6d4f" : C.chip).text_color(send ? "#e9fff3" : C.dim).font_weight(700).cursor_pointer()
      .on_click((_e, cx) => view.sendStandup(cx))
      .child(send ? `Send to ${idle.length}` : "Sending is off")))
    .when(!!view.note, (el) => el.child(div().text_size(12).text_color(C.bubbleInk).child(view.note)));
}
