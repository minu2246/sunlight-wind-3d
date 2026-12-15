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

test('건물통합정보의 겹치는 중복 윤곽을 정리한다', async () => {
  const { dedupeOverlaps } = await import('../src/place-data.mjs');
  const sq = (x, y, w, p) => ({ type: 'Feature', properties: p, geometry: { type: 'MultiPolygon', coordinates: [[[[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]]]] } });
  const kept = dedupeOverlaps([
    sq(0, 0, 10, { bld_nm: '연호빌딩', grnd_flr: '13', height: '49.35' }),
    sq(0, 0, 10, { bld_nm: '연호빌딩', grnd_flr: '13', height: '49.35' }), // 똑같은 중복
    sq(20, 0, 10, { bld_nm: '광화문G스퀘어', grnd_flr: '16', height: '56.8' }),
    sq(20.5, .5, 9, { bld_nm: '뉴국제호텔', grnd_flr: '16', height: '0' }), // 옛 이름 대장(높이 없음)
    sq(40, 0, 10, { bld_nm: '청사', grnd_flr: '13', height: '0' }),
    sq(41, 1, 5, { bld_nm: '', grnd_flr: '0', height: '0' }), // 빈 기록
    sq(60, 0, 20, { bld_nm: '포디엄', grnd_flr: '4', height: '18' }),
    sq(65, 5, 6, { bld_nm: '탑동', grnd_flr: '30', height: '120' }), // 포디엄 위 탑: 유지
    sq(100, 0, 5, { bld_nm: '', grnd_flr: '0', height: '0' }) // 겹치지 않는 빈 기록: 유지
  ]).map(f => f.properties.bld_nm || '-');
  assert.deepEqual(kept, ['연호빌딩', '광화문G스퀘어', '청사', '포디엄', '탑동', '-']);
});

test('기상청 ASOS 실측 바람: 가까운 관측소를 고르고 쪽 나눔을 이어 받으며, 실패하면 ERA5로 대신한다', async () => {
  const { windClimate, nearestAsos } = await import('../src/place-data.mjs');
  assert.equal(nearestAsos(36.30, 127.33).name, '대전'); // 대전 서구 관저동
  const seen = [];
  const kma = async url => {
    const u = new URL(url); seen.push(u.searchParams.get('pageNo') + '@' + u.searchParams.get('startDt'));
    const year = u.searchParams.get('startDt').slice(0, 4), page = Number(u.searchParams.get('pageNo'));
    const items = Array.from({ length: page < 2 ? 999 : 800 }, (_, i) => ({ tm: `${year}-01-01 ${String(i % 24).padStart(2, '0')}:00`, ws: '3.1', wd: '320' }));
    return new Response(JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' }, body: { totalCount: 1799, items: { item: items } } } }));
  };
  const asos = await windClimate(36.30, 127.33, { kmaKey: 'a+b/c==', fetcher: kma, now: new Date('2026-06-01') });
  assert.equal(asos.source, 'kma-asos');
  assert.equal(asos.station.id, 133);
  assert.equal(asos.years, '2021–2025');
  assert.equal(asos.hours, 5 * 1799);
  assert.equal(seen.length, 10); // 연 2쪽 × 5년
  const winter = asos.seasons.find(s => s.id === 'winter');
  assert.ok(winter.sectors[14].freq > .99); // 320° → 북서
  // 인증 오류(XML 응답)면 ERA5로 대신하고 이유를 남긴다
  const bad = async url => url.includes('data.go.kr') ? new Response('<OpenAPI_ServiceResponse>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</OpenAPI_ServiceResponse>')
    : new Response(JSON.stringify({ hourly: { time: ['2025-01-01T00:00'], wind_speed_10m: [2], wind_direction_10m: [180] } }));
  const era = await windClimate(35.0, 127.0, { kmaKey: 'k', fetcher: bad, now: new Date('2026-06-01') });
  assert.equal(era.source, 'open-meteo-era5');
  assert.match(era.fallback, /인증 오류/);
  assert.ok(!JSON.stringify(era).includes('serviceKey'));
});

test('고도 자료의 건물 봉우리 지우기: 좁은 봉우리는 없애고 넓은 산은 남긴다', async () => {
  const { despike, groundRing } = await import('../src/place-data.mjs');
  assert.deepEqual(despike([30, 30, 85, 30, 30]), [30, 30, 30, 30, 30]); // 폭 100m 건물
  assert.deepEqual(despike([30, 90, 90, 90, 90, 30]), [30, 30, 90, 90, 30, 30]); // 폭 400m 산 가운데는 남음
  const ring = groundRing([37.5, 127]);
  assert.equal(ring.length, 17);
  const far = Math.max(...ring.map(([la, lo]) => Math.hypot((la - 37.5) * 111320, (lo - 127) * 111320 * Math.cos(37.5 * Math.PI / 180))));
  assert.ok(far > 119 && far < 121);
});

test('맨땅 고도 열림 연산: 좁은 봉우리는 지우고 넓은 언덕은 남긴다', async () => {
  const { openHeights } = await import('../src/place-data.mjs');
  const size = 40, grid = new Float32Array(size * size).fill(30);
  for (let y = 5; y < 8; y++) for (let x = 5; x < 8; x++) grid[y * size + x] = 90; // 3칸 건물
  for (let y = 15; y < 35; y++) for (let x = 15; x < 35; x++) grid[y * size + x] = 80; // 20칸 언덕
  const out = openHeights(grid, size, 3);
  assert.equal(out[6 * size + 6], 30);
  assert.equal(out[25 * size + 25], 80);
  assert.equal(out[2 * size + 30], 30);
});
