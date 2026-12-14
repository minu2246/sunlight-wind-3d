import test from 'node:test';
import assert from 'node:assert/strict';
import { toLocal, normalizeBuildings, buildingHeight } from '../src/geodata.mjs';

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
