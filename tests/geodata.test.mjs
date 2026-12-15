import test from 'node:test';
import assert from 'node:assert/strict';
import { toLocal, normalizeBuildings, buildingHeight, geojsonCenter, buildingAtLocation, estimateMissingHeights } from '../src/geodata.mjs';

const site = { latitude: 37.5665, longitude: 126.978 };
const square = (lon, lat) => [[lon, lat], [lon + .0001, lat], [lon + .0001, lat + .0001], [lon, lat + .0001], [lon, lat]];

test('지역 좌표는 동쪽 +x, 북쪽 +y이며 거리는 미터 단위다', () => {
  const east = toLocal([site.longitude + .001, site.latitude], site);
  const north = toLocal([site.longitude, site.latitude + .001], site);
  assert.ok(east.x > 87 && east.x < 90);
  assert.ok(north.y > 110 && north.y < 112);
  assert.ok(Math.abs(east.y) < .001);
});

test('높이 출처를 측정·층수 추정·미상으로 구분한다', () => {
  assert.deepEqual(buildingHeight({ height: 18, 'building:levels': 5 }), { height: 18, heightSource: 'height', estimated: false });
  assert.deepEqual(buildingHeight({ height: '12.5 m' }), { height: 12.5, heightSource: 'height', estimated: false });
  assert.deepEqual(buildingHeight({ 'building:levels': '5' }), { height: 14, heightSource: 'levels', estimated: true });
  assert.equal(buildingHeight({}).height, null);
});

test('GeoJSON 건물 외곽선과 높이를 같은 지역 좌표로 정규화한다', () => {
  const input = { type: 'FeatureCollection', features: [
    { type: 'Feature', id: 42, properties: { name: '예시 건물', height: 16 }, geometry: { type: 'Polygon', coordinates: [square(site.longitude, site.latitude)] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [square(site.longitude + .0002, site.latitude)] } }
  ] };
  const result = normalizeBuildings(input, site);
  assert.equal(result.buildings.length, 2);
  assert.equal(result.buildings[0].footprint.length, 4);
  assert.equal(result.buildings[0].height, 16);
  assert.equal(result.buildings[1].height, null);
  assert.equal(result.buildings[1].heightSource, 'unknown');
});

test('형식 오류와 좌표계 오류를 조용히 실측 건물로 취급하지 않는다', () => {
  assert.throws(() => normalizeBuildings({}, site), /FeatureCollection/);
  const input = { type: 'FeatureCollection', features: [
    { type: 'Feature', id: 'wrong-crs', geometry: { type: 'Polygon', coordinates: [square(200, 95)] } }
  ] };
  assert.equal(normalizeBuildings(input, site).buildings.length, 0);
  assert.match(normalizeBuildings(input, site).warnings[0], /좌표/);
});

test('다른 지역의 GeoJSON 중심으로 건물을 정규화한다', () => {
  const busan = { latitude: 35.1796, longitude: 129.0756 };
  const data = { type: 'FeatureCollection', features: [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [square(busan.longitude, busan.latitude)] }, properties: { height: 20 } }
  ] };
  const center = geojsonCenter(data);
  assert.ok(Math.abs(center.latitude - busan.latitude) < .001);
  assert.ok(Math.abs(center.longitude - busan.longitude) < .001);
  assert.equal(normalizeBuildings(data, center, { radius: 500 }).buildings.length, 1);
});

test('주소 점을 포함하는 건물만 자동 선택한다', () => {
  const buildings = [
    { id: 'other', footprint: [{x:10,y:10},{x:20,y:10},{x:20,y:20},{x:10,y:20}] },
    { id: 'target', footprint: [{x:-2,y:-2},{x:2,y:-2},{x:2,y:2},{x:-2,y:2}] }
  ];
  assert.equal(buildingAtLocation(buildings)?.id, 'target');
  assert.equal(buildingAtLocation(buildings, {x:5,y:5}), null);
});

test('클릭 지점에서 가장 가까운 외벽과 바깥 방위를 찾고 방을 그 벽 안쪽에 붙인다', async () => {
  const { wallAnchor } = await import('../src/geodata.mjs');
  const { windowPosition, windowBearing, direction, add, scale } = await import('../src/geometry.mjs');
  // 10 × 10 건물, 시계 반대/시계 방향 모두 같은 결과여야 한다.
  const ccw = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  for (const footprint of [ccw, [...ccw].reverse()]) {
    const east = wallAnchor(footprint, { x: 9, y: 4 });
    assert.deepEqual(east.point, { x: 10, y: 4 });
    assert.ok(Math.abs(east.bearing - 90) < 1e-9);
    assert.ok(Math.abs(wallAnchor(footprint, { x: 5, y: -3 }).bearing - 180) < 1e-9);
  }
  const anchor = wallAnchor(ccw, { x: 3, y: 12 }); // 북쪽 벽 바깥 클릭
  const room = { width: 6, depth: 5, rotation: ((anchor.bearing - 180 + 540) % 360) - 180,
    center: add(anchor.point, scale(direction(anchor.bearing), -2.5)) };
  const position = windowPosition(room, 'south');
  assert.ok(Math.abs(position.x - 3) < 1e-9 && Math.abs(position.y - 10) < 1e-9);
  assert.ok(Math.abs(windowBearing(room, 'south') % 360) < 1e-9);
  assert.ok(room.center.y < 10); // 방은 건물 안쪽
});

test('높이 자료가 없는 건물은 소형이면 3m, 아니면 주변 건물 중앙값으로 추정한다', () => {
  const box = (x, y, w) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + w }, { x, y: y + w }];
  const b = (id, x, w, height) => ({ id, footprint: box(x, 0, w), height, heightSource: height === null ? 'unknown' : 'height', estimated: false });
  const result = estimateMissingHeights([b('a', 0, 10, 12), b('b', 20, 10, 15), b('c', 40, 10, 30), b('shed', 30, 5, null), b('big', 25, 15, null), b('far', 500, 15, null)]);
  const by = Object.fromEntries(result.map(x => [x.id, x]));
  assert.equal(by.a.height, 12);
  assert.deepEqual([by.shed.height, by.shed.heightSource, by.shed.estimated], [3, 'small', true]);
  assert.deepEqual([by.big.height, by.big.heightSource], [15, 'nearby']); // 60m 안 12·15·30의 중앙값
  assert.equal(by.far.height, 15); // 주변에 없으면 전체 중앙값
});

test('3D 클릭 광선이 처음 닿는 외벽과 높이를 찾는다', async () => {
  const { wallHit } = await import('../src/geodata.mjs');
  const fp = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }]; // 20×10, 높이 30, 바닥 해발 50
  // 남쪽 위 하늘에서 북쪽으로 내려다보며 남쪽 벽 높은 곳을 클릭: 땅에 닿는 점은 건물 뒤(북쪽)지만 남쪽 벽이 잡혀야 한다
  const hit = wallHit(fp, 50, 30, { x: 5, y: -100, z: 120 }, { x: 5, y: 50, z: 50 });
  assert.equal(Math.round(hit.bearing), 180);
  assert.equal(Math.round(hit.point.y), 0);
  assert.equal(Math.round(hit.z), 73); // 120 − 70×(100/150)
  // 옥상 클릭: 옥상 면 교점에서 가장 가까운 벽(동쪽)
  const roof = wallHit(fp, 50, 30, { x: 19, y: 5, z: 300 }, { x: 19, y: 5, z: 50 });
  assert.equal(Math.round(roof.bearing), 90);
  assert.equal(roof.z, 80);
  assert.equal(wallHit(fp, 50, 30, { x: 5, y: -100, z: 300 }, { x: 5, y: 50, z: 50 }), null); // 건물 위로 지나감
});
