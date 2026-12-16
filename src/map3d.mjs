import { direction, windowPosition, windowBearing } from './geometry.mjs';
import { toLocal } from './geodata.mjs';

const R = 6378137;
const toRadians = degrees => degrees * Math.PI / 180;

export function toLongitudeLatitude(point, site) {
  return [site.longitude + point.x / (R * Math.cos(toRadians(site.latitude))) * 180 / Math.PI,
    site.latitude + point.y / R * 180 / Math.PI];
}

// 건물마다 고정된 외벽색(아이보리·베이지·회색 도장, 적벽돌, 석재). id로 정해 새로고침해도 같다.
const FACADES = ['#e8e2d4', '#d9d0bf', '#c8ccce', '#e3dfd8', '#b5876d', '#a8735b', '#c6b9a2', '#d2c7b5', '#bfc4c0'];
export function facadeColor(id) {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FACADES[hash % FACADES.length];
}

// 윤곽을 중심에서 바깥으로 d(m)만큼 키운다(근사: 꼭짓점을 중심 방향으로 민다).
export function growFootprint(footprint, d) {
  const c = footprint.reduce((p, v) => ({ x: p.x + v.x / footprint.length, y: p.y + v.y / footprint.length }), { x: 0, y: 0 });
  return footprint.map(v => { const dx = v.x - c.x, dy = v.y - c.y, r = Math.hypot(dx, dy) || 1; return { x: v.x + dx / r * d, y: v.y + dy / r * d }; });
}

export function mapBuildingData(buildings, site, homeId, editId = null) {
  return { type: 'FeatureCollection', features: buildings.map(building => ({
    type: 'Feature', id: building.id,
    properties: {
      id: building.id, name: building.name, selected: building.id === homeId, editing: building.id === editId,
      heightUnknown: building.height === null,
      displayHeight: building.height ?? 14,
      facade: facadeColor(building.id),
      // 외벽 무늬(층별 창문): 내 건물 = 주황, 높이 미상 = 회색, 그 외 외벽색별. 낮은 건물(12m 미만)은 창이 드문 주택 무늬.
      pattern: building.id === editId ? 'facade-edit' : building.id === homeId ? 'facade-home' : building.height === null ? 'facade-unknown'
        : `facade-${FACADES.indexOf(facadeColor(building.id))}${(building.height ?? 14) < 12 ? '-low' : ''}`
    },
    geometry: { type: 'Polygon', coordinates: [[...building.footprint, building.footprint[0]].map(point => toLongitudeLatitude(point, site))] }
  })) };
}

// 외벽 무늬: 32×32(지도 픽셀, 줌 16에서 약 1m/픽셀)에 층 높이 약 3m마다 창 줄과 층 사이 띠. pixelRatio 2로 그린다.
// night = true면 외벽을 어둡게 하고 창 일부(약 40%)에 불을 켠다.
export function facadePattern(color, low = false, night = false) {
  const scale = 2, size = 32 * scale, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (night) color = '#' + [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * .32).toString(16).padStart(2, '0')).join('');
  ctx.fillStyle = color; ctx.fillRect(0, 0, size, size);
  let lit = 0;
  const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))).toString(16).padStart(2, '0')).join('');
  for (let floor = 0; floor < 32; floor += 3.2) {
    const y = Math.round(floor * scale);
    ctx.fillStyle = shade(color, .9); ctx.fillRect(0, y, size, scale * .5); // 층 사이 띠
    for (let x = low ? 3 : 1; x < 32; x += low ? 10 : 4) {
      const glass = ctx.createLinearGradient(0, y + scale, 0, y + scale * 2.6);
      glass.addColorStop(0, '#5d7487'); glass.addColorStop(1, '#2e3d4b');
      ctx.fillStyle = night ? ((lit = (lit * 7 + 3) % 10) < 4 ? '#f6cf72' : '#121a24') : glass; ctx.fillRect(x * scale, y + scale, (low ? 3 : 2.4) * scale, scale * 1.7);
    }
  }
  return { image: ctx.getImageData(0, 0, size, size), pixelRatio: scale };
}

export function windowLine(room, wall, site) {
  const start = windowPosition(room, wall);
  const outward = direction(windowBearing(room, wall));
  return { type: 'Feature', geometry: { type: 'LineString', coordinates: [
    toLongitudeLatitude(start, site), toLongitudeLatitude({ x: start.x + outward.x * 30, y: start.y + outward.y * 30 }, site)
  ] }, properties: {} };
}

// 바람길: 주풍이 불어오는 쪽에서 동네를 가로지르는 ±350m 폭의 평행한 줄(35m 간격), 완만하게 굽이친다. top은 wind.mjs prevailing()의 {k, freq, speed}.
// windLane(top, lane, s) = 바람길 lane의 s(m, −400~400, 바람이 가는 방향) 지점의 지역 좌표(m, 주소 지점 원점).
export const WIND_LANES = Array.from({ length: 21 }, (_, i) => ({ offset: -350 + i * 35, amp: 6 + (i * 7) % 9, wave: 140 + (i * 37) % 90, phase: (i * 2.3) % 6.28 }));
export function windLane(top, lane, s) {
  const from = direction(top.k * 22.5), u = { x: -from.x, y: -from.y }, n = { x: u.y, y: -u.x };
  const side = lane.offset + lane.amp * Math.sin(s / lane.wave + lane.phase);
  return { x: u.x * s + n.x * side, y: u.y * s + n.y * side };
}

// 건물 그림자: 해 반대쪽으로 높이/tan(태양고도)만큼 민 윤곽과 원래 윤곽을 감싼 볼록 껍질(평지 가정, 최대 800m).
// ponytail: ㄱ·ㄷ자처럼 오목한 건물은 오목한 안쪽까지 그림자로 칠해지고, 경사지에서는 그림자 길이가 평지 기준이다. 정확히 하려면 변마다 사각형을 합친다.
export function shadowData(buildings, site, sun) {
  if (!sun || sun.altitude <= .5) return { type: 'FeatureCollection', features: [] };
  const a = sun.azimuth * Math.PI / 180, length = Math.min(800, 1 / Math.tan(sun.altitude * Math.PI / 180));
  const away = { x: -Math.sin(a) * length, y: -Math.cos(a) * length };
  return { type: 'FeatureCollection', features: buildings.map(building => {
    const h = building.height ?? 14, shifted = building.footprint.map(p => ({ x: p.x + away.x * h, y: p.y + away.y * h }));
    const ring = hull([...building.footprint, ...shifted]);
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]].map(p => toLongitudeLatitude(p, site))] } };
  }) };
}
function hull(points) {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y), cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = list => { const out = []; for (const q of list) { while (out.length > 1 && cross(out.at(-2), out.at(-1), q) <= 0) out.pop(); out.push(q); } out.pop(); return out; };
  return [...half(p), ...half([...p].reverse())];
}

// 길 폭(m, 화면용 어림): OpenMapTiles transportation class별.
export const ROAD_WIDTH = { motorway: 22, trunk: 18, primary: 16, secondary: 12, tertiary: 10, minor: 7, service: 4.5, track: 3, path: 2 };

// 지도 타일의 길(transportation) 선을 지역 좌표(m, 주소 지점 원점)로. 주소에서 radius m 밖 점만 있는 선은 버린다.
export function roadLines(features, site, radius = 700) {
  const out = [];
  for (const f of features) {
    const cls = f.properties?.class, width = ROAD_WIDTH[cls]; if (!width) continue; // 철도·물길 등 제외
    const g = f.geometry, lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const line of lines) { const points = line.map(c => toLocal(c, site)); if (points.some(p => Math.hypot(p.x, p.y) < radius)) out.push({ cls, width, points }); }
  }
  return out;
}

export async function createRealMap({ container, onSelect, onStatus, onRoads }) {
  const maplibregl = await import('https://unpkg.com/maplibre-gl@6.22.0/dist/maplibre-gl.mjs');
  // maplibre-gl 6에는 supported()가 없어 WebGL 컨텍스트를 직접 확인한다.
  const canvas = document.createElement('canvas');
  if (!(canvas.getContext('webgl2') || canvas.getContext('webgl'))) throw new Error('이 브라우저에서는 3D 지도용 WebGL을 사용할 수 없습니다.');
  const map = new maplibregl.Map({
    container, style: 'https://tiles.openfreemap.org/styles/bright',
    center: [126.978, 37.5665], zoom: 16, pitch: 60, bearing: -35,
    canvasContextAttributes: { antialias: true }, attributionControl: true
  });
  map.addControl(new maplibregl.NavigationControl(), 'top-right');
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('지도 서버 응답 시간이 초과되었습니다.')), 20000);
    map.once('load', () => { clearTimeout(timeout); resolve(); });
    map.once('error', event => {
      if (!map.isStyleLoaded()) { clearTimeout(timeout); reject(event.error || new Error('지도 스타일을 불러오지 못했습니다.')); }
    });
  });
  const label = map.getStyle().layers.find(layer => layer.type === 'symbol' && layer.layout?.['text-field'])?.id;
  // 지형: AWS 공개 Terrarium 고도 타일(키 불필요)을 서버가 걸러(건물 봉우리 제거, place-data.bareTerrainTile) 준다. 평지 도로가 고층 밀집지에서 언덕처럼 솟지 않게. 건물·화살표·창문 선은 지형 위에 얹힌다. 지면 음영(hillshade)으로 높낮이를 보이게 한다.
  const dem = { type: 'raster-dem', tiles: [`${location.origin}/api/terrain/{z}/{x}/{y}.png`], encoding: 'terrarium', tileSize: 256, maxzoom: 13,
    attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain: Tilezen/AWS</a>' };
  map.addSource('terrain-dem', dem);
  map.addSource('hillshade-dem', dem);
  map.addLayer({ id: 'terrain-hillshade', source: 'hillshade-dem', type: 'hillshade', paint: { 'hillshade-exaggeration': .35, 'hillshade-shadow-color': '#5a5040' } }, label);
  map.setTerrain({ source: 'terrain-dem', exaggeration: 1 });
  map.addSource('osm-3d', { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
  map.addLayer({ id: 'osm-buildings-3d', source: 'osm-3d', 'source-layer': 'building', type: 'fill-extrusion', minzoom: 14,
    filter: ['!=', ['get', 'hide_3d'], true], paint: {
      'fill-extrusion-color': '#8da7a7',
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': .86
    } }, label);
  // 외벽 무늬는 낮·밤 두 벌을 만들어 두고 밤이 되면 같은 이름의 이미지를 밤 무늬로 바꾼다.
  const patterns = [...FACADES.flatMap((color, i) => [[`facade-${i}`, color, false], [`facade-${i}-low`, color, true]]), ['facade-home', '#e4783d', false], ['facade-edit', '#3a86d6', false], ['facade-unknown', '#b8b6a7', false]];
  const setPatterns = night => { for (const [name, color, low] of patterns) { const p = facadePattern(color, low, night); map.hasImage(name) ? map.updateImage(name, p.image) : map.addImage(name, p.image, { pixelRatio: p.pixelRatio }); } };
  setPatterns(false);
  let isNight = false, lastGusts = null;
  // 문자열 id("way/1:0:0" 등)는 GeoJSON feature id로 쓰이지 않으므로 속성 id를 승격한다.
  map.addSource('analysis-buildings', { type: 'geojson', promoteId: 'id', maxzoom: 16, /* 외벽 무늬 1픽셀 ≈ 1m가 되는 줌 */ data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'analysis-buildings-3d', source: 'analysis-buildings', type: 'fill-extrusion', minzoom: 13,
    paint: {
      'fill-extrusion-pattern': ['get', 'pattern'],
      'fill-extrusion-height': ['get', 'displayHeight'], 'fill-extrusion-opacity': 1
    } }, label);
  // 옥상: 무늬가 지붕까지 덮지 않도록 꼭대기에 0.6m 난간 판을 얹는다.
  map.addLayer({ id: 'analysis-roofs-3d', source: 'analysis-buildings', type: 'fill-extrusion', minzoom: 13, paint: {
    'fill-extrusion-color': ['case', ['get', 'editing'], '#4a8fe0', ['get', 'selected'], '#d9774a', '#c9c7c0'],
    'fill-extrusion-base': ['get', 'displayHeight'], 'fill-extrusion-height': ['+', ['get', 'displayHeight'], .6], 'fill-extrusion-opacity': 1
  } }, label);
  // 결과에서 고른 "햇빛을 가리는 건물": 건물보다 0.5m 넓은 붉은 반투명 기둥과 붉은 테두리(같은 면이 겹쳐 깜빡이지 않게 살짝 키운다)
  map.addSource('blocker', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'blocker-fill', source: 'blocker', type: 'fill-extrusion', paint: { 'fill-extrusion-color': '#e03a22', 'fill-extrusion-base': 0, 'fill-extrusion-height': ['+', ['get', 'displayHeight'], .8], 'fill-extrusion-opacity': .5 } }, label);
  map.addLayer({ id: 'blocker-line', source: 'blocker', type: 'line', paint: { 'line-color': '#e03a22', 'line-width': 4 } }, label);
  map.addSource('window-direction', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // 땅 위 방향선(흰 테두리 + 주황). 건물 사이로는 가려질 수 있어, 아래 화살표 표식을 건물 위에 항상 띄운다.
  map.addLayer({ id: 'window-direction-casing', source: 'window-direction', type: 'line', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 9, 'line-opacity': .9 } });
  map.addLayer({ id: 'window-direction-line', source: 'window-direction', type: 'line', layout: { 'line-cap': 'round' }, paint: {
    'line-color': '#e76131', 'line-width': 5, 'line-opacity': .95
  } });
  // 창문 방향 화살표 표식: 지도 면에 눕혀(pitch·rotation 'map') 창 바로 바깥에 둔다. DOM 표식이라 건물에 가려지지 않는다.
  const arrowEl = document.createElement('div');
  arrowEl.className = 'window-arrow';
  arrowEl.innerHTML = '<svg viewBox="0 0 40 64" width="60" height="96" aria-hidden="true"><path d="M20 2 L37 26 L26 26 L26 62 L14 62 L14 26 L3 26 Z" fill="#e76131" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>';
  arrowEl.title = '창문이 향하는 방향';
  const windowArrow = new maplibregl.Marker({ element: arrowEl, rotationAlignment: 'map', pitchAlignment: 'map', anchor: 'bottom' });
  // 바람: 옅은 바람길 위로 꼬리가 사라지는 줄기가 흐른다(땅 위, 건물 사이로 보였다 가려졌다 한다).
  map.addSource('wind-lanes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'wind-lanes-line', source: 'wind-lanes', type: 'line', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#2f7fa8', 'line-width': 1.2, 'line-opacity': .18 } }, 'analysis-buildings-3d');
  // 빌딩풍 주의 구역: 붉은 원(모서리)·주황 원(틈새)을 땅에 깐다.
  map.addSource('wind-gusts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'wind-gusts-fill', source: 'wind-gusts', type: 'fill', paint: { 'fill-color': ['match', ['get', 'type'], 'corner', '#d6452b', '#e8902f'], 'fill-opacity': .45 } }, 'analysis-buildings-3d');
  map.addLayer({ id: 'wind-gusts-line', source: 'wind-gusts', type: 'line', paint: { 'line-color': ['match', ['get', 'type'], 'corner', '#b8321c', '#c9731b'], 'line-width': 2.5, 'line-dasharray': [2, 1.5] } }, 'analysis-buildings-3d');
  let gnudge = 0; // 지형 위 레이어는 캐시돼 데이터를 바꿔도 안 보일 수 있어, 불러온 뒤 투명도를 미세하게 바꿔 다시 그리게 한다(그림자와 같은 이유)
  map.on('sourcedata', event => { if (event.sourceId === 'wind-gusts' && event.isSourceLoaded) map.setPaintProperty('wind-gusts-fill', 'fill-opacity', (gnudge ^= 1) ? .451 : .45); });
  map.addSource('wind-flow', { type: 'geojson', lineMetrics: true, data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'wind-flow-line', source: 'wind-flow', type: 'line', layout: { 'line-cap': 'round' }, paint: {
    'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 17, 4.5],
    'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, 'rgba(36,110,160,0)', .6, 'rgba(36,110,160,.55)', 1, 'rgba(20,95,150,.95)']
  } }, 'analysis-buildings-3d');
  // 클릭한 화면 광선: 카메라 위치(지역 좌표·해발 m)와 광선이 땅에 닿은 점. 카메라는 MapLibre 기본 시야각(36.87°)으로
  // 화면 중심점에서 pitch·bearing 반대쪽으로 cameraToCenterDistance만큼 떨어져 있다(이 판에는 카메라 위치 API가 없다).
  const clickRay = lngLat => {
    if (!raySite) return null;
    const c = map.getCenter(), pitch = toRadians(map.getPitch()), bearing = toRadians(map.getBearing());
    const ppm = 512 * 2 ** map.getZoom() / (2 * Math.PI * R * Math.cos(toRadians(c.lat)));
    const dist = map.getCanvas().clientHeight / 2 / Math.tan(toRadians(36.8699) / 2) / ppm, center = toLocal([c.lng, c.lat], raySite);
    return { camera: { x: center.x - Math.sin(bearing) * Math.sin(pitch) * dist, y: center.y - Math.cos(bearing) * Math.sin(pitch) * dist, z: map.getCenterElevation() + Math.cos(pitch) * dist },
      ground: { ...toLocal([lngLat.lng, lngLat.lat], raySite), z: map.queryTerrainElevation(lngLat) ?? 0 } };
  };
  let raySite = null;
  for (const layer of ['analysis-buildings-3d', 'analysis-roofs-3d']) {
    map.on('click', layer, event => {
      const id = event.features?.[0]?.id;
      if (id !== undefined) onSelect(String(id), [event.lngLat.lng, event.lngLat.lat], clickRay(event.lngLat));
    });
    map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
  }
  onStatus('건물 클릭 = 내 집 선택 · 한 번 더 클릭 = 그 외벽에 창문');
  // 길: 지도가 이미 받은 벡터 타일에서 꺼낸다(새 요청 없음). 타일이 더 들어오거나 지도를 옮기면 잠시 뒤 다시 모은다.
  // 바람 줄기 때문에 지도가 계속 다시 그려져 'idle'이 오지 않으므로 sourcedata·moveend에 늦춰서 건다. 내용이 같으면 알리지 않는다.
  let roadTimer = 0, roadKey = '';
  const collectRoads = () => { clearTimeout(roadTimer); roadTimer = setTimeout(() => {
    if (!raySite || !onRoads) return;
    const roads = roadLines(map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }), raySite);
    const key = `${raySite.latitude},${raySite.longitude}:${roads.length}:${Math.round(roads.reduce((s, r) => s + r.points[0].x + r.points[0].y, 0))}`;
    if (key !== roadKey) { roadKey = key; onRoads(roads); }
  }, 600); };
  map.on('sourcedata', event => { if (event.sourceId === 'openmaptiles' && event.isSourceLoaded) collectRoads(); });
  map.on('moveend', collectRoads);
  const REDUCE_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let wind = null, windSite = null, windFrame = 0, lastWind = '', lastShadow = '';
  const lanePoints = (lane, a, b, steps) => Array.from({ length: steps + 1 }, (_, j) => toLongitudeLatitude(windLane(wind, lane, a + (b - a) * j / steps), windSite));
  const windTick = now => {
    windFrame = 0;
    if (!wind || document.hidden) return;
    const v = Math.max(25, wind.speed * 15), t = now / 1000; // 화면용 시간 압축: 실제 풍속 × 15
    const features = [];
    for (const [i, lane] of WIND_LANES.entries()) for (let c = 0; c < 2; c++) {
      const head = (t * v * (.85 + (i % 4) * .08) + lane.phase * 130 + c * 400) % 800 - 400;
      if (head > -340) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: lanePoints(lane, head - 60, head, 8) } });
    }
    map.getSource('wind-flow').setData({ type: 'FeatureCollection', features });
    windFrame = requestAnimationFrame(windTick);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && wind && !windFrame && !REDUCE_MOTION) windFrame = requestAnimationFrame(windTick); });
  // 그림자는 한 장의 이미지로 칠한다: 한 경로에 모아 nonzero로 채우면 겹친 그림자가 합쳐져 겹친 곳만 진해지지 않는다. 지형 위에 덮인다.
  const shadowCanvas = document.createElement('canvas');
  const drawShadows = data => {
    const rings = data.features.map(feature => feature.geometry.coordinates[0]);
    if (!rings.length) { if (map.getLayer('building-shadows')) map.setLayoutProperty('building-shadows', 'visibility', 'none'); return; }
    let w = Infinity, so = Infinity, ea = -Infinity, no = -Infinity;
    for (const ring of rings) for (const [x, y] of ring) { w = Math.min(w, x); ea = Math.max(ea, x); so = Math.min(so, y); no = Math.max(no, y); }
    const kx = Math.cos(so * Math.PI / 180), scale = 2048 / Math.max((ea - w) * kx, no - so);
    shadowCanvas.width = Math.max(1, Math.ceil((ea - w) * kx * scale)); shadowCanvas.height = Math.max(1, Math.ceil((no - so) * scale));
    const ctx = shadowCanvas.getContext('2d'); ctx.clearRect(0, 0, shadowCanvas.width, shadowCanvas.height); ctx.beginPath();
    for (const ring of rings) ring.forEach(([x, y], j) => ctx[j ? 'lineTo' : 'moveTo']((x - w) / (ea - w) * shadowCanvas.width, (no - y) / (no - so) * shadowCanvas.height));
    ctx.fillStyle = '#1b2230'; ctx.fill('nonzero');
    const image = { url: shadowCanvas.toDataURL(), coordinates: [[w, no], [ea, no], [ea, so], [w, so]] };
    if (!map.getSource('building-shadows')) {
      map.addSource('building-shadows', { type: 'image', ...image });
      map.addLayer({ id: 'building-shadows', source: 'building-shadows', type: 'raster', paint: { 'raster-opacity': .36, 'raster-fade-duration': 0 } }, 'wind-lanes-line');
      // ponytail: 지형을 켜면 지면 그림이 캐시돼 이미지를 바꿔도 다시 그려지지 않는다. 불러온 뒤 투명도를 미세하게 바꿔 다시 그리게 한다(공개 API로 할 수 있는 방법).
      let nudge = 0;
      map.on('sourcedata', event => { if (event.sourceId === 'building-shadows' && event.isSourceLoaded) map.setPaintProperty('building-shadows', 'raster-opacity', (nudge ^= 1) ? .361 : .36); });
    } else { map.getSource('building-shadows').updateImage(image); map.setLayoutProperty('building-shadows', 'visibility', 'visible'); }
  };
  let lastSite = '', lastBlocker = '';
  let lastBuildings = null;
  let lastHome = null, lastEdit = null;
  return {
    sync({ buildings, site, homeId, editId = null, room, wall, wind: top, sun, gusts, blockerId }) {
      if (gusts !== lastGusts) {
        lastGusts = gusts;
        map.getSource('wind-gusts').setData({ type: 'FeatureCollection', features: (buildings && gusts || []).map(g => ({ type: 'Feature', properties: { type: g.type },
          geometry: { type: 'Polygon', coordinates: [Array.from({ length: 33 }, (_, i) => toLongitudeLatitude({ x: g.x + g.r * Math.cos(i / 16 * Math.PI), y: g.y + g.r * Math.sin(i / 16 * Math.PI) }, site))] } })) });
      }
      raySite = site;
      const location = `${site.latitude},${site.longitude}`;
      if (location !== lastSite) {
        map.flyTo({ center: [site.longitude, site.latitude], zoom: 16.5, pitch: 60, bearing: map.getBearing(), duration: lastSite ? 900 : 0 });
        lastSite = location;
      }
      if (buildings !== lastBuildings || homeId !== lastHome || editId !== lastEdit) {
        map.getSource('analysis-buildings').setData(mapBuildingData(buildings || [], site, homeId, editId));
        map.setLayoutProperty('osm-buildings-3d', 'visibility', buildings ? 'none' : 'visible');
        lastBuildings = buildings; lastHome = homeId; lastEdit = editId;
      }
      const blockerKey = (blockerId ?? "") + ":" + (lastBuildings === buildings ? 1 : 0);
      if (blockerKey !== lastBlocker) {
        lastBlocker = blockerKey;
        const b = blockerId && buildings?.find(x => x.id === blockerId);
        map.getSource('blocker').setData(b ? mapBuildingData([{ ...b, footprint: growFootprint(b.footprint, .5) }], site, null) : { type: 'FeatureCollection', features: [] });
      }
      const windKey = buildings && top ? `${location}:${top.k}:${top.speed}` : '';
      if (windKey !== lastWind) {
        lastWind = windKey; wind = windKey ? top : null; windSite = { ...site };
        map.getSource('wind-lanes').setData({ type: 'FeatureCollection', features: wind ? WIND_LANES.map(lane => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: lanePoints(lane, -400, 400, 40) } })) : [] });
        map.getSource('wind-flow').setData({ type: 'FeatureCollection', features: [] });
        if (wind && REDUCE_MOTION) map.setPaintProperty('wind-lanes-line', 'line-opacity', .6);
        if (wind && !windFrame && !REDUCE_MOTION) windFrame = requestAnimationFrame(windTick);
      }
      // 해: 그림자와 건물 면 조명을 같은 태양 방위·고도로 맞춘다. 해가 지면 그림자 없이 어둡게.
      const shadowKey = buildings && sun ? `${location}:${sun.azimuth.toFixed(1)}:${sun.altitude.toFixed(1)}:${buildings.length}:${homeId}` : '';
      if (shadowKey !== lastShadow) {
        lastShadow = shadowKey;
        drawShadows(shadowKey ? shadowData(buildings, site, sun) : { features: [] });
        if (sun) map.setLight({ anchor: 'map', position: [1.5, sun.azimuth, Math.min(89, Math.max(0, 90 - sun.altitude))], intensity: sun.altitude > 0 ? .5 : .15, color: sun.altitude > 0 && sun.altitude < 12 ? '#ffd7a8' : '#ffffff' });
        // 밤: 지도 전체를 어둡고 푸르게(태양고도 +6°~−6° 사이 점진), 고도 −3° 아래면 불 켠 창 무늬
        const d = sun ? Math.max(0, Math.min(1, (sun.altitude + 6) / 12)) : 1;
        map.getCanvas().style.filter = d >= 1 ? '' : `brightness(${(.38 + .62 * d).toFixed(2)}) saturate(${(.55 + .45 * d).toFixed(2)}) hue-rotate(${Math.round((1 - d) * -12)}deg)`;
        const night = !!sun && sun.altitude < -3;
        if (night !== isNight) { isNight = night; setPatterns(night); }
      }
      const line = buildings && homeId ? windowLine(room, wall, site) : null;
      map.getSource('window-direction').setData(line || { type: 'FeatureCollection', features: [] });
      if (line) windowArrow.setLngLat(line.geometry.coordinates[0]).setRotation(windowBearing(room, wall)).addTo(map); else windowArrow.remove();
    },
    reset() { map.easeTo({ bearing: -35, pitch: 60, zoom: 16.5 }); },
    resize() { map.resize(); }
  };
}
