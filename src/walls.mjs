// 사용자가 직접 놓는 벽 조각. 방 가운데 기준 좌표(m)·길이·두께·각도(시계 방향)로 두고,
// 가구 부품과 같은 상자(cx, cy, rot)로 바꿔 3D·평면도·햇빛 차폐 계산이 그대로 쓴다.
export const MAX_WALLS = 8;
const num = (v, min, max, fallback) => { v = Number(v); return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback; };
const r2 = v => Math.round(v * 100) / 100;

export function sanitizeWall(w, half = { x: 6, y: 6 }) {
  return { x: r2(num(w?.x, -half.x, half.x, 0)), y: r2(num(w?.y, -half.y, half.y, 0)), len: r2(num(w?.len, .3, 12, 2)),
    thick: r2(num(w?.thick, .05, .5, .12)), rot: Math.round(num(w?.rot, -180, 180, 0)) };
}
export const sanitizeWalls = (list, half) => Array.isArray(list) ? list.slice(0, MAX_WALLS).map(w => sanitizeWall(w, half)) : [];

export const wallBoxes = (walls, height) => (walls ?? []).map(w => ({ x0: -w.len / 2, x1: w.len / 2, y0: -w.thick / 2, y1: w.thick / 2,
  z0: 0, h: height, cx: w.x, cy: w.y, rot: w.rot, color: '#9d9a8e' }));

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
