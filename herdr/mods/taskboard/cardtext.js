// The text of a card for the card view (card.js): `backlog task view <id> --json` -> Markdown. No herdr imports, so
// tests/cardtext.test.mjs runs it in Node.

// outside code fences: [[Note]] and [[Note|text]] (vault links, no link target here) become emphasis, and a line break
// the author typed stays one (Markdown would join the lines)
const STARTS_BLOCK = /^\s*([-*+] |\d+[.)] |#{1,6} |>|\||```|~~~|$)/;
export function tidy(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").trim().split("\n");
  let fenced = false;
  return lines.map((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    const out = line.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, note, label) => `*${(label ?? note).trim()}*`);
    const next = lines[i + 1];
    return next === undefined || !line.trim() || /^\s*(#{1,6} |\|)/.test(line) || STARTS_BLOCK.test(next) ? out : `${out}  `;
  }).join("\n");
}

const checks = (list) => list.map((c) => `- ${c.checked ? "☑" : "☐"} #${c.index} ${tidy(c.text).replace(/\s*\n\s*/g, " ")}`).join("\n");

// the sections a card has, in the order of the web view; empty ones are left out
export function cardSections(t) {
  const ac = t?.acceptanceCriteria ?? [];
  const dod = t?.definitionOfDone ?? [];
  const comments = (t?.comments ?? []).map((c) => {
    const who = [c.author, c.createdAt ?? c.created].filter(Boolean).join(", ");
    return `${who ? `**${who}**\n\n` : ""}${tidy(c.body ?? c.text ?? c.content ?? "")}`;
  });
  return [
    ["Description", tidy(t?.description)],
    [`Acceptance criteria (${ac.filter((c) => c.checked).length}/${ac.length})`, checks(ac)],
    [`Definition of done (${dod.filter((c) => c.checked).length}/${dod.length})`, checks(dod)],
    ["Plan", tidy(t?.implementationPlan)],
    ["Notes", tidy(t?.implementationNotes)],
    ["Comments", comments.join("\n\n---\n\n")],
    ["Final summary", tidy(t?.finalSummary)],
  ].filter(([, text]) => text).map(([title, text]) => ({ title, text }));
}

export const cardMarkdown = (t) => cardSections(t).map((s) => `## ${s.title}\n\n${s.text}`).join("\n\n") || "*This card has no text yet.*";
