import test from 'node:test';
import assert from 'node:assert/strict';
import { furnitureBox, keepInside, sanitizeFurniture } from '../src/furniture.mjs';

test('가구 상자·방 안으로 끌어오기·값 검사', () => {
  assert.deepEqual(furnitureBox({ type: 'desk', x: 0, y: 0, rot: 90 }), { x0: -.3, x1: .3, y0: -.6, y1: .6, h: .75 });
  assert.deepEqual(keepInside({ type: 'bed2', x: 5, y: -9, rot: 0 }, 6, 5), { type: 'bed2', x: 2.25, y: -1.5, rot: 0 });
  assert.deepEqual(sanitizeFurniture([{ type: 'bed1', x: 1, y: 2, rot: 45 }, { type: 'rocket', x: 0, y: 0 }, { type: 'sofa', x: 'a', y: 0 }]), [{ type: 'bed1', x: 1, y: 2, rot: 0 }]);
});

test('가구 부품: 윗면 하나 이상, 가구 범위 안, 회전 반영', async () => {
  const { FURNITURE, furnitureParts } = await import('../src/furniture.mjs');
  const { rayHitsBox } = await import('../src/geometry.mjs');
  for (const type of Object.keys(FURNITURE)) for (const rot of [0, 90]) {
    const item = { type, x: 1, y: -1, rot }, b = furnitureBox(item), parts = furnitureParts(item);
    assert.ok(parts.some(p => p.main), type);
    for (const p of parts) assert.ok(p.x0 >= b.x0 - .04 && p.x1 <= b.x1 + .04 && p.y0 >= b.y0 - .04 && p.y1 <= b.y1 + .04 && p.h <= b.h + 1e-9, type);
  }
  // 책상 다리 사이(상판 아래)로는 시선이 지나고, 상판은 막는다
  const desk = furnitureParts({ type: 'desk', x: 0, y: 0, rot: 0 });
  assert.equal(desk.some(p => rayHitsBox({ x: -2, y: 0, z: .3 }, { x: 1, y: 0, z: 0 }, p)), false);
  assert.ok(desk.some(p => rayHitsBox({ x: -2, y: 0, z: .735 }, { x: 1, y: 0, z: 0 }, p)));
});
