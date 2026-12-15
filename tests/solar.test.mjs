import test from 'node:test';
import assert from 'node:assert/strict';
import { solsticeVerdict } from '../src/solar.mjs';

// 5분 표본으로 하루를 만든다: on(minute)이 true면 직사광.
const day = (on, unknown = () => false) => ({ stepMinutes: 5, samples: Array.from({ length: 289 }, (_, i) => ({ minute: i * 5, active: on(i * 5), unknown: unknown(i * 5) })) });

test('동지 일조 기준: 9~15시 연속 2시간 또는 8~16시 합계 4시간', () => {
  assert.deepEqual(solsticeVerdict(day(m => m >= 600 && m < 720)), { continuous: 120, total: 120, ok: true, unknown: false }); // 10~12시 연속 2시간
  assert.equal(solsticeVerdict(day(m => m >= 600 && m < 715)).ok, false); // 1시간 55분
  // 연속 2시간은 9~15시 안에서만 센다: 7~9시 + 15~17시 → 연속 0, 합계(8~9, 15~16) 2시간 → 미달
  const edge = solsticeVerdict(day(m => (m >= 420 && m < 540) || (m >= 900 && m < 1020)));
  assert.equal(edge.continuous, 0); assert.equal(edge.total, 120); assert.equal(edge.ok, false);
  // 한 시간씩 끊겨도 8~16시 합계 4시간이면 충족
  assert.equal(solsticeVerdict(day(m => [8, 10, 12, 14].includes(Math.floor(m / 60)))).ok, true);
  assert.equal(solsticeVerdict(day(() => false, m => m === 700)).unknown, true);
});
