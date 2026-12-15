// Review notes inside herdr. With the mod `file-editor` installed (github.com/stefanoginella/herdr-powertools,
// packages/file-editor; not part of the kit), a note opens in one editor tab, REVIEW_TAB, which every later note
// reuses. Without it the callers fall back to Obsidian (data.js openInObsidian).
import { appHome, panes, readTextFile, run, setShared, spaces } from "herdr";

export const EDITOR = "file-editor";
export const REVIEW_TAB = "Review notes";

export async function hasEditor() {
  try { return (await readTextFile(`${appHome().replace(/\\/g, "/")}/mods/${EDITOR}/mod.json`)) !== null; } catch { return false; }
}

// Whether the note is there (a note too large to read here still counts)
export async function noteExists(path) {
  if (!path) return false;
  try { return (await readTextFile(path)) !== null; } catch { return true; }
}

// The tab is opened without props, so its editor takes requests with `tab: null` (it can't know its tab's id before
// the tab exists). `preview`: the rendered page instead of the source; an editor that doesn't know it shows the source.
export async function openInEditor(path) {
  if (!(await noteExists(path))) return { ok: false, why: `no review note (${path.split("/").slice(-2).join("/")})` };
  const tab = spaces().flatMap((s) => s.tabs ?? [])
    .find((t) => t.name === REVIEW_TAB && panes().some((p) => p.tab === t.id && p.mod === EDITOR));
  setShared(`${EDITOR}.open`, { tab: null, path, on: null, at: Date.now(), preview: true });
  if (tab) run("tab.select", { id: tab.id });
  else run("tab.new", { name: REVIEW_TAB, mod: EDITOR });
  return { ok: true };
}
