"""Build local map assets from a Geofabrik South Korea PBF and Natural Earth boundaries.

Usage: python tools/build_atlas.py korea.osm.pbf provinces.geojson neighbors.geojson
Requires osmium and shapely. Coordinates are packed as integer offsets in 0.0001 degrees.
"""
from collections import defaultdict
import json
from pathlib import Path
import re
import sys

import osmium
from shapely import from_wkb
from shapely.geometry import LineString, MultiLineString, box, shape
from shapely.ops import linemerge

PBF, PROVINCES, NEIGHBORS = sys.argv[1:4]
OUTPUT = Path(__file__).resolve().parents[1] / "assets"
METRO = box(126.45, 37.19, 127.45, 37.84)
NETWORKS = {"KR:expressway": "express", "KR:national": "national", "KR:11:expressway": "urban"}


def pack(coords):
    result = []
    last = None
    for lon, lat in coords:
        point = (round((lon - 126) * 10000), round((lat - 33) * 10000))
        if point != last:
            result.extend(point)
            last = point
    return result


def save(name, variable, data):
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (OUTPUT / name).write_text(f"window.{variable}={payload};\n", encoding="utf-8")


members = {}
routes = {}
roots = []
processor = osmium.FileProcessor(PBF, osmium.osm.RELATION)
for rel in processor.with_filter(osmium.filter.TagFilter(("route", "road"))):
    members[rel.id] = [(m.type, m.ref) for m in rel.members if m.type in ("r", "w")]
    tags = rel.tags
    family = NETWORKS.get(tags.get("network"))
    if not family:
        continue
    ref = tags.get("ref", "")
    name = tags.get("name:ko") or tags.get("name", "")
    if family == "national":
        key, name = f"n{ref}", f"국도 {ref}호선"
    elif family == "express":
        key = f"e{rel.id}"
        wiki = tags.get("wikipedia", "").removeprefix("ko:")
        name = wiki if re.match(r"^[가-힣0-9 ·~]+고속도로$", wiki) else name.replace("고속국도 ", "").replace("~", "")
        if name.endswith("선") and not name.endswith("지선"):
            name = name[:-1] + "고속도로"
        if ref == "100":
            name = "수도권제1순환고속도로"
    else:
        key = f"u{rel.id}"
        if name.startswith("서울특별시도"):
            name = tags.get("alt_name", name)
        ref = ref or tags.get("official_ref", "")
    aliases = [t for t in (tags.get("old_name"), tags.get("alt_name")) if t]
    if family == "express" and ref == "100":
        aliases += ["외곽순환도로", "서울외곽순환도로", "서울외곽순환고속도로"]
    if key not in routes or tags.get("type") == "superroute":
        routes[key] = dict(id=key, group=family, ref=ref, name=name, aliases=aliases,
                           start=tags.get("from", ""), end=tags.get("to", ""))
    roots.append((key, rel.id))

way_routes = defaultdict(set)
for key, root in roots:
    stack = [root]
    seen = set()
    while stack:
        rid = stack.pop()
        if rid in seen:
            continue
        seen.add(rid)
        for kind, ref in members.get(rid, []):
            if kind == "r":
                stack.append(ref)
            else:
                way_routes[ref].add(key)

base = []
labels = []
lines = defaultdict(list)
for node in osmium.FileProcessor(PBF, osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("place")):
    place = node.tags.get("place")
    if place not in ("city", "town", "suburb", "borough"):
        continue
    name = node.tags.get("name:ko") or node.tags.get("name")
    if name and re.search("[가-힣]", name):
        labels.append([place, name, *pack([(node.lon, node.lat)])])

factory = osmium.geom.WKBFactory()
for way in osmium.FileProcessor(PBF).with_locations().with_filter(osmium.filter.KeyFilter("highway", "waterway")):
    if not way.is_way() or not len(way.nodes) or not way.nodes[0].location.valid():
        continue
    loc = way.nodes[0].location
    metro = 126.45 < loc.lon < 127.45 and 37.19 < loc.lat < 37.84
    road = way.tags.get("highway")
    targets = way_routes.get(way.id)
    category = None
    if metro:
        if road in ("primary", "secondary", "trunk", "tertiary", "motorway"):
            category = "street"
        elif way.tags.get("waterway") in ("river", "stream"):
            category = "stream"
    if not targets and not category:
        continue
    if road in ("construction", "proposed") or way.tags.get("area") == "yes":
        continue
    coords = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
    if len(coords) < 2:
        continue
    if targets and road:
        for key in targets:
            lines[key].append(coords)
    if category:
        simple = pack(LineString(coords).simplify(0.00025).coords)
        if len(simple) >= 4:
            base.append([category, [simple]])

for key, parts in lines.items():
    merged = linemerge(MultiLineString(parts))
    segments = [merged] if merged.geom_type == "LineString" else merged.geoms
    paths = [pack(line.simplify(0.00013).coords) for line in segments]
    routes[key]["paths"] = [p for p in paths if len(p) >= 4]
save("roads.js", "ROAD_ATLAS", [r for r in routes.values() if r.get("paths")])
print("Routes", len(lines), flush=True)


def add_polygons(kind, geom, tolerance, min_area=0):
    polygons = [geom] if geom.geom_type == "Polygon" else getattr(geom, "geoms", ())
    for poly in polygons:
        if poly.geom_type != "Polygon" or poly.area < min_area:
            continue
        poly = poly.simplify(tolerance, preserve_topology=True)
        rings = [pack(r.coords) for r in [poly.exterior, *poly.interiors]]
        if len(rings[0]) >= 8:
            base.append([kind, [r for r in rings if len(r) >= 8]])


for feature in json.loads(Path(PROVINCES).read_text(encoding="utf-8"))["features"]:
    add_polygons("land", shape(feature["geometry"]), 0.00055)
for feature in json.loads(Path(NEIGHBORS).read_text(encoding="utf-8"))["features"]:
    if feature["properties"]["ADM0_A3"] in ("PRK", "JPN", "CHN", "RUS"):
        add_polygons("neighbor", shape(feature["geometry"]).intersection(box(120, 30, 134, 44)), 0.003)

area_filter = osmium.filter.KeyFilter("natural", "landuse", "leisure", "waterway")
processor = osmium.FileProcessor(PBF).with_locations().with_areas().with_filter(area_filter)
for obj in processor:
    if not obj.is_area():
        continue
    tags = obj.tags
    water = tags.get("natural") == "water" or tags.get("waterway") == "riverbank"
    green = (tags.get("natural") in ("wood", "scrub", "grassland") or
             tags.get("landuse") == "forest" or tags.get("leisure") == "park")
    if not (water or green):
        continue
    try:
        ring = next(iter(obj.outer_rings()))
        loc = ring[0].location
        if not METRO.bounds[0] - 0.15 < loc.lon < METRO.bounds[2] + 0.15 or not 37.04 < loc.lat < 37.99:
            continue
        geom = from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
        if geom.area > (0.000012 if water else 0.00003) and geom.is_valid:
            add_polygons("water" if water else "park", geom.intersection(METRO), 0.00035, 0.000006)
    except (RuntimeError, StopIteration):
        continue
save("basemap.js", "BASE_ATLAS", {"features": base, "labels": labels})
print("Base features", len(base), "places", len(labels))
