import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RenderBudget } from '../src/render-budget.ts';

test('60Hz 호출에서 화면 표시만 30Hz로 제한한다', () => {
  const budget = new RenderBudget();
  let draws = 0;
  for (let frame = 0; frame < 600; frame++) {
    if (budget.shouldRender(frame * 1000 / 60, true, 30)) draws++;
  }
  assert.equal(draws, 300);
});

test('정지 화면은 한 번 그리고 카메라·해상도·설정이 바뀔 때만 다시 그린다', () => {
  const budget = new RenderBudget();
  assert.equal(budget.shouldRender(0, false, 30), true);
  assert.equal(budget.shouldRender(1000, false, 30), false);
  budget.invalidate();
  assert.equal(budget.shouldRender(1001, false, 30), true);
  assert.equal(budget.shouldRender(2000, false, 30), false);
});

test('측정 중 카메라가 연속해서 바뀌어도 표시 횟수 상한을 유지한다', () => {
  const budget = new RenderBudget();
  let draws = 0;
  for (let frame = 0; frame < 600; frame++) {
    budget.invalidate();
    if (budget.shouldRender(frame * 1000 / 60, true, 30)) draws++;
  }
  assert.equal(draws, 300);
});

test('설정에서 돌아오거나 오랫동안 멈춘 뒤에는 즉시 표시하고 몰아서 그리지 않는다', () => {
  const budget = new RenderBudget();
  budget.shouldRender(0, true, 30);
  assert.equal(budget.shouldRender(10, false, 30), true);
  assert.equal(budget.shouldRender(20, true, 30), true);
  assert.equal(budget.shouldRender(5000, true, 30), true);
  assert.equal(budget.shouldRender(5001, true, 30), false);
});

test('120Hz 호출에서 60fps 제한을 지키고 60Hz 미세 지터에서는 프레임을 건너뛰지 않는다', () => {
  const b120 = new RenderBudget();
  let draws120 = 0;
  for (let frame = 0; frame < 600; frame++) {
    if (b120.shouldRender(frame * 1000 / 120, true, 60)) draws120++;
  }
  assert.equal(draws120, 300);

  const b60 = new RenderBudget();
  let draws60 = 0;
  let t = 0;
  for (let frame = 0; frame < 120; frame++) {
    t += frame % 2 === 0 ? 15.8 : 17.5;
    if (b60.shouldRender(t, true, 60)) draws60++;
  }
  assert.equal(draws60, 120);

  const bUnlimited = new RenderBudget();
  let drawsUnlimited = 0;
  for (let frame = 0; frame < 120; frame++) {
    if (bUnlimited.shouldRender(frame * 1000 / 120, true, 0)) drawsUnlimited++;
  }
  assert.equal(drawsUnlimited, 120);
});
