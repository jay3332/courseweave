// What a page hands the campus map (CampusMap.svelte) to draw over the buildings and paths.
import type { Point } from "../../core/campus/campus.ts";

/** A marker's tooltip, a line each. */
export interface PinDetail {
  /** Which class or exam: "15-122 Lec 1". */
  heading: string;
  /** The course's title; empty to leave the line out. */
  name: string;
  /** When it meets: "MWF 9:30-10:50 AM", or "Monday, December 14, 8:30-11:30 AM" for an exam. */
  when: string;
  /** The room, "GHC 4401", and what it is in: "Gates and Hillman Centers, floor 4" (empty when unknown). */
  room: string;
  place: string;
}

/** A numbered marker on a building: a class, an exam. */
export interface MapPin {
  id: string;
  /** The building it stands on, by the code the campus data lists it under. */
  building: string;
  /** What the marker says, such as the stop's number in the day. One or two characters. */
  label: string;
  /** Index into the course palette (core/colors.ts); null for a neutral marker. */
  color: number | null;
  /** Accessible name, such as "2. 15-122 Lec 1, GHC 4401, 10:00 AM". */
  title: string;
  /** What the marker's tooltip says. A marker without it has no tooltip. */
  detail?: PinDetail;
  /** The room it is in, when known (signed in): its label point, its floor ("GHC-4") and its name ("4401"). */
  room?: { at: Point; floor: string; name: string };
}

/** A walk drawn along the paths. */
export interface MapRoute {
  id: string;
  /** The line, in campus meters (core/campus). */
  points: readonly Point[];
  /** ok: a plain walk. tight, late: one that is a rush or can't be made. quiet: one nobody makes directly. */
  tone: "ok" | "tight" | "late" | "quiet";
  /** Accessible name and tooltip, such as "GHC to WEH, about 4 minutes". */
  title: string;
  /** For a route through buildings: the floor each point is on ("GHC-4"), null outdoors. As long as `points`. */
  levels?: readonly (string | null)[];
}
