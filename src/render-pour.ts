import * as THREE from 'three';
import { HISTORY, MAX_STREAMS, MAX_FRAGMENTS, PARTICLES, LiquidStream, parcelSection, parcelCenter, particleStretch, fragmentRoundness } from './core/liquid-stream.ts';
import type { Fragment, Parcel, ParcelSection } from './core/liquid-stream.ts';
import type { Vec3 } from './core/types.ts';
import type { ResolvedTheme } from './preferences.ts';

const SIDES = 24;
export const FRAGMENT_RINGS = 18;
const FRAGMENT_VERTICES = FRAGMENT_RINGS * SIDES;
const FRAGMENT_INDEX_COUNT = (FRAGMENT_RINGS - 1) * SIDES * 6 + 2 * (SIDES - 2) * 3;
const FLOOR = -1.65;
const GOLDEN_ANGLE = 2.39996;
const WET_SLOTS = 12;
const RING_SLOTS = 20;
const TAU = Math.PI * 2;
const SIDE_ANGLES = new Float64Array(SIDES);
const SIDE_COS = new Float64Array(SIDES);
const SIDE_SIN = new Float64Array(SIDES);
for (let k = 0; k < SIDES; k++) {
  const angle = (k / SIDES) * TAU;
  SIDE_ANGLES[k] = angle;
  SIDE_COS[k] = Math.cos(angle);
  SIDE_SIN[k] = Math.sin(angle);
}

interface FragmentCache {
  readonly initialOffset: Float32Array;
  readonly sphereOffset: Float32Array;
  readonly sphereNormal: Float32Array;
}

function createFragmentIndices(): Uint16Array {
  const indices = new Uint16Array(FRAGMENT_INDEX_COUNT);
  let count = 0;
  for (let row = 0; row < FRAGMENT_RINGS - 1; row++) {
    for (let k = 0; k < SIDES; k++) {
      const v = row * SIDES + k;
      const next = row * SIDES + ((k + 1) % SIDES);
      indices[count++] = v;
      indices[count++] = v + SIDES;
      indices[count++] = next;
      indices[count++] = next;
      indices[count++] = v + SIDES;
      indices[count++] = next + SIDES;
    }
  }
  for (const row of [0, FRAGMENT_RINGS - 1]) {
    const base = row * SIDES;
    for (let k = 1; k < SIDES - 1; k++) {
      indices[count++] = base;
      // Orient end caps opposite to adjacent side boundary edges so the mesh closes consistently.
      indices[count++] = base + (row === 0 ? k : k + 1);
      indices[count++] = base + (row === 0 ? k + 1 : k);
    }
  }
  return indices;
}

function createUpNormals(vertexCount: number): Float32Array {
  const normals = new Float32Array(vertexCount * 3);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  return normals;
}

/** Recomputes smooth vertex normals only across the active vertex/index draw range. */
function computeActiveNormals(geometry: THREE.BufferGeometry, vertexCount: number, indexCount: number): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const indexAttr = geometry.index!;
  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;
  const idx = indexAttr.array as Uint16Array;

  norm.fill(0, 0, vertexCount * 3);
  for (let i = 0; i < indexCount; i += 3) {
    const ia = idx[i]! * 3;
    const ib = idx[i + 1]! * 3;
    const ic = idx[i + 2]! * 3;

    const ax = pos[ia]!, ay = pos[ia + 1]!, az = pos[ia + 2]!;
    const abx = pos[ib]! - ax, aby = pos[ib + 1]! - ay, abz = pos[ib + 2]! - az;
    const acx = pos[ic]! - ax, acy = pos[ic + 1]! - ay, acz = pos[ic + 2]! - az;

    // Matches Three.js computeVertexNormals() winding: (C - B) x (A - B) === (B - A) x (C - A).
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    norm[ia] = norm[ia]! + nx; norm[ia + 1] = norm[ia + 1]! + ny; norm[ia + 2] = norm[ia + 2]! + nz;
    norm[ib] = norm[ib]! + nx; norm[ib + 1] = norm[ib + 1]! + ny; norm[ib + 2] = norm[ib + 2]! + nz;
    norm[ic] = norm[ic]! + nx; norm[ic + 1] = norm[ic + 1]! + ny; norm[ic + 2] = norm[ic + 2]! + nz;
  }
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const x = norm[i]!, y = norm[i + 1]!, z = norm[i + 2]!;
    const lenSq = x * x + y * y + z * z;
    if (lenSq > 1e-12) {
      const inv = 1 / Math.sqrt(lenSq);
      norm[i] = x * inv;
      norm[i + 1] = y * inv;
      norm[i + 2] = z * inv;
    } else {
      norm[i] = 0;
      norm[i + 1] = 1;
      norm[i + 2] = 0;
    }
  }
  normAttr.needsUpdate = true;
}

interface ThemePourStyle {
  readonly wetColor: string;
  readonly wetInitialOpacity: number;
  readonly wetStepOpacity: number;
  readonly wetMaxOpacity: number;
  readonly wetRoughness: number;
  readonly wetClearcoat: number;
  readonly wetEnvMapIntensity: number;
  readonly ringColor: string;
  readonly ringMaxOpacity: number;
  readonly sprayColor: readonly [number, number, number];
}

const THEME_POUR_STYLES: Record<ResolvedTheme, ThemePourStyle> = {
  dark: {
    wetColor: '#2a2f37',
    wetInitialOpacity: 0.16,
    wetStepOpacity: 0.012,
    wetMaxOpacity: 0.34,
    wetRoughness: 0.04,
    wetClearcoat: 1.0,
    wetEnvMapIntensity: 1.4,
    ringColor: '#c5cbd1',
    ringMaxOpacity: 0.18,
    sprayColor: [0.76, 0.79, 0.82],
  },
  light: {
    wetColor: '#7e776a',
    wetInitialOpacity: 0.14,
    wetStepOpacity: 0.01,
    wetMaxOpacity: 0.36,
    wetRoughness: 0.05,
    wetClearcoat: 1.0,
    wetEnvMapIntensity: 1.1,
    ringColor: '#948d80',
    ringMaxOpacity: 0.22,
    sprayColor: [0.70, 0.72, 0.73],
  },
};

function createAlphaDataTexture(size: number, sampleAlpha: (u: number, v: number) => number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 2 - 1;
      const value = Math.max(0, Math.min(255, Math.round(sampleAlpha(u, v) * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = value;
      data[idx + 1] = value;
      data[idx + 2] = value;
      data[idx + 3] = value;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createSoftPuddleAlphaMap(size = 64): THREE.DataTexture {
  return createAlphaDataTexture(size, (u, v) => {
    const d = Math.hypot(u, v);
    if (d >= 0.98) return 0;
    const angle = Math.atan2(v, u);
    const wobble = 0.045 * Math.sin(angle * 3) + 0.03 * Math.cos(angle * 5 + 0.7);
    const r = d / (1 + wobble);
    if (r <= 0.38) return 1;
    if (r >= 0.92) return 0;
    const t = (r - 0.38) / (0.92 - 0.38);
    const s = t * t * (3 - 2 * t);
    return Math.pow(1 - s, 1.3);
  });
}

function createSoftRingAlphaMap(size = 64): THREE.DataTexture {
  return createAlphaDataTexture(size, (u, v) => {
    const d = Math.hypot(u, v);
    if (d >= 0.98) return 0;
    return Math.exp(-Math.pow((d - 0.8) / 0.075, 2));
  });
}

/** 연속 단면 메시, 굴절 방울, 잔물보라를 각각 제한된 버퍼에 그립니다. */
export class PourRenderer {
  readonly simulation = new LiquidStream();
  private readonly tubes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[] = [];
  private readonly fragments: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[] = [];
  private readonly drops: THREE.InstancedMesh;
  private readonly spray: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly rings: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly wet: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial>[] = [];
  private themeStyle: ThemePourStyle = THEME_POUR_STYLES.dark;
  private readonly ringAges = new Float32Array(RING_SLOTS).fill(1);
  private impactCursor = 0;
  private wetCursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tangent = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly centers = Array.from({ length: HISTORY }, () => new THREE.Vector3());
  private readonly fragSourceRows = new Float32Array(HISTORY * SIDES * 3);
  private readonly fragmentCache = new WeakMap<Fragment, FragmentCache>();
  private readonly bakedFragmentNormals: (Fragment | null)[] = Array(MAX_FRAGMENTS).fill(null);
  private readonly tubePrevIndexCount = new Int32Array(MAX_STREAMS);
  private readonly centerScratch: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly sectionScratch: ParcelSection = { width: 0, depth: 0, bend: 0, breakup: 0, pinched: false };
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    const material = new THREE.MeshPhysicalMaterial({ color: '#eef8fa', roughness: 0.035,
      transmission: 1, opacity: 1, thickness: 0.13, ior: 1.333,
      attenuationColor: new THREE.Color('#b8e0df'), attenuationDistance: 3, envMapIntensity: 0.85, fog: false });
    for (let i = 0; i < MAX_STREAMS; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(HISTORY * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('normal', new THREE.BufferAttribute(createUpNormals(HISTORY * SIDES), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setIndex(new THREE.BufferAttribute(new Uint16Array((HISTORY + 1) * SIDES * 6), 1).setUsage(THREE.DynamicDrawUsage));
      geometry.setDrawRange(0, 0);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.tubes.push(mesh);
      scene.add(mesh);
    }
    const sharedFragmentIndex = new THREE.BufferAttribute(createFragmentIndices(), 1);
    for (let i = 0; i < MAX_FRAGMENTS; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FRAGMENT_VERTICES * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('normal', new THREE.BufferAttribute(createUpNormals(FRAGMENT_VERTICES), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setIndex(sharedFragmentIndex);
      geometry.setDrawRange(0, FRAGMENT_INDEX_COUNT);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'liquid-fragment';
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.fragments.push(mesh);
      scene.add(mesh);
    }
    const dropMaterial = material.clone();
    dropMaterial.thickness = 0.018;
    dropMaterial.roughness = 0.1;
    dropMaterial.transmission = 0.98;
    dropMaterial.envMapIntensity = 0.55;
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10), dropMaterial, PARTICLES);
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drops.frustumCulled = false;
    this.drops.count = 0;
    scene.add(this.drops);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(PARTICLES), 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('fade', new THREE.BufferAttribute(new Float32Array(PARTICLES), 1).setUsage(THREE.DynamicDrawUsage));
    const sprayMaterial = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { pixelScale: { value: 500 }, uColor: { value: new THREE.Color(...this.themeStyle.sprayColor) } },
      vertexShader: `attribute float size; attribute float fade; varying float vFade; uniform float pixelScale;
        void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vFade = fade;
          gl_PointSize = clamp(size * pixelScale / max(0.1, -p.z), 1.0, 3.2); gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform vec3 uColor; varying float vFade;
        void main() { vec2 p = (gl_PointCoord - 0.5) * 2.0; float r = dot(p,p);
          if (r > 1.0) discard; float a = (1.0 - smoothstep(0.08, 1.0, r)) * vFade * 0.32;
          gl_FragColor = vec4(uColor, a); }`,
    });
    this.spray = new THREE.Points(geometry, sprayMaterial);
    this.spray.frustumCulled = false;
    scene.add(this.spray);
    const ringGeometry = new THREE.PlaneGeometry(2, 2);
    const wetGeometry = new THREE.PlaneGeometry(2, 2);
    const ringAlphaMap = createSoftRingAlphaMap();
    const wetAlphaMap = createSoftPuddleAlphaMap();
    for (let i = 0; i < RING_SLOTS; i++) {
      const ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
        color: this.themeStyle.ringColor, alphaMap: ringAlphaMap, transparent: true, opacity: 0, depthWrite: false,
      }));
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      this.rings.push(ring);
      scene.add(ring);
      if (i < WET_SLOTS) {
        const patch = new THREE.Mesh(wetGeometry, new THREE.MeshPhysicalMaterial({
          color: this.themeStyle.wetColor, alphaMap: wetAlphaMap, transparent: true, opacity: 0,
          roughness: this.themeStyle.wetRoughness, clearcoat: this.themeStyle.wetClearcoat,
          envMapIntensity: this.themeStyle.wetEnvMapIntensity, depthWrite: false,
        }));
        patch.rotation.x = -Math.PI / 2;
        patch.visible = false;
        this.wet.push(patch);
        scene.add(patch);
      }
    }
  }

  setTheme(theme: ResolvedTheme): void {
    const style = THEME_POUR_STYLES[theme];
    this.themeStyle = style;
    const uColor = this.spray.material.uniforms.uColor?.value;
    if (uColor instanceof THREE.Color) {
      uColor.setRGB(style.sprayColor[0], style.sprayColor[1], style.sprayColor[2]);
    }
    for (const patch of this.wet) {
      patch.material.color.set(style.wetColor);
      patch.material.roughness = style.wetRoughness;
      patch.material.clearcoat = style.wetClearcoat;
      patch.material.envMapIntensity = style.wetEnvMapIntensity;
      if (patch.visible && patch.material.opacity > style.wetMaxOpacity) {
        patch.material.opacity = style.wetMaxOpacity;
      }
    }
    for (const ring of this.rings) {
      ring.material.color.set(style.ringColor);
    }
  }

  reset(): void {
    this.simulation.reset();
    this.ringAges.fill(1);
    this.tubePrevIndexCount.fill(0);
    this.bakedFragmentNormals.fill(null);
    this.wet.forEach(p => { p.visible = false; p.material.opacity = 0; });
    this.rings.forEach(ring => { ring.visible = false; });
  }

  /** 첫 넘침 시 셰이더 컴파일 멈춤을 막기 위해 대표 메시를 일시 활성화합니다. */
  withShadersVisible(fn: () => void): void {
    const targets: THREE.Object3D[] = [
      this.tubes[0]!, this.fragments[0]!, this.drops, this.spray, this.rings[0]!, this.wet[0]!,
    ];
    const prevVisible = targets.map(t => t.visible);
    const prevDropCount = this.drops.count;
    for (const t of targets) t.visible = true;
    this.drops.count = 1;
    try { fn(); } finally {
      this.drops.count = prevDropCount;
      for (let i = 0; i < targets.length; i++) targets[i]!.visible = prevVisible[i]!;
    }
  }

  private writeParcelSectionRow(lane: Parcel[], laneLen: number, j: number, out: Float32Array): boolean {
    const p = lane[j]!;
    const center = this.centers[j]!;
    const previous = lane[j - 1]?.chain === p.chain ? this.centers[j - 1]! : center;
    const next = lane[j + 1];
    const after = next?.chain === p.chain ? this.centers[j + 1]! : center;
    // 방출 방향이 변하면 속도와 이력 곡선의 접선이 달라집니다.
    // 실제 이웃 중심점을 따라 단면을 놓아 회전 중 면이 접히는 현상을 줄입니다.
    this.tangent.subVectors(after, previous);
    if (this.tangent.lengthSq() < 1e-8) this.tangent.set(p.velocity.x, p.velocity.y, p.velocity.z);
    this.tangent.normalize();
    this.side.set(-Math.sin(p.angle), 0, Math.cos(p.angle));
    this.side.addScaledVector(this.tangent, -this.side.dot(this.tangent)).normalize();
    this.normal.crossVectors(this.side, this.tangent).normalize();
    const section = parcelSection(p, this.sectionScratch);
    const tail = Math.min(1, (laneLen - 1 - j) / 3);
    const taper = Math.sqrt(Math.max(0.02, tail));
    const cosA = Math.cos(p.angle);
    const sinA = Math.sin(p.angle);
    const halfArcSin = Math.max(0.001, Math.sin(p.halfArc));
    const drift = Math.sin(p.phase * 0.37) * 0.035 * section.breakup;
    for (let k = 0; k < SIDES; k++) {
      const angle = SIDE_ANGLES[k]!;
      const c = SIDE_COS[k]!, s = SIDE_SIN[k]!;
      // 처음에는 둥근 컵 테두리에 닿는 한 덩어리이며 짧은 거리에서 중앙으로 모입니다.
      const curved = Math.sin(c * p.halfArc) / halfArcSin;
      const across = (c + (curved - c) * section.bend) * section.width;
      const archBend = (Math.cos(c * p.halfArc) - 1) * 1.025 * section.bend;
      const lobe = 1 + section.breakup * 0.24 * Math.sin(angle * 3 + p.phase * 0.7);
      const depth = s * section.depth * lobe;
      const dst = (j * SIDES + k) * 3;
      out[dst] = center.x + (this.side.x * (across + drift) + this.normal.x * depth + cosA * archBend) * taper;
      out[dst + 1] = center.y + (this.side.y * across + this.normal.y * depth) * taper;
      out[dst + 2] = center.z + (this.side.z * (across + drift) + this.normal.z * depth + sinA * archBend) * taper;
    }
    return next?.chain === p.chain;
  }

  private drawTube(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>, lane: Parcel[], slot: number): void {
    const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const posArray = positions.array as Float32Array;
    const indices = mesh.geometry.index!;
    mesh.visible = lane.length > 0;
    if (!mesh.visible) {
      if (mesh.geometry.drawRange.count > 0) {
        mesh.geometry.setDrawRange(0, 0);
        indices.array.fill(0);
        indices.needsUpdate = true;
        this.tubePrevIndexCount[slot] = 0;
      }
      return;
    }
    let count = 0;
    // 프레임마다 바뀌는 입력이 90Hz 표본에 계단처럼 남지 않도록 표시 곡선만 보간합니다.
    // 물리 위치와 입자 속도는 그대로 유지합니다.
    for (let j = 0; j < lane.length; j++) {
      const center = parcelCenter(lane, j, this.centerScratch);
      this.centers[j]!.set(center.x, center.y, center.z);
    }
    for (let j = 0; j < lane.length; j++) {
      const connected = this.writeParcelSectionRow(lane, lane.length, j, posArray);
      if (connected) {
        for (let k = 0; k < SIDES; k++) {
          const a = j * SIDES + k, b = j * SIDES + (k + 1) % SIDES;
          indices.setX(count++, a); indices.setX(count++, a + SIDES); indices.setX(count++, b);
          indices.setX(count++, b); indices.setX(count++, a + SIDES); indices.setX(count++, b + SIDES);
        }
      }
    }
    const prevCount = this.tubePrevIndexCount[slot]!;
    if (count < prevCount) {
      // Zero only the trimmed tail instead of clearing the entire buffer each frame.
      indices.array.fill(0, count, prevCount);
    }
    this.tubePrevIndexCount[slot] = count;
    mesh.geometry.setDrawRange(0, count);
    positions.needsUpdate = indices.needsUpdate = true;
    computeActiveNormals(mesh.geometry, lane.length * SIDES, count);
  }

  private getFragmentCache(f: Fragment): FragmentCache {
    const cached = this.fragmentCache.get(f);
    if (cached) return cached;

    const lane = f.parcels;
    const laneLen = lane.length;
    const minJ = Math.max(0, f.start - 1);
    const maxJ = Math.min(laneLen - 1, f.end);
    for (let j = minJ; j <= maxJ; j++) {
      const center = parcelCenter(lane, j, this.centerScratch);
      this.centers[j]!.set(center.x, center.y, center.z);
    }
    for (let j = f.start; j <= f.end - 1; j++) {
      this.writeParcelSectionRow(lane, laneLen, j, this.fragSourceRows);
    }

    const start = this.centers[f.start]!;
    const end = this.centers[f.end - 1]!;
    this.tangent.subVectors(end, start);
    if (this.tangent.lengthSq() < 1e-10) this.tangent.set(f.velocity.x, f.velocity.y, f.velocity.z);
    if (this.tangent.lengthSq() < 1e-10) this.tangent.set(0, -1, 0);
    this.tangent.normalize();
    const angle = lane[f.start]!.angle;
    this.side.set(-Math.sin(angle), 0, Math.cos(angle));
    this.side.addScaledVector(this.tangent, -this.side.dot(this.tangent));
    if (this.side.lengthSq() < 1e-10) {
      this.side.set(Math.abs(this.tangent.x) < 0.9 ? 1 : 0, 0, Math.abs(this.tangent.x) < 0.9 ? 0 : 1);
      this.side.addScaledVector(this.tangent, -this.side.dot(this.tangent));
    }
    this.side.normalize();
    this.normal.crossVectors(this.side, this.tangent).normalize();

    const initialOffset = new Float32Array(FRAGMENT_VERTICES * 3);
    const sphereOffset = new Float32Array(FRAGMENT_VERTICES * 3);
    const sphereNormal = new Float32Array(FRAGMENT_VERTICES * 3);
    for (let row = 0; row < FRAGMENT_RINGS; row++) {
      const t = row / (FRAGMENT_RINGS - 1);
      const sourceRow = f.start + t * (f.end - 1 - f.start);
      const from = Math.floor(sourceRow), to = Math.min(f.end - 1, from + 1), blend = sourceRow - from;
      const radial = Math.sin(t * Math.PI), axial = -Math.cos(t * Math.PI);
      for (let k = 0; k < SIDES; k++) {
        const c = SIDE_COS[k]!, sn = SIDE_SIN[k]!;
        const a = (from * SIDES + k) * 3, b = (to * SIDES + k) * 3;
        const idx = (row * SIDES + k) * 3;
        initialOffset[idx] = this.fragSourceRows[a]! * (1 - blend) + this.fragSourceRows[b]! * blend - f.origin.x;
        initialOffset[idx + 1] = this.fragSourceRows[a + 1]! * (1 - blend) + this.fragSourceRows[b + 1]! * blend - f.origin.y;
        initialOffset[idx + 2] = this.fragSourceRows[a + 2]! * (1 - blend) + this.fragSourceRows[b + 2]! * blend - f.origin.z;

        const nx = (this.side.x * c + this.normal.x * sn) * radial + this.tangent.x * axial;
        const ny = (this.side.y * c + this.normal.y * sn) * radial + this.tangent.y * axial;
        const nz = (this.side.z * c + this.normal.z * sn) * radial + this.tangent.z * axial;
        sphereNormal[idx] = nx;
        sphereNormal[idx + 1] = ny;
        sphereNormal[idx + 2] = nz;
        sphereOffset[idx] = f.radius * nx;
        sphereOffset[idx + 1] = f.radius * ny;
        sphereOffset[idx + 2] = f.radius * nz;
      }
    }

    const created: FragmentCache = { initialOffset, sphereOffset, sphereNormal };
    this.fragmentCache.set(f, created);
    return created;
  }

  private drawFragment(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>, f: Fragment, slot: number): void {
    const cache = this.getFragmentCache(f);
    const roundness = fragmentRoundness(f.age);
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pos = posAttr.array as Float32Array;
    const px = f.position.x, py = f.position.y, pz = f.position.z;
    const sphere = cache.sphereOffset;

    if (roundness >= 1) {
      for (let i = 0; i < FRAGMENT_VERTICES * 3; i += 3) {
        pos[i] = px + sphere[i]!;
        pos[i + 1] = py + sphere[i + 1]!;
        pos[i + 2] = pz + sphere[i + 2]!;
      }
      posAttr.needsUpdate = true;
      // Spherical geometry stops deforming once roundness reaches 1, so normals stay constant per fragment.
      if (this.bakedFragmentNormals[slot] !== f) {
        const normAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
        (normAttr.array as Float32Array).set(cache.sphereNormal);
        normAttr.needsUpdate = true;
        this.bakedFragmentNormals[slot] = f;
      }
      return;
    }

    const inv = 1 - roundness;
    const init = cache.initialOffset;
    for (let i = 0; i < FRAGMENT_VERTICES * 3; i += 3) {
      pos[i] = px + init[i]! * inv + sphere[i]! * roundness;
      pos[i + 1] = py + init[i + 1]! * inv + sphere[i + 1]! * roundness;
      pos[i + 2] = pz + init[i + 2]! * inv + sphere[i + 2]! * roundness;
    }
    posAttr.needsUpdate = true;
    computeActiveNormals(mesh.geometry, FRAGMENT_VERTICES, FRAGMENT_INDEX_COUNT);
    this.bakedFragmentNormals[slot] = null;
  }

  draw(dt: number, pixelHeight: number): void {
    for (let i = 0; i < MAX_STREAMS; i++) this.drawTube(this.tubes[i]!, this.simulation.lanes[i]!, i);
    for (let i = 0; i < MAX_FRAGMENTS; i++) {
      const mesh = this.fragments[i]!, fragment = this.simulation.fragments[i];
      mesh.visible = !!fragment;
      if (fragment) this.drawFragment(mesh, fragment, i);
      else this.bakedFragmentNormals[i] = null;
    }
    let drops = 0, fine = 0;
    const positions = this.spray.geometry.getAttribute('position') as THREE.BufferAttribute;
    const sizes = this.spray.geometry.getAttribute('size') as THREE.BufferAttribute;
    const fades = this.spray.geometry.getAttribute('fade') as THREE.BufferAttribute;
    for (const p of this.simulation.particles) {
      if (p.life <= 0) continue;
      const fade = Math.min(1, p.life / 0.12, (p.duration - p.life) / 0.025);
      if (p.fine) {
        positions.setXYZ(fine, p.position.x, p.position.y, p.position.z);
        sizes.setX(fine, p.size * 2);
        fades.setX(fine++, fade);
      } else {
        this.dummy.position.set(p.position.x, p.position.y, p.position.z);
        this.tangent.set(p.velocity.x, p.velocity.y, p.velocity.z);
        const stretch = particleStretch(p);
        this.dummy.quaternion.setFromUnitVectors(this.up, this.tangent.normalize());
        const size = p.size * Math.sqrt(fade);
        this.dummy.scale.set(size / Math.sqrt(stretch), size * stretch, size / Math.sqrt(stretch));
        this.dummy.updateMatrix();
        this.drops.setMatrixAt(drops++, this.dummy.matrix);
      }
    }
    this.drops.count = drops;
    this.drops.visible = drops > 0;
    if (drops > 0) this.drops.instanceMatrix.needsUpdate = true;
    this.spray.geometry.setDrawRange(0, fine);
    this.spray.visible = fine > 0;
    if (fine > 0) positions.needsUpdate = sizes.needsUpdate = fades.needsUpdate = true;
    this.spray.material.uniforms.pixelScale!.value = pixelHeight * 1.5;
    for (const impact of this.simulation.impacts) {
      if (Math.hypot(impact.x, impact.z) > 7) continue;
      let patch = this.wet.find(p => p.visible && Math.hypot(p.position.x - impact.x, p.position.z - impact.z) < 0.52);
      if (!patch) {
        const slot = this.wetCursor++ % this.wet.length;
        patch = this.wet[slot]!;
        patch.position.set(impact.x, FLOOR + 0.005 + slot * 0.0002, impact.z);
        patch.rotation.z = slot * GOLDEN_ANGLE;
        patch.scale.set(0.18, 0.15, 1);
        patch.material.opacity = this.themeStyle.wetInitialOpacity;
        patch.visible = true;
      }
      patch.scale.x = Math.min(0.78, patch.scale.x + impact.strength * 0.055);
      patch.scale.y = patch.scale.x * 0.82;
      patch.material.opacity = Math.min(this.themeStyle.wetMaxOpacity, patch.material.opacity + this.themeStyle.wetStepOpacity);
      if (impact.strength < 0.014) continue;
      const idx = this.impactCursor++ % this.rings.length;
      this.rings[idx]!.position.set(impact.x, FLOOR + 0.012 + idx * 0.0002, impact.z);
      this.ringAges[idx] = 0;
    }
    for (let i = 0; i < this.rings.length; i++) {
      const prevAge = this.ringAges[i]!;
      const ring = this.rings[i]!;
      if (prevAge >= 0.4 && !ring.visible) continue;
      const age = prevAge + dt;
      this.ringAges[i] = age;
      ring.material.opacity = Math.max(0, 1 - age / 0.4) * this.themeStyle.ringMaxOpacity;
      ring.visible = age < 0.4;
      ring.scale.setScalar(0.03 + age * 0.55);
    }
  }
}
