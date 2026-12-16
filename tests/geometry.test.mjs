import test from 'node:test';
import assert from 'node:assert/strict';
import { windowBearing, directSunAt, rectangle, firstBuildingHit, floorPatch, projectAlong, exitPoint } from '../src/geometry.mjs';
import { solarPosition } from '../src/solar.mjs';

const room = { center: { x: 0, y: 0 }, width: 4, depth: 4, rotation: 0 };
const southBlock = { id: 'south', name: '남쪽 건물', footprint: rectangle(0, -12, 8, 4), height: 15 };

test('방위각은 북 0, 동 90이며 방 회전에만 따라 바뀐다', () => {
  assert.equal(windowBearing(room, 'north'), 0);
  assert.equal(windowBearing(room, 'east'), 90);
  assert.equal(windowBearing({ ...room, rotation: 90 }, 'north'), 90);
});

test('창밖 첫 건물은 태양 차폐 계산과 동일한 도형을 쓴다', () => {
  assert.equal(firstBuildingHit({ x: 0, y: -2 }, 180, [southBlock])?.building.id, 'south');
  assert.equal(directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 20 }, buildings: [southBlock] }).possible, false);
  assert.equal(directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 20 }, buildings: [] }).possible, true);
  assert.equal(directSunAt({ room, wall: 'north', sun: { azimuth: 180, altitude: 20 }, buildings: [] }).possible, false);
});

test('층을 올리거나 태양 고도가 오르면 차폐가 풀린다', () => {
  assert.equal(directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 20 }, buildings: [southBlock], floor: 7 }).possible, true);
  assert.equal(directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 65 }, buildings: [southBlock] }).possible, true);
});

test('낮은 앞 건물이 통과되어도 뒤의 높은 건물은 검사한다', () => {
  const low = { id: 'low', name: '낮은 건물', footprint: rectangle(0, -8, 5, 2), height: 2 };
  const high = { id: 'high', name: '높은 건물', footprint: rectangle(0, -20, 5, 2), height: 30 };
  const result = directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 20 }, buildings: [low, high] });
  assert.equal(result.possible, false);
  assert.equal(result.hit.building.id, 'high');
});

test('창문 폭이 넓으면 가장자리로 드는 직사광도 판정한다', () => {
  const block = { id: 'narrow', name: '좁은 건물', footprint: rectangle(0, -12, 2, 4), height: 15 };
  const sun = { azimuth: 180, altitude: 20 };
  assert.equal(directSunAt({ room, wall: 'south', sun, buildings: [block], windowWidth: 0.6 }).possible, false);
  const wide = directSunAt({ room, wall: 'south', sun, buildings: [block], windowWidth: 3 });
  assert.equal(wide.possible, true);
  assert.match(wide.reason, /창문 일부/);
});

test('창문 위치(offset)를 옮기면 그 위치에서 차폐를 본다', () => {
  const block = { id: 'side', name: '옆 건물', footprint: rectangle(-1, -12, 2, 4), height: 15 };
  const sun = { azimuth: 180, altitude: 20 };
  assert.equal(directSunAt({ room, wall: 'south', sun, buildings: [block], offset: -1 }).possible, false);
  assert.equal(directSunAt({ room, wall: 'south', sun, buildings: [block], offset: 1.5 }).possible, true);
});

test('바닥 햇빛 영역은 창 높이만큼 방 안쪽으로 밀린다', () => {
  const patch = floorPatch({ x: -1, y: -2.5 }, { x: 1, y: -2.5 }, 0.9, 2.1, 180, 45);
  assert.deepEqual(patch.map(p => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]), [[-1, -1.6], [1, -1.6], [1, -0.4], [-1, -0.4]]);
});

test('빛은 처음 닿는 바닥이나 맞은편 벽에 맺힌다', () => {
  const low = { x: 0, y: 0.7071, z: -0.7071 }; // 남쪽에서 45° 높이로 북쪽을 향하는 빛
  const floorHit = exitPoint({ x: 0, y: -2.5, z: 1 }, low, 3, 2.5);
  assert.deepEqual([floorHit.y, floorHit.z].map(v => Math.round(v * 100) / 100 + 0), [-1.5, 0]);
  const flat = { x: 0, y: 0.9848, z: -0.1736 }; // 10° 높이: 바닥보다 북쪽 벽에 먼저 닿는다
  assert.equal(Math.round(exitPoint({ x: 0, y: -2.5, z: 2 }, flat, 3, 2.5).y * 100) / 100, 2.5);
  assert.equal(projectAlong([{ x: 0, y: -2.5, z: 1 }], low, 'y', -2.5), null);
  assert.equal(Math.round(projectAlong([{ x: 0, y: -2.5, z: 1 }], low, 'z', 0)[0].y * 100) / 100, -1.5);
});

test('높이 없는 가림 건물은 직사광 가능으로 단정하지 않는다', () => {
  const unknown = { id: 'unknown', name: '높이 미상 건물', footprint: rectangle(0, -12, 8, 4), height: null };
  const result = directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 20 }, buildings: [unknown] });
  assert.equal(result.possible, null);
  assert.match(result.reason, /높이 미상/);
});

test('서울 동지 정오는 남쪽 낮은 태양, 아침은 동쪽 태양', () => {
  const noon = solarPosition(new Date('2026-12-22T03:30:00Z'), 37.5665, 126.978);
  const morning = solarPosition(new Date('2026-12-22T00:00:00Z'), 37.5665, 126.978);
  assert.ok(noon.altitude > 25 && noon.altitude < 35);
  assert.ok(noon.azimuth > 170 && noon.azimuth < 190);
  assert.ok(morning.azimuth > 110 && morning.azimuth < 155);
});

test('지형 단면과 건물 바닥 높이 차를 직사광 판정에 반영한다', () => {
  const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 0 };
  const sun = { azimuth: 180, altitude: 10 };
  const flat = directSunAt({ room, wall: 'south', sun, buildings: [] });
  assert.equal(flat.possible, true);
  const horizon = Array.from({ length: 72 }, () => [{ d: 400, h: 0 }, { d: 2000, h: 0 }]);
  horizon[36] = [{ d: 400, h: 0 }, { d: 2000, h: 400 }]; // 남쪽 2km 앞 400m 산: 올려본각 11.3° > 태양고도 10°
  const hill = directSunAt({ room, wall: 'south', sun, buildings: [], terrain: { horizon } });
  assert.equal(hill.possible, false);
  assert.match(hill.reason, /지형/);
  assert.equal(directSunAt({ room, wall: 'south', sun: { azimuth: 180, altitude: 15 }, buildings: [], terrain: { horizon } }).possible, true);
  // 남쪽 30m 앞 10m 건물: 평지면 안 가리지만(30·tan10° ≈ 5.3m + 창 1.5m) 바닥이 0m여도 가리는지 비교
  const box = y => [{ x: -20, y }, { x: 20, y }, { x: 20, y: y - 10 }, { x: -20, y: y - 10 }];
  const low = { id: 'a', name: '앞 건물', footprint: box(-30), height: 5, base: 0 };
  assert.equal(directSunAt({ room, wall: 'south', sun, buildings: [low] }).possible, true);
  assert.equal(directSunAt({ room, wall: 'south', sun, buildings: [{ ...low, base: 4 }] }).possible, false); // 언덕 위 4m
});

test('햇빛이 방 안 바닥으로 들어오는 깊이', async () => {
  const { lightReach } = await import('../src/geometry.mjs');
  const a = { x: -.4, y: -2.5 }, b = { x: .4, y: -2.5 }; // 6×5m 방 남쪽 벽, 창턱 0.95m·윗변 2.15m
  assert.ok(Math.abs(lightReach('south', a, b, .95, 2.15, 172.3, 29.9, 6, 5).reach - 3.7) < .05); // 동지 정오 대전
  assert.ok(Math.abs(lightReach('south', a, b, .95, 2.15, 149.3, 75.4, 6, 5).reach - .48) < .05); // 하지 정오
  assert.deepEqual(lightReach('south', a, b, .95, 2.15, 180, 10, 6, 5), { reach: 5, capped: true }); // 낮은 해 → 맞은편 벽
});

test('하늘 산란광은 창 가까운 바닥일수록 크고 창 뒤쪽은 0', async () => {
  const { skyFactor } = await import('../src/geometry.mjs');
  const a = { x: -.9, y: 0 }, b = { x: .9, y: 0 }, inward = { x: 0, y: 1 }; // y=0 벽의 1.8×1.2m 창, 방은 y>0
  const near = skyFactor({ x: 0, y: .5 }, a, b, .9, 2.1, inward), far = skyFactor({ x: 0, y: 4 }, a, b, .9, 2.1, inward);
  assert.ok(near > far * 3 && far > 0, `${near} ${far}`);
  assert.equal(skyFactor({ x: 0, y: -1 }, a, b, .9, 2.1, inward), 0);
  assert.ok(near < .5); // 수직 창이 바닥 한 점에서 차지하는 몫은 절반보다 작다
});

test('가구 윗면에 직사광이 닿는지: 창을 지나고 다른 가구에 안 가려야', async () => {
  const { sunReaches, convexHull } = await import('../src/geometry.mjs');
  const el = 30 * Math.PI / 180, toSun = { x: 0, y: -Math.cos(el), z: Math.sin(el) }; // 정남, 고도 30°
  const openings = [{ wall: 'south', a: { x: -.9, y: -2.5 }, b: { x: .9, y: -2.5 }, sill: .9, top: 2.1 }];
  const p = { x: 0, y: 0, z: .5 }; // 창에서 2.5m, 높이 0.5m(침대 윗면): 창 평면에서 z = 0.5 + 2.5·tan30° ≈ 1.94
  assert.equal(sunReaches(p, toSun, openings), true);
  assert.equal(sunReaches(p, toSun, openings, [{ x0: -.6, y0: -1.6, x1: .6, y1: -1, h: 2 }]), false); // 앞에 옷장
  assert.equal(sunReaches({ x: 3, y: 0, z: .5 }, toSun, openings), false); // 창 옆으로 비껴감
  assert.equal(sunReaches({ x: 0, y: 2, z: .1 }, toSun, openings), false); // 너무 멀어 창 윗변 위로 지나감
  assert.equal(convexHull([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: .5, y: .5 }]).length, 4);
});

import { wallFrame, windowPosition, isEdgeWall, sunReaches, lightReach } from '../src/geometry.mjs';
test('윤곽 변(p3)은 변 가운데·바깥 방향·길이를 돌려주고 사각형 벽은 그대로다', () => {
  const room = { width: 6, depth: 5, center: { x: 0, y: 0 }, rotation: 0 };
  assert.deepEqual(windowPosition(room, 'north', 1), { x: 1, y: 2.5 });
  assert.equal(wallFrame(room, 'east').angle, 90);
  const poly = [{ x: -3, y: -2.5 }, { x: 3, y: -2.5 }, { x: 3, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 2.5 }, { x: -3, y: 2.5 }];
  const r = { ...room, poly };
  assert.ok(isEdgeWall('p2') && !isEdgeWall('south'));
  assert.equal(wallFrame(r, 'p0').angle, 180); // 아래 변: 바깥은 남쪽
  assert.equal(wallFrame(r, 'p2').angle, 0);   // (3,0)→(0,0): 바깥(빈 모서리 쪽)은 북쪽
  assert.equal(wallFrame(r, 'p3').angle, 90);  // (0,0)→(0,2.5): 바깥은 동쪽
  assert.equal(wallFrame(r, 'p2').len, 3);
  assert.equal(windowBearing({ ...r, rotation: 15 }, 'p3'), 105);
});
test('비스듬한 창(n)을 지나는 햇빛과 lightReach(frame)', () => {
  const a = { x: 0, y: 0 }, b = { x: 0, y: 2 }, n = { x: 1, y: 0 }; // x=0 면의 창, 바깥은 +x
  const o = { a, b, sill: .5, top: 1.5, n };
  assert.equal(sunReaches({ x: -1, y: 1, z: 0 }, { x: .8, y: 0, z: .6 }, [o]), true);  // 창 높이(0.75)를 지남
  assert.equal(sunReaches({ x: -1, y: 5, z: 0 }, { x: .8, y: 0, z: .6 }, [o]), false); // 창 옆
  assert.equal(sunReaches({ x: -1, y: 1, z: 0 }, { x: -.8, y: 0, z: .6 }, [o]), false); // 해가 창 뒤쪽
  const frame = { mid: { x: 0, y: 1 }, angle: 90, len: 2 }, r = lightReach('p3', { x: 0, y: 0 }, { x: 0, y: 2 }, 0, 1, 90, 45, 6, 5, frame);
  assert.ok(r.reach > .9 && r.reach < 1.1 && r.capped === false); // 해가 동쪽(90°)·고도 45°: 윗변 1m 높이 → 방 안으로 1m
});
