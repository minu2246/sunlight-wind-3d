import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRooms, doorsOf } from '../src/rooms.mjs';
import { sanitizeWall, wallBoxes } from '../src/walls.mjs';
import { recommendVentilation } from '../src/vent-forecast.mjs';

const W = 6, D = 5, H = 2.8;
// 방 가운데를 가로로 가르는 벽(길이 = 방 가로). door가 있으면 가운데에서 문 자리를 비운다.
const divider = (doorState, extra = {}) => sanitizeWall({ x: 0, y: 0, len: 6, thick: .12, rot: 0, doorState, ...extra });
const rooms = walls => buildRooms({ W, D, boxes: wallBoxes(walls, H), doors: doorsOf(walls) });

test('벽이 없으면 방 하나', () => {
  const r = rooms([]);
  assert.equal(r.count, 1);
  assert.equal(r.windowRoom({ x: 0, y: 2.5 }), r.windowRoom({ x: 0, y: -2.5 }));
});

test('방을 가로지르는 벽이 있으면 방 둘, 문이 없으면 이어지지 않는다', () => {
  const r = rooms([divider()]);
  assert.equal(r.count, 2);
  const n = r.windowRoom({ x: 0, y: 2.5 }), s = r.windowRoom({ x: 0, y: -2.5 });
  assert.ok(n >= 0 && s >= 0 && n !== s);
  assert.equal(r.connected(n, s), false);
});

test('열린 문은 두 방을 잇고 닫힌 문은 잇지 않는다', () => {
  const open = rooms([divider('open')]), closed = rooms([divider('closed')]);
  assert.equal(open.count, 2);
  assert.equal(closed.count, 2);
  const ids = r => [r.windowRoom({ x: 0, y: 2.5 }), r.windowRoom({ x: 0, y: -2.5 })];
  assert.equal(open.connected(...ids(open)), true);
  assert.equal(closed.connected(...ids(closed)), false);
  const [door] = open.route(...ids(open));
  assert.ok(Math.abs(door.x) < .01 && Math.abs(door.y) < .01);
});

test('방 셋: 두 문을 거쳐야 닿는 방까지 경로가 이어진다', () => {
  const walls = [divider('open', { y: 1 }), divider('open', { y: -1, doorPos: 1.5 })];
  const r = rooms(walls), top = r.windowRoom({ x: 0, y: 2.4 }), mid = r.windowRoom({ x: 0, y: 0 }), bottom = r.windowRoom({ x: 0, y: -2.4 });
  assert.equal(r.count, 3);
  assert.equal(new Set([top, mid, bottom]).size, 3);
  assert.equal(r.route(top, bottom).length, 2);
  // 가운데 방의 문 하나만 닫으면 위·아래는 끊긴다
  const cut = rooms([divider('open', { y: 1 }), divider('closed', { y: -1, doorPos: 1.5 })]);
  assert.equal(cut.connected(cut.windowRoom({ x: 0, y: 2.4 }), cut.windowRoom({ x: 0, y: -2.4 })), false);
});

test('동·서 벽의 창도 위치로 방이 정해진다', () => {
  const r = rooms([divider('closed')]);
  assert.notEqual(r.windowRoom({ x: 3, y: 1.5 }), r.windowRoom({ x: 3, y: -1.5 }));
});

test('문 좌표는 벽 각도를 따른다', () => {
  const [d] = doorsOf([sanitizeWall({ x: 1, y: 0, len: 3, rot: 90, doorState: 'open', doorPos: .5 })]);
  assert.ok(Math.abs(d.x - 1) < 1e-9 && Math.abs(d.y + .5) < 1e-9 && d.open);
});

test('문 값은 범위로 맞추고 문이 없으면 필드가 없다', () => {
  assert.equal('doorState' in sanitizeWall({ len: 2 }), false);
  assert.equal('doorState' in sanitizeWall({ len: .5, doorState: 'open' }), false);
  const w = sanitizeWall({ len: 2, doorState: 'open', doorW: 9, doorPos: 9 });
  assert.deepEqual([w.doorW, w.doorPos], [.9, .55]); // 문 폭은 0.9m 고정(벽이 짧으면 벽 길이 - 0.1)
  const mid = sanitizeWall({ len: 3, doorState: 'open', doorW: .9 });
  assert.equal(wallBoxes([mid], H).length, 3);
  assert.equal(wallBoxes([{ ...mid, doorState: 'closed' }], H).length, 4);
  assert.equal(wallBoxes([w], H).length, 2); // 문이 벽 끝에 닿으면 그쪽 벽은 없다
  assert.equal(wallBoxes([sanitizeWall({})], H).length, 1);
});

test('환기 추천: 이어진 방의 창만 출구로 쓴다', () => {
  const hour = { time: '2026-12-16T10:00', wind_direction_10m: 180, wind_speed_10m: 3, wind_gusts_10m: 5, precipitation_probability: 0, temperature_2m: 10, pm25: 10, pm10: 20 };
  const wins = [{ id: 's', bearing: 180, width: 1.8, room: 0 }, { id: 'n', bearing: 0, width: 1.2, room: 1 }];
  const opt = { now: '2026-12-16T09:00', goal: 'cross' };
  assert.equal(recommendVentilation([hour], wins, { ...opt, connected: () => false }).best[0].outlet, undefined);
  assert.equal(recommendVentilation([hour], wins, { ...opt, connected: () => true }).best[0].outlet.id, 'n');
});

test('문 열리는 쪽 뒤집기·방 이름·방 목록', async () => {
  const { sanitizeRoomNames } = await import('../src/walls.mjs');
  assert.equal(sanitizeWall({ len: 2, doorState: 'open', doorFlip: '1' }).doorFlip, true);
  assert.equal(sanitizeWall({ len: 2, doorState: 'open' }).doorFlip, undefined);
  assert.equal(sanitizeWall({ len: 2, doorFlip: true }).doorFlip, undefined); // 문이 없으면 버린다
  assert.deepEqual(sanitizeRoomNames([{ x: 1, y: 2, name: ' 안방 ', use: '침실' }, { x: 0, y: 0, name: '', use: '없음' }]), [{ x: 1, y: 2, name: '안방', use: '침실' }]);
  const wall = { x: 0, y: 0, rot: 90, len: 5, thick: .25, doorState: 'closed', doorW: .9, doorPos: 0 };
  const r = buildRooms({ W: 6, D: 5, boxes: wallBoxes([wall], 2.5), doors: doorsOf([wall]) });
  assert.equal(r.list.length, 2);
  assert.ok(r.list[0].area + r.list[1].area > 26 && r.list[0].area + r.list[1].area < 30); // 벽 자리를 뺀 넓이
  assert.ok(r.list.every(e => r.labelAt(e.x, e.y) === e.id)); // 대표 점은 그 방 안에 있다
});
