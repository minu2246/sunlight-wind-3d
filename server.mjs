import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { searchPlaces, nearbyBuildings, windClimate } from './src/place-data.mjs';
import { publicAssetAllowed } from './src/public-path.mjs';

const root = process.cwd();
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (['/api/places', '/api/buildings', '/api/wind'].includes(url.pathname)) {
    try {
      const value = url.pathname === '/api/places' ? await searchPlaces(url.searchParams.get('q'))
        : url.pathname === '/api/wind' ? await windClimate(url.searchParams.get('lat'), url.searchParams.get('lon'))
        : await nearbyBuildings(url.searchParams.get('lat'), url.searchParams.get('lon'));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));
    } catch (error) {
      const status = /입력|좌표/.test(error.message) ? 400 : 502;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message }));
    }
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
const port = Number(process.env.PORT) || 5173;
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
