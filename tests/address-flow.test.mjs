import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces, nearbyBuildings } from '../src/place-data.mjs';
import { normalizeBuildings, buildingAtLocation } from '../src/geodata.mjs';

test('지번 검색 좌표가 포함된 건물을 주변 후보에서 선택한다', async () => {
  const lat = 36.3, lon = 127.3;
  const square = (cx, cy) => [[cx - .00005, cy - .00005], [cx + .00005, cy - .00005],
    [cx + .00005, cy + .00005], [cx - .00005, cy + .00005], [cx - .00005, cy - .00005]];
  const fetcher = async url => {
    if (String(url).includes('dapi.kakao.com')) return { ok: true, json: async () => ({
      documents: [{ address_name: '대전광역시 서구 관저동 1618-6', x: String(lon), y: String(lat) }]
    }) };
    return { ok: true, headers: new Headers(), text: async () => JSON.stringify({
      success: true, status: 'ok', buildings: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { name: '옆 건물', height: 16 }, geometry: { type: 'Polygon', coordinates: [square(lon + .0002, lat)] } },
        { type: 'Feature', properties: { name: '주소 건물', height: 21 }, geometry: { type: 'Polygon', coordinates: [square(lon, lat)] } }
      ] }
    }) };
  };
  const place = (await searchPlaces('관저동 1618-6', { kakaoKey: 'test-key', fetcher })).places[0];
  const raw = await nearbyBuildings(place.lat, place.lon, { fetcher });
  const buildings = normalizeBuildings(raw.geojson, { latitude: place.lat, longitude: place.lon }).buildings;
  assert.equal(buildingAtLocation(buildings)?.name, '주소 건물');
  assert.equal(buildingAtLocation(buildings)?.height, 21);
});
