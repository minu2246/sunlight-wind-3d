import { add, scale, direction, rotate, windowPosition, windowBearing, rectangle, directSunAt, firstBuildingHit, rad } from './geometry.mjs';
import { solarPosition, dailyIntervals } from './solar.mjs';

const $ = id => document.getElementById(id);
const room = { center: { x: 0, y: 0 }, width: 6, depth: 5, rotation: 0 };
const site = { latitude: 37.5665, longitude: 126.978 };
const defaults = { wall: 'south', rotation: 0, floor: 3, height: 16, minute: 720, camera: 0, date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) };
let settings;
try { settings = { ...defaults, ...JSON.parse(localStorage.getItem('sunlight-demo') || '{}') }; } catch { settings = { ...defaults }; }
const fieldIds = ['wall', 'rotation', 'floor', 'height', 'minute', 'camera', 'date'];
for (const id of fieldIds) {
  $(id).value = settings[id];
  $(id).addEventListener('input', () => { settings[id] = $(id).value; render(); });
}
$('reset').addEventListener('click', () => {
  settings = { ...defaults };
  for (const id of fieldIds) $(id).value = settings[id];
  render();
});

function buildings() {
  return [
    { id: 'front', name: '남쪽 앞 건물', height: Number(settings.height), footprint: rectangle(0, -18, 11, 8), color: '#517a82' },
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
function drawMap(list, bearing, position, sun) {
  const { ctx, width, height } = canvas('map');
  const unit = Math.min(width / 75, height / 75), xy = p => ({ x: width / 2 + p.x * unit, y: height / 2 - p.y * unit });
  ctx.fillStyle = '#eef0ea'; ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#d9e2db'; ctx.lineWidth = 1;
  for (let m = -35; m <= 35; m += 10) {
    let a = xy({ x: m, y: -40 }), b = xy({ x: m, y: 40 }); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    a = xy({ x: -40, y: m }); b = xy({ x: 40, y: m }); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  function polygon(points, fill, stroke = '#fff') {
    ctx.beginPath(); points.forEach((p, i) => { const q = xy(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
  }
  for (const b of list) { polygon(b.footprint, b.color); const center = xy({ x: b.footprint.reduce((v,p)=>v+p.x,0)/4, y: b.footprint.reduce((v,p)=>v+p.y,0)/4 }); ctx.fillStyle='#fff'; ctx.font='bold 11px sans-serif'; ctx.textAlign='center'; ctx.fillText(`${b.height}m`, center.x, center.y); }
  polygon(rectangle(0,0,15,13), '#dae0d8', '#758e91');
  polygon(rectangle(0,0,room.width,room.depth).map(p=>rotate(p,room.rotation)), '#173d46', '#fff');
  const p = xy(position), end = xy(add(position, scale(direction(bearing), 8)));
  ctx.strokeStyle='#ef873c';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(end.x,end.y);ctx.stroke();
  ctx.fillStyle='#ef873c';ctx.beginPath();ctx.arc(p.x,p.y,5,0,Math.PI*2);ctx.fill();
  ctx.save();ctx.translate(end.x,end.y);ctx.rotate(rad(bearing));ctx.beginPath();ctx.moveTo(0,-7);ctx.lineTo(6,6);ctx.lineTo(-6,6);ctx.closePath();ctx.fill();ctx.restore();
  if (sun.altitude > 0) { const s = xy(scale(direction(sun.azimuth), 31)); ctx.fillStyle='#e8aa43';ctx.beginPath();ctx.arc(s.x,s.y,8,0,Math.PI*2);ctx.fill(); }
}

function drawView(list, bearing, position, floor, camera) {
  const { ctx, width, height } = canvas('view');
  const horizon = height * .55, focal = width * .9, eye = (floor - 1) * 2.8 + 1.5;
  const sky = ctx.createLinearGradient(0,0,0,horizon);sky.addColorStop(0,'#aed2df');sky.addColorStop(1,'#eef3ec');ctx.fillStyle=sky;ctx.fillRect(0,0,width,horizon);
  ctx.fillStyle='#9db0a4';ctx.fillRect(0,horizon,width,height-horizon);
  const dir=direction(bearing + camera), right={x:dir.y,y:-dir.x};
  const project=(p,z)=>{const d={x:p.x-position.x,y:p.y-position.y},forward=d.x*dir.x+d.y*dir.y,lateral=d.x*right.x+d.y*right.y;if(forward<.5)return null;return {x:width/2+lateral/forward*focal,y:horizon-(z-eye)/forward*focal,d:forward};};
  const sorted=[...list].sort((a,b)=>{const center=v=>v.footprint.reduce((s,p)=>s+Math.hypot(p.x-position.x,p.y-position.y),0)/v.footprint.length;return center(b)-center(a)});
  for(const b of sorted){
    const pts=b.footprint.map(p=>({bottom:project(p,0),top:project(p,b.height)}));
    for(let i=0;i<pts.length;i++){
      const a=pts[i],next=pts[(i+1)%pts.length];if(!a.top||!next.top)continue;
      ctx.beginPath();ctx.moveTo(a.bottom.x,a.bottom.y);ctx.lineTo(next.bottom.x,next.bottom.y);ctx.lineTo(next.top.x,next.top.y);ctx.lineTo(a.top.x,a.top.y);ctx.closePath();ctx.fillStyle=b.color;ctx.fill();ctx.strokeStyle='#e2edec';ctx.lineWidth=1;ctx.stroke();
    }
    const top=pts.map(p=>p.top);if(top.every(Boolean)){ctx.beginPath();top.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.fillStyle='#d3ddcf';ctx.fill();ctx.stroke();}
  }
  // This decorative frame does not enter the ray calculation.
  ctx.fillStyle='#173d46';const frame=Math.max(12,width*.055);ctx.fillRect(0,0,width,frame);ctx.fillRect(0,height-frame,width,frame);ctx.fillRect(0,0,frame,height);ctx.fillRect(width-frame,0,frame,height);
  ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.fillText('실내 창문 시점 · 좌우/높이 개략 비교',frame+12,frame+22);
}

function formatMinute(minute){return `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;}
function labelBearing(degrees){const labels=['북','북동','동','남동','남','남서','서','북서'];return `${labels[Math.round(degrees/45)%8]}쪽 · ${Math.round(degrees)}°`;}
function render(){
  room.rotation=Number(settings.rotation);
  const floor=Number(settings.floor), wall=settings.wall, bearing=windowBearing(room,wall), position=windowPosition(room,wall), list=buildings();
  const minute=Number(settings.minute), instant=new Date(`${settings.date}T00:00:00+09:00`);instant.setTime(instant.getTime()+minute*60000);
  const sun=solarPosition(instant,site.latitude,site.longitude);
  const judgement=directSunAt({room,wall,sun,buildings:list,floor});
  const intervals=dailyIntervals({date:settings.date,...site,evaluate:s=>directSunAt({room,wall,sun:s,buildings:list,floor})}).intervals;
  $('rotationText').textContent=`${settings.rotation}°`;$('floorText').textContent=`${floor}층`;$('heightText').textContent=`${settings.height}m`;$('timeText').textContent=formatMinute(minute);$('cameraText').textContent=`${settings.camera}°`;
  $('bearing').textContent=labelBearing(bearing);$('viewBearing').textContent=labelBearing(bearing);
  $('confirmation').textContent=`이 창문은 ${labelBearing(bearing)}을 향합니다. 지도에서 주황색 화살표 쪽을 확인하세요.`;
  $('status').textContent=judgement.possible?'직사광 가능':'직사광 차단';$('status').className=`status ${judgement.possible?'yes':''}`;
  $('resultText').textContent=`${formatMinute(minute)} · ${judgement.reason}`;
  $('solarText').textContent=`태양 고도 ${sun.altitude.toFixed(1)}° / 방위 ${sun.azimuth.toFixed(1)}°`;
  $('intervalText').textContent=intervals.length?intervals.map(i=>`${formatMinute(i.start)}–${formatMinute(i.end)}`).join(' · '):'이 배치에서 예상 구간 없음';
  drawMap(list,bearing,position,sun);drawView(list,bearing,position,floor,Number(settings.camera));
  try{localStorage.setItem('sunlight-demo',JSON.stringify(settings));}catch{}
}
window.addEventListener('resize',render);render();
