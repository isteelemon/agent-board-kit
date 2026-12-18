// Review outcome on the YOUR REVIEW cards: pure rules, no herdr imports (tests/review.test.mjs runs them in Node).
// The reviewer already leaves everything the board needs (manager/REVIEWER.md step 6): the card's notes end with
// "Review: [[TASK-n review]]. Verdict: <verdict>. <one line: the main issue or 'no issues'>." and the vault note has
// `verdict:` in its frontmatter plus the sections "Decisions for you" and, when the owner must run something first,
// "Checks for you". Nothing new is asked of the reviewer.
//
// The levels, in the order a card can fall:
//   missing  a verdict that is no approval (e.g. "Wait for author"): something big is missing
//   decide   "Approve with suggestions", AC still open, or checks the owner runs before accepting: the owner's call
//   ok       "Approve", every AC ticked (or none), no checks for the owner: ready to accept as it is
//   none     no verdict at all (nobody reviewed it, or the note line is missing)

export const LEVELS = ["missing", "decide", "ok", "none"];
export const LEVEL_TEXT = { missing: "missing", decide: "your call", ok: "ready to accept", none: "no review" };

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// the last "Verdict: <verdict>. <line>" in the card's notes (a reworked card has one per round) -> { verdict, line } | null
export function lastVerdict(notes) {
  const re = /Verdict:\s*\**\s*([A-Za-z][A-Za-z ]*?)\s*\**\s*\.\**(?:[ \t]+([^\n]*))?/g;
  let m, last = null;
  while ((m = re.exec(String(notes ?? ""))) !== null) last = { verdict: clean(m[1]), line: clean(m[2]) };
  return last;
}

// a Markdown section's body ("## Checks for you" up to the next heading of that level or higher); null when absent
function section(text, title) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => new RegExp(`^#{2,6}\\s+${title}(?:\\s*\\([^)]*\\))?\\s*:?\\s*$`, "i").test(l)); // "Checks for you (Int)" too
  if (start < 0) return null;
  const depth = /^#+/.exec(lines[start])[0].length;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    const h = /^(#+)\s/.exec(l);
    if (h && h[1].length <= depth) break;
    body.push(l);
  }
  return body.join("\n").trim();
}

// the review note -> { verdict (frontmatter) | null, checks: the owner runs something first, decisions: count of
// the "Decisions for you" items }. A missing note (null) gives no facts.
export function noteFacts(text) {
  if (text == null) return { verdict: null, checks: false, decisions: 0 };
  const s = String(text).replace(/\r\n/g, "\n");
  const fm = /^---\n([\s\S]*?)\n---/.exec(s);
  const v = fm ? /^verdict:\s*(.+)$/m.exec(fm[1]) : null;
  const checks = section(s, "Checks for you");
  const decisions = section(s, "Decisions for you");
  const none = (b) => !b || /^(none|nothing|-|n\/a)\.?$/i.test(b.replace(/^[-*]\s*/, "").trim());
  return {
    verdict: v ? clean(v[1].replace(/^["']|["']$/g, "")) : null,
    checks: !none(checks),
    decisions: none(decisions) ? 0 : (decisions.match(/^\s*(?:[-*]|\d+[.)])\s+/gm) ?? []).length,
  };
}

const approves = (v) => /^approve\b/i.test(v ?? "");
const plain = (v) => /^approve\.?$/i.test(v ?? "");

// -> { level, text, why: [short reasons] }. verdict: from the card's notes first (it follows the rounds), else the
// note's frontmatter. ac: the card's acceptance criteria ({checked}).
export function outcome({ verdict, ac = [], checks = false }) {
  const open = ac.filter((c) => !c.checked).length;
  const why = [];
  let level;
  if (!verdict) level = "none";
  else if (!approves(verdict)) level = "missing";
  else {
    if (!plain(verdict)) why.push("suggestions");
    if (open) why.push(`${open} AC open`);
    if (checks) why.push("checks for you");
    level = why.length ? "decide" : "ok";
  }
  return { level, text: LEVEL_TEXT[level], why };
}

// ---- the owner's feedback box (Send back on a YOUR REVIEW card) -------------------------------------------------
// The box is prefilled with what the review asks of the owner, one line each: "D1 <decision> → ", "F1 <should fix> → ",
// "S1 <suggestion> → ". The owner answers after the arrow and may add free text. Lines left unanswered are dropped,
// and the rest is appended to the review note as "## <owner> feedback (<time>, <action>)": the worker of a rework
// round reads it there (the card only points to it, it carries no business context).

export const ARROW = "→";
const ITEM_SECTIONS = [["D", "Decisions for you"], ["F", "Should fix"], ["S", "Suggestions"]];
const NONE = /^(none|nothing|-|n\/a)\.?$/i;

// a list item's first line, cut to its gist: a leading **bold** phrase, else the first sentence (a question keeps "?")
export function gist(line, max = 90) {
  let s = clean(String(line ?? "").replace(/^\s*(?:[-*]|\d+[.)])\s+/, ""));
  const bold = /^\*\*(.+?)\*\*/.exec(s);
  if (bold) s = bold[1].replace(/[.:]\s*$/, "");
  else {
    s = s.replace(/\*\*/g, "");
    const end = /[.?!](?=\s|$)/.exec(s);
    if (end) s = s.slice(0, end.index + (end[0] === "?" ? 1 : 0));
  }
  s = s.trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

// the review note -> [{ key: "D1", text }]: decisions, should-fix items and suggestions, in that order
export function feedbackItems(noteText) {
  const items = [];
  for (const [k, title] of ITEM_SECTIONS) {
    const body = section(noteText, title);
    if (!body || NONE.test(body.trim())) continue;
    let n = 0;
    for (const l of body.split("\n")) {
      if (!/^(?:[-*]|\d+[.)])\s+/.test(l)) continue; // list items only, at the section's own level
      const text = gist(l);
      if (text && !NONE.test(text)) items.push({ key: `${k}${++n}`, text });
    }
  }
  return items;
}

const itemLine = (it) => `${it.key} ${it.text} ${ARROW} `;
// the box's starting text
export const feedbackTemplate = (items) => (items.length ? `${items.map(itemLine).join("\n")}\n` : "");

// what the owner wrote: unanswered item lines dropped, the rest trimmed; "" when nothing is left
export function feedbackBody(text, items = []) {
  const keys = new Set(items.map((it) => it.key));
  return String(text ?? "").replace(/\r\n/g, "\n").split("\n")
    .filter((l) => {
      const m = /^(\w+)\s.*→\s*$/.exec(l);
      return !(m && keys.has(m[1]));
    })
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const feedbackTitle = (owner, at, action) => `${owner} feedback (${at}, ${action})`;

// the note with the owner's feedback appended as its last section (keeps the note's line endings)
export function withFeedback(noteText, { owner, at, action, body }) {
  const text = String(noteText ?? "");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lead = text === "" || text.endsWith(nl) ? "" : nl;
  return `${text}${lead}${nl}## ${feedbackTitle(owner, at, action)}${nl}${body.split("\n").join(nl)}${nl}`;
}

// everything a YOUR REVIEW card shows, from the card (`backlog task view --json`) and its note text (null = none)
export function reviewInfo(task, noteText) {
  const fromCard = lastVerdict(task?.implementationNotes);
  const facts = noteFacts(noteText);
  const verdict = fromCard?.verdict ?? facts.verdict;
  const ac = (task?.acceptanceCriteria ?? []).map((c) => ({ index: c.index, text: clean(c.text), checked: !!c.checked }));
  return { verdict, line: fromCard?.line ?? "", ac, decisions: facts.decisions, checks: facts.checks, ...outcome({ verdict, ac, checks: facts.checks }) };
}
