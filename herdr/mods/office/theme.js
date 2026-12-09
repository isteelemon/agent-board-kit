// Office colors and art. Status hues stay on labels and rings. Body colors live
// in identity.js and are chosen to sit apart from these.
//
// Ported palette from herdr-office src/theme.mjs (MIT), retuned for a dark GUI
// floor. The status names and hues match that plugin.
//
// A theme is a folder with a theme.json (see themes/README.md): colors, status
// hues, and optionally its own SVGs for the people and furniture. The built-in
// ones live in mods/office/themes/<id>/, yours in <app home>/office-themes/<id>/.
// This file holds the dark palette (the fallback), the validation, and the
// switch; main.js finds the folders.

const DARK = {
  bg: "#12161d",
  header: "#161b24",
  floor: "#1a2030",
  lounge: "#222838",
  loungeEdge: "#343c52",
  ink: "#e7eef8",
  soft: "#b7c3d4",
  dim: "#7d8ba0",
  faint: "#4a5566",
  line: "#2c3548",
  chip: "#2a3344",
  card: "#1c2433",
  desk: "#6e5438",
  deskFront: "#4a3824",
  screen: "#0c1218",
  bubble: "#3d3420",
  bubbleEdge: "#8a6a32",
  bubbleInk: "#ffe6a8",
  seat: "#2a3344",
  good: "#8ee0a8",
  bad: "#f0a0a0",
  hover: "#3a465c",
  pick: "#33405a",
  input: "#10151c",
  foot: "#0e131a",
  couchBack: "#4a4358",
  couch: "#5c546c",
  couchSeat: "#6a6280",
  couchArm: "#3e384c",
  aft: "#1a1640",
  aftTrim: "#6a5ad0",
  aftGlow: "#7be0c0",
};

const DARK_STATUS = {
  working: "#5ce08a",
  blocked: "#ffc14d",
  idle: "#8b97aa",
  done: "#4fd6e8",
  unsure: "#c48bff",
  shell: "#9fb4c8",
};

// The palette in force. Every module reads C when it draws, never at load, so
// applyTheme can swap the values in place.
export const C = { ...DARK };

export const STATUS = {
  working: { label: "WORKING", fg: DARK_STATUS.working },
  blocked: { label: "NEEDS YOU", fg: DARK_STATUS.blocked },
  idle: { label: "IDLE", fg: DARK_STATUS.idle },
  done: { label: "DONE", fg: DARK_STATUS.done },
  unsure: { label: "UNSURE", fg: DARK_STATUS.unsure },
  shell: { label: "SHELL", fg: DARK_STATUS.shell },
};

export const COLOR_KEYS = Object.keys(DARK);
export const STATUS_KEYS = Object.keys(DARK_STATUS);
// What a lounge machine can serve (the lounge activity it stands in for is coffee).
export const SERVES = ["coffee", "noodles", "cocoa"];

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const PATTERN = /^[a-z0-9*-]{1,40}$/i;

// Themes live in one registry shared across reloads of this module, so every
// view (rail, floor, popups) sees the same list.
const STORE = (globalThis[Symbol.for("herdr-office.themes")] ||= { list: {}, art: { dir: null, rules: [] } });

// A theme.json, checked. Anything wrong is dropped (a bad color falls back to
// the dark one), never thrown: a typo in a theme should not break the office.
// `dir` is where its SVGs are, relative to the app home. Pure.
export function cleanTheme(raw, id, dir) {
  if (!raw || typeof raw !== "object" || !ID.test(String(id))) return null;
  const c = {};
  for (const [key, value] of Object.entries(raw.colors || {})) {
    if (COLOR_KEYS.includes(key) && typeof value === "string" && HEX.test(value)) c[key] = value;
  }
  const s = {};
  for (const [key, value] of Object.entries(raw.status || {})) {
    if (STATUS_KEYS.includes(key) && typeof value === "string" && HEX.test(value)) s[key] = value;
  }
  const assets = (Array.isArray(raw.assets) ? raw.assets : []).filter((a) => typeof a === "string" && PATTERN.test(a));
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 24) : String(id);
  const alpha = Number(raw.scene && raw.scene.rugAlpha);
  const rugAlpha = Number.isFinite(alpha) && alpha >= 0 && alpha <= 1 ? alpha : 1;
  const arrange = raw.scene && ["arc", "bridge"].includes(raw.scene.arrange) ? raw.scene.arrange : "grid";
  const depth = Number(raw.scene && raw.scene.arcDepth);
  const arcDepth = Number.isFinite(depth) && depth >= 0 && depth <= 120 ? depth : 26;
  const mix = raw.scene && raw.scene.roomMix;
  const roomMix = mix && typeof mix.to === "string" && /^#[0-9a-f]{6}$/i.test(mix.to) && Number(mix.amount) > 0 && Number(mix.amount) <= 1 ? { to: mix.to, amount: Number(mix.amount) } : null;
  const props = !(raw.scene && raw.scene.props === false);
  const aft = !!(raw.scene && raw.scene.aft === true);
  // What the lounge's machine serves, and so what a lounger holds after a trip
  // to it: a coffee (the default), a bowl of noodles or a hot cocoa.
  const serves = raw.scene && SERVES.includes(raw.scene.serves) ? raw.scene.serves : "coffee";
  // Words a theme can rename (just the lounge for now): plain text, short.
  const labels = {};
  for (const [key, value] of Object.entries(raw.labels || {})) {
    if (key === "lounge" && typeof value === "string") {
      const clean = value.replace(/[^A-Za-z0-9 '&-]/g, "").trim().slice(0, 20);
      if (clean) labels[key] = clean;
    }
  }
  const flat = (raw.scene && Array.isArray(raw.scene.flat) ? raw.scene.flat : []).filter((r) => typeof r === "string" && /^[a-z]{1,16}$/.test(r));
  // The look menu's colour chips: up to four, for a theme whose art carries
  // colours its palette does not (Cyberpunk's pink lives in its SVGs).
  const swatch = (Array.isArray(raw.swatch) ? raw.swatch : []).filter((v) => typeof v === "string" && HEX.test(v)).slice(0, 4);
  return { id: String(id), name, light: raw.light === true, c, s, assets, rugAlpha, arrange, arcDepth, props, flat, roomMix, aft, serves, labels, swatch, dir: typeof dir === "string" ? dir : null };
}

const ruleOf = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[a-z0-9-]*")}$`, "i");

// Replace the known themes. Dark is always there.
export function registerThemes(list) {
  const next = { dark: { id: "dark", name: "Dark", light: false, c: {}, s: {}, assets: [], dir: null } };
  for (const t of list || []) if (t && t.id && t.id !== "auto") next[t.id] = t;
  if (list && list.find((t) => t && t.id === "dark")) next.dark = { ...next.dark, ...list.find((t) => t.id === "dark"), id: "dark" };
  const before = JSON.stringify(STORE.list);
  STORE.list = next;
  return JSON.stringify(next) !== before;
}

// "auto" first, dark second, then the rest by name.
export function themeIds() {
  const rest = Object.values(STORE.list).filter((t) => t.id !== "dark").sort((a, b) => a.name.localeCompare(b.name)).map((t) => t.id);
  return ["auto", "dark", ...rest];
}
export const themeSpec = (id) => STORE.list[id] || null;
export const themeLabel = (id) => (id === "auto" ? "Match Herdr" : STORE.list[id]?.name || "Dark");
export const hasTheme = (id) => id === "auto" || !!STORE.list[id];

// The app's colors mapped onto ours; anything it lacks keeps the dark value.
export function fromApp(t) {
  if (!t || typeof t !== "object") return null;
  const pick = (...names) => names.map((n) => t[n]).find((v) => typeof v === "string" && HEX.test(v));
  const c = {};
  const set = (key, ...names) => { const v = pick(...names); if (v) c[key] = v; };
  set("bg", "canvas", "background");
  set("header", "chrome", "surface");
  set("floor", "surface", "canvas");
  set("lounge", "raised", "surface");
  set("loungeEdge", "border");
  set("ink", "foreground");
  set("soft", "muted", "foreground");
  set("dim", "dim", "muted");
  set("faint", "border");
  set("line", "border");
  set("chip", "raised");
  set("card", "popover", "surface");
  set("seat", "raised");
  set("hover", "hover");
  set("pick", "selected");
  set("input", "input");
  set("foot", "canvas", "background");
  set("good", "working");
  const s = {};
  for (const [key, name] of [["working", "working"], ["blocked", "blocked"], ["done", "done"], ["idle", "idle"], ["unsure", "unknown"]]) {
    const v = pick(name);
    if (v) s[key] = v;
  }
  return { c, s, assets: [], dir: null };
}

// Put a theme's colors into C and STATUS, and point the art at its folder.
// Returns the id actually used.
export function applyTheme(id, appTheme) {
  let spec = STORE.list[id];
  let used = spec ? id : "dark";
  if (id === "auto") {
    const mapped = fromApp(appTheme);
    spec = mapped || STORE.list.dark;
    used = mapped ? "auto" : "dark";
  }
  spec = spec || STORE.list.dark;
  Object.assign(C, DARK, spec.c);
  for (const key of STATUS_KEYS) STATUS[key].fg = spec.s[key] || DARK_STATUS[key];
  STORE.art = { dir: spec.dir, rules: (spec.assets || []).map(ruleOf), rugAlpha: typeof spec.rugAlpha === "number" ? spec.rugAlpha : 1, arrange: ["arc", "bridge"].includes(spec.arrange) ? spec.arrange : "grid", arcDepth: typeof spec.arcDepth === "number" ? spec.arcDepth : 26, props: spec.props !== false, flat: Array.isArray(spec.flat) ? spec.flat : [], roomMix: spec.roomMix || null, aft: spec.aft === true, serves: SERVES.includes(spec.serves) ? spec.serves : "coffee", labels: spec.labels || {} };
  return used;
}

// A picture for a kind of station: `desk-helm`, `monitor-science`... when the
// theme has one, else its plain `desk` or `monitor`, else null (use the
// stock drawing).
export function roleArt(base, role) {
  if (role && hasArt(`${base}-${role}`)) return art(`${base}-${role}`);
  return hasArt(base) ? art(base) : null;
}

// How the desks are arranged: "grid" (rows), "arc" (a curve) or "bridge" (a starship bridge).
// Desk clutter (mugs, plants, a rubber duck): a theme can clear it.
// Stations drawn as a flat console with no monitor: the live readout is set
// into the console itself (a one-line display in the desk picture's recess).
export const isFlat = (role) => !!role && (STORE.art.flat || []).includes(role);
// Whether the back wall's stations are joined by one long curved panel.
// A word the theme renames (the lounge becomes the Ready Room), or the default.
export const labelFor = (key, fallback) => (STORE.art.labels && STORE.art.labels[key]) || fallback;
export const aftOn = () => STORE.art.aft === true;
export const servesNow = () => (SERVES.includes(STORE.art.serves) ? STORE.art.serves : "coffee");
export const propsOn = () => STORE.art.props !== false;
export const arrangement = () => STORE.art.arrange || "grid";
export const arcDepthNow = () => (typeof STORE.art.arcDepth === "number" ? STORE.art.arcDepth : 26);

// Does the theme bring its own picture of this (a `backdrop`, a `desk`)?
export function hasArt(name) {
  const { dir, rules } = STORE.art;
  return !!dir && rules.some((rule) => rule.test(name));
}

// The stock room tints (rooms.js) are dark blues and greens made for the dark
// theme. A theme can pull them toward its own color: "roomMix": { "to": "#e6ebf5",
// "amount": 0.8 } keeps each room's hue but washes it most of the way to that.
export function roomColor(hex) {
  const mix = STORE.art.roomMix;
  if (!mix || typeof hex !== "string" || !/^#[0-9a-f]{6}/i.test(hex)) return hex;
  const to = [1, 3, 5].map((i) => parseInt(mix.to.slice(i, i + 2), 16));
  const mixed = [1, 3, 5].map((i, k) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - mix.amount) + to[k] * mix.amount));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}${hex.slice(7)}`;
}

// A room's fill, see-through by the theme's rugAlpha so a backdrop shows.
export function rugFill(raw) {
  const fill = roomColor(raw);
  const a = STORE.art.rugAlpha;
  if (typeof fill !== "string" || fill.length !== 7 || !(a < 1)) return fill;
  return `${fill}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
}

// Where a picture comes from: the theme's own folder when it lists that
// name (`ada-sit`, `couch`, `*-type`...), else the stock one.
export function art(name) {
  const { dir, rules } = STORE.art;
  if (dir && rules.some((rule) => rule.test(name))) return `${dir}/${name}.svg`;
  return `mods/office/${name}.svg`;
}

// Punch-clock bucket. The ported clock still says "unknown" for the shelf.
export const statusOf = (name) => STATUS[name] || STATUS.unsure;

export function clockStatus(status) {
  if (status === "unsure") return "unknown";
  if (status === "shell") return "idle";
  if (status === "working" || status === "blocked" || status === "idle" || status === "done" || status === "unknown") {
    return status;
  }
  return "unknown";
}

export function officeStatus(status) {
  if (status === "working" || status === "blocked" || status === "idle" || status === "done" || status === "shell") return status;
  return "unsure";
}

if (!STORE.list.dark) registerThemes([]);
