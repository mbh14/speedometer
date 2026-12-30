# Pakistan nearby-place index (web only)

This is a static, generalized gazetteer of 30,061 named settlement points. It is not an address database and does not claim to establish legal village or neighbourhood boundaries.

- **Settlement source:** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via the [Geofabrik Pakistan extract](https://download.geofabrik.de/asia/pakistan.html) downloaded 2026-12-30, whose server metadata reported an extract modified 2026-12-29. The derived settlement data in `pk-*.json` is distributed under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **District source:** [geoBoundaries gbOpen PAK ADM2](https://www.geoboundaries.org/api/current/gbOpen/PAK/ADM2/), 2019 boundaries, identified as Public Domain in the source metadata. The simplified geometries were used only to label the mapped settlement points; some newer district names may therefore differ. The app prefers the current district from the geocoder if supplied.
- Changes: selected named place nodes (city, town, village, hamlet, suburb, neighbourhood, quarter), preferred English names where available, rounded coordinates to 5 decimal places, associated a district where an unambiguous polygon covers a point, and compacted the rows into six JSON files. No user GPS history, private addresses, or contributor metadata is included.

Each file contains `districts` (strings) and `places` (rows of latitude × 100000, longitude × 100000, name, type index, district index). Type indices: city, town, village, hamlet, suburb, neighbourhood, quarter.

The web app downloads the same six static files when location-name lookup is enabled and a fix is in Pakistan's approximate geographic bounds. It searches locally, without a new third-party reverse-geocoding request. Nearby mapped names are estimates. If no suitable point is returned, the existing BigDataCloud lookup supplies the broader area; outside the index's coverage the web app uses the existing service only.

Regenerate using the official public Geofabrik extract and geoBoundaries simplified ADM2 GeoJSON:
```sh
python -m pip install osmium shapely
python tools/generate-pk-place-data.py pakistan-latest.osm.pbf geoBoundaries-PAK-ADM2_simplified.geojson
```

This data is not packaged into the Android APK.
