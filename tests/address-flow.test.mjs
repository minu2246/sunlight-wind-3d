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

test('카카오 지번으로 PNU를 만들고 V-World 건물 중 같은 필지 건물을 확정 선택한다', async () => {
  const { parcelPnu } = await import('../src/place-data.mjs');
  const pnu = parcelPnu({ b_code: '3017011600', mountain_yn: 'N', main_address_no: '1618', sub_address_no: '6' });
  assert.equal(pnu, '3017011600116180006');
  assert.equal(parcelPnu({ b_code: '3017011600', mountain_yn: 'Y', main_address_no: '7', sub_address_no: '' }), '3017011600200070000');
  const lat = 36.3, lon = 127.3;
  const ring = cx => [[[[cx, lat + .0003], [cx + .0001, lat + .0003], [cx + .0001, lat + .0004], [cx, lat + .0004], [cx, lat + .0003]]]];
  const fetcher = async url => {
    const params = new URL(url).searchParams;
    if (params.get('data') === 'LT_C_BLDGINFO') return { ok: true, headers: new Headers(), text: async () => JSON.stringify({ response: { status: 'OK', record: { total: '0' }, result: { featureCollection: { features: [] } } } }) };
    assert.equal(params.get('data'), 'LT_C_SPBD');
    assert.equal(params.get('domain'), 'example.org');
    assert.match(params.get('geomFilter'), /^BOX\(/);
    return { ok: true, headers: new Headers(), text: async () => JSON.stringify({ response: { status: 'OK', record: { total: '2' }, result: { featureCollection: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { buld_nm: '', rd_nm: '옆길', buld_no: '1', gro_flo_co: '2', bd_mgt_sn: '3017011600116180005000001' }, geometry: { type: 'MultiPolygon', coordinates: ring(lon + .0005) } },
      { type: 'Feature', properties: { buld_nm: '', rd_nm: '구봉산북로280번길', buld_no: '23-7', gro_flo_co: '4', bd_mgt_sn: '3017011600116180006000001' }, geometry: { type: 'MultiPolygon', coordinates: ring(lon) } }
    ] } } } }) };
  };
  const raw = await nearbyBuildings(lat, lon, { vworldKey: 'test-key', vworldDomain: 'example.org', fetcher });
  assert.equal(raw.source, 'vworld-lt_c_spbd');
  const buildings = normalizeBuildings(raw.geojson, { latitude: lat, longitude: lon }).buildings;
  const pick = pickHomeBuilding(buildings, undefined, pnu); // 주소 좌표는 두 건물 밖이지만 필지가 같다
  assert.equal(pick.provisional, false);
  assert.equal(pick.building.name, '구봉산북로280번길 23-7');
  assert.equal(pick.building.height, 4 * 2.8);
  assert.equal(pick.building.label, '23-7'); // 지도 라벨: 건물명이 없으면 건물번호
  assert.equal(pickHomeBuilding(buildings).provisional, true);
});

test('V-World 건물통합정보가 있으면 대장 높이를 쓰고 도로명주소 건물에서 PNU를 붙인다', async () => {
  const lat = 36.31, lon = 127.31; // 앞 테스트와 다른 좌표(제공처 캐시 키)
  const box = (cx, d = .0001) => [[[[cx, lat + .0003], [cx + d, lat + .0003], [cx + d, lat + .0003 + d], [cx, lat + .0003 + d], [cx, lat + .0003]]]];
  const reply = features => ({ ok: true, headers: new Headers(), text: async () => JSON.stringify({ response: { status: 'OK', record: { total: String(features.length) }, result: { featureCollection: { features } } } }) });
  const info = [ // 층당 3.5m인 건물 5동 + 대장 높이가 빠진 10층 건물 + 높이·이름 있는 내 건물
    ...[1, 2, 3, 4, 5].map(i => ({ type: 'Feature', properties: { bld_nm: '', dong_nm: '', grnd_flr: '2', height: '7' }, geometry: { type: 'MultiPolygon', coordinates: box(lon + i * .001) } })),
    { type: 'Feature', properties: { bld_nm: '', dong_nm: '', grnd_flr: '10', height: '0' }, geometry: { type: 'MultiPolygon', coordinates: box(lon + .01) } },
    { type: 'Feature', properties: { bld_nm: '해솔빌', dong_nm: '', grnd_flr: '4', height: '14.6' }, geometry: { type: 'MultiPolygon', coordinates: box(lon + .00002, .00006) } },
    { type: 'Feature', properties: { bld_nm: '시청광장지하쇼핑센터', dong_nm: '', grnd_flr: '0', ugrnd_flr: '0', height: '0' }, geometry: { type: 'MultiPolygon', coordinates: box(lon, .0003) } }, // 주소 지점을 덮는 지하상가
    { type: 'Feature', properties: { bld_nm: '', dong_nm: '', grnd_flr: '0', ugrnd_flr: '1', height: '0' }, geometry: { type: 'MultiPolygon', coordinates: box(lon + .02) } } // 이름 없는 지하주차장
  ];
  const spbd = [{ type: 'Feature', properties: { buld_nm: '', rd_nm: '구봉산북로280번길', buld_no: '23-7', gro_flo_co: '4', bd_mgt_sn: '3017011600116180006000001' }, geometry: { type: 'MultiPolygon', coordinates: box(lon) } }];
  const fetcher = async url => reply(new URL(url).searchParams.get('data') === 'LT_C_BLDGINFO' ? info : spbd);
  const raw = await nearbyBuildings(lat, lon, { vworldKey: 'test-key', vworldDomain: 'example.org', fetcher });
  assert.equal(raw.source, 'vworld-lt_c_bldginfo');
  assert.equal(raw.geojson.features.length, 7); // 지하상가·지하주차장 제외
  const buildings = normalizeBuildings(raw.geojson, { latitude: lat, longitude: lon }, { radius: 2000 }).buildings;
  const home = pickHomeBuilding(buildings, undefined, '3017011600116180006');
  assert.equal(home.provisional, false);
  assert.equal(home.building.name, '해솔빌');
  assert.equal(home.building.height, 14.6);
  assert.equal(home.building.estimated, false);
  const guessed = buildings.find(b => b.estimated);
  assert.equal(guessed.height, 35); // 10층 × 동네 층당 높이 3.5m
});
