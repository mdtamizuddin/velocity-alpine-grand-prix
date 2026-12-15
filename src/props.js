import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FENCE_LAT, ROAD_HALF } from './config.js';
import { TAU, mulberry32 } from './utils.js';

// ---------------------------------------------------------------------------
// Geometry helpers. Every helper bakes its transform into the geometry so
// that whole structures can be merged into a handful of draw calls.
// ---------------------------------------------------------------------------
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export function box(w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, order = 'YXZ') {
  const g = new THREE.BoxGeometry(w, h, d);
  _euler.set(rx, ry, rz, order);
  _mat.compose(_pos.set(x, y, z), _quat.setFromEuler(_euler), _scale.set(1, 1, 1));
  g.applyMatrix4(_mat);
  return g;
}

export function cyl(rt, rb, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, radial = 12, open = false, order = 'YXZ') {
  const g = new THREE.CylinderGeometry(rt, rb, h, radial, 1, open);
  _euler.set(rx, ry, rz, order);
  _mat.compose(_pos.set(x, y, z), _quat.setFromEuler(_euler), _scale.set(1, 1, 1));
  g.applyMatrix4(_mat);
  return g;
}

export function sphere(r, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ws = 12, hs = 8) {
  const g = new THREE.SphereGeometry(r, ws, hs);
  _mat.compose(_pos.set(x, y, z), _quat.identity(), _scale.set(sx, sy, sz));
  g.applyMatrix4(_mat);
  return g;
}

export function cone(r, h, x = 0, y = 0, z = 0, radial = 8, rx = 0, ry = 0, rz = 0, open = false) {
  const g = new THREE.ConeGeometry(r, h, radial, 1, open);
  _euler.set(rx, ry, rz, 'YXZ');
  _mat.compose(_pos.set(x, y, z), _quat.setFromEuler(_euler), _scale.set(1, 1, 1));
  g.applyMatrix4(_mat);
  return g;
}

export function tube(points, radius = 0.04, segments = 16, radial = 6, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, 'centripetal');
  return new THREE.TubeGeometry(curve, segments, radius, radial, closed);
}

/** A cylinder beam between two [x,y,z] points. */
export function beam(a, b, radius = 0.05, radial = 8, radialSegments = 1) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = new THREE.Vector3().subVectors(vb, va);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, radial, radialSegments, false);
  _quat.setFromUnitVectors(UP, dir.normalize());
  _mat.compose(_pos.addVectors(va, vb).multiplyScalar(0.5), _quat, _scale.set(1, 1, 1));
  g.applyMatrix4(_mat);
  return g;
}

function extrudeTriangle(w, h, depth, x, y, z) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(x, y, z);
  return g;
}

export class Parts {
  constructor() {
    this.buckets = new Map();
  }
  add(geo, material) {
    let g = geo;
    if (g.index) g = g.toNonIndexed();
    // Strip attributes that would prevent merging.
    for (const name of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    }
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    let list = this.buckets.get(material);
    if (!list) {
      list = [];
      this.buckets.set(material, list);
    }
    list.push(g);
  }
  build(options = {}) {
    const { castShadow = true, receiveShadow = true, name = 'structure' } = options;
    const group = new THREE.Group();
    group.name = name;
    for (const [material, list] of this.buckets) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
    }
    return group;
  }
}

// ---------------------------------------------------------------------------
// Start / finish gantry with working start lights.
// ---------------------------------------------------------------------------
export function createGantry(M, signMaterial) {
  const group = new THREE.Group();
  group.name = 'Start Gantry';
  const parts = new Parts();
  const px = ROAD_HALF + 1.62;

  // Concrete footing blocks.
  for (const sx of [-1, 1]) {
    parts.add(box(1.1, 0.5, 1.1, sx * px, 0.25, 0, 0, 0, 0), M.concrete);
    parts.add(box(0.72, 0.18, 0.72, sx * px, 0.58, 0, 0, 0, 0), M.metalDark);
    // Twin lattice columns.
    for (const dz of [-0.24, 0.24]) {
      parts.add(box(0.2, 7.6, 0.2, sx * px + dz, 4.2, 0, 0, 0, 0), M.metalDark);
    }
    for (let k = 0; k < 12; k++) {
      const y0 = 0.9 + k * 0.6;
      parts.add(beam([sx * px - 0.24, y0, 0], [sx * px + 0.24, y0 + 0.6, 0], 0.035, 6), M.truss);
    }
  }
  // Horizontal truss.
  for (const zz of [-0.24, 0.24]) {
    parts.add(box(px * 2, 0.24, 0.2, 0, 6.15, zz, 0, 0, 0), M.metalDark);
    parts.add(box(px * 2, 0.18, 0.16, 0, 7.3, zz, 0, 0, 0), M.metalDark);
  }
  for (let k = 0; k < 22; k++) {
    const x0 = -px + (k * (px * 2)) / 22;
    const x1 = x0 + (px * 2) / 22;
    parts.add(beam([x0, 6.27, -0.24], [x1, 7.21, -0.24], 0.035, 6), M.truss);
    parts.add(beam([x0, 6.27, 0.24], [x1, 7.21, 0.24], 0.035, 6), M.truss);
    parts.add(beam([x0, 6.27, -0.24], [x0 + 0.1, 6.27, 0.24], 0.03, 6), M.truss);
  }
  // Horizontal display box.
  parts.add(box(17.2, 2.25, 0.34, 0, 8.42, 0, 0, 0, 0), M.metalDark);
  parts.add(box(17.45, 0.16, 0.46, 0, 9.6, 0, 0, 0, 0), M.accent);
  parts.add(box(17.45, 0.1, 0.46, 0, 7.25, 0, 0, 0, 0), M.accent);
  // LED accent strips under the truss.
  parts.add(box(px * 2 - 0.8, 0.07, 0.08, 0, 6.0, -0.33, 0, 0, 0), M.emissiveLime);
  parts.add(box(px * 2 - 0.8, 0.07, 0.08, 0, 6.0, 0.33, 0, 0, 0), M.emissiveLime);
  // Small light pods.
  for (const sx of [-4.6, -2.3, 2.3, 4.6]) {
    parts.add(sphere(0.1, sx, 5.95, -0.35, 1, 1, 1, 8, 6), M.emissiveWarm);
  }
  group.add(parts.build({ name: 'gantry-frame' }));

  // Sign faces.
  const signGeo = new THREE.PlaneGeometry(16.9, 16.9 / 8);
  const front = new THREE.Mesh(signGeo, signMaterial);
  front.position.set(0, 8.42, -0.185);
  front.rotation.y = Math.PI;
  const back = new THREE.Mesh(signGeo, signMaterial);
  back.position.set(0, 8.42, 0.185);
  group.add(front, back);

  // Countdown lights facing the waiting riders (-Z).
  const lights = [];
  const lightColors = [0xc72128, 0xffa41b, 0x24e05a];
  const housingGeo = new THREE.BoxGeometry(4.6, 0.95, 0.22);
  const housing = new THREE.Mesh(housingGeo, M.metalDark);
  housing.position.set(0, 5.45, -0.38);
  housing.castShadow = true;
  group.add(housing);
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      emissive: lightColors[i],
      emissiveIntensity: 0.05,
      roughness: 0.35,
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), mat);
    lens.position.set((i - 1) * 1.15, 5.45, -0.52);
    lens.scale.z = 0.55;
    group.add(lens);
    lights.push(mat);
  }
  // Panel border around lights.
  const border = new THREE.Mesh(new THREE.BoxGeometry(4.9, 1.22, 0.1), M.accent);
  border.position.set(0, 5.45, -0.3);
  border.castShadow = false;
  group.add(border);

  group.userData.lights = lights;
  return group;
}

// ---------------------------------------------------------------------------
// Inflatable checkpoint arch.
// ---------------------------------------------------------------------------
export function createCheckpointArch(M, bannerMaterial, accentMaterial) {
  const group = new THREE.Group();
  group.name = 'Checkpoint Arch';
  const parts = new Parts();
  const px = FENCE_LAT + 0.35;
  const topY = 5.55;

  for (const sx of [-1, 1]) {
    parts.add(cyl(0.34, 0.4, topY, sx * px, topY / 2, 0, 0, 0, 0, 16), accentMaterial);
    parts.add(cyl(0.52, 0.58, 0.32, sx * px, 0.16, 0, 0, 0, 0, 16), M.metalDark);
    // Yellow chevron rings on the pillars.
    for (let k = 0; k < 3; k++) {
      parts.add(cyl(0.365, 0.365, 0.32, sx * px, 1.3 + k * 1.35, 0, 0, 0, 0, 16, true), M.archStripe);
    }
  }
  // Top beam and rounded corners.
  parts.add(cyl(0.34, 0.34, px * 2, 0, topY, 0, 0, 0, Math.PI / 2, 16), accentMaterial);
  for (const sx of [-1, 1]) {
    parts.add(sphere(0.42, sx * px, topY, 0, 1, 1, 1, 16, 10), accentMaterial);
  }
  group.add(parts.build({ name: 'arch-frame', receiveShadow: false }));

  const banner = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 9.2 * (192 / 1024)), bannerMaterial);
  banner.position.set(0, topY + 0.28, -0.38);
  banner.rotation.y = Math.PI;
  group.add(banner);
  const bannerBack = banner.clone();
  bannerBack.position.z = 0.38;
  bannerBack.rotation.y = 0;
  group.add(bannerBack);

  return group;
}

// ---------------------------------------------------------------------------
// Grandstand with roof, seats, facade sign and crowd anchor points.
// ---------------------------------------------------------------------------
export function createGrandstand(M, fasciaMaterial) {
  const group = new THREE.Group();
  group.name = 'Grandstand';
  const parts = new Parts();
  const rows = 6;
  const width = 25.5;
  const rng = mulberry32(8831);
  const crowdSpots = [];

  // Stepped concrete terraces.
  for (let r = 0; r < rows; r++) {
    const yTop = 1.05 + r * 0.46;
    const z = 2.15 - r * 1.02;
    parts.add(box(width, yTop, 1.04, 0, yTop / 2, z, 0, 0, 0), r % 2 === 0 ? M.standConcrete : M.standConcreteB);
    // Coloured seat strip.
    parts.add(box(width - 1.2, 0.1, 0.46, 0, yTop + 0.05, z + 0.24, 0, 0, 0), M.seat);
    parts.add(box(width - 1.2, 0.36, 0.08, 0, yTop + 0.22, z - 0.02, 0, 0, 0), M.seatBack);
  }
  // Rear wall, side walls, front lip.
  parts.add(box(width, 5.4, 0.4, 0, 2.7, -3.95, 0, 0, 0), M.standConcrete);
  for (const sx of [-1, 1]) {
    parts.add(box(0.36, 4.7, 8.1, sx * (width / 2 - 0.18), 2.35, -0.5, 0, 0, 0), M.standConcrete);
    // Stairs.
    for (let k = 0; k < 9; k++) {
      parts.add(box(0.9, 0.18, 1.1, sx * (width / 2 + 0.25), 0.3 + k * 0.42, 2.2 - k * 0.62, 0, 0, 0), M.concreteDark);
    }
  }
  parts.add(box(width, 0.16, 0.34, 0, 0.58, 2.72, 0, 0, 0), M.metalDark);

  // Roof supports.
  const roofY = 7.35;
  const roofTilt = 0.085;
  for (const sx of [-11.6, -6.2, 0, 6.2, 11.6]) {
    // Back steel column.
    parts.add(box(0.26, 7.2, 0.26, sx, 3.6, -3.75, 0, 0, 0), M.metalDark);
    // Rafter to the cantilevered front edge.
    const rafterLen = 9.4;
    parts.add(box(0.2, 0.24, rafterLen, sx, 7.13, -1.15, roofTilt, 0, 0), M.metalDark);
    // Tension rod.
    parts.add(beam([sx, 6.6, -3.75], [sx, 7.2, 0.8], 0.035, 6), M.truss);
  }
  parts.add(box(width + 2.2, 0.26, 9.8, 0, 7.66, -1.05, roofTilt, 0, 0), M.roofLight);
  parts.add(box(width + 2.3, 0.24, 0.28, 0, 7.25, 3.84, roofTilt, 0, 0), M.metalDark);
  // Canopy underside ribs.
  for (const sx of [-9, -4.5, 0, 4.5, 9]) {
    parts.add(box(0.14, 0.18, 9.4, sx, 7.43, -1.15, roofTilt, 0, 0), M.woodDark);
  }
  // LED strips under canopy.
  for (const sx of [-6, 0, 6]) {
    parts.add(box(3.4, 0.06, 0.12, sx, 6.98, 0.15, 0, 0, 0), M.emissiveWarm);
    parts.add(box(3.4, 0.06, 0.12, sx, 7.42, -2.0, 0, 0, 0), M.emissiveWarm);
  }
  // Front fascia board.
  parts.add(box(19.6, 2.0, 0.26, 0, 6.42, 3.92, roofTilt, 0, 0), M.metalDark);
  group.add(parts.build({ name: 'grandstand-structure' }));

  const fascia = new THREE.Mesh(new THREE.PlaneGeometry(14.88, 1.86), fasciaMaterial);
  fascia.position.set(0, 6.32, 4.075);
  fascia.rotation.x = roofTilt;
  group.add(fascia);

  // Crowd anchors on each terrace.
  for (let r = 0; r < rows; r++) {
    const yTop = 1.05 + r * 0.46 + 0.1;
    const z = 2.15 - r * 1.02 + 0.05;
    let x = -11.6 + (r % 2) * 0.35;
    while (x < 11.6) {
      x += 0.68 + rng() * 0.55;
      if (x > 11.4) break;
      if (Math.abs(x) < 0.85) continue; // central stair gap
      if (rng() < 0.08) continue; // a few empty seats
      crowdSpots.push({
        x,
        y: yTop,
        z,
        yaw: 0,
        seated: true,
        scale: 0.92 + rng() * 0.14,
        cheer: rng() < 0.38,
        shirt: Math.floor(rng() * 9),
        skin: Math.floor(rng() * 5),
      });
    }
  }
  group.userData.crowdSpots = crowdSpots;
  return group;
}

// ---------------------------------------------------------------------------
// Alpine chalet / hotel / cafe.
// ---------------------------------------------------------------------------
export function createHouse(M, opts) {
  const {
    width = 9,
    depth = 7,
    wallHeight = 5.6,
    roofHeight = 2.5,
    wallMat = M.wallCream,
    groundMat = M.stone,
    signMaterial = null,
    baseY = 0,
    balcony = true,
    kind = 'house',
    doorOffset = 0,
    seed = 1,
  } = opts;
  const group = new THREE.Group();
  group.name = kind;
  const parts = new Parts();
  const rng = mulberry32(seed * 771 + 13);
  const w = width;
  const d = depth;
  const base = baseY;
  const lowerH = wallHeight * 0.62;
  const upperH = wallHeight - lowerH;
  const floorBase = base + 0.35;

  // Foundation and walls.
  parts.add(box(w + 0.5, 0.9, d + 0.5, 0, base + 0.2, 0, 0, 0, 0), groundMat);
  parts.add(box(w, lowerH, d, 0, floorBase + lowerH / 2, 0, 0, 0, 0), wallMat);
  parts.add(box(w + 0.1, upperH, d + 0.1, 0, floorBase + lowerH + upperH / 2, 0, 0, 0, 0), M.wood);
  // Decorative beam band between floors.
  parts.add(box(w + 0.35, 0.18, d + 0.35, 0, floorBase + lowerH + 0.02, 0, 0, 0, 0), M.woodDark);
  // Corner posts.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.add(box(0.22, wallHeight + 0.2, 0.22, sx * (w / 2 + 0.02), floorBase + wallHeight / 2, sz * (d / 2 + 0.02), 0, 0, 0), M.woodDark);
    }
  }

  // Gable roof slabs.
  const halfSpan = w / 2 + 0.8;
  const angle = Math.atan2(roofHeight, w / 2 + 0.05);
  const slabLen = Math.hypot(w / 2 + 0.05, roofHeight) + 0.45;
  const roofBase = floorBase + wallHeight;
  const slabX = (w / 2 + 0.05) / 2;
  parts.add(box(slabLen, 0.24, d + 1.55, slabX, roofBase + roofHeight / 2, 0, 0, 0, -angle), M.roof);
  parts.add(box(slabLen, 0.24, d + 1.55, -slabX, roofBase + roofHeight / 2, 0, 0, 0, angle), M.roof);
  parts.add(box(0.34, 0.2, d + 1.65, 0, roofBase + roofHeight + 0.06, 0, 0, 0, 0), M.roofDark);
  // Gable triangles (front and back).
  parts.add(extrudeTriangle(w, roofHeight, 0.16, 0, roofBase, d / 2 - 0.02), M.wood);
  parts.add(extrudeTriangle(w, roofHeight, 0.16, 0, roofBase, -d / 2 - 0.14), M.wood);
  // Snow guard / decorative purlins.
  for (const zz of [-d / 2 - 0.6, d / 2 + 0.6]) {
    parts.add(box(w + 1.2, 0.14, 0.16, 0, roofBase + roofHeight * 0.45, zz, 0, 0, 0), M.woodDark);
  }
  // Chimney.
  const chimX = -w * 0.24;
  const chimY = roofBase + roofHeight * 0.72;
  parts.add(box(0.75, 2.1, 0.75, chimX, chimY, -d * 0.16, 0, 0, 0), M.stone);
  parts.add(box(0.92, 0.16, 0.92, chimX, chimY + 1.08, -d * 0.16, 0, 0, 0), M.metalDark);
  parts.add(box(0.28, 0.3, 0.28, chimX - 0.16, chimY + 1.25, -d * 0.16, 0, 0, 0), M.metalDark);
  parts.add(box(0.28, 0.3, 0.28, chimX + 0.16, chimY + 1.25, -d * 0.16, 0, 0, 0), M.metalDark);

  // Helper for a framed window on a facade.
  function addWindow(x, y, z, facing, shutters = true, ww = 0.95, wh = 1.15) {
    // facing: +1 front (+Z), -1 back, +2 right (+X), -2 left (-X)
    const alongX = Math.abs(facing) === 1;
    const nz = Math.sign(facing);
    const glassDepth = 0.08;
    const frameDepth = 0.16;
    const fx = alongX ? x : nz * (w / 2 + 0.09);
    const fz = alongX ? nz * (d / 2 + 0.09) : z;
    parts.add(
      box(alongX ? ww : glassDepth, wh, alongX ? glassDepth : ww, fx, y, fz, 0, 0, 0),
      M.glass
    );
    // Frames
    const frameThick = 0.08;
    for (const side of [-1, 1]) {
      const ox = alongX ? side * (ww / 2 + 0.035) : 0;
      const oz = alongX ? 0 : side * (ww / 2 + 0.035);
      parts.add(
        box(alongX ? frameThick : frameDepth, wh + 0.18, alongX ? frameDepth : frameThick, (alongX ? fx + ox : fx + nz * 0.04), y, alongX ? fz + nz * 0.04 : fz + oz, 0, 0, 0),
        M.windowFrame
      );
    }
    for (const sy of [-1, 1]) {
      parts.add(
        box(alongX ? ww + 0.18 : frameDepth, frameThick, alongX ? frameDepth : ww + 0.18, alongX ? fx : fx + nz * 0.04, y + sy * (wh / 2 + 0.035), alongX ? fz + nz * 0.04 : fz, 0, 0, 0),
        M.windowFrame
      );
    }
    // Cross mullion.
    parts.add(
      box(alongX ? 0.045 : frameDepth, wh, alongX ? frameDepth : 0.045, alongX ? fx : fx + nz * 0.05, y, alongX ? fz + nz * 0.05 : fz, 0, 0, 0),
      M.windowFrame
    );
    parts.add(
      box(alongX ? ww : frameDepth, 0.045, alongX ? frameDepth : ww, alongX ? fx : fx + nz * 0.05, y, alongX ? fz + nz * 0.05 : fz, 0, 0, 0),
      M.windowFrame
    );
    // Shutters.
    if (shutters) {
      for (const side of [-1, 1]) {
        const ox = alongX ? side * (ww / 2 + 0.27) : 0;
        const oz = alongX ? 0 : side * (ww / 2 + 0.27);
        parts.add(
          box(alongX ? 0.28 : 0.07, wh + 0.1, alongX ? 0.07 : 0.28, alongX ? fx + ox : fx + nz * 0.1, y, alongX ? fz + nz * 0.1 : fz + oz, 0, 0, 0),
          M.shutter
        );
      }
    }
    // Flower box under front windows only.
    if (nz > 0 && alongX) {
      parts.add(box(ww + 0.25, 0.2, 0.24, fx, y - wh / 2 - 0.17, fz + 0.14, 0, 0, 0), M.woodDark);
      for (let k = 0; k < 5; k++) {
        const col = [M.flowerRed, M.flowerPink, M.flowerYellow, M.flowerWhite][Math.floor(rng() * 4)];
        parts.add(sphere(0.055 + rng() * 0.03, fx + (k - 2) * (ww / 5) + (rng() - 0.5) * 0.06, y - wh / 2 - 0.04 + rng() * 0.05, fz + 0.15 + rng() * 0.08, 1, 0.8, 1, 6, 4), col);
      }
    }
  }

  // Front and back windows. Front has a central door.
  const lowerWinY = floorBase + lowerH * 0.52;
  const upperWinY = floorBase + lowerH + upperH * 0.48;
  const winXs = w > 11 ? [-w * 0.32, -w * 0.1, w * 0.1, w * 0.32] : [-w * 0.28, w * 0.28];
  for (const wx of winXs) {
    addWindow(wx, lowerWinY, 0, 1, true);
    addWindow(wx, upperWinY, 0, 1, false);
    addWindow(wx, lowerWinY, 0, -1, true);
    addWindow(wx, upperWinY, 0, -1, false);
  }
  // Side windows.
  for (const sz of [-d * 0.22, d * 0.22]) {
    addWindow(0, lowerWinY, sz, 2, true, 0.85, 1.05);
    addWindow(0, lowerWinY, sz, -2, true, 0.85, 1.05);
    addWindow(0, upperWinY, sz, 2, false, 0.85, 1.05);
    addWindow(0, upperWinY, sz, -2, false, 0.85, 1.05);
  }

  // Front door and step.
  const dx = doorOffset * w;
  parts.add(box(1.12, 2.16, 0.16, dx, floorBase + 1.08, d / 2 + 0.08, 0, 0, 0), M.woodDark);
  parts.add(box(0.86, 1.9, 0.08, dx, floorBase + 1.04, d / 2 + 0.17, 0, 0, 0), M.door);
  parts.add(sphere(0.055, dx + 0.3, floorBase + 1.02, d / 2 + 0.24, 1, 1, 1, 8, 6), M.metalLight);
  parts.add(box(1.7, 0.22, 0.9, dx, floorBase - 0.03, d / 2 + 0.55, 0, 0, 0), M.stone);
  parts.add(box(1.9, 0.18, 0.6, dx, floorBase - 0.2, d / 2 + 1.02, 0, 0, 0), M.stone);

  // Balcony wrapping the front of the upper floor.
  if (balcony) {
    const balcY = floorBase + lowerH + 0.26;
    const balcZ = d / 2 + 0.62;
    const balcW = w * 0.86;
    parts.add(box(balcW, 0.16, 1.2, 0, balcY, balcZ, 0, 0, 0), M.woodDark);
    parts.add(box(balcW, 0.09, 0.1, 0, balcY + 0.98, balcZ + 0.52, 0, 0, 0), M.wood);
    parts.add(box(balcW, 0.07, 0.07, 0, balcY + 0.52, balcZ + 0.52, 0, 0, 0), M.wood);
    const posts = Math.round(balcW / 0.36);
    for (let k = 0; k <= posts; k++) {
      const bx = -balcW / 2 + (k * balcW) / posts;
      parts.add(box(0.07, 0.95, 0.07, bx, balcY + 0.5, balcZ + 0.52, 0, 0, 0), M.wood);
    }
    for (const sx of [-1, 1]) {
      parts.add(box(0.09, 0.1, 1.1, sx * balcW / 2, balcY + 0.98, balcZ, 0, 0, 0), M.wood);
      parts.add(box(0.1, 0.7, 0.1, sx * balcW / 2, balcY + 0.45, balcZ - 0.4, 0, 0, 0), M.woodDark);
      parts.add(beam([sx * balcW / 2, balcY - 0.05, d / 2 + 0.1], [sx * balcW / 2, balcY - 0.65, balcZ - 0.38], 0.06, 6), M.woodDark);
    }
    // Geraniums along the balcony rail.
    for (let k = 0; k < 8; k++) {
      if (rng() < 0.3) continue;
      const col = [M.flowerRed, M.flowerPink, M.flowerRed][Math.floor(rng() * 3)];
      parts.add(box(0.55, 0.16, 0.2, -balcW / 2 + 0.8 + k * (balcW - 1.6) / 7, balcY + 1.02, balcZ + 0.62, 0, 0, 0), M.woodDark);
      parts.add(sphere(0.15, -balcW / 2 + 0.8 + k * (balcW - 1.6) / 7, balcY + 1.16, balcZ + 0.64, 1.3, 0.7, 1, 6, 4), col);
    }
  }

  const built = parts.build({ name: `${kind}-mesh` });
  group.add(built);

  // Optional sign; kept as its own mesh so the texture stays crisp.
  if (signMaterial) {
    const signW = Math.min(w * 0.58, 5.2);
    const signH = signW / 4;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), signMaterial);
    sign.position.set(0, floorBase + lowerH - 0.42, d / 2 + 0.17);
    group.add(sign);
    const signBox = new THREE.Mesh(new THREE.BoxGeometry(signW + 0.16, signH + 0.16, 0.12), M.metalDark);
    signBox.position.set(0, floorBase + lowerH - 0.42, d / 2 + 0.1);
    group.add(signBox);
  }

  const radius = Math.hypot(w / 2, d / 2) + 2.2;
  return { group, radius };
}

// ---------------------------------------------------------------------------
// Small alpine chapel for the skyline near the village.
// ---------------------------------------------------------------------------
export function createChapel(M, opts = {}) {
  const { baseY = 0, signMaterial = null } = opts;
  const group = new THREE.Group();
  group.name = 'Chapel';
  const parts = new Parts();
  const stone = M.chapelStone;
  const base = baseY + 0.3;
  const naveW = 6.2;
  const naveD = 10.5;
  const wallH = 5.2;
  const roofH = 2.8;

  parts.add(box(naveW + 0.8, 0.8, naveD + 0.8, 0, base - 0.1, 0), M.stone);
  parts.add(box(naveW, wallH, naveD, 0, base + wallH / 2, 0), stone);
  const angle = Math.atan2(roofH, naveW / 2 + 0.1);
  const slabLen = Math.hypot(naveW / 2 + 0.1, roofH) + 0.45;
  parts.add(box(slabLen, 0.22, naveD + 1.2, naveW / 4, base + wallH + roofH / 2, 0, 0, 0, -angle), M.roof);
  parts.add(box(slabLen, 0.22, naveD + 1.2, -naveW / 4, base + wallH + roofH / 2, 0, 0, 0, angle), M.roof);
  parts.add(extrudeTriangle(naveW, roofH, 0.2, 0, base + wallH, naveD / 2 - 0.1), stone);
  parts.add(extrudeTriangle(naveW, roofH, 0.2, 0, base + wallH, -naveD / 2 - 0.1), stone);

  // Bell tower at the front.
  const towerW = 2.5;
  const towerH = 10.6;
  const towerZ = naveD / 2 + 0.25;
  parts.add(box(towerW + 0.4, 1.0, towerW + 0.4, 0, base + 0.1, towerZ), M.stone);
  parts.add(box(towerW, towerH, towerW, 0, base + towerH / 2, towerZ), stone);
  parts.add(box(towerW + 0.25, 0.2, towerW + 0.25, 0, base + towerH - 1.75, towerZ), M.woodDark);
  // Belfry openings.
  for (const f of [-1, 1]) {
    parts.add(box(0.9, 1.35, 0.1, f * 0, base + towerH - 1.0, towerZ + f * (towerW / 2 + 0.03), 0, 0, 0), M.darkVoid);
    parts.add(box(0.1, 1.35, 0.9, f * (towerW / 2 + 0.03), base + towerH - 1.0, towerZ, 0, 0, 0), M.darkVoid);
  }
  // Spire.
  const spireH = 5.6;
  parts.add(cone(2.05, spireH, 0, base + towerH + spireH / 2, towerZ, 4, 0, Math.PI / 4, 0), M.roofDark);
  parts.add(sphere(0.22, 0, base + towerH + spireH + 0.1, towerZ, 1, 1, 1, 8, 6), M.gold);
  parts.add(box(0.1, 1.5, 0.1, 0, base + towerH + spireH + 0.9, towerZ), M.gold);
  parts.add(box(0.8, 0.1, 0.1, 0, base + towerH + spireH + 1.05, towerZ), M.gold);
  // Round window / clock face.
  parts.add(cyl(0.5, 0.5, 0.1, 0, base + 6.0, towerZ + towerW / 2 + 0.04, Math.PI / 2, 0, 0, 20), M.windowFrame);
  parts.add(cyl(0.4, 0.4, 0.12, 0, base + 6.0, towerZ + towerW / 2 + 0.07, Math.PI / 2, 0, 0, 20), M.glass);
  // Door.
  parts.add(box(1.25, 2.4, 0.15, 0, base + 1.2, towerZ + towerW / 2 + 0.07), M.woodDark);
  parts.add(box(0.95, 2.1, 0.1, 0, base + 1.05, towerZ + towerW / 2 + 0.15), M.door);
  // Tall side windows.
  for (const side of [-1, 1]) {
    for (const zz of [-2.8, 0, 2.8]) {
      parts.add(box(0.12, 2.3, 0.85, side * (naveW / 2 + 0.05), base + 2.9, zz), M.stainedGlass);
      parts.add(box(0.16, 2.5, 0.12, side * (naveW / 2 + 0.04), base + 2.9, zz), M.windowFrame);
    }
  }
  group.add(parts.build({ name: 'chapel-mesh' }));
  if (signMaterial) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), signMaterial);
    sign.position.set(0, base + 4.25, towerZ + towerW / 2 + 0.22);
    group.add(sign);
  }
  return { group, radius: 8.5 };
}

// ---------------------------------------------------------------------------
// Team paddock canopy + wooden table.
// ---------------------------------------------------------------------------
export function createTent(M, opts = {}) {
  const { width = 5.2, depth = 4.2, accentMat = M.accent, bannerMaterial = null } = opts;
  const group = new THREE.Group();
  group.name = 'Team Tent';
  const parts = new Parts();
  const h = 2.65;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.add(cyl(0.045, 0.055, h, sx * width / 2, h / 2 + 0.5, sz * depth / 2, 0, 0, 0, 8), M.metalLight);
      parts.add(box(0.22, 0.08, 0.22, sx * width / 2, 0.52, sz * depth / 2), M.metalDark);
    }
  }
  // Pagoda-style canopy.
  const roofBase = 3.05;
  parts.add(box(width + 0.7, 0.12, depth + 0.7, 0, roofBase + 0.25, 0, 0, 0, 0), accentMat);
  parts.add(cone((width + 0.7) * 0.72, 1.15, 0, roofBase + 0.85, 0, 4, 0, Math.PI / 4, 0), accentMat);
  parts.add(box(width, 0.16, 0.1, 0, h + 0.45, depth / 2 + 0.22), accentMat);
  parts.add(box(width, 0.16, 0.1, 0, h + 0.45, -depth / 2 - 0.22), accentMat);
  parts.add(box(0.1, 0.16, depth, width / 2 + 0.22, h + 0.45, 0), accentMat);
  parts.add(box(0.1, 0.16, depth, -width / 2 - 0.22, h + 0.45, 0), accentMat);
  // Table with white cloth and some bottles.
  parts.add(box(width * 0.72, 0.1, 0.85, 0, 1.5, 0.35), M.woodDark);
  parts.add(box(width * 0.73, 0.6, 0.9, 0, 1.2, 0.35), M.cloth);
  for (const sx of [-1, 1]) parts.add(box(0.08, 1.0, 0.7, sx * width * 0.3, 1.0, 0.35), M.metalLight);
  for (let k = 0; k < 6; k++) {
    parts.add(cyl(0.035, 0.045, 0.26, -width * 0.28 + k * width * 0.11, 1.69, 0.3 + (k % 2) * 0.2, 0, 0, 0, 8), k % 2 ? M.bottleBlue : M.bottleLime);
  }
  // Back wall.
  parts.add(box(width * 0.94, 2.1, 0.06, 0, 1.75, -depth / 2 + 0.1), accentMat);
  group.add(parts.build({ name: 'tent-mesh' }));
  if (bannerMaterial) {
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.7, width * 0.7 / 2), bannerMaterial);
    banner.position.set(0, 2.05, -depth / 2 + 0.14);
    group.add(banner);
  }
  return { group, radius: Math.hypot(width, depth) / 2 + 1.4 };
}

// ---------------------------------------------------------------------------
// Team bus for the paddock.
// ---------------------------------------------------------------------------
export function createBus(M, opts = {}) {
  const { accentMat = M.accent, sideMaterial = null } = opts;
  const group = new THREE.Group();
  group.name = 'Team Bus';
  const parts = new Parts();
  const len = 10.2;
  const w = 2.55;
  const bodyH = 2.6;
  const floor = 0.55;
  // Lower body and roof.
  parts.add(box(len, bodyH * 0.62, w, 0, floor + bodyH * 0.31, 0), M.busWhite);
  parts.add(box(len + 0.08, 0.14, w + 0.08, 0, floor + bodyH * 0.62, 0), accentMat);
  // Window band.
  parts.add(box(len - 0.9, bodyH * 0.31, w - 0.03, 0, floor + bodyH * 0.79, 0), M.glass);
  // Roof cap.
  parts.add(box(len - 0.3, 0.16, w - 0.15, 0, floor + bodyH + 0.03, 0), M.busWhite);
  parts.add(box(2.4, 0.28, 1.5, -1.8, floor + bodyH + 0.24, 0), M.accent);
  // Window pillars.
  for (let k = 0; k < 7; k++) {
    parts.add(box(0.12, bodyH * 0.33, w - 0.0, -len / 2 + 0.55 + k * ((len - 1.1) / 6), floor + bodyH * 0.79, 0), M.busWhite);
  }
  // Windscreen and bumpers.
  parts.add(box(0.1, 1.55, w - 0.25, len / 2 + 0.02, floor + 1.38, 0), M.glass);
  parts.add(box(0.2, 0.28, w + 0.05, len / 2 + 0.02, floor + 0.15, 0), M.metalDark);
  parts.add(box(0.2, 0.28, w + 0.05, -len / 2 - 0.02, floor + 0.15, 0), M.metalDark);
  // Wheels.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.add(cyl(0.53, 0.53, 0.3, sx * 3.15, 0.53, sz * (w / 2 - 0.08), Math.PI / 2, 0, 0, 18), M.tire);
      parts.add(cyl(0.28, 0.28, 0.32, sx * 3.15, 0.53, sz * (w / 2 - 0.07), Math.PI / 2, 0, 0, 14), M.metalLight);
    }
  }
  // Door.
  parts.add(box(0.08, 2.0, 0.95, len / 2 - 0.02, floor + 1.25, 0.45), M.metalDark);
  // Side accent stripe.
  parts.add(box(len - 1.2, 0.16, 0.03, 0, floor + 0.7, w / 2 + 0.02), accentMat);
  group.add(parts.build({ name: 'bus-mesh' }));
  if (sideMaterial) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.4), sideMaterial);
    s.position.set(-0.6, floor + 1.7, w / 2 + 0.035);
    group.add(s);
    const s2 = s.clone();
    s2.position.z = -w / 2 - 0.035;
    s2.rotation.y = Math.PI;
    group.add(s2);
  }
  return group;
}

// ---------------------------------------------------------------------------
// Instanced crowd. Spots are world-space sit/stand positions.
// ---------------------------------------------------------------------------
const SHIRT_COLORS = [
  0xe23a3a, 0xf2c230, 0x2d7fe0, 0xf5f1e6, 0x25b58a, 0xff7a2f, 0x7b4bd6, 0xe97aa5, 0x1e2731,
];
const SKIN_COLORS = [0xe8b996, 0xd19a72, 0xb57e58, 0x8c5c3e, 0x5d3a28];
const HAIR_COLORS = [0x1a1411, 0x39281d, 0x5b3e25, 0x8b6a3e, 0x2b2b2b, 0xb99a6b];

export function createCrowd(spots) {
  const group = new THREE.Group();
  group.name = 'Crowd';
  if (!spots.length) return group;
  const rng = mulberry32(9781);

  const bodyGeo = new THREE.CapsuleGeometry(0.18, 0.72, 4, 8);
  const headGeo = new THREE.SphereGeometry(0.13, 10, 8);
  const hairGeo = new THREE.SphereGeometry(0.135, 10, 6, 0, TAU, 0, Math.PI * 0.55);
  const armGeo = new THREE.CylinderGeometry(0.042, 0.05, 0.56, 6);
  armGeo.translate(0, 0.28, 0);

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
  const armMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });

  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, spots.length);
  const heads = new THREE.InstancedMesh(headGeo, headMat, spots.length);
  const hairs = new THREE.InstancedMesh(hairGeo, hairMat, spots.length);
  const cheering = spots.filter((s) => s.cheer);
  const arms = new THREE.InstancedMesh(armGeo, armMat, cheering.length * 2);

  const dummy = new THREE.Object3D();
  const local = new THREE.Object3D();
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  let armCount = 0;

  const setLocal = (x, y, z, rx = 0, ry = 0, rz = 0) => {
    local.position.set(x, y, z);
    local.rotation.set(rx, ry, rz);
    local.scale.set(1, 1, 1);
    local.updateMatrix();
  };
  const place = (mesh, index) => {
    matrix.multiplyMatrices(dummy.matrix, local.matrix);
    mesh.setMatrixAt(index, matrix);
  };

  spots.forEach((spot, i) => {
    const s = spot.scale || 1;
    const seated = !!spot.seated;
    dummy.position.set(spot.x, spot.y, spot.z);
    dummy.rotation.set(0, spot.yaw || 0, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();

    // Body.
    setLocal(0, seated ? 0.48 : 0.7, 0, seated ? 0.12 : 0, 0, 0);
    place(bodies, i);
    const shirtIdx = typeof spot.shirt === 'number' ? spot.shirt : Math.floor(rng() * SHIRT_COLORS.length);
    bodies.setColorAt(i, color.setHex(SHIRT_COLORS[shirtIdx % SHIRT_COLORS.length]));

    // Head.
    setLocal(0, seated ? 1.1 : 1.38, seated ? 0.04 : 0, 0, 0, 0);
    place(heads, i);
    const skinIdx = typeof spot.skin === 'number' ? spot.skin : Math.floor(rng() * SKIN_COLORS.length);
    const skinHex = SKIN_COLORS[skinIdx % SKIN_COLORS.length];
    heads.setColorAt(i, color.setHex(skinHex));

    // Hair.
    setLocal(0, seated ? 1.15 : 1.43, seated ? 0.035 : -0.008, 0.08, 0, 0);
    place(hairs, i);
    hairs.setColorAt(i, color.setHex(HAIR_COLORS[Math.floor(rng() * HAIR_COLORS.length)]));
  });

  // Raised arms for cheering fans.
  cheering.forEach((spot) => {
    const s = spot.scale || 1;
    dummy.position.set(spot.x, spot.y, spot.z);
    dummy.rotation.set(0, spot.yaw || 0, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    const seated = !!spot.seated;
    const skinIdx = typeof spot.skin === 'number' ? spot.skin : Math.floor(rng() * SKIN_COLORS.length);
    const armY = seated ? 0.95 : 1.16;
    for (const side of [-1, 1]) {
      const swing = 0.18 + rng() * 0.28;
      setLocal(side * 0.25, armY, 0.02, -0.1 + (rng() - 0.5) * 0.2, 0, -side * (0.3 + swing));
      place(arms, armCount);
      arms.setColorAt(armCount, color.setHex(SKIN_COLORS[skinIdx % SKIN_COLORS.length]));
      armCount++;
    }
  });

  for (const mesh of [bodies, heads, hairs, arms]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}
