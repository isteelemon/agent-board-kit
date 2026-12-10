// Tests the start line the board types into an agent's shell (herdr/mods/taskboard/models.js, TASK-75).
// Run: node tests/models.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/models.test.mjs)
import assert from "node:assert/strict";
import { reviewerRun, runFor, relativePath, settingsArg, startLine, typedKeys, typable } from "../herdr/mods/taskboard/models.js";

// the keys hc keys accepts (checked against a live shell on 2026-12-10); everything typed must be one of these
const KEYS = new Set([..."abcdefghijklmnopqrstuvwxyz0123456789./-'\\=,[]", "space", "enter",
  ..."abcdefghijklmnopqrstuvwxyz".split("").map((c) => `shift+${c}`)]);
const allTypable = (line) => typedKeys(line).every((k) => KEYS.has(k));

const SETTINGS = "C:/git/my-board/usage/settings.json"; // the live board's usage settings (absolute)
const run = { model: "sonnet", effort: "default" };

// relative paths: the cases of the live setup (hc get reports cwd with backslashes and a lowercase drive)
assert.equal(relativePath("c:\\git\\databricks", SETTINGS), "../my-board/usage/settings.json");
assert.equal(relativePath("C:/git/wt/agent-board-kit-task-56", SETTINGS), "../../my-board/usage/settings.json");
assert.equal(relativePath("C:/git/my-board", SETTINGS), "usage/settings.json");
assert.equal(relativePath("c:\\", SETTINGS), "git/my-board/usage/settings.json");
assert.equal(relativePath("C:/git/my-repo/", "C:\\git\\my-board\\usage\\settings.json"), "../my-board/usage/settings.json");
assert.equal(relativePath("C:/git/my-repo", "c:/git/my-board/x.json"), "../my-board/x.json"); // drive paths: any case
assert.equal(relativePath("/home/a/repo", "/home/a/board/usage/settings.json"), "../board/usage/settings.json");
assert.equal(relativePath("/home/A/repo", "/home/a/board/s.json"), "../../a/board/s.json"); // POSIX: case counts
// no relative path
assert.equal(relativePath("D:/work", SETTINGS), null); // another drive
assert.equal(relativePath("relative/dir", SETTINGS), null);
assert.equal(relativePath("C:/git/x/../y", SETTINGS), null);
assert.equal(relativePath(null, SETTINGS), null);
assert.equal(relativePath("C:/git/my-board/usage/settings.json", SETTINGS), null); // the file itself
assert.equal(relativePath("/home/a", "C:/x.json"), null);

// the --settings value
assert.equal(settingsArg(SETTINGS, "c:\\git\\databricks"), "../my-board/usage/settings.json");
assert.equal(settingsArg(SETTINGS, "D:/work"), null); // can't be typed: start without --settings
assert.equal(settingsArg(null, "c:\\git\\databricks"), null);
assert.equal(settingsArg("C:/My Board/usage/settings.json", "C:/git/my-repo"), "'../../My Board/usage/settings.json'");
assert.equal(settingsArg("C:/git/finn_backlog/usage/settings.json", "C:/git/my-repo"), null); // _ has no key
assert.equal(settingsArg("C:/git/o'brien/settings.json", "C:/git/my-repo"), null); // a quote in the path
assert.equal(settingsArg("C:/git/board (1)/settings.json", "C:/git/my-repo"), null); // ( ) have no key

// the start line: the old one held `--settings "C:/..."`, the line that broke the hand-out
assert.equal(typable(`claude --model sonnet --settings "${SETTINGS}"`), false);
assert.equal(typable(`claude --model sonnet --settings ${SETTINGS}`), false); // the colon alone breaks it too
const live = startLine(run, settingsArg(SETTINGS, "c:\\git\\databricks"));
assert.equal(live, "claude --model sonnet --settings ../my-board/usage/settings.json");
assert.ok(typable(live) && allTypable(live));
assert.equal(startLine({ model: "opus", effort: "high" }, null), "claude --model opus --effort high");
const spaced = startLine(run, settingsArg("C:/My Board/usage/settings.json", "C:/git/my-repo"));
assert.ok(typable(spaced) && allTypable(spaced), spaced);

// typed keys: blanks as "space", capitals as shift+<letter>, the rest as itself
assert.deepEqual(typedKeys("a B/."), ["a", "space", "shift+b", "/", "."]);
assert.deepEqual(typedKeys("../My"), [".", ".", "/", "shift+m", "y"]);
assert.ok(!typable("~/x") && !typable("a_b") && !typable("$env:X") && !typable("C:"));

// reviewer round (TASK-84): always Opus, ticket model-* label and chip ignored, effort as for any ticket
const T = (...labels) => ({ id: "TASK-1", labels });
assert.deepEqual(reviewerRun(T("model-haiku"), {}), { model: "opus", effort: "default" });
assert.deepEqual(reviewerRun(T("model-sonnet"), { model: "sonnet" }), { model: "opus", effort: "default" });
assert.deepEqual(reviewerRun(T("model-sonnet", "effort-high"), { model: "haiku", effort: "low" }), { model: "opus", effort: "high" });
assert.deepEqual(reviewerRun(T(), { model: "haiku", effort: "medium" }), { model: "opus", effort: "medium" });
assert.equal(runFor(T("model-haiku"), {}).model, "haiku"); // a pool hand-out is unchanged
assert.equal(startLine(reviewerRun(T("model-haiku"), {}), null), "claude --model opus");

console.log("ok");
