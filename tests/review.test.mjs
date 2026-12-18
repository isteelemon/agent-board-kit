// Tests the review outcome on YOUR REVIEW cards (herdr/mods/taskboard/review.js).
// Run: node tests/review.test.mjs
import assert from "node:assert/strict";
import { lastVerdict, noteFacts, outcome, reviewInfo, gist, feedbackItems, feedbackTemplate, feedbackBody, feedbackTitle, withFeedback } from "../herdr/mods/taskboard/review.js";

// the card's notes: the last round's verdict wins, the line after it is the main issue
{
  const notes = "Review: [[TASK-1 review]]. Verdict: Wait for author. Tests fail.\nPicked up again.\n" +
    "Review: [[TASK-1 review]]. Verdict: Approve with suggestions. No blocker; merge is open.";
  assert.deepEqual(lastVerdict(notes), { verdict: "Approve with suggestions", line: "No blocker; merge is open." });
  assert.deepEqual(lastVerdict("Review: [[TASK-2 review]]. Verdict: Approve."), { verdict: "Approve", line: "" });
  assert.deepEqual(lastVerdict("**Verdict: Approve.** All good"), { verdict: "Approve", line: "All good" });
  assert.equal(lastVerdict("no review yet"), null);
  assert.equal(lastVerdict(null), null);
}

// the note: frontmatter verdict, checks for the owner, number of decisions
{
  const note = "---\ntype: review\nverdict: Approve with suggestions\n---\n# T\n\n## Decisions for you\n- Merge? yes\n- Keep 24 h? yes\n\n" +
    "## Impact\ntext\n\n## Checks for you\n```sql\nselect 1\n```\n## Vault\n- x\n";
  assert.deepEqual(noteFacts(note), { verdict: "Approve with suggestions", checks: true, decisions: 2 });
  assert.deepEqual(noteFacts("---\nverdict: Approve\n---\n## Decisions for you\nNone.\n## Checks for you\n- none\n"), { verdict: "Approve", checks: false, decisions: 0 });
  assert.deepEqual(noteFacts("# no frontmatter\n## Decisions for you\n1. Merge?\n2) Install?\n### detail\n- not counted? counted\n"), { verdict: null, checks: false, decisions: 3 });
  assert.deepEqual(noteFacts(null), { verdict: null, checks: false, decisions: 0 });
  assert.deepEqual(noteFacts("---\r\nverdict: \"Approve\"\r\n---\r\n"), { verdict: "Approve", checks: false, decisions: 0 });
}

// the levels
{
  const ac = (...c) => c.map((checked, i) => ({ index: i + 1, text: `AC ${i + 1}`, checked }));
  assert.deepEqual(outcome({ verdict: "Approve", ac: ac(true, true) }), { level: "ok", text: "ready to accept", why: [] });
  assert.equal(outcome({ verdict: "Approve", ac: [] }).level, "ok");
  assert.deepEqual(outcome({ verdict: "Approve", ac: ac(true, false) }), { level: "decide", text: "your call", why: ["1 AC open"] });
  assert.deepEqual(outcome({ verdict: "Approve", checks: true }).why, ["checks for you"]);
  assert.deepEqual(outcome({ verdict: "Approve with suggestions", ac: ac(false), checks: true }).why, ["suggestions", "1 AC open", "checks for you"]);
  assert.equal(outcome({ verdict: "Wait for author", ac: ac(true) }).level, "missing");
  assert.equal(outcome({ verdict: "Request changes" }).level, "missing");
  assert.equal(outcome({ verdict: null }).level, "none");
}

// a whole card: the card's verdict follows the rounds and beats the note's frontmatter; the note adds checks
{
  const task = {
    implementationNotes: "Review: [[TASK-3 review]]. Verdict: Approve. No issues.",
    acceptanceCriteria: [{ index: 1, text: "One\nline", checked: true }],
  };
  const info = reviewInfo(task, "---\nverdict: Wait for author\n---\n## Checks for you\nRun check 1.\n");
  assert.equal(info.verdict, "Approve");
  assert.equal(info.line, "No issues.");
  assert.deepEqual(info.ac, [{ index: 1, text: "One line", checked: true }]);
  assert.equal(info.level, "decide");
  assert.deepEqual(info.why, ["checks for you"]);
  // no verdict on the card: the note's frontmatter counts
  assert.equal(reviewInfo({ implementationNotes: "" }, "---\nverdict: Approve\n---\n").level, "ok");
  assert.equal(reviewInfo({}, null).level, "none");
}

// a "Checks for you (Int)" heading still counts
assert.equal(noteFacts("## Checks for you (Int)\nRun query 1.\n").checks, true);

// the feedback box: an item's gist
assert.equal(gist("1. **Concrete paths.** The skill uses a placeholder."), "Concrete paths");
assert.equal(gist("- Merge the branch? It is ready."), "Merge the branch?");
assert.equal(gist("- Keep it as is. Reason follows."), "Keep it as is");
assert.equal(gist(`- ${"x".repeat(120)}`, 20).length, 20);

// the feedback box: items from the note, decisions first, "None." sections skipped, nested lines ignored
{
  const note = "---\nverdict: Approve with suggestions\n---\n## Issues\n### Blocker\nNone.\n### Should fix\nNone.\n" +
    "### Suggestions\n1. **Rename the helper.** It reads better.\n   - detail, not an item\n2. Add a test.\n\n" +
    "## Decisions for you\n- Merge the branch?\n- Keep the old flag?\n\n## Vault\n- PASS\n";
  const items = feedbackItems(note);
  assert.deepEqual(items, [
    { key: "D1", text: "Merge the branch?" }, { key: "D2", text: "Keep the old flag?" },
    { key: "S1", text: "Rename the helper" }, { key: "S2", text: "Add a test" },
  ]);
  const tpl = feedbackTemplate(items);
  assert.equal(tpl, "D1 Merge the branch? → \nD2 Keep the old flag? → \nS1 Rename the helper → \nS2 Add a test → \n");
  assert.equal(feedbackBody(tpl, items), ""); // nothing answered
  const answered = tpl.replace("D1 Merge the branch? → ", "D1 Merge the branch? → yes").replace("S2 Add a test → ", "S2 Add a test → do it") + "\nAlso fix the typo.";
  assert.equal(feedbackBody(answered, items), "D1 Merge the branch? → yes\nS2 Add a test → do it\n\nAlso fix the typo.");
  assert.deepEqual(feedbackItems(null), []);
  assert.deepEqual(feedbackItems("## Decisions for you\nNone.\n"), []);
  assert.equal(feedbackTemplate([]), "");
}

// the feedback lands as the note's last section, with the note's own line endings
{
  const at = "2026-01-02 10:00";
  assert.equal(feedbackTitle("Alex", at, "sent back"), "Alex feedback (2026-01-02 10:00, sent back)");
  assert.equal(withFeedback("# R\n## Vault\nPASS", { owner: "Alex", at, action: "sent back", body: "D1 → yes\nmore" }),
    "# R\n## Vault\nPASS\n\n## Alex feedback (2026-01-02 10:00, sent back)\nD1 → yes\nmore\n");
  assert.equal(withFeedback("# R\r\n", { owner: "Alex", at, action: "accepted", body: "a\nb" }),
    "# R\r\n\r\n## Alex feedback (2026-01-02 10:00, accepted)\r\na\r\nb\r\n");
}

console.log("review ok");
