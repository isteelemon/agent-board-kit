// Tests the "+ Agent" form rules (herdr/mods/taskboard/newagent.js, TASK-124).
// Run: node tests/newagent.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/newagent.test.mjs)
import assert from "node:assert/strict";
import { ownModel, roleAllowed, withApp, formTag, cleanFolder, folderChoices, newForm, formProblem, effectiveCount, tabArgs, labelPlan, appeared, previousHolders } from "../herdr/mods/taskboard/newagent.js";
import { typable } from "../herdr/mods/taskboard/models.js";

assert.equal(cleanFolder("\\\\?\\C:\\work\\repo\\"), "C:/work/repo");
assert.equal(cleanFolder("C:/"), "C:/");
assert.equal(cleanFolder(null), "");
assert.deepEqual(folderChoices("C:/work", ["c:\\work", "C:/other", null, ""]), ["C:/work", "C:/other"]);
assert.deepEqual(folderChoices(null, ["C:/a"]), ["C:/a"]);

const f = newForm("C:/work");
assert.deepEqual(f, { folder: "C:/work", app: "claude-code", role: "yes", model: "sonnet", effort: "default", count: 1 });
assert.equal(formProblem(f), null);
assert.match(formProblem({ ...f, folder: " " }), /folder/);
assert.match(formProblem({ ...f, model: "gpt" }), /model/);
// count: 1-4 for pool and off; reviewer and manager always start one
assert.equal(effectiveCount({ ...f, count: 4 }), 4);
assert.equal(effectiveCount({ ...f, role: "", count: 3 }), 3);
assert.equal(effectiveCount({ ...f, role: "reviewer", count: 4 }), 1);
assert.equal(effectiveCount({ ...f, role: "manager", count: 2 }), 1);
assert.equal(effectiveCount({ folder: "C:/work", role: "yes" }), 1); // a form without count
assert.equal(formProblem({ ...f, count: 4 }), null);
assert.match(formProblem({ ...f, count: 9 }), /count/);
assert.equal(formProblem({ ...f, role: "manager", count: 9 }), null); // ignored for the manager

assert.deepEqual(tabArgs(f).argv, ["powershell", "-NoExit", "-Command", "claude --model sonnet"]);
assert.equal(tabArgs({ ...f, model: "haiku", effort: "high" }).argv[3], "claude --model haiku --effort high");
assert.equal(tabArgs({ ...f, role: "reviewer", model: "haiku" }).argv[3], "claude --model opus"); // reviewer: always Opus
assert.equal(tabArgs({ ...f, role: "manager", model: "sonnet", effort: "high" }).argv[3], "claude --model opus --effort high"); // manager too
assert.deepEqual(labelPlan({ ...f, role: "manager", model: "sonnet" }), [["pickup", "manager"], ["model", "opus"], ["effort", ""], ["model_now", "opus"]]);
assert.ok(typable(tabArgs({ ...f, effort: "medium" }).argv[3])); // later restarts type the same shape

assert.deepEqual(labelPlan(f), [["pickup", "yes"], ["model", ""], ["effort", ""], ["model_now", "sonnet"]]);
assert.deepEqual(labelPlan({ ...f, role: "manager", model: "opus", effort: "low" }), [["pickup", "manager"], ["model", "opus"], ["effort", "low"], ["model_now", "opus"]]);

// OpenCode explicitly starts on GPT Sol, gets only its role, and can't be reviewer or manager
const oc = withApp({ ...f, model: "opus", effort: "high" }, "opencode");
assert.equal(formProblem(oc), null);
assert.ok(ownModel(oc) && !ownModel(f) && !ownModel({ folder: "C:/work", role: "yes" })); // a form without supplier = Claude
assert.deepEqual(tabArgs(oc).argv, ["powershell", "-NoExit", "-Command", "opencode --model bchat/gpt-6.1-sol"]);
assert.equal(tabArgs({ ...oc, model: "sonnet", effort: "low" }).argv[3], "opencode --model bchat/gpt-6.1-sol");
assert.deepEqual(labelPlan(oc), [["pickup", "yes"]]);
assert.deepEqual(labelPlan({ ...oc, role: "" }), [["pickup", ""]]);
assert.equal(effectiveCount({ ...oc, count: 3 }), 3);
assert.equal(withApp({ ...f, role: "manager" }, "opencode").role, "yes"); // falls back to Pool
assert.equal(withApp({ ...f, role: "" }, "opencode").role, ""); // Off stays Off
assert.equal(withApp({ ...f, role: "manager" }, "claude-code").role, "manager");
assert.ok(!roleAllowed(oc, "reviewer") && roleAllowed(oc, "yes") && roleAllowed(f, "reviewer"));
assert.match(formProblem({ ...oc, role: "reviewer" }), /Opus/);
assert.match(formProblem({ ...f, app: "nope" }), /supplier/);
assert.equal(tabArgs(withApp(oc, "claude-code")).argv[3], "claude --model opus --effort high"); // back to Claude keeps the picks
assert.equal(formTag(oc), "Pool, OpenCode, bchat/gpt-6.1-sol");
assert.equal(formTag({ ...f, effort: "high" }), "Pool, sonnet · high");

assert.equal(appeared(new Set(["a"]), [{ address: "a" }, { address: "b" }]).address, "b");
assert.equal(appeared(new Set(["a"]), [{ address: "a" }]), null);
const list = [{ address: "a", role: "manager" }, { address: "b", role: "reviewer" }, { address: "c", role: "pool" }];
assert.deepEqual(previousHolders(list, "manager", "z").map((x) => x.address), ["a"]);
assert.deepEqual(previousHolders(list, "manager", "a"), []);
assert.deepEqual(previousHolders(list, "yes", "z"), []);
console.log("newagent ok");
