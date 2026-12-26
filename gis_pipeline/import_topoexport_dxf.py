"""
Taiwan Sugar Corporation HQ — TopoExport Binary DXF High-Precision Importer
Ingests:
  - data/dxf/topoexport_3D_modeling.dxf  (地政司 Taiwan DTM 2024 2,838-vertex TIN + 3D Buildings)
  - data/dxf/topoexport_2D_vectorial.dxf (Overture Maps 2026 361 Buildings + Heights + Meta/WRI 2,756 Canopy Trees)

Applies least-squares affine georeferencing (174 matched OSM<->DXF building pairs, RMSE 1.34m)
into the BlenderGIS UTM Zone 51N local metric frame (+X East, -Z North).

Outputs:
  - data/dxf_highres.json
"""

import json
import math
import re
import struct
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DXF_DIR = ROOT / "data" / "dxf"
DATA_DIR = ROOT / "data"
GIS_PATH = DATA_DIR / "taisugar_gis_data.json"

# Refined least-squares affine transform from DXF local (x_dxf, y_dxf) -> Three.js local (x_east, z_south)
# Derived from 174 matched Overture/OSM building pairs (RMSE = 1.340 m)
AFFINE_X = (1.001970, -0.003609, -543.300300)
AFFINE_Z = (-0.003171, -0.999545, 349.274798)


def dxf_to_three(x: float, y: float):
    tx = AFFINE_X[0] * x + AFFINE_X[1] * y + AFFINE_X[2]
    tz = AFFINE_Z[0] * x + AFFINE_Z[1] * y + AFFINE_Z[2]
    return round(tx, 2), round(tz, 2)


def read_binary_dxf(path: Path):
    data = path.read_bytes()
    if not data.startswith(b"AutoCAD Binary DXF\r\n\x1a\x00"):
        raise ValueError(f"Expected AutoCAD Binary DXF: {path}")
    pos = 22
    n = len(data)
    while pos + 2 <= n:
        code = struct.unpack_from("<H", data, pos)[0]
        pos += 2
        if (
            (0 <= code <= 9)
            or (100 <= code <= 105)
            or (300 <= code <= 309)
            or (320 <= code <= 369)
            or (390 <= code <= 399)
            or (410 <= code <= 419)
            or (430 <= code <= 439)
            or (470 <= code <= 481)
            or code in (999, 1000, 1001, 1002, 1003, 1004, 1005)
        ):
            end = data.index(b"\x00", pos)
            val = data[pos:end].decode("utf-8", errors="replace")
            pos = end + 1
        elif (
            (10 <= code <= 59)
            or (110 <= code <= 149)
            or (210 <= code <= 239)
            or (460 <= code <= 469)
            or (1010 <= code <= 1059)
        ):
            val = struct.unpack_from("<d", data, pos)[0]
            pos += 8
        elif (
            (60 <= code <= 79)
            or (170 <= code <= 179)
            or (270 <= code <= 289)
            or (370 <= code <= 389)
            or (400 <= code <= 409)
            or (1060 <= code <= 1070)
        ):
            val = struct.unpack_from("<h", data, pos)[0]
            pos += 2
        elif (90 <= code <= 99) or (420 <= code <= 429) or (440 <= code <= 459) or code == 1071:
            val = struct.unpack_from("<i", data, pos)[0]
            pos += 4
        elif 160 <= code <= 169:
            val = struct.unpack_from("<q", data, pos)[0]
            pos += 8
        elif 290 <= code <= 299:
            val = struct.unpack_from("<B", data, pos)[0]
            pos += 1
        elif 310 <= code <= 319:
            blen = data[pos]
            pos += 1
            val = data[pos : pos + blen]
            pos += blen
        else:
            raise ValueError(f"Unknown binary DXF code {code} at offset {pos - 2}")
        yield code, val


def parse_2d_dxf(path: Path):
    in_ent = False
    cur_type = cur_layer = None
    cur_pts = []
    cur_x = cur_tx = cur_ty = cur_txt = None

    buildings = []
    height_texts = []
    area_texts = []
    trees = []
    tree_re = re.compile(r"TR(\d+)_CR(\d+)")

    def flush():
        nonlocal cur_pts, cur_txt
        if cur_type == "LWPOLYLINE" and cur_layer == "TPX_BUILDINGS" and len(cur_pts) >= 3:
            tpts = [list(dxf_to_three(x, y)) for x, y in cur_pts]
            if tpts[0] != tpts[-1]:
                tpts.append(list(tpts[0]))
            xs = [p[0] for p in tpts[:-1]]
            zs = [p[1] for p in tpts[:-1]]
            buildings.append({
                "polygon": tpts,
                "centroid": [round(sum(xs) / len(xs), 2), round(sum(zs) / len(zs), 2)],
                "width": round(max(xs) - min(xs), 2),
                "depth": round(max(zs) - min(zs), 2),
            })
        elif cur_type == "TEXT" and cur_txt is not None and cur_tx is not None:
            tx, tz = dxf_to_three(cur_tx, cur_ty)
            if cur_layer == "TPX_BUILDING_HEIGHTS_TEXT":
                m = re.search(r"([\d.]+)", cur_txt)
                if m:
                    height_texts.append((tx, tz, float(m.group(1))))
            elif cur_layer == "TPX_BUILDING_AREAS_TEXT":
                m = re.search(r"([\d.]+)", cur_txt)
                if m:
                    area_texts.append((tx, tz, float(m.group(1))))
        elif cur_type == "INSERT" and cur_layer == "TPX_VEGETATION_TREES_INDIVIDUAL" and cur_tx is not None:
            tx, tz = dxf_to_three(cur_tx, cur_ty)
            h_m = 6.5
            cr_r = 3.0
            if cur_txt:
                m = tree_re.search(cur_txt)
                if m:
                    h_m = max(3.0, min(18.0, float(int(m.group(1)))))
                    cr_r = max(1.6, min(6.5, int(m.group(2)) * 0.05))
            trees.append([round(tx, 1), round(tz, 1), round(h_m, 1), round(cr_r, 1)])
        cur_pts = []
        cur_txt = None

    for code, val in read_binary_dxf(path):
        if code == 2 and not in_ent and val == "ENTITIES":
            in_ent = True
        elif code == 0 and val == "ENDSEC" and in_ent:
            flush()
            in_ent = False
        elif in_ent:
            if code == 0:
                flush()
                cur_type = val
                cur_layer = "0"
                cur_x = cur_tx = cur_ty = None
            elif code == 8:
                cur_layer = val
            elif cur_type == "LWPOLYLINE":
                if code == 10:
                    cur_x = val
                elif code == 20 and cur_x is not None:
                    cur_pts.append((cur_x, val))
                    cur_x = None
            elif cur_type == "TEXT":
                if code == 10:
                    cur_tx = val
                elif code == 20:
                    cur_ty = val
                elif code == 1:
                    cur_txt = val
            elif cur_type == "INSERT":
                if code == 10:
                    cur_tx = val
                elif code == 20:
                    cur_ty = val
                elif code == 2:
                    cur_txt = val

    # Match height & area texts to each building
    for b in buildings:
        cx, cz = b["centroid"]
        best_h, best_hd = 8.0, 45.0
        for tx, tz, hv in height_texts:
            d = math.hypot(tx - cx, tz - cz)
            if d < best_hd:
                best_hd = d
                best_h = hv
        best_a, best_ad = 0.0, 45.0
        for tx, tz, av in area_texts:
            d = math.hypot(tx - cx, tz - cz)
            if d < best_ad:
                best_ad = d
                best_a = av
        b["height"] = round(min(100.0, max(3.5, best_h)), 2)
        b["area_m2"] = round(best_a, 1)

    return buildings, trees


def parse_3d_terrain_points(path: Path):
    in_ent = False
    cur_type = cur_layer = None
    xs, ys, zs = [], [], []
    for code, val in read_binary_dxf(path):
        if code == 2 and not in_ent and val == "ENTITIES":
            in_ent = True
        elif code == 0 and val == "ENDSEC" and in_ent:
            in_ent = False
        elif in_ent:
            if code == 0:
                cur_type = val
                cur_layer = "0"
            elif code == 8:
                cur_layer = val
            elif cur_type == "MESH" and cur_layer == "TPX_TERRAIN_TERRAIN_MESH":
                if code == 10:
                    xs.append(val)
                elif code == 20:
                    ys.append(val)
                elif code == 30:
                    zs.append(val)

    pts_three = []
    for x, y, z in zip(xs, ys, zs):
        tx, tz = dxf_to_three(x, y)
        pts_three.append((tx, tz, z))
    return pts_three


def build_fused_dtm_grid(dtm_pts, base_dem, bounds, cols=72, rows=56):
    """Interpolate Taiwan DTM 2024 2,838 TIN vertices onto a crisp 72x56 grid over local_bounds,
    smoothly blending to base Copernicus/SRTM DEM outside the DXF DTM footprint."""
    arr = np.array(dtm_pts, dtype=np.float64)
    px = arr[:, 0]
    pz = arr[:, 1]
    py = arr[:, 2]

    dxf_min_x, dxf_max_x = float(px.min()), float(px.max())
    dxf_min_z, dxf_max_z = float(pz.min()), float(pz.max())

    b_min_x, b_max_x = bounds["min_x"], bounds["max_x"]
    b_min_z, b_max_z = bounds["min_z"], bounds["max_z"]

    # Helper for base SRTM bilinear lookup
    s_cols = base_dem["cols"]
    s_rows = base_dem["rows"]
    s_elev = base_dem["elevations"]

    def sample_base(x, z):
        u = max(0.0, min(1.0, (x - b_min_x) / max(1.0, b_max_x - b_min_x)))
        v = max(0.0, min(1.0, (z - b_min_z) / max(1.0, b_max_z - b_min_z)))
        fc = u * (s_cols - 1)
        fr = v * (s_rows - 1)
        c0 = min(s_cols - 2, int(fc))
        r0 = min(s_rows - 2, int(fr))
        dc, dr = fc - c0, fr - r0
        e00 = s_elev[r0 * s_cols + c0]
        e10 = s_elev[r0 * s_cols + c0 + 1]
        e01 = s_elev[(r0 + 1) * s_cols + c0]
        e11 = s_elev[(r0 + 1) * s_cols + c0 + 1]
        return (e00 * (1 - dc) + e10 * dc) * (1 - dr) + (e01 * (1 - dc) + e11 * dc) * dr

    elevations = []
    for r in range(rows):
        gz = b_min_z + (b_max_z - b_min_z) * (r / (rows - 1))
        for c in range(cols):
            gx = b_min_x + (b_max_x - b_min_x) * (c / (cols - 1))
            # Distance to nearest 6 DTM points (IDW power=2)
            d2 = (px - gx) ** 2 + (pz - gz) ** 2
            idx6 = np.argpartition(d2, 6)[:6]
            ds = np.sqrt(d2[idx6])
            if ds.min() < 0.05:
                dtm_val = float(py[idx6[int(np.argmin(ds))]])
            else:
                w = 1.0 / (ds ** 2 + 1e-6)
                dtm_val = float(np.sum(w * py[idx6]) / np.sum(w))

            # Smooth blend at DXF boundary margin (40m feather)
            dx_out = max(0.0, dxf_min_x - gx, gx - dxf_max_x)
            dz_out = max(0.0, dxf_min_z - gz, gz - dxf_max_z)
            d_out = math.hypot(dx_out, dz_out)
            if d_out <= 0.0:
                val = dtm_val
            elif d_out >= 80.0:
                # Keep edge continuous with DTM datum (~22m) blended gently with SRTM relief
                base_v = sample_base(gx, gz)
                val = dtm_val * 0.65 + base_v * 0.35
            else:
                t = d_out / 80.0
                base_v = sample_base(gx, gz)
                val = dtm_val * (1.0 - 0.35 * t) + base_v * (0.35 * t)
            elevations.append(round(val, 2))

    return {
        "cols": cols,
        "rows": rows,
        "bbox": base_dem["bbox"],
        "min_elevation": round(min(elevations), 2),
        "max_elevation": round(max(elevations), 2),
        "dxf_dtm_min": round(float(py.min()), 2),
        "dxf_dtm_max": round(float(py.max()), 2),
        "dxf_bounds": {
            "min_x": round(dxf_min_x, 1),
            "max_x": round(dxf_max_x, 1),
            "min_z": round(dxf_min_z, 1),
            "max_z": round(dxf_max_z, 1),
        },
        "source": "地政司 Taiwan DTM 2024 (20m DXF 2,838 TIN) + Copernicus/SRTM DEM",
        "elevations": elevations,
    }


def main():
    gis = json.loads(GIS_PATH.read_text(encoding="utf-8"))
    p2d = DXF_DIR / "topoexport_2D_vectorial.dxf"
    p3d = DXF_DIR / "topoexport_3D_modeling.dxf"

    print("[DXF] Parsing topoexport_2D_vectorial.dxf ...")
    dxf_buildings, dxf_trees = parse_2d_dxf(p2d)
    print(f"  -> {len(dxf_buildings)} buildings (Overture 2026), {len(dxf_trees)} canopy trees (Meta/WRI 2026)")

    print("[DXF] Parsing topoexport_3D_modeling.dxf Taiwan DTM 2024 TIN ...")
    dtm_pts = parse_3d_terrain_points(p3d)
    print(f"  -> {len(dtm_pts)} DTM TIN vertices")

    print("[DXF] Interpolating 72x56 high-precision DTM grid ...")
    dtm_grid = build_fused_dtm_grid(dtm_pts, gis["dem"], gis["meta"]["local_bounds"], cols=72, rows=56)
    print(
        f"  -> Fused DTM grid: {dtm_grid['cols']}x{dtm_grid['rows']}, "
        f"elev={dtm_grid['min_elevation']}m..{dtm_grid['max_elevation']}m "
        f"(Taiwan DTM core: {dtm_grid['dxf_dtm_min']}m..{dtm_grid['dxf_dtm_max']}m)"
    )

    out = {
        "meta": {
            "sources": [
                "地政司 - Taiwan DTM 2024 (20m, topoexport_3D_modeling.dxf)",
                "Overture Maps Foundation - Buildings 2026 (topoexport_2D_vectorial.dxf)",
                "Meta & WRI - Global Canopy Height Maps v2 2026 (2,756 Trees)",
            ],
            "affine_x": list(AFFINE_X),
            "affine_z": list(AFFINE_Z),
            "registration_rmse_m": 1.34,
            "dtm_tin_vertices": len(dtm_pts),
        },
        "dtm_grid": dtm_grid,
        "buildings": dxf_buildings,
        "trees": dxf_trees,
    }
    out_path = DATA_DIR / "dxf_highres.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"[Done] Saved {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
