// Fetches the real track geometry of a VIA route from OpenStreetMap (Overpass), chains it into one line,
// simplifies it and caches it on disk. Runs on the server so the phone never downloads the raw data.
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'routes.json');
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const QUERIES = {
  2: '[out:json][timeout:240];rel["route"~"^(train|railway)$"]["name"~"Canadian",i]["operator"~"VIA",i];out geom;'
};
let routes = {};
try { routes = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {}

const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
function chain(ways) {
  ways = ways.filter(w => w.length > 1);
  if (!ways.length) return [];
  const used = new Array(ways.length).fill(false);
  let s0 = 0, sr = false, sm = Infinity;
  ways.forEach((w, i) => { if (w[0][1] < sm) { sm = w[0][1]; s0 = i; sr = false; } if (w[w.length - 1][1] < sm) { sm = w[w.length - 1][1]; s0 = i; sr = true; } });
  let line = sr ? ways[s0].slice().reverse() : ways[s0].slice(); used[s0] = true;
  for (let n = 1; n < ways.length; n++) {
    const end = line[line.length - 1]; let best = -1, rev = false, bd = Infinity;
    ways.forEach((w, i) => {
      if (used[i]) return;
      const a = d2(end, w[0]), b = d2(end, w[w.length - 1]);
      if (a < bd) { bd = a; best = i; rev = false; }
      if (b < bd) { bd = b; best = i; rev = true; }
    });
    if (best < 0) break;
    used[best] = true;
    const w = rev ? ways[best].slice().reverse() : ways[best];
    line = line.concat(w);
  }
  return line;
}
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop(); let md = 0, mi = -1;
    const [ax, ay] = pts[s], [bx, by] = pts[e], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      let t = L ? ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(pts[i][0] - px, pts[i][1] - py);
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function fromOverpass(json, startsWest) {
  const ways = [];
  for (const el of json.elements || []) for (const m of el.members || [])
    if (m.type === 'way' && m.geometry && (!m.role || m.role === 'rail' || m.role === 'forward' || m.role === 'backward'))
      ways.push(m.geometry.map(g => [g.lat, g.lon]));
  let line = chain(ways);
  if (line.length < 2) return [];
  if (startsWest ? line[0][1] > line[line.length - 1][1] : line[0][1] < line[line.length - 1][1]) line.reverse();
  return simplify(line, 0.0002).map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]);
}
async function build(id) {
  const q = QUERIES[id]; if (!q) return;
  for (const url of MIRRORS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'the-canadian-tracker' }, body: 'data=' + encodeURIComponent(q) });
      if (!r.ok) continue;
      const line = fromOverpass(await r.json(), true);
      if (line.length > 50) { routes[id] = line; try { fs.writeFileSync(FILE, JSON.stringify(routes)); } catch (e) {} console.log('route ' + id + ': ' + line.length + ' points'); return; }
    } catch (e) {}
  }
}
function start() { const go = () => Object.keys(QUERIES).forEach(id => { if (!routes[id]) build(id); }); go(); setInterval(go, 10 * 60 * 1000); }
module.exports = { start, get: id => routes[id] || [], chain, simplify, fromOverpass };
