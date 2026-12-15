import test from 'node:test';
import assert from 'node:assert/strict';
import { mapBuildingData, toLongitudeLatitude, windowLine } from '../src/map3d.mjs';
import { toLocal } from '../src/geodata.mjs';

const site = { latitude: 37.5665, longitude: 126.978 };

test('일조 좌표를 실제 지도 경위도로 왕복 변환한다', () => {
  const original = [126.9782, 37.5667];
  const projected = toLocal(original, site);
  const restored = toLongitudeLatitude(projected, site);
  assert.ok(Math.abs(restored[0] - original[0]) < 1e-9);
  assert.ok(Math.abs(restored[1] - original[1]) < 1e-9);
});

test('같은 건물 윤곽을 실제 지도에 올리고 높이 미상은 표시용으로만 구분한다', () => {
  const building = { id: 'home', name: '집', height: null, footprint: [
    { x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }
  ] };
  const result = mapBuildingData([building], site, 'home');
  assert.equal(result.features[0].properties.displayHeight, 14);
  assert.equal(result.features[0].properties.heightUnknown, true);
  assert.equal(result.features[0].properties.selected, true);
  assert.equal(result.features[0].properties.id, 'home'); // promoteId로 클릭 선택에 쓰인다
  assert.deepEqual(result.features[0].geometry.coordinates[0][0], result.features[0].geometry.coordinates[0].at(-1));
  assert.equal(building.height, null);
});

test('지도 창문 방향도 태양 계산의 방 회전을 따른다', () => {
  const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 90 };
  const line = windowLine(room, 'south', site).geometry.coordinates;
  assert.ok(line[1][0] < line[0][0]);
});

test('roadLines keeps nearby roads in local metres and drops rail', async () => {
  const { roadLines } = await import('../src/map3d.mjs');
  const site = { latitude: 36.3, longitude: 127.35 };
  const feats = [
    { properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[127.35, 36.3], [127.351, 36.3]] } },
    { properties: { class: 'rail' }, geometry: { type: 'LineString', coordinates: [[127.35, 36.3], [127.351, 36.3]] } },
    { properties: { class: 'primary' }, geometry: { type: 'LineString', coordinates: [[127.5, 36.5], [127.51, 36.5]] } } // 멀리
  ];
  const roads = roadLines(feats, site);
  assert.equal(roads.length, 1);
  assert.equal(roads[0].width, 7);
  assert.ok(Math.abs(roads[0].points[1].x - 89.7) < 2 && Math.abs(roads[0].points[1].y) < .5);
});
