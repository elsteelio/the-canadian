const http = require('http');
const route = require('./route');
const notify = require('./notify');
const fs = require('fs');
const path = require('path');
const page = path.join(__dirname, 'index.html');
const port = process.env.PORT || 3000;
const FEED = 'https://tsimobile.viarail.ca/data/allData.json';
let cache = { t: 0, body: null };
// Record the train's real positions so the map can draw the exact line it has travelled.
const TRAILS = path.join(__dirname, 'trails.json');
let trails = {};
try { trails = JSON.parse(fs.readFileSync(TRAILS, 'utf8')); } catch (e) {}
async function getFeed() {
  if (!cache.body || Date.now() - cache.t > 10000) {
    const r = await fetch(FEED, { headers: { 'User-Agent': 'the-canadian-tracker' } });
    if (!r.ok) throw new Error('feed ' + r.status);
    cache = { t: Date.now(), body: notify.fixFeed(await r.text()) };
  }
  return cache.body;
}
function record(body) {
  let d; try { d = JSON.parse(body); } catch (e) { return; }
  for (const k of Object.keys(d)) {
    const t = d[k];
    if (!t || t.lat == null || t.lng == null || t.arrived || t.departed === false) continue;
    const a = trails[k] || (trails[k] = []), l = a[a.length - 1];
    if (!l || Math.abs(l[0] - t.lat) + Math.abs(l[1] - t.lng) > 0.0008) a.push([+(+t.lat).toFixed(5), +(+t.lng).toFixed(5)]);
  }
}
async function poll() { try { const b = await getFeed(); record(b); await notify.tick(b); } catch (e) { console.log('poll', e.message); } }
setInterval(poll, 15000); poll();
setInterval(() => { try { fs.writeFileSync(TRAILS, JSON.stringify(trails)); } catch (e) {} }, 60000);
http.createServer(async (req, res) => {
  if (await notify.handle(req, res)) return;
  if (req.url.split('?')[0] === '/api/status') { try { const b = await getFeed(); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=20', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(notify.status(JSON.parse(b), Date.now()))); } catch (e) { res.writeHead(502, { 'Content-Type': 'application/json' }); return res.end('{}'); } }
  if (req.url.split('?')[0] === '/sw.js') { return fs.readFile(path.join(__dirname, 'sw.js'), (e, d) => { res.writeHead(e ? 404 : 200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }); res.end(d); }); }
  if (req.url.startsWith('/api/data')) {
    try {
      const body = await getFeed();
      record(body);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
      return res.end(body);
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      return res.end('feed unreachable: ' + e.message);
    }
  }
  if (req.url.startsWith('/api/trail')) {
    const k = new URL(req.url, 'http://x').searchParams.get('k') || '';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    return res.end(JSON.stringify(trails[k] || []));
  }
  if (req.url.startsWith('/api/route')) {
    const id = new URL(req.url, 'http://x').searchParams.get('trip') || '';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
    return res.end(JSON.stringify(route.get(id)));
  }
  if (req.url.startsWith('/art/')) {
    const f = path.basename(decodeURIComponent(req.url.split('?')[0]));
    return fs.readFile(path.join(__dirname, 'art', f), (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': f.endsWith('.webp') ? 'image/webp' : f.endsWith('.png') ? 'image/png' : f.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
      res.end(data);
    });
  }
  if (req.url.split('?')[0] === '/manifest.webmanifest') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' });
    return res.end(JSON.stringify({ name: 'Are We There Yet?', short_name: 'There yet?', description: 'Live cross-Canada train tracker', start_url: '/', display: 'standalone', background_color: '#ECEFFF', theme_color: '#ECEFFF', icons: [{ src: '/art/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/art/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] }));
  }
  if (req.url === '/favicon.ico') { res.writeHead(302, { Location: '/art/favicon-32.png' }); return res.end(); }
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  fs.readFile(page, (err, data) => {
    if (err) { res.writeHead(500); return res.end('Page missing'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    const origin = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host || '');
    res.end(data.toString().replace(/__ORIGIN__/g, origin));
  });
}).listen(port, '0.0.0.0', () => console.log('Listening on ' + port));

route.start();
