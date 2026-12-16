const radians = degrees => degrees * Math.PI / 180;

export function projectPoint(point, z, camera) {
  const angle = radians(camera.azimuth);
  const pitch = radians(camera.pitch);
  const dx = point.x - camera.target.x;
  const dy = point.y - camera.target.y;
  const across = dx * Math.cos(angle) - dy * Math.sin(angle);
  const depth = dx * Math.sin(angle) + dy * Math.cos(angle);
  return {
    x: camera.width / 2 + across * camera.scale + camera.pan.x,
    y: camera.height / 2 + (depth * Math.sin(pitch) - z * Math.cos(pitch)) * camera.scale + camera.pan.y,
    depth
  };
}

export function fitCamera(buildings, width, height, view = {}) {
  const vertices = buildings.flatMap(building => building.footprint);
  const minX = Math.min(-30, ...vertices.map(p => p.x));
  const maxX = Math.max(30, ...vertices.map(p => p.x));
  const minY = Math.min(-30, ...vertices.map(p => p.y));
  const maxY = Math.max(30, ...vertices.map(p => p.y));
  const radius = Math.max((maxX - minX) / 2, (maxY - minY) / 2, 35) * 1.18;
  const pitch = view.pitch ?? 58;
  const tallest = Math.max(22, ...buildings.map(b => b.height ?? 14));
  const scale = Math.min((width - 48) / (2.85 * radius), (height - 56) / (2.6 * radius * Math.sin(radians(pitch)) + tallest * Math.cos(radians(pitch))));
  return { width, height, target: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    azimuth: view.azimuth ?? -35, pitch, scale: scale * (view.zoom ?? 1), pan: view.pan ?? { x: 0, y: 0 }, radius };
}

// 평(坪) = 3.3058㎡. 다각형 넓이(신발끈 공식, ㎡).
export const PYEONG = 400 / 121;
export const polygonArea = vertices => Math.abs(vertices.reduce((s, a, i) => { const b = vertices[(i + 1) % vertices.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

// 방 네 모서리 중 건물 윤곽 밖으로 벗어난 개수. 벽에 붙인 방은 모서리가 윤곽선 위에 놓이므로 선에서 tolerance(m) 안이면 안으로 본다.
// ponytail: 모서리만 본다(오목한 건물에서 방 변이 패인 곳을 가로지르는 경우는 못 잡음). 필요하면 변 교차 검사 추가.
export function cornersOutside(corners, footprint, tolerance = .3) {
  const nearEdge = p => footprint.some((a, i) => { const b = footprint[(i + 1) % footprint.length], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= tolerance; });
  return corners.filter(p => !pointInPolygon(p, footprint) && !nearEdge(p)).length;
}

export function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i], b = vertices[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function polygon(ctx, vertices, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  vertices.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke();
}

export function drawNeighborhood(ctx, buildings, room, windowPosition, bearing, camera, homeId, editId = null) {
  const { width, height } = camera;
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#d7e8e9'); sky.addColorStop(1, '#f6f7ef');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height);
  const ground = [
    { x: camera.target.x - camera.radius, y: camera.target.y - camera.radius },
    { x: camera.target.x + camera.radius, y: camera.target.y - camera.radius },
    { x: camera.target.x + camera.radius, y: camera.target.y + camera.radius },
    { x: camera.target.x - camera.radius, y: camera.target.y + camera.radius }
  ];
  polygon(ctx, ground.map(p => projectPoint(p, 0, camera)), '#e4e9df', '#a9bfba');
  ctx.strokeStyle = '#d1ddd5'; ctx.lineWidth = 1;
  const step = camera.radius > 160 ? 50 : 20;
  for (let offset = -camera.radius; offset <= camera.radius; offset += step) {
    for (const [a, b] of [
      [{ x: camera.target.x + offset, y: camera.target.y - camera.radius }, { x: camera.target.x + offset, y: camera.target.y + camera.radius }],
      [{ x: camera.target.x - camera.radius, y: camera.target.y + offset }, { x: camera.target.x + camera.radius, y: camera.target.y + offset }]
    ]) {
      const p = projectPoint(a, 0, camera), q = projectPoint(b, 0, camera);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
  }
  const hitAreas = [];
  const sorted = [...buildings].sort((a, b) => {
    const meanDepth = item => item.footprint.reduce((sum, p) => sum + projectPoint(p, 0, camera).depth, 0) / item.footprint.length;
    return meanDepth(a) - meanDepth(b);
  });
  for (const building of sorted) {
    const selected = building.id === homeId, editing = building.id === editId; // 높이 고치는 건물은 파랑
    const displayHeight = building.height ?? 14; // Visualization only; unknown height remains unknown to sun calculation.
    const base = building.footprint.map(p => projectPoint(p, 0, camera));
    const roof = building.footprint.map(p => projectPoint(p, displayHeight, camera));
    const faces = [];
    for (let i = 0; i < base.length; i++) {
      const j = (i + 1) % base.length;
      faces.push({ vertices: [base[i], base[j], roof[j], roof[i]], depth: (base[i].depth + base[j].depth) / 2 });
    }
    faces.sort((a, b) => a.depth - b.depth);
    const edge = editing ? '#2f6fc0' : selected ? '#e36d36' : '#789394';
    for (const face of faces) {
      polygon(ctx, face.vertices, editing ? '#5f9be0' : selected ? '#d89763' : building.height === null ? '#b9b8ad' : '#779398', edge, selected || editing ? 2 : .75);
      hitAreas.push({ id: building.id, vertices: face.vertices });
    }
    polygon(ctx, roof, editing ? '#a9cdf5' : selected ? '#ffd18a' : building.height === null ? '#d4d1c2' : '#c2d7d1', edge, selected || editing ? 2.5 : 1);
    hitAreas.push({ id: building.id, vertices: roof });
  }
  const home = buildings.find(b => b.id === homeId);
  if (home) {
    const top = Math.max(home.height ?? 14, 8) + 7;
    const marker = projectPoint(room.center, top, camera);
    const direction = { x: Math.sin(radians(bearing)), y: Math.cos(radians(bearing)) };
    const tip = projectPoint({ x: room.center.x + direction.x * 14, y: room.center.y + direction.y * 14 }, top, camera);
    ctx.strokeStyle = '#e76131'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(marker.x, marker.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    ctx.fillStyle = '#e76131'; ctx.beginPath(); ctx.arc(marker.x, marker.y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#173d46'; ctx.font = 'bold 13px sans-serif'; ctx.fillText('내 집 · 창문 방향', marker.x + 12, marker.y - 9);
  }
  ctx.fillStyle = '#173d46'; ctx.font = 'bold 12px sans-serif';
  const north = projectPoint({ x: camera.target.x, y: camera.target.y + 20 }, 0, camera);
  const center = projectPoint(camera.target, 0, camera);
  ctx.fillText(`북쪽 ↗ (${Math.round(Math.atan2(north.x - center.x, center.y - north.y) * 180 / Math.PI)}°)`, 16, height - 18);
  return hitAreas;
}
