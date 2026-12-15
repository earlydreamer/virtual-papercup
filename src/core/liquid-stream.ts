import type { Tilt, Vec3 } from './types.ts';
import { cupGravity, spillFlight } from './spill-flight.ts';

// 독립된 넘침 구간의 보관 한도이며 각도 분할 수가 아닙니다.
export const MAX_STREAMS = 4;
export const HISTORY = 72;
export const PARTICLES = 900;
export const MAX_FRAGMENTS = 24;
// 높이 2인 장면의 컵을 10cm로 봅니다. 정규화 궤적의 시간만 실제 크기에 맞춥니다.
export const METERS_PER_UNIT = 0.05;
export const FLIGHT_TIME_SCALE = 1 / Math.sqrt(METERS_PER_UNIT);
const STEP = 1 / 90;
const FLOOR = -1.65;
const TAU = Math.PI * 2;
export interface Source { angle: number; halfArc: number; rate: number; velocity: Vec3 }
type Emission = Source & { radius: number };
export interface Parcel { position: Vec3; velocity: Vec3; age: number; volume: number; radius: number; chain: number; phase: number; angle: number; halfArc: number; breakupAge: number }
export interface Particle { position: Vec3; velocity: Vec3; life: number; duration: number; size: number; fine: boolean }
export interface Impact { x: number; z: number; strength: number }
export interface Fragment {
  parcels: Parcel[]; start: number; end: number; origin: Vec3; position: Vec3; velocity: Vec3;
  radius: number; age: number;
}
const vec = (): Vec3 => ({ x: 0, y: 0, z: 0 });

export function fragmentRoundness(age: number): number {
  const t = Math.max(0, Math.min(1, age / (0.045 * FLIGHT_TIME_SCALE)));
  return t * t * (3 - 2 * t);
}

/** 연결 메시와 분리 메시가 동일한 표시 중심선을 사용합니다. */
export function parcelCenter(lane: Parcel[], j: number, out: Vec3 = vec()): Vec3 {
  const p = lane[j]!;
  out.x = 0; out.y = 0; out.z = 0;
  let weight = 0;
  for (let offset = -2; offset <= 2; offset++) {
    const q = lane[j + offset];
    if (!q || q.chain !== p.chain || (j === 0 && offset !== 0)) continue;
    const w = offset === 0 ? 6 : Math.abs(offset) === 1 ? 4 : 1;
    out.x += q.position.x * w; out.y += q.position.y * w; out.z += q.position.z * w;
    weight += w;
  }
  out.x /= weight; out.y /= weight; out.z /= weight;
  return out;
}

/** 분리 직후의 변형이 감쇠하며 둥글어집니다. 이동 속도로 방울을 늘이지 않습니다. */
export function particleStretch(p: Particle): number {
  const age = p.duration - p.life;
  return 1 + Math.exp(-age / 0.1) * (0.38 + 0.12 * Math.cos(age * 38));
}

/** Q = 면적 × 속도. 물줄기가 빨라지면 단면이 좁아집니다. */
export function streamRadius(rate: number, speed: number): number {
  return Math.min(0.24, Math.sqrt(Math.max(0, rate) / (Math.PI * Math.max(0.2, speed))));
}

/** 각도 축과 무관하게 원형 테두리의 연결된 넘침 구간을 찾습니다. */
export function streamSources(tilt: Tilt, flow: Float32Array, head: Float32Array, rise: Float32Array, rate: number): Source[] {
  const weights = new Float64Array(flow.length);
  let total = 0;
  for (let i = 0; i < flow.length; i++) {
    const angle = i / flow.length * TAU;
    const flight = spillFlight(tilt, angle, head[i]!, rise[i]!);
    const pressureWeight = flow[i]! * Math.pow(Math.max(0, head[i]!), 1.5);
    weights[i] = pressureWeight * flight.detached;
    total += pressureWeight;
  }
  if (total <= 0 || rate <= 0) return [];
  const threshold = Math.max(1e-8, Math.max(...weights) * 0.015);
  // 빈 칸 뒤에서 시작하면 359도와 0도를 가로지르는 구간도 하나로 묶입니다.
  const gap = weights.findIndex(w => w <= threshold);
  const groups: number[][] = [];
  let group: number[] = [];
  for (let n = 1; n <= weights.length; n++) {
    const i = (gap + n) % weights.length;
    if (weights[i]! > threshold) group.push(i);
    else if (group.length) { groups.push(group); group = []; }
  }
  if (group.length) groups.push(group);
  return groups.map(indices => {
    let x = 0, z = 0, sum = 0, h = 0, r = 0;
    for (const i of indices) {
      const w = weights[i]!, a = i / weights.length * TAU;
      x += Math.cos(a) * w; z += Math.sin(a) * w; sum += w;
      h += head[i]! * w; r += rise[i]! * w;
    }
    const angle = Math.hypot(x, z) > 1e-8 ? Math.atan2(z, x) : Math.atan2(tilt.y, tilt.x);
    let variance = 0;
    for (const i of indices) {
      const delta = Math.atan2(Math.sin(i / weights.length * TAU - angle), Math.cos(i / weights.length * TAU - angle));
      variance += weights[i]! * delta * delta;
    }
    return { angle, halfArc: Math.min(1.2, Math.max(TAU / weights.length / 2, Math.sqrt(variance / sum) * 1.65)),
      rate: rate * sum / total, velocity: spillFlight(tilt, angle, h / sum, r / sum).velocity };
  }).sort((a, b) => b.rate - a.rate).slice(0, MAX_STREAMS);
}

export interface ParcelSection {
  width: number;
  depth: number;
  bend: number;
  breakup: number;
  pinched: boolean;
}

/** 입구의 폭이 빠르게 모인 뒤, 목이 불규칙하게 좁아지며 분열합니다. */
export function parcelSection(
  p: Parcel,
  out: ParcelSection = { width: 0, depth: 0, bend: 0, breakup: 0, pinched: false },
): ParcelSection {
  const gather = Math.exp(-p.age * 21);
  const breakup = Math.max(0, Math.min(1, (p.age / p.breakupAge - 0.58) / 0.42));
  const ripple = Math.sin(p.phase + p.age * 17) * 0.11 + Math.sin(p.phase * 0.43 - p.age * 29) * 0.07;
  const instability = 0.5 + 0.5 * Math.sin(p.phase * 1.7 + Math.sin(p.phase * 0.31) * 0.45);
  const neck = (1 + ripple * Math.min(1, p.age * 12))
    * (1 - breakup * (0.1 + 0.88 * instability));
  const pinched = breakup > 0.9 && instability > 0.86;
  const width = (p.radius + Math.max(0, Math.sin(p.halfArc) * 1.025 - p.radius) * gather) * neck;
  const depth = Math.max(0.006, p.radius * p.radius / Math.max(width, 0.01)) * neck * neck;
  out.width = width;
  out.depth = depth;
  out.bend = gather;
  out.breakup = breakup;
  out.pinched = pinched;
  return out;
}

/** 고정 시간 간격으로 방출된 물의 위치·속도를 보존하는 시각용 유출 모델입니다. */
export class LiquidStream {
  readonly lanes: Parcel[][] = Array.from({ length: MAX_STREAMS }, () => []);
  readonly particles: Particle[] = Array.from({ length: PARTICLES }, () => ({ position: vec(), velocity: vec(), life: 0, duration: 1, size: 0, fine: false }));
  readonly impacts: Impact[] = [];
  readonly fragments: Fragment[] = [];
  private accumulator = 0;
  private cursor = 0;
  private seed = 731;
  private time = 0;
  private chains = new Uint32Array(MAX_STREAMS);
  private active = new Uint8Array(MAX_STREAMS);

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  reset(): void {
    this.lanes.forEach(lane => { lane.length = 0; });
    this.particles.forEach(p => { p.life = 0; });
    this.impacts.length = 0;
    this.fragments.length = 0;
    this.accumulator = 0;
    this.active.fill(0);
    this.chains.fill(0);
    this.time = 0;
  }

  emit(position: Vec3, velocity: Vec3, size: number, fine = false): void {
    const p = this.particles[this.cursor++ % PARTICLES]!;
    Object.assign(p.position, position);
    Object.assign(p.velocity, velocity);
    p.size = size;
    p.fine = fine;
    p.life = p.duration = fine ? 0.18 + this.random() * 0.22 : 0.6 + this.random() * 0.6;
  }

  private impact(position: Vec3, velocity: Vec3, strength: number, splash: boolean): void {
    if (this.impacts.length < 24) this.impacts.push({ x: position.x, z: position.z, strength });
    if (!splash) return;
    for (let j = 0; j < 5; j++) {
      const angle = this.random() * TAU;
      const speed = 0.2 + this.random() * Math.min(1.2, Math.abs(velocity.y) * 0.3);
      this.emit({ x: position.x, y: FLOOR + 0.015, z: position.z },
        { x: velocity.x * 0.13 + Math.cos(angle) * speed, y: 0.2 + this.random() * 0.65, z: velocity.z * 0.13 + Math.sin(angle) * speed },
        0.002 + this.random() * 0.006, true);
    }
  }

  private detach(lane: Parcel[], cut: number): void {
    const parcels = lane.map(p => ({ ...p, position: { ...p.position }, velocity: { ...p.velocity } }));
    // 길게 남은 꼬리는 짧은 이웃 덩어리로 나눕니다. 출생 시에는 원래 표면이 맞닿습니다.
    for (let start = cut; start < lane.length;) {
      let end = Math.min(lane.length, start + 6);
      if (lane.length - end < 3) end = lane.length;
      while (end > start + 1 && lane[end - 1]!.chain !== lane[start]!.chain) end--;
      const origin = vec(), velocity = vec();
      let volume = 0;
      for (let j = start; j < end; j++) {
        const p = lane[j]!, center = parcelCenter(lane, j), section = parcelSection(p);
        const previous = parcelCenter(lane, Math.max(start, j - 1));
        const length = Math.max(0.005, Math.hypot(center.x - previous.x, center.y - previous.y, center.z - previous.z));
        const taperArea = Math.max(0.02, Math.min(1, (lane.length - 1 - j) / 3));
        const v = Math.PI * section.width * section.depth * length * taperArea;
        origin.x += center.x * v; origin.y += center.y * v; origin.z += center.z * v;
        velocity.x += p.velocity.x * v; velocity.y += p.velocity.y * v; velocity.z += p.velocity.z * v;
        volume += v;
      }
      for (const value of [origin, velocity]) { value.x /= volume; value.y /= volume; value.z /= volume; }
      if (this.fragments.length === MAX_FRAGMENTS) this.fragments.shift();
      this.fragments.push({ parcels, start, end, origin, position: { ...origin }, velocity,
        radius: Math.cbrt(3 * volume / (4 * Math.PI)), age: 0 });
      start = end;
    }
    lane.splice(cut);
  }

  update(tilt: Tilt, sources: Source[], seconds: number): void {
    this.impacts.length = 0;
    this.accumulator += Math.min(Math.max(seconds, 0), 0.05) * FLIGHT_TIME_SCALE;
    const gravity = cupGravity(tilt);
    // 구간의 세기 순서가 바뀌어도 기존 궤적은 가까운 출발 구간에 연결합니다.
    const assigned = Array<Emission | null>(MAX_STREAMS).fill(null);
    for (const source of sources) {
      let best = -1, score = Infinity;
      for (let i = 0; i < MAX_STREAMS; i++) {
        if (assigned[i]) continue;
        const last = this.lanes[i]![0];
        const distance = last && this.active[i]
          ? Math.abs(Math.atan2(Math.sin(source.angle - last.angle), Math.cos(source.angle - last.angle))) : 10 + i;
        if (distance < score) { score = distance; best = i; }
      }
      if (best >= 0) {
        // 방출 반지름은 적분 서브스텝마다 바뀌지 않습니다.
        const { x, y, z } = source.velocity;
        assigned[best] = { ...source, radius: streamRadius(source.rate, Math.hypot(x, y, z)) };
      }
    }
    while (this.accumulator + 1e-10 >= STEP) {
      this.accumulator = Math.max(0, this.accumulator - STEP);
      this.time += STEP;
      for (let i = this.fragments.length - 1; i >= 0; i--) {
        const f = this.fragments[i]!;
        f.age += STEP;
        this.advance(f.position, f.velocity, gravity);
        if (f.position.y <= FLOOR + f.radius || f.age > 1.4) {
          if (f.position.y <= FLOOR + f.radius) this.impact(f.position, f.velocity, f.radius, true);
          this.fragments.splice(i, 1);
        }
      }
      for (const p of this.particles) {
        if (p.life <= 0) continue;
        p.life -= STEP;
        this.advance(p.position, p.velocity, gravity);
        if (p.position.y <= FLOOR + p.size) {
          this.impact(p.position, p.velocity, p.size * 2, !p.fine && p.velocity.y < -1);
          p.life = 0;
        }
      }
      for (let i = 0; i < MAX_STREAMS; i++) {
        const lane = this.lanes[i]!;
        for (let j = lane.length - 1; j >= 0; j--) {
          const p = lane[j]!;
          p.age += STEP;
          this.advance(p.position, p.velocity, gravity);
          p.radius = streamRadius(p.volume / STEP, Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z));
          if (p.position.y <= FLOOR + p.radius) {
            this.impact(p.position, p.velocity, p.radius, true);
            lane.splice(j, 1);
          }
        }
        // 표본마다 작은 입자로 바꾸지 않고, 가늘어진 목 뒤의 짧은 덩어리를 넘깁니다.
        let cut = lane.findIndex(p => parcelSection(p).pinched);
        const oldest = lane[lane.length - 1];
        if (cut < 0 && lane.length >= 4 && oldest && oldest.age > oldest.breakupAge * 1.3) {
          cut = lane.length - 4;
        }
        if (cut >= 0 && lane.length - cut >= 4) this.detach(lane, cut);
        const emission = assigned[i];
        if (!emission || emission.rate < 0.0003) { this.active[i] = 0; continue; }
        const { angle, rate, radius, velocity, halfArc } = emission;
        const position = { x: Math.cos(angle) * 1.025, y: 0.395, z: Math.sin(angle) * 1.025 };
        const last = lane[0];
        if (!this.active[i] || (last && Math.hypot(last.position.x - position.x, last.position.z - position.z) > 0.25)) this.chains[i]!++;
        this.active[i] = 1;
        const phase = this.time * 32 + angle * 2;
        lane.unshift({ position, velocity: { ...velocity }, age: 0, volume: rate * STEP,
          radius, chain: this.chains[i]!, phase, angle, halfArc,
          breakupAge: 0.28 + Math.min(0.22, radius * 0.9) + 0.035 * Math.sin(phase * 0.63) });
        if (lane.length > HISTORY) lane.length = HISTORY;
      }
    }
  }

  private advance(p: Vec3, v: Vec3, g: Vec3): void {
    p.x += v.x * STEP + g.x * STEP * STEP / 2;
    p.y += v.y * STEP + g.y * STEP * STEP / 2;
    p.z += v.z * STEP + g.z * STEP * STEP / 2;
    v.x += g.x * STEP; v.y += g.y * STEP; v.z += g.z * STEP;
  }
}
