// The campus for the visitor in front of the page: the public buildings and paths (core/campus/campus.json), with
// the rooms and indoor ways added for a signed-in CMU student (the `campus/indoor` document), and floor plans one
// floor at a time.
import { loadCampus, withIndoor, type Campus } from "$lib/core/campus/campus";
import {
  indexFloor,
  indexIndoor,
  type FloorData,
  type FloorPlan,
  type IndoorData,
} from "$lib/core/campus/indoor";
import { catalog } from "$lib/data";

// Indexing the indoor graph takes a few dozen milliseconds: once for each copy of the document (the catalog keeps
// one a session).
const indexed = new WeakMap<IndoorData, Campus>();

/**
 * The campus, with the inside of the buildings when the visitor may have it. Call it from a resource: it reads the
 * catalog, so it runs again when someone signs in or out.
 */
export async function loadWalkingCampus(): Promise<Campus> {
  const [campus, indoor] = await Promise.all([
    loadCampus(),
    // The walks work without it, so a failed request falls back to the outdoor estimate rather than to an error.
    catalog.campusIndoor().catch(() => null),
  ]);
  if (indoor === null) return campus;
  let whole = indexed.get(indoor);
  if (whole === undefined) {
    whole = withIndoor(campus, indexIndoor(indoor, campus));
    indexed.set(indoor, whole);
  }
  return whole;
}

const drawn = new WeakMap<FloorData, FloorPlan>();

/** The plans of these floors ("GHC-4") that could be loaded, in the order asked for. */
export async function loadFloorPlans(
  campus: Campus,
  floors: readonly string[],
): Promise<FloorPlan[]> {
  const loaded = await Promise.all(
    floors.map((floor) =>
      catalog.campusFloor(floor).then(
        (data) => {
          if (data === null) return null;
          let plan = drawn.get(data);
          if (plan === undefined) {
            plan = indexFloor(data, campus);
            drawn.set(data, plan);
          }
          return plan;
        },
        () => null,
      ),
    ),
  );
  return loaded.filter((plan): plan is FloorPlan => plan !== null);
}
