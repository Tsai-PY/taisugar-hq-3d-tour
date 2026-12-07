# 台灣糖業股份有限公司（台糖總公司）BlenderGIS 3D 立體園區導覽系統

結合 **BlenderGIS (`BlenderGIS-master`)** 空間投影核心、**OpenStreetMap 開放街圖實測建築與道路資料**、**Copernicus/SRTM DEM 數值高程模型**、**Google 衛星 Z18 高解析正射影像**，並完整融合**台糖總公司官方園區平面圖** (`assets/maps/taisugar_hq_map.jpg`) 所建置之獨立 3D 互動立體園區導覽系統。

- **地點**：臺南市東區生產路 68 號（`22.9633531°N, 120.2210344°E`）

---

## 🌟 系統特色

1. **真實 GIS 空間資料與 BlenderGIS 管線**
   - 直接呼叫 `BlenderGIS-master/core/proj/utm.py`（UTM Zone 51N, EPSG:32651）將 WGS84 經緯度轉換為公尺級局部座標。
   - 透過 OpenStreetMap API 擷取周邊 290 棟真實建築輪廓（含台糖總管理處與台糖研究所實測建築、南臺南副都心街廓）、291 條道路與台鐵縱貫線、YouBike 2.0 站點（含「生產崇聖」生產路 68 號站）、臺南市公車「台糖公司」站與「台糖冰店（生產路 54 號）」POI。
   - 串接 Open-Meteo Copernicus/SRTM DEM 取得真實海拔高程網格（`21.0m – 32.0m`），支援即時調整地形垂直誇張倍數（`0.0x – 3.0x`）。
   - 透過 BlenderGIS `core.basemaps.servicesDefs` Google Satellite TMS 下載與正射裁切 88 張 Z18 衛星圖磚，輸出 `2546 × 2011 px` 高解析底圖精準貼合 3D 地形與建物屋頂，並自動採樣衛星色調調和立面材質。
   - 隨附 `blender/build_taisugar_campus_blender.py`，可於安裝 Blender 後一鍵重建 `.blend` 與 `.glb` 3D 場景檔。

2. **完整融合官方平面圖四大園區與生產路**
   - **生產路**：橫貫東西向主幹道，分隔南北園區，附設東西向即時模擬車流與正門／東北入口牌樓。
   - **北側・研究所研發部門（北區）**：台糖研究所主樓、員工停車場（圓形車道草坪）、北區停車場、國際會議廳、台酵公司、生化育種及實驗室群。
   - **台糖公司總管理處（西側大區）**：守衛室、圓形大草坪（含迎賓噴泉圓環）、西南側大草坪、餐廳、演講廳、西側停車場、秘書處公關組、記者室、台糖環境檢測中心、網球場（含立體球網）、籃球場（含雙側籃球架）、台糖博物館、台糖公司訓練中心、福利社（台糖冰店）、員工休閒中心及科研棟群。
   - **研究所行政部門（東北區）**：蘭花展售室、東北區停車場、力行館訓練教室、研究所行政大樓。
   - **研究所研發部門（東南區）**：作業室、大型溫室群（3 座透光光電屋頂溫室）、網室群（2 座防蟲遮陰網室）與組培實驗室。

3. **多元導覽體驗與智慧路線規劃**
   - **四種瀏覽模式**：空拍鳥瞰、第一人稱貼地漫步（`1.8m` 視線高度）、園區單車騎行（`2.5x` 速）、12 處精選亮點自動導覽。
   - **Dijkstra 最短路徑導航**：涵蓋 30 個園區節點與 41 條連通路徑（含橫越生產路跨區路線），即時繪製 3D 發光管線並計算距離與步行／單車時間。
   - **視覺切換與地圖對照**：日間／府城夕陽／夜間燈景、9 項 GIS 圖層切換、2D 衛星迷你導覽圖（點擊傳送），以及可隨時開啟對照的官方平面圖原圖燈箱視窗。

---

## 🚀 啟動方式

### 1. 直接開啟 3D 互動網頁導覽
雙擊執行：
```
start_server.bat
```
或於終端機執行：
```powershell
cd C:\download\taisugar-hq-3d-tour
python -m http.server 8092
```
接著以瀏覽器開啟 `http://localhost:8092/index.html`（亦支援直接雙擊 `index.html` 離線開啟）。

### 2. 重新擷取最新 OpenStreetMap / DEM / Google Satellite 開放資料
```powershell
python gis_pipeline/fetch_taisugar_gis.py
python gis_pipeline/fetch_satellite_ortho.py
python gis_pipeline/build_campus_catalog.py
```

### 3. 於 Blender 中重建 `.blend` 與 `.glb` 3D 模型
安裝 Blender 後執行：
```powershell
blender --background --python blender/build_taisugar_campus_blender.py
```
