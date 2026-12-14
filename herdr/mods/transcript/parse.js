// Claude Code session transcript (~/.claude/projects/<slug>/<session>.jsonl)
// turned into chat items: prompts, markdown text, thinking, tool calls with
// their results attached. The file only grows, so feed() takes the new tail.

const KEEP = /"type":"(user|assistant|ai-title|system)"/;

export function newTranscript() {
  return { items: [], tools: new Map(), seen: new Set(), title: null, consumed: 0, model: null };
}

// Parse the complete lines of `text` past what was already consumed.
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
  if (r.type === "ai-title" && typeof r.aiTitle === "string") {
    state.title = r.aiTitle;
    return true;
  }
  if (r.isSidechain) return false;
  if (r.uuid && state.seen.has(r.uuid)) return false;
  if (r.uuid) state.seen.add(r.uuid);

  if (r.type === "system") {
    if (r.subtype === "compact_boundary") return push(state, { kind: "divider", id: r.uuid, text: "conversation compacted" });
    return false;
  }
  const msg = r.message || {};
  const content = msg.content;
  if (r.type === "user") {
    if (r.isCompactSummary) return false;
    if (r.isMeta) return false;
    if (typeof content === "string") return prompt(state, r.uuid, content);
    if (!Array.isArray(content)) return false;
    let changed = false;
    const texts = [];
    for (const b of content) {
      if (b.type === "tool_result") {
        const tool = state.tools.get(b.tool_use_id);
        if (tool) {
          tool.result = resultText(b.content);
          tool.error = b.is_error === true;
          tool.done = true;
          changed = true;
        }
      } else if (b.type === "text") texts.push(b.text);
      else if (b.type === "image") texts.push("*[image]*");
    }
    if (texts.length && prompt(state, r.uuid, texts.join("\n\n"))) changed = true;
    return changed;
  }
  if (r.type === "assistant") {
    if (msg.model && msg.model !== "<synthetic>") state.model = msg.model;
    if (!Array.isArray(content)) return false;
    let changed = false;
    content.forEach((b, i) => {
      const id = `${r.uuid}-${i}`;
      if (b.type === "text" && b.text && b.text.trim()) changed = push(state, { kind: "text", id, text: b.text }) || changed;
      else if (b.type === "thinking") changed = push(state, { kind: "thinking", id, text: b.thinking || "" }) || changed;
      else if (b.type === "tool_use") {
        const tool = { kind: "tool", id, toolId: b.id, name: b.name || "tool", input: b.input || {}, result: null, error: false, done: false };
        state.tools.set(b.id, tool);
        changed = push(state, tool) || changed;
      }
    });
    return changed;
  }
  return false;
}

function push(state, item) {
  state.items.push(item);
  return true;
}

// A typed prompt, a slash command, or local command output.
function prompt(state, id, raw) {
  let text = String(raw).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!text) return false;
  if (/^Caveat: The messages below were generated/.test(text)) return false;
  const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(text);
  if (name) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
    return push(state, { kind: "command", id, text: `${name[1].trim()} ${args ? args[1].trim() : ""}`.trim() });
  }
  const out = /<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/.exec(text);
  if (out) {
    const body = out[2].replace(/\u001b\[[0-9;]*m/g, "").trim();
    return body ? push(state, { kind: "note", id, text: body }) : false;
  }
  if (/^\[Request interrupted by user/.test(text)) return push(state, { kind: "note", id, text: "Interrupted" });
  text = text.replace(/<\/?[a-z-]+>/g, "").trim();
  return text ? push(state, { kind: "prompt", id, text }) : false;
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b.type === "text" ? b.text : b.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
}

// Answers view: per turn (a prompt and what follows up to the next prompt) only the prompt and the agent's
// last text message. Thinking, tool calls, in-between text, commands and notes are dropped.
export function answersOnly(items) {
  const out = [];
  let last = null;
  for (const it of items) {
    if (it.kind === "prompt") { out.push(it); last = null; }
    else if (it.kind === "text") {
      if (last) out.splice(out.indexOf(last), 1);
      out.push(it);
      last = it;
    }
  }
  return out;
}

// ---- presentation helpers -------------------------------------------------

const base = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || String(p || "");
const firstLine = (s) => String(s || "").split("\n").find((l) => l.trim()) || "";
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// The one-line label after the tool name.
export function toolSummary(t) {
  const i = t.input || {};
  switch (t.name) {
    case "Bash":
    case "PowerShell":
      return clip(i.description || firstLine(i.command), 120);
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return base(i.file_path || i.notebook_path);
    case "Grep":
      return clip(`${i.pattern || ""}${i.path ? `  in ${base(i.path)}` : ""}`, 120);
    case "Glob":
      return clip(i.pattern || "", 120);
    case "WebFetch":
      return clip(i.url || "", 120);
    case "WebSearch":
      return clip(i.query || "", 120);
    case "Agent":
    case "Task":
      return clip(i.description || "", 120);
    case "Skill":
      return i.skill || "";
    case "TodoWrite":
      return `${(i.todos || []).length} items`;
    default: {
      const v = Object.values(i).find((x) => typeof x === "string" && x.trim());
      return v ? clip(firstLine(v), 120) : "";
    }
  }
}

export function toolLabel(t) {
  const m = /^mcp__(.+?)__(.+)$/.exec(t.name);
  return m ? `${m[2]} (${m[1].replace(/^claude_ai_/, "")})` : t.name;
}

// A fenced block that survives backticks inside it.
export function fence(text, lang = "") {
  const longest = (String(text).match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0);
  const f = "`".repeat(Math.max(3, longest + 1));
  return `${f}${lang}\n${text}\n${f}`;
}

export function capLines(text, n) {
  const lines = String(text || "").split("\n");
  if (lines.length <= n) return { text: lines.join("\n"), more: 0 };
  return { text: lines.slice(0, n).join("\n"), more: lines.length - n };
}

// The expanded body of a tool call, as markdown.
export function toolDetail(t) {
  const i = t.input || {};
  const parts = [];
  if (t.name === "Bash" || t.name === "PowerShell") parts.push(fence(i.command || "", t.name === "Bash" ? "bash" : "powershell"));
  else if (t.name === "Edit") parts.push(diff(i.old_string, i.new_string));
  else if (t.name === "MultiEdit") for (const e of i.edits || []) parts.push(diff(e.old_string, e.new_string));
  else if (t.name === "Write") {
    const c = capLines(i.content, 40);
    parts.push(fence(c.text) + (c.more ? `\n\n*… ${c.more} more lines*` : ""));
  } else if (t.name !== "Read" && t.name !== "TodoWrite" && Object.keys(i).length) {
    parts.push(fence(clip(JSON.stringify(i, null, 2), 3000), "json"));
  }
  if (t.done && t.result) {
    const c = capLines(clip(t.result, 6000), 60);
    const md = t.name === "Agent" || t.name === "Task";
    parts.push((md ? c.text : fence(c.text)) + (c.more ? `\n\n*… ${c.more} more lines*` : ""));
  }
  return parts.join("\n\n");
}

function diff(oldS, newS) {
  const lines = [
    ...String(oldS || "").split("\n").map((l) => `- ${l}`),
    ...String(newS || "").split("\n").map((l) => `+ ${l}`),
  ];
  const c = capLines(lines.join("\n"), 60);
  return fence(c.text, "diff") + (c.more ? `\n\n*… ${c.more} more lines*` : "");
}

export function todoMarkdown(t) {
  return (t.input?.todos || [])
    .map((x) => `- ${x.status === "completed" ? "☑" : x.status === "in_progress" ? "◐" : "☐"} ${x.status === "completed" ? `~~${x.content}~~` : x.content}`)
    .join("\n");
}

export function resultSummary(t) {
  if (!t.done) return "running…";
  const r = String(t.result || "");
  if (t.error) return clip(firstLine(r) || "error", 100);
  const n = r ? r.split("\n").length : 0;
  return n > 1 ? `${n} lines` : clip(firstLine(r), 100);
}

// A Claude Code permission dialog read off the screen: the question and its
// numbered options ("❯ 1. Yes").
export function readDialog(screen) {
  const lines = String(screen || "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const options = [];
  for (const l of lines) {
    const m = /^[\s│|]*(?:[❯›>]\s*)?(\d)\.\s+(.+?)[\s│|]*$/.exec(l);
    if (m) options.push({ key: m[1], label: m[2] });
  }
  const shown = lines.filter((l) => l.trim()).slice(-16).join("\n");
  return { options: options.slice(-6), screen: shown };
}

// The first process id in a command's output (one pid per line), or null.
export function firstPid(stdout) {
  const m = /\d+/.exec(String(stdout ?? ""));
  const n = m ? Number(m[0]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}
