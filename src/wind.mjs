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
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };
export function roomVentilation(results, windows, season) {
  if (new Set(windows.map(w => w.wall)).size < 2) return { kind: windows.length ? 'single' : 'none', share: 0 };
  let opposite = 0, adjacent = 0;
  season.sectors.forEach((s, k) => {
    const inflow = results.flatMap((r, i) => r.sectors[k].cos > .17 && r.sectors[k].factor >= .5 ? [windows[i].wall] : []);
    const outflow = results.flatMap((r, i) => r.sectors[k].cos < -.17 ? [windows[i].wall] : []);
    if (!inflow.length || !outflow.length) return;
    if (inflow.some(a => outflow.includes(OPPOSITE[a]))) opposite += s.freq; else adjacent += s.freq;
  });
  return { kind: opposite ? 'opposite' : adjacent ? 'adjacent' : 'none', share: opposite + adjacent, opposite, adjacent };
}

// 겨울 찬바람: 서북서~북북동(5방위)에서 창 정면으로 오는 바람 비율.
export const draftShare = (result, season) => [13, 14, 15, 0, 1].reduce((sum, k) => sum + season.sectors[k].freq * Math.max(0, result.sectors[k].cos), 0);
