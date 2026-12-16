import { ventilationForecast } from './src/vent-forecast.mjs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { searchPlaces, nearbyBuildings, windClimate, bareTerrainTile } from './src/place-data.mjs';
import { publicAssetAllowed } from './src/public-path.mjs';

const root = process.cwd();
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (['/api/places', '/api/buildings', '/api/wind', '/api/ventilation'].includes(url.pathname)) {
    try {
      const value = url.pathname === '/api/places' ? await searchPlaces(url.searchParams.get('q'))
        : url.pathname === '/api/wind' ? await windClimate(url.searchParams.get('lat'), url.searchParams.get('lon'))
        : url.pathname === '/api/ventilation' ? await ventilationForecast(url.searchParams.get('lat'), url.searchParams.get('lon'))
        : await nearbyBuildings(url.searchParams.get('lat'), url.searchParams.get('lon'));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));
    } catch (error) {
      const status = /입력|좌표/.test(error.message) ? 400 : 502;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  // 지도 지형 면용 맨땅 고도 타일(건물 봉우리를 지운 Terrarium PNG)
  const dem = url.pathname.match(/^\/api\/terrain\/(\d+)\/(\d+)\/(\d+)\.png$/);
  if (dem) {
    // 타일을 먼저 만든 뒤 헤더를 보낸다(실패 때 헤더를 두 번 보내 서버가 죽지 않게).
    try { const png = await bareTerrainTile(dem[1], dem[2], dem[3]); res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }).end(png); }
    catch (error) { res.writeHead(/입력/.test(error.message) ? 400 : 502).end(); }
    return;
  }
  if (url.pathname === '/vworld3d') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(vworld3dPage(url.searchParams.get('lat'), url.searchParams.get('lon'), url.searchParams.get('ground'), process.env.VWORLD_API_KEY));
    return;
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
  const path = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  const publicPath = pathname === '/' ? '/index.html' : pathname;
  if (!publicAssetAllowed(publicPath) || !path.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try { const body = await readFile(path); res.writeHead(200, { 'Content-Type': types[extname(path)] }).end(body); }
  catch { res.writeHead(404).end('Not found'); }
});
// 브이월드 공식 WebGL 3D 지도(3.0)를 iframe 안에 띄우는 페이지. 브이월드 3D 건물은 이 지도 엔진 안에서만 공식으로 볼 수 있고
// 건물 모양 데이터는 받아 올 수 없어(외부 제공 API 없음) 표시 전용이다. API 키는 저장소에 넣지 않고 요청 때 서버가 채운다.
// 이 지도 스크립트는 브라우저에서 키를 쓰므로 키 발급 때 등록한 서비스 URL(도메인) 제한이 보호 수단이다.
function vworld3dPage(lat, lon, ground, key) {
  const la = Number(lat), lo = Number(lon), ok = Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180;
  const shell = body => `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="referrer" content="origin"><style>html,body,#map{margin:0;width:100%;height:100%;font:13px system-ui,sans-serif;color:#385058;background:#e4e9df}#msg{position:absolute;inset:auto 10px 10px;background:#fffd;border-radius:8px;padding:8px 10px}#msg:empty{display:none}</style>${body}</html>`;
  if (!key) return shell('<body><div id="msg">브이월드 3D 지도를 쓰려면 서버의 .env.local에 VWORLD_API_KEY가 필요합니다.</div></body>');
  if (!ok) return shell('<body><div id="msg">장소를 먼저 검색하세요.</div></body>');
  const src = `https://map.vworld.kr/js/webglMapInit.js.do?version=3.0&apiKey=${encodeURIComponent(key)}`.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  // 카메라: 지면(ground, 해발 m) 위 220m에서 남쪽으로 물러나 북쪽을 35° 내려다본다(대상 지점이 화면 가운데 오게).
  const g = Number.isFinite(Number(ground)) ? Number(ground) : 0;
  return shell(`<head><script src="${src}"></script></head><body><div id="map"></div><div id="msg"></div><script>
const lat = ${JSON.stringify(la)}, lon = ${JSON.stringify(lo)}, rise = 220, alt = ${JSON.stringify(g)} + rise, back = rise / Math.tan(35 * Math.PI / 180) / 111320;
try {
  if (typeof vw === 'undefined') throw new Error('지도 스크립트를 받지 못했습니다(키·등록 도메인 확인)');
  const map = new vw.Map();
  map.setOption({ mapId: 'map', initPosition: new vw.CameraPosition(new vw.CoordZ(lon, lat - back, alt), new vw.Direction(0, -35, 0)), logo: true, navigation: true });
  map.start();
  // 브이월드는 초기 위치를 자체 기준으로 옮겨 잡으므로, 시작 뒤 Cesium 카메라(ws3d.viewer, 공식 예제와 같은 접근)로 대상 지점을 정확히 겨눈다.
  const aim = () => { const C = window.Cesium, viewer = window.ws3d?.viewer; if (!C || !viewer) return false; viewer.camera.cancelFlight(); viewer.camera.lookAt(C.Cartesian3.fromDegrees(lon, lat, ${JSON.stringify(g)}), new C.HeadingPitchRange(0, C.Math.toRadians(-35), 420)); viewer.camera.lookAtTransform(C.Matrix4.IDENTITY); return true; };
  // 엔진이 시작하며 자체 위치로 카메라를 날리므로, 준비되면 그 비행을 멈추고 겨눈다(늦게 끝나는 비행 대비로 몇 번 더).
  let tries = 0; const timer = setInterval(() => { if (window.ws3d?.viewer || ++tries > 40) { clearInterval(timer); for (const ms of [500, 1500, 3000, 6000]) setTimeout(aim, ms); } }, 250);
} catch (error) { document.getElementById('msg').textContent = '브이월드 3D 지도를 띄우지 못했습니다: ' + error.message; }
</script></body>`);
}
const port = Number(process.env.PORT) || 5173;
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
