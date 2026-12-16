import { recommendVentilation } from './vent-forecast.mjs';
import { buildRooms, doorsOf } from './rooms.mjs';
import { MAX_WALLS, DOOR_HEIGHT, ROOM_USES, sanitizeRoomNames, sanitizeWall, sanitizeWalls, wallBoxes, sanitizeNotch, sanitizeNotches, notchBoxes, touchesBox, MAX_POLY, defaultPoly, sanitizePoly, polyBlocks, polyBoxes } from './walls.mjs';
import { floorExposure, setupSunWorkspace } from './sun-workspace.mjs';
let analysisState;
const roomHistory = { undo: [], redo: [], before: null };
let analysisMode = "both";
import { WALLS, wallFrame, isEdgeWall, edgeIndex, add, scale, direction, rotate, windowPosition, windowBearing, rectangle, firstBuildingHit, rad, floorPatch, projectAlong, exitPoint, lightReach, skyFactor, sunReaches, convexHull, rayHitsBox } from './geometry.mjs';
import { FURNITURE, FURNITURE_LIMITS, sizeOf, MAX_FURNITURE, freeSpot, furnitureBox, furnitureParts, partPoint, partCorners, insideFurniture, keepInside, sanitizeFurniture } from './furniture.mjs';
import { solarPosition, solsticeVerdict } from './solar.mjs';
import { openingSun, litRuns, windowDay, unionDays, flagRuns, sanitizeAwning, sanitizeFloorHeight, daySamples as dayToSamples, SUN_RULE } from './windowsun.mjs';
import { normalizeBuildings, estimateMissingHeights, geojsonCenter, pickHomeBuilding, toLocal, wallAnchor, wallHit } from './geodata.mjs';
import { fitCamera, drawNeighborhood, pointInPolygon, PYEONG, polygonArea, cornersOutside } from './neighborhood3d.mjs';
import { facadeColor, createRealMap } from './map3d.mjs';
import { SEASONS, SECTOR_NAMES, windowWind, roomVentilation, windGrade, draftShare, windPeriod, prevailing, windAtHeight, windHotspots } from './wind.mjs';
import { encodeShare, decodeShare } from './share.mjs';
import { flowSetup, streamlines, passBy, seeded, lengths, pointAt } from './windflow.mjs';

const $ = id => document.getElementById(id);
const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 0 };
// 자유 윤곽이면 윤곽 꼭짓점(방 기준 좌표). 창문이 윤곽 변('p3' 등)에 놓일 때 geometry의 wallFrame이 이것을 쓴다.
Object.defineProperty(room, 'poly', { enumerable: true, get() { try { return settings.roomShape === 'free' ? currentPoly() : null; } catch { return null; } } });
const site = { latitude: 37.5665, longitude: 126.978 };
let importedBuildings = null, terrain = null; // terrain: 지형 고도(주소 지반고, 방위별 단면). 없으면 평지로 계산
let homeId = null;
let provisionalId = null; // 주소 건물로 확인되지 않은 자동 선택 건물
const FURNITURE_SHOWN = 3; let furnitureListOpen = false; // 가구 햇빛 목록: 접었을 때 보이는 줄 수, 펼침 여부
let roads = []; // 지도 타일에서 꺼낸 길 [{cls, width, points}] (지역 좌표 m). 02 평면 지도·03 창밖 땅에 그린다.
let blockerId = null; // 결과에서 눌러 지도·3D에 빨갛게 강조 중인 가림 건물 id
let roomAnchor = null; // 클릭한 외벽 안쪽에 붙인 방 중심. 없으면 건물 중심에 임시 배치
let mapTransform = null; // 2D 위치도 화면 좌표 → 지역 좌표 변환용
let miniZoom = 1, mapZoom = 4; // 2D 위치도 배율. 1 = 불러온 건물 전체, 기본은 방 주변 확대
let searchResults = [];
let currentPlace = null; // 공유 링크에 담을 마지막으로 불러온 장소
let requestVersion = 0;
let realMap = null;
async function json(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '데이터를 가져오지 못했습니다.');
  return data;
}
const HEIGHT_NOTES = { levels: ' (층수 추정)', nearby: ' (주변 건물로 추정)', small: ' (소형 부속 건물 추정 3m)' };
const heightNote = b => b.height === null ? '높이 미상' : `${b.height.toFixed(1)}m${b.userEdited ? ' (직접 수정)' : b.estimated ? HEIGHT_NOTES[b.heightSource] ?? ' (추정)' : ''}`;
// 사용자가 고친 건물 높이(건물 id → m). 대장에 층수가 잘못 적힌 주변 건물 등을 바로잡는다. 이 브라우저에 저장.
let heightEdits = {}; try { heightEdits = JSON.parse(localStorage.getItem('sunlight-heights') || '{}') || {}; } catch {}
let editMode = false, editId = null, typingHeight = false;
// 저장 키: 원본 자료 id + 부분 번호(건물 id 가운데의 목록 순번은 검색마다 바뀌므로 뺀다).
const editKey = b => `${b.sourceId ?? b.id}:${String(b.id).split(":").at(-1)}`;
const sceneHeightOverrides = () => (importedBuildings ?? []).filter(b => b.userEdited).map(b => [editKey(b), b.height]);
const editTarget = () => editMode ? editId : homeId; // 고치기 모드에서 아직 안 골랐으면 null
function applyHeightEdits(list, edits = heightEdits) {
  return list.map(b => { const h = Number(edits instanceof Map ? edits.get(editKey(b)) : edits[editKey(b)]); return h >= 1 && h <= 300 ? { ...b, original: b.original ?? { height: b.height, estimated: b.estimated, heightSource: b.heightSource }, height: h, estimated: false, userEdited: true } : b; });
}
function selectBuildings(result, label, pnu, importedHeights) {
  const parsed = normalizeBuildings(result.geojson, site, { radius: 400 });
  if (!parsed.buildings.length) throw new Error('이 위치 근처에 표시 가능한 건물이 없습니다. 다른 장소를 선택하세요.');
  importedBuildings = applyHeightEdits(estimateMissingHeights(parsed.buildings), importedHeights); editId = null;
  terrain = result.terrain || null; syncVworld();
  const selector = $('homeBuilding'); selector.replaceChildren();
  for (const building of importedBuildings) selector.add(new Option(`${building.name} · ${heightNote(building)}`, building.id));
  selector.disabled = false;
  roomAnchor = null;
  const pick = pickHomeBuilding(importedBuildings, undefined, pnu);
  homeId = pick.building.id;
  provisionalId = pick.provisional ? homeId : null;
  selector.value = homeId;
  if (pick.provisional) selector.selectedOptions[0].text += ` · 임시 선택(주소 건물 아님, 약 ${Math.round(pick.distance)}m)`;
  $('dataStatus').textContent = `${pick.provisional ? `⚠ 주소 좌표를 포함하는 건물 윤곽이 데이터에 없습니다. 약 ${Math.round(pick.distance)}m 떨어진 가장 가까운 건물을 임시 선택했을 뿐 주소의 건물이 아닐 수 있습니다. 지도에서 실제 건물을 직접 선택하세요.` : '주소 좌표 또는 지번(필지)에 해당하는 건물을 자동 선택했습니다.'} ${label}: 건물 ${importedBuildings.length}개 표시 · 높이 미상 ${importedBuildings.filter(b => b.height === null).length}개 · 대장 기록 없어 추정 ${importedBuildings.filter(b => ['nearby', 'small'].includes(b.heightSource)).length}개. 목록에서 실제 집 건물을 선택하세요. ${terrain ? `지형 반영(주소 지반고 ${Math.round(terrain.ground)}m, 건물 바닥 높이 차 ${Math.round(Math.min(...importedBuildings.map(b => b.base)))}~+${Math.round(Math.max(...importedBuildings.map(b => b.base)))}m). ` : `⚠ 지형 고도를 받지 못해 평지로 계산합니다${result.terrainError ? ` (${result.terrainError})` : ''}. `}${result.status === 'partial' || result.truncated ? '일부 건물 자료가 누락되었을 수 있습니다.' : ''}`;
  render();
}
async function loadPlace(place, importedHeights) {
  roomHistory.undo.length = 0; roomHistory.redo.length = 0; roomHistory.before = null;
  const version = ++requestVersion;
  $('dataStatus').textContent = `${place.name} 주변 건물을 불러오는 중…`;
  try {
    const result = await json(`/api/buildings?lat=${encodeURIComponent(place.lat)}&lon=${encodeURIComponent(place.lon)}`);
    if (version !== requestVersion) return;
    site.latitude = place.lat; site.longitude = place.lon; currentPlace = place; syncVworld();
    loadWind(place.lat, place.lon);
    selectBuildings(result, place.name, place.pnu, importedHeights);
  } catch (error) { if (version === requestVersion) $('dataStatus').textContent = `건물 불러오기 실패: ${error.message}`; }
}
$('placeForm').addEventListener('submit', async event => {
  event.preventDefault();
  const version = ++requestVersion;
  $('dataStatus').textContent = '장소를 검색하는 중…';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search); // 새로 검색하면 이전 공유 상태를 주소에서 지운다
  try {
    const result = await json(`/api/places?q=${encodeURIComponent($('placeQuery').value.trim())}`);
    if (version !== requestVersion) return;
    searchResults = result.places;
    const selector = $('placeResults'); selector.replaceChildren();
    if (!searchResults.length) throw new Error('검색 결과가 없습니다. 다른 주소나 장소명을 입력하세요.');
    for (const [i, place] of searchResults.entries()) selector.add(new Option(`${place.name}${place.detail ? ` · ${place.detail}` : ''}`, String(i)));
    selector.disabled = false;
    await loadPlace(searchResults[0]);
  } catch (error) { if (version === requestVersion) $('dataStatus').textContent = `장소 검색 실패: ${error.message}`; }
});
$('placeResults').addEventListener('change', event => { const place = searchResults[Number(event.target.value)]; if (place) loadPlace(place); });
const defaults = { roomWidth: 6, roomDepth: 5, wall: 'south', rotation: 0, floor: 3, height: 16, minute: 720, winWidth: 1.8, winHeight: 1.2, winSill: 0.9, floorHeight: 2.8, date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) };
let settings;
try { settings = { ...defaults, ...JSON.parse(localStorage.getItem('sunlight-demo') || '{}') }; } catch { settings = { ...defaults }; }
// 방의 창문 목록. 왼쪽 설정의 벽·창문 크기 입력은 선택한 창문을 편집한다.
const wallLength = wall => wallFrame(room, wall).len;
const validWall = wall => isEdgeWall(wall) ? (settings.roomShape === 'free' && edgeIndex(wall) < currentPoly().length ? wall : 'south') : (wall in WALLS ? wall : 'south');
const outDir = wall => direction(wallFrame(room, wall).angle);
// 윤곽 변이 있는 윤곽이면 창문 선택칸에 변 목록을 넣는다(모양이 바뀔 때만 다시 만든다).
let wallOptKey = '';
function syncWallOptions() {
  const free = settings.roomShape === 'free', poly = free ? currentPoly() : [];
  const key = free ? poly.map(p => p.x + ',' + p.y).join(';') : '';
  if (key === wallOptKey && $('wall').options.length >= 4) return;
  wallOptKey = key;
  const names = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  const edges = poly.map((_, i) => { const b = (wallFrame(room, 'p' + i).angle + room.rotation + 360) % 360; return `<option value="p${i}">윤곽 변 ${i + 1} · ${names[Math.round(b / 45) % 8]}향</option>`; }).join('');
  $('wall').innerHTML = '<option value="south">남쪽 벽</option><option value="east">동쪽 벽</option><option value="west">서쪽 벽</option><option value="north">북쪽 벽</option>' + edges;
  $('wall').value = validWall(settings.wall);
}
function fitWindow(w) {
  w = { ...w, wall: validWall(w.wall) };
  const n = (v, min, max, fallback) => { v = Number(v); return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback; };
  const fh = sanitizeFloorHeight(settings.ceilingHeight ?? settings.floorHeight);
  const width = Math.floor(n(w.width, .3, wallLength(w.wall), 1.8) * 100 + 1e-6) / 100, sill = n(w.sill, 0, Math.min(2.5, fh - .3), .9), slack = (wallLength(w.wall) - width) / 2;
  return { wall: w.wall, name: typeof w.name === 'string' ? w.name.trim().slice(0, 40) : '', fixed: w.fixed === true, reveal: n(w.reveal, 0, 1, 0), openRatio: n(w.openRatio, 0, 1, 1), openingType: w.openingType === "casement" ? "casement" : "sliding", width, sill, height: Math.round(Math.min(n(w.height, .3, fh, 1.2), fh - sill) * 100) / 100, offset: n(w.offset, -slack, slack, 0), awning: sanitizeAwning(w.awning) };
}
const current = () => settings.windows[settings.selectedWindow] ?? settings.windows[0];
function storeSelected() { Object.assign(current(), fitWindow({ ...current(), wall: settings.wall, width: settings.winWidth, height: settings.winHeight, sill: settings.winSill })); }
function selectWindow(i) {
  settings.selectedWindow = i; syncWallOptions();
  const w = current();
  Object.assign(settings, { wall: w.wall, winWidth: w.width, winHeight: w.height, winSill: w.sill });
  for (const id of ['wall', 'winWidth', 'winHeight', 'winSill']) $(id).value = settings[id];
  syncAwningInputs();
}
function syncAwningInputs() {
  const a = current().awning;
  $('awningOn').checked = !!a;
  for (const [id, key, fallback] of [['awnWidth', 'width', 2.4], ['awnDepth', 'depth', .9], ['awnGap', 'gap', .2], ['awnThick', 'thick', .15]]) { $(id).value = a?.[key] ?? fallback; $(id).disabled = !a; }
}
function initWindows() {
  settings.floorHeight = sanitizeFloorHeight(settings.floorHeight); $('floorHeight').value = settings.floorHeight;
  if (!Array.isArray(settings.windows) || !settings.windows.length) settings.windows = [fitWindow({ wall: settings.wall, width: settings.winWidth, height: settings.winHeight, sill: settings.winSill })];
  settings.windows = settings.windows.map(fitWindow);
  selectWindow(Math.min(Number(settings.selectedWindow) || 0, settings.windows.length - 1));
}
// 방 크기(2~12m)를 설정에서 room에 옮긴다. 창문 맞춤(fitWindow)이 room 크기를 쓰므로 창문을 불러오기 전에 해야 한다.
function applyRoomSize() {
  const n = (v, fallback) => { v = Number(v); return Number.isFinite(v) ? Math.round(Math.max(2, Math.min(12, v)) * 10) / 10 : fallback; };
  room.width = n(settings.roomWidth, 6); room.depth = n(settings.roomDepth, 5);
  settings.roomWidth = room.width; settings.roomDepth = room.depth; $('roomWidth').value = room.width; $('roomDepth').value = room.depth;
}
settings.furniture = sanitizeFurniture(settings.furniture);
applyRoomSize();
initWindows();
const fieldIds = ['wall', 'rotation', 'floor', 'minute', 'date', 'winWidth', 'winHeight', 'winSill'];
for (const id of fieldIds) {
  $(id).value = settings[id];
  $(id).addEventListener('input', () => { settings[id] = $(id).value; if (['wall', 'winWidth', 'winHeight', 'winSill'].includes(id)) storeSelected(); if (id === 'rotation') roomAnchor = null; render(); });
}
$('reset').addEventListener('click', () => {
  settings = { ...defaults, furniture: [] }; selectedFurniture = -1; applyRoomSize(); initWindows();
  importedBuildings = null; homeId = null; provisionalId = null; roomAnchor = null;
  site.latitude = 37.5665; site.longitude = 126.978;
  $('buildingFile').value = '';
  $('homeBuilding').replaceChildren(new Option('파일을 먼저 불러오세요', ''));
  $('homeBuilding').disabled = true;
  $('dataStatus').textContent = '현재 가상 건물 3개 사용 중. 파일은 서버로 전송하거나 자동 저장하지 않습니다.';
  for (const id of fieldIds) $(id).value = settings[id];
  render();
});
$('buildingFile').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('5MB 이하의 파일을 선택하세요.');
    const geojson = JSON.parse(await file.text());
    const center = geojsonCenter(geojson);
    const result = normalizeBuildings(geojson, center, { radius: 500 });
    if (!result.buildings.length) throw new Error('파일 중심에서 500m 안에 읽을 수 있는 건물 도형이 없습니다. WGS84 좌표를 확인하세요.');
    site.latitude = center.latitude; site.longitude = center.longitude; terrain = null; loadWind(center.latitude, center.longitude);
    if (result.buildings.length > 250) throw new Error('현재 검증 화면은 건물 250개까지만 처리합니다. 범위를 줄인 파일을 선택하세요.');
    importedBuildings = applyHeightEdits(estimateMissingHeights(result.buildings)); editId = null;
    const selector = $('homeBuilding'); selector.replaceChildren();
    for (const building of importedBuildings) selector.add(new Option(`${building.name} · ${heightNote(building)}`, building.id));
    selector.disabled = false;
    roomAnchor = null;
    homeId = importedBuildings.reduce((nearest, building) => {
      const center = buildingCenter(building);
      return Math.hypot(center.x, center.y) < Math.hypot(buildingCenter(nearest).x, buildingCenter(nearest).y) ? building : nearest;
    }, importedBuildings[0]).id;
    selector.value = homeId;
    $('dataStatus').textContent = `${file.name}: 건물 ${importedBuildings.length}개 · 높이 미상 ${importedBuildings.filter(b => b.height === null).length}개 · 경고 ${result.warnings.length}개. 방은 선택 건물의 중심에 임시 배치됩니다.`;
    render();
  } catch (error) { $('dataStatus').textContent = `불러오기 실패: ${error.message}`; }
});
$('homeBuilding').addEventListener('change', event => { homeId = event.target.value; provisionalId = null; roomAnchor = null; render(); });
// 선택 건물의 클릭한 외벽에 창문을 두고, 방을 그 벽 안쪽에 붙인다(창문 = 방의 '남쪽' 벽, 회전으로 방향 맞춤).
// ray(3D 지도 클릭 광선)가 있으면 광선이 처음 닿는 벽과 높이(→ 층수)를 쓰고, 없으면(2D 평면도) 클릭점과 가장 가까운 벽.
// 방(폭 room.width)은 그 벽 구간 안에 들어오게 밀어 넣고, 창은 클릭한 자리에 남도록 창 위치(offset)로 보정한다.
function placeWindowAt(point, ray, moveOnly = false) { // moveOnly(2D 지도): 방만 외벽 안쪽으로 옮기고 창문·층은 그대로
  const home = importedBuildings?.find(building => building.id === homeId);
  if (!home) return;
  const base = terrain ? terrain.ground + (home.base || 0) : ray?.ground.z ?? 0; // 해발 m(home.base는 주소 지반고 기준 차이)
  const anchor = (ray && home.height != null && wallHit(home.footprint, base, home.height, ray.camera, ray.ground)) || wallAnchor(home.footprint, point);
  if (!anchor) return;
  if (!moveOnly) { settings.wall = 'south'; $('wall').value = 'south'; }
  settings.rotation = Math.round(((anchor.bearing - 180 + 540) % 360) - 180); $('rotation').value = settings.rotation;
  const length = Math.hypot(anchor.b.x - anchor.a.x, anchor.b.y - anchor.a.y), e = { x: (anchor.b.x - anchor.a.x) / length, y: (anchor.b.y - anchor.a.y) / length };
  const along = (anchor.point.x - anchor.a.x) * e.x + (anchor.point.y - anchor.a.y) * e.y;
  const centerAlong = length >= room.width ? Math.max(room.width / 2, Math.min(length - room.width / 2, along)) : length / 2;
  const wallCenter = add(anchor.a, scale(e, centerAlong)), ex = rotate({ x: 1, y: 0 }, settings.rotation);
  if (!moveOnly) { current().offset = (anchor.point.x - wallCenter.x) * ex.x + (anchor.point.y - wallCenter.y) * ex.y; storeSelected(); }
  roomAnchor = add(wallCenter, scale(direction(anchor.bearing), -room.depth / 2));
  let floorNote = '';
  if (!moveOnly && anchor.z != null && home.height != null) {
    const floor = Math.max(1, Math.min(Number($('floor').max), Math.floor((anchor.z - base) / sanitizeFloorHeight(settings.floorHeight)) + 1));
    settings.floor = String(floor); $('floor').value = floor; floorNote = ` · 클릭한 높이 약 ${Math.round(anchor.z - base)}m → ${floor}층`;
  }
  $('dataStatus').textContent = moveOnly ? `${home.name} 외벽 안쪽으로 방을 옮겼습니다(바깥 방향 ${labelBearing(anchor.bearing)}). 창문은 그대로예요.` : `${home.name} 외벽에 창문을 배치했습니다 · 바깥 방향 ${labelBearing(anchor.bearing)}${floorNote}. 다른 외벽을 클릭하면 옮겨집니다.`;
  render();
}
$('map').addEventListener('click', event => {
  if (!mapTransform || !importedBuildings) return;
  const { unit, width, height, center } = mapTransform;
  placeWindowAt({ x: center.x + (event.offsetX - width / 2) / unit, y: center.y - (event.offsetY - height / 2) / unit }, undefined, true);
});
function pickEditBuilding(id) {
  editId = id; const b = importedBuildings.find(building => building.id === id);
  $('dataStatus').textContent = `높이 고칠 건물: ${b.name} · 지금 ${heightNote(b)}. 높이를 입력하고 "높이 반영"을 누르세요.`;
  render(); $('buildingHeight').focus();
}
$('editHeights').addEventListener('click', () => {
  editMode = !editMode; editId = null;
  $('editHeights').setAttribute('aria-pressed', editMode); $('editHeights').textContent = editMode ? '높이 고치기 끝내기' : '주변 건물 높이 고치기';
  $('dataStatus').textContent = editMode ? '지도(02)에서 높이를 고칠 건물을 누르세요. 내 건물과 창문은 바뀌지 않습니다.' : '높이 고치기를 끝냈습니다.';
  render();
});
$('heightForm').addEventListener('submit', event => {
  event.preventDefault();
  const id = editTarget(), selected = importedBuildings?.find(building => building.id === id);
  if (!selected) return;
  if ($('buildingHeight').value === '') { // 비우고 반영 = 원래 높이로
    delete heightEdits[editKey(selected)]; localStorage.setItem('sunlight-heights', JSON.stringify(heightEdits));
    const back = selected.original ? { ...selected, ...selected.original, userEdited: false } : selected;
    importedBuildings = importedBuildings.map(building => building.id === id ? back : building);
    const option = [...$('homeBuilding').options].find(item => item.value === id);
    if (option) option.textContent = `${back.name} · ${heightNote(back)}`;
    $('dataStatus').textContent = `${back.name} 높이를 원래 값(${heightNote(back)})으로 되돌렸습니다.`;
    render(); return;
  }
  const height = Number($('buildingHeight').value);
  if (!Number.isFinite(height) || height < 1 || height > 300) {
    $('dataStatus').textContent = '건물 높이를 1~300m 사이로 입력하세요.';
    return;
  }
  setBuildingHeight(id, selected, height);
  $('dataStatus').textContent = `${selected.name} 높이를 ${height.toFixed(1)}m로 반영했습니다. 지도·창밖 화면·일조 판정이 갱신됩니다.`;
  render();
});
// 높이 칸에 입력하는 동안 바로 건물이 자란다(1~300m일 때만). 칸을 비우는 것은 "높이 반영"으로 되돌린다.
function setBuildingHeight(id, selected, height) {
  importedBuildings = importedBuildings.map(building =>
    building.id === id ? { ...building, original: building.original ?? { height: building.height, estimated: building.estimated, heightSource: building.heightSource }, height, estimated: false, userEdited: true } : building);
  heightEdits[editKey(selected)] = height; localStorage.setItem('sunlight-heights', JSON.stringify(heightEdits));
  const option = [...$('homeBuilding').options].find(item => item.value === id);
  if (option) option.textContent = `${selected.name} · ${height.toFixed(1)}m (직접 수정)`;
}
$('buildingHeight').addEventListener('input', () => {
  const id = editTarget(), selected = importedBuildings?.find(building => building.id === id), height = Number($('buildingHeight').value);
  if (!selected || $('buildingHeight').value === '' || !(height >= 1 && height <= 300) || height === selected.height) return;
  setBuildingHeight(id, selected, height); typingHeight = true; render(); typingHeight = false;
});

const sceneView = { azimuth: -35, pitch: 58, zoom: 1, pan: { x: 0, y: 0 } };
const scenePointers = new Map();
let sceneHitAreas = [];
let lastPointerDistance = 0;
function sceneBuildings() {
  return importedBuildings || [
    { id: 'demo-home', footprint: rectangle(0, 0, 15, 13), height: 12, name: '예시 집' },
    ...buildings()
  ];
}
function renderScene() {
  const { ctx, width, height } = canvas('neighborhood');
  const scene = sceneBuildings();
  const camera = fitCamera(scene, width, height, sceneView);
  const selected = importedBuildings ? homeId : 'demo-home';
  sceneHitAreas = drawNeighborhood(ctx, scene, room, windowPosition(room, settings.wall), windowBearing(room, settings.wall), camera, selected, editMode ? editId : null);
}
const sceneCanvas = $('neighborhood');
sceneCanvas.addEventListener('pointerdown', event => {
  sceneCanvas.setPointerCapture(event.pointerId);
  scenePointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY, startX: event.offsetX, startY: event.offsetY, moved: false });
  lastPointerDistance = 0;
});
sceneCanvas.addEventListener('pointermove', event => {
  const pointer = scenePointers.get(event.pointerId);
  if (!pointer) return;
  const dx = event.offsetX - pointer.x, dy = event.offsetY - pointer.y;
  if (Math.hypot(event.offsetX - pointer.startX, event.offsetY - pointer.startY) > 5) pointer.moved = true;
  pointer.x = event.offsetX; pointer.y = event.offsetY;
  if (scenePointers.size === 1) {
    sceneView.azimuth = (sceneView.azimuth + dx * .55) % 360;
    sceneView.pitch = Math.max(20, Math.min(78, sceneView.pitch + dy * .25));
  } else if (scenePointers.size === 2) {
    const [a, b] = [...scenePointers.values()];
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPointerDistance) sceneView.zoom = Math.max(.6, Math.min(8, sceneView.zoom * distance / lastPointerDistance));
    lastPointerDistance = distance;
  }
  renderScene();
});
function endScenePointer(event) {
  const pointer = scenePointers.get(event.pointerId);
  if (!pointer) return;
  if (scenePointers.size === 1 && !pointer.moved && importedBuildings) {
    const hit = [...sceneHitAreas].reverse().find(area => pointInPolygon({ x: event.offsetX, y: event.offsetY }, area.vertices));
    if (hit && editMode) pickEditBuilding(hit.id);
    else if (hit) { homeId = hit.id; provisionalId = null; roomAnchor = null; $('homeBuilding').value = homeId; render(); }
  }
  scenePointers.delete(event.pointerId);
  lastPointerDistance = 0;
}
sceneCanvas.addEventListener('pointerup', endScenePointer);
sceneCanvas.addEventListener('pointercancel', event => { scenePointers.delete(event.pointerId); lastPointerDistance = 0; });
sceneCanvas.addEventListener('wheel', event => {
  event.preventDefault();
  sceneView.zoom = Math.max(.6, Math.min(8, sceneView.zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12)));
  renderScene();
}, { passive: false });
$('sceneReset').addEventListener('click', () => {
  Object.assign(sceneView, { azimuth: -35, pitch: 58, zoom: 1, pan: { x: 0, y: 0 } });
  realMap?.reset();
  renderScene();
});

function buildingCenter(building) {
  const count = building.footprint.length;
  return building.footprint.reduce((point, vertex) => ({ x: point.x + vertex.x / count, y: point.y + vertex.y / count }), { x: 0, y: 0 });
}

// 낮밤: 태양고도 +6°(낮) ~ −6°(시민박명 끝, 밤) 사이를 0~1로 잇는다. 1 = 낮, 0 = 밤.
export const daylight = sun => Math.max(0, Math.min(1, (sun.altitude + 6) / 12));
const mixHex = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
// 하루 5분 간격 태양고도로 일출·일몰(고도 −0.833°)과 시간 막대의 낮밤 띠를 만든다. 날짜·위치가 같으면 다시 계산하지 않는다.
let sunDayKey = '';
function drawSunDay() {
  const key = `${settings.date}:${site.latitude.toFixed(3)}:${site.longitude.toFixed(3)}`;
  if (key === sunDayKey) return; sunDayKey = key;
  const start = new Date(`${settings.date}T00:00:00+09:00`).getTime(), alt = m => solarPosition(new Date(start + m * 60000), site.latitude, site.longitude).altitude;
  let rise = null, set = null; const stops = [];
  for (let m = 0; m <= 1440; m += 5) {
    const a = alt(m), b = alt(m + 5);
    if (a < -.833 && b >= -.833) rise = m + 5 * (-.833 - a) / (b - a);
    if (a >= -.833 && b < -.833) set = m + 5 * (a + .833) / (a - b);
    if (m % 20 === 0) { const d = Math.max(0, Math.min(1, (a + 6) / 12)); stops.push(`${d >= 1 ? '#f3d48a' : d <= 0 ? '#22324a' : mixHex('#6d5a8e', '#f3d48a', d)} ${(m / 1440 * 100).toFixed(1)}%`); }
  }
  $('dayStrip').style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
  $('sunTimes').textContent = rise === null ? '해가 지지 않거나 뜨지 않음' : `일출 ${formatMinute(Math.round(rise))} · 일몰 ${formatMinute(Math.round(set))}`;
}

function buildings() {
  if (importedBuildings) return importedBuildings.filter(building => building.id !== homeId).map(building => ({
    ...building, color: building.height === null ? '#b0a899' : building.estimated ? '#8b9da0' : '#517a82'
  }));
  return [
    { id: 'front', name: '남쪽 앞 건물', height: 16, footprint: rectangle(0, -18, 11, 8), color: '#517a82' },
    { id: 'east', name: '동쪽 건물', height: 22, footprint: rectangle(22, 1, 9, 12), color: '#8b9da0' },
    { id: 'west', name: '서쪽 건물', height: 11, footprint: rectangle(-24, -5, 9, 12), color: '#a9b8aa' }
  ].filter(b => b.height > 0);
}
function canvas(id) {
  const element = $(id), ratio = window.devicePixelRatio || 1;
  const { width, height } = element.getBoundingClientRect();
  element.width = Math.round(width * ratio); element.height = Math.round(height * ratio);
  const ctx = element.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width, height };
}
// 방 평수와 내 건물 한 층 바닥 넓이(윤곽 넓이), 방 모서리가 건물 밖으로 벗어난 개수.
function roomFitText(home) {
  const pyeong = (room.width * room.depth / PYEONG).toFixed(1);
  if (!home) return { pyeong, outside: 0, text: `방 ${pyeong}평(${(room.width * room.depth).toFixed(1)}㎡)` };
  const area = polygonArea(home.footprint), outside = cornersOutside(rectangle(0, 0, room.width, room.depth).map(p => add(rotate(p, room.rotation), room.center)), home.footprint);
  return { pyeong, outside, text: `방 ${pyeong}평(${(room.width * room.depth).toFixed(1)}㎡) · 건물 한 층 약 ${(area / PYEONG).toFixed(0)}평(${area.toFixed(0)}㎡)${outside ? ` · ⚠ 방 모서리 ${outside}곳이 건물 밖으로 벗어남(방 크기를 줄이거나 외벽을 다시 클릭해 위치를 맞추세요)` : ''}` };
}

function drawMap(list, bearing, position, sun, target = 'map') {
  const mini = target === 'miniMap'; // 03 오른쪽 위 작은 지도: 북쪽이 위, 글자는 생략
  const { ctx, width, height } = canvas(target);
  const home = importedBuildings?.find(building => building.id === homeId);
  const all = home ? [...list, home] : list;
  const extent = Math.max(37.5, ...all.flatMap(building => building.footprint.map(point => Math.max(Math.abs(point.x - room.center.x), Math.abs(point.y - room.center.y)) + 10)));
  const unit = Math.min(width, height) / (2 * extent) * (mini ? miniZoom : mapZoom);
  if (!mini) mapTransform = { unit, width, height, center: { ...room.center } };
  const xy = p => ({ x: width / 2 + (p.x - room.center.x) * unit, y: height / 2 - (p.y - room.center.y) * unit });
  ctx.fillStyle = '#eef0ea'; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#d9e2db'; ctx.lineWidth = 1;
  for (let m = -Math.ceil(extent / 10) * 10; m <= Math.ceil(extent / 10) * 10; m += 10) {
    let a = xy({ x: room.center.x + m, y: room.center.y - extent }), b = xy({ x: room.center.x + m, y: room.center.y + extent }); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    a = xy({ x: room.center.x - extent, y: room.center.y + m }); b = xy({ x: room.center.x + extent, y: room.center.y + m }); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  function polygon(points, fill, stroke = '#fff') {
    ctx.beginPath(); points.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
  }
  // 길: 3D 지도와 같은 타일의 길을 실제 폭(어림)으로. 회색 테두리 → 흰 길 순서로 두 번 그려 교차로가 이어져 보이게.
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [color, extra] of [['#d3d8d2', 2], ['#ffffff', 0]]) for (const road of roads) {
    ctx.beginPath(); road.points.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.5, road.width * unit) + extra; ctx.stroke();
  }
  for (const road of roads) if (road.width >= 10 && road.width * unit > 6) { // 큰 길 가운데 노란 선(지도처럼)
    ctx.beginPath(); road.points.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.strokeStyle = '#f2c230'; ctx.lineWidth = 1.2; ctx.stroke(); }
  ctx.restore();
  for (const b of list) { polygon(b.footprint, b.color); if (mini) continue; const center = xy(buildingCenter(b)); ctx.fillStyle='#fff'; ctx.font='bold 11px sans-serif'; ctx.textAlign='center'; ctx.fillText(b.height === null ? '?' : `${Math.round(b.height)}m`, center.x, center.y); }
  polygon(home ? home.footprint : rectangle(0,0,15,13), '#f8d9c2', '#e4783d'); // 내 건물: 3D 지도와 같은 주황 강조
  const blk = blockerId && list.find(b => b.id === blockerId);
  if (blk) { ctx.save(); ctx.lineJoin = 'round'; ctx.beginPath(); blk.footprint.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fillStyle = 'rgba(224,58,34,.28)'; ctx.fill(); ctx.strokeStyle = '#e03a22'; ctx.lineWidth = mini ? 3 : 4; ctx.stroke(); ctx.restore(); }
  // 건물명(없으면 건물번호). 건물 폭보다 긴 이름은 확대해야 보이고, 내 건물 이름은 항상 보인다.
  ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  for (const b of home ? [...list, home] : list) {
    if (!b.label || mini) continue;
    const xs = b.footprint.map(point => point.x), c = xy(buildingCenter(b));
    if (b !== home && ctx.measureText(b.label).width + 4 > (Math.max(...xs) - Math.min(...xs)) * unit) continue;
    ctx.strokeStyle = b === home ? '#fff' : 'rgba(23,61,70,.75)'; ctx.fillStyle = b === home ? '#b95f25' : '#fff';
    ctx.strokeText(b.label, c.x, c.y - 13); ctx.fillText(b.label, c.x, c.y - 13);
  }
  const roomCorners = rectangle(0,0,room.width,room.depth).map(p=>add(rotate(p,room.rotation),room.center));
  polygon(roomCorners, '#173d46', '#fff');
  // 방 평수, 내 건물 밖으로 벗어나면 빨간 점선과 경고.
  const fit = roomFitText(home);
  if (fit.outside) { ctx.save(); ctx.setLineDash([5, 4]); ctx.lineWidth = 2.5; ctx.strokeStyle = '#d6452b'; ctx.beginPath(); roomCorners.map(xy).forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.stroke(); ctx.restore(); }
  // 창문 방향 화살표: 확대 배율과 관계없이 화면에서 70px 길이, 흰 테두리로 건물 위에서도 보이게.
  const p = xy(position);
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(rad(bearing)); if (mini) ctx.scale(.45, .45);
  const shaft = () => { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -52); ctx.stroke(); };
  const head = () => { ctx.beginPath(); ctx.moveTo(0, -72); ctx.lineTo(13, -48); ctx.lineTo(-13, -48); ctx.closePath(); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 11; shaft(); head(); ctx.lineWidth = 5; ctx.stroke();
  ctx.strokeStyle = '#e76131'; ctx.lineWidth = 6; shaft(); ctx.fillStyle = '#e76131'; head(); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.restore();
  // 평수 글자는 화살표 위에
  if (!mini) { ctx.save(); const c = xy(room.center), text = fit.outside ? `방 ${fit.pyeong}평 · 건물 밖으로 벗어남` : `방 ${fit.pyeong}평`;
    ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3.5; ctx.strokeStyle = '#fff'; ctx.fillStyle = fit.outside ? '#c0341d' : '#173d46';
    ctx.strokeText(text, c.x, c.y + 22); ctx.fillText(text, c.x, c.y + 22); ctx.restore(); }
  if (!mini) {
  const tip = { x: p.x + Math.sin(rad(bearing)) * 88, y: p.y - Math.cos(rad(bearing)) * 88 };
  ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.fillStyle = '#b4471c';
  ctx.strokeText(`창 방향 ${labelBearing(bearing)}`, tip.x, tip.y + 4); ctx.fillText(`창 방향 ${labelBearing(bearing)}`, tip.x, tip.y + 4);
  }
  if (mini) settings.windows.forEach((w, i) => { if (i === settings.selectedWindow) return; const q = xy(windowPosition(room, w.wall, w.offset)); ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fillStyle = '#2f7fa8'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke(); });
  if (blk && sun.altitude > 0) { // 창 → 가림 건물 → 해 방향 광선과 건물 이름
    const hit = firstBuildingHit(position, sun.azimuth, [blk]);
    if (hit) {
      const d = direction(sun.azimuth), a = xy(position), b = xy(add(position, scale(d, hit.distance))), far = xy(add(position, scale(d, hit.distance + extent)));
      ctx.save(); ctx.setLineDash([7, 5]); ctx.lineWidth = 3; ctx.strokeStyle = '#f0a81c'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(240,168,28,.45)'; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(far.x, far.y); ctx.stroke(); ctx.restore();
      if (!mini) { const c = xy(buildingCenter(blk)); ctx.save(); ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.fillStyle = '#c0341d'; ctx.strokeText(`햇빛 차폐 · ${blk.name}`, c.x, c.y + 14); ctx.fillText(`햇빛 차폐 · ${blk.name}`, c.x, c.y + 14); ctx.restore(); }
    }
  }
  const wind = currentWind();
  if (wind.top && !mini && analysisMode !== "sun") { // 주풍: 바람이 불어오는 쪽에서 방을 향하는 파란 화살표
    const from = direction(wind.top.k * 22.5), tail = xy(add(room.center, scale(from, extent * .62 / mapZoom + 6))), head = xy(add(room.center, scale(from, 9)));
    const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
    ctx.strokeStyle = 'rgba(47,127,168,.85)'; ctx.fillStyle = 'rgba(47,127,168,.85)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(head.x - Math.cos(ang) * 10, head.y - Math.sin(ang) * 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(head.x, head.y); ctx.lineTo(head.x - Math.cos(ang - .45) * 16, head.y - Math.sin(ang - .45) * 16); ctx.lineTo(head.x - Math.cos(ang + .45) * 16, head.y - Math.sin(ang + .45) * 16); ctx.closePath(); ctx.fill();
    const text = `${wind.label} 주풍 ${SECTOR_NAMES[wind.top.k]}풍 ${Math.round(wind.top.freq * 100)}% · ${wind.top.speed.toFixed(1)}m/s`;
    ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#fff';
    const lx = Math.min(width - 90, Math.max(90, tail.x)), ly = Math.min(height - 10, Math.max(16, tail.y + (from.y > 0 ? -12 : 18)));
    ctx.strokeText(text, lx, ly); ctx.fillStyle = '#245f80'; ctx.fillText(text, lx, ly);
  }
  if (sun.altitude > 0) { const s = xy(add(room.center,scale(direction(sun.azimuth),Math.min(31,extent*.8)))); ctx.fillStyle='#e8aa43';ctx.beginPath();ctx.arc(s.x,s.y,8,0,Math.PI*2);ctx.fill(); }
}

// 05 · 방 평면도(방 기준 좌표, 남쪽 벽이 아래). 창문을 추가·드래그하고 현재 시간에 바닥에 드는 햇빛을 그린다.
const STRIPS = 8; // ponytail: 창문을 폭 방향 8조각으로 나눠 조각마다 차폐를 본다. 더 촘촘한 그림자가 필요하면 늘린다.
let roomTransform = null, dragWindow = null;
const roomLocal = (w, along) => windowPosition({ ...room, center: { x: 0, y: 0 }, rotation: 0 }, w.wall, w.offset + along);
// 창문을 폭 방향으로 나눈 조각 중 지금 해가 드는 조각들(방 기준 좌표의 양 끝 a, b).
// 하늘 산란광 격자: 바닥을 25cm 칸으로 나눠 칸마다 창문들이 차지하는 하늘의 몫(skyFactor 합)을 구한다. 해 위치와 무관하므로 창·방이 바뀔 때만 다시 계산.
const SKY_CELL = .25, inwardOf = wall => { const o = outDir(wall); return { x: -o.x, y: -o.y }; };
let skyKey = '', skyGrid = null;
function skyLight(windows) {
  const key = JSON.stringify([room.width, room.depth, room.poly, windows]);
  if (key === skyKey) return skyGrid;
  const nx = Math.round(room.width / SKY_CELL), ny = Math.round(room.depth / SKY_CELL), cw = room.width / nx, ch = room.depth / ny, cells = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = { x: -room.width / 2 + (i + .5) * cw, y: -room.depth / 2 + (j + .5) * ch };
    const value = windows.reduce((s, win) => s + skyFactor(p, roomLocal(win, -win.width / 2), roomLocal(win, win.width / 2), win.sill, win.sill + win.height, inwardOf(win.wall)), 0);
    cells.push({ x0: p.x - cw / 2, y0: p.y - ch / 2, x1: p.x + cw / 2, y1: p.y + ch / 2, value });
  }
  skyKey = key; skyGrid = cells; return cells;
}
// 칸 밝기(0~1): 1.8×1.2m 창 앞 1m 바닥의 값(약 0.09)을 1로 본다. 밝은 칸은 푸른 흰빛을 덧칠하고 어두운 칸(방 안쪽)은 살짝 어둡게.
const skyLevel = value => Math.min(1, value / .09);
const skyFill = (level, dl) => level < .3 ? `rgba(70,58,44,${((.3 - level) / .3 * .22).toFixed(3)})` : `rgba(236,246,255,${((level - .3) / .7 * .6 * dl).toFixed(3)})`;
// 가구와 햇빛. toSun: 방 좌표의 해 쪽 단위 벡터. openings: 지금 햇빛이 지나는 창 조각.
let selectedFurniture = -1, dragFurniture = null;
const toSunOf = sun => { const az = rad(sun.azimuth - room.rotation), el = rad(sun.altitude); return { x: Math.sin(az) * Math.cos(el), y: Math.cos(az) * Math.cos(el), z: Math.sin(el) }; };
const openingsOf = strips => strips.map(st => ({ wall: st.win.wall, a: st.a, b: st.b, sill: st.win.sill, top: st.win.sill + st.win.height, n: isEdgeWall(st.win.wall) ? outDir(st.win.wall) : undefined }));
// 가구 윗면(main 부품) 3×3 점 중 햇빛이 닿는 몫(0~1). 다른 가구의 부품이 가리면 빠진다. parts: 가구별 부품 목록.
function furnitureLit(parts, i, toSun, openings) {
  if (!openings.length) return 0;
  const mains = parts[i].filter(p => p.main), others = parts.filter((_, j) => j !== i).flat();
  const b = { ...mains[0], x0: Math.min(...mains.map(p => p.x0)), x1: Math.max(...mains.map(p => p.x1)), y0: Math.min(...mains.map(p => p.y0)), y1: Math.max(...mains.map(p => p.y1)), h: Math.max(...mains.map(p => p.h)) };
  let lit = 0;
  for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++)
    if (sunReaches({ ...partPoint(b, b.x0 + (b.x1 - b.x0) * (u + .5) / 3, b.y0 + (b.y1 - b.y0) * (v + .5) / 3), z: b.h }, toSun, openings, others)) lit++;
  return lit / 9;
}
// 가구 그림자: 부품마다 아래·위 모서리를 빛 방향으로 바닥에 비춘 점들의 볼록 껍질(방 좌표, z=0). 책상 다리 사이로는 빛이 든다.
function furnitureShadows(parts, toSun) {
  if (toSun.z <= 0) return [];
  const light = { x: -toSun.x, y: -toSun.y, z: -toSun.z };
  // 바닥에 닿은 아랫면(z0=0)은 projectAlong이 거부(t=0)하므로 그대로 쓰고, 떠 있는 면만 비춘다.
  return parts.map(b => { const at = z => partCorners(b).map(p => ({ ...p, z })), low = b.z0 > 1e-6 ? projectAlong(at(b.z0), light, 'z', 0) || [] : at(0); return convexHull([...low, ...(projectAlong(at(b.h), light, 'z', 0) || [])].map(p => ({ x: p.x, y: p.y }))); });
}
// 하루 10분 간격의 창 조각(창밖 건물 차폐 계산이 무거우므로 가구·시각과 무관하게 캐시). 가구별 하루 햇빛 시간은 이것으로 빠르게 다시 구한다.
let furnitureDayKey = '', furnitureDaySamples = [];
function furnitureDay(windows, list, floor) {
  const key = JSON.stringify([settings.date, floor, room.rotation, room.width, room.depth, room.center, windows, homeId, list.map(b => [b.id, b.height, b.base]), site.latitude, site.longitude]);
  if (key === furnitureDayKey) return furnitureDaySamples;
  const samples = [];
  for (let m = 0; m < 1440; m += 10) {
    const t = new Date(`${settings.date}T00:00:00+09:00`); t.setTime(t.getTime() + m * 60000);
    const s = solarPosition(t, site.latitude, site.longitude);
    if (s.altitude <= 0) continue;
    const strips = litStrips(windows, list, s, floor);
    if (strips.length) samples.push({ minute: m, toSun: toSunOf(s), openings: openingsOf(strips) });
  }
  furnitureDayKey = key; furnitureDaySamples = samples; return samples;
}
function litStrips(windows, list, sun, floor) {
  const strips = [];
  if (sun.altitude <= 0) return strips;
  windows.forEach((win, index) => { // 개구부 칸 판정(openingSun)에서 직사광이 닿는 칸을 세로로 이은 조각들. 3D·바닥 투영·가구 햇빛이 모두 이것을 쓴다.
    const r = openingSun({ room, win, floor, floorHeight: sanitizeFloorHeight(settings.floorHeight), sun, buildings: list, terrain }), cw = win.width / r.cols, rh = win.height / r.rows;
    for (const run of litRuns(r)) {
      const mid = -win.width / 2 + cw * (run.col + .5);
      strips.push({ win: { ...win, sill: win.sill + run.row0 * rh, height: (run.row1 - run.row0 + 1) * rh }, index, a: roomLocal(win, mid - cw / 2), b: roomLocal(win, mid + cw / 2) });
    }
  });
  return strips;
}
// 3D 방 시점: 방 밖 위에서 내려다보며, 카메라 쪽 벽은 점선으로만 그려 안이 보이게 한다(인형집 단면).
let ROOM_HEIGHT = 2.8; // 층고. render()가 설정에서 맞춘다
// 3D 방 카메라. inside: 방 안 눈높이(1.5m)에서 둘러보기 — 창문 구멍으로 실제 주변 건물이 보인다. 아니면 방 밖 위에서 내려다보는 인형집 단면.
const roomCam = { inside: true, yaw: 200, pitch: 40, dist: 12, pos: null, look: 0, lookPitch: 5 };
let lastRoom = null, room3dCamera = null, doorDayKey = '', doorDayResult = null, roomNamesKey = ''; // doorDay* : 하루 문 열림 계산 캐시(첫 그리기 전에 선언돼 있어야 한다)
function aimInside() {
  const w = fitWindow(current()), c = roomLocal(w, 0), n = outDir(w.wall);
  const back = Math.min(2.5, (isEdgeWall(w.wall) ? Math.min(room.width, room.depth) : w.wall === 'north' || w.wall === 'south' ? room.depth : room.width) - .4);
  roomCam.pos = { x: c.x - n.x * back, y: c.y - n.y * back }; roomCam.look = wallFrame(room, w.wall).angle; roomCam.lookPitch = 5;
}
function drawRoom3d() {
  if (!lastRoom) return;
  const { windows, strips, sun, list, floor, parts = [], shadows = [], furnitureNow = [] } = lastRoom;
  const { ctx, width, height } = canvas('room3d');
  const W = room.width / 2, D = room.depth / 2, H = ROOM_HEIGHT, inside = roomCam.inside;
  if (inside && !roomCam.pos) aimInside();
  let eye, f;
  if (inside) {
    const y = rad(roomCam.look), p = rad(roomCam.lookPitch);
    eye = { x: roomCam.pos.x, y: roomCam.pos.y, z: 1.5 };
    f = { x: Math.sin(y) * Math.cos(p), y: Math.cos(y) * Math.cos(p), z: Math.sin(p) };
  } else {
    const yaw = rad(roomCam.yaw), pitch = rad(roomCam.pitch);
    eye = { x: roomCam.dist * Math.sin(yaw) * Math.cos(pitch), y: roomCam.dist * Math.cos(yaw) * Math.cos(pitch), z: 1 + roomCam.dist * Math.sin(pitch) };
    const len = Math.hypot(eye.x, eye.y, eye.z - 1); f = { x: -eye.x / len, y: -eye.y / len, z: (1 - eye.z) / len };
  }
  const rl = Math.hypot(f.y, f.x), r = { x: f.y / rl, y: -f.x / rl, z: 0 }, u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const focal = inside ? width * .5 : Math.min(width, height) * 1.25, dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const toCam = p => { const d = { x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z }; return { x: dot3(d, r), y: dot3(d, u), z: dot3(d, f) }; };
  // 카메라 앞(z > NEAR)만 남기도록 다각형을 잘라 화면 좌표로 바꾼다. 방 안 시점에서는 벽이 카메라 뒤로 이어지므로 필요하다.
  const NEAR = .05;
  const screen = pts => {
    const cam = pts.map(toCam), out = [];
    cam.forEach((a, i) => {
      const b = cam[(i + 1) % cam.length];
      if (a.z > NEAR) out.push(a);
      if (cam.length > 1 && (a.z > NEAR) !== (b.z > NEAR)) { const t = (NEAR - a.z) / (b.z - a.z); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: NEAR }); }
    });
    return out.map(c => ({ x: width / 2 + c.x / c.z * focal, y: height / 2 - c.y / c.z * focal }));
  };
  const path = (pts, begin = true) => { if (begin) ctx.beginPath(); const s = screen(pts); s.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (s.length) ctx.closePath(); };
  const quad = (win, a, b) => [{ ...a, z: win.sill }, { ...b, z: win.sill }, { ...b, z: win.sill + win.height }, { ...a, z: win.sill + win.height }];
  const winEnds = win => [roomLocal(win, -win.width / 2), roomLocal(win, win.width / 2)];
  const az = rad(sun.azimuth - room.rotation), el = rad(sun.altitude);
  const light = { x: -Math.sin(az) * Math.cos(el), y: -Math.cos(az) * Math.cos(el), z: -Math.sin(el) };
  const sunDot = () => { if (sun.altitude <= 0) return; const [s] = screen([{ x: eye.x - light.x * 500, y: eye.y - light.y * 500, z: eye.z - light.z * 500 }]); if (s) { ctx.fillStyle = '#f1b544'; ctx.beginPath(); ctx.arc(s.x, s.y, inside ? 16 : 9, 0, Math.PI * 2); ctx.fill(); } };
  // 밤(dl → 0)이면 하늘·땅·외벽을 어둡게 하고 창 일부에 불을 켠다. 실내는 조명을 켠 것으로 보고 조금만 어둡게.
  const dl = daylight(sun);
  const sky = ctx.createLinearGradient(0, 0, 0, height); sky.addColorStop(0, mixHex('#0b1526', '#aed2df', dl)); sky.addColorStop(1, mixHex(dl > 0 && dl < 1 ? '#c98a6b' : '#22324a', '#eef3ec', dl)); ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height);
  if (dl < .5) { ctx.fillStyle = `rgba(255,255,255,${(.5 - dl) * 1.4})`; for (let i = 0; i < 60; i++) { const x = (i * 197.3) % width, y = (i * 83.7) % (height * .55); ctx.fillRect(x, y, 1.3, 1.3); } } // 별
  if (inside) {
    // 창밖: 땅과 주변 건물(실제 좌표를 방 기준으로 변환, 땅은 내 층 바닥보다 (층-1)×2.8m 아래). 먼 건물부터 그린다.
    const base = (floor - 1) * H;
    sunDot();
    path([{ x: -3000, y: -3000, z: -base }, { x: 3000, y: -3000, z: -base }, { x: 3000, y: 3000, z: -base }, { x: -3000, y: 3000, z: -base }]); ctx.fillStyle = mixHex('#1f2422', '#a9ad9f', dl); ctx.fill();
    const local = p => rotate({ x: p.x - room.center.x, y: p.y - room.center.y }, -room.rotation);
    // 길: 인도(밝은 보도블록) → 연석 → 아스팔트 → 차선 순서로 땅 위에 깐다. 선분마다 길 방향(t)·옆 방향(n)으로 띠를 만든다.
    // 차선: 폭 10m 이상은 가운데 노란 겹선 + 흰 점선 차로 경계, 7m 골목은 흰 점선 가운데선, 더 좁은 길은 선 없음. 점선은 150m 안만.
    const segs = [];
    for (const road of roads) { const pts = road.points.map(local);
      for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k], len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < .01 || Math.min(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)) > 400) continue;
        segs.push({ a, b, len, w: road.width, t: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, near: Math.min(Math.hypot(a.x - eye.x, a.y - eye.y), Math.hypot(b.x - eye.x, b.y - eye.y)) }); } }
    const strip = (g, s0, s1, o0, o1, z = -base) => { const p = (s, o) => ({ x: g.a.x + g.t.x * s - g.t.y * o, y: g.a.y + g.t.y * s + g.t.x * o, z }); return [p(s0, o0), p(s1, o0), p(s1, o1), p(s0, o1)]; };
    const layer = (color, make) => { ctx.beginPath(); for (const g of segs) for (const q of make(g)) path(q, false); ctx.fillStyle = color; ctx.fill('nonzero'); };
    const half = g => g.w / 2, ext = g => Math.min(g.w / 2, 4); // 끝을 늘려 꺾인 곳·교차로 틈을 메움
    layer(mixHex('#2b2c2b', '#cfcac0', dl), g => [strip(g, -ext(g) - 2, g.len + ext(g) + 2, -half(g) - 2.2, half(g) + 2.2)]); // 인도
    layer(mixHex('#3a3a38', '#e9e6de', dl), g => [strip(g, -ext(g), g.len + ext(g), -half(g) - .25, half(g) + .25)]); // 연석
    layer(mixHex('#121416', '#50565a', dl), g => [strip(g, -ext(g), g.len + ext(g), -half(g), half(g))]); // 아스팔트
    const dashes = (g, o, dash = 3, gap = 5) => { if (g.near > 150) return []; const out = []; for (let s0 = 0; s0 < g.len; s0 += dash + gap) out.push(strip(g, s0, Math.min(g.len, s0 + dash), o - .07, o + .07)); return out; };
    layer(mixHex('#6b5a22', '#f2c230', dl), g => g.w >= 10 ? [strip(g, 0, g.len, -.2, -.08), strip(g, 0, g.len, .08, .2)] : []); // 가운데 노란 겹선
    layer(mixHex('#5d5d5a', '#f4f4ef', dl), g => g.w >= 10 ? [...dashes(g, g.w / 4), ...dashes(g, -g.w / 4)] : g.w >= 7 ? dashes(g, 0) : []); // 흰 점선
    const blocks = list.map(b => ({ b, pts: b.footprint.map(local) })).map(o => ({ ...o, d: o.pts.reduce((s, p) => s + Math.hypot(p.x - eye.x, p.y - eye.y), 0) / o.pts.length })).sort((a, b) => b.d - a.d);
    // 외벽: 건물별 고정 색 + 해 쪽 면은 밝게, 반대쪽은 어둡게. 400m 이내는 층 띠, 250m 이내는 층마다 창(80m 이내는 창틀까지)을 그린다.
    // ponytail: 실제 외관 사진·재질 자료가 아니라 그럴듯한 표현일 뿐이다.
    const tint = (hex, k) => { const n = parseInt(hex.slice(1), 16); return `rgb(${[16, 8, 0].map(s => Math.min(255, Math.round(((n >> s) & 255) * k))).join(',')})`; };
    const sunSide = sun.altitude > 0 ? { x: -light.x / Math.cos(el), y: -light.y / Math.cos(el) } : null;
    ctx.lineWidth = 1;
    for (const { b, pts } of blocks) {
      // 땅은 평면으로 그리므로, 지반이 높은 건물은 외벽을 평면 땅까지 내려 떠 보이지 않게 한다.
      const foot = (b.base || 0) - base, low = Math.min(foot, -base), top = (b.height ?? 3) + foot, facade = b.height === null ? '#c9c3b6' : facadeColor(b.id);
      const area = pts.reduce((sum, p, i) => { const q = pts[(i + 1) % pts.length]; return sum + p.x * q.y - q.x * p.y; }, 0);
      const floors = b.height === null ? 0 : Math.min(50, Math.round(b.height / 2.8));
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length], len = Math.hypot(q.x - p.x, q.y - p.y); if (len < .1) return;
        const n = area > 0 ? { x: (q.y - p.y) / len, y: -(q.x - p.x) / len } : { x: -(q.y - p.y) / len, y: (q.x - p.x) / len };
        const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        if (n.x * (mid.x - eye.x) + n.y * (mid.y - eye.y) >= 0) return; // 뒷면
        const k = (sunSide ? .68 + .32 * Math.max(0, n.x * sunSide.x + n.y * sunSide.y) : .62) * (.3 + .7 * dl);
        path([{ ...p, z: low }, { ...q, z: low }, { ...q, z: top }, { ...p, z: top }]);
        ctx.fillStyle = tint(facade, k); ctx.fill(); ctx.strokeStyle = tint(facade, k * .8); ctx.stroke();
        const dist = Math.hypot(mid.x - eye.x, mid.y - eye.y);
        if (!floors || dist > 400) return;
        const at = t => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        // 층 사이 띠(슬래브): 400m 이내 모든 건물
        ctx.beginPath();
        for (let fl = 1; fl < floors; fl++) { const z = fl * 2.8 + foot; path([{ ...p, z }, { ...q, z }, { ...q, z: z + .25 }, { ...p, z: z + .25 }], false); }
        ctx.fillStyle = tint(facade, k * .82); ctx.fill();
        // 창: 250m 이내. 고층은 3m 간격 1.6m 폭, 저층 주택(12m 미만)은 5m 간격 1.2m 폭. 유리는 하늘 반사·어두운 실내·커튼 세 가지 톤을 건물·층·칸으로 고정 배정.
        const low3 = b.height < 12, step = low3 ? 5 : 3, half = low3 ? .6 : .8, cols = Math.floor(len / step);
        if (!cols || dist > 250) return;
        const tones = [[], [], []];
        let seed = 0; for (const ch of String(b.id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
        for (let fl = 0; fl < floors; fl++) for (let c = 0; c < cols; c++) {
          const t0 = ((c + .5) * len / cols - half) / len, t1 = ((c + .5) * len / cols + half) / len, z0 = fl * 2.8 + .8 + foot, z1 = z0 + 1.4;
          tones[((seed + fl * 7 + c * 13 + i * 5) >>> 0) % 7 < 4 ? 0 : (seed + fl * 3 + c) % 5 ? 1 : 2].push([{ ...at(t0), z: z0 }, { ...at(t1), z: z0 }, { ...at(t1), z: z1 }, { ...at(t0), z: z1 }]);
        }
        // 밤: 하늘 반사 창은 어둡게, 커튼 창(약 1/7)은 불 켠 창(따뜻한 노랑)으로
        [mixHex('#16202b', '#7f9db0', dl), '#3f5463', mixHex('#f4c96b', '#c9c1ad', dl)].forEach((glass, j) => {
          if (!tones[j].length) return;
          ctx.beginPath(); for (const w of tones[j]) path(w, false);
          ctx.fillStyle = j === 2 && dl < .5 ? glass : tint(glass, .75 + k * .35); ctx.fill();
          if (dist < 80) { ctx.strokeStyle = tint(facade, k * .7); ctx.stroke(); } // 가까우면 창틀
        });
      });
      // 옥상: 테두리 없이 면만. 눈높이보다 높은 옥상은 아래에서 보이지 않으므로 그리지 않는다(그리면 외벽을 덮는 회색 면이 생긴다).
      if (eye.z > top) { path(pts.map(p => ({ ...p, z: top }))); ctx.fillStyle = mixHex('#2a2d30', '#a9aba5', dl); ctx.fill(); }
    }
    // 결과에서 고른 가림 건물: 빨간 테두리·옅은 면, 선택한 창 가운데에서 해 쪽으로 가는 광선(건물에 닿는 곳까지 굵게, 그 너머는 옅게)
    const hb = blocks.find(o => o.b.id === blockerId);
    if (hb && hb.b.height !== null) {
      const foot = (hb.b.base || 0) - base, top = hb.b.height + foot, lowZ = Math.min(foot, -base), pts = hb.pts, cw = windows[settings.selectedWindow] ?? windows[0];
      ctx.save(); ctx.lineJoin = 'round'; ctx.strokeStyle = '#e03a22'; ctx.lineWidth = 3.5; ctx.fillStyle = 'rgba(224,58,34,.2)';
      pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; path([{ ...p, z: lowZ }, { ...q, z: lowZ }, { ...q, z: top }, { ...p, z: top }]); ctx.fill(); ctx.stroke(); });
      path(pts.map(p => ({ ...p, z: top }))); ctx.fill(); ctx.stroke();
      const line = (a, b) => { const s = screen([a, b]); if (s.length < 2) return; ctx.beginPath(); s.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); };
      const hit = sun.altitude > 0 && cw ? firstBuildingHit(windowPosition(room, cw.wall, cw.offset), sun.azimuth, [hb.b]) : null;
      if (hit) {
        const toSun = { x: -light.x, y: -light.y, z: -light.z }, c = roomLocal(cw, 0), z0 = cw.sill + cw.height / 2, t = hit.distance / Math.cos(el), at = k => ({ x: c.x + toSun.x * k, y: c.y + toSun.y * k, z: z0 + toSun.z * k });
        ctx.setLineDash([9, 6]); ctx.lineWidth = 3.5; ctx.strokeStyle = '#ffd166'; line(at(0), at(t));
        ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,209,102,.5)'; line(at(t), at(t + 200)); ctx.setLineDash([]);
        const [m] = screen([at(t)]);
        if (m) { ctx.fillStyle = '#e03a22'; ctx.beginPath(); ctx.arc(m.x, m.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.strokeText(`햇빛 차폐 · ${hb.b.name}`, m.x, m.y - 10); ctx.fillStyle = '#c0341d'; ctx.fillText(`햇빛 차폐 · ${hb.b.name}`, m.x, m.y - 10); }
      }
      ctx.restore();
    }
  }
  const open3d = polyOpen(), outline3 = currentPoly(), flat = z => open3d ? outline3.map(p => ({ x: p.x, y: p.y, z })) : [{ x: -W, y: -D, z }, { x: W, y: -D, z }, { x: W, y: D, z }, { x: -W, y: D, z }];
  const surfaces = [
    { axis: 'z', value: 0, fill: '#cdb393', pts: flat(0) },
    ...(inside ? [{ axis: 'z', value: H, fill: '#f7f3ec', pts: flat(H) }] : []),
    { wall: 'north', axis: 'y', value: D, half: D, n: { x: 0, y: 1 }, pts: [{ x: -W, y: D, z: 0 }, { x: W, y: D, z: 0 }, { x: W, y: D, z: H }, { x: -W, y: D, z: H }] },
    { wall: 'south', axis: 'y', value: -D, half: D, n: { x: 0, y: -1 }, pts: [{ x: -W, y: -D, z: 0 }, { x: W, y: -D, z: 0 }, { x: W, y: -D, z: H }, { x: -W, y: -D, z: H }] },
    { wall: 'east', axis: 'x', value: W, half: W, n: { x: 1, y: 0 }, pts: [{ x: W, y: -D, z: 0 }, { x: W, y: D, z: 0 }, { x: W, y: D, z: H }, { x: W, y: -D, z: H }] },
    { wall: 'west', axis: 'x', value: -W, half: W, n: { x: -1, y: 0 }, pts: [{ x: -W, y: -D, z: 0 }, { x: -W, y: D, z: 0 }, { x: -W, y: D, z: H }, { x: -W, y: -D, z: H }] }
  ].filter(s => !(open3d && s.wall && !windows.some(w => w.wall === s.wall))); // 윤곽 변에 창이 있으면 창 없는 사각형 벽은 그리지 않는다(윤곽 변 벽이 대신한다)
  const near = s => !inside && s.wall && s.n.x * eye.x + s.n.y * eye.y > s.half;
  room3dCamera = { eye, f, r, u, focal, width, height, walls: surfaces.filter(s => s.wall && !near(s)) };
  // 벽은 창문 자리를 구멍(evenodd)으로 비워 창밖이 보이게 한다.
  const holed = s => { path(s.pts); for (const win of windows) if (win.wall === s.wall) { const [a, b] = winEnds(win); path(quad(win, a, b), false); } };
  for (const s of surfaces.filter(s => !near(s))) {
    holed(s); ctx.fillStyle = mixHex('#8a7a66', s.fill ?? '#efe9de', .55 + .45 * dl); ctx.fill('evenodd');
    if (s.axis === 'z' && s.value === 0 && dl > 0) { // 바닥의 하늘 산란광: 칸을 16단계 밝기로 묶어 한 번씩 칠한다
      ctx.save(); if (open3d) { path(s.pts); ctx.clip(); }
      const buckets = Array.from({ length: 16 }, () => []);
      for (const c of skyLight(windows)) buckets[Math.min(15, Math.floor(skyLevel(c.value) * 16))].push(c);
      buckets.forEach((cells, k) => {
        if (!cells.length) return; ctx.beginPath();
        for (const c of cells) path([{ x: c.x0, y: c.y0, z: 0 }, { x: c.x1, y: c.y0, z: 0 }, { x: c.x1, y: c.y1, z: 0 }, { x: c.x0, y: c.y1, z: 0 }], false);
        ctx.fillStyle = skyFill((k + .5) / 16, dl); ctx.fill();
      });
      ctx.restore();
    }
    path(s.pts); ctx.strokeStyle = '#c8bca8'; ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); holed(s); ctx.clip('evenodd');
    if (s.axis === 'z' && s.value === 0) for (const hull of shadows) { ctx.beginPath(); ctx.rect(0, 0, width, height); path(hull.map(p => ({ ...p, z: 0 })), false); ctx.clip('evenodd'); } // 바닥 햇빛에서 가구 그림자를 뺀다
    ctx.beginPath();
    for (const st of strips) { if (st.win.wall === s.wall) continue; const hit = projectAlong(quad(st.win, st.a, st.b), light, s.axis, s.value); if (hit) path(hit, false); }
    // 밝기는 빛이 그 면에 닿는 각도의 코사인(람베르트)에 비례: 바닥은 해가 높을수록, 벽은 정면으로 받을수록 밝다.
    const normal = s.axis === 'z' ? { x: 0, y: 0, z: 1 } : { x: -s.n.x, y: -s.n.y, z: 0 }, cosI = Math.max(0, -dot3(light, normal));
    ctx.fillStyle = `rgba(255,196,80,${(.3 + .6 * cosI).toFixed(2)})`; ctx.fill(); ctx.restore();
  }
  // 빛줄기: 햇빛은 평행광이라 창문 모양 그대로 비스듬한 기둥(평행육면체)으로 들어온다. 안 가린 창문 조각을 이어 덩어리로 만들고
  // 기둥의 네 옆면을 그린다. 옆면 끝은 여러 점의 첫 닿는 곳(바닥/벽)을 이어서, 바닥에서 벽으로 꺾이는 모서리도 맞게 자른다.
  const runs = [];
  for (const st of strips) { const last = runs[runs.length - 1]; if (last && last.index === st.index && last.win.sill === st.win.sill && last.win.height === st.win.height && Math.hypot(last.b.x - st.a.x, last.b.y - st.a.y) < 1e-6) last.b = st.b; else runs.push({ index: st.index, win: st.win, a: st.a, b: st.b }); }
  const SAMPLES = 10;
  for (const run of runs) {
    const corners = quad(run.win, run.a, run.b), mid = corners.reduce((m, p) => ({ x: m.x + p.x / 4, y: m.y + p.y / 4, z: m.z + p.z / 4 }), { x: 0, y: 0, z: 0 });
    const far = exitPoint(mid, light, W, D), [p0] = screen([mid]), [p1] = screen([far]);
    const glow = p0 && p1 ? ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y) : null;
    // 눈이 빛기둥 안에 있으면(눈에서 해 쪽으로 거슬러 가면 이 창 조각을 지나면) 옆면이 화면을 덮으므로 옅게 그린다.
    let inBeam;
    if (isEdgeWall(run.win.wall)) { // 비스듬한 창: 창 평면과 만나는 점이 조각 안인지
      const nn = outDir(run.win.wall), dn = light.x * nn.x + light.y * nn.y, t = dn ? ((eye.x - run.a.x) * nn.x + (eye.y - run.a.y) * nn.y) / dn : -1;
      const bx = eye.x - light.x * t, by = eye.y - light.y * t, bz = eye.z - light.z * t, L = Math.hypot(run.b.x - run.a.x, run.b.y - run.a.y) || 1, sAlong = ((bx - run.a.x) * (run.b.x - run.a.x) + (by - run.a.y) * (run.b.y - run.a.y)) / L;
      inBeam = t > 0 && bz >= run.win.sill && bz <= run.win.sill + run.win.height && sAlong >= 0 && sAlong <= L;
    } else {
      const axis = run.win.wall === 'north' || run.win.wall === 'south' ? 'y' : 'x', other = axis === 'y' ? 'x' : 'y', t = light[axis] ? (eye[axis] - run.a[axis]) / light[axis] : -1;
      const back = { [axis]: run.a[axis], [other]: eye[other] - light[other] * t, z: eye.z - light.z * t };
      inBeam = t > 0 && back.z >= run.win.sill && back.z <= run.win.sill + run.win.height && back[other] >= Math.min(run.a[other], run.b[other]) && back[other] <= Math.max(run.a[other], run.b[other]);
    }
    const k = inBeam ? .3 : 1;
    if (glow) { glow.addColorStop(0, `rgba(255,226,150,${(.34 * k).toFixed(3)})`); glow.addColorStop(1, `rgba(255,214,120,${(.08 * k).toFixed(3)})`); }
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % 4], edge = [];
      for (let k = SAMPLES; k >= 0; k--) { const t = k / SAMPLES; edge.push(exitPoint({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t }, light, W, D)); }
      path([p, q, ...edge]); ctx.fillStyle = glow || 'rgba(255,214,120,.2)'; ctx.fill();
    });
  }
  // 가구 부품(빛줄기 뒤에 칠해 빛줄기가 가구를 덮지 않게): 먼 부품부터, 카메라 쪽을 향한 면만 칠한다. 윗면(main)에 해가 들면 노랗게.
  const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16); return `rgb(${[16, 8, 0].map(b => Math.min(255, Math.round(((n >> b) & 255) * k))).join(',')})`; };
  const k = .55 + .45 * dl;
  const clampD = (v, lo, hi) => Math.max(lo - v, 0, v - hi);
  // 바닥 접촉 그림자: 가구 밑이 어둡게 번져 바닥에 놓인 느낌(러그처럼 납작한 것은 빼고).
  ctx.save(); ctx.filter = 'blur(5px)'; ctx.fillStyle = `rgba(40,28,16,${(.14 + .12 * dl).toFixed(2)})`;
  settings.furniture.forEach(f => { const spec = sizeOf(f); if (spec.h < .05) return;
    path(partCorners({ x0: -spec.w / 2 - .03, x1: spec.w / 2 + .03, y0: -spec.d / 2 - .03, y1: spec.d / 2 + .03, cx: f.x, cy: f.y, rot: f.rot }).map(p => ({ ...p, z: .001 }))); ctx.fill(); });
  ctx.restore();
  // 면 밝기: 방 위·앞쪽 고정 조명(램버트) × 낮 밝기. 옆면은 아래로 갈수록 살짝 어둡게(바닥 근처 그늘).
  const key = { x: -.33, y: -.52, z: .79 }, lit = n => { const l = Math.hypot(n.x, n.y, n.z) || 1; return .58 + .42 * Math.max(0, (n.x * key.x + n.y * key.y + n.z * key.z) / l); };
  const withDist = (b, i) => { const cs = partCorners(b), xs = cs.map(p => p.x), ys = cs.map(p => p.y);
    return { b, i, cs, d: Math.hypot(clampD(eye.x, Math.min(...xs), Math.max(...xs)), clampD(eye.y, Math.min(...ys), Math.max(...ys)), clampD(eye.z, b.z0, b.h)) }; };
  // 장식 부품(문 패널·손잡이 등)이 붙은 면이 카메라 쪽을 보는지.
  const decoVisible = b => { const u = (b.x0 + b.x1) / 2, v = (b.y0 + b.y1) / 2, [du, dv] = { f: [0, -1], l: [-1, 0], r: [1, 0] }[b.face];
    const c = partPoint(b, u, v), o = partPoint(b, u + du, v + dv); return (eye.x - c.x) * (o.x - c.x) + (eye.y - c.y) * (o.y - c.y) > 0; };
  // 가구 단위로 먼 것부터. 한 가구 안의 부품들은 모두 같은 방향으로 놓인 상자라, 두 부품이 가구 쪽 축(u·v·z) 하나에서 떨어져 있으면
  // 카메라가 있는 쪽 부품을 나중에 그린다(분리 평면 순서). 가장 가까운 점 거리로만 줄 세우면 위에서 볼 때 문 윗모서리가 손잡이보다,
  // 건반대가 건반보다 가깝다고 나와 장식이 덮였다. 겹치는 부품끼리는 거리로 정한다. 반대쪽 면의 장식은 생략.
  const orderParts = list => {
    if (!list.length) return list;
    const b0 = list[0].b, a = (b0.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), dx = eye.x - b0.cx, dy = eye.y - b0.cy;
    const le = { x: dx * c - dy * sn, y: dx * sn + dy * c, z: eye.z }, eps = 1e-4;
    const before = (A, B) => { // A를 B보다 먼저 그려야 하면 true
      for (const [k0, k1, ax] of [['x0', 'x1', 'x'], ['y0', 'y1', 'y'], ['z0', 'h', 'z']]) {
        if (A.b[k1] <= B.b[k0] + eps) { if (le[ax] > A.b[k1]) return true; if (le[ax] < B.b[k0]) return false; return null; }
        if (B.b[k1] <= A.b[k0] + eps) { if (le[ax] < A.b[k0]) return true; if (le[ax] > B.b[k1]) return false; return null; }
      }
      return null;
    };
    const n = list.length, after = list.map(() => []), deg = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const r = before(list[i], list[j]); if (r === true) { after[i].push(j); deg[j]++; } else if (r === false) { after[j].push(i); deg[i]++; } }
    const out = [], done = new Array(n).fill(false);
    while (out.length < n) { // 그릴 수 있는 것 중 가장 먼 것부터(순환이 생기면 남은 것 중 가장 먼 것)
      let pick = -1; for (let i = 0; i < n; i++) if (!done[i] && !deg[i] && (pick < 0 || list[i].d > list[pick].d)) pick = i;
      if (pick < 0) for (let i = 0; i < n; i++) if (!done[i] && (pick < 0 || list[i].d > list[pick].d)) pick = i;
      done[pick] = true; out.push(list[pick]); for (const j of after[pick]) deg[j]--;
    }
    return out;
  };
  const toSunV = { x: -light.x, y: -light.y, z: -light.z }, wallOpenings = openingsOf(strips), wallBoxes3d = parts.flat();
  const drawPart = ({ b, i, cs }) => {
      const n = cs.length, at = z => cs.map(p => ({ ...p, z })), lo = at(b.z0), hi = at(b.h), mid = (b.z0 + b.h) / 2;
      // 옆면: 모서리 j→j+1. 바깥 방향 = 두 모서리 가운데 − 부품 가운데(수평). 원기둥은 12면.
      const cx = cs.reduce((t, p) => t + p.x, 0) / n, cy = cs.reduce((t, p) => t + p.y, 0) / n;
      const faces = [
        { n: { x: 0, y: 0, z: 1 }, c: { x: cx, y: cy, z: b.h }, pts: hi, top: true },
        { n: { x: 0, y: 0, z: -1 }, c: { x: cx, y: cy, z: b.z0 }, pts: lo },
        ...cs.map((a, j) => {
          const c = cs[(j + 1) % n], m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
          return { n: { x: m.x - cx, y: m.y - cy, z: 0 }, c: { ...m, z: mid }, pts: [lo[j], lo[(j + 1) % n], hi[(j + 1) % n], hi[j]], side: true, m, ab: [a, c] };
        })
      ];
      for (const face of faces) {
        if (dot3(face.n, { x: eye.x - face.c.x, y: eye.y - face.c.y, z: eye.z - face.c.z }) <= 0) continue;
        const kk = k * lit(face.n);
        path(face.pts);
        const ends = face.side && b.h - b.z0 > .15 ? screen([{ ...face.m, z: b.h }, { ...face.m, z: b.z0 }]) : [];
        if (ends.length === 2) { const g = ctx.createLinearGradient(ends[0].x, ends[0].y, ends[1].x, ends[1].y); g.addColorStop(0, shade(b.color, kk)); g.addColorStop(1, shade(b.color, kk * .78)); ctx.fillStyle = g; }
        else ctx.fillStyle = shade(b.color, face.n.z < 0 ? kk * .6 : kk);
        ctx.fill();
        if (face.side && i >= settings.furniture.length && strips.length) { // 벽 조각·윤곽 변 벽·칸막이 옆면: 창을 지난 햇빛 자국(해 쪽을 보는 면만). 면을 0.15m 칸으로 나눠 칸마다 직사광이 닿는지(다른 벽·가구가 가리면 빠짐) 본다.
          const nl = Math.hypot(face.n.x, face.n.y) || 1, nn = { x: face.n.x / nl, y: face.n.y / nl }, cosI = -dot3(light, { ...nn, z: 0 });
          if (cosI > .02) {
            const [A, B] = face.ab, H = b.h - b.z0, nu = Math.min(40, Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / .15))), nv = Math.min(24, Math.max(1, Math.ceil(H / .15)));
            const others = wallBoxes3d.filter(o => o !== b); let any = false;
            ctx.save(); path(face.pts); ctx.clip(); ctx.beginPath();
            for (let u = 0; u < nu; u++) for (let v = 0; v < nv; v++) {
              const q = (uu, vv) => ({ x: A.x + (B.x - A.x) * uu / nu, y: A.y + (B.y - A.y) * uu / nu, z: b.z0 + H * vv / nv });
              if (!sunReaches({ ...q(u + .5, v + .5), x: q(u + .5, 0).x + nn.x * .02, y: q(u + .5, 0).y + nn.y * .02 }, toSunV, wallOpenings, others)) continue;
              any = true; path([q(u - .06, v - .06), q(u + 1.06, v - .06), q(u + 1.06, v + 1.06), q(u - .06, v + 1.06)], false);
            }
            if (any) { ctx.fillStyle = `rgba(255,196,80,${(.3 + .6 * cosI).toFixed(2)})`; ctx.fill(); }
            ctx.restore(); path(face.pts); // 이어지는 윤곽선·강조가 칸 경로가 아니라 면 경로를 쓰도록 되돌린다
          }
        }
        if (face.top && b.main && furnitureNow[i] > 0) { ctx.fillStyle = `rgba(255,196,80,${(.3 + .55 * furnitureNow[i]).toFixed(2)})`; ctx.fill(); }
        if (i === selectedFurniture) { ctx.strokeStyle = '#e4783d'; ctx.lineWidth = 1.6; ctx.stroke(); }
        else if (face.top) { ctx.strokeStyle = 'rgba(255,250,240,.35)'; ctx.lineWidth = .9; ctx.stroke(); } // 윗면 모서리에 빛이 맺힌 느낌(각진 상자 느낌 줄이기)
        else if (!b.cyl || !face.side) { ctx.strokeStyle = 'rgba(30,22,14,.22)'; ctx.lineWidth = .6; ctx.stroke(); } // 원기둥 옆면은 선 없이 매끈하게
      }
    };
  parts.map((list, i) => { const all = list.map(b => withDist(b, i)); return { all, d: Math.min(...all.map(p => p.d)) }; }).sort((p, q) => q.d - p.d).forEach(({ all }) => {
    orderParts(all.filter(p => !p.b.face || decoVisible(p.b))).forEach(drawPart);
  });
  // 창 유형을 3D에 그린다: 고정창=한 장 유리, 미닫이=겹친 두 짝(움직이는 짝이 열림 비율만큼 밀림), 여닫이=경첩 두 짝(열림 비율만큼 방 안으로 열림).
  const drawSashes3d = win => {
    const inn = scale(outDir(win.wall), -1), half = win.width / 2, z0 = win.sill + .04, z1 = win.sill + win.height - .04;
    const P = (u, d, z) => { const q = roomLocal(win, u); return { x: q.x + inn.x * d, y: q.y + inn.y * d, z }; };
    const sash = (u0, u1, d0, d1) => [P(u0, d0, z0), P(u1, d1, z0), P(u1, d1, z1), P(u0, d0, z1)];
    const draw = (pts, lw = 2.2) => { if (path(pts) === false) return; ctx.fillStyle = 'rgba(190,225,240,.2)'; ctx.fill(); ctx.strokeStyle = '#2b5a6b'; ctx.lineWidth = lw; ctx.stroke(); };
    const handle = (u, d) => { const [h0, h1] = screen([P(u, d, win.sill + win.height * .45), P(u, d, win.sill + win.height * .6)]); if (h0 && h1) { ctx.beginPath(); ctx.moveTo(h0.x, h0.y); ctx.lineTo(h1.x, h1.y); ctx.strokeStyle = '#1b2f36'; ctx.lineWidth = 3; ctx.stroke(); } };
    const open = win.openRatio ?? 1;
    if (win.fixed) { draw(sash(-half + .03, half - .03, 0, 0), 3.4); return; }
    if (win.openingType === 'casement') {
      const t = open * 70 * Math.PI / 180, c = Math.cos(t) * half, d = Math.sin(t) * half;
      draw(sash(-half, -half + c, 0, d)); draw(sash(half, half - c, 0, d));
      if (open < .05) { handle(-.06, 0); handle(.06, 0); } else handle(-half + c - .03, d);
      return;
    }
    const slide = Math.min(open, .5) / .5 * half * .92; // 미닫이는 창의 절반까지만 열리므로 열림 50% 이상이면 끝까지 민다
    draw(sash(-.02, half - .03, 0, 0)); draw(sash(-half + .03 + slide, .03 + slide, .045, .045)); handle(.03 + slide - .04, .045);
  };
  windows.forEach((win, i) => {
    const s = surfaces.find(s => s.wall === win.wall); if (s && near(s)) return;
    const [a, b] = winEnds(win); path(quad(win, a, b)); ctx.strokeStyle = i === settings.selectedWindow ? '#e4783d' : '#173d46'; ctx.lineWidth = 3; ctx.stroke();
    drawSashes3d(win);
  });
  // 주풍이 창으로 들어오고(바람 받는 창) 나가는(반대쪽 창) 방향. 창 정면과 80° 넘게 비껴가면 그리지 않는다.
  if (inside) windows.forEach(win => {
    if (!win.awning) return;
    const a = roomLocal(win, -win.awning.width / 2), b = roomLocal(win, win.awning.width / 2), n = outDir(win.wall);
    const z = win.sill + win.height + win.awning.gap;
    const pts = [a, b, add(b, scale(n, win.awning.depth)), add(a, scale(n, win.awning.depth))].map(p => ({ ...p, z }));
    if (path(pts) === false) return;
    ctx.fillStyle = "#7d8582"; ctx.fill();
  });
  const wind = currentWind();
  setupFlow(windows, list, floor);
  if (wind.top && REDUCE_MOTION) {
    const from = direction(wind.top.k * 22.5 - room.rotation);
    const arrow = (a, b) => {
      const [p] = screen([a]), [q] = screen([b]); if (!p || !q) return;
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - Math.cos(ang - .5) * 13, q.y - Math.sin(ang - .5) * 13); ctx.lineTo(q.x - Math.cos(ang + .5) * 13, q.y - Math.sin(ang + .5) * 13); ctx.closePath(); ctx.fill();
    };
    ctx.strokeStyle = 'rgba(47,127,168,.9)'; ctx.fillStyle = 'rgba(47,127,168,.9)'; ctx.lineWidth = 3;
    for (const win of windows) {
      const n = outDir(win.wall), cos = n.x * from.x + n.y * from.y;
      if (Math.abs(cos) < .17) continue;
      const c = roomLocal(win, 0), z = win.sill + win.height / 2, at = k => ({ x: c.x + from.x * k, y: c.y + from.y * k, z });
      for (const dz of [-.25, .25]) { const shift = p => ({ ...p, z: p.z + dz * win.height }); cos > 0 ? arrow(shift(at(2.4)), shift(at(-1.6))) : arrow(shift(at(1.6)), shift(at(-2.4))); }
    }
  }
  if (!inside) {
    ctx.setLineDash([5, 5]); ctx.strokeStyle = '#173d4688'; ctx.lineWidth = 1.5;
    for (const s of surfaces.filter(near)) {
      path(s.pts); ctx.stroke();
      windows.forEach((win, i) => { if (win.wall !== s.wall) return; const [a, b] = winEnds(win); path(quad(win, a, b)); ctx.strokeStyle = i === settings.selectedWindow ? '#e4783d' : '#173d4688'; ctx.stroke(); });
    }
    ctx.setLineDash([]);
    sunDot();
  }
  ctx.fillStyle = '#173d46'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'left';
  (inside ? ['방 안 · 끌기: 둘러보기 · 휠: 앞뒤'] : ['위에서 보기 · 끌기: 회전 · 휠: 확대']).forEach((text, i) => ctx.fillText(text, 12, 20 + 15 * i));
  if (flowNote) { ctx.fillStyle = '#245f80'; `${REDUCE_MOTION ? '파란 화살표' : '바람 줄기'} · 계절 통계: ${flowNote}`.split('\n').forEach((text, i) => ctx.fillText(text, 12, 53 + 16 * i)); }
}
// 바람 줄기 애니메이션: 3D 방 위에 겹친 캔버스(#room3dWind)에 그린다. 방 장면은 다시 그리지 않고 room3dCamera 투영만 쓴다.
// 고정 바람길(유선)을 옅게 깔고, 그 위로 꼬리가 긴 줄기가 흐른다. 창밖 부분은 창 구멍 안에서만 보이게 잘라 낸다.
// 바람길 수는 창마다 (cos × 바람 그늘 계수)에 비례, 속도는 창 높이 풍속(바깥) · 그 40%(방 안, 경험적 실내 감속).
const REDUCE_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
let flow = null, flowKey = '', flowFrame = 0, flowLast = 0, flowVisible = true, flowNote = '';
function setupFlow(windows, list, floor) {
  windows = windows.filter(w => !w.fixed);
  if (analysisMode === 'sun' || settings.partition === 'closed' || !windows.length) {
    flowKey = ''; flow = null; flowNote = ''; startFlow(); return;
  }
  const wind = currentWind();
  const key = JSON.stringify([windows, wind.top?.k, wind.top?.speed, floor, room.rotation, homeId, list.length]);
  if (key === flowKey) return startFlow();
  flowKey = key; flow = null; flowNote = '';
  if (!wind.top) return startFlow();
  const k = wind.top.k, from = direction(k * 22.5 - room.rotation), name = `${wind.label} 주풍 ${SECTOR_NAMES[k]}풍(${Math.round(wind.top.freq * 100)}%)`;
  const wins = windows.map(w => ({ ...w, center: roomLocal(w, 0), angle: wallFrame(room, w.wall).angle }));
  const results = windows.map(w => windowWind({ room, win: w, floor, floorHeight: sanitizeFloorHeight(settings.floorHeight), season: wind.season, buildings: list }));
  const outside = results.map(r => windAtHeight(wind.top.speed, r.height));
  const speeds = results.map((r, i) => r.sectors[k].cos > 0 ? outside[i] * r.sectors[k].factor : 0);
  const setup = flowSetup(wins, from, speeds), half = { W: room.width / 2, D: room.depth / 2, H: ROOM_HEIGHT };
  const fast = Math.max(0, ...speeds);
  // 바람을 등진 창(바람이 창 정면에서 80° 넘게 뒤쪽에서 옴)은 창밖 흐름도 그리지 않는다. 그리면 집에서 바람을 내보내는 것처럼 보인다.
  const leeward = w => { const n = outDir(w.wall); return n.x * from.x + n.y * from.y < -.17; };
  flowNote = !setup.inlets.length ? `${name}\n${wins.every(leeward) ? '창들이 모두 바람을 등지고 있어 바람이 직접 들어오지 않습니다' : '창들이 바람을 등지거나 비껴 있어 직접 들어오지 않습니다 · 옆으로 스치는 흐름만 표시'}`
    : `${name}\n창 높이 ${fast.toFixed(1)}m/s → 방 안 약 ${(fast * .4).toFixed(1)}m/s · ${setup.outlets.length ? '맞은편 창으로 빠지는 맞통풍' : '반대쪽 창이 없어 같은 창으로 드나드는 한쪽 환기'}`;
  if (REDUCE_MOTION) return startFlow();
  const openings = wins.map(w => { const a = roomLocal(w, -w.width / 2), b = roomLocal(w, w.width / 2); return [{ ...a, z: w.sill }, { ...b, z: w.sill }, { ...b, z: w.sill + w.height }, { ...a, z: w.sill + w.height }]; });
  const lines = streamlines(wins, setup, from, half, inlet => Math.max(4, Math.min(12, Math.round(3 + 9 * inlet.cos * inlet.speed / Math.max(fast, .1)))))
    .map(line => {
      const pts = [...line.before, ...line.inside.slice(1), ...line.after.slice(1)], lens = lengths(pts);
      return { pts, lens, len: lens.at(-1), sIn: lengths(line.before).at(-1), sOut: lens.at(-1) - lengths(line.after).at(-1), v: line.inlet.speed };
    });
  const inletSet = new Set(setup.inlets.map(x => x.i));
  for (const [i, w] of wins.entries()) if (!inletSet.has(i) && !leeward(w)) for (const pts of passBy(w, from)) {
    const lens = lengths(pts);
    lines.push({ pts, lens, len: lens.at(-1), sIn: Infinity, sOut: Infinity, v: Math.max(.6, outside[i] * .6) }); // 바람 그늘 쪽은 약하게
  }
  flow = { lines, openings, comets: lines.flatMap((line, n) => [0, 1, 2].map(c => ({ line, s: (c / 3 + seeded(n + 7)() / 3) * line.len, phase: n * 1.7 + c }))) };
  startFlow();
}
function startFlow() {
  if (!flow) { cancelAnimationFrame(flowFrame); flowFrame = 0; const el = $('room3dWind'); el.getContext('2d').clearRect(0, 0, el.width, el.height); return; }
  if (!flowFrame && flowVisible && !document.hidden) { flowLast = 0; flowFrame = requestAnimationFrame(flowTick); }
}
function flowTick(now) {
  flowFrame = 0;
  const c = room3dCamera; if (!flow || !c || !flowVisible || document.hidden) return;
  const el = $('room3dWind'), ratio = window.devicePixelRatio || 1;
  if (el.width !== Math.round(c.width * ratio) || el.height !== Math.round(c.height * ratio)) { el.width = Math.round(c.width * ratio); el.height = Math.round(c.height * ratio); }
  const ctx = el.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
  const dt = flowLast ? Math.min(.05, (now - flowLast) / 1000) : 0, t = now / 1000; flowLast = now;
  const project = p => {
    const d = { x: p.x - c.eye.x, y: p.y - c.eye.y, z: p.z - c.eye.z }, z = d.x * c.f.x + d.y * c.f.y + d.z * c.f.z;
    return z < .05 ? null : { x: c.width / 2 + (d.x * c.r.x + d.y * c.r.y) / z * c.focal, y: c.height / 2 - (d.x * c.u.x + d.y * c.u.y + d.z * c.u.z) / z * c.focal };
  };
  const isOut = (line, s) => s < line.sIn || s > line.sOut;
  // 구간 [a, b]에서 바깥(outside=true) 또는 방 안 부분만 이어 그린다. style(k): k = 0(꼬리 끝)~1(머리)
  const stroke = (line, a, b, outside, steps, style) => {
    let prev = null;
    for (let j = 0; j <= steps; j++) {
      const s = a + (b - a) * j / steps;
      const q = s >= 0 && s <= line.len && isOut(line, s) === outside ? project(pointAt(line.pts, line.lens, s)) : null;
      if (q && prev) { const [w, color] = style(j / steps); ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(q.x, q.y); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(); }
      prev = q;
    }
  };
  for (const comet of flow.comets) {
    const line = comet.line, gust = 1 + .25 * Math.sin(t * .8 + comet.phase) + .1 * Math.sin(t * 2.6 + comet.phase * 2);
    comet.s += line.v * (isOut(line, comet.s) ? 1 : .4) * gust * dt;
    if (comet.s > line.len + 1) comet.s = -.2;
  }
  ctx.lineCap = 'round';
  const pass = outside => {
    for (const line of flow.lines) stroke(line, 0, line.len, outside, 24, () => [1.4, 'rgba(40,120,170,.22)']); // 바람길
    for (const comet of flow.comets) {
      stroke(comet.line, comet.s - 1.1, comet.s, outside, 12, k => [2.5 + 3 * k, `rgba(20,90,140,${(.1 + .45 * k).toFixed(2)})`]); // 진한 테두리(밝은 바닥·하늘 위에서도 보이게)
      stroke(comet.line, comet.s - 1.1, comet.s, outside, 12, k => [.8 + 2 * k, `rgba(${Math.round(90 + 150 * k)},${Math.round(170 + 80 * k)},255,${(.2 + .8 * k).toFixed(2)})`]);
    }
  };
  ctx.save(); ctx.beginPath();
  for (const quad of flow.openings) { const s = quad.map(project); if (s.every(Boolean)) s.forEach((q, j) => j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)), ctx.closePath(); }
  ctx.clip(); pass(true); ctx.restore(); // 창밖: 창 구멍 안에서만
  pass(false); // 방 안
  flowFrame = requestAnimationFrame(flowTick);
}
new IntersectionObserver(entries => { flowVisible = entries[0].isIntersecting; startFlow(); }).observe($('room3d'));
document.addEventListener('visibilitychange', startFlow);
// 화면 점에서 쏜 시선이 처음 닿는 안쪽(실선) 벽과 그 위치. offset = 벽을 따라간 거리, z = 바닥에서 높이.
const snap = v => Math.round(v * 20) / 20; // 5cm 단위
function pick3d(event) {
  const c = room3dCamera; if (!c) return null;
  const sx = (event.offsetX - c.width / 2) / c.focal, sy = -(event.offsetY - c.height / 2) / c.focal;
  const d = { x: c.f.x + c.r.x * sx + c.u.x * sy, y: c.f.y + c.r.y * sx + c.u.y * sy, z: c.f.z + c.r.z * sx + c.u.z * sy };
  let best = null;
  for (const s of c.walls) {
    const t = (s.value - c.eye[s.axis]) / d[s.axis];
    if (!(t > 0) || (best && best.t < t)) continue;
    const p = { x: c.eye.x + d.x * t, y: c.eye.y + d.y * t, z: c.eye.z + d.z * t }, along = s.axis === 'y' ? p.x : p.y;
    if (Math.abs(along) > (s.axis === 'y' ? room.width : room.depth) / 2 || p.z < 0 || p.z > ROOM_HEIGHT) continue;
    best = { t, wall: s.wall, offset: along, z: p.z };
  }
  if (settings.roomShape === 'free') currentPoly().forEach((_, i) => { // 윤곽 변 벽: 안쪽 면만(눈이 벽 안쪽에서 바깥을 보는 방향), 사각형 벽과 겹치면 사각형 벽이 이긴다
    const f = wallFrame(room, 'p' + i), n = direction(f.angle), dn = d.x * n.x + d.y * n.y; if (dn <= 1e-9) return;
    const t = ((f.mid.x - c.eye.x) * n.x + (f.mid.y - c.eye.y) * n.y) / dn; if (!(t > 0) || (best && best.t <= t + 1e-6)) return;
    const p = { x: c.eye.x + d.x * t, y: c.eye.y + d.y * t, z: c.eye.z + d.z * t }, along = (p.x - f.mid.x) * f.along.x + (p.y - f.mid.y) * f.along.y;
    if (Math.abs(along) > f.len / 2 || p.z < 0 || p.z > ROOM_HEIGHT) return;
    best = { t, wall: 'p' + i, offset: along, z: p.z };
  });
  return best;
}
function ray3d(event) {
  const c = room3dCamera, sx = (event.offsetX - c.width / 2) / c.focal, sy = -(event.offsetY - c.height / 2) / c.focal;
  return { x: c.f.x + c.r.x * sx + c.u.x * sy, y: c.f.y + c.r.y * sx + c.u.y * sy, z: c.f.z + c.r.z * sx + c.u.z * sy };
}
function pickFurniture3d(event) {
  if (!room3dCamera) return null;
  const d = ray3d(event), eye = room3dCamera.eye; let best = null;
  settings.furniture.forEach((f, i) => { for (const b of furnitureParts(f)) { const t = rayHitsBox(eye, d, b); if (t && (!best || t < best.t)) best = { t, index: i }; } });
  if (!best) return null;
  const wall = pick3d(event); if (wall && wall.t < best.t) return null; // 벽 너머(방 밖 시점에서 가린 벽)는 잡지 않는다
  return { index: best.index, z: eye.z + d.z * best.t, x: eye.x + d.x * best.t, y: eye.y + d.y * best.t };
}
function floorAt3d(event, z) { const d = ray3d(event), eye = room3dCamera.eye, t = (z - eye.z) / d.z; return t > 0 ? { x: eye.x + d.x * t, y: eye.y + d.y * t } : null; }
const room3d = $('room3d');
let room3dDrag = null;
// 방 안 시점 걷기: forward = 보는 방향(m), side = 오른쪽(m). 벽 안쪽 0.2m까지.
function moveInside(forward, side) {
  const d = direction(roomCam.look), r = direction(roomCam.look + 90);
  roomCam.pos = { x: Math.max(-room.width / 2 + .2, Math.min(room.width / 2 - .2, roomCam.pos.x + d.x * forward + r.x * side)), y: Math.max(-room.depth / 2 + .2, Math.min(room.depth / 2 - .2, roomCam.pos.y + d.y * forward + r.y * side)) };
}
room3d.addEventListener('contextmenu', event => event.preventDefault());
room3d.addEventListener('keydown', event => {
  if (!roomCam.inside) return;
  // ↑↓ = 앞뒤 걷기, ←→ = 제자리에서 고개 돌리기(5°)
  const step = { ArrowUp: [.3, 0], KeyW: [.3, 0], ArrowDown: [-.3, 0], KeyS: [-.3, 0], ArrowLeft: [0, -5], KeyA: [0, -5], ArrowRight: [0, 5], KeyD: [0, 5] }[event.code];
  if (!step) return;
  event.preventDefault(); if (step[1]) roomCam.look += step[1]; else moveInside(step[0], 0); drawRoom3d();
});
room3d.addEventListener('pointerdown', event => {
  // 우클릭 드래그 = 시야만 돌리기(창문 추가·이동 안 함). 창문 조작은 왼쪽 버튼(터치·펜 포함)만
  if (event.button === 2) { room3dDrag = { x: event.clientX, y: event.clientY, moved: false, wallHit: null }; room3d.setPointerCapture(event.pointerId); return; }
  if (event.button !== 0) return;
  const grab = pickFurniture3d(event);
  if (grab) {
    const f = settings.furniture[grab.index]; selectedFurniture = grab.index; room3d.focus({ preventScroll: true });
    room3dDrag = { x: event.clientX, y: event.clientY, moved: true, furniture: grab.index, z: grab.z, dx: grab.x - f.x, dy: grab.y - f.y };
    room3d.setPointerCapture(event.pointerId); render(); return;
  }
  const hit = pick3d(event);
  const index = hit ? settings.windows.findIndex(w => w.wall === hit.wall && Math.abs(w.offset - hit.offset) <= w.width / 2 + .1 && hit.z >= w.sill - .1 && hit.z <= w.sill + w.height + .1) : -1;
  room3d.focus({ preventScroll: true });
  room3dDrag = { x: event.clientX, y: event.clientY, moved: false, wallHit: index < 0 ? hit : null };
  if (index >= 0) { const w = settings.windows[index]; room3dDrag.window = index; room3dDrag.grab = { offset: hit.offset - w.offset, z: hit.z - w.sill }; selectWindow(index); render(); }
  room3d.setPointerCapture(event.pointerId);
});
room3d.addEventListener('pointermove', event => {
  if (!room3dDrag) return;
  if (Math.hypot(event.clientX - room3dDrag.x, event.clientY - room3dDrag.y) > 4) room3dDrag.moved = true;
  if (room3dDrag.furniture !== undefined) {
    const p = floorAt3d(event, room3dDrag.z), f = settings.furniture[room3dDrag.furniture]; if (!p || !f) return;
    Object.assign(f, keepInside({ ...f, x: snap(p.x - room3dDrag.dx), y: snap(p.y - room3dDrag.dy) }, room.width, room.depth)); render(); return;
  }
  if (room3dDrag.window !== undefined) {
    const hit = pick3d(event), w = settings.windows[room3dDrag.window];
    if (!hit) return;
    Object.assign(w, fitWindow({ ...w, wall: hit.wall, offset: snap(hit.offset - room3dDrag.grab.offset), sill: snap(Math.min(hit.z - room3dDrag.grab.z, ROOM_HEIGHT - w.height)) }));
    selectWindow(room3dDrag.window); render(); return;
  }
  if (!room3dDrag.moved) return;
  const dx = event.clientX - room3dDrag.x, dy = event.clientY - room3dDrag.y;
  if (roomCam.inside) { roomCam.look -= dx * .3; roomCam.lookPitch = Math.max(-45, Math.min(45, roomCam.lookPitch + dy * .3)); }
  else { roomCam.yaw -= dx * .5; roomCam.pitch = Math.max(10, Math.min(85, roomCam.pitch + dy * .3)); }
  Object.assign(room3dDrag, { x: event.clientX, y: event.clientY }); drawRoom3d();
});
room3d.addEventListener('pointerup', () => {
  const hit = room3dDrag?.wallHit;
  if (hit && !room3dDrag.moved) {
    settings.windows.push(fitWindow({ wall: hit.wall, offset: snap(hit.offset), width: 1.8, height: 1.2, sill: snap(Math.min(hit.z - .6, ROOM_HEIGHT - 1.2)) }));
    selectWindow(settings.windows.length - 1); render();
  }
  room3dDrag = null;
});
room3d.addEventListener('wheel', event => {
  event.preventDefault();
  if (roomCam.inside) {
    // 세로 휠 = 앞뒤, 가로 휠(트랙패드 좌우)·Shift+휠 = 제자리에서 고개 돌리기
    const sideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY), amount = sideways ? (event.deltaX || event.deltaY) : event.deltaY;
    if (amount) sideways ? (roomCam.look += amount > 0 ? 5 : -5) : moveInside(amount > 0 ? -.3 : .3, 0);
  } else roomCam.dist = Math.max(6, Math.min(25, roomCam.dist * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
  drawRoom3d();
}, { passive: false });
$('room3dMode').addEventListener('click', () => {
  roomCam.inside = !roomCam.inside; if (roomCam.inside) aimInside();
  $('room3dMode').textContent = roomCam.inside ? '위에서 보기' : '방 안에서 보기'; drawRoom3d();
});
$('aimWindow').addEventListener('click', () => { roomCam.inside = true; aimInside(); $('room3dMode').textContent = '위에서 보기'; drawRoom3d(); });
function drawRoom(list, sun, floor) {
  const { ctx, width, height } = canvas('room');
  const unit = Math.min(width / (room.width + 3), height / (room.depth + 2));
  roomTransform = { unit, width, height };
  const xy = p => ({ x: width / 2 + p.x * unit, y: height / 2 - p.y * unit });
  const tl = xy({ x: -room.width / 2, y: room.depth / 2 }), w = room.width * unit, h = room.depth * unit;
  ctx.fillStyle = '#f5f5ee'; ctx.fillRect(0, 0, width, height);
  const openOut = polyOpen();
  ctx.save(); if (openOut) { ctx.beginPath(); currentPoly().forEach((p, j) => { const q = xy(p); j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.clip(); } // 윤곽 변에 창이 있으면 윤곽 안만 바닥
  ctx.fillStyle = '#e8e1d4'; ctx.fillRect(tl.x, tl.y, w, h);
  const windows = settings.windows.map(fitWindow), strips = analysisMode === "wind" ? [] : litStrips(windows, list, sun, floor);
  const litWindows = new Set(strips.map(s => s.index)).size, dlRoom = daylight(sun);
  for (const c of dlRoom > 0 && analysisMode !== "wind" ? skyLight(windows) : []) {
    const p = xy({ x: c.x0, y: c.y1 }), q = xy({ x: c.x1, y: c.y0 }), x0 = Math.round(p.x), y0 = Math.round(p.y); // 정수 픽셀로 맞춰 칸 경계가 겹쳐 줄무늬가 생기지 않게
    ctx.fillStyle = skyFill(skyLevel(c.value), dlRoom); ctx.fillRect(x0, y0, Math.round(q.x) - x0, Math.round(q.y) - y0);
  }
  const structures = structureParts();
  const parts = [...settings.furniture.map(furnitureParts), ...structures.map(box => [box])], toSun = toSunOf(sun), openings = sun.altitude > 0 ? openingsOf(strips) : [];
  const shadows = strips.length ? furnitureShadows(parts.flat(), toSun) : [];
  const furnitureNow = settings.furniture.map((_, i) => furnitureLit(parts, i, toSun, openings));
  if (strips.length) {
    ctx.save(); ctx.beginPath(); ctx.rect(tl.x, tl.y, w, h); ctx.clip();
    for (const hull of shadows) { ctx.beginPath(); ctx.rect(0, 0, width, height); hull.forEach((p, j) => { const q = xy(p); j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.clip('evenodd'); } // 그림자 밖만 남긴다
    ctx.beginPath();
    for (const { win, a, b } of strips) {
      floorPatch(a, b, win.sill, win.sill + win.height, sun.azimuth - room.rotation, sun.altitude)
        .forEach((p, j) => { const q = xy(p); j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(244,184,72,.6)'; ctx.fill(); ctx.restore();
  }
  ctx.restore();
  drawDoorLight(ctx, xy, openings, toSun, () => furnitureDay(windows, list, floor));
  // 가구: 윗면에 해가 들면 노랗게(닿는 몫만큼 진하게). 선택한 가구는 주황 테두리.
  // 낮은 가구(러그 등)부터 칠해 위에 놓인 가구가 보이게.
  const poly = pts => { ctx.beginPath(); pts.forEach((p, j) => { const q = xy(p); j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); };
  for (const b of structures) { poly(partCorners(b)); ctx.fillStyle = b.color; ctx.fill(); ctx.strokeStyle = 'rgba(40,30,20,.45)'; ctx.lineWidth = 1; ctx.stroke(); } // ㄱ자 모서리·칸막이·벽 조각
  settings.furniture.map((f, i) => i).sort((a, c) => sizeOf(settings.furniture[a]).h - sizeOf(settings.furniture[c]).h).forEach(i => {
    const f = settings.furniture[i], spec = { ...FURNITURE[f.type], ...sizeOf(f) };
    // 가구 밑 그림자(살짝 오른쪽 아래로 번짐), 그다음 위에서 보면 높은 부품이 위에 보이므로 낮은 것부터 칠한다.
    if (spec.h >= .05) { ctx.save(); ctx.shadowColor = 'rgba(40,28,16,.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 2;
      poly(partCorners({ x0: -spec.w / 2, x1: spec.w / 2, y0: -spec.d / 2, y1: spec.d / 2, cx: f.x, cy: f.y, rot: f.rot })); ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fill(); ctx.restore(); }
    for (const b of [...parts[i]].sort((a, c) => a.h - c.h)) {
      poly(partCorners(b)); ctx.fillStyle = b.color; ctx.fill(); ctx.strokeStyle = 'rgba(40,30,20,.22)'; ctx.lineWidth = .6; ctx.stroke();
      if (b.main && furnitureNow[i] > 0) { ctx.fillStyle = `rgba(255,196,80,${(.3 + .55 * furnitureNow[i]).toFixed(2)})`; ctx.fill(); }
    }
    poly(partCorners({ x0: -spec.w / 2, x1: spec.w / 2, y0: -spec.d / 2, y1: spec.d / 2, cx: f.x, cy: f.y, rot: f.rot }));
    ctx.strokeStyle = i === selectedFurniture ? '#e4783d' : 'rgba(91,74,58,.6)'; ctx.lineWidth = i === selectedFurniture ? 3 : 1; ctx.stroke();
    const c = xy(f), label = spec.name, tw = ctx.measureText(label).width;
    ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillRect(c.x - tw / 2 - 2, c.y - 8, tw + 4, 15);
    ctx.fillStyle = '#2c2a26'; ctx.fillText(label, c.x, c.y + 4);
  });
  { const L = currentRooms(); ctx.save(); ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 3; for (const e of L.list) { const t = roomTag(L, e.id); if (!t) continue; const q = xy(e); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.fillStyle = '#173d46'; ctx.strokeText(t, q.x, q.y); ctx.fillText(t, q.x, q.y); } ctx.restore(); } // 방 이름·용도
  drawWallOverlay(ctx, xy, unit); drawPolyOverlay(ctx, xy);
  // 가구별 오늘 햇빛 시간(10분 간격)
  const daySamples = settings.furniture.length ? furnitureDay(windows, list, floor) : [];
  $('furnitureList').replaceChildren(...settings.furniture.map((f, i) => {
    const lit = daySamples.filter(s => furnitureLit(parts, i, s.toSun, s.openings) >= 1 / 9).map(s => s.minute), spans = [];
    for (const m of lit) { const last = spans[spans.length - 1]; if (last && m - last.end <= 10) last.end = m + 10; else spans.push({ start: m, end: m + 10 }); }
    const total = spans.reduce((t, s) => t + s.end - s.start, 0), li = document.createElement('li');
    const same = settings.furniture.filter(g => g.type === f.type).length, nth = settings.furniture.slice(0, i + 1).filter(g => g.type === f.type).length;
    li.innerHTML = `<strong>${FURNITURE[f.type].name}${same > 1 ? ` ${nth}` : ''}</strong> · ${furnitureNow[i] > 0 ? `<span class="lit">지금 햇빛 듦(윗면 ${Math.round(furnitureNow[i] * 100)}%)</span>` : '지금 직사광 없음'} · 오늘 ${spans.length ? `${spans.map(s => `${formatMinute(s.start)}–${formatMinute(Math.min(s.end, 1435))}`).join(', ')} (${Math.floor(total / 60) ? `${Math.floor(total / 60)}시간 ` : ''}${total % 60}분)` : '직사광 없음'}`;
    if (i === selectedFurniture) li.style.fontWeight = '600';
    if (i >= FURNITURE_SHOWN && i !== selectedFurniture) li.className = 'extra'; // 접었을 때 숨김(선택한 가구는 늘 보임)
    return li;
  }));
  // 가구가 많으면 처음 몇 개만 보이고 나머지는 더보기로 접는다.
  const hidden = settings.furniture.filter((_, i) => i >= FURNITURE_SHOWN && i !== selectedFurniture).length;
  $('furnitureList').classList.toggle('collapsed', !furnitureListOpen);
  if (hidden) { const li = document.createElement('li'), b = document.createElement('button'); li.className = 'more'; b.type = 'button';
    b.textContent = furnitureListOpen ? '접기' : `더보기 (${hidden}개)`; b.onclick = () => { furnitureListOpen = !furnitureListOpen; render(); };
    li.append(b); $('furnitureList').append(li); }
  $('rotateFurniture').disabled = $('deleteFurniture').disabled = selectedFurniture < 0;
  // 선택한 가구 크기 칸: 선택이 없으면 잠그고, 입력 중인 칸은 덮어쓰지 않는다.
  const pick = settings.furniture[selectedFurniture], size = pick && sizeOf(pick);
  for (const k of ['w', 'd', 'h']) { const el = $('furniture' + k.toUpperCase()); el.disabled = !pick; if (document.activeElement !== el) el.value = pick ? size[k] : ''; }
  $('resetFurnitureSize').disabled = !pick || !['w', 'd', 'h'].some(k => pick[k] != null);
  $('addFurniture').disabled = settings.furniture.length >= MAX_FURNITURE;
  lastRoom = { windows, strips, sun, list, floor, parts, shadows, furnitureNow }; drawRoom3d();
  if (settings.roomShape !== 'free') { ctx.strokeStyle = '#173d46'; ctx.lineWidth = 6; ctx.strokeRect(tl.x, tl.y, w, h); }
  windows.forEach((win, i) => {
    const a = xy(roomLocal(win, -win.width / 2)), b = xy(roomLocal(win, win.width / 2));
    ctx.strokeStyle = i === settings.selectedWindow ? '#e4783d' : '#8fc3d4'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  });
  drawWindowSymbols(ctx, xy, windows);
  ctx.fillStyle = '#385058'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
  for (const [wall, p] of Object.entries({ north: { x: 0, y: room.depth / 2 + .5 }, south: { x: 0, y: -room.depth / 2 - .5 }, east: { x: room.width / 2 + .75, y: 0 }, west: { x: -room.width / 2 - .75, y: 0 } })) {
    const q = xy(p); ctx.fillText(labelBearing(windowBearing(room, wall)), q.x, q.y + 4);
  }
  if (sun.altitude > 0) { const s = xy(scale(direction(sun.azimuth - room.rotation), room.depth / 2 + .9)); ctx.fillStyle = '#e8aa43'; ctx.beginPath(); ctx.arc(s.x, s.y, 7, 0, Math.PI * 2); ctx.fill(); }
  const n = direction(-room.rotation), c = { x: width - 26, y: 30 };
  ctx.strokeStyle = '#b95f25'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(c.x - n.x * 12, c.y + n.y * 12); ctx.lineTo(c.x + n.x * 12, c.y - n.y * 12); ctx.stroke();
  ctx.fillStyle = '#b95f25'; ctx.fillText('N', c.x + n.x * 20, c.y - n.y * 20 + 4);
  const sel = windows[settings.selectedWindow];
  // 빛이 창 벽에서 바닥을 따라 가장 깊이 닿는 곳. 맞은편 벽에 닿는 창이 하나라도 있으면 그렇게 알린다.
  const reaches = sun.altitude > 0 ? strips.map(({ win, a, b }) => lightReach(win.wall, a, b, win.sill, win.sill + win.height, sun.azimuth - room.rotation, sun.altitude, room.width, room.depth, isEdgeWall(win.wall) ? wallFrame(room, win.wall) : null)) : [];
  const reachText = !reaches.length ? '' : reaches.some(r => r.capped) ? ' · 햇빛이 방을 가로질러 맞은편 벽까지 닿음'
    : ` · 햇빛이 창에서 바닥으로 최대 ${Math.max(...reaches.map(r => r.reach)).toFixed(1)}m 안쪽까지 들어옴`;
  $('roomText').textContent = `${roomFitText(importedBuildings?.find(building => building.id === homeId)).text} · 창문 ${windows.length}개 · 선택: ${labelBearing(windowBearing(room, sel.wall))} 벽 폭 ${sel.width}m · 지금 햇빛이 드는 창문 ${sun.altitude > 0 ? litWindows : 0}개${reachText}`;
  $('deleteWindow').disabled = windows.length < 2;
}
function roomHit(event) {
  const { unit, width, height } = roomTransform, p = { x: (event.offsetX - width / 2) / unit, y: -(event.offsetY - height / 2) / unit };
  const d = { north: Math.abs(p.y - room.depth / 2), south: Math.abs(p.y + room.depth / 2), east: Math.abs(p.x - room.width / 2), west: Math.abs(p.x + room.width / 2) };
  const wall = Object.keys(d).reduce((a, b) => d[a] <= d[b] ? a : b);
  let hit = { wall, distance: d[wall], offset: wall === 'north' || wall === 'south' ? p.x : p.y };
  if (settings.roomShape === 'free') currentPoly().forEach((_, i) => { // 윤곽 변: 사각형 벽보다 가까우면 그 변에 놓는다(사각형 벽과 겹친 변은 사각형 벽이 이긴다)
    const f = wallFrame(room, 'p' + i), rx = p.x - f.mid.x, ry = p.y - f.mid.y, off = rx * f.along.x + ry * f.along.y, dist = Math.abs(-rx * f.along.y + ry * f.along.x);
    if (Math.abs(off) <= f.len / 2 + .3 && dist < hit.distance - 1e-6) hit = { wall: 'p' + i, distance: dist, offset: off };
  });
  return hit;
}
const roomCanvas = $('room');
roomCanvas.addEventListener('contextmenu', event => event.preventDefault());
const roomPoint = event => { const { unit, width, height } = roomTransform; return { x: (event.offsetX - width / 2) / unit, y: -(event.offsetY - height / 2) / unit }; };
// 겹친 가구 중에선 높은 가구(러그 위 침대 등)를 잡는다.
const furnitureAt = p => settings.furniture.reduce((best, f, i) => insideFurniture(f, p) && (best < 0 || sizeOf(f).h >= sizeOf(settings.furniture[best]).h) ? i : best, -1);
// 벽 조각 잡기: 점을 벽 조각 자기 좌표(u 길이 방향, v 두께 방향)로 바꿔 상자 안인지 본다(여유 15cm). 위에 놓인 것부터.
const wallAt = p => {
  const walls = settings.walls ?? [];
  for (let i = walls.length - 1; i >= 0; i--) {
    const w = walls[i], a = w.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = p.x - w.x, dy = p.y - w.y;
    if (Math.abs(dx * c - dy * s) <= w.len / 2 + .15 && Math.abs(dx * s + dy * c) <= w.thick / 2 + .15) return i;
  }
  return -1;
};
let dragWall = null, selectedWall = -1, dragPoly = null;
// 창문 유형을 설계도 기호로: 고정창=흰 유리선, 미닫이=겹친 두 짝, 여닫이=경첩에서 열린 두 짝과 쓸리는 호. 차양·발코니는 창 밖으로 점선 판.
function drawWindowSymbols(ctx, xy, windows) {
  windows.forEach(win => {
    const a = roomLocal(win, -win.width / 2), b = roomLocal(win, win.width / 2), L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, out = outDir(win.wall), inn = { x: -out.x, y: -out.y };
    const at = (p, du, dn) => ({ x: p.x + u.x * du + inn.x * dn, y: p.y + u.y * du + inn.y * dn });
    const line = (p, q) => { const s = xy(p), t = xy(q); ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(t.x, t.y); ctx.stroke(); };
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (win.awning) {
      const c = roomLocal(win, 0), aw = win.awning, p1 = at(c, -aw.width / 2, 0), p2 = at(c, aw.width / 2, 0);
      const corners = [p1, p2, { x: p2.x + out.x * aw.depth, y: p2.y + out.y * aw.depth }, { x: p1.x + out.x * aw.depth, y: p1.y + out.y * aw.depth }];
      ctx.beginPath(); corners.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath();
      ctx.fillStyle = 'rgba(185,95,37,.13)'; ctx.fill(); ctx.setLineDash([5, 3]); ctx.strokeStyle = '#b95f25'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      const lab = xy({ x: (corners[2].x + corners[3].x) / 2, y: (corners[2].y + corners[3].y) / 2 }); ctx.fillStyle = '#b95f25'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('발코니·차양', lab.x, lab.y + (out.y > 0.5 ? -3 : out.y < -0.5 ? 11 : 4));
    }
    ctx.strokeStyle = '#2b5a6b'; ctx.lineWidth = 1.6;
    if (win.fixed) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; line(a, b); ctx.strokeStyle = '#2b5a6b'; ctx.lineWidth = 1; line(a, b); line(at(a, 0, -.06), at(a, 0, .06)); line(at(b, 0, -.06), at(b, 0, .06)); }
    else if (win.openingType === 'casement') {
      const half = L / 2;
      for (const [hinge, dir] of [[a, 1], [b, -1]]) {
        line(hinge, at(hinge, 0, half));
        ctx.globalAlpha = .75; ctx.beginPath(); for (let k = 0; k <= 10; k++) { const t = k / 10 * Math.PI / 2, q = xy(at(hinge, dir * half * Math.cos(t), half * Math.sin(t))); k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); } ctx.stroke(); ctx.globalAlpha = 1;
      }
    } else { line(at(a, 0, .07), at(a, L * .55, .07)); line(at(a, L * .45, .14), at(b, 0, .14)); }
    ctx.restore();
  });
}
// 자유 윤곽 방: 윤곽선과 꼭짓점(주황 원)·변 가운데 + 점(초록)
function drawPolyOverlay(ctx, xy) {
  if (settings.roomShape !== 'free') return;
  const poly = currentPoly(), pt = p => xy(p);
  ctx.save(); ctx.beginPath(); poly.forEach((p, i) => { const q = pt(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.strokeStyle = '#173d46'; ctx.lineWidth = 3; ctx.stroke();
  if (poly.length < MAX_POLY) poly.forEach((p, i) => { const n = poly[(i + 1) % poly.length], m = pt({ x: (p.x + n.x) / 2, y: (p.y + n.y) / 2 }); ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fillStyle = '#2f8f83'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.beginPath(); ctx.moveTo(m.x - 3.5, m.y); ctx.lineTo(m.x + 3.5, m.y); ctx.moveTo(m.x, m.y - 3.5); ctx.lineTo(m.x, m.y + 3.5); ctx.stroke(); });
  for (const p of poly) { const q = pt(p); ctx.beginPath(); ctx.arc(q.x, q.y, 6.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#e4783d'; ctx.lineWidth = 2.5; ctx.stroke(); }
  ctx.restore();
}
function polyHandleAt(p) {
  if (settings.roomShape !== 'free' || !roomTransform) return null;
  const poly = currentPoly(), r = 12 / roomTransform.unit, r2 = 10 / roomTransform.unit;
  const v = poly.findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) <= r); if (v >= 0) return { kind: 'v', index: v };
  if (poly.length < MAX_POLY) for (let i = 0; i < poly.length; i++) { const q = poly[i], n = poly[(i + 1) % poly.length]; if (Math.hypot((q.x + n.x) / 2 - p.x, (q.y + n.y) / 2 - p.y) <= r2) return { kind: 'm', index: i }; }
  return null;
}
// 꼭짓점 끌기: 0.05m 격자에 맞추고, 다른 꼭짓점과 가로·세로가 12cm 안이면 줄을 맞춰 달라붙게(직각 방을 만들기 쉽게).
function snapPolyPoint(p, poly, skip) {
  let x = Math.round(p.x * 20) / 20, y = Math.round(p.y * 20) / 20;
  poly.forEach((q, j) => { if (j === skip) return; if (Math.abs(q.x - x) <= .12) x = q.x; if (Math.abs(q.y - y) <= .12) y = q.y; });
  return { x: Math.max(-room.width / 2, Math.min(room.width / 2, x)), y: Math.max(-room.depth / 2, Math.min(room.depth / 2, y)) };
}
// 벽 조각 로컬 좌표(u 길이, v 두께 방향)를 방 좌표로. 단위: m.
const wallWorld = (w, u, v) => { const a = w.rot * Math.PI / 180; return { x: w.x + u * Math.cos(a) + v * Math.sin(a), y: w.y - u * Math.sin(a) + v * Math.cos(a) }; };
// 설계도처럼: 문은 경첩 쪽에서 열린 문짝과 쓸린 자리(호)를 그리고, 선택한 벽에는 끝 점(길이·각도)과 문 점(문 위치)을 붙인다.
function drawWallOverlay(ctx, xy, unit) {
  const path = pts => { ctx.beginPath(); pts.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); };
  (settings.walls ?? []).forEach((w, i) => {
    if (w.doorState) {
      const a0 = w.doorPos - w.doorW / 2, a1 = w.doorPos + w.doorW / 2, hinge = wallWorld(w, a0, 0), sd = w.doorFlip ? -1 : 1;
      const arc = Array.from({ length: 13 }, (_, k) => { const t = k / 12 * Math.PI / 2; return wallWorld(w, a0 + w.doorW * Math.cos(t), sd * w.doorW * Math.sin(t)); });
      ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = '#d99a2b'; ctx.lineWidth = 2;
      if (w.doorState === 'open') { path(arc); ctx.stroke(); path([hinge, wallWorld(w, a0, sd * w.doorW)]); ctx.lineWidth = 3; ctx.stroke(); }
      else { ctx.setLineDash([3, 3]); ctx.globalAlpha = .6; path(arc); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; path([hinge, wallWorld(w, a1, 0)]); ctx.lineWidth = 3; ctx.stroke(); }
      ctx.restore();
    }
    if (i !== selectedWall) return;
    ctx.save(); ctx.strokeStyle = '#e4783d'; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
    path([[-w.len / 2, -w.thick / 2], [w.len / 2, -w.thick / 2], [w.len / 2, w.thick / 2], [-w.len / 2, w.thick / 2]].map(([u, v]) => wallWorld(w, u, v))); ctx.closePath(); ctx.stroke(); ctx.restore();
    for (const h of wallHandles(w)) { const q = xy(h); ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, Math.PI * 2); ctx.fillStyle = h.kind === 'door' ? '#2f8f83' : '#fff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = h.kind === 'door' ? '#fff' : '#e4783d'; ctx.stroke(); }
  });
}
const wallHandles = w => [{ kind: 'end0', ...wallWorld(w, -w.len / 2, 0) }, { kind: 'end1', ...wallWorld(w, w.len / 2, 0) }, ...(w.doorState ? [{ kind: 'door', ...wallWorld(w, w.doorPos, 0) }] : [])];
const handleAt = p => {
  const w = settings.walls?.[selectedWall]; if (!w || !roomTransform) return null;
  const r = 12 / roomTransform.unit; // 화면 12px 안
  return wallHandles(w).filter(h => Math.hypot(h.x - p.x, h.y - p.y) <= r).sort((a, b) => (a.kind === 'door') - (b.kind === 'door'))[0]?.kind ?? null;
};
// 끝 점을 끌면 반대쪽 끝은 고정하고 길이·각도를 바꾼다(0°·90° 가까이에서 달라붙음).
function dragWallEnd(w, kind, p) {
  const s = kind === 'end1' ? 1 : -1, a = w.rot * Math.PI / 180, F = { x: w.x - s * w.len / 2 * Math.cos(a), y: w.y + s * w.len / 2 * Math.sin(a) };
  let dx = s * (p.x - F.x), dy = s * (p.y - F.y), len = Math.hypot(dx, dy), rot = Math.atan2(-dy, dx) * 180 / Math.PI;
  if (len < .3) return w;
  const near = Math.round(rot / 90) * 90; if (Math.abs(rot - near) <= 4) rot = near;
  const b = rot * Math.PI / 180; len = Math.round(len * 10) / 10;
  return { ...w, len, rot: Math.round(rot) > 180 ? -180 : Math.round(rot), x: F.x + s * len / 2 * Math.cos(b), y: F.y - s * len / 2 * Math.sin(b) };
}
roomCanvas.addEventListener('pointerdown', event => {
  if (event.button !== 0) return; // 창문·가구 추가·이동은 왼쪽 버튼(터치·펜 포함)만
  if (!roomTransform) return;
  const ph = polyHandleAt(roomPoint(event));
  if (ph) {
    const poly = currentPoly().map(q => ({ ...q }));
    if (ph.kind === 'm') {
      const oldPoly = poly.map(q => ({ ...q })), i = ph.index, q = poly[i], n = poly[(i + 1) % poly.length], m = { x: (q.x + n.x) / 2, y: (q.y + n.y) / 2 };
      poly.splice(i + 1, 0, m); ph.index += 1;
      remapEdgeWindows(oldPoly, poly, (e, pos) => e < i ? e : e > i ? e + 1 : ((pos.x - m.x) * (n.x - q.x) + (pos.y - m.y) * (n.y - q.y) < 0 ? i : i + 1));
    }
    settings.poly = poly; dragPoly = { index: ph.index }; roomCanvas.setPointerCapture(event.pointerId); render(); return;
  }
  // 가구가 벽에 붙어 있어도 가구를 먼저 잡는다(안 그러면 벽 가까이 누를 때 창문이 생긴다).
  const p = roomPoint(event), fi = furnitureAt(p);
  if (fi >= 0) { const f = settings.furniture[fi]; selectedFurniture = fi; showTab('furniture'); dragFurniture = { index: fi, dx: p.x - f.x, dy: p.y - f.y }; roomCanvas.setPointerCapture(event.pointerId); render(); return; }
  const hk = handleAt(p);
  if (hk) { dragWall = { index: selectedWall, mode: hk }; roomCanvas.setPointerCapture(event.pointerId); return; }
  const wi = wallAt(p);
  if (wi >= 0) { const w = settings.walls[wi]; selectedWall = wi; showTab('room'); $('wallPick').selectedIndex = wi; dragWall = { index: wi, mode: 'move', dx: p.x - w.x, dy: p.y - w.y }; roomCanvas.setPointerCapture(event.pointerId); render(); return; }
  if (selectedWall >= 0) { selectedWall = -1; render(); }
  const hit = roomHit(event);
  if (hit.distance > .8) { if (selectedFurniture >= 0) { selectedFurniture = -1; render(); } return; }
  let index = settings.windows.findIndex(w => w.wall === hit.wall && Math.abs(w.offset - hit.offset) <= w.width / 2 + .2);
  if (index < 0) { settings.windows.push(fitWindow({ wall: hit.wall, offset: hit.offset, width: 1.8, height: 1.2, sill: .9 })); index = settings.windows.length - 1; }
  selectWindow(index); showTab('window'); dragWindow = index; roomCanvas.setPointerCapture(event.pointerId); render();
});
roomCanvas.addEventListener('pointermove', event => {
  if (dragFurniture) { const p = roomPoint(event), f = settings.furniture[dragFurniture.index]; Object.assign(f, keepInside({ ...f, x: p.x - dragFurniture.dx, y: p.y - dragFurniture.dy }, room.width, room.depth)); render(); return; }
  if (dragPoly) { const poly = currentPoly().map(q => ({ ...q })); poly[dragPoly.index] = snapPolyPoint(roomPoint(event), poly, dragPoly.index); settings.poly = poly; render(); return; }
  if (dragWall) {
    const p = roomPoint(event), w = settings.walls[dragWall.index], m = dragWall.mode;
    settings.walls[dragWall.index] = sanitizeWall(m === 'move' ? { ...w, x: p.x - dragWall.dx, y: p.y - dragWall.dy } : m === 'door' ? { ...w, doorPos: (p.x - w.x) * Math.cos(w.rot * Math.PI / 180) - (p.y - w.y) * Math.sin(w.rot * Math.PI / 180) } : dragWallEnd(w, m, p), wallHalf());
    render(); return;
  }
  if (dragWindow === null) return;
  const hit = roomHit(event), w = settings.windows[dragWindow];
  Object.assign(w, fitWindow({ ...w, wall: hit.wall, offset: hit.offset }));
  selectWindow(dragWindow); render();
});
roomCanvas.addEventListener('pointerup', () => { dragWindow = null; dragFurniture = null; dragWall = null; dragPoly = null; });
roomCanvas.addEventListener('dblclick', event => { // 꼭짓점을 두 번 누르면 지운다(3개까지)
  const ph = polyHandleAt(roomPoint(event)); if (!ph || ph.kind !== 'v' || currentPoly().length <= 3) return;
  const oldPoly = currentPoly().map(q => ({ ...q })), k = ph.index, count = oldPoly.length, next = oldPoly.filter((_, i) => i !== k);
  remapEdgeWindows(oldPoly, next, e => e === k ? (k - 1 + count - 1) % (count - 1) : e > k ? e - 1 : e);
  settings.poly = next; render();
});
// 방 크기 바꾸기: 창문은 벽 안으로 다시 맞추고, 가구는 방 안으로 끌어온다. 외벽 클릭으로 놓은 방(창 벽 = 남쪽 벽)은 창 벽이 외벽에 붙어 있도록 중심을 옮긴다.
for (const id of ['roomWidth', 'roomDepth']) $(id).addEventListener('change', () => {
  const oldDepth = room.depth, oldWidth = room.width;
  settings[id] = $(id).value; applyRoomSize();
  if (settings.poly) settings.poly = sanitizePoly(settings.poly.map(p => ({ x: p.x * room.width / oldWidth, y: p.y * room.depth / oldDepth })), room.width, room.depth); // 방 크기에 맞춰 윤곽도 늘이고 줄인다
  if (roomAnchor) roomAnchor = add(roomAnchor, scale(direction(windowBearing(room, 'south')), -(room.depth - oldDepth) / 2));
  settings.windows = settings.windows.map(fitWindow); selectWindow(Math.min(settings.selectedWindow, settings.windows.length - 1));
  settings.furniture = settings.furniture.map(f => keepInside(f, room.width, room.depth));
  roomCam.pos = null; render();
});
for (const [type, spec] of Object.entries(FURNITURE)) $('furnitureType').add(new Option(`${spec.name} ${spec.w}×${spec.d}m`, type));
$('addFurniture').addEventListener('click', () => {
  if (settings.furniture.length >= MAX_FURNITURE) return;
  settings.furniture.push(freeSpot($('furnitureType').value, settings.furniture, room.width, room.depth)); // 겹쳐 쌓이지 않게 빈 자리에
  selectedFurniture = settings.furniture.length - 1; render();
});
for (const k of ['w', 'd', 'h']) $('furniture' + k.toUpperCase()).addEventListener('change', event => {
  const f = settings.furniture[selectedFurniture], v = Number(event.target.value), [lo, hi] = FURNITURE_LIMITS[k]; if (!f || !Number.isFinite(v) || v <= 0) return;
  f[k] = Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100; if (f[k] === FURNITURE[f.type][k]) delete f[k];
  Object.assign(f, keepInside(f, room.width, room.depth)); render();
});
$('resetFurnitureSize').addEventListener('click', () => { const f = settings.furniture[selectedFurniture]; if (!f) return; delete f.w; delete f.d; delete f.h; Object.assign(f, keepInside(f, room.width, room.depth)); render(); });
$('rotateFurniture').addEventListener('click', () => {
  const f = settings.furniture[selectedFurniture]; if (!f) return;
  Object.assign(f, keepInside({ ...f, rot: ((f.rot || 0) + 45) % 360 }, room.width, room.depth)); render();
});
$('deleteFurniture').addEventListener('click', () => { if (selectedFurniture < 0) return; settings.furniture.splice(selectedFurniture, 1); selectedFurniture = -1; render(); });
$('deleteWindow').addEventListener('click', () => {
  if (settings.windows.length < 2) return;
  settings.windows.splice(settings.selectedWindow, 1); selectWindow(0); render();
});

function formatMinute(minute){return `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;}
function labelBearing(degrees){const labels=['북','북동','동','남동','남','남서','서','북서'];return `${labels[Math.round(degrees/45)%8]}쪽 · ${Math.round(degrees)}°`;}
// 05 바람: 계절 바람장미 + 창문별 바람 받는 정도 + 방 맞통풍. windData는 /api/wind의 계절·16방위 요약.
let windData = null, windSeason = null, windTime = 'all', windStatus = '장소를 검색하면 그 위치의 최근 5년 바람 자료를 불러옵니다.';
const facing = w => labelBearing(windowBearing(room, w.wall)).replace(' · ', ' ');
async function loadWind(lat, lon) {
  windData = null; windStatus = '바람 자료를 불러오는 중…';
  try {
    const data = await json(`/api/wind?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
    if (site.latitude !== lat || site.longitude !== lon) return;
    windData = data; windStatus = '';
  } catch (error) { if (site.latitude === lat && site.longitude === lon) windStatus = `바람 자료 불러오기 실패: ${error.message}`; }
  render();
}
document.querySelectorAll('#windSeasons button').forEach(button => button.addEventListener('click', () => { windSeason = button.dataset.season; render(); }));
document.querySelectorAll('#windPeriods button').forEach(button => button.addEventListener('click', () => { windTime = button.dataset.period; render(); }));
const WIND_TIMES = { all: '', day: ' 낮', night: ' 밤' };
// 고른 계절(기본: 날짜의 계절)·시간대의 요약과 주풍. 02 지도·03 3D·05 패널이 함께 쓴다.
function currentWind() {
  const month = Number(settings.date.slice(5, 7));
  const id = windSeason ?? SEASONS.find(s => s[2].includes(month))[0];
  const raw = windData?.seasons.find(s => s.id === id);
  const season = raw && windPeriod(raw, windTime);
  return { id, season, top: season && prevailing(season), label: season ? `${season.name}${WIND_TIMES[windTime]}` : '' };
}
// 빌딩풍 주의 지점: 고른 계절·시간대 주풍과 불러온 건물(내 건물 포함)로 어림한다. 주풍·건물 높이가 같으면 다시 계산하지 않는다.
let gustKey = '', gusts = [];
function currentGusts() {
  const top = currentWind().top;
  if (!importedBuildings || !top) return [];
  const key = `${top.k}:${importedBuildings.map(b => b.height).join(',')}`;
  if (key !== gustKey) { gustKey = key; gusts = windHotspots(importedBuildings, top.k * 22.5); }
  return gusts;
}
function drawWind(windows, list, floor) {
  const { id, season, top, label } = currentWind();
  document.querySelectorAll('#windSeasons button').forEach(b => b.classList.toggle('active', b.dataset.season === id));
  document.querySelectorAll('#windPeriods button').forEach(b => b.classList.toggle('active', b.dataset.period === windTime));
  const { ctx, width, height } = canvas('windRose');
  const cx = width / 2, cy = height / 2, R = Math.max(1, Math.min(width, height) / 2 - 28); // 바람 패널이 숨겨진(햇빛 모드) 동안은 캔버스 크기가 0이라 음수 반지름 오류가 났다
  const at = (bearing, r) => ({ x: cx + r * Math.sin(rad(bearing)), y: cy - r * Math.cos(rad(bearing)) });
  ctx.strokeStyle = '#d6dfdb'; ctx.lineWidth = 1;
  for (const f of [1 / 3, 2 / 3, 1]) { ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke(); }
  ctx.fillStyle = '#62747a'; ctx.font = '700 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, b]) => { const p = at(b, R + 15); ctx.fillText(t, p.x, p.y); });
  const body = $('windTable').tBodies[0];
  if (!season) { $('windSummary').textContent = windStatus; body.replaceChildren(); $('windNote').textContent = ''; return; }
  const max = Math.max(...season.sectors.map(s => s.freq)) || 1;
  season.sectors.forEach((s, k) => {
    const r = R * s.freq / max, a = rad(k * 22.5) - Math.PI / 2, light = Math.round(82 - Math.min(1, s.speed / 6) * 52);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a - rad(9.5), a + rad(9.5)); ctx.closePath();
    ctx.fillStyle = `hsl(198 55% ${light}%)`; ctx.fill();
  });
  ctx.fillStyle = '#62747a'; ctx.font = '600 11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(`바깥 원 = ${Math.round(max * 100)}%`, 8, height - 10); ctx.textAlign = 'center';
  windows.forEach((w, i) => {
    const b = windowBearing(room, w.wall), p = at(b, R + 4);
    ctx.strokeStyle = '#e4783d'; ctx.lineWidth = i === settings.selectedWindow ? 3.5 : 2;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y); ctx.stroke();
  });
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#385058'; ctx.font = '700 10px system-ui'; ctx.fillText(`무풍`, cx, cy - 5); ctx.fillText(`${Math.round(season.calm * 100)}%`, cx, cy + 6);
  const pct = f => `${Math.round(f * 100)}%`;
  const results = windows.map(w => windowWind({ room, win: w, floor, floorHeight: sanitizeFloorHeight(settings.floorHeight), season, buildings: list }));
  const vent = roomVentilation(results, windows.map(w => ({ ...w, angle: wallFrame(room, w.wall).angle })), season);
  const ventText = vent.kind === 'opposite' ? `맞통풍 가능: 마주 보는 창으로 바람이 지나는 시간 ${pct(vent.opposite)}${vent.adjacent ? ` (이웃한 벽 창 ${pct(vent.adjacent)} 추가)` : ''}`
    : vent.kind === 'adjacent' ? `맞통풍 보통: 이웃한 벽 창으로 바람이 지나는 시간 ${pct(vent.share)}`
    : vent.kind === 'single' ? '창이 한 벽에만 있어 한쪽 환기(약함). 다른 벽에 창을 추가하면 맞통풍을 볼 수 있습니다'
    : '이 계절 바람으로는 맞통풍이 거의 생기지 않습니다';
  $('windSummary').textContent = `${label} 주풍 ${SECTOR_NAMES[top.k]}풍 ${pct(top.freq)} (평균 ${top.speed.toFixed(1)}m/s) · 무풍 ${pct(season.calm)} · ${ventText}`;
  body.replaceChildren(...results.map((r, i) => {
    const w = windows[i], cover = r.main?.cover, row = document.createElement('tr');
    if (i === settings.selectedWindow) row.className = 'selected';
    const cells = [`${i + 1}. ${facing(w)} 창 ${w.width}m`,
      r.score > 0 ? `${windGrade(r.score)} (${r.score.toFixed(2)})` : '바람을 등짐',
      r.score > 0 ? `${r.speed.toFixed(1)}m/s (높이 ${r.height.toFixed(1)}m)` : '-',
      cover?.building ? `${cover.building.name} ${Math.round(cover.distance)}m 앞 · 주풍 ${Math.round((1 - cover.factor) * 100)}% 약해짐` : '없음'];
    row.append(...cells.map(text => { const td = document.createElement('td'); td.textContent = text; return td; }));
    return row;
  }));
  const drafty = id === 'winter' ? results.map((r, i) => [windows[i], draftShare(r, season)]).filter(([, share]) => share >= .15) : [];
  const spots = currentGusts();
  if (!importedBuildings) $('gustNote').textContent = '';
  else if (!spots.length) $('gustNote').textContent = `빌딩풍: ${label} 주풍(${SECTOR_NAMES[top.k]}풍) 기준으로 바람이 눈에 띄게 세질 곳은 찾지 못했습니다.`;
  else {
    const walk = windAtHeight(top.speed, 2), near = spots.filter(g => Math.hypot(g.x - room.center.x, g.y - room.center.y) < g.r + 30);
    const corner = spots.filter(g => g.type === 'corner').length, gap = spots.length - corner;
    $('gustNote').textContent = `⚠ 빌딩풍 주의 ${spots.length}곳(02 지도의 붉은·주황 원, ${label} 주풍 ${SECTOR_NAMES[top.k]}풍 기준): `
      + [corner && `높은 건물 모서리 ${corner}곳(평소의 약 1.5배, 보행 높이 약 ${(walk * 1.5).toFixed(1)}m/s)`, gap && `건물 사이 틈 ${gap}곳(약 1.3배, 약 ${(walk * 1.3).toFixed(1)}m/s)`].filter(Boolean).join(' · ')
      + (near.length ? `. 내 건물 바로 옆: ${near.map(g => g.type === 'corner' ? `${g.names[0]} 모서리` : `${g.names.join('–')} 사이`).join(', ')}.` : '. 내 건물 바로 옆에는 없습니다.')
      + ' 경험칙 어림이라 실제 세기는 건물 모양·가로수·지형에 따라 다릅니다.';
  }
  $('windNote').textContent = (drafty.length ? `⚠ 겨울 찬바람: ${drafty.map(([w, s]) => `${facing(w)} 창(${pct(s)})`).join(', ')}이 북서~북풍을 정면으로 받습니다. 외풍과 결로에 주의하세요. ` : '')
    + (windData.source === 'kma-asos'
      ? `자료: 기상청 종관기상관측(ASOS) ${windData.station.name}(${windData.station.id}) 지점 실측, ${windData.years} 시간별 10m 바람 ${windData.hours.toLocaleString()}시간. 이 위치에서 ${windData.station.distanceKm}km 떨어진 관측소라 골목 바람·빌딩풍과 지형 차이는 반영되지 않습니다.`
      : `자료: Open-Meteo 과거 기상(ERA5 재분석) ${windData.years} 시간별 10m 바람, 격자 ${windData.latitude}, ${windData.longitude}. 수 km 격자라 골목 바람·빌딩풍은 반영되지 않습니다.${windData.fallback ? ` (기상청 실측 자료를 쓰지 못함: ${windData.fallback})` : ''}`);
}
// 04 · 창문별 일조 카드. 선택한 창문의 하루 구간·합계·지금 면적 비율·가린 것, 방 전체 합집합, 03 미니 카드를 채운다.
const hm = m => m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${Math.round(m)}분`;
const AXIS = [240, 1200]; // 하루 띠 범위: 04:00 ~ 20:00
const axisPct = m => `${((Math.min(AXIS[1], Math.max(AXIS[0], m)) - AXIS[0]) / (AXIS[1] - AXIS[0]) * 100).toFixed(2)}%`;
const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
// 계산 결과 캐시: 날짜·층·층고·방·창문·건물·지형이 바뀔 때만 하루(1분 간격)를 다시 계산한다.
const dayCache = new Map(); let stampRef = null, stamp = 0;
function daysFor(date, windows, ctxSun, step = 1) {
  if (importedBuildings !== stampRef) { stampRef = importedBuildings; stamp++; }
  const key = JSON.stringify([date, step, ctxSun.floor, ctxSun.floorHeight, room.center, room.rotation, room.width, room.depth, windows, homeId, stamp, terrain?.ground ?? null, site.latitude, site.longitude]);
  if (!dayCache.has(key)) { if (dayCache.size > 8) dayCache.delete(dayCache.keys().next().value); dayCache.set(key, windows.map(win => windowDay({ date, site, step, ...ctxSun, win }))); }
  return dayCache.get(key);
}
function renderSunCard(all, judgeAll, days, roomDay, minute, sun, floor, judgement) {
  const sel = Math.min(settings.selectedWindow, all.length - 1), w = all[sel], r = judgeAll[sel], d = days[sel];
  $('status').textContent = judgement.possible === null ? '차폐 미확인' : judgement.possible ? '직사광 가능' : '직사광 차단'; $('status').className = `status ${judgement.possible ? 'yes' : ''}`;
  $('winTabs').replaceChildren(...all.map((x, i) => { const b = el('button', `창문 ${i + 1} · ${facing(x)}`, i === sel ? 'active' : ''); b.type = 'button'; b.dataset.window = i; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(i === sel)); return b; }));
  $('winName').textContent = `${w.name || "창문 " + (sel + 1)} · ${facing(w)}`;
  $('winMeta').textContent = `폭 ${w.width}m × 높이 ${w.height}m · 창턱 ${w.sill}m · ${floor}층(층고 ${ROOM_HEIGHT}m)${w.awning ? ` · 차양 ${w.awning.depth}m` : ''}`;
  $('winTotal').textContent = hm(d.total);
  $('winTotalNote').textContent = (d.total ? `${d.intervals.length}구간` : d.sunMinutes ? '해는 비추지만 모두 가려져요' : '이날은 해가 이 창 정면에서 비추지 않아요') + (d.unknownMinutes ? ` · 높이 미상 건물 때문에 ${hm(d.unknownMinutes)}은 판정 불가` : '');
  const bar = $('winBar'), seg = (cls, a, b, text, tag = 'span') => { const e = el(tag, text, `seg ${cls}`); e.style.left = axisPct(a); e.style.width = `calc(${axisPct(b)} - ${axisPct(a)})`; return e; };
  bar.replaceChildren(
    ...flagRuns(d.unk, d.step).map(i => Object.assign(seg('unk', i.start, i.end, ''), { title: '높이 미상 건물 때문에 판정 불가' })),
    ...d.intervals.map(i => { const e = seg('lit', i.start, i.end, `${formatMinute(i.start)}–${formatMinute(i.end)}`, 'button'); e.type = 'button'; e.dataset.minute = Math.min(1435, Math.ceil(i.start / 5) * 5); e.title = '누르면 이 시각으로 이동'; return e; }),
    ...[6, 9, 12, 15, 18].map(h => { const t = el('i', `${h}시`, 'tick'); t.style.left = axisPct(h * 60); return t; }),
    Object.assign(el('i', '', 'now'), { style: `left:${axisPct(minute)}` }));
  $('winChips').replaceChildren(...d.intervals.map(i => { const b = el('button', `${formatMinute(i.start)}–${formatMinute(i.end)} · ${hm(i.end - i.start)}`, 'chip'); b.type = 'button'; b.dataset.minute = Math.min(1435, Math.ceil(i.start / 5) * 5); return b; }));
  const pct = r.status === 'night' ? '해가 지평선 아래' : r.status === 'behind' ? '해가 창 뒤쪽' : `${Math.round(r.ratio * 100)}%${r.unknownRatio ? ` (판정 불가 ${Math.round(r.unknownRatio * 100)}%)` : ''}`;
  $('winRatio').textContent = pct; $('winRatioFill').style.width = `${Math.round(r.ratio * 100)}%`;
  $('resultText').textContent = `${homeId && homeId === provisionalId ? '⚠ 임시 선택 건물 기준(주소 건물 미확인) · ' : ''}${formatMinute(minute)} · ${r.reason}`;
  $('solarText').textContent = `태양 고도 ${sun.altitude.toFixed(1)}° / 방위 ${sun.azimuth.toFixed(1)}°`;
  const now = new Map((r.blockers || []).map(b => [b.key, b.share])), ul = $('winBlockers');
  ul.replaceChildren(...(d.blockers.length ? d.blockers.slice(0, 5).map(b => {
    const li = el('li');
    if (b.id != null) { const btn = el('button', `${b.name}${b.kind === 'unknown' ? ' · 높이 미상' : ''}`, `blk${b.id === blockerId ? ' on' : ''}`); btn.type = 'button'; btn.dataset.blocker = b.id; btn.setAttribute('aria-pressed', String(b.id === blockerId)); li.append(btn); }
    else li.append(el('strong', b.name));
    const n = now.get(b.key);
    li.append(el('span', ` 가린 시간 약 ${hm(Math.round(b.minutes))}(창 면적 환산)${n ? ` · 지금 ${Math.round(n * 100)}% 가림` : ''}${b.building ? ` · ${b.building.height === null ? '높이 미상' : `높이 ${heightNote(b.building)}`}` : ''}`));
    if (b.building && importedBuildings && b.building.height !== null) { const fix = el('button', '높이 고치기', 'fixh'); fix.type = 'button'; fix.dataset.fix = b.id; li.append(fix); }
    return li;
  }) : [el('li', d.sunMinutes ? '햇빛을 가리는 것이 없어요' : '이날은 해가 이 창 정면에서 비추지 않아요')]));
  $('blockerHint').textContent = blockerId ? '빨간 테두리: 02 지도·실제 3D 지도·03 창밖에 표시 중이에요. 같은 이름을 다시 누르면 꺼져요.' : '건물 이름을 누르면 지도와 3D에서 빨갛게 보이고, 해와 창 사이 광선이 그려져요.';
  $('intervalText').replaceChildren(el('strong', `합계 ${hm(roomDay.total)}`), ...(roomDay.intervals.length ? roomDay.intervals.map(i => { const b = el('button', `${formatMinute(i.start)}–${formatMinute(i.end)}`, 'chip'); b.type = 'button'; b.dataset.minute = Math.min(1435, Math.ceil(i.start / 5) * 5); return b; }) : [el('span', '이 배치에서 예상 구간 없음')]), ...(roomDay.unknownMinutes ? [el('span', `높이 미상 건물 때문에 ${hm(roomDay.unknownMinutes)}은 판정 불가`, 'hint')] : []));
  $('ruleText').textContent = `창 유리면을 가로 ${SUN_RULE.cols} × 세로 ${SUN_RULE.rows}칸으로 나눠 칸 가운데에서 해 쪽으로 광선을 쏘고, 직사광이 닿는 칸이 ${Math.round(SUN_RULE.minRatio * 100)}% 이상이면 "직사광 가능"으로 셉니다. 하루는 1분 간격으로 계산하고, 방 전체 시간은 창문별 구간의 합집합이라 여러 창에 동시에 해가 들어도 같은 시간은 한 번만 더합니다. 막는 것은 주변 건물(높이는 대장·층수 추정·직접 수정 중 어느 것인지 표시), 지형, 창 위 차양·발코니이고, 구름과 실내 구조는 반영하지 않아요. 모델 추정값이며 실제 측정이 아닙니다.`;
  const top = d.blockers[0];
  // 03 오른쪽 카드: 선택한 창문 · 예상 일조 시간 · 지금 직사광이 드는지
  const lit = r.status !== 'night' && r.status !== 'behind' && r.ratio >= SUN_RULE.minRatio;
  const state = r.status === 'night' ? '밤 · 직사광 없음' : r.status === 'behind' ? '해가 창 뒤쪽 · 직사광 없음' : lit ? '직사광 유입 중' : '지금은 직사광 없음';
  $('miniCard').replaceChildren(el('span', '선택한 창문' + (w.name ? ' · ' + w.name : '')), el('strong', facing(w).replace('쪽', '향'), 'mc-big'), el('span', '예상 일조 시간'), el('strong', hm(d.total), 'mc-time'),
    el('span', state, lit ? 'mc-state lit' : 'mc-state'), ...(top ? [el('small', '주요 차폐: ' + top.name)] : []));
}
function render(){
  room.rotation=Number(settings.rotation);
  room.center = roomAnchor ?? (importedBuildings ? buildingCenter(importedBuildings.find(building => building.id === homeId)) : { x: 0, y: 0 });
  const selectedBuilding = importedBuildings?.find(building => building.id === editTarget());
  $('editHeights').disabled = !importedBuildings;
  $('heightTarget').textContent = editMode ? (editId ? `고칠 건물 높이 (m) · ${selectedBuilding?.name ?? ''}` : '고칠 건물을 지도에서 누르세요') : '선택한 건물 높이 (m)';
  $('buildingHeight').disabled = !selectedBuilding;
  $('saveHeight').disabled = !selectedBuilding;
  if (!typingHeight) $('buildingHeight').value = selectedBuilding?.height ?? ''; // 입력 중에는 칸 내용을 덮어쓰지 않는다
  const floor=Number(settings.floor), wall=settings.wall, bearing=windowBearing(room,wall), position=windowPosition(room,wall,current().offset), list=buildings();
  const minute=Number(settings.minute), instant=new Date(`${settings.date}T00:00:00+09:00`);instant.setTime(instant.getTime()+minute*60000);
  const sun=solarPosition(instant,site.latitude,site.longitude);
  drawSunDay();
  { const d = daylight(sun), badge = $('dayBadge'); badge.textContent = d >= 1 ? '낮' : d <= 0 ? '밤' : sun.altitude >= 0 ? '해 질 녘·해 뜰 녘' : '박명(어스름)'; badge.className = `day-badge ${d >= 1 ? '' : d <= 0 ? 'night' : 'twilight'}`; }
  ROOM_HEIGHT = sanitizeFloorHeight(settings.ceilingHeight ?? settings.floorHeight);
  if (blockerId && !list.some(b => b.id === blockerId)) blockerId = null;
  const all = settings.windows.map(fitWindow), win = all[settings.selectedWindow] ?? all[0];
  const ctxSun = { room, floor, floorHeight: sanitizeFloorHeight(settings.floorHeight), buildings: list, terrain };
  const judgeAll = all.map(w => openingSun({ ...ctxSun, win: w, sun })), judgement = judgeAll[settings.selectedWindow] ?? judgeAll[0];
  const days = daysFor(settings.date, all, ctxSun), roomDay = unionDays(days);
  // 동지 일조 기준: 선택한 연도의 12월 22일(동지 무렵) 하루를 같은 창문들·같은 개구부 판정으로 따로 계산한다.
  // ponytail: 동지 날짜를 22일로 고정. 해에 따라 21일이지만 태양 위치 차이는 무시할 만큼 작다.
  const solDay = unionDays(daysFor(`${settings.date.slice(0,4)}-12-22`, all, ctxSun, 5)), sv = solsticeVerdict(dayToSamples(solDay));
  $('solsticeStatus').textContent=sv.ok?'충족':sv.unknown?'판정 불확실':'미달';$('solsticeStatus').className=`solstice-badge ${sv.ok?'ok':sv.unknown?'unknown':'fail'}`;
  $('solsticeText').textContent=`동지(12월 22일) 9~15시 최장 연속 ${hm(sv.continuous)} (기준 2시간) · 8~16시 합계 ${hm(sv.total)} (기준 4시간)`+(solDay.intervals.length?` · 직사광 ${solDay.intervals.map(i=>`${formatMinute(i.start)}–${formatMinute(i.end)}`).join(', ')}`:' · 직사광 없음')+(sv.unknown&&!sv.ok?' · 높이 미상 건물 때문에 일부 시간 판정 불가':'');
  $('rotationText').textContent=`${settings.rotation}°`;$('floorText').textContent=`${floor}층`;$('timeText').textContent=formatMinute(minute);
  $('bearing').textContent=labelBearing(bearing);
  $('confirmation').textContent=`이 창문은 ${labelBearing(bearing)}을 향합니다. 지도에서 주황색 화살표 쪽을 확인하세요.`;
  renderSunCard(all, judgeAll, days, roomDay, minute, sun, floor, judgement);
  updateAnalysis({ all, ctxSun });
  renderScene();
  realMap?.sync({ buildings: importedBuildings, site, homeId, editId: editMode ? editId : null, room, wall, wind: analysisMode !== "sun" ? currentWind().top : null, sun: analysisMode !== "wind" ? sun : null, gusts: analysisMode !== "sun" ? currentGusts() : [], blockerId });
  drawMap(list,bearing,position,sun);drawMap(list,bearing,position,sun,'miniMap');drawRoom(list,sun,floor);drawWind(all,list,floor);
  try{localStorage.setItem('sunlight-demo',JSON.stringify(settings));}catch{}
}
$('map').addEventListener('wheel', event => {
  event.preventDefault();
  mapZoom = Math.max(1, Math.min(20, mapZoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
  render();
}, { passive: false });
// 결과 카드의 버튼들(구간·창문 탭·가림 건물·높이 고치기)과 하루 띠 누르기, 차양·층고 입력.
const setMinute = m => { m = Math.max(0, Math.min(1435, Math.round(m / 5) * 5)); $('minute').value = m; settings.minute = $('minute').value; render(); };
document.addEventListener('click', event => {
  const t = event.target instanceof Element ? event.target : null;
  if (!t) return;
  const minuteBtn = t.closest('[data-minute]'), tab = t.closest('[data-window]'), blk = t.closest('[data-blocker]'), fix = t.closest('[data-fix]');
  if (minuteBtn) setMinute(Number(minuteBtn.dataset.minute));
  else if (tab) { selectWindow(Number(tab.dataset.window)); render(); }
  else if (blk) { blockerId = blockerId === blk.dataset.blocker ? null : blk.dataset.blocker; render(); }
  else if (fix && importedBuildings) { if (!editMode) $('editHeights').click(); pickEditBuilding(fix.dataset.fix); $('buildingHeight').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
});
$('winBar').addEventListener('click', event => { if (event.target.closest('[data-minute]')) return; const r = $('winBar').getBoundingClientRect(); setMinute(AXIS[0] + (event.clientX - r.left) / r.width * (AXIS[1] - AXIS[0])); });
const awningFromInputs = () => $('awningOn').checked ? sanitizeAwning({ width: $('awnWidth').value, depth: $('awnDepth').value, gap: $('awnGap').value, thick: $('awnThick').value }) : null;
for (const id of ['awningOn', 'awnWidth', 'awnDepth', 'awnGap', 'awnThick']) {
  $(id).addEventListener('input', () => { current().awning = awningFromInputs(); if (id === 'awningOn') syncAwningInputs(); render(); });
  $(id).addEventListener('change', () => { syncAwningInputs(); });
}
// 층고는 입력을 마쳤을 때(change) 반영한다: 타이핑 중간 값으로 창 높이가 줄어드는 것을 막는다.
$('floorHeight').addEventListener('change', () => { settings.floorHeight = sanitizeFloorHeight($('floorHeight').value); $('floorHeight').value = settings.floorHeight; settings.windows = settings.windows.map(fitWindow); selectWindow(settings.selectedWindow); render(); });
// 03 미니맵: 항상 보이고, +/− 버튼과 휠로 확대·축소(1~8배).
const zoomMini = factor => { miniZoom = Math.max(1, Math.min(8, miniZoom * factor)); render(); };
$('miniZoomIn').addEventListener('click', () => zoomMini(1.5)); $('miniZoomOut').addEventListener('click', () => zoomMini(1 / 1.5));
$('miniMap').addEventListener('wheel', event => { event.preventDefault(); zoomMini(event.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
window.addEventListener('resize',render);render();
// 브이월드 3D 지도(표시 전용) 켜기·끄기. 켜면 MapLibre 지도 대신 iframe을 보이고, 장소가 바뀌면 그 위치로 다시 띄운다.
let vworldOn = false, vworldAt = '';
function syncVworld() {
  const frame = $('vworld3d'), at = `${site.latitude},${site.longitude}`;
  const at2 = at + `:${terrain?.ground ?? ""}`;
  frame.hidden = !vworldOn; $('vworldNote').hidden = !vworldOn;
  if (realMap) { $('realMap').hidden = vworldOn; if (!vworldOn) realMap.resize(); }
  if (vworldOn && at2 !== vworldAt) { vworldAt = at2; frame.src = `/vworld3d?lat=${encodeURIComponent(site.latitude)}&lon=${encodeURIComponent(site.longitude)}${terrain ? `&ground=${terrain.ground}` : ""}`; }
}
$('vworldToggle').addEventListener('click', () => {
  vworldOn = !vworldOn; $('vworldToggle').setAttribute('aria-pressed', vworldOn); $('vworldToggle').textContent = vworldOn ? '분석 지도 보기' : '브이월드 3D 보기'; syncVworld();
});
async function initializeRealMap() {
  const element = $('realMap'), status = $('realMapStatus');
  element.hidden = false;
  try {
    realMap = await createRealMap({
      container: element,
      onSelect(id, lngLat, ray) {
        if (editMode) { if (importedBuildings?.some(building => building.id === id)) pickEditBuilding(id); return; }
        if (id === homeId && lngLat) { placeWindowAt(toLocal(lngLat, site), ray); return; }
        if (importedBuildings?.some(building => building.id === id)) {
          homeId = id; provisionalId = null; roomAnchor = null; $('homeBuilding').value = id;
          $('dataStatus').textContent = `${$('homeBuilding').selectedOptions[0]?.text ?? '건물'} 선택 · 같은 건물을 다시 클릭하면 클릭한 외벽에 창문을 배치합니다.`;
          render();
        }
      },
      onStatus(message) { status.textContent = message; },
      onRoads(list) { roads = list; render(); }
    });
    $('neighborhood').closest('.neighborhood-panel').classList.add('real-map-ready');
    realMap.resize();
    realMap.sync({ buildings: importedBuildings, site, homeId, editId: editMode ? editId : null, room, wall: settings.wall, wind: currentWind().top, gusts: currentGusts() });
  } catch (error) {
    element.hidden = true;
    status.textContent = `실제 지도 로딩 실패: ${error.message} · 기존 3D 모형을 표시합니다.`;
  }
}
initializeRealMap();

// 공유 링크: 현재 화면 상태를 주소 #s=…에 담아 복사하고, 그런 주소로 열면 같은 장소를 불러와 되살린다.
// 내 건물은 id 대신 건물 안쪽의 한 점(장소 기준 m)으로 저장한다. id는 자료 순서에 따라 바뀔 수 있다.
function homePoint() {
  const home = importedBuildings?.find(b => b.id === homeId);
  if (!home) return null;
  const f = home.footprint, n = f.length;
  const candidates = [{ x: f.reduce((s, v) => s + v.x, 0) / n, y: f.reduce((s, v) => s + v.y, 0) / n }, ...f.map((v, i) => { const w = f[(i + 2) % n]; return { x: (v.x + w.x) / 2, y: (v.y + w.y) / 2 }; })];
  return candidates.find(p => { const pick = pickHomeBuilding(importedBuildings, p); return !pick.provisional && pick.building.id === homeId; }) || null;
}
$('shareLink').addEventListener('click', async () => {
  if (!currentPlace) { $('shareStatus').textContent = '먼저 장소를 검색하세요. 공유 링크는 검색한 장소를 기준으로 만듭니다.'; return; }
  const url = `${location.origin}${location.pathname}#s=${encodeShare({ place: currentPlace, home: homePoint(), anchor: roomAnchor, settings, heights: sceneHeightOverrides() })}`;
  history.replaceState(null, '', url);
  try { await navigator.clipboard.writeText(url); $('shareStatus').textContent = '링크를 복사했습니다. 이 링크를 열면 같은 장소·건물·창문·층수·날짜·시간으로 열립니다.'; }
  catch { $('shareStatus').textContent = '자동 복사가 막혀 있습니다. 브라우저 주소창의 주소를 복사해 공유하세요.'; }
});
async function restoreShare(code = new URLSearchParams(location.hash.slice(1)).get('s')) {
  if (!code) return;
  const state = decodeShare(code);
  if (!state) { $('dataStatus').textContent = '공유 링크를 읽지 못했습니다. 링크가 잘리지 않았는지 확인하세요.'; return; }
  const s = state.settings;
  settings.roomWidth = s.roomWidth; settings.roomDepth = s.roomDepth; applyRoomSize(); // 창문 맞춤보다 먼저
  settings.furniture = s.furniture.map(f => keepInside(f, room.width, room.depth)); selectedFurniture = -1;
  settings.floorHeight = s.floorHeight ?? 2.8; settings.ceilingHeight = s.ceilingHeight; settings.roomShape = s.roomShape; settings.partition = 'none'; settings.walls = sanitizeWalls([...(Array.isArray(s.walls) ? s.walls : []), ...(s.partition === 'open' || s.partition === 'closed' ? [legacyPartition(s.partition)] : [])], { x: room.width / 2, y: room.depth / 2 }); settings.roomNames = sanitizeRoomNames(s.roomNames); settings.notch = undefined; settings.notches = Array.isArray(s.notches) ? sanitizeNotches(s.notches, room.width, room.depth) : s.notch ? [sanitizeNotch(s.notch, room.width, room.depth)] : undefined;
  settings.poly = Array.isArray(s.poly) ? sanitizePoly(s.poly, room.width, room.depth) : undefined;
  if (s.windows.length) { settings.windows = s.windows.map(fitWindow); settings.selectedWindow = s.selectedWindow ?? 0; initWindows(); }
  for (const id of ['rotation', 'floor', 'minute', 'date']) if (s[id] !== undefined) { $(id).value = s[id]; settings[id] = $(id).value || settings[id]; }
  $('placeQuery').value = state.place.name; searchResults = [state.place];
  $('placeResults').replaceChildren(new Option(state.place.name, '0')); $('placeResults').disabled = false;
  await loadPlace(state.place, state.heights && new Map(state.heights));
  if (currentPlace !== state.place || !importedBuildings) return;
  const pick = state.home && pickHomeBuilding(importedBuildings, state.home);
  if (pick && !pick.provisional) { homeId = pick.building.id; provisionalId = null; $('homeBuilding').value = homeId; roomAnchor = state.anchor; }
  render();
  $('dataStatus').textContent += pick && !pick.provisional ? ' · 공유 링크의 설정을 불러왔습니다.' : ' · 공유 링크의 설정을 불러왔지만 저장된 건물을 찾지 못해 내 건물은 다시 선택해야 합니다.';
}
setupSunWorkspace({
  date: $('date'), minute: $('minute'),
  comparison: dates => dates.map(date => {
    const win = analysisState.all[settings.selectedWindow] ?? analysisState.all[0];
    const day = daysFor(date, [win], analysisState.ctxSun, 5)[0];
    return { date, total: day.total, unknownMinutes: day.unknownMinutes };
  }),
  exposure: () => ({ ...floorExposure(room.width, room.depth,
    furnitureDay(analysisState.all, analysisState.ctxSun.buildings, analysisState.ctxSun.floor),
    [...settings.furniture.flatMap(furnitureParts), ...structureParts()]),
    // 히트맵 위에 그릴 윤곽(방 좌표): 가구·벽 조각 다각형, 창문 선분
    width: room.width, depth: room.depth,
    shapes: [...settings.furniture.map(f => partCorners({ x0: -sizeOf(f).w / 2, x1: sizeOf(f).w / 2, y0: -sizeOf(f).d / 2, y1: sizeOf(f).d / 2, cx: f.x, cy: f.y, rot: f.rot })),
      ...structureParts().map(partCorners)],
    windows: analysisState.all.map(w => [roomLocal(w, -w.width / 2), roomLocal(w, w.width / 2)]) })
});
$('compareA').value = settings.date.slice(0, 4) + '-06-21';
$('compareB').value = settings.date.slice(0, 4) + '-12-22';
restoreShare();

function updateAnalysis(next) {
  const selected = next.all[settings.selectedWindow] ?? next.all[0];
  if ($('windowLabel') && document.activeElement !== $('windowLabel')) $('windowLabel').value = selected.name || '';
  if ($('fixedWindow')) $('fixedWindow').checked = selected.fixed === true;
  if (document.activeElement !== $('openPct')) $('openPct').value = Math.round((selected.openRatio ?? 1) * 100);
  if ($('roomShape')) $('roomShape').value = settings.roomShape ?? 'rectangle';
  if ($('partition')) $('partition').value = settings.partition ?? 'none';
  syncWallOptions(); syncWallUI(); syncNotchUI(); syncRoomsInfo();
  if ($('windowReveal') && document.activeElement !== $('windowReveal')) $('windowReveal').value = selected.reveal ?? 0;
  if ($('openingType')) $('openingType').value = selected.fixed ? 'fixed' : selected.openingType ?? 'sliding';
  $('openPct').disabled = selected.fixed === true; // 고정창은 열리지 않는다
  if ($('ceilingHeight') && document.activeElement !== $('ceilingHeight')) $('ceilingHeight').value = ROOM_HEIGHT;
  const boxes = settings.furniture.map(furnitureBox);
  const overlaps = boxes.some((a,i) => boxes.slice(i + 1).some(b => Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0) > .03 && Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0) > .03));
  $('overlapNote').textContent = overlaps ? '가구 배치가 겹칠 수 있어요.' : '';
  const key = JSON.stringify([next.all, settings.selectedWindow, homeId, room.center, room.width, room.depth,
    room.rotation, next.ctxSun.floor, next.ctxSun.floorHeight, site.latitude, site.longitude, stamp]);
  const exposureKey = JSON.stringify([key, settings.date, settings.furniture]);
  if (analysisState?.key !== key) $('seasonResults').replaceChildren();
  if (analysisState?.exposureKey !== exposureKey) {
    $('exposureCanvas').hidden = true;
    $('exposureLegend').hidden = true;
    $('exposureMode').value = 'current';
    $('exposureHint').textContent = '위 평면도에 선택 시각의 직사광이 표시됩니다.';
    $('exposureCell').textContent = '';
  }
  analysisState = { ...next, key, exposureKey };
}

// 환기 카드 그림: 방을 위에서 본 네모에 들어오는 바람(청록 실선 화살표)과 나가는 바람, 그 사이를 잇는 점선.
function ventArrows(inlet, outlet, via = []) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'vent-arrows'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '바람 경로: ' + inlet.name + (outlet ? ' 에서 ' + outlet.name : ''));
  const s = 56 / Math.max(room.width, room.depth), at = p => [50 + p.x * s, 50 - p.y * s], into = { north: [0, -1], south: [0, 1], west: [1, 0], east: [-1, 0] };
  const el = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); svg.append(n); return n; };
  svg.insertAdjacentHTML('beforeend', '<defs><marker id="ventHead" viewBox="0 0 6 6" refX="4" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L6 3L0 6z" fill="#13a39b"/></marker></defs>');
  el('rect', { x: 50 - room.width * s / 2, y: 50 - room.depth * s / 2, width: room.width * s, height: room.depth * s, fill: '#f6fbfb', stroke: '#173d46', 'stroke-width': 3 });
  for (const b of structureParts().filter(b => (b.z0 ?? 0) < 1 && b.color !== '#9d724e')) { // 벽·막힌 모서리
    const a = (b.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([u, v]) => at({ x: (b.cx || 0) + u * c + v * sn, y: (b.cy || 0) - u * sn + v * c }).join(',')).join(' ');
    el('polygon', { points: pts, fill: '#9d9a8e' });
  }
  const dir = w => { const d = outDir(w.wall); return [d.x, -d.y]; }; // 화살표가 가는 쪽(방 밖)
  const spot = (w, k) => { const [x, y] = at(w.pos), [dx, dy] = dir(w); return [x + dx * k, y + dy * k]; };
  const line = (p, q, extra = {}) => el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: '#13a39b', 'stroke-width': 3.5, 'stroke-linecap': 'round', ...extra });
  const inEnd = spot(inlet, -9);
  line(spot(inlet, 16), inEnd, { 'marker-end': 'url(#ventHead)' });
  if (outlet) {
    const outStart = spot(outlet, -9);
    const route = [inEnd, ...via.map(d => at(d)), outStart];
    el('polyline', { points: route.map(p => p.join(',')).join(' '), fill: 'none', stroke: '#13a39b', 'stroke-width': 2, 'stroke-dasharray': '3 4', opacity: .7 });
    for (const d of via) { const [x, y] = at(d); el('circle', { cx: x, cy: y, r: 2.6, fill: '#13a39b' }); } // 지나는 문
    line(outStart, spot(outlet, 16), { 'marker-end': 'url(#ventHead)' });
  }
  return svg;
}
$('getVent').onclick = async () => {
  const button = $('getVent'), status = $('ventStatus'), results = $('ventResults');
  const { latitude, longitude } = site;
  const key = analysisState.key;
  const goal = $('ventGoal').value;
  button.disabled = true;
  results.replaceChildren();
  status.textContent = '시간별 예보를 불러오는 중…';
  try {
    const data = await json('/api/ventilation?lat=' + latitude + '&lon=' + longitude);
    if (analysisState.key !== key || $('ventGoal').value !== goal) {
      status.textContent = '설정이 바뀌었습니다. 예보 보기를 다시 누르세요.';
      return;
    }
    const now = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16);
    const layout = currentRooms();
    const windows = analysisState.all.map((w, i) => ({ ...w, bearing: windowBearing(room, w.wall),
      name: (w.name || '창문 ' + (i + 1)) + ' · ' + facing(w) + (roomTag(layout, layout.windowRoom(roomLocal(w, 0))) ? ' · ' + roomTag(layout, layout.windowRoom(roomLocal(w, 0))) : ''), pos: roomLocal(w, 0), room: layout.windowRoom(roomLocal(w, 0)),
      width: w.width * Math.min(w.openRatio ?? 1, w.openingType === 'casement' ? 1 : .5) })) // 미닫이는 창의 절반만 열린다
      .filter(w => !w.fixed && w.width > 0);
    // 들이는 창과 내보내는 창은 같은 방이거나 열린 문으로 이어진 방에 있어야 맞통풍 경로가 된다(닫힌 문 뒤는 제외).
    const { missing, best } = recommendVentilation(data.hours, windows, { now, goal, connected: (a, b) => layout.connected(a.room, b.room) });
    status.textContent = (best.length ? '조회 ' + new Date(data.fetchedAt).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul' }) :
      '지금부터 추천할 수 있는 시간대가 없습니다.') + (missing ? ' · 자료가 부족한 ' + missing + '개 시간 제외' : '');
    for (const { hour, inlet, outlet } of best) {
      const row = document.createElement('li'), text = document.createElement('span');
      row.className = 'vent-card'; row.append(ventArrows(inlet, outlet, outlet ? layout.route(inlet.room, outlet.room) ?? [] : []), text);
      text.textContent = hour.time.replace('T',' ') + ' KST · ' + inlet.name +
        (outlet ? ' → ' + outlet.name + ' · 맞통풍 후보' : ' · 단일 창문 환기') +
        ' · ' + labelBearing(hour.wind_direction_10m) + '에서 ' + hour.wind_speed_10m + 'm/s' +
        ' · ' + hour.temperature_2m + '°C · 강수 ' + hour.precipitation_probability + '% · PM2.5 ' + hour.pm25 + 'μg/m³';
      results.append(row);
    }
  } catch (error) { status.textContent = '예보 조회 실패 · ' + error.message; }
  finally { button.disabled = false; }
};
$('ventGoal').onchange = () => { $('ventResults').replaceChildren(); $('ventStatus').textContent = '예보 보기를 눌러 새 기준을 적용하세요.'; };

$('windowLabel')?.addEventListener('change', event => { current().name = event.target.value.trim(); render(); });
$('openPct').addEventListener('change', event => { const v = Number(event.target.value); current().openRatio = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) / 100 : 1; render(); });
$('fixedWindow')?.addEventListener('change', event => { current().fixed = event.target.checked; render(); });

const savedKey = 'sunlight-saved-rooms';
let savedRooms = [];
try {
  const value = JSON.parse(localStorage.getItem(savedKey) || '[]');
  if (Array.isArray(value)) savedRooms = value.filter(item => item && typeof item.name === 'string' && typeof item.code === 'string');
} catch { /* A damaged list can be replaced by saving a new room. */ }
const savedSelect = $('savedRooms');
function refreshSaved(index = 0) {
  savedSelect.replaceChildren(...savedRooms.map((item, i) => new Option(item.name, i)));
  $('compareRoomWith').replaceChildren(...savedRooms.map((item, i) => new Option(item.name, i)));
  $('compareRoomWith').selectedIndex = savedRooms.length > 1 ? 1 : 0;
  $('compareRooms').disabled = savedRooms.length < 2;
  $('savedCompare').replaceChildren();
  if (savedRooms.length) savedSelect.selectedIndex = Math.min(index, savedRooms.length - 1);
  for (const id of ['openRoom', 'renameRoom', 'copyRoom', 'deleteRoom']) $(id).disabled = !savedRooms.length;
}
function writeSaved(next, index, message) {
  try {
    localStorage.setItem(savedKey, JSON.stringify(next));
    savedRooms = next;
    refreshSaved(index);
    $('savedStatus').textContent = message;
  } catch { $('savedStatus').textContent = '저장 공간을 사용할 수 없습니다.'; }
}
$('saveRoom').onclick = () => {
  const name = $('savedName').value.trim();
  if (!name || !currentPlace) { $('savedStatus').textContent = '실제 장소를 검색하고 저장 이름을 입력하세요.'; return; }
  const code = encodeShare({ place: currentPlace, home: homePoint(), anchor: roomAnchor, settings, heights: sceneHeightOverrides() });
  writeSaved([...savedRooms, { name, code }], savedRooms.length, '현재 설정을 저장했습니다.');
};
$('openRoom').onclick = async () => {
  const item = savedRooms[savedSelect.selectedIndex];
  if (!item) return;
  $('openRoom').disabled = true;
  try { await restoreShare(item.code); $('savedStatus').textContent = item.name + ' · 지도 상태에서 불러오기 결과를 확인하세요.'; }
  finally { $('openRoom').disabled = !savedRooms.length; }
};
$('renameRoom').onclick = () => {
  const i = savedSelect.selectedIndex, name = $('savedName').value.trim();
  if (!name) { $('savedStatus').textContent = '새 이름을 입력하세요.'; return; }
  if (i >= 0) writeSaved(savedRooms.map((item, j) => j === i ? { ...item, name } : item), i, '이름을 바꿨습니다.');
};
$('copyRoom').onclick = () => {
  const i = savedSelect.selectedIndex;
  if (i >= 0) writeSaved([...savedRooms, { ...savedRooms[i], name: (savedRooms[i].name + ' 복사').slice(0, 40) }], savedRooms.length, '복제했습니다.');
};
$('deleteRoom').onclick = () => {
  const i = savedSelect.selectedIndex;
  if (i >= 0 && confirm(savedRooms[i].name + ' 설정을 삭제할까요?')) writeSaved(savedRooms.filter((_, j) => j !== i), i, '저장한 설정을 삭제했습니다.');
};
refreshSaved();

$('savedCompareDate').value = settings.date;
$('compareRooms').onclick = async () => {
  const first = savedRooms[savedSelect.selectedIndex], second = savedRooms[Number($('compareRoomWith').value)];
  const date = $('savedCompareDate').value, out = $('savedCompare'), button = $('compareRooms');
  if (!first || !second || first === second || !date) { out.textContent = '서로 다른 두 설정과 날짜를 선택하세요.'; return; }
  button.disabled = true;
  out.textContent = '같은 날짜의 일조를 계산하는 중…';
  try {
    const rows = await Promise.all([first, second].map(async item => {
      const state = decodeShare(item.code);
      if (!state || !state.home || !state.settings.windows.length) throw new Error(item.name + '의 건물과 창문을 먼저 지정하세요.');
      const { lat, lon } = state.place, site = { latitude: lat, longitude: lon };
      const data = await json('/api/buildings?lat=' + lat + '&lon=' + lon);
      const list = applyHeightEdits(estimateMissingHeights(normalizeBuildings(data.geojson, site, { radius: 400 }).buildings), new Map(state.heights ?? []));
      const pick = pickHomeBuilding(list, state.home);
      if (!pick || pick.provisional) throw new Error(item.name + '의 건물을 다시 선택해야 합니다.');
      const s = state.settings;
      const room = { center: state.anchor ?? buildingCenter(pick.building), width: s.roomWidth, depth: s.roomDepth, rotation: s.rotation ?? 0 };
      const context = { room, floor: s.floor ?? 1, floorHeight: s.floorHeight ?? 2.8, terrain: data.terrain ?? null,
        buildings: list.filter(b => b.id !== pick.building.id) };
      const day = unionDays(s.windows.map(win => windowDay({ date, site, step: 5, ...context, win })));
      return el('li', item.name + ' · 방 전체 직사광 ' + hm(day.total) + (day.unknownMinutes ? ' · 미확인 ' + hm(day.unknownMinutes) : ''));
    }));
    const list = el('ul'); list.append(...rows);
    out.replaceChildren(el('p', date + ' · 5분 간격 · 같은 날짜의 방 전체 일조'), list);
  } catch (error) { out.textContent = error.message; }
  finally { button.disabled = savedRooms.length < 2; }
};
$('roomFullscreen').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await $('room3d').closest('.room3d-wrap').requestFullscreen().catch(() => {
    $('roomText').textContent = '이 브라우저에서 전체 화면을 열 수 없습니다.';
  });
};
$('showRoomWind').onchange = event => {
  $('room3dWind').style.visibility = event.target.checked ? '' : 'hidden';
};

let photoUrl;
$('windowPhoto').onchange = event => {
  const file = event.target.files[0], preview = $('windowPhotoPreview'), status = $('windowPhotoStatus');
  if (!file) return;
  if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
    status.textContent = '15MB 이하 이미지 파일을 선택하세요.';
    return;
  }
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = URL.createObjectURL(file);
  preview.onerror = () => { preview.hidden = true; status.textContent = '선택한 사진을 표시할 수 없습니다.'; };
  preview.onload = () => { preview.hidden = false; status.textContent = '사진은 이 화면에서만 사용됩니다.'; };
  preview.src = photoUrl;
};

$('analysisMode').onchange = event => {
  analysisMode = event.target.value;
  $('room3dWind').style.visibility = analysisMode === 'sun' || !$('showRoomWind').checked ? 'hidden' : '';
  document.body.dataset.analysisMode = analysisMode;
  render();
};
$('showRoomWind').onchange = event => {
  $('room3dWind').style.visibility = !event.target.checked || analysisMode === 'sun' ? 'hidden' : '';
};
$('ceilingHeight').onchange = event => {
  settings.ceilingHeight = sanitizeFloorHeight(event.target.value);
  event.target.value = settings.ceilingHeight;
  settings.windows = settings.windows.map(fitWindow);
  selectWindow(settings.selectedWindow);
  render();
};
$('openingType').onchange = event => { const v = event.target.value; current().fixed = v === 'fixed'; if (v !== 'fixed') current().openingType = v; render(); };
$('alignFurniture').onclick = () => {
  const item = settings.furniture[selectedFurniture];
  if (!item) return;
  const b = furnitureBox(item), w = room.width / 2, d = room.depth / 2;
  const offsets = [{ x: -w - b.x0, y: 0 }, { x: w - b.x1, y: 0 }, { x: 0, y: -d - b.y0 }, { x: 0, y: d - b.y1 }];
  const gap = offsets.sort((a,b) => Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y))[0];
  item.x += gap.x; item.y += gap.y;
  render();
};
const captureRoom = () => JSON.stringify({ roomWidth: settings.roomWidth, roomDepth: settings.roomDepth,
  floorHeight: settings.floorHeight, ceilingHeight: settings.ceilingHeight, roomShape: settings.roomShape, partition: settings.partition, notches: settings.notches, poly: settings.poly, walls: settings.walls ?? [], roomNames: settings.roomNames ?? [], windows: settings.windows,
  furniture: settings.furniture, selectedWindow: settings.selectedWindow, anchor: roomAnchor });
const syncHistory = () => { $('undoRoom').disabled = !roomHistory.undo.length; $('redoRoom').disabled = !roomHistory.redo.length; };
function beginRoomEdit(event) {
  if (event.target.closest('.room-tools,.window-tools,#room,#room3d,#deleteWindow')) roomHistory.before ??= captureRoom();
}
function finishRoomEdit() {
  const before = roomHistory.before;
  roomHistory.before = null;
  if (!before || before === captureRoom()) return;
  roomHistory.undo.push(before);
  if (roomHistory.undo.length > 40) roomHistory.undo.shift();
  roomHistory.redo.length = 0;
  syncHistory();
}
document.addEventListener('pointerdown', beginRoomEdit, true);
document.addEventListener('focusin', beginRoomEdit, true);
document.addEventListener('click', event => { if (event.target.closest('button,canvas')) queueMicrotask(finishRoomEdit); });
document.addEventListener('change', () => queueMicrotask(finishRoomEdit));
document.addEventListener('focusout', finishRoomEdit);
document.addEventListener('pointerup', event => { if (event.target.closest('#room,#room3d')) queueMicrotask(finishRoomEdit); });
function replayRoom(from, to) {
  const raw = from.pop();
  if (!raw) return;
  to.push(captureRoom());
  const { anchor, ...snapshot } = JSON.parse(raw);
  Object.assign(settings, { ...snapshot, ceilingHeight: snapshot.ceilingHeight, roomShape: snapshot.roomShape, partition: snapshot.partition });
  roomAnchor = anchor;
  applyRoomSize(); selectWindow(settings.selectedWindow); selectedFurniture = -1;
  $('floorHeight').value = settings.floorHeight;
  roomCam.pos = null; render(); syncHistory();
}
$('undoRoom').onclick = () => replayRoom(roomHistory.undo, roomHistory.redo);
$('redoRoom').onclick = () => replayRoom(roomHistory.redo, roomHistory.undo);
document.querySelector('.room3d-stage').after($('photoCompare'));
const photoLayout = document.createElement('div');
photoLayout.className = 'photo-layout';
const roomView = document.querySelector('.room3d-stage');
roomView.before(photoLayout);
photoLayout.append(roomView, $('photoCompare'));
$('photoCompare').addEventListener('toggle', () => { photoLayout.classList.toggle('paired', $('photoCompare').open); render(); });

// 윤곽 변에 창문이 있으면 윤곽 밖을 바깥 공기로 본다(덩어리 대신 비움). raw = true면 방 나누기용으로 예전처럼 막힌 덩어리를 포함한다.
function polyOpen() { return settings.roomShape === 'free' && settings.windows.some(w => isEdgeWall(validWall(w.wall))); }
// 문을 모두 열었을 때와 모두 닫았을 때 바닥(0.25m 격자)에 직사광이 닿는 면적을 비교한다. 열어야만 닿는 곳은 평면도에 연하게 칠하고, 문에서 가장 먼 거리를 글로 알려 준다.
// 하루(10분 간격 샘플) 동안 문을 열어야만 닿는 바닥: 면적, 한 칸이 가장 오래 더 받는 시간, 문에서 가장 먼 거리. 구조·창·날짜가 같으면 다시 계산하지 않는다.
function doorDay(samples, opened, closed, doors) {
  const key = JSON.stringify([opened, closed, samples.length, samples[0]?.openings, samples.at(-1)?.openings, room.width, room.depth]);
  if (key === doorDayKey) return doorDayResult;
  const C = .25; let area = 0, most = 0, far = 0;
  for (let x = -room.width / 2 + C / 2; x < room.width / 2; x += C) for (let y = -room.depth / 2 + C / 2; y < room.depth / 2; y += C) {
    const p = { x, y, z: .05 }; let extra = 0;
    for (const s of samples) if (sunReaches(p, s.toSun, s.openings, opened) && !sunReaches(p, s.toSun, s.openings, closed)) extra++;
    if (extra) { area += C * C; most = Math.max(most, extra * 10); far = Math.max(far, Math.min(...doors.map(d => Math.hypot(x - d.x, y - d.y)))); }
  }
  doorDayKey = key; return doorDayResult = { area, most, far };
}
function drawDoorLight(ctx, xy, openings, toSun, daySamples) {
  const doors = doorsOf(settings.walls, 'none'), out = $('doorLight'); out.hidden = !doors.length;
  if (!doors.length) return;
  const set = st => structureParts(false, settings.walls.map(w => w.doorState ? { ...w, doorState: st } : w)), opened = set('open'), closed = set('closed'), C = .25;
  const day = doorDay(daySamples(), opened, closed, doors), fmt = m => (m >= 60 ? Math.floor(m / 60) + '시간 ' : '') + (m % 60 ? m % 60 + '분' : '');
  const dayText = day.area ? ' · 하루로 보면 문을 열어야 닿는 곳 ' + day.area.toFixed(1) + '㎡(한 곳이 가장 오래 ' + fmt(day.most).trim() + ' 더, 문에서 최대 ' + day.far.toFixed(1) + 'm)' : ' · 하루로 봐도 문 열림이 빛에 영향 없음';
  if (!openings.length) { out.textContent = '지금은 방 안에 직사광이 없어요' + dayText + ' · 문 크기 0.9×2.1m'; return; }
  let nOpen = 0, nClosed = 0, far = 0; const gain = [];
  for (let x = -room.width / 2 + C / 2; x < room.width / 2; x += C) for (let y = -room.depth / 2 + C / 2; y < room.depth / 2; y += C) {
    const p = { x, y, z: .05 }, a = sunReaches(p, toSun, openings, opened), b = sunReaches(p, toSun, openings, closed);
    nOpen += a; nClosed += b;
    if (a && !b) { gain.push(p); far = Math.max(far, Math.min(...doors.map(d => Math.hypot(x - d.x, y - d.y)))); }
  }
  // 문이 둘 이상이면 문마다 "그 문만 열고 나머지는 닫았을 때" 모두 닫았을 때보다 더 닿는 바닥.
  let perText = '';
  if (doors.length > 1) {
    const per = settings.walls.flatMap((w, wi) => w.doorState ? [wi] : []).map(wi => {
      const only = structureParts(false, settings.walls.map((w, j) => w.doorState ? { ...w, doorState: j === wi ? 'open' : 'closed' } : w)); let n = 0;
      for (let x = -room.width / 2 + C / 2; x < room.width / 2; x += C) for (let y = -room.depth / 2 + C / 2; y < room.depth / 2; y += C) { const p = { x, y, z: .05 }; if (sunReaches(p, toSun, openings, only) && !sunReaches(p, toSun, openings, closed)) n++; }
      return '벽 ' + (wi + 1) + ' ' + (n * C * C).toFixed(1) + '㎡';
    });
    perText = ' · 문 하나만 열면 더 닿는 곳: ' + per.join(', ');
  }
  const m2 = n => (n * C * C).toFixed(1);
  out.textContent = '문을 모두 열면 직사광이 닿는 바닥 ' + m2(nOpen) + '㎡, 닫으면 ' + m2(nClosed) + '㎡' + (gain.length ? ' · 문을 열어야 닿는 곳 ' + m2(gain.length) + '㎡(문에서 최대 ' + far.toFixed(1) + 'm)' : ' · 문 열림이 빛에 영향 없음') + perText + dayText + ' · 문 크기 0.9×2.1m';
  ctx.save(); ctx.fillStyle = 'rgba(244,184,72,.28)'; ctx.strokeStyle = 'rgba(214,150,40,.5)'; ctx.lineWidth = 1;
  for (const g of gain) { ctx.beginPath(); [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], k) => { const q = xy({ x: g.x + i * C / 2, y: g.y + j * C / 2 }); k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fill(); }
  ctx.restore();
}
function structureParts(raw = false, walls = settings.walls) {
  const w = room.width / 2, d = room.depth / 2, h = ROOM_HEIGHT;
  const box = (x0,x1,y0,y1,z0,top,color='#9d9a8e') => ({x0,x1,y0,y1,z0,h:top,cx:0,cy:0,rot:0,color});
  const parts = [];
  if (settings.roomShape === 'l') parts.push(...notchBoxes(currentNotches(), room.width, room.depth, h));
  if (settings.roomShape === 'free') {
    const open = !raw && polyOpen(), gaps = open ? settings.windows.map(fitWindow).filter(w => isEdgeWall(w.wall)).map(w => ({ edge: edgeIndex(w.wall), u0: w.offset - w.width / 2, u1: w.offset + w.width / 2, z0: w.sill, z1: w.sill + w.height })) : [];
    parts.push(...polyBoxes(currentPoly(), room.width, room.depth, h, { open, gaps }));
  }
  parts.push(...wallBoxes(walls, h));
  if (settings.partition === 'open' || settings.partition === 'closed') {
    parts.push(box(-w,-.4,-.06,.06,0,h), box(.4,w,-.06,.06,0,h), box(-.4,.4,-.06,.06,2.05,h));
    if (settings.partition === 'closed') parts.push(box(-.4,.4,-.045,.045,0,DOOR_HEIGHT,'#9d724e'));
  }
  return parts;
}
// 막힌 모서리 목록. 값이 없으면 예전 저장(모서리 하나)을 쓰고, 그것도 없으면 북동 모서리 하나.
// 03 도구 탭: 창문·방 구조·가구 중 하나만 보인다. 평면도에서 가구·벽·창문을 누르면 그 탭으로 바뀐다.
const TAB_IDS = { window: 'Window', room: 'Room', furniture: 'Furniture' };
function showTab(name) {
  for (const [key, suffix] of Object.entries(TAB_IDS)) {
    const on = key === name, tab = $('tab' + suffix);
    tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; $('panel' + suffix).hidden = !on;
  }
}
for (const tab of document.querySelectorAll('.inspector [role=tab]')) {
  tab.addEventListener('click', () => showTab(tab.dataset.tab));
  tab.addEventListener('keydown', event => {
    const keys = Object.keys(TAB_IDS), i = keys.indexOf(tab.dataset.tab), step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return; event.preventDefault(); const next = keys[(i + step + keys.length) % keys.length]; showTab(next); $('tab' + TAB_IDS[next]).focus();
  });
}
// 꼭짓점을 늘리거나 지울 때 윤곽 변 번호가 바뀌므로, 변에 놓인 창문을 같은 자리(절대 위치)에 맞춰 새 변으로 옮긴다.
function remapEdgeWindows(oldPoly, newPoly, mapEdge) {
  const base = { width: room.width, depth: room.depth, center: { x: 0, y: 0 }, rotation: 0 }, oldRoom = { ...base, poly: oldPoly }, newRoom = { ...base, poly: newPoly };
  for (const w of settings.windows) {
    if (!isEdgeWall(w.wall) || edgeIndex(w.wall) >= oldPoly.length) continue;
    const pos = windowPosition(oldRoom, w.wall, w.offset), ne = mapEdge(edgeIndex(w.wall), pos), f = wallFrame(newRoom, 'p' + ne);
    w.wall = 'p' + ne; w.offset = (pos.x - f.mid.x) * f.along.x + (pos.y - f.mid.y) * f.along.y;
  }  wallOptKey = '\0'; selectWindow(settings.selectedWindow ?? 0); // 선택한 창의 폼 값(벽·위치)도 새 변에 맞춘다
}
function currentPoly() { return settings.poly?.length >= 3 ? settings.poly : defaultPoly(room.width, room.depth); }
function currentNotches() { return settings.notches ?? (settings.notch ? [settings.notch] : [{}]); }
function notchRows() { return [...document.querySelectorAll('.notch-row')]; }
function syncNotchUI() {
  const free = settings.roomShape === 'free', on = settings.roomShape === 'l', list = sanitizeNotches(currentNotches(), room.width, room.depth);
  $('notchBox').hidden = !on; $('polyHint').hidden = !free;
  if (!on && !free) { $('notchWarn').textContent = ''; return; }
  for (const row of notchRows()) {
    const n = list.find(x => x.corner === row.dataset.corner), base = sanitizeNotch({ corner: row.dataset.corner }, room.width, room.depth);
    row.querySelector('.notch-on').checked = !!n;
    for (const [cls, key] of [['.notch-w', 'w'], ['.notch-d', 'd']]) {
      const input = row.querySelector(cls); input.disabled = !n;
      if (document.activeElement !== input) input.value = (n ?? base)[key];
    }
  }
  const boxes = free ? polyBlocks(currentPoly(), room.width, room.depth, 0) : notchBoxes(list, room.width, room.depth, 0), stuck = settings.windows.map(fitWindow)
      .filter(w => !isEdgeWall(w.wall) && [-w.width / 2, 0, w.width / 2].filter(t => touchesBox([roomLocal(w, t)], boxes)).length >= 2).length; // 끝점 하나만 모서리 끝에 닿은 창은 제외
  $('notchWarn').textContent = stuck ? '막힌 곳에 걸린 창문 ' + stuck + '개: 그 창으로는 햇빛이 들지 않아요. 창문을 옮기거나 막힌 부분을 줄이세요.' : '';
}
for (const row of notchRows()) row.addEventListener('input', () => {
  settings.notches = notchRows().filter(r => r.querySelector('.notch-on').checked).map(r => ({ corner: r.dataset.corner, w: r.querySelector('.notch-w').value, d: r.querySelector('.notch-d').value }));
  settings.notches = sanitizeNotches(settings.notches, room.width, room.depth); settings.notch = undefined; render();
});
// 지금 구조(벽 조각·막힌 모서리·칸막이)로 나뉜 방과 문 연결.
function currentRooms() { return buildRooms({ W: room.width, D: room.depth, boxes: structureParts(true), doors: doorsOf(settings.walls, settings.partition) }); }
// 방 이름·용도는 방 안의 한 점에 붙어 있어, 벽을 옮겨 방 번호가 바뀌어도 그 점이 든 방에 따라간다.
function roomTag(layout, id) { const n = (settings.roomNames ?? []).find(m => layout.labelAt(m.x, m.y) === id); return n ? [n.name, n.use].filter(Boolean).join(' · ') : ''; }
function syncRoomsInfo() {
  const r = currentRooms(), box = $('roomNames');
  $('roomsInfo').textContent = r.count > 1 ? '방 ' + r.count + '개 · 열린 문으로 이어진 곳 ' + r.edges.length + '군데' + (r.edges.length ? '' : ' (환기 경로는 같은 방 안의 창끼리만)') : '';
  const key = r.list.map(e => [e.id, e.x, e.y, e.area.toFixed(1)].join(',')).join('|');
  if (key === roomNamesKey) return;
  roomNamesKey = key; box.replaceChildren();
  for (const e of r.list) {
    const row = document.createElement('div'), name = document.createElement('input'), use = document.createElement('select'), area = document.createElement('small');
    row.className = 'rn-row'; name.maxLength = 12; name.placeholder = '방 이름(예: 안방)'; name.setAttribute('aria-label', '방 이름');
    use.setAttribute('aria-label', '방 용도'); use.add(new Option('용도', '')); for (const u of ROOM_USES) use.add(new Option(u, u));
    area.textContent = e.area.toFixed(1) + '㎡';
    const cur = (settings.roomNames ?? []).find(m => r.labelAt(m.x, m.y) === e.id); name.value = cur?.name ?? ''; use.value = cur?.use ?? '';
    const save = () => {
      const L = currentRooms(), old = (settings.roomNames ?? []).filter(m => L.labelAt(m.x, m.y) !== e.id);
      settings.roomNames = sanitizeRoomNames([...old, { x: e.x, y: e.y, name: name.value, use: use.value }]); render();
    };
    name.addEventListener('input', save); use.addEventListener('change', save);
    row.append(name, use, area); box.append(row);
  }
}
function syncWallUI() {
  const walls = settings.walls ?? [], pick = $('wallPick');
  if (pick.options.length !== walls.length) pick.replaceChildren(...walls.map((_, i) => new Option('벽 ' + (i + 1), i)));
  const i = Math.max(0, Math.min(pick.selectedIndex, walls.length - 1)), w = walls[i];
  if (w) pick.selectedIndex = i;
  for (const [id, key] of [['wallX', 'x'], ['wallY', 'y'], ['wallLen', 'len'], ['wallThick', 'thick'], ['wallRot', 'rot']]) {
    $(id).disabled = !w; if (w && document.activeElement !== $(id)) $(id).value = w[key];
  }
  $('wallDoor').disabled = !w || w.len < .6; if (w && document.activeElement !== $('wallDoor')) $('wallDoor').value = w.doorState ?? 'none';
  $('wallDoorFlip').disabled = !w?.doorState; if (document.activeElement !== $('wallDoorFlip')) $('wallDoorFlip').value = w?.doorFlip ? '1' : '0';
  for (const [id, key] of [['wallDoorPos', 'doorPos']]) { $(id).disabled = !w?.doorState; if (document.activeElement !== $(id)) $(id).value = w?.doorState ? w[key] : ''; }
  $('deleteWall').disabled = !w; $('addWall').disabled = $('addDoorWall').disabled = walls.length >= MAX_WALLS;
}
const wallHalf = () => ({ x: room.width / 2, y: room.depth / 2 });
function legacyPartition(door) { return { x: 0, y: 0, rot: 0, len: room.width, thick: .12, doorState: door }; }
const addWallPiece = extra => {
  settings.walls = [...(settings.walls ?? []), sanitizeWall({ len: Math.min(2, room.width / 2), ...extra }, wallHalf())];
  selectedWall = settings.walls.length - 1; render(); $('wallPick').selectedIndex = selectedWall; syncWallUI();
};
$('addWall').onclick = () => addWallPiece();
$('addDoorWall').onclick = () => addWallPiece({ len: Math.min(2.4, room.width / 2), doorState: 'open', doorW: .9 });
$('wallPick').onchange = () => { selectedWall = $('wallPick').selectedIndex; render(); };
for (const [id, key] of [['wallX', 'x'], ['wallY', 'y'], ['wallLen', 'len'], ['wallThick', 'thick'], ['wallRot', 'rot'], ['wallDoor', 'doorState'], ['wallDoorPos', 'doorPos'], ['wallDoorFlip', 'doorFlip']]) $(id).addEventListener(id === 'wallDoor' || id === 'wallDoorFlip' ? 'change' : 'input', () => {
  const i = $('wallPick').selectedIndex, w = settings.walls?.[i];
  if (!w || $(id).value === '') return;
  settings.walls[i] = sanitizeWall({ ...w, [key]: $(id).value }, wallHalf()); render();
});
$('deleteWall').onclick = () => { settings.walls = settings.walls.filter((_, j) => j !== $('wallPick').selectedIndex); selectedWall = -1; render(); };
$('roomShape').onchange = event => { settings.roomShape = event.target.value; if (settings.roomShape === 'free' && !settings.poly) settings.poly = defaultPoly(room.width, room.depth); settings.windows = settings.windows.map(fitWindow); wallOptKey = '\0'; selectWindow(Math.min(settings.selectedWindow, settings.windows.length - 1)); render(); };
// 칸막이 추가: 방 가운데에 문 달린 벽 조각을 놓는다(끌어 옮기고 각도 칸으로 돌린다).
if (settings.partition === 'open' || settings.partition === 'closed') { // 예전 저장의 칸막이는 벽 조각이 된다
  if ((settings.walls?.length ?? 0) < MAX_WALLS) settings.walls = [...(settings.walls ?? []), sanitizeWall(legacyPartition(settings.partition), wallHalf())];
  settings.partition = 'none'; render();
}
$('partition').onchange = event => { const door = event.target.value; event.target.value = 'none'; if (door !== 'none' && (settings.walls?.length ?? 0) < MAX_WALLS) { showTab('room'); addWallPiece(legacyPartition(door)); } };
try { $('firstRun').hidden = localStorage.getItem('sunlight-intro-seen') === '1'; } catch { $('firstRun').hidden = false; }
$('dismissIntro').onclick = () => {
  $('firstRun').hidden = true;
  try { localStorage.setItem('sunlight-intro-seen', '1'); } catch {}
};

$('windowReveal').onchange = event => { current().reveal = Math.max(0, Math.min(1, Number(event.target.value) || 0)); render(); };
