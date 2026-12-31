import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  CLOUD_FRAG,
  CLOUD_VERT,
  GROUND_FRAG,
  GROUND_VERT,
  ORBIT_VERT,
  SNOW_VERT,
} from './glsl';
import { SparkSystem, type SharedUniforms } from './sparks';

const TAU = Math.PI * 2;
const FOV = 36;
const BASE_Y = -2.28;
const TREE_H = 4.72;
const BASE_R = 1.88;
const GROUND_Y = -2.44;
const STAR_Y = 2.8;
const WISH_CAPACITY = 48;
const MIN_ZOOM = 0.72;
const MAX_ZOOM = 1.42;
const PITCH_MIN = -0.1;
const PITCH_MAX = 0.3;
const FIT_H = 8.0;
const FIT_W = 4.92;

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const damp = THREE.MathUtils.damp;

function smooth(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const u = clamp(t, 0, 1) - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
}

function pickWeighted(rand: () => number, palette: Array<[THREE.Color, number]>): THREE.Color {
  let total = 0;
  for (const p of palette) total += p[1];
  let r = rand() * total;
  for (const p of palette) {
    r -= p[1];
    if (r <= 0) return p[0];
  }
  return palette[palette.length - 1][0];
}

const C = {
  // foliage
  pineDeep: new THREE.Color('#04241c'),
  pineMid: new THREE.Color('#094a38'),
  pineTip: new THREE.Color('#33b586'),
  pineBright: new THREE.Color('#90ecc1'),
  // lights
  gold: new THREE.Color('#ffc266'),
  amber: new THREE.Color('#ff9f43'),
  champagne: new THREE.Color('#ffe5b4'),
  warmWhite: new THREE.Color('#fff4dd'),
  ruby: new THREE.Color('#ff4763'),
  red: new THREE.Color('#ff334f'),
  rose: new THREE.Color('#ff8fae'),
  pink: new THREE.Color('#ffa9c4'),
  ice: new THREE.Color('#89e6ff'),
  mint: new THREE.Color('#6ff2c0'),
  violet: new THREE.Color('#b39bff'),
  snowWhite: new THREE.Color('#e9f5ff'),
  snowBlue: new THREE.Color('#b9dcff'),
  snowWarm: new THREE.Color('#fff0d8'),
  white: new THREE.Color('#ffffff'),
};

const ACCENT_PALETTE: Array<[THREE.Color, number]> = [
  [C.gold, 32],
  [C.amber, 16],
  [C.champagne, 20],
  [C.ruby, 17],
  [C.rose, 8],
  [C.ice, 4],
  [C.mint, 3],
];

const GARLAND_GOLD_PALETTE: Array<[THREE.Color, number]> = [
  [C.gold, 38],
  [C.champagne, 28],
  [C.amber, 18],
  [C.warmWhite, 16],
];

const GARLAND_ROSE_PALETTE: Array<[THREE.Color, number]> = [
  [C.ruby, 42],
  [C.rose, 30],
  [C.pink, 18],
  [C.champagne, 10],
];

const DUST_PALETTE: Array<[THREE.Color, number]> = [
  [C.champagne, 34],
  [C.gold, 30],
  [C.mint, 18],
  [C.warmWhite, 12],
  [C.pink, 6],
];

const FIREFLY_PALETTE: Array<[THREE.Color, number]> = [
  [C.gold, 34],
  [C.champagne, 24],
  [C.mint, 18],
  [C.rose, 12],
  [C.ice, 12],
];

const SNOW_PALETTE: Array<THREE.Color> = [C.snowWhite, C.snowBlue, C.snowWarm, C.snowWhite];

const STAR_PALETTE: Array<[THREE.Color, number]> = [
  [C.snowWhite, 34],
  [C.champagne, 20],
  [C.ice, 18],
  [C.mint, 10],
  [C.white, 18],
];

const TAP_BURST_COLORS = [C.gold, C.champagne, C.mint, C.warmWhite, C.rose];
const TAP_FIRE_COLORS = [C.ruby, C.rose, C.gold, C.champagne, C.warmWhite];
const TAP_ICE_COLORS = [C.ice, C.mint, C.violet, C.snowWhite, C.gold];
const WISH_GOLD_COLORS = [C.gold, C.champagne, C.warmWhite, C.amber];

interface OrnamentDef {
  hex: string;
  metalness: number;
  roughness: number;
}

const ORNAMENT_DEFS: OrnamentDef[] = [
  { hex: '#ef3f5c', metalness: 0.72, roughness: 0.15 }, // ruby
  { hex: '#f4c35c', metalness: 0.82, roughness: 0.19 }, // gold
  { hex: '#20b184', metalness: 0.68, roughness: 0.16 }, // emerald
  { hex: '#ff86a6', metalness: 0.6, roughness: 0.18 }, // rose
  { hex: '#a9d9ff', metalness: 0.78, roughness: 0.13 }, // ice blue
  { hex: '#d8c6a6', metalness: 0.62, roughness: 0.22 }, // antique pearl
];

const ORNAMENT_SEQUENCE = [0, 2, 1, 3, 5, 4, 0, 1, 2, 4, 3, 5];
const NOTE_SEQUENCE = [0, 2, 4, 1, 3, 5, 7, 2, 4, 6, 3, 1];

export interface OrnamentEvent {
  index: number;
  note: number;
  color: string;
}

export interface SceneEvents {
  onOrnament: (event: OrnamentEvent) => void;
  onTreePulse: () => void;
  onStar: () => void;
  onFirstInteract?: () => void;
}

export interface WishVisual {
  id: string;
  color: string;
}

interface Ornament {
  index: number;
  note: number;
  hex: string;
  color: THREE.Color;
  radius: number;
  basePos: THREE.Vector3;
  phase: number;
  pulse: number;
  pulseDelay: number;
  hover: number;
  node: THREE.Group;
  body: THREE.Group;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  mat: THREE.MeshPhysicalMaterial;
}

interface Gift {
  group: THREE.Group;
  phase: number;
}

interface WishStar {
  active: boolean;
  id: string;
  color: THREE.Color;
  angle0: number;
  radius: number;
  y: number;
  speed: number;
  phase: number;
  progress: number;
  delay: number;
  trailAcc: number;
}

interface FinaleBurst {
  time: number;
  position: [number, number, number];
  colors: THREE.Color[];
  count: number;
  speedMin: number;
  speedMax: number;
  gravity: number;
  drag: number;
  shell: number;
  flattenZ: number;
}

interface CloudOptions {
  shape: 0 | 1 | 2 | 3;
  normal?: boolean;
  treeReveal?: boolean;
  wave?: boolean;
  sway?: boolean;
  glitter?: boolean;
  brightness?: number;
  opacity?: number;
  grow?: number;
  depthTest?: boolean;
}

class PointsBuilder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly size: number[] = [];
  readonly phase: number[] = [];
  readonly speed: number[] = [];
  readonly twinkle: number[] = [];

  get count(): number {
    return this.size.length;
  }

  add(
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    size: number,
    twinkle = 0,
    speed = 1,
    phase = 0,
  ): void {
    this.pos.push(x, y, z);
    this.col.push(color.r, color.g, color.b);
    this.size.push(size);
    this.phase.push(phase);
    this.speed.push(speed);
    this.twinkle.push(twinkle);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(this.size, 1));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(this.phase, 1));
    geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(this.speed, 1));
    geo.setAttribute('aTwinkle', new THREE.Float32BufferAttribute(this.twinkle, 1));
    return geo;
  }
}

function orbitParams(index: number): Pick<WishStar, 'angle0' | 'radius' | 'y' | 'speed' | 'phase'> {
  const frac = (n: number) => n - Math.floor(n);
  return {
    angle0: index * 2.39996323 + 0.7,
    radius: 1.68 + 0.36 * frac(index * 0.754877666 + 0.31),
    y: -1.75 + 3.85 * frac(index * 0.56984029 + 0.43),
    speed: 0.1 + 0.11 * frac(index * 0.41421356 + 0.17),
    phase: frac(index * 0.6180339887 + 0.13) * TAU,
  };
}

function createRadialTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(255,255,255,0.86)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.24)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.05)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);
  ctx.save();
  ctx.translate(256, 64);
  ctx.scale(1, 0.15);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 250);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.1, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.32, 'rgba(255,255,255,0.34)');
  g.addColorStop(0.68, 'rgba(255,255,255,0.07)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 250, 0, TAU);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Additive sprite blending without touching the destination alpha channel.
 * Keeps the canvas transparent where only glows were drawn, so the CSS
 * backdrop shines through and no “dark bubble” halos appear around lights.
 */
function setAlphaSafeAdditive(material: THREE.SpriteMaterial): void {
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendEquationAlpha = THREE.AddEquation;
  material.blendSrc = THREE.SrcAlphaFactor;
  material.blendDst = THREE.OneFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  material.premultipliedAlpha = false;
}

function createStarGeometry(outer: number, inner: number, depth: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const cf = new THREE.Vector3(0, 0, depth);
  const cb = new THREE.Vector3(0, 0, -depth);
  const tips: THREE.Vector3[] = [];
  const valleys: THREE.Vector3[] = [];

  for (let k = 0; k < 5; k++) {
    const a = Math.PI / 2 + (k * TAU) / 5;
    tips.push(new THREE.Vector3(Math.cos(a) * outer, Math.sin(a) * outer, 0));
    const b = a + Math.PI / 5;
    valleys.push(new THREE.Vector3(Math.cos(b) * inner, Math.sin(b) * inner, 0));
  }

  // Warm gold facets: base linear colour multiplied by a per-facet shade.
  const gold: [number, number, number] = [1.0, 0.64, 0.2];

  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, shade: number) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) {
      colors.push(gold[0] * shade, gold[1] * shade, gold[2] * shade);
    }
  };

  for (let k = 0; k < 5; k++) {
    const t0 = tips[k];
    const v0 = valleys[k];
    const t1 = tips[(k + 1) % 5];
    const sweep = 0.5 + 0.5 * Math.sin(k * 1.9 + 0.6);

    // front faces (+Z) catch the light, back faces are a shade deeper
    push(cf, t0, v0, 0.72 + 0.28 * sweep);
    push(cf, v0, t1, 0.62 + 0.24 * (1 - sweep));
    push(cb, v0, t0, 0.46 + 0.16 * sweep);
    push(cb, t1, v0, 0.42 + 0.14 * (1 - sweep));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

function buildGift(
  w: number,
  h: number,
  d: number,
  colorHex: string,
  ribbon: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: colorHex,
    roughness: 0.3,
    metalness: 0.3,
    clearcoat: 0.7,
    clearcoatRoughness: 0.25,
    envMapIntensity: 1.15,
  });
  const boxGeo = new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.075);
  const box = new THREE.Mesh(boxGeo, bodyMat);
  box.position.y = h / 2;
  group.add(box);

  const rW = w * 0.17;
  const rD = d * 0.17;
  const edge = Math.min(w, d, h) * 0.03;
  const ribbonA = new THREE.Mesh(new RoundedBoxGeometry(rW, h + 0.022, d + 0.024, 2, edge), ribbon);
  ribbonA.position.y = h / 2;
  group.add(ribbonA);

  const ribbonB = new THREE.Mesh(new RoundedBoxGeometry(w + 0.03, h + 0.03, rD, 2, edge), ribbon);
  ribbonB.position.y = h / 2 + 0.004;
  group.add(ribbonB);

  // Bow loops + knot
  const loopR = Math.min(w, d) * 0.14;
  const tube = loopR * 0.3;
  const loopGeo = new THREE.TorusGeometry(loopR, tube, 8, 22);
  const bowY = h + edge * 0.6 + loopR * 0.62;

  const left = new THREE.Mesh(loopGeo, ribbon);
  left.position.set(-loopR * 0.86, bowY, 0);
  left.rotation.z = 0.52;
  left.rotation.y = 0.28;
  left.scale.set(1.05, 0.8, 1);
  group.add(left);

  const right = new THREE.Mesh(loopGeo, ribbon);
  right.position.set(loopR * 0.86, bowY, 0);
  right.rotation.z = -0.52;
  right.rotation.y = -0.28;
  right.scale.set(1.05, 0.8, 1);
  group.add(right);

  const knot = new THREE.Mesh(new THREE.SphereGeometry(tube * 1.45, 12, 10), ribbon);
  knot.position.set(0, h + edge * 0.5 + tube * 1.2, 0);
  knot.scale.set(1.1, 0.85, 0.95);
  group.add(knot);

  return group;
}

export class ChristmasScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly stage: HTMLElement;
  private readonly events: SceneEvents;
  private readonly reducedMotion: boolean;
  private readonly lowPower: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rig: THREE.Group;
  private readonly shared: SharedUniforms;
  private readonly sparkSystem: SparkSystem;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  // tree layers
  private readonly ornaments: Ornament[] = [];
  private readonly gifts: Gift[] = [];
  private hitCone!: THREE.Mesh;
  private ornamentsGroup = new THREE.Group();

  // star
  private starGroup = new THREE.Group();
  private starMesh!: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private starCoreMat!: THREE.SpriteMaterial;
  private starCore!: THREE.Sprite;
  private starBeamMats: THREE.SpriteMaterial[] = [];
  private starBeams: THREE.Sprite[] = [];
  private readonly starBeamBase: Array<{ x: number; y: number }> = [];
  private starLight!: THREE.PointLight;
  private starReveal = 0;
  private starPulse = 0;

  // environment
  private groundMat!: THREE.ShaderMaterial;
  private snowMat!: THREE.ShaderMaterial;
  private fireflies!: THREE.Points;
  private bgStarsGroup = new THREE.Group();
  private snowTime = 0;
  private snowRate = 1;

  // wishes
  private wishPoints!: THREE.Points;
  private wishHaloPoints!: THREE.Points;
  private readonly wishStars: WishStar[] = [];
  private wishPosAttr!: THREE.BufferAttribute;
  private wishColAttr!: THREE.BufferAttribute;
  private wishSizAttr!: THREE.BufferAttribute;
  private wishHaloSizAttr!: THREE.BufferAttribute;
  private wishSerial = 0;
  private wishCursor = 0;
  private wishFlash = 0;

  // intro & interaction
  private intro = 0;
  private introStarted = false;
  private startDelay = 0;
  private elapsed = 0;
  private raf = 0;
  private lastNow = 0;
  private lastFinale = -10;
  private finaleQueue: FinaleBurst[] = [];

  // pointer / camera
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private primaryId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private downX = 0;
  private downY = 0;
  private downTime = 0;
  private lastMoveTime = 0;
  private pinchDist = 0;
  private moved = false;
  private dragging = false;
  private lastDragTime = -10;
  private spin = 0;
  private readonly baseSpin: number;
  private yawVel = 0;
  private pitch = 0.045;
  private targetPitch = 0.045;
  private zoom = 1;
  private targetZoom = 1;
  private baseDist = 12.5;
  private rigBaseY = 0;
  private pointerNX = 0;
  private pointerNY = 0;
  private parallaxX = 0;
  private parallaxY = 0;
  private hoverOrnament = -1;
  private hoverStar = false;
  private aspect = 1;
  private dpr = 1;

  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, stage: HTMLElement, events: SceneEvents) {
    this.canvas = canvas;
    this.stage = stage;
    this.events = events;

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 8;
    this.lowPower = coarse || cores <= 4;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.baseSpin = this.reducedMotion ? 0 : 0.085;
    this.snowRate = this.reducedMotion ? 0.22 : 1;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 140);
    this.camera.position.set(0, 0.4, 12);

    this.shared = {
      uTime: { value: 0 },
      uPixelScale: { value: 1000 },
      uDpr: { value: 1 },
      uIntro: { value: 0 },
      uWaveOrigin: { value: new THREE.Vector3() },
      uWaveStart: { value: -100 },
      uWaveStrength: { value: 0 },
    };

    this.rig = new THREE.Group();
    this.rig.rotation.order = 'YXZ';
    this.rig.rotation.y = -0.35;
    this.scene.add(this.rig);

    this.sparkSystem = new SparkSystem(this.scene, this.shared, this.lowPower ? 1500 : 2600);

    this.setupEnvironment();
    const rand = mulberry32(0x5eed1225);
    this.buildTreeClouds(rand);
    this.buildOrnaments(rand);
    this.buildStar();
    this.buildGifts(rand);
    this.buildGround();
    this.buildBackground(rand);
    this.buildWishStars();
    this.buildHitCone();
    this.buildLights();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.stage);
    this.resize();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (this.reducedMotion) {
      this.intro = 1;
      this.introStarted = true;
      this.shared.uIntro.value = 1;
    }

    this.lastNow = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  // ────────────────────────────────────────────────────────────── setup ──

  private setupEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new RoomEnvironment();
    const envTex = pmrem.fromScene(envScene, 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();
  }

  private buildLights(): void {
    const key = new THREE.PointLight('#ffd3a0', 30, 18, 2);
    key.position.set(3.2, 2.2, 6.2);
    this.scene.add(key);

    const fill = new THREE.PointLight('#56e2c4', 18, 16, 2);
    fill.position.set(-4.0, 0.6, 4.2);
    this.rig.add(fill);

    const rim = new THREE.PointLight('#ff7ca0', 14, 16, 2);
    rim.position.set(1.0, 1.2, -4.2);
    this.rig.add(rim);
  }

  private createCloudMaterial(opts: CloudOptions): THREE.ShaderMaterial {
    const isNormal = Boolean(opts.normal);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.shared.uTime,
        uPixelScale: this.shared.uPixelScale,
        uDpr: this.shared.uDpr,
        uIntro: this.shared.uIntro,
        uWaveOrigin: this.shared.uWaveOrigin,
        uWaveStart: this.shared.uWaveStart,
        uWaveStrength: this.shared.uWaveStrength,
        uBrightness: { value: opts.brightness ?? 1 },
        uOpacity: { value: opts.opacity ?? 1 },
        uGrow: { value: opts.grow ?? 0 },
      },
      defines: {
        POINT_SHAPE: opts.shape,
        USE_NORMAL: isNormal ? 1 : 0,
        USE_TREE_REVEAL: opts.treeReveal ? 1 : 0,
        USE_WAVE: opts.wave ? 1 : 0,
        USE_SWAY: opts.sway ? 1 : 0,
        USE_GLITTER: opts.glitter ? 1 : 0,
      },
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: opts.depthTest ?? true,
      blending: isNormal ? THREE.NormalBlending : THREE.AdditiveBlending,
      premultipliedAlpha: !isNormal,
      toneMapped: !isNormal,
    });
    return material;
  }

  private addPoints(
    builder: PointsBuilder,
    material: THREE.ShaderMaterial,
    parent: THREE.Object3D,
    renderOrder: number,
  ): THREE.Points {
    const points = new THREE.Points(builder.build(), material);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    parent.add(points);
    return points;
  }

  private buildTreeClouds(rand: () => number): void {
    const low = this.lowPower;

    // ── 1. Foliage: drooping fir boughs arranged in tiers ──
    const foliage = new PointsBuilder();
    const tiers = low ? 12 : 14;
    const pointScale = low ? 0.7 : 1;
    const deep = C.pineDeep;
    const mid = C.pineMid;
    const tip = C.pineTip;
    const bright = C.pineBright;
    const col = new THREE.Color();

    for (let tier = 0; tier < tiers; tier++) {
      const k = tier / (tiers - 1);
      const tierY = BASE_Y + 0.32 + k * (TREE_H - 0.52);
      const coneR = BASE_R * Math.pow(1 - k * 0.95, 0.92);
      const boughs = Math.max(6, Math.round(7 + coneR * 6.8));
      const angleOffset = tier * 2.1 + rand() * 0.35;

      for (let b = 0; b < boughs; b++) {
        const angle = angleOffset + (b / boughs) * TAU + (rand() - 0.5) * 0.28;
        const length = Math.max(0.16, coneR * (0.78 + rand() * 0.28));
        const droop = 0.1 + length * (0.11 + rand() * 0.07);
        const twist = (rand() - 0.5) * 0.36;
        const n = Math.max(
          10,
          Math.round((26 + length * 42) * pointScale * (0.85 + rand() * 0.3)),
        );
        const plume = 0.032 + length * 0.075;

        for (let j = 0; j < n; j++) {
          const s = 0.06 + 0.94 * Math.pow(rand(), 0.72);
          const r0 = 0.045 + length * s;
          const theta =
            angle +
            twist * s +
            gauss(rand) * ((0.05 * (0.6 + 0.7 * length)) / Math.max(r0, 0.25));
          const ws = plume * (0.35 + 0.65 * s);
          const rr = Math.max(0.03, r0 + gauss(rand) * ws * 0.55);
          const yy =
            tierY -
            droop * Math.pow(s, 1.55) +
            gauss(rand) * ws * 0.62 +
            (rand() - 0.5) * 0.04;

          const vary = rand();
          const tipMix = clamp((s - 0.32) / 0.68, 0, 1);
          col.copy(deep).lerp(mid, clamp(0.14 + 0.66 * s + (vary - 0.5) * 0.28, 0, 1));
          col.lerp(tip, clamp(tipMix * (0.28 + 0.62 * vary) * (0.62 + 0.38 * s), 0, 1));
          if (vary > 0.945) col.lerp(bright, 0.5);

          const size =
            (0.034 + 0.036 * rand()) * (0.82 + 0.3 * length) * (low ? 1.16 : 1);
          foliage.add(
            Math.cos(theta) * rr,
            yy,
            Math.sin(theta) * rr,
            col,
            size,
            0,
            1,
            rand(),
          );
        }
      }
    }

    // bright top spire cluster
    const spireCount = low ? 90 : 140;
    for (let i = 0; i < spireCount; i++) {
      const s = Math.pow(rand(), 0.8);
      const yy = 2.1 + s * 0.38;
      const rr = (0.06 + 0.2 * (1 - s) + 0.02 * rand()) * (0.5 + rand() * 0.7);
      const theta = rand() * TAU;
      col.copy(mid).lerp(tip, 0.45 + 0.45 * rand()).lerp(bright, rand() * 0.35);
      foliage.add(Math.cos(theta) * rr, yy, Math.sin(theta) * rr, col, 0.04 + rand() * 0.028, 0, 1, rand());
    }

    const foliageMat = this.createCloudMaterial({
      shape: 3,
      normal: true,
      treeReveal: true,
      wave: true,
      sway: true,
      brightness: 1.0,
      opacity: 0.88,
    });
    this.addPoints(foliage, foliageMat, this.rig, 1);

    // ── 2. Spiral garlands ──
    const addGarland = (
      turns: number,
      phase: number,
      count: number,
      radiusMul: number,
      width: number,
      palette: Array<[THREE.Color, number]>,
      sizeMin: number,
      sizeMax: number,
      brightness: number,
    ): void => {
      const b = new PointsBuilder();
      for (let i = 0; i < count; i++) {
        const t = (1 - Math.sqrt(1 - rand())) * 0.955;
        const theta =
          phase + t * turns * TAU + gauss(rand) * (0.014 / Math.max(0.25, 1 - t));
        const coneR = BASE_R * Math.pow(1 - t * 0.985, 0.95);
        const rr = Math.max(0.05, coneR * radiusMul + gauss(rand) * 0.03);
        const y =
          BASE_Y +
          0.29 +
          t * (TREE_H - 0.36) +
          gauss(rand) * width +
          Math.sin(theta * 3 + t * 12) * 0.024;
        const c = pickWeighted(rand, palette).clone().multiplyScalar(0.86 + rand() * 0.28);
        const size = sizeMin + Math.pow(rand(), 1.8) * (sizeMax - sizeMin);
        const twinkle = 0.3 + rand() * 0.55;
        b.add(Math.cos(theta) * rr, y, Math.sin(theta) * rr, c, size, twinkle, 1.1 + rand() * 2.3, rand());
      }
      const mat = this.createCloudMaterial({
        shape: 0,
        treeReveal: true,
        wave: true,
        sway: true,
        brightness,
        glitter: false,
      });
      this.addPoints(b, mat, this.rig, 2);
    };

    addGarland(
      6.5,
      0.85,
      low ? 2600 : 4100,
      1.058,
      0.034,
      GARLAND_GOLD_PALETTE,
      0.02,
      0.05,
      1.14,
    );
    addGarland(
      5.2,
      2.55,
      low ? 1650 : 2500,
      1.062,
      0.03,
      GARLAND_ROSE_PALETTE,
      0.019,
      0.046,
      1.12,
    );

    // ── 3. Soft accent lights nestled in the branches ──
    const accent = new PointsBuilder();
    const accentCount = low ? 92 : 142;
    for (let i = 0; i < accentCount; i++) {
      let rr: number;
      let y: number;
      let theta: number;

      if (rand() < 0.6) {
        const t = (1 - Math.sqrt(1 - rand())) * 0.94;
        const useGold = rand() < 0.66;
        const turns = useGold ? 6.5 : 5.2;
        const phase = useGold ? 0.85 : 2.55;
        theta = phase + t * turns * TAU + gauss(rand) * 0.02;
        const coneR = BASE_R * Math.pow(1 - t * 0.985, 0.95);
        rr = Math.max(0.08, coneR * 1.085 + gauss(rand) * 0.02);
        y =
          BASE_Y +
          0.29 +
          t * (TREE_H - 0.36) +
          gauss(rand) * 0.02 +
          Math.sin(theta * 3 + t * 12) * 0.024;
      } else {
        const t = 0.02 + rand() * 0.89;
        theta = rand() * TAU;
        rr =
          BASE_R *
          Math.pow(1 - t * 0.96, 0.95) *
          (0.93 + rand() * 0.15);
        y = BASE_Y + 0.29 + t * (TREE_H - 0.36) + gauss(rand) * 0.05;
      }

      const c = pickWeighted(rand, ACCENT_PALETTE).clone().multiplyScalar(0.72 + rand() * 0.3);
      const size = 0.066 + Math.pow(rand(), 2.1) * 0.105;
      accent.add(
        Math.cos(theta) * rr,
        y,
        Math.sin(theta) * rr,
        c,
        size,
        0.5 + rand() * 0.42,
        0.7 + rand() * 1.7,
        rand(),
      );
    }
    const accentMat = this.createCloudMaterial({
      shape: 2,
      treeReveal: true,
      wave: true,
      sway: true,
      brightness: 1.0,
    });
    this.addPoints(accent, accentMat, this.rig, 3);

    // ── 4. Twinkling gold dust ──
    const dust = new PointsBuilder();
    const dustCount = low ? 310 : 490;
    for (let i = 0; i < dustCount; i++) {
      const t = 0.015 + rand() * 0.9;
      const theta = rand() * TAU;
      const coneR = BASE_R * Math.pow(1 - t * 0.97, 0.95);
      const rr = Math.max(0.06, coneR * (0.82 + rand() * 0.3));
      const y = BASE_Y + 0.25 + t * (TREE_H - 0.2) + gauss(rand) * 0.09;
      const c = pickWeighted(rand, DUST_PALETTE).clone().multiplyScalar(0.8 + rand() * 0.3);
      const size = 0.026 + Math.pow(rand(), 1.8) * 0.046;
      dust.add(Math.cos(theta) * rr, y, Math.sin(theta) * rr, c, size, 0.55 + rand() * 0.4, 1.4 + rand() * 2.8, rand());
    }
    const dustMat = this.createCloudMaterial({
      shape: 1,
      treeReveal: true,
      wave: true,
      sway: true,
      brightness: 1.02,
      glitter: true,
    });
    this.addPoints(dust, dustMat, this.rig, 4);
  }

  private buildOrnaments(rand: () => number): void {
    const low = this.lowPower;
    const count = low ? 26 : 34;
    const sphereGeo = new THREE.SphereGeometry(1, 26, 18);
    const capGeo = new THREE.CylinderGeometry(0.2, 0.27, 0.3, 10);
    const glowTex = createRadialTexture(128);
    const capMat = new THREE.MeshStandardMaterial({
      color: '#e7b658',
      metalness: 0.9,
      roughness: 0.25,
      emissive: '#9c6418',
      emissiveIntensity: 0.35,
      envMapIntensity: 1.4,
    });

    this.ornamentsGroup = new THREE.Group();
    this.ornamentsGroup.name = 'ornaments';
    this.rig.add(this.ornamentsGroup);

    for (let i = 0; i < count; i++) {
      const t = 0.07 + (0.83 * (i + 0.45)) / count;
      const theta = i * 2.39996323 + 0.72 + (rand() - 0.5) * 0.25;
      const coneR = BASE_R * Math.pow(1 - t, 0.92);
      const rr = Math.max(0.3, coneR * 0.985 + 0.025);
      const y = BASE_Y + 0.26 + t * (TREE_H - 0.36) - 0.09 - rand() * 0.04;
      const radius = (t > 0.8 ? 0.074 : 0.086) + rand() * 0.053;

      const defIndex = ORNAMENT_SEQUENCE[i % ORNAMENT_SEQUENCE.length];
      const def = ORNAMENT_DEFS[defIndex];
      const color = new THREE.Color(def.hex);

      const node = new THREE.Group();
      node.position.set(Math.cos(theta) * rr, y, Math.sin(theta) * rr);

      const body = new THREE.Group();
      node.add(body);

      const mat = new THREE.MeshPhysicalMaterial({
        color: color.clone(),
        metalness: def.metalness,
        roughness: def.roughness,
        clearcoat: 1,
        clearcoatRoughness: 0.12,
        emissive: color.clone(),
        emissiveIntensity: 0.24,
        envMapIntensity: 1.5,
      });

      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.scale.setScalar(radius);
      body.add(mesh);

      const cap = new THREE.Mesh(capGeo, capMat);
      cap.scale.setScalar(radius);
      cap.position.y = radius * 1.06;
      body.add(cap);

      cap.rotation.y = rand() * TAU;

      const glowMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: color.clone().lerp(C.champagne, 0.25),
        transparent: true,
        depthWrite: false,
        depthTest: false,
        opacity: 0.22,
        toneMapped: false,
      });
      setAlphaSafeAdditive(glowMat);
      const glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(radius * 5.2);
      glow.renderOrder = 8;
      node.add(glow);

      this.ornamentsGroup.add(node);

      const ornament: Ornament = {
        index: i,
        note: NOTE_SEQUENCE[i % NOTE_SEQUENCE.length],
        hex: def.hex,
        color,
        radius,
        basePos: node.position.clone(),
        phase: rand() * TAU,
        pulse: 0,
        pulseDelay: 0,
        hover: 0,
        node,
        body,
        glow,
        glowMat,
        mat,
      };
      node.scale.setScalar(0.0001);
      this.ornaments.push(ornament);
    }
  }

  private buildStar(): void {
    this.starGroup = new THREE.Group();
    this.starGroup.position.set(0, STAR_Y, 0);
    this.rig.add(this.starGroup);

    const geo = createStarGeometry(0.5, 0.208, 0.14);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
    });
    this.starMesh = new THREE.Mesh(geo, mat);
    this.starMesh.rotation.order = 'YXZ';
    this.starGroup.add(this.starMesh);

    const radial = createRadialTexture(128);
    const beam = createBeamTexture();

    const makeBeam = (
      // helper kept close to its sprite configuration

      rotation: number,
      sx: number,
      sy: number,
      color: string,
      opacity: number,
    ): THREE.Sprite => {
      const m = new THREE.SpriteMaterial({
        map: beam,
        color,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        opacity,
        rotation,
        toneMapped: false,
      });
      setAlphaSafeAdditive(m);
      const s = new THREE.Sprite(m);
      s.scale.set(sx, sy, 1);
      s.renderOrder = 9;
      this.starGroup.add(s);
      this.starBeamMats.push(m);
      this.starBeams.push(s);
      this.starBeamBase.push({ x: sx, y: sy });
      return s;
    };

    // vertical, horizontal, then the two diagonal sparkles
    makeBeam(0, 0.62, 3.25, '#ffe0a4', 0.42);
    makeBeam(0, 5.2, 0.66, '#ffe8bb', 0.68);
    makeBeam(Math.PI / 4, 2.1, 0.38, '#ffd896', 0.28);
    makeBeam(-Math.PI / 4, 2.1, 0.38, '#ffd896', 0.28);

    this.starCoreMat = new THREE.SpriteMaterial({
      map: radial,
      color: '#ffc35c',
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0.46,
      toneMapped: false,
    });
    setAlphaSafeAdditive(this.starCoreMat);
    this.starCore = new THREE.Sprite(this.starCoreMat);
    this.starCore.scale.setScalar(1.52);
    this.starCore.renderOrder = 7;
    this.starGroup.add(this.starCore);

    this.starLight = new THREE.PointLight('#ffcf84', 16, 10, 2);
    this.starLight.position.set(0, 0, 0.55);
    this.starGroup.add(this.starLight);

    this.starGroup.scale.setScalar(0.0001);
  }

  private buildGifts(rand: () => number): void {
    const ribbonGold = new THREE.MeshStandardMaterial({
      color: '#f3c46c',
      metalness: 0.9,
      roughness: 0.22,
      emissive: '#b97a20',
      emissiveIntensity: 0.34,
      envMapIntensity: 1.6,
    });
    const ribbonPearl = new THREE.MeshStandardMaterial({
      color: '#f8e7d2',
      metalness: 0.65,
      roughness: 0.25,
      emissive: '#a98555',
      emissiveIntensity: 0.22,
      envMapIntensity: 1.5,
    });

    const specs = [
      { w: 0.66, h: 0.5, d: 0.6, color: '#0d5c4a', angle: 0.86, radius: 1.56, yaw: 0.22, ribbon: 0 },
      { w: 0.46, h: 0.39, d: 0.46, color: '#8f1f35', angle: 1.47, radius: 1.86, yaw: -0.28, ribbon: 1 },
      { w: 0.72, h: 0.45, d: 0.58, color: '#172b56', angle: 2.16, radius: 1.6, yaw: 0.3, ribbon: 0 },
      { w: 0.42, h: 0.35, d: 0.42, color: '#4d2e62', angle: 0.38, radius: 1.84, yaw: -0.35, ribbon: 1 },
    ];

    for (const s of specs) {
      const group = buildGift(s.w, s.h, s.d, s.color, s.ribbon === 0 ? ribbonGold : ribbonPearl);
      group.position.set(
        Math.cos(s.angle) * s.radius,
        GROUND_Y,
        Math.sin(s.angle) * s.radius,
      );
      group.rotation.y = Math.PI / 2 - s.angle + s.yaw;
      group.scale.setScalar(0.0001);
      group.visible = false;
      this.rig.add(group);
      this.gifts.push({ group, phase: rand() * TAU });
    }
  }

  private buildGround(): void {
    this.groundMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.shared.uTime,
        uIntro: this.shared.uIntro,
      },
      vertexShader: GROUND_VERT,
      fragmentShader: GROUND_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      toneMapped: true,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 8.2), this.groundMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = GROUND_Y - 0.004;
    mesh.renderOrder = 0;
    this.rig.add(mesh);
  }

  private buildBackground(rand: () => number): void {
    const low = this.lowPower;

    // ── starfield with a faint milky band ──
    const soft = new PointsBuilder();
    const sparkle = new PointsBuilder();
    const starCount = low ? 440 : 760;

    for (let i = 0; i < starCount; i++) {
      let x = (rand() - 0.5) * 54;
      let y = -8 + rand() * 25;
      if (rand() < 0.4) {
        x = (rand() - 0.5) * 46;
        y = -2.5 + x * 0.36 + gauss(rand) * 2.3;
      }
      const z = -12 - rand() * 22;
      const c = pickWeighted(rand, STAR_PALETTE).clone().multiplyScalar(0.42 + rand() * 0.62);
      const isSparkle = rand() < 0.3;
      const size = isSparkle ? 0.068 + rand() * 0.062 : 0.03 + rand() * 0.036;
      const target = isSparkle ? sparkle : soft;
      target.add(x, y, z, c, size, 0.45 + rand() * 0.5, 0.6 + rand() * 1.8, rand());
    }

    const bgSoftMat = this.createCloudMaterial({
      shape: 0,
      brightness: 0.95,
      depthTest: false,
    });
    const bgSparkleMat = this.createCloudMaterial({
      shape: 1,
      brightness: 1.05,
      depthTest: false,
      glitter: false,
    });
    this.bgStarsGroup = new THREE.Group();
    this.addPoints(soft, bgSoftMat, this.bgStarsGroup, -12);
    this.addPoints(sparkle, bgSparkleMat, this.bgStarsGroup, -11);
    this.scene.add(this.bgStarsGroup);

    // ── snow ──
    const snowGeo = new THREE.BufferGeometry();
    const snowCount = low ? 380 : 700;
    const positions = new Float32Array(snowCount * 3);
    const colors = new Float32Array(snowCount * 3);
    const sizes = new Float32Array(snowCount);
    const phases = new Float32Array(snowCount);
    const speeds = new Float32Array(snowCount);

    for (let i = 0; i < snowCount; i++) {
      positions[i * 3] = (rand() - 0.5) * 17;
      positions[i * 3 + 1] = rand() * 11.6;
      positions[i * 3 + 2] = -3 + rand() * 9.2;
      const c = SNOW_PALETTE[Math.floor(rand() * SNOW_PALETTE.length)].clone().multiplyScalar(0.62 + rand() * 0.4);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
      const big = rand() < 0.07;
      sizes[i] = big ? 0.054 + rand() * 0.032 : 0.024 + rand() * 0.027;
      phases[i] = rand();
      speeds[i] = 0.45 + rand() * 0.65 + (big ? 0.15 : 0);
    }
    snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    snowGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    snowGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

    this.snowMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.shared.uTime,
        uSnowTime: { value: 0 },
        uPixelScale: this.shared.uPixelScale,
        uDpr: this.shared.uDpr,
        uBrightness: { value: 0.82 },
        uOpacity: { value: 1 },
      },
      defines: { POINT_SHAPE: 0, USE_NORMAL: 0 },
      vertexShader: SNOW_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      toneMapped: true,
    });
    const snow = new THREE.Points(snowGeo, this.snowMat);
    snow.frustumCulled = false;
    snow.renderOrder = 15;
    this.scene.add(snow);

    // ── floating fireflies / star dust orbiting the tree ──
    const flyCount = low ? 62 : 110;
    const flyGeo = new THREE.BufferGeometry();
    const flyPos = new Float32Array(flyCount * 3);
    const flyCol = new Float32Array(flyCount * 3);
    const flySize = new Float32Array(flyCount);
    const flyPhase = new Float32Array(flyCount);
    const flySpeed = new Float32Array(flyCount);
    const flyTwinkle = new Float32Array(flyCount);
    const flyOrbit = new Float32Array(flyCount * 4);

    for (let i = 0; i < flyCount; i++) {
      const c = pickWeighted(rand, FIREFLY_PALETTE).clone().multiplyScalar(0.8 + rand() * 0.45);
      flyCol[i * 3] = c.r;
      flyCol[i * 3 + 1] = c.g;
      flyCol[i * 3 + 2] = c.b;
      flySize[i] = 0.042 + Math.pow(rand(), 1.6) * 0.06;
      flyPhase[i] = rand();
      flySpeed[i] = 0.8 + rand() * 1.8;
      flyTwinkle[i] = 0.55 + rand() * 0.4;
      flyOrbit[i * 4] = 1.55 + rand() * 0.75;
      flyOrbit[i * 4 + 1] = -2.0 + rand() * 4.9;
      flyOrbit[i * 4 + 2] = rand() * TAU;
      flyOrbit[i * 4 + 3] = (0.035 + rand() * 0.1) * (rand() < 0.18 ? -1 : 1);
    }
    flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPos, 3));
    flyGeo.setAttribute('aColor', new THREE.BufferAttribute(flyCol, 3));
    flyGeo.setAttribute('aSize', new THREE.BufferAttribute(flySize, 1));
    flyGeo.setAttribute('aPhase', new THREE.BufferAttribute(flyPhase, 1));
    flyGeo.setAttribute('aSpeed', new THREE.BufferAttribute(flySpeed, 1));
    flyGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(flyTwinkle, 1));
    flyGeo.setAttribute('aOrbit', new THREE.BufferAttribute(flyOrbit, 4));

    const flyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.shared.uTime,
        uPixelScale: this.shared.uPixelScale,
        uDpr: this.shared.uDpr,
        uBrightness: { value: 1.25 },
        uOpacity: { value: 1 },
      },
      defines: { POINT_SHAPE: 1, USE_NORMAL: 0 },
      vertexShader: ORBIT_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      toneMapped: true,
    });
    this.fireflies = new THREE.Points(flyGeo, flyMat);
    this.fireflies.frustumCulled = false;
    this.fireflies.renderOrder = 5;
    this.scene.add(this.fireflies);
  }

  private buildWishStars(): void {
    const n = WISH_CAPACITY;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const sizes = new Float32Array(n);
    const phases = new Float32Array(n);
    const speeds = new Float32Array(n);
    const twinkles = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      phases[i] = Math.random();
      speeds[i] = 2.2 + Math.random() * 1.8;
      twinkles[i] = 0.55;
      this.wishStars.push({
        active: false,
        id: '',
        color: new THREE.Color('#ffd27a'),
        angle0: 0,
        radius: 1.9,
        y: 0,
        speed: 0.12,
        phase: 0,
        progress: 1,
        delay: 0,
        trailAcc: 0,
      });
    }

    this.wishPosAttr = new THREE.BufferAttribute(positions, 3);
    this.wishColAttr = new THREE.BufferAttribute(colors, 3);
    this.wishSizAttr = new THREE.BufferAttribute(sizes, 1);
    this.wishPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.wishColAttr.setUsage(THREE.DynamicDrawUsage);
    this.wishSizAttr.setUsage(THREE.DynamicDrawUsage);

    const phaseAttr = new THREE.BufferAttribute(phases, 1);
    const speedAttr = new THREE.BufferAttribute(speeds, 1);
    const twinkleAttr = new THREE.BufferAttribute(twinkles, 1);

    geo.setAttribute('position', this.wishPosAttr);
    geo.setAttribute('aColor', this.wishColAttr);
    geo.setAttribute('aSize', this.wishSizAttr);
    geo.setAttribute('aPhase', phaseAttr);
    geo.setAttribute('aSpeed', speedAttr);
    geo.setAttribute('aTwinkle', twinkleAttr);

    // A soft coloured aura drawn underneath each four-point wish star.
    const haloGeo = new THREE.BufferGeometry();
    this.wishHaloSizAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
    this.wishHaloSizAttr.setUsage(THREE.DynamicDrawUsage);
    haloGeo.setAttribute('position', this.wishPosAttr);
    haloGeo.setAttribute('aColor', this.wishColAttr);
    haloGeo.setAttribute('aSize', this.wishHaloSizAttr);
    haloGeo.setAttribute('aPhase', phaseAttr);
    haloGeo.setAttribute('aSpeed', speedAttr);
    haloGeo.setAttribute('aTwinkle', twinkleAttr);

    const haloMat = this.createCloudMaterial({
      shape: 2,
      brightness: 0.42,
      depthTest: false,
    });
    this.wishHaloPoints = new THREE.Points(haloGeo, haloMat);
    this.wishHaloPoints.frustumCulled = false;
    this.wishHaloPoints.renderOrder = 11;
    this.rig.add(this.wishHaloPoints);

    const wishMat = this.createCloudMaterial({
      shape: 1,
      brightness: 1.4,
      depthTest: false,
    });
    this.wishPoints = new THREE.Points(geo, wishMat);
    this.wishPoints.frustumCulled = false;
    this.wishPoints.renderOrder = 12;
    this.rig.add(this.wishPoints);
  }

  private buildHitCone(): void {
    const geo = new THREE.ConeGeometry(BASE_R * 0.9, TREE_H + 0.2, 20, 1, true);
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    this.hitCone = new THREE.Mesh(geo, mat);
    this.hitCone.position.y = BASE_Y + TREE_H / 2 + 0.1;
    this.rig.add(this.hitCone);
  }

  // ───────────────────────────────────────────────────────────── public ──

  /** Begin the light-up intro (call once the loader begins fading out). */
  startIntro(): void {
    this.introStarted = true;
    this.startDelay = 0.05;
  }

  syncWishes(wishes: WishVisual[]): void {
    for (let i = 0; i < WISH_CAPACITY; i++) {
      const s = this.wishStars[i];
      s.active = false;
      s.id = '';
    }
    const count = Math.min(wishes.length, WISH_CAPACITY);
    const start = Math.max(0, wishes.length - WISH_CAPACITY);
    for (let i = 0; i < count; i++) {
      const w = wishes[start + i];
      const s = this.wishStars[i];
      Object.assign(s, orbitParams(i));
      s.active = true;
      s.id = w.id;
      s.color.set(w.color);
      s.progress = 1;
      s.delay = 0;
      s.trailAcc = 0;
    }
    this.wishSerial = count;
    this.wishCursor = count % WISH_CAPACITY;
  }

  addWishStar(wish: WishVisual): void {
    const slot = this.wishCursor;
    const params = orbitParams(this.wishSerial);
    this.wishSerial++;
    this.wishCursor = (this.wishCursor + 1) % WISH_CAPACITY;

    const s = this.wishStars[slot];
    Object.assign(s, params);
    s.active = true;
    s.id = wish.id;
    s.color.set(wish.color);
    s.progress = 0;
    s.delay = 0.32;
    s.trailAcc = 0;

    // A little puff of light where the wish lifts off.
    this.rig.updateMatrixWorld(true);
    const launch = this.tmpA.set(0, -2.42, 1.02);
    this.rig.localToWorld(launch);
    this.sparkSystem.spawnBurst(launch, {
      count: this.lowPower ? 16 : 24,
      colors: [C.gold, C.champagne, s.color],
      speedMin: 0.25,
      speedMax: 0.95,
      sizeMin: 0.03,
      sizeMax: 0.062,
      lifeMin: 0.5,
      lifeMax: 1.05,
      gravity: 0.15,
      drag: 1.6,
      bias: this.tmpB.set(0, 0.65, 0),
    });
  }

  triggerWave(localOrigin: THREE.Vector3, strength = 1): void {
    this.shared.uWaveOrigin.value.copy(localOrigin);
    this.shared.uWaveStart.value = this.elapsed;
    this.shared.uWaveStrength.value = strength;
  }

  triggerFinale(): boolean {
    if (this.elapsed - this.lastFinale < 0.75) return false;
    this.lastFinale = this.elapsed;

    this.triggerWave(this.tmpA.set(0, STAR_Y, 0), 1.25);
    this.starPulse = 1;
    this.wishFlash = 1;

    // Ornament cascade from star to base.
    const sorted = [...this.ornaments].sort((a, b) => b.basePos.y - a.basePos.y);
    sorted.forEach((o, i) => {
      o.pulseDelay = 0.05 + i * 0.034;
    });

    const low = this.lowPower;
    const t0 = this.elapsed;
    const bursts: FinaleBurst[] = [
      {
        time: t0 + 0.02,
        position: [0, 2.78, 0.95],
        colors: WISH_GOLD_COLORS,
        count: low ? 80 : 120,
        speedMin: 1.3,
        speedMax: 2.7,
        gravity: 0.95,
        drag: 1.55,
        shell: 0.42,
        flattenZ: 0.8,
      },
      {
        time: t0 + 0.18,
        position: [-1.55, 1.9, 1.15],
        colors: TAP_FIRE_COLORS,
        count: low ? 72 : 112,
        speedMin: 1.5,
        speedMax: 3.0,
        gravity: 1.15,
        drag: 1.45,
        shell: 0.38,
        flattenZ: 1,
      },
      {
        time: t0 + 0.4,
        position: [1.55, 2.45, 0.85],
        colors: [C.gold, C.amber, C.champagne, C.warmWhite, C.gold],
        count: low ? 72 : 112,
        speedMin: 1.5,
        speedMax: 3.1,
        gravity: 1.1,
        drag: 1.4,
        shell: 0.36,
        flattenZ: 1,
      },
      {
        time: t0 + 0.64,
        position: [0.1, 3.28, 0.45],
        colors: TAP_ICE_COLORS,
        count: low ? 78 : 124,
        speedMin: 1.4,
        speedMax: 2.9,
        gravity: 1.05,
        drag: 1.5,
        shell: 0.36,
        flattenZ: 1,
      },
      {
        time: t0 + 0.92,
        position: [-1.72, 0.55, 1.35],
        colors: TAP_ICE_COLORS,
        count: low ? 50 : 84,
        speedMin: 1.2,
        speedMax: 2.5,
        gravity: 1.0,
        drag: 1.55,
        shell: 0.4,
        flattenZ: 1,
      },
      {
        time: t0 + 1.14,
        position: [1.78, 0.78, 1.3],
        colors: TAP_FIRE_COLORS,
        count: low ? 54 : 90,
        speedMin: 1.2,
        speedMax: 2.6,
        gravity: 1.0,
        drag: 1.55,
        shell: 0.4,
        flattenZ: 1,
      },
    ];
    this.finaleQueue.push(...bursts);

    if (!this.reducedMotion) {
      this.yawVel = clamp(this.yawVel + (low ? 0.32 : 0.46), -3, 3);
    }

    return true;
  }

  // ──────────────────────────────────────────────────────────── pointer ──

  private onContextMenu = (e: Event): void => e.preventDefault();

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 1) {
      this.primaryId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.downTime = performance.now();
      this.lastMoveTime = this.downTime;
      this.moved = false;
      this.dragging = true;
      this.spin = 0;
      this.lastDragTime = this.elapsed;
      this.yawVel = 0;
      this.hoverOrnament = -1;
      this.hoverStar = false;
      this.canvas.style.cursor = 'grabbing';
    } else if (this.pointers.size === 2) {
      this.pinchDist = this.currentPinchDistance();
      this.moved = true;
      this.primaryId = null;
    }
    this.events.onFirstInteract?.();
  };

  private currentPinchDistance(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private onPointerMove = (e: PointerEvent): void => {
    const active = this.pointers.get(e.pointerId);

    if (active) {
      active.x = e.clientX;
      active.y = e.clientY;

      if (this.pointers.size >= 2) {
        const d = this.currentPinchDistance();
        if (this.pinchDist > 0 && d > 0) {
          this.targetZoom = clamp(this.targetZoom * (d / this.pinchDist), MIN_ZOOM, MAX_ZOOM);
        }
        this.pinchDist = d;
        this.moved = true;
        return;
      }

      if (e.pointerId !== this.primaryId) return;

      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 7) this.moved = true;

      const now = performance.now();
      const dt = clamp((now - this.lastMoveTime) / 1000, 0.008, 0.05);
      this.lastMoveTime = now;

      const dyaw = dx * 0.0062;
      this.rig.rotation.y += dyaw;
      this.targetPitch = clamp(this.targetPitch + dy * 0.0026, PITCH_MIN, PITCH_MAX);
      const instVel = dyaw / dt;
      this.yawVel = clamp(lerp(this.yawVel, instVel, 0.36), -2.7, 2.7);
      this.lastDragTime = this.elapsed;
      return;
    }

    if (e.pointerType === 'mouse') {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      this.pointerNX = (x / rect.width) * 2 - 1;
      this.pointerNY = -((y / rect.height) * 2 - 1);
      this.updateHover(x, y, rect);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    const wasSingle = this.pointers.size === 1;
    const isPrimary = this.primaryId === e.pointerId;
    const wasTap =
      e.type === 'pointerup' &&
      wasSingle &&
      isPrimary &&
      !this.moved &&
      performance.now() - this.downTime < 700;

    const tapX = e.clientX;
    const tapY = e.clientY;

    this.pointers.delete(e.pointerId);
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    if (this.pointers.size === 0) {
      this.primaryId = null;
      this.dragging = false;
      this.lastDragTime = this.elapsed;
      this.canvas.style.cursor = 'grab';
      if (wasTap) {
        this.handleTap(tapX, tapY);
      }
      if (e.pointerType === 'mouse') {
        const rect = this.canvas.getBoundingClientRect();
        this.updateHover(tapX - rect.left, tapY - rect.top, rect);
      }
    } else {
      const remaining = [...this.pointers.entries()][0];
      this.primaryId = remaining[0];
      this.lastX = remaining[1].x;
      this.lastY = remaining[1].y;
      this.lastMoveTime = performance.now();
      this.pinchDist = 0;
      this.moved = true;
    }
  };

  private onPointerLeave = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || this.pointers.size > 0) return;
    this.pointerNX = 0;
    this.pointerNY = 0;
    this.hoverOrnament = -1;
    this.hoverStar = false;
    this.canvas.style.cursor = 'grab';
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 28 : e.deltaY;
    this.targetZoom = clamp(
      this.targetZoom * Math.exp(clamp(delta, -240, 240) * 0.0011),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    this.events.onFirstInteract?.();
  };

  private pickOrnament(
    x: number,
    y: number,
    rect: DOMRect,
    touch: boolean,
  ): Ornament | null {
    let best: Ornament | null = null;
    let bestScore = Infinity;
    const camPos = this.camera.position;
    const pxPerWorldScale = this.shared.uPixelScale.value / this.dpr;

    for (const o of this.ornaments) {
      o.node.getWorldPosition(this.tmpA);
      const worldDist = this.tmpA.distanceTo(camPos);
      this.tmpA.project(this.camera);
      if (this.tmpA.z < -1 || this.tmpA.z > 1) continue;
      const sx = (this.tmpA.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpA.y * 0.5 + 0.5) * rect.height;
      const rPx = (o.radius * pxPerWorldScale) / Math.max(worldDist, 1);
      const threshold = Math.max(touch ? 16 : 9, rPx * (touch ? 1.35 : 1.1) + (touch ? 8 : 3));
      const d = Math.hypot(sx - x, sy - y);
      if (d <= threshold) {
        const score = d / threshold;
        if (score < bestScore) {
          bestScore = score;
          best = o;
        }
      }
    }
    return best;
  }

  private pickStar(x: number, y: number, rect: DOMRect, touch: boolean): boolean {
    if (this.starReveal < 0.4) return false;
    this.starGroup.getWorldPosition(this.tmpA);
    const worldDist = this.tmpA.distanceTo(this.camera.position);
    this.tmpA.project(this.camera);
    const sx = (this.tmpA.x * 0.5 + 0.5) * rect.width;
    const sy = (-this.tmpA.y * 0.5 + 0.5) * rect.height;
    const pxPerWorldScale = this.shared.uPixelScale.value / this.dpr;
    const rPx = (0.46 * pxPerWorldScale) / Math.max(worldDist, 1);
    const threshold = Math.max(touch ? 27 : 17, rPx * 1.18 + (touch ? 8 : 4));
    return Math.hypot(sx - x, sy - y) <= threshold;
  }

  private updateHover(x: number, y: number, rect: DOMRect): void {
    if (this.dragging) return;
    const orn = this.pickOrnament(x, y, rect, false);
    this.hoverOrnament = orn ? orn.index : -1;
    this.hoverStar = !orn && this.pickStar(x, y, rect, false);
    this.canvas.style.cursor = orn || this.hoverStar ? 'pointer' : 'grab';
  }

  private handleTap(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    // 1) bauble
    const orn = this.pickOrnament(x, y, rect, true);
    if (orn) {
      this.pulseOrnament(orn, 1);
      this.events.onOrnament({ index: orn.index, note: orn.note, color: orn.hex });
      return;
    }

    // 2) tree topper
    if (this.pickStar(x, y, rect, true)) {
      this.events.onStar();
      return;
    }

    // 3) the tree itself — send a ripple of light through the needles
    this.ndc.set((x / rect.width) * 2 - 1, -((y / rect.height) * 2 - 1));
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.hitCone, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const local = this.rig.worldToLocal(hit.point.clone());
      this.triggerWave(local, 1.05);
      this.sparkSystem.spawnBurst(hit.point, {
        count: this.lowPower ? 34 : 52,
        colors: TAP_BURST_COLORS,
        speedMin: 0.45,
        speedMax: 1.7,
        sizeMin: 0.028,
        sizeMax: 0.064,
        lifeMin: 0.55,
        lifeMax: 1.2,
        gravity: 0.7,
        drag: 1.65,
        bias: this.tmpB.set(0, 0.28, 0),
      });
      this.events.onTreePulse();
    }
  }

  private pulseOrnament(o: Ornament, strength: number): void {
    o.pulse = Math.max(o.pulse, strength);
    o.pulseDelay = 0;
    this.scene.updateMatrixWorld(true);
    o.node.getWorldPosition(this.tmpA);
    const colors = [o.color, C.gold, C.champagne, o.color.clone().lerp(C.white, 0.4)];
    this.sparkSystem.spawnBurst(this.tmpA, {
      count: this.lowPower ? 28 : 42,
      colors,
      speedMin: 0.35,
      speedMax: 1.35,
      sizeMin: 0.026,
      sizeMax: 0.058,
      lifeMin: 0.55,
      lifeMax: 1.15,
      gravity: 0.55,
      drag: 1.85,
      bias: this.tmpB.set(0, 0.22, 0),
    });
  }

  // ────────────────────────────────────────────────────────────── frame ──

  private tick = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);

    const rawDt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0, 0.05);
    this.elapsed += dt;

    // intro progress
    if (this.introStarted && this.intro < 1) {
      if (this.startDelay > 0) {
        this.startDelay -= dt;
      } else {
        this.intro = Math.min(1, this.intro + dt / 2.35);
      }
    }

    const t = this.elapsed;
    this.shared.uTime.value = t;
    this.shared.uIntro.value = this.intro;

    // camera zoom + auto spin + pitch
    this.zoom = damp(this.zoom, this.targetZoom, 7, dt);
    this.pitch = damp(this.pitch, this.targetPitch, 8, dt);
    this.parallaxX = damp(this.parallaxX, this.pointerNX, 3.5, dt);
    this.parallaxY = damp(this.parallaxY, this.pointerNY, 3.5, dt);

    const idleFor = t - this.lastDragTime;
    const spinTarget = !this.dragging && idleFor > 1.8 ? this.baseSpin : 0;
    this.spin = damp(this.spin, spinTarget, 1.3, dt);
    this.rig.rotation.y += (this.spin + this.yawVel) * dt;
    this.rig.rotation.x = this.pitch;
    this.rig.rotation.z = -this.parallaxX * 0.016;
    this.yawVel *= Math.exp(-dt * 4.2);
    if (Math.abs(this.yawVel) < 0.0005) this.yawVel = 0;

    const dist = this.baseDist * this.zoom;
    this.camera.position.set(this.parallaxX * 0.3, 0.42 + this.parallaxY * 0.12, dist);
    this.camera.lookAt(0, 0.25, 0);
    this.camera.updateMatrixWorld();

    // ornaments
    for (const o of this.ornaments) {
      if (o.pulseDelay > 0) {
        o.pulseDelay -= dt;
        if (o.pulseDelay <= 0) {
          o.pulseDelay = 0;
          o.pulse = 1;
        }
      }
      if (o.pulse > 0) o.pulse = Math.max(0, o.pulse - dt * 1.45);
      const hoverTarget = this.hoverOrnament === o.index ? 1 : 0;
      o.hover = damp(o.hover, hoverTarget, 10, dt);

      const hn = clamp((o.basePos.y + 2.45) / 5.6, 0, 1);
      const reveal = smooth(0, 0.34, this.intro * 1.95 - hn * 0.88);
      const appear = easeOutBack(reveal);
      o.node.scale.setScalar(Math.max(0.0001, appear));
      if (appear > 0.001) {
        o.node.position.y = o.basePos.y + Math.sin(t * 0.9 + o.phase) * 0.012;
        o.body.scale.setScalar(
          1 + 0.2 * o.pulse + 0.05 * o.hover + 0.018 * Math.sin(t * 1.4 + o.phase),
        );
        o.glow.scale.setScalar(
          o.radius *
            5.2 *
            (1 + 0.12 * Math.sin(t * 1.8 + o.phase) + 0.22 * o.hover + 0.65 * o.pulse),
        );
        o.glowMat.opacity = clamp(
          0.2 + 0.05 * Math.sin(t * 1.5 + o.phase) + 0.2 * o.hover + 0.4 * o.pulse,
          0,
          1,
        );
        o.mat.emissiveIntensity =
          0.24 + 0.07 * Math.sin(t * 1.2 + o.phase) + 0.26 * o.hover + 0.85 * o.pulse;
      }
    }

    // gifts pop in shortly after the lights begin
    const giftAppear = smooth(0.16, 0.62, this.intro);
    for (const g of this.gifts) {
      const visible = giftAppear > 0.002;
      g.group.visible = visible;
      if (visible) {
        const s = 0.72 + 0.28 * easeOutBack(giftAppear);
        g.group.scale.setScalar(Math.max(0.001, s));
      }
    }

    // star topper
    this.starReveal = smooth(0.68, 0.94, this.intro);
    this.starPulse *= Math.exp(-dt * 1.9);
    if (this.starPulse < 0.001) this.starPulse = 0;
    const starVisible = this.starReveal > 0.001;
    this.starGroup.visible = starVisible;
    if (starVisible) {
      const sc = easeOutBack(this.starReveal) * (1 + 0.1 * this.starPulse);
      this.starGroup.scale.setScalar(Math.max(0.0001, sc));
      this.starGroup.position.y = STAR_Y + Math.sin(t * 0.9) * 0.035;

      // Keep the five-pointed star turned toward the viewer while the tree spins,
      // with a slow graceful turn so it still feels three-dimensional.
      const worldYaw = Math.atan2(this.camera.position.x, this.camera.position.z);
      const wobble = Math.sin(t * 0.7) * 0.42 + Math.sin(t * 1.7) * 0.06;
      this.starMesh.rotation.y = worldYaw - this.rig.rotation.y + wobble;
      this.starMesh.rotation.z = Math.sin(t * 0.55 + 0.8) * 0.08;

      const pulse = this.starPulse;
      const flicker = 0.04 * Math.sin(t * 2.1) + 0.025 * Math.sin(t * 3.7 + 1.3);
      this.starCore.scale.setScalar(1.62 * (1 + flicker + pulse * 0.95));
      this.starCoreMat.opacity = clamp(0.5 + flicker * 1.2 + pulse * 0.4, 0, 1);
      const glowPulse = 0.06 * Math.sin(t * 2.4) + pulse * 0.55;
      this.starMesh.material.color.setRGB(
        1 + glowPulse,
        0.94 + glowPulse * 0.8,
        0.78 + glowPulse * 0.45,
      );
      this.starLight.intensity = (13 + 2 * Math.sin(t * 2.0)) * (1 + pulse * 1.8);

      const baseOpacity = [0.4, 0.62, 0.26, 0.26];
      for (let i = 0; i < this.starBeams.length; i++) {
        const b = this.starBeams[i];
        const base = this.starBeamBase[i];
        const wob = 0.08 * Math.sin(t * (1.2 + i * 0.23) + i * 1.7);
        const alongX = i !== 0;
        if (alongX) {
          b.scale.set(base.x * (1 + wob + pulse * 1.0), base.y * (1 + pulse * 0.4), 1);
        } else {
          b.scale.set(base.x * (1 + pulse * 0.4), base.y * (1 + wob + pulse * 1.0), 1);
        }
        this.starBeamMats[i].opacity = clamp(
          baseOpacity[i] * (0.92 + wob * 0.8 + pulse * 0.5),
          0,
          1,
        );
      }
    }

    // wish stars
    this.wishFlash *= Math.exp(-dt * 1.7);
    if (this.wishFlash < 0.001) this.wishFlash = 0;
    this.updateWishStars(dt);

    // scheduled fireworks
    if (this.finaleQueue.length > 0) {
      const remaining: FinaleBurst[] = [];
      for (const f of this.finaleQueue) {
        if (t >= f.time) {
          this.tmpA.set(f.position[0], f.position[1], f.position[2]);
          this.sparkSystem.spawnBurst(this.tmpA, {
            count: f.count,
            colors: f.colors,
            speedMin: f.speedMin,
            speedMax: f.speedMax,
            sizeMin: 0.032,
            sizeMax: 0.074,
            lifeMin: 0.95,
            lifeMax: 1.85,
            gravity: f.gravity,
            drag: f.drag,
            shell: f.shell,
            flattenZ: f.flattenZ,
          });
        } else {
          remaining.push(f);
        }
      }
      this.finaleQueue = remaining;
    }

    // background, snow & sparks
    this.bgStarsGroup.rotation.z = t * 0.004;
    this.snowTime += dt * this.snowRate;
    (this.snowMat.uniforms.uSnowTime as { value: number }).value = this.snowTime;
    this.sparkSystem.update(dt, t);

    this.renderer.render(this.scene, this.camera);
  };

  private updateWishStars(dt: number): void {
    const pos = this.wishPosAttr.array as Float32Array;
    const col = this.wishColAttr.array as Float32Array;
    const siz = this.wishSizAttr.array as Float32Array;
    const haloSiz = this.wishHaloSizAttr.array as Float32Array;
    const t = this.elapsed;
    const flash = 1 + this.wishFlash * 2.2;

    for (let i = 0; i < WISH_CAPACITY; i++) {
      const s = this.wishStars[i];
      if (!s.active) {
        siz[i] = 0;
        haloSiz[i] = 0;
        col[i * 3] = 0;
        col[i * 3 + 1] = 0;
        col[i * 3 + 2] = 0;
        pos[i * 3] = 0;
        pos[i * 3 + 1] = -100;
        pos[i * 3 + 2] = 0;
        continue;
      }

      if (s.delay > 0) {
        s.delay -= dt;
      } else if (s.progress < 1) {
        s.progress = Math.min(1, s.progress + dt / 2.5);
      }

      const ang = s.angle0 + t * s.speed;
      const tx = Math.cos(ang) * s.radius;
      const tz = Math.sin(ang) * s.radius;
      const ty = s.y + Math.sin(t * 0.8 + s.phase) * 0.16;

      const p = s.progress;
      const e = easeOutCubic(p);
      const swirl = Math.sin(p * Math.PI);
      const x = lerp(0, tx, e) + Math.cos(ang + 1.2) * swirl * 0.34;
      const y = lerp(-2.5, ty, e) + Math.sin(p * Math.PI) * 0.46;
      const z = lerp(1.02, tz, e) + Math.sin(ang + 1.2) * swirl * 0.34;

      const settle = smooth(0, 0.22, p);
      const flight = 1 - smooth(0.8, 1.0, p);
      const tw = 0.8 + 0.2 * Math.sin(t * 3.0 + s.phase * 3.0);
      const bright = (1.3 * tw + flight * 0.55) * flash * settle;
      const c = s.color;

      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      col[i * 3] = c.r * bright;
      col[i * 3 + 1] = c.g * bright;
      col[i * 3 + 2] = c.b * bright;
      const starSize =
        (0.165 + flight * 0.16) *
        (0.85 + 0.15 * tw) *
        (0.45 + 0.55 * settle) *
        (1 + this.wishFlash * 0.35);
      siz[i] = starSize;
      haloSiz[i] = starSize * 2.15;

      if (p > 0 && p < 1 && s.delay <= 0) {
        s.trailAcc += dt;
        if (s.trailAcc >= 0.038) {
          this.rig.updateMatrixWorld(true);
          this.tmpA.set(x, y, z);
          this.rig.localToWorld(this.tmpA);
          while (s.trailAcc >= 0.038) {
            s.trailAcc -= 0.038;
            this.sparkSystem.spawnTrail(this.tmpA, c);
          }
        }
      } else {
        s.trailAcc = 0;
      }
    }

    this.wishPosAttr.needsUpdate = true;
    this.wishColAttr.needsUpdate = true;
    this.wishSizAttr.needsUpdate = true;
    this.wishHaloSizAttr.needsUpdate = true;
  }

  // ───────────────────────────────────────────────────────────── resize ──

  private resize(): void {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    if (!w || !h) return;
    this.aspect = w / h;

    // Keep portrait phones crisp without wasting fill rate; big screens cap at 2x.
    const cap = this.lowPower ? 1.75 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);

    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();

    const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.shared.uPixelScale.value = (h * this.dpr) / (2 * tanHalf);
    this.shared.uDpr.value = this.dpr;

    // Fit the full tree + orbiting wishes horizontally, the whole composition
    // vertically, and on narrow phones also honour the room left between the
    // headline and the bottom action bar.
    let visibleHeight = Math.max(FIT_H, FIT_W / this.aspect);
    const portraitMobile = this.aspect < 0.8 && window.innerWidth <= 900;
    if (portraitMobile) {
      const reserved = 322;
      const available = Math.max(220, h - reserved);
      visibleHeight = Math.max(visibleHeight, 5.95 * (h / available));
    }
    this.baseDist = Math.max(visibleHeight / (2 * tanHalf), 9.6);

    // Portrait screens: nudge the tree down to leave room for the headline.
    this.rigBaseY = this.aspect < 0.8 ? -0.3 : this.aspect < 1.0 ? -0.12 : 0;
    this.rig.position.y = this.rigBaseY;
    this.fireflies.position.y = this.rigBaseY;
  }

  /** Gentle fade used by the caller if the tab is hidden for a long time. */
  resetIdle(): void {
    this.lastDragTime = this.elapsed;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.sparkSystem.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }
}
