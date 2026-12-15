// 집에 흔한 가구(가로 w × 세로 d × 높이 h, m). 방 좌표에 { type, x, y, rot(0|90) }로 놓는다.
export const FURNITURE = {
  bed1: { name: '싱글 침대', w: 1.0, d: 2.0, h: .5, color: '#a9c1d6' },
  bed2: { name: '퀸 침대', w: 1.5, d: 2.0, h: .5, color: '#a9c1d6' },
  desk: { name: '책상', w: 1.2, d: .6, h: .75, color: '#c7a27a' },
  sofa: { name: '소파', w: 2.0, d: .9, h: .85, color: '#9fb58e' },
  table: { name: '식탁', w: 1.4, d: .8, h: .75, color: '#c7a27a' },
  wardrobe: { name: '옷장', w: 1.2, d: .6, h: 2.0, color: '#b49377' },
  shelf: { name: '책장', w: .8, d: .3, h: 1.8, color: '#b49377' },
  tv: { name: 'TV장', w: 1.6, d: .4, h: .5, color: '#8f8f8f' },
  plant: { name: '화분', w: .4, d: .4, h: 1.2, color: '#7fae6e' }
};
export const MAX_FURNITURE = 20;

// 가구가 바닥에서 차지하는 상자(회전 90°면 가로·세로를 바꾼다).
export function furnitureBox(item) {
  const spec = FURNITURE[item.type], w = item.rot === 90 ? spec.d : spec.w, d = item.rot === 90 ? spec.w : spec.d;
  return { x0: item.x - w / 2, x1: item.x + w / 2, y0: item.y - d / 2, y1: item.y + d / 2, h: spec.h };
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
