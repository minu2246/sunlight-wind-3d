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
