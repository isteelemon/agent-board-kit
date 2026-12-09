// The manager's Claude Code session (~/.claude/projects/<slug>/<session>.jsonl) cut into turns: one typed
// prompt and the answer to it. The answer is the text after the turn's last tool call (the final message),
// or all of the turn's text when it ended in a tool call. The file only grows, so feed() takes the new tail.

const KEEP = /"type":"(user|assistant)"/;
const SHOW_MAX = 40000; // what the panel shows of an answer still in the manager's current session
export const STORE_MAX = 8000; // the copy kept in shared.json (every setShared rewrites the whole file)

export function newSession() {
  return { turns: [], seen: new Set(), consumed: 0 };
}

export function feed(state, text) {
  const end = text.lastIndexOf("\n");
  if (end < state.consumed) return false;
  const chunk = text.slice(state.consumed, end);
  state.consumed = end + 1;
  let changed = false;
  for (const line of chunk.split("\n")) {
    if (!line || !KEEP.test(line)) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (record(state, r)) changed = true;
  }
  return changed;
}

function record(state, r) {
  if (r.isSidechain || r.isMeta || r.isCompactSummary) return false;
  if (r.uuid && state.seen.has(r.uuid)) return false;
  if (r.uuid) state.seen.add(r.uuid);
  const at = r.timestamp ? Date.parse(r.timestamp) || null : null;
  const content = r.message?.content;
  if (r.type === "user") {
    const texts = typeof content === "string" ? [content]
      : Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text) : [];
    const p = promptText(texts.join("\n\n"));
    if (!p) return false;
    state.turns.push({ id: r.uuid || `turn-${state.turns.length}`, prompt: p, at, parts: [], lastTool: -1 });
    return true;
  }
  if (r.type === "assistant" && Array.isArray(content)) {
    const turn = state.turns[state.turns.length - 1];
    if (!turn) return false;
    let changed = false;
    for (const b of content) {
      if (b.type === "text" && b.text && b.text.trim()) { turn.parts.push(b.text); turn.at = at ?? turn.at; changed = true; }
      else if (b.type === "tool_use") { turn.lastTool = turn.parts.length; changed = true; }
    }
    return changed;
  }
  return false;
}

// What the owner (or the board) typed; null for tool results, slash commands and command output.
function promptText(raw) {
  let text = String(raw || "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!text) return null;
  if (/^Caveat: The messages below were generated/.test(text)) return null;
  if (/<command-name>|<local-command-(stdout|stderr)>/.test(text)) return null;
  if (/^\[Request interrupted by user/.test(text)) return null;
  text = text.replace(/<\/?hc\b[^>]*>/g, "").replace(/<\/?[a-z-]+>/g, "").trim();
  return text || null;
}

// The answer of a turn, or "" when it has none yet, cut at `max` characters.
export function answer(turn, max = SHOW_MAX) {
  const tail = turn.parts.slice(Math.max(0, turn.lastTool));
  return cut((tail.length ? tail : turn.parts).join("\n\n").trim(), max);
}

// A stored copy longer than `max` keeps its start and a note where it was cut.
export function cut(text, max = STORE_MAX) {
  const s = String(text || "");
  if (s.length <= max) return s;
  const more = max === STORE_MAX ? " (the panel shows more while the answer is in the manager's current session)" : "";
  return `${s.slice(0, max)}\n\n*… cut at ${max} characters${more}*`;
}

// The live turn with this id, or null when it belongs to an older session.
export function turnById(state, id) {
  return state.turns.find((t) => t.id === id) || null;
}

// The turns whose answer is final: every turn but the newest, and the newest once the agent has stopped.
// Texts are the stored copies (STORE_MAX).
export function finished(state, stopped) {
  const out = [];
  state.turns.forEach((t, i) => {
    if (i === state.turns.length - 1 && !stopped) return;
    const text = answer(t, STORE_MAX);
    if (text) out.push({ id: t.id, prompt: t.prompt, text, at: t.at });
  });
  return out;
}
