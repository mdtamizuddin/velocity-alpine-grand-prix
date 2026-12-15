import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CURB_WIDTH,
  FENCE_LAT,
  GRID_COLUMN,
  GRID_FIRST_S_BACK,
  GRID_ROW_GAP,
  ROAD_HALF,
  ROAD_TOP,
  SHOULDER_END,
  TOTAL_RACERS,
} from './config.js';
import { createCheckpointArch, createCrowd, createGantry, createGrandstand, createHouse, createChapel, createTent, createBus, Parts, box, cyl, sphere, beam, cone } from './props.js';
import { LAKE_CENTER, LAKE_RADII, LAKE_WATER_Y } from './track.js';
import {
  createAdAtlasTexture,
  createArchBannerTexture,
  createAsphaltTexture,
  createCheckerTexture,
  createCloudTexture,
  createFeatherFlagTexture,
  createGantrySignTexture,
  createGlowTexture,
  createGravelTexture,
  createGrassTexture,
  createGridTexture,
  createPuffTexture,
  createSignTexture,
  createTentTexture,
  createWaterNormalMap,
  createWoodTexture,
} from './textures.js';
import {
  TAU,
  clamp,
  fbm,
  lerp,
  mulberry32,
  smoothstep,
} from './utils.js';

const DEG = Math.PI / 180;
const mod = (i, n) => ((i % n) + n) % n;

// ---------------------------------------------------------------------------
// Geometry helpers for ribbons and instancing.
// ---------------------------------------------------------------------------
function ribbonGeometry(track, opts) {
  const {
    s0 = 0,
    s1 = track.length,
    cols,
    yOff = 0,
    vDiv = 8,
    vAlong = null,
    rows = null,
    closed = false,
  } = opts;
  const rowCount = rows ?? (closed ? track.count + 1 : Math.max(2, Math.ceil((s1 - s0) / 2.0) + 1));
  const colCount = cols.length;
  const positions = new Float32Array(rowCount * colCount * 3);
  const uvs = new Float32Array(rowCount * colCount * 2);
  const indices = [];
  for (let r = 0; r < rowCount; r++) {
    const s = s0 + ((s1 - s0) * r) / (rowCount - 1);
    const f = track.frameAt(closed && r === rowCount - 1 ? track.length : s);
    for (let c = 0; c < colCount; c++) {
      const col = cols[c];
      const idx = (r * colCount + c) * 3;
      positions[idx] = f.x + f.rx * col.lat;
      positions[idx + 1] = f.y + yOff + (col.yOff || 0);
      positions[idx + 2] = f.z + f.rz * col.lat;
      const uidx = (r * colCount + c) * 2;
      uvs[uidx] = col.u;
      uvs[uidx + 1] = vAlong != null ? (s - s0) / vAlong : (s - s0) / vDiv;
    }
  }
  for (let r = 0; r < rowCount - 1; r++) {
    for (let c = 0; c < colCount - 1; c++) {
      const a = r * colCount + c;
      const b = a + 1;
      const d = (r + 1) * colCount + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function instancedFromMatrices(geometry, material, matrices, colors = null, opts = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
  mesh.instanceMatrix.needsUpdate = true;
  if (colors) {
    for (let i = 0; i < colors.length; i++) mesh.setColorAt(i, colors[i]);
    mesh.instanceColor.needsUpdate = true;
  }
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.frustumCulled = opts.frustumCulled ?? false;
  mesh.name = opts.name || 'instances';
  return mesh;
}

function composeMatrix(x, y, z, rx, ry, rz, sx, sy, sz) {
  const pos = new THREE.Vector3(x, y, z);
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  const scale = new THREE.Vector3(sx, sy, sz);
  return new THREE.Matrix4().compose(pos, quat, scale);
}

// ---------------------------------------------------------------------------
export class World {
  constructor({ scene, renderer, track, quality = 'high' }) {
    this.scene = scene;
    this.renderer = renderer;
    this.track = track;
    this.quality = quality;
    this.time = 0;
    this.occupied = [];
    this.flags = [];
    this.clouds = [];
    this.birds = [];
    this.cameraSpots = [];
    this.crowdSpots = [];
    this.extraCrowdSpots = [];
    this.houseGroups = [];
    this.anisotropy = Math.min(quality === 'low' ? 2 : quality === 'medium' ? 4 : 8, renderer.capabilities.getMaxAnisotropy?.() || 4);
    this.rng = mulberry32(20261215);

    const L = track.length;
    this.adSections = [
      { side: 1, s0: 1.0, s1: 1.0 + 61.6 },
      { side: -1, s0: 0.63 * L, s1: 0.63 * L + 52.8 },
      { side: 1, s0: 0.865 * L, s1: 0.865 * L + 44.0 },
    ];

    this._buildMaterials();
    this._buildSkyAndLights();
    this._buildTerrain();
    this._buildRoad();
    this._buildLakeDetails();
    this._buildMountains();
    this._buildStructures();
    this._buildTrackside();
    this._buildVegetation();
    this._buildCrowd();
    this._buildSkyDecor();
    this._buildEnvironmentMap();
    this._finalizeShadow();
  }

  // -------------------------------------------------------------------------
  _buildMaterials() {
    const M = {};
    const std = (o) => new THREE.MeshStandardMaterial(o);
    const woodTex = createWoodTexture();
    woodTex.anisotropy = this.anisotropy;

    M.metalDark = std({ color: 0x1b2229, roughness: 0.42, metalness: 0.66 });
    M.metalMid = std({ color: 0x3c4650, roughness: 0.4, metalness: 0.68 });
    M.metalLight = std({ color: 0xaeb7bf, roughness: 0.34, metalness: 0.74 });
    M.truss = std({ color: 0x343c44, roughness: 0.45, metalness: 0.62 });
    M.accent = std({ color: 0xd4ff3f, roughness: 0.38, metalness: 0.12, emissive: 0x1e2b00, emissiveIntensity: 0.35 });
    M.accentOrange = std({ color: 0xff5b2e, roughness: 0.42, metalness: 0.1, emissive: 0x2a0b00, emissiveIntensity: 0.3 });
    M.accentCyan = std({ color: 0x2bd4e6, roughness: 0.42, metalness: 0.1, emissive: 0x00262b, emissiveIntensity: 0.35 });
    M.archStripe = std({ color: 0xfff3df, roughness: 0.5 });
    M.concrete = std({ color: 0xa9a69c, roughness: 0.94 });
    M.concreteDark = std({ color: 0x6d6d69, roughness: 0.95 });
    M.stone = std({ color: 0x8d8b83, roughness: 0.95 });
    M.chapelStone = std({ color: 0xbcb7a9, roughness: 0.95 });
    M.standConcrete = std({ color: 0xb9b6ac, roughness: 0.95 });
    M.standConcreteB = std({ color: 0xadaba1, roughness: 0.95 });
    M.seat = std({ color: 0x1f6398, roughness: 0.62, metalness: 0.1 });
    M.seatBack = std({ color: 0x16466d, roughness: 0.65 });
    M.roofLight = std({ color: 0xd8d4ca, roughness: 0.72, metalness: 0.06, side: THREE.DoubleSide });
    M.roof = std({ color: 0x3a2f2c, roughness: 0.86 });
    M.roofDark = std({ color: 0x252122, roughness: 0.85 });
    M.roofWarm = std({ color: 0x4f3328, roughness: 0.86 });
    M.wood = std({ map: woodTex, color: 0xd8bfa4, roughness: 0.86 });
    M.woodDark = std({ map: woodTex, color: 0x927b66, roughness: 0.9 });
    M.woodLight = std({ map: woodTex, color: 0xf1e2ce, roughness: 0.8 });
    M.glass = new THREE.MeshPhysicalMaterial({
      color: 0x142a3c,
      roughness: 0.07,
      metalness: 0.4,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.6,
    });
    M.windowFrame = std({ color: 0xf1ede3, roughness: 0.62 });
    M.shutter = std({ color: 0x2f6b52, roughness: 0.78 });
    M.shutterWarm = std({ color: 0x8a4a35, roughness: 0.8 });
    M.door = std({ color: 0x5b3f2d, roughness: 0.82 });
    M.darkVoid = std({ color: 0x0b0e11, roughness: 0.95 });
    M.stainedGlass = std({ color: 0xdca23e, roughness: 0.35, emissive: 0xa66012, emissiveIntensity: 0.65 });
    M.gold = std({ color: 0xd9b65a, roughness: 0.28, metalness: 0.85 });
    M.flowerRed = std({ color: 0xd6384a, roughness: 0.8 });
    M.flowerPink = std({ color: 0xf08aa7, roughness: 0.8 });
    M.flowerYellow = std({ color: 0xf2cc45, roughness: 0.8 });
    M.flowerWhite = std({ color: 0xf5f1e6, roughness: 0.8 });
    M.emissiveWarm = std({ color: 0xffe6bf, roughness: 0.5, emissive: 0xffb057, emissiveIntensity: 2.4 });
    M.emissiveLime = std({ color: 0xd4ff3f, roughness: 0.45, emissive: 0xc7ff2a, emissiveIntensity: 2.6 });
    M.straw = std({ color: 0xc8a14a, roughness: 1.0 });
    M.hayTie = std({ color: 0x7e5a2b, roughness: 0.9 });
    M.tire = std({ color: 0x0c0c0d, roughness: 0.95 });
    M.cloth = std({ color: 0xf1ede3, roughness: 0.9 });
    M.bottleBlue = std({ color: 0x2f80d6, roughness: 0.4 });
    M.bottleLime = std({ color: 0xc8ee46, roughness: 0.4 });
    M.busWhite = std({ color: 0xe8e5dc, roughness: 0.42, metalness: 0.12 });
    M.wallCream = std({ color: 0xe8dfc9, roughness: 0.92 });
    this._wallMatCache = new Map();
    this.M = M;
  }

  wallMaterial(hex) {
    if (!this._wallMatCache.has(hex)) {
      this._wallMatCache.set(hex, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.92 }));
    }
    return this._wallMatCache.get(hex);
  }

  // -------------------------------------------------------------------------
  _buildSkyAndLights() {
    const renderer = this.renderer;
    const scene = this.scene;

    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, (90 - 19) * DEG, -52 * DEG).normalize();
    this.fogColor = new THREE.Color(0xd3c9b8);
    scene.fog = new THREE.Fog(this.fogColor, 260, 1900);

    // A hand-tuned sky dome: cobalt zenith, warm golden-hour horizon and a
    // soft sun halo. The shader includes the standard tone-mapping and
    // colour-space chunks so it renders identically in both pipelines.
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        zenithColor: { value: new THREE.Color(0x1452a8) },
        midColor: { value: new THREE.Color(0x4389d8) },
        horizonColor: { value: new THREE.Color(0xf8e0bb) },
        warmHorizon: { value: new THREE.Color(0xffab63) },
        groundHaze: { value: new THREE.Color(0xd0c2af) },
        sunColor: { value: new THREE.Color(0xfff1d6) },
        sunDir: { value: this.sunDir.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 zenithColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 warmHorizon;
        uniform vec3 groundHaze;
        uniform vec3 sunColor;
        uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 dir = normalize(vDir);
          float h = dir.y;
          vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.20, h));
          col = mix(col, zenithColor, smoothstep(0.15, 0.8, h));
          vec2 sunAz = normalize(sunDir.xz);
          vec2 dirAz = normalize(dir.xz + vec2(1.0e-5));
          float az = max(dot(dirAz, sunAz), 0.0);
          float glow = pow(az, 3.0) * (1.0 - smoothstep(0.0, 0.42, max(h, 0.0)));
          col = mix(col, warmHorizon, glow * 0.58);
          float sd = max(dot(dir, normalize(sunDir)), 0.0);
          col += sunColor * (pow(sd, 2200.0) * 18.0 + pow(sd, 120.0) * 0.85 + pow(sd, 10.0) * 0.2);
          col = mix(groundHaze, col, smoothstep(-0.08, 0.02, h));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -1000;
    sky.name = 'sky';
    this.sky = sky;
    scene.add(sky);

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;

    const hemi = new THREE.HemisphereLight(0x9fc6ff, 0x6b5a3c, 0.52);
    scene.add(hemi);
    this.hemi = hemi;

    const sun = new THREE.DirectionalLight(0xffd4a0, 4.3);
    sun.castShadow = true;
    const mapSize = this.quality === 'low' ? 1024 : this.quality === 'medium' ? 1536 : 2048;
    sun.shadow.mapSize.set(mapSize, mapSize);
    sun.shadow.camera.left = -58;
    sun.shadow.camera.right = 58;
    sun.shadow.camera.top = 58;
    sun.shadow.camera.bottom = -58;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 320;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 2.2;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;

    // Cool sky fill from roughly the opposite direction, no shadows.
    const fill = new THREE.DirectionalLight(0x9db8ff, 0.24);
    fill.position.set(-this.sunDir.x * 100, 70, -this.sunDir.z * 100);
    scene.add(fill);

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  _finalizeShadow() {
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  setShadowQuality(size) {
    this.sun.shadow.mapSize.set(size, size);
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.shadow.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  terrainHeight(x, z, q = null) {
    const query = q || this.track.terrainQuery(x, z, 5);
    const dist = query.dist;
    const centerY = query.centerY;
    const corridor = ROAD_HALF + 3.2;
    let h;
    if (dist <= corridor) {
      h = centerY - 0.2;
    } else {
      const t = smoothstep(corridor, 92, dist);
      let base =
        1.2 +
        7.2 * fbm(x * 0.006 + 11, z * 0.006 - 4, 4) +
        2.4 * fbm(x * 0.021 + 2, z * 0.021, 3);
      base += smoothstep(120, 430, dist) * 18;
      base += smoothstep(220, 540, dist) * (15 + 22 * fbm(x * 0.0042 + 3, z * 0.0042 - 9, 4));
      h = lerp(centerY - 0.2, base, t);
      h += smoothstep(corridor + 2, corridor + 24, dist) * (fbm(x * 0.07 + 7, z * 0.07 + 3, 2) * 0.55);
    }
    // Lake basin.
    const lr = Math.hypot((x - LAKE_CENTER.x) / LAKE_RADII.x, (z - LAKE_CENTER.z) / LAKE_RADII.z);
    if (lr < 1.34) {
      const w = 1 - smoothstep(0.8, 1.34, lr);
      h = lerp(h, LAKE_WATER_Y - 2.0, w);
    }
    return h;
  }

  terrainHeightAt(x, z) {
    return this.terrainHeight(x, z);
  }

  lakeNorm(x, z) {
    return Math.hypot((x - LAKE_CENTER.x) / LAKE_RADII.x, (z - LAKE_CENTER.z) / LAKE_RADII.z);
  }

  _buildTerrain() {
    const seg = this.quality === 'low' ? 120 : this.quality === 'medium' ? 150 : 182;
    const size = 960;
    const cx = 44;
    const cz = 0;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(cx, 0, cz);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    const cA = new THREE.Color(0x7fa546);
    const cB = new THREE.Color(0x4b702f);
    const cC = new THREE.Color(0x9fa956);
    const cRock = new THREE.Color(0x827b6f);
    const cSand = new THREE.Color(0xb6a37c);
    const cBed = new THREE.Color(0x2f433d);
    const cAlpine = new THREE.Color(0x667445);
    const col = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const q = this.track.terrainQuery(x, z, 4);
      const h = this.terrainHeight(x, z, q);
      pos.setY(i, h);

      const n1 = fbm(x * 0.008 + 3, z * 0.008 - 2, 3) * 0.5 + 0.5;
      const n2 = fbm(x * 0.034, z * 0.034, 2) * 0.5 + 0.5;
      col.copy(cB).lerp(cA, clamp(n1 * 1.15, 0, 1));
      col.lerp(cC, clamp((n2 - 0.52) * 1.3, 0, 1) * 0.5);
      col.lerp(cAlpine, smoothstep(18, 50, h) * 0.55);
      if (h > 45) col.lerp(cRock, smoothstep(45, 95, h) * 0.6);
      const lr = Math.hypot((x - LAKE_CENTER.x) / LAKE_RADII.x, (z - LAKE_CENTER.z) / LAKE_RADII.z);
      if (lr < 1.45) col.lerp(cSand, (1 - smoothstep(1.0, 1.42, lr)) * 0.88);
      if (h < LAKE_WATER_Y - 0.15) col.lerp(cBed, 0.92);
      // Subtle large-scale brightness mottling.
      const shade = 0.9 + 0.2 * (fbm(x * 0.018 + 20, z * 0.018 + 9, 2) * 0.5 + 0.5);
      colors[i * 3] = col.r * shade;
      colors[i * 3 + 1] = col.g * shade;
      colors[i * 3 + 2] = col.b * shade;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const grassTex = createGrassTexture(this.anisotropy);
    grassTex.repeat.set(112, 112);
    this.terrainTexture = grassTex;
    const mat = new THREE.MeshStandardMaterial({
      map: grassTex,
      vertexColors: true,
      roughness: 0.97,
      metalness: 0.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'terrain';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    this.scene.add(mesh);
    this.terrain = mesh;
  }

  // -------------------------------------------------------------------------
  _buildRoad() {
    const track = this.track;
    const L = track.length;
    const scene = this.scene;
    const aniso = this.anisotropy;

    // Asphalt.
    const asphalt = createAsphaltTexture(aniso);
    this.asphaltTexture = asphalt;
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphalt,
      roughness: 0.9,
      metalness: 0.0,
      envMapIntensity: 0.28,
    });
    const roadGeo = ribbonGeometry(track, {
      cols: [
        { lat: -ROAD_HALF, u: 0 },
        { lat: ROAD_HALF, u: 1 },
      ],
      yOff: ROAD_TOP,
      vDiv: 9.5,
      closed: true,
      rows: track.count + 1,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.name = 'road';
    road.receiveShadow = true;
    scene.add(road);
    this.road = road;

    // Gravel shoulders.
    const gravel = createGravelTexture(aniso);
    gravel.repeat.set(1, 1);
    const shoulderMat = new THREE.MeshStandardMaterial({ map: gravel, roughness: 0.98 });
    const shoulderL = ribbonGeometry(track, {
      cols: [
        { lat: -SHOULDER_END, u: 0 },
        { lat: -ROAD_HALF + 0.02, u: 1 },
      ],
      yOff: ROAD_TOP - 0.035,
      vDiv: 2.6,
      closed: true,
      rows: track.count + 1,
    });
    const shoulderR = ribbonGeometry(track, {
      cols: [
        { lat: ROAD_HALF - 0.02, u: 0 },
        { lat: SHOULDER_END, u: 1 },
      ],
      yOff: ROAD_TOP - 0.035,
      vDiv: 2.6,
      closed: true,
      rows: track.count + 1,
    });
    const shoulders = new THREE.Mesh(mergeGeometries([shoulderL, shoulderR], false), shoulderMat);
    shoulders.name = 'shoulders';
    shoulders.receiveShadow = true;
    scene.add(shoulders);

    // Painted lines.
    const paintMat = new THREE.MeshStandardMaterial({
      color: 0xf1ede1,
      roughness: 0.64,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const centerPaintMat = new THREE.MeshStandardMaterial({
      color: 0xe7e0c8,
      roughness: 0.68,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.paintMat = paintMat;
    const lineY = ROAD_TOP + 0.012;

    for (const lat of [-1, 1]) {
      const edge = ribbonGeometry(track, {
        cols: [
          { lat: lat * (ROAD_HALF - 0.42), u: 0 },
          { lat: lat * (ROAD_HALF - 0.27), u: 1 },
        ],
        yOff: lineY,
        closed: true,
        rows: track.count + 1,
      });
      const m = new THREE.Mesh(edge, paintMat);
      m.receiveShadow = true;
      scene.add(m);
    }

    // Dashed centre line.
    const dashGeos = [];
    for (let s = 3; s < L - 4; s += 8.6) {
      dashGeos.push(
        ribbonGeometry(track, {
          s0: s,
          s1: s + 3.2,
          cols: [
            { lat: -0.075, u: 0 },
            { lat: 0.075, u: 1 },
          ],
          yOff: lineY,
          rows: 3,
        })
      );
    }
    const dashes = new THREE.Mesh(mergeGeometries(dashGeos, false), centerPaintMat);
    dashes.receiveShadow = true;
    scene.add(dashes);

    // Checkered start / finish strip.
    const checker = createCheckerTexture(16, 2);
    const checkerMat = new THREE.MeshStandardMaterial({
      map: checker,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const startStrip = new THREE.Mesh(
      ribbonGeometry(track, {
        s0: -1.25,
        s1: 1.25,
        cols: [
          { lat: -ROAD_HALF + 0.2, u: 0 },
          { lat: ROAD_HALF - 0.2, u: 1 },
        ],
        yOff: ROAD_TOP + 0.014,
        vAlong: 2.5,
        rows: 11,
      }),
      checkerMat
    );
    startStrip.receiveShadow = true;
    scene.add(startStrip);

    // Grid boxes.
    const gridTex = createGridTexture();
    const gridMat = new THREE.MeshStandardMaterial({
      map: gridTex,
      transparent: true,
      roughness: 0.6,
      alphaTest: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const gridGeoBase = new THREE.PlaneGeometry(2.15, 2.15, 1, 1);
    gridGeoBase.rotateX(-Math.PI / 2);
    for (let i = 0; i < TOTAL_RACERS; i++) {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const s = L - GRID_FIRST_S_BACK - row * GRID_ROW_GAP - 0.15;
      const lateral = col === 0 ? -GRID_COLUMN : GRID_COLUMN;
      const f = track.frameAt(s);
      const p = track.posAt(s, lateral);
      const m = new THREE.Mesh(gridGeoBase, gridMat);
      m.position.set(p.x, p.y + ROAD_TOP + 0.016, p.z);
      m.rotation.order = 'YXZ';
      m.rotation.y = f.heading;
      m.rotation.x = -Math.atan(f.slope);
      m.renderOrder = 2;
      m.receiveShadow = true;
      scene.add(m);
    }

    // Kerbs on the corners.
    const curbStep = 2.75;
    const curbMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 });
    const curbGeo = new THREE.BoxGeometry(CURB_WIDTH, 0.085, curbStep - 0.04);
    const matrices = [];
    const colors = [];
    const red = new THREE.Color(0xd6383d);
    const white = new THREE.Color(0xf3f0e8);
    let curbIndex = 0;
    for (let s = 0; s < L - curbStep; s += curbStep) {
      const c = track.curvatureAt(s + curbStep / 2);
      if (Math.abs(c) < 0.0105) {
        curbIndex++;
        continue;
      }
      const f = track.frameAt(s + curbStep / 2);
      for (const side of [-1, 1]) {
        const lateral = side * (ROAD_HALF + CURB_WIDTH / 2 + 0.02);
        const p = track.posAt(s + curbStep / 2, lateral);
        matrices.push(
          composeMatrix(p.x, p.y + ROAD_TOP + 0.036, p.z, -Math.atan(f.slope), f.heading, 0, 1, 1, 1)
        );
        colors.push((curbIndex + (side > 0 ? 1 : 0)) % 2 === 0 ? red : white);
      }
      curbIndex++;
    }
    if (matrices.length) {
      const curbs = instancedFromMatrices(curbGeo, curbMat, matrices, colors, {
        castShadow: false,
        receiveShadow: true,
        name: 'kerbs',
      });
      scene.add(curbs);
    }
  }

  // -------------------------------------------------------------------------
  _buildLakeDetails() {
    const normalMap = createWaterNormalMap();
    normalMap.repeat.set(5, 5);
    this.waterNormal = normalMap;
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a5363,
      roughness: 0.08,
      metalness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.9,
      normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      envMapIntensity: 1.65,
    });
    const waterGeo = new THREE.CircleGeometry(1, 64);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(LAKE_CENTER.x, LAKE_WATER_Y, LAKE_CENTER.z);
    water.scale.set(LAKE_RADII.x * 1.1, 1, LAKE_RADII.z * 1.1);
    water.name = 'lake';
    water.receiveShadow = true;
    this.scene.add(water);
    this.water = water;

    // Wooden jetty.
    const parts = new Parts();
    const jx0 = LAKE_CENTER.x - LAKE_RADII.x * 1.12;
    const jx1 = LAKE_CENTER.x - LAKE_RADII.x * 0.58;
    const jz = LAKE_CENTER.z - 4;
    const jy = LAKE_WATER_Y + 0.22;
    const jLen = jx1 - jx0;
    const jcx = (jx0 + jx1) / 2;
    parts.add(box(jLen, 0.12, 2.3, jcx, jy, jz), this.M.wood);
    for (let x = jx0 + 0.35; x < jx1; x += 0.66) {
      parts.add(box(0.08, 0.03, 2.34, x, jy + 0.075, jz), this.M.woodDark);
    }
    for (const x of [jx0 + 1.2, jx0 + jLen * 0.45, jx1 - 0.5]) {
      for (const zz of [-1.08, 1.08]) {
        parts.add(cyl(0.12, 0.14, 2.6, x, jy - 1.05, jz + zz, 0, 0, 0, 8), this.M.woodDark);
      }
    }
    // A little rowing boat beside the jetty.
    const bx = jx1 - 2.2;
    const bz = jz - 4.2;
    parts.add(sphere(0.62, bx, jy - 0.16, bz, 2.3, 0.55, 0.86, 14, 8), this.M.accentOrange);
    parts.add(sphere(0.46, bx, jy + 0.02, bz, 2.05, 0.36, 0.74, 14, 8), this.M.woodDark);
    parts.add(box(1.1, 0.06, 0.86, bx, jy + 0.08, bz), this.M.woodLight);
    parts.add(beam([bx - 1.4, jy + 0.08, bz + 0.5], [bx + 1.25, jy + 0.2, bz + 0.72], 0.035, 6), this.M.woodLight);
    parts.add(beam([bx - 1.4, jy + 0.08, bz - 0.5], [bx + 1.25, jy + 0.2, bz - 0.72], 0.035, 6), this.M.woodLight);
    const jetty = parts.build({ name: 'jetty', castShadow: true, receiveShadow: true });
    this.scene.add(jetty);
    this.jetty = jetty;
  }

  // -------------------------------------------------------------------------
  _buildMountains() {
    const rng = mulberry32(9917);
    const cx = this.track.center.x;
    const cz = this.track.center.z;
    const mountainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0 });
    const lowGreen = new THREE.Color(0x4f6a43);
    const midRock = new THREE.Color(0x787169);
    const highRock = new THREE.Color(0x978f84);
    const snow = new THREE.Color(0xf5efe3);
    const tmpColor = new THREE.Color();

    const makeMountain = (angleDeg, radius, height, baseRadius, snowLine, seed, baseY = -22) => {
      const a = angleDeg * DEG;
      const px = cx + Math.cos(a) * radius;
      const pz = cz + Math.sin(a) * radius;
      const geo = new THREE.ConeGeometry(baseRadius, height, 18, 9, false);
      geo.translate(0, height / 2, 0);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const rel = y / height;
        const ang = Math.atan2(z, x);
        const ridge =
          1 +
          0.16 * Math.sin(ang * 3 + seed) +
          0.1 * Math.sin(ang * 5 + seed * 2.1) +
          0.055 * Math.sin(ang * 8 + seed * 0.7);
        const pinch = 1 - rel * 0.1;
        pos.setX(i, x * ridge * pinch);
        pos.setZ(i, z * ridge * pinch);
        pos.setY(i, y + Math.sin(ang * 4 + seed * 1.7) * height * 0.035 * rel);
        const relJit = rel + 0.07 * Math.sin(ang * 7 + seed * 2.3) + 0.03 * Math.sin(ang * 13 + seed);
        tmpColor.copy(lowGreen).lerp(midRock, smoothstep(0.12, 0.46, relJit));
        if (relJit > 0.82) tmpColor.lerp(highRock, smoothstep(0.82, 0.95, relJit) * 0.5);
        if (relJit > snowLine) tmpColor.lerp(snow, smoothstep(snowLine, snowLine + 0.1, relJit));
        colors[i * 3] = tmpColor.r;
        colors[i * 3 + 1] = tmpColor.g;
        colors[i * 3 + 2] = tmpColor.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mountainMat);
      mesh.position.set(px, baseY, pz);
      mesh.rotation.y = rng() * TAU;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = 'mountain';
      this.scene.add(mesh);
      return mesh;
    };

    // Rolling foothills (closer, green).
    for (let i = 0; i < 10; i++) {
      const angle = i * 36 + rng() * 16;
      makeMountain(angle, 425 + rng() * 60, 38 + rng() * 42, 110 + rng() * 55, 0.98, 30 + i, -8);
    }
    // The main alpine ridge.
    const peaks = [
      [8, 760, 255, 160, 0.6],
      [33, 700, 225, 150, 0.63],
      [58, 790, 280, 180, 0.58],
      [84, 720, 230, 155, 0.64],
      [108, 830, 270, 170, 0.6],
      [132, 740, 235, 160, 0.62],
      [157, 800, 290, 190, 0.57],
      [183, 730, 240, 155, 0.63],
      [209, 820, 300, 185, 0.56],
      [235, 750, 240, 165, 0.62],
      [260, 810, 275, 175, 0.59],
      [286, 730, 225, 150, 0.64],
      [311, 840, 290, 185, 0.57],
      [336, 760, 245, 160, 0.62],
    ];
    peaks.forEach(([angle, radius, height, baseR, snowLine], i) => {
      makeMountain(angle + (rng() - 0.5) * 8, radius + rng() * 40, height, baseR, snowLine, 11 + i * 3);
    });
  }

  // -------------------------------------------------------------------------
  frameWithLateral(s, lateral) {
    const f = this.track.frameAt(s);
    return {
      f,
      x: f.x + f.rx * lateral,
      z: f.z + f.rz * lateral,
    };
  }

  faceTrackYaw(f, lateral) {
    return f.heading - Math.sign(lateral || 1) * Math.PI * 0.5;
  }

  occupancyFree(x, z, radius) {
    for (const o of this.occupied) {
      const rr = o.r + radius;
      const dx = x - o.x;
      const dz = z - o.z;
      if (dx * dx + dz * dz < rr * rr) return false;
    }
    return true;
  }

  groundHeightForFootprint(x, z, yaw, halfW, halfD) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let minH = Infinity;
    for (const lx of [-halfW, 0, halfW]) {
      for (const lz of [-halfD, 0, halfD]) {
        const wx = x + lx * c + lz * s;
        const wz = z - lx * s + lz * c;
        minH = Math.min(minH, this.terrainHeightAt(wx, wz));
      }
    }
    return minH;
  }

  _buildStructures() {
    const track = this.track;
    const scene = this.scene;
    const M = this.M;
    const L = track.length;

    // --- Start / finish gantry -------------------------------------------
    const gantryTex = createGantrySignTexture();
    gantryTex.anisotropy = this.anisotropy;
    const gantrySignMat = new THREE.MeshStandardMaterial({ map: gantryTex, roughness: 0.5, metalness: 0.05 });
    this.gantrySignMaterial = gantrySignMat;
    const f0 = track.frameAt(0);
    const gantry = createGantry(M, gantrySignMat);
    gantry.position.set(f0.x, f0.y + ROAD_TOP + 0.02, f0.z);
    gantry.rotation.y = f0.heading;
    scene.add(gantry);
    this.gantry = gantry;

    // --- Checkpoint arches ------------------------------------------------
    const archDefs = [
      { frac: 0.25, text: 'APEX', sub: 'SECTOR 1  ·  CHECKPOINT', bg: '#0a0f14', accent: '#d4ff3f', color: 0xd4ff3f, mat: M.accent },
      { frac: 0.5, text: 'LAGO', sub: 'SECTOR 2  ·  CHECKPOINT', bg: '#0d2a37', accent: '#42e8ff', color: 0x2bd0e6, mat: M.accentCyan },
      { frac: 0.75, text: 'ALPENWERK', sub: 'SECTOR 3  ·  CHECKPOINT', bg: '#1b1412', accent: '#ff7a3d', color: 0xff5b2e, mat: M.accentOrange },
    ];
    this.checkpointArches = [];
    for (const def of archDefs) {
      const s = def.frac * L;
      const f = track.frameAt(s);
      const tex = createArchBannerTexture(def.text, def.sub, def.bg, def.accent);
      tex.anisotropy = this.anisotropy;
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.03 });
      const arch = createCheckpointArch(M, mat, def.mat);
      arch.position.set(f.x, f.y + ROAD_TOP - 0.08, f.z);
      arch.rotation.y = f.heading;
      scene.add(arch);
      this.checkpointArches.push(arch);
    }

    // --- Grandstand (left / outside of start straight) -------------------
    const standS = 21.5;
    const standF = track.frameAt(standS);
    const standLat = -(FENCE_LAT + 5.55);
    const standX = standF.x + standF.rx * standLat;
    const standZ = standF.z + standF.rz * standLat;
    const standYaw = this.faceTrackYaw(standF, standLat);
    const fasciaTex = gantryTex;
    const fasciaMat = new THREE.MeshStandardMaterial({ map: fasciaTex, roughness: 0.5, metalness: 0.05 });
    const grandstand = createGrandstand(M, fasciaMat);
    grandstand.position.set(standX, standF.y + ROAD_TOP - 0.02, standZ);
    grandstand.rotation.y = standYaw;
    scene.add(grandstand);
    grandstand.updateMatrixWorld(true);
    this.grandstand = grandstand;
    // Convert local crowd anchors to world positions.
    const tmp = new THREE.Vector3();
    for (const spot of grandstand.userData.crowdSpots) {
      tmp.set(spot.x, spot.y, spot.z).applyMatrix4(grandstand.matrixWorld);
      this.crowdSpots.push({ ...spot, x: tmp.x, y: tmp.y, z: tmp.z, yaw: standYaw + spot.yaw });
    }
    for (const lx of [-11, -5.5, 0, 5.5, 11]) {
      for (const lz of [-3, 2]) {
        const wx = standX + lx * Math.cos(standYaw) + lz * Math.sin(standYaw);
        const wz = standZ - lx * Math.sin(standYaw) + lz * Math.cos(standYaw);
        this.occupied.push({ x: wx, z: wz, r: 5.8 });
      }
    }

    // --- Houses -----------------------------------------------------------
    const houseDefs = [
      {
        kind: 'hotel', name: 'HOTEL ALPINA', sub: 'SEIT 1928  ·  RESTAURANT', s: 59, offset: 15.2, w: 14, d: 8.6,
        wallH: 7.2, roofH: 3.0, wall: 0xe9e1cd, seed: 21, doorOffset: 0.25,
        sign: { bg: '#0b1117', accent: '#ffd166', fg: '#f5f1e6' },
      },
      {
        kind: 'chalet', name: 'EDELWEISS', sub: 'ALPINE GUESTHOUSE', frac: 0.195, offset: 15.5, w: 9.2, d: 7.2,
        wallH: 5.5, roofH: 2.5, wall: 0xdac4a4, seed: 22,
        sign: { bg: '#0b1117', accent: '#d4ff3f', fg: '#f5f1e6' },
      },
      {
        kind: 'chalet', name: 'SONNBLICK', sub: '', frac: 0.315, offset: 16, w: 10.4, d: 7.6,
        wallH: 5.8, roofH: 2.7, wall: 0xc8d3ba, seed: 23, doorOffset: -0.24,
        sign: { bg: '#18241c', accent: '#f0d27a', fg: '#f5f1e6' },
      },
      {
        kind: 'cafe', name: 'CAFÉ VÉLO', sub: 'ESPRESSO  ·  CAKE  ·  CREW', frac: 0.455, offset: 14.8, w: 11, d: 7.2,
        wallH: 5.6, roofH: 2.6, wall: 0xead8c5, seed: 24,
        sign: { bg: '#16262f', accent: '#ff7a3d', fg: '#f5f1e6' },
      },
      {
        kind: 'chalet', name: 'BERGBLICK', sub: '', frac: 0.595, offset: 16.2, w: 9.4, d: 7.2,
        wallH: 5.8, roofH: 2.6, wall: 0xc4d8df, seed: 25,
        sign: { bg: '#0b1117', accent: '#42e8ff', fg: '#f5f1e6' },
      },
      {
        kind: 'chalet', name: 'ALMHÜTTE', sub: '', frac: 0.72, offset: 15.2, w: 8.8, d: 6.8,
        wallH: 5.2, roofH: 2.7, wall: 0xb99b76, seed: 26, doorOffset: 0.22,
        sign: { bg: '#201510', accent: '#f1b25a', fg: '#f5f1e6' },
      },
      {
        kind: 'chalet', name: 'LUMEN', sub: '', frac: 0.845, offset: 15.3, w: 10.2, d: 7.4,
        wallH: 5.6, roofH: 2.5, wall: 0xece7da, seed: 27,
        sign: { bg: '#0b1117', accent: '#d4ff3f', fg: '#f5f1e6' },
      },
    ];

    for (const def of houseDefs) {
      const s = def.s != null ? def.s : def.frac * L;
      const f = track.frameAt(s);
      let placed = false;
      for (let extra = 0; extra <= 28; extra += 3.5) {
        const lat = -(FENCE_LAT + def.offset + extra);
        const x = f.x + f.rx * lat;
        const z = f.z + f.rz * lat;
        const radius = Math.hypot(def.w / 2, def.d / 2) + 2.2;
        if (track.centerDistance(x, z) < radius + FENCE_LAT + 1.4) continue;
        if (this.lakeNorm(x, z) < 1.45) continue;
        if (!this.occupancyFree(x, z, radius + 1.5)) continue;
        const yaw = this.faceTrackYaw(f, lat);
        const y = this.groundHeightForFootprint(x, z, yaw, def.w / 2 + 0.6, def.d / 2 + 0.6) - 0.12;
        const signTex = createSignTexture(def.name, def.sub, {
          bg: def.sign.bg,
          accent: def.sign.accent,
          fg: def.sign.fg,
        });
        signTex.anisotropy = Math.min(4, this.anisotropy);
        const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.55 });
        const { group, radius: builtRadius } = createHouse(M, {
          ...def,
          wallMat: this.wallMaterial(def.wall),
          signMaterial: signMat,
          kind: def.kind,
          seed: def.seed,
        });
        group.position.set(x, y, z);
        group.rotation.y = yaw;
        scene.add(group);
        this.houseGroups.push(group);
        this.occupied.push({ x, z, r: builtRadius + 1.3 });
        placed = true;
        break;
      }
      if (!placed) console.warn(`[world] Could not find a clear spot for ${def.name}`);
    }

    // --- Chapel at the final corner --------------------------------------
    {
      const s = 0.952 * L;
      const f = track.frameAt(s);
      let placed = false;
      for (let extra = 0; extra <= 26; extra += 4) {
        const lat = -(FENCE_LAT + 19 + extra);
        const x = f.x + f.rx * lat;
        const z = f.z + f.rz * lat;
        if (track.centerDistance(x, z) < 19) continue;
        if (this.lakeNorm(x, z) < 1.45) continue;
        if (!this.occupancyFree(x, z, 11)) continue;
        const yaw = this.faceTrackYaw(f, lat);
        const y = this.groundHeightForFootprint(x, z, yaw, 6, 11) - 0.25;
        const signTex = createSignTexture('CAPPELLA', 'SAN MICHELE  ·  1742', {
          bg: '#201b16', accent: '#f0d27a', fg: '#f5f1e6',
        });
        const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6 });
        const { group, radius } = createChapel(M, { baseY: 0, signMaterial: signMat });
        group.position.set(x, y, z);
        group.rotation.y = yaw;
        scene.add(group);
        this.occupied.push({ x, z, r: radius + 1.5 });
        this.chapel = group;
        placed = true;
        break;
      }
      if (!placed) console.warn('[world] Could not find a clear spot for the chapel');
    }

    // --- Team paddock on the infield of the start straight ----------------
    {
      const tentSpecs = [
        { s: 73.5, lateral: FENCE_LAT + 8.0, label: 'VELOCITY FACTORY', bg: '#0a0f14', accent: '#d4ff3f', awning: M.accent },
        { s: 82.0, lateral: FENCE_LAT + 9.8, label: 'ALPENWERK', bg: '#141115', accent: '#ff5b2e', awning: M.accentOrange },
      ];
      this.tents = [];
      for (const spec of tentSpecs) {
        const f = track.frameAt(spec.s);
        const x = f.x + f.rx * spec.lateral;
        const z = f.z + f.rz * spec.lateral;
        const yaw = this.faceTrackYaw(f, spec.lateral);
        const y = this.terrainHeightAt(x, z) - 0.45;
        const bannerTex = createSignTexture(spec.label, 'PRO TEAM', {
          bg: spec.bg, accent: spec.accent, fg: '#f5f1e6', width: 1024, height: 256,
        });
        const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.55 });
        const { group, radius } = createTent(M, { accentMat: spec.awning, bannerMaterial: null });
        group.position.set(x, y, z);
        group.rotation.y = yaw;
        const valance = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.95), bannerMat);
        valance.position.set(0, 2.98, 2.42);
        group.add(valance);
        scene.add(group);
        this.tents.push(group);
        this.occupied.push({ x, z, r: radius + 1.4 });
      }

      // Team bus.
      const busS = 92.5;
      const busLat = FENCE_LAT + 7.8;
      const fb = track.frameAt(busS);
      const bx = fb.x + fb.rx * busLat;
      const bz = fb.z + fb.rz * busLat;
      const byaw = this.faceTrackYaw(fb, busLat);
      const busSideTex = createSignTexture('VELOCITY FACTORY', 'PRO CYCLING TEAM  ·  ALPINE SERIES', {
        bg: '#0a0f14', accent: '#d4ff3f', fg: '#f5f1e6', width: 1024, height: 256,
      });
      const busSideMat = new THREE.MeshStandardMaterial({ map: busSideTex, roughness: 0.45 });
      const bus = createBus(M, { accentMat: M.accent, sideMaterial: busSideMat });
      bus.position.set(bx, this.terrainHeightAt(bx, bz) - 0.02, bz);
      bus.rotation.y = byaw;
      scene.add(bus);
      this.bus = bus;
      this.occupied.push({ x: bx, z: bz, r: 7.2 });
    }
  }

  // -------------------------------------------------------------------------
  isInAdSection(side, s) {
    const w = this.track.wrapS(s);
    for (const sec of this.adSections) {
      if (sec.side !== side) continue;
      if (w >= sec.s0 - 0.2 && w <= sec.s1 + 0.2) return true;
    }
    return false;
  }

  _buildTrackside() {
    const track = this.track;
    const scene = this.scene;
    const M = this.M;
    const L = track.length;
    const rng = mulberry32(55121);

    // --- Advertising boards + supporting posts ---------------------------
    const adTex = createAdAtlasTexture(this.anisotropy);
    adTex.wrapS = THREE.RepeatWrapping;
    adTex.wrapT = THREE.ClampToEdgeWrapping;
    const adMat = new THREE.MeshStandardMaterial({
      map: adTex,
      roughness: 0.52,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.adMaterial = adMat;
    const postMatrices = [];
    const boardH = 1.04;
    for (const sec of this.adSections) {
      const len = sec.s1 - sec.s0;
      const rows = Math.round(len / 2.2) + 1;
      const positions = new Float32Array(rows * 2 * 3);
      const uvs = new Float32Array(rows * 2 * 2);
      const indices = [];
      for (let r = 0; r < rows; r++) {
        const s = sec.s0 + (len * r) / (rows - 1);
        const f = track.frameAt(s);
        const lat = sec.side * (FENCE_LAT + 0.03);
        const x = f.x + f.rx * lat;
        const z = f.z + f.rz * lat;
        const yb = f.y + ROAD_TOP - 0.01;
        const yt = yb + boardH;
        const vi = r * 2 * 3;
        positions[vi] = x;
        positions[vi + 1] = yb;
        positions[vi + 2] = z;
        positions[vi + 3] = x;
        positions[vi + 4] = yt;
        positions[vi + 5] = z;
        const u = (s - sec.s0) / 8.8;
        const ui = r * 2 * 2;
        uvs[ui] = u;
        uvs[ui + 1] = 0;
        uvs[ui + 2] = u;
        uvs[ui + 3] = 1;
      }
      for (let r = 0; r < rows - 1; r++) {
        const a = r * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, adMat);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.name = 'advertising-boards';
      scene.add(mesh);

      // Support posts every 2.2 m.
      for (let r = 0; r < rows; r += 1) {
        const s = sec.s0 + (len * r) / (rows - 1);
        const f = track.frameAt(s);
        const lat = sec.side * (FENCE_LAT + 0.1);
        const p = track.posAt(s, lat);
        postMatrices.push(
          composeMatrix(p.x, f.y + ROAD_TOP + 0.37, p.z, 0, f.heading, 0, 1, 1, 1)
        );
      }
    }
    if (postMatrices.length) {
      const posts = instancedFromMatrices(
        new THREE.BoxGeometry(0.075, 1.2, 0.075),
        M.metalDark,
        postMatrices,
        null,
        { name: 'ad-posts', castShadow: false, receiveShadow: true }
      );
      scene.add(posts);
    }

    // --- Continuous timber fence -----------------------------------------
    const step = 2.75;
    const postM = [];
    const railTopM = [];
    const railMidM = [];
    for (const side of [-1, 1]) {
      for (let s = 0; s < L - 0.01; s += step) {
        const midS = s + step / 2;
        if (this.isInAdSection(side, s) || this.isInAdSection(side, midS) || this.isInAdSection(side, s + step - 0.01)) continue;
        const lat = side * FENCE_LAT;
        const f0 = track.frameAt(s);
        const f1 = track.frameAt(s + step);
        const p0 = track.posAt(s, lat);
        const p1 = track.posAt(s + step, lat);
        const y0 = f0.y - 0.08;
        const y1 = f1.y - 0.08;
        postM.push(composeMatrix(p0.x, y0 + 0.63, p0.z, 0, f0.heading, 0, 1, 1, 1));
        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const horiz = Math.hypot(dx, dz) || 0.001;
        const len = Math.hypot(horiz, y1 - y0) + 0.1;
        const yaw = Math.atan2(dx, dz);
        const pitch = -Math.atan2(y1 - y0, horiz);
        const mx = (p0.x + p1.x) / 2;
        const mz = (p0.z + p1.z) / 2;
        const my = (y0 + y1) / 2;
        railTopM.push(composeMatrix(mx, my + 1.04, mz, pitch, yaw, 0, 1, 1, len));
        railMidM.push(composeMatrix(mx, my + 0.58, mz, pitch, yaw, 0, 1, 1, len));
      }
    }
    const fenceWood = new THREE.MeshStandardMaterial({ color: 0x6f5438, roughness: 0.86 });
    const postMesh = instancedFromMatrices(
      new THREE.BoxGeometry(0.12, 1.26, 0.12),
      fenceWood,
      postM,
      null,
      { name: 'fence-posts' }
    );
    const railGeoT = new THREE.BoxGeometry(0.07, 0.095, 1.0);
    const railMeshTop = instancedFromMatrices(railGeoT, fenceWood, railTopM, null, { name: 'fence-rails-top' });
    const railMeshMid = instancedFromMatrices(railGeoT, fenceWood, railMidM, null, { name: 'fence-rails-mid' });
    scene.add(postMesh, railMeshTop, railMeshMid);

    // --- Feather flags -----------------------------------------------------
    const flagDefs = [
      { label: 'VELOCITY', bg: '#0b1117', accent: '#d4ff3f', fg: '#f5f1e6' },
      { label: 'ALPEN', bg: '#12344a', accent: '#42e8ff', fg: '#f5f1e6' },
      { label: 'APEX', bg: '#3b1609', accent: '#ff8a3d', fg: '#f5f1e6' },
      { label: 'LAGO', bg: '#0d302b', accent: '#6fffe0', fg: '#f5f1e6' },
    ];
    const flagMats = flagDefs.map((d) => {
      const tex = createFeatherFlagTexture(d.label, d.bg, d.accent, d.fg);
      tex.anisotropy = Math.min(4, this.anisotropy);
      return new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.78 });
    });
    const flagPlacements = [];
    for (let s = 5.5, k = 0; s < 61; s += 6.2, k++) {
      flagPlacements.push({ s, side: 1, mat: flagMats[k % 4] });
    }
    for (let s = L - 62, k = 0; s < L - 8; s += 9.5, k++) {
      flagPlacements.push({ s, side: -1, mat: flagMats[(k + 1) % 4] });
    }
    for (let s = 0.12 * L, k = 0; k < 4; k++) {
      const s2 = s + k * 10.5;
      const c = track.curvatureAt(s2);
      flagPlacements.push({ s: s2, side: c > 0 ? -1 : 1, mat: flagMats[(k + 2) % 4] });
    }

    const flagGeoBaseCache = new Map();
    for (const fp of flagPlacements) {
      const f = track.frameAt(fp.s);
      const lat = fp.side * (FENCE_LAT + 0.72);
      const p = track.posAt(fp.s, lat);
      const group = new THREE.Group();
      group.position.set(p.x, f.y - 0.12, p.z);
      group.rotation.y = f.heading + Math.PI;
      // Pole.
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.045, 4.15, 8), M.metalLight);
      pole.position.y = 2.075;
      pole.castShadow = true;
      group.add(pole);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), M.metalDark);
      cap.position.y = 4.2;
      group.add(cap);
      // Waving fabric.
      const fw = 0.82;
      const fh = 3.05;
      let baseGeo = flagGeoBaseCache.get(fw + 'x' + fh);
      if (!baseGeo) {
        baseGeo = new THREE.PlaneGeometry(fw, fh, 6, 14);
        baseGeo.translate(fw / 2 + 0.02, 0.75 + fh / 2, 0);
        flagGeoBaseCache.set(fw + 'x' + fh, baseGeo);
      }
      const geo = baseGeo.clone();
      const mesh = new THREE.Mesh(geo, fp.mat);
      mesh.castShadow = true;
      mesh.userData.base = geo.attributes.position.array.slice();
      mesh.userData.width = fw;
      mesh.userData.phase = rng() * TAU;
      mesh.userData.amp = 0.16 + rng() * 0.05;
      group.add(mesh);
      this.flags.push(mesh);
      scene.add(group);
    }

    // --- Bunting across the start straight --------------------------------
    const buntingCols = [0xd4ff3f, 0xff5b2e, 0xf5f1e6, 0x2bd4e6].map((h) => new THREE.Color(h));
    for (const s of [10.6, 21.6, 32.6]) {
      const f = track.frameAt(s);
      const halfW = FENCE_LAT - 0.25;
      const group = new THREE.Group();
      group.position.set(f.x, f.y + 5.65, f.z);
      group.rotation.y = f.heading;
      const sag = 0.62;
      const ropeY = (x) => -sag * (1 - (x / halfW) * (x / halfW));
      const pts = [];
      for (let k = 0; k <= 10; k++) {
        const x = -halfW + (k / 10) * halfW * 2;
        pts.push([x, ropeY(x), 0]);
      }
      const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 32, 0.022, 5, false), M.metalDark);
      rope.castShadow = false;
      group.add(rope);
      // Triangles.
      const count = 30;
      const triPos = new Float32Array(count * 3 * 3);
      const triCol = new Float32Array(count * 3 * 3);
      for (let k = 0; k < count; k++) {
        const xa = -halfW + (k / count) * halfW * 2 + 0.04;
        const xb = -halfW + ((k + 1) / count) * halfW * 2 - 0.04;
        const xm = (xa + xb) / 2;
        const ya = ropeY(xa) - 0.01;
        const yb = ropeY(xb) - 0.01;
        const ym = ropeY(xm) - 0.36;
        const base = k * 9;
        triPos[base] = xa;
        triPos[base + 1] = ya;
        triPos[base + 2] = 0.03;
        triPos[base + 3] = xb;
        triPos[base + 4] = yb;
        triPos[base + 5] = 0.03;
        triPos[base + 6] = xm;
        triPos[base + 7] = ym;
        triPos[base + 8] = 0.03;
        const c = buntingCols[k % buntingCols.length];
        for (let j = 0; j < 3; j++) {
          triCol[base + j * 3] = c.r;
          triCol[base + j * 3 + 1] = c.g;
          triCol[base + j * 3 + 2] = c.b;
        }
      }
      const triGeo = new THREE.BufferGeometry();
      triGeo.setAttribute('position', new THREE.BufferAttribute(triPos, 3));
      triGeo.setAttribute('color', new THREE.BufferAttribute(triCol, 3));
      triGeo.computeVertexNormals();
      const triMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.75 });
      const flagsMesh = new THREE.Mesh(triGeo, triMat);
      flagsMesh.castShadow = true;
      group.add(flagsMesh);
      // Slim poles tying the bunting to the fences.
      for (const sx of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 6.3, 8), M.metalDark);
        pole.position.set(sx * halfW, -2.9, 0);
        pole.castShadow = true;
        group.add(pole);
      }
      scene.add(group);
    }

    // --- Lamp posts on the start straight ---------------------------------
    {
      const lp = new Parts();
      const lampSpecs = [];
      for (const s of [7, 21, 35, 49, 63]) {
        lampSpecs.push({ s, side: -1 });
        if (s !== 35) lampSpecs.push({ s: s + 2.5, side: 1 });
      }
      for (const spec of lampSpecs) {
        const f = track.frameAt(spec.s);
        const lat = spec.side * (FENCE_LAT + 0.55);
        const p = track.posAt(spec.s, lat);
        const baseY = f.y - 0.1;
        const h = 5.35;
        lp.add(cyl(0.065, 0.11, h, p.x, baseY + h / 2, p.z, 0, 0, 0, 8), M.metalDark);
        lp.add(cyl(0.19, 0.22, 0.28, p.x, baseY + 0.14, p.z, 0, 0, 0, 8), M.concreteDark);
        // Arm reaching over the fence toward the road.
        const inward = -spec.side;
        const ax = p.x + f.rx * inward * 0.95;
        const az = p.z + f.rz * inward * 0.95;
        lp.add(beam([p.x, baseY + h - 0.05, p.z], [ax, baseY + h + 0.22, az], 0.045, 6), M.metalDark);
        lp.add(box(0.55, 0.13, 0.22, ax, baseY + h + 0.2, az, 0, Math.atan2(f.rx, f.rz), 0, 'YXZ'), M.metalDark);
        lp.add(box(0.42, 0.035, 0.15, ax, baseY + h + 0.12, az, 0, Math.atan2(f.rx, f.rz), 0, 'YXZ'), M.emissiveWarm);
      }
      const lamps = lp.build({ name: 'lamp-posts', receiveShadow: false });
      scene.add(lamps);
    }

    // --- Hay bales on the outside of fast corners -------------------------
    {
      const baleGeo = new THREE.CylinderGeometry(0.56, 0.56, 1.15, 12);
      baleGeo.rotateZ(Math.PI / 2);
      const mats = [];
      const baleRng = mulberry32(7719);
      for (const frac of [0.135, 0.405, 0.545, 0.685, 0.905]) {
        const baseS = frac * L;
        for (let k = 0; k < 4; k++) {
          const s = baseS + (k - 1.5) * 1.55;
          const c = track.curvatureAt(s);
          const side = c > 0 ? -1 : 1; // outside of the bend
          const lat = side * (FENCE_LAT + 1.7 + (k % 2) * 0.35);
          const f = track.frameAt(s);
          const p = track.posAt(s, lat);
          const yb = this.terrainHeightAt(p.x, p.z);
          const yaw = f.heading + (baleRng() - 0.5) * 0.5;
          mats.push(composeMatrix(p.x, yb + 0.5, p.z, 0, yaw, 0, 1, 1, 1));
          if (k % 2 === 0) {
            mats.push(composeMatrix(p.x, yb + 1.5, p.z, 0, yaw + 0.12, 0, 1, 1, 1));
          }
        }
      }
      const bales = instancedFromMatrices(baleGeo, M.straw, mats, null, { name: 'hay-bales' });
      scene.add(bales);
      // A few stacked bales near the grandstand.
      const stackM = [];
      for (let k = 0; k < 3; k++) {
        const p = this.track.posAt(0.041 * L + k * 0.3, -(FENCE_LAT + 2.1));
        stackM.push(composeMatrix(p.x, this.terrainHeightAt(p.x, p.z) + 0.5, p.z, 0, 0.2 + k * 0.1, 0, 1, 1, 1));
      }
      const stack = instancedFromMatrices(baleGeo, M.straw, stackM, null, { name: 'hay-bales-start' });
      scene.add(stack);
    }

    // --- Cinematic TV camera positions (keep these clear of trees) --------
    {
      const camParts = new Parts();
      const camFracs = [0.03, 0.105, 0.185, 0.27, 0.355, 0.445, 0.53, 0.615, 0.7, 0.785, 0.875, 0.94];
      camFracs.forEach((frac, i) => {
        const s = frac * L;
        const f = track.frameAt(s);
        const lat = FENCE_LAT + 2.8;
        const x = f.x + f.rx * lat;
        const z = f.z + f.rz * lat;
        const baseY = this.terrainHeightAt(x, z);
        const camY = f.y + 3.35 + (i % 2) * 0.35;
        this.cameraSpots.push({
          s,
          pos: new THREE.Vector3(x, camY, z),
          look: new THREE.Vector3(f.x, f.y + 1.0, f.z),
        });
        // Tall camera mast with a small broadcast camera head.
        camParts.add(cyl(0.045, 0.07, camY - baseY + 0.2, x, (camY + baseY) / 2 + 0.1, z, 0, 0, 0, 7), M.metalDark);
        const lookYaw = Math.atan2(-f.rx, -f.rz);
        camParts.add(box(0.34, 0.24, 0.5, x, camY + 0.08, z, 0, lookYaw, 0, 'YXZ'), M.metalDark);
        camParts.add(cyl(0.085, 0.11, 0.26, x - f.rx * 0.33, camY + 0.08, z - f.rz * 0.33, Math.PI / 2, lookYaw, 0, 10, false, 'YXZ'), M.metalLight);
        camParts.add(box(0.38, 0.06, 0.62, x, camY + 0.24, z, 0, lookYaw, 0, 'YXZ'), M.accent);
        this.occupied.push({ x, z, r: 4.1 });
      });
      const cameras = camParts.build({ name: 'tv-cameras', receiveShadow: false });
      scene.add(cameras);
    }
  }

  // -------------------------------------------------------------------------
  _buildVegetation() {
    const track = this.track;
    const scene = this.scene;
    const cx = track.center.x;
    const cz = track.center.z;
    const rng = mulberry32(772213);
    const HALF_L = track.length / 2;

    // Shared geometry for pines.
    const pineTrunkGeo = new THREE.CylinderGeometry(0.22, 0.4, 2.3, 6);
    pineTrunkGeo.translate(0, 1.15, 0);
    const pineCone1 = new THREE.ConeGeometry(1.95, 3.6, 8);
    pineCone1.translate(0, 3.45, 0);
    const pineCone2 = new THREE.ConeGeometry(1.5, 3.1, 8);
    pineCone2.translate(0, 5.45, 0);
    const pineCone3 = new THREE.ConeGeometry(1.02, 2.7, 8);
    pineCone3.translate(0, 7.25, 0);
    const pineFoliageGeo = mergeGeometries([pineCone1, pineCone2, pineCone3], false);

    // Shared geometry for deciduous trees.
    const leafTrunkGeo = new THREE.CylinderGeometry(0.2, 0.38, 3.1, 6);
    leafTrunkGeo.translate(0, 1.55, 0);
    const blobs = [];
    const blobSpecs = [
      [0, 4.25, 0, 1.55, 1.35, 1.55],
      [1.05, 3.85, 0.45, 1.15, 1.0, 1.15],
      [-1.0, 4.0, -0.35, 1.2, 1.05, 1.2],
      [0.1, 5.35, -0.2, 1.15, 1.0, 1.15],
      [-0.35, 3.9, 0.95, 1.0, 0.85, 1.0],
    ];
    for (const [x, y, z, sx, sy, sz] of blobSpecs) {
      const g = new THREE.SphereGeometry(1, 8, 6);
      g.scale(sx, sy, sz);
      g.translate(x, y, z);
      blobs.push(g);
    }
    const leafFoliageGeo = mergeGeometries(blobs, false);

    const pines = [];
    const leafs = [];
    const allTrees = [];
    const spacingCheck = (x, z, r) => {
      for (const t of allTrees) {
        const rr = t.r + r;
        const dx = t.x - x;
        const dz = t.z - z;
        if (dx * dx + dz * dz < rr * rr) return false;
      }
      return true;
    };
    const lakeR = (x, z) => Math.hypot((x - LAKE_CENTER.x) / LAKE_RADII.x, (z - LAKE_CENTER.z) / LAKE_RADII.z);

    let attempts = 0;
    while ((pines.length < 560 || leafs.length < 180) && attempts < 16000) {
      attempts++;
      let x;
      let z;
      if (rng() < 0.62) {
        // Sample in bands beside the circuit.
        const s = rng() * track.length;
        const side = rng() < 0.5 ? -1 : 1;
        const lateral = side * (FENCE_LAT + 8.5 + rng() * 155);
        const p = track.posAt(s, lateral);
        x = p.x;
        z = p.z;
      } else {
        x = cx + (rng() * 2 - 1) * 420;
        z = cz + (rng() * 2 - 1) * 400;
      }
      if (lakeR(x, z) < 1.46) continue;
      const q = track.terrainQuery(x, z, 6);
      if (q.dist < FENCE_LAT + 5.6) continue;
      if (!this.occupancyFree(x, z, 1.8)) continue;
      const distCenter = Math.hypot(x - cx, z - cz);
      if (distCenter > 455) continue;

      const near = q.dist < 75;
      let isPine = rng() < (near ? 0.56 : 0.8);
      if (isPine && pines.length >= 560) isPine = false;
      if (!isPine && leafs.length >= 180) isPine = true;
      if (!isPine && leafs.length >= 180) continue;
      const scale = isPine ? 0.82 + rng() * 0.62 : 0.8 + rng() * 0.55;
      const radius = (isPine ? 2.2 : 2.5) * scale;
      if (!spacingCheck(x, z, radius)) continue;
      const y = this.terrainHeight(x, z, q);
      if (y < LAKE_WATER_Y + 0.7) continue;
      if (y > 118) continue;

      const tree = { x, y, z, scale, r: radius };
      allTrees.push(tree);
      if (isPine) {
        tree.rot = rng() * TAU;
        tree.color = new THREE.Color().setHSL(0.3 + (rng() - 0.5) * 0.06, 0.44 + rng() * 0.2, 0.2 + rng() * 0.11);
        pines.push(tree);
      } else {
        tree.rot = rng() * TAU;
        const autumn = rng() < 0.07;
        tree.color = autumn
          ? new THREE.Color().setHSL(0.09 + rng() * 0.04, 0.62, 0.45)
          : new THREE.Color().setHSL(0.25 + (rng() - 0.5) * 0.06, 0.46 + rng() * 0.18, 0.28 + rng() * 0.11);
        leafs.push(tree);
      }
    }

    const buildTreeMesh = (trees, trunkGeo, foliageGeo, trunkColor, matOpacity, name) => {
      const trunkMat = new THREE.MeshStandardMaterial({ color: trunkColor, roughness: 0.95 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
      const trunkM = [];
      const folM = [];
      const cols = [];
      for (const t of trees) {
        const m = composeMatrix(t.x, t.y - 0.1, t.z, 0, t.rot, 0, t.scale, t.scale, t.scale);
        trunkM.push(m);
        folM.push(m);
        cols.push(t.color);
      }
      const trunks = instancedFromMatrices(trunkGeo, trunkMat, trunkM, null, { name: name + '-trunks' });
      const foliage = instancedFromMatrices(foliageGeo, foliageMat, folM, cols, { name: name + '-foliage' });
      foliage.receiveShadow = true;
      scene.add(trunks, foliage);
    };
    buildTreeMesh(pines, pineTrunkGeo, pineFoliageGeo, 0x5a402b, 0, 'pines');
    buildTreeMesh(leafs, leafTrunkGeo, leafFoliageGeo, 0x5d4530, 0, 'leaf-trees');

    // --- Bushes and rocks ------------------------------------------------
    const bushGeo = new THREE.IcosahedronGeometry(0.85, 1);
    bushGeo.scale(1.15, 0.78, 1.15);
    const bushCols = [];
    const bushM = [];
    let bushTries = 0;
    while (bushM.length < 230 && bushTries < 5000) {
      bushTries++;
      const s = rng() * track.length;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (FENCE_LAT + 3.0 + rng() * 34);
      const p = track.posAt(s, lat);
      const x = p.x + (rng() - 0.5) * 3;
      const z = p.z + (rng() - 0.5) * 3;
      if (lakeR(x, z) < 1.36) continue;
      const q = track.terrainQuery(x, z, 6);
      if (q.dist < FENCE_LAT + 2.2) continue;
      if (!this.occupancyFree(x, z, 1.0)) continue;
      const y = this.terrainHeight(x, z, q);
      if (y < LAKE_WATER_Y + 0.3) continue;
      const sc = 0.55 + rng() * 0.85;
      bushM.push(composeMatrix(x, y + sc * 0.34, z, 0, rng() * TAU, 0, sc, sc, sc));
      bushCols.push(new THREE.Color().setHSL(0.26 + rng() * 0.06, 0.42 + rng() * 0.18, 0.2 + rng() * 0.12));
    }
    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    scene.add(instancedFromMatrices(bushGeo, bushMat, bushM, bushCols, { name: 'bushes' }));

    const rockGeo = new THREE.DodecahedronGeometry(0.65, 0);
    const rockM = [];
    const rockTries = 0;
    let rTries = 0;
    while (rockM.length < 110 && rTries < 4000) {
      rTries++;
      const s = rng() * track.length;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (FENCE_LAT + 4 + rng() * 75);
      const p = track.posAt(s, lat);
      const x = p.x + (rng() - 0.5) * 4;
      const z = p.z + (rng() - 0.5) * 4;
      if (lakeR(x, z) < 1.25) continue;
      const q = track.terrainQuery(x, z, 6);
      if (q.dist < FENCE_LAT + 3.0) continue;
      if (!this.occupancyFree(x, z, 1.0)) continue;
      const sc = 0.35 + rng() * 1.25;
      const y = this.terrainHeight(x, z, q);
      rockM.push(composeMatrix(x, y + sc * 0.2, z, rng() * 0.7, rng() * TAU, rng() * 0.5, sc, sc * 0.75, sc));
    }
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8b8377, roughness: 0.96 });
    scene.add(instancedFromMatrices(rockGeo, rockMat, rockM, null, { name: 'rocks' }));

    // --- Wildflowers -------------------------------------------------------
    const flowerGeo = new THREE.SphereGeometry(0.095, 5, 4);
    const flowerColors = [0xf5f1e6, 0xf2cc45, 0xf08aa7, 0xb687e8, 0xff6b4a].map((h) => new THREE.Color(h));
    const flowerM = [];
    const flowerC = [];
    for (let i = 0; i < 1100; i++) {
      const s = rng() * track.length;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (FENCE_LAT + 3.2 + rng() * 26);
      const p = track.posAt(s, lat);
      const x = p.x + (rng() - 0.5) * 6;
      const z = p.z + (rng() - 0.5) * 6;
      if (lakeR(x, z) < 1.36) continue;
      if (!this.occupancyFree(x, z, 0.4)) continue;
      const q = track.terrainQuery(x, z, 8);
      if (q.dist < FENCE_LAT + 2.2) continue;
      const y = this.terrainHeight(x, z, q);
      if (y < LAKE_WATER_Y + 0.3) continue;
      const sc = 0.65 + rng() * 1.0;
      flowerM.push(composeMatrix(x, y + 0.34 + rng() * 0.15, z, 0, rng() * TAU, 0, sc, sc, sc));
      flowerC.push(flowerColors[Math.floor(rng() * flowerColors.length)]);
    }
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    scene.add(instancedFromMatrices(flowerGeo, flowerMat, flowerM, flowerC, { name: 'wildflowers', castShadow: false }));

    // --- Reeds around the lake shore --------------------------------------
    const reedGeo = new THREE.ConeGeometry(0.06, 1.7, 5);
    reedGeo.translate(0, 0.85, 0);
    const reedM = [];
    const reedC = [];
    for (let i = 0; i < 210; i++) {
      const ang = rng() * TAU;
      const lr = 1.06 + rng() * 0.23;
      const x = LAKE_CENTER.x + Math.cos(ang) * LAKE_RADII.x * lr;
      const z = LAKE_CENTER.z + Math.sin(ang) * LAKE_RADII.z * lr;
      // Keep the jetty side clear.
      if (Math.abs(z - (LAKE_CENTER.z - 4)) < 3.2 && x < LAKE_CENTER.x) continue;
      const sc = 0.65 + rng() * 0.7;
      reedM.push(composeMatrix(x, LAKE_WATER_Y - 0.3, z, (rng() - 0.5) * 0.2, rng() * TAU, (rng() - 0.5) * 0.2, sc, sc, sc));
      reedC.push(new THREE.Color().setHSL(0.2 + rng() * 0.1, 0.35, 0.28 + rng() * 0.12));
    }
    const reedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    scene.add(instancedFromMatrices(reedGeo, reedMat, reedM, reedC, { name: 'reeds', castShadow: false }));
  }

  // -------------------------------------------------------------------------
  _buildCrowd() {
    const track = this.track;
    const rng = mulberry32(17731);
    const extras = [];

    const addFanLine = (s0, s1, side, stepMin, stepMax, latOffset = 0.75, verticalOffset = -0.15) => {
      if (s1 < s0) s1 += track.length;
      for (let s = s0; s < s1; s += stepMin + rng() * (stepMax - stepMin)) {
        const w = track.wrapS(s);
        const f = track.frameAt(w);
        const lat = side * (FENCE_LAT + latOffset + rng() * 0.25);
        const p = track.posAt(w, lat);
        // Avoid buildings / tents that happen to sit right behind the fence.
        if (!this.occupancyFree(p.x, p.z, 0.35)) continue;
        let yaw = this.faceTrackYaw(f, lat) + (rng() - 0.5) * 0.35;
        extras.push({
          x: p.x,
          y: f.y + verticalOffset + (rng() - 0.5) * 0.04,
          z: p.z,
          yaw,
          seated: false,
          scale: 0.9 + rng() * 0.16,
          cheer: rng() < 0.46,
          shirt: Math.floor(rng() * 9),
          skin: Math.floor(rng() * 5),
        });
      }
    };

    // Right-hand side of the start straight (behind the ad boards).
    addFanLine(2, 62, 1, 0.75, 1.5, 0.72, -0.16);
    // Grandstand side gaps before and after the stand.
    addFanLine(0.5, 8, -1, 0.8, 1.5, 0.78, -0.16);
    // T1 outside.
    addFanLine(0.118 * track.length, 0.155 * track.length, -1, 0.65, 1.35, 0.72, -0.16);
    // Valley / hairpin spectator clusters, always on the outside of the bend.
    for (const frac of [0.385, 0.47, 0.585, 0.675, 0.91]) {
      const s0 = frac * track.length;
      const c = track.curvatureAt(s0);
      const side = c > 0 ? -1 : 1;
      addFanLine(s0, s0 + 24, side, 0.7, 1.45, 0.76, -0.16);
    }
    // A small group at the final straight.
    addFanLine(0.948 * track.length, 0.982 * track.length, 1, 0.9, 1.7, 0.8, -0.16);

    this.extraCrowdSpots = extras;
    const all = [...this.crowdSpots, ...extras];
    const crowd = createCrowd(all);
    this.scene.add(crowd);
    this.crowd = crowd;
    this.crowdCount = all.length;
  }

  // -------------------------------------------------------------------------
  _buildSkyDecor() {
    const scene = this.scene;
    const rng = mulberry32(44109);
    const track = this.track;
    const cx = track.center.x;
    const cz = track.center.z;

    // Clouds (sprites stay crisp against the sky shader).
    const cloudTexList = [createCloudTexture(5), createCloudTexture(17), createCloudTexture(29)];
    const cloudCount = this.quality === 'low' ? 8 : this.quality === 'medium' ? 10 : 12;
    for (let i = 0; i < cloudCount; i++) {
      const angle = (i / cloudCount) * TAU + rng() * 0.4;
      const radius = 500 + rng() * 500;
      const mat = new THREE.SpriteMaterial({
        map: cloudTexList[i % cloudTexList.length],
        transparent: true,
        opacity: 0.42 + rng() * 0.24,
        depthWrite: false,
        fog: false,
        color: new THREE.Color().setHSL(0.09, 0.3, 0.92 + rng() * 0.05),
      });
      const sprite = new THREE.Sprite(mat);
      const w = 170 + rng() * 190;
      sprite.scale.set(w, w * (0.4 + rng() * 0.08), 1);
      sprite.position.set(cx + Math.cos(angle) * radius, 170 + rng() * 140, cz + Math.sin(angle) * radius);
      sprite.userData.baseX = sprite.position.x;
      sprite.userData.baseZ = sprite.position.z;
      sprite.userData.angle = angle;
      sprite.userData.radius = radius;
      sprite.userData.baseY = sprite.position.y;
      sprite.userData.speed = 0.002 + rng() * 0.0025;
      sprite.userData.wobble = rng() * TAU;
      scene.add(sprite);
      this.clouds.push(sprite);
    }

    // Sun glow sprite.
    const glowTex = createGlowTexture();
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(300);
    glow.position.copy(this.sunDir).multiplyScalar(1600);
    scene.add(glow);
    this.sunGlow = glow;

    // Hot-air balloon over the valley.
    {
      const balloon = new THREE.Group();
      const env = new THREE.SphereGeometry(5, 24, 16);
      const pos = env.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const palette = [0xff5b2e, 0xf5f1e6, 0xd4ff3f, 0x2bd4e6, 0xffb84a, 0x1f5f8a];
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        pos.setY(i, y * 1.12);
        // Narrow at the throat.
        const k = y < -3.4 ? 0.6 : 1.0;
        pos.setX(i, x * k);
        pos.setZ(i, z * k);
        const ang = (Math.atan2(z, x) + Math.PI) / TAU;
        const ci = Math.floor(ang * palette.length) % palette.length;
        tmp.setHex(palette[ci]);
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }
      env.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      env.computeVertexNormals();
      const envMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide, envMapIntensity: 0.6 });
      const envMesh = new THREE.Mesh(env, envMat);
      envMesh.position.y = 6;
      envMesh.castShadow = false;
      balloon.add(envMesh);
      const basketMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 });
      const basket = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.4, 1.9), basketMat);
      basket.position.y = -1.5;
      balloon.add(basket);
      const ropeMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 5.4, 4), ropeMat);
          rope.position.set(sx * 0.7, 0.65, sz * 0.7);
          rope.rotation.z = sx * 0.17;
          rope.rotation.x = -sz * 0.17;
          balloon.add(rope);
        }
      }
      const burner = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.5, 8), new THREE.MeshStandardMaterial({ color: 0x40352e, roughness: 0.6 }));
      burner.position.y = -0.3;
      balloon.add(burner);
      balloon.scale.setScalar(1.35);
      balloon.position.set(86, 48, 34);
      balloon.userData.base = balloon.position.clone();
      balloon.userData.phase = 0.7;
      scene.add(balloon);
      this.balloon = balloon;
    }

    // Birds circling high above the valley.
    {
      const birdMat = new THREE.MeshBasicMaterial({ color: 0x1c1c1e, side: THREE.DoubleSide, fog: false });
      const wingGeo = new THREE.BufferGeometry();
      wingGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0, 0, 0.18, 0, 0, -0.18, 0.9, 0.1, -0.05], 3)
      );
      wingGeo.computeVertexNormals();
      for (let i = 0; i < 9; i++) {
        const g = new THREE.Group();
        const left = new THREE.Mesh(wingGeo, birdMat);
        left.scale.x = -1;
        const right = new THREE.Mesh(wingGeo, birdMat);
        g.add(left, right);
        g.userData = {
          left,
          right,
          cx: cx + (rng() - 0.5) * 160,
          cz: cz + (rng() - 0.5) * 120,
          radius: 35 + rng() * 60,
          height: 36 + rng() * 22,
          speed: 0.12 + rng() * 0.08,
          phase: rng() * TAU,
        };
        g.scale.setScalar(0.7 + rng() * 0.5);
        scene.add(g);
        this.birds.push(g);
      }
    }

    // Floating pollen / sun motes near the rider.
    {
      const count = this.quality === 'low' ? 120 : 260;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = (rng() * 2 - 1) * 42;
        positions[i * 3 + 1] = (rng() * 2 - 1) * 14 + 4;
        positions[i * 3 + 2] = (rng() * 2 - 1) * 42;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const puffTex = createPuffTexture();
      const mat = new THREE.PointsMaterial({
        size: 0.22,
        map: puffTex,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        color: 0xffe4b0,
      });
      const motes = new THREE.Points(geo, mat);
      motes.frustumCulled = false;
      motes.name = 'sun-motes';
      scene.add(motes);
      this.motes = motes;
    }
  }

  _buildEnvironmentMap() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const skyClone = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.sky.material.clone());
    skyClone.material.depthTest = true;
    skyClone.scale.setScalar(900);
    envScene.add(skyClone);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(700, 24),
      new THREE.MeshBasicMaterial({ color: 0x4b5439, side: THREE.DoubleSide })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -12;
    envScene.add(ground);
    const rt = pmrem.fromScene(envScene, 0.035, 1, 2000);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();
  }

  // -------------------------------------------------------------------------
  update(dt, focus) {
    this.time += dt;
    const t = this.time;

    if (this.waterNormal) {
      this.waterNormal.offset.x = (t * 0.012) % 1;
      this.waterNormal.offset.y = (t * 0.007) % 1;
    }

    // Flags flutter via a cheap vertex wave.
    for (const flag of this.flags) {
      const geo = flag.geometry;
      const pos = geo.attributes.position;
      const base = flag.userData.base;
      const w = flag.userData.width;
      const ph = flag.userData.phase;
      const amp = flag.userData.amp;
      for (let i = 0; i < pos.count; i++) {
        const bx = base[i * 3];
        const by = base[i * 3 + 1];
        const k = bx / w;
        const z =
          Math.sin(bx * 5.5 - t * 5.4 + ph) * amp * Math.pow(k, 1.25) +
          Math.sin(by * 1.8 + t * 3.1 + ph * 1.7) * 0.035 * k;
        pos.setZ(i, z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }

    // Clouds drift slowly.
    for (const c of this.clouds) {
      const d = c.userData;
      const a = d.angle + t * d.speed * 0.18;
      c.position.x = this.track.center.x + Math.cos(a) * d.radius;
      c.position.z = this.track.center.z + Math.sin(a) * d.radius;
      c.position.y = d.baseY + Math.sin(t * 0.04 + d.wobble) * 5;
    }

    if (this.balloon) {
      const b = this.balloon;
      b.position.y = b.userData.base.y + Math.sin(t * 0.28 + b.userData.phase) * 1.3;
      b.position.x = b.userData.base.x + Math.sin(t * 0.045 + b.userData.phase) * 7;
      b.rotation.y = Math.sin(t * 0.1) * 0.25;
      b.rotation.z = Math.sin(t * 0.17) * 0.025;
    }

    for (const bird of this.birds) {
      const d = bird.userData;
      const a = t * d.speed + d.phase;
      const x = d.cx + Math.cos(a) * d.radius;
      const z = d.cz + Math.sin(a) * d.radius;
      bird.position.set(x, d.height + Math.sin(a * 3.1 + d.phase) * 3.5, z);
      bird.rotation.y = -a + Math.PI / 2;
      const flap = Math.sin(t * 8 + d.phase * 3) * 0.42;
      d.left.rotation.z = flap;
      d.right.rotation.z = -flap;
    }

    if (this.motes) {
      if (focus) {
        this.motes.position.set(focus.x, focus.y, focus.z);
      }
      this.motes.rotation.y = t * 0.012;
    }

    // Keep the sun shadow frustum centred around the action.
    if (focus) {
      this.sun.target.position.copy(focus);
      this.sun.position.copy(focus).addScaledVector(this.sunDir, 150);
      this.sun.target.updateMatrixWorld();
    }
  }
}
