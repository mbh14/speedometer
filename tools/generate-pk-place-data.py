"""Generate the web-only ODbL nearby-place data; see place-data/README.md."""
import argparse
import json
from pathlib import Path

import osmium
from shapely import Point, STRtree, make_valid
from shapely.geometry import shape

KINDS = ["city", "town", "village", "hamlet", "suburb", "neighbourhood", "quarter"]


class Settlements(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.places = []

    def node(self, node):
        kind = node.tags.get("place")
        if kind not in KINDS or not node.location.valid():
            return
        name = (node.tags.get("name:en") or node.tags.get("name") or "").strip()
        if name and len(name) <= 100:
            self.places.append([round(node.location.lat * 100000),
                                round(node.location.lon * 100000), name, KINDS.index(kind)])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf")
    parser.add_argument("districts")
    parser.add_argument("--output", default="place-data")
    args = parser.parse_args()

    features = json.loads(Path(args.districts).read_text())["features"]
    names = [f["properties"]["shapeName"].strip() for f in features]
    tree = STRtree([make_valid(shape(f["geometry"])) for f in features])
    settlements = Settlements()
    settlements.apply_file(args.pbf)
    rows = []
    for lat, lon, name, kind in settlements.places:
        indices = tree.query(Point(lon / 100000, lat / 100000), predicate="covered_by")
        district = names[int(indices[0])] if len(indices) == 1 else ""
        rows.append([lat, lon, name, kind, district])
    rows.sort(key=lambda row: (row[0], row[1], row[2]))
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    # Six fixed parts, so every browser downloads the same URLs.
    size = (len(rows) + 5) // 6
    for i in range(6):
        batch = rows[i * size:(i + 1) * size]
        districts = sorted({row[4] for row in batch})
        lookup = {district: n for n, district in enumerate(districts)}
        data = {"districts": districts, "places": [r[:4] + [lookup[r[4]]] for r in batch]}
        (output / f"pk-{i + 1}.json").write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
