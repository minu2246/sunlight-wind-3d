import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces, nearbyBuildings } from '../src/place-data.mjs';

const reply = body => ({ ok: true, headers: new Headers(), text: async () => JSON.stringify(body) });

test('장소 결과의 좌표를 선택 가능한 검색 결과로 변환한다', async () => {
  const fetcher = async url => {
    assert.match(url, /places\/\?q=/);
    return reply({ success: true, source: 'openstreetmap', places: [
      { name: '서울시청', lat: 37.5665, lon: 126.978, country: 'South Korea' },
      { name: '잘못된 좌표', lat: 'unknown', lon: 126.978 }
    ] });
  };
  const result = await searchPlaces('서울시청', { fetcher });
  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].lat, 37.5665);
});

test('선택한 위치의 건물 GeoJSON과 부분 응답 상태를 전달한다', async () => {
  const fetcher = async url => {
    assert.match(url, /lat=37\.5665&lon=126\.978&size_km=0\.5/);
    return reply({ success: true, status: 'partial', buildings: { type: 'FeatureCollection', features: [] }, count: 0 });
  };
  const result = await nearbyBuildings(37.5665, 126.978, { fetcher });
  assert.equal(result.status, 'partial');
  assert.equal(result.geojson.type, 'FeatureCollection');
  await assert.rejects(() => nearbyBuildings(null, 126.978, { fetcher }), /좌표/);
});
