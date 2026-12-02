#!/usr/bin/env python3
"""Build the game's SVG map data from Natural Earth 1:50m admin-0 geometry."""

import argparse
import hashlib
import json
import math
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SOURCE_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/"
    "geojson/ne_50m_admin_0_countries.geojson"
)
SOURCE_HASH = "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb"
VIEW_BOX = [0, 0, 1000, 520]

REGIONS = {
    "Africa": "DZ AO BJ BW BF BI CV CM CF TD KM CG CD DJ EG GQ ER SZ ET GA GM GH GN GW CI KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW",
    "Asia": "AF AM AZ BH BD BT BN KH CN CY GE IN ID IR IQ IL JP JO KZ KW KG LA LB MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TJ TH TL TR TM AE UZ VN YE",
    "Europe": "AL AD AT BY BE BA BG HR CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB VA",
    "North America": "AG BS BB BZ CA CR CU DM DO SV GD GT HT HN JM MX NI PA KN LC VC TT US",
    "South America": "AR BO BR CL CO EC GY PY PE SR UY VE",
    "Oceania": "AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU",
}

# west, south, east, north. Mainland framing keeps distant islands and
# transcontinental countries from forcing an entire continent into the viewport.
FRAMES = {
    "Africa": (-27, -38, 62, 40),
    "Asia": (23, -13, 149, 58),
    "Europe": (-26, 34, 57, 73),
    "North America": (-145, 5, -50, 74),
    "South America": (-94, -57, -32, 14),
    "Oceania": (-180, -51, 180, 15),
}
PACIFIC_FRAME = (110, -49, 208, 14)
PACIFIC_CONTEXT = (89, -58, 225, 33)
PACIFIC_MERIDIAN = 160

# Each tuple pairs a familiar practice group with its quiz roster and camera
# frame. Transcontinental countries and overlapping areas appear once.
SUBREGIONS = {
    "Africa": (
        ("North Africa", "DZ EG LY MA SD TN", (-18, 8, 40, 38)),
        ("West Africa", "BJ BF CV CI GM GH GN GW LR ML MR NE NG SN SL TG", (-28, 2, 17, 28)),
        ("Central Africa", "AO CM CF TD CG CD GQ GA ST", (5, -19, 33, 25)),
        ("East Africa", "BI KM DJ ER ET KE MG MW MU MZ RW SC SO SS TZ UG ZM ZW", (21, -29, 60, 20)),
        ("Southern Africa", "BW SZ LS NA ZA", (10, -37, 35, -14)),
    ),
    "Asia": (
        ("East Asia", "CN JP KP KR MN", (71, 15, 147, 56)),
        ("Southeast Asia", "BN KH ID LA MY MM PH SG TH TL VN", (89, -12, 143, 30)),
        ("South Asia", "AF BD BT IN MV NP PK LK", (59, -3, 99, 39)),
        ("Central Asia", "KZ KG TJ TM UZ", (44, 33, 90, 58)),
        ("Middle East", "BH CY IR IQ IL JO KW LB OM PS QA SA SY TR AE YE", (23, 11, 65, 43)),
        ("Caucasus", "AM AZ GE", (39, 37, 52, 45)),
    ),
    "Europe": (
        ("Northern Europe", "DK EE FI IS IE LV LT NO SE GB", (-27, 47, 34, 74)),
        ("Western Europe", "BE FR LU MC NL", (-8, 40, 12, 55)),
        ("Central Europe", "AT CZ DE HU LI PL SK CH", (4, 44, 26, 57)),
        ("Eastern Europe", "BY MD RO RU UA", (19, 41, 63, 71)),
        ("Southern Europe", "AD IT MT PT SM ES VA", (-13, 34, 19, 49)),
        ("Balkans", "AL BA BG HR GR ME MK RS SI", (12, 33, 30, 48)),
    ),
    "North America": (
        ("Northern America", "CA US", (-147, 21, -49, 75)),
        ("Mexico & Central America", "BZ CR SV GT HN MX NI PA", (-119, 6, -77, 35)),
        ("Caribbean", "AG BS BB CU DM DO GD HT JM KN LC VC TT", (-87, 8, -58, 28)),
    ),
    "South America": (
        ("Andes", "BO CO EC PE VE", (-94, -25, -56, 15)),
        ("Southern Cone", "AR CL PY UY", (-78, -57, -47, -16)),
        ("Brazil & the Guianas", "BR GY SR", (-75, -36, -32, 12)),
    ),
    "Oceania": (
        ("Australia & New Zealand", "AU NZ", (112, -49, 180, -9)),
        ("Melanesia", "FJ PG SB VU", (139, -25, 183, 0)),
        ("Micronesia", "FM KI MH NR PW", (128, -12, 205, 24)),
        ("Polynesia", "WS TO TV", (173, -24, 193, -4)),
    ),
}

NAMES = {
    "CI": ("Côte d’Ivoire", ["Ivory Coast", "Cote d'Ivoire"]),
    "CN": ("China", ["People's Republic of China"]),
    "CV": ("Cabo Verde", ["Cape Verde"]),
    "CZ": ("Czechia", ["Czech Republic"]),
    "FM": ("Micronesia", ["Federated States of Micronesia"]),
    "GB": ("United Kingdom", ["UK"]),
    "PS": ("Palestine", ["State of Palestine"]),
    "TL": ("Timor-Leste", ["East Timor"]),
    "TR": ("Türkiye", ["Turkey"]),
    "US": ("United States", ["USA", "United States of America"]),
    "VA": ("Vatican City", ["Holy See", "Vatican"]),
}


def read_source(path):
    if path:
        raw = path.read_bytes()
    else:
        with urllib.request.urlopen(SOURCE_URL, timeout=40) as response:
            raw = response.read()
    if hashlib.sha256(raw).hexdigest() != SOURCE_HASH:
        raise ValueError("Natural Earth source did not match the pinned v5.1.2 digest.")
    return json.loads(raw)["features"]


def project(point, meridian=0):
    """Natural Earth I projection, with x/y in the atlas viewBox."""
    lon, lat = point
    longitude = math.radians(lon - meridian)
    latitude = math.radians(lat)
    latitude2 = latitude * latitude
    latitude4 = latitude2 * latitude2
    x = longitude * (0.8707 - 0.131979 * latitude2 + latitude4 * (
        -0.013791 + latitude4 * (0.003971 * latitude2 - 0.001529 * latitude4)
    ))
    y = latitude * (1.007226 + latitude2 * (
        0.015085 + latitude4 * (-0.044475 + 0.028874 * latitude2 - 0.005916 * latitude4)
    ))
    return (500 + 175 * x, 260 - 175 * y)


def bounds(points):
    xs, ys = zip(*points)
    return [round(v, 2) for v in (min(xs), min(ys), max(xs), max(ys))]


def frame_bounds(frame, meridian=0):
    west, south, east, north = frame
    points = [(lon, lat) for lon in (west, east) for lat in (south, north)]
    if south < 0 < north:
        points.extend([(west, 0), (east, 0)])
    return bounds([project(point, meridian) for point in points])


def polygons(feature):
    geometry = feature["geometry"]
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    return geometry["coordinates"]


def area(ring):
    return abs(sum(
        a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])
    )) / 2


def crossings(ring, y):
    return [
        a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])
        for a, b in zip(ring, ring[1:])
        if (a[1] > y) != (b[1] > y)
    ]


def contains(polygon, point):
    x, y = point
    return sum(value > x for ring in polygon for value in crossings(ring, y)) % 2 == 1


def interior_anchor(polygon):
    south = min(point[1] for point in polygon[0])
    north = max(point[1] for point in polygon[0])
    segments = []
    for fraction in (0.2, 0.35, 0.5, 0.65, 0.8):
        y = south + fraction * (north - south)
        points = sorted(x for ring in polygon for x in crossings(ring, y))
        segments.extend((b - a, (a + b) / 2, y) for a, b in zip(points[::2], points[1::2]))
    _, x, y = max(segments)
    return (x, y)


def anchor(feature):
    properties = feature["properties"]
    label = (properties["LABEL_X"], properties["LABEL_Y"])
    shapes = polygons(feature)
    if any(contains(polygon, label) for polygon in shapes):
        return label

    # The source label sometimes sits in water between islands. Use the center
    # of an interior segment on the largest island in that case.
    return interior_anchor(max(shapes, key=lambda shape: area(shape[0])))


def deviation_squared(point, start, end):
    dx, dy = end[0] - start[0], end[1] - start[1]
    offset_x, offset_y = point[0] - start[0], point[1] - start[1]
    distance_squared = dx * dx + dy * dy
    if distance_squared:
        along = max(0, min(1, (offset_x * dx + offset_y * dy) / distance_squared))
        offset_x -= along * dx
        offset_y -= along * dy
    return offset_x * offset_x + offset_y * offset_y


def simplify_ring(points):
    """Drop visually redundant vertices with bounded Douglas-Peucker error."""
    keep = {0, len(points) - 1}
    pending = [(0, len(points) - 1)]
    while pending:
        first, last = pending.pop()
        best_error, best_index = 0.09 ** 2, None
        for index in range(first + 1, last):
            error = deviation_squared(points[index], points[first], points[last])
            if error > best_error:
                best_error, best_index = error, index
        if best_index is not None:
            keep.add(best_index)
            pending.extend(((first, best_index), (best_index, last)))

    if len(keep) < 4:
        return points
    return [points[index] for index in sorted(keep)]


def clip_ring(points, frame):
    west, south, east, north = frame
    result = points[:-1]
    for axis, edge, sign in ((0, west, 1), (1, south, 1), (0, east, -1), (1, north, -1)):
        if not result:
            break
        clipped = []
        for a, b in zip(result[-1:] + result[:-1], result):
            a_inside = sign * (a[axis] - edge) >= 0
            b_inside = sign * (b[axis] - edge) >= 0
            if a_inside != b_inside:
                span = (edge - a[axis]) / (b[axis] - a[axis])
                clipped.append(tuple(a[i] + (b[i] - a[i]) * span for i in range(2)))
            if b_inside:
                clipped.append(b)
        result = clipped
    return result + result[:1]


def pacific_rings(feature):
    for polygon in polygons(feature):
        for ring in polygon:
            west, east = min(point[0] for point in ring), max(point[0] for point in ring)
            for shift in (0, 360):
                if west + shift <= PACIFIC_CONTEXT[2] and east + shift >= PACIFIC_CONTEXT[0]:
                    yield clip_ring([(lon + shift, lat) for lon, lat in ring], PACIFIC_CONTEXT)


def make_geometry(rings, meridian=0):
    paths, drawn_rings = [], []
    for ring in rings:
        if len(ring) < 4:
            continue
        projected = [project(point, meridian) for point in ring]
        simplified = simplify_ring(projected)
        rounded = [(round(x, 2), round(y, 2)) for x, y in simplified]
        if len(set(rounded)) < 3 or area(rounded) < 0.00001:
            continue
        points = [rounded[0]]
        points.extend(b for a, b in zip(rounded, rounded[1:-1]) if a != b)
        paths.append("M" + " ".join(f"{x:g},{y:g}" for x, y in points) + "Z")
        drawn_rings.append(rounded)
    return "".join(paths), drawn_rings


def country_record(feature, geometry, region, meridian=0):
    properties = feature["properties"]
    country_id = properties["ISO_A2_EH"]
    name, aliases = NAMES.get(country_id, (properties["NAME_EN"], []))
    longitude, latitude = anchor(feature)
    if meridian and longitude < meridian - 180:
        longitude += 360
    label = [round(v, 2) for v in project((longitude, latitude), meridian)]
    path, rings = geometry
    if not path:
        raise ValueError(f"No rendered geometry for {country_id}.")
    mainland = max(rings, key=area)
    if not contains(rings, label):
        label = [round(v, 2) for v in interior_anchor([mainland])]
    return {
        "id": country_id,
        "name": name,
        "region": region,
        "path": path,
        "anchor": label,
        "bounds": bounds(point for ring in rings for point in ring),
        **({"aliases": aliases} if aliases else {}),
        **({"marker": True} if area(mainland) < 12 else {}),
    }


def build_atlas(features):
    roster = {code: region for region, codes in REGIONS.items() for code in codes.split()}
    if len(roster) != 195:
        raise ValueError("Expected 195 unique country codes.")
    main_features = {}
    for feature in features:
        properties = feature["properties"]
        code = properties["ISO_A2_EH"]
        if code in roster and (code not in main_features or properties["HOMEPART"] == 1):
            main_features[code] = feature
    if missing := roster.keys() - main_features.keys():
        raise ValueError(f"Missing Natural Earth features for {sorted(missing)}.")

    atlas = {
        "viewBox": VIEW_BOX,
        "countries": [],
        "context": [],
        "regionBounds": {region: frame_bounds(frame) for region, frame in FRAMES.items()},
        "pacific": {
            "viewBox": VIEW_BOX,
            "countries": [],
            "context": [],
            "regionBounds": {"Oceania": frame_bounds(PACIFIC_FRAME, PACIFIC_MERIDIAN)},
        },
    }
    for feature in features:
        properties = feature["properties"]
        code = properties["ISO_A2_EH"]
        context_id = properties["ADM0_A3"]
        region = roster[code] if main_features.get(code) is feature else None

        world_geometry = make_geometry(ring for polygon in polygons(feature) for ring in polygon)
        if region:
            atlas["countries"].append(country_record(feature, world_geometry, region))
        elif world_geometry[0]:
            atlas["context"].append({"id": context_id, "path": world_geometry[0]})

        pacific_geometry = make_geometry(pacific_rings(feature), PACIFIC_MERIDIAN)
        if region == "Oceania":
            atlas["pacific"]["countries"].append(country_record(
                feature, pacific_geometry, region, PACIFIC_MERIDIAN,
            ))
        elif pacific_geometry[0]:
            atlas["pacific"]["context"].append({"id": context_id, "path": pacific_geometry[0]})

    for map_data in (atlas, atlas["pacific"]):
        map_data["countries"].sort(key=lambda country: country["name"].casefold())
        for country in map_data["countries"]:
            x, y = country["anchor"]
            left, top, right, bottom = map_data["regionBounds"][country["region"]]
            if not (left <= x <= right and top <= y <= bottom):
                raise ValueError(f"{country['name']} lies outside its regional frame.")
    return atlas


def build_subregions(atlas):
    groups = {}
    for region, subregions in SUBREGIONS.items():
        pacific = region == "Oceania"
        source = atlas["pacific"] if pacific else atlas
        meridian = PACIFIC_MERIDIAN if pacific else 0
        countries = {country["id"]: country for country in source["countries"] if country["region"] == region}
        remaining = set(countries)
        groups[region] = []
        for name, codes, frame in subregions:
            ids = codes.split()
            left, top, right, bottom = frame_bounds(frame, meridian)
            for country_id in ids:
                remaining.remove(country_id)
                x, y = countries[country_id]["anchor"]
                if not (left <= x <= right and top <= y <= bottom):
                    raise ValueError(f"{country_id} is outside the {name} camera frame.")
            slug = "-".join(name.lower().replace("&", "").split())
            groups[region].append({"id": slug, "name": name, "countries": ids, "bounds": [left, top, right, bottom]})
        if remaining:
            raise ValueError(f"{region} has countries without a practice group: {sorted(remaining)}.")
    return groups


def write_data(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Use an already downloaded v5.1.2 GeoJSON.")
    default_output = ROOT / "public/data/atlas.json"
    parser.add_argument("--output", type=Path, default=default_output)
    parser.add_argument("--regions-output", type=Path, help="Write regions.json to a custom location.")
    arguments = parser.parse_args()
    atlas = build_atlas(read_source(arguments.source))
    subregions = build_subregions(atlas)
    write_data(arguments.output, atlas)
    regions_output = arguments.regions_output
    if regions_output is None and arguments.output.resolve() == default_output:
        regions_output = default_output.with_name("regions.json")
    if regions_output:
        write_data(regions_output, subregions)
    print(f"Wrote {len(atlas['countries'])} countries to {arguments.output}")


if __name__ == "__main__":
    main()
