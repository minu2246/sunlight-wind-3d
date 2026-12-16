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

// 창문을 놓는 벽: 'north'|'east'|'south'|'west'(방 직사각형) 또는 'p3'(자유 윤곽 3번 변, room.poly[3]→[4]).
export const isEdgeWall = wall => /^p\d+$/.test(wall);
export const edgeIndex = wall => Number(String(wall).slice(1));
// 벽의 방 기준 좌표계: mid(가운데 점), along(offset이 늘어나는 단위 방향), angle(바깥을 향한 방위, 방 회전 전), len(길이).
export function wallFrame(room, wall) {
  const W = room.width, D = room.depth;
  if (isEdgeWall(wall) && room.poly && edgeIndex(wall) < room.poly.length) {
    const poly = room.poly, i = edgeIndex(wall), p = poly[i], q = poly[(i + 1) % poly.length];
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    const area = poly.reduce((t, a, k) => { const b = poly[(k + 1) % poly.length]; return t + a.x * b.y - b.x * a.y; }, 0);
    const out = area > 0 ? { x: uy, y: -ux } : { x: -uy, y: ux }; // 반시계 다각형이면 진행 방향의 오른쪽이 바깥
    return { mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, along: { x: ux, y: uy }, angle: (Math.atan2(out.x, out.y) * 180 / Math.PI + 360) % 360, len };
  }
  if (wall === 'north') return { mid: { x: 0, y: D / 2 }, along: { x: 1, y: 0 }, angle: 0, len: W };
  if (wall === 'east') return { mid: { x: W / 2, y: 0 }, along: { x: 0, y: 1 }, angle: 90, len: D };
  if (wall === 'west') return { mid: { x: -W / 2, y: 0 }, along: { x: 0, y: 1 }, angle: 270, len: D };
  return { mid: { x: 0, y: -D / 2 }, along: { x: 1, y: 0 }, angle: 180, len: W };
}

export function windowPosition(room, wall, offset = 0) {
  const f = wallFrame(room, wall);
  return add(room.center, rotate({ x: f.mid.x + f.along.x * offset, y: f.mid.y + f.along.y * offset }, room.rotation));
}

export function windowBearing(room, wall) {
  return (wallFrame(room, wall).angle + room.rotation + 360) % 360;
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
// frame(wallFrame 결과)를 주면 윤곽 변처럼 비스듬한 벽도 계산한다(맞은편 한계는 방 대각선).
export function lightReach(wall, a, b, sill, top, sunAzimuth, altitude, width, depth, frame = null) {
  const out = frame ? direction(frame.angle) : null;
  const inward = frame ? p => -((p.x - frame.mid.x) * out.x + (p.y - frame.mid.y) * out.y)
    : { south: p => p.y + depth / 2, north: p => depth / 2 - p.y, east: p => width / 2 - p.x, west: p => p.x + width / 2 }[wall];
  const limit = frame ? Math.hypot(width, depth) : wall === 'north' || wall === 'south' ? depth : width;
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

// 상자(높이 z0(기본 0) ~ h, 바닥 x0~x1·y0~y1)를 점 p에서 dir 방향으로 가는 반직선이 지나는지(슬랩 검사). 지나면 처음 닿는 t, 아니면 false.
// box에 cx, cy, rot가 있으면(가구 부품) x0~y1은 중심 기준 좌표이고 상자는 rot°만큼 시계 방향으로 돌아가 있다: 반직선을 상자 쪽 좌표로 옮겨 검사한다.
export function rayHitsBox(p, dir, box) {
  if (box.cx !== undefined) {
    const a = (box.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = p.x - box.cx, dy = p.y - box.cy;
    p = { x: dx * c - dy * s, y: dx * s + dy * c, z: p.z }; dir = { x: dir.x * c - dir.y * s, y: dir.x * s + dir.y * c, z: dir.z };
  }
  let lo = 1e-6, hi = Infinity;
  for (const [axis, min, max] of [['x', box.x0, box.x1], ['y', box.y0, box.y1], ['z', box.z0 || 0, box.h]]) {
    if (Math.abs(dir[axis]) < 1e-12) { if (p[axis] < min || p[axis] > max) return false; continue; }
    let t0 = (min - p[axis]) / dir[axis], t1 = (max - p[axis]) / dir[axis];
    if (t0 > t1) [t0, t1] = [t1, t0];
    lo = Math.max(lo, t0); hi = Math.min(hi, t1);
    if (lo > hi) return false;
  }
  return lo;
}

// 방 안 점 p(방 좌표, m)에 지금 직사광이 닿는지. toSun: 해 쪽 단위 벡터(방 좌표).
// openings: 지금 햇빛이 통과하는 창 조각 [{ wall, a, b, sill, top }]. boxes: 빛을 가릴 수 있는 가구 상자들.
// 점에서 해 쪽으로 거슬러 가며 창 조각을 지나야 하고, 그 사이에 가구가 없어야 한다.
export function sunReaches(p, toSun, openings, boxes = []) {
  const through = openings.some(o => {
    if (o.n) { // 비스듬한 창(윤곽 변): 창 평면과 만나는 점이 a–b 사이이고 높이가 맞는지
      const dn = toSun.x * o.n.x + toSun.y * o.n.y; if (dn <= 1e-9) return false;
      const t = ((o.a.x - p.x) * o.n.x + (o.a.y - p.y) * o.n.y) / dn; if (t <= 0) return false;
      const q = { x: p.x + toSun.x * t, y: p.y + toSun.y * t }, z = p.z + toSun.z * t, L = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) || 1;
      const s = ((q.x - o.a.x) * (o.b.x - o.a.x) + (q.y - o.a.y) * (o.b.y - o.a.y)) / L;
      return z >= o.sill && z <= o.top && s >= 0 && s <= L;
    }
    const axis = o.wall === 'north' || o.wall === 'south' ? 'y' : 'x', other = axis === 'y' ? 'x' : 'y';
    if (Math.abs(toSun[axis]) < 1e-12) return false;
    const t = (o.a[axis] - p[axis]) / toSun[axis];
    if (t <= 0) return false;
    const q = p[other] + toSun[other] * t, z = p.z + toSun.z * t;
    return z >= o.sill && z <= o.top && q >= Math.min(o.a[other], o.b[other]) && q <= Math.max(o.a[other], o.b[other]);
  });
  return through && !boxes.some(box => rayHitsBox(p, toSun, box));
}

// 볼록 껍질(monotone chain). 가구 그림자 모양(바닥 윤곽 + 윗면을 바닥에 비춘 점들)에 쓴다.
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), half = list => {
    const out = [];
    for (const p of list) { while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop(); out.push(p); }
    out.pop(); return out;
  };
  return [...half(pts), ...half(pts.reverse())];
}
