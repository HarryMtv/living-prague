#!/bin/sh
# Prague's own recipe: official IPR Praha 3D building model (I3S CC BY 4.0) with OSM, Overture and Terrarium terrain.
# Run through `pnpm run bake` (tools/bake.sh) with CITY=prague.
set -e
: "${ROOT:?run this with: pnpm run bake}"; cd "$ROOT"; B=tools/bake; P=cities/prague/bake; C=cities/$CITY
mkdir -p "$G/osm" "$G/overture" "$G/i3s" "$G/ras" "$G/misc" "$OUT" "$ROOT/data"
V=$ROOT/.geo/venv-prague
[ -x "$V/bin/python" ] || { uv venv -q --python 3.12 "$V"; uv pip install -q --python "$V/bin/python" -r $P/requirements.txt; }
PY=$V/bin/python
cfg() { "$PY" -c "import json,sys; v=json.load(open('$C/bake.json')).get(sys.argv[1]); print('\n'.join(v) if isinstance(v,list) else (v or ''))" "$1"; }
get() { [ -s "$2" ] || { echo "downloading $1"; curl -fSL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
OSM=$(cfg osm)
get "$OSM" "$G/osm/region.osm.pbf"
i=0; cfg gtfs | while read -r u; do [ -n "$u" ] || continue; get "$u" "$G/misc/gtfs_$i.zip" || echo "could not fetch $u"; i=$((i + 1)); done
[ -s "$G/overture/water.parquet" ] || "$PY" $B/fetch_overture.py "$G/overture"
[ -s "$G/i3s/nodes.json" ] && [ "$(ls "$G/i3s"/*.drc 2>/dev/null | wc -l)" -ge 1000 ] || "$PY" $P/fetch_i3s.py "$G/i3s"
[ -s "$G/osm/layers.pkl" ] || "$PY" $B/osm_extract.py "$G/osm/region.osm.pbf" "$G/osm/layers.pkl"
[ -s "$G/i3s_tiles.pkl" ] || "$PY" $P/i3s_split.py "$G/i3s" "$G/i3s_tiles.pkl"
[ -s "$G/ras/dtm10f.npy" ] || "$PY" $B/fill_dtm.py "$G/ras"
"$PY" $P/bake.py "$G" "$OUT"
"$PY" $B/shore.py "$G" "$OUT"
"$PY" $P/shapes.py "$G" "$OUT"
"$PY" $B/codec.py "$OUT"
# building cards: OSM/RÚIAN addresses, use, floors, Czech heritage, and Wikidata/Wikipedia links
"$PY" $P/fetch_wiki.py "$G/records"
"$PY" $P/records.py "$G" "$OUT"
# per-vertex building ages for the "city in a year" timeline slider
npx tsx $P/years.ts "$OUT"
# Vltava flood lines (Q20/Q100/Q2002), flood protection barriers (PPO), Blanka & Metro tunnels
"$PY" $P/overlays.py "$G" "$OUT"
# historic plans (1791-1944) and aerial orthophotos (1938-2025) from IPR Praha
"$PY" $P/pastmaps.py "$G" "$OUT"
# safety heatmap (Policie ČR monthly grid + ČSÚ SLDB 2021 population): only when a local CSV is supplied
CSV=${CRIME_CSV:-$ROOT/docs/kriminalita_praha_bunky_mesice.csv}
if [ -s "$CSV" ]; then python3 "$P/crime.py" --csv "$CSV" --out "$C/static/city/crime/data.json"; fi
# noise map (IPR Praha ZÚR 2011) & land prices (IPR Praha Cenová mapa): optional, network, never fatal
if [ "${BAKE_HEATMAPS:-0}" = "1" ]; then
  python3 "$P/noise.py" --out "$C/static/city/noise/data.json" || echo "noise.py: skipped (network or upstream unavailable)" >&2
  python3 "$P/prices.py" --out "$C/static/city/prices/data.json" || echo "prices.py: skipped (network or upstream unavailable)" >&2
fi
echo "$CITY baked with IPR Praha 3D buildings into $OUT"
