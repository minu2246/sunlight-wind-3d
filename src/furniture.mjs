// 집에 흔한 가구(가로 w × 세로 d × 높이 h, m). 방 좌표에 { type, x, y, rot(0~315, 45° 단위, 시계 방향) }로 놓는다.
export const FURNITURE = {
  bed1: { name: '싱글 침대', w: 1.0, d: 2.0, h: .95, color: '#a9c1d6' },
  bed2: { name: '퀸 침대', w: 1.5, d: 2.0, h: .95, color: '#a9c1d6' },
  desk: { name: '책상', w: 1.2, d: .6, h: .75, color: '#c7a27a' },
  sofa: { name: '소파', w: 2.0, d: .9, h: .85, color: '#9fb58e' },
  table: { name: '식탁', w: 1.4, d: .8, h: .75, color: '#c7a27a' },
  wardrobe: { name: '옷장', w: 1.2, d: .6, h: 2.0, color: '#b49377' },
  shelf: { name: '책장', w: .8, d: .3, h: 1.8, color: '#b49377' },
  tv: { name: 'TV장', w: 1.6, d: .4, h: 1.28, color: '#8f8f8f' },
  plant: { name: '화분', w: .4, d: .4, h: 1.2, color: '#7fae6e' },
  chair: { name: '의자', w: .45, d: .5, h: .9 },
  armchair: { name: '1인 소파', w: .8, d: .8, h: .82 },
  nightstand: { name: '협탁(스탠드 포함)', w: .45, d: .4, h: .95 },
  dresser: { name: '서랍장', w: 1.0, d: .45, h: .85 },
  fridge: { name: '냉장고', w: .9, d: .75, h: 1.8 },
  washer: { name: '세탁기', w: .6, d: .65, h: .85 },
  aircon: { name: '스탠드 에어컨', w: .4, d: .3, h: 1.8 },
  piano: { name: '업라이트 피아노', w: 1.5, d: .6, h: 1.25 },
  rug: { name: '러그', w: 1.6, d: 2.3, h: .016 }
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
// 재질 색. 면 음영은 그릴 때 빛 방향으로 준다.
const WOOD = '#b98a5e', OAK = '#c9a174', DARK = '#6f4f35', WHITE = '#efece4', LINEN = '#f6f3ec', METAL = '#5b5f63', CHROME = '#aeb3b8';
const BOOKS = ['#b5523b', '#3f6e8c', '#d1a23d', '#5d8a5a', '#7b4f8a', '#c8c1b2', '#2f4858', '#a3683f'];
// B(u0, u1, v0, v1, z0, z1, 색, 표시): 표시 'm' = 햇빛 재는 윗면, 'c' = 원기둥(타원 단면).
const B = (u0, u1, v0, v1, z0, z1, color, flags = '') => [u0, u1, v0, v1, z0, z1, color, flags];
// 네 귀퉁이 다리(안쪽으로 inset, 굵기 s, 높이 z0~z1). round면 원기둥 다리.
const legs = (w, d, inset, s, z0, z1, color, round = false) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => {
  const u = a * (w / 2 - inset), v = b * (d / 2 - inset); return B(u - s / 2, u + s / 2, v - s / 2, v + s / 2, z0, z1, color, round ? 'c' : '');
});
// 가로로 n등분한 쿠션들(사이 틈 gap).
const split = (u0, u1, n, gap, f) => Array.from({ length: n }, (_, i) => { const w = (u1 - u0 - gap * (n - 1)) / n, a = u0 + i * (w + gap); return f(a, a + w); });
const LOCAL = {
  bed: (w, d) => [
    ...legs(w, d - .07, .07, .07, 0, .12, DARK), B(-w / 2, w / 2, -d / 2, d / 2 - .07, .12, .3, OAK),
    B(-w / 2 + .03, w / 2 - .03, -d / 2 + .03, d / 2 - .1, .3, .5, LINEN, 'm'),
    B(-w / 2 + .01, w / 2 - .01, -d / 2 + .01, .3, .3, .52, '#8fb0cf', 'm'), B(-w / 2 + .01, w / 2 - .01, .3, .48, .3, .55, '#a9c4dc'), // 이불과 접힌 끝
    ...(w > 1.2 ? [-.37, .37] : [0]).map(c => B(c - .31, c + .31, d / 2 - .55, d / 2 - .16, .5, .63, '#fbfaf6')),
    B(-w / 2, w / 2, d / 2 - .07, d / 2, 0, .95, DARK), B(-w / 2 + .08, w / 2 - .08, d / 2 - .085, d / 2 - .07, .5, .88, OAK)], // 헤드보드와 패널
  desk: (w, d) => [B(-w / 2, w / 2, -d / 2, d / 2, .72, .75, OAK, 'm'), ...legs(w, d, .04, .035, 0, .72, METAL),
    B(-w / 2 + .06, w / 2 - .46, d / 2 - .03, d / 2 - .01, .42, .72, OAK), // 뒤 가림판
    B(w / 2 - .43, w / 2 - .03, -d / 2 + .03, d / 2 - .03, .05, .72, WHITE), // 서랍장
    ...[.05, .28, .5].map(z => B(w / 2 - .42, w / 2 - .04, -d / 2 + .015, -d / 2 + .03, z + .01, z + .21, '#f7f5f0')),
    ...[.2, .42, .64].map(z => B(w / 2 - .27, w / 2 - .19, -d / 2, -d / 2 + .015, z - .01, z + .005, CHROME))],
  table: (w, d) => [B(-w / 2, w / 2, -d / 2, d / 2, .71, .75, OAK, 'm'), B(-w / 2 + .06, w / 2 - .06, -d / 2 + .06, d / 2 - .06, .62, .71, WOOD), ...legs(w, d, .07, .06, 0, .71, WOOD)],
  sofa: (w, d, fabric = '#6f8a63', light = '#88a57a', arm = .18) => [
    ...legs(w, d, .06, .05, 0, .08, DARK, true), B(-w / 2, w / 2, -d / 2, d / 2, .08, .38, fabric),
    ...split(-w / 2 + arm, w / 2 - arm, w > 1.2 ? 3 : 1, .015, (a, b) => B(a, b, -d / 2 + .03, d / 2 - .22, .38, .5, light, 'm')),
    B(-w / 2, w / 2, d / 2 - .2, d / 2, .38, .78, fabric),
    ...split(-w / 2 + arm, w / 2 - arm, w > 1.2 ? 3 : 1, .015, (a, b) => B(a, b, d / 2 - .34, d / 2 - .2, .48, .82, light)), // 등쿠션
    B(-w / 2, -w / 2 + arm, -d / 2, d / 2, .38, .6, fabric), B(w / 2 - arm, w / 2, -d / 2, d / 2, .38, .6, fabric),
    B(-w / 2, -w / 2 + arm, -d / 2, -d / 2 + .02, .55, .62, light), B(w / 2 - arm, w / 2, -d / 2, -d / 2 + .02, .55, .62, light)],
  armchair: (w, d) => LOCAL.sofa(w, d, '#a2765a', '#c09676', .15),
  wardrobe: (w, d) => [B(-w / 2 + .02, w / 2 - .02, -d / 2 + .03, d / 2, 0, .08, DARK), B(-w / 2, w / 2, -d / 2, d / 2, .08, 1.95, '#d6c2a4'),
    B(-w / 2 - .015, w / 2 + .015, -d / 2 - .015, d / 2, 1.95, 2, '#c4ab88', 'm'),
    ...split(-w / 2 + .02, w / 2 - .02, 2, .006, (a, b) => B(a, b, -d / 2 - .012, -d / 2, .11, 1.92, '#e2d1b6')), // 문 두 짝
    ...split(-w / 2 + .1, w / 2 - .1, 2, .006, (a, b) => B(a + .03, b - .03, -d / 2 - .016, -d / 2 - .012, .3, 1.75, '#d9c6a8')), // 문 패널
    B(-.06, -.04, -d / 2 - .04, -d / 2, .85, 1.25, CHROME), B(.04, .06, -d / 2 - .04, -d / 2, .85, 1.25, CHROME)],
  shelf: (w, d) => [B(-w / 2, -w / 2 + .025, -d / 2, d / 2, 0, 1.8, WOOD), B(w / 2 - .025, w / 2, -d / 2, d / 2, 0, 1.8, WOOD), B(-w / 2, w / 2, d / 2 - .015, d / 2, 0, 1.8, DARK),
    ...[0, .45, .9, 1.35].map(z => B(-w / 2, w / 2, -d / 2, d / 2, z, z + .025, WOOD)), B(-w / 2, w / 2, -d / 2, d / 2, 1.775, 1.8, WOOD, 'm'),
    // 책: 칸마다 두께·높이·색이 다른 책을 왼쪽부터 채운다(칸마다 조금씩 다르게).
    ...[0, .45, .9, 1.35].flatMap((z, s) => { const out = []; let u = -w / 2 + .03 + s * .02; for (let i = 0; u < w / 2 - .12 - s * .05; i++) {
      const t = .022 + ((i * 7 + s * 3) % 5) * .006, h = .17 + ((i * 5 + s) % 4) * .025; out.push(B(u, u + t, -d / 2 + .03, d / 2 - .03, z + .025, z + .025 + h, BOOKS[(i + s * 3) % BOOKS.length])); u += t + .003; }
      return out; })],
  tv: (w, d) => [...legs(w, d, .05, .04, 0, .08, METAL, true), B(-w / 2, w / 2, -d / 2, d / 2, .08, .5, OAK, 'm'),
    ...split(-w / 2 + .02, w / 2 - .02, 3, .006, (a, b) => B(a, b, -d / 2 - .01, -d / 2, .11, .47, '#d8b78e')),
    B(-.16, .16, -.07, .07, .5, .51, METAL), B(-.03, .03, .02, .05, .51, .62, METAL),
    B(-.62, .62, -.01, .03, .58, 1.28, '#16181b'), B(-.6, .6, -.015, -.01, .6, 1.26, '#2d3846')], // 베젤과 화면
  plant: () => [B(-.15, .15, -.15, .15, 0, .3, '#b5643c', 'c'), B(-.17, .17, -.17, .17, .28, .34, '#a3552f', 'c'), B(-.02, .02, -.02, .02, .34, .6, '#6b4a2e'),
    B(-.17, .17, -.17, .17, .52, .72, '#4f8a45', 'c'), B(-.23, .23, -.21, .21, .68, .9, '#5f9a52', 'c'), B(-.19, .19, -.2, .2, .87, 1.06, '#6aa85c', 'c'), B(-.11, .11, -.11, .11, 1.03, 1.2, '#78b568', 'cm')],
  chair: (w, d) => [...legs(w, d, .03, .035, 0, .42, DARK), B(-w / 2, w / 2, -d / 2, d / 2 - .02, .42, .44, WOOD), B(-w / 2 + .02, w / 2 - .02, -d / 2 + .02, d / 2 - .05, .44, .48, '#c8b8a2', 'm'),
    B(-w / 2 + .01, -w / 2 + .045, d / 2 - .04, d / 2, .44, .9, DARK), B(w / 2 - .045, w / 2 - .01, d / 2 - .04, d / 2, .44, .9, DARK),
    B(-w / 2 + .01, w / 2 - .01, d / 2 - .035, d / 2 - .005, .6, .66, WOOD), B(-w / 2 + .01, w / 2 - .01, d / 2 - .035, d / 2 - .005, .78, .88, WOOD)],
  nightstand: (w, d) => [...legs(w, d, .04, .03, 0, .08, DARK), B(-w / 2, w / 2, -d / 2, d / 2, .08, .55, OAK, 'm'),
    ...[.11, .33].map(z => B(-w / 2 + .02, w / 2 - .02, -d / 2 - .01, -d / 2, z, z + .19, '#d8b78e')), ...[.2, .42].map(z => B(-.02, .02, -d / 2 - .03, -d / 2 - .01, z, z + .02, CHROME)),
    B(-.07, .07, -.02, .12, .55, .57, '#cfc6b8', 'c'), B(-.01, .01, .04, .06, .57, .78, CHROME, 'c'), B(-.12, .12, -.07, .17, .76, .95, '#f3ead6', 'c')], // 스탠드
  dresser: (w, d) => [B(-w / 2 + .02, w / 2 - .02, -d / 2 + .02, d / 2, 0, .06, DARK), B(-w / 2, w / 2, -d / 2, d / 2, .06, .85, '#e3d3bb', 'm'),
    ...[.09, .35, .6].map(z => B(-w / 2 + .02, w / 2 - .02, -d / 2 - .012, -d / 2, z, z + .23, '#efe3cf')),
    ...[.2, .46, .71].flatMap(z => [-.25, .25].map(u => B(u - .05, u + .05, -d / 2 - .03, -d / 2 - .012, z, z + .015, CHROME)))],
  fridge: (w, d) => [B(-w / 2 + .02, w / 2 - .02, -d / 2 + .02, d / 2, 0, .06, '#3c3f43'), B(-w / 2, w / 2, -d / 2 + .04, d / 2, .06, 1.8, '#d9dcdf', 'm'),
    ...split(-w / 2, w / 2, 2, .006, (a, b) => B(a, b, -d / 2, -d / 2 + .04, .06, 1.8, '#e4e7ea')),
    B(-.05, -.025, -d / 2 - .05, -d / 2, .75, 1.45, CHROME), B(.025, .05, -d / 2 - .05, -d / 2, .75, 1.45, CHROME), B(-w / 2 + .1, -w / 2 + .24, -d / 2 - .005, -d / 2, 1.35, 1.5, '#2a2f35')],
  washer: (w, d) => [B(-w / 2, w / 2, -d / 2, d / 2, 0, .85, '#f2f2f0', 'm'), B(-w / 2 + .02, w / 2 - .02, -d / 2 - .005, -d / 2, .73, .83, '#dfe1e3'), B(-w / 2 + .05, -w / 2 + .2, -d / 2 - .012, -d / 2 - .005, .75, .81, '#2d3846'),
    B(.1, .16, -d / 2 - .02, -d / 2 - .005, .75, .81, CHROME), B(-.2, .2, -d / 2 - .02, -d / 2, .18, .62, '#c9ced2'), B(-.15, .15, -d / 2 - .03, -d / 2 - .02, .23, .57, '#3d5566')],
  aircon: (w, d) => [B(-w / 2, w / 2, -d / 2, d / 2, 0, 1.8, '#f4f4f2', 'm'), ...[1.3, 1.38, 1.46, 1.54, 1.62].map(z => B(-w / 2 + .04, w / 2 - .04, -d / 2 - .012, -d / 2, z, z + .03, '#c3c9ce')),
    B(-.06, .06, -d / 2 - .006, -d / 2, 1.1, 1.16, '#2a2f35'), B(-w / 2 + .04, w / 2 - .04, -d / 2 - .006, -d / 2, .1, .35, '#e3e5e6')],
  piano: (w, d) => [B(-w / 2, w / 2, -d / 2 + .25, d / 2, 0, 1.25, '#231d1b', 'm'), B(-w / 2, w / 2, -d / 2, -d / 2 + .25, .66, .72, '#231d1b'),
    B(-w / 2 + .1, w / 2 - .1, -d / 2 + .04, -d / 2 + .25, .72, .74, '#f5f3ec'), B(-w / 2 + .1, w / 2 - .1, -d / 2 + .2, -d / 2 + .25, .74, .82, '#231d1b'), // 건반·덮개
    ...Array.from({ length: 36 }, (_, i) => i).filter(i => [1, 3, 6, 8, 10].includes(i % 12) || i % 12 === 13).map(i => { const u = -w / 2 + .1 + (i + .5) * (w - .2) / 36; return B(u - .008, u + .008, -d / 2 + .12, -d / 2 + .2, .74, .755, '#111'); }),
    B(-w / 2, -w / 2 + .06, -d / 2, -d / 2 + .25, 0, .66, '#231d1b'), B(w / 2 - .06, w / 2, -d / 2, -d / 2 + .25, 0, .66, '#231d1b'),
    B(-.3, .3, -d / 2 + .22, -d / 2 + .26, .95, 1.15, '#2e2522'), ...[-.06, 0, .06].map(u => B(u - .012, u + .012, -d / 2 + .2, -d / 2 + .24, .04, .06, '#c9a54a'))],
  rug: (w, d) => [B(-w / 2, w / 2, -d / 2, d / 2, 0, .01, '#c9b8a6', 'm'), B(-w / 2 + .12, w / 2 - .12, -d / 2 + .12, d / 2 - .12, .01, .012, '#a58a72'),
    B(-w / 2 + .2, w / 2 - .2, -d / 2 + .2, d / 2 - .2, .012, .014, '#d8c8b4'), B(-w / 2 + .45, w / 2 - .45, -d / 2 + .6, d / 2 - .6, .014, .016, '#8d6f5a', 'c'),
    ...[-d / 2 - .04, d / 2].map(v => B(-w / 2 + .03, w / 2 - .03, v, v + .04, 0, .006, '#efe6d8'))]
};
export function furnitureParts(item) {
  const spec = FURNITURE[item.type], make = { bed1: LOCAL.bed, bed2: LOCAL.bed }[item.type] || LOCAL[item.type];
  // 부품의 x0~y1은 가구 중심(cx, cy) 기준 가구 쪽 좌표(u, v). rot만큼 시계 방향으로 돌려 놓인다(geometry.rayHitsBox가 이 형태를 안다).
  return make(spec.w, spec.d).map(([x0, x1, y0, y1, z0, h, color, flags]) => ({ x0, x1, y0, y1, z0, h, color, main: flags.includes('m'), cyl: flags.includes('c'), cx: item.x, cy: item.y, rot: item.rot || 0 }));
}
// 부품 좌표(u, v) → 방 좌표.
export function partPoint(b, u, v) {
  const a = b.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: b.cx + u * c + v * s, y: b.cy - u * s + v * c };
}
// 부품 바닥면 모서리(방 좌표, 시계 반대 방향): 상자는 앞-왼, 앞-오른, 뒤-오른, 뒤-왼.
// 원기둥 부품은 타원 단면을 12각형으로. ponytail: 햇빛 가림·잡기 계산은 원기둥도 감싸는 상자로 한다.
export const partCorners = b => (b.cyl ? Array.from({ length: 12 }, (_, k) => { const a = k * Math.PI / 6; return [(b.x0 + b.x1) / 2 + (b.x1 - b.x0) / 2 * Math.cos(a), (b.y0 + b.y1) / 2 - (b.y1 - b.y0) / 2 * Math.sin(a)]; })
  : [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]).map(([u, v]) => partPoint(b, u, v));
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
