# 48. Estimate walks between classes from CMU Maps' buildings and OpenStreetMap's paths

Date: 2026-12-14

## Status

Accepted.

## Context

A schedule says when classes meet and, for signed-in students, in which rooms. It didn't say whether ten minutes is
enough to get from one to the next, or where anything is. ScottyLabs' CMU Maps (`cmumaps.com`, source
`git.cmu.dev/scottylabs/maps`) has the campus: buildings, floor plans, rooms and routes. What it offers another site
is narrower than what it shows its own users:

- `api.cmumaps.com/buildings` and `/search` are public: every building's code, name, outline, floors and the floor
  shown first, and a room's position.
- Floor plans and the routes through buildings (`/floors/...`, `/path`) need a CMU sign-in on CMU Maps itself. The
  public route (`/path/public`) keeps to the outdoor paths and the University Center, and finds no route when asked
  to start from a building's middle.
- The API allows browser requests only from CMU Maps' own addresses, so this site's pages can't call it.
- Its outdoor paths are OpenStreetMap's, fetched through Overpass; its building list comes from CMU's public
  building layer and OpenStreetMap. Class buildings line up with its codes except a few spellings (`ANS`, `WQE`)
  and a few buildings it lacks (Highmark Center, 311 South Craig).

The website has no map library and asks no other site for anything while it runs.

## Decision

- **Data.** `scripts/build_campus.py` builds one committed file, `core/campus/campus.json`: CMU Maps' buildings,
  the buildings it lacks from CMU's public building layer, and OpenStreetMap's streets and paths around campus. The
  website loads it on demand as its own chunk.
- **Routes in the browser.** `core/campus/walk.ts` finds the shortest walk between two buildings on that path
  graph. A building is entered where a path reaches its outline.
- **An estimate, said to be one.** `core/campus/commute.ts` turns a walk into a time (walking pace, stairs from
  the entrance level, an allowance for the corridors) and marks a move late or tight against the time between two
  classes. It only joins classes a student goes between directly: not across a class with no room yet, around
  (not to) a remote class, per mini, and quietly when there is time to go elsewhere first.
- **A map the site draws.** `features/campus/CampusMap.svelte` draws the buildings, paths, markers and walks as
  SVG with its own pan and zoom, in the site's colors.
- **CMU Maps for what it does better.** Rooms link to their CMU Maps page and a selected walk to CMU Maps'
  directions, where a signed-in student gets the floor plan and the way through the buildings.
- **Where.** A dialog on the schedules page for one schedule ([decision 34](0034-show-final-exams-in-a-dialog-on-each-schedule.md)
  did the same for final exams), with classes by day and final exams, and a summary of rushed walks in the rail.

## Consequences

- Nothing is requested from CMU Maps, OpenStreetMap or a tile server while the site runs, so the feature works for
  any deployment and tells nobody which rooms a student looked at.
- The data ages. A new building or path needs the script run again and the file committed; the map shows the
  data's date nowhere yet, only in the file.
- Times ignore shortcuts through buildings and the bridges between them, and doors are guessed. Against CMU Maps'
  own room-to-room routes for a sample of classrooms they came out within about a minute
  ([campus map](../features/campus.md#the-estimate)). The wording is "about", the rail's warnings start at three
  minutes of slack, and CMU Maps is one click away.
- OpenStreetMap's license asks for credit and for the derived file to stay open: the map carries the credit and the
  file is in this public repository.
- The map has less on it than a tiled map (no street names, no trees). It has what the question needs: buildings
  by code and the ways between them.

## Alternatives considered

- **Ask CMU Maps for each route.** Blocked for browsers by its allowed origins, outdoor-only without a sign-in, and
  it would make every schedule view depend on another service.
- **Use CMU Maps' routes through buildings, through a service account.** The floor plans behind them are for
  signed-in CMU users, and this code also runs outside ScottyLabs. Worth revisiting for the official deployment,
  where the two services could trust each other.
- **A map library with third-party tiles.** A fuller map for a few hundred kilobytes of script, a tile host to
  depend on and to send every viewer's requests to, and a look that isn't the site's.
- **Compute walk times while building the catalog.** Would keep the path data off the client, but a matrix of times
  can't draw a route, and the catalog build would gain a dependency on campus data for something no other document
  uses.
