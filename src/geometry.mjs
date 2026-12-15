// World: east = +x, north = +y, metres. Bearing: north = 0°, east = 90°.
export const WALLS = { north: 0, east: 90, south: 180, west: 270 };
export const rad = degrees => degrees * Math.PI / 180;
export const direction = degrees => ({ x: Math.sin(rad(degrees)), y: Math.cos(rad(degrees)) });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const rotate = (point, degrees) => ({
  x: point.x * Math.cos(rad(degrees)) + point.y * Math.sin(rad(degrees)),
  y: -point.x * Math.sin(rad(degrees)) + point.y * Math.cos(rad(degrees))
});
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a, amount) => ({ x: a.x * amount, y: a.y * amount });

export function windowPosition(room, wall, offset = 0) {
  const halfX = room.width / 2, halfY = room.depth / 2;
  const local = wall === 'north' ? { x: offset, y: halfY }
    : wall === 'south' ? { x: offset, y: -halfY }
    : wall === 'east' ? { x: halfX, y: offset } : { x: -halfX, y: offset };
  return add(room.center, rotate(local, room.rotation));
}

export function windowBearing(room, wall) {
  return (WALLS[wall] + room.rotation + 360) % 360;
}

function cross(a, b) { return a.x * b.y - a.y * b.x; }

export function raySegmentDistance(origin, vector, a, b) {
  const edge = { x: b.x - a.x, y: b.y - a.y };
  const toA = { x: a.x - origin.x, y: a.y - origin.y };
  const denominator = cross(vector, edge);
  if (Math.abs(denominator) < 1e-10) return null;
  const distance = cross(toA, edge) / denominator;
  const position = cross(toA, vector) / denominator;
  return distance > 1e-7 && position >= 0 && position <= 1 ? distance : null;
}

export function firstBuildingHit(origin, bearing, buildings) {
  const vector = direction(bearing);
  let nearest = null;
  for (const building of buildings) {
    const polygon = building.footprint;
    for (let i = 0; i < polygon.length; i++) {
      const distance = raySegmentDistance(origin, vector, polygon[i], polygon[(i + 1) % polygon.length]);
      if (distance !== null && (!nearest || distance < nearest.distance)) nearest = { building, distance };
    }
  }
  return nearest;
}

// 지형 단면(방위를 horizon.length 등분, [{d, h}], h는 주소 지반고 기준)에서 해를 가리는 첫 지점. height는 창문의 지반고 기준 높이.
export function terrainHit(terrain, sun, height) {
  const n = terrain?.horizon?.length;
  const samples = n && terrain.horizon[Math.round(sun.azimuth / (360 / n)) % n];
  return samples?.find(s => s.h >= height + s.d * Math.tan(rad(sun.altitude))) || null;
}

// ponytail: samples the window centre and both side edges only; add more points if narrow gaps between buildings matter.
export function directSunAt({ room, wall, sun, buildings, floor = 1, floorHeight = 2.8, sill = 0.9, windowHeight = 1.2, windowWidth = 0, offset = 0, terrain = null }) {
  if (sun.altitude <= 0) return { possible: false, reason: '태양이 지평선 아래' };
  const normal = direction(windowBearing(room, wall));
  if (dot(normal, direction(sun.azimuth)) <= 0) return { possible: false, reason: '창문 반대편의 태양' };
  const height = (floor - 1) * floorHeight + sill + windowHeight / 2;
  const ridge = terrainHit(terrain, sun, height);
  if (ridge) return { possible: false, reason: `지형(산·언덕) 차폐 · 약 ${(ridge.d / 1000).toFixed(1)}km 앞 +${Math.round(ridge.h)}m`, ridge };
  const offsets = windowWidth > 0 ? [0, -windowWidth / 2, windowWidth / 2] : [0];
  const results = offsets.map(o => sunFrom(windowPosition(room, wall, offset + o), height, sun, buildings));
  const lit = results.filter(result => result.possible === true).length;
  if (lit && lit < results.length) return { ...results.find(result => result.possible === true), reason: `창문 일부 직사광 (${lit}/${results.length} 지점)` };
  return results.find(result => result.possible === true) ?? results.find(result => result.possible === null) ?? results[0];
}

function sunFrom(origin, height, sun, buildings) {
  const candidates = [...buildings].map(building => firstBuildingHit(origin, sun.azimuth, [building])).filter(Boolean).sort((a, b) => a.distance - b.distance);
  let unknown = null;
  for (const hit of candidates) {
    if (hit.building.height === null || hit.building.height === undefined) { unknown ??= hit; continue; }
    if ((hit.building.base || 0) + hit.building.height >= height + hit.distance * Math.tan(rad(sun.altitude))) {
      return { possible: false, reason: `${hit.building.name} 차폐${hit.building.estimated ? ` (추정 높이 ${hit.building.height.toFixed(1)}m)` : ""}`, hit };
    }
  }
  if (unknown) return { possible: null, reason: `${unknown.building.name} 높이 미상`, hit: unknown };
  return { possible: true, reason: '맑은 하늘 기준 직사광 가능', hit: candidates[0] || null };
}

// 창문 구간 a→b(방 기준 좌표)를 지난 햇빛이 방 바닥(높이 0)에 닿는 사각형. sunAzimuth는 방 기준 방위(태양 방위 - 방 회전).
export function floorPatch(a, b, sill, top, sunAzimuth, altitude) {
  const t = 1 / Math.tan(rad(altitude)), d = direction(sunAzimuth);
  const at = (p, z) => ({ x: p.x - d.x * z * t, y: p.y - d.y * z * t });
  return [at(a, sill), at(b, sill), at(b, top), at(a, top)];
}

// 창문 조각(a–b, 창턱 sill~윗변 top)으로 든 햇빛이 창 벽에서 바닥을 따라 얼마나 깊이 들어오는지(m). 창 윗변으로 든 빛이 가장 멀리 간다.
// 방 크기(width × depth, 가운데가 원점)를 넘으면 맞은편 벽에 닿은 것이므로 capped = true, reach = 그 벽까지 거리.
export function lightReach(wall, a, b, sill, top, sunAzimuth, altitude, width, depth) {
  const inward = { south: p => p.y + depth / 2, north: p => depth / 2 - p.y, east: p => width / 2 - p.x, west: p => p.x + width / 2 }[wall];
  const limit = wall === 'north' || wall === 'south' ? depth : width;
  const far = Math.max(...floorPatch(a, b, sill, top, sunAzimuth, altitude).map(inward));
  return far >= limit ? { reach: limit, capped: true } : { reach: far, capped: false };
}

// 3D 점들을 빛 방향 light로 평면(axis = value)까지 밀어 그 평면에 맺히는 모양을 구한다. 빛이 평면 반대쪽으로 가면 null.
export function projectAlong(points, light, axis, value) {
  if (Math.abs(light[axis]) < 1e-9) return null;
  const ts = points.map(p => (value - p[axis]) / light[axis]);
  if (ts.some(t => t <= 1e-6)) return null;
  return points.map((p, i) => ({ x: p.x + light.x * ts[i], y: p.y + light.y * ts[i], z: p.z + light.z * ts[i] }));
}

// 상자 모양 방(가로 halfX·세로 halfY 반폭, 바닥 z=0) 안에서 점 p를 지난 빛이 처음 닿는 바닥/벽 지점.
export function exitPoint(p, light, halfX, halfY) {
  const ts = [
    light.x ? ((light.x > 0 ? halfX : -halfX) - p.x) / light.x : Infinity,
    light.y ? ((light.y > 0 ? halfY : -halfY) - p.y) / light.y : Infinity,
    light.z < 0 ? -p.z / light.z : Infinity
  ].filter(t => t > 1e-6);
  const t = Math.min(...ts);
  return { x: p.x + light.x * t, y: p.y + light.y * t, z: p.z + light.z * t };
}

export function rectangle(cx, cy, width, depth) {
  return [
    { x: cx - width / 2, y: cy - depth / 2 }, { x: cx + width / 2, y: cy - depth / 2 },
    { x: cx + width / 2, y: cy + depth / 2 }, { x: cx - width / 2, y: cy + depth / 2 }
  ];
}

// 하늘 산란광: 바닥의 한 점 p(z=0)에서 창문(벽의 a–b, 높이 sill~top)이 차지하는 하늘의 몫(형태계수, 0~1).
// 창을 작은 조각으로 나눠 cosθ바닥·cosθ창/(πr²)·면적을 더한다. 하늘 밝기가 고르다고 보면 바닥 밝기는 이 값에 비례한다.
// inward: 창에서 방 안쪽을 향하는 단위 벡터. ponytail: 창밖 건물에 가린 하늘은 빼지 않는다(밝게 나올 수 있음). 필요하면 조각마다 차폐 검사.
export function skyFactor(p, a, b, sill, top, inward, nu = 6, nv = 4) {
  const du = 1 / nu, dv = 1 / nv, area = Math.hypot(b.x - a.x, b.y - a.y) * (top - sill) * du * dv;
  let sum = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const t = (i + .5) * du, z = sill + (top - sill) * (j + .5) * dv;
    const v = { x: a.x + (b.x - a.x) * t - p.x, y: a.y + (b.y - a.y) * t - p.y, z };
    const r2 = v.x * v.x + v.y * v.y + v.z * v.z, r = Math.sqrt(r2), cosWin = -(v.x * inward.x + v.y * inward.y) / r;
    if (cosWin > 0) sum += (v.z / r) * cosWin / (Math.PI * r2) * area;
  }
  return sum;
}
