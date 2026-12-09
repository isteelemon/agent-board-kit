// What an agent is allowed to do: hire helpers, talk to other agents.
//
// Stored as labels on the agent's own terminal (hc label), so the agent can
// read them (hc get $HC_TERMINAL_ID), every Herdr client sees the same values,
// and they survive a window restart. Herdr has no permission system for
// `hc run` or `hc send`, so these labels do not block anything by themselves:
// the office tells the agent (instructions, a notice on change) and watches
// what it does (helpers started against the rules are flagged, or ended).
// Since anything can write those labels, the office also keeps its own
// record of what the person set on the card, and never counts more than that.
// See docs/plans/agent-hire-and-talk.md.

export const LABEL = {
  hire: "office.hire",
  max: "office.hire_max",
  talk: "office.talk",
  // On a helper: the person kept it although its parent may not hire.
  allowed: "office.allowed",
};

export const HIRE = ["off", "helpers"];
export const TALK = ["off", "family", "space", "all"];
export const MAX_DEFAULT = 2;
export const MAX_LIMIT = 6;

export const TALK_WORDS = {
  off: "Nobody (reports to its parent only)",
  family: "Its parent and helpers",
  space: "Agents in its space",
  all: "Any agent",
};

// The permissions in a terminal's labels, with defaults: off, off, 2.
export function readPerms(labels) {
  const l = labels || {};
  const hire = HIRE.includes(l[LABEL.hire]) ? l[LABEL.hire] : "off";
  const talk = TALK.includes(l[LABEL.talk]) ? l[LABEL.talk] : "off";
  const n = Number.parseInt(l[LABEL.max], 10);
  const max = Number.isInteger(n) && n >= 1 ? Math.min(MAX_LIMIT, n) : MAX_DEFAULT;
  return { hire, talk, max };
}

// What the person set on the card, per terminal. The office keeps its own
// record (local storage, keyed by address and the terminal's created_ms),
// because any program can write the labels with hc label, including an
// agent granting itself more. A record is { created, hire, max, talk } for
// an agent, and { created, allowed: true } for a helper the person kept.
// Returns the record for terminal `t`, or null when the card never set one
// (or the address now belongs to a newer terminal).
export function cardRecord(grants, t) {
  const g = grants && t && grants[t.address];
  if (!g || typeof g !== "object") return null;
  if (g.created != null && t.created_ms != null && g.created !== t.created_ms) return null;
  return g;
}

// A record for the card's choice `perms` on terminal `t`.
export function recordFor(t, perms, extra) {
  return { created: t && t.created_ms != null ? t.created_ms : null, hire: perms.hire, max: perms.max, talk: perms.talk, ...(extra || {}) };
}

const lower = (list, a, b) => (list.indexOf(a) <= list.indexOf(b) ? a : b);

// The permissions in force for a terminal: its labels, but never more than
// the card set (no record means everything off). A label that asks for less
// than the card is honoured. `extra` lists, in words, what the labels give
// beyond the card: a grant made outside the card, which the office does not
// count until the person keeps it.
export function settle(labels, record) {
  const said = readPerms(labels);
  const set = record ? readPerms({ [LABEL.hire]: record.hire, [LABEL.max]: String(record.max), [LABEL.talk]: record.talk }) : readPerms({});
  const perms = {
    hire: lower(HIRE, said.hire, set.hire),
    talk: lower(TALK, said.talk, set.talk),
    max: Math.min(said.max, set.max),
  };
  const extra = [];
  if (HIRE.indexOf(said.hire) > HIRE.indexOf(set.hire)) extra.push(`hire up to ${said.max}`);
  else if (said.hire !== "off" && said.max > set.max) extra.push(`up to ${said.max} helpers`);
  if (TALK.indexOf(said.talk) > TALK.indexOf(set.talk)) extra.push(`talk to ${TALK_WORDS[said.talk].toLowerCase()}`);
  return { perms, said, extra };
}

// Helpers started against their parent's permissions, from a terminals()
// snapshot. Returns Map helperAddress -> reason. A parent with hire off may
// have none; one with hire on may have up to max live helpers, oldest first.
// A helper the person kept is never flagged.
//
// Without `grants` the labels are taken at their word (office.allowed=1 on a
// helper means kept). With the card's records, a parent's permissions are
// the settled ones, and a helper counts as kept only if the card kept it, so
// an agent cannot hire by labelling itself or its helpers.
export function violations(terminals, grants) {
  const list = (terminals || []).filter((t) => t && t.address);
  const byAddress = new Map(list.map((t) => [t.address, t]));
  const kids = new Map();
  for (const t of list) {
    if (!t.parent || (t.state && t.state !== "live")) continue;
    if (!kids.has(t.parent)) kids.set(t.parent, []);
    kids.get(t.parent).push(t);
  }
  const kept = (c) => (grants
    ? !!(cardRecord(grants, c) || {}).allowed
    : (c.labels || {})[LABEL.allowed] === "1");
  const out = new Map();
  for (const [parent, children] of kids) {
    const p = byAddress.get(parent);
    const said = readPerms(p?.labels);
    const perms = grants ? settle(p?.labels, cardRecord(grants, p)).perms : said;
    const counted = children
      .filter((c) => !kept(c))
      .sort((a, b) => (a.created_ms || 0) - (b.created_ms || 0) || String(a.address).localeCompare(String(b.address)));
    counted.forEach((c, i) => {
      if (perms.hire === "off") {
        out.set(c.address, said.hire === "off" ? "its parent may not hire" : "its parent's hire switch was set outside the card");
      } else if (i >= perms.max) {
        out.set(c.address, i < said.max ? `over its parent's limit of ${perms.max} (a higher limit was set outside the card)` : `over its parent's limit of ${perms.max}`);
      }
    });
  }
  return out;
}

// First run with this record: what the card would have set, read from the
// labels as they are now, so agents set up before the record existed keep
// their permissions. Only terminals with office.* labels get a record.
export function seedGrants(terminals) {
  const out = {};
  for (const t of terminals || []) {
    if (!t || !t.address) continue;
    const l = t.labels || {};
    if (l[LABEL.allowed] === "1") out[t.address] = { created: t.created_ms != null ? t.created_ms : null, allowed: true };
    if (l[LABEL.hire] != null || l[LABEL.talk] != null || l[LABEL.max] != null) {
      out[t.address] = recordFor(t, readPerms(l), out[t.address] ? { allowed: true } : null);
    }
  }
  return out;
}

// Records for terminals that are gone (or whose address was reused) are
// dropped. Returns the same object when nothing changed.
export function pruneGrants(grants, terminals) {
  const list = (terminals || []).filter((t) => t && t.address);
  if (!grants || !list.length) return grants;
  const byAddress = new Map(list.map((t) => [t.address, t]));
  let changed = false;
  const out = {};
  for (const [address, g] of Object.entries(grants)) {
    if (cardRecord(grants, byAddress.get(address))) out[address] = g;
    else changed = true;
  }
  return changed ? out : grants;
}

// The one-off notice an agent gets when a switch changes, or null when
// nothing worth telling it changed.
export function noticeText(before, after) {
  const lines = [];
  if (before.hire !== after.hire || (after.hire !== "off" && before.max !== after.max)) {
    lines.push(after.hire === "off"
      ? "You may no longer start helper agents. Do not start new ones; finish or end the ones you have."
      : `You may now start up to ${after.max} helper agents with: hc run --bg --name <short-name> <agent> "<task>". Ask each to report with hc send $HC_TERMINAL_ID.`);
  }
  if (before.talk !== after.talk) {
    lines.push(after.talk === "off"
      ? "You may no longer message other agents, except to report to your parent."
      : `You may now message ${TALK_WORDS[after.talk].toLowerCase()} with: hc send <address> "<message>".`);
  }
  if (!lines.length) return null;
  return `<hc from="office">${lines.join(" ")} Your permissions are the office.* labels in: hc get $HC_TERMINAL_ID</hc>`;
}

// What the card says is in force, never more than is true: these labels are
// read by the agent (asked) and, for hiring, checked by the office (watched).
export function inForce(perms, enforce) {
  const hire = perms.hire === "off"
    ? "Hiring: asked not to; new helpers are " + (enforce === "end" ? "ended." : "flagged.")
    : `Hiring: up to ${perms.max}; extras are ` + (enforce === "end" ? "ended." : "flagged.");
  const talk = perms.talk === "off"
    ? "Talking: asked not to (messages cannot be watched)."
    : "Talking: allowed (messages cannot be watched).";
  return `${hire} ${talk}`;
}
