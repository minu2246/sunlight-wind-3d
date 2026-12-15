import test from 'node:test';
import assert from 'node:assert/strict';
import { furnitureBox, keepInside, sanitizeFurniture } from '../src/furniture.mjs';

test('가구 상자·방 안으로 끌어오기·값 검사', () => {
  assert.deepEqual(furnitureBox({ type: 'desk', x: 0, y: 0, rot: 90 }), { x0: -.3, x1: .3, y0: -.6, y1: .6, h: .75 });
  assert.deepEqual(keepInside({ type: 'bed2', x: 5, y: -9, rot: 0 }, 6, 5), { type: 'bed2', x: 2.25, y: -1.5, rot: 0 });
  assert.deepEqual(sanitizeFurniture([{ type: 'bed1', x: 1, y: 2, rot: 100 }, { type: 'rocket', x: 0, y: 0 }, { type: 'sofa', x: 'a', y: 0 }]), [{ type: 'bed1', x: 1, y: 2, rot: 90 }]); // 45° 단위로 맞춤
});

test('가구 부품: 윗면 하나 이상, 가구 범위 안, 회전 반영', async () => {
  const { FURNITURE, furnitureParts } = await import('../src/furniture.mjs');
  const { rayHitsBox } = await import('../src/geometry.mjs');
  const { partCorners, insideFurniture } = await import('../src/furniture.mjs');
  for (const type of Object.keys(FURNITURE)) for (const rot of [0, 45, 90, 135]) {
    const item = { type, x: 1, y: -1, rot }, b = furnitureBox(item), parts = furnitureParts(item);
    assert.ok(parts.some(p => p.main), type);
    for (const p of parts) { assert.ok(p.h <= b.h + 1e-9, type); for (const c of partCorners(p)) assert.ok(c.x >= b.x0 - .06 && c.x <= b.x1 + .06 && c.y >= b.y0 - .06 && c.y <= b.y1 + .06, type + rot); }
  }
  // 45° 돌린 싱글 침대(1×2m): 감싸는 상자 2.12m, 대각선 방향 점은 안, 상자 모서리는 밖
  assert.equal(+(furnitureBox({ type: 'bed1', x: 0, y: 0, rot: 45 }).x1 * 2).toFixed(2), 2.12);
  assert.ok(insideFurniture({ type: 'bed1', x: 0, y: 0, rot: 45 }, { x: .6, y: .6 }));
  assert.ok(!insideFurniture({ type: 'bed1', x: 0, y: 0, rot: 45 }, { x: 1, y: -1 }));
  // 돌린 책상 상판도 시선을 막는다
  assert.ok(furnitureParts({ type: 'desk', x: 0, y: 0, rot: 45 }).some(p => rayHitsBox({ x: -2, y: 0, z: .735 }, { x: 1, y: 0, z: 0 }, p)));
  // 식탁 다리 사이(상판 아래)로는 시선이 지나고, 상판은 막는다(책상은 서랍장이 있어 막힘)
  const desk = furnitureParts({ type: 'table', x: 0, y: 0, rot: 0 });
  assert.equal(desk.some(p => rayHitsBox({ x: -2, y: 0, z: .3 }, { x: 1, y: 0, z: 0 }, p)), false);
  assert.ok(desk.some(p => rayHitsBox({ x: -2, y: 0, z: .735 }, { x: 1, y: 0, z: 0 }, p)));
});

test('new furniture goes to a free spot instead of stacking', async () => {
  const { freeSpot, furnitureBox } = await import('../src/furniture.mjs');
  const list = [];
  for (let i = 0; i < 3; i++) list.push(freeSpot('bed1', list, 6, 5));
  const boxes = list.map(furnitureBox);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert.ok(!(a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.y0 < b.y1 - 1e-9 && b.y0 < a.y1 - 1e-9), `beds ${i} and ${j} overlap`);
  }
});

test('custom furniture size scales parts and survives sanitize', async () => {
  const { furnitureParts, sanitizeFurniture, sizeOf } = await import('../src/furniture.mjs');
  for (const type of ['wardrobe', 'plant', 'bed1']) {
    const item = { type, x: 0, y: 0, rot: 0, w: 1.6, d: .7, h: 1.4 }, ps = furnitureParts(item);
    assert.ok(Math.abs(Math.max(...ps.map(p => p.h)) - 1.4) < 1e-9, `${type} height`);
    const k = type === 'plant' ? 1.2 : 1; // 화분 잎은 원래도 화분 칸 밖으로 조금 나온다
    assert.ok(ps.every(p => p.x0 >= -.8 * k - .06 && p.x1 <= .8 * k + .06 && p.y0 >= -.35 * k - .06 && p.y1 <= .35 * k + .06), `${type} footprint`);
  }
  const [f] = sanitizeFurniture([{ type: 'desk', x: 0, y: 0, rot: 0, w: 9, h: 'x' }]);
  assert.deepEqual(sizeOf(f), { w: 4, d: .6, h: .75 });
});
