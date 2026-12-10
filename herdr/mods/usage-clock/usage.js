// The usage clock pane (session limit dial and next-shift sign): pure helpers, no herdr calls.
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
