import test from 'node:test';
import assert from 'node:assert/strict';
import { furnitureBox, keepInside, sanitizeFurniture } from '../src/furniture.mjs';

test('가구 상자·방 안으로 끌어오기·값 검사', () => {
  assert.deepEqual(furnitureBox({ type: 'desk', x: 0, y: 0, rot: 90 }), { x0: -.3, x1: .3, y0: -.6, y1: .6, h: .75 });
  assert.deepEqual(keepInside({ type: 'bed2', x: 5, y: -9, rot: 0 }, 6, 5), { type: 'bed2', x: 2.25, y: -1.5, rot: 0 });
  assert.deepEqual(sanitizeFurniture([{ type: 'bed1', x: 1, y: 2, rot: 45 }, { type: 'rocket', x: 0, y: 0 }, { type: 'sofa', x: 'a', y: 0 }]), [{ type: 'bed1', x: 1, y: 2, rot: 0 }]);
});
