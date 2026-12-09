// Collapse the office floor so the terminal takes the body. Herdr's
// `layout.resize` sets a node's size (px or weight); that size is a click,
// kept in the layout's state and restored on the next start. The draggable
// split is `office-top` (floor + rail) against `office-work-frame` (the
// terminal). Dragging it cannot go below 24px. The rail is 34px, so pinning
// the top band to the rail is as far up as the split can go while Hire,
// Standup and this control stay on screen. The header is outside that split
// and is left alone.
//
// These helpers are pure: the caller passes the layout tree `layout()`
// returns and applies the resize args with `run("layout.resize", args)`.

export const TOP_ID = "office-top";
export const WORK_ID = "office-work-frame";
// The rail block's height in layouts/office.json. Collapse uses the same px.
export const RAIL_PX = 34;
// A top band this short is the collapsed floor (the rail, or the 24px drag
// minimum if something else pinned it). Taller than the rail plus a little
// slack counts as open, so a drag back down flips the button.
export const COLLAPSED_MAX = RAIL_PX + 8;
export const OPEN_TOP = { weight: 0.9 };
export const OPEN_WORK = { weight: 1 };

export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  const children = Array.isArray(node.children) ? node.children : [];
  for (const child of children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// One of { px } or { weight }, the shape layout.resize takes, or null.
export function spanOf(node) {
  const size = node?.size;
  if (!size || typeof size !== "object") return null;
  if (typeof size.px === "number" && Number.isFinite(size.px) && size.px > 0) return { px: size.px };
  if (typeof size.weight === "number" && Number.isFinite(size.weight) && size.weight > 0) return { weight: size.weight };
  return null;
}

export function floorCollapsed(root) {
  const span = spanOf(findNode(root, TOP_ID));
  return !!span && typeof span.px === "number" && span.px <= COLLAPSED_MAX;
}

// The open split, to put back later. Null when the tree has no top band, or
// when it is already collapsed (that height must not replace the open one).
export function rememberSplit(root) {
  if (floorCollapsed(root)) return null;
  const top = spanOf(findNode(root, TOP_ID));
  if (!top) return null;
  const work = spanOf(findNode(root, WORK_ID));
  return work ? { top, work } : { top };
}

export function collapseArgs() {
  return { id: TOP_ID, px: RAIL_PX };
}

// The rail button is an icon. Up collapses the floor; down brings it back.
// The same words are the hover tooltip and the screen-reader label.
export const COLLAPSE_LABEL = "Collapse office";
export const SHOW_LABEL = "Show office";

export function floorToggleSpec(collapsed) {
  return collapsed
    ? { label: SHOW_LABEL, icon: "mods/office/chevron-down.svg" }
    : { label: COLLAPSE_LABEL, icon: "mods/office/chevron-up.svg" };
}

// A saved top size worth restoring. A collapsed px is not an open floor.
function openTop(span) {
  const clean = spanOf({ size: span });
  if (!clean) return null;
  if (typeof clean.px === "number" && clean.px <= COLLAPSED_MAX) return null;
  return clean;
}

// Resize calls that open the floor. Missing or collapsed memory falls back
// to the layout file's weights (top 0.9, work 1). A saved work size is put
// back as it was, even when it is small: that side is the terminal.
export function expandPlan(saved) {
  const top = openTop(saved?.top) || OPEN_TOP;
  const work = spanOf({ size: saved?.work });
  const plan = [{ id: TOP_ID, ...top }];
  if (work) plan.push({ id: WORK_ID, ...work });
  else if (!openTop(saved?.top)) plan.push({ id: WORK_ID, ...OPEN_WORK });
  return plan;
}
