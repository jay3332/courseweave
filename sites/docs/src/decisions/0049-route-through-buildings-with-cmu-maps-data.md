# 49. Route through buildings with CMU Maps' data, for signed-in users

Date: 2026-12-14

## Status

Accepted. Builds on [decision 48](0048-estimate-walks-from-cmu-maps-buildings-and-openstreetmap-paths.md), which left
this open.

## Context

Decision 48 estimated walks along outdoor paths, because the routes through buildings and the floor plans weren't
something another site could ask CMU Maps for. The estimate came out within about a minute of CMU Maps' own routes,
but it can't say that Gates to Wean is indoors all the way, can't show a route past the door, and can't show where a
room is inside its building.

The data itself turned out to be at hand: ScottyLabs keeps CMU Maps' dataset (rooms, the walking graph through the
buildings, floor outlines) in its `cmu-maps-data-processing` repository, and a router over that graph reproduces CMU
Maps' route lengths exactly. The drawings it derives from are CMU's, from a facilities system behind a CMU sign-in,
and CMU Maps shows floor plans and indoor routes to signed-in CMU users only.

## Decision

- **Import, don't call.** `scripts/build_campus_indoor.py` reshapes the dataset into compact documents:
  `campus/indoor` (rooms, graph) and `campus/floor/<floor>` (one floor's plan). Routing stays in the browser.
- **Member documents, uncommitted inputs.** The catalog builder files them for signed-in CMU users only, like FCEs
  and syllabi ([decision 20](0020-redact-public-term-documents.md)), and carries them when its inputs are absent. The
  input files live in `data/campus/`, which is not committed: this repository is public and the drawings are not
  ours to publish.
- **One campus, two depths.** A signed-in student's campus carries the indoor graph, and walks are found on it from
  room to room; everyone else keeps decision 48's outdoor estimate. The same engine decides which walks count and
  which are a rush.
- **Floors on the map.** The map draws one floor a building, chosen from what is selected, with a floor switcher,
  and recedes the parts of a route on other floors.

## Consequences

- Signed in, walk times and routes are CMU Maps' own, including the ways between buildings that never go outdoors.
- The site now serves floor plans. They go only to signed-in CMU accounts, the rule CMU Maps applies, and a
  deployment without `data/campus` simply has no such documents.
- The dataset is the one CMU Maps runs today ("old" in its repository, while a new one is being built from fresh
  drawings). When CMU Maps moves to the new one, the script needs running against it, and may need changes if the
  format moves.
- About 450 kB more to download for a signed-in student's schedule page, once a session, and a few kilobytes for
  each floor looked at.
- Rooms the dataset lacks (and buildings it has no floors for) fall back to a floor or a door with an allowance, so
  some walks are still part estimate; the list doesn't yet say which.

## Alternatives considered

- **Call CMU Maps' route service for each walk.** Still closed to other sites' pages, and it would put every
  schedule view behind another service. Importing the same data gives the same routes.
- **Keep linking out for anything indoors.** Leaves the rush warnings on the estimate and the map without rooms.
- **Commit the converted files so any checkout works.** They are CMU's floor plans; the public repository is the
  wrong place for them.
