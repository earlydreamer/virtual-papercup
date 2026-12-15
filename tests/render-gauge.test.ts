import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawGauge, GAUGE_PADDING } from '../src/render.ts';
import type { Tilt } from '../src/core/types.ts';

interface DrawnArc {
  op: 'stroke' | 'fill';
  x: number;
  y: number;
  radius: number;
  lineWidth: number;
}

function createGaugeMockContext() {
  const arcs: DrawnArc[] = [];
  let pendingArc: { x: number; y: number; radius: number } | null = null;
  let strokeCount = 0;

  const ctx = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {
      pendingArc = null;
    },
    arc(x: number, y: number, radius: number) {
      pendingArc = { x, y, radius };
    },
    moveTo() {},
    lineTo() {},
    stroke() {
      strokeCount++;
      if (pendingArc) {
        arcs.push({ op: 'stroke', ...pendingArc, lineWidth: ctx.lineWidth });
        pendingArc = null;
      }
    },
    fill() {
      if (pendingArc) {
        arcs.push({ op: 'fill', ...pendingArc, lineWidth: 0 });
        pendingArc = null;
      }
    },
  };

  return { ctx: ctx as unknown as CanvasRenderingContext2D, arcs, getStrokeCount: () => strokeCount };
}

test('drawGauge: 극단 위험 기울기에서도 바깥 링이 88x88 캔버스 경계 안쪽에 남는다', () => {
  const size = 88;
  const r = Math.max(0, size / 2 - GAUGE_PADDING);
  const extremes: Tilt[] = [
    { x: 0, y: 1 },
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: -1, y: 0 },
  ];

  for (const tilt of extremes) {
    const mock = createGaugeMockContext();
    drawGauge(mock.ctx, size / 2, size / 2, r, tilt, 'dark');

    assert.equal(mock.arcs.length, 3);
    for (const arc of mock.arcs) {
      const extent = arc.radius + (arc.op === 'stroke' ? arc.lineWidth / 2 : 0);
      assert.ok(arc.x - extent >= 0, `left edge clipped: ${arc.x - extent}`);
      assert.ok(arc.x + extent <= size, `right edge clipped: ${arc.x + extent}`);
      assert.ok(arc.y - extent >= 0, `top edge clipped: ${arc.y - extent}`);
      assert.ok(arc.y + extent <= size, `bottom edge clipped: ${arc.y + extent}`);
    }
  }
});

test('drawGauge: 위험 기울기에서만 바깥 링 stroke가 추가된다', () => {
  const size = 88;
  const r = size / 2 - GAUGE_PADDING;

  const dangerMock = createGaugeMockContext();
  drawGauge(dangerMock.ctx, size / 2, size / 2, r, { x: 0, y: 0.9 }, 'light');
  assert.equal(dangerMock.getStrokeCount(), 3);
  assert.ok(dangerMock.arcs.some((arc) => arc.op === 'stroke' && arc.radius === 9.5));

  const safeMock = createGaugeMockContext();
  drawGauge(safeMock.ctx, size / 2, size / 2, r, { x: 0, y: 0 }, 'light');
  assert.equal(safeMock.getStrokeCount(), 2);
  assert.equal(safeMock.arcs.some((arc) => arc.op === 'stroke' && arc.radius === 9.5), false);
});
