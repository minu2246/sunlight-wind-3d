// 방 나누기와 문 연결. 방 바닥을 20cm 격자로 나눠 벽(바닥에 닿는 상자)에 막힌 칸을 빼고, 이어진 칸끼리 한 방으로 묶는다.
// 문 자리는 막힌 것으로 쳐서 열린 문으로도 방이 갈라져 보이게 하고, 열린 문의 양옆 방만 서로 이어진 것으로 본다(닫힌 문은 잇지 않는다).
const CELL = .2;
const rad = d => (d || 0) * Math.PI / 180;

const inBox = (p, b) => {
  const a = rad(b.rot), c = Math.cos(a), s = Math.sin(a), dx = p.x - (b.cx || 0), dy = p.y - (b.cy || 0);
  const u = c * dx - s * dy, v = s * dx + c * dy;
  return u >= b.x0 && u <= b.x1 && v >= b.y0 && v <= b.y1;
};

// 벽 조각의 문(열림·닫힘)과 예전 칸막이의 문을 같은 모양으로: 중심(x, y), 각도 rot, 폭 w, 벽 두께 thick, 열림 여부.
export function doorsOf(walls, partition) {
  const doors = (walls ?? []).filter(w => w.doorState).map(w => {
    const a = rad(w.rot);
    return { x: w.x + w.doorPos * Math.cos(a), y: w.y - w.doorPos * Math.sin(a), rot: w.rot, w: w.doorW, thick: w.thick, open: w.doorState === 'open' };
  });
  if (partition === 'open' || partition === 'closed') doors.push({ x: 0, y: 0, rot: 0, w: .8, thick: .12, open: partition === 'open' });
  return doors;
}

export function buildRooms({ W, D, boxes = [], doors = [] }) {
  const cols = Math.ceil(W / CELL), rows = Math.ceil(D / CELL), at = (c, r) => r * cols + c;
  const centre = (c, r) => ({ x: -W / 2 + (c + .5) * W / cols, y: D / 2 - (r + .5) * D / rows });
  const low = boxes.filter(b => (b.z0 ?? 0) < 1);
  const gaps = doors.map(d => ({ x0: -d.w / 2, x1: d.w / 2, y0: -d.thick / 2 - .1, y1: d.thick / 2 + .1, cx: d.x, cy: d.y, rot: d.rot }));
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const p = centre(c, r);
    if (low.some(b => inBox(p, b)) || gaps.some(g => inBox(p, g))) blocked[at(c, r)] = 1;
  }
  const label = new Int16Array(cols * rows).fill(-1), sizes = [];
  for (let start = 0; start < label.length; start++) {
    if (blocked[start] || label[start] >= 0) continue;
    const id = sizes.length; let n = 0; const stack = [start]; label[start] = id;
    while (stack.length) {
      const i = stack.pop(); n++; const c = i % cols, r = (i - c) / cols;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const j = at(cc, rr); if (!blocked[j] && label[j] < 0) { label[j] = id; stack.push(j); }
      }
    }
    sizes.push(n);
  }
  const labelAt = (x, y) => {
    const c = Math.floor((x + W / 2) / (W / cols)), r = Math.floor((D / 2 - y) / (D / rows));
    return c < 0 || r < 0 || c >= cols || r >= rows ? -1 : label[at(c, r)];
  };
  const minCells = 8; // 0.32㎡보다 작은 조각(벽과 모서리 사이 틈)은 방으로 세지 않는다
  const real = id => id >= 0 && sizes[id] >= minCells;
  const edges = [];
  for (const d of doors) {
    if (!d.open) continue;
    const a = rad(d.rot), ux = Math.cos(a), uy = -Math.sin(a), vx = Math.sin(a), vy = Math.cos(a), off = d.thick / 2 + .3;
    const side = k => new Set([-.3, 0, .3].map(t => labelAt(d.x + ux * t * d.w + vx * off * k, d.y + uy * t * d.w + vy * off * k)).filter(real));
    const A = side(1), B = side(-1);
    for (const p of A) for (const q of B) if (p !== q) edges.push({ a: p, b: q, door: { x: d.x, y: d.y } });
  }
  // a에서 b까지 열린 문으로 가는 문 목록(가까운 순). 못 가면 null, 같은 방이면 [].
  const route = (a, b) => {
    if (a === b) return [];
    const prev = new Map([[a, null]]), queue = [a];
    while (queue.length) {
      const cur = queue.shift();
      for (const e of edges) {
        const next = e.a === cur ? e.b : e.b === cur ? e.a : null;
        if (next === null || prev.has(next)) continue;
        prev.set(next, { from: cur, door: e.door });
        if (next === b) { const out = []; for (let k = b; prev.get(k); k = prev.get(k).from) out.unshift(prev.get(k).door); return out; }
        queue.push(next);
      }
    }
    return null;
  };
  const roomIds = sizes.map((n, id) => id).filter(real);
  // 방마다 넓이와 방 안의 대표 점(무게중심에 가장 가까운 칸). 이름·용도를 붙일 때 쓴다.
  const acc = sizes.map(() => ({ x: 0, y: 0 })), cellArea = W / cols * D / rows;
  label.forEach((id, i) => { if (id >= 0) { const p = centre(i % cols, Math.floor(i / cols)); acc[id].x += p.x; acc[id].y += p.y; } });
  const list = roomIds.map(id => {
    const cx = acc[id].x / sizes[id], cy = acc[id].y / sizes[id]; let best = null, bd = Infinity;
    label.forEach((l, i) => { if (l === id) { const p = centre(i % cols, Math.floor(i / cols)), d = (p.x - cx) ** 2 + (p.y - cy) ** 2; if (d < bd) { bd = d; best = p; } } });
    return { id, area: sizes[id] * cellArea, x: best.x, y: best.y };
  });
  return {
    count: roomIds.length, edges, list,
    labelAt,
    // 창문 바로 안쪽(방 가운데 쪽으로 30cm) 점이 속한 방. 막힌 곳이면 50cm 쪽도 본다. 못 찾으면 -1.
    windowRoom(pos) {
      const len = Math.hypot(pos.x, pos.y) || 1;
      for (const d of [.3, .5]) { const id = labelAt(pos.x * (1 - d / len), pos.y * (1 - d / len)); if (real(id)) return id; }
      return -1;
    },
    // 방 둘이 열린 문으로 이어져 있나. 어느 쪽이든 방을 못 찾았으면 판단할 수 없어 이어진 것으로 둔다.
    connected: (a, b) => a < 0 || b < 0 || route(a, b) !== null,
    route
  };
}
