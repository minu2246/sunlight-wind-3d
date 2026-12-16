import test from 'node:test';
import assert from 'node:assert/strict';
import { openingSun, litRuns, windowDay, unionDays, sanitizeAwning, sanitizeFloorHeight, daySamples, SUN_RULE } from '../src/windowsun.mjs';
import { rectangle } from '../src/geometry.mjs';
import { solsticeVerdict } from '../src/solar.mjs';

const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 0 };
const win = { wall: 'south', offset: 0, width: 1.8, height: 1.2, sill: .9 };
const south = { altitude: 30, azimuth: 180 };
const front = h => ({ id: 'f', name: '앞 건물', height: h, base: 0, footprint: rectangle(0, -20, 10, 6) });

test('차폐가 없으면 개구부 전체에 직사광이 든다', () => {
  const r = openingSun({ room, win, sun: south, buildings: [] });
  assert.equal(r.ratio, 1); assert.equal(r.possible, true); assert.equal(r.blockers.length, 0);
  assert.equal(litRuns(r).length, SUN_RULE.cols);
});
test('밤이나 창 뒤쪽 해는 이유를 구분한다', () => {
  assert.equal(openingSun({ room, win, sun: { altitude: -5, azimuth: 180 }, buildings: [] }).status, 'night');
  assert.equal(openingSun({ room, win, sun: { altitude: 30, azimuth: 0 }, buildings: [] }).status, 'behind');
});
test('낮은 건물이 창 아랫부분만 가리면 일부 면적만 든다', () => {
  const r = openingSun({ room, win, sun: south, buildings: [front(10)] });
  assert.ok(r.ratio > .3 && r.ratio < .45, r.ratio); assert.equal(r.status, 'lit');
  assert.equal(r.blockers[0].id, 'f'); assert.match(r.reason, /가린 것: 앞 건물/);
  // 위쪽 칸만 직사광: 3D·바닥 투영이 쓸 덩어리는 창 윗부분 높이 범위
  assert.ok(litRuns(r).every(run => run.row0 === 5 && run.row1 === 7));
});
test('높은 건물이 가리면 차단이고 차폐 건물을 알려 준다', () => {
  const r = openingSun({ room, win, sun: south, buildings: [front(40)] });
  assert.equal(r.ratio, 0); assert.equal(r.possible, false); assert.equal(r.blockers[0].share, 1); assert.match(r.reason, /앞 건물 차폐/);
});
test('높이 미상 건물은 판정 불가로 따로 센다', () => {
  const r = openingSun({ room, win, sun: south, buildings: [{ ...front(0), height: null }] });
  assert.equal(r.possible, null); assert.equal(r.blockers[0].kind, 'unknown');
});
test('차양을 달면 개구부 윗부분이 가려지고 원인이 차양으로 나온다', () => {
  const sun = { altitude: 45, azimuth: 180 };
  const r = openingSun({ room, win: { ...win, awning: sanitizeAwning({ width: 3, depth: 1, gap: 0, thick: .1 }) }, sun, buildings: [] });
  assert.ok(Math.abs(r.ratio - .125) < 1e-9, r.ratio); assert.equal(r.blockers[0].kind, 'awning');
  assert.equal(openingSun({ room, win, sun, buildings: [] }).ratio, 1);
});
test('층고가 높으면 같은 층수의 창문이 더 높이 있어 건물을 넘는다', () => {
  const args = { room, win, sun: south, buildings: [front(16)], floor: 3 };
  assert.equal(openingSun({ ...args, floorHeight: 2.2 }).possible, false);
  assert.equal(openingSun({ ...args, floorHeight: 3.2 }).possible, true);
});
test('차양·층고 입력은 범위로 맞춘다', () => {
  assert.equal(sanitizeAwning(null), null);
  assert.deepEqual(sanitizeAwning({ width: 99, depth: -1, gap: 'x', thick: 1 }), { width: 12, depth: .1, gap: .2, thick: .6 });
  assert.equal(sanitizeFloorHeight(9), 4.5); assert.equal(sanitizeFloorHeight(''), 2.2);
});
const site = { latitude: 37.5665, longitude: 126.978 };
test('하루 구간과 합계, 방 전체는 합집합으로 겹친 시간을 한 번만 센다', () => {
  const ctx = { date: '2026-06-21', site, step: 5, room, floor: 1, buildings: [] };
  const s = windowDay({ ...ctx, win }), e = windowDay({ ...ctx, win: { ...win, wall: 'east' } }), w = windowDay({ ...ctx, win: { ...win, wall: 'west' } });
  assert.ok(s.total > 300 && s.intervals.length === 1 && s.intervals[0].start < s.intervals[0].end);
  const both = unionDays([e, w]); assert.ok(both.total <= e.total + w.total && both.total >= Math.max(e.total, w.total));
  assert.equal(unionDays([s, s]).total, s.total);
  assert.equal(unionDays([s, e]).total, [...s.lit].map((v, i) => v || e.lit[i]).reduce((a, b) => a + b, 0) * 5);
});
test('하루 차폐 순위는 막힌 개구부 면적 × 시간으로 정한다', () => {
  const d = windowDay({ date: '2026-12-22', site, step: 10, room, win, floor: 1, buildings: [front(40)] });
  assert.ok(d.total < windowDay({ date: '2026-12-22', site, step: 10, room, win, floor: 1, buildings: [] }).total); assert.equal(d.blockers[0].id, 'f'); assert.ok(d.blockers[0].minutes > 100);
});
test('동지 판정 입력 모양으로 바꿀 수 있다', () => {
  const v = solsticeVerdict(daySamples(windowDay({ date: '2026-12-22', site, step: 5, room, win, floor: 1, buildings: [] })));
  assert.equal(v.ok, true);
});
