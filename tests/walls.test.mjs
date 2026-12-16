import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeWall, sanitizeWalls, wallBoxes, MAX_WALLS } from '../src/walls.mjs';
import { encodeShare, decodeShare } from '../src/share.mjs';
import { floorExposure } from '../src/sun-workspace.mjs';

test('벽 값은 범위로 맞추고 이상한 값은 기본값', () => {
  assert.deepEqual(sanitizeWall({}), { x: 0, y: 0, len: 2, thick: .12, rot: 0 });
  const w = sanitizeWall({ x: 99, y: -99, len: 100, thick: 0, rot: 400 }, { x: 3, y: 2 });
  assert.deepEqual(w, { x: 3, y: -2, len: 12, thick: .05, rot: 180 });
  assert.equal(sanitizeWall({ len: 'abc' }).len, 2);
});

test('목록은 배열만 받고 최대 개수를 넘기지 않는다', () => {
  assert.deepEqual(sanitizeWalls(undefined), []);
  assert.deepEqual(sanitizeWalls('x'), []);
  assert.equal(sanitizeWalls(Array.from({ length: 20 }, () => ({}))).length, MAX_WALLS);
});

test('벽 상자는 가구 부품과 같은 회전 형식', () => {
  const [b] = wallBoxes([{ x: 1, y: -1, len: 3, thick: .2, rot: 90 }], 2.8);
  assert.deepEqual([b.x0, b.x1, b.y0, b.y1, b.cx, b.cy, b.rot, b.h], [-1.5, 1.5, -.1, .1, 1, -1, 90, 2.8]);
  assert.deepEqual(wallBoxes(undefined, 2.8), []);
});

test('벽이 햇빛을 가리면 바닥 누적이 줄어든다', () => {
  const opening = { wall: 'south', a: { x: -1, y: -2 }, b: { x: 1, y: -2 }, sill: .9, top: 2.1 };
  const sample = { toSun: { x: 0, y: -1, z: .5 }, openings: [opening] };
  const sum = r => r.minutes.reduce((a, b) => a + b);
  const open = sum(floorExposure(4, 4, [sample], [], .5));
  const wall = sum(floorExposure(4, 4, [sample], wallBoxes([{ x: 0, y: -1.5, len: 3, thick: .2, rot: 0 }], 2.8), .5));
  assert.ok(open > 0 && wall < open);
});

test('공유 링크에 벽 조각이 실리고 예전 링크는 벽 없음', () => {
  const state = { place: { name: '집', lat: 37.5, lon: 127 }, home: { x: 0, y: 0 }, anchor: { x: 0, y: 0 },
    settings: { roomWidth: 6, roomDepth: 5, furniture: [], windows: [], walls: [{ x: 1, y: 1, len: 2, thick: .1, rot: 45 }, { x: 99, len: 1 }] } };
  const back = decodeShare(encodeShare(state));
  assert.equal(back.settings.walls.length, 2);
  assert.deepEqual(back.settings.walls[0], { x: 1, y: 1, len: 2, thick: .1, rot: 45 });
  const none = decodeShare(encodeShare({ ...state, settings: { ...state.settings, walls: [] } }));
  assert.equal(none.settings.walls, undefined);
});

test('창 열림 비율이 공유 링크에 실린다(1이면 생략)', () => {
  const win = (extra = {}) => ({ wall: 'south', width: 1.8, height: 1.2, sill: .9, offset: 0, ...extra });
  const state = ws => ({ place: { name: '집', lat: 37.5, lon: 127 }, home: { x: 0, y: 0 }, anchor: { x: 0, y: 0 }, settings: { roomWidth: 6, roomDepth: 5, furniture: [], windows: ws } });
  const back = decodeShare(encodeShare(state([win({ openRatio: .4 }), win(), win({ openRatio: 0 })]))).settings.windows;
  assert.equal(back[0].openRatio, .4);
  assert.equal(back[1].openRatio, undefined);
  assert.equal(back[2].openRatio, 0);
});

import { sanitizeNotch, notchBox } from '../src/walls.mjs';

test('ㄱ자 막힌 모서리: 기본값·범위·네 모서리 위치', () => {
  assert.deepEqual(sanitizeNotch(undefined, 6, 5), { corner: 'ne', w: 1.95, d: 1.63 });
  assert.deepEqual(sanitizeNotch({ corner: 'zz', w: 99, d: 0 }, 6, 5), { corner: 'ne', w: 5.5, d: .5 });
  const at = corner => { const b = notchBox({ corner, w: 2, d: 1 }, 6, 5, 2.8); return [b.x0, b.x1, b.y0, b.y1]; };
  assert.deepEqual(at('ne'), [1, 3, 1.5, 2.5]);
  assert.deepEqual(at('nw'), [-3, -1, 1.5, 2.5]);
  assert.deepEqual(at('se'), [1, 3, -2.5, -1.5]);
  assert.deepEqual(at('sw'), [-3, -1, -2.5, -1.5]);
});

test('공유 링크에 막힌 모서리가 ㄱ자일 때만 실린다', () => {
  const st = (shape, notch, notches) => ({ place: { name: '집', lat: 37.5, lon: 127 }, home: { x: 0, y: 0 }, anchor: { x: 0, y: 0 },
    settings: { roomWidth: 6, roomDepth: 5, furniture: [], windows: [], roomShape: shape, notch, notches } });
  const one = { corner: 'sw', w: 2, d: 1 };
  assert.deepEqual(decodeShare(encodeShare(st('l', one))).settings.notches, [one]); // 예전 형식(notch 하나)도 읽는다
  assert.equal(decodeShare(encodeShare(st('rectangle', one))).settings.notches, undefined);
});

import { sanitizeNotches, notchBoxes, touchesBox } from '../src/walls.mjs';

test('막힌 모서리는 모서리마다 하나, 최대 4개', () => {
  assert.deepEqual(sanitizeNotches(undefined, 6, 5), []);
  const list = sanitizeNotches([{ corner: 'ne' }, { corner: 'ne', w: 1 }, { corner: 'sw' }, { corner: 'nw' }, { corner: 'se' }, { corner: 'x' }], 6, 5);
  assert.deepEqual(list.map(n => n.corner), ['ne', 'sw', 'nw', 'se']);
});

test('모서리 두 개를 막으면 ㄷ자·Z자 같은 바깥 윤곽의 상자가 나온다', () => {
  const boxes = notchBoxes([{ corner: 'ne', w: 2, d: 2 }, { corner: 'sw', w: 1, d: 1 }], 6, 5, 2.8);
  assert.equal(boxes.length, 2);
  assert.deepEqual([boxes[0].x0, boxes[0].x1, boxes[0].y0, boxes[0].y1], [1, 3, .5, 2.5]);
  assert.deepEqual([boxes[1].x0, boxes[1].x1, boxes[1].y0, boxes[1].y1], [-3, -2, -2.5, -1.5]);
});

test('막힌 모서리에 걸린 창문을 찾는다', () => {
  const boxes = notchBoxes([{ corner: 'ne', w: 2, d: 2 }], 6, 5, 2.8);
  assert.equal(touchesBox([{ x: 2, y: 2.5 }], boxes), true);   // 북쪽 벽, 막힌 구간
  assert.equal(touchesBox([{ x: -1, y: 2.5 }], boxes), false); // 북쪽 벽, 열린 구간
  assert.equal(touchesBox([{ x: 3, y: 1 }], boxes), true);     // 동쪽 벽, 막힌 구간
  assert.equal(touchesBox([{ x: 3, y: -1 }], boxes), false);
});

import { sanitizePoly, defaultPoly, polyBlocks, polyEdges } from '../src/walls.mjs';
test('자유 윤곽: 꼭짓점은 범위·개수를 맞추고 너무 작으면 기본 모양', () => {
  assert.deepEqual(sanitizePoly([], 6, 5), defaultPoly(6, 5));
  assert.deepEqual(sanitizePoly([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: .5 }], 6, 5), defaultPoly(6, 5)); // 넓이 1㎡ 미만
  const p = sanitizePoly([{ x: -9, y: -9 }, { x: 9, y: -9 }, { x: 9, y: 9 }, { x: -9, y: 9 }], 6, 5);
  assert.deepEqual(p.map(q => [q.x, q.y]), [[-3, -2.5], [3, -2.5], [3, 2.5], [-3, 2.5]]);
  assert.equal(sanitizePoly(Array.from({ length: 20 }, (_, i) => ({ x: Math.cos(i) * 2, y: Math.sin(i) * 2 })), 6, 5).length <= 12, true);
});
test('자유 윤곽: 윤곽 밖만 막고 안쪽은 비운다', () => {
  const L = defaultPoly(6, 5), blocks = polyBlocks(L, 6, 5, 2.8);
  const hit = (x, y) => blocks.some(b => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1);
  assert.equal(hit(1.6, 1.6), true);   // 북동 빈 곳은 막힘
  assert.equal(hit(-1.6, 1.6), false); // 북서(방 안)
  assert.equal(hit(1.6, -1.6), false); // 남동(방 안)
  assert.equal(polyBlocks([{ x: -3, y: -2.5 }, { x: 3, y: -2.5 }, { x: 3, y: 2.5 }, { x: -3, y: 2.5 }], 6, 5, 2.8).length, 0);
  assert.equal(polyEdges(L, 2.8).length, 6);
});

import { polyBoxes } from '../src/walls.mjs';
test('윤곽 변의 창 구멍과 바깥 열림', () => {
  const sq = [{ x: -2, y: -2 }, { x: 2, y: -2 }, { x: 2, y: 2 }, { x: -2, y: 2 }];
  const plain = polyEdges(sq, 2.8), gap = polyEdges(sq, 2.8, .1, [{ edge: 0, u0: -.5, u1: .5, z0: .9, z1: 2.1 }]);
  assert.equal(plain.length, 4);
  assert.equal(gap.length, 4 - 1 + 4); // 변 0 → 왼쪽·오른쪽·창 아래·창 위 4조각
  const sill = gap.find(b => b.z0 === 0 && b.h === .9);
  assert.ok(sill && sill.x0 === -.5 && sill.x1 === .5);
  assert.equal(polyBoxes(sq, 4, 4, 2.8, { open: true }).length, 4); // 윤곽 밖 덩어리 없음
  assert.ok(polyBoxes([{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 }, { x: -1, y: 0 }], 4, 4, 2.8).length > 4); // 막힘이면 덩어리가 있다
});
