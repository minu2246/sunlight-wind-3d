// 사용자가 직접 놓는 벽 조각. 방 가운데 기준 좌표(m)·길이·두께·각도(시계 방향)로 두고,
// 가구 부품과 같은 상자(cx, cy, rot)로 바꿔 3D·평면도·햇빛 차폐 계산이 그대로 쓴다.
export const MAX_WALLS = 8;
const num = (v, min, max, fallback) => { v = Number(v); return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback; };
const r2 = v => Math.round(v * 100) / 100;

// 벽 조각에는 문을 하나 달 수 있다: doorState 'open'(열림)·'closed'(닫힘), doorW(문 폭), doorPos(벽 가운데에서 문 가운데까지 m).
// 문이 없으면 이 필드들은 아예 없다(예전 저장·공유와 같은 모양).
export const DOOR_STATES = ['open', 'closed'];
export function sanitizeWall(w, half = { x: 6, y: 6 }) {
  const out = { x: r2(num(w?.x, -half.x, half.x, 0)), y: r2(num(w?.y, -half.y, half.y, 0)), len: r2(num(w?.len, .3, 12, 2)),
    thick: r2(num(w?.thick, .05, .5, .12)), rot: Math.round(num(w?.rot, -180, 180, 0)) };
  if (DOOR_STATES.includes(w?.doorState) && out.len >= .6) {
    out.doorState = w.doorState;
    out.doorW = r2(num(w.doorW, .5, Math.min(1.5, out.len - .1), Math.min(.9, out.len - .1)));
    const room = (out.len - out.doorW) / 2;
    out.doorPos = r2(num(w.doorPos, -room, room, 0));
  }
  return out;
}
export const sanitizeWalls = (list, half) => Array.isArray(list) ? list.slice(0, MAX_WALLS).map(w => sanitizeWall(w, half)) : [];

const WALL_COLOR = '#9d9a8e', DOOR_HEIGHT = 2.05;
export const wallBoxes = (walls, height) => (walls ?? []).flatMap(w => {
  const make = (u0, u1, v, z0, h, color = WALL_COLOR) => ({ x0: u0, x1: u1, y0: -v, y1: v, z0, h, cx: w.x, cy: w.y, rot: w.rot, color });
  if (!w.doorState) return [make(-w.len / 2, w.len / 2, w.thick / 2, 0, height)];
  // 문 자리를 비우고 양옆 벽 + 문 위 인방. 닫힌 문은 얇은 갈색 문짝을 채운다.
  const a = w.doorPos - w.doorW / 2, b = w.doorPos + w.doorW / 2, parts = [];
  if (a - -w.len / 2 > .02) parts.push(make(-w.len / 2, a, w.thick / 2, 0, height));
  if (w.len / 2 - b > .02) parts.push(make(b, w.len / 2, w.thick / 2, 0, height));
  if (height > DOOR_HEIGHT) parts.push(make(a, b, w.thick / 2, DOOR_HEIGHT, height));
  if (w.doorState === 'closed') parts.push(make(a, b, .045, 0, Math.min(DOOR_HEIGHT, height), '#9d724e'));
  return parts;
});

// ㄱ자형 방의 잘려 나간 모서리: 어느 모서리(ne·nw·se·sw)를 얼마나(가로·세로 m) 막을지. 값이 없으면 예전 기본(북동 모서리, 방의 32.5%).
const CORNERS = ['ne', 'nw', 'se', 'sw'];
export function sanitizeNotch(n, W, D) {
  const lo = .5;
  return { corner: CORNERS.includes(n?.corner) ? n.corner : 'ne',
    w: r2(num(n?.w, lo, Math.max(lo, W - lo), W * .325)), d: r2(num(n?.d, lo, Math.max(lo, D - lo), D * .325)) };
}
export function notchBox(notch, W, D, height) {
  const { corner, w, d } = sanitizeNotch(notch, W, D), east = corner.endsWith('e'), north = corner.startsWith('n');
  return { x0: east ? W / 2 - w : -W / 2, x1: east ? W / 2 : -W / 2 + w, y0: north ? D / 2 - d : -D / 2, y1: north ? D / 2 : -D / 2 + d,
    z0: 0, h: height, cx: 0, cy: 0, rot: 0, color: '#9d9a8e' };
}

// 꺾인 바깥 윤곽: 네 모서리를 각각 직사각형으로 막는다(모서리마다 하나, 최대 4개).
// 1개=ㄱ자, 이웃한 2개=ㄷ자·T자, 마주 보는 2개=Z자, 4개=십자. 값이 없으면 예전 설정(notch 하나, 없으면 북동 하나)을 쓴다.
export function sanitizeNotches(list, W, D) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.map(n => sanitizeNotch(n, W, D)).filter(n => !seen.has(n.corner) && seen.add(n.corner));
}
export const notchBoxes = (notches, W, D, height) => sanitizeNotches(notches, W, D).map(n => notchBox(n, W, D, height));

// 방 좌표의 점들이 막힌 모서리(상자) 안이나 경계에 닿는지. 창문 양끝·중앙을 넣어 막힌 모서리에 걸린 창을 찾는다.
export const touchesBox = (points, boxes, eps = .02) => points.some(p => boxes.some(b =>
  p.x >= b.x0 - eps && p.x <= b.x1 + eps && p.y >= b.y0 - eps && p.y <= b.y1 + eps));
