import json
from pathlib import Path

p = Path(r"C:\download\taisugar-hq-3d-tour\data\taisugar_gis_data.json")
d = json.loads(p.read_text(encoding="utf-8"))

print(f"=== LOCAL BOUNDS ===\n{d['meta']['local_bounds']}")
print(f"=== DEM ===\nmin={d['dem']['min_elevation']}m, max={d['dem']['max_elevation']}m")

print(f"\n=== BUILDINGS ({len(d['buildings'])}) ===")
for i, b in enumerate(d["buildings"]):
    cx, cz = b["centroid"]
    if -480 <= cx <= 520 and -420 <= cz <= 420:
        print(f"{i:03d} | id={b['osm_id']} | name={b['name']!r} | type={b['building_type']} | c={b['centroid']} | h={b['height']} | lv={b['levels']} | pts={len(b['polygon'])} | tags={ {k:v for k,v in b['tags'].items() if k not in ('building',)} }")

print(f"\n=== WATERS ({len(d['waters'])}) ===")
for w in d["waters"]:
    print(f"id={w['osm_id']} | name={w['name']!r} | c={w['centroid']} | pts={len(w['polygon'])}")

print(f"\n=== LEISURES ({len(d['leisures'])}) ===")
for l in d["leisures"]:
    print(f"id={l['osm_id']} | name={l['name']!r} | leisure={l['leisure']} | sport={l['sport']} | c={l['centroid']}")

print(f"\n=== PARKINGS ({len(d['parkings'])}) ===")
for pk in d["parkings"]:
    print(f"id={pk['osm_id']} | name={pk['name']!r} | c={pk['centroid']}")

print(f"\n=== GREEN AREAS ({len(d['green_areas'])}) ===")
for g in d["green_areas"]:
    print(f"id={g['osm_id']} | name={g['name']!r} | landuse={g['landuse']} | c={g['centroid']}")

print(f"\n=== NAMED ROADS ===")
road_names = {}
for r in d["roads"]:
    key = (r["name"], r["highway"])
    road_names[key] = road_names.get(key, 0) + 1
for k, cnt in sorted(road_names.items()):
    print(f"  {k}: {cnt} segs")

print(f"\n=== POIS ({len(d['pois'])}) ===")
for poi in d["pois"]:
    print(f"id={poi['id']} | name={poi['name']!r} | pos=({poi['x']}, {poi['z']}) | tags={poi['tags']}")
