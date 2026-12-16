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
  assert.equal(s.settings.roomWidth, 6); // 예전 링크(방 크기 없음)는 기본값
  assert.deepEqual(s.settings.furniture, []);
});

test('공유 링크에 방 크기·가구를 담는다', () => {
  const settings = { roomWidth: 8, roomDepth: 4, furniture: [{ type: 'bed2', x: 1.234, y: -.5, rot: 90 }], rotation: 0, floor: 3, minute: 720, date: '2026-12-22', selectedWindow: 0,
    windows: [{ wall: 'south', width: 1.8, height: 1.2, sill: .9, offset: 0 }] };
  const s = decodeShare(encodeShare({ place: { name: 'x', lat: 36, lon: 127 }, home: null, anchor: null, settings }));
  assert.equal(s.settings.roomWidth, 8);
  assert.equal(s.settings.roomDepth, 4);
  assert.deepEqual(s.settings.furniture, [{ type: 'bed2', x: 1.23, y: -.5, rot: 90 }]);
});

test('잘못되거나 범위를 벗어난 링크 값은 버린다', () => {
  assert.equal(decodeShare('!!!'), null);
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(decodeShare(enc({ v: 1, p: { lat: 200, lon: 0 } })), null);
  const s = decodeShare(enc({ v: 1, p: { lat: 36, lon: 127, pnu: 'x' }, s: { floor: 999, date: 'bad', windows: [{ wall: 'up' }, { wall: 'north', width: 99 }] } }));
  assert.equal(s.place.pnu, undefined);
  assert.equal(s.settings.floor, undefined);
  assert.equal(s.settings.date, undefined);
  assert.deepEqual(s.settings.windows, [{ wall: 'north', width: 1.8, height: 1.2, sill: .9, offset: 0, awning: null }]);
  assert.equal(s.settings.floorHeight, undefined); // 예전 링크는 층고 없음 → 앱이 기본 2.8m로 연다
});

test('공유 링크에 층고와 창문 차양을 담고 범위를 맞춘다', () => {
  const settings = { floorHeight: 3.2, rotation: 0, floor: 3, minute: 720, date: '2026-12-22', selectedWindow: 0,
    windows: [{ wall: 'south', width: 1.8, height: 1.2, sill: .9, offset: 0, awning: { width: 2.4, depth: .9, gap: .2, thick: .15 } }, { wall: 'east', width: 1, height: 1, sill: 1, offset: 0 }] };
  const s = decodeShare(encodeShare({ place: { name: 'x', lat: 36, lon: 127 }, home: null, anchor: null, settings }));
  assert.equal(s.settings.floorHeight, 3.2);
  assert.deepEqual(s.settings.windows[0].awning, { width: 2.4, depth: .9, gap: .2, thick: .15 });
  assert.equal(s.settings.windows[1].awning, null);
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const bad = decodeShare(enc({ v: 1, p: { lat: 36, lon: 127 }, s: { floorHeight: 99, windows: [{ wall: 'south', awning: { width: 99, depth: -1 } }] } }));
  assert.equal(bad.settings.floorHeight, 4.5);
  assert.deepEqual(bad.settings.windows[0].awning, { width: 12, depth: .1, gap: .2, thick: .15 });
});
