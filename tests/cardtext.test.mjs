// Tests the card view's text (herdr/mods/taskboard/cardtext.js).
// Run: node tests/cardtext.test.mjs
import assert from "node:assert/strict";
import { tidy, cardSections, cardMarkdown } from "../herdr/mods/taskboard/cardtext.js";

// vault links become emphasis, not in code fences
assert.equal(tidy("see [[My note]] and [[My note|this]]"), "see *My note* and *this*");
assert.equal(tidy("```\n[[x]]\na\n```"), "```\n[[x]]\na\n```");
// typed line breaks stay; lists, headings, tables and paragraphs are left alone
assert.equal(tidy("Branch: a\r\nWorktree: b"), "Branch: a  \nWorktree: b");
assert.equal(tidy("Done:\n- a\n- b"), "Done:\n- a\n- b");
assert.equal(tidy("a\n\nb"), "a\n\nb");
assert.equal(tidy("# T\ntext"), "# T\ntext");
assert.equal(tidy("| a |\n| - |"), "| a |\n| - |");
assert.equal(tidy(null), "");

// sections: empty ones are left out, criteria show their state
{
  const t = {
    description: "Text", acceptanceCriteria: [{ index: 1, text: "One", checked: true }, { index: 2, text: "Two\nlines", checked: false }],
    definitionOfDone: [], implementationPlan: null, implementationNotes: "Note", comments: [], finalSummary: null,
  };
  assert.deepEqual(cardSections(t), [
    { title: "Description", text: "Text" },
    { title: "Acceptance criteria (1/2)", text: "- ☑ #1 One\n- ☐ #2 Two lines" },
    { title: "Notes", text: "Note" },
  ]);
  assert.ok(cardMarkdown(t).startsWith("## Description\n\nText\n\n## Acceptance criteria (1/2)"));
}
assert.deepEqual(cardSections(null), []);
assert.equal(cardMarkdown({}), "*This card has no text yet.*");
console.log("cardtext: ok");
