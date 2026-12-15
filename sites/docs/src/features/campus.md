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

Signed in, the campus also has the inside of the buildings: CMU Maps' rooms, its walking graph and its floor plans
([decision 49](../decisions/0049-route-through-buildings-with-cmu-maps-data.md)). Walks then run from room to room
through the buildings, as CMU Maps routes them, and the map draws the floors they cross. Signed out (or on a
deployment whose catalog lacks that data) walks are the outdoor estimate described under
[The estimate](#the-estimate).

## What the dialog shows

- **All**, which the dialog opens on: every place the schedule's classes meet at once, whatever the day or the
  mini, each with when it meets and no walks (`allClassStops`). For seeing where everything is. (Opened from a
  rushed walk in the rail, the dialog starts on that walk's day instead.)
- **Classes**, one day at a time, beside All (the days that have a class; a dot marks a day with a rushed walk).
  With a mini course in the schedule there is a switch between the minis, because each half of the semester has its
  own days: a mini's classes are left out of the other half.
- **Final exams**, every exam day at once, from the same matching the final exams dialog does (`matchFinals`).
- The list is the day in order: each stop with its number, time and room, and between two stops the move from one
  to the other. The map (`CampusMap.svelte`, drawn by the site itself as SVG, with pan and zoom) shows the same
  numbers on the buildings and the walks as lines. Selecting a move in the list or on the map highlights it and
  offers CMU Maps' directions for it.
- A marker under the mouse, or reached with the keyboard, or tapped on a touch screen, shows a tooltip: the class,
  the course's title, when it meets (with the date, for an exam) and its room and building (`detail` on a marker,
  from `mapPins`). It is one panel in the page's top layer, kept over the map and to its marker as the map moves.
- A room links to its page on [CMU Maps](https://cmumaps.com) (`mapsUrl` in `core/campus/places.ts`): the room
  itself when it is a numbered room in a building CMU Maps has floors for (`cmumaps.com/GHC-4401`), else the
  building. Directions are `cmumaps.com/<to>?src=<from>&dst=<to>`. Buildings CMU Maps doesn't list get no link.
- With the inside of the buildings: a marker sits in its room, the room is tinted on its floor's plan, and a
  selected walk or class is zoomed to. Each building shows one floor: the one the student picked in the floor
  switcher (click a building), else where the selected walk starts, ends or mostly passes, else the selected class's,
  else its first class's (`shownFloors` in `commute-view.ts`). The parts of a walk on other floors are drawn
  receded. A leg also says when it never goes outdoors and which buildings it passes through.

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

## Through the buildings

With the campus's indoor data, `travel` is `walkIndoors` (`core/campus/walk.ts`): the shortest way on CMU Maps'
graph from the points inside one room to the points inside the other, at 1.3 m/s, with nothing added.

- The graph joins rooms and corridors on a floor, floors by stairs and elevators (each a connection to the next
  floor, counted as 26 meters, which is 20 seconds; CMU Maps counts 25), buildings by their doors to the outdoor
  paths and by the bridges and passages between them.
- A room is found by its number, or by one of CMU Maps' names for it: the name, its start, its consonants (the
  Schedule of Classes' `MCCNMY` is McConomy Auditorium, room 121) or its initials (`findRoom` in `indoor.ts`). The
  floor comes from CMU Maps, not from the number.
- A room CMU Maps doesn't have starts from every point of its floor (the entrance level when the floor isn't
  known), with 52 meters added for the corridors.
- A building CMU Maps has no floors for (Scaife, the Highmark Center) is reached by the outdoor points at its
  walls, with the corridors and the stairs from its entrance level added as in the estimate below.
- Where the graph doesn't join two places, the estimate below is used.

Checked on 2026-12-14 against CMU Maps' own routes for 16 pairs of classrooms: every length within 6 meters, the
difference being the meter a floor that the two count differently.

## The estimate

Without the indoor data `travel` adds up, for two rooms in different buildings:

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

What the estimate can't know: doors (few are mapped), the routes through buildings and over the bridges between
them, elevators, crowds and weather. The dialog says the times are estimates and points to CMU Maps. Neither way
counts packing up, a crowded stairwell or the wait for an elevator.

The estimate's constants were checked on 2026-12-14 against CMU Maps' own room-to-room routes for 17 pairs of
classrooms across campus. At the same walking pace the two agreed to 41 seconds on average, with no lean either
way, and to within a minute and a half for every pair. The corridor allowance is the one number that was set from
that comparison.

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

## The indoor data

The rooms, the graph through the buildings and the floor plans are CMU Maps' dataset, which ScottyLabs keeps in its
`cmu-maps-data-processing` repository (`datasets/old/floorplans`: 74 buildings, 130 floors, 9,779 rooms; the
drawings behind it are CMU's, from its facilities system). CMU Maps shows them to signed-in CMU users, and so does
this site: they are member documents, and the files they are built from are never committed
(`/data/campus/` is in `.gitignore`).

```sh
python3 scripts/build_campus_indoor.py --maps-data ../cmu-maps-data-processing/datasets/old/floorplans
```

writes `data/campus/indoor.json` and `data/campus/floor/<floor>.json`, which `courses-index build` files as
`campus/indoor` and `campus/floor/<floor>` ([catalog data](../api/data.md)). A machine without the files keeps the
documents it has (`--carry-from`). For the personal instance, copy `data/campus` to the server's
`inputs/data/campus` and rebuild; `deploy/sync-inputs.sh` includes it when it copies everything.

| Document | Holds |
| --- | --- |
| `campus/indoor` (about 450 kB compressed) | `floors` (codes such as `GHC-4`, each building's from the lowest up); `rooms` (floor, name, label point) and `aliases` for the ones with other names; `nodes` (north, east, floor, room for each graph point; floor 0 is outdoors); `edges` (pairs of points) |
| `campus/floor/<floor>` (a few kB each) | `types` (CMU Maps' room types) and `rooms`: name, type, label point and outlines |

Coordinates are whole ten-millionths of a degree from the same origin as `campus.json`. The website loads
`campus/indoor` with the campus when a signed-in student's schedule has rooms (`loadWalkingCampus` in
`features/campus/campus-data.ts`) and a floor's plan when the map shows that floor.
