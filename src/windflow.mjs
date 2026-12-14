// 03 방 안 3D 바람 줄기: 바람 받는 창으로 들어온 공기가 반대쪽 창으로 빠지거나(맞통풍),
// 반대쪽 창이 없으면 방 안쪽으로 들어갔다가 같은 창 위쪽으로 되돌아 나가는(한쪽 환기) 경로를 만든다. 좌표는 방 기준(m, z 위).
// ponytail: 실내 기류를 푼 것이 아니라 그럴듯한 곡선 경로다. 가구·문·실내 압력은 무시한다.
import { direction, WALLS } from './geometry.mjs';

// windows: [{wall, width, height, sill, center:{x,y}}], from: 바람이 불어오는 쪽 단위벡터(방 기준), speeds: 창마다 창 높이 바람(m/s).
export function flowSetup(windows, from, speeds) {
  const cos = windows.map(w => { const n = direction(WALLS[w.wall]); return n.x * from.x + n.y * from.y; });
  return {
    inlets: windows.map((w, i) => ({ i, cos: cos[i], speed: speeds[i] || 0 })).filter(x => x.cos > .17 && x.speed > 0),
    outlets: windows.map((w, i) => i).filter(i => cos[i] < -.17)
  };
}

const onWindow = (win, u, v) => {
  const t = direction(WALLS[win.wall] + 90);
  return { x: win.center.x + t.x * (u - .5) * win.width, y: win.center.y + t.y * (u - .5) * win.width, z: win.sill + v * win.height };
};
const bezier = (a, c, b, n) => Array.from({ length: n + 1 }, (_, j) => {
  const t = j / n, s = 1 - t;
  return { x: s * s * a.x + 2 * s * t * c.x + t * t * b.x, y: s * s * a.y + 2 * s * t * c.y + t * t * b.y, z: s * s * a.z + 2 * s * t * c.z + t * t * b.z };
});

// 입자 하나의 경로(점 목록). half = {W, D, H}: 방 반폭·반깊이·천장 높이. rand: () => [0, 1).
export function particlePath(windows, inlet, outlets, from, half, rand = Math.random) {
  const win = windows[inlet.i], jitter = (rand() - .5) * .4; // 풍향 ±11° 흔들림
  const travel = { x: -from.x * Math.cos(jitter) + from.y * Math.sin(jitter), y: -from.y * Math.cos(jitter) - from.x * Math.sin(jitter) };
  const clamp = p => ({ x: Math.max(-half.W + .15, Math.min(half.W - .15, p.x)), y: Math.max(-half.D + .15, Math.min(half.D - .15, p.y)), z: Math.max(.1, Math.min(half.H - .1, p.z)) });
  const start = onWindow(win, .08 + rand() * .84, .1 + rand() * .8);
  if (outlets.length) {
    const out = windows[outlets[Math.floor(rand() * outlets.length)]], end = onWindow(out, .08 + rand() * .84, .1 + rand() * .8);
    const reach = Math.hypot(end.x - start.x, end.y - start.y) * .6;
    const control = clamp({ x: start.x + travel.x * reach, y: start.y + travel.y * reach, z: (start.z + end.z) / 2 + (rand() - .5) * .6 });
    return bezier(start, control, end, 18);
  }
  // 한쪽 환기: 아래쪽으로 들어와 안쪽에서 돌아 위쪽으로 나간다.
  const depth = 1.2 + rand() * 1.8, low = { ...start, z: win.sill + (.1 + rand() * .4) * win.height };
  const turn = clamp({ x: low.x + travel.x * depth, y: low.y + travel.y * depth, z: .5 + rand() * .7 });
  const exit = onWindow(win, .08 + rand() * .84, .65 + rand() * .3);
  const c1 = clamp({ x: low.x + travel.x * depth * .7, y: low.y + travel.y * depth * .7, z: low.z });
  const c2 = clamp({ x: turn.x + (exit.x - turn.x) * .3, y: turn.y + (exit.y - turn.y) * .3, z: exit.z + .4 });
  return [...bezier(low, c1, turn, 10), ...bezier(turn, c2, exit, 10).slice(1)];
}

// 경로 위 거리 s의 점(경로 누적 길이 lens와 함께).
export function lengths(points) {
  const lens = [0];
  for (let i = 1; i < points.length; i++) lens.push(lens[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y, points[i].z - points[i - 1].z));
  return lens;
}
export function pointAt(points, lens, s) {
  if (s <= 0) return points[0];
  let i = 1;
  while (i < lens.length - 1 && lens[i] < s) i++;
  const a = points[i - 1], b = points[i], t = Math.min(1, (s - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}
