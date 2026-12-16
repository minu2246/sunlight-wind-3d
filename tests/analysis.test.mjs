import test from 'node:test';
import assert from 'node:assert/strict';
import { floorExposure } from '../src/sun-workspace.mjs';
import { ventilationForecast, recommendVentilation } from '../src/vent-forecast.mjs';

// ── 바닥 누적 직사광 ──
const opening = { wall: 'south', a: { x: -1, y: -2 }, b: { x: 1, y: -2 }, sill: .9, top: 2.1 };
const sample = { toSun: { x: 0, y: -1, z: .5 }, openings: [opening] };

test('격자 크기와 칸 수가 방 크기를 따른다', () => {
  const r = floorExposure(4, 3, [], [], .5);
  assert.deepEqual([r.cols, r.rows, r.minutes.length], [8, 6, 48]);
  assert.ok(r.minutes.every(m => m === 0));
});

test('창으로 드는 칸만 표본당 10분씩 쌓인다', () => {
  const r = floorExposure(4, 4, [sample, sample, sample], [], .5);
  const max = Math.max(...r.minutes);
  assert.equal(max, 30);
  assert.ok(r.minutes.some(m => m === 0) && r.minutes.some(m => m === 30));
});

test('가구 같은 가림 상자가 있으면 누적이 줄어든다', () => {
  const open = floorExposure(4, 4, [sample], [], .5).minutes.reduce((a, b) => a + b);
  const wall = { x0: -2, x1: 2, y0: -1.9, y1: -1.7, h: 3 };
  const blocked = floorExposure(4, 4, [sample], [wall], .5).minutes.reduce((a, b) => a + b);
  assert.ok(open > 0 && blocked < open);
});

// ── 환기 예보 가져오기 ──
const json = body => ({ ok: true, json: async () => body });

test('좌표가 잘못되면 요청 없이 거절한다', async () => {
  let called = false;
  const f = async () => { called = true; };
  for (const [a, b] of [['', 127], [null, 127], ['abc', 127], [91, 127], [37, 181]])
    await assert.rejects(ventilationForecast(a, b, f), /좌표/);
  assert.equal(called, false);
});

test('기상·대기질을 시각별로 합치고 대기질이 없으면 null', async () => {
  const hourly = { time: ['2026-12-16T10:00', '2026-12-16T11:00'], wind_direction_10m: [180, 200], wind_speed_10m: [2, 3], wind_gusts_10m: [4, 5], precipitation_probability: [0, 10], temperature_2m: [5, 6] };
  const f = async url => url.includes('air-quality') ? json({ hourly: { time: ['2026-12-16T11:00'], pm2_5: [12], pm10: [30] } }) : json({ hourly });
  const r = await ventilationForecast(37.5, 127, f);
  assert.equal(r.hours.length, 2);
  assert.equal(r.hours[0].pm25, null);
  assert.equal(r.hours[1].pm25, 12);
  assert.equal(r.hours[1].wind_speed_10m, 3);
});

test('대기질 조회가 실패해도 기상은 돌려주고, 기상이 실패하면 오류', async () => {
  const hourly = { time: ['t'], wind_direction_10m: [0], wind_speed_10m: [1], wind_gusts_10m: [1], precipitation_probability: [0], temperature_2m: [1] };
  const ok = await ventilationForecast(37, 127, async url => url.includes('air-quality') ? { ok: false } : json({ hourly }));
  assert.equal(ok.hours[0].pm10, null);
  await assert.rejects(ventilationForecast(37, 127, async () => ({ ok: false })), /기상/);
});

// ── 환기 추천 ──
const hour = (time, o = {}) => ({ time, wind_direction_10m: 180, wind_speed_10m: 3, wind_gusts_10m: 5, precipitation_probability: 0, temperature_2m: 10, pm25: 10, pm10: 20, ...o });
const windows = [{ id: 's', bearing: 180, width: 1.8 }, { id: 'n', bearing: 0, width: 1.2 }];
const opt = { now: '2026-12-16T09:00', goal: 'cross' };

test('남풍이면 남쪽 창이 들이고 북쪽 창이 내보낸다', () => {
  const r = recommendVentilation([hour('2026-12-16T10:00')], windows, opt);
  assert.equal(r.best.length, 1);
  assert.equal(r.best[0].inlet.id, 's');
  assert.equal(r.best[0].outlet.id, 'n');
});

test('지난 시각, 약한 바람, 돌풍, 비, 나쁜 공기는 제외', () => {
  const hours = [hour('2026-12-16T08:00'), hour('2026-12-16T10:00', { wind_speed_10m: .3 }), hour('2026-12-16T11:00', { wind_gusts_10m: 20 }),
    hour('2026-12-16T12:00', { precipitation_probability: 80 }), hour('2026-12-16T13:00', { pm25: 60 }), hour('2026-12-16T14:00', { pm10: 200 })];
  assert.equal(recommendVentilation(hours, windows, opt).best.length, 0);
});

test('값이 비면 추천하지 않고 빠진 시간 수를 센다', () => {
  const r = recommendVentilation([hour('2026-12-16T10:00', { pm25: null }), hour('2026-12-16T11:00')], windows, opt);
  assert.equal(r.missing, 1);
  assert.equal(r.best.length, 1);
});

test('바람을 받는 창이 없으면 추천하지 않는다', () => {
  assert.equal(recommendVentilation([hour('2026-12-16T10:00')], [{ id: 'n', bearing: 0, width: 1 }], opt).best.length, 0);
});

test('목표에 따라 순서가 달라진다(공기: 미세먼지 낮은 시간, 시원함: 낮은 기온)', () => {
  const hours = [hour('2026-12-16T10:00', { pm25: 30, temperature_2m: 5 }), hour('2026-12-16T11:00', { pm25: 5, temperature_2m: 15 })];
  assert.equal(recommendVentilation(hours, windows, { ...opt, goal: 'air' }).best[0].hour.time, '2026-12-16T11:00');
  assert.equal(recommendVentilation(hours, windows, { ...opt, goal: 'cool' }).best[0].hour.time, '2026-12-16T10:00');
});

test('최대 3개만 돌려준다', () => {
  const hours = ['10', '11', '12', '13', '14'].map(h => hour(`2026-12-16T${h}:00`));
  assert.equal(recommendVentilation(hours, windows, opt).best.length, 3);
});

test('닫힌 문으로 나뉜 방의 반대편 창은 출구로 쓰지 않는다', () => {
  const split = [{ id: 's', bearing: 180, width: 1.8, zone: 'S' }, { id: 'n', bearing: 0, width: 1.2, zone: 'N' }];
  const r = recommendVentilation([hour('2026-12-16T10:00')], split, opt);
  assert.equal(r.best[0].inlet.id, 's');
  assert.equal(r.best[0].outlet, undefined);
  const same = recommendVentilation([hour('2026-12-16T10:00')], split.map(w => ({ ...w, zone: 'S' })), opt);
  assert.equal(same.best[0].outlet.id, 'n');
});

test('열림 폭이 좁은 창은 들이는 창으로 덜 뽑힌다', () => {
  const two = [{ id: 'a', bearing: 180, width: .2 }, { id: 'b', bearing: 180, width: 1.8 }];
  assert.equal(recommendVentilation([hour('2026-12-16T10:00')], two, opt).best[0].inlet.id, 'b');
});
