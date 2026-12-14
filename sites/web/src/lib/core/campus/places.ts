// Where a class or an exam is, as far as the campus data can say: a building (and the floor its room number names),
// remote, off campus, not announced yet, or a building the data doesn't have. Also the links into CMU Maps
// (https://cmumaps.com), which shows the room itself and the way through the buildings to it.
import { findBuilding, type Building, type Campus } from "./campus.ts";
import { findRoom, type Room } from "./indoor.ts";

export type Place =
  | {
      kind: "building";
      building: Building;
      room: string | null;
      /** The floor the room number names, when the building has such a floor (or its floors aren't known). */
      floor: string | null;
      /** As schedules write it: "GHC 4401". */
      label: string;
      /** The room itself in CMU Maps' data, when the campus has it (signed in) and it knows the room. */
      spot?: Room;
    }
  | { kind: "remote"; label: string }
  | { kind: "off-campus"; label: string }
  /** No room yet. */
  | { kind: "tba"; label: string }
  /** A building code the campus data doesn't have. */
  | { kind: "unknown"; label: string };

export type BuildingPlace = Extract<Place, { kind: "building" }>;

const MAPS = "https://cmumaps.com";
/** A room number starts with its floor: 4401 is on 4, A51 on A, LL75 on LL, M160 on the mezzanine. */
const FLOOR = /^(LL|[A-F]|\d|M)(?=\d)/u;

/** The floor a room number names, as CMU Maps names floors; null when it names none the building has. */
export function roomFloor(building: Building, room: string | null): string | null {
  const floor = room === null ? null : (FLOOR.exec(room.trim().toUpperCase())?.[1] ?? null);
  if (floor === null) return null;
  if (building.floors.length === 0) return floor === "LL" || floor === "M" ? null : floor;
  return building.floors.includes(floor) ? floor : null;
}

/** A floor's height in floors, for a building whose floors aren't listed: 1, 2, 3 up; A, B, C down. */
function level(floor: string): number {
  return /^\d$/u.test(floor) ? Number(floor) : "A".codePointAt(0)! - floor.codePointAt(0)!;
}

/** How many floors a place is above or below its building's entrance level; 0 when either isn't known. */
export function floorsFromEntrance(place: BuildingPlace): number {
  if (place.floor === null) return 0;
  const { floors, entry } = place.building;
  if (floors.length > 0) {
    return entry === null ? 0 : Math.abs(floors.indexOf(place.floor) - floors.indexOf(entry));
  }
  return Math.abs(level(place.floor) - 1);
}

/** How many floors apart two rooms of one building are; 0 when either floor isn't known. */
export function floorsApart(a: BuildingPlace, b: BuildingPlace): number {
  if (a.floor === null || b.floor === null) return 0;
  const { floors } = a.building;
  if (floors.length > 0) return Math.abs(floors.indexOf(a.floor) - floors.indexOf(b.floor));
  return Math.abs(level(a.floor) - level(b.floor));
}

/**
 * Where a meeting is. `building` and `room` are the Schedule of Classes' ("GHC", "4401"; "CMU", "REMOTE"; "OFF",
 * "PITT"); `mode` is the section's delivery mode, which tells a remote section without a room from one whose room
 * isn't assigned yet.
 */
export function resolvePlace(
  campus: Campus,
  building: string | null,
  room: string | null,
  mode?: string | null,
): Place {
  const code = building?.trim().toUpperCase() ?? "";
  const where = room?.trim() ?? "";
  if (/^(?:REMOTE|ONLINE)$/iu.test(where) || /^(?:REMOTE|ONLINE)$/u.test(code)) {
    return { kind: "remote", label: "Remote" };
  }
  if (code === "") {
    return mode === "REO"
      ? { kind: "remote", label: "Remote" }
      : { kind: "tba", label: "Room to be announced" };
  }
  if (code === "OFF") {
    return {
      kind: "off-campus",
      label: where.toUpperCase() === "PITT" ? "University of Pittsburgh" : "Off campus",
    };
  }
  const found = findBuilding(campus, code);
  const label = where === "" ? code : `${code} ${where}`;
  if (found === undefined) return { kind: "unknown", label };
  const spot = campus.indoor === undefined ? null : findRoom(campus.indoor, found.code, where);
  return {
    kind: "building",
    building: found,
    room: where === "" ? null : where,
    // CMU Maps knows which floor a room is on; without it, the room's number says.
    floor: spot?.level ?? roomFloor(found, where),
    label,
    ...(spot === null ? {} : { spot }),
  };
}

/**
 * Where an exam is, from the registrar's location text: "DH 2315", a run of rooms ("DH 2210-DH 2315-DH A302", the
 * first of which is used), a building by name ("Wean 7218"), "Remote", or a note such as "TBA".
 */
export function examPlace(campus: Campus, location: string | null, mode?: string | null): Place {
  if (mode === "Remote" || /^remote$/iu.test(location?.trim() ?? "")) {
    return { kind: "remote", label: "Remote" };
  }
  const text = location?.trim() ?? "";
  if (text === "" || /^(?:TBA|TBD)\b/iu.test(text))
    return { kind: "tba", label: "Room to be announced" };
  const [first = ""] = text.split(/\s*[-,&]\s*/u);
  const [, name = "", room = ""] = /^(\S+)(?:\s+(.+))?$/u.exec(first.trim()) ?? [];
  const place = resolvePlace(campus, name, room === "" || room === "?" ? null : room);
  if (place.kind !== "unknown") return place;
  // The registrar sometimes writes a building's name instead of its code.
  const named = campus.buildings.filter((b) => b.name.toLowerCase().startsWith(name.toLowerCase()));
  const [only] = named;
  if (name.length < 3 || named.length !== 1 || only === undefined) {
    return { kind: "unknown", label: text };
  }
  const again = resolvePlace(campus, only.code, room === "" ? null : room);
  return again.kind === "building" ? { ...again, label: first.trim() } : again;
}

/** What CMU Maps calls a place in its addresses: "GHC-4401", or "GHC" when the room isn't a plain room number. */
function waypoint(place: BuildingPlace): string | null {
  if (!place.building.onMaps) return null;
  const { code, floors } = place.building;
  if (place.spot !== undefined) return `${code}-${place.spot.name}`;
  const numbered = place.room !== null && place.floor !== null && /^[A-Z0-9]+$/iu.test(place.room);
  return numbered && floors.length > 0 ? `${code}-${place.room?.toUpperCase()}` : code;
}

/** The place's page on CMU Maps, when it has one. */
export function mapsUrl(place: Place): string | null {
  const point = place.kind === "building" ? waypoint(place) : null;
  return point === null ? null : `${MAPS}/${point}`;
}

/** CMU Maps' directions from one place to another: through the buildings too, for someone signed in there. */
export function directionsUrl(from: Place, to: Place): string | null {
  const start = from.kind === "building" ? waypoint(from) : null;
  const end = to.kind === "building" ? waypoint(to) : null;
  if (start === null || end === null || start === end) return null;
  return `${MAPS}/${end}?src=${encodeURIComponent(start)}&dst=${encodeURIComponent(end)}`;
}
