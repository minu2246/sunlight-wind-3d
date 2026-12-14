import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { searchPlaces, nearbyBuildings } from './src/place-data.mjs';

const root = process.cwd();
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/places' || url.pathname === '/api/buildings') {
    try {
      const value = url.pathname === '/api/places'
        ? await searchPlaces(url.searchParams.get('q'))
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
  if (!(/^\/(index\.html|style\.css)$/.test(publicPath) || /^\/src\/[a-z-]+\.mjs$/.test(publicPath) || /^\/docs\/[a-z0-9.-]+\.md$/.test(publicPath))
      || !path.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try { const body = await readFile(path); res.writeHead(200, { 'Content-Type': types[extname(path)] }).end(body); }
  catch { res.writeHead(404).end('Not found'); }
});
server.listen(5173, '127.0.0.1', () => console.log('http://127.0.0.1:5173'));
