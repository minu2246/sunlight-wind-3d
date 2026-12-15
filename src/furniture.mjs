// 집에 흔한 가구(가로 w × 세로 d × 높이 h, m). 방 좌표에 { type, x, y, rot(0|90) }로 놓는다.
export const FURNITURE = {
  bed1: { name: '싱글 침대', w: 1.0, d: 2.0, h: .95, color: '#a9c1d6' },
  bed2: { name: '퀸 침대', w: 1.5, d: 2.0, h: .95, color: '#a9c1d6' },
  desk: { name: '책상', w: 1.2, d: .6, h: .75, color: '#c7a27a' },
  sofa: { name: '소파', w: 2.0, d: .9, h: .85, color: '#9fb58e' },
  table: { name: '식탁', w: 1.4, d: .8, h: .75, color: '#c7a27a' },
  wardrobe: { name: '옷장', w: 1.2, d: .6, h: 2.0, color: '#b49377' },
  shelf: { name: '책장', w: .8, d: .3, h: 1.8, color: '#b49377' },
  tv: { name: 'TV장', w: 1.6, d: .4, h: 1.25, color: '#8f8f8f' },
  plant: { name: '화분', w: .4, d: .4, h: 1.2, color: '#7fae6e' }
};
export const MAX_FURNITURE = 20;

// 가구가 바닥에서 차지하는 상자(회전 90°면 가로·세로를 바꾼다).
export function furnitureBox(item) {
  const spec = FURNITURE[item.type], w = item.rot === 90 ? spec.d : spec.w, d = item.rot === 90 ? spec.w : spec.d;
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
  plant: () => [[-.15, .15, -.15, .15, 0, .35, '#b5643c'], [-.025, .025, -.025, .025, .35, .62, '#6b4a2e'], [-.2, .2, -.2, .2, .62, 1.2, '#5f9a52', 1]]
};
export function furnitureParts(item) {
  const spec = FURNITURE[item.type], make = { bed1: LOCAL.bed, bed2: LOCAL.bed, table: (w, d) => LOCAL.desk(w, d, WOOD) }[item.type] || LOCAL[item.type];
  return make(spec.w, spec.d).map(([u0, u1, v0, v1, z0, h, color, main]) => {
    const [x0, x1, y0, y1] = item.rot === 90 ? [v0, v1, -u1, -u0] : [u0, u1, v0, v1];
    return { x0: item.x + x0, x1: item.x + x1, y0: item.y + y0, y1: item.y + y1, z0, h, color, main: !!main };
  });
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
    .map(f => ({ type: f.type, x: Number(f.x), y: Number(f.y), rot: Number(f.rot) === 90 ? 90 : 0 }));
}
