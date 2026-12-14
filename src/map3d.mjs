import { direction, windowPosition, windowBearing } from './geometry.mjs';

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

export function mapBuildingData(buildings, site, homeId) {
  return { type: 'FeatureCollection', features: buildings.map(building => ({
    type: 'Feature', id: building.id,
    properties: {
      id: building.id, name: building.name, selected: building.id === homeId,
      heightUnknown: building.height === null,
      displayHeight: building.height ?? 14,
      facade: facadeColor(building.id)
    },
    geometry: { type: 'Polygon', coordinates: [[...building.footprint, building.footprint[0]].map(point => toLongitudeLatitude(point, site))] }
  })) };
}

export function windowLine(room, wall, site) {
  const start = windowPosition(room, wall);
  const outward = direction(windowBearing(room, wall));
  return { type: 'Feature', geometry: { type: 'LineString', coordinates: [
    toLongitudeLatitude(start, site), toLongitudeLatitude({ x: start.x + outward.x * 15, y: start.y + outward.y * 15 }, site)
  ] }, properties: {} };
}

export async function createRealMap({ container, onSelect, onStatus }) {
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
  map.addSource('osm-3d', { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
  map.addLayer({ id: 'osm-buildings-3d', source: 'osm-3d', 'source-layer': 'building', type: 'fill-extrusion', minzoom: 14,
    filter: ['!=', ['get', 'hide_3d'], true], paint: {
      'fill-extrusion-color': '#8da7a7',
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': .86
    } }, label);
  // 문자열 id("way/1:0:0" 등)는 GeoJSON feature id로 쓰이지 않으므로 속성 id를 승격한다.
  map.addSource('analysis-buildings', { type: 'geojson', promoteId: 'id', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'analysis-buildings-3d', source: 'analysis-buildings', type: 'fill-extrusion', minzoom: 13,
    paint: {
      'fill-extrusion-color': ['case', ['get', 'selected'], '#e4783d', ['get', 'heightUnknown'], '#b8b6a7', ['get', 'facade']],
      'fill-extrusion-height': ['get', 'displayHeight'], 'fill-extrusion-opacity': .95
    } }, label);
  map.addSource('window-direction', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'window-direction-line', source: 'window-direction', type: 'line', paint: {
    'line-color': '#e76131', 'line-width': 5, 'line-opacity': .95
  } });
  map.on('click', 'analysis-buildings-3d', event => {
    const id = event.features?.[0]?.id;
    if (id !== undefined) onSelect(String(id), [event.lngLat.lng, event.lngLat.lat]);
  });
  map.on('mouseenter', 'analysis-buildings-3d', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'analysis-buildings-3d', () => { map.getCanvas().style.cursor = ''; });
  onStatus('실제 지도 로딩 완료 · 드래그 회전, 마우스 휠 확대, 건물 클릭 선택 · 선택한 건물을 다시 클릭하면 그 외벽에 창문 배치');
  let lastSite = '';
  let lastBuildings = null;
  let lastHome = null;
  return {
    sync({ buildings, site, homeId, room, wall }) {
      const location = `${site.latitude},${site.longitude}`;
      if (location !== lastSite) {
        map.flyTo({ center: [site.longitude, site.latitude], zoom: 16.5, pitch: 60, bearing: map.getBearing(), duration: lastSite ? 900 : 0 });
        lastSite = location;
      }
      if (buildings !== lastBuildings || homeId !== lastHome) {
        map.getSource('analysis-buildings').setData(mapBuildingData(buildings || [], site, homeId));
        map.setLayoutProperty('osm-buildings-3d', 'visibility', buildings ? 'none' : 'visible');
        lastBuildings = buildings; lastHome = homeId;
      }
      map.getSource('window-direction').setData(buildings && homeId ? windowLine(room, wall, site) : { type: 'FeatureCollection', features: [] });
    },
    reset() { map.easeTo({ bearing: -35, pitch: 60, zoom: 16.5 }); },
    resize() { map.resize(); }
  };
}
