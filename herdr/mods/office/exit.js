// What Exit agent does to a desk agent. Pure: the caller passes the person
// (looked up fresh by address) and spaces().
//
// - pane: close its pane (pane.close), which ends its terminal.
// - space: it is the last pane in its space. pane.close would have to close
//   the space, and Herdr refuses that without `confirmed` (from a command it
//   errors, it does not ask), so the card says the space closes too and the
//   office closes it with space.close { confirmed: true } after that press.
// - terminal: no pane known; stop and remove the terminal (hc kill, hc rm).
export function exitPlan(person, spaces) {
  if (!person || !person.address) return null;
  if (!person.pane) return { kind: "terminal", address: String(person.address) };
  const space = (spaces || []).find((s) => s.id === person.space);
  const total = space ? (space.tabs || []).reduce((n, t) => n + (Number.isFinite(t.panes) ? t.panes : 1), 0) : 0;
  if (space && total <= 1) return { kind: "space", id: space.id, name: space.name || "" };
  return { kind: "pane", pane: person.pane };
}
