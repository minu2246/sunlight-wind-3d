import { sanitizeFurniture } from './furniture.mjs';
import { sanitizeAwning, sanitizeFloorHeight } from './windowsun.mjs';
import { sanitizeRoomNames, sanitizeWalls, sanitizeNotch, sanitizeNotches, sanitizePoly } from './walls.mjs';

// 화면 상태(장소·내 건물·방 위치·방 크기·창문·가구·층수·날짜·시간)를 URL 해시(#s=…)에 담고 되살린다.
// 서버에는 아무것도 저장하지 않는다. 링크는 누구나 만들 수 있으므로 되살릴 때 모든 값을 검사한다.
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const num = (v, min, max) => { v = Number(v); return Number.isFinite(v) && v >= min && v <= max ? v : undefined; };
const point = p => p && num(p.x, -1000, 1000) !== undefined && num(p.y, -1000, 1000) !== undefined ? { x: +p.x, y: +p.y } : null;
const round = p => p && { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };

function validHeights(entries) {
  if (!Array.isArray(entries)) return undefined;
  return entries.slice(0, 250).filter(entry => Array.isArray(entry) && typeof entry[0] === 'string'
    && entry[0].length <= 160 && typeof entry[1] === 'number' && Number.isFinite(entry[1])
    && entry[1] >= 1 && entry[1] <= 300);
}

export function encodeShare({ place, home, anchor, settings, heights }) {
  const s = { roomWidth: +settings.roomWidth || undefined, roomDepth: +settings.roomDepth || undefined,
    furniture: (settings.furniture || []).map(f => ({ type: f.type, x: Math.round(f.x * 100) / 100, y: Math.round(f.y * 100) / 100, rot: f.rot, ...(f.w != null && { w: f.w }), ...(f.d != null && { d: f.d }), ...(f.h != null && { h: f.h }) })),
    rotation: +settings.rotation, floor: +settings.floor, minute: +settings.minute, date: settings.date, selectedWindow: settings.selectedWindow,
    floorHeight: sanitizeFloorHeight(settings.floorHeight), ceilingHeight: settings.ceilingHeight, roomShape: settings.roomShape, partition: settings.partition, ...(settings.roomShape === 'free' && settings.poly && { poly: settings.poly }), ...(settings.walls?.length && { walls: sanitizeWalls(settings.walls) }), ...(settings.roomNames?.length && { roomNames: sanitizeRoomNames(settings.roomNames) }), ...(settings.roomShape === 'l' && (settings.notches || settings.notch) && { notches: settings.notches ?? [settings.notch] }),
    windows: settings.windows.map(w => ({ wall: w.wall, ...(typeof w.name === 'string' && w.name.trim() && { name: w.name.trim().slice(0, 40) }), ...(w.fixed === true && { fixed: true }), ...(w.openingType === 'casement' && { openingType: 'casement' }), ...(typeof w.reveal === 'number' && w.reveal > 0 && { reveal: num(w.reveal, 0, 1) }), ...(typeof w.openRatio === 'number' && w.openRatio < 1 && { openRatio: num(w.openRatio, 0, 1) }), width: w.width, height: w.height, sill: w.sill, offset: Math.round(w.offset * 100) / 100, ...(w.awning && { awning: w.awning }) })) };
  const state = { v: 1, p: { n: place.name, lat: place.lat, lon: place.lon, pnu: place.pnu || undefined }, h: round(home), a: round(anchor), s, heights: validHeights(heights) };
  return b64url(new TextEncoder().encode(JSON.stringify(state)));
}

export function decodeShare(text) {
  let raw;
  try { raw = JSON.parse(new TextDecoder().decode(unb64url(String(text)))); } catch { return null; }
  const p = raw?.p, lat = num(p?.lat, -90, 90), lon = num(p?.lon, -180, 180);
  if (raw?.v !== 1 || lat === undefined || lon === undefined) return null;
  const s = raw.s || {}, walls = ['south', 'east', 'west', 'north'];
  const windows = Array.isArray(s.windows) ? s.windows.slice(0, 12).filter(w => walls.includes(w?.wall) || /^p\d{1,2}$/.test(w?.wall))
    .map(w => ({ wall: w.wall, ...(typeof w.name === 'string' && w.name.trim() && { name: w.name.trim().slice(0, 40) }), ...(w.fixed === true && { fixed: true }), ...(w.openingType === 'casement' && { openingType: 'casement' }), ...(typeof w.reveal === 'number' && w.reveal > 0 && { reveal: num(w.reveal, 0, 1) }), ...(num(w.openRatio, 0, 1) < 1 && { openRatio: num(w.openRatio, 0, 1) }), width: num(w.width, .3, 6) ?? 1.8, height: num(w.height, .3, 2.8) ?? 1.2, sill: num(w.sill, 0, 2.5) ?? .9, offset: num(w.offset, -10, 10) ?? 0, awning: sanitizeAwning(w.awning) })) : [];
  return {
    place: { name: String(p.n || `${lat},${lon}`).slice(0, 120), lat, lon, pnu: /^\d{19}$/.test(p.pnu) ? p.pnu : undefined },
    home: point(raw.h), anchor: point(raw.a), ...(Array.isArray(raw.heights) && { heights: validHeights(raw.heights) }),
    // 예전 링크에는 방 크기·가구가 없다: 그때는 기본 방(6×5m)·가구 없음으로 연다.
    settings: { ...(s.roomShape === 'l' && (Array.isArray(s.notches) || s.notch) && { notches: sanitizeNotches(Array.isArray(s.notches) ? s.notches : [s.notch], num(s.roomWidth, 2, 12) ?? 6, num(s.roomDepth, 2, 12) ?? 5) }), ...(Array.isArray(s.walls) && s.walls.length && { walls: sanitizeWalls(s.walls) }), ...(Array.isArray(s.roomNames) && s.roomNames.length && { roomNames: sanitizeRoomNames(s.roomNames) }), ...((s.roomShape === 'l' || s.roomShape === 'free') && { roomShape: s.roomShape }), ...(s.roomShape === 'free' && Array.isArray(s.poly) && { poly: sanitizePoly(s.poly, num(s.roomWidth, 2, 12) ?? 6, num(s.roomDepth, 2, 12) ?? 5) }), ...(['open', 'closed'].includes(s.partition) && { partition: s.partition }), ...(typeof s.ceilingHeight === 'number' && { ceilingHeight: sanitizeFloorHeight(s.ceilingHeight) }), floorHeight: s.floorHeight === undefined ? undefined : sanitizeFloorHeight(s.floorHeight), roomWidth: num(s.roomWidth, 2, 12) ?? 6, roomDepth: num(s.roomDepth, 2, 12) ?? 5, furniture: sanitizeFurniture(s.furniture),
      rotation: num(s.rotation, -180, 180), floor: num(s.floor, 1, 60), minute: num(s.minute, 0, 1435),
      date: /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined, windows, selectedWindow: num(s.selectedWindow, 0, 11) }
  };
}
