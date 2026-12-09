// Archived spaces. Archiving puts a space's tabs away (tab.settle) and the
// office stops drawing it; its terminals keep running, so restoring it brings
// everything back as it was. After ARCHIVE_DAYS the floor closes it for good.
//
// The list is shared state ("office.archive": [{ id, name, at }]) so the
// picker popup and the floor agree; the floor keeps it in local storage
// (ARCHIVE_STORE). These helpers are pure: the caller passes the list, the
// spaces and the time. Nothing here reads the wall clock.

export const ARCHIVE_DAYS = 30;
export const DAY_MS = 86400000;
export const ARCHIVE_STORE = "office.archive.v1";

// One entry per space id. A stored list can mention an id twice (a bad write);
// the newest `at` is the archive that counts. When those timestamps tie, the
// copy that still has `closing` wins so a retry is not forgotten.
function preferEntry(prev, next) {
  if (next.at !== prev.at) return next.at > prev.at ? next : prev;
  const nextClosing = Number.isFinite(next.closing);
  const prevClosing = Number.isFinite(prev.closing);
  if (nextClosing !== prevClosing) return nextClosing ? next : prev;
  return next;
}

export function archiveList(value) {
  if (!Array.isArray(value)) return [];
  const byId = new Map();
  for (const entry of value) {
    if (!entry || typeof entry.id !== "string" || !Number.isFinite(entry.at)) continue;
    const prev = byId.get(entry.id);
    byId.set(entry.id, prev ? preferEntry(prev, entry) : entry);
  }
  return [...byId.values()];
}

export function archivedIds(list) {
  return new Set(archiveList(list).map((e) => e.id));
}

export function withArchived(list, space, now) {
  const rest = archiveList(list).filter((e) => e.id !== space.id);
  return [...rest, { id: space.id, name: space.name || "", at: now }];
}

export function without(list, id) {
  return archiveList(list).filter((e) => e.id !== id);
}

// Whole days until it is deleted, never below 0. The limit is
// `at + ARCHIVE_DAYS * DAY_MS` (30 spans of 24h), not a calendar date.
export function daysLeft(entry, now) {
  return Math.max(0, Math.ceil((entry.at + ARCHIVE_DAYS * DAY_MS - now) / DAY_MS));
}

// How long to wait before trying an expired close again.
export const RETRY_MS = 60000;

// What the floor should do this tick:
// - wake: an agent there needs you, so it comes back. This wins over expiry.
// - expire: past the limit, all its tabs still put away: close it now. The
//   entry stays (marked `closing`) until the space is really gone, so a close
//   that fails is tried again after RETRY_MS.
// - deleted: a space we were closing is gone, so it is safe to say so.
// - keep: the list that remains. Spaces gone for other reasons drop out, and
//   so does an expired entry whose space has a tab showing again: that is not
//   the space that was archived any more, so it is never closed.
export function sweep(list, spaces, agents, now) {
  const live = new Map((spaces || []).map((s) => [s.id, s]));
  const asking = new Set((agents || []).filter((a) => a.status === "blocked").map((a) => a.space));
  const expire = [];
  const wake = [];
  const deleted = [];
  const keep = [];
  for (const entry of archiveList(list)) {
    const space = live.get(entry.id);
    if (!space) {
      if (entry.closing) deleted.push(entry);
      continue;
    }
    if (asking.has(entry.id)) wake.push(entry);
    else if (now < entry.at + ARCHIVE_DAYS * DAY_MS) keep.push(entry);
    else if (!(space.tabs || []).every((t) => t.settled)) continue;
    else if (entry.closing && now - entry.closing < RETRY_MS) keep.push(entry);
    else {
      const closing = { ...entry, closing: now };
      expire.push(closing);
      keep.push(closing);
    }
  }
  return { expire, wake, deleted, keep };
}

const LAST_NOTICE = { title: "Can't archive the last space", body: "Make another space first." };

function deletedNotice(entry) {
  return { title: "Archived space deleted", body: `${entry.name || "A space"} was archived ${ARCHIVE_DAYS} days ago.` };
}

function wakeNotice(entry) {
  return { title: "Back from the archive", body: `Someone in ${entry.name || "an archived space"} needs you.` };
}

// Archive one space. The last space still on the floor is refused. An active
// space is left first (showing a tab would undo the settle). A second archive
// of the same id replaces the entry instead of adding another. `now` is the
// clock; nothing here reads Date.
export function planArchive(list, spaces, id, now) {
  const all = spaces || [];
  const space = all.find((s) => s.id === id);
  const kept = archiveList(list);
  if (!space) return { ok: false, notice: null, list: kept, commands: [] };
  const hidden = archivedIds(kept);
  const others = all.filter((s) => s.id !== id && !hidden.has(s.id));
  if (!others.length) return { ok: false, notice: LAST_NOTICE, list: kept, commands: [] };
  const commands = [];
  if (space.active) commands.push({ name: "space.select", args: { id: others[0].id } });
  for (const tab of space.tabs || []) commands.push({ name: "tab.settle", args: { id: tab.id } });
  return { ok: true, notice: null, list: withArchived(kept, space, now), commands };
}

// Bring one archived space back. Tabs are unsettled from the live space (not
// from a copy taken at archive time), then it is selected. Matched by id, so
// another space with the same name is left alone.
export function planRestore(list, spaces, id) {
  const space = (spaces || []).find((s) => s.id === id);
  const commands = [];
  for (const tab of space?.tabs || []) commands.push({ name: "tab.unsettle", args: { id: tab.id } });
  commands.push({ name: "space.select", args: { id } });
  return { list: without(list, id), commands };
}

// The floor tick: the same commands and notices Office.sweepArchive runs.
// `changed` is false when the kept list is the one already stored, so a tick
// that is not near an expiry does not rewrite shared state.
export function planSweep(list, spaces, agents, now) {
  const cleaned = archiveList(list);
  if (!cleaned.length) return { list: cleaned, commands: [], notices: [], changed: false };
  const { expire, wake, deleted, keep } = sweep(cleaned, spaces, agents, now);
  const live = new Map((spaces || []).map((s) => [s.id, s]));
  const commands = [];
  const notices = [];
  for (const entry of expire) commands.push({ name: "space.close", args: { id: entry.id, confirmed: true } });
  for (const entry of deleted) notices.push(deletedNotice(entry));
  for (const entry of wake) {
    const space = live.get(entry.id);
    for (const tab of space?.tabs || []) commands.push({ name: "tab.unsettle", args: { id: tab.id } });
    notices.push(wakeNotice(entry));
  }
  const changed = JSON.stringify(keep) !== JSON.stringify(cleaned);
  return { list: changed ? keep : cleaned, commands, notices, changed };
}

// What the floor reads on startup. `text` is the raw local-storage string
// (null when the key is missing). Shared state wins when it is already a
// list; otherwise a stored array is loaded. Bad JSON and non-arrays become
// an empty list and do not throw.
export function loadArchive(text, sharedValue) {
  let parsed = null;
  if (typeof text === "string" && text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  const snapshot = JSON.stringify(archiveList(parsed));
  if (!Array.isArray(sharedValue) && Array.isArray(parsed)) {
    return { list: archiveList(parsed), snapshot, replace: true };
  }
  return {
    list: Array.isArray(sharedValue) ? archiveList(sharedValue) : [],
    snapshot,
    replace: false,
  };
}

// Null when storage already holds this list. Otherwise the value to write
// and the snapshot to compare on the next tick.
export function persistArchive(list, snapshot) {
  const next = JSON.stringify(archiveList(list));
  if (next === snapshot) return null;
  return { value: JSON.parse(next), snapshot: next };
}
