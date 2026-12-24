// Stop alerts: watches the VIA feed, decides when something is worth telling people, and sends Web Push.
// Payload-less push (no encryption needed): the service worker then fetches the waiting message.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const DIR = process.env.DATA_DIR || __dirname;
const SUBS = path.join(DIR, 'subs.json'), STATE = path.join(DIR, 'notify-state.json');
// Signing key: generated on first start and kept on the server (never committed to the repo).
let V; const VF = path.join(DIR, 'vapid.json');
try { V = JSON.parse(fs.readFileSync(VF, 'utf8')); } catch (e) {
  const j = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  V = { d: j.d, x: j.x, y: j.y }; try { fs.writeFileSync(VF, JSON.stringify(V)); } catch (e2) {}
}
const b64u = b => Buffer.from(b).toString('base64url');
const PUBKEY = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(V.x, 'base64url'), Buffer.from(V.y, 'base64url')]));
const PRIV = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: V.d, x: V.x, y: V.y }, format: 'jwk' });
const load = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
let subs = load(SUBS, {}), state = load(STATE, { done: {}, late: {} });
const idOf = ep => crypto.createHash('sha1').update(ep).digest('hex').slice(0, 16);
const saveSubs = () => { try { fs.writeFileSync(SUBS, JSON.stringify(subs)); } catch (e) {} };
const saveState = () => { try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch (e) {} };
const queue = {}; // id -> [{title, body}]

function jwt(aud) {
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const p = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:trainwatch@users.noreply.github.com' }));
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: PRIV, dsaEncoding: 'ieee-p1363' });
  return h + '.' + p + '.' + b64u(sig);
}
async function push(id, msg) {
  const s = subs[id]; if (!s) return;
  (queue[id] = queue[id] || []).push(msg); if (queue[id].length > 8) queue[id].shift();
  try {
    const aud = new URL(s.endpoint).origin;
    const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: 'vapid t=' + jwt(aud) + ', k=' + PUBKEY, TTL: '3600', Urgency: 'high', 'Content-Length': '0' } });
    if (r.status === 404 || r.status === 410) { delete subs[id]; saveSubs(); }
    else if (!r.ok) console.log('push', r.status);
  } catch (e) { console.log('push err', e.message); }
}
const broadcast = msg => Promise.all(Object.keys(subs).map(id => push(id, msg)));

// ---- trips (mirrors the page) ----
const onDate = (k, t, md) => { const ins = String(t && t.instance || ''), m = String(k).match(/\((\d\d-\d\d)\)/); if (ins) return ins.slice(5, 10) === md; if (m) return m[1] === md; return true; };
const TRIPS = [
  { id: 2, name: 'The Canadian', fromL: 'Vancouver', toL: 'Toronto', match: (k, t) => parseInt(k) === 2 && onDate(k, t, '12-11'), show: ['Vancouver', 'Kamloops', 'Jasper', 'Edmonton', 'Saskatoon', 'Winnipeg', 'Sioux Lookout', 'Hornepayne', 'Capreol', 'Toronto'] },
  { id: 3, name: 'Toronto to Québec', fromL: 'Toronto', toL: 'Québec City', match: (k, t) => { const n = parseInt(k); return (n === 62 || n === 26) && onDate(k, t, '12-18'); }, show: ['Toronto', 'Kingston', 'Montréal', 'Saint-Hyacinthe', 'Drummondville', 'Québec City'] },
  { id: 4, name: 'The Ocean', fromL: 'Sainte-Foy', toL: 'Halifax', match: (k, t) => parseInt(k) === 14 && (onDate(k, t, '12-24') || onDate(k, t, '12-23')), show: ['Sainte-Foy', 'Rivière-du-Loup', 'Mont-Joli', 'Campbellton', 'Bathurst', 'Moncton', 'Truro', 'Halifax'] },
];
// ---- distance along the route (same maths as the page) ----
const RT = { 2: { tot: 4466, R: [['Vancouver',49.273,-123.098],['Surrey',49.19,-122.85],['Mission',49.13,-122.30],['Hope',49.38,-121.44],['Lytton',50.23,-121.58],['Kamloops',50.70,-120.36],['Blue River',52.10,-119.29],['Jasper',52.88,-118.08],['Edmonton',53.57,-113.45],['Saskatoon',52.12,-106.65],['Melville',50.93,-102.80],['Winnipeg',49.89,-97.14],['Sioux Lookout',50.10,-91.92],['Armstrong',50.30,-89.03],['Hornepayne',49.21,-84.78],['Capreol',46.71,-80.93],['Toronto',43.645,-79.38]] }, 3: { tot: 792, R: [['Toronto',43.645,-79.381],['Oshawa',43.88,-78.86],['Belleville',44.17,-77.39],['Kingston',44.24,-76.51],['Brockville',44.59,-75.68],['Cornwall',45.02,-74.73],['Montréal',45.50,-73.57],['Saint-Hyacinthe',45.62,-72.96],['Drummondville',45.88,-72.48],['Charny',46.72,-71.27],['Québec City',46.82,-71.21]] }, 4: { tot: 1105, R: [['Sainte-Foy',46.78,-71.29],['Charny',46.72,-71.27],['Montmagny',46.98,-70.55],['Rivière-du-Loup',47.83,-69.54],['Mont-Joli',48.59,-68.19],['Matapédia',48.00,-66.97],['Campbellton',48.00,-66.67],['Bathurst',47.62,-65.65],['Miramichi',47.03,-65.50],['Moncton',46.09,-64.78],['Amherst',45.82,-64.20],['Truro',45.36,-63.28],['Halifax',44.64,-63.57]] } };
const hav = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
for (const id in RT) { const R = RT[id].R, cum = [0]; for (let i = 1; i < R.length; i++) cum.push(cum[i - 1] + hav(R[i - 1][1], R[i - 1][2], R[i][1], R[i][2])); RT[id].cum = cum; RT[id].poly = cum[cum.length - 1]; }
function routeFrac(id, lat, lng) { const r = RT[id]; if (!r || typeof lat !== 'number' || typeof lng !== 'number') return null; let best = 1e9, f = 0;
  for (let i = 1; i < r.R.length; i++) { const a = r.R[i - 1], b = r.R[i]; for (let s = 0; s <= 20; s++) { const u = s / 20, d = hav(lat, lng, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u); if (d < best) { best = d; f = (r.cum[i - 1] + (r.cum[i] - r.cum[i - 1]) * u) / r.poly; } } }
  return best > 60 ? null : f; }
const zoneOf = lng => lng > -67 ? 'America/Halifax' : lng < -120 ? 'America/Vancouver' : lng < -110 ? 'America/Edmonton' : lng < -101.5 ? 'America/Regina' : lng < -90 ? 'America/Winnipeg' : 'America/Toronto';
const PROV = { vancouver: 'BC', kamloops: 'BC', jasper: 'AB', edmonton: 'AB', saskatoon: 'SK', winnipeg: 'MB', siouxlookout: 'ON', hornepayne: 'ON', capreol: 'ON', toronto: 'ON', kingston: 'ON', montreal: 'QC', sainthyacinthe: 'QC', drummondville: 'QC', quebec: 'QC', saintefoy: 'QC', rivieredulouup: 'QC', montjoli: 'QC', campbellton: 'NB', bathurst: 'NB', moncton: 'NB', truro: 'NS', halifax: 'NS' };
const provOf = name => { const n = norm(name); const k = Object.keys(PROV).find(x => n === x || n.startsWith(x)); return k ? PROV[k] : ''; };
const norm = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const isMajor = (trip, name) => { const n = norm(name); return trip.show.some(s => { const m = norm(s); return n === m || n.startsWith(m) || m.startsWith(n); }); };
function tzOff(ms, tz) { try { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)), o = {}; p.forEach(x => o[x.type] = x.value); return Date.UTC(+o.year, o.month - 1, +o.day, +o.hour, +o.minute, +o.second) - ms; } catch (e) { return 0; } }
function wallMs(s, tz) { if (typeof s !== 'string') return null; const m = s.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/); if (!m) return null; const g = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)); let off = tzOff(g, tz); off = tzOff(g - off, tz); return g - off; }
const hm = s => { const m = typeof s === 'string' && s.match(/T(\d\d:\d\d)/); return m ? m[1] : ''; };
const dur = m => { m = Math.max(0, Math.round(m)); return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : m + ' min'; };
const lateTxt = d => d == null ? '' : Math.abs(d) <= 2 ? 'On time.' : d > 0 ? 'Running ' + dur(d) + ' late.' : 'Running ' + dur(-d) + ' early.';

// where a run boards for this trip: Toronto for 62, Montréal for 26 (which starts in Ottawa)
const BOARD = { 3: [/TORONTO|TRTO/, /MONTR|MTRL/] };
function boardIdx(trip, times) { const b = BOARD[trip.id]; if (!b || !times) return 0; for (const re of b) { const i = times.findIndex(e => re.test(String(e.station || e.code || '').toUpperCase())); if (i >= 0) return i; } return 0; }
function stopsOf(trip, t) {
  const all = (t.times || []).slice(boardIdx(trip, t.times)).map(e => {
    const tz = e.tz || 'America/Toronto', a = e.arrival || {};
    const saS = a.scheduled || e.scheduled, eaS = a.estimated || (typeof e.estimated === 'string' ? e.estimated : null);
    const sa = wallMs(saS, tz), ea = wallMs(eaS, tz), arr = ea != null ? ea : sa;
    const delay = (ea != null && sa != null) ? Math.round((ea - sa) / 60000) : (e.diffMin != null && !isNaN(+e.diffMin) ? +e.diffMin : null);
    return { name: e.station || e.code || '', arr, sa, ea, hm: hm(eaS || saS), delay, tz };
  });
  // a stop with no estimate inherits the latest known delay (a late train must not look as if it passed it)
  let ld = null;
  for (const x of all) {
    if (x.ea != null && x.delay != null) ld = x.delay;
    else if (ld != null && x.ea == null && x.sa != null) { x.arr = x.sa + ld * 60000; x.delay = ld; try { x.hm = new Intl.DateTimeFormat('en-GB', { timeZone: x.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(x.arr); } catch (e) {} }
  }
  return all.filter(s => s.name && s.arr != null);
}

// VIA's feed ends train 26 at Ste-Foy, but the trip goes on to Québec City (Gare du Palais), 25 minutes later by the timetable.
// Add that last stop, and do not call the train arrived before it is there.
const QC_EXTRA_MIN = 25;
function addMinIso(s, m) { if (typeof s !== 'string') return s; const o = (s.match(/([+-]\d\d:\d\d|Z)$/) || [''])[0]; const ms = Date.parse(s); if (isNaN(ms)) return s;
  const off = o === 'Z' || !o ? 0 : (o[0] === '-' ? -1 : 1) * (+o.slice(1, 3) * 60 + +o.slice(4, 6)); const d = new Date(ms + m * 60000 + off * 60000).toISOString().slice(0, 19); return d + (o || 'Z'); }
function fixFeed(text, now = Date.now()) {
  let f; try { f = JSON.parse(text); } catch (e) { return text; }
  const trip = TRIPS.find(x => x.id === 3); let changed = false;
  for (const k of Object.keys(f)) { const t = f[k]; if (!t || !Array.isArray(t.times) || !t.times.length || !trip.match(k, t)) continue;
    const last = t.times[t.times.length - 1], nmx = String(last.station || last.code || '').toUpperCase();
    if (!/FOY|SFOY/.test(nmx) || t.times.some(e => /^QU[ÉE]BEC|QBEC/i.test(String(e.station || e.code || '')))) continue;
    const a = last.arrival || {}, d = last.departure || {}, tz = last.tz || 'America/Toronto';
    const sch = addMinIso(d.scheduled || a.scheduled, a.scheduled && !d.scheduled ? QC_EXTRA_MIN + 2 : QC_EXTRA_MIN), est = (d.estimated || a.estimated) ? addMinIso(d.estimated || a.estimated, d.estimated ? QC_EXTRA_MIN : QC_EXTRA_MIN + 2) : null;
    t.times.push({ station: 'Québec City', code: 'QBEC', tz, arrival: { scheduled: sch, estimated: est }, departure: { scheduled: null, estimated: null }, diffMin: last.diffMin });
    const fin = wallMs(est || sch, tz); if (t.arrived && fin != null && now < fin - 60000) { t.arrived = false; t.departed = true; }
    changed = true; }
  return changed ? JSON.stringify(f) : text; }
// compact summary for the phone widget
function status(feed, now) {
  const out = [];
  for (const trip of TRIPS) {
    let best = null;
    for (const k of Object.keys(feed)) {
      const t = feed[k]; if (!t || !trip.match(k, t)) continue;
      const rank = (t.departed && !t.arrived) ? 3 : (!t.departed ? 2 : 1);
      const tm = t.times || [], e = tm[boardIdx(trip, tm)] || {}, d = e.departure || {}, s0 = wallMs(d.estimated || d.scheduled || e.scheduled, e.tz || 'America/Toronto');
      if (!best || rank > best.rank || (rank === best.rank && s0 != null && (best.s0 == null || s0 < best.s0))) best = { rank, t, k, s0 };
    }
    if (!best) { out.push({ id: trip.id, name: trip.name, state: 'none', from: trip.fromL, to: trip.toL }); continue; }
    const t = best.t, st = stopsOf(trip, t), maj = st.filter(s => isMajor(trip, s.name));
    const nm = x => { const n = norm(x), q = norm(trip.toL); return n === q || n.startsWith(q.slice(0, 6)); };
    const first = st[0], lastS = st.slice().reverse().find(x => nm(x.name)) || st[st.length - 1];
    const state = best.rank === 1 ? 'done' : best.rank === 2 ? 'waiting' : 'running';
    const nx = (maj.find(s => s.arr > now - 30000) || null);
    const nxAny = (st.find(s => s.arr > now - 30000) || null);
    const e0 = (t.times || [])[boardIdx(trip, t.times)] || {}, d0 = e0.departure || {}, dep = wallMs(d0.estimated || d0.scheduled || e0.scheduled, e0.tz || 'America/Toronto');
    const t0 = first && first.arr != null ? first.arr : null, t1 = lastS ? lastS.arr : null;
    const pct = state === 'done' ? 100 : (state === 'waiting' || t0 == null || t1 == null) ? 0 : Math.max(0, Math.min(100, Math.round((now - t0) / (t1 - t0) * 100)));
    const rf = state === 'running' ? routeFrac(trip.id, t.lat, t.lng) : null, tot = RT[trip.id].tot;
    const togo = state === 'done' ? 0 : state === 'waiting' ? tot : Math.max(0, Math.round(tot * (1 - (rf != null ? rf : pct / 100)))), dpct = state === 'done' ? 100 : state === 'waiting' ? 0 : Math.round((rf != null ? rf : pct / 100) * 100);
    const zone = state === 'running' && typeof t.lng === 'number' ? zoneOf(t.lng) : (nxAny ? nxAny.tz : (first ? first.tz : 'America/Toronto'));
    const pv = s => s ? provOf(s.name) : '';
    out.push({ id: trip.id, name: trip.name, state, from: trip.fromL, to: trip.toL, togo, dpct, zone, speed: typeof t.speed === 'number' ? Math.round(t.speed) : null, delay: nxAny ? nxAny.delay : (lastS ? lastS.delay : null), pct,
      next: nx ? { name: nx.name, arr: nx.arr, hm: nx.hm, tz: nx.tz, prov: pv(nx) } : null, nextAny: nxAny ? { name: nxAny.name, arr: nxAny.arr, hm: nxAny.hm, tz: nxAny.tz, prov: pv(nxAny) } : null, finalHm: lastS ? lastS.hm : '', finalTz: lastS ? lastS.tz : '', finalArr: lastS ? lastS.arr : null, dep, up: maj.filter(x => x.arr > now - 30000).slice(0, 6).map(x => ({ name: x.name, arr: x.arr, delay: x.delay })) });
  }
  const TEND = { 2: 1216, 3: 1218, 4: 9999 }, dn = new Date(now), dk = (dn.getMonth() + 1) * 100 + dn.getDate(), past = id => dk >= 1200 && dk > TEND[id];
  const active = out.find(o => o.state === 'running') || out.find(o => o.state === 'waiting') || out.find(o => o.state === 'none' && !past(o.id)) || out[out.length - 1];
  return { now, active: active ? active.id : null, trips: out };
}
let booted = false;
function evaluate(feed, now) {
  const out = [];
  const fire = (key, msg, already) => { if (state.done[key]) return; state.done[key] = 1; if (!already) out.push(msg); };
  for (const trip of TRIPS) {
    for (const k of Object.keys(feed)) {
      const t = feed[k]; if (!t || !trip.match(k, t) || t.departed === false) continue;
      const st = stopsOf(trip, t).filter(s => isMajor(trip, s.name));
      const last = st[st.length - 1];
      st.forEach(s => {
        const mins = (s.arr - now) / 60000, key = trip.id + '|' + norm(s.name) + '|';
        const isLast = s === last && trip.id !== 3 || (trip.id === 3 && norm(s.name).startsWith('quebec'));
        if (mins > 0 && mins <= 30) fire(key + 'near', { title: 'Approaching ' + s.name, body: trip.name + ': about ' + Math.max(1, Math.round(mins)) + ' min away, around ' + s.hm + ' local. ' + lateTxt(s.delay) }, !booted);
        if (mins <= 0 && mins > -60) fire(key + 'arr', { title: isLast ? 'Arrived in ' + s.name + '!' : 'Arrived at ' + s.name, body: trip.name + (isLast ? ': the trip is complete.' : ' reached ' + s.name + ' around ' + s.hm + ' local. ' + lateTxt(s.delay)) }, !booted);
        if (mins <= -60) state.done[key + 'near'] = state.done[key + 'arr'] = 1;
      });
      // running very late: tell people at each new full hour of delay
      const nx = stopsOf(trip, t).find(s => s.arr > now - 5 * 60000);
      if (nx && nx.delay >= 60 && !t.arrived) {
        const b = Math.floor(nx.delay / 60), lk = trip.id + '|late';
        if (!(state.late[lk] >= b)) { state.late[lk] = b; if (booted) out.push({ title: trip.name + ' is running late', body: 'About ' + dur(nx.delay) + ' behind schedule at ' + nx.name + '.' }); }
      }
    }
  }
  booted = true; saveState();
  return out;
}
async function tick(feedText) {
  let feed; try { feed = JSON.parse(feedText); } catch (e) { return; }
  for (const m of evaluate(feed, Date.now())) await broadcast(m);
}

function readBody(req) { return new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 8000) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch (e) { r({}); } }); }); }
// returns true if the request was handled
async function handle(req, res) {
  const u = req.url.split('?')[0], json = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }); res.end(JSON.stringify(o)); return true; };
  if (!u.startsWith('/api/push/')) return false;
  if (u === '/api/push/key') return json(200, { key: PUBKEY });
  if (u === '/api/push/latest') {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '', q = queue[id] || [];
    return json(200, q.shift() || { title: 'Are We There Yet?', body: 'Train update. Open the app to see where they are.' });
  }
  if (req.method !== 'POST') return json(405, {});
  const b = await readBody(req), ep = b.endpoint;
  if (typeof ep !== 'string' || !/^https:\/\//.test(ep) || ep.length > 1000) return json(400, { error: 'bad endpoint' });
  const id = idOf(ep);
  if (u === '/api/push/subscribe') { const fresh = !subs[id]; subs[id] = { endpoint: ep, t: Date.now() }; saveSubs(); return json(200, { id, fresh }); }
  if (u === '/api/push/unsubscribe') { delete subs[id]; delete queue[id]; saveSubs(); return json(200, { ok: true }); }
  if (u === '/api/push/test') { if (!subs[id]) return json(404, {}); await push(id, { title: 'Alerts are on', body: "You'll get a heads-up about 30 minutes before each major stop." }); return json(200, { ok: true }); }
  return json(404, {});
}
module.exports = { handle, tick, status, PUBKEY, count: () => Object.keys(subs).length, _evaluate: evaluate, _state: () => state, fixFeed };
