// 바람 간이 평가: 과거 시간별 바람(10m)을 계절·16방위로 요약하고, 창문마다 바람 받는 정도와 방의 맞통풍을 판정한다.
// 풍향은 바람이 "불어오는" 방위(북 0°, 동 90°). 정밀 기류(CFD)가 아니라 등급·비율용 모형이다.
import { windowBearing, windowPosition, firstBuildingHit, rad } from './geometry.mjs';

export const SEASONS = [['spring', '봄', [3, 4, 5]], ['summer', '여름', [6, 7, 8]], ['autumn', '가을', [9, 10, 11]], ['winter', '겨울', [12, 1, 2]]];
export const SECTOR_NAMES = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
const CALM = 0.5; // m/s 미만은 무풍

// 계절마다 전체·낮(06–18시)·밤(18–06시) 세 가지로 요약한다. 시각은 서버가 Asia/Seoul로 받은 현지 시각.
export function summarizeWind(hourly) {
  const { time, wind_speed_10m: speed, wind_direction_10m: direction } = hourly;
  const tally = keep => {
    const sectors = Array.from({ length: 16 }, () => ({ hours: 0, sum: 0 }));
    let hours = 0, calm = 0;
    time.forEach((t, i) => {
      if (!keep(Number(t.slice(5, 7)), Number(t.slice(11, 13))) || speed[i] == null || direction[i] == null) return;
      hours++;
      if (speed[i] < CALM) { calm++; return; }
      const sector = sectors[Math.round(direction[i] / 22.5) % 16];
      sector.hours++; sector.sum += speed[i];
    });
    return { hours, calm: hours ? calm / hours : 0,
      sectors: sectors.map(s => ({ freq: hours ? s.hours / hours : 0, speed: s.hours ? s.sum / s.hours : 0 })) };
  };
  return SEASONS.map(([id, name, months]) => ({ id, name, ...tally(m => months.includes(m)),
    day: tally((m, h) => months.includes(m) && h >= 6 && h < 18), night: tally((m, h) => months.includes(m) && (h < 6 || h >= 18)) }));
}

// 계절 요약에서 낮/밤 하나를 고른다(period: all | day | night).
export const windPeriod = (season, period) => period === 'all' || !season[period] ? season : { id: season.id, name: season.name, ...season[period] };
// 가장 자주 부는 방위 k(0 = 북, 22.5° 간격).
export const prevailing = season => season.sectors.map((s, k) => ({ ...s, k })).sort((a, b) => b.freq - a.freq)[0];

// 10m 풍속을 창 높이로 환산(도시 지역 멱법칙 지수 0.25, 최소 2m).
export const windAtHeight = (v10, z) => v10 * (Math.max(2, z) / 10) ** 0.25;

// 창에서 바람이 불어오는 쪽으로 처음 만나는, 창보다 높은 건물. 건물 뒤 약 10배 높이까지를 바람 그늘(후류)로 본다.
// ponytail: 건물 폭·모양, 건물 사이로 빨라지는 골바람은 무시한다.
export function shelter(origin, bearing, height, buildings) {
  let best = { factor: 1, building: null, distance: null };
  for (const building of buildings) {
    if (building.height == null) continue;
    const hit = firstBuildingHit(origin, bearing, [building]);
    const above = (building.base || 0) + building.height - height;
    if (!hit || above <= 0 || hit.distance >= 10 * above) continue;
    const factor = .3 + .7 * hit.distance / (10 * above);
    if (factor < best.factor) best = { factor, building, distance: hit.distance };
  }
  return best;
}

const angleBetween = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);

// 한 계절에서 창문 하나의 바람: 방위별 빈도 × 창 높이 풍속 × cos(창 정면과의 각) × 가림 계수를 더한 점수.
export function windowWind({ room, win, floor = 1, floorHeight = 2.8, season, buildings }) {
  const normal = windowBearing(room, win.wall), origin = windowPosition(room, win.wall, win.offset || 0);
  const z = (floor - 1) * floorHeight + win.sill + win.height / 2;
  let score = 0, weight = 0, speed = 0, main = null;
  const sectors = season.sectors.map((s, k) => {
    const cos = Math.cos(rad(angleBetween(k * 22.5, normal)));
    if (cos <= 0 || !s.freq) return { k, cos, factor: 1 };
    const cover = shelter(origin, k * 22.5, z, buildings), v = windAtHeight(s.speed, z) * cover.factor;
    const part = s.freq * v * cos;
    score += part; weight += s.freq * cos; speed += s.freq * cos * v;
    if (!main || part > main.part) main = { k, part, cover };
    return { k, cos, factor: cover.factor, cover };
  });
  return { score, speed: weight ? speed / weight : 0, height: z, main, sectors };
}

// 점수 구간. ponytail: 관저동(대전) 5년 자료로 맞춘 경계값. 바람이 센 해안·고지대는 다시 맞춰야 한다.
export const windGrade = score => score >= .55 ? '바람 잘 받음' : score >= .25 ? '보통' : '약함';

// 방 전체: 방위마다 바람을 받는 창(창 정면에서 80° 안, 가림 계수 .5 이상)과 반대쪽 창(100° 밖)이 함께 있으면 맞통풍.
// 창의 바깥 방향(windows[i].angle, 없으면 사각형 벽 이름의 방위). 마주 보는 창 = 방향이 150° 이상 벌어진 창(사각형 벽은 정확히 180°).
const ANGLES = { north: 0, east: 90, south: 180, west: 270 }, angleOf = w => w.angle ?? ANGLES[w.wall];
export function roomVentilation(results, windows, season) {
  if (new Set(windows.map(w => Math.round(angleOf(w)))).size < 2) return { kind: windows.length ? 'single' : 'none', share: 0 };
  let opposite = 0, adjacent = 0;
  season.sectors.forEach((s, k) => {
    const inflow = results.flatMap((r, i) => r.sectors[k].cos > .17 && r.sectors[k].factor >= .5 ? [windows[i]] : []);
    const outflow = results.flatMap((r, i) => r.sectors[k].cos < -.17 ? [windows[i]] : []);
    if (!inflow.length || !outflow.length) return;
    if (inflow.some(a => outflow.some(b => angleBetween(angleOf(a), angleOf(b)) >= 150))) opposite += s.freq; else adjacent += s.freq;
  });
  return { kind: opposite ? 'opposite' : adjacent ? 'adjacent' : 'none', share: opposite + adjacent, opposite, adjacent };
}

// 겨울 찬바람: 서북서~북북동(5방위)에서 창 정면으로 오는 바람 비율.
export const draftShare = (result, season) => [13, 14, 15, 0, 1].reduce((sum, k) => sum + season.sectors[k].freq * Math.max(0, result.sectors[k].cos), 0);

// 빌딩풍(보행 높이 바람이 세지는 곳) 어림: 주풍 한 방향만 보고 두 가지 경험칙을 쓴다.
//  - 모서리: 주변 중간 높이의 2배 이상이면서 30m 이상인 건물은 바람을 옆으로 밀어내, 바람을 가로지르는 양 끝 모서리에서 약 1.5배.
//  - 틈새: 15m 이상 두 건물 사이가 5m~낮은 쪽 높이만큼 벌어져 있고, 바람이 그 틈을 따라 지나가면(틈 방향과 30° 이내) 약 1.3배.
// buildings: 지역 좌표(동 +x, 북 +y, m) 건물, from: 바람이 불어오는 방위(°). 반환 지점도 지역 좌표.
// ponytail: CFD가 아닌 경험칙 어림이다. 건물 모양·필로티·가로수·지형 효과는 없다. 정확한 판단은 풍동·CFD 평가가 필요.
export function windHotspots(buildings, from) {
  const known = buildings.filter(b => b.height != null && b.footprint?.length > 2);
  if (!known.length) return [];
  const heights = known.map(b => b.height).sort((a, b) => a - b), median = heights[Math.floor(heights.length / 2)];
  const w = { x: Math.sin(rad(from)), y: Math.cos(rad(from)) }, c = { x: w.y, y: -w.x }; // 바람 쪽 단위벡터, 바람을 가로지르는 축
  const dotp = (p, v) => p.x * v.x + p.y * v.y, center = b => ({ x: b.footprint.reduce((s, p) => s + p.x, 0) / b.footprint.length, y: b.footprint.reduce((s, p) => s + p.y, 0) / b.footprint.length });
  const spots = [];
  for (const b of known) {
    if (b.height < 30 || b.height < 2 * median) continue;
    const sorted = [...b.footprint].sort((p, q) => dotp(p, c) - dotp(q, c));
    for (const [p, side] of [[sorted[0], -1], [sorted.at(-1), 1]]) spots.push({ type: 'corner', x: p.x + c.x * side * 6, y: p.y + c.y * side * 6, r: Math.min(30, Math.max(10, b.height / 4)), factor: 1.5, names: [b.name], height: b.height });
  }
  const segDist = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); const q = { x: a.x + t * dx, y: a.y + t * dy }; return { d: Math.hypot(p.x - q.x, p.y - q.y), q }; };
  const tall = known.filter(b => b.height >= 15).map(b => ({ b, m: center(b) }));
  for (let i = 0; i < tall.length; i++) for (let j = i + 1; j < tall.length; j++) {
    const A = tall[i], B = tall[j];
    if (Math.hypot(A.m.x - B.m.x, A.m.y - B.m.y) > 120) continue;
    let best = { d: Infinity };
    for (const [P, Q] of [[A.b, B.b], [B.b, A.b]]) for (const p of P.footprint) Q.footprint.forEach((a, k) => { const r = segDist(p, a, Q.footprint[(k + 1) % Q.footprint.length]); if (r.d < best.d) best = { d: r.d, p, q: r.q }; });
    const low = Math.min(A.b.height, B.b.height);
    if (best.d < 5 || best.d > low) continue;
    const gap = { x: (best.q.x - best.p.x) / best.d, y: (best.q.y - best.p.y) / best.d }; // 두 건물을 잇는 방향: 바람이 이와 거의 수직이어야 틈을 지난다
    if (Math.abs(dotp(gap, w)) > Math.sin(rad(30))) continue;
    spots.push({ type: 'gap', x: (best.p.x + best.q.x) / 2, y: (best.p.y + best.q.y) / 2, r: Math.max(8, best.d / 2 + 4), factor: 1.3, names: [A.b.name, B.b.name], height: low });
  }
  return spots.sort((a, b) => b.factor * b.height - a.factor * a.height).slice(0, 12);
}
