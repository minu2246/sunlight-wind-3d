import { inflateSync } from 'node:zlib';
import { summarizeWind } from './wind.mjs';
// AltimeterCloud API는 AWS WAF 봇 검증 때문에 서버 요청에 HTTP 405(Human Verification)를 반환한다(2026-12-14 확인).
// 대신 키가 필요 없는 OpenStreetMap 서비스(Nominatim, Overpass)를 쓴다.
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// overpass-api.de는 이 개발 환경 IP를 차단했다(/api/status, 2026-12-14). 공개 인스턴스는 불안정하므로 실서비스 전 자체 Overpass 또는 V-World 같은 키 기반 제공처로 바꿔야 한다.
const OVERPASS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const USER_AGENT = 'sunlight-wind-3d/0.1 (https://github.com/minu2246/sunlight-wind-3d)';
const cache = new Map();
const LIMIT = 5_000_000;

async function provider(urls, key, { fetcher = fetch, ttl = 86_400_000, body } = {}) {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expires) return entry.value;
  // 미러를 동시에 요청해 먼저 성공한 JSON을 쓴다(공개 Overpass는 인스턴스별로 502/504가 잦다).
  const attempt = async (url, retry = true) => {
    const response = await fetcher(url, {
      method: body ? 'POST' : 'GET', body,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(body && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
      signal: AbortSignal.timeout(45000)
    });
    if (retry && [502, 503, 504].includes(response.status)) return attempt(url, false);
    if (!response.ok) throw new Error(response.status === 429 ? '데이터 제공처의 요청 한도에 도달했습니다. 잠시 뒤 다시 시도하세요.' : `데이터 제공처 응답 오류 (${response.status})`);
    if (Number(response.headers.get('content-length') || 0) > LIMIT) throw new Error('주변 건물 데이터가 너무 큽니다.');
    const text = await response.text();
    if (text.length > LIMIT) throw new Error('주변 건물 데이터가 너무 큽니다.');
    let value;
    try { value = JSON.parse(text); } catch { throw new Error('데이터 제공처가 JSON이 아닌 응답을 보냈습니다.'); }
    return value;
  };
  const value = await Promise.any([urls].flat().map(url => attempt(url))).catch(error => { throw error.errors?.[0] ?? error; });
  cache.set(key, { value, expires: Date.now() + ttl });
  return value;
}

export async function searchPlaces(query, options = {}) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 120) throw new Error('장소나 주소를 2~120자로 입력하세요.');
  const coordinates = q.match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*[,，]\s*([+-]?\d{1,3}(?:\.\d+)?)$/);
  if (coordinates) {
    const lat = Number(coordinates[1]), lon = Number(coordinates[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('위도·경도 범위를 확인하세요.');
    return { source: 'coordinates', places: [{ name: `좌표 ${lat}, ${lon}`, detail: '직접 입력', lat, lon, type: 'coordinates' }] };
  }
  const kakaoKey = options.kakaoKey ?? process.env.KAKAO_REST_API_KEY;
  const looksLikeParcel = /[가-힣]+(?:동|읍|면|리)\s*\d+(?:-\d+)?/.test(q);
  if (looksLikeParcel && !kakaoKey) throw new Error('지번 주소 검색에는 카카오 REST API 키가 필요합니다. 서버에 KAKAO_REST_API_KEY를 설정하세요.');
  if (kakaoKey) {
    const fetcher = options.fetcher ?? fetch;
    const response = await fetcher(`https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(q)}`, {
      headers: { Authorization: `KakaoAK ${kakaoKey}` }, signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`카카오 주소 검색 오류 (${response.status})`);
    const data = await response.json();
    if (data.documents?.length) {
      const places = data.documents.map(doc => ({
        name: doc.address_name, detail: doc.road_address?.building_name || '주소 검색 결과',
        lat: Number(doc.y), lon: Number(doc.x), type: 'address', pnu: parcelPnu(doc.address)
      })).filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lon));
      if (places.length) return { source: 'kakao-address', places };
    }
    if (looksLikeParcel) throw new Error('일치하는 지번 주소가 없습니다. 시·구를 포함한 주소로 다시 검색하세요.');
  }
  const data = await provider(`${NOMINATIM}?format=jsonv2&limit=5&accept-language=ko&q=${encodeURIComponent(q)}`, `places:${q.toLowerCase()}`, options);
  if (!Array.isArray(data)) throw new Error('장소 데이터를 가져올 수 없습니다.');
  return { source: 'openstreetmap-nominatim', places: data.filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon))).map(p => ({
    name: p.name || p.display_name, detail: p.display_name, lat: Number(p.lat), lon: Number(p.lon), type: p.type
  })) };
}

// 필지고유번호(PNU) 19자리 = 법정동코드 10 + 산 여부(1 일반, 2 산) + 본번 4 + 부번 4
export function parcelPnu(address) {
  if (!/^\d{10}$/.test(address?.b_code || '') || !/^\d+$/.test(address.main_address_no || '')) return null;
  return address.b_code + (address.mountain_yn === 'Y' ? '2' : '1')
    + address.main_address_no.padStart(4, '0') + String(address.sub_address_no || '0').padStart(4, '0');
}

export async function nearbyBuildings(lat, lon, options = {}) {
  if (lat === null || lon === null || lat === '' || lon === '') throw new Error('유효한 위치 좌표가 필요합니다.');
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('유효한 위치 좌표가 필요합니다.');
  return withTerrain(await buildingsAround(latitude, longitude, options), latitude, longitude, options);
}

async function buildingsAround(latitude, longitude, options) {
  const vworldKey = options.vworldKey ?? process.env.VWORLD_API_KEY;
  if (vworldKey) return vworldBuildings(latitude, longitude, vworldKey, options);
  const query = `[out:json][timeout:25];(way["building"](around:300,${latitude},${longitude});relation["building"]["type"="multipolygon"](around:300,${latitude},${longitude}););out tags geom;`;
  const data = await provider(OVERPASS, `buildings:${latitude.toFixed(5)}:${longitude.toFixed(5)}`, { ...options, body: `data=${encodeURIComponent(query)}` });
  if (!Array.isArray(data.elements)) throw new Error('이 위치의 건물 데이터가 제공되지 않습니다.');
  const geojson = overpassToGeojson(data.elements);
  return { geojson, status: data.remark ? 'partial' : 'ok', truncated: Boolean(data.remark), count: geojson.features.length, release: data.osm3s?.timestamp_osm_base, source: 'openstreetmap-overpass' };
}

// V-World 2D 데이터 API. 윤곽·높이는 GIS건물통합정보(LT_C_BLDGINFO, 건축물대장 높이·층수)를 쓰고,
// 도로명주소 건물(LT_C_SPBD)에서 건물번호와 필지 PNU(건물관리번호 앞 19자리)를 겹치는 위치로 붙인다.
async function vworldBuildings(latitude, longitude, key, options) {
  const domain = options.vworldDomain ?? process.env.VWORLD_DOMAIN;
  if (!domain) throw new Error('V-World 키를 등록할 때 입력한 서비스 URL을 서버의 VWORLD_DOMAIN에 설정하세요.');
  const dLat = 250 / 111_320, dLon = dLat / Math.cos(latitude * Math.PI / 180); // 500m 정사각형
  const layer = async data => {
    const params = new URLSearchParams({ service: 'data', version: '2.0', request: 'GetFeature', data, key, domain,
      format: 'json', crs: 'EPSG:4326', size: '1000', geometry: 'true', attribute: 'true',
      geomFilter: `BOX(${longitude - dLon},${latitude - dLat},${longitude + dLon},${latitude + dLat})` });
    const { response } = await provider(`https://api.vworld.kr/req/data?${params}`, `vworld:${data}:${latitude.toFixed(5)}:${longitude.toFixed(5)}`, options);
    if (response?.status === 'ERROR') throw new Error(`V-World 오류 (${response.error?.code}): ${response.error?.text}`);
    const features = response?.result?.featureCollection?.features || [];
    return { features, truncated: Number(response?.record?.total || features.length) > features.length };
  };
  const [address, info] = await Promise.all([layer('LT_C_SPBD'), layer('LT_C_BLDGINFO').catch(() => null)]);
  const spbd = address.features.map(feature => {
    const p = feature.properties || {};
    return { ...feature, properties: { name: p.buld_nm || [p.rd_nm, p.buld_no].filter(Boolean).join(' ') || undefined,
      label: p.buld_nm || p.buld_no || undefined, 'building:levels': p.gro_flo_co, pnu: String(p.bd_mgt_sn || '').slice(0, 19) || null } };
  });
  // ponytail: 첫 페이지(1000동)만 받는다. 더 밀집한 지역에서 부족하면 page 반복 추가.
  if (!info?.features.length) return { geojson: { type: 'FeatureCollection', features: spbd }, status: address.truncated ? 'partial' : 'ok',
    truncated: address.truncated, count: spbd.length, source: 'vworld-lt_c_spbd' };
  // 대장 높이가 없는 건물은 층수 × (이 동네에서 높이·층수가 모두 있는 건물의 층당 높이 중앙값)으로 추정한다.
  const ratios = info.features.map(f => Number(f.properties?.height) / Number(f.properties?.grnd_flr)).filter(r => r > 2 && r < 8).sort((a, b) => a - b);
  const floorHeight = ratios.length >= 5 ? ratios[ratios.length >> 1] : 3.3;
  // 지하에만 있는 시설(지상층 0·높이 0이면서 지하층이 있거나 이름에 '지하': 지하쇼핑센터·지하상가·지하주차장 등)은 지상 건물이 아니므로 뺀다.
  // 빼지 않으면 도로·광장 밑 윤곽이 주변 높이로 추정돼 이웃 건물을 잇는 거대한 덩어리로 보이고, 주소 지점을 덮어 내 건물로 잘못 잡힌다.
  const underground = p => !(Number(p.grnd_flr) > 0) && !(Number(p.height) > 0) && (Number(p.ugrnd_flr) > 0 || /지하/.test(`${p.bld_nm || ''}${p.dong_nm || ''}`)); // 지하층만 있는 이름 없는 시설(지하주차장 등)도
  const features = dedupeOverlaps(info.features.filter(feature => !underground(feature.properties || {}))).map(feature => {
    const p = feature.properties || {};
    const center = ringCenter(feature.geometry);
    const match = spbd.find(s => polygonsOf(s.geometry).some(ringCoords => inside(center, ringCoords)))?.properties || {};
    const named = [p.bld_nm, p.dong_nm].filter(Boolean).join(' ');
    return { ...feature, properties: { name: named || match.name, label: named || match.label,
      height: Number(p.height) > 0 ? Number(p.height) : undefined, 'building:levels': Number(p.grnd_flr) > 0 ? Number(p.grnd_flr) : match['building:levels'],
      floor_height: floorHeight, pnu: match.pnu || null } };
  });
  return { geojson: { type: 'FeatureCollection', features }, status: info.truncated ? 'partial' : 'ok',
    truncated: info.truncated, count: features.length, source: 'vworld-lt_c_bldginfo' };
}

// 지형: 실제 지도 3D와 같은 AWS 공개 Terrarium 고도 타일(Tilezen, 키 불필요, 우리나라는 SRTM 약 30m)을 서버에서 직접 읽는다.
// 주소 지점 지반고를 0으로 두고 건물마다 윤곽 중심의 지반고 차(base)를, 5° 방위마다 200m~6km 지형 단면(horizon)을 붙인다.
// 화면에 보이는 지형과 일조 계산 지형이 같은 자료다. 고도 = R×256 + G + B/256 − 32768 (m), 이웃 4픽셀 쌍선형 보간.
// ponytail: 30m 표면모델이라 골목 단위 경사·옹벽은 뭉개진다. 정밀하게 하려면 국토지리정보원 5m DEM으로 교체.
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const tiles = new Map(); // 타일 캐시(서버 메모리): 'z/x/y' → Promise<Float32Array 256×256>
function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('고도 타일이 PNG가 아닙니다.');
  let pos = 8, width = 0, height = 0, type = 0; const data = [];
  while (pos < buffer.length) {
    const len = buffer.readUInt32BE(pos), kind = buffer.toString('latin1', pos + 4, pos + 8), body = buffer.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); type = body[9]; if (body[8] !== 8 || body[12]) throw new Error('지원하지 않는 PNG 형식입니다.'); }
    if (kind === 'IDAT') data.push(body);
    if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = { 2: 3, 6: 4 }[type]; if (!bpp) throw new Error('지원하지 않는 PNG 색 형식입니다.');
  const raw = inflateSync(Buffer.concat(data)), row = width * bpp, out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)], src = y * (row + 1) + 1, dst = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? out[dst + i - bpp] : 0, b = y ? out[dst - row + i] : 0, c = y && i >= bpp ? out[dst - row + i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[dst + i] = raw[src + i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
    }
  }
  const heights = new Float32Array(width * height);
  for (let i = 0; i < heights.length; i++) heights[i] = out[i * bpp] * 256 + out[i * bpp + 1] + out[i * bpp + 2] / 256 - 32768;
  return heights;
}
function tile(z, x, y, { fetcher = fetch } = {}) {
  const key = `${z}/${x}/${y}`;
  if (!tiles.has(key)) {
    const job = (async () => {
      const response = await fetcher(`${TERRARIUM}/${key}.png`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`고도 타일 응답 ${response.status}`);
      return decodePng(Buffer.from(await response.arrayBuffer()));
    })();
    tiles.set(key, job); job.catch(() => tiles.delete(key));
    if (tiles.size > 400) tiles.delete(tiles.keys().next().value);
  }
  return tiles.get(key);
}
export async function elevationAt(points, zoom, options) {
  const n = 2 ** zoom;
  const pixels = points.map(([lat, lon]) => {
    const r = lat * Math.PI / 180;
    return [(lon + 180) / 360 * n * 256 - .5, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n * 256 - .5];
  });
  const need = new Set();
  for (const [px, py] of pixels) for (const dx of [0, 1]) for (const dy of [0, 1]) need.add(`${Math.floor((Math.floor(px) + dx) / 256)}/${Math.floor((Math.floor(py) + dy) / 256)}`);
  const loaded = new Map(await Promise.all([...need].map(async k => [k, await tile(zoom, ...k.split('/').map(Number), options)])));
  const at = (x, y) => loaded.get(`${Math.floor(x / 256)}/${Math.floor(y / 256)}`)[(y % 256) * 256 + (x % 256)];
  return pixels.map(([px, py]) => {
    const x = Math.floor(px), y = Math.floor(py), fx = px - x, fy = py - y;
    return at(x, y) * (1 - fx) * (1 - fy) + at(x + 1, y) * fx * (1 - fy) + at(x, y + 1) * (1 - fx) * fy + at(x + 1, y + 1) * fx * fy;
  });
}
// 해는 우리나라에서 방위 약 55°~305° 안에서만 뜨고 지므로 북쪽 방위는 계산하지 않는다. 타일을 한 번 받으면 표본 수는 비용이 없어 촘촘하게 잡는다.
export const HORIZON_STEPS = Array.from({ length: 59 }, (_, i) => 200 + i * 100); // 200m~6km, 100m 간격
const AZIMUTH_STEP = 5, SUN_AZIMUTH = az => az >= 50 && az <= 310;
async function withTerrain(result, latitude, longitude, options) {
  try {
    const m = 111_320, cos = Math.cos(latitude * Math.PI / 180);
    const centers = result.geojson.features.map(f => { const [lon, lat] = ringCenter(f.geometry); return [lat || latitude, lon || longitude]; });
    const ray = [];
    for (let az = 0; az < 360; az += AZIMUTH_STEP) if (SUN_AZIMUTH(az)) for (const d of HORIZON_STEPS)
      ray.push([latitude + d * Math.cos(az * Math.PI / 180) / m, longitude + d * Math.sin(az * Math.PI / 180) / (m * cos)]);
    // 주소·건물은 z15(픽셀 약 4m, 자료 약 30m), 6km 단면은 z13(픽셀 약 15m)로 읽어 타일 수를 줄인다.
    const [near, far] = await Promise.all([elevationAt([[latitude, longitude], ...centers], 15, options), elevationAt(ray, 13, options)]);
    if ([...near, ...far].some(v => !Number.isFinite(v))) throw new Error('고도 값이 비어 있습니다.');
    const ground = near[0];
    const features = result.geojson.features.map((f, i) => ({ ...f, properties: { ...f.properties, base: Math.round((near[1 + i] - ground) * 10) / 10 } }));
    let next = 0;
    const horizon = Array.from({ length: 360 / AZIMUTH_STEP }, (_, k) => SUN_AZIMUTH(k * AZIMUTH_STEP) ? HORIZON_STEPS.map(d => ({ d, h: far[next++] - ground })) : []);
    return { ...result, geojson: { ...result.geojson, features }, terrain: { ground: Math.round(ground * 10) / 10, horizon, source: 'aws-terrarium-srtm30' } };
  } catch (error) {
    return { ...result, terrain: null, terrainError: error.message };
  }
}

// 건물통합정보에는 같은 건물이 두 번(동일 윤곽, 옛 이름·새 이름 대장) 들어 있거나, 층수·높이가 비어 있는 기록(부속·지하철 구조물 등)이
// 실제 건물 안에 겹쳐 있다. 그대로 그리면 윤곽이 겹치고 3D 벽이 서로 파고든다. 작은 쪽 면적의 일부가 큰 쪽 안에 드는 비율(격자 표본)로:
//  - 30% 이상 겹치고 작은 쪽이 지상층·높이가 모두 비어 있으면 작은 쪽을 뺀다.
//  - 50% 이상 겹치면 같은 건물의 중복으로 보고 정보가 적은 쪽(높이 > 층수 > 이름 순)을 뺀다. 단 작은 쪽이 3개 층 이상 높으면 포디엄 위 탑동이므로 둘 다 둔다.
// ponytail: 표본 12×12와 첫 고리만 본다. 아주 가늘거나 구멍 있는 윤곽은 비율이 조금 틀릴 수 있다.
export function dedupeOverlaps(features) {
  const items = features.map(feature => {
    const ring = polygonsOf(feature.geometry)[0] || [], p = feature.properties || {};
    const xs = ring.map(q => q[0]), ys = ring.map(q => q[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const samples = [];
    for (let i = 0; i < 12; i++) for (let k = 0; k < 12; k++) {
      const q = [box[0] + (box[2] - box[0]) * (i + .5) / 12, box[1] + (box[3] - box[1]) * (k + .5) / 12];
      if (inside(q, ring)) samples.push(q);
    }
    const floors = Number(p.grnd_flr) > 0 ? Number(p.grnd_flr) : 0, height = Number(p.height) > 0 ? Number(p.height) : 0;
    const area = Math.abs(ring.reduce((sum, q, i) => { const r = ring[(i + 1) % ring.length]; return sum + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
    return { feature, ring, box, samples, area, floors, empty: !floors && !height, score: (height ? 4 : 0) + (floors ? 2 : 0) + (p.bld_nm ? 1 : 0), drop: false };
  });
  for (const a of items) for (const b of items) {
    if (a === b || a.drop || b.drop || a.area > b.area || (a.area === b.area && items.indexOf(a) < items.indexOf(b))) continue; // a = 면적이 작은 쪽
    if (a.box[2] < b.box[0] || b.box[2] < a.box[0] || a.box[3] < b.box[1] || b.box[3] < a.box[1] || !a.samples.length) continue;
    const share = a.samples.filter(q => inside(q, b.ring)).length / a.samples.length;
    if (share >= .3 && a.empty) a.drop = true;
    else if (share >= .5 && !(a.floors >= b.floors + 3)) (a.score > b.score ? b : a).drop = true;
  }
  return items.filter(item => !item.drop).map(item => item.feature);
}
function ringCenter(geometry) {
  const outer = geometry?.type === 'Polygon' ? geometry.coordinates[0] : geometry?.coordinates?.[0]?.[0] || [];
  return outer.reduce((a, v) => [a[0] + v[0] / outer.length, a[1] + v[1] / outer.length], [0, 0]);
}
const polygonsOf = geometry => geometry?.type === 'Polygon' ? [geometry.coordinates[0]] : (geometry?.coordinates || []).map(polygon => polygon[0]);
function inside([x, y], polygon) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const ring = geometry => (geometry || []).map(point => [point.lon, point.lat]);
const closed = points => points.length >= 4 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1];

// ponytail: 관계(multipolygon)는 닫힌 outer 멤버만 쓴다. 여러 way로 나뉜 외곽선 이어 붙이기는 필요해지면 추가.
export function overpassToGeojson(elements) {
  const features = [];
  for (const element of elements) {
    const polygons = element.type === 'way' ? [[ring(element.geometry)]]
      : (element.members || []).filter(member => member.role === 'outer').map(member => [ring(member.geometry)]);
    const valid = polygons.filter(([outer]) => closed(outer));
    if (!valid.length) continue;
    features.push({ type: 'Feature', id: `${element.type}/${element.id}`, properties: element.tags || {},
      geometry: valid.length === 1 ? { type: 'Polygon', coordinates: valid[0] } : { type: 'MultiPolygon', coordinates: valid } });
  }
  return { type: 'FeatureCollection', features };
}

// 바람: Open-Meteo 과거 기상자료(ERA5 재분석, 키 불필요)의 최근 5개 완결 연도 시간별 10m 바람을 계절·16방위로 요약한다.
// 격자가 수 km라 좌표를 0.05°로 묶어 캐시를 나눠 쓴다(30일).
export async function windClimate(lat, lon, options = {}) {
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('유효한 위치 좌표가 필요합니다.');
  const la = (Math.round(latitude * 20) / 20).toFixed(2), lo = (Math.round(longitude * 20) / 20).toFixed(2);
  const last = (options.now ?? new Date()).getFullYear() - 1, first = last - 4;
  // 5년을 한 번에 받으면 1~2분 넘게 걸려(2026-12-15 측정) 연도별로 동시에 받아 합친다(연도당 약 2초).
  const years = Array.from({ length: 5 }, (_, i) => first + i);
  const parts = await Promise.all(years.map(async year => {
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${la}&longitude=${lo}&start_date=${year}-01-01&end_date=${year}-12-31&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=Asia%2FSeoul`;
    const data = await provider(url, `wind:${la}:${lo}:${year}`, { ...options, ttl: 30 * 86_400_000 });
    if (!Array.isArray(data.hourly?.time)) throw new Error(data.reason || '바람 자료 형식이 올바르지 않습니다.');
    return data.hourly;
  }));
  const hourly = Object.fromEntries(['time', 'wind_speed_10m', 'wind_direction_10m'].map(key => [key, parts.flatMap(p => p[key])]));
  return { source: 'open-meteo-era5', years: `${first}–${last}`, latitude: Number(la), longitude: Number(lo), seasons: summarizeWind(hourly) };
}
