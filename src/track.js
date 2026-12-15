import * as THREE from 'three';
import { CHECKPOINTS, ROAD_HALF } from './config.js';
import { angleDelta, clamp, lerp, lerpAngle } from './utils.js';

// A sweeping alpine road circuit: fast start straight, downhill right-hander,
// a flowing valley section, a tight lakeside hairpin, a technical climb and a
// quick final chicane back onto the start/finish straight.
// [x, elevation, z]
export const TRACK_POINTS = [
  [-22, 0.0, 150],
  [45, 0.25, 150.5],
  [110, 0.45, 147.5],
  [160, 0.1, 125],
  [188, -1.4, 82],
  [196, -3.2, 30],
  [188, -4.8, -18],
  [160, -6.0, -55],
  [118, -6.6, -78],
  [75, -6.9, -85],
  [48, -7.0, -105],
  [25, -7.0, -135],
  [-10, -6.4, -158],
  [-45, -5.7, -152],
  [-62, -4.7, -125],
  [-62, -3.5, -92],
  [-40, -2.3, -68],
  [0, -0.8, -56],
  [38, 1.4, -36],
  [55, 3.2, -4],
  [52, 4.8, 38],
  [32, 5.5, 72],
  [-4, 5.2, 92],
  [-48, 4.2, 98],
  [-88, 3.0, 106],
  [-112, 1.8, 128],
  [-110, 0.6, 150],
  [-82, 0.2, 158],
  [-48, 0.0, 155],
];

export const LAKE_CENTER = { x: 128, z: 30 };
export const LAKE_RADII = { x: 41, z: 54 };
export const LAKE_WATER_Y = -7.25;

const SAMPLES = 1100;
const mod = (i, n) => ((i % n) + n) % n;

function circularSmooth(arr, radius, passes = 1) {
  const n = arr.length;
  let src = arr;
  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(n);
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += src[mod(k, n)];
    const win = radius * 2 + 1;
    for (let i = 0; i < n; i++) {
      out[i] = sum / win;
      sum += src[mod(i + radius + 1, n)] - src[mod(i - radius, n)];
    }
    src = out;
  }
  return src;
}

export class Track {
  constructor() {
    this.points = TRACK_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(this.points, true, 'centripetal', 0.5);
    this.curve.arcLengthDivisions = 2400;

    const spaced = this.curve.getSpacedPoints(SAMPLES);
    spaced.pop();
    this.spacedPoints = spaced;
    this.count = SAMPLES;
    this.length = this.curve.getLength();
    this.ds = this.length / SAMPLES;
    this.halfLap = this.length * 0.5;

    this.samples = [];
    this.heading = new Float32Array(SAMPLES);
    this.curvature = new Float32Array(SAMPLES);
    this.racingLine = new Float32Array(SAMPLES);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < SAMPLES; i++) {
      const p = spaced[i];
      const pPrev = spaced[mod(i - 1, SAMPLES)];
      const pNext = spaced[mod(i + 1, SAMPLES)];
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);

      const tx = pNext.x - pPrev.x;
      const tz = pNext.z - pPrev.z;
      const tl = Math.hypot(tx, tz) || 1;
      const ftx = tx / tl;
      const ftz = tz / tl;
      const rx = ftz;
      const rz = -ftx;
      const horiz = Math.hypot(pNext.x - pPrev.x, pNext.z - pPrev.z) || 1;
      const slope = (pNext.y - pPrev.y) / horiz;
      const heading = Math.atan2(ftx, ftz);

      this.heading[i] = heading;
      this.samples.push({
        i,
        s: i * this.ds,
        p,
        tx: ftx,
        ty: slope,
        tz: ftz,
        rx,
        rz,
        heading,
        slope,
        curvature: 0,
      });
    }

    // Signed curvature: positive means the road bends to the right.
    const raw = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      const a = this.samples[mod(i - 4, SAMPLES)].heading;
      const b = this.samples[mod(i + 4, SAMPLES)].heading;
      raw[i] = angleDelta(b, a) / (8 * this.ds);
    }
    const smoothed = circularSmooth(raw, 5, 2);
    for (let i = 0; i < SAMPLES; i++) {
      this.samples[i].curvature = smoothed[i];
      this.curvature[i] = smoothed[i];
    }

    // Racing line: inside at the apex, drifting out on entry and exit.
    let line = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      line[i] = clamp(smoothed[i] * 138, -4.25, 4.25);
    }
    line = circularSmooth(line, 26, 2);
    for (let i = 0; i < SAMPLES; i++) {
      line[i] = clamp(line[i], -4.35, 4.35);
      this.racingLine[i] = line[i];
    }

    // Pre-computed corner speed index (radius proxy) for AI planning.
    this.cornerIndex = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      this.cornerIndex[i] = Math.abs(smoothed[i]);
    }

    this.bounds = { minX, maxX, minZ, maxZ, minY, maxY };
    this.center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    this.checkpointS = CHECKPOINTS.map((f) => f * this.length);
    this.gates = [
      ...this.checkpointS,
      0, // finish line is handled separately
    ];
    this._tmp = { x: 0, z: 0 };
  }

  wrapS(s) {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  /** Signed delta from b to a, wrapped to [-L/2, L/2]. */
  deltaS(a, b) {
    const L = this.length;
    let d = (a - b) % L;
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    return d;
  }

  sampleAt(s) {
    const u = this.wrapS(s) / this.ds;
    const i = Math.floor(u) % this.count;
    const j = (i + 1) % this.count;
    const t = u - Math.floor(u);
    return { i, j, t };
  }

  /** Interpolated world position at distance s and lateral offset. */
  posAt(s, lateral = 0, target = new THREE.Vector3()) {
    const { i, j, t } = this.sampleAt(s);
    const a = this.samples[i];
    const b = this.samples[j];
    const lx = lerp(a.p.x, b.p.x, t);
    const ly = lerp(a.p.y, b.p.y, t);
    const lz = lerp(a.p.z, b.p.z, t);
    const rx = lerp(a.rx, b.rx, t);
    const rz = lerp(a.rz, b.rz, t);
    return target.set(lx + rx * lateral, ly, lz + rz * lateral);
  }

  frameAt(s) {
    const { i, j, t } = this.sampleAt(s);
    const a = this.samples[i];
    const b = this.samples[j];
    const tx = lerp(a.tx, b.tx, t);
    const tz = lerp(a.tz, b.tz, t);
    const tl = Math.hypot(tx, tz) || 1;
    const heading = Math.atan2(tx, tz);
    return {
      idx: i,
      t,
      x: lerp(a.p.x, b.p.x, t),
      y: lerp(a.p.y, b.p.y, t),
      z: lerp(a.p.z, b.p.z, t),
      tx: tx / tl,
      tz: tz / tl,
      rx: lerp(a.rx, b.rx, t),
      rz: lerp(a.rz, b.rz, t),
      heading,
      slope: lerp(a.slope, b.slope, t),
      curvature: lerp(a.curvature, b.curvature, t),
      s: this.wrapS(s),
    };
  }

  racingLineAt(s) {
    const { i, j, t } = this.sampleAt(s);
    return lerp(this.racingLine[i], this.racingLine[j], t);
  }

  curvatureAt(s) {
    const { i, j, t } = this.sampleAt(s);
    return lerp(this.curvature[i], this.curvature[j], t);
  }

  /** Maximum absolute curvature between s+distAhead[0] and s+distAhead[1]. */
  maxCurvatureAhead(s, from, to, step = 1.2) {
    let max = 0;
    for (let d = from; d <= to; d += step) {
      const c = Math.abs(this.curvatureAt(s + d));
      if (c > max) max = c;
    }
    return max;
  }

  /**
   * Find the nearest point on the centreline to a world x/z position.
   * hint = previous sample index for fast local search. Returns a reused
   * object to keep the hot loop allocation-free.
   */
  locate(x, z, hint = -1, window = 38) {
    const n = this.count;
    let best = -1;
    let bestD = Infinity;
    if (hint >= 0) {
      const lo = hint - window;
      const hi = hint + window;
      for (let k = lo; k <= hi; k++) {
        const sm = this.samples[mod(k, n)];
        const dx = x - sm.p.x;
        const dz = z - sm.p.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = mod(k, n);
        }
      }
    }
    if (best < 0 || bestD > 30 * 30) {
      bestD = Infinity;
      for (let k = 0; k < n; k += 2) {
        const sm = this.samples[k];
        const dx = x - sm.p.x;
        const dz = z - sm.p.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      // Fine pass around the coarse hit.
      const coarse = best;
      for (let k = coarse - 2; k <= coarse + 2; k++) {
        const sm = this.samples[mod(k, n)];
        const dx = x - sm.p.x;
        const dz = z - sm.p.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = mod(k, n);
        }
      }
    }

    // Refine on the two adjacent segments.
    let segBest = best;
    let tBest = 0;
    let dBest = Infinity;
    let cxBest = 0;
    let czBest = 0;
    let yBest = 0;
    for (let k = -1; k <= 0; k++) {
      const si = mod(best + k, n);
      const sj = (si + 1) % n;
      const A = this.samples[si];
      const B = this.samples[sj];
      const abx = B.p.x - A.p.x;
      const abz = B.p.z - A.p.z;
      const denom = abx * abx + abz * abz || 1;
      let t = ((x - A.p.x) * abx + (z - A.p.z) * abz) / denom;
      t = clamp(t, 0, 1);
      const cx = A.p.x + abx * t;
      const cz = A.p.z + abz * t;
      const dx = x - cx;
      const dz = z - cz;
      const d = dx * dx + dz * dz;
      if (d < dBest) {
        dBest = d;
        segBest = si;
        tBest = t;
        cxBest = cx;
        czBest = cz;
        yBest = lerp(A.p.y, B.p.y, t);
      }
    }

    const A = this.samples[segBest];
    const B = this.samples[(segBest + 1) % n];
    const abx = B.p.x - A.p.x;
    const abz = B.p.z - A.p.z;
    const abl = Math.hypot(abx, abz) || 1;
    const tx = abx / abl;
    const tz = abz / abl;
    const rx = tz;
    const rz = -tx;
    let rawS = (segBest + tBest) * this.ds;
    if (rawS >= this.length) rawS -= this.length;
    const lateral = (x - cxBest) * rx + (z - czBest) * rz;
    const heading = Math.atan2(tx, tz);
    const slope = (B.p.y - A.p.y) / abl;
    const curvature = lerp(A.curvature, B.curvature, tBest);

    const out = this._loc || (this._loc = {});
    out.idx = segBest;
    out.s = rawS;
    out.lateral = lateral;
    out.dist = Math.sqrt(dBest);
    out.centerX = cxBest;
    out.centerY = yBest;
    out.centerZ = czBest;
    out.tx = tx;
    out.tz = tz;
    out.rx = rx;
    out.rz = rz;
    out.heading = heading;
    out.slope = slope;
    out.curvature = curvature;
    return out;
  }

  /** Global nearest-sample query for terrain generation and placement. */
  terrainQuery(x, z, step = 4) {
    const n = this.count;
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < n; k += step) {
      const sm = this.samples[k];
      const dx = x - sm.p.x;
      const dz = z - sm.p.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    for (let k = best - step; k <= best + step; k++) {
      const sm = this.samples[mod(k, n)];
      const dx = x - sm.p.x;
      const dz = z - sm.p.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = mod(k, n);
      }
    }
    // Refine against neighboring segments for a smooth distance.
    let dMin = Math.sqrt(bestD);
    let centerY = this.samples[best].p.y;
    let rawS = this.samples[best].s;
    for (let k = -1; k <= 0; k++) {
      const si = mod(best + k, n);
      const A = this.samples[si];
      const B = this.samples[(si + 1) % n];
      const abx = B.p.x - A.p.x;
      const abz = B.p.z - A.p.z;
      const denom = abx * abx + abz * abz || 1;
      const t = clamp(((x - A.p.x) * abx + (z - A.p.z) * abz) / denom, 0, 1);
      const cx = A.p.x + abx * t;
      const cz = A.p.z + abz * t;
      const d = Math.hypot(x - cx, z - cz);
      if (d < dMin) {
        dMin = d;
        centerY = lerp(A.p.y, B.p.y, t);
        rawS = (si + t) * this.ds;
      }
    }
    return { dist: dMin, centerY, s: this.wrapS(rawS), idx: best };
  }

  centerDistance(x, z) {
    return this.terrainQuery(x, z, 5).dist;
  }

  /** Race-line x/z position slightly ahead, used by AI pure-pursuit steering. */
  pursuitPoint(s, lateral, lookAhead, out) {
    const f = this.frameAt(s + lookAhead);
    out.x = f.x + f.rx * lateral;
    out.z = f.z + f.rz * lateral;
    out.heading = f.heading;
    return out;
  }
}
