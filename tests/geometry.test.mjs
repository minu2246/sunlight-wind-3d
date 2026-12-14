import test from 'node:test';
import assert from 'node:assert/strict';
import { windowBearing, directSunAt, rectangle, firstBuildingHit } from '../src/geometry.mjs';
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
