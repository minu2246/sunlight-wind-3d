// 집에 흔한 가구(가로 w × 세로 d × 높이 h, m). 방 좌표에 { type, x, y, rot(0~315, 45° 단위, 시계 방향) }로 놓는다.
export const FURNITURE = {
  bed1: { name: '싱글 침대', w: 1.0, d: 2.0, h: .95, color: '#a9c1d6' },
  bed2: { name: '퀸 침대', w: 1.5, d: 2.0, h: .95, color: '#a9c1d6' },
  desk: { name: '책상', w: 1.2, d: .6, h: .75, color: '#c7a27a' },
  sofa: { name: '소파', w: 2.0, d: .9, h: .85, color: '#9fb58e' },
  table: { name: '식탁', w: 1.4, d: .8, h: .75, color: '#c7a27a' },
  wardrobe: { name: '옷장', w: 1.2, d: .6, h: 2.0, color: '#b49377' },
  shelf: { name: '책장', w: .8, d: .3, h: 1.8, color: '#b49377' },
  tv: { name: 'TV장', w: 1.6, d: .4, h: 1.25, color: '#8f8f8f' },
  plant: { name: '화분', w: .4, d: .4, h: 1.2, color: '#7fae6e' },
  chair: { name: '의자', w: .45, d: .5, h: .9 },
  armchair: { name: '1인 소파', w: .8, d: .8, h: .8 },
  nightstand: { name: '협탁', w: .45, d: .4, h: .55 },
  dresser: { name: '서랍장', w: 1.0, d: .45, h: .85 },
  fridge: { name: '냉장고', w: .9, d: .75, h: 1.8 },
  washer: { name: '세탁기', w: .6, d: .65, h: .85 },
  aircon: { name: '스탠드 에어컨', w: .4, d: .3, h: 1.8 },
  piano: { name: '업라이트 피아노', w: 1.5, d: .6, h: 1.25 },
  rug: { name: '러그', w: 1.6, d: 2.3, h: .012 }
};
export const MAX_FURNITURE = 20;

// 가구가 바닥에서 차지하는 범위(돌린 가구를 감싸는 축 정렬 상자).
export function furnitureBox(item) {
  const spec = FURNITURE[item.type], a = (item.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const r6 = v => Math.round(v * 1e6) / 1e6, w = r6(spec.w * c + spec.d * s), d = r6(spec.w * s + spec.d * c);
  return { x0: item.x - w / 2, x1: item.x + w / 2, y0: item.y - d / 2, y1: item.y + d / 2, h: spec.h };
}

// 가구를 이루는 부품 상자들(방 좌표). 가구 쪽 좌표 u = 가로(-w/2~w/2), v = 세로(-d/2 앞 ~ d/2 뒤, 헤드보드·등받이 쪽), z0~z1 높이.
// main: 햇빛을 재는 윗면(침대 매트리스·책상 상판 등). 90° 회전이면 u↔v를 바꿔 놓는다.
const WOOD = '#b98a5e', DARK = '#7d5a3c', WHITE = '#efece4', METAL = '#55585c';
const LOCAL = {
  bed: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .28, WOOD], [-w / 2 + .03, w / 2 - .03, -d / 2 + .03, d / 2 - .08, .28, .5, WHITE, 1],
    [-w / 2 + .01, w / 2 - .01, -d / 2 + .01, .25, .3, .53, '#8fb0cf', 1], [-w / 2, w / 2, d / 2 - .06, d / 2, 0, .95, DARK],
    ...(w > 1.2 ? [-.36, .36] : [0]).map(c => [c - .3, c + .3, d / 2 - .45, d / 2 - .12, .5, .6, '#fbfaf6'])],
  desk: (w, d, legs = METAL) => [[-w / 2, w / 2, -d / 2, d / 2, .72, .75, WOOD, 1],
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [a * (w / 2 - .02) - .02, a * (w / 2 - .02) + .02, b * (d / 2 - .02) - .02, b * (d / 2 - .02) + .02, 0, .72, legs])],
  sofa: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .4, '#6f8a63'], [-w / 2 + .18, w / 2 - .18, -d / 2 + .02, d / 2 - .2, .4, .5, '#8fab81', 1],
    [-w / 2, w / 2, d / 2 - .2, d / 2, .4, .85, '#6f8a63'], [-w / 2, -w / 2 + .18, -d / 2, d / 2, .4, .65, '#6f8a63'], [w / 2 - .18, w / 2, -d / 2, d / 2, .4, .65, '#6f8a63']],
  wardrobe: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 2, '#c9a77f', 1], [-w / 2, w / 2, -d / 2 - .005, -d / 2 + .02, 0, .06, DARK],
    [-.005, .005, -d / 2 - .01, -d / 2, .06, 2, DARK], [-.07, -.04, -d / 2 - .03, -d / 2, .9, 1.2, METAL], [.04, .07, -d / 2 - .03, -d / 2, .9, 1.2, METAL]],
  shelf: (w, d) => [[-w / 2, -w / 2 + .03, -d / 2, d / 2, 0, 1.8, WOOD], [w / 2 - .03, w / 2, -d / 2, d / 2, 0, 1.8, WOOD], [-w / 2, w / 2, d / 2 - .02, d / 2, 0, 1.8, DARK],
    ...[0, .45, .9, 1.35].map(z => [-w / 2, w / 2, -d / 2, d / 2, z, z + .03, WOOD]), [-w / 2, w / 2, -d / 2, d / 2, 1.77, 1.8, WOOD, 1],
    ...[[.03, '#b5523b'], [.48, '#3f6e8c'], [.93, '#d1a23d'], [1.38, '#5d8a5a']].map(([z, c], i) => [-w / 2 + .05 + i * .06, .1 + i * .04, -d / 2 + .04, d / 2 - .04, z, z + .24 - i * .02, c])],
  tv: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .5, WOOD, 1], [-w / 2 + .02, -.01, -d / 2 - .005, -d / 2 + .01, .05, .45, DARK], [.01, w / 2 - .02, -d / 2 - .005, -d / 2 + .01, .05, .45, DARK],
    [-.12, .12, -.08, .08, .5, .53, METAL], [-.03, .03, -.01, .03, .53, .6, METAL], [-.62, .62, -.02, .04, .55, 1.25, '#1e2124']],
  plant: () => [[-.15, .15, -.15, .15, 0, .35, '#b5643c'], [-.025, .025, -.025, .025, .35, .62, '#6b4a2e'], [-.2, .2, -.2, .2, .62, 1.2, '#5f9a52', 1]],
  chair: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, .42, .46, WOOD, 1], [-w / 2, w / 2, d / 2 - .04, d / 2, .46, .9, WOOD],
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [a * (w / 2 - .02) - .02, a * (w / 2 - .02) + .02, b * (d / 2 - .02) - .02, b * (d / 2 - .02) + .02, 0, .42, DARK])],
  armchair: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .4, '#a2765a'], [-w / 2 + .15, w / 2 - .15, -d / 2 + .02, d / 2 - .18, .4, .48, '#bd9172', 1],
    [-w / 2, w / 2, d / 2 - .18, d / 2, .4, .8, '#a2765a'], [-w / 2, -w / 2 + .15, -d / 2, d / 2, .4, .6, '#a2765a'], [w / 2 - .15, w / 2, -d / 2, d / 2, .4, .6, '#a2765a']],
  nightstand: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, .05, .55, WOOD, 1], [-w / 2 + .02, w / 2 - .02, -d / 2 + .02, d / 2 - .02, 0, .05, DARK],
    [-w / 2 + .03, w / 2 - .03, -d / 2 - .005, -d / 2, .3, .31, DARK], [-.04, .04, -d / 2 - .025, -d / 2, .4, .42, METAL]],
  dresser: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, .05, .85, '#d8c3a5', 1], [-w / 2 + .02, w / 2 - .02, -d / 2 + .02, d / 2 - .02, 0, .05, DARK],
    ...[.31, .57].map(z => [-w / 2 + .02, w / 2 - .02, -d / 2 - .005, -d / 2, z, z + .01, DARK]), ...[.2, .45, .71].map(z => [-.08, .08, -d / 2 - .025, -d / 2, z, z + .02, METAL])],
  fridge: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 1.8, '#d9dcdf', 1], [-.005, .005, -d / 2 - .01, -d / 2, .05, 1.8, '#8d9196'],
    [-.06, -.03, -d / 2 - .05, -d / 2, .8, 1.4, METAL], [.03, .06, -d / 2 - .05, -d / 2, .8, 1.4, METAL]],
  washer: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .85, '#f2f2f0', 1], [-w / 2 + .02, w / 2 - .02, -d / 2 - .005, -d / 2, .72, .82, '#8d9196'],
    [-.17, .17, -d / 2 - .02, -d / 2, .22, .56, '#3d4f5c'], [-.13, .13, -d / 2 - .03, -d / 2 - .02, .26, .52, '#7f98a8']],
  aircon: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 1.8, '#f4f4f2', 1], [-w / 2 + .05, w / 2 - .05, -d / 2 - .01, -d / 2, 1.2, 1.7, '#9aa3aa'], [-w / 2 + .05, w / 2 - .05, -d / 2 - .01, -d / 2, .15, .4, '#c8cdd1']],
  piano: (w, d) => [[-w / 2, w / 2, -d / 2 + .25, d / 2, 0, 1.25, '#2b2523', 1], [-w / 2, w / 2, -d / 2, -d / 2 + .25, .66, .72, '#2b2523'],
    [-w / 2 + .1, w / 2 - .1, -d / 2 + .05, -d / 2 + .25, .72, .74, '#f5f3ec'], [-w / 2, -w / 2 + .06, -d / 2, -d / 2 + .25, 0, .66, '#2b2523'], [w / 2 - .06, w / 2, -d / 2, -d / 2 + .25, 0, .66, '#2b2523']],
  rug: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, .01, '#c9b8a6', 1], [-w / 2 + .15, w / 2 - .15, -d / 2 + .15, d / 2 - .15, .01, .012, '#b39d86']]
};
export function furnitureParts(item) {
  const spec = FURNITURE[item.type], make = { bed1: LOCAL.bed, bed2: LOCAL.bed, table: (w, d) => LOCAL.desk(w, d, WOOD) }[item.type] || LOCAL[item.type];
  // 부품의 x0~y1은 가구 중심(cx, cy) 기준 가구 쪽 좌표(u, v). rot만큼 시계 방향으로 돌려 놓인다(geometry.rayHitsBox가 이 형태를 안다).
  return make(spec.w, spec.d).map(([x0, x1, y0, y1, z0, h, color, main]) => ({ x0, x1, y0, y1, z0, h, color, main: !!main, cx: item.x, cy: item.y, rot: item.rot || 0 }));
}
// 부품 좌표(u, v) → 방 좌표.
export function partPoint(b, u, v) {
  const a = b.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: b.cx + u * c + v * s, y: b.cy - u * s + v * c };
}
// 부품 바닥면 네 모서리(방 좌표): 앞-왼, 앞-오른, 뒤-오른, 뒤-왼.
export const partCorners = b => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([u, v]) => partPoint(b, u, v));
// 방 좌표 점이 가구 바닥 범위 안인지(돌린 가구도).
export function insideFurniture(item, p) {
  const spec = FURNITURE[item.type], a = (item.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = p.x - item.x, dy = p.y - item.y;
  return Math.abs(dx * c - dy * s) <= spec.w / 2 && Math.abs(dx * s + dy * c) <= spec.d / 2;
}

// 방(가로 width × 세로 depth, 가운데 원점) 안으로 가구 중심을 끌어온다.
export function keepInside(item, width, depth) {
  const b = furnitureBox(item), hw = (b.x1 - b.x0) / 2, hd = (b.y1 - b.y0) / 2;
  const clamp = (v, half, size) => size / 2 < half ? 0 : Math.max(-size / 2 + half, Math.min(size / 2 - half, v));
  return { ...item, x: Math.round(clamp(item.x, hw, width) * 100) / 100, y: Math.round(clamp(item.y, hd, depth) * 100) / 100 };
}

// 저장값·공유 링크에서 온 가구 목록을 검사한다(모르는 종류·잘못된 값은 버림).
export function sanitizeFurniture(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_FURNITURE).filter(f => f && FURNITURE[f.type] && Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y)) && Math.abs(f.x) < 20 && Math.abs(f.y) < 20)
    .map(f => ({ type: f.type, x: Number(f.x), y: Number(f.y), rot: Number.isFinite(Number(f.rot)) ? ((Math.round(Number(f.rot) / 45) * 45) % 360 + 360) % 360 : 0 }));
}
