/* oxlint-disable typescript/no-floating-promises, eslint/max-lines-per-function -- node:test awaits describe and it itself; a describe groups many cases */
import { describe, it } from "node:test";
import { expect } from "../../testing.ts";
import data from "./campus.json" with { type: "json" };
import { indexCampus } from "./campus.ts";
import {
  directionsUrl,
  examPlace,
  floorsApart,
  floorsFromEntrance,
  mapsUrl,
  resolvePlace,
  type BuildingPlace,
  type Place,
} from "./places.ts";

const campus = indexCampus(data);

function inBuilding(place: Place): BuildingPlace {
  if (place.kind !== "building") throw new Error(`${place.label} is ${place.kind}`);
  return place;
}
const room = (building: string, name: string | null): BuildingPlace =>
  inBuilding(resolvePlace(campus, building, name));

describe("resolvePlace", () => {
  it("finds the building and the floor a room number names", () => {
    const rashid = room("GHC", "4401");
    expect(rashid.building.name).toBe("Gates & Hillman Centers");
    expect(rashid.floor).toBe("4");
    expect(rashid.label).toBe("GHC 4401");
    expect(room("DH", "A302").floor).toBe("A");
    expect(room("PH", "226B").floor).toBe("2");
    expect(room("CFA", "M160").floor).toBe("M");
    expect(room("CUC", "LL75A").floor).toBe("LL");
  });

  it("names no floor for a room that isn't a number, or a floor the building lacks", () => {
    expect(room("CUC", "MCCNMY").floor).toBeNull();
    expect(room("GHC", "CLSTR").floor).toBeNull();
    expect(room("WQE", "ST B").floor).toBeNull();
    // Baker Hall has no ninth floor.
    expect(room("BH", "9001").floor).toBeNull();
    expect(room("GHC", null).label).toBe("GHC");
  });

  it("reads a room's floor from its number where CMU Maps has no floors", () => {
    expect(room("SH", "236").floor).toBe("2");
    expect(room("HMC", "104").floor).toBe("1");
  });

  it("knows remote, off-campus and unannounced meetings apart", () => {
    expect(resolvePlace(campus, "CMU", "REMOTE").kind).toBe("remote");
    expect(resolvePlace(campus, null, null, "REO").kind).toBe("remote");
    expect(resolvePlace(campus, null, null, "IPE")).toEqual({
      kind: "tba",
      label: "Room to be announced",
    });
    expect(resolvePlace(campus, "OFF", "PITT")).toEqual({
      kind: "off-campus",
      label: "University of Pittsburgh",
    });
    expect(resolvePlace(campus, "OFF", "CAMPUS").label).toBe("Off campus");
    expect(resolvePlace(campus, "DNM", "1030")).toEqual({ kind: "unknown", label: "DNM 1030" });
  });

  it("counts floors from the entrance level and between two rooms", () => {
    // Gates opens onto its fourth floor, Wean onto its fifth, Doherty onto its first.
    expect(floorsFromEntrance(room("GHC", "4401"))).toBe(0);
    expect(floorsFromEntrance(room("WEH", "7500"))).toBe(2);
    expect(floorsFromEntrance(room("DH", "A302"))).toBe(1);
    expect(floorsFromEntrance(room("CUC", "MCCNMY"))).toBe(0);
    expect(floorsFromEntrance(room("SH", "236"))).toBe(1);
    expect(floorsApart(room("DH", "A302"), room("DH", "2315"))).toBe(2);
    expect(floorsApart(room("GHC", "4401"), room("GHC", "CLSTR"))).toBe(0);
  });
});

describe("examPlace", () => {
  it("reads a room, the first of a run of rooms, and a building written by name", () => {
    expect(examPlace(campus, "DH 2315").label).toBe("DH 2315");
    const run = inBuilding(examPlace(campus, "DH 2210-DH 2315-DH A302"));
    expect([run.building.code, run.room, run.floor]).toEqual(["DH", "2210", "2"]);
    const named = inBuilding(examPlace(campus, "Wean 7218"));
    expect([named.building.code, named.room, named.floor]).toEqual(["WEH", "7218", "7"]);
    const hall = inBuilding(examPlace(campus, "CUC McConomy-GHC 4401"));
    expect([hall.building.code, hall.room, hall.floor]).toEqual(["CUC", "McConomy", null]);
    expect(inBuilding(examPlace(campus, "CUC ?")).room).toBeNull();
  });

  it("knows remote and unannounced exams, and leaves what it can't place alone", () => {
    expect(examPlace(campus, "Remote").kind).toBe("remote");
    expect(examPlace(campus, "DH 2315", "Remote").kind).toBe("remote");
    expect(examPlace(campus, null).kind).toBe("tba");
    expect(examPlace(campus, "TBA").kind).toBe("tba");
    expect(examPlace(campus, "TBD -assigned after mini-4 add deadline").kind).toBe("tba");
    expect(examPlace(campus, "B23 109, B23 118")).toEqual({
      kind: "unknown",
      label: "B23 109, B23 118",
    });
  });
});

describe("CMU Maps links", () => {
  it("point at the room when it's a numbered one, else at the building", () => {
    expect(mapsUrl(room("GHC", "4401"))).toBe("https://cmumaps.com/GHC-4401");
    expect(mapsUrl(room("dh", "a302"))).toBe("https://cmumaps.com/DH-A302");
    expect(mapsUrl(room("CUC", "MCCNMY"))).toBe("https://cmumaps.com/CUC");
    // Scaife is on CMU Maps without floors; the Schedule of Classes' ANS is its AN.
    expect(mapsUrl(room("SH", "236"))).toBe("https://cmumaps.com/SH");
    expect(mapsUrl(room("ANS", "B10"))).toBe("https://cmumaps.com/AN-B10");
  });

  it("are left off for places CMU Maps doesn't have", () => {
    expect(mapsUrl(room("HMC", "104"))).toBeNull();
    expect(mapsUrl({ kind: "remote", label: "Remote" })).toBeNull();
  });

  it("give directions between two places", () => {
    expect(directionsUrl(room("GHC", "4401"), room("WEH", "7500"))).toBe(
      "https://cmumaps.com/WEH-7500?src=GHC-4401&dst=WEH-7500",
    );
    expect(directionsUrl(room("GHC", "4401"), room("GHC", "4401"))).toBeNull();
    expect(directionsUrl(room("GHC", "4401"), room("HMC", "104"))).toBeNull();
  });
});
