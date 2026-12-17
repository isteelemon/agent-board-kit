// Exercise the answers view's actual selector without loading herdr's UI runtime.
// Run: node tests/activeagent.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../herdr/mods/transcript/main.js", import.meta.url), "utf8");
const selector = source.match(/let lastTab = null;[\s\S]*?(?=\/\/ Address of the terminal to show:)/);
assert.ok(selector, "activeAgent selector is present in main.js");
let focus = null;
const activeAgent = runInNewContext(`${selector[0]}\nactiveAgent`, {
  focused: () => focus,
  terminals: () => [
    { address: "t1", status: "idle" },
    { id: "t2", status: "working" },
    { address: "t3", status: "idle" },
    { address: "shell", status: null },
  ],
  panes: () => [
    { tab: "first", terminal: "t1" },
    { tab: "mixed", terminal: null, mod: "file-editor" },
    { tab: "mixed", terminal: "shell" },
    { tab: "mixed", terminal: "t2" },
    { tab: "mixed", terminal: "t3" },
    { tab: "page", terminal: null, mod: "file-editor" },
  ],
});

assert.equal(activeAgent(), null, "no focus or remembered tab means no agent");
focus = { tab: "first", terminal: "t1" };
assert.equal(activeAgent(), "t1", "focused agent wins");
focus = { tab: "mixed", terminal: null };
assert.equal(activeAgent(), "t2", "mod focus on a mixed tab must not retain the previous tab's agent");
focus = null;
assert.equal(activeAgent(), "t2", "absent focus remembers the tab last seen on a mod pane");
focus = { tab: "mixed", terminal: "t3" };
assert.equal(activeAgent(), "t3", "focused agent wins over the first agent in the tab");
focus = { tab: "mixed", terminal: "shell" };
assert.equal(activeAgent(), "t2", "focused non-agent falls back to the tab's first agent");
focus = { tab: "page", terminal: null };
assert.equal(activeAgent(), null, "a tab without agents must not retain another tab's agent");
focus = null;
assert.equal(activeAgent(), null, "absent focus remembers the agent-free tab too");
console.log("activeAgent ok");
