#!/usr/bin/env python3
"""Build the campus map data the website uses for walks between classes.

Writes sites/web/src/lib/core/campus/campus.json from three public sources:

  CMU Maps (https://cmumaps.com, api.cmumaps.com/buildings)
      Buildings: code, name, outline, floors and the floor shown first, which stands in for the entrance level.
  CMU's public building layer (ArcGIS "CMU Building Features Public View")
      Buildings that classes meet in but CMU Maps doesn't list, such as the Highmark Center.
  OpenStreetMap (Overpass API), (c) OpenStreetMap contributors, ODbL
      Streets and footpaths around campus: the same data CMU Maps builds its outdoor routes from.

The file is committed, so the site builds offline. Run this again when buildings or paths change:

  python3 scripts/build_campus.py [--out FILE] [--osm SAVED.json]

Three requests in all, one per source. Overpass is often busy: the script waits and asks again, and --osm reads a
response saved earlier (the query is in osm_ways below). Format: docs/src/features/campus.md.
"""

import argparse
import json
import math
import pathlib
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

AGENT = "CMUCoursesCampusData/1.0 (courses repo, scripts/build_campus.py)"
MAPS = "https://api.cmumaps.com/buildings"
LAYER = (
    "https://services3.arcgis.com/Ew9YqyisUrOy56R6/arcgis/rest/services/"
    "CMU_Building_Features_Public_View/FeatureServer/2/query"
)
OVERPASS = "https://overpass-api.de/api/interpreter"

# South, west, north, east: the Pittsburgh campus with Craig Street and Mellon Institute.
BOX = (40.4385, -79.9540, 40.4520, -79.9335)
# Coordinates are stored as whole millionths of a degree north and east of this point.
ORIGIN = (40.43, -79.97)

# The Schedule of Classes' building codes that CMU Maps or the building layer spell another way.
ALIASES = {"ANS": "AN", "WQE": "WQ", "GES": "GS"}
# Building-layer abbreviations CMU Maps already has under other codes.
COVERED = {"GQ", "BPH", "ROS"}
# Building-layer names that are an address or longer than a label should be.
NAMES = {
    "PTC": "Pittsburgh Technology Center",
    "HMC": "Highmark Center",
    "CIC": "Collaborative Innovation Center",
    "M19": "Mill 19",
    "NR": "National Robotics Engineering Center",
    "SQH": "Robotics Institute, Squirrel Hill",
}

PATH, STEPS, STREET, SERVICE, NO_WALK = 0, 1, 2, 3, 4
PATHS = {"footway", "path", "pedestrian", "cycleway", "track", "corridor", "bridleway"}
STREETS = {
    "residential",
    "unclassified",
    "living_street",
    "tertiary",
    "tertiary_link",
    "secondary",
    "secondary_link",
    "primary",
    "primary_link",
}
HIGHWAYS = {"trunk", "trunk_link", "motorway", "motorway_link"}


def fetch(url, data=None, tries=1):
    """The JSON at `url`. A busy server (Overpass often is) gets asked again after a pause."""
    for attempt in range(tries):
        try:
            request = Request(url, data=data, headers={"User-Agent": AGENT})
            with urlopen(request, timeout=180) as response:
                return json.load(response)
        except (HTTPError, URLError, TimeoutError) as error:
            if attempt == tries - 1:
                raise
            print(f"{url}: {error}; trying again in 30 seconds", file=sys.stderr)
            time.sleep(30)


def micro(lat, lng):
    return [round((lat - ORIGIN[0]) * 1e6), round((lng - ORIGIN[1]) * 1e6)]


def meters(a, b):
    """Distance between two [north, east] points in millionths of a degree."""
    north = (a[0] - b[0]) * 0.11132
    east = (a[1] - b[1]) * 0.11132 * math.cos(math.radians(ORIGIN[0]))
    return math.hypot(north, east)


def simplify(ring, tolerance=0.7):
    """Douglas-Peucker: drops points that move the outline less than `tolerance` meters."""
    if len(ring) < 5:
        return ring

    def offset(p, a, b):
        ax, ay = a[1], a[0]
        bx, by = b[1], b[0]
        px, py = p[1], p[0]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        t = 0 if length == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / length))
        return meters(p, [ay + t * dy, ax + t * dx])

    def reduce(points):
        if len(points) < 3:
            return points
        far, at = 0, 0
        for i in range(1, len(points) - 1):
            d = offset(points[i], points[0], points[-1])
            if d > far:
                far, at = d, i
        if far <= tolerance:
            return [points[0], points[-1]]
        return reduce(points[: at + 1])[:-1] + reduce(points[at:])

    # A ring starts and ends at the same point: split it at the point farthest from the start.
    split = max(range(len(ring)), key=lambda i: meters(ring[i], ring[0]))
    return reduce(ring[: split + 1])[:-1] + reduce(ring[split:])


def flat(ring):
    points = [micro(lat, lng) for lat, lng in ring]
    if len(points) > 1 and points[0] == points[-1]:
        points.pop()
    points = simplify(points + points[:1])[:-1]
    return [value for point in points for value in point]


def maps_buildings():
    out = {}
    for code, b in fetch(MAPS).items():
        rings = [[(p["latitude"], p["longitude"]) for p in ring] for ring in b["shape"]]
        entry = {
            "code": code,
            "name": b["name"].strip(),
            "at": micro(b["labelLatitude"], b["labelLongitude"]),
            "shape": [flat(ring) for ring in rings if len(ring) > 2],
        }
        # CMU Maps lists floors from the lowest up.
        if b.get("floors"):
            entry["floors"] = b["floors"]
            if b.get("defaultFloor") in b["floors"]:
                entry["entry"] = b["defaultFloor"]
        out[code] = entry
    return out


def layer_buildings(known):
    query = urlencode(
        {
            "where": "1=1",
            "outFields": "Sign_Abbrev,Long_Name",
            "returnGeometry": "true",
            "returnCentroid": "true",
            "outSR": "4326",
            "f": "json",
        }
    )
    out = {}
    for feature in fetch(f"{LAYER}?{query}")["features"]:
        code = (feature["attributes"].get("Sign_Abbrev") or "").strip()
        if not code or code in known or code in COVERED:
            continue
        rings = [[(lat, lng) for lng, lat in ring] for ring in feature["geometry"]["rings"]]
        center = feature["centroid"]
        name = " ".join((feature["attributes"].get("Long_Name") or code).split())
        entry = out.setdefault(
            code,
            {
                "code": code,
                "name": NAMES.get(code, name),
                "at": micro(center["y"], center["x"]),
                "shape": [],
                # Not on CMU Maps, so the site doesn't link there for it.
                "extra": True,
            },
        )
        entry["shape"].extend(flat(ring) for ring in rings if len(ring) > 2)
    return out


def way_kind(tags):
    highway = tags.get("highway")
    foot = tags.get("foot")
    road = highway in STREETS or highway in HIGHWAYS
    closed = foot in ("no", "private") or (
        tags.get("access") == "no" and foot not in ("yes", "permissive", "designated")
    )
    if highway in HIGHWAYS or (closed and road):
        return NO_WALK
    if closed:
        return None
    if highway == "steps":
        return STEPS
    if highway in PATHS:
        return PATH
    if highway in STREETS:
        return STREET
    if highway == "service":
        return SERVICE
    return None


def osm_ways(saved):
    south, west, north, east = BOX
    query = (
        f'[out:json][timeout:120];way["highway"]({south},{west},{north},{east});(._;>;);out body qt;'
    )
    if saved:
        result = json.loads(pathlib.Path(saved).read_text(encoding="utf-8"))
    else:
        result = fetch(OVERPASS, urlencode({"data": query}).encode(), tries=4)
    nodes = {e["id"]: (e["lat"], e["lon"]) for e in result["elements"] if e["type"] == "node"}
    ways = []
    for e in sorted((e for e in result["elements"] if e["type"] == "way"), key=lambda e: e["id"]):
        kind = way_kind(e.get("tags", {}))
        refs = [ref for ref in e["nodes"] if ref in nodes]
        if kind is not None and len(refs) > 1:
            ways.append((kind, refs))
    return nodes, ways, result["osm3s"]["timestamp_osm_base"][:10]


def connected(ways):
    """The ways of the largest walkable network, plus every street that is only drawn."""
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for kind, refs in ways:
        if kind != NO_WALK:
            for a, b in zip(refs, refs[1:]):
                parent[find(a)] = find(b)
    sizes = {}
    for ref in parent:
        sizes[find(ref)] = sizes.get(find(ref), 0) + 1
    main = max(sizes, key=sizes.get)
    return [(kind, refs) for kind, refs in ways if kind == NO_WALK or find(refs[0]) == main]


def main():
    here = pathlib.Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", default=here / "sites/web/src/lib/core/campus/campus.json")
    parser.add_argument("--osm", help="a saved Overpass response to read instead of asking Overpass")
    args = parser.parse_args()

    buildings = maps_buildings()
    from_maps = len(buildings)
    buildings.update(layer_buildings(set(buildings)))
    nodes, ways, as_of = osm_ways(args.osm)
    ways = connected(ways)

    index = {}
    for _, refs in ways:
        for ref in refs:
            index.setdefault(ref, len(index))
    coordinates = [0] * (2 * len(index))
    for ref, i in index.items():
        coordinates[2 * i], coordinates[2 * i + 1] = micro(*nodes[ref])

    campus = {
        "asOf": as_of,
        "origin": list(ORIGIN),
        "box": list(BOX),
        "aliases": ALIASES,
        "buildings": [buildings[code] for code in sorted(buildings)],
        "nodes": coordinates,
        "ways": [[kind, *(index[ref] for ref in refs)] for kind, refs in ways],
    }
    text = json.dumps(campus, separators=(",", ":"), ensure_ascii=True)
    pathlib.Path(args.out).write_text(text + "\n", encoding="utf-8")
    print(
        f"{len(buildings)} buildings ({from_maps} from CMU Maps), {len(index)} points, {len(ways)} ways, "
        f"OpenStreetMap as of {as_of}: {len(text) / 1000:.0f} kB -> {args.out}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
