import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCamera, projectPoint, pointInPolygon } from '../src/neighborhood3d.mjs';

const buildings = [
  { footprint: [{ x: -20, y: -10 }, { x: -10, y: -10 }, { x: -10, y: 0 }, { x: -20, y: 0 }], height: 15 },
  { footprint: [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }], height: null }
];

test('같은 지역 좌표의 높이가 올라가면 3D 화면에서 위로 이동한다', () => {
  const camera = fitCamera(buildings, 800, 480);
  const ground = projectPoint({ x: 10, y: 0 }, 0, camera);
  const roof = projectPoint({ x: 10, y: 0 }, 14, camera);
  assert.equal(ground.x, roof.x);
  assert.ok(roof.y < ground.y);
});

test('지역 전체 건물을 화면에 맞추고 선택 좌표를 다각형에서 판정한다', () => {
  const camera = fitCamera(buildings, 800, 480);
  for (const building of buildings) for (const point of building.footprint) {
    const pixel = projectPoint(point, 0, camera);
    assert.ok(pixel.x > 0 && pixel.x < camera.width);
    assert.ok(pixel.y > 0 && pixel.y < camera.height);
  }
  const shape = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(pointInPolygon({ x: 5, y: 5 }, shape), true);
  assert.equal(pointInPolygon({ x: 15, y: 5 }, shape), false);
});

test('room fit: pyeong area and corners outside the building', async () => {
  const { polygonArea, cornersOutside, PYEONG } = await import('../src/neighborhood3d.mjs');
  const box = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }];
  assert.equal(polygonArea(box), 80);
  assert.ok(Math.abs(80 / PYEONG - 24.2) < .05);
  const room = (x0, y0, w, d) => [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + d }, { x: x0, y: y0 + d }];
  assert.equal(cornersOutside(room(0, 0, 6, 5), box), 0); // 벽에 붙은 모서리는 안
  assert.equal(cornersOutside(room(0, 0, 6, 9), box), 2); // 깊이 9m > 8m
  assert.equal(cornersOutside(room(5, 0, 7, 5), box), 2);
});
