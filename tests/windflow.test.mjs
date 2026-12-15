import test from 'node:test';
import assert from 'node:assert/strict';
import { flowSetup, particlePath, lengths, pointAt } from '../src/windflow.mjs';

const half = { W: 3, D: 2.5, H: 2.8 };
const win = (wall, center) => ({ wall, width: 1.8, height: 1.2, sill: .9, center });
const south = win('south', { x: 0, y: -2.5 }), north = win('north', { x: 0, y: 2.5 });
const inside = p => Math.abs(p.x) <= 3.001 && Math.abs(p.y) <= 2.501 && p.z >= 0 && p.z <= 2.8;

test('남풍이면 남쪽 창으로 들어와 북쪽 창으로 나가고, 경로는 방 안에 있다', () => {
  const from = { x: 0, y: -1 }; // 남쪽에서 불어옴
  const setup = flowSetup([south, north], from, [2, 0]);
  assert.deepEqual(setup.inlets.map(x => x.i), [0]);
  assert.deepEqual(setup.outlets, [1]);
  for (let n = 0; n < 20; n++) {
    const path = particlePath([south, north], setup.inlets[0], setup.outlets, from, half);
    assert.ok(Math.abs(path[0].y + 2.5) < 1e-9 && Math.abs(path.at(-1).y - 2.5) < 1e-9);
    assert.ok(path.every(inside));
  }
});

test('반대쪽 창이 없으면 같은 창으로 들어왔다 위쪽으로 나간다', () => {
  const from = { x: 0, y: -1 };
  const setup = flowSetup([south], from, [2]);
  assert.equal(setup.outlets.length, 0);
  const path = particlePath([south], setup.inlets[0], [], from, half);
  assert.ok(Math.abs(path[0].y + 2.5) < 1e-9 && Math.abs(path.at(-1).y + 2.5) < 1e-9);
  assert.ok(path.at(-1).z > path[0].z);
  assert.ok(Math.max(...path.map(p => p.y)) > -2.5 + 1); // 방 안쪽 1m 넘게 들어감
  assert.ok(path.every(inside));
  const lens = lengths(path);
  const end = pointAt(path, lens, lens.at(-1)), last = path.at(-1);
  assert.ok(['x', 'y', 'z'].every(k => Math.abs(end[k] - last[k]) < 1e-9)); // 보간 끝점 = 마지막 점(부동소수점 오차 허용)
});

test('바람길은 바깥에서 창으로 들어와 방을 지나 바깥으로 나가고, 매번 같다', async () => {
  const { streamlines, passBy } = await import('../src/windflow.mjs');
  const from = { x: 0, y: -1 };
  const setup = flowSetup([south, north], from, [2, 0]);
  const a = streamlines([south, north], setup, from, half, () => 5), b = streamlines([south, north], setup, from, half, () => 5);
  assert.equal(a.length, 5);
  const round = v => JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 1e9) / 1e9 : x); // JIT에 따라 끝자리 1ulp가 달라질 수 있다
  assert.equal(round(a), round(b));
  for (const line of a) {
    assert.ok(line.before[0].y < -2.5 && line.after.at(-1).y > 2.5); // 남쪽 바깥 → 북쪽 바깥
    assert.ok(line.inside.every(inside));
  }
  const lee = passBy(north, from); // 북쪽 창 밖을 남→북으로 지나감
  assert.ok(lee.every(([p, q]) => p.y > 2.5 && q.y > p.y));
});
