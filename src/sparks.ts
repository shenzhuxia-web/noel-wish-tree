import * as THREE from 'three';
import { CLOUD_FRAG, SPARK_VERT } from './glsl';

export interface SharedUniforms {
  uTime: { value: number };
  uPixelScale: { value: number };
  uDpr: { value: number };
  uIntro: { value: number };
  uWaveOrigin: { value: THREE.Vector3 };
  uWaveStart: { value: number };
  uWaveStrength: { value: number };
}

export interface BurstOptions {
  count: number;
  colors: THREE.Color[];
  speedMin?: number;
  speedMax?: number;
  sizeMin?: number;
  sizeMax?: number;
  lifeMin?: number;
  lifeMax?: number;
  gravity?: number;
  drag?: number;
  /** Extra initial velocity, handy for fountains. */
  bias?: THREE.Vector3;
  /** 1 = spherical, lower values flatten the burst along Z for a ring-like look. */
  flattenZ?: number;
  /** Compress speeds toward the outer shell (firework look) when < 1. */
  shell?: number;
}

const TAU = Math.PI * 2;

/** Pooled additive sparkle particles for tap bursts, wish trails and fireworks. */
export class SparkSystem {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private readonly active: number[] = [];
  private readonly free: number[] = [];

  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly size: Float32Array;
  private readonly drag: Float32Array;
  private readonly gravity: Float32Array;
  private readonly cr: Float32Array;
  private readonly cg: Float32Array;
  private readonly cb: Float32Array;
  private readonly phase: Float32Array;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;

  constructor(scene: THREE.Scene, shared: SharedUniforms, capacity: number) {
    const n = capacity;

    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n);
    this.size = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.gravity = new Float32Array(n);
    this.cr = new Float32Array(n);
    this.cg = new Float32Array(n);
    this.cb = new Float32Array(n);
    this.phase = new Float32Array(n);

    for (let i = n - 1; i >= 0; i--) this.free.push(i);

    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const sizes = new Float32Array(n);
    const phases = new Float32Array(n);
    for (let i = 0; i < n; i++) phases[i] = Math.random();

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(colors, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    const phaseAttr = new THREE.BufferAttribute(phases, 1);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aPhase', phaseAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: shared.uTime,
        uPixelScale: shared.uPixelScale,
        uDpr: shared.uDpr,
        uOpacity: { value: 1 },
      },
      defines: { POINT_SHAPE: 1, USE_NORMAL: 0 },
      vertexShader: SPARK_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 25;
    scene.add(this.points);
  }

  get activeCount(): number {
    return this.active.length;
  }

  spawnBurst(origin: THREE.Vector3, opts: BurstOptions): void {
    const count = Math.min(opts.count, this.free.length);
    if (count <= 0) return;

    const speedMin = opts.speedMin ?? 0.6;
    const speedMax = opts.speedMax ?? 1.8;
    const sizeMin = opts.sizeMin ?? 0.03;
    const sizeMax = opts.sizeMax ?? 0.065;
    const lifeMin = opts.lifeMin ?? 0.7;
    const lifeMax = opts.lifeMax ?? 1.4;
    const gravity = opts.gravity ?? 1.1;
    const drag = opts.drag ?? 1.4;
    const flattenZ = opts.flattenZ ?? 1;
    const shell = opts.shell ?? 1;
    const bias = opts.bias;
    const palette = opts.colors;

    for (let i = 0; i < count; i++) {
      const idx = this.free.pop()!;

      // Uniform direction on a sphere, optionally squashed along Z.
      const cz = Math.random() * 2 - 1;
      const a = Math.random() * TAU;
      const sr = Math.sqrt(Math.max(0, 1 - cz * cz));
      const dx = sr * Math.cos(a);
      const dy = sr * Math.sin(a);
      const dz = cz * flattenZ;

      const r = Math.pow(Math.random(), shell);
      const speed = speedMin + (speedMax - speedMin) * r;

      this.px[idx] = origin.x + dx * 0.04 * r;
      this.py[idx] = origin.y + dy * 0.04 * r;
      this.pz[idx] = origin.z + dz * 0.04 * r;
      this.vx[idx] = dx * speed + (bias ? bias.x * (0.6 + Math.random() * 0.7) : 0);
      this.vy[idx] = dy * speed + (bias ? bias.y * (0.6 + Math.random() * 0.7) : 0);
      this.vz[idx] = dz * speed + (bias ? bias.z * (0.6 + Math.random() * 0.7) : 0);

      const life = lifeMin + (lifeMax - lifeMin) * Math.random();
      this.life[idx] = life;
      this.maxLife[idx] = life;
      this.size[idx] = sizeMin + (sizeMax - sizeMin) * Math.pow(Math.random(), 1.6);
      this.drag[idx] = drag;
      this.gravity[idx] = gravity;

      const col = palette[Math.floor(Math.random() * palette.length)];
      const hot = 0.95 + Math.random() * 0.85;
      this.cr[idx] = col.r * hot;
      this.cg[idx] = col.g * hot;
      this.cb[idx] = col.b * hot;

      this.active.push(idx);

      // Make the spark visible immediately (the fade-in otherwise delays it one frame).
      const positions = this.posAttr.array as Float32Array;
      positions[idx * 3] = this.px[idx];
      positions[idx * 3 + 1] = this.py[idx];
      positions[idx * 3 + 2] = this.pz[idx];
    }
  }

  /** A single tiny trailing sparkle (used by flying wish stars). */
  spawnTrail(pos: THREE.Vector3, color: THREE.Color): void {
    if (this.free.length === 0) return;
    const idx = this.free.pop()!;
    this.px[idx] = pos.x + (Math.random() - 0.5) * 0.05;
    this.py[idx] = pos.y + (Math.random() - 0.5) * 0.05;
    this.pz[idx] = pos.z + (Math.random() - 0.5) * 0.05;
    this.vx[idx] = (Math.random() - 0.5) * 0.22;
    this.vy[idx] = 0.05 + Math.random() * 0.25;
    this.vz[idx] = (Math.random() - 0.5) * 0.22;
    const life = 0.45 + Math.random() * 0.5;
    this.life[idx] = life;
    this.maxLife[idx] = life;
    this.size[idx] = 0.02 + Math.random() * 0.035;
    this.drag[idx] = 1.2;
    this.gravity[idx] = -0.15;
    const hot = 1.0 + Math.random() * 0.7;
    this.cr[idx] = color.r * hot;
    this.cg[idx] = color.g * hot;
    this.cb[idx] = color.b * hot;
    this.active.push(idx);
  }

  update(dt: number, time: number): void {
    const positions = this.posAttr.array as Float32Array;
    const colors = this.colorAttr.array as Float32Array;
    const sizes = this.sizeAttr.array as Float32Array;

    for (let k = this.active.length - 1; k >= 0; k--) {
      const idx = this.active[k];
      let l = this.life[idx] - dt;
      if (l <= 0) {
        colors[idx * 3] = 0;
        colors[idx * 3 + 1] = 0;
        colors[idx * 3 + 2] = 0;
        sizes[idx] = 0;
        this.active[k] = this.active[this.active.length - 1];
        this.active.pop();
        this.free.push(idx);
        continue;
      }
      this.life[idx] = l;

      const damp = Math.exp(-this.drag[idx] * dt);
      const vx = this.vx[idx] * damp;
      const vy = this.vy[idx] * damp - this.gravity[idx] * dt;
      const vz = this.vz[idx] * damp;
      this.vx[idx] = vx;
      this.vy[idx] = vy;
      this.vz[idx] = vz;

      const x = this.px[idx] + vx * dt;
      const y = this.py[idx] + vy * dt;
      const z = this.pz[idx] + vz * dt;
      this.px[idx] = x;
      this.py[idx] = y;
      this.pz[idx] = z;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      const f = l / this.maxLife[idx];
      const flicker = 0.8 + 0.2 * Math.sin(time * 34 + this.phase[idx] * 40);
      const fadeIn = Math.min(1, (1 - f) * 14);
      const fade = fadeIn * Math.pow(f, 0.8) * flicker;
      colors[idx * 3] = this.cr[idx] * fade;
      colors[idx * 3 + 1] = this.cg[idx] * fade;
      colors[idx * 3 + 2] = this.cb[idx] * fade;
      sizes[idx] = this.size[idx] * (0.55 + 0.45 * Math.sqrt(f));
    }

    this.posAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  clear(): void {
    const colors = this.colorAttr.array as Float32Array;
    const sizes = this.sizeAttr.array as Float32Array;
    for (let k = this.active.length - 1; k >= 0; k--) {
      const idx = this.active[k];
      colors[idx * 3] = 0;
      colors[idx * 3 + 1] = 0;
      colors[idx * 3 + 2] = 0;
      sizes[idx] = 0;
      this.free.push(idx);
    }
    this.active.length = 0;
    this.colorAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}
