// Tests the start line the board types into an agent's shell (herdr/mods/taskboard/models.js, TASK-75).
// Run: node tests/models.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/models.test.mjs)
import assert from "node:assert/strict";
import { reviewerRun, runFor, startLine, typedKeys, typable, atPrompt, modelChoices, fixedModel, managerRun } from "../herdr/mods/taskboard/models.js";

// the keys hc keys accepts (checked against a live shell on 2026-12-10); everything typed must be one of these
const KEYS = new Set([..."abcdefghijklmnopqrstuvwxyz0123456789./-'\\=,[]", "space", "enter",
  ..."abcdefghijklmnopqrstuvwxyz".split("").map((c) => `shift+${c}`)]);
const allTypable = (line) => typedKeys(line).every((k) => KEYS.has(k));

const run = { model: "sonnet", effort: "default" };

// the start line: every line the board types must be typable with hc keys (a colon or quote breaks it)
assert.equal(typable('claude --model sonnet --settings "C:/x.json"'), false);
assert.equal(startLine(run), "claude --model sonnet");
assert.equal(startLine({ model: "opus", effort: "high" }), "claude --model opus --effort high");
for (const m of ["sonnet", "opus", "haiku"]) for (const e of ["default", "low", "medium", "high"]) {
  const line = startLine({ model: m, effort: e });
  assert.ok(typable(line) && allTypable(line), line);
}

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
assert.equal(startLine(reviewerRun(T("model-haiku"), {})), "claude --model opus");

// chip menu (TASK-125): the reviewer's model is fixed, so its menu offers no model choice
assert.deepEqual(modelChoices("reviewer"), []);
assert.deepEqual(modelChoices("manager"), []); // the manager runs on Opus too
assert.equal(fixedModel("manager"), "opus");
assert.equal(fixedModel("pool"), null);

// manager's messages round: Opus with its effort label; restarted only when model_now isn't Opus
assert.deepEqual(managerRun({ model_now: "opus" }), { run: { model: "opus", effort: "default" }, restart: false });
assert.deepEqual(managerRun({ model_now: "sonnet", effort: "high" }), { run: { model: "opus", effort: "high" }, restart: true });
assert.equal(managerRun({}).restart, true); // started by hand: no model_now, restarted once
assert.equal(managerRun(undefined).restart, true);
assert.equal(startLine(managerRun({ effort: "low" }).run), "claude --model opus --effort low");
assert.deepEqual(modelChoices("pool"), ["sonnet", "opus", "haiku"]);

// the shell's prompt is back after /exit: only then is the start line typed
for (const t of ["Resume this session with:\nclaude --resume 1\nPS C:\\git\\x>", "PS C:\\git\\x> \n\n\n", "(.venv) PS C:\\x>", "user@pc MINGW64 ~/x (main)\n$ ", "me@mac dir % "])
  assert.ok(atPrompt(t), t);
for (const t of ["", null, "Resume this session with:\nclaude --resume 1", "PS C:\\x> claude --model opus", "> \nweek 6%\n  auto mode on", "week 6%"])
  assert.ok(!atPrompt(t), String(t));

console.log("ok");
