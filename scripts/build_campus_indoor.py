#!/usr/bin/env python3
"""Build the indoor campus documents: the walking graph through buildings, and each floor's plan.

Reads CMU Maps' dataset (ScottyLabs' cmu-maps-data-processing repository, datasets/old/floorplans: all-graph.json,
floorplans.json, buildings.json) and writes compact documents the catalog builder serves to signed-in CMU users
only, as CMU Maps itself does with this data:

  data/campus/indoor.json           every graph point, its floor and room, the connections, and the named rooms
  data/campus/floor/<FLOOR>.json    one floor's rooms: name, kind, label point and outline

The floor plans are CMU's (its facilities system, behind a CMU sign-in), so data/campus/ is not committed and
`courses-index build` files what it finds there as member documents `campus/...`
(docs/src/features/campus.md).

  python3 scripts/build_campus_indoor.py --maps-data ../cmu-maps-data-processing/datasets/old/floorplans

No requests: everything comes from the files.
"""

import argparse
import json
import pathlib
import shutil
import sys

# The same reference point as campus.json; here coordinates are whole ten-millionths of a degree (about a centimeter),
# since rooms are small.
ORIGIN = (40.43, -79.97)
UNIT = 1e7


def point(coordinate):
    return [
        round((coordinate["latitude"] - ORIGIN[0]) * UNIT),
        round((coordinate["longitude"] - ORIGIN[1]) * UNIT),
    ]


def load(directory, name):
    return json.loads((directory / name).read_text(encoding="utf-8"))


def main():
    here = pathlib.Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--maps-data", required=True, type=pathlib.Path, help="the dataset's floorplans directory")
    parser.add_argument("--out", type=pathlib.Path, default=here / "data/campus")
    args = parser.parse_args()

    graph = load(args.maps_data, "all-graph.json")
    plans = load(args.maps_data, "floorplans.json")
    buildings = load(args.maps_data, "buildings.json")
    manifest = args.maps_data.parent / "manifest.json"
    as_of = json.loads(manifest.read_text(encoding="utf-8"))["uploaded_at"][:10] if manifest.exists() else ""

    # Floors, each building's from the lowest up (the order CMU Maps lists them in), then any the graph names beyond
    # those.
    floors = []
    for code in sorted(plans):
        order = buildings.get(code, {}).get("floors") or []
        levels = sorted(plans[code], key=lambda level: order.index(level) if level in order else len(order))
        floors.extend(f"{code}-{level}" for level in levels)
    for node in graph.values():
        code = node["floor"]["buildingCode"]
        name = f'{code}-{node["floor"]["level"]}'
        if code != "outside" and name not in floors:
            floors.append(name)
    floor_number = {name: i + 1 for i, name in enumerate(floors)}

    # Named rooms, floor by floor; a point's room is its number in this list, counting from 1.
    rooms = []
    aliases = {}
    room_number = {}
    for name in floors:
        code, _, level = name.partition("-")
        listed = plans.get(code, {}).get(level, {})
        for room_id in sorted(listed, key=lambda key: (listed[key]["name"], key)):
            room = listed[room_id]
            if not room["name"].strip():
                continue
            room_number[room_id] = len(rooms) + 1
            rooms.append([floor_number[name], room["name"].strip(), *point(room["labelPosition"])])
            named = [alias.strip() for alias in room.get("aliases") or [] if alias.strip()]
            if named:
                aliases[str(len(rooms))] = named

    index = {node_id: i for i, node_id in enumerate(sorted(graph))}
    nodes = []
    edges = set()
    for node_id in sorted(graph):
        node = graph[node_id]
        code = node["floor"]["buildingCode"]
        floor = 0 if code == "outside" else floor_number[f'{code}-{node["floor"]["level"]}']
        nodes.extend([*point(node["coordinate"]), floor, room_number.get(node.get("roomId") or "", 0)])
        for neighbor in node["neighbors"]:
            if neighbor in index and neighbor != node_id:
                a, b = index[node_id], index[neighbor]
                edges.add((min(a, b), max(a, b)))

    out = args.out
    if (out / "floor").exists():
        shutil.rmtree(out / "floor")
    (out / "floor").mkdir(parents=True)
    indoor = {
        "asOf": as_of,
        "origin": list(ORIGIN),
        "floors": floors,
        "rooms": rooms,
        "aliases": aliases,
        "nodes": nodes,
        "edges": [value for edge in sorted(edges) for value in edge],
    }
    text = json.dumps(indoor, separators=(",", ":"), ensure_ascii=True)
    (out / "indoor.json").write_text(text + "\n", encoding="utf-8")

    total = 0
    for name in floors:
        code, _, level = name.partition("-")
        listed = plans.get(code, {}).get(level)
        if not listed:
            continue
        types = sorted({(room.get("type") or "").strip() for room in listed.values()})
        drawn = []
        for room_id in sorted(listed, key=lambda key: (listed[key]["name"], key)):
            room = listed[room_id]
            rings = [
                [value for corner in ring for value in point(corner)]
                for ring in room.get("coordinates") or []
                if len(ring) > 2
            ]
            if not rings:
                continue
            drawn.append(
                [
                    room["name"].strip(),
                    types.index((room.get("type") or "").strip()),
                    *point(room["labelPosition"]),
                    *rings,
                ]
            )
        plan = {"floor": name, "origin": list(ORIGIN), "types": types, "rooms": drawn}
        plan_text = json.dumps(plan, separators=(",", ":"), ensure_ascii=True)
        (out / "floor" / f"{name}.json").write_text(plan_text + "\n", encoding="utf-8")
        total += len(plan_text)

    print(
        f"{len(floors)} floors, {len(rooms)} named rooms, {len(nodes) // 4} points, {len(edges)} connections: "
        f"indoor.json {len(text) / 1000:.0f} kB, floor plans {total / 1000:.0f} kB -> {out}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
