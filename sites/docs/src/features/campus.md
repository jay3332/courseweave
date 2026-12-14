# Campus map and walks

Where a schedule's classes and final exams are on campus, how long it takes to get from each to the next, and which
of those moves are a rush. It is a dialog on the schedules page, opened with Map or `/schedules?term=<id>&map=1`
(`features/campus/CommuteDialog.svelte`,
[decision 48](../decisions/0048-estimate-walks-from-cmu-maps-buildings-and-openstreetmap-paths.md)), and a "Walks
between classes" group in the schedule's rail (`WalkSummary.svelte`) that lists the rushed walks, or says there are
none and names the longest back-to-back walk.

Rooms are member data ([decision 20](../decisions/0020-redact-public-term-documents.md)), so the walks between
classes need a sign-in; the dialog says so and still shows the map. The registrar's exam rooms are public, so
"Final exams" works signed out.

## What the dialog shows

- **Classes**, one day at a time (the days that have a class; a dot marks a day with a rushed walk). With a mini
  course in the schedule there is a switch between the minis, because each half of the semester has its own days:
  a mini's classes are left out of the other half.
- **Final exams**, every exam day at once, from the same matching the final exams dialog does (`matchFinals`).
- The list is the day in order: each stop with its number, time and room, and between two stops the move from one
  to the other. The map (`CampusMap.svelte`, drawn by the site itself as SVG, with pan and zoom) shows the same
  numbers on the buildings and the walks as lines. Selecting a move in the list or on the map highlights it and
  offers CMU Maps' directions for it.
- A room links to its page on [CMU Maps](https://cmumaps.com) (`mapsUrl` in `core/campus/places.ts`): the room
  itself when it is a numbered room in a building CMU Maps has floors for (`cmumaps.com/GHC-4401`), else the
  building. Directions are `cmumaps.com/<to>?src=<from>&dst=<to>`. Buildings CMU Maps doesn't list get no link.

## Which moves count

`planLegs` in `core/campus/commute.ts` decides, for one day's stops in time order:

- A leg runs between two stops that are in buildings. Its time is compared with the minutes between the end of
  one and the start of the other.
- A **remote** class (room `REMOTE`, or no room and delivery mode `REO`) is attended from wherever the student
  is, so it never ends or starts a leg. The walk between the classes on either side of it has to fit before or
  after it: the leg's time is compared with the longest stretch the remote class leaves clear.
- A stop with **no room yet**, **off campus** or in a building the data lacks breaks the chain: nothing is said
  about getting to it or away from it.
- Stops that **overlap** get no leg. That is a conflict, which the schedule shows already.
- A leg is **direct** when there are 30 minutes or less for it, or less than 15 minutes beyond the walk itself.
  Otherwise the student has time to go somewhere else in between: the list still gives the walk's length, quietly,
  and it doesn't count toward the day's walking.
- A leg is **tight** when a steady walk leaves fewer than 3 minutes over (to pack up, to find a seat), or none at
  all, and **late** when even a hurry (the same ground in four fifths of the time) doesn't fit. Both are listed in
  the rail, once each with the days (and minis) they happen on.

## The estimate

`travel` adds up, for two rooms in different buildings:

| Part | Time |
| --- | --- |
| The walk (`walkBetween`, below) | its length at 1.3 m/s, about 3 mph |
| Stairs at each end | 20 seconds for each floor between the room and the building's entrance level, at most 4 floors |
| Corridors at each end | 40 seconds a building, for the way between the room and the way out, which the paths don't cover |

Two rooms of one building are 60 seconds of corridor plus the floors between them; the same room is no move. A
room's floor is the start of its number (4401 is on 4, A51 on A), kept only if the building has such a floor. The
entrance level is the floor CMU Maps shows first for the building (Gates 4, Wean 5); a building without floors
there is entered on 1.

`walkBetween` (`core/campus/walk.ts`) is the shortest way along the paths from the middle of one building to the
middle of the other (Dijkstra over the path graph, one pass per starting building, kept). A building is entered
and left wherever a path comes within 6 meters of its outline, and the straight line from there to its middle
stands in for the way inside. Steps count one and a half times their length. A building farther than 150 meters
from every path (Pittsburgh Technology Center, Mill 19) gets the straight line times 1.3, and the list says it is a
rough guess.

What this can't know: doors (few are mapped), the routes through buildings and over the bridges between them,
elevators, crowds and weather. The dialog says the times are estimates and points to CMU Maps, which has the floor
plans and routes inside for signed-in users.

The constants were checked on 2026-12-14 against CMU Maps' own room-to-room routes for 17 pairs of classrooms
across campus (its routes follow the corridors; ours don't). At the same walking pace the two agreed to 41 seconds
on average, with no lean either way, and to within a minute and a half for every pair. The corridor allowance is the
one number that was set from that comparison.

## The campus data

`sites/web/src/lib/core/campus/campus.json` is committed and built by `scripts/build_campus.py` from three public
sources, one request each:

| Source | Gives |
| --- | --- |
| CMU Maps, `api.cmumaps.com/buildings` | Buildings: code, name, outline, label point, floors, the floor shown first |
| CMU's building layer (ArcGIS "CMU Building Features Public View") | Buildings classes meet in that CMU Maps lacks (Highmark Center, 311 South Craig, Gesling Stadium and others) |
| OpenStreetMap, through the Overpass API | Every street and path around campus, the data CMU Maps builds its own outdoor routes from |

Run `python3 scripts/build_campus.py` after a building opens or paths change (Overpass is often busy; the script
waits and retries, and `--osm` reads a saved response). The website loads the file as its own chunk the first time
something asks for the campus (`loadCampus`), about 70 kB compressed.

| Field | Meaning |
| --- | --- |
| `asOf` | The day of the OpenStreetMap data |
| `origin`, `box` | Coordinates are whole millionths of a degree north and east of `origin`; `box` is the area the paths cover |
| `aliases` | Schedule of Classes building codes spelled another way in the data: `ANS` is `AN`, `WQE` is `WQ`, `GES` is `GS` |
| `buildings` | `code`, `name`, `at` (label point), `shape` (outlines), and from CMU Maps `floors` (lowest first) and `entry`; `extra` marks one that isn't on CMU Maps |
| `nodes` | Path points, north then east, flattened |
| `ways` | Each a kind (0 path, 1 steps, 2 street, 3 service road, 4 a street nobody walks, drawn only) and then its points' indexes |

Only the largest connected set of walkable ways is kept. `indexCampus` turns the file into meters on a flat plane
(x east, y south) and a graph.

The map shows "Map data (c) OpenStreetMap contributors" and credits CMU Maps; OpenStreetMap's data is under the
Open Database License, which asks for that credit and that the derived file stay open, as it is in this repository.
