// GeoJSON uses [longitude, latitude] in WGS84. The local plane uses metres,
// east = +x and north = +y. Intended for a small neighbourhood (< 1 km).
const R = 6378137;
const toRadians = value => value * Math.PI / 180;

export function toLocal([longitude, latitude], site) {
  if (![longitude, latitude, site.longitude, site.latitude].every(Number.isFinite)
      || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
    throw new Error('유효한 위도·경도 좌표가 필요합니다.');
  }
  return {
    x: R * toRadians(longitude - site.longitude) * Math.cos(toRadians(site.latitude)),
    y: R * toRadians(latitude - site.latitude)
  };
}

export function geojsonCenter(geojson) {
  if (geojson?.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    throw new Error('GeoJSON FeatureCollection이 필요합니다.');
  }
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const feature of geojson.features) {
    const geometry = feature?.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const rings of polygons) for (const ring of rings || []) for (const point of ring || []) {
      const [longitude, latitude] = point || [];
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)
          || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) continue;
      west = Math.min(west, longitude); east = Math.max(east, longitude);
      south = Math.min(south, latitude); north = Math.max(north, latitude);
    }
  }
  if (!Number.isFinite(west)) throw new Error('유효한 WGS84 건물 좌표가 없습니다.');
  return { latitude: (south + north) / 2, longitude: (west + east) / 2 };
}

function positiveNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const normalized = typeof value === 'string' ? value.trim().replace(/\s*m$/i, '') : value;
  const number = Number(normalized);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function buildingHeight(properties = {}, floorHeight = 2.8) {
  const measured = positiveNumber(properties.height ?? properties['building:height']);
  if (measured !== null) return { height: measured, heightSource: 'height', estimated: false };
  const levels = positiveNumber(properties['building:levels'] ?? properties.levels);
  if (levels !== null) return { height: Math.round(levels * (positiveNumber(properties.floor_height) ?? floorHeight) * 10) / 10, heightSource: 'levels', estimated: true };
  return { height: null, heightSource: 'unknown', estimated: false };
}

export function normalizeBuildings(geojson, site, { floorHeight = 2.8, radius = 500 } = {}) {
  if (geojson?.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    throw new Error('GeoJSON FeatureCollection이 필요합니다.');
  }
  const buildings = [], warnings = [];
  for (const [index, feature] of geojson.features.entries()) {
    const geometry = feature?.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) continue;
    const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const [part, rings] of parts.entries()) {
      try {
        if (!Array.isArray(rings) || !Array.isArray(rings[0]) || rings[0].length < 4) throw new Error('외곽선 점이 부족합니다.');
        const outline = rings[0].map(point => toLocal(point, site));
        if (outline.length > 1 && Math.hypot(outline[0].x - outline.at(-1).x, outline[0].y - outline.at(-1).y) < .01) outline.pop();
        if (outline.length < 3 || outline.every(point => Math.hypot(point.x, point.y) > radius)) continue;
        const sourceId = String(feature.id ?? feature.properties?.id ?? `feature-${index}`);
        const id = `${sourceId}:${index}:${part}`;
        const properties = feature.properties || {};
        buildings.push({ id, name: String(properties.name || `건물 ${index + 1}`), footprint: outline,
          ...buildingHeight(properties, floorHeight), source: 'imported-geojson', sourceId, pnu: properties.pnu || null, base: Number(properties.base) || 0,
          label: properties.label || properties.name || properties['addr:housenumber'] || null, holesIgnored: rings.length > 1 });
        if (rings.length > 1) warnings.push(`${id}: 내부 구멍 형상은 아직 반영되지 않았습니다.`);
      } catch (error) { warnings.push(`${feature.id ?? index}: ${error.message}`); }
    }
  }
  return { buildings, warnings };
}

// 높이 자료가 없는 건물(건축물대장에 기록이 없는 경비실·창고 등)의 높이를 추정한다. 바닥 50m² 미만은 1층 부속 건물(3m),
// 그 밖은 반경 60m 안 높이가 알려진 건물의 중앙값(없으면 전체 중앙값). estimated로 표시해 사용자가 고칠 수 있게 둔다.
// ponytail: 용도·구조 정보가 없어 이웃 중앙값에 기댄다. 아파트 단지 안 상가처럼 주변과 높이가 크게 다르면 틀린다.
export function estimateMissingHeights(buildings) {
  const center = b => ({ x: b.footprint.reduce((s, p) => s + p.x, 0) / b.footprint.length, y: b.footprint.reduce((s, p) => s + p.y, 0) / b.footprint.length });
  const area = b => Math.abs(b.footprint.reduce((s, p, i) => { const q = b.footprint[(i + 1) % b.footprint.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
  const median = list => { const v = list.map(b => b.height).sort((a, c) => a - c); return v.length ? v[v.length >> 1] : null; };
  const known = buildings.filter(b => b.height !== null && b.height !== undefined);
  const all = median(known);
  return buildings.map(b => {
    if (b.height !== null && b.height !== undefined) return b;
    if (area(b) < 50) return { ...b, height: 3, heightSource: 'small', estimated: true };
    const c = center(b);
    const near = median(known.filter(k => { const d = center(k); return Math.hypot(d.x - c.x, d.y - c.y) <= 60; })) ?? all;
    return near === null ? b : { ...b, height: near, heightSource: 'nearby', estimated: true };
  });
}

export function buildingAtLocation(buildings, point = { x: 0, y: 0 }) {
  return buildings.find(building => {
    const polygon = building.footprint;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i], b = polygon[j];
      if ((a.y > point.y) !== (b.y > point.y)
        && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }) || null;
}

// 주소 좌표(원점)를 포함하거나 주소 필지(PNU)에 속한 건물이면 확정, 없으면 가장 가까운 건물을 임시(provisional)로 고른다.
export function pickHomeBuilding(buildings, point = { x: 0, y: 0 }, pnu = null) {
  const matched = buildingAtLocation(buildings, point) || (pnu && buildings.find(building => building.pnu === pnu)) || null;
  if (matched) return { building: matched, provisional: false, distance: 0 };
  let best = null, distance = Infinity;
  for (const building of buildings) {
    const d = Math.min(...building.footprint.map(v => Math.hypot(v.x - point.x, v.y - point.y)));
    if (d < distance) { best = building; distance = d; }
  }
  return { building: best, provisional: Boolean(best), distance };
}

// 클릭 지점에서 가장 가까운 외벽 위의 점과, 그 벽이 건물 바깥을 향하는 방위각(북 0°, 동 90°).
export function wallAnchor(footprint, point) {
  let best = null;
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i], b = footprint[(i + 1) % footprint.length];
    const ex = b.x - a.x, ey = b.y - a.y, length = Math.hypot(ex, ey);
    if (length < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * ex + (point.y - a.y) * ey) / length ** 2));
    const q = { x: a.x + ex * t, y: a.y + ey * t }, distance = Math.hypot(point.x - q.x, point.y - q.y);
    if (!best || distance < best.distance) best = { point: q, normal: { x: ey / length, y: -ex / length }, distance, a, b };
  }
  if (!best) return null;
  const probe = { x: best.point.x + best.normal.x * .3, y: best.point.y + best.normal.y * .3 };
  if (buildingAtLocation([{ footprint }], probe)) best.normal = { x: -best.normal.x, y: -best.normal.y };
  const bearing = (Math.atan2(best.normal.x, best.normal.y) * 180 / Math.PI + 360) % 360;
  return { point: best.point, bearing, distance: best.distance, a: best.a, b: best.b };
}

// 3D 지도에서 클릭한 화면 광선(카메라 → 땅에 닿은 점, 지역 좌표 m·해발 z)이 건물 외벽에 처음 닿는 곳.
// 땅 위 클릭 좌표는 외벽보다 뒤쪽 땅이라 그대로 쓰면 엉뚱한 벽이 잡히므로, 벽 면(바닥 base ~ base+height)과 직접 교차시킨다.
// 반환: wallAnchor 결과 + z(해발 높이). 벽에 안 닿으면(옥상 클릭 등) 옥상 면과의 교점을 가장 가까운 외벽으로 보낸다.
export function wallHit(footprint, base, height, camera, ground) {
  const d = { x: ground.x - camera.x, y: ground.y - camera.y, z: ground.z - camera.z };
  let best = null;
  footprint.forEach((a, i) => {
    const b = footprint[(i + 1) % footprint.length], ex = b.x - a.x, ey = b.y - a.y, den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) return;
    const t = ((a.x - camera.x) * ey - (a.y - camera.y) * ex) / den, u = ((a.x - camera.x) * d.y - (a.y - camera.y) * d.x) / den, z = camera.z + d.z * t;
    if (t > 0 && u >= 0 && u <= 1 && z >= base - .5 && z <= base + height + .5 && (!best || t < best.t)) best = { t, point: { x: camera.x + d.x * t, y: camera.y + d.y * t }, z };
  });
  if (!best && d.z < 0) { const t = (base + height - camera.z) / d.z; const p = { x: camera.x + d.x * t, y: camera.y + d.y * t }; if (t > 0 && buildingAtLocation([{ footprint }], p)) best = { point: p, z: base + height }; }
  if (!best) return null;
  const anchor = wallAnchor(footprint, best.point);
  return anchor && { ...anchor, z: Math.min(base + height, best.z) };
}
