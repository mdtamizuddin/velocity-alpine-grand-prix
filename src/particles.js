import * as THREE from 'three';
import { createPuffTexture } from './textures.js';
import { TAU, clamp, mulberry32 } from './utils.js';

/**
 * Lightweight world-space effects: tyre smoke, gravel dust and finish-line
 * confetti. Everything lives in fixed pools so there are no per-frame
 * allocations or GC hitches mid-race.
 */
export class Particles {
  constructor(scene) {
    this.scene = scene;
    this.puffTexture = createPuffTexture();
    this.puffs = [];
    this.puffCursor = 0;
    const puffCount = 64;
    for (let i = 0; i < puffCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.puffTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        color: 0xffffff,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 3;
      scene.add(sprite);
      this.puffs.push({
        sprite,
        alive: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        size0: 0.4,
        size1: 1.4,
        op0: 0.4,
        spin: 0,
      });
    }

    // Confetti.
    this.confettiCount = 220;
    this.confettiGeo = new THREE.PlaneGeometry(0.085, 0.16);
    this.confettiMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.confetti = new THREE.InstancedMesh(this.confettiGeo, this.confettiMat, this.confettiCount);
    this.confetti.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confetti.frustumCulled = false;
    this.confetti.visible = false;
    this.confetti.castShadow = false;
    this.confettiItems = [];
    const palette = [0xd4ff3f, 0xff5b2e, 0xf5f1e6, 0x42e8ff, 0xffd166, 0xf08aa7];
    const color = new THREE.Color();
    for (let i = 0; i < this.confettiCount; i++) {
      this.confettiItems.push({
        alive: false,
        life: 0,
        maxLife: 5,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        sx: 1,
        sy: 1,
      });
      this.confetti.setColorAt(i, color.setHex(palette[i % palette.length]));
    }
    this.confetti.instanceColor.needsUpdate = true;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.confettiCount; i++) this.confetti.setMatrixAt(i, zero);
    this.confetti.instanceMatrix.needsUpdate = true;
    scene.add(this.confetti);
    this.confettiActive = 0;
    this.rng = mulberry32(9091);
    this._dummy = new THREE.Object3D();
  }

  spawnPuff(position, opts = {}) {
    const p = this.puffs[this.puffCursor];
    this.puffCursor = (this.puffCursor + 1) % this.puffs.length;
    const {
      color = 0xe2e6e8,
      opacity = 0.36,
      size0 = 0.35,
      size1 = 1.5,
      life = 0.6,
      vx = 0,
      vy = 0.4,
      vz = 0,
      forward = 0,
    } = opts;
    p.alive = true;
    p.life = 0;
    p.maxLife = life;
    p.size0 = size0;
    p.size1 = size1;
    p.op0 = opacity;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.forward = forward;
    p.spin = (this.rng() - 0.5) * 1.8;
    p.sprite.visible = true;
    p.sprite.position.copy(position);
    p.sprite.scale.setScalar(size0);
    p.sprite.material.color.setHex(color);
    p.sprite.material.opacity = opacity;
    p.sprite.material.rotation = this.rng() * TAU;
  }

  spawnSkid(position, dirX, dirZ) {
    this.spawnPuff(position, {
      color: 0xe4e7e9,
      opacity: 0.34,
      size0: 0.32,
      size1: 1.45 + this.rng() * 0.35,
      life: 0.62 + this.rng() * 0.2,
      vx: -dirX * 0.8 + (this.rng() - 0.5) * 0.9,
      vy: 0.55 + this.rng() * 0.35,
      vz: -dirZ * 0.8 + (this.rng() - 0.5) * 0.9,
    });
  }

  spawnDust(position, dirX, dirZ) {
    this.spawnPuff(position, {
      color: 0xcbb88e,
      opacity: 0.32,
      size0: 0.38,
      size1: 1.85 + this.rng() * 0.4,
      life: 0.8 + this.rng() * 0.3,
      vx: -dirX * 1.2 + (this.rng() - 0.5) * 1.1,
      vy: 0.65 + this.rng() * 0.45,
      vz: -dirZ * 1.2 + (this.rng() - 0.5) * 1.1,
    });
  }

  spawnEdgeBurst(position) {
    for (let i = 0; i < 5; i++) {
      this.spawnPuff(position, {
        color: 0xcfc4ad,
        opacity: 0.3,
        size0: 0.3,
        size1: 1.2 + this.rng() * 0.6,
        life: 0.55 + this.rng() * 0.3,
        vx: (this.rng() - 0.5) * 2.2,
        vy: 0.5 + this.rng() * 0.8,
        vz: (this.rng() - 0.5) * 2.2,
      });
    }
  }

  spawnConfetti(origin, count = this.confettiCount) {
    const n = Math.min(count, this.confettiCount);
    for (let i = 0; i < n; i++) {
      const c = this.confettiItems[i];
      c.alive = true;
      c.life = 0;
      c.maxLife = 4.6 + this.rng() * 2.4;
      const angle = this.rng() * TAU;
      const radius = 0.6 + this.rng() * 4.6;
      c.x = origin.x + Math.cos(angle) * radius;
      c.z = origin.z + Math.sin(angle) * radius;
      c.y = origin.y + 2.6 + this.rng() * 5.6;
      c.vx = Math.cos(angle) * (0.3 + this.rng() * 1.8);
      c.vz = Math.sin(angle) * (0.3 + this.rng() * 1.8);
      c.vy = 0.4 + this.rng() * 2.6;
      c.rx = this.rng() * TAU;
      c.ry = this.rng() * TAU;
      c.rz = this.rng() * TAU;
      c.wx = (this.rng() - 0.5) * 9;
      c.wy = (this.rng() - 0.5) * 8;
      c.wz = (this.rng() - 0.5) * 9;
      c.sx = 0.75 + this.rng() * 0.65;
      c.sy = 0.75 + this.rng() * 0.8;
      this.confettiItems[i] = c;
    }
    this.confettiActive = n;
    this.confetti.visible = true;
    this._flushConfetti(0.0001);
  }

  _flushConfetti(dt) {
    const dummy = this._dummy;
    let any = false;
    for (let i = 0; i < this.confettiCount; i++) {
      const c = this.confettiItems[i];
      if (!c.alive) {
        dummy.position.set(0, -999, 0);
        dummy.scale.setScalar(0);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        this.confetti.setMatrixAt(i, dummy.matrix);
        continue;
      }
      any = true;
      c.life += dt;
      const t = c.life / c.maxLife;
      if (c.life >= c.maxLife) {
        c.alive = false;
        dummy.position.set(0, -999, 0);
        dummy.scale.setScalar(0);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        this.confetti.setMatrixAt(i, dummy.matrix);
        continue;
      }
      // Flutter: terminal fall, light horizontal drag and paper-like sway.
      c.vy -= 2.4 * dt;
      const drag = Math.exp(-0.9 * dt);
      c.vx *= drag;
      c.vz *= drag;
      if (c.vy < -1.3) c.vy = -1.3;
      const sway = Math.sin(c.life * 5.2 + c.rx * 2.0) * 0.9;
      c.x += (c.vx + sway * 0.7) * dt;
      c.z += (c.vz + Math.cos(c.life * 4.1 + c.ry) * 0.5) * dt;
      c.y += c.vy * dt;
      c.rx += c.wx * dt;
      c.ry += c.wy * dt;
      c.rz += c.wz * dt;
      const scale = (t > 0.85 ? 1 - (t - 0.85) / 0.15 : 1) * (t < 0.04 ? t / 0.04 : 1);
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(c.rx, c.ry, c.rz);
      dummy.scale.set(c.sx * scale, c.sy * scale, c.sx * scale);
      dummy.updateMatrix();
      this.confetti.setMatrixAt(i, dummy.matrix);
    }
    this.confetti.instanceMatrix.needsUpdate = true;
    if (!any) {
      this.confetti.visible = false;
      this.confettiActive = 0;
    }
  }

  clear() {
    for (const p of this.puffs) {
      p.alive = false;
      p.sprite.visible = false;
      p.sprite.material.opacity = 0;
    }
    for (const c of this.confettiItems) c.alive = false;
    this.confetti.visible = false;
    this.confettiActive = 0;
    this._flushConfetti(0);
  }

  update(dt) {
    // Puffs.
    for (const p of this.puffs) {
      if (!p.alive) continue;
      p.life += dt;
      const t = p.life / p.maxLife;
      if (t >= 1) {
        p.alive = false;
        p.sprite.visible = false;
        continue;
      }
      const drag = Math.exp(-1.8 * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.vy *= Math.exp(-1.2 * dt);
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      const size = p.size0 + (p.size1 - p.size0) * Math.sqrt(t);
      p.sprite.scale.setScalar(size);
      p.sprite.material.opacity = p.op0 * (1 - t) * (1 - t * 0.35);
      p.sprite.material.rotation += p.spin * dt;
    }
    // Confetti.
    if (this.confettiActive > 0 || this.confetti.visible) this._flushConfetti(dt);
  }
}
