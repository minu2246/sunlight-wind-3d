import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces, nearbyBuildings, overpassToGeojson } from '../src/place-data.mjs';

const reply = body => ({ ok: true, headers: new Headers(), text: async () => JSON.stringify(body) });

test('장소 결과의 좌표를 선택 가능한 검색 결과로 변환한다', async () => {
  const fetcher = async url => {
    assert.match(url, /nominatim\.openstreetmap\.org\/search\?format=jsonv2/);
    return reply([
      { name: '서울시청', display_name: '서울특별시청, 중구, 서울특별시', lat: '37.5665', lon: '126.978' },
      { name: '잘못된 좌표', lat: 'unknown', lon: 126.978 }
    ]);
  };
  const result = await searchPlaces('서울시청', { fetcher });
  assert.equal(result.places.length, 1);
  assert.equal(result.places[0].lat, 37.5665);
});

test('선택한 위치의 Overpass 건물을 GeoJSON으로 바꾸고 실패한 미러는 건너뛴다', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push(url);
    assert.match(decodeURIComponent(init.body), /around:300,37\.5665,126\.978/);
    if (calls.length === 1) return { ok: false, status: 504, headers: new Headers() };
    return reply({ remark: 'runtime error: timeout', elements: [] });
  };
  const result = await nearbyBuildings(37.5665, 126.978, { fetcher });
  assert.equal(calls.filter(url => !String(url).includes('elevation')).length, 4); // 미러 3개 + 504 미러 재시도 1회 (지형 고도 요청 제외)
  assert.equal(result.status, 'partial');
  assert.equal(result.geojson.type, 'FeatureCollection');
  await assert.rejects(() => nearbyBuildings(null, 126.978, { fetcher }), /좌표/);
});

test('위도 경도로 검색하면 외부 장소 검색 없이 해당 위치를 선택한다', async () => {
  const result = await searchPlaces('35.1796,129.0756', { fetcher: () => { throw Error('장소 API 호출 불필요'); } });
  assert.equal(result.places[0].lat, 35.1796);
  assert.equal(result.places[0].lon, 129.0756);
  await assert.rejects(() => searchPlaces('95,200'), /범위/);
});

test('지번 주소는 카카오 주소 검색으로 좌표를 얻는다', async () => {
  const fetcher = async (url, init) => {
    assert.match(url, /search\/address\.json\?query=/);
    assert.equal(init.headers.Authorization, 'KakaoAK test-key');
    return { ok: true, json: async () => ({ documents: [
      { address_name: '대전광역시 서구 관저동 1618-6', x: '127.3', y: '36.3' }
    ] }) };
  };
  const result = await searchPlaces('관저동 1618-6', { kakaoKey: 'test-key', fetcher });
  assert.equal(result.places[0].lat, 36.3);
  assert.equal(result.source, 'kakao-address');
  await assert.rejects(() => searchPlaces('관저동 1618-6', { kakaoKey: '' }), /키가 필요/);
});

test('Overpass way와 multipolygon 관계를 닫힌 폴리곤만 Feature로 바꾼다', () => {
  const sq = [[0, 0], [1, 0], [1, 1], [0, 0]].map(([lon, lat]) => ({ lon, lat }));
  const geojson = overpassToGeojson([
    { type: 'way', id: 1, tags: { building: 'yes', 'building:levels': '3' }, geometry: sq },
    { type: 'way', id: 2, tags: { building: 'yes' }, geometry: sq.slice(0, 3) },
    { type: 'relation', id: 3, tags: { building: 'yes' }, members: [{ role: 'outer', geometry: sq }, { role: 'inner', geometry: sq }] }
  ]);
  assert.deepEqual(geojson.features.map(f => [f.id, f.geometry.type]), [['way/1', 'Polygon'], ['relation/3', 'Polygon']]);
  assert.equal(geojson.features[0].properties['building:levels'], '3');
});

test('Terrarium 고도 타일을 직접 판독한다(PNG 해독·쌍선형 보간)', async () => {
  const { deflateSync } = await import('node:zlib');
  const { elevationAt } = await import('../src/place-data.mjs');
  const chunk = (kind, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length); b.write(kind, 4, 'latin1'); body.copy(b, 8); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc(256 * (1 + 256 * 3));
  for (let y = 0; y < 256; y++) {
    rows[y * 769] = y % 2 ? 1 : 0; // Sub 필터 섞기
    for (let x = 0; x < 256; x++) {
      const h = 100 + x * .5 + 32768, v = [Math.floor(h / 256), Math.floor(h) % 256, Math.round((h % 1) * 256)], o = y * 769 + 1 + x * 3;
      for (let c = 0; c < 3; c++) rows[o + c] = y % 2 ? (v[c] - (x ? [Math.floor((100 + (x - 1) * .5 + 32768) / 256), Math.floor(100 + (x - 1) * .5 + 32768) % 256, Math.round(((x - 1) * .5 % 1) * 256)][c] : 0) + 256) % 256 : v[c];
    }
  }
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const fetcher = async () => ({ ok: true, arrayBuffer: async () => png });
  // z0 타일 하나: 경도 0°는 x=128 픽셀 중앙 → 100 + 127.5×0.5 = 163.75 근처
  const [h] = await elevationAt([[0, 0]], 0, { fetcher });
  assert.ok(Math.abs(h - 163.75) < .3, String(h));
});
