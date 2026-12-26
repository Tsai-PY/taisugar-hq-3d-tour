"""
Taiwan Sugar Corporation HQ (台灣糖業股份有限公司・台糖總公司) — GIS Data Fusion & Catalog Builder
Fuses:
  1. Real OpenStreetMap (OSM) building footprints, roads (生產路, 崇聖路, 崇元二街, 台鐵縱貫線, 園區內部車道),
     YouBike 2.0 & Tainan City Bus stops
  2. Real Copernicus/SRTM DEM elevation grid (21m - 32m)
  3. Official Taiwan Sugar Corporation HQ Campus Map (taisugar_hq_map.jpg) + Google Satellite Z18 alignment:
     - 生產路 (Main East-West Arterial dividing North & South campus)
     - 北側・研究所研發部門（北區）：台糖研究所、員工停車場（圓形車道草坪）、停車場、國際會議廳、台酵公司
     - 台糖公司總管理處（西側大區）：守衛室、圓形大草坪、西南側大草坪、餐廳、演講廳、停車場、秘書處公關組、
       記者室、台糖環境檢測中心、網球場、籃球場、台糖博物館、台糖公司訓練中心、福利社（台糖冰店）、員工休閒中心
     - 研究所行政部門（東北區）：蘭花展售室、停車場、力行館訓練教室、研究所行政大樓
     - 研究所研發部門（東南區）：作業室、大型溫室群（3 座）、網室群（2 座）

Outputs:
  - data/taisugar_campus_bundle.json
  - data/taisugar_campus_bundle.js  (window.TAISUGAR_CAMPUS_DATA for instant zero-CORS loading)
"""

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
GIS_PATH = DATA_DIR / "taisugar_gis_data.json"
DXF_PATH = DATA_DIR / "dxf_highres.json"

# Active clip bounds in local meters (matching 1400m x 1100m Google Satellite terrain)
CLIP_X = (-680.0, 680.0)
CLIP_Z = (-550.0, 510.0)


def rect_poly(x0: float, z0: float, x1: float, z1: float):
    return [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]]


def poly_centroid(pts):
    core = pts[:-1] if len(pts) > 3 and pts[0] == pts[-1] else pts
    return [
        round(sum(p[0] for p in core) / len(core), 2),
        round(sum(p[1] for p in core) / len(core), 2),
    ]


# Real OSM buildings inside the Taisugar HQ campus matched by OSM ID
OSM_CAMPUS_META = {
    1112195232: {
        "name": "台糖研究所主樓",
        "code": "RI-Main",
        "en": "Taiwan Sugar Research Institute (North Main Building)",
        "zone": "north_rd",
        "zone_label": "北側・研究所研發部門（北區）",
        "category": "research",
        "floors": "地上 3 層",
        "height": 14.5,
        "color": "#c97b6b",
        "roof_color": "#8b3a3a",
        "desc": "台糖研究所北區主研究大樓（OSM 實測輪廓，Wikidata Q9590354），涵蓋蔗糖育種、生物技術、土壤肥料與農業資材研發核心實驗室。",
    },
    692683315: {
        "name": "台糖環境檢測中心暨總管理處本館",
        "code": "EnvLab",
        "en": "Taisugar Environmental Testing Center & HQ Annex",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "hq",
        "floors": "地上 3 層",
        "height": 13.5,
        "color": "#e08b57",
        "roof_color": "#9a4b22",
        "desc": "結合台糖公司總管理處核心辦公空間與國家認證級「台糖環境檢測中心」，負責水質、土壤、空氣及農產品安全檢驗分析。",
    },
    692683316: {
        "name": "總管理處南棟行政大樓",
        "code": "HQ-S",
        "en": "HQ South Administration Wing",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "hq",
        "floors": "地上 3 層",
        "height": 12.0,
        "color": "#d99263",
        "roof_color": "#8d4d25",
        "desc": "台糖公司總管理處南側業務處室辦公大樓，串聯資訊、企劃與事業部行政辦公機能。",
    },
    692683317: {
        "name": "台糖博物館",
        "code": "Museum",
        "en": "Taiwan Sugar Museum",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "landmark",
        "floors": "地上 2 層典藏館",
        "height": 11.0,
        "color": "#eab308",
        "roof_color": "#a16207",
        "desc": "典藏百年臺灣糖業歷史文物、糖廠鐵道文獻、製糖機械模型與台糖企業轉型特展，位於籃球場南側、園區核心步道路口。",
    },
    692683318: {
        "name": "員工休閒中心",
        "code": "Rec-C",
        "en": "Employee Recreation Center",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "facility",
        "floors": "地上 2 層挑高活動館",
        "height": 11.5,
        "color": "#facc15",
        "roof_color": "#ca8a04",
        "desc": "總管理處東側大型黃頂活動館舍，提供室內運動場地、社團集會、員工康樂活動與大型展演空間。",
    },
    692683319: {
        "name": "糖業科研二館（太陽能屋頂棟）",
        "code": "RD-2",
        "en": "Sugar Science & Biotech Wing North",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "research",
        "floors": "地上 3 層（光電屋頂）",
        "height": 12.0,
        "color": "#cbd5e1",
        "roof_color": "#475569",
        "desc": "台糖博物館東側科研大樓，屋頂設有太陽能光電發電陣列，落實台糖綠能循環經濟理念。",
    },
    692683320: {
        "name": "糖業科研三館（綜合試驗樓）",
        "code": "RD-3",
        "en": "Sugar Science & Biotech Wing Central",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "research",
        "floors": "地上 3 層",
        "height": 12.0,
        "color": "#d1d5db",
        "roof_color": "#4b5563",
        "desc": "位於總管理處中東側之實驗研究棟，鄰近員工休閒中心，進行生技產品與農業資材試驗。",
    },
    692683321: {
        "name": "糖業科研四館（南側試驗樓）",
        "code": "RD-4",
        "en": "Sugar Science & Biotech Wing South",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "research",
        "floors": "地上 2 層",
        "height": 10.0,
        "color": "#e5a97c",
        "roof_color": "#925d36",
        "desc": "總管理處中南側實驗館舍，緊鄰南側環區道路與休憩綠地。",
    },
    973986345: {
        "name": "總管理處西南資材館",
        "code": "Depot",
        "en": "Southwest Archive & Facility Annex",
        "zone": "hq_west",
        "zone_label": "台糖公司總管理處（西側大區）",
        "category": "facility",
        "floors": "地上 2 層",
        "height": 7.5,
        "color": "#94a3b8",
        "roof_color": "#475569",
        "desc": "位於西南側大草坪旁之檔案與資材附屬館舍。",
    },
}


def make_extra_building(
    osm_id: int,
    name: str,
    code: str,
    en: str,
    zone: str,
    zone_label: str,
    category: str,
    floors: str,
    height: float,
    color: str,
    roof_color: str,
    polygon,
    desc: str,
    style: str = "standard",
    fixed_wall_color: bool = False,
):
    c = poly_centroid(polygon)
    return {
        "osm_id": osm_id,
        "name": name,
        "code": code,
        "en": en,
        "zone": zone,
        "zone_label": zone_label,
        "category": category,
        "floors": floors,
        "height": height,
        "color": color,
        "roof_color": roof_color,
        "style": style,
        "fixed_wall_color": fixed_wall_color,
        "centroid": c,
        "polygon": polygon,
        "desc": desc,
        "is_campus": True,
    }


# Buildings from Official Map (taisugar_hq_map.jpg) + Google Satellite Z18 footprints
EXTRA_CAMPUS_BUILDINGS = [
    # --- 1. 北側・研究所研發部門（北區） ---
    make_extra_building(
        -101,
        "北區生化育種大樓",
        "Bio-N",
        "North Biotech & Breeding Building",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 3 層",
        13.0,
        "#c084fc",
        "#7e22ce",
        rect_poly(-98, -304, -64, -274),
        "研究所北區西北側紫紅頂研發大樓，進行糖業生技研發與蘭花育種分子生物研究。",
    ),
    make_extra_building(
        -102,
        "北區實驗室北排（西棟）",
        "Lab-NW",
        "North Lab Wing West",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 2 層",
        8.5,
        "#b47b56",
        "#78350f",
        rect_poly(-56, -304, -18, -290),
        "台糖研究所北區北側實驗室與儀器分析空間。",
    ),
    make_extra_building(
        -103,
        "北區實驗室北排（東棟）",
        "Lab-NE",
        "North Lab Wing East",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 2 層",
        8.5,
        "#b47b56",
        "#78350f",
        rect_poly(12, -304, 62, -290),
        "國際會議廳北側之農業資材與微生物實驗室。",
    ),
    make_extra_building(
        -104,
        "國際會議廳",
        "Conf",
        "International Conference Hall",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "landmark",
        "地上 2 層階梯演講廳",
        12.5,
        "#86efac",
        "#15803d",
        rect_poly(6, -268, 42, -248),
        "研究所北區重要學術與企業會議殿堂，舉辦國際糖業研討會、生技成果發表與大型企業會議。",
    ),
    make_extra_building(
        -105,
        "台酵公司",
        "BioFerm",
        "Taiwan Bio-Fermentation Co. (台酵公司)",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 2 層研發廠館",
        11.0,
        "#f472b6",
        "#be185d",
        [[2, -236], [38, -236], [38, -222], [18, -222], [18, -188], [2, -188], [2, -236]],
        "L 型建築量體（位於國際會議廳南側、緊鄰生產路北側），專注微生物發酵技術、益生菌與生技機能產品研發量產。",
    ),
    make_extra_building(
        -106,
        "北區東側試驗室（北）",
        "Lab-E1",
        "North Zone East Lab A",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 2 層",
        9.0,
        "#6ee7b7",
        "#047857",
        rect_poly(74, -260, 94, -236),
        "位於北區東側綠蔭帶之微生物培養與試驗附屬館。",
    ),
    make_extra_building(
        -107,
        "北區東側試驗室（南）",
        "Lab-E2",
        "North Zone East Lab B",
        "north_rd",
        "北側・研究所研發部門（北區）",
        "research",
        "地上 2 層",
        8.5,
        "#6ee7b7",
        "#047857",
        rect_poly(74, -206, 94, -184),
        "生產路北側入口東隅之試驗分析室。",
    ),

    # --- 2. 台糖公司總管理處（西側大區） ---
    make_extra_building(
        -201,
        "守衛室",
        "Gate",
        "Main Gate Security Guardhouse",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "facility",
        "地上 1 層崗哨",
        4.5,
        "#fbbf24",
        "#b45309",
        rect_poly(6, -150, 20, -140),
        "臺南市東區生產路 68 號台糖總公司正門守衛室，負責來賓登記、園區安全維護與導引服務。",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -202,
        "總管理處西側迎賓館",
        "Guest-W",
        "West Reception Pavilion",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層磚瓦建築",
        9.5,
        "#f9a88b",
        "#b44c2e",
        rect_poly(-96, -112, -72, -90),
        "位於圓形大草坪西側林蔭間的紅瓦迎賓建築，保有台糖典雅園區建築風貌。",
    ),
    make_extra_building(
        -203,
        "餐廳（台糖員工餐廳）",
        "Dining",
        "Staff Cafeteria & Dining Hall",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "facility",
        "地上 2 層",
        8.5,
        "#fdba74",
        "#c2410c",
        rect_poly(-96, -48, -68, -32),
        "位於圓形大草坪西南側，提供台糖同仁與訪客餐飲及交流休憩空間，東鄰演講廳。",
    ),
    make_extra_building(
        -204,
        "演講廳",
        "Aud",
        "Taisugar HQ Auditorium",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "landmark",
        "地上 2 層挑高禮堂",
        10.5,
        "#f59e0b",
        "#b45309",
        rect_poly(-64, -48, -40, -32),
        "台糖公司總管理處大型集會與演講廳，舉辦公司慶典、員工教育講座與政策宣導活動。",
    ),
    make_extra_building(
        -205,
        "秘書處公關組",
        "PR",
        "Secretariat & Public Relations Division",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        8.5,
        "#fcd34d",
        "#a16207",
        rect_poly(-96, 4, -70, 22),
        "負責台糖公司公共關係、企業形象溝通、新聞聯絡與貴賓參訪接待，東側緊鄰記者室。",
    ),
    make_extra_building(
        -206,
        "記者室",
        "Press",
        "Media & Press Room",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        7.5,
        "#fde68a",
        "#b45309",
        rect_poly(-64, 4, -44, 22),
        "媒體記者採訪聯誼與新聞發布支援空間，緊鄰秘書處公關組與西南側大草坪。",
    ),
    make_extra_building(
        -207,
        "台糖總管理處迎賓行政廊",
        "HQ-Main",
        "Taisugar HQ Main Pavilion",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層紅瓦長棟",
        10.5,
        "#e07a5f",
        "#9e3b24",
        rect_poly(-24, -48, 22, -32),
        "正對圓形大草坪與中央噴水圓環的經典紅瓦屋頂行政長樓，展現台糖總管理處歷史底蘊。",
    ),
    make_extra_building(
        -208,
        "台糖公司訓練中心",
        "Train",
        "Taisugar Corporate Training Center",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "landmark",
        "地上 3 層訓練大樓",
        12.5,
        "#d97757",
        "#8c3b22",
        rect_poly(110, -148, 148, -122),
        "位於網球場東側、生產路南側之企業人才培訓中心，設有階梯教室、研討室與數位教學設備。",
    ),
    make_extra_building(
        -209,
        "福利社（台糖冰店・生產路54號）",
        "Shop",
        "Employee Welfare Store & Taisugar Ice Cream",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "landmark",
        "地上 2 層賣場與冰品部",
        7.5,
        "#fb7185",
        "#be123c",
        rect_poly(156, -148, 200, -116),
        "臺南知名打卡名店「台糖冰店（生產路54號）」與員工福利社所在地！販售台糖招牌紅豆牛奶冰、酵母冰、安心豚肉品及台糖生技產品。",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -210,
        "中區檢驗實驗樓（北）",
        "Lab-C1",
        "Central Testing Annex North",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        9.5,
        "#fb923c",
        "#9a3412",
        rect_poly(56, -8, 94, 18),
        "台糖博物館南側之檢驗與業務支援辦公樓。",
    ),
    make_extra_building(
        -211,
        "中區檢驗實驗樓（南）",
        "Lab-C2",
        "Central Testing Annex South",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        9.5,
        "#38bdf8",
        "#0369a1",
        rect_poly(56, 24, 94, 48),
        "鄰近總管理處南側園區主幹道之研究分析棟。",
    ),
    make_extra_building(
        -212,
        "南區綜合業務館",
        "HQ-SW",
        "South Operations Building",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        9.5,
        "#94a3b8",
        "#475569",
        rect_poly(-30, 76, 48, 98),
        "園區南側綜合辦公暨檔案管理館舍。",
    ),
    make_extra_building(
        -213,
        "東南技術支援館",
        "HQ-SE",
        "South Technical Support Wing",
        "hq_west",
        "台糖公司總管理處（西側大區）",
        "hq",
        "地上 2 層",
        9.5,
        "#cbd5e1",
        "#475569",
        rect_poly(58, 74, 154, 98),
        "台糖總管理處東南側工程與技術支援中心。",
    ),

    # --- 3. 研究所行政部門（東北區） ---
    make_extra_building(
        -301,
        "蘭花展售室",
        "Orchid",
        "Taisugar Orchid Exhibition & Sales Hall",
        "ri_admin",
        "研究所行政部門（東北區）",
        "landmark",
        "地上 2 層玻璃花藝展館",
        8.0,
        "#e879f9",
        "#a21caf",
        rect_poly(316, -152, 334, -98),
        "位於研究所東北區生產路入口的「蘭花展售室」，展示台糖蝴蝶蘭育種精品與精緻盆花，結合玻璃採光立面與園藝景觀。",
        style="orchid_hall",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -302,
        "力行館訓練教室",
        "Lixing",
        "Lixing Hall Training Classroom",
        "ri_admin",
        "研究所行政部門（東北區）",
        "landmark",
        "地上 2 層研習棟",
        11.5,
        "#fb923c",
        "#c2410c",
        rect_poly(280, -122, 312, -74),
        "研究所行政部門重要教育訓練空間，鄰近東北區停車場與蘭花展售室，舉辦農業技術推廣與專業訓練課程。",
    ),
    make_extra_building(
        -303,
        "研究所行政大樓",
        "RI-Admin",
        "Research Institute Administration Building",
        "ri_admin",
        "研究所行政部門（東北區）",
        "admin",
        "地上 3 層行政主樓",
        15.0,
        "#be123c",
        "#881337",
        rect_poly(346, -130, 406, -82),
        "研究所行政部門核心大樓，環繞綠意車道庭園，統籌台糖研究所研發行政、產學合作與智慧財產管理業務。",
    ),
    make_extra_building(
        -304,
        "東北區資材展示室",
        "Mat-NE",
        "Northeast Research Resource Annex",
        "ri_admin",
        "研究所行政部門（東北區）",
        "facility",
        "地上 1 層挑高館",
        7.5,
        "#cbd5e1",
        "#64748b",
        rect_poly(220, -150, 276, -132),
        "位於福利社東側、生產路南緣的研究所展示與資材管理設施。",
    ),

    # --- 4. 研究所研發部門（東南區：作業室・大型溫室群・網室群） ---
    make_extra_building(
        -401,
        "研發北排組培實驗室",
        "Lab-SE",
        "Southeast Tissue Culture Lab Strip",
        "ri_rd",
        "研究所研發部門（東南區）",
        "research",
        "地上 2 層紅瓦實驗長棟",
        8.5,
        "#c96b5c",
        "#8b3a2e",
        rect_poly(216, -52, 308, -38),
        "緊鄰大型溫室群北側的組培與植病實驗室群，負責蘭花組培苗檢測與溫室環境監控。",
    ),
    make_extra_building(
        -402,
        "作業室（農藝與栽培作業室）",
        "Workroom",
        "Cultivation & Operations Workroom",
        "ri_rd",
        "研究所研發部門（東南區）",
        "research",
        "地上 2 層作業館",
        8.5,
        "#38bdf8",
        "#0284c7",
        rect_poly(322, -66, 416, -42),
        "研究所東南區北端大型作業室，進行盆栽介質調配、溫室植栽馴化整備與試驗資材作業。",
    ),
    make_extra_building(
        -403,
        "大型溫室 1 號（西北精密溫室）",
        "GH-1",
        "Large Greenhouse No. 1 (Northwest)",
        "ri_rd",
        "研究所研發部門（東南區）",
        "greenhouse",
        "挑高玻璃／光電屋頂溫室",
        7.0,
        "#38bdf8",
        "#1e3a5f",
        rect_poly(226, -26, 310, 12),
        "台糖研究所環控精密玻璃溫室（1號），具備自動遮陰、水牆降溫與屋頂太陽能光電設施，培育高價值蘭花品種。",
        style="greenhouse",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -404,
        "大型溫室 2 號（西南太陽能溫室）",
        "GH-2",
        "Large Greenhouse No. 2 (Southwest)",
        "ri_rd",
        "研究所研發部門（東南區）",
        "greenhouse",
        "挑高太陽能光電溫室",
        7.5,
        "#0ea5e9",
        "#0f172a",
        rect_poly(216, 18, 310, 62),
        "大型現代化溫室（2號），結合屋頂太陽能光電系統與室內智慧環境感測，推動農業綠能共生示範。",
        style="greenhouse",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -405,
        "大型溫室 3 號（東側雙跨溫室）",
        "GH-3",
        "Large Greenhouse No. 3 (East Dual-Bay)",
        "ri_rd",
        "研究所研發部門（東南區）",
        "greenhouse",
        "雙跨太陽能大型溫室",
        7.5,
        "#0284c7",
        "#0f172a",
        rect_poly(320, -36, 416, 32),
        "位於作業室正南側的大型雙跨溫室（3號），面積遼闊，屋頂整齊鋪設深色太陽光電板，專供大規模花卉與熱帶作物試驗。",
        style="greenhouse",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -406,
        "網室 1 號（西南育苗網室）",
        "Net-1",
        "Shade Net House No. 1 (Southwest)",
        "ri_rd",
        "研究所研發部門（東南區）",
        "nethouse",
        "透氣遮陰網室",
        5.5,
        "#34d399",
        "#064e3b",
        rect_poly(218, 70, 240, 106),
        "防蟲遮陰網室（1號），模擬自然通風光照條件，進行幼苗健化與耐候試驗。",
        style="nethouse",
        fixed_wall_color=True,
    ),
    make_extra_building(
        -407,
        "網室 2 號（中南大型網室）",
        "Net-2",
        "Shade Net House No. 2 (Large South)",
        "ri_rd",
        "研究所研發部門（東南區）",
        "nethouse",
        "大型防蟲遮陰網室",
        6.0,
        "#10b981",
        "#064e3b",
        rect_poly(244, 68, 310, 110),
        "研究所東南區南側大型網室（2號），用於甘蔗種苗、有機蔬果及耐熱品系戶外遮陰栽培。",
        style="nethouse",
        fixed_wall_color=True,
    ),
]

# Signature Lawns, Sports Courts & Parking Lots (Matching Official Map & Google Satellite)
CAMPUS_LAWNS = [
    {
        "id": "lawn_circle",
        "name": "圓形大草坪",
        "en": "Central Circular Great Lawn",
        "zone": "hq_west",
        "kind": "circle",
        "cx": -1.0,
        "cz": -92.0,
        "radius": 34.5,
        "desc": "台糖公司總管理處最具代表性的地標「圓形大草坪」，被環形林蔭車道環繞，南端設有迎賓噴泉圓台。",
    },
    {
        "id": "lawn_north_circle",
        "name": "員工停車場（圓形車道草坪）",
        "en": "North Zone Circular Lawn & Staff Parking Loop",
        "zone": "north_rd",
        "kind": "ellipse",
        "cx": -60.0,
        "cz": -208.0,
        "rx": 31.0,
        "rz": 22.0,
        "desc": "位於研究所北區、台糖研究所主樓正前方的橢圓形綠草坪與環狀員工停車車道。",
    },
    {
        "id": "lawn_sw",
        "name": "西南側大草坪",
        "en": "Southwest Great Lawn",
        "zone": "hq_west",
        "kind": "rect",
        "polygon": rect_poly(-98, 34, -44, 88),
        "centroid": [-71.0, 61.0],
        "desc": "位於總管理處西南隅（秘書處公關組、記者室南側）的開闊綠地大草坪。",
    },
]

CAMPUS_COURTS = [
    {
        "id": "court_tennis",
        "name": "網球場",
        "en": "Taisugar HQ Tennis Court",
        "zone": "hq_west",
        "sport": "tennis",
        "centroid": [74.0, -127.0],
        "polygon": rect_poly(54, -146, 94, -108),
        "desc": "位於圓形大草坪東側的紅土質感標準雙打網球場，北鄰生產路，環境綠意環繞。",
    },
    {
        "id": "court_basketball",
        "name": "籃球場",
        "en": "Taisugar HQ Basketball Court",
        "zone": "hq_west",
        "sport": "basketball",
        "centroid": [74.0, -88.0],
        "polygon": rect_poly(54, -104, 94, -72),
        "desc": "緊鄰網球場南側的藍色標準室外籃球場，提供員工下班運動與社團競賽使用。",
    },
]

CAMPUS_PARKINGS = [
    {
        "id": "pk_north",
        "name": "北區停車場",
        "en": "North Research Zone Parking",
        "zone": "north_rd",
        "centroid": [-76.0, -188.0],
        "polygon": rect_poly(-96, -196, -54, -180),
    },
    {
        "id": "pk_west",
        "name": "總管理處西側停車場",
        "en": "HQ West Parking Lot",
        "zone": "hq_west",
        "centroid": [-73.0, -15.0],
        "polygon": rect_poly(-98, -26, -48, -4),
    },
    {
        "id": "pk_ne",
        "name": "研究所東北區停車場",
        "en": "Research Institute Admin Parking Lot",
        "zone": "ri_admin",
        "centroid": [249.0, -96.0],
        "polygon": rect_poly(222, -124, 276, -68),
    },
]

# Highlight Tour Spots (園區精選導覽亮點)
CAMPUS_HIGHLIGHTS = [
    {
        "num": 1,
        "id": "spot_gate",
        "name": "① 生產路正門與守衛室",
        "en": "Shengchan Rd. Main Gate & Guardhouse",
        "zone": "hq_west",
        "type": "gate",
        "x": -1.0,
        "z": -146.0,
        "desc": "臺南市東區生產路 68 號台糖總公司迎賓正門，橫貫東西向的生產路在此分隔北側研究所與南側總管理處園區。",
    },
    {
        "num": 2,
        "id": "spot_lawn",
        "name": "② 圓形大草坪與迎賓噴泉",
        "en": "Central Circular Great Lawn & Fountain",
        "zone": "hq_west",
        "type": "scenic",
        "x": -1.0,
        "z": -92.0,
        "desc": "進入台糖總管理處正門後迎面而來的核心綠色地標「圓形大草坪」，南端設有迎賓噴泉圓環。",
    },
    {
        "num": 3,
        "id": "spot_welfare",
        "name": "③ 福利社（台糖冰店・生產路54號）",
        "en": "Employee Welfare Store & Taisugar Ice Cream",
        "zone": "hq_west",
        "type": "highlight",
        "x": 178.0,
        "z": -132.0,
        "desc": "臺南超人氣消暑地標！可品嚐台糖經典紅豆酵母冰、枝仔冰與選購台糖生技、蘭花及安心豚伴手禮。",
    },
    {
        "num": 4,
        "id": "spot_training",
        "name": "④ 台糖公司訓練中心",
        "en": "Taisugar Corporate Training Center",
        "zone": "hq_west",
        "type": "facility",
        "x": 129.0,
        "z": -135.0,
        "desc": "位於網球場東側、生產路南緣的台糖企業教育訓練基地。",
    },
    {
        "num": 5,
        "id": "spot_courts",
        "name": "⑤ 網球場與籃球場運動區",
        "en": "Tennis & Basketball Courts",
        "zone": "hq_west",
        "type": "sports",
        "x": 74.0,
        "z": -106.0,
        "desc": "圓形大草坪東側的紅土網球場與藍白籃球場，提供完善的員工運動休憩設施。",
    },
    {
        "num": 6,
        "id": "spot_museum",
        "name": "⑥ 台糖博物館",
        "en": "Taiwan Sugar Museum",
        "zone": "hq_west",
        "type": "highlight",
        "x": 65.0,
        "z": -33.0,
        "desc": "典藏台灣糖業百年史料、糖廠文物與製糖工藝精華，見證台糖從糖金時代邁向永續生技與綠能的轉型故事。",
    },
    {
        "num": 7,
        "id": "spot_envlab",
        "name": "⑦ 台糖環境檢測中心",
        "en": "Taisugar Environmental Testing Center",
        "zone": "hq_west",
        "type": "research",
        "x": 9.0,
        "z": -6.0,
        "desc": "總管理處核心科研檢測單位，執行環境水質、土壤及食品安全精密檢驗。",
    },
    {
        "num": 8,
        "id": "spot_dining_pr",
        "name": "⑧ 餐廳・演講廳・秘書處公關組・西南草坪",
        "en": "Dining Hall, Auditorium, PR Office & SW Lawn",
        "zone": "hq_west",
        "type": "facility",
        "x": -68.0,
        "z": -24.0,
        "desc": "總管理處西側生活與公共溝通走廊，串聯員工餐廳、演講廳、西側停車場、秘書處公關組、記者室與西南側大草坪。",
    },
    {
        "num": 9,
        "id": "spot_rec",
        "name": "⑨ 員工休閒中心",
        "en": "Employee Recreation Center",
        "zone": "hq_west",
        "type": "facility",
        "x": 181.0,
        "z": -10.0,
        "desc": "總管理處東側亮眼黃頂多功能活動中心，連接科研樓群與東南側研究所園區。",
    },
    {
        "num": 10,
        "id": "spot_orchid",
        "name": "⑩ 蘭花展售室・力行館・研究所行政大樓",
        "en": "Orchid Hall, Lixing Hall & Research Admin",
        "zone": "ri_admin",
        "type": "highlight",
        "x": 325.0,
        "z": -120.0,
        "desc": "研究所東北行政園區！從生產路入口進入即見「蘭花展售室」，西鄰停車場與力行館訓練教室，東為研究所行政大樓。",
    },
    {
        "num": 11,
        "id": "spot_greenhouse",
        "name": "⑪ 作業室・大型溫室群（3座）與網室群（2座）",
        "en": "Workroom, 3 Solar Greenhouses & 2 Net Houses",
        "zone": "ri_rd",
        "type": "research",
        "x": 310.0,
        "z": 18.0,
        "desc": "研究所東南核心栽培試驗園區！包含作業室、3 座屋頂結合太陽光電板的大型精密溫室與 2 座遮陰育苗網室。",
    },
    {
        "num": 12,
        "id": "spot_north_rd",
        "name": "⑫ 北側研究所・圓形停車場・國際會議廳・台酵公司",
        "en": "North Research Zone, Int'l Conf. Hall & BioFerm",
        "zone": "north_rd",
        "type": "research",
        "x": -10.0,
        "z": -228.0,
        "desc": "位於生產路北側的研究所研發北區，涵蓋台糖研究所主樓、圓形車道草坪員工停車場、國際會議廳與台酵公司。",
    },
]

# Dijkstra Routing Graph connecting all 4 zones across 生產路
ROUTING_NODES = {
    "gate_main": {"name": "台糖總公司正門・守衛室（生產路68號）", "x": -1, "z": -148},
    "cross_main": {"name": "生產路中央路口（往北區研究所）", "x": -2, "z": -164},
    "north_pk": {"name": "北區員工停車場（圓形車道草坪）", "x": -22, "z": -208},
    "north_ri": {"name": "台糖研究所主樓（北區）", "x": -48, "z": -248},
    "bioferm": {"name": "台酵公司（北區）", "x": 10, "z": -212},
    "conf_hall": {"name": "國際會議廳（北區）", "x": 22, "z": -256},
    "lawn_circle": {"name": "圓形大草坪（迎賓噴泉）", "x": -1, "z": -56},
    "west_pavilion": {"name": "總管理處西側迎賓館", "x": -78, "z": -98},
    "dining_aud": {"name": "餐廳／演講廳", "x": -62, "z": -40},
    "pk_west": {"name": "西側停車場", "x": -72, "z": -15},
    "pr_press": {"name": "秘書處公關組／記者室", "x": -64, "z": 12},
    "lawn_sw": {"name": "西南側大草坪", "x": -70, "z": 62},
    "env_lab": {"name": "台糖環境檢測中心", "x": 10, "z": -10},
    "hq_south": {"name": "總管理處南棟行政大樓", "x": 10, "z": 30},
    "museum": {"name": "台糖博物館", "x": 65, "z": -35},
    "courts": {"name": "網球場／籃球場", "x": 74, "z": -106},
    "training": {"name": "台糖公司訓練中心", "x": 128, "z": -132},
    "welfare": {"name": "福利社（台糖冰店・生產路54號）", "x": 178, "z": -132},
    "rec_center": {"name": "員工休閒中心", "x": 180, "z": -10},
    "rd_mid": {"name": "糖業科研二／三館中庭", "x": 130, "z": -6},
    "cross_ne": {"name": "生產路東北入口（蘭花展售室旁）", "x": 332, "z": -160},
    "orchid_hall": {"name": "蘭花展售室", "x": 324, "z": -124},
    "pk_ne": {"name": "研究所東北區停車場", "x": 250, "z": -96},
    "lixing": {"name": "力行館訓練教室", "x": 296, "z": -96},
    "ri_admin": {"name": "研究所行政大樓", "x": 374, "z": -104},
    "workroom": {"name": "作業室（研發東南區）", "x": 368, "z": -56},
    "gh_1": {"name": "大型溫室 1 號（西北溫室）", "x": 268, "z": -8},
    "gh_2": {"name": "大型溫室 2 號（西南溫室）", "x": 262, "z": 40},
    "gh_3": {"name": "大型溫室 3 號（東側太陽能溫室）", "x": 368, "z": -4},
    "net_houses": {"name": "網室群（1號／2號網室）", "x": 268, "z": 86},
}

ROUTING_EDGES = [
    ("gate_main", "cross_main"),
    ("cross_main", "north_pk"),
    ("north_pk", "north_ri"),
    ("north_pk", "bioferm"),
    ("bioferm", "conf_hall"),
    ("north_ri", "conf_hall"),
    ("cross_main", "welfare"),
    ("welfare", "cross_ne"),
    ("gate_main", "lawn_circle"),
    ("lawn_circle", "west_pavilion"),
    ("west_pavilion", "dining_aud"),
    ("lawn_circle", "dining_aud"),
    ("dining_aud", "pk_west"),
    ("pk_west", "pr_press"),
    ("pr_press", "lawn_sw"),
    ("lawn_circle", "env_lab"),
    ("lawn_circle", "museum"),
    ("env_lab", "hq_south"),
    ("env_lab", "museum"),
    ("museum", "courts"),
    ("courts", "training"),
    ("training", "welfare"),
    ("welfare", "rec_center"),
    ("museum", "rd_mid"),
    ("rd_mid", "rec_center"),
    ("rd_mid", "hq_south"),
    ("rec_center", "gh_1"),
    ("cross_ne", "orchid_hall"),
    ("orchid_hall", "lixing"),
    ("orchid_hall", "ri_admin"),
    ("lixing", "pk_ne"),
    ("pk_ne", "welfare"),
    ("lixing", "gh_1"),
    ("ri_admin", "workroom"),
    ("workroom", "gh_3"),
    ("workroom", "gh_1"),
    ("gh_1", "gh_3"),
    ("gh_1", "gh_2"),
    ("gh_2", "net_houses"),
    ("gh_2", "gh_3"),
]


def in_bounds(x: float, z: float) -> bool:
    return CLIP_X[0] <= x <= CLIP_X[1] and CLIP_Z[0] <= z <= CLIP_Z[1]


def clip_polyline(pts):
    return [p for p in pts if in_bounds(p[0], p[1])]


def point_in_poly(x: float, z: float, poly) -> bool:
    inside = False
    n = len(poly)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, zi = poly[i][0], poly[i][1]
        xj, zj = poly[j][0], poly[j][1]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / ((zj - zi) + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def poly_bbox(poly):
    xs = [p[0] for p in poly]
    zs = [p[1] for p in poly]
    return min(xs), max(xs), min(zs), max(zs)


def bboxes_overlap(b1, b2, pad: float = -1.5) -> bool:
    return not (
        b1[1] + pad < b2[0]
        or b2[1] + pad < b1[0]
        or b1[3] + pad < b2[2]
        or b2[3] + pad < b1[2]
    )


def main():
    gis = json.loads(GIS_PATH.read_text(encoding="utf-8"))
    dxf = json.loads(DXF_PATH.read_text(encoding="utf-8")) if DXF_PATH.exists() else None

    # 1. Enrich & filter OSM buildings
    buildings = []
    for b in gis["buildings"]:
        cx, cz = b["centroid"]
        if not in_bounds(cx, cz):
            continue

        oid = b["osm_id"]
        if oid in OSM_CAMPUS_META:
            meta = OSM_CAMPUS_META[oid]
            buildings.append({
                **b,
                **meta,
                "style": "standard",
                "fixed_wall_color": False,
                "is_campus": True,
                "source": "OSM + 官方平面圖",
            })
            continue

        name = b.get("name", "").strip()
        is_near = (-420 <= cx <= 520 and -360 <= cz <= 360)
        b_height = min(56.0, float(b.get("height", 14.0)))
        buildings.append({
            **b,
            "name": name or f"周邊建築 ({oid})",
            "code": "周邊",
            "en": "Surrounding Urban Building (OSM)",
            "zone": "context",
            "zone_label": "臺南東區周邊街廓（OSM）",
            "category": "context",
            "floors": f"{b['levels']} 層" if b.get("levels") else "約 3~6 層",
            "height": b_height,
            "color": "#64748b" if not is_near else "#94a3b8",
            "roof_color": "#334155",
            "style": "standard",
            "desc": "透過 OpenStreetMap 開放資料匯入之臺南市東區生產路與南臺南副都心周邊建築量體，提供真實地理空間脈絡。",
            "is_campus": False,
            "source": "OSM",
        })

    # 2. Append curated buildings from Official Map & Satellite footprints
    for eb in EXTRA_CAMPUS_BUILDINGS:
        buildings.append({**eb, "source": "官方平面圖 + Google Z18"})

    # 2b. Fuse High-Precision DXF Buildings (Overture Maps 2026)
    dxf_upgraded = 0
    dxf_campus_added = 0
    dxf_context_added = 0
    if dxf is not None:
        # Step A: Upgrade curated campus buildings (non-greenhouse/nethouse) with exact DXF polygons when closely matched
        used_dxf = set()
        for b in buildings:
            if not b["is_campus"] or b.get("style") in ("greenhouse", "nethouse", "orchid_hall"):
                continue
            bx, bz = b["centroid"]
            bb = poly_bbox(b["polygon"])
            bw, bd = bb[1] - bb[0], bb[3] - bb[2]
            best_idx = None
            best_d = 15.0
            for idx, db in enumerate(dxf["buildings"]):
                if idx in used_dxf:
                    continue
                dx, dz = db["centroid"]
                d = math.hypot(dx - bx, dz - bz)
                if d < best_d and db["width"] > 4.0 and db["depth"] > 4.0:
                    # Only replace hand-drawn rectangles (osm_id < 0) when size is comparable
                    if b["osm_id"] < 0 and abs(db["width"] - bw) < max(16.0, bw * 0.55) and abs(db["depth"] - bd) < max(16.0, bd * 0.55):
                        best_d = d
                        best_idx = idx
                    elif b["osm_id"] > 0 and d < 12.0:
                        used_dxf.add(idx)
                        b["source"] = "OSM + DXF (Overture 2026)"
                        if db.get("area_m2"):
                            b["area_m2"] = db["area_m2"]
                        break
            if best_idx is not None:
                db = dxf["buildings"][best_idx]
                used_dxf.add(best_idx)
                b["polygon"] = db["polygon"]
                b["centroid"] = db["centroid"]
                b["area_m2"] = db.get("area_m2", 0.0)
                b["source"] = "DXF (Overture 2026) + 官方平面圖"
                dxf_upgraded += 1

        # Precompute bboxes of all existing buildings & courts for overlap check
        existing_boxes = [poly_bbox(b["polygon"]) for b in buildings]
        court_boxes = [poly_bbox(c["polygon"]) for c in CAMPUS_COURTS]

        # Step B: Add new detailed DXF buildings (inside campus as detailed annexes, outside as high-precision urban context)
        for idx, db in enumerate(dxf["buildings"]):
            if idx in used_dxf:
                continue
            dx, dz = db["centroid"]
            if not in_bounds(dx, dz):
                continue
            dbox = poly_bbox(db["polygon"])
            # Skip if overlapping an existing building or sports court
            if any(bboxes_overlap(dbox, eb, pad=-1.0) for eb in existing_boxes):
                continue
            if any(bboxes_overlap(dbox, cb, pad=0.5) for cb in court_boxes):
                continue

            in_campus_rect = (-115 <= dx <= 425 and -315 <= dz <= 135)
            # Exclude north-east non-campus block (north of Shengchan Rd & east of X=100)
            is_campus_dxf = in_campus_rect and not (dz < -170 and dx > 102)
            if is_campus_dxf:
                # Determine zone
                if dz < -165:
                    z_key, z_lbl = "north_rd", "北側・研究所研發部門（北區）"
                elif dx > 212 and dz < -60:
                    z_key, z_lbl = "ri_admin", "研究所行政部門（東北區）"
                elif dx > 212:
                    z_key, z_lbl = "ri_rd", "研究所研發部門（東南區）"
                else:
                    z_key, z_lbl = "hq_west", "台糖公司總管理處（西側大區）"

                dxf_campus_added += 1
                buildings.append({
                    "osm_id": -2000 - idx,
                    "name": f"園區附屬館舍 DXF-{dxf_campus_added:02d}",
                    "code": f"D{dxf_campus_added:02d}",
                    "en": "Campus Annex Building (DXF Overture 2026)",
                    "zone": z_key,
                    "zone_label": z_lbl,
                    "category": "facility",
                    "floors": f"約 {max(1, round(db['height'] / 3.5))} 層",
                    "height": max(5.5, min(14.0, db["height"])),
                    "area_m2": db.get("area_m2", 0.0),
                    "color": "#cbd5e1",
                    "roof_color": "#475569",
                    "style": "dxf_annex",
                    "fixed_wall_color": False,
                    "centroid": db["centroid"],
                    "polygon": db["polygon"],
                    "desc": f"由高精度 DXF 圖資（Overture Maps 2026）匯入之園區實測附屬建物（佔地約 {db.get('area_m2', 0):.0f} m²），強化園區微尺度建築細緻度。",
                    "is_campus": True,
                    "is_dxf_detail": True,
                    "source": "DXF (Overture 2026)",
                })
                existing_boxes.append(dbox)
            else:
                dxf_context_added += 1
                h_ctx = max(6.0, min(68.0, db["height"]))
                buildings.append({
                    "osm_id": -5000 - idx,
                    "name": f"周邊實測建物 (DXF-{idx})",
                    "code": "DXF",
                    "en": "Surrounding Building (DXF Overture 2026)",
                    "zone": "context",
                    "zone_label": "臺南東區周邊街廓（DXF 精測）",
                    "category": "context",
                    "floors": f"約 {max(1, round(h_ctx / 3.5))} 層",
                    "height": h_ctx,
                    "area_m2": db.get("area_m2", 0.0),
                    "color": "#94a3b8",
                    "roof_color": "#334155",
                    "style": "standard",
                    "fixed_wall_color": False,
                    "centroid": db["centroid"],
                    "polygon": db["polygon"],
                    "desc": f"由高精度 DXF（Overture Maps 2026）匯入之周邊實測建築量體（高約 {h_ctx:.1f} m、面積約 {db.get('area_m2', 0):.0f} m²）。",
                    "is_campus": False,
                    "source": "DXF (Overture 2026)",
                })
                existing_boxes.append(dbox)

    # 3. Filter DXF Canopy Trees (Meta/WRI 2026) — exclude any inside building footprints or sports courts
    trees = []
    if dxf is not None:
        bld_polys_boxes = [(poly_bbox(b["polygon"]), b["polygon"]) for b in buildings]
        court_polys_boxes = [(poly_bbox(c["polygon"]), c["polygon"]) for c in CAMPUS_COURTS]
        for tx, tz, th, tr in dxf.get("trees", []):
            if not in_bounds(tx, tz):
                continue
            blocked = False
            for (x0, x1, z0, z1), poly in bld_polys_boxes:
                if x0 - 1.0 <= tx <= x1 + 1.0 and z0 - 1.0 <= tz <= z1 + 1.0:
                    if point_in_poly(tx, tz, poly):
                        blocked = True
                        break
            if blocked:
                continue
            for (x0, x1, z0, z1), poly in court_polys_boxes:
                if x0 - 1.0 <= tx <= x1 + 1.0 and z0 - 1.0 <= tz <= z1 + 1.0:
                    if point_in_poly(tx, tz, poly):
                        blocked = True
                        break
            if not blocked:
                trees.append([tx, tz, th, tr])

    # 4. Filter roads & railways
    roads = []
    for r in gis["roads"]:
        pts = clip_polyline(r["points"])
        if len(pts) >= 2:
            roads.append({**r, "points": pts})

    # 5. Filter POIs (YouBike 2.0, Bus Stops, Taisugar Ice Cream Store, Historic Station)
    pois = [p for p in gis["pois"] if in_bounds(p["x"], p["z"])]

    # 6. Merge OSM parkings outside campus if needed, prioritizing curated campus parkings
    parkings = list(CAMPUS_PARKINGS)
    for pk in gis["parkings"]:
        px, pz = pk["centroid"]
        if in_bounds(px, pz) and not (-115 <= px <= 425 and -315 <= pz <= 135):
            parkings.append({**pk, "zone": "context"})

    # Use high-precision Taiwan DTM 2024 fused grid if available
    dem_out = dxf["dtm_grid"] if dxf is not None else gis["dem"]
    meta_out = dict(gis["meta"])
    if dxf is not None:
        meta_out["sources"] = list(meta_out.get("sources", [])) + dxf["meta"]["sources"]
        meta_out["dxf_registration_rmse_m"] = dxf["meta"]["registration_rmse_m"]
        meta_out["dtm_tin_vertices"] = dxf["meta"]["dtm_tin_vertices"]

    bundle = {
        "meta": meta_out,
        "dem": dem_out,
        "buildings": buildings,
        "trees": trees,
        "lawns": CAMPUS_LAWNS,
        "courts": CAMPUS_COURTS,
        "parkings": parkings,
        "roads": roads,
        "pois": pois,
        "highlights": CAMPUS_HIGHLIGHTS,
        "routing": {
            "nodes": ROUTING_NODES,
            "edges": ROUTING_EDGES,
        },
        "presets": [
            {
                "id": "preset_hq_tour",
                "label": "🏛️ 正門守衛室 → 圓形大草坪 → 台糖博物館（總管理處巡禮）",
                "from": "gate_main",
                "to": "museum",
            },
            {
                "id": "preset_ice_rec",
                "label": "🍧 福利社（台糖冰店）→ 網球／籃球場 → 員工休閒中心",
                "from": "welfare",
                "to": "rec_center",
            },
            {
                "id": "preset_orchid_gh",
                "label": "🌸 蘭花展售室 → 力行館 → 大型溫室群與網室群",
                "from": "orchid_hall",
                "to": "net_houses",
            },
            {
                "id": "preset_north_cross",
                "label": "🔬 圓形大草坪 → 橫越生產路 → 國際會議廳／台酵公司",
                "from": "lawn_circle",
                "to": "conf_hall",
            },
        ],
    }

    json_path = DATA_DIR / "taisugar_campus_bundle.json"
    js_path = DATA_DIR / "taisugar_campus_bundle.js"
    json_str = json.dumps(bundle, ensure_ascii=False)
    json_path.write_text(json_str, encoding="utf-8")
    js_path.write_text(f"window.TAISUGAR_CAMPUS_DATA = {json_str};\n", encoding="utf-8")

    campus_cnt = sum(1 for b in buildings if b["is_campus"])
    print(
        f"[Bundle] Built {js_path.name} ({len(json_str) / 1024:.1f} KB)\n"
        f"  DTM Grid         : {dem_out['cols']}x{dem_out['rows']} ({dem_out['min_elevation']}m..{dem_out['max_elevation']}m)\n"
        f"  Campus Buildings : {campus_cnt} (DXF polygon-upgraded={dxf_upgraded}, DXF new annexes={dxf_campus_added})\n"
        f"  Context Buildings: {len(buildings) - campus_cnt} (DXF new context={dxf_context_added})\n"
        f"  Canopy Trees     : {len(trees)} (Meta/WRI 2026 DXF)\n"
        f"  Lawns / Courts   : {len(CAMPUS_LAWNS)} / {len(CAMPUS_COURTS)}\n"
        f"  Parkings / Roads : {len(parkings)} / {len(roads)}\n"
        f"  Routing Nodes    : {len(ROUTING_NODES)} / Edges: {len(ROUTING_EDGES)}"
    )


if __name__ == "__main__":
    main()
