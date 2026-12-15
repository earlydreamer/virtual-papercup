import type { Cup } from './cup.ts';

/** 원판 밖의 빈 격자 칸은 제외하고 인접 수면을 보간합니다. */
export function sampleWaterLevel(cup: Cup, x: number, y: number): number {
  const n = cup.n;
  const gx = (x + 1) * (n - 1) / 2;
  const gy = (y + 1) * (n - 1) / 2;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const inside = cup.inside;
  const h = cup.h;
  const base = cup.base;

  // 원판 내부 대부분은 인접 2×2 칸의 이선형 보간으로 빠르게 계산합니다.
  let sum = 0;
  let weight = 0;
  const fx = gx - ix;
  const fy = gy - iy;
  for (let dj = 0; dj <= 1; dj++) {
    const j = iy + dj;
    if (j < 0 || j >= n) continue;
    const wy = dj === 0 ? 1 - fy : fy;
    if (wy <= 0) continue;
    const row = j * n;
    for (let di = 0; di <= 1; di++) {
      const i = ix + di;
      if (i < 0 || i >= n) continue;
      const k = row + i;
      if (!inside[k]) continue;
      const wx = di === 0 ? 1 - fx : fx;
      if (wx <= 0) continue;
      const w = wx * wy;
      sum += (base + h[k]!) * w;
      weight += w;
    }
  }
  if (weight > 0) return Math.max(-0.99, Math.min(1, sum / weight));

  // 최외곽 원판 경계 밖 2×2 셀만 4×4 이웃에서 유효 칸을 보간합니다.
  for (let j = iy - 1; j <= iy + 2; j++) {
    if (j < 0 || j >= n) continue;
    const wy = 1.5 - Math.abs(gy - j);
    if (wy <= 0) continue;
    const row = j * n;
    for (let i = ix - 1; i <= ix + 2; i++) {
      if (i < 0 || i >= n) continue;
      const k = row + i;
      if (!inside[k]) continue;
      const wx = 1.5 - Math.abs(gx - i);
      if (wx <= 0) continue;
      const w = wx * wy;
      sum += (base + h[k]!) * w;
      weight += w;
    }
  }
  return Math.max(-0.99, Math.min(1, weight > 0 ? sum / weight : base));
}

/** 경계 칸의 각도를 유지해 물줄기의 출발 지점을 정합니다. */
export function collectRimFlow(cup: Cup, sectors: Float32Array, head?: Float32Array, rise?: Float32Array): void {
  sectors.fill(0);
  head?.fill(0);
  rise?.fill(0);
  for (let i = 0; i < cup.edge.length; i++) {
    if (!cup.edge[i] || cup.edgeOverflow[i]! <= 0) continue;
    const angle = Math.atan2(cup.py[i]!, cup.px[i]!);
    const sector = Math.round((angle / (2 * Math.PI) + 1) * sectors.length) % sectors.length;
    sectors[sector] = Math.max(sectors[sector]!, cup.edgeOverflow[i]!);
    if (head) head[sector] = Math.max(head[sector]!, cup.edgeHead[i]!);
    if (rise) rise[sector] = Math.max(rise[sector]!, cup.edgeRiseSpeed[i]!);
  }
}
