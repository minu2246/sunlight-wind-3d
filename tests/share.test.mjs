import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeShare, decodeShare } from '../src/share.mjs';

test('공유 링크 상태를 담고 그대로 되살린다', () => {
  const settings = { rotation: '-35', floor: '7', minute: '600', date: '2026-12-22', selectedWindow: 1,
    windows: [{ wall: 'south', width: 1.8, height: 1.2, sill: .9, offset: .123 }, { wall: 'east', width: 1, height: 1, sill: 1, offset: 0 }] };
  const code = encodeShare({ place: { name: '대전 서구 관저동 1618-6', lat: 36.2996, lon: 127.3458, pnu: '3017011600116180006' }, home: { x: 1.234, y: -5.67 }, anchor: null, settings });
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const s = decodeShare(code);
  assert.equal(s.place.name, '대전 서구 관저동 1618-6');
  assert.equal(s.place.pnu, '3017011600116180006');
  assert.deepEqual(s.home, { x: 1.2, y: -5.7 });
  assert.equal(s.anchor, null);
  assert.equal(s.settings.rotation, -35);
  assert.equal(s.settings.floor, 7);
  assert.equal(s.settings.windows[0].offset, .12);
  assert.equal(s.settings.windows[1].wall, 'east');
});

test('잘못되거나 범위를 벗어난 링크 값은 버린다', () => {
  assert.equal(decodeShare('!!!'), null);
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(decodeShare(enc({ v: 1, p: { lat: 200, lon: 0 } })), null);
  const s = decodeShare(enc({ v: 1, p: { lat: 36, lon: 127, pnu: 'x' }, s: { floor: 999, date: 'bad', windows: [{ wall: 'up' }, { wall: 'north', width: 99 }] } }));
  assert.equal(s.place.pnu, undefined);
  assert.equal(s.settings.floor, undefined);
  assert.equal(s.settings.date, undefined);
  assert.deepEqual(s.settings.windows, [{ wall: 'north', width: 1.8, height: 1.2, sill: .9, offset: 0 }]);
});
