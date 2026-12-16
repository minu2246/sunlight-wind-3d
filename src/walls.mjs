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
    out.doorW = r2(Math.min(DOOR_WIDTH, out.len - .1)); // 문 폭은 평균 문 크기로 고정
    const room = (out.len - out.doorW) / 2;
    out.doorPos = r2(num(w.doorPos, -room, room, 0));
    if (w.doorFlip === true || w.doorFlip === 1 || w.doorFlip === '1') out.doorFlip = true; // 문이 벽의 반대쪽(−쪽)으로 열린다
  }
  return out;
}
// 방 이름·용도: 방 안의 한 점(x, y)에 붙인다(방 번호는 벽을 옮기면 바뀌므로 점으로 찾는다).
export const ROOM_USES = ['침실', '거실', '주방', '욕실', '서재', '기타'];
export const sanitizeRoomNames = list => (Array.isArray(list) ? list : []).slice(0, 12).map(n => ({ x: r2(num(n?.x, -12, 12, 0)), y: r2(num(n?.y, -12, 12, 0)), name: String(n?.name ?? '').trim().slice(0, 12), use: ROOM_USES.includes(n?.use) ? n.use : '' })).filter(n => n.name || n.use);
export const sanitizeWalls = (list, half) => Array.isArray(list) ? list.slice(0, MAX_WALLS).map(w => sanitizeWall(w, half)) : [];

export const DOOR_WIDTH = .9, DOOR_HEIGHT = 2.1; // 평균 문 크기(폭 0.9m × 높이 2.1m)
const WALL_COLOR = '#9d9a8e';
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

// 자유 윤곽 방: 꼭짓점(방 가운데 기준 m) 3~12개. 윤곽 밖(방 직사각형 안쪽의 빈 곳)은 격자로 나눠 가로로 이은 벽 상자로 막고,
// 윤곽 선을 따라 얇은 벽을 세운다. 그래서 햇빛 가림·평면도·3D·히트맵이 벽 조각·막힌 모서리와 같은 길로 계산된다.
export const MAX_POLY = 12;
const polyArea = p => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
export const defaultPoly = (W, D) => [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, 0], [0, 0], [0, D / 2], [-W / 2, D / 2]].map(([x, y]) => ({ x: r2(x), y: r2(y) }));
export function sanitizePoly(pts, W, D) {
  const list = (Array.isArray(pts) ? pts : []).slice(0, MAX_POLY)
    .map(p => ({ x: Math.round(num(p?.x, -W / 2, W / 2, 0) * 20) / 20, y: Math.round(num(p?.y, -D / 2, D / 2, 0) * 20) / 20 }));
  return list.length >= 3 && polyArea(list) >= 1 ? list : defaultPoly(W, D);
}
const inPoly = (x, y, p) => { let inside = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > y) !== (p[j].y > y) && x < (p[j].x - p[i].x) * (y - p[i].y) / (p[j].y - p[i].y) + p[i].x) inside = !inside; return inside; };
export function polyBlocks(poly, W, D, height, cell = .25) {
  const nx = Math.ceil(W / cell), ny = Math.ceil(D / cell), dx = W / nx, dy = D / ny, out = [];
  for (let j = 0; j < ny; j++) {
    let start = -1;
    for (let i = 0; i <= nx; i++) {
      const outside = i < nx && !inPoly(-W / 2 + (i + .5) * dx, -D / 2 + (j + .5) * dy, poly);
      if (outside && start < 0) start = i;
      if (!outside && start >= 0) { out.push({ x0: -W / 2 + start * dx, x1: -W / 2 + i * dx, y0: -D / 2 + j * dy, y1: -D / 2 + (j + 1) * dy, z0: 0, h: height, cx: 0, cy: 0, rot: 0, color: '#b9b6aa' }); start = -1; }
    }
  }
  return out;
}
// 윤곽 변마다 벽 상자 하나. gaps = [{ edge, u0, u1, z0, z1 }](변 가운데 기준 길이 방향 u0~u1, 높이 z0~z1)가 있으면 그 자리를 창 구멍으로 비운다.
export const polyEdges = (poly, height, thick = .1, gaps = []) => poly.flatMap((p, i) => {
  const q = poly[(i + 1) % poly.length], dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
  const part = (x0, x1, z0, h) => ({ x0, x1, y0: -thick / 2, y1: thick / 2, z0, h, cx: (p.x + q.x) / 2, cy: (p.y + q.y) / 2, rot: Math.atan2(-dy, dx) * 180 / Math.PI, color: WALL_COLOR });
  const mine = gaps.filter(g => g.edge === i).map(g => ({ ...g, u0: Math.max(-len / 2, g.u0), u1: Math.min(len / 2, g.u1) })).filter(g => g.u1 > g.u0).sort((a, b) => a.u0 - b.u0);
  if (!mine.length) return [part(-len / 2, len / 2, 0, height)];
  const out = []; let at = -len / 2;
  for (const g of mine) {
    if (g.u0 > at + 1e-6) out.push(part(at, g.u0, 0, height));
    if (g.z0 > 1e-6) out.push(part(g.u0, g.u1, 0, g.z0));
    if (g.z1 < height - 1e-6) out.push(part(g.u0, g.u1, g.z1, height));
    at = Math.max(at, g.u1);
  }
  if (at < len / 2 - 1e-6) out.push(part(at, len / 2, 0, height));
  return out;
});
// open: 윤곽 밖을 막힌 덩어리가 아니라 바깥 공기로 본다(윤곽 변에 창문이 있을 때). 창 앞으로 햇빛이 지나려면 비어 있어야 한다.
export const polyBoxes = (poly, W, D, height, { open = false, gaps = [] } = {}) => [...(open ? [] : polyBlocks(poly, W, D, height)), ...polyEdges(poly, height, .1, gaps)];
