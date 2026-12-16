import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeWind, windPeriod, prevailing, windAtHeight, shelter, windowWind, roomVentilation } from '../src/wind.mjs';

const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 0 };
const win = (wall, extra = {}) => ({ wall, offset: 0, width: 1.8, height: 1.2, sill: .9, ...extra });
const onlyFrom = (k, freq = .5, speed = 4) => ({ id: 'summer', name: '여름', calm: 0, sectors: Array.from({ length: 16 }, (_, i) => ({ freq: i === k ? freq : 0, speed: i === k ? speed : 0 })) });

test('시간별 바람을 계절·16방위 빈도와 평균 풍속으로 요약한다', () => {
  const [spring, summer] = summarizeWind({ time: ['2024-07-01T00:00', '2024-07-01T01:00', '2024-07-01T02:00', '2024-07-01T03:00', '2024-04-01T00:00'],
    wind_speed_10m: [3, 5, .2, 4, 2], wind_direction_10m: [225, 230, 10, 90, 0] });
  assert.equal(summer.hours, 4);
  assert.equal(summer.calm, .25);
  assert.equal(summer.sectors[10].freq, .5); // 남서(225°)
  assert.equal(summer.sectors[10].speed, 4);
  assert.equal(summer.sectors[4].freq, .25); // 동
  assert.equal(spring.sectors[0].freq, 1);
  assert.equal(summer.day.hours, 0); // 00~03시뿐이라 낮은 없음
  assert.equal(windPeriod(summer, 'night').sectors[10].freq, .5);
  assert.equal(windPeriod(summer, 'night').name, '여름');
  assert.equal(prevailing(summer).k, 10);
});

test('창 높이 풍속, 바람 받는 면과 앞 건물 바람 그늘을 반영한다', () => {
  assert.equal(windAtHeight(4, 10), 4);
  assert.ok(windAtHeight(4, 1) < windAtHeight(4, 30));
  const south = onlyFrom(8); // 남풍
  const front = windowWind({ room, win: win('south'), season: south, buildings: [] });
  const back = windowWind({ room, win: win('north'), season: south, buildings: [] });
  assert.ok(front.score > 0);
  assert.equal(back.score, 0);
  const wall = { id: 'w', name: '앞 건물', height: 20, footprint: [{ x: -30, y: -20 }, { x: 30, y: -20 }, { x: 30, y: -30 }, { x: -30, y: -30 }] };
  const sheltered = windowWind({ room, win: win('south'), season: south, buildings: [wall] });
  assert.ok(sheltered.score < front.score * .6);
  assert.equal(sheltered.main.cover.building.name, '앞 건물');
  assert.equal(shelter({ x: 0, y: 0 }, 180, 1.5, [{ ...wall, footprint: wall.footprint.map(p => ({ x: p.x, y: p.y - 300 })) }]).factor, 1); // 10배 높이보다 멀면 영향 없음
});

test('마주 보는 벽의 창은 맞통풍, 한 벽뿐이면 단면 환기', () => {
  const south = onlyFrom(8);
  const windows = [win('south'), win('north')];
  const v = roomVentilation(windows.map(w => windowWind({ room, win: w, season: south, buildings: [] })), windows, south);
  assert.equal(v.kind, 'opposite');
  assert.equal(v.share, .5);
  const corner = [win('south'), win('west')];
  assert.equal(roomVentilation(corner.map(w => windowWind({ room, win: w, season: onlyFrom(6), buildings: [] })), corner, onlyFrom(6)).kind, 'adjacent'); // 남동풍: 남쪽 창으로 들어와 서쪽 창으로 빠진다
  assert.equal(roomVentilation([], [win('south')], south).kind, 'single');
});

test('실제 지도 바람길은 바람이 오는 쪽에서 반대쪽으로 흐른다', async () => {
  const { windLane, WIND_LANES } = await import('../src/map3d.mjs');
  const sw = { k: 10, freq: .17, speed: 3.3 }; // 남서풍 → 북동쪽으로 흐름
  const a = windLane(sw, WIND_LANES[10], -300), b = windLane(sw, WIND_LANES[10], 300);
  assert.ok(a.x < 0 && a.y < 0 && b.x > 0 && b.y > 0);
});

test('건물 그림자는 해 반대쪽으로 높이/tan(고도)만큼 늘어난다', async () => {
  const { shadowData } = await import('../src/map3d.mjs');
  const site = { latitude: 36.3, longitude: 127.3 };
  const box = { height: 10, footprint: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }] };
  const ring = shadowData([box], site, { azimuth: 180, altitude: 45 }).features[0].geometry.coordinates[0]; // 남쪽 해 → 북쪽으로 10m
  const north = Math.max(...ring.map(p => p[1])), expected = site.latitude + 15 / 111320;
  assert.ok(Math.abs(north - expected) < 2e-6, String(north - expected));
  assert.equal(shadowData([box], site, { azimuth: 180, altitude: -3 }).features.length, 0); // 밤
});

test('빌딩풍: 높은 건물 바람 가로 모서리와 바람이 지나는 틈을 찾는다', async () => {
  const { windHotspots } = await import('../src/wind.mjs');
  const box = (id, x, y, w, d, height) => ({ id, name: id, height, footprint: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }] });
  const low = Array.from({ length: 6 }, (_, i) => box(`low${i}`, 200 + i * 20, 200, 10, 10, 9));
  // 북풍(0°): 탑은 동서 양 끝 모서리, A·B는 동서로 12m 떨어져 남북으로 뚫린 틈
  const spots = windHotspots([...low, box('tower', 0, 0, 20, 20, 80), box('A', 100, 0, 20, 40, 25), box('B', 132, 0, 20, 40, 25)], 0);
  const corners = spots.filter(s => s.type === 'corner');
  assert.equal(corners.length, 2);
  assert.deepEqual(corners.map(s => Math.round(s.x)).sort((a, b) => a - b), [-6, 26]);
  const gap = spots.find(s => s.type === 'gap');
  assert.deepEqual([Math.round(gap.x), gap.names.sort()], [126, ['A', 'B']]);
  // 동풍(90°)이면 틈이 바람을 가로막는 방향이라 틈새 경고 없음
  assert.ok(!windHotspots([...low, box('A', 100, 0, 20, 40, 25), box('B', 132, 0, 20, 40, 25)], 90).some(s => s.type === 'gap'));
});

test('맞통풍: 윤곽 변처럼 비스듬한 창도 방향이 150° 이상 벌어지면 마주 본 창', () => {
  const south = { sectors: Array.from({ length: 16 }, (_, k) => ({ freq: k === 8 ? 1 : 0, speed: 3 })) }; // 남풍만
  const res = ang => ({ sectors: south.sectors.map((s, k) => ({ cos: Math.cos((k * 22.5 - ang) * Math.PI / 180), factor: 1 })) });
  const wins = [{ wall: 'p0', angle: 190 }, { wall: 'p2', angle: 10 }];
  assert.equal(roomVentilation([res(190), res(10)], wins, south).kind, 'opposite');
  assert.equal(roomVentilation([res(190), res(330)], [{ wall: 'p0', angle: 190 }, { wall: 'p1', angle: 330 }], south).kind, 'adjacent');
});
