/* Taiwan Sugar Corporation HQ 3D GIS Tour — Interactive Controller
 * Modes: Orbit Aerial | First-Person Walk | Campus Bike | Auto Guided Tour
 * Features: Dijkstra Shortest-Path Routing, DEM Relief Control, Day/Sunset/Night, 2D Satellite Mini-Map
 */
(function () {
  "use strict";

  const DATA = window.TAISUGAR_CAMPUS_DATA;
  const container = document.getElementById("canvas-container");

  // 1. Core Three.js Setup
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.FogExp2(0x9ec5e6, 0.00045);

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.5, 4000);
  camera.position.set(160, 310, 290);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  container.appendChild(renderer.domElement);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI / 2 - 0.03;
  controls.minDistance = 18;
  controls.maxDistance = 1150;
  controls.target.set(140, 8, -90);

  // 2. Lighting Rig
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f6212, 0.72);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.25);
  sunLight.position.set(360, 480, 280);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 40;
  sunLight.shadow.camera.far = 1600;
  const sc = 600;
  sunLight.shadow.camera.left = -sc;
  sunLight.shadow.camera.right = sc;
  sunLight.shadow.camera.top = sc;
  sunLight.shadow.camera.bottom = -sc;
  scene.add(sunLight);

  // 3. Build 3D GIS Scene
  const builder = new window.TaisugarSceneBuilder(scene);
  builder.buildAll();
  builder.setSatelliteOverlay(true);

  // State
  let currentMode = "orbit"; // 'orbit' | 'walk' | 'bike'
  let autoTourActive = false;
  let autoTourT = 0;
  let selectedItem = null;
  let activeRouteCurve = null;
  let activeRouteGridPoints = null;
  let routeBeacon = null;
  let routeBeaconT = 0;

  // Walk / Bike First-Person State (starts facing Main Gate & Circular Lawn)
  const fpState = {
    x: -1,
    z: -145,
    yaw: Math.PI,
    pitch: -0.04,
    bob: 0,
    keys: {},
    dragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
  };

  // Auto-Tour Smooth Waypoints across all 4 zones & 生產路
  const tourWaypoints = [
    [-1, -148],   // ① 正門守衛室
    [-1, -92],    // ② 圓形大草坪
    [-68, -24],   // ③ 餐廳・演講廳・西側區域
    [9, -6],      // ④ 台糖環境檢測中心
    [65, -35],    // ⑤ 台糖博物館
    [74, -106],   // ⑥ 網球場與籃球場
    [178, -132],  // ⑦ 福利社（台糖冰店）
    [181, -10],   // ⑧ 員工休閒中心
    [335, -112],  // ⑨ 蘭花展售室・力行館・研究所行政大樓
    [310, 18],    // ⑩ 作業室・大型溫室與網室群
    [15, -225],   // ⑪ 橫越生產路・台酵公司・國際會議廳
    [-55, -225],  // ⑫ 台糖研究所主樓與圓形車道草坪
  ];

  function getWalkSurfaceY(x, z) {
    return builder.getTerrainY(x, z);
  }

  // 4. Camera Fly-To Helper
  function flyTo(tx, tz, dist = 145, elev = 105, duration = 950) {
    if (currentMode !== "orbit") setMode("orbit");
    stopAutoTour();
    const ty = builder.getTerrainY(tx, tz) + 6;
    const targetCam = { x: tx + dist * 0.45, y: ty + elev, z: tz + dist * 0.85 };

    new TWEEN.Tween(camera.position)
      .to(targetCam, duration)
      .easing(TWEEN.Easing.Cubic.InOut)
      .start();

    new TWEEN.Tween(controls.target)
      .to({ x: tx, y: ty, z: tz }, duration)
      .easing(TWEEN.Easing.Cubic.InOut)
      .start();
  }

  const QUICK_VIEWS = {
    overview: () => flyTo(145, -95, 420, 310),
    hq_west: () => flyTo(35, -35, 240, 170),
    north_rd: () => flyTo(-15, -238, 200, 145),
    ri_admin: () => flyTo(320, -112, 175, 120),
    ri_rd: () => flyTo(315, 20, 205, 145),
  };

  // 5. Mode Switching
  function setMode(mode) {
    currentMode = mode;
    document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const dpad = document.getElementById("dpad-overlay");
    const hint = document.getElementById("dpad-hint");

    if (mode === "orbit") {
      controls.enabled = true;
      dpad.classList.remove("visible");
      camera.position.set(fpState.x + 110, builder.getTerrainY(fpState.x, fpState.z) + 110, fpState.z + 130);
      controls.target.set(fpState.x, builder.getTerrainY(fpState.x, fpState.z) + 6, fpState.z);
    } else {
      stopAutoTour();
      controls.enabled = false;
      dpad.classList.add("visible");
      hint.textContent = mode === "bike"
        ? "🚲 園區單車騎行 (2.5x 速) — WASD 騎行・拖曳環視"
        : "🚶 第一人稱漫步 (1.8m) — WASD 移動・Shift 跑步・拖曳環視";
      fpState.x = Math.max(-550, Math.min(550, controls.target.x));
      fpState.z = Math.max(-450, Math.min(350, controls.target.z));
    }
  }

  function startAutoTour() {
    setMode("orbit");
    autoTourActive = true;
    autoTourT = 0;
    const btn = document.getElementById("btn-auto-tour");
    btn.classList.add("active");
    btn.setAttribute("aria-pressed", "true");
  }

  function stopAutoTour() {
    autoTourActive = false;
    const btn = document.getElementById("btn-auto-tour");
    btn.classList.remove("active");
    btn.setAttribute("aria-pressed", "false");
  }

  // 6. Lighting Modes
  function setLighting(mode) {
    document.querySelectorAll(".lighting-btn").forEach((b) => {
      const active = b.dataset.light === mode;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    if (mode === "day") {
      scene.background.setHex(0x87ceeb);
      scene.fog.color.setHex(0x9ec5e6);
      scene.fog.density = 0.00045;
      sunLight.color.setHex(0xfffbeb);
      sunLight.intensity = 1.25;
      sunLight.position.set(360, 480, 280);
      hemiLight.color.setHex(0xdbeafe);
      hemiLight.groundColor.setHex(0x3f6212);
      hemiLight.intensity = 0.72;
      builder.setNightTextures(false);
    } else if (mode === "sunset") {
      scene.background.setHex(0xf97316);
      scene.fog.color.setHex(0xfb923c);
      scene.fog.density = 0.00058;
      sunLight.color.setHex(0xfdba74);
      sunLight.intensity = 1.45;
      sunLight.position.set(-540, 140, 220);
      hemiLight.color.setHex(0xfed7aa);
      hemiLight.groundColor.setHex(0x431407);
      hemiLight.intensity = 0.58;
      builder.setNightTextures(false);
    } else {
      scene.background.setHex(0x020617);
      scene.fog.color.setHex(0x0f172a);
      scene.fog.density = 0.00065;
      sunLight.color.setHex(0x60a5fa);
      sunLight.intensity = 0.44;
      sunLight.position.set(-180, 380, -200);
      hemiLight.color.setHex(0x1e3a8a);
      hemiLight.groundColor.setHex(0x020617);
      hemiLight.intensity = 0.36;
      builder.setNightTextures(true);
    }
  }

  // 7. Dijkstra Campus Shortest-Path Routing
  function buildGraph() {
    const adj = {};
    const nodes = DATA.routing.nodes;
    Object.keys(nodes).forEach((id) => (adj[id] = []));
    DATA.routing.edges.forEach(([a, b]) => {
      if (!nodes[a] || !nodes[b]) return;
      const w = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
      adj[a].push({ to: b, w });
      adj[b].push({ to: a, w });
    });
    return adj;
  }
  const graphAdj = buildGraph();

  function findShortestPath(startId, endId) {
    if (startId === endId) return { path: [startId], dist: 0 };
    const dist = {};
    const prev = {};
    const visited = new Set();
    Object.keys(graphAdj).forEach((k) => (dist[k] = Infinity));
    dist[startId] = 0;

    while (true) {
      let u = null;
      let best = Infinity;
      for (const k of Object.keys(dist)) {
        if (!visited.has(k) && dist[k] < best) {
          best = dist[k];
          u = k;
        }
      }
      if (!u || u === endId) break;
      visited.add(u);
      for (const edge of graphAdj[u]) {
        const alt = dist[u] + edge.w;
        if (alt < dist[edge.to]) {
          dist[edge.to] = alt;
          prev[edge.to] = u;
        }
      }
    }

    if (dist[endId] === Infinity) return null;
    const path = [];
    let cur = endId;
    while (cur) {
      path.unshift(cur);
      cur = prev[cur];
    }
    return { path, dist: dist[endId] };
  }

  function clearRouteVisual() {
    while (builder.groups.route.children.length) {
      builder.groups.route.remove(builder.groups.route.children[0]);
    }
    activeRouteCurve = null;
    activeRouteGridPoints = null;
    routeBeacon = null;
    document.getElementById("route-summary").style.display = "none";
  }

  function renderRoute(startId, endId) {
    clearRouteVisual();
    const res = findShortestPath(startId, endId);
    if (!res || res.path.length < 2) return;

    const nodes = DATA.routing.nodes;
    activeRouteGridPoints = res.path.map((id) => [nodes[id].x, nodes[id].z]);
    const pts3 = res.path.map((id) => {
      const n = nodes[id];
      const y = getWalkSurfaceY(n.x, n.z) + 2.0;
      return new THREE.Vector3(n.x, y, n.z);
    });

    const curve = new THREE.CatmullRomCurve3(pts3);
    const tubeGeo = new THREE.TubeGeometry(curve, res.path.length * 14, 1.25, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0d9488,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    builder.groups.route.add(new THREE.Mesh(tubeGeo, tubeMat));

    const makePin = (pos, color) => {
      const pin = new THREE.Mesh(
        new THREE.ConeGeometry(2.8, 7.5, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45 })
      );
      pin.rotation.x = Math.PI;
      pin.position.set(pos.x, pos.y + 5.5, pos.z);
      builder.groups.route.add(pin);
    };
    makePin(pts3[0], 0x22c55e);
    makePin(pts3[pts3.length - 1], 0xf43f5e);

    routeBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    builder.groups.route.add(routeBeacon);
    activeRouteCurve = curve;
    routeBeaconT = 0;

    const meters = Math.round(res.dist);
    const walkMin = Math.max(1, Math.ceil(meters / 75));
    const bikeMin = Math.max(1, Math.ceil(meters / 210));
    const crossesRoad = res.path.includes("cross_main") || res.path.includes("cross_ne");
    const summaryEl = document.getElementById("route-summary");
    summaryEl.style.display = "block";
    summaryEl.innerHTML = `
      <div><strong>總距離：</strong>${meters} 公尺 ${crossesRoad ? "（經由 🛣️ 生產路路口連通南北區）" : ""}</div>
      <div><strong>🚶 步行時間：</strong>約 ${walkMin} 分鐘 &nbsp;|&nbsp; <strong>🚲 單車：</strong>約 ${bikeMin} 分鐘</div>
      <div style="margin-top:4px;color:#cbd5e1;font-size:11px;"><strong>途經節點：</strong>${res.path.map((id) => nodes[id].name.split("（")[0]).join(" → ")}</div>
    `;

    const mid = pts3[Math.floor(pts3.length / 2)];
    flyTo(mid.x, mid.z, Math.max(155, meters * 0.78), Math.max(115, meters * 0.52));
  }

  // 8. Info Card & Raycasting
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();

  function showInfoCard(kind, item) {
    selectedItem = { kind, item };
    const card = document.getElementById("info-card");
    const title = document.getElementById("info-title");
    const subtitle = document.getElementById("info-subtitle");
    const desc = document.getElementById("info-desc");
    const specs = document.getElementById("info-specs");

    const x = item.centroid ? item.centroid[0] : item.cx !== undefined ? item.cx : item.x;
    const z = item.centroid ? item.centroid[1] : item.cz !== undefined ? item.cz : item.z;
    const geo = builder.localToLatLon(x, z);
    const elev = builder.getRawElevation(x, z).toFixed(1);

    if (kind === "building") {
      title.textContent = item.name;
      subtitle.textContent = item.en || item.zone_label;
      desc.textContent = item.desc;
      const srcLabel = item.source || (item.osm_id > 0 ? "OSM #" + item.osm_id : "官方平面圖");
      const areaNote = item.area_m2 ? `・${Math.round(item.area_m2)} m²` : "";
      specs.innerHTML = `
        <div class="spec-box"><span class="k">所屬園區</span><span class="v">${item.zone_label}</span></div>
        <div class="spec-box"><span class="k">樓層／高度／面積</span><span class="v">${item.floors} (${item.height}m${areaNote})</span></div>
        <div class="spec-box"><span class="k">WGS84 座標</span><span class="v">${geo.lat.toFixed(5)}°N, ${geo.lon.toFixed(5)}°E</span></div>
        <div class="spec-box"><span class="k">DTM 2024 海拔 / 圖資</span><span class="v">${elev} m / ${srcLabel}</span></div>
      `;
    } else if (kind === "lawn" || kind === "court") {
      title.textContent = item.name;
      subtitle.textContent = item.en;
      desc.textContent = item.desc;
      specs.innerHTML = `
        <div class="spec-box"><span class="k">設施類型</span><span class="v">${kind === "lawn" ? "景觀草坪綠地" : "戶外運動球場"}</span></div>
        <div class="spec-box"><span class="k">DEM 海拔</span><span class="v">${elev} m</span></div>
        <div class="spec-box"><span class="k">WGS84 緯度</span><span class="v">${geo.lat.toFixed(5)}°N</span></div>
        <div class="spec-box"><span class="k">WGS84 經度</span><span class="v">${geo.lon.toFixed(5)}°E</span></div>
      `;
    } else {
      title.textContent = item.name;
      subtitle.textContent = item.en || "台糖總公司園區亮點";
      desc.textContent = item.desc;
      specs.innerHTML = `
        <div class="spec-box"><span class="k">所在分區</span><span class="v">${zoneNameMap(item.zone)}</span></div>
        <div class="spec-box"><span class="k">DEM 海拔</span><span class="v">${elev} m</span></div>
        <div class="spec-box"><span class="k">WGS84 緯度</span><span class="v">${geo.lat.toFixed(5)}°N</span></div>
        <div class="spec-box"><span class="k">WGS84 經度</span><span class="v">${geo.lon.toFixed(5)}°E</span></div>
      `;
    }
    card.classList.add("visible");
  }

  function zoneNameMap(z) {
    if (z === "north_rd") return "北側・研究所研發部門（北區）";
    if (z === "hq_west") return "台糖公司總管理處（西側大區）";
    if (z === "ri_admin") return "研究所行政部門（東北區）";
    if (z === "ri_rd") return "研究所研發部門（東南區）";
    return "臺南東區周邊街廓";
  }

  function findNearestRoutingNode(x, z) {
    let bestId = "gate_main";
    let bestD = Infinity;
    Object.entries(DATA.routing.nodes).forEach(([id, n]) => {
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    });
    return bestId;
  }

  let pointerDownPos = { x: 0, y: 0 };
  renderer.domElement.addEventListener("pointerdown", (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    if (currentMode !== "orbit") {
      fpState.dragging = true;
      fpState.lastMouseX = e.clientX;
      fpState.lastMouseY = e.clientY;
    }
  });

  window.addEventListener("pointermove", (e) => {
    if (currentMode !== "orbit" && fpState.dragging) {
      const dx = e.clientX - fpState.lastMouseX;
      const dy = e.clientY - fpState.lastMouseY;
      fpState.lastMouseX = e.clientX;
      fpState.lastMouseY = e.clientY;
      fpState.yaw -= dx * 0.0045;
      fpState.pitch = Math.max(-0.55, Math.min(0.65, fpState.pitch - dy * 0.0035));
    }
  });

  window.addEventListener("pointerup", (e) => {
    fpState.dragging = false;
    if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) return;
    if (e.target !== renderer.domElement) return;

    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(builder.clickableMeshes, false);
    if (hits.length > 0) {
      const ud = hits[0].object.userData;
      showInfoCard(ud.kind, ud.data);
    }
  });

  // 9. Populate UI Sidebar Lists
  function renderBuildingList(filterText = "") {
    const q = filterText.trim().toLowerCase();
    const listEl = document.getElementById("building-list");
    listEl.innerHTML = "";

    const groups = {
      hq_west: [],
      north_rd: [],
      ri_admin: [],
      ri_rd: [],
    };

    const seen = new Set();
    DATA.buildings.forEach((b) => {
      if (!b.is_campus || seen.has(b.name)) return;
      if (b.is_dxf_detail && !q.includes("dxf") && !q.includes("附屬")) return;
      seen.add(b.name);
      const hay = `${b.name} ${b.code} ${b.en} ${b.desc} ${b.zone_label}`.toLowerCase();
      if (q && !hay.includes(q)) return;
      if (groups[b.zone]) groups[b.zone].push(b);
    });

    const addGroup = (title, items, fallbackColor) => {
      if (!items.length) return;
      const h = document.createElement("div");
      h.className = "zone-heading";
      h.innerHTML = `<span>${title}</span><span>${items.length}</span>`;
      listEl.appendChild(h);

      items.forEach((b) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "list-item";
        btn.innerHTML = `
          <div class="item-dot" style="background:${b.color || fallbackColor};">${(b.code || "館").slice(0, 3)}</div>
          <div class="item-meta">
            <div class="title">${b.name}</div>
            <div class="sub">${b.floors}・${b.en}</div>
          </div>
        `;
        btn.addEventListener("click", () => {
          flyTo(b.centroid[0], b.centroid[1], 115, 78);
          showInfoCard("building", b);
        });
        listEl.appendChild(btn);
      });
    };

    addGroup("🏛️ 台糖公司總管理處（西側大區）", groups.hq_west, "#f59e0b");
    addGroup("🔬 北側・研究所研發部門（北區）", groups.north_rd, "#10b981");
    addGroup("🌸 研究所行政部門（東北區）", groups.ri_admin, "#e879f9");
    addGroup("🌱 研究所研發部門（東南溫室網室區）", groups.ri_rd, "#38bdf8");

    // Also include Lawns & Courts in search/browse list when matched
    const extraSurfaces = [
      ...DATA.lawns.map((l) => ({ kind: "lawn", item: l, dot: "草", bg: "#16a34a" })),
      ...DATA.courts.map((c) => ({ kind: "court", item: c, dot: c.sport === "tennis" ? "網" : "籃", bg: c.sport === "tennis" ? "#ea580c" : "#0284c7" })),
    ].filter((entry) => {
      if (!q) return true;
      return `${entry.item.name} ${entry.item.en} ${entry.item.desc}`.toLowerCase().includes(q);
    });

    if (extraSurfaces.length) {
      const h = document.createElement("div");
      h.className = "zone-heading";
      h.innerHTML = `<span>🌿 大草坪與運動球場</span><span>${extraSurfaces.length}</span>`;
      listEl.appendChild(h);

      extraSurfaces.forEach(({ kind, item, dot, bg }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "list-item";
        btn.innerHTML = `
          <div class="item-dot" style="background:${bg};">${dot}</div>
          <div class="item-meta">
            <div class="title">${item.name}</div>
            <div class="sub">${item.en}</div>
          </div>
        `;
        btn.addEventListener("click", () => {
          const tx = item.centroid ? item.centroid[0] : item.cx;
          const tz = item.centroid ? item.centroid[1] : item.cz;
          flyTo(tx, tz, 115, 78);
          showInfoCard(kind, item);
        });
        listEl.appendChild(btn);
      });
    }
  }

  function renderHighlightList() {
    const el = document.getElementById("highlight-list");
    el.innerHTML = "";
    DATA.highlights.forEach((hl) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-item";
      const bg = hl.type === "highlight" ? "#e11d48" : hl.type === "sports" ? "#0284c7" : hl.type === "research" ? "#059669" : "#d97706";
      btn.innerHTML = `
        <div class="item-dot" style="background:${bg};">${hl.num}</div>
        <div class="item-meta">
          <div class="title">${hl.name}</div>
          <div class="sub">${hl.en}</div>
        </div>
      `;
      btn.addEventListener("click", () => {
        flyTo(hl.x, hl.z, 105, 68);
        showInfoCard("highlight", hl);
      });
      el.appendChild(btn);
    });
  }

  function initRoutingUI() {
    const selFrom = document.getElementById("route-from");
    const selTo = document.getElementById("route-to");
    Object.entries(DATA.routing.nodes).forEach(([id, n]) => {
      selFrom.add(new Option(n.name, id));
      selTo.add(new Option(n.name, id));
    });
    selFrom.value = "gate_main";
    selTo.value = "museum";

    document.getElementById("btn-calc-route").addEventListener("click", () => {
      renderRoute(selFrom.value, selTo.value);
    });
    document.getElementById("btn-clear-route").addEventListener("click", clearRouteVisual);

    const presetsEl = document.getElementById("route-presets");
    DATA.presets.forEach((pr) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary-btn";
      btn.style.textAlign = "left";
      btn.textContent = pr.label;
      btn.addEventListener("click", () => {
        selFrom.value = pr.from;
        selTo.value = pr.to;
        renderRoute(pr.from, pr.to);
      });
      presetsEl.appendChild(btn);
    });
  }

  // 10. Interactive Mini-Map (2D Canvas with Google Satellite Orthophoto)
  const mmCanvas = document.getElementById("minimap-canvas");
  const mmCtx = mmCanvas.getContext("2d");
  const MM_BOUNDS = { minX: -145, maxX: 445, minZ: -335, maxZ: 145 };
  const SAT_BOUNDS = { minX: -700, maxX: 700, minZ: -570, maxZ: 530 };
  const mmSatImg = new Image();
  let mmSatLoaded = false;
  mmSatImg.onload = () => { mmSatLoaded = true; };
  mmSatImg.src = "assets/maps/taisugar_satellite.jpg";

  function worldToMM(x, z) {
    const u = (x - MM_BOUNDS.minX) / (MM_BOUNDS.maxX - MM_BOUNDS.minX);
    const v = (z - MM_BOUNDS.minZ) / (MM_BOUNDS.maxZ - MM_BOUNDS.minZ);
    return [u * mmCanvas.width, v * mmCanvas.height];
  }

  function drawMiniMap() {
    const w = mmCanvas.width;
    const h = mmCanvas.height;
    mmCtx.fillStyle = "#0f172a";
    mmCtx.fillRect(0, 0, w, h);

    if (mmSatLoaded && builder.satelliteEnabled) {
      const sx = ((MM_BOUNDS.minX - SAT_BOUNDS.minX) / (SAT_BOUNDS.maxX - SAT_BOUNDS.minX)) * mmSatImg.width;
      const sy = ((MM_BOUNDS.minZ - SAT_BOUNDS.minZ) / (SAT_BOUNDS.maxZ - SAT_BOUNDS.minZ)) * mmSatImg.height;
      const sw = ((MM_BOUNDS.maxX - MM_BOUNDS.minX) / (SAT_BOUNDS.maxX - SAT_BOUNDS.minX)) * mmSatImg.width;
      const sh = ((MM_BOUNDS.maxZ - MM_BOUNDS.minZ) / (SAT_BOUNDS.maxZ - SAT_BOUNDS.minZ)) * mmSatImg.height;
      mmCtx.drawImage(mmSatImg, sx, sy, sw, sh, 0, 0, w, h);
    }

    // 生產路 highlight line
    mmCtx.strokeStyle = "rgba(251, 191, 36, 0.7)";
    mmCtx.lineWidth = 3;
    mmCtx.beginPath();
    const [sx0, sy0] = worldToMM(-145, -158);
    const [sx1, sy1] = worldToMM(445, -166);
    mmCtx.moveTo(sx0, sy0);
    mmCtx.lineTo(sx1, sy1);
    mmCtx.stroke();

    // 圓形大草坪
    const [lx, ly] = worldToMM(-1, -92);
    mmCtx.fillStyle = "rgba(52, 211, 153, 0.85)";
    mmCtx.beginPath();
    mmCtx.arc(lx, ly, 11, 0, Math.PI * 2);
    mmCtx.fill();

    // Campus buildings color-coded by zone
    DATA.buildings.forEach((b) => {
      if (!b.is_campus) return;
      const [bx, by] = worldToMM(b.centroid[0], b.centroid[1]);
      mmCtx.fillStyle =
        b.zone === "north_rd" ? "#34d399" :
        b.zone === "ri_admin" ? "#e879f9" :
        b.zone === "ri_rd" ? "#38bdf8" : "#fbbf24";
      mmCtx.fillRect(bx - 2.5, by - 2.5, 5, 5);
    });

    // Active Route overlay on Mini-Map
    if (activeRouteGridPoints && activeRouteGridPoints.length >= 2) {
      mmCtx.strokeStyle = "#2dd4bf";
      mmCtx.lineWidth = 2.2;
      mmCtx.beginPath();
      activeRouteGridPoints.forEach(([rx, rz], idx) => {
        const [mx, my] = worldToMM(rx, rz);
        if (idx === 0) mmCtx.moveTo(mx, my);
        else mmCtx.lineTo(mx, my);
      });
      mmCtx.stroke();
    }

    // Camera / Walker indicator
    const cx = currentMode === "orbit" ? controls.target.x : fpState.x;
    const cz = currentMode === "orbit" ? controls.target.z : fpState.z;
    const [mx, my] = worldToMM(cx, cz);
    mmCtx.fillStyle = "#fbbf24";
    mmCtx.beginPath();
    mmCtx.arc(mx, my, 4.5, 0, Math.PI * 2);
    mmCtx.fill();
    mmCtx.strokeStyle = "#fff";
    mmCtx.lineWidth = 1.5;
    mmCtx.stroke();
  }

  mmCanvas.addEventListener("click", (e) => {
    const rect = mmCanvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const wx = MM_BOUNDS.minX + u * (MM_BOUNDS.maxX - MM_BOUNDS.minX);
    const wz = MM_BOUNDS.minZ + v * (MM_BOUNDS.maxZ - MM_BOUNDS.minZ);
    flyTo(wx, wz, 155, 110);
  });

  // 11. Wire Up All UI Controls & Events
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  document.getElementById("building-search").addEventListener("input", (e) => {
    renderBuildingList(e.target.value);
  });

  const sidebarEl = document.getElementById("sidebar");
  const toggleSidebarBtn = document.getElementById("btn-toggle-sidebar");
  toggleSidebarBtn.addEventListener("click", () => {
    const collapsed = sidebarEl.classList.toggle("collapsed");
    toggleSidebarBtn.setAttribute("aria-expanded", String(!collapsed));
  });

  // Official Reference Map Native Dialog + light-dismiss fallback (Modern Web Guidance)
  const mapDialog = document.getElementById("map-dialog");
  document.getElementById("btn-open-map").addEventListener("click", () => mapDialog.showModal());
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    mapDialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e, mapDialog); });
    mapDialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e, mapDialog)) mapDialog.close(); });
  }

  document.getElementById("btn-close-info").addEventListener("click", () => {
    document.getElementById("info-card").classList.remove("visible");
  });

  document.getElementById("btn-info-fly").addEventListener("click", () => {
    if (!selectedItem) return;
    const it = selectedItem.item;
    const x = it.centroid ? it.centroid[0] : it.cx !== undefined ? it.cx : it.x;
    const z = it.centroid ? it.centroid[1] : it.cz !== undefined ? it.cz : it.z;
    flyTo(x, z, 95, 65);
  });

  document.getElementById("btn-info-route").addEventListener("click", () => {
    if (!selectedItem) return;
    const it = selectedItem.item;
    const x = it.centroid ? it.centroid[0] : it.cx !== undefined ? it.cx : it.x;
    const z = it.centroid ? it.centroid[1] : it.cz !== undefined ? it.cz : it.z;
    const destId = findNearestRoutingNode(x, z);
    document.getElementById("route-to").value = destId;
    document.querySelector('.tab-btn[data-tab="routing"]').click();
    renderRoute(document.getElementById("route-from").value, destId);
  });

  document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll(".mode-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fn = QUICK_VIEWS[btn.dataset.view];
      if (fn) fn();
    });
  });

  document.getElementById("btn-auto-tour").addEventListener("click", () => {
    if (autoTourActive) stopAutoTour();
    else startAutoTour();
  });
  document.getElementById("btn-start-auto-tour").addEventListener("click", startAutoTour);

  document.querySelectorAll(".lighting-btn").forEach((btn) => {
    btn.addEventListener("click", () => setLighting(btn.dataset.light));
  });

  // GIS Layer Checkboxes & DEM Exaggeration Slider
  document.getElementById("lyr-satellite").addEventListener("change", (e) => {
    builder.setSatelliteOverlay(e.target.checked);
  });
  document.getElementById("lyr-bld-sat").addEventListener("change", (e) => {
    builder.setBuildingSatelliteTexture(e.target.checked);
  });

  document.getElementById("dem-scale-slider").addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    document.getElementById("dem-scale-val").textContent = `${val.toFixed(1)}x`;
    builder.updateDemScale(val);
  });

  const layerMap = {
    "lyr-campus": "campus",
    "lyr-context": "context",
    "lyr-trees": "trees",
    "lyr-contours": "contours",
    "lyr-lawns": "lawnsCourts",
    "lyr-labels": "labels",
    "lyr-highlights": "highlights",
    "lyr-traffic": "traffic",
    "lyr-poi": "poi",
  };
  Object.entries(layerMap).forEach(([elId, grpKey]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.addEventListener("change", (e) => {
      builder.groups[grpKey].visible = e.target.checked;
    });
  });

  // PWA Service Worker Registration & Offline Indicator
  const offlineBanner = document.getElementById("offline-banner");
  const syncOnlineState = () => {
    if (offlineBanner) offlineBanner.hidden = navigator.onLine;
  };
  window.addEventListener("online", syncOnlineState);
  window.addEventListener("offline", syncOnlineState);
  syncOnlineState();

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // Keyboard & Virtual D-Pad Controls
  window.addEventListener("keydown", (e) => {
    fpState.keys[e.code] = true;
  });
  window.addEventListener("keyup", (e) => {
    fpState.keys[e.code] = false;
  });

  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    const dir = btn.dataset.dir;
    const setKey = (on) => {
      if (dir === "forward") fpState.keys.KeyW = on;
      if (dir === "backward") fpState.keys.KeyS = on;
      if (dir === "left") fpState.keys.ArrowLeft = on;
      if (dir === "right") fpState.keys.ArrowRight = on;
    };
    btn.addEventListener("pointerdown", () => setKey(true));
    btn.addEventListener("pointerup", () => setKey(false));
    btn.addEventListener("pointerleave", () => setKey(false));
  });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Initialize UI
  renderBuildingList();
  renderHighlightList();
  initRoutingUI();

  setTimeout(() => {
    document.getElementById("loading-screen").classList.add("hidden");
  }, 400);

  // 12. Main Render Loop
  const clock = new THREE.Clock();
  const telCoord = document.getElementById("tel-coord");
  const telElev = document.getElementById("tel-elev");

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const elapsed = clock.getElapsedTime();

    TWEEN.update();
    builder.updateAnimations(dt, elapsed);

    if (activeRouteCurve && routeBeacon) {
      routeBeaconT = (routeBeaconT + dt * 0.16) % 1;
      routeBeacon.position.copy(activeRouteCurve.getPointAt(routeBeaconT));
    }

    if (autoTourActive) {
      autoTourT = (autoTourT + dt * 0.025) % 1;
      const totalSeg = tourWaypoints.length - 1;
      const segF = autoTourT * totalSeg;
      const idx = Math.min(totalSeg - 1, Math.floor(segF));
      const frac = segF - idx;
      const [x0, z0] = tourWaypoints[idx];
      const [x1, z1] = tourWaypoints[idx + 1];
      const cx = x0 + (x1 - x0) * frac;
      const cz = z0 + (z1 - z0) * frac;
      const cy = getWalkSurfaceY(cx, cz);

      camera.position.lerp(new THREE.Vector3(cx + 48, cy + 44, cz + 62), 0.05);
      controls.target.lerp(new THREE.Vector3(cx, cy + 4, cz), 0.08);
      controls.update();
    } else if (currentMode === "orbit") {
      controls.update();
    } else {
      const baseSpeed = currentMode === "bike" ? 38 : 15;
      const mult = fpState.keys.ShiftLeft || fpState.keys.ShiftRight ? 1.8 : 1.0;
      const speed = baseSpeed * mult;
      const turnSpeed = 1.9;

      if (fpState.keys.ArrowLeft || fpState.keys.KeyQ) fpState.yaw += turnSpeed * dt;
      if (fpState.keys.ArrowRight || fpState.keys.KeyE) fpState.yaw -= turnSpeed * dt;

      const fwdX = -Math.sin(fpState.yaw);
      const fwdZ = -Math.cos(fpState.yaw);
      const rightX = Math.cos(fpState.yaw);
      const rightZ = -Math.sin(fpState.yaw);

      let moving = false;
      if (fpState.keys.KeyW || fpState.keys.ArrowUp) {
        fpState.x += fwdX * speed * dt;
        fpState.z += fwdZ * speed * dt;
        moving = true;
      }
      if (fpState.keys.KeyS || fpState.keys.ArrowDown) {
        fpState.x -= fwdX * speed * dt;
        fpState.z -= fwdZ * speed * dt;
        moving = true;
      }
      if (fpState.keys.KeyA) {
        fpState.x -= rightX * speed * 0.7 * dt;
        fpState.z -= rightZ * speed * 0.7 * dt;
        moving = true;
      }
      if (fpState.keys.KeyD) {
        fpState.x += rightX * speed * 0.7 * dt;
        fpState.z += rightZ * speed * 0.7 * dt;
        moving = true;
      }

      fpState.x = Math.max(-550, Math.min(550, fpState.x));
      fpState.z = Math.max(-450, Math.min(350, fpState.z));

      if (moving) fpState.bob += dt * (currentMode === "bike" ? 9 : 11);
      const eyeH = (currentMode === "bike" ? 2.2 : 1.8) + (moving ? Math.sin(fpState.bob) * 0.12 : 0);
      const surfY = getWalkSurfaceY(fpState.x, fpState.z);

      camera.position.set(fpState.x, surfY + eyeH, fpState.z);
      camera.lookAt(
        fpState.x + fwdX * 20,
        surfY + eyeH + Math.sin(fpState.pitch) * 20,
        fpState.z + fwdZ * 20
      );
    }

    const focusX = currentMode === "orbit" ? controls.target.x : fpState.x;
    const focusZ = currentMode === "orbit" ? controls.target.z : fpState.z;
    const ll = builder.localToLatLon(focusX, focusZ);
    telCoord.textContent = `${ll.lat.toFixed(4)}°N, ${ll.lon.toFixed(4)}°E`;
    telElev.textContent = `${builder.getRawElevation(focusX, focusZ).toFixed(1)} m`;

    drawMiniMap();
    renderer.render(scene, camera);
  }

  animate();
})();
