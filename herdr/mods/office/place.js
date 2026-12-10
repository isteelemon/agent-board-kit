// Where everybody stands. Pixels, from the floor's measured size.
//
// Working agents sit at their home desk. Idle ones go to the coffee or the
// couch, and so do done ones (the shipped board counts them). Blocked ones come to the front
// with a raised hand. Unsure ones stand by the bookshelf. The desk stays put.

import { errands, ROUND_MS } from "./wander.js";
import { fnv } from "./text.js";
import { usageSpot } from "./usage.js";

const GAP = 12;
// Centre-to-centre distance between people on the couch.
const LOUNGE_STEP = 76;
// How far the couch sits above the floor's bottom edge.
export const COUCH_BOTTOM = 12;
const SLOT_W = 196;
// Room above the first desk row for the rug's name, clear of a focus frame.
const RUG_HEAD = 40;
const SLOT_H = 148;

function poseFor(status) {
  if (status === "blocked") return "hand";
  if (status === "idle" || status === "unsure") return "doze";
  return "sit";
}

function placeKind(status) {
  if (status === "blocked") return "front";
  if (status === "idle") return "lounge";
  if (status === "done") return "lounge";
  if (status === "unsure") return "shelf";
  return "desk";
}

export const LOUNGE_MIN = 150;
export const loungeMax = (w) => Math.round(Math.max(LOUNGE_MIN, Math.min(460, w * 0.45)));

// A person token is 108 wide; the body is about 58 wide in its middle and
// the token about 90 tall with its name tag. Spots are the token's top-left.
const PERSON_W = 108;
const PERSON_H = 90;
const SPACING = 76; // centre-to-centre, so bodies and name tags never touch

// Small deterministic RNG, so the same lounge gets the same spots every
// render and nobody jumps.
function rng(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

// Random-looking but evenly spaced spots on the lounge floor, above the couch
// and clear of the furniture. Best-candidate sampling: each new spot is the
// candidate farthest from everything placed so far, and it is only kept if
// it is at least SPACING away. Returns them in placement order.
export function scatterSpots(band, top, want = 12) {
  // band.x/band.w: the lounge's horizontal extent. band.y..top: the range of
  // the token's bottom edge, measured up from the floor's bottom.
  const x0 = band.x - 22;
  const x1 = band.x + band.w - PERSON_W + 22;
  const y0 = band.y;
  const y1 = top - PERSON_H;
  if (x1 < x0 || y1 < y0) return [];
  const rand = rng(Math.round(band.w) * 7919 + Math.round(y1 - y0) * 104729 + 17);
  const placed = [];
  for (let n = 0; n < want; n += 1) {
    let best = null;
    for (let c = 0; c < 60; c += 1) {
      const x = x0 + rand() * (x1 - x0);
      const y = y0 + rand() * (y1 - y0);
      const d = placed.reduce((m, p) => Math.min(m, Math.hypot(x - p.x, y - p.y)), Infinity);
      if (!best || d > best.d) best = { x, y, d };
    }
    if (!best || best.d < SPACING) break;
    placed.push(best);
  }
  return placed.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
}

// A "bridge" arrangement: each row of desks curves like a console arc around
// the middle (the center ones nearest the viewscreen, the ends swung back),
// the row is centered in its room, and `topPad` leaves room above the rooms
// for the viewscreen. Both are the theme's choice.
export const ARC_DEPTH = 26;

// The "bridge" arrangement, after the Enterprise-D. The people look out at you
// from the crew's side, so the viewscreen is at the front of the room, along
// the bottom, and everything faces it. From the front back: the viewscreen, the
// two front stations (helm and ops) with the command chair between and just
// behind them, the tactical station (its long aft console wrapped around it)
// behind the chair, and the other stations behind that, in a straight row
// against the back wall. The row is centered on the room's middle, so an odd
// number of them puts one right behind tactical; more than fit in one row make
// a second row in front of the first. The back wall runs straight across the
// room behind the row, and both its ends curve forward the same way.
// Desk order is the people's order: helm, ops, tactical, then the back row,
// left to right. Each desk gets a `role`, which a theme can give its own look.
// Positions are relative to the room's left edge and the top of the back row;
// `depth` is how far forward the ends of the back wall curve. Pure.
export const FRONT_ROLES = ["helm", "ops"];
export const WALL_ROLES = ["science", "engineering", "comms"];
const SCREEN_H = 96;
// A desk card is 164 wide and sits 4 in from its slot's edge; its middle is 86 in.
const CARD_MID = 86;
// How far behind the front stations the tactical station sits, and how far
// behind tactical the back row sits: enough for a station right behind
// tactical, its name and tab clear of the tactical officer's head.
const TACTICAL_AFT = 118;
const BACK_AFT = 140;
// Centre-to-centre spacing along the back row, and the tightest it gets before
// a station moves to another row (a desk card is 164 wide).
const BACK_STEP = 176;
const BACK_STEP_MIN = 166;
// How far in from the room's edges the back wall ends.
const WALL_INSET = 12;

export function bridgeLayout(count, roomW, depth = 84) {
  const cx = roomW / 2;
  const front = Math.min(count, 2);
  const rest = count - front;
  const backN = Math.max(0, rest - 1);
  // How far a back station's middle may sit from the room's middle.
  const room = Math.max(0, cx - 18 - CARD_MID);
  const perRow = 1 + Math.floor((2 * room) / BACK_STEP_MIN);
  const rows = Math.ceil(backN / perRow);
  const tacticalY = rows > 0 ? (rows - 1) * SLOT_H + BACK_AFT : 0;
  const frontY = rest > 0 ? tacticalY + TACTICAL_AFT : 0;
  const cardAt = (offset) => Math.round(cx + offset - CARD_MID);
  const desks = [];
  for (let i = 0; i < front; i += 1) {
    desks.push({ x: cardAt((i - (front - 1) / 2) * 248), y: frontY, role: FRONT_ROLES[i] });
  }
  if (rest > 0) desks.push({ x: cardAt(0), y: tacticalY, role: "tactical" });
  // The rows share the stations evenly, the rows nearest the wall taking any extra.
  let reach = 0;
  for (let r = 0, placed = 0; r < rows; r += 1) {
    const n = Math.floor(backN / rows) + (r < backN % rows ? 1 : 0);
    const step = n > 1 ? Math.min(BACK_STEP, (2 * room) / (n - 1)) : 0;
    for (let j = 0; j < n; j += 1) {
      const offset = (j - (n - 1) / 2) * step;
      reach = Math.max(reach, Math.abs(offset));
      desks.push({ x: cardAt(offset), y: r * SLOT_H, role: WALL_ROLES[(placed + j) % WALL_ROLES.length] });
    }
    placed += n;
  }
  // The back wall, for a theme that draws one: its outline from the room's
  // left edge to its right, each point [x, how far forward of the wall's top].
  // Straight behind the row; each end curves forward in the space beside the
  // outermost station, no steeper than it is wide. The right end is the left
  // one mirrored, so the two always match.
  let wall = null;
  if (rows > 0) {
    const bend = Math.max(24, Math.min(80, cx - WALL_INSET - (reach + 82 + 6)));
    const turn = Math.max(0, Math.min(depth, bend));
    const left = [];
    for (let i = 0; i <= 8; i += 1) {
      const t = i / 8;
      left.push([Math.round(WALL_INSET + bend * t), Math.round(turn * (1 - Math.sin((t * Math.PI) / 2)))]);
    }
    const right = left.slice().reverse().map(([x, y]) => [roomW - x, y]);
    wall = { top: 0, points: [...left, ...right] };
  }
  const chair = rest > 0 ? { x: Math.round(cx - 34), y: frontY + 14, w: 68, h: 66 } : null;
  const screenY = frontY + SLOT_H - 14;
  const screenW = Math.round(Math.min(roomW * 0.7, SCREEN_H * 5.5));
  const screen = { x: Math.round(cx - screenW / 2), y: screenY, w: screenW, h: SCREEN_H };
  return { desks, chair, screen, wall, height: screenY + SCREEN_H };
}

// How far forward of its top the back wall is at x, along a bridge wall's
// outline (straight lines between its points; flat past either end).
export function wallDrop(points, x) {
  if (!Array.isArray(points) || !points.length) return 0;
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [xa, ya] = points[i - 1];
    const [xb, yb] = points[i];
    if (x <= xb) return xb === xa ? yb : ya + ((yb - ya) * (x - xa)) / (xb - xa);
  }
  return points[points.length - 1][1];
}

export function layoutFloor({ width, height, groups, loungeW: wanted, loungeSeats = null, wander = null, arrange = "grid", topPad = 0, arcDepth = ARC_DEPTH }) {
  const w = Math.max(720, Math.round(width || 1200));
  const h = Math.max(320, Math.round(height || 460));
  // The person can drag the lounge wider or narrower (see draw.js); otherwise
  // about a sixth of the floor.
  const loungeW = Number.isFinite(wanted)
    ? Math.round(Math.min(loungeMax(w), Math.max(LOUNGE_MIN, wanted)))
    : Math.round(Math.min(230, Math.max(176, w * 0.17)));
  const frontH = 132;
  const workX = GAP + loungeW + GAP;
  const workW = Math.max(280, w - workX - GAP);
  const list = Array.isArray(groups) && groups.length ? groups : [{ id: "", name: "office", tint: null, people: [] }];

  const cols = list.length >= 2 && workW >= 640 ? 2 : 1;
  const rugGap = 10;
  // Spaces side by side share the width by how many desks each has (at least
  // one desk's worth each), so a space of six is not squeezed into three rows
  // next to a space of one.
  const colX = new Map();
  for (let r = 0; r < list.length; r += cols) {
    const row = list.slice(r, r + cols);
    const avail = workW - rugGap * (row.length - 1);
    const minW = SLOT_W + 28;
    const want = row.map((g) => Math.max(1, g.people.length) * SLOT_W + 28);
    const total = want.reduce((a, b) => a + b, 0);
    // Everyone gets one desk's width first; what is left goes to whoever
    // wants more, in proportion, and any spare after that in proportion too.
    const spare = Math.max(0, avail - minW * row.length);
    const demand = want.map((wnt) => wnt - minW);
    const asked = demand.reduce((a, b) => a + b, 0);
    let x = workX;
    row.forEach((g, i) => {
      const extra = row.length === 1 ? spare
        : asked <= spare ? demand[i] + (spare - asked) * (want[i] / total)
          : spare * (demand[i] / Math.max(1, asked));
      const w = Math.floor(minW + extra);
      colX.set(r + i, { x, w });
      x += w + rugGap;
    });
    // Whatever rounding left over goes to the last one in the row.
    const last = colX.get(r + row.length - 1);
    last.w = workX + workW - last.x;
  }

  const rugs = [];
  const bridgeMode = arrange === "bridge";
  const arc = arrange === "arc";
  const depth = arc || bridgeMode ? Math.max(0, Math.min(120, Math.round(arcDepth))) : 0;
  let y = GAP + Math.max(0, topPad);
  let rowH = 0;
  list.forEach((group, index) => {
    const col = index % cols;
    if (col === 0 && index > 0) {
      y += rowH + rugGap;
      rowH = 0;
    }
    const { x: rugX, w: rugW } = colX.get(index);
    const slotCols = Math.max(1, Math.floor((rugW - 28) / SLOT_W));
    const slots = Math.max(1, group.people.length);
    const rows = Math.max(1, Math.ceil(slots / slotCols));
    const bridged = bridgeMode ? bridgeLayout(group.people.length, rugW, depth) : null;
    const rugH = bridged ? RUG_HEAD + bridged.height + 8 : RUG_HEAD + rows * SLOT_H + 8 + depth;
    rowH = Math.max(rowH, rugH);
    const desks = [];
    group.people.forEach((person, i) => {
      if (bridged) {
        desks.push({ address: person.address, x: rugX + bridged.desks[i].x, y: y + RUG_HEAD + bridged.desks[i].y, w: SLOT_W, h: SLOT_H, role: bridged.desks[i].role });
        return;
      }
      const c = i % slotCols;
      const r = Math.floor(i / slotCols);
      const inRow = Math.min(slotCols, group.people.length - r * slotCols);
      const t = inRow > 1 ? (c / (inRow - 1)) * 2 - 1 : 0;
      const shift = arc ? Math.max(0, Math.floor((rugW - 28 - inRow * SLOT_W) / 2)) : 0;
      desks.push({
        address: person.address,
        x: rugX + 18 + shift + c * SLOT_W,
        y: y + RUG_HEAD + r * SLOT_H + (arc ? Math.round(depth * t * t) : 0),
        w: SLOT_W,
        h: SLOT_H,
      });
    });
    const seatI = group.people.length;
    const seat = {
      space: group.id,
      spaceName: group.name,
      x: rugX + 18 + (seatI % slotCols) * SLOT_W,
      y: y + RUG_HEAD + Math.floor(seatI / slotCols) * SLOT_H,
      w: SLOT_W,
      h: SLOT_H,
    };
    // The command seat: in the pocket of a one-row arc, behind its middle desk.
    const chair = bridged
      ? (bridged.chair ? { ...bridged.chair, x: rugX + bridged.chair.x, y: y + RUG_HEAD + bridged.chair.y } : null)
      : arc && rows === 1 && desks.length >= 3
      ? {
        x: Math.round(desks.reduce((sum, d) => sum + d.x, 0) / desks.length + 86 - 34),
        y: Math.min(...desks.map((d) => d.y)) + 134,
        w: 68,
        h: 66,
      }
      : null;
    const screen = bridged ? { ...bridged.screen, x: rugX + bridged.screen.x, y: y + RUG_HEAD + bridged.screen.y } : null;
    const aft = bridged && bridged.wall
      ? {
        top: y + RUG_HEAD + bridged.wall.top,
        points: bridged.wall.points.map(([px, py]) => [rugX + px, py]),
        x0: rugX + bridged.wall.points[0][0],
        x1: rugX + bridged.wall.points[bridged.wall.points.length - 1][0],
      }
      : null;
    rugs.push({
      chair,
      screen,
      aft,
      // The rightmost rug in its row stretches to the floor's right edge, and
      // the bottom row of rugs stretches down to the floor's bottom edge.
      last: col === cols - 1 || index === list.length - 1,
      bottomRow: false,
      id: group.id,
      name: group.name,
      tint: group.tint,
      x: rugX,
      y,
      w: rugW,
      h: rugH,
      desks,
      seat,
    });
  });
  const rugsBottom = y + rowH;
  for (const rug of rugs) if (rug.y === y) rug.bottomRow = true;
  // The floor fills its pane when everything fits; otherwise it is as tall as
  // the content and scrolls.
  // Always anchored to the bottom now: the world is at least as tall as the
  // pane (min_h_full in draw.js) and at least as tall as its content, so the
  // bottom edge is always real. Room for raised hands is only kept when
  // someone actually has one up.
  const fits = true;
  // The lounge needs room for coffee, shelf and couch; the work area for its
  // desks, plus the front row only while someone needs you.
  const anyBlocked = (list || []).some((g) => (g.people || []).some((p) => p.status === "blocked"));
  // Only as tall as what is on it, so a short floor pane does not scroll the
  // bottom-anchored couch out of view. The lounge needs its top furniture
  // (coffee and shelf, about 150), the couch and its margin, and a band of
  // floor spots when there are more loungers than couch and coffee seats.
  const loungers = (list || []).flatMap((g) => g.people || []).filter((p) => p.status === "idle" || p.status === "done").length;
  const couchSeats = Math.max(1, Math.floor((loungeW - 32) / LOUNGE_STEP));
  const overflow = Math.max(0, loungers - couchSeats - 1);
  const perRowGuess = Math.max(1, Math.floor((loungeW + 44 - PERSON_W) / SPACING) + 1);
  // The coffee machine and shelf at the top, then at least one row of open
  // floor (more for overflow), then the couch at the bottom.
  // Only the furniture and the couch are a must: the open floor between them
  // uses whatever height is left, so a short floor pane does not scroll the
  // couch out of view.
  const loungeNeed = GAP + 150 + 64 + COUCH_BOTTOM + 30;
  const contentH = Math.max(loungeNeed, rugsBottom + (anyBlocked ? frontH : 0) + GAP);
  const lounge = { x: GAP, y: GAP, w: loungeW, h: contentH - GAP * 2 };
  // When the desks make the floor taller than the pane (it scrolls), the
  // lounge still ends at the pane's visible bottom: everything measured up
  // from the bottom is lifted by the overflow, so the couch stays in view.
  // Never more than the desks' own overflow: a pane too short even for the
  // lounge scrolls the lounge too, rather than lifting the couch over it.
  const lift = Math.max(0, Math.round(Math.min(contentH - h, contentH - loungeNeed)));
  const couchBottom = COUCH_BOTTOM + lift;
  // The whole lounge is laid out up from the floor's bottom edge: the couch,
  // then the open floor, then the coffee machine and the bookshelf. One frame
  // for everything, so a walk from the couch to the shelf can be animated:
  // the measured pane height can overstate what is drawn, so nothing in the
  // lounge depends on it. `bottom` is the distance from the floor's bottom.
  const couch = { x: lounge.x + 12, y: lounge.y + 150, w: lounge.w - 24, h: 68, bottom: couchBottom };
  const coffee = { x: lounge.x + 14, y: lounge.y + 32, w: 58, h: 70 };
  const shelf = { x: lounge.x + lounge.w - 74, y: lounge.y + 36, w: 58, h: 96 };
  // The usage clock and its poster hang on the wall between the coffee machine and the shelf (usage.js); no
  // spot when the lounge is too narrow for both.
  const wallL = coffee.x + coffee.w + 8, wallR = shelf.x - 8;
  // Top at lounge.y + 16 so the 120-high poster ends above the couch (lounge.y + 150).
  const usage = usageSpot(wallL, wallR, lounge.y + 16);
  const board = { x: w - GAP - 108, y: contentH - frontH + 18, w: 96, h: 86 };

  // The couch first, side by side, then the coffee machine, then scattered
// spots on the open floor (scatterSpots). Couch seats are
  // measured from the bottom when the floor fits its pane (the couch is pinned
  // there), and are LOUNGE_STEP apart so two people never overlap.
  const idleSpots = [];
  // Seats keep clear of the couch's arms (18 wide each end).
  const couchN = Math.max(1, Math.floor((couch.w - 40) / LOUNGE_STEP));
  const couchCenters = [];
  for (let i = 0; i < couchN; i += 1) {
    const center = Math.round(couch.x + couch.w / 2 + (i - (couchN - 1) / 2) * LOUNGE_STEP);
    couchCenters.push(center);
    idleSpots.push({ x: center - 54, y: couch.y - 8, kind: "couch", bottom: couchBottom + 2 });
  }
  // The open floor above the couch: scattered spots, spaced so nobody
  // overlaps, tall enough for everyone who will not fit on the couch or at
  // the coffee machine, and always at least one row so there is room to walk.
  const loungersN = list.flatMap((g) => g.people).filter((p) => p.status === "idle" || p.status === "done").length;
  const extra = Math.max(0, loungersN - couchN - 1);
  const perRow = Math.max(1, Math.floor((lounge.w + 44 - PERSON_W) / SPACING) + 1);
  const base = couchBottom + couch.h - 4;
  // Over the whole open floor between the couch and the furniture at the
  // top, not just a strip above the couch, so people do not cluster low.
  const worldH = Math.max(contentH, h);
  const underFurniture = Math.round(worldH - (lounge.y + 150));
  const bandTop = Math.max(base, underFurniture);
  const floorSpots = scatterSpots({ x: lounge.x, y: base + 20, w: lounge.w }, bandTop, Math.max(4, extra + 2));
  // The coffee machine and the shelf stay at the top of the lounge. People
  // in the lounge are placed up from the bottom (so the measured height never
  // pushes them off the floor), so a spot by the top furniture is converted
  // with the world's height: the pane's, or the content's if taller.
  // Spots near the top furniture are converted from the top, but never lower
  // than one person's height above the couch sitters (on a short lounge they
  // would land on their heads); then they stand in front of the furniture.
  const aboveCouch = couchBottom + 2 + 62;
  const fromTop = (y) => Math.max(aboveCouch, bandTop - 40, Math.round(worldH - y - PERSON_H));
  // Beside the coffee table, not on it: the table spans the machine plus a
  // few px either side, and a body is ~58 wide in the middle of its 108 box.
  idleSpots.push({ x: coffee.x + coffee.w - 14, bottom: fromTop(coffee.y + 28), kind: "coffee" });
  for (const spot of floorSpots) idleSpots.push({ x: spot.x, bottom: spot.y, kind: "floor" });
  // A row of standing room along the top, between the coffee table and the
  // shelf: used once the couch and the floor are full, which on a short
  // lounge (no floor at all) is soon. Only past these does anyone share.
  {
    const rowBottom = fromTop(coffee.y + 28);
    // One step past the coffee seat (coffee.x + coffee.w - 14), so the two
    // never touch.
    const fromX = coffee.x + coffee.w - 14 + SPACING;
    const toX = shelf.x - PERSON_W + 30;
    for (let x = fromX; x <= toX; x += SPACING) idleSpots.push({ x: Math.round(x), bottom: rowBottom, kind: "floor" });
  }
  // Where errands go: beside the coffee machine, in front of the shelf.
  const stands = {
    coffee: { x: coffee.x + coffee.w + 58, bottom: fromTop(coffee.y + 28) },
    shelf: { x: Math.max(lounge.x - 10, shelf.x - 62), bottom: fromTop(shelf.y + 40) },
  };

  const people = list.flatMap((group) => group.people);
  // Done means "finished while you weren't looking". They are off the clock
  // like idle people, so they go to the lounge too; the label still says DONE.
  const idle = people.filter((p) => p.status === "idle" || p.status === "done");
  const blocked = people.filter((p) => p.status === "blocked");
  const unsure = people.filter((p) => p.status === "unsure");

  const spots = {};
  for (const rug of rugs) {
    for (const desk of rug.desks) {
      const person = people.find((p) => p.address === desk.address);
      if (person && (person.status === "working" || person.status === "shell")) {
        // Behind the desk: deskArt is drawn over them, covering the lower half.
        spots[desk.address] = { x: desk.x - 23, y: desk.y - 12, pose: "sit", where: "desk" };
      }
    }
  }
  // Sticky seats: whoever is already sitting keeps their spot when someone
  // else gets up, and a newcomer takes the lowest free one. `loungeSeats` is
  // the caller's map (address -> seat number), updated in place.
  const seatOf = loungeSeats instanceof Map ? loungeSeats : new Map();
  const here = new Set(idle.map((p) => p.address));
  for (const address of [...seatOf.keys()]) if (!here.has(address)) seatOf.delete(address);
  const taken = new Set(seatOf.values());
  for (const person of idle) {
    if (seatOf.has(person.address)) continue;
    let n = 0;
    while (taken.has(n)) n += 1;
    seatOf.set(person.address, n);
    taken.add(n);
  }
  // Errands (wander.js): now and then someone gets up for a book, a coffee
  // or a chat. `wander` is { now, asleep(address) }; without it everyone
  // stays at their own seat. Nappers stay put.
  const homeOf = (person) => {
    const i = seatOf.get(person.address);
    return { spot: idleSpots[i % idleSpots.length], lap: Math.floor(i / idleSpots.length), i };
  };
  const awake = wander ? idle.filter((p) => !wander.asleep?.(p.address)).map((p) => p.address) : [];
  const runs = wander ? errands(awake, awake, wander.now) : new Map();
  // Coming back from an errand, people often sit somewhere new rather than
  // right back where they were: a free couch seat or floor spot, chosen once
  // per round and kept (it becomes their seat), so nobody bounces back.
  if (!seatOf.moved) seatOf.moved = new Map();
  const roundOf = (address) => Math.floor(((wander ? wander.now : 0) + (fnv(`${address}|offset`) % ROUND_MS)) / ROUND_MS);
  for (const person of idle) {
    const run = runs.get(person.address);
    if (!run || run.away) continue;
    const n = roundOf(person.address);
    if (seatOf.moved.get(person.address) === n) continue;
    seatOf.moved.set(person.address, n);
    // One time in three.
    if (fnv(`${person.address}|resit|${n}`) % 3 !== 0) continue;
    const held = new Set([...seatOf.values()]);
    const free = idleSpots.map((_, i) => i).filter((i) => !held.has(i) && idleSpots[i].kind !== "coffee");
    if (free.length) seatOf.set(person.address, free[fnv(`${person.address}|where|${n}`) % free.length]);
  }
  // Where everyone ends up this moment. Errand stands and seats are placed
  // first, visits last: a visitor takes a spot beside the person they visit
  // only if nobody is already there (either side), else they stay put.
  const minX = lounge.x - 22;
  const maxX = lounge.x + lounge.w - PERSON_W + 22;
  const placed = [];
  const clash = (sp) => placed.some((o) => Math.abs(o.x - sp.x) < 64 && Math.abs((o.bottom ?? 0) - (sp.bottom ?? 0)) < 60);
  const where = new Map();
  // Seated people first, then errands to the furniture, then visits.
  const rank = (p) => { const r = runs.get(p.address); return !r || !r.away ? 0 : r.kind === "visit" ? 2 : 1; };
  const ordered = [...idle].sort((a, b) => rank(a) - rank(b));
  for (const person of ordered) {
    const home = homeOf(person);
    const run = runs.get(person.address) || null;
    let spot = home.spot;
    let away = !!(run && run.away);
    if (away && run.kind === "visit" && run.with) {
      const target = idle.find((p) => p.address === run.with);
      const there = target ? (where.get(target.address) || homeOf(target).spot) : null;
      const sides = there ? [58, -58].map((d) => ({ x: Math.min(maxX, Math.max(minX, there.x + d)), bottom: there.bottom, kind: "visit" })) : [];
      const free = sides.find((sp) => !clash(sp));
      if (free) spot = free;
      else away = false;
    } else if (away) {
      const stand = { ...stands[run.kind], kind: run.kind };
      if (!clash(stand)) spot = stand;
      else away = false;
    }
    where.set(person.address, spot);
    placed.push(spot);
    // More loungers than spots (a small lounge): the extras stand a row up
    // and half a step over, like a crowd, instead of exactly on someone.
    const lapX = home.lap ? Math.min(maxX, Math.max(minX, spot.x + (home.lap % 2 ? 34 : -34))) : spot.x;
    spots[person.address] = {
      x: lapX,
      y: (spot.y ?? 0) + home.lap * 62,
      bottom: spot.bottom == null ? null : spot.bottom + home.lap * 62,
      pose: person.status === "done" ? "sit" : "doze",
      where: "lounge",
      seat: away ? "errand" : home.spot.kind,
      // Seat number: neighbours on the couch are i and i+1 (draw.js small talk).
      chat: home.i,
      errand: away ? run : run && !run.away ? run : null,
      // Who they are talking with right now on a visit, either way round.
      talkWith: away && run.kind === "visit" ? run.with : null,
    };
  }
  // A host knows they are being visited only if the visit actually happened.
  for (const person of idle) {
    const s2 = spots[person.address];
    if (s2.talkWith && spots[s2.talkWith]) spots[s2.talkWith] = { ...spots[s2.talkWith], talkWith: person.address };
  }
  unsure.forEach((person, i) => {
    spots[person.address] = {
      x: Math.max(GAP, shelf.x - 36),
      y: shelf.y + 8 + (i % 3) * 28,
      pose: "doze",
      where: "shelf",
    };
  });
  // Blocked people stand at the front of the room, just below the desks, so a
  // raised hand is never pushed off the bottom of a short window, and over
  // their own space's rug (spread across it), never on the line between two.
  const frontY = rugsBottom + 16;
  const byRug = new Map();
  for (const person of blocked) {
    const rug = rugs.find((r) => r.id === (person.room || person.space)) || rugs[0];
    if (!byRug.has(rug)) byRug.set(rug, []);
    byRug.get(rug).push(person);
  }
  for (const [rug, crowd] of byRug) {
    const left = rug.x + 10;
    const right = Math.max(left, rug.x + rug.w - PERSON_W - 10);
    crowd.forEach((person, i) => {
      const x = crowd.length === 1 ? (left + right) / 2 : left + ((right - left) * i) / (crowd.length - 1);
      spots[person.address] = { x: Math.round(x), y: frontY, pose: "hand", where: "front" };
    });
  }
  for (const person of people) {
    if (spots[person.address]) continue;
    const desk = rugs.flatMap((rug) => rug.desks).find((d) => d.address === person.address);
    spots[person.address] = desk
      ? { x: desk.x + 26, y: desk.y + 18, pose: poseFor(person.status), where: placeKind(person.status) }
      : { x: workX + 20, y: frontY, pose: poseFor(person.status), where: "front" };
  }

  // Where the viewscreen goes: centered over the work area, in the pad above the rooms.
  const bridge = topPad > 0 ? { x: workX, y: GAP, w: workW, h: topPad - 12 } : null;

  return {
    w,
    h,
    bridge,
    contentH,
    lounge,
    coffee,
    stands,
    worldH,
    lift,
    couchSeats: couchCenters,
    shelf,
    usage,
    couch,
    board,
    rugs,
    spots,
    fits,
    frontY,
  };
}
