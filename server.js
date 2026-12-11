const http = require('http');
const fs = require('fs');
const path = require('path');
const page = path.join(__dirname, 'index.html');
const port = process.env.PORT || 3000;
const FEED = 'https://tsimobile.viarail.ca/data/allData.json';
let cache = { t: 0, body: null };
http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/data')) {
    try {
      if (!cache.body || Date.now() - cache.t > 10000) {
        const r = await fetch(FEED, { headers: { 'User-Agent': 'the-canadian-tracker' } });
        if (!r.ok) throw new Error('feed ' + r.status);
        cache = { t: Date.now(), body: await r.text() };
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
      return res.end(cache.body);
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      return res.end('feed unreachable: ' + e.message);
    }
  }
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  fs.readFile(page, (err, data) => {
    if (err) { res.writeHead(500); return res.end('Page missing'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, '0.0.0.0', () => console.log('Listening on ' + port));
