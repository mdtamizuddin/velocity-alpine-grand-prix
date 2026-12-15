import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WHEEL_RADIUS } from './config.js';
import { beam, box, cyl, sphere, tube, Parts } from './props.js';
import { createBibTexture } from './textures.js';
import { clamp, damp } from './utils.js';

const UP = new THREE.Vector3(0, 1, 0);
const REAR_Z = -0.5;
const FRONT_Z = 0.52;
const AXLE_Y = 0.345;
const BB = { x: 0, y: 0.3, z: -0.07 };
const CRANK_R = 0.17;
const PELVIS = { y: 1.055, z: -0.225 };

const TORSO_BASE_LEN = 0.596;
const THIGH_BASE_LEN = 0.422;
const CALF_BASE_LEN = 0.41;
const UPPER_ARM_BASE_LEN = 0.294;
const FOREARM_BASE_LEN = 0.296;

function mergeGeo(list) {
  const nonIndexed = list.map((g) => (g.index ? g.toNonIndexed() : g));
  return mergeGeometries(nonIndexed, false);
}

function makeMesh(geos, material, opts = {}) {
  const merged = mergeGeo(geos);
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = opts.cast ?? true;
  mesh.receiveShadow = opts.receive ?? false;
  if (opts.name) mesh.name = opts.name;
  return mesh;
}

function setSegment(mesh, a, b, baseLen, sx = 1, sy = 1, sz = 1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz) || 0.0001;
  mesh.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5);
  mesh.quaternion.setFromUnitVectors(UP, tempDir.set(dx / len, dy / len, dz / len));
  mesh.scale.set(sx, (len / baseLen) * sy, sz);
}
const tempDir = new THREE.Vector3();

function buildWheel(mats, wheelDepth, isFront) {
  const group = new THREE.Group();
  group.name = isFront ? 'front-wheel' : 'rear-wheel';

  // Tyre.
  const tireGeo = new THREE.TorusGeometry(WHEEL_RADIUS - 0.024, 0.024, 8, 36);
  tireGeo.rotateY(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, mats.tire);
  tire.castShadow = true;
  group.add(tire);

  // Deep-section rim ring.
  const rimTube = Math.max(0.013, wheelDepth / 2);
  const rimCenter = 0.299 - rimTube;
  const rimGeo = new THREE.TorusGeometry(rimCenter, rimTube, 6, 36);
  rimGeo.rotateY(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, mats.rim);
  rim.castShadow = true;
  group.add(rim);

  // Hub, spokes, brake rotor and valve.
  const hardware = [];
  hardware.push(cyl(0.031, 0.031, 0.11, 0, 0, 0, 0, 0, Math.PI / 2, 14));
  hardware.push(cyl(0.044, 0.044, 0.04, 0, 0, 0, 0, 0, Math.PI / 2, 14));
  const spokes = 20;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + (i % 2 ? 0.15 : 0);
    const hubR = 0.04;
    const rimR = rimCenter - rimTube + 0.012;
    const xoff = i % 2 === 0 ? 0.038 : -0.038;
    hardware.push(
      beam(
        [xoff, Math.cos(a) * hubR, Math.sin(a) * hubR],
        [xoff * 0.25, Math.cos(a) * rimR, Math.sin(a) * rimR],
        0.0018,
        4
      )
    );
  }
  // Disc-brake rotor on the non-drive side.
  hardware.push(cyl(0.088, 0.088, 0.006, -0.05, 0, 0, 0, 0, Math.PI / 2, 22));
  hardware.push(cyl(0.04, 0.04, 0.02, -0.05, 0, 0, 0, 0, Math.PI / 2, 12));
  // Valve stem.
  hardware.push(box(0.008, 0.05, 0.008, 0.0, rimCenter - rimTube - 0.02, 0));
  const hw = makeMesh(hardware, mats.spoke, { name: 'wheel-hardware' });
  group.add(hw);

  return group;
}

export function createRiderModel(spec, opts = {}) {
  const number = opts.number ?? 7;
  const accentCss = opts.accentCss ?? '#d4ff3f';
  const primary = spec.primary;
  const secondary = spec.secondary;
  const accent = spec.accent;
  const skin = spec.skin ?? 0xc98e66;
  const wheelDepth = spec.wheelDepth ?? 0.045;
  const torsoSpec = spec.torso ?? { shoulderY: 1.39, shoulderZ: 0.19, headY: 0.18, headZ: 0.055 };
  const style = spec.frameStyle || 'aero';

  // --- Materials ----------------------------------------------------------
  const phys = (o) => new THREE.MeshPhysicalMaterial(o);
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const mats = {
    frame: phys({ color: primary, metalness: 0.34, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.3 }),
    secondary: phys({ color: secondary, metalness: 0.26, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.16, envMapIntensity: 1.1 }),
    accent: std({ color: accent, roughness: 0.45, metalness: 0.08 }),
    carbon: std({ color: 0x111418, roughness: 0.36, metalness: 0.52 }),
    metal: std({ color: 0xb7bec6, roughness: 0.28, metalness: 0.86 }),
    rim: std({ color: 0x15181d, roughness: 0.27, metalness: 0.56 }),
    tire: std({ color: 0x08090a, roughness: 0.93 }),
    spoke: std({ color: 0xa8afb6, roughness: 0.3, metalness: 0.85 }),
    saddle: std({ color: spec.saddle ?? 0x0b0d10, roughness: 0.66 }),
    tape: std({ color: spec.tape ?? 0x0c1117, roughness: 0.88 }),
    skin: std({ color: skin, roughness: 0.72 }),
    jersey: std({ color: primary, roughness: 0.78 }),
    jersey2: std({ color: secondary, roughness: 0.78 }),
    shorts: std({ color: 0x0f1217, roughness: 0.84 }),
    helmet: phys({ color: primary, roughness: 0.28, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.25 }),
    helmetStripe: std({ color: accent, roughness: 0.42 }),
    glove: std({ color: 0x0d1014, roughness: 0.82 }),
    shoe: std({ color: accent, roughness: 0.42, metalness: 0.08 }),
    sock: std({ color: 0xf2f0e8, roughness: 0.9 }),
    lens: phys({ color: 0x090b0f, roughness: 0.06, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.03 }),
    redLight: std({ color: 0x340304, emissive: 0xff2f2f, emissiveIntensity: 2.6, roughness: 0.4 }),
    bottle: std({ color: accent, roughness: 0.4 }),
  };

  // --- Root groups --------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'rider-model';
  const leanGroup = new THREE.Group();
  group.add(leanGroup);
  const bikeGroup = new THREE.Group();
  const riderGroup = new THREE.Group();
  leanGroup.add(bikeGroup, riderGroup);

  // ======================================================================
  // BICYCLE
  // ======================================================================
  const frameGeos = [];
  const secondaryGeos = [];
  const carbonGeos = [];
  const metalGeos = [];

  const headTop = [0, 0.95, 0.4];
  const headBottom = [0, 0.748, 0.438];
  const seatCluster = [0, 0.855, -0.245];

  // Main triangle.
  frameGeos.push(beam(seatCluster, headTop, 0.019, 10));
  frameGeos.push(beam(headBottom, [BB.x, BB.y, BB.z], 0.029, 12));
  frameGeos.push(beam([BB.x, BB.y, BB.z], seatCluster, 0.02, 10));
  frameGeos.push(beam(headBottom, headTop, 0.024, 12));
  // Aero head tube collar and BB shell.
  frameGeos.push(cyl(0.034, 0.034, 0.055, 0, 0.915, 0.405, 0.34, 0, 0, 12));
  frameGeos.push(cyl(0.036, 0.036, 0.14, BB.x, BB.y, BB.z, 0, 0, Math.PI / 2, 14));
  if (style === 'aero') {
    frameGeos.push(beam([0.02, 0.6, 0.295], [-0.02, 0.47, 0.11], 0.013, 8));
  }

  // Stays, fork and seatpost.
  for (const s of [-1, 1]) {
    secondaryGeos.push(beam([s * 0.045, BB.y, BB.z], [s * 0.062, AXLE_Y, REAR_Z], 0.012, 8));
    secondaryGeos.push(beam([s * 0.025, 0.845, -0.245], [s * 0.062, AXLE_Y, REAR_Z], 0.0095, 8));
    secondaryGeos.push(beam([s * 0.035, 0.752, 0.437], [s * 0.062, AXLE_Y, FRONT_Z], 0.0125, 8));
  }
  secondaryGeos.push(beam([-0.04, 0.748, 0.438], [0.04, 0.748, 0.438], 0.021, 10));
  carbonGeos.push(beam(seatCluster, [0, 0.985, -0.28], 0.0125, 10));
  carbonGeos.push(cyl(0.021, 0.021, 0.03, 0, 0.955, 0.415, 0, 0, 0, 10));
  // Stem.
  carbonGeos.push(beam(headTop, [0, 1.004, 0.51], 0.015, 10));
  carbonGeos.push(box(0.075, 0.03, 0.055, 0, 1.004, 0.515, 0, 0, 0));
  // Seatpost clamp and saddle rails.
  metalGeos.push(box(0.045, 0.02, 0.055, 0, 0.975, -0.278, 0, 0, 0));

  // Brake calipers.
  carbonGeos.push(box(0.035, 0.07, 0.045, 0.05, 0.761, 0.475, 0, 0, 0));
  carbonGeos.push(box(0.035, 0.065, 0.05, -0.05, 0.33, -0.465, 0, 0, 0));

  // Dropped handlebar.
  const barGeos = [];
  for (const s of [-1, 1]) {
    barGeos.push(
      tube(
        [
          [0, 1.004, 0.505],
          [s * 0.1, 1.004, 0.512],
          [s * 0.2, 1.004, 0.52],
          [s * 0.225, 0.994, 0.568],
          [s * 0.228, 0.94, 0.604],
          [s * 0.228, 0.878, 0.596],
          [s * 0.228, 0.852, 0.52],
          [s * 0.228, 0.856, 0.452],
        ],
        0.0145,
        26,
        7
      )
    );
    // Brake hood and lever.
    carbonGeos.push(sphere(0.024, s * 0.218, 1.008, 0.582, 0.85, 1.12, 1.3, 10, 7));
    carbonGeos.push(beam([s * 0.23, 0.995, 0.6], [s * 0.23, 0.925, 0.63], 0.007, 6));
  }
  barGeos.push(beam([-0.2, 1.004, 0.52], [0.2, 1.004, 0.52], 0.0145, 9));
  const barsMesh = makeMesh(barGeos, mats.tape, { name: 'handlebar' });
  bikeGroup.add(barsMesh);

  // Saddle.
  const saddleGeos = [
    sphere(0.07, 0, 1.002, -0.305, 1.08, 0.36, 1.25, 12, 8),
    sphere(0.04, 0, 0.996, -0.19, 0.82, 0.52, 1.9, 10, 6),
  ];
  const saddleMesh = makeMesh(saddleGeos, mats.saddle, { name: 'saddle' });
  bikeGroup.add(saddleMesh);
  // Saddle rails.
  carbonGeos.push(beam([-0.035, 0.977, -0.32], [0.035, 0.977, -0.32], 0.006, 5));
  carbonGeos.push(beam([-0.025, 0.973, -0.3], [0, 0.972, -0.24], 0.006, 5));
  carbonGeos.push(beam([0.025, 0.973, -0.3], [0, 0.972, -0.24], 0.006, 5));

  // Rear light under the saddle.
  const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.05, 0.022), mats.redLight);
  tailLight.position.set(0, 0.93, -0.325);
  bikeGroup.add(tailLight);

  // Bottle on the down tube.
  const bottleGeos = [cyl(0.034, 0.034, 0.21, 0, 0.582, 0.135, 0.82, 0, 0, 12)];
  bottleGeos.push(cyl(0.022, 0.026, 0.05, 0, 0.665, 0.212, 0.82, 0, 0, 10));
  bottleGeos.push(sphere(0.03, 0, 0.692, 0.236, 1, 0.7, 1, 8, 6));
  const bottleMesh = makeMesh(bottleGeos, mats.bottle, { name: 'bottle' });
  bikeGroup.add(bottleMesh);
  carbonGeos.push(cyl(0.039, 0.039, 0.18, 0, 0.582, 0.135, 0.82, 0, 0, 10, true));
  // Crank sensor / cadence pod on the chainstay.
  carbonGeos.push(box(0.03, 0.025, 0.075, 0.075, 0.31, -0.38, 0, 0, 0));

  // Frame, stays, carbon parts.
  bikeGroup.add(makeMesh(frameGeos, mats.frame, { name: 'frame' }));
  bikeGroup.add(makeMesh(secondaryGeos, mats.secondary, { name: 'frame-stays' }));
  bikeGroup.add(makeMesh(carbonGeos, mats.carbon, { name: 'frame-carbon' }));
  if (metalGeos.length) bikeGroup.add(makeMesh(metalGeos, mats.metal, { name: 'frame-hardware', cast: false }));

  // Wheels.
  const rearWheel = buildWheel(mats, wheelDepth, false);
  rearWheel.position.set(0, AXLE_Y, REAR_Z);
  const frontWheel = buildWheel(mats, wheelDepth, true);
  frontWheel.position.set(0, AXLE_Y, FRONT_Z);
  bikeGroup.add(rearWheel, frontWheel);

  // Cassette on the rear wheel (drive side = +X).
  const cassetteGeos = [];
  for (let i = 0; i < 5; i++) {
    cassetteGeos.push(cyl(0.075 - i * 0.011, 0.075 - i * 0.011, 0.006, 0.061 + i * 0.008, 0, 0, 0, 0, Math.PI / 2, 16));
  }
  const cassette = makeMesh(cassetteGeos, mats.metal, { name: 'cassette', cast: false });
  cassette.position.set(0, AXLE_Y, REAR_Z);
  bikeGroup.add(cassette);

  // Chain.
  const chainGeos = [
    beam([0.078, BB.y + 0.102, BB.z], [0.07, AXLE_Y + 0.074, REAR_Z], 0.0035, 5),
    beam([0.078, BB.y - 0.102, BB.z], [0.07, AXLE_Y - 0.074, REAR_Z], 0.0035, 5),
  ];
  const chainMesh = makeMesh(chainGeos, mats.carbon, { name: 'chain', cast: false });
  bikeGroup.add(chainMesh);

  // Crankset.
  const crankGroup = new THREE.Group();
  crankGroup.position.set(BB.x, BB.y, BB.z);
  bikeGroup.add(crankGroup);
  const crankArmGeos = [
    box(0.024, CRANK_R, 0.034, 0.078, CRANK_R / 2, 0, 0, 0, 0),
    box(0.024, CRANK_R, 0.034, -0.078, -CRANK_R / 2, 0, 0, 0, 0),
    cyl(0.026, 0.026, 0.17, 0, 0, 0, 0, 0, Math.PI / 2, 12),
  ];
  crankGroup.add(makeMesh(crankArmGeos, mats.metal, { name: 'crank-arms' }));
  const chainringGeos = [];
  const ring = new THREE.TorusGeometry(0.1, 0.009, 6, 28);
  ring.rotateY(Math.PI / 2);
  ring.translate(0.083, 0, 0);
  chainringGeos.push(ring);
  const innerRing = new THREE.TorusGeometry(0.063, 0.006, 6, 22);
  innerRing.rotateY(Math.PI / 2);
  innerRing.translate(0.083, 0, 0);
  chainringGeos.push(innerRing);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    chainringGeos.push(
      beam([0.083, 0, 0], [0.083, Math.cos(a) * 0.1, Math.sin(a) * 0.1], 0.0055, 5)
    );
  }
  crankGroup.add(makeMesh(chainringGeos, mats.metal, { name: 'chainring', cast: false }));

  // Pedals stay level while the cranks rotate.
  const pedalGeos = [
    box(0.105, 0.02, 0.09, 0, 0, 0, 0, 0, 0),
    box(0.02, 0.026, 0.094, 0, 0, 0.008, 0, 0, 0.5),
    box(0.02, 0.026, 0.094, 0, 0, -0.008, 0, 0, -0.5),
  ];
  const pedalRight = new THREE.Mesh(mergeGeo(pedalGeos), mats.carbon);
  pedalRight.position.set(0.135, CRANK_R, 0);
  const pedalLeft = new THREE.Mesh(mergeGeo(pedalGeos), mats.carbon);
  pedalLeft.position.set(-0.135, -CRANK_R, 0);
  crankGroup.add(pedalRight, pedalLeft);

  // ======================================================================
  // RIDER
  // ======================================================================
  const hipY = PELVIS.y;
  const hipZ = PELVIS.z;
  const shoulderY = torsoSpec.shoulderY;
  const shoulderZ = torsoSpec.shoulderZ;
  const torsoLen = Math.hypot(shoulderY - hipY, shoulderZ - hipZ);

  // Torso.
  const torsoGeo = new THREE.CapsuleGeometry(0.158, 0.28, 6, 16);
  const torso = new THREE.Mesh(torsoGeo, mats.jersey);
  torso.castShadow = true;
  torso.name = 'torso';
  riderGroup.add(torso);

  // Race number bib on the back.
  const bibTex = createBibTexture(number, accentCss);
  bibTex.anisotropy = Math.min(4, opts.anisotropy || 4);
  const bibMat = new THREE.MeshStandardMaterial({
    map: bibTex,
    roughness: 0.82,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const bib = new THREE.Mesh(new THREE.PlaneGeometry(0.235, 0.245), bibMat);
  bib.position.set(0, -0.072, -0.159);
  bib.rotation.y = Math.PI;
  bib.scale.set(1 / 1.05, TORSO_BASE_LEN / torsoLen, 1 / 0.82);
  bib.castShadow = false;
  torso.add(bib);

  // Pelvis / bib shorts.
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), mats.shorts);
  pelvis.scale.set(1.12, 0.78, 0.92);
  pelvis.position.set(0, hipY - 0.015, hipZ + 0.005);
  pelvis.castShadow = true;
  riderGroup.add(pelvis);

  // Head, helmet and sunglasses.
  const headGroup = new THREE.Group();
  riderGroup.add(headGroup);
  {
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.092, 18, 14), mats.skin);
    skull.scale.set(0.9, 1.06, 1.0);
    skull.castShadow = true;
    headGroup.add(skull);
    // Nose and ears.
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), mats.skin);
    nose.position.set(0, -0.008, 0.093);
    nose.scale.set(0.85, 1.25, 1.1);
    headGroup.add(nose);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), mats.skin);
      ear.position.set(s * 0.086, 0.0, 0.0);
      ear.scale.set(0.5, 1, 0.8);
      headGroup.add(ear);
    }
    // Helmet shell (open at the bottom).
    const helmetGeo = new THREE.SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.63);
    const helmet = new THREE.Mesh(helmetGeo, mats.helmet);
    helmet.scale.set(0.112, 0.108, 0.144);
    helmet.position.set(0, 0.036, -0.012);
    helmet.castShadow = true;
    headGroup.add(helmet);
    // Center racing stripe.
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.012, 0.2), mats.helmetStripe);
    stripe.position.set(0, 0.143, -0.012);
    stripe.rotation.x = 0.06;
    headGroup.add(stripe);
    // Vents.
    for (const vx of [-0.058, -0.03, 0.03, 0.058]) {
      const surf = 0.036 + 0.108 * Math.sqrt(Math.max(0.05, 1 - (vx / 0.112) ** 2));
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.009, 0.155), mats.carbon);
      vent.position.set(vx, surf - 0.001, -0.015);
      vent.rotation.x = 0.055;
      headGroup.add(vent);
    }
    // Sunglasses.
    for (const s of [-1, 1]) {
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.038, 0.028), mats.lens);
      lens.position.set(s * 0.039, 0.008, 0.08);
      lens.rotation.y = s * -0.24;
      headGroup.add(lens);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.01, 0.12), mats.lens);
      temple.position.set(s * 0.081, 0.014, 0.025);
      headGroup.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.011, 0.018), mats.lens);
    bridge.position.set(0, 0.02, 0.09);
    headGroup.add(bridge);
    // Helmet straps.
    for (const s of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.11, 0.012), mats.carbon);
      strap.position.set(s * 0.082, -0.035, 0.022);
      strap.rotation.z = s * 0.16;
      headGroup.add(strap);
    }
    // Mouth.
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.006, 0.01), mats.carbon);
    mouth.position.set(0, -0.045, 0.081);
    headGroup.add(mouth);
  }

  // Arms.
  const armGeosUpper = new THREE.CapsuleGeometry(0.047, 0.2, 4, 10);
  const armGeosFore = new THREE.CapsuleGeometry(0.038, 0.22, 4, 10);
  const upperArms = [0, 1].map(() => {
    const m = new THREE.Mesh(armGeosUpper, mats.jersey2);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  const foreArms = [0, 1].map(() => {
    const m = new THREE.Mesh(armGeosFore, mats.skin);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  // Gloved hands stay locked on the brake hoods.
  const hands = new THREE.Mesh(
    mergeGeo([
      sphere(0.048, 0.212, 1.025, 0.575, 0.9, 0.9, 1.1, 10, 7),
      sphere(0.048, -0.212, 1.025, 0.575, 0.9, 0.9, 1.1, 10, 7),
    ]),
    mats.glove
  );
  hands.castShadow = true;
  riderGroup.add(hands);

  // Legs.
  const thighGeo = new THREE.CapsuleGeometry(0.066, 0.29, 5, 11);
  const calfGeo = new THREE.CapsuleGeometry(0.05, 0.31, 5, 10);
  const thighs = [0, 1].map(() => {
    const m = new THREE.Mesh(thighGeo, mats.shorts);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  const calves = [0, 1].map(() => {
    const m = new THREE.Mesh(calfGeo, mats.skin);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  const knees = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.059, 10, 8), mats.skin);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  const sockGeo = new THREE.CylinderGeometry(0.047, 0.053, 0.14, 10);
  const socks = [0, 1].map(() => {
    const m = new THREE.Mesh(sockGeo, mats.sock);
    riderGroup.add(m);
    return m;
  });
  const shoeCapsule = new THREE.CapsuleGeometry(0.043, 0.13, 4, 10);
  shoeCapsule.rotateX(Math.PI / 2);
  const shoes = [0, 1].map(() => {
    const m = new THREE.Mesh(shoeCapsule, mats.shoe);
    m.castShadow = true;
    riderGroup.add(m);
    return m;
  });
  const soles = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.022, 0.215), mats.carbon);
    m.castShadow = false;
    riderGroup.add(m);
    return m;
  });

  // ======================================================================
  // ANIMATION
  // ======================================================================
  let wheelAngle = 0;
  let crankAngle = 0;
  let idleTime = 0;
  const rb = new THREE.Vector3(0, 0, 0);
  const hipPoint = { x: 0, y: 0, z: 0 };
  const shoulderPoint = { x: 0, y: 0, z: 0 };
  const handPoint = { x: 0, y: 0, z: 0 };
  const elbowPoint = { x: 0, y: 0, z: 0 };
  const kneePoint = { x: 0, y: 0, z: 0 };
  const footPoint = { x: 0, y: 0, z: 0 };
  const kneeA = { x: 0, y: 0, z: 0 };
  const kneeB = { x: 0, y: 0, z: 0 };
  const pedPoint = { x: 0, y: 0, z: 0 };

  function poseLeg(sideIndex, sideSign, theta, sprintBob) {
    // Pedal position in bike coordinates.
    pedPoint.x = sideSign * 0.128;
    pedPoint.y = BB.y + Math.cos(theta) * CRANK_R;
    pedPoint.z = BB.z + Math.sin(theta) * CRANK_R;
    // Rider-local coordinates (riderGroup may bob/sway).
    const hx = sideSign * 0.1;
    hipPoint.x = hx - rb.x;
    hipPoint.y = hipY + 0.005 - rb.y;
    hipPoint.z = hipZ + 0.015 - rb.z;
    footPoint.x = sideSign * 0.108 - rb.x;
    footPoint.y = pedPoint.y + 0.045 - rb.y;
    footPoint.z = pedPoint.z + 0.018 - rb.z;

    // Two-bone IK in the bike's vertical plane.
    const dy = footPoint.y - hipPoint.y;
    const dz = footPoint.z - hipPoint.z;
    let d = Math.hypot(dy, dz);
    const L1 = 0.425;
    const L2 = 0.435;
    d = clamp(d, Math.abs(L1 - L2) + 0.01, L1 + L2 - 0.006);
    const uy = dy / (Math.hypot(dy, dz) || 1);
    const uz = dz / (Math.hypot(dy, dz) || 1);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    // Knee bends forward (+Z) and slightly upward.
    const ky = hipPoint.y + uy * a + uz * h;
    const kz = hipPoint.z + uz * a - uy * h;
    kneePoint.x = hipPoint.x + (footPoint.x - hipPoint.x) * 0.45;
    kneePoint.y = ky;
    kneePoint.z = kz;

    // If the clamped distance differs from the real one, project the foot
    // back toward the hip so the shin never stretches unnaturally.
    const actualD = Math.hypot(footPoint.y - hipPoint.y, footPoint.z - hipPoint.z) || 1;
    if (actualD > L1 + L2 - 0.006) {
      const k = (L1 + L2 - 0.006) / actualD;
      footPoint.y = hipPoint.y + (footPoint.y - hipPoint.y) * k;
      footPoint.z = hipPoint.z + (footPoint.z - hipPoint.z) * k;
    }

    setSegment(thighs[sideIndex], hipPoint, kneePoint, THIGH_BASE_LEN);
    setSegment(calves[sideIndex], kneePoint, footPoint, CALF_BASE_LEN);
    knees[sideIndex].position.set(
      kneePoint.x + rb.x,
      kneePoint.y + rb.y,
      kneePoint.z + rb.z
    );

    // Sock sits over the lower shin.
    const st = 0.78;
    const sockA = {
      x: kneePoint.x + (footPoint.x - kneePoint.x) * st,
      y: kneePoint.y + (footPoint.y - kneePoint.y) * st,
      z: kneePoint.z + (footPoint.z - kneePoint.z) * st,
    };
    const sockB = {
      x: kneePoint.x + (footPoint.x - kneePoint.x) * 0.97,
      y: kneePoint.y + (footPoint.y - kneePoint.y) * 0.97,
      z: kneePoint.z + (footPoint.z - kneePoint.z) * 0.97,
    };
    setSegment(socks[sideIndex], sockA, sockB, 0.14);

    // Shoe sits on the pedal.
    shoes[sideIndex].position.set(sideSign * 0.125 - rb.x, pedPoint.y + 0.056 - rb.y, pedPoint.z + 0.035 - rb.z);
    shoes[sideIndex].rotation.x = Math.sin(theta) * 0.18;
    shoes[sideIndex].rotation.z = 0;
    soles[sideIndex].position.set(sideSign * 0.125 - rb.x, pedPoint.y + 0.016 - rb.y, pedPoint.z + 0.035 - rb.z);
    soles[sideIndex].rotation.x = Math.sin(theta) * 0.18;
  }

  function update(dt, state = {}) {
    const speed = Math.max(0, state.speed || 0);
    const pedaling = !!state.pedaling;
    const sprinting = !!state.sprinting && pedaling;
    idleTime += dt;

    // Wheels spin with ground speed.
    wheelAngle += (speed / WHEEL_RADIUS) * dt * (state.wheelSpin ?? 1);
    rearWheel.rotation.x = wheelAngle;
    frontWheel.rotation.x = wheelAngle;

    // Drivetrain only turns while the rider is pedalling (freewheel otherwise).
    if (pedaling) {
      const cadence = Math.max(2.2, speed * 0.72);
      crankAngle += cadence * dt;
    } else if (speed < 0.05 && !state.ghost) {
      // Idle; keep the cranks still.
    }
    crankGroup.rotation.x = crankAngle;
    pedalRight.rotation.x = -crankAngle;
    pedalLeft.rotation.x = -crankAngle;

    // Subtle body motion: breathing at rest, rocking out of the saddle in a sprint.
    const breathe = speed < 0.3 && !pedaling ? Math.sin(idleTime * 1.7) * 0.007 : 0;
    const sprintBob = sprinting ? 1 : 0;
    const stride = pedaling ? Math.sin(crankAngle) : 0;
    const targetX = sprinting ? stride * 0.024 : stride * 0.004;
    const targetY = sprinting ? 0.034 + Math.sin(crankAngle * 2) * 0.007 : (pedaling ? Math.sin(crankAngle * 2) * 0.004 : 0);
    const targetZ = state.braking ? -0.02 : sprinting ? 0.018 : 0;
    const k = 1 - Math.exp(-14 * dt);
    rb.x += (targetX - rb.x) * k;
    rb.y += (targetY - rb.y) * k;
    rb.z += (targetZ - rb.z) * k;
    riderGroup.position.copy(rb);

    // Torso.
    const sy = shoulderY + breathe - (sprinting ? 0.012 : 0) + Math.sin(crankAngle * 2) * (pedaling ? 0.004 : 0);
    const sz = shoulderZ + (sprinting ? 0.028 : 0);
    shoulderPoint.x = 0;
    shoulderPoint.y = sy - rb.y;
    shoulderPoint.z = sz - rb.z;
    hipPoint.x = -rb.x;
    hipPoint.y = hipY - rb.y;
    hipPoint.z = hipZ - rb.z;
    setSegment(torso, hipPoint, shoulderPoint, TORSO_BASE_LEN, 1.05, 1, 0.82);

    // Head follows the shoulders and looks up the road.
    const headPosX = 0.0;
    const headPosY = sy + torsoSpec.headY + Math.sin(crankAngle * 2 + 0.4) * (pedaling ? 0.003 : 0);
    const headPosZ = sz + torsoSpec.headZ;
    headGroup.position.set(headPosX - rb.x * 0.4, headPosY - rb.y, headPosZ - rb.z);
    headGroup.rotation.x = -0.42 + (sprinting ? 0.1 : 0) + (speed < 0.3 && !pedaling ? Math.sin(idleTime * 0.7) * 0.05 : 0);
    headGroup.rotation.y = (state.steer || 0) * 0.16 + Math.sin(idleTime * 0.32) * (speed < 0.3 && !pedaling ? 0.12 : 0);
    headGroup.rotation.z = sprinting ? stride * 0.045 : 0;

    // Arms bridge from moving shoulders to fixed brake hoods.
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1;
      const S = {
        x: s * 0.19 - rb.x,
        y: sy - 0.038 - rb.y,
        z: sz + 0.018 - rb.z,
      };
      const H = {
        x: s * 0.212 - rb.x * 0.5,
        y: 1.03 - rb.y * 0.4,
        z: 0.575 - rb.z * 0.5,
      };
      elbowPoint.x = S.x + s * 0.082 + (H.x - S.x) * 0.24;
      elbowPoint.y = (S.y + H.y) * 0.5 - 0.035 + (sprinting ? 0.01 : 0);
      elbowPoint.z = S.z + (H.z - S.z) * 0.42 - 0.018;
      setSegment(upperArms[i], S, elbowPoint, UPPER_ARM_BASE_LEN);
      setSegment(foreArms[i], elbowPoint, H, FOREARM_BASE_LEN);
    }
    hands.position.set(-rb.x * 0.5, -rb.y * 0.4, -rb.z * 0.5);

    // Legs.
    poseLeg(0, 1, crankAngle, sprintBob);
    poseLeg(1, -1, crankAngle + Math.PI, sprintBob);
  }

  function dispose() {
    const matsSet = new Set(Object.values(mats));
    matsSet.add(bibMat);
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && matsSet.has(o.material)) {
        // Shared material instances are disposed once through the set below.
      }
    });
    for (const m of matsSet) {
      if (m.map) m.map.dispose();
      m.dispose();
    }
  }

  // Initial pose.
  update(0.016, { speed: 0, pedaling: false, sprinting: false, steer: 0 });

  return {
    group,
    leanGroup,
    bikeGroup,
    riderGroup,
    update,
    dispose,
    setVisible(v) {
      group.visible = v;
    },
    crankAngle: () => crankAngle,
  };
}
