// Which space a desk belongs to, said in paint.
//
// Ported from herdr-office src/rooms.mjs (MIT). One space is not a room: it
// gets the plain rug. Two or more get muted tints in floor order, same
// luminance, none of them a status color. Past six, a shade is reused.

export const RUGS = [
  { fill: "#243044", edge: "#4d647e" },
  { fill: "#2c2838", edge: "#635878" },
  { fill: "#24342f", edge: "#4e6e62" },
  { fill: "#34282e", edge: "#6e5360" },
  { fill: "#2e3224", edge: "#5e6844" },
  { fill: "#322e26", edge: "#6a624c" },
];

export const PLAIN_RUG = { fill: "#222a38", edge: "#3c4a60" };

export function assignRooms(spaces = []) {
  const ids = [];
  const names = new Map();
  for (const space of spaces) {
    const id = space?.id || "";
    if (!id) continue;
    if (!names.has(id)) names.set(id, space.name || id);
    if (!ids.includes(id)) ids.push(id);
  }
  const rooms = new Map();
  if (ids.length < 2) return rooms;
  ids.forEach((id, i) => {
    const tint = RUGS[i % RUGS.length];
    rooms.set(id, { index: i, name: names.get(id), fill: tint.fill, edge: tint.edge });
  });
  return rooms;
}

export function roomTint(rooms, spaceId) {
  return (rooms instanceof Map && rooms.get(spaceId)) || null;
}

// Local addition: board roles get rooms of their own. The role is the herdr
// terminal label pickup=manager|reviewer|yes; only the role is read, never a
// name. Rooms are drawn in the board's colours, first (manager, reviewer,
// pool). People keep their real `space`; `room` only moves the desk.
export const MANAGER_ROOM = "room:manager";
export const MANAGER_RUG = { fill: "#2b2142", edge: "#b69cf0", label: "#cdb8ff", border: 2 };
export const REVIEWER_ROOM = "room:reviewer";
export const REVIEWER_RUG = { fill: "#35202d", edge: "#f08fc0", label: "#ffc2e0", border: 2 };
// Pool workers (pickup=yes) share a "Pool" room in the board's pool amber.
export const POOL_ROOM = "room:pool";
export const POOL_RUG = { fill: "#2a2214", edge: "#e0a15a", label: "#f0c890", border: 2 };
// In drawing order; a new board role with a room = one row here.
export const BOARD_ROOMS = [
  { role: "manager", id: MANAGER_ROOM, name: "Manager's office", tint: MANAGER_RUG },
  { role: "reviewer", id: REVIEWER_ROOM, name: "Review room", tint: REVIEWER_RUG },
  { role: "yes", id: POOL_ROOM, name: "Pool", tint: POOL_RUG },
];

// address -> board room id, for terminals with a board role that has a room
export function boardRooms(terminals = []) {
  const out = new Map();
  for (const t of terminals || []) {
    const l = t && t.labels;
    const v = Array.isArray(l)
      ? (l.find((s) => String(s).startsWith("pickup=")) || "").slice(7)
      : l && l.pickup;
    const room = BOARD_ROOMS.find((r) => r.role === v);
    if (room && t.address) out.set(t.address, room.id);
  }
  return out;
}

// Only agents get a board room, as on the board (it lists agents(), not shells):
// a terminal whose agent quit keeps its label but goes back to its space.
export function intoRooms(people, roomsByAddress) {
  if (!(roomsByAddress instanceof Map) || !roomsByAddress.size) return people;
  return people.map((p) => (p.status !== "shell" && roomsByAddress.has(p.address) ? { ...p, room: roomsByAddress.get(p.address) } : p));
}
