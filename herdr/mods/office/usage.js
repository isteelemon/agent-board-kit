// The session-limit wall clock and poster (usage clock): pure helpers, no herdr calls.
//
// The data is `<board_dir>/usage/usage.json`, written by board/tools/usage_statusline.py for board-started agents:
//   { written_at, five_hour: { used_percentage, resets_at }, seven_day: { ... } }   (epoch seconds)
// `usageView` turns it into what the office draws. Without fresh data (no agent running) the last value is
// shown greyed with "as of HH:MM"; a window whose reset time has passed shows "–".

export const FRESH_S = 120; // the writer runs every 30 s while an agent runs; older than this = no agent feeding it

export const LEVEL_COLOR = { green: "#5fae6b", yellow: "#d6b04a", red: "#e0594a" };
export const GREY = "#7d8ba0";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function windowOf(raw) {
  const pct = num(raw?.used_percentage), reset = num(raw?.resets_at);
  return pct === null || reset === null ? null : { pct: Math.max(0, Math.min(100, pct)), resetsAt: reset };
}

// usage.json text -> { writtenAt, five, seven } (windows null when absent), or null when unusable
export function parseUsage(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const writtenAt = num(j?.written_at);
  if (writtenAt === null) return null;
  return { writtenAt, five: windowOf(j.five_hour), seven: windowOf(j.seven_day) };
}

export const levelOf = (pct) => (pct < 50 ? "green" : pct < 80 ? "yellow" : "red");

// The wall spot of the pair (clock dial, then the poster), in unscaled units. Twice the TASK-64 size (clock 52,
// poster 54x60): Finn found the live pair too small (decision "Office usage clock", section D, TASK-74).
export const USAGE_SIZE = { clock: 104, gap: 12, posterW: 108, h: 72 }; // h: the neon sign (TASK-74 follow-up)
export const USAGE_WIDTH = USAGE_SIZE.clock + USAGE_SIZE.gap + USAGE_SIZE.posterW;

// The spot between the left wall edge `wallL` and the right one `wallR` at height `top`, centred; null when the
// wall is too narrow for the whole pair (the pair is then hidden, never squeezed).
export function usageSpot(wallL, wallR, top) {
  if (!(wallR - wallL >= USAGE_WIDTH)) return null;
  return { x: Math.round((wallL + wallR) / 2 - USAGE_WIDTH / 2), y: top, ...USAGE_SIZE };
}

export const clockText = (epochS) => {
  const d = new Date(epochS * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

// -> { has, pct (5h, 0-100 or null), color, stale, asOf, shift ("HH:MM" or "–"), week (rounded % or null) }
// `has` false = nothing to show at all (never any data): the caller draws no clock.
export function usageView(usage, nowMs) {
  if (!usage) return { has: false };
  const now = nowMs / 1000;
  const stale = now - usage.writtenAt > FRESH_S;
  const live = (w) => (w && w.resetsAt > now ? w : null);
  const five = live(usage.five), seven = live(usage.seven);
  return {
    has: true,
    pct: five ? five.pct : null,
    color: stale || !five ? GREY : LEVEL_COLOR[levelOf(five.pct)],
    stale,
    asOf: stale ? clockText(usage.writtenAt) : null,
    shift: five ? clockText(five.resetsAt) : "–",
    week: seven ? Math.round(seven.pct) : null,
  };
}
