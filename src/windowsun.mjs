// 창문 하나의 직사광을 "개구부 면적"으로 판정한다. 개구부(창문 유리면)를 cols × rows 칸으로 나눠 칸 가운데에서 해로 광선을 쏘고,
// 칸마다 막는 것(건물·지형·차양)을 기록한다. 화면(3D 햇빛·바닥 투영)·타임라인·합계가 모두 이 결과 하나를 쓴다.
import { direction, rad, dot, windowPosition, windowBearing, firstBuildingHit, terrainHit, rayHitsBox } from './geometry.mjs';
import { solarPosition } from './solar.mjs';

// 판정 기준(결과 화면에 그대로 표시): 12×8 칸 가운데 광선, 직사광이 닿는 칸이 5% 이상이면 "직사광 가능".
export const SUN_RULE = { cols: 12, rows: 8, minRatio: 0.05 };
export const AWNING_LIMITS = { width: [.3, 12], depth: [.1, 3], gap: [0, 1.5], thick: [.03, .6] };
export const FLOOR_HEIGHT_LIMITS = [2.2, 4.5];

const clamp = (v, [min, max], fallback) => { v = Number(v); return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback; };
// 차양/상부 발코니: 창 가운데 기준 폭, 벽에서 나온 깊이, 창 윗변과의 간격, 판 두께(m). 없으면 null.
export function sanitizeAwning(a) {
  if (!a || typeof a !== 'object') return null;
  const r = v => Math.round(v * 100) / 100;
  return { width: r(clamp(a.width, AWNING_LIMITS.width, 2.4)), depth: r(clamp(a.depth, AWNING_LIMITS.depth, .9)), gap: r(clamp(a.gap, AWNING_LIMITS.gap, .2)), thick: r(clamp(a.thick, AWNING_LIMITS.thick, .15)) };
}
export const sanitizeFloorHeight = v => Math.round(clamp(v, FLOOR_HEIGHT_LIMITS, 2.8) * 100) / 100;

const HEIGHT_NOTE = b => b.estimated ? ` (추정 높이 ${b.height.toFixed(1)}m)` : '';

// 칸 상태 문자열: 'L' = 직사광, 'U:id' = 높이 미상 건물이 있어 판정 불가, 'B:id' = 건물, 'T' = 지형, 'A' = 차양.
export function openingSun({ room, win, floor = 1, floorHeight = 2.8, sun, buildings, terrain = null, cols = SUN_RULE.cols, rows = SUN_RULE.rows, minRatio = SUN_RULE.minRatio }) {
  const base = { cols, rows, ratio: 0, unknownRatio: 0, cells: null, blockers: [], possible: false };
  if (sun.altitude <= 0) return { ...base, status: 'night', reason: '태양이 지평선 아래' };
  const normal = direction(windowBearing(room, win.wall)), s = direction(sun.azimuth);
  if (dot(normal, s) <= 0) return { ...base, status: 'behind', reason: '창문 반대편의 태양' };
  const tan = Math.tan(rad(sun.altitude)), cosAlt = Math.cos(rad(sun.altitude));
  const storey = (floor - 1) * floorHeight; // 이 층 바닥의 지반 기준 높이
  const centre = windowPosition(room, win.wall, win.offset), next = windowPosition(room, win.wall, win.offset + 1);
  const tangent = { x: next.x - centre.x, y: next.y - centre.y };
  let awning = null;
  if (win.awning) { // 창문 좌표계(가로 = 벽 방향, 세로 = 벽 바깥, 높이 = 층 바닥 기준)에서 차양 상자와 해 방향
    const z0 = win.sill + win.height + win.awning.gap;
    awning = { box: { x0: -win.awning.width / 2, x1: win.awning.width / 2, y0: 0, y1: win.awning.depth, z0, h: z0 + win.awning.thick }, dir: { x: dot(s, tangent) * cosAlt, y: dot(s, normal) * cosAlt, z: Math.sin(rad(sun.altitude)) } };
  }
  const cells = Array.from({ length: rows }, () => new Array(cols).fill('L'));
  const info = new Map(); // key -> { kind, id, name, count, building }
  const note = (key, meta) => { const e = info.get(key) ?? { ...meta, key, count: 0 }; e.count++; info.set(key, e); };
  for (let c = 0; c < cols; c++) {
    const u = -win.width / 2 + (c + .5) * win.width / cols;
    const origin = windowPosition(room, win.wall, win.offset + u);
    const hits = buildings.map(b => firstBuildingHit(origin, sun.azimuth, [b])).filter(Boolean).sort((a, b) => a.distance - b.distance);
    for (let r = 0; r < rows; r++) {
      const local = win.sill + (r + .5) * win.height / rows, z = storey + local;
      let state = 'L';
      const facing = dot(s, normal);
      const reveal = win.reveal || 0;
      const edgeU = u + reveal * dot(s, tangent) / facing;
      const edgeZ = local + reveal * tan / facing;
      if (reveal && (Math.abs(edgeU) > win.width / 2 || edgeZ > win.sill + win.height)) {
        state = 'R'; note('R', { kind: 'reveal', id: null, name: '창틀·벽 깊이' });
      }
      else if (awning && rayHitsBox({ x: u, y: 0, z: local }, awning.dir, awning.box) !== false) { state = 'A'; note('A', { kind: 'awning', id: null, name: '차양·발코니' }); }
      else {
        let unknown = null, blocker = null;
        for (const hit of hits) {
          const b = hit.building;
          if (b.height === null || b.height === undefined) { unknown ??= hit; continue; }
          if ((b.base || 0) + b.height >= z + hit.distance * tan) { blocker = hit; break; }
        }
        if (blocker) { state = `B:${blocker.building.id}`; note(state, { kind: 'building', id: blocker.building.id, name: blocker.building.name, building: blocker.building, distance: blocker.distance }); }
        else if (terrainHit(terrain, sun, z)) { state = 'T'; note('T', { kind: 'terrain', id: null, name: '지형(산·언덕)' }); }
        else if (unknown) { state = `U:${unknown.building.id}`; note(state, { kind: 'unknown', id: unknown.building.id, name: unknown.building.name, building: unknown.building, distance: unknown.distance }); }
      }
      cells[r][c] = state;
    }
  }
  const total = rows * cols, blockedCount = [...info.values()].reduce((n, e) => n + e.count, 0), lit = total - blockedCount;
  const unknownCount = [...info.values()].filter(e => e.kind === 'unknown').reduce((n, e) => n + e.count, 0);
  const ratio = lit / total, unknownRatio = unknownCount / total;
  const blockers = [...info.values()].map(e => ({ ...e, share: e.count / total })).sort((a, b) => b.share - a.share);
  const status = ratio >= minRatio ? 'lit' : ratio + unknownRatio >= minRatio ? 'unknown' : 'blocked';
  const top = blockers[0];
  const reason = status === 'lit'
    ? ratio >= .995 ? '맑은 하늘 기준 직사광 가능' : `개구부의 ${Math.round(ratio * 100)}%에 직사광${top ? ` · 가린 것: ${top.name}` : ''}`
    : !top ? '직사광 차단'
    : top.kind === 'unknown' ? `${top.name} 높이 미상`
    : top.kind === 'terrain' ? '지형(산·언덕) 차폐'
    : top.kind === 'reveal' ? '창틀·벽 깊이로 차폐'
    : top.kind === 'awning' ? '차양·발코니가 가림'
    : `${top.name} 차폐${HEIGHT_NOTE(top.building)}`;
  return { cols, rows, ratio, unknownRatio, cells, blockers, status, possible: status === 'lit' ? true : status === 'unknown' ? null : false, reason };
}

// 직사광이 닿는 칸을 세로로 이어 붙인 덩어리: 3D·바닥 투영이 그릴 창문 조각. rows[r0..r1] 높이 범위, col 한 칸.
export function litRuns(result) {
  const runs = [];
  if (!result.cells) return runs;
  for (let c = 0; c < result.cols; c++) {
    let start = -1;
    for (let r = 0; r <= result.rows; r++) {
      const on = r < result.rows && result.cells[r][c] === 'L';
      if (on && start < 0) start = r;
      if (!on && start >= 0) { runs.push({ col: c, row0: start, row1: r - 1 }); start = -1; }
    }
  }
  return runs;
}

const intervalsOf = (flags, step) => {
  const out = []; let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i] === 1;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { out.push({ start: start * step, end: i * step }); start = -1; }
  }
  return out;
};

// 하루(한국 시간 date) 동안 step분 간격으로 판정한다. lit/unk는 구간별 0/1, blockers는 막은 쪽별 "막힌 개구부 면적 × 시간"(분).
export function windowDay({ date, site, step = 1, ...context }) {
  const n = Math.ceil(1440 / step), lit = new Uint8Array(n), unk = new Uint8Array(n), ratio = new Float32Array(n);
  const start = new Date(`${date}T00:00:00+09:00`).getTime(), blockers = new Map();
  let sunMinutes = 0;
  for (let i = 0; i < n; i++) {
    const sun = solarPosition(new Date(start + i * step * 60000), site.latitude, site.longitude);
    if (sun.altitude <= 0) continue;
    const r = openingSun({ ...context, sun });
    if (r.status === 'behind') continue;
    sunMinutes += step; ratio[i] = r.ratio;
    if (r.status === 'lit') lit[i] = 1; else if (r.status === 'unknown') unk[i] = 1;
    for (const b of r.blockers) { const e = blockers.get(b.key) ?? { ...b, minutes: 0 }; e.minutes += b.share * step; blockers.set(b.key, e); }
  }
  return { step, lit, unk, ratio, intervals: intervalsOf(lit, step), total: lit.reduce((a, b) => a + b, 0) * step, unknownMinutes: unk.reduce((a, b) => a + b, 0) * step, sunMinutes, blockers: [...blockers.values()].sort((a, b) => b.minutes - a.minutes) };
}

// 방 전체: 창문마다의 구간을 합집합으로(같은 시각에 여러 창이 들어도 한 번만 센다). 판정 불가는 직사광이 아닌 시각만 센다.
export function unionDays(days) {
  if (!days.length) return null;
  const { step } = days[0], n = days[0].lit.length, lit = new Uint8Array(n), unk = new Uint8Array(n);
  for (let i = 0; i < n; i++) { for (const d of days) { if (d.lit[i]) lit[i] = 1; else if (d.unk[i]) unk[i] = 1; } if (lit[i]) unk[i] = 0; }
  return { step, lit, unk, intervals: intervalsOf(lit, step), total: lit.reduce((a, b) => a + b, 0) * step, unknownMinutes: unk.reduce((a, b) => a + b, 0) * step };
}

// solsticeVerdict가 읽는 모양(samples)으로 바꾼다.
export const daySamples = day => ({ stepMinutes: day.step, samples: Array.from(day.lit, (v, i) => ({ minute: i * day.step, active: v === 1, unknown: day.unk[i] === 1 })) });
export const flagRuns = intervalsOf;
