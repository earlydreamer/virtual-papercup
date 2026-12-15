import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FRAGMENT_RINGS, PourRenderer } from '../src/render-pour.ts';
import { FLIGHT_TIME_SCALE } from '../src/core/liquid-stream.ts';

test('유출이 없으면 투명 물줄기·입자·파문을 렌더 목록에서 제외한다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene);
  renderer.draw(1 / 30, 720);
  assert.ok(scene.children.every(child => !child.visible));
  renderer.simulation.emit({ x: 0, y: 0.4, z: 0 }, { x: 0, y: -1, z: 0 }, 0.02);
  renderer.simulation.update({ x: 0, y: 0 }, [], 0.03);
  renderer.draw(0.03, 720);
  assert.ok(scene.children.some(child => child.visible));
  renderer.reset();
  renderer.draw(1 / 30, 720);
  assert.ok(scene.children.every(child => !child.visible));
});

test('유출 방향이 회전하는 동안 메시와 법선이 유한하며 초기화 뒤 이전 면이 남지 않는다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene);
  for (let i = 0; i < 45; i++) {
    const angle = i * 0.035;
    renderer.simulation.update({ x: Math.cos(angle), y: Math.sin(angle) }, [{
      angle, halfArc: 0.5, rate: 0.12,
      velocity: { x: Math.cos(angle), y: 0, z: Math.sin(angle) },
    }], 1 / 90);
    renderer.draw(1 / 90, 720);
  }
  const tubes = scene.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh
    && !(child instanceof THREE.InstancedMesh) && child.geometry.getAttribute('position').count === 72 * 24);
  assert.ok(tubes.some(mesh => mesh.geometry.drawRange.count > 0));
  for (const mesh of tubes) {
    for (const attribute of ['position', 'normal']) {
      assert.ok(Array.from(mesh.geometry.getAttribute(attribute).array).every(Number.isFinite));
    }
  }
  renderer.reset();
  renderer.draw(1 / 90, 720);
  for (const mesh of tubes) {
    assert.equal(mesh.geometry.drawRange.count, 0);
    assert.ok(Array.from(mesh.geometry.index!.array).every(value => value === 0));
  }
});

test('분리 직후의 정점은 원래 물줄기와 일치하고 같은 메시가 연속해서 둥글어진다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene), sim = renderer.simulation;
  const step = 1 / 90 / FLIGHT_TIME_SCALE;
  sim.update({ x: 1, y: 0 }, [{ angle: 0, halfArc: 0.6, rate: 0.12, velocity: { x: 1, y: 0, z: 0 } }], step * 6);
  const neck = sim.lanes[0]![2]!;
  neck.phase = 0.9;
  neck.age = neck.breakupAge * 0.99;
  sim.update({ x: 1, y: 0 }, [], step);
  const f = sim.fragments[0]!;
  // 동결한 분리 직전 표면과 출생 시 분리 표면을 같은 렌더러로 비교합니다.
  sim.lanes[0] = f.parcels;
  renderer.draw(0, 720);
  const tube = scene.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.name !== 'liquid-fragment')!;
  const fragment = scene.getObjectByName('liquid-fragment') as THREE.Mesh;
  const original = tube.geometry.getAttribute('position');
  const positions = fragment.geometry.getAttribute('position');
  const initial = new Float32Array(positions.array);
  for (let row = 0; row < FRAGMENT_RINGS; row++) {
    const sourceRow = f.start + row / (FRAGMENT_RINGS - 1) * (f.end - 1 - f.start);
    const from = Math.floor(sourceRow), to = Math.min(f.end - 1, from + 1), blend = sourceRow - from;
    for (let k = 0; k < 24; k++) {
      for (let axis = 0; axis < 3; axis++) {
        const expected = original.array[(from * 24 + k) * 3 + axis]! * (1 - blend)
          + original.array[(to * 24 + k) * 3 + axis]! * blend;
        assert.ok(Math.abs(positions.array[(row * 24 + k) * 3 + axis]! - expected) < 1e-6);
      }
    }
  }
  f.age = 0.0225 * FLIGHT_TIME_SCALE;
  renderer.draw(0, 720);
  const halfway = new Float32Array(positions.array);
  f.age = 0.045 * FLIGHT_TIME_SCALE;
  renderer.draw(0, 720);
  for (let j = 0; j < FRAGMENT_RINGS * 24; j++) {
    const distance = Math.hypot(positions.getX(j) - f.position.x, positions.getY(j) - f.position.y, positions.getZ(j) - f.position.z);
    assert.ok(Math.abs(distance - f.radius) < 1e-6);
    for (let axis = 0; axis < 3; axis++) {
      const index = j * 3 + axis;
      assert.ok(Math.abs(halfway[index]! - (initial[index]! + positions.array[index]!) / 2) < 1e-6);
    }
  }
});

test('빠르게 이동하는 독립 방울도 분리 후 구형에 가까운 비율로 렌더한다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene);
  renderer.simulation.emit({ x: 0, y: 0.4, z: 0 }, { x: 40, y: 0, z: 0 }, 0.02);
  renderer.simulation.update({ x: 0, y: 0 }, [], 0.03);
  renderer.simulation.update({ x: 0, y: 0 }, [], 0.03);
  renderer.draw(0.03, 720);
  const drops = scene.children.find((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh)!;
  assert.equal(drops.count, 1);
  const matrix = new THREE.Matrix4(), scale = new THREE.Vector3();
  drops.getMatrixAt(0, matrix);
  matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
  assert.ok(Math.max(scale.x, scale.y, scale.z) / Math.min(scale.x, scale.y, scale.z) < 1.1);
});

test('바닥 물자국과 파문은 외곽이 0으로 페이드되는 alphaMap을 사용한다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene);
  renderer.simulation.emit({ x: 0.3, y: 0.4, z: 0 }, { x: 0.1, y: -3, z: 0 }, 0.04);
  for (let i = 0; i < 12; i++) {
    renderer.simulation.update({ x: 0, y: 0 }, [], 1 / 60);
    renderer.draw(1 / 60, 720);
  }
  const wetMesh = scene.children.find(
    (child): child is THREE.Mesh => child instanceof THREE.Mesh
      && child.visible
      && child.material instanceof THREE.MeshPhysicalMaterial
      && child.material.alphaMap !== null,
  );
  const ringMesh = scene.children.find(
    (child): child is THREE.Mesh => child instanceof THREE.Mesh
      && child.material instanceof THREE.MeshBasicMaterial
      && child.material.alphaMap !== null,
  );
  assert.ok(wetMesh && wetMesh.material instanceof THREE.MeshPhysicalMaterial);
  assert.ok(ringMesh && ringMesh.material instanceof THREE.MeshBasicMaterial);

  const wetTex = wetMesh.material.alphaMap as THREE.DataTexture;
  const wetData = wetTex.image.data as Uint8Array;
  const wetSize = wetTex.image.width;
  const wetCenterIdx = (Math.floor(wetSize / 2) * wetSize + Math.floor(wetSize / 2)) * 4;
  // Center is fully opaque (255), outer corners fade strictly to 0.
  assert.equal(wetData[wetCenterIdx], 255);
  assert.equal(wetData[0], 0);
  assert.equal(wetData[(wetSize - 1) * 4], 0);

  const ringTex = ringMesh.material.alphaMap as THREE.DataTexture;
  const ringData = ringTex.image.data as Uint8Array;
  const ringSize = ringTex.image.width;
  const ringCenterIdx = (Math.floor(ringSize / 2) * ringSize + Math.floor(ringSize / 2)) * 4;
  // Ring peak is bright near radius 0.8 while center and outer corner stay near 0.
  assert.equal(ringData[0], 0);
  assert.ok((ringData[ringCenterIdx] ?? 255) < 5);
  assert.ok(Array.from(ringData).some((v) => v >= 230));
});

test('setTheme 호출 시 바닥 물자국 색상과 최대 불투명도가 테마에 맞게 전환된다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene);
  for (let step = 0; step < 30; step++) {
    renderer.simulation.emit({ x: 0.4, y: 0.1, z: 0 }, { x: 0, y: -6, z: 0 }, 0.05);
    renderer.simulation.update({ x: 0, y: 0 }, [], 0.04);
    renderer.draw(0.04, 720);
  }
  const wetMesh = scene.children.find(
    (child): child is THREE.Mesh => child instanceof THREE.Mesh
      && child.visible
      && child.material instanceof THREE.MeshPhysicalMaterial
      && child.material.alphaMap !== null,
  );
  assert.ok(wetMesh && wetMesh.material instanceof THREE.MeshPhysicalMaterial);
  const darkHex = wetMesh.material.color.getHexString();
  wetMesh.material.opacity = 0.48;

  renderer.setTheme('light');
  assert.notEqual(wetMesh.material.color.getHexString(), darkHex);
  assert.ok(wetMesh.material.opacity <= 0.36);

  renderer.setTheme('dark');
  assert.equal(wetMesh.material.color.getHexString(), darkHex);
});

test('분리된 fragment는 구형 전환 완료 후 이동·슬롯 회전 뒤에도 방사형 구 법선을 유지한다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene), sim = renderer.simulation;
  const step = 1 / 90 / FLIGHT_TIME_SCALE;

  const spawnFragment = (angle: number) => {
    sim.update({ x: Math.cos(angle), y: Math.sin(angle) }, [{
      angle, halfArc: 0.6, rate: 0.12, velocity: { x: Math.cos(angle), y: 0, z: Math.sin(angle) },
    }], step * 6);
    const neck = sim.lanes[0]![2]!;
    neck.phase = 0.9;
    neck.age = neck.breakupAge * 0.99;
    sim.update({ x: Math.cos(angle), y: Math.sin(angle) }, [], step);
  };

  spawnFragment(0);
  const first = sim.fragments[0]!;
  first.age = 0.045 * FLIGHT_TIME_SCALE;
  renderer.draw(0, 720);

  spawnFragment(Math.PI / 2);
  const second = sim.fragments[1]!;
  second.age = 0.045 * FLIGHT_TIME_SCALE;
  renderer.draw(0, 720);

  // Shift the first fragment out so the second shifts down to slot 0.
  sim.fragments.shift();
  second.position.x += 0.25;
  second.position.y -= 0.4;
  second.position.z += 0.15;
  renderer.draw(0, 720);

  const fragment = scene.getObjectByName('liquid-fragment') as THREE.Mesh;
  const positions = fragment.geometry.getAttribute('position');
  const normals = fragment.geometry.getAttribute('normal');
  for (let j = 0; j < FRAGMENT_RINGS * 24; j++) {
    const dx = positions.getX(j) - second.position.x;
    const dy = positions.getY(j) - second.position.y;
    const dz = positions.getZ(j) - second.position.z;
    const distance = Math.hypot(dx, dy, dz);
    assert.ok(Math.abs(distance - second.radius) < 1e-6);
    const nx = normals.getX(j), ny = normals.getY(j), nz = normals.getZ(j);
    assert.ok(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz));
    assert.ok(Math.abs(nx * nx + ny * ny + nz * nz - 1) < 1e-5);
    const dot = (dx * nx + dy * ny + dz * nz) / distance;
    assert.ok(dot > 0.999, `expected outward radial normal, got dot=${dot}`);
  }
});

test('닫힌 fragment 메시는 모든 인접 비퇴화 삼각형의 공유 변이 서로 반대 방향이다', () => {
  const scene = new THREE.Scene();
  const renderer = new PourRenderer(scene), sim = renderer.simulation;
  const step = 1 / 90 / FLIGHT_TIME_SCALE;
  sim.update({ x: 1, y: 0 }, [{ angle: 0, halfArc: 0.6, rate: 0.12, velocity: { x: 1, y: 0, z: 0 } }], step * 6);
  const neck = sim.lanes[0]![2]!;
  neck.phase = 0.9;
  neck.age = neck.breakupAge * 0.99;
  sim.update({ x: 1, y: 0 }, [], step);
  renderer.draw(0, 720);

  const fragment = scene.getObjectByName('liquid-fragment') as THREE.Mesh;
  const index = fragment.geometry.index!.array as Uint16Array;
  const edgeCounts = new Map<string, number>();
  for (let i = 0; i < fragment.geometry.drawRange.count; i += 3) {
    const a = index[i]!, b = index[i + 1]!, c = index[i + 2]!;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = `${u}->${v}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }
  }
  for (const [edge, count] of edgeCounts) {
    assert.equal(count, 1, `duplicate directed edge ${edge}`);
    const [u, v] = edge.split('->');
    assert.equal(edgeCounts.get(`${v}->${u}`), 1, `missing opposite edge for ${edge}`);
  }
});
