import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Cup } from './core/cup.ts';
import type { Tilt } from './core/types.ts';
import { spillFlight } from './core/spill-flight.ts';
import { collectRimFlow, sampleWaterLevel } from './core/water-surface.ts';
import { streamSources } from './core/liquid-stream.ts';
import { PourRenderer } from './render-pour.ts';
import { advanceRunoff, runoffProfile, runoffTrail } from './runoff.ts';
import { qualityPixelRatio } from './preferences.ts';
import type { Quality, ResolvedTheme } from './preferences.ts';

const TAU = Math.PI * 2;
const RINGS = 14;
const SEGMENTS = 56;
const STREAMS = 40;
const STEPS = 28;
const SIDES = 7;
const FLOOR = -1.65;

function createUpNormals(vertexCount: number): Float32Array {
  const normals = new Float32Array(vertexCount * 3);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  return normals;
}

/** 컵 좌표의 높이장과 경계 유량을 조명·굴절·중력 궤적으로 표시합니다. */
export class CupRenderer3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(36, 1, 0.1, 70);
  private readonly controls: OrbitControls;
  private readonly homePosition = new THREE.Vector3();
  private viewReady = false;
  private readonly cupGroup = new THREE.Group();
  private readonly waterGeometry = new THREE.BufferGeometry();
  private readonly waterPositions = new Float32Array((RINGS + 1) * (SEGMENTS + 1) * 3);
  private readonly segCos = new Float32Array(SEGMENTS + 1);
  private readonly segSin = new Float32Array(SEGMENTS + 1);
  private readonly streams: THREE.Mesh[] = [];
  private readonly sheetGeometry = new THREE.BufferGeometry();
  private readonly sheet: THREE.Mesh;
  private readonly sheetPositions = new Float32Array((STREAMS + 1) * (STEPS + 1) * 3);
  private readonly sheetColors = new Float32Array((STREAMS + 1) * (STEPS + 1) * 4);
  private readonly head = new Float32Array(STREAMS);
  private readonly rise = new Float32Array(STREAMS);
  private readonly runoff = Array.from({ length: STREAMS }, () => new Float32Array(STEPS + 1));
  private readonly runoffActive = new Uint8Array(STREAMS);
  private readonly flow = new Float32Array(STREAMS);
  private readonly smoothFlow = new Float32Array(STREAMS);
  private readonly runoffBeads: THREE.InstancedMesh;
  private readonly pour: PourRenderer;
  private lastSpilled = 0;
  private lastTime = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly origin = new THREE.Vector3();
  private readonly environment: THREE.WebGLRenderTarget;
  private lastCup: Cup | null = null;
  private dropCursor = 0;
  private emission = 0;
  private readonly darkBackground = new THREE.Color('#0c0f14');
  private readonly lightBackground = new THREE.Color('#e8e4db');
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly floorMaterial: THREE.MeshStandardMaterial;
  private shadowMaterial!: THREE.MeshBasicMaterial;
  private paperMaterial!: THREE.MeshStandardMaterial;
  private rimMaterial!: THREE.MeshStandardMaterial;
  private readonly waterMaterial: THREE.MeshPhysicalMaterial;
  private readonly streamMaterial: THREE.MeshPhysicalMaterial;
  private readonly sheetMaterial: THREE.MeshPhysicalMaterial;

  constructor(canvas: HTMLCanvasElement, onViewChange: () => void = () => {}) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.4));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.transmissionResolutionScale = 0.4;
    this.scene.background = new THREE.Color('#0c0f14');
    // 안개는 원경 바닥에만 적용하고 컵과 물의 재질에서는 제외합니다.
    this.scene.fog = new THREE.Fog('#0c0f14', 13, 30);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.08);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.42;
    room.dispose();
    pmrem.dispose();

    this.scene.add(this.hemiLight = new THREE.HemisphereLight('#d8edff', '#7a5e3c', 0.88));
    const key = new THREE.DirectionalLight('#fff1d8', 2.2);
    key.position.set(-3.5, 8.5, 3.2);
    this.keyLight = key;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight('#91cfff', 1.0);
    fill.position.set(3, 4, -5);
    this.fillLight = fill;
    this.scene.add(fill);

    this.floorMaterial = new THREE.MeshStandardMaterial({ color: '#14181f', roughness: 0.66, metalness: 0.12 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), this.floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR;
    this.scene.add(floor);
    this.makeFloorShadow();
    this.scene.add(this.cupGroup);
    // 컵은 고정하고 센서 입력은 수면·넘침 계산에만 반영합니다.
    this.cupGroup.position.y = FLOOR + 1 + 0.02;
    this.makeCup();

    for (let s = 0; s <= SEGMENTS; s++) {
      const angle = s / SEGMENTS * TAU;
      this.segCos[s] = Math.cos(angle);
      this.segSin[s] = Math.sin(angle);
    }
    const indices: number[] = [];
    for (let r = 0; r < RINGS; r++) {
      for (let s = 0; s < SEGMENTS; s++) {
        const a = r * (SEGMENTS + 1) + s;
        const b = a + SEGMENTS + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    this.waterGeometry.setAttribute('position', new THREE.BufferAttribute(this.waterPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.waterGeometry.setAttribute('normal', new THREE.BufferAttribute(createUpNormals((RINGS + 1) * (SEGMENTS + 1)), 3).setUsage(THREE.DynamicDrawUsage));
    this.waterGeometry.setIndex(indices);
    // 이중 정반사(clearcoat)와 과한 환경맵 반사를 억제해 카메라 각도에 따른 수면 백화를 막습니다.
    const water = new THREE.MeshPhysicalMaterial({
      color: '#cbe3e8', roughness: 0.11, metalness: 0, transmission: 0.86,
      thickness: 0.9, ior: 1.333, specularIntensity: 0.55,
      attenuationColor: new THREE.Color('#2d8b9b'), attenuationDistance: 1.15,
      side: THREE.DoubleSide, envMapIntensity: 0.45, fog: false,
    });
    this.waterMaterial = water;
    const surface = new THREE.Mesh(this.waterGeometry, water);
    surface.frustumCulled = false;
    this.cupGroup.add(surface);

    const streamMaterial = new THREE.MeshPhysicalMaterial({
      color: '#b5d2da', roughness: 0.065, metalness: 0,
      transparent: true, opacity: 0.64, clearcoat: 1, depthWrite: false,
      envMapIntensity: 1.3, side: THREE.DoubleSide, fog: false,
    });
    this.streamMaterial = streamMaterial;
    this.sheetGeometry.setAttribute('position', new THREE.BufferAttribute(this.sheetPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.sheetGeometry.setAttribute('normal', new THREE.BufferAttribute(createUpNormals((STREAMS + 1) * (STEPS + 1)), 3).setUsage(THREE.DynamicDrawUsage));
    this.sheetGeometry.setAttribute('color', new THREE.BufferAttribute(this.sheetColors, 4).setUsage(THREE.DynamicDrawUsage));
    const sheetIndices: number[] = [];
    for (let i = 0; i < STREAMS; i++) {
      for (let j = 0; j < STEPS; j++) {
        const a = i * (STEPS + 1) + j;
        const b = a + STEPS + 1;
        sheetIndices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    this.sheetGeometry.setIndex(sheetIndices);
    // 흐르지 않는 구간은 이후 정점 갱신을 생략할 수 있게 외벽을 한 번 채웁니다.
    for (let i = 0; i <= STREAMS; i++) {
      const angle = i / STREAMS * TAU;
      for (let j = 0; j <= STEPS; j++) {
        const profile = runoffProfile(j / STEPS);
        const index = i * (STEPS + 1) + j;
        this.sheetPositions[index * 3] = Math.cos(angle) * profile.radius;
        this.sheetPositions[index * 3 + 1] = profile.height + this.cupGroup.position.y;
        this.sheetPositions[index * 3 + 2] = Math.sin(angle) * profile.radius;
        this.sheetColors.set([0.86, 0.95, 1, 0], index * 4);
      }
    }
    const sheetMaterial = streamMaterial.clone();
    sheetMaterial.color.set('#78979c');
    sheetMaterial.opacity = 0.36;
    sheetMaterial.roughness = 0.16;
    sheetMaterial.vertexColors = true;
    sheetMaterial.depthWrite = false;
    this.sheetMaterial = sheetMaterial;
    this.sheet = new THREE.Mesh(this.sheetGeometry, sheetMaterial);
    this.sheet.frustumCulled = false;
    this.sheet.visible = false;
    this.scene.add(this.sheet);
    this.pour = new PourRenderer(this.scene);
    for (let i = 0; i < STREAMS; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((STEPS + 1) * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('normal', new THREE.BufferAttribute(createUpNormals((STEPS + 1) * SIDES), 3).setUsage(THREE.DynamicDrawUsage));
      const triangles: number[] = [];
      for (let j = 0; j < STEPS; j++) {
        for (let k = 0; k < SIDES; k++) {
          const a = j * SIDES + k;
          const b = j * SIDES + (k + 1) % SIDES;
          triangles.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
        }
      }
      geometry.setIndex(triangles);
      const mesh = new THREE.Mesh(geometry, streamMaterial);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.streams.push(mesh);
      this.scene.add(mesh);
    }
    this.runoffBeads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 7, 5), streamMaterial, STREAMS * 2);
    this.runoffBeads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.runoffBeads.frustumCulled = false;
    this.runoffBeads.count = 0;
    this.runoffBeads.visible = false;
    this.scene.add(this.runoffBeads);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, -0.9, 0);
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.zoomSpeed = 0.8;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', onViewChange);
    this.controls.rotateSpeed = 0.6;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.cursorStyle = 'grab';

    this.precompileShaders();
  }

  /** 첫 넘침 순간의 셰이더 컴파일 멈춤을 없애기 위해 초기화 시점에 파이프라인을 컴파일합니다. */
  private precompileShaders(): void {
    const stream0 = this.streams[0]!;
    const prevSheet = this.sheet.visible;
    const prevStream = stream0.visible;
    const prevBeads = this.runoffBeads.visible;
    const prevBeadCount = this.runoffBeads.count;
    this.sheet.visible = true;
    stream0.visible = true;
    this.runoffBeads.visible = true;
    this.runoffBeads.count = 1;
    try {
      this.pour.withShadersVisible(() => {
        this.renderer.compile(this.scene, this.camera);
      });
    } finally {
      this.sheet.visible = prevSheet;
      stream0.visible = prevStream;
      this.runoffBeads.visible = prevBeads;
      this.runoffBeads.count = prevBeadCount;
    }
  }

  /** 컵과 조명이 고정되어 있으므로 동적 shadowMap 대신 정적 바닥 그림자 1장을 사용합니다. */
  private makeFloorShadow(): void {
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 128;
    texCanvas.height = 128;
    const g = texCanvas.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(64, 64, 10, 64, 64, 62);
      grad.addColorStop(0, 'rgba(3, 7, 10, 0.54)');
      grad.addColorStop(0.55, 'rgba(3, 7, 10, 0.34)');
      grad.addColorStop(1, 'rgba(3, 7, 10, 0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(texCanvas);
    const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, fog: false });
    this.shadowMaterial = mat;
    const cast = new THREE.Mesh(new THREE.PlaneGeometry(3.15, 2.75), mat);
    cast.rotation.x = -Math.PI / 2;
    cast.rotation.z = Math.atan2(3.2, 3.5);
    cast.position.set(0.46, FLOOR + 0.003, -0.36);
    this.scene.add(cast);

    const contact = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), mat);
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0, FLOOR + 0.004, 0);
    this.scene.add(contact);
  }

  private makeCup(): void {
    const paper = new THREE.MeshStandardMaterial({ color: '#f5f3ed', roughness: 0.64, side: THREE.DoubleSide, fog: false });
    this.paperMaterial = paper;
    const profile = [
      [0, -1], [0.70, -1], [0.735, -0.98], [1, 0.98], [1.005, 1.01],
      [0.975, 1.01], [0.955, 0.97], [0.695, -0.93], [0, -0.93],
    ].map(([r, y]) => new THREE.Vector2(r!, y!));
    const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 96), paper);
    this.cupGroup.add(body);
    const rim = new THREE.MeshStandardMaterial({ color: '#fffaed', roughness: 0.58, fog: false });
    this.rimMaterial = rim;
    const rimMesh = new THREE.Mesh(new THREE.TorusGeometry(0.985, 0.044, 12, 96), rim);
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.y = 1;
    this.cupGroup.add(rimMesh);
    const foot = new THREE.Mesh(new THREE.TorusGeometry(0.715, 0.023, 8, 80), paper);
    foot.rotation.x = Math.PI / 2;
    foot.position.y = -0.98;
    this.cupGroup.add(foot);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    // 세로 화면에서도 컵과 양옆 물줄기를 담습니다.
    const distance = this.camera.aspect < 0.8 ? 10 / Math.max(this.camera.aspect / 0.65, 0.55) : 8.2;
    const previousHomeRadius = this.homePosition.distanceTo(this.controls.target);
    const zoomRatio = this.viewReady ? this.camera.position.distanceTo(this.controls.target) / previousHomeRadius : 1;
    this.homePosition.set(0, distance * 0.72, distance * 0.72);
    const homeRadius = this.homePosition.distanceTo(this.controls.target);
    this.controls.minDistance = homeRadius * 0.45;
    this.controls.maxDistance = homeRadius * 1.5;
    if (this.viewReady) {
      // 화면 비율이 바뀌어도 상대 확대율과 시점 방향을 유지합니다.
      const radius = homeRadius * Math.max(0.45, Math.min(1.5, zoomRatio));
      this.camera.position.sub(this.controls.target).setLength(radius).add(this.controls.target);
      this.controls.update();
    } else {
      this.resetView();
      this.viewReady = true;
    }
    this.camera.updateProjectionMatrix();
  }

  get viewAzimuth(): number {
    return this.controls.getAzimuthalAngle();
  }

  resetView(): void {
    this.camera.position.copy(this.homePosition);
    this.controls.update();
  }

  setQuality(quality: Quality): void {
    this.renderer.setPixelRatio(qualityPixelRatio(quality, window.devicePixelRatio || 1));
    this.renderer.transmissionResolutionScale = quality === 'economy' ? 0.3 : quality === 'high' ? 0.85 : 0.4;
  }

  setTheme(theme: ResolvedTheme): void {
    const light = theme === 'light';
    const bg = light ? this.lightBackground : this.darkBackground;
    this.scene.background = bg;
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.copy(bg);
    this.floorMaterial.color.set(light ? '#d5cfc2' : '#14181f');
    this.renderer.toneMappingExposure = light ? 0.96 : 0.9;
    this.scene.environmentIntensity = light ? 0.52 : 0.42;
    this.hemiLight.color.set(light ? '#ffffff' : '#d8edff');
    this.hemiLight.groundColor.set(light ? '#8d8476' : '#7a5e3c');
    this.hemiLight.intensity = light ? 1.15 : 0.88;
    this.keyLight.color.set(light ? '#fff6e8' : '#fff1d8');
    this.keyLight.intensity = light ? 1.95 : 2.2;
    this.fillLight.color.set(light ? '#a8d8ff' : '#91cfff');
    this.fillLight.intensity = light ? 0.9 : 1.0;
    this.waterMaterial.color.set(light ? '#5db8d4' : '#cbe3e8');
    this.waterMaterial.attenuationColor.set(light ? '#00678c' : '#2d8b9b');
    this.streamMaterial.color.set(light ? '#257c9e' : '#b5d2da');
    this.sheetMaterial.color.set(light ? '#1b6987' : '#78979c');
    this.shadowMaterial.opacity = light ? 0.42 : 1;
    this.paperMaterial.color.set(light ? '#fffdf8' : '#f5f3ed');
    this.rimMaterial.color.set(light ? '#ffffff' : '#fffaed');
    this.pour.setTheme(theme);
  }

  setCameraLocked(locked: boolean): void {
    this.controls.enableRotate = !locked;
    this.renderer.domElement.style.cursor = locked ? 'default' : 'grab';
  }

  rotateView(yaw: number, pitch: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta += yaw;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + pitch, this.controls.minPolarAngle, this.controls.maxPolarAngle);
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(spherical));
    this.controls.update();
  }

  render(cup: Cup, dtMs: number, now: number, tilt: Tilt): void {
    const dt = Math.min(dtMs, 50) / 1000;
    if (this.lastCup !== cup) {
      this.smoothFlow.fill(0);
      this.pour.reset();
      this.lastSpilled = cup.spilledVolume;
      for (const column of this.runoff) column.fill(0);
      this.runoffActive.fill(0);
      for (let i = 3; i < this.sheetColors.length; i += 4) this.sheetColors[i] = 0;
      this.sheetGeometry.attributes.color!.needsUpdate = true;
      this.sheet.visible = false;
      this.lastCup = cup;
    }
    const centerLevel = Math.max(-0.925, Math.min(0.994, sampleWaterLevel(cup, 0, 0)));
    for (let s = 0; s <= SEGMENTS; s++) {
      const idx = s * 3;
      this.waterPositions[idx] = 0;
      this.waterPositions[idx + 1] = centerLevel;
      this.waterPositions[idx + 2] = 0;
    }
    for (let r = 1; r <= RINGS; r++) {
      const fraction = r / RINGS;
      const rippleFade = 0.002 * (1 - fraction * fraction);
      for (let s = 0; s <= SEGMENTS; s++) {
        const cos = this.segCos[s]!;
        const sin = this.segSin[s]!;
        let level = sampleWaterLevel(cup, cos * fraction, sin * fraction);
        // 원뿔 모양의 내벽과 높이장의 교점에 수면을 맞춥니다.
        let radius = (0.695 + (level + 0.93) / 1.90 * 0.26) * fraction;
        level = sampleWaterLevel(cup, cos * radius, sin * radius);
        radius = (0.695 + (level + 0.93) / 1.90 * 0.26) * fraction;
        const idx = (r * (SEGMENTS + 1) + s) * 3;
        this.waterPositions[idx] = cos * radius;
        const ripple = Math.sin(cos * radius * 24 + now / 650) * Math.sin(sin * radius * 19 - now / 730)
          * rippleFade;
        this.waterPositions[idx + 1] = Math.max(-0.925, Math.min(0.994, level + ripple));
        this.waterPositions[idx + 2] = sin * radius;
      }
    }
    this.waterGeometry.attributes.position!.needsUpdate = true;
    this.waterGeometry.computeVertexNormals();
    collectRimFlow(cup, this.flow, this.head, this.rise);
    if (now - this.lastTime > 250) this.pour.reset();
    // 기존 높이 기반 손실량을 컵 체적과 시각 단면 계수로 환산합니다.
    const volumeRate = now - this.lastTime < 100 && dt > 0
      ? Math.max(0, cup.spilledVolume - this.lastSpilled) / dt * 4.58 * 0.4 : 0;
    this.lastSpilled = cup.spilledVolume;
    this.lastTime = now;
    this.pour.simulation.update(tilt, streamSources(tilt, this.flow, this.head, this.rise, volumeRate), dt);
    this.emission += dt * 24;
    const emit = this.emission >= 1;
    if (emit) this.emission %= 1;

    let sheetVisible = false;
    let beadCount = 0;
    for (let i = 0; i < STREAMS; i++) {
      const flow = this.smoothFlow[i]! + (this.flow[i]! - this.smoothFlow[i]!) * Math.min(1, dt * 18);
      this.smoothFlow[i] = flow;
      const mesh = this.streams[i]!;
      if (flow < 0.0005 && !this.runoffActive[i]) {
        mesh.visible = false;
        continue;
      }
      const column = this.runoff[i]!;
      const angle = i / STREAMS * TAU;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const flight = spillFlight(tilt, angle, this.head[i]!, this.rise[i]!);
      advanceRunoff(column, flow * (1 - flight.detached), dt);
      let maxCol = 0;
      for (let j = 0; j <= STEPS; j++) {
        const v = column[j]!;
        if (v > maxCol) maxCol = v;
      }
      mesh.visible = maxCol > 0.015;
      if (maxCol <= 0.004) {
        if (this.runoffActive[i]) {
          for (let j = 0; j <= STEPS; j++) this.sheetColors[(i * (STEPS + 1) + j) * 4 + 3] = 0;
          this.runoffActive[i] = 0;
        }
        continue;
      }
      this.runoffActive[i] = 1;
      sheetVisible = true;
      const positions = mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let j = 0; j <= STEPS; j++) {
        const p = j / STEPS;
        const localFlow = column[j]!;
        const coverage = THREE.MathUtils.smoothstep(localFlow, 0.004, 0.12);
        const profile = runoffProfile(p);
        // 아래로 이동하는 잔물결과 가는 물길을 외벽 위에 겹칩니다.
        const wave = Math.sin(p * 35 - now / 130 + i * 1.7);
        const radius = profile.radius + wave * 0.0015 * coverage;
        const sheetIndex = (i * (STEPS + 1) + j) * 3;
        this.sheetPositions[sheetIndex] = cos * radius;
        this.sheetPositions[sheetIndex + 1] = profile.height + this.cupGroup.position.y;
        this.sheetPositions[sheetIndex + 2] = sin * radius;
        const colorIndex = (i * (STEPS + 1) + j) * 4;
        this.sheetColors[colorIndex] = 0.86;
        this.sheetColors[colorIndex + 1] = 0.95;
        this.sheetColors[colorIndex + 2] = 1;
        this.sheetColors[colorIndex + 3] = coverage * (0.68 + wave * 0.12)
          * (1 - p * 0.35 * (0.5 + 0.5 * Math.sin(i * 2.3)));
        const trail = runoffTrail(i, p, now, STREAMS);
        const streamAngle = trail.angle;
        const streamCos = Math.cos(streamAngle);
        const streamSin = Math.sin(streamAngle);
        const width = coverage * (0.012 + Math.min(localFlow, 1) * 0.035) * trail.width;
        const x = streamCos * (radius + 0.003);
        const y = profile.height + this.cupGroup.position.y;
        const z = streamSin * (radius + 0.003);
        // 가는 물길이 종이 표면에서 뜨지 않도록 단면의 두께를 줄입니다.
        const sideX = -streamSin;
        const sideZ = streamCos;
        for (let k = 0; mesh.visible && k < SIDES; k++) {
          const a = k / SIDES * TAU;
          const u = Math.cos(a) * width;
          const v = Math.sin(a) * Math.min(width * 0.3, 0.004);
          positions.setXYZ(j * SIDES + k, x + sideX * u + streamCos * v,
            y, z + sideZ * u + streamSin * v);
        }
      }
      if (mesh.visible) {
        positions.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      }
      for (let bead = 0; bead < 2; bead++) {
        const p = (now / 1100 + i * 0.618 + bead * 0.5) % 1;
        const beadFlow = column[Math.floor(p * STEPS)]!;
        const profile = runoffProfile(p);
        const trail = runoffTrail(i, p, now, STREAMS);
        const size = THREE.MathUtils.smoothstep(beadFlow, 0.01, 0.14)
          * Math.min(1, trail.width * 3) * (0.012 + 0.005 * Math.sin(i * 3.7));
        if (size <= 0) continue;
        this.dummy.position.set(Math.cos(trail.angle) * (profile.radius + 0.004), profile.height + this.cupGroup.position.y,
          Math.sin(trail.angle) * (profile.radius + 0.004));
        this.dummy.rotation.set(0, -trail.angle, 0);
        this.dummy.scale.set(size * 0.5, size * 2.5, size);
        this.dummy.updateMatrix();
        this.runoffBeads.setMatrixAt(beadCount++, this.dummy.matrix);
      }
      const bottomFlow = column[STEPS]!;
      if (emit && bottomFlow > 0.02 && (i + this.dropCursor) % 3 === 0) {
        this.dropCursor++;
        const bottom = runoffProfile(1);
        const endAngle = runoffTrail(i, 1, now, STREAMS).angle;
        this.origin.set(Math.cos(endAngle) * bottom.radius, bottom.height + this.cupGroup.position.y, Math.sin(endAngle) * bottom.radius);
        this.pour.simulation.emit(this.origin,
          { x: Math.cos(endAngle) * 0.12, y: -0.65 - bottomFlow * 0.3, z: Math.sin(endAngle) * 0.12 },
          0.005 + Math.min(bottomFlow, 1) * 0.007);
      }
    }
    this.sheet.visible = sheetVisible;
    if (sheetVisible) {
      this.sheetPositions.copyWithin(STREAMS * (STEPS + 1) * 3, 0, (STEPS + 1) * 3);
      this.sheetColors.copyWithin(STREAMS * (STEPS + 1) * 4, 0, (STEPS + 1) * 4);
      this.sheetGeometry.attributes.position!.needsUpdate = true;
      this.sheetGeometry.attributes.color!.needsUpdate = true;
      this.sheetGeometry.computeVertexNormals();
    }
    this.runoffBeads.count = beadCount;
    this.runoffBeads.visible = beadCount > 0;
    if (beadCount > 0) this.runoffBeads.instanceMatrix.needsUpdate = true;
    this.pour.draw(dt, this.renderer.domElement.height);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.Points)) return;
      object.geometry.dispose();
      if (object instanceof THREE.InstancedMesh) object.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    });
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshBasicMaterial) {
        if (material.map) textures.add(material.map);
        if (material.alphaMap) textures.add(material.alphaMap);
      }
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    this.environment.dispose();
    this.renderer.dispose();
  }
}
