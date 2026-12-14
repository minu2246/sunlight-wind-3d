import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces, nearbyBuildings } from '../src/place-data.mjs';
import { normalizeBuildings, pickHomeBuilding } from '../src/geodata.mjs';

test('지번 검색 좌표가 포함된 건물을 주변 후보에서 선택한다', async () => {
  const lat = 36.3, lon = 127.3;
  const square = (cx, cy) => [[cx - .00005, cy - .00005], [cx + .00005, cy - .00005],
    [cx + .00005, cy + .00005], [cx - .00005, cy + .00005], [cx - .00005, cy - .00005]];
  const fetcher = async url => {
    if (String(url).includes('dapi.kakao.com')) return { ok: true, json: async () => ({
      documents: [{ address_name: '대전광역시 서구 관저동 1618-6', x: String(lon), y: String(lat) }]
    }) };
    return { ok: true, headers: new Headers(), text: async () => JSON.stringify({ elements: [
      { type: 'way', id: 1, tags: { name: '옆 건물', height: '16' }, geometry: square(lon + .0002, lat).map(([lon, lat]) => ({ lon, lat })) },
      { type: 'way', id: 2, tags: { name: '주소 건물', height: '21' }, geometry: square(lon, lat).map(([lon, lat]) => ({ lon, lat })) }
    ] }) };
  };
  const place = (await searchPlaces('관저동 1618-6', { kakaoKey: 'test-key', fetcher })).places[0];
  const raw = await nearbyBuildings(place.lat, place.lon, { fetcher });
  const buildings = normalizeBuildings(raw.geojson, { latitude: place.lat, longitude: place.lon }).buildings;
  const pick = pickHomeBuilding(buildings);
  assert.equal(pick.building.name, '주소 건물');
  assert.equal(pick.building.height, 21);
  assert.equal(pick.provisional, false);
  const away = pickHomeBuilding(buildings.filter(b => b.name === '옆 건물'));
  assert.equal(away.building.name, '옆 건물');
  assert.equal(away.provisional, true);
  assert.ok(away.distance > 10 && away.distance < 20);
});
