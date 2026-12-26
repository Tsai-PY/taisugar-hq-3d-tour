/* Taiwan Sugar Corporation HQ (台灣糖業股份有限公司・台糖總公司) 3D GIS Scene Builder
 * Renders BlenderGIS UTM-projected OpenStreetMap polygons, Copernicus/SRTM DEM terrain,
 * Google Satellite Z18 orthophoto, 生產路 traffic, 圓形大草坪 + fountain, Tennis & Basketball courts,
 * 3 Solar Greenhouses, 2 Shade Net Houses, Orchid Exhibition Hall, Museum & Taisugar Ice Cream Store.
 */
(function () {
  "use strict";

  const DATA = window.TAISUGAR_CAMPUS_DATA;
  const TERRAIN_MIN_X = -700.0;
  const TERRAIN_WIDTH = 1400.0;
  const TERRAIN_MIN_Z = -570.0;
  const TERRAIN_DEPTH = 1100.0;

  class TaisugarSceneBuilder {
    constructor(scene) {
      this.scene = scene;
      this.demScale = 1.0;
      this.bounds = DATA.meta.local_bounds;
      this.dem = DATA.dem;

      this.groups = {
        terrain: new THREE.Group(),
        contours: new THREE.Group(),
        campus: new THREE.Group(),
        context: new THREE.Group(),
        trees: new THREE.Group(),
        roads: new THREE.Group(),
        lawnsCourts: new THREE.Group(),
        highlights: new THREE.Group(),
        poi: new THREE.Group(),
        labels: new THREE.Group(),
        traffic: new THREE.Group(),
        route: new THREE.Group(),
      };
      this.groups.contours.visible = false;

      Object.values(this.groups).forEach((g) => this.scene.add(g));

      this.clickableMeshes = [];
      this.animatedCars = [];
      this.fountainParticles = null;
      this.pulseRings = [];
      this.nightLights = [];
      this.windowMaterials = [];
      this.windowTexCache = new Map();
      this.roofMatCache = new Map();
      this.terrainMesh = null;
      this.contourMesh = null;
      this.treeTrunkInst = null;
      this.treeCrownInst = null;
      this.treeData = [];
      this.terrainMatSat = null;
      this.terrainMatGreen = null;
      this.satTexture = null;
      this.satRoofMat = null;
      this.satelliteEnabled = true;
      this.buildingSatEnabled = true;
      this.isNightMode = false;
      this.buildingMeshEntries = [];
      this.demAnchoredObjects = [];
      this.roadOverlays = [];
      this.surfaceOverlays = [];
    }

    /** Bilinear DEM elevation interpolation (meters above sea level) */
    getRawElevation(x, z) {
      const { cols, rows, elevations } = this.dem;
      const b = this.bounds;
      const u = Math.max(0, Math.min(1, (x - b.min_x) / Math.max(1, b.max_x - b.min_x)));
      const v = Math.max(0, Math.min(1, (z - b.min_z) / Math.max(1, b.max_z - b.min_z)));
      const fc = u * (cols - 1);
      const fr = v * (rows - 1);
      const c0 = Math.min(cols - 2, Math.floor(fc));
      const r0 = Math.min(rows - 2, Math.floor(fr));
      const dc = fc - c0;
      const dr = fr - r0;
      const e00 = elevations[r0 * cols + c0];
      const e10 = elevations[r0 * cols + c0 + 1];
      const e01 = elevations[(r0 + 1) * cols + c0];
      const e11 = elevations[(r0 + 1) * cols + c0 + 1];
      const e0 = e00 * (1 - dc) + e10 * dc;
      const e1 = e01 * (1 - dc) + e11 * dc;
      return e0 * (1 - dr) + e1 * dr;
    }

    getTerrainY(x, z) {
      const raw = this.getRawElevation(x, z);
      return (raw - this.dem.min_elevation) * 1.0 * this.demScale;
    }

    /** Convert local (x, z) back to WGS84 (lat, lon) for live HUD telemetry */
    localToLatLon(x, z) {
      const o = DATA.meta.origin;
      const lat = o.lat + (-z) / 110742.0;
      const lon = o.lon + x / (111320.0 * Math.cos((o.lat * Math.PI) / 180));
      return { lat, lon };
    }

    buildAll() {
      this.buildTerrain();
      this.buildRoadsAndRail();
      this.buildLawnsAndCourts();
      this.buildBuildings();
      this.buildDxfTrees();
      this.buildHighlights();
      this.buildGatesAndPOIs();
      this.buildShengchanTraffic();
    }

    buildTerrain() {
      const segX = 120;
      const segZ = 96;
      const geo = new THREE.PlaneGeometry(TERRAIN_WIDTH, TERRAIN_DEPTH, segX, segZ);
      geo.rotateX(-Math.PI / 2);

      const offsetX = TERRAIN_MIN_X + TERRAIN_WIDTH * 0.5; // 0
      const offsetZ = TERRAIN_MIN_Z + TERRAIN_DEPTH * 0.5; // -20
      geo.translate(offsetX, 0, offsetZ);

      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const cLow = new THREE.Color("#2d6a4f");
      const cMid = new THREE.Color("#52b788");
      const cHigh = new THREE.Color("#d9a441");
      const tmp = new THREE.Color();

      const elevSpan = Math.max(0.5, this.dem.max_elevation - this.dem.min_elevation);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        pos.setY(i, this.getTerrainY(x, z));

        const normH = Math.max(0, Math.min(1, (this.getRawElevation(x, z) - this.dem.min_elevation) / elevSpan));
        if (normH < 0.55) {
          tmp.copy(cLow).lerp(cMid, normH / 0.55);
        } else {
          tmp.copy(cMid).lerp(cHigh, (normH - 0.55) / 0.45);
        }

        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      const matGreen = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.02,
      });

      const satTex = new THREE.TextureLoader().load("assets/maps/taisugar_satellite.jpg", (loadedTex) => {
        this.applySatelliteWallTones(loadedTex.image);
      });
      satTex.anisotropy = 16;
      satTex.minFilter = THREE.LinearMipmapLinearFilter;
      satTex.magFilter = THREE.LinearFilter;
      this.satTexture = satTex;

      this.satRoofMat = new THREE.MeshStandardMaterial({
        map: satTex,
        color: 0xffffff,
        roughness: 0.72,
        metalness: 0.05,
      });

      const matSat = new THREE.MeshStandardMaterial({
        map: satTex,
        color: 0xffffff,
        roughness: 0.9,
        metalness: 0.02,
      });

      this.terrainMatGreen = matGreen;
      this.terrainMatSat = matSat;

      this.terrainMesh = new THREE.Mesh(geo, matSat);
      this.terrainMesh.receiveShadow = true;
      this.groups.terrain.add(this.terrainMesh);

      // High-precision Taiwan DTM 2024 Wireframe & Elevation Mesh Overlay (toggleable)
      const contourMat = new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        wireframe: true,
        transparent: true,
        opacity: 0.32,
      });
      this.contourMesh = new THREE.Mesh(geo, contourMat);
      this.contourMesh.position.y = 0.25;
      this.groups.contours.add(this.contourMesh);

      const grid = new THREE.GridHelper(1400, 28, 0x2dd4bf, 0x1e293b);
      grid.position.set(offsetX, -0.25, offsetZ);
      grid.material.opacity = 0.11;
      grid.material.transparent = true;
      this.groups.terrain.add(grid);
    }

    setSatelliteOverlay(enabled) {
      this.satelliteEnabled = enabled;
      if (this.terrainMesh) {
        this.terrainMesh.material = enabled ? this.terrainMatSat : this.terrainMatGreen;
        this.terrainMesh.material.needsUpdate = true;
      }
      this.roadOverlays.forEach((mesh) => {
        if (mesh.material) {
          mesh.material.transparent = true;
          mesh.material.opacity = enabled ? 0.24 : 1.0;
          mesh.material.needsUpdate = true;
        }
      });
      this.surfaceOverlays.forEach((entry) => {
        if (entry.mesh && entry.mesh.material) {
          entry.mesh.material.transparent = true;
          entry.mesh.material.opacity = enabled ? entry.satOpacity : 0.96;
          entry.mesh.material.needsUpdate = true;
        }
      });
    }

    /** Sample real Google Satellite color at each building footprint to harmonize 3D walls */
    applySatelliteWallTones(img) {
      if (!img || !img.width || !img.height) return;
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);

      this.buildingMeshEntries.forEach((entry) => {
        if (!entry.data.is_campus || entry.data.fixed_wall_color) return;
        const cx = entry.data.centroid[0];
        const cz = entry.data.centroid[1];
        const u = Math.max(0.01, Math.min(0.99, (cx - TERRAIN_MIN_X) / TERRAIN_WIDTH));
        const v = Math.max(0.01, Math.min(0.99, (cz - TERRAIN_MIN_Z) / TERRAIN_DEPTH));
        const px = Math.floor(u * img.width);
        const py = Math.floor(v * img.height);

        let r = 202, g = 195, b = 185;
        try {
          const patch = ctx.getImageData(Math.max(0, px - 4), Math.max(0, py - 4), 9, 9).data;
          let sr = 0, sg = 0, sb = 0, cnt = 0;
          for (let i = 0; i < patch.length; i += 4) {
            sr += patch[i];
            sg += patch[i + 1];
            sb += patch[i + 2];
            cnt++;
          }
          if (cnt > 0) {
            r = Math.min(242, Math.round((sr / cnt) * 0.62 + 220 * 0.38));
            g = Math.min(240, Math.round((sg / cnt) * 0.62 + 214 * 0.38));
            b = Math.min(238, Math.round((sb / cnt) * 0.62 + 206 * 0.38));
          }
        } catch (e) {
          // Ignore tainted canvas if opened via file:// without local HTTP server
        }
        const q = (v) => Math.min(240, Math.round(v / 24) * 24);
        const qr = q(r), qg = q(g), qb = q(b);
        const hex = `#${((1 << 24) + (qr << 16) + (qg << 8) + qb).toString(16).slice(1)}`;
        entry.satWallTexDay = this.createWindowTexture(hex, false);
        entry.satWallTexNight = this.createWindowTexture(hex, true);
        if (this.buildingSatEnabled) {
          entry.wallMat.userData.dayTex = entry.satWallTexDay;
          entry.wallMat.userData.nightTex = entry.satWallTexNight;
          entry.wallMat.map = this.isNightMode ? entry.satWallTexNight : entry.satWallTexDay;
        }
      });
    }

    setBuildingSatelliteTexture(enabled) {
      this.buildingSatEnabled = enabled;
      this.buildingMeshEntries.forEach((entry) => {
        if (entry.data.style === "greenhouse" || entry.data.style === "nethouse") return;
        entry.mesh.material = [enabled ? this.satRoofMat : entry.colorRoofMat, entry.wallMat];
        const useSatWall = enabled && !entry.data.fixed_wall_color && entry.satWallTexDay;
        const dayT = useSatWall ? entry.satWallTexDay : entry.colorWallTexDay;
        const nightT = useSatWall ? entry.satWallTexNight : entry.colorWallTexNight;
        entry.wallMat.userData.dayTex = dayT;
        entry.wallMat.userData.nightTex = nightT;
        entry.wallMat.map = this.isNightMode ? nightT : dayT;
      });
    }

    updateDemScale(newScale) {
      this.demScale = newScale;
      if (this.terrainMesh) {
        const pos = this.terrainMesh.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, this.getTerrainY(pos.getX(i), pos.getZ(i)));
        }
        pos.needsUpdate = true;
        this.terrainMesh.geometry.computeVertexNormals();
      }
      this.demAnchoredObjects.forEach((item) => {
        item.obj.position.y = this.getTerrainY(item.x, item.z) + item.yOffset;
      });
      this.updateDxfTreesElevation();
    }

    createWindowTexture(baseHex, isNight = false) {
      const key = `${baseHex}|${isNight ? 1 : 0}`;
      if (this.windowTexCache.has(key)) return this.windowTexCache.get(key);

      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, 128, 128);

      ctx.fillStyle = "rgba(255,255,255,0.16)";
      for (let y = 0; y < 128; y += 24) {
        ctx.fillRect(0, y, 128, 4);
      }

      for (let y = 7; y < 124; y += 24) {
        for (let x = 8; x < 122; x += 20) {
          if (isNight) {
            const lit = (x * 7 + y * 13) % 5 !== 0;
            ctx.fillStyle = lit ? "#fef08a" : "#1e293b";
          } else {
            ctx.fillStyle = "rgba(30, 58, 95, 0.72)";
          }
          ctx.fillRect(x, y, 12, 13);
          ctx.fillStyle = "rgba(255,255,255,0.22)";
          ctx.fillRect(x, y, 12, 3);
        }
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(0.08, 0.08);
      this.windowTexCache.set(key, tex);
      return tex;
    }

    createGreenhouseGlassTexture(isNight = false) {
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = isNight ? "#0c4a6e" : "#bae6fd";
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 3;
      for (let x = 0; x <= 128; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 128);
        ctx.stroke();
      }
      for (let y = 0; y <= 128; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(128, y);
        ctx.stroke();
      }
      if (isNight) {
        ctx.fillStyle = "rgba(250, 204, 21, 0.35)";
        ctx.fillRect(6, 6, 116, 116);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(0.14, 0.14);
      return tex;
    }

    createNetMeshTexture() {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#064e3b";
      ctx.fillRect(0, 0, 64, 64);
      ctx.strokeStyle = "#022c22";
      ctx.lineWidth = 2;
      for (let i = 0; i <= 64; i += 8) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 64);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(64, i);
        ctx.stroke();
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(0.25, 0.25);
      return tex;
    }

    createLabelSprite(text, bgColor = "rgba(15,23,42,0.88)", borderColor = "#2dd4bf", scale = 1.0) {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.font = "bold 25px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
      const metrics = ctx.measureText(text);
      const padX = 18;
      canvas.width = Math.min(540, Math.max(120, Math.ceil(metrics.width + padX * 2)));
      canvas.height = 52;

      ctx.fillStyle = bgColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 3;
      const r = 12;
      const w = canvas.width - 4;
      const h = canvas.height - 4;
      ctx.beginPath();
      ctx.moveTo(2 + r, 2);
      ctx.lineTo(2 + w - r, 2);
      ctx.quadraticCurveTo(2 + w, 2, 2 + w, 2 + r);
      ctx.lineTo(2 + w, 2 + h - r);
      ctx.quadraticCurveTo(2 + w, 2 + h, 2 + w - r, 2 + h);
      ctx.lineTo(2 + r, 2 + h);
      ctx.quadraticCurveTo(2, 2 + h, 2, 2 + h - r);
      ctx.lineTo(2, 2 + r);
      ctx.quadraticCurveTo(2, 2, 2 + r, 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.font = "bold 23px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

      const tex = new THREE.CanvasTexture(canvas);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set((canvas.width / 13.5) * scale, (canvas.height / 13.5) * scale, 1);
      sprite.renderOrder = 20;
      return sprite;
    }

    buildBuildings() {
      const labeledNames = new Set();
      const zoneBorderColors = {
        north_rd: "#34d399",
        hq_west: "#fbbf24",
        ri_admin: "#e879f9",
        ri_rd: "#38bdf8",
      };

      DATA.buildings.forEach((b) => {
        const pts = b.polygon;
        if (!pts || pts.length < 3) return;

        const shape = new THREE.Shape();
        shape.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          shape.lineTo(pts[i][0], -pts[i][1]);
        }
        shape.closePath();

        const height = b.height || 11.5;
        const cx = b.centroid[0];
        const cz = b.centroid[1];
        const baseY = this.getTerrainY(cx, cz) - 0.6;

        // Special architecture for Greenhouses & Net Houses
        if (b.style === "greenhouse" || b.style === "nethouse") {
          const extrudeGeo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
          extrudeGeo.rotateX(-Math.PI / 2);

          const isGH = b.style === "greenhouse";
          const texDay = isGH ? this.createGreenhouseGlassTexture(false) : this.createNetMeshTexture();
          const texNight = isGH ? this.createGreenhouseGlassTexture(true) : texDay;

          const bodyMat = new THREE.MeshStandardMaterial({
            map: texDay,
            color: isGH ? 0xbae6fd : 0x10b981,
            transparent: true,
            opacity: isGH ? 0.62 : 0.72,
            roughness: isGH ? 0.2 : 0.9,
            metalness: isGH ? 0.2 : 0.05,
          });
          bodyMat.userData = { dayTex: texDay, nightTex: texNight };
          this.windowMaterials.push(bodyMat);

          const roofMat = new THREE.MeshStandardMaterial({
            map: isGH ? this.satTexture : texDay,
            color: isGH ? 0xffffff : 0x064e3b,
            transparent: !isGH,
            opacity: isGH ? 0.92 : 0.85,
            roughness: isGH ? 0.35 : 0.92,
            metalness: isGH ? 0.45 : 0.05,
          });

          // Project satellite UVs on greenhouse solar roofs
          if (isGH && extrudeGeo.groups && extrudeGeo.attributes.uv) {
            const pAttr = extrudeGeo.attributes.position;
            const uvAttr = extrudeGeo.attributes.uv;
            extrudeGeo.groups.forEach((grp) => {
              if (grp.materialIndex === 0) {
                for (let i = grp.start; i < grp.start + grp.count; i++) {
                  const u = (pAttr.getX(i) - TERRAIN_MIN_X) / TERRAIN_WIDTH;
                  const v = 1.0 - (pAttr.getZ(i) - TERRAIN_MIN_Z) / TERRAIN_DEPTH;
                  uvAttr.setXY(i, u, v);
                }
              }
            });
            uvAttr.needsUpdate = true;
          }

          const mesh = new THREE.Mesh(extrudeGeo, [roofMat, bodyMat]);
          mesh.position.y = baseY;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData = { kind: "building", data: b };

          // Structural steel frame ribs
          const edges = new THREE.EdgesGeometry(extrudeGeo);
          const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: isGH ? 0xe0f2fe : 0x34d399, transparent: true, opacity: 0.7 })
          );
          mesh.add(line);

          this.groups.campus.add(mesh);
          this.clickableMeshes.push(mesh);
          this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: -0.6 });
        } else {
          // Standard OSM & Official Map Extruded Architecture
          const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
            depth: height,
            bevelEnabled: b.is_campus,
            bevelThickness: 0.25,
            bevelSize: 0.2,
            bevelSegments: 1,
          });
          extrudeGeo.rotateX(-Math.PI / 2);

          const posAttr = extrudeGeo.attributes.position;
          const uvAttr = extrudeGeo.attributes.uv;
          if (extrudeGeo.groups && uvAttr) {
            extrudeGeo.groups.forEach((grp) => {
              if (grp.materialIndex === 0) {
                for (let i = grp.start; i < grp.start + grp.count; i++) {
                  const u = (posAttr.getX(i) - TERRAIN_MIN_X) / TERRAIN_WIDTH;
                  const v = 1.0 - (posAttr.getZ(i) - TERRAIN_MIN_Z) / TERRAIN_DEPTH;
                  uvAttr.setXY(i, u, v);
                }
              }
            });
            uvAttr.needsUpdate = true;
          }

          const wallTexDay = this.createWindowTexture(b.color || "#cbd5e1", false);
          const wallTexNight = this.createWindowTexture(b.color || "#cbd5e1", true);

          let wallMat;
          if (!b.is_campus) {
            if (!this.contextWallMatCache) this.contextWallMatCache = new Map();
            const cKey = b.color || "#94a3b8";
            if (this.contextWallMatCache.has(cKey)) {
              wallMat = this.contextWallMatCache.get(cKey);
            } else {
              wallMat = new THREE.MeshStandardMaterial({
                map: wallTexDay,
                roughness: 0.65,
                metalness: 0.08,
              });
              wallMat.userData = { dayTex: wallTexDay, nightTex: wallTexNight };
              this.windowMaterials.push(wallMat);
              this.contextWallMatCache.set(cKey, wallMat);
            }
          } else {
            wallMat = new THREE.MeshStandardMaterial({
              map: wallTexDay,
              roughness: 0.65,
              metalness: 0.08,
            });
            wallMat.userData = { dayTex: wallTexDay, nightTex: wallTexNight };
            this.windowMaterials.push(wallMat);
          }

          const roofKey = b.roof_color || "#475569";
          let roofMat = this.roofMatCache.get(roofKey);
          if (!roofMat) {
            roofMat = new THREE.MeshStandardMaterial({
              color: roofKey,
              roughness: 0.8,
              metalness: 0.05,
            });
            this.roofMatCache.set(roofKey, roofMat);
          }

          const mesh = new THREE.Mesh(extrudeGeo, [this.buildingSatEnabled ? this.satRoofMat : roofMat, wallMat]);
          this.buildingMeshEntries.push({
            mesh,
            data: b,
            wallMat,
            colorRoofMat: roofMat,
            colorWallTexDay: wallTexDay,
            colorWallTexNight: wallTexNight,
            satWallTexDay: null,
            satWallTexNight: null,
          });

          mesh.position.y = baseY;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData = { kind: "building", data: b };

          // Crisp architectural roof edge lines on campus buildings
          if (b.is_campus) {
            const edges = new THREE.EdgesGeometry(extrudeGeo, 28);
            const rim = new THREE.LineSegments(
              edges,
              new THREE.LineBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.24 })
            );
            mesh.add(rim);
          }

          const targetGroup = b.is_campus ? this.groups.campus : this.groups.context;
          targetGroup.add(mesh);
          this.clickableMeshes.push(mesh);
          this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: -0.6 });
        }

        // Special glowing beacons for Museum, Orchid Hall & Welfare Ice Cream Shop
        if (["台糖博物館", "蘭花展售室", "福利社（台糖冰店・生產路54號）"].includes(b.name)) {
          const ringColor = b.name === "蘭花展售室" ? 0xe879f9 : b.name.includes("冰店") ? 0xf43f5e : 0xfbbf24;
          const ringGeo = new THREE.RingGeometry(15, 18.5, 32);
          ringGeo.rotateX(-Math.PI / 2);
          const ring = new THREE.Mesh(
            ringGeo,
            new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
          );
          ring.position.set(cx, baseY + 1.0, cz);
          this.groups.campus.add(ring);
          this.pulseRings.push(ring);
          this.demAnchoredObjects.push({ obj: ring, x: cx, z: cz, yOffset: 0.4 });
        }

        // Floating 3D label for key named campus buildings (skip auto-numbered DXF micro-annexes to avoid clutter)
        if (b.is_campus && !b.is_dxf_detail && !labeledNames.has(b.name)) {
          labeledNames.add(b.name);
          const border = zoneBorderColors[b.zone] || "#38bdf8";
          const shortName = b.name.replace("（", "・").replace("）", "");
          const sprite = this.createLabelSprite(shortName, "rgba(15,23,42,0.88)", border, 0.78);
          sprite.position.set(cx, baseY + height + 8.5, cz);
          this.groups.labels.add(sprite);
          this.demAnchoredObjects.push({ obj: sprite, x: cx, z: cz, yOffset: height + 7.9 });
        }
      });
    }

    /** Render 2,628 Meta/WRI 2026 DXF Canopy Trees using 2 GPU InstancedMesh draw calls */
    buildDxfTrees() {
      const trees = DATA.trees || [];
      if (!trees.length || typeof THREE.InstancedMesh !== "function") return;
      this.treeData = trees;

      const count = trees.length;
      const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.0, 5);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f35, roughness: 0.92 });
      const crownGeo = new THREE.DodecahedronGeometry(1.0, 0);
      const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.02 });

      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, count);
      trunkInst.castShadow = false;
      trunkInst.receiveShadow = true;
      crownInst.castShadow = true;
      crownInst.receiveShadow = true;

      const palette = [
        new THREE.Color("#2d6a4f"),
        new THREE.Color("#40916c"),
        new THREE.Color("#52b788"),
        new THREE.Color("#3a7d44"),
        new THREE.Color("#4d7c0f"),
      ];

      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const [x, z, h, r] = trees[i];
        const y = this.getTerrainY(x, z);
        const trunkH = Math.max(1.4, h * 0.44);
        const crownR = Math.max(1.4, r * 0.82);
        const crownY = y + trunkH + crownR * 0.62;

        dummy.position.set(x, y + trunkH * 0.5, z);
        dummy.scale.set(1, trunkH, 1);
        dummy.rotation.set(0, (i * 1.37) % (Math.PI * 2), 0);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(x, crownY, z);
        dummy.scale.set(crownR, crownR * 0.88, crownR);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);

        if (typeof crownInst.setColorAt === "function") {
          crownInst.setColorAt(i, palette[i % palette.length]);
        }
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      crownInst.instanceMatrix.needsUpdate = true;
      if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;

      this.treeTrunkInst = trunkInst;
      this.treeCrownInst = crownInst;
      this.groups.trees.add(trunkInst, crownInst);
    }

    updateDxfTreesElevation() {
      if (!this.treeTrunkInst || !this.treeCrownInst || !this.treeData.length) return;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < this.treeData.length; i++) {
        const [x, z, h, r] = this.treeData[i];
        const y = this.getTerrainY(x, z);
        const trunkH = Math.max(1.4, h * 0.44);
        const crownR = Math.max(1.4, r * 0.82);

        dummy.position.set(x, y + trunkH * 0.5, z);
        dummy.scale.set(1, trunkH, 1);
        dummy.rotation.set(0, (i * 1.37) % (Math.PI * 2), 0);
        dummy.updateMatrix();
        this.treeTrunkInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(x, y + trunkH + crownR * 0.62, z);
        dummy.scale.set(crownR, crownR * 0.88, crownR);
        dummy.updateMatrix();
        this.treeCrownInst.setMatrixAt(i, dummy.matrix);
      }
      this.treeTrunkInst.instanceMatrix.needsUpdate = true;
      this.treeCrownInst.instanceMatrix.needsUpdate = true;
    }

    buildRoadRibbon(points, width, yLift, colorHex, opacity = 1.0) {
      if (points.length < 2) return;
      const positions = [];
      const indices = [];
      let vIdx = 0;

      for (let i = 0; i < points.length - 1; i++) {
        const [x0, z0] = points[i];
        const [x1, z1] = points[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const nx = (-dz / len) * (width * 0.5);
        const nz = (dx / len) * (width * 0.5);

        const y0 = this.getTerrainY(x0, z0) + yLift;
        const y1 = this.getTerrainY(x1, z1) + yLift;

        positions.push(
          x0 + nx, y0, z0 + nz,
          x0 - nx, y0, z0 - nz,
          x1 + nx, y1, z1 + nz,
          x1 - nx, y1, z1 - nz
        );
        indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
        vIdx += 4;
      }

      if (!positions.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.88,
        metalness: 0.04,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: this.satelliteEnabled ? Math.min(opacity, 0.24) : opacity,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      this.groups.roads.add(mesh);
      this.roadOverlays.push(mesh);
    }

    buildRoadsAndRail() {
      DATA.roads.forEach((r) => {
        const hw = r.highway;
        if (hw === "proposed" || hw === "construction") return;

        if (hw === "railway") {
          this.buildRoadRibbon(r.points, 5.2, 0.42, 0x334155);
          this.buildRoadRibbon(r.points, 1.4, 0.52, 0x94a3b8);
        } else if (r.name === "生產路" || hw === "primary") {
          this.buildRoadRibbon(r.points, 11.5, 0.44, 0x334155);
          this.buildRoadRibbon(r.points, 0.65, 0.54, 0xfbbf24);
        } else if (hw === "tertiary" || hw === "secondary" || hw === "residential") {
          this.buildRoadRibbon(r.points, 8.2, 0.38, 0x475569);
        } else if (hw === "service" || hw === "unclassified") {
          this.buildRoadRibbon(r.points, 5.4, 0.34, 0x64748b);
        } else if (hw === "footway" || hw === "path" || hw === "cycleway") {
          this.buildRoadRibbon(r.points, 2.8, 0.3, 0xd6c7a9);
        }
      });

      // 生產路 Main Road Sign Label
      const rdLabel = this.createLabelSprite("🛣️ 生產路（橫貫東西・分隔南北園區）", "rgba(15,23,42,0.92)", "#fbbf24", 0.92);
      rdLabel.position.set(145, this.getTerrainY(145, -160) + 12.5, -160);
      this.groups.labels.add(rdLabel);
      this.demAnchoredObjects.push({ obj: rdLabel, x: 145, z: -160, yOffset: 12.5 });
    }

    buildLawnsAndCourts() {
      // 1. Lawns (圓形大草坪, 北區圓形車道草坪, 西南側大草坪)
      DATA.lawns.forEach((lawn) => {
        let geo;
        let cx, cz;
        if (lawn.kind === "circle") {
          cx = lawn.cx;
          cz = lawn.cz;
          geo = new THREE.CircleGeometry(lawn.radius, 48);
          geo.rotateX(-Math.PI / 2);
          geo.translate(cx, 0, cz);
        } else if (lawn.kind === "ellipse") {
          cx = lawn.cx;
          cz = lawn.cz;
          geo = new THREE.CircleGeometry(1, 40);
          geo.scale(lawn.rx, lawn.rz, 1);
          geo.rotateX(-Math.PI / 2);
          geo.translate(cx, 0, cz);
        } else {
          cx = lawn.centroid[0];
          cz = lawn.centroid[1];
          const shape = new THREE.Shape();
          const pts = lawn.polygon;
          shape.moveTo(pts[0][0], -pts[0][1]);
          for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
          shape.closePath();
          geo = new THREE.ShapeGeometry(shape);
          geo.rotateX(-Math.PI / 2);
        }

        const mat = new THREE.MeshStandardMaterial({
          color: 0x22c55e,
          roughness: 0.9,
          transparent: true,
          opacity: this.satelliteEnabled ? 0.28 : 0.95,
        });
        const mesh = new THREE.Mesh(geo, mat);
        const baseY = this.getTerrainY(cx, cz) + 0.35;
        mesh.position.y = baseY;
        mesh.receiveShadow = true;
        mesh.userData = { kind: "lawn", data: lawn };

        this.groups.lawnsCourts.add(mesh);
        this.clickableMeshes.push(mesh);
        this.surfaceOverlays.push({ mesh, satOpacity: 0.28 });
        this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: 0.35 });

        const lbl = this.createLabelSprite(`🌿 ${lawn.name}`, "rgba(6,78,59,0.88)", "#34d399", 0.78);
        lbl.position.set(cx, baseY + 7.5, cz);
        this.groups.labels.add(lbl);
        this.demAnchoredObjects.push({ obj: lbl, x: cx, z: cz, yOffset: 7.85 });
      });

      // Circular Lawn South Entrance Fountain (迎賓圓環噴水池) at (-1, -55)
      const fx = -1.0, fz = -55.0;
      const fy = this.getTerrainY(fx, fz) + 0.4;
      const fGroup = new THREE.Group();
      fGroup.position.set(fx, fy, fz);

      const basin = new THREE.Mesh(
        new THREE.CylinderGeometry(4.8, 5.2, 0.7, 24),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 })
      );
      basin.position.y = 0.35;
      const water = new THREE.Mesh(
        new THREE.CylinderGeometry(4.3, 4.3, 0.75, 24),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.3 })
      );
      water.position.y = 0.38;
      fGroup.add(basin, water);

      const pCount = 72;
      const pPos = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        const a = (i / pCount) * Math.PI * 2;
        const r = (i % 4) * 0.75;
        pPos[i * 3] = Math.cos(a) * r;
        pPos[i * 3 + 1] = 0.9 + Math.random() * 4.2;
        pPos[i * 3 + 2] = Math.sin(a) * r;
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
      this.fountainParticles = new THREE.Points(
        pGeo,
        new THREE.PointsMaterial({ color: 0xe0f2fe, size: 0.6, transparent: true, opacity: 0.9 })
      );
      fGroup.add(this.fountainParticles);
      this.groups.lawnsCourts.add(fGroup);
      this.demAnchoredObjects.push({ obj: fGroup, x: fx, z: fz, yOffset: 0.4 });

      // 2. Sports Courts (網球場 & 籃球場)
      DATA.courts.forEach((ct) => {
        const shape = new THREE.Shape();
        const pts = ct.polygon;
        shape.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
        shape.closePath();

        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        const isTennis = ct.sport === "tennis";
        const mat = new THREE.MeshStandardMaterial({
          color: isTennis ? 0xc26142 : 0x0284c7,
          roughness: 0.85,
          transparent: true,
          opacity: this.satelliteEnabled ? 0.36 : 0.96,
        });
        const mesh = new THREE.Mesh(geo, mat);
        const cx = ct.centroid[0];
        const cz = ct.centroid[1];
        const baseY = this.getTerrainY(cx, cz) + 0.4;
        mesh.position.y = baseY;
        mesh.receiveShadow = true;
        mesh.userData = { kind: "court", data: ct };
        this.groups.lawnsCourts.add(mesh);
        this.clickableMeshes.push(mesh);
        this.surfaceOverlays.push({ mesh, satOpacity: 0.36 });
        this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: 0.4 });

        // 3D court details (Tennis net or Basketball hoops)
        const propGroup = new THREE.Group();
        propGroup.position.set(cx, baseY, cz);
        if (isTennis) {
          const net = new THREE.Mesh(
            new THREE.BoxGeometry(28, 1.3, 0.2),
            new THREE.MeshStandardMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.85 })
          );
          net.position.y = 0.7;
          propGroup.add(net);
        } else {
          [-15, 15].forEach((ox) => {
            const pole = new THREE.Mesh(
              new THREE.CylinderGeometry(0.18, 0.22, 3.6, 8),
              new THREE.MeshStandardMaterial({ color: 0xe2e8f0 })
            );
            pole.position.set(ox, 1.8, 0);
            const board = new THREE.Mesh(
              new THREE.BoxGeometry(0.2, 1.4, 2.2),
              new THREE.MeshStandardMaterial({ color: 0xffffff })
            );
            board.position.set(ox > 0 ? ox - 0.8 : ox + 0.8, 3.2, 0);
            propGroup.add(pole, board);
          });
        }
        this.groups.lawnsCourts.add(propGroup);
        this.demAnchoredObjects.push({ obj: propGroup, x: cx, z: cz, yOffset: 0.4 });

        const lbl = this.createLabelSprite(isTennis ? "🎾 網球場" : "🏀 籃球場", "rgba(15,23,42,0.88)", isTennis ? "#fb923c" : "#38bdf8", 0.76);
        lbl.position.set(cx, baseY + 7.0, cz);
        this.groups.labels.add(lbl);
        this.demAnchoredObjects.push({ obj: lbl, x: cx, z: cz, yOffset: 7.4 });
      });
    }

    buildHighlights() {
      DATA.highlights.forEach((hl) => {
        const y = this.getTerrainY(hl.x, hl.z) + 0.5;
        const g = new THREE.Group();
        g.position.set(hl.x, y, hl.z);

        const pinColor = hl.type === "highlight" ? 0xf43f5e : hl.type === "sports" ? 0x38bdf8 : 0xfbbf24;
        const pin = new THREE.Mesh(
          new THREE.OctahedronGeometry(2.0, 0),
          new THREE.MeshStandardMaterial({ color: pinColor, emissive: pinColor, emissiveIntensity: 0.35, roughness: 0.3 })
        );
        pin.position.y = 4.5;
        g.add(pin);

        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(6.5, 8, 8),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hit.position.y = 4.5;
        hit.userData = { kind: "highlight", data: hl };
        g.add(hit);
        this.clickableMeshes.push(hit);

        this.groups.highlights.add(g);
        this.demAnchoredObjects.push({ obj: g, x: hl.x, z: hl.z, yOffset: 0.5 });
      });
    }

    buildGatesAndPOIs() {
      // 1. Campus Entrance Archways
      const gates = [
        { name: "🏛️ 台糖總公司正門（生產路68號）", x: -1.0, z: -149.0, w: 15.0 },
        { name: "🌸 台糖研究所東北入口（蘭花展售室）", x: 332.0, z: -158.0, w: 12.0 },
      ];
      gates.forEach((gt) => {
        const y = this.getTerrainY(gt.x, gt.z) + 0.4;
        const g = new THREE.Group();
        g.position.set(gt.x, y, gt.z);

        const pillarMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5 });
        const beamMat = new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.4 });
        const pL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 6.2, 1.6), pillarMat);
        pL.position.set(-gt.w * 0.5, 3.1, 0);
        const pR = new THREE.Mesh(new THREE.BoxGeometry(1.6, 6.2, 1.6), pillarMat);
        pR.position.set(gt.w * 0.5, 3.1, 0);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(gt.w + 2.4, 1.5, 2.0), beamMat);
        beam.position.set(0, 6.4, 0);
        g.add(pL, pR, beam);

        const lamp = new THREE.PointLight(0xfde68a, 0, 36);
        lamp.position.set(0, 5.2, 0);
        g.add(lamp);
        this.nightLights.push(lamp);

        this.groups.poi.add(g);
        this.demAnchoredObjects.push({ obj: g, x: gt.x, z: gt.z, yOffset: 0.4 });

        const sp = this.createLabelSprite(gt.name, "rgba(6,78,59,0.92)", "#34d399", 0.84);
        sp.position.set(gt.x, y + 11.5, gt.z);
        this.groups.labels.add(sp);
        this.demAnchoredObjects.push({ obj: sp, x: gt.x, z: gt.z, yOffset: 11.9 });
      });

      // 2. Parking Lots
      DATA.parkings.forEach((pk) => {
        if (!pk.polygon || pk.polygon.length < 3) return;
        const shape = new THREE.Shape();
        shape.moveTo(pk.polygon[0][0], -pk.polygon[0][1]);
        for (let i = 1; i < pk.polygon.length; i++) shape.lineTo(pk.polygon[i][0], -pk.polygon[i][1]);
        shape.closePath();

        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshStandardMaterial({
          color: 0x334155,
          roughness: 0.88,
          transparent: true,
          opacity: this.satelliteEnabled ? 0.25 : 0.92,
        });
        const mesh = new THREE.Mesh(geo, mat);
        const cx = pk.centroid[0];
        const cz = pk.centroid[1];
        const y = this.getTerrainY(cx, cz) + 0.36;
        mesh.position.y = y;
        this.groups.poi.add(mesh);
        this.surfaceOverlays.push({ mesh, satOpacity: 0.25 });
        this.demAnchoredObjects.push({ obj: mesh, x: cx, z: cz, yOffset: 0.36 });

        if (pk.name) {
          const sp = this.createLabelSprite(`🅿️ ${pk.name}`, "rgba(30,58,138,0.88)", "#60a5fa", 0.72);
          sp.position.set(cx, y + 7.5, cz);
          this.groups.poi.add(sp);
          this.demAnchoredObjects.push({ obj: sp, x: cx, z: cz, yOffset: 7.86 });
        }
      });

      // 3. Real OSM YouBike 2.0, Tainan Bus Stops & Taisugar Ice Cream Store POI
      DATA.pois.forEach((poi) => {
        const tags = poi.tags || {};
        const isBike = tags.amenity === "bicycle_rental";
        const isBus = tags.highway === "bus_stop";
        const isIce = tags.amenity === "ice_cream";
        if (!isBike && !isBus && !isIce) return;

        const y = this.getTerrainY(poi.x, poi.z) + 0.4;
        const col = isIce ? 0xf43f5e : isBike ? 0xfacc15 : 0x38bdf8;
        const marker = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 1.5, 4.0, 12),
          new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.25, roughness: 0.35 })
        );
        marker.position.set(poi.x, y + 2.0, poi.z);
        this.groups.poi.add(marker);
        this.demAnchoredObjects.push({ obj: marker, x: poi.x, z: poi.z, yOffset: 2.4 });

        const icon = isIce ? "🍨" : isBike ? "🚲 YouBike" : "🚌 公車站";
        const sp = this.createLabelSprite(`${icon} ${poi.name}`, "rgba(15,23,42,0.84)", isIce ? "#fb7185" : isBike ? "#facc15" : "#38bdf8", 0.62);
        sp.position.set(poi.x, y + 7.5, poi.z);
        this.groups.poi.add(sp);
        this.demAnchoredObjects.push({ obj: sp, x: poi.x, z: poi.z, yOffset: 7.9 });
      });
    }

    buildShengchanTraffic() {
      // Animated vehicles along 生產路 (Shengchan Rd. from X=-450 to X=+470)
      const startW = new THREE.Vector2(-450, -149);
      const endE = new THREE.Vector2(470, -167);
      const carColors = [0xf8fafc, 0x059669, 0x3b82f6, 0xfbbf24, 0xef4444, 0xe2e8f0];

      for (let i = 0; i < 14; i++) {
        const eastbound = i % 2 === 0;
        const laneOffsetZ = eastbound ? 3.2 : -3.2;
        const car = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(2.1, 1.25, 4.4),
          new THREE.MeshStandardMaterial({ color: carColors[i % carColors.length], roughness: 0.4, metalness: 0.3 })
        );
        body.position.y = 0.75;
        car.add(body);

        const headL = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 0.2), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
        headL.position.set(0, 0.65, 2.25);
        const tailL = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 0.2), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
        tailL.position.set(0, 0.65, -2.25);
        car.add(headL, tailL);

        this.groups.traffic.add(car);
        this.animatedCars.push({
          mesh: car,
          t: Math.random(),
          speed: 0.045 + Math.random() * 0.025,
          eastbound,
          laneOffsetZ,
          startW,
          endE,
        });
      }
    }

    updateAnimations(dt, elapsed) {
      if (this.groups.traffic.visible) {
        const dir = new THREE.Vector2(this.animatedCars[0].endE.x - this.animatedCars[0].startW.x, this.animatedCars[0].endE.y - this.animatedCars[0].startW.y);
        const angle = Math.atan2(dir.x, dir.y);
        this.animatedCars.forEach((c) => {
          c.t += (c.eastbound ? 1 : -1) * c.speed * dt;
          if (c.t > 1) c.t = 0;
          if (c.t < 0) c.t = 1;
          const x = c.startW.x + (c.endE.x - c.startW.x) * c.t;
          const z = c.startW.y + (c.endE.y - c.startW.y) * c.t + c.laneOffsetZ;
          const y = this.getTerrainY(x, z) + 0.52;
          c.mesh.position.set(x, y, z);
          c.mesh.rotation.y = c.eastbound ? angle : angle + Math.PI;
        });
      }

      if (this.fountainParticles) {
        const pos = this.fountainParticles.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          let py = pos.getY(i) + dt * 4.0;
          if (py > 5.2) py = 0.9;
          pos.setY(i, py);
        }
        pos.needsUpdate = true;
      }

      this.pulseRings.forEach((ring, idx) => {
        const s = 1 + Math.sin(elapsed * 2.8 + idx) * 0.08;
        ring.scale.set(s, s, 1);
      });
    }

    setNightTextures(isNight) {
      this.isNightMode = isNight;
      this.windowMaterials.forEach((m) => {
        m.map = isNight ? m.userData.nightTex : m.userData.dayTex;
        m.emissive.setHex(isNight ? 0x332211 : 0x000000);
      });
      this.nightLights.forEach((l) => {
        l.intensity = isNight ? 1.8 : 0;
      });
    }
  }

  window.TaisugarSceneBuilder = TaisugarSceneBuilder;
})();
