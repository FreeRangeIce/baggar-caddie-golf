/* Baggar Caddie's Golf - app.js (vanilla, no deps) */
(function () {
  'use strict';
  var CM = window.CaddieMath, YD = CM.YD;
  var APP_VERSION = 'v1.2', CACHE_NAME = 'bcg-v4';
  /* a refresh load arrives as ?_r=<ts>; keep the address bar clean */
  var CAME_FROM_REFRESH = false;
  try { var u0 = new URL(location.href); if (u0.searchParams.has('_r')) { u0.searchParams.delete('_r'); history.replaceState(null, '', u0.pathname + u0.search + u0.hash); CAME_FROM_REFRESH = true; } } catch (e) {}
  var COURSE_URL = 'data/diamond-mountain.json', ELEV_URL = 'data/elevation-seed.json';
  var TILE_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
  var NAIP_URL = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';
  var TILE_Z = 16; /* highest zoom USGSImageryOnly serves here (z17+ return 404); over-zoomed on canvas */
  var EPQS = 'https://epqs.nationalmap.gov/v1/json';
  var FLAGGED = [6, 11, 12, 15, 16, 17];
  var TEE_COLORS = { blue: '#2563eb', white: '#ffffff', red: '#dc2626' };
  var DEFAULT_CLUBS = [['Dr', 230], ['3W', 210], ['5W', 195], ['4H', 185], ['5i', 175], ['6i', 165], ['7i', 155], ['8i', 145], ['9i', 135], ['PW', 120], ['GW', 105], ['SW', 90], ['LW', 70]];

  /* ---------- storage ---------- */
  function load(k, d) { try { var v = localStorage.getItem('bcg.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('bcg.' + k, JSON.stringify(v)); } catch (e) { toast('Could not save on this device'); } }

  /* ---------- validation (storage + backup restore) ---------- */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isObj(o) { return o && typeof o === 'object' && !Array.isArray(o); }
  function validLL(p, bb) {
    if (!Array.isArray(p) || p.length !== 2 || !isNum(p[0]) || !isNum(p[1])) return false;
    var m = 0.01, b = bb || { minlat: 40.0, maxlat: 41.0, minlon: -121.0, maxlon: -120.0 }; if (bb) m = 0.01;
    return p[0] >= b.minlat - m && p[0] <= b.maxlat + m && p[1] >= b.minlon - m && p[1] <= b.maxlon + m;
  }
  function validRound(r) {
    return isObj(r) && typeof r.course === 'string' && Array.isArray(r.strokes) && r.strokes.length === 18 && Array.isArray(r.par) && r.par.length === 18 &&
      r.strokes.every(function (v) { return v === null || (Number.isInteger(v) && v >= 1 && v <= 20); }) &&
      r.par.every(function (v) { return Number.isInteger(v) && v >= 3 && v <= 6; });
  }
  function validClubs(c) {
    return Array.isArray(c) && c.length <= 30 && c.every(function (x) { return isObj(x) && typeof x.name === 'string' && x.name.length > 0 && x.name.length <= 12 && isNum(x.yd) && x.yd > 0 && x.yd < 500; });
  }
  function validSettings(s) {
    return isObj(s) && ['blue', 'white', 'red'].indexOf(String(s.tee).toLowerCase()) >= 0 && typeof s.rules === 'boolean' && typeof s.auto === 'boolean';
  }
  function validOverrides(o, bb) {
    if (!isObj(o)) return false;
    return Object.keys(o).every(function (k) {
      if (k === '_updated') return typeof o[k] === 'string';
      var n = +k; if (!(Number.isInteger(n) && n >= 1 && n <= 18 && String(n) === k) || !isObj(o[k])) return false;
      return Object.keys(o[k]).every(function (f) { return /^(green|tee_(blue|white|red))$/.test(f) && validLL(o[k][f], bb); });
    });
  }
  function validRounds(a) { return Array.isArray(a) && a.length <= 200 && a.every(validRound); }
  function validBackup(j, bb) {
    if (!isObj(j) || j.app !== 'baggar-caddie-golf') return 'this is not a Caddie backup file';
    if (!validClubs(j.clubs)) return 'club list is invalid';
    if (!validSettings(j.settings)) return 'settings are invalid';
    if (!validOverrides(j.pinOverrides, bb)) return 'pin-drop edits are invalid';
    if (j.round !== null && !validRound(j.round)) return 'current round is invalid (needs 18 strokes and 18 pars)';
    if (!validRounds(j.rounds)) return 'a saved round is invalid';
    return null;
  }
  function loadV(k, d, fn) { var v = load(k, d); if (fn(v)) return v; try { localStorage.removeItem('bcg.' + k); } catch (e) {} return d; }
  var LOOSE_BB = null;

  var S = {
    raw: null, course: null, seed: [], elevCache: loadV('elevCache', {}, function (o) { return isObj(o) && Object.keys(o).every(function (k) { return isNum(o[k]); }); }),
    settings: (function () { var s = loadV('settings', null, function (x) { return x === null || validSettings(x); }); return s ? Object.assign({}, s, { tee: String(s.tee).toLowerCase() }) : { tee: 'white', rules: false, auto: true }; })(),
    clubs: loadV('clubs', null, function (c) { return c === null || validClubs(c); }), pinOverrides: loadV('pinOverrides', {}, function (o) { return validOverrides(o, null); }),
    round: loadV('round', null, function (r) { return r === null || validRound(r); }), rounds: loadV('rounds', [], validRounds),
    hole: loadV('hole', 1, function (n) { return Number.isInteger(n) && n >= 1 && n <= 18; }), view: 'hole', mode: 'normal',
    gps: { state: 'acquiring', lat: null, lon: null, acc: null, ts: 0, xy: null },
    manualXY: null, forceTee: false, layup: null, tracker: null, ambiguous: null, offCourse: false,
    tiles: {}, naip: {}, online: navigator.onLine
  };
  if (!S.clubs) S.clubs = DEFAULT_CLUBS.map(function (c) { return { name: c[0], yd: c[1], def: true }; });

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('map'), ctx = canvas.getContext('2d');
  var view = null; /* current transform */

  /* ---------- helpers ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, ms || 2200); }
  function parArr() { return S.course.sc.par || []; }
  function sum(a) { return a.reduce(function (s, v) { return s + (v || 0); }, 0); }
  function H() { return S.course.holes[S.hole]; }
  function isTraced(n) { var h = S.course.holes[n]; return h && h.traced; }
  function clubsFor() { return S.settings.rules ? null : S.clubs; }

  /* ---------- origin ---------- */
  function gpsUsable() { return (S.gps.state === 'live' || S.gps.state === 'poor' || S.gps.state === 'stale') && S.gps.xy; }
  function origin() {
    var h = H();
    if (S.manualXY) return { p: S.manualXY, kind: 'manual', label: 'Tapped spot' };
    if (!S.forceTee && gpsUsable() && h.green && CM.yd(CM.dist(S.gps.xy, h.green.c)) < 650) return { p: S.gps.xy, kind: 'gps', label: 'GPS' };
    var t = CM.teeFor(h, S.settings.tee);
    if (t.poly) return { p: t.poly.c, kind: 'tee', label: cap(t.label) + ' tee', tee: t.label };
    return { p: h.line[0], kind: 'tee', label: 'Start of hole' };
  }

  /* ---------- elevation ---------- */
  var elevPending = {};
  function nearestElev(lat, lon) {
    var best = null, bd = 4; /* meters */
    var check = function (la, lo, ft) {
      var d = Math.hypot((la - lat) * 111132, (lo - lon) * 85000);
      if (d < bd) { bd = d; best = ft; }
    };
    S.seed.forEach(function (e) { check(e[0], e[1], e[2]); });
    Object.keys(S.elevCache).forEach(function (k) { var p = k.split(','); check(+p[0], +p[1], S.elevCache[k]); });
    return best;
  }
  function elevAt(xy) {
    var ll = S.course.P.ll(xy[0], xy[1]), v = nearestElev(ll[0], ll[1]);
    if (v != null) return v;
    if (!navigator.onLine) return null;
    var key = ll[0].toFixed(5) + ',' + ll[1].toFixed(5);
    if (elevPending[key]) return null;
    elevPending[key] = true;
    fetch(EPQS + '?x=' + ll[1].toFixed(6) + '&y=' + ll[0].toFixed(6) + '&wkid=4326&units=Feet&includeDate=false')
      .then(function (r) { return r.json(); })
      .then(function (j) { var v = parseFloat(j.value); if (isFinite(v) && v > -1000) { S.elevCache[key] = v; save('elevCache', S.elevCache); render(); } })
      .catch(function () { setTimeout(function () { delete elevPending[key]; }, 30000); });
    return null;
  }

  /* while online, quietly cache elevation for every green + tee so Plays-Like works offline later */
  function prefetchElev() {
    if (!navigator.onLine || !S.course) return;
    var pts = [];
    Object.keys(S.course.holes).forEach(function (k) { var h = S.course.holes[k]; if (h.green) pts.push(h.green.c); Object.keys(h.tees).forEach(function (t) { pts.push(h.tees[t].c); }); });
    pts.forEach(function (p, i) { setTimeout(function () { elevAt(p); }, 400 + i * 250); });
  }

  /* ---------- compute ---------- */
  function compute() {
    var h = H(), o = origin(), clubs = clubsFor();
    var fmb = CM.greenFmb(o.p, h.green);
    var res = { h: h, o: o, fmb: { front: Math.round(fmb.front), middle: Math.round(fmb.middle), back: Math.round(fmb.back) } };
    res.club = CM.matchClub(fmb.middle, clubs);
    res.hazards = CM.holeHazards(h, o.p);
    res.dog = CM.dogleg(h, o.p);
    if (!S.settings.rules) {
      var e0 = elevAt(o.p), e1 = elevAt(h.green.c);
      res.plays = CM.playsLike(e0, e1, fmb.middle);
    }
    if (S.layup) res.layup = CM.layupSplit(S.course, h, o.p, S.layup, clubs);
    return res;
  }

  /* ---------- render: top bar ---------- */
  function renderTop() {
    var h = H();
    var locked = !!(S.tracker && S.tracker.locked);
    var lockSvg = locked ? '<svg class="lk" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1zm2 0h6V8a3 3 0 0 0-6 0v2z" fill="currentColor"/></svg>' : '';
    $('holePill').innerHTML = '<span class="hn">' + lockSvg + 'Hole ' + h.n + '</span><span class="sub">Par ' + h.par + (h.hcpM ? ' · Hdcp ' + h.hcpM : '') + '</span>';
    $('holePill').setAttribute('aria-label', 'Hole ' + h.n + ', par ' + h.par + ', handicap ' + h.hcpM + (locked ? '. Hole locked' : '') + '. Change hole');
    var tee = S.settings.tee;
    $('teePill').innerHTML = '<span class="dot" style="background:' + TEE_COLORS[tee] + '"></span><span class="tl">' + cap(tee) + '</span>';
    $('teePill').setAttribute('aria-label', cap(tee) + ' tees. Change tee');
    var g = $('gpsPill'), st = S.gps.state, age = S.gps.ts ? Math.round((Date.now() - S.gps.ts) / 1000) : 0, accYd = S.gps.acc != null ? Math.round(S.gps.acc * YD) : null;
    var txt, cls;
    if (S.manualXY) { txt = 'Spot · Manual'; cls = 'neutral'; }
    else if (S.forceTee) { txt = 'Tee mode'; cls = 'tee'; }
    else if (gpsUsable() && origin().kind === 'tee') { txt = 'Off course'; cls = 'neutral'; g.dataset.aria = 'Off course, measuring from the tee'; }
    else if (st === 'live') { txt = 'GPS ±' + accYd + ' yd'; cls = 'live'; }
    else if (st === 'poor') { txt = 'WEAK ±' + accYd + ' yd'; cls = 'warn'; }
    else if (st === 'stale') { txt = age > 99 ? 'GPS stale' : 'GPS stale ' + age + 's'; cls = 'warn'; }
    else if (st === 'acquiring') { txt = 'Locating…'; cls = 'neutral'; }
    else if (st === 'denied') { txt = 'No GPS'; cls = 'bad'; }
    else { txt = 'GPS off'; cls = 'bad'; }
    g.textContent = txt; g.className = 'pill pill-gps ' + cls;
    g.setAttribute('aria-label', (g.dataset.aria || txt) + '. GPS options'); delete g.dataset.aria;
    $('rulesPill').hidden = !S.settings.rules;
  }

  /* ---------- render: HUD ---------- */
  function hazardChip(z) {
    var side = z.side === 'center' ? 'ahead' : (z.side === 'left' ? 'L' : 'R');
    var nm = z.type === 'water' ? 'Water' : 'Bunker';
    var range = z.reach_yd === z.carry_yd ? z.carry_yd : z.reach_yd + '–' + z.carry_yd;
    if (z.reach_yd === 0) range = 'carry ' + z.carry_yd;
    return '<span class="chip chip-' + z.type + '">' + nm + ' ' + side + ' · ' + range + ' yd' + (z.greenside ? ' <small>greenside</small>' : '') + '</span>';
  }
  function renderHud(r) {
    var h = r.h, approx = h.traced;
    var ap = approx ? '<span class="approx" title="Traced green outline">APPROX</span>' : '';
    var club = r.club && !S.settings.rules ? '<span class="clubmatch">' + esc(r.club.name) + '</span>' : '';
    $('yardage').innerHTML =
      '<div class="yd-side"><span class="yd-label">Front</span><span class="yd-num num">' + r.fmb.front + '</span></div>' +
      '<div class="yd-mid"><div class="labelrow"><span class="yd-label">Middle</span>' + ap + '</div>' +
      '<div class="yd-mid-row"><span class="yd-num num" id="heroNum">' + r.fmb.middle + '</span><span class="yd-unit">yd</span></div>' + club + '</div>' +
      '<div class="yd-side"><span class="yd-label">Back</span><span class="yd-num num">' + r.fmb.back + '</span></div>';
    var chips = [];
    if (r.plays && r.plays.ok) chips.push('<span class="chip chip-plays">' + (r.plays.diff_ft >= 0 ? '+' : '') + r.plays.diff_ft + ' ft · Plays ' + r.plays.plays_yd + '</span>');
    if (r.dog) chips.push('<span class="chip chip-dog">Corner ' + r.dog.to_corner_yd + ' · ' + r.dog.via_corner_yd + ' via corner</span>');
    r.hazards.forEach(function (z) { chips.push(hazardChip(z)); });
    var hasB = h.bunkers.length > 0, hasW = h.water.length > 0;
    if (!hasB && !hasW) chips.push('<span class="chip chip-note">Hazards not mapped</span>');
    else if (!hasB) chips.push('<span class="chip chip-note">Bunkers not mapped</span>');
    else if (h.traced) chips.push('<span class="chip chip-note">Bunkers partly mapped</span>');
    $('chips').innerHTML = chips.join('');
    var lb = $('layupbox');
    if (r.layup) {
      var L = r.layup, c1 = L.club1 ? ' (' + esc(L.club1.name) + ')' : '', c2 = L.club2 ? ' (' + esc(L.club2.name) + ')' : '';
      var hz = L.hazards.length ? '<div class="lu-hz">Near landing: ' + L.hazards.map(function (z) { return cap(z.type) + ' ' + z.distance_yd + ' yd ' + z.where; }).join(', ') + '</div>' : '';
      lb.innerHTML = '<div class="lu-main num">Layup ' + L.leg1_yd + ' yd' + c1 + ' → Leaves ' + L.remaining.middle + ' yd' + c2 + '</div>' +
        '<div class="lu-sub num">Front ' + L.remaining.front + ' · Back ' + L.remaining.back + ' · ' + cap(L.lie) + '</div>' + hz;
      lb.hidden = false;
    } else lb.hidden = true;
    renderScore();
  }

  /* ---------- scoring ---------- */
  function ensureRound() {
    if (!S.round) { S.round = { id: Date.now(), started: new Date().toISOString(), course: S.raw.slug, tee: S.settings.tee, par: parArr().slice(), strokes: parArr().map(function () { return null; }) }; save('round', S.round); }
    return S.round;
  }
  function roundStats(rd) {
    if (!rd || !Array.isArray(rd.strokes) || !Array.isArray(rd.par)) return { played: 0, strokes: 0, vs: 0 };
    var played = 0, strokes = 0, par = 0;
    rd.strokes.forEach(function (s, i) { if (s) { played++; strokes += s; par += rd.par[i]; } });
    return { played: played, strokes: strokes, vs: strokes - par };
  }
  function vsTxt(v) { return v === 0 ? 'E' : (v > 0 ? '+' + v : String(v)); }
  function renderScore() {
    var rd = S.round, i = S.hole - 1, s = rd ? rd.strokes[i] : null, st = roundStats(rd);
    $('scorerow').innerHTML =
      '<div class="score-ctl"><span class="lbl">Score</span>' +
      '<button class="step" data-score="-1" aria-label="One less stroke on hole ' + S.hole + '">−</button>' +
      '<button class="score-val num' + (s ? '' : ' empty') + '" data-score="set" aria-label="' + (s ? s + ' strokes. Tap to clear' : 'No score yet. Tap to enter par') + '">' + (s || '—') + '</button>' +
      '<button class="step" data-score="1" aria-label="One more stroke on hole ' + S.hole + '">+</button></div>' +
      '<div class="score-total num">' + (st.played ? '<span class="big">' + vsTxt(st.vs) + '</span> · ' + st.strokes + '<br>thru ' + st.played : 'No strokes yet') + '</div>';
  }
  function bumpScore(kind) {
    var rd = ensureRound(), i = S.hole - 1, p = rd.par[i], s = rd.strokes[i];
    if (kind === 'set') rd.strokes[i] = s ? null : p;
    else rd.strokes[i] = s ? Math.max(1, Math.min(15, s + (+kind))) : p;
    save('round', rd); renderScore();
  }

  /* ---------- map transform ---------- */
  function sizeCanvas() {
    var r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 3);
    var w = Math.max(1, Math.round(r.width * dpr)), hh = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
    return { w: r.width, h: r.height, dpr: dpr };
  }
  function makeView(pts, theta, cw, ch, pad) {
    var cos = Math.cos(theta), sin = Math.sin(theta), xs = [], ys = [];
    pts.forEach(function (p) { xs.push(cos * p[0] - sin * p[1]); ys.push(sin * p[0] + cos * p[1]); });
    var minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs), miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
    var s = Math.min((cw - pad.l - pad.r) / Math.max(20, maxx - minx), (ch - pad.t - pad.b) / Math.max(20, maxy - miny));
    s = Math.min(s, 6);
    var rcx = (minx + maxx) / 2, rcy = (miny + maxy) / 2;
    var scx = pad.l + (cw - pad.l - pad.r) / 2, scy = pad.t + (ch - pad.t - pad.b) / 2;
    /* screen = (scx + s*(rx - rcx), scy - s*(ry - rcy)) with r = Rot(theta) p */
    var a = s * cos, b = -s * sin, c = -s * sin, d = -s * cos;
    var e = scx - s * rcx, f = scy + s * rcy;
    return { a: a, b: b, c: c, d: d, e: e, f: f, s: s, theta: theta };
  }
  function toS(v, p) { return [v.a * p[0] + v.c * p[1] + v.e, v.b * p[0] + v.d * p[1] + v.f]; }
  function toW(v, q) {
    var det = v.a * v.d - v.b * v.c, x = q[0] - v.e, y = q[1] - v.f;
    return [(v.d * x - v.c * y) / det, (-v.b * x + v.a * y) / det];
  }
  function setT(v, dpr) { ctx.setTransform(v.a * dpr, v.b * dpr, v.c * dpr, v.d * dpr, v.e * dpr, v.f * dpr); }

  /* ---------- imagery ---------- */
  function lon2tile(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
  function lat2tile(lat, z) { var s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Math.pow(2, z); }
  function tile2lon(x, z) { return x / Math.pow(2, z) * 360 - 180; }
  function tile2lat(y, z) { var n = Math.PI - 2 * Math.PI * y / Math.pow(2, z); return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); }
  function getTile(z, x, y) {
    var k = z + '/' + x + '/' + y, t = S.tiles[k];
    if (t) return t;
    t = S.tiles[k] = { img: new Image(), ok: false, err: false, z: z, x: x, y: y };
    t.img.crossOrigin = 'anonymous'; t.img.decoding = 'async';
    t.img.onload = function () { t.ok = true; scheduleRender(); };
    t.img.onerror = function () { t.err = true; scheduleRender(); };
    t.img.src = TILE_URL.replace('{z}', z).replace('{y}', y).replace('{x}', x);
    return t;
  }
  function tilesForBBox(minlat, minlon, maxlat, maxlon) {
    var z = TILE_Z, x0 = Math.floor(lon2tile(minlon, z)), x1 = Math.floor(lon2tile(maxlon, z)), y0 = Math.floor(lat2tile(maxlat, z)), y1 = Math.floor(lat2tile(minlat, z)), out = [];
    for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) out.push(getTile(z, x, y));
    return out;
  }
  function drawTiles(v, dpr, cw, ch) {
    var P = S.course.P, m = Math.max(cw, ch) * 0.12, corners = [[-m, -m], [cw + m, -m], [-m, ch + m], [cw + m, ch + m]].map(function (q) { return P.ll.apply(P, toW(v, q)); });
    var lats = corners.map(function (c) { return c[0]; }), lons = corners.map(function (c) { return c[1]; });
    var tiles = tilesForBBox(Math.min.apply(null, lats), Math.min.apply(null, lons), Math.max.apply(null, lats), Math.max.apply(null, lons));
    var shown = 0;
    tiles.forEach(function (t) {
      if (!t.ok) return;
      var n = tile2lat(t.y, t.z), s = tile2lat(t.y + 1, t.z), w = tile2lon(t.x, t.z), e = tile2lon(t.x + 1, t.z);
      var tl = P.xy(n, w), br = P.xy(s, e);
      setT(v, dpr); ctx.transform((br[0] - tl[0]) / 256, 0, 0, (br[1] - tl[1]) / 256, tl[0], tl[1]);
      ctx.drawImage(t.img, 0, 0, 256, 256); shown++;
    });
    return { shown: shown, total: tiles.length, failed: tiles.filter(function (t) { return t.err; }).length };
  }
  /* high-res NAIP (0.6 m, public domain) per hole, layered over tiles when loaded */
  function naipFor(n) {
    if (S.naip[n]) return S.naip[n];
    var h = S.course.holes[n], P = S.course.P, pts = h.line.concat(h.green.ring), lls = pts.map(function (p) { return P.ll(p[0], p[1]); });
    var pad = 0.0024, minlat = Math.min.apply(null, lls.map(function (l) { return l[0]; })) - pad, maxlat = Math.max.apply(null, lls.map(function (l) { return l[0]; })) + pad;
    var minlon = Math.min.apply(null, lls.map(function (l) { return l[1]; })) - pad * 1.5, maxlon = Math.max.apply(null, lls.map(function (l) { return l[1]; })) + pad * 1.5;
    var r5 = function (v) { return v.toFixed(5); };
    var wm = (maxlon - minlon) * P.mx, hm = (maxlat - minlat) * P.my, W = Math.min(1400, Math.round(wm / 0.75)), Hh = Math.round(W * hm / wm);
    if (Hh > 1400) { Hh = 1400; W = Math.round(Hh * wm / hm); }
    var url = NAIP_URL + '?bbox=' + [r5(minlon), r5(minlat), r5(maxlon), r5(maxlat)].join(',') + '&bboxSR=4326&imageSR=4326&size=' + W + ',' + Hh + '&format=jpg&f=image';
    var o = S.naip[n] = { img: new Image(), ok: false, err: false, bbox: [minlat, minlon, maxlat, maxlon] };
    o.img.crossOrigin = 'anonymous';
    o.img.onload = function () { o.ok = true; scheduleRender(); };
    o.tries = 1;
    o.img.onerror = function () { if (o.tries < 3) { o.tries++; setTimeout(function () { o.img.src = url + '&r=' + o.tries; }, 4000); } else { o.err = true; scheduleRender(); } };
    o.img.src = url;
    return o;
  }
  function drawNaip(v, dpr, n) {
    var o = naipFor(n); if (!o.ok) return false;
    var P = S.course.P, tl = P.xy(o.bbox[2], o.bbox[1]), br = P.xy(o.bbox[0], o.bbox[3]);
    setT(v, dpr); ctx.transform((br[0] - tl[0]) / o.img.naturalWidth, 0, 0, (br[1] - tl[1]) / o.img.naturalHeight, tl[0], tl[1]);
    ctx.drawImage(o.img, 0, 0); return true;
  }

  /* ---------- vector drawing ---------- */
  function pathRing(ring) { ctx.moveTo(ring[0][0], ring[0][1]); for (var i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]); ctx.closePath(); }
  function fillPoly(poly, fill, stroke, lw, v, dash) {
    ctx.beginPath(); pathRing(poly.ring); (poly.inner || []).forEach(pathRing);
    if (fill) { ctx.fillStyle = fill; ctx.fill('evenodd'); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw / v.s; ctx.setLineDash(dash ? dash.map(function (x) { return x / v.s; }) : []); ctx.stroke(); ctx.setLineDash([]); }
  }
  function drawVectorBase(v, dpr, cw, ch) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#10281c'; ctx.fillRect(0, 0, cw, ch);
    setT(v, dpr); var c = S.course;
    fillPoly(c.boundary, '#1f4a30', null, 0, v);
    c.fx.rough.forEach(function (p) { fillPoly(p, '#2b5c38', null, 0, v); });
    c.fx.fairways.forEach(function (p) { fillPoly(p, '#4f9a4b', null, 0, v); });
    c.fx.water.forEach(function (p) { fillPoly(p, '#1e5f99', '#7dd3fc', 1.5, v); });
    ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 2 / v.s;
    c.waterways.forEach(function (l) { ctx.beginPath(); ctx.moveTo(l[0][0], l[0][1]); l.forEach(function (p) { ctx.lineTo(p[0], p[1]); }); ctx.stroke(); });
    c.fx.tees.forEach(function (p) { fillPoly(p, '#7fbf5f', null, 0, v); });
    c.fx.greens.forEach(function (p) { fillPoly(p, '#86d66a', null, 0, v); });
    c.fx.bunkers.forEach(function (p) { fillPoly(p, '#ead9a8', null, 0, v); });
  }
  function drawOverlays(v, dpr, imagery) {
    setT(v, dpr); var c = S.course, h = H();
    c.fx.water.forEach(function (p) { fillPoly(p, imagery ? 'rgba(56,189,248,0.18)' : null, 'rgba(125,211,252,0.9)', 1.5, v); });
    c.fx.bunkers.forEach(function (p) { fillPoly(p, 'rgba(253,230,138,0.30)', 'rgba(254,243,199,0.95)', 1.5, v); });

    fillPoly(h.green, 'rgba(74,222,128,0.22)', '#bbf7d0', 2.5, v, h.traced ? [6, 4] : null);
    /* selected tee box marker */
    var t = CM.teeFor(h, S.settings.tee).poly;
    if (imagery) { if (t) fillPoly(t, null, TEE_COLORS[S.settings.tee], 2.5, v); }
    else Object.keys(h.tees).forEach(function (k) { /* offline: small understated dots instead of boxes */
      var c0 = h.tees[k].c; ctx.beginPath(); ctx.arc(c0[0], c0[1], 4 / v.s, 0, Math.PI * 2);
      ctx.fillStyle = TEE_COLORS[k] || '#fff'; ctx.fill(); ctx.lineWidth = 1.5 / v.s; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.stroke();
    });
  }
  function sLine(a, b, color, w) {
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = w + 3; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }
  function pillAt(x, y, text, border, cw, ch) {
    ctx.font = '800 15px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
    var tw = ctx.measureText(text).width, w = tw + 18, hgt = 28;
    x = Math.max(w / 2 + 4, Math.min(cw - w / 2 - 4, x)); y = Math.max(hgt / 2 + 4, Math.min(ch - hgt / 2 - 22, y));
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - hgt / 2, w, hgt, 14); else ctx.rect(x - w / 2, y - hgt / 2, w, hgt);
    ctx.fillStyle = 'rgba(11,31,22,0.94)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = border || '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + 1);
    return [x, y, w, hgt];
  }
  function dot(p, r, fill) { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke(); }

  /* ---------- hole map ---------- */
  var lastR = null;
  function renderHoleMap(r) {
    var sz = sizeCanvas(), cw = sz.w, ch = sz.h, dpr = sz.dpr, h = r.h, o = r.o.p, gc = h.green.c;
    var vec = CM.sub(gc, o), theta = Math.PI / 2 - Math.atan2(vec[1], vec[0]);
    var pts = [o, gc].concat(h.green.ring);
    var pr = CM.projectOnLine(h.line, o);
    h.line.forEach(function (p, i) { if (i > 0 && CM.projectOnLine(h.line, p).s > pr.s) pts.push(p); });
    if (S.layup) pts.push(S.layup);
    var narrow = cw < 420;
    view = makeView(pts, theta, cw, ch, { t: 72, b: 86, l: narrow ? 56 : 80, r: narrow ? 56 : 80 });
    var v = view;
    drawVectorBase(v, dpr, cw, ch);
    var ti = drawTiles(v, dpr, cw, ch);
    var naipOk = drawNaip(v, dpr, h.n);
    var imagery = ti.shown > 0 || naipOk;
    drawOverlays(v, dpr, imagery);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var oS = toS(v, o), gS = toS(v, gc);
    var dogRight = r.dog ? toS(v, r.dog.p)[0] > (oS[0] + gS[0]) / 2 : false, avoid = null;
    if (r.dog && !S.layup) { /* keep arc labels clear of the corner pill */
      ctx.font = '800 15px sans-serif'; var cwid0 = ctx.measureText('Corner ' + r.dog.to_corner_yd).width + 18, cp0 = toS(v, r.dog.p);
      avoid = { x: cp0[0] + (dogRight ? 1 : -1) * (cwid0 / 2 + 14) - cwid0 / 2, y: cp0[1] - 14, w: cwid0, h: 28 };
    }
    var pillSide = dogRight ? -1 : 1; /* distance pills go opposite the corner; arc labels opposite the pills */
    /* distance arcs */
    [100, 150, 200, 250].forEach(function (yd) {
      if (yd >= r.fmb.middle - 15) return;
      var rp = yd / YD * v.s;
      var sparse = cw < 360 || (50 / YD * v.s) < 26, showLbl = !sparse || yd === 100 || yd === 200;
      ctx.beginPath(); ctx.arc(gS[0], gS[1], rp, 50 * Math.PI / 180, 130 * Math.PI / 180);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.font = '800 13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
      var tw = ctx.measureText(String(yd)).width + (sparse ? 8 : 12);
      var a = (pillSide > 0 ? 130 : 50) * Math.PI / 180, ly = gS[1] + rp * Math.sin(a);
      var lx = pillSide > 0 ? gS[0] + rp * Math.cos(a) - 6 - tw : gS[0] + rp * Math.cos(a) + 6;
      if (avoid && lx < avoid.x + avoid.w + 6 && lx + tw > avoid.x - 6 && ly + 11 > avoid.y - 6 && ly - 11 < avoid.y + avoid.h + 6) showLbl = false;
      if (showLbl && lx > 2 && lx + tw < cw - 2 && ly < ch - 30) {
        ctx.fillStyle = 'rgba(11,31,22,0.9)'; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(lx, ly - 11, tw, 22, 11); else ctx.rect(lx, ly - 11, tw, 22); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(yd), lx + tw / 2, ly + 1);
      }
    });
    /* dogleg corner */
    if (r.dog) {
      var cS = toS(v, r.dog.p);
      ctx.beginPath(); ctx.moveTo(cS[0], cS[1] - 9); ctx.lineTo(cS[0] + 9, cS[1]); ctx.lineTo(cS[0], cS[1] + 9); ctx.lineTo(cS[0] - 9, cS[1]); ctx.closePath();
      ctx.fillStyle = '#D8B4FE'; ctx.fill(); ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.stroke();
      if (!S.layup) { sLine(oS, cS, 'rgba(216,180,254,0.95)', 2); sLine(cS, gS, 'rgba(216,180,254,0.95)', 2); }
    }
    var pills = [];
    if (S.layup) {
      var lS = toS(v, S.layup), L = r.layup;
      sLine(oS, lS, '#ffffff', 4); sLine(lS, gS, '#22d3ee', 4);
      var noClub = S.settings.rules;
      var t1 = L.leg1_yd + ' yd' + (!noClub && L.club1 ? ' · ' + L.club1.name : '');
      var t2 = L.remaining.middle + ' yd' + (!noClub && L.club2 ? ' · ' + L.club2.name : '');
      pills.push([(oS[0] + lS[0]) / 2, (oS[1] + lS[1]) / 2, t1, '#ffffff']);
      pills.push([(lS[0] + gS[0]) / 2, (lS[1] + gS[1]) / 2, t2, '#22d3ee']);
      /* handle */
      ctx.beginPath(); ctx.arc(lS[0], lS[1], 22, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(lS[0], lS[1], 10, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#0B1F16'; ctx.stroke();
    } else {
      sLine(oS, gS, '#ffffff', 4);
      pills.push([(oS[0] + gS[0]) / 2, (oS[1] + gS[1]) / 2, r.fmb.middle + ' yd' + (r.club && !S.settings.rules ? ' · ' + r.club.name : ''), '#ffffff']);
    }
    pills.forEach(function (p) {
      /* offset pill to the side of the line facing more space */
      var w = 0; ctx.font = '800 15px sans-serif'; w = ctx.measureText(p[2]).width + 18;
      var off = pillSide; if (off > 0 && p[0] + w + 16 > cw) off = -1; if (off < 0 && p[0] - w - 16 < 0) off = 1;
      pillAt(p[0] + off * (w / 2 + 12), p[1], p[2], p[3], cw, ch);
    });
    if (r.dog && !S.layup) { var cS2 = toS(v, r.dog.p); ctx.font = '800 15px sans-serif'; var cwid = ctx.measureText('Corner ' + r.dog.to_corner_yd).width + 18; pillAt(cS2[0] + (dogRight ? 1 : -1) * (cwid / 2 + 14), cS2[1], 'Corner ' + r.dog.to_corner_yd, '#D8B4FE', cw, ch); }
    dot(oS, 10, r.o.kind === 'gps' ? '#2563eb' : (r.o.kind === 'manual' ? '#f97316' : (TEE_COLORS[S.settings.tee] === '#ffffff' ? '#64748b' : TEE_COLORS[S.settings.tee])));
    dot(gS, 9, '#ef4444');
    drawNorth(v, cw);
    renderBadges({ imagery: imagery, naip: naipOk, tilesShown: ti.shown, failed: ti.failed === ti.total && ti.total > 0 });
  }
  function drawNorth(v, cw) {
    var cx = 30, cy = 30, nx = -Math.sin(-v.theta), ny = -Math.cos(-v.theta);
    /* world north (0,1) on screen direction: (c, d) normalized */
    var dx = v.c, dy = v.d, n = Math.hypot(dx, dy); dx /= n; dy /= n;
    ctx.beginPath(); ctx.arc(cx, cy, 20, 0, Math.PI * 2); ctx.fillStyle = 'rgba(11,31,22,0.9)'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    var px = -dy, py = dx;
    ctx.beginPath(); ctx.moveTo(cx + dx * 14, cy + dy * 14); ctx.lineTo(cx + px * 6 - dx * 4, cy + py * 6 - dy * 4); ctx.lineTo(cx - px * 6 - dx * 4, cy - py * 6 - dy * 4); ctx.closePath();
    ctx.fillStyle = '#ef4444'; ctx.fill();
    ctx.font = '900 11px sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', cx - dx * 10, cy - dy * 10);
  }
  function renderBadges(info) {
    var b = [], h = H();
    if (S.view === 'overview') b.push('<span class="badge badge-dark">Overview · tap a hole</span>');
    else if (h.traced) b.push('<span class="badge badge-amber">TRACED HOLE' + (FLAGGED.indexOf(h.n) >= 0 ? ' · CHECK ROUTING' : '') + '</span>');
    if (h.overridden && S.view !== 'overview') b.push('<span class="badge badge-white">PIN-DROP EDIT</span>');
    if (S.settings.rules) b.push('<span class="badge badge-white badge-rules">RULES MODE · Plays-Like hidden</span>');
    if (!info.imagery) b.push('<span class="badge badge-white">' + (!navigator.onLine ? 'OFFLINE · MAP VIEW' : (info.failed ? 'NO IMAGERY · MAP VIEW' : 'Loading imagery…')) + '</span>');
    if (S.mode !== 'normal') b.push('<span class="badge badge-white">' + ({ 'pin-green': 'Tap the green center', 'pin-tee': 'Tap the ' + S.settings.tee + ' tee', 'place-me': 'Tap where you are' })[S.mode] + '</span>');
    $('mapBadges').innerHTML = b.join('');
  }

  /* ---------- overview ---------- */
  var ovBadges = [];
  function renderOverview() {
    var sz = sizeCanvas(), cw = sz.w, ch = sz.h, dpr = sz.dpr, c = S.course;
    var pts = []; Object.keys(c.holes).forEach(function (k) { var h = c.holes[k]; pts = pts.concat(h.line, [h.green.c]); });
    view = makeView(pts, 0, cw, ch, { t: 40, b: 36, l: 24, r: 24 });
    var v = view;
    drawVectorBase(v, dpr, cw, ch);
    var ti = drawTiles(v, dpr, cw, ch);
    setT(v, dpr); c.fx.water.forEach(function (p) { fillPoly(p, ti.shown ? 'rgba(56,189,248,0.18)' : null, 'rgba(125,211,252,0.9)', 1.5, v); });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ovBadges = [];
    var keys = Object.keys(c.holes).map(Number).sort(function (a, b) { return a - b; });
    keys.forEach(function (n) {
      var h = c.holes[n], sp = h.line.map(function (p) { return toS(v, p); });
      ctx.beginPath(); ctx.moveTo(sp[0][0], sp[0][1]); sp.forEach(function (p) { ctx.lineTo(p[0], p[1]); });
      ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = n === S.hole ? '#ffffff' : '#F5B82E'; ctx.lineWidth = n === S.hole ? 3.5 : 2.5; ctx.stroke();
      var g = toS(v, h.green.c); dot(g, 5, '#ec4899');
    });
    var R = cw < 420 ? 10.5 : 12.5;
    keys.forEach(function (n) {
      var h = c.holes[n], a = toS(v, h.line[0]), b = toS(v, h.line[h.line.length - 1]);
      var u = CM.unit(CM.sub(b, a)), pos = a, tries = 0;
      var hits = function (p) { return ovBadges.some(function (q) { return Math.hypot(q.x - p[0], q.y - p[1]) < 2 * R + 5; }); };
      while (hits(pos) && tries < 8) { tries++; pos = [a[0] + u[0] * tries * (R + 2) * (tries % 2 ? -1 : 1) + u[1] * (tries % 2 ? R : -R), a[1] + u[1] * tries * (R + 2) * (tries % 2 ? -1 : 1) - u[0] * (tries % 2 ? R : -R)]; }
      ovBadges.push({ n: n, x: pos[0], y: pos[1] });
      ctx.beginPath(); ctx.arc(pos[0], pos[1], R, 0, Math.PI * 2);
      ctx.fillStyle = n === S.hole ? '#ffffff' : 'rgba(11,31,22,0.95)'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = n === S.hole ? '#0B1F16' : '#F5B82E'; ctx.stroke();
      ctx.fillStyle = n === S.hole ? '#0B1F16' : '#fff'; ctx.font = '900 ' + (R > 11 ? 13 : 11) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), pos[0], pos[1] + 1);
    });
    drawNorth(v, cw);
    renderBadges({ imagery: ti.shown > 0, failed: ti.failed === ti.total && ti.total > 0 });
  }
  function overviewHit(q) {
    var best = null, bd = 30;
    ovBadges.forEach(function (b) { var d = Math.hypot(b.x - q[0], b.y - q[1]); if (d < bd) { bd = d; best = b.n; } });
    if (best) return best;
    var w = toW(view, q), ds = CM.holeDistances(S.course, w);
    return ds[0] && ds[0].d_yd * view.s / YD < 26 ? ds[0].n : null;
  }

  /* ---------- banner ---------- */
  function renderBanner() {
    var b = $('banner'), html = '';
    if (S.view === 'hole' && S.ambiguous) html = '<span>Hole ' + S.ambiguous[0] + ' or ' + S.ambiguous[1] + '?</span><button class="btn btn-primary" data-pick="' + S.ambiguous[0] + '">Hole ' + S.ambiguous[0] + '</button><button class="btn btn-primary" data-pick="' + S.ambiguous[1] + '">Hole ' + S.ambiguous[1] + '</button>';
    else if (S.mode !== 'normal') html = '<span>' + ({ 'pin-green': 'Tap the center of the green', 'pin-tee': 'Tap the middle of the ' + S.settings.tee + ' tee box', 'place-me': 'Tap the map where your ball is' })[S.mode] + '</span><button class="btn btn-ghost" data-cancel="1" style="color:#111;border-color:#111">Cancel</button>';
    b.innerHTML = html; b.hidden = !html;
    renderOffNote();
  }
  /* off-course note: one-line pill at the bottom of the map. Tap to dismiss; fades after 6 s; shows again only when the hole or tee changes */
  var offKey = '', offTimer = 0;
  function hideOffNote() { clearTimeout(offTimer); $('offnote').hidden = true; }
  function renderOffNote() {
    var n = $('offnote'), on = S.view === 'hole' && S.offCourse && gpsUsable() && !S.manualXY && !S.forceTee && S.mode === 'normal' && !S.ambiguous;
    if (!on) { hideOffNote(); offKey = ''; return; }
    var key = S.hole + ':' + S.settings.tee; if (key === offKey) return;
    offKey = key; n.textContent = 'Off course · measuring from ' + S.settings.tee + ' tee';
    n.setAttribute('aria-label', n.textContent + '. Tap to dismiss.'); n.hidden = false;
    clearTimeout(offTimer); offTimer = setTimeout(hideOffNote, 6000);
  }

  /* ---------- main render ---------- */
  var rafId = 0;
  function scheduleRender() { if (!rafId) rafId = requestAnimationFrame(function () { rafId = 0; render(); }); }
  function render() {
    if (!S.course) return;
    renderTop();
    $('overviewBtn').setAttribute('aria-pressed', S.view === 'overview' ? 'true' : 'false');
    $('clearLayup').hidden = !(S.layup && S.view === 'hole');
    $('lockBtn').hidden = !(S.tracker && S.tracker.locked && S.view === 'hole');
    $('railRules').setAttribute('aria-pressed', S.settings.rules ? 'true' : 'false');
    var pend = 0; Object.keys(S.tiles).forEach(function (k) { if (!S.tiles[k].ok && !S.tiles[k].err) pend++; }); var hn = S.naip[S.hole]; if (S.view === 'hole' && hn && !hn.ok && !hn.err) pend++;
    canvas.dataset.pending = String(pend);
    var r = compute(); lastR = r;
    renderHud(r);
    if (S.view === 'overview') renderOverview(); else renderHoleMap(r);
    renderBanner();
  }

  /* ---------- hole change ---------- */
  function setHole(n, manual) {
    n = ((n - 1 + 18) % 18) + 1;
    if (n !== S.hole) { S.layup = null; S.manualXY = null; S.forceTee = false; }
    S.hole = n; save('hole', n); S.ambiguous = null;
    if (S.tracker) { S.tracker.current = n; if (manual && S.settings.auto) { S.tracker.locked = true; } }
    render();
  }

  /* ---------- GPS ---------- */
  var watchId = null;
  function startGps() {
    if (!('geolocation' in navigator)) { S.gps.state = 'unavailable'; render(); return; }
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    if (!gpsUsable()) S.gps.state = 'acquiring';
    watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    render();
  }
  function onPos(pos) {
    var c = pos.coords;
    S.gps.lat = c.latitude; S.gps.lon = c.longitude; S.gps.acc = c.accuracy; S.gps.ts = Date.now();
    S.gps.xy = S.course.P.xy(c.latitude, c.longitude);
    S.gps.state = c.accuracy * YD > 15 ? 'poor' : 'live';
    processFix(); scheduleRender();
  }
  function processFix() {
    if (!S.gps.xy || !S.tracker) return;
    var res = S.tracker.update(S.gps.xy);
    S.offCourse = res.offCourse;
    if (!res.offCourse && S.settings.auto && !S.tracker.locked) {
      S.ambiguous = res.ambiguous;
      if (res.hole && res.hole !== S.hole) { S.hole = res.hole; S.layup = null; S.forceTee = false; save('hole', S.hole); }
    }
  }
  function resumeAuto() {
    S.settings.auto = true; save('settings', S.settings);
    if (S.tracker) S.tracker.locked = false;
    processFix(); toast('Auto GPS on'); render();
  }
  function onPosErr(err) {
    if (err.code === 1) S.gps.state = 'denied';
    else if (!gpsUsable()) S.gps.state = 'unavailable';
    scheduleRender();
  }
  setInterval(function () {
    if ((S.gps.state === 'live' || S.gps.state === 'poor') && Date.now() - S.gps.ts > 20000) { S.gps.state = 'stale'; render(); }
    else if (S.gps.state === 'stale') renderTop();
  }, 5000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && S.course) startGps(); });

  /* ---------- map pointer ---------- */
  var drag = null;
  canvas.addEventListener('pointerdown', function (e) {
    var r = canvas.getBoundingClientRect(), q = [e.clientX - r.left, e.clientY - r.top];
    drag = { q0: q, moved: false, handle: false };
    if (S.view === 'hole' && S.mode === 'normal' && S.layup) {
      var lS = toS(view, S.layup); if (Math.hypot(lS[0] - q[0], lS[1] - q[1]) < 30) { drag.handle = true; canvas.setPointerCapture(e.pointerId); }
    }
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var r = canvas.getBoundingClientRect(), q = [e.clientX - r.left, e.clientY - r.top];
    if (Math.hypot(q[0] - drag.q0[0], q[1] - drag.q0[1]) > 6) drag.moved = true;
    if (drag.handle && drag.moved) { S.layup = toW(view, q); scheduleRenderFast(); }
  });
  var fastId = 0;
  function scheduleRenderFast() { /* keep framing stable while dragging */
    if (fastId) return; fastId = requestAnimationFrame(function () { fastId = 0; var keep = view; var r = compute(); lastR = r; renderHud(r); renderHoleMapFixed(r, keep); });
  }
  function renderHoleMapFixed(r, keep) { var saved = makeView; makeView = function () { return keep; }; try { renderHoleMap(r); } finally { makeView = saved; } }
  canvas.addEventListener('pointerup', function (e) {
    if (!drag) return; var d = drag; drag = null;
    var r = canvas.getBoundingClientRect(), q = [e.clientX - r.left, e.clientY - r.top];
    if (d.handle) { render(); return; }
    if (d.moved) return;
    onMapTap(q);
  });
  function onMapTap(q) {
    if (S.view === 'overview') { var n = overviewHit(q); if (n) { S.view = 'hole'; setHole(n, true); } return; }
    var w = toW(view, q), ll = S.course.P.ll(w[0], w[1]);
    if (S.mode === 'pin-green' || S.mode === 'pin-tee') { setOverride(S.mode === 'pin-green' ? 'green' : 'tee_' + S.settings.tee, ll); S.mode = 'normal'; render(); openSheet('pin'); return; }
    if (S.mode === 'place-me') { S.forceTee = false; S.manualXY = w; S.mode = 'normal'; S.layup = null; toast('Measuring from the tapped spot'); render(); return; }
    S.layup = w; render();
  }

  /* ---------- pin overrides ---------- */
  function rebuild() { try { S.course = CM.buildCourse(S.raw, S.pinOverrides); } catch (e) { S.pinOverrides = {}; save('pinOverrides', S.pinOverrides); S.course = CM.buildCourse(S.raw, {}); } var cur = S.tracker; S.tracker = new CM.HoleTracker(S.course); if (cur) { S.tracker.current = cur.current; S.tracker.locked = cur.locked; } }
  function setOverride(key, ll) {
    var k = String(S.hole); S.pinOverrides[k] = S.pinOverrides[k] || {};
    S.pinOverrides[k][key] = [+ll[0].toFixed(7), +ll[1].toFixed(7)];
    S.pinOverrides._updated = new Date().toISOString();
    save('pinOverrides', S.pinOverrides); rebuild(); toast('Saved. Yardages updated');
  }
  function nudgeGreen(dir) {
    var h = H(), o = origin().p, u = CM.unit(CM.sub(h.green.c, o)), l = [-u[1], u[0]], step = 1 / YD;
    var m = { short: CM.mul(u, -step), long: CM.mul(u, step), left: CM.mul(l, step), right: CM.mul(l, -step) }[dir];
    var p = CM.add(h.green.c, m); setOverride('green', S.course.P.ll(p[0], p[1])); render();
  }

  /* ---------- sheets ---------- */
  var lastFocus = null, curSheet = null;
  function openSheet(name) {
    curSheet = name; lastFocus = document.activeElement;
    var t = SHEETS[name](); $('sheetTitle').textContent = t.title; $('sheetBody').innerHTML = t.body;
    $('sheet').hidden = false; $('backdrop').hidden = false; $('sheet').setAttribute('tabindex', '-1'); $('sheet').focus();
  }
  function closeSheet() { $('sheet').hidden = true; $('backdrop').hidden = true; curSheet = null; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  function refreshSheet() { if (curSheet) { var t = SHEETS[curSheet](); $('sheetBody').innerHTML = t.body; } }
  function toggleHtml(id, label, on, sub) {
    return '<button class="toggle" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" data-toggle="' + id + '"><span><b>' + label + '</b>' + (sub ? '<br><small style="color:#e2e8f0">' + sub + '</small>' : '') + '</span><span class="sw" aria-hidden="true"></span></button>';
  }
  var RULES_COPY = 'Estimate (~1 yd per 3 ft elevation; ignores wind, club trajectory, and altitude). Turn off for Rules of Golf / handicap rounds (USGA Rule 4.3a).';
  /* ---------- update version (service worker + iOS home-screen refresh) ---------- */
  var UP = { reg: null, avail: false, busy: false, applying: false, msg: '', msgT: 0, hadController: false };
  function upStatus() { return UP.busy ? 'Checking…' : (UP.msg || (!navigator.onLine ? 'Offline' : (UP.avail ? 'Update available' : 'Up to date'))); }
  function updateRowHtml() {
    return '<div class="verrow"><div class="verinfo"><span class="vlabel">Update version</span><b class="num">' + APP_VERSION + ' · ' + CACHE_NAME + '</b>' +
      '<span class="verstat' + (UP.avail && !UP.busy ? ' avail' : '') + '" id="verStat" role="status">' + upStatus() + '</span></div>' +
      '<button class="btn ' + (UP.avail ? 'btn-primary' : '') + '" id="updBtn" data-act="update-check"' + (UP.busy ? ' disabled' : '') + '>' + (UP.avail ? 'Update now' : 'Check for update') + '</button></div>';
  }
  function upRender() {
    var d = $('updot'); if (d) d.hidden = !UP.avail;
    var row = document.querySelector('#sheetBody .verrow');
    if (curSheet === 'menu' && row) { var f = row.contains(document.activeElement) && document.activeElement.id; row.outerHTML = updateRowHtml(); if (f) { var n = $(f); if (n && !n.disabled) n.focus(); } }
  }
  function upMsg(m, ms) { UP.msg = m; clearTimeout(UP.msgT); UP.msgT = setTimeout(function () { UP.msg = ''; upRender(); }, ms || 6000); upRender(); }
  function reloadNow() { if (UP.reloading) return; UP.reloading = true; try { var u = new URL(location.href); u.searchParams.set('_r', Date.now()); location.replace(u.toString()); } catch (e) { location.reload(); } }
  function hardRefresh() {
    /* clear the app-shell caches (imagery cache is kept so the map still works offline), then reload past every cache */
    var done = function () { reloadNow(); };
    if (!window.caches) return done();
    caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('bcg-') === 0 && k.indexOf('bcg-imagery') !== 0; }).map(function (k) { return caches.delete(k); })); })
      .then(function () { return UP.reg ? UP.reg.update().catch(function () {}) : null; }).then(done, done);
  }
  function applyWaiting(reg) {
    UP.applying = true;
    try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
    setTimeout(function () { if (!UP.reloading) hardRefresh(); }, 1500);
  }
  function checkUpdate() {
    if (UP.busy) return;
    if (!navigator.onLine) { upMsg('Offline — connect to check for updates'); return; }
    UP.busy = true; UP.msg = ''; upRender();
    var reg = UP.reg;
    var p = reg ? reg.update().catch(function () {}) : Promise.resolve();
    p.then(function () {
      return new Promise(function (res) { var n = 0, iv = setInterval(function () { n++; if ((reg && reg.waiting) || !reg || !reg.installing || n > 12) { clearInterval(iv); res(); } }, 250); });
    }).then(function () {
      if (reg && reg.waiting) { UP.busy = false; upMsg('Updating…', 4000); return applyWaiting(reg); }
      hardRefresh();
    });
  }
  function watchReg(reg) {
    UP.reg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) { UP.avail = true; UP.msg = ''; upRender(); }
    reg.addEventListener('updatefound', function () {
      var w = reg.installing; if (!w) return;
      w.addEventListener('statechange', function () { if (w.state === 'installed' && navigator.serviceWorker.controller) { UP.avail = true; UP.msg = ''; upRender(); } });
    });
  }
  function initUpdates() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    UP.hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!UP.hadController) { UP.hadController = true; return; }
      if (UP.applying) return reloadNow();
      UP.avail = true; UP.msg = ''; upRender();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      watchReg(reg);
      if (CAME_FROM_REFRESH && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'PRECACHE' });
    }).catch(function () {});
    document.addEventListener('visibilitychange', function () { if (!document.hidden && UP.reg && navigator.onLine) UP.reg.update().catch(function () {}); });
    window.addEventListener('online', upRender); window.addEventListener('offline', upRender);
  }
  var SHEETS = {
    holes: function () {
      var c = S.course, cells = '';
      for (var n = 1; n <= 18; n++) { var h = c.holes[n]; cells += '<button class="hcell' + (n === S.hole ? ' cur' : '') + '" data-hole="' + n + '" aria-label="Hole ' + n + ', par ' + h.par + (h.traced ? ', traced' : '') + '">' + (h.traced ? '<i class="tdot" aria-hidden="true"></i>' : '') + '<b>' + n + '</b><span>Par ' + h.par + '</span></button>'; }
      return { title: 'Choose hole', body: toggleHtml('auto', 'Auto-detect hole by GPS', S.settings.auto && !(S.tracker && S.tracker.locked), 'Picking a hole here pauses auto-detect') +
        '<div class="grid18">' + cells + '</div><p><span class="tdot" style="display:inline-block;position:static;width:10px;height:10px;border-radius:50%;background:#facc15;border:1.5px solid #000"></span> Traced from imagery: yardages are approximate.</p>' };
    },
    tee: function () {
      var h = H(), sc = S.course.sc, opts = '';
      ['blue', 'white', 'red'].forEach(function (t) {
        var T = sc.tees && sc.tees[cap(t)];
        opts += '<button class="teeopt" role="radio" aria-checked="' + (S.settings.tee === t) + '" data-tee="' + t + '"><span style="display:flex;gap:10px;align-items:center"><span class="dot" style="width:22px;height:22px;border-radius:50%;border:2px solid #fff;background:' + TEE_COLORS[t] + '"></span>' + cap(t) + '</span><small class="num">' + (T ? 'Hole ' + h.n + ': ' + T.yards[h.n - 1] + ' yd · ' + T.yards_total + ' yd total · ' + T.rating + '/' + T.slope : '') + '</small></button>';
      });
      return { title: 'Tees', body: '<div role="radiogroup" aria-label="Tee" style="display:flex;flex-direction:column;gap:8px">' + opts + '</div><p>Reference card yardages, pending clubhouse confirmation.</p>' };
    },
    gps: function () {
      var g = S.gps, acc = g.acc != null ? Math.round(g.acc * YD) : null, age = g.ts ? Math.round((Date.now() - g.ts) / 1000) : null;
      var st = { live: 'Live GPS', poor: 'Weak GPS (accuracy worse than ±15 yd)', stale: 'GPS fix is stale', acquiring: 'Finding your location…', denied: 'Location permission denied', unavailable: 'Location unavailable' }[g.state];
      return { title: 'GPS & position', body: '<p><b>' + st + '</b>' + (acc != null ? '<br>Accuracy ±' + acc + ' yd · fix ' + age + ' s old' : '') + '</p>' +
        (g.state === 'denied' ? '<p>Allow location for this site in iPhone Settings → Safari → Location (or Privacy → Location Services). Until then, yardages are measured from your tee or a spot you tap.</p>' : '') +
        '<div class="row"><button class="btn btn-primary" data-act="refresh-gps">' + (S.forceTee || S.manualXY ? 'Use live GPS' : 'Refresh GPS') + '</button></div>' +
        '<div class="row"><button class="btn" data-act="place-me">Tap map to place me</button>' + (S.forceTee ? '' : '<button class="btn" data-act="use-tee">Measure from tee</button>') + '</div>' +
        '<p>Origin now: <b>' + (lastR ? lastR.o.label : '') + '</b></p>' };
    },
    menu: function () {
      return { title: 'More', body: '<div class="row"><button class="btn" data-open="score">Scorecard &amp; round</button><button class="btn" data-open="clubs">Clubs &amp; setup</button></div>' +
        '<div class="row"><button class="btn" data-open="pin">Pin-Drop (refine hole)</button><button class="btn" data-open="info">Info &amp; credits</button></div>' +
        toggleHtml('rules', 'Rules Mode (Hide Plays-Like)', S.settings.rules, 'Also hides club suggestions') + updateRowHtml() + '<p>' + RULES_COPY + '</p>' };
    },
    score: function () {
      var rd = S.round, par = rd ? rd.par : parArr(), sc = S.course.sc, tee = S.settings.tee, T = sc.tees && sc.tees[cap(tee)];
      var rows = '', st = roundStats(rd);
      var seg = function (a, b, label) {
        var p = 0, y = 0, s = 0, any = false;
        for (var i = a; i < b; i++) { p += par[i]; y += T ? T.yards[i] : 0; var v = rd && rd.strokes[i]; if (v) { s += v; any = true; } }
        return '<tr class="tot"><td>' + label + '</td><td>' + p + '</td><td>' + (T ? y : '') + '</td><td></td><td>' + (any ? s : '–') + '</td></tr>';
      };
      for (var i = 0; i < 18; i++) {
        var s = rd && rd.strokes[i];
        rows += '<tr' + (i + 1 === S.hole ? ' class="cur"' : '') + '><td><b>' + (i + 1) + '</b></td><td>' + par[i] + '</td><td>' + (T ? T.yards[i] : '') + '</td><td>' + (sc.handicap_men ? sc.handicap_men[i] : '') + '</td><td><b>' + (s || '–') + '</b></td></tr>';
        if (i === 8) rows += seg(0, 9, 'Out');
      }
      rows += seg(9, 18, 'In') + seg(0, 18, 'Total');
      return { title: 'Scorecard & round', body: '<p><b class="num" style="font-size:22px;color:#fff">' + (st.played ? vsTxt(st.vs) + ' · ' + st.strokes + ' strokes · thru ' + st.played : 'No strokes entered') + '</b></p>' +
        '<table class="sc"><thead><tr><th>Hole</th><th>Par</th><th>' + cap(tee) + '</th><th>Hdcp</th><th>Score</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p>Reference card, pending clubhouse confirmation. Par ' + sum(parArr()) + ' (' + (T ? cap(tee) + ' ' + T.yards_total + ' yd, ' + T.rating + '/' + T.slope : '') + ').</p>' +
        '<div class="row"><button class="btn btn-primary" data-act="finish-round">Finish &amp; save round</button><button class="btn btn-danger" data-act="reset-round">Reset round</button></div>' +
        '<p>Saved rounds: ' + S.rounds.length + '</p>' };
    },
    clubs: function () {
      var rows = S.clubs.map(function (c, i) {
        return '<div class="clubrow"><label><span class="sr" style="position:absolute;left:-9999px">Club name</span><input data-club="' + i + '" data-f="name" value="' + esc(c.name) + '" aria-label="Club ' + (i + 1) + ' name"></label>' +
          '<label><input data-club="' + i + '" data-f="yd" inputmode="numeric" class="num" value="' + c.yd + '" aria-label="' + esc(c.name) + ' carry yards"></label>' +
          '<button class="btn" data-delclub="' + i + '" aria-label="Delete ' + esc(c.name) + '" style="padding:0">✕</button></div>' + (c.def ? '' : '');
      }).join('');
      var anyDef = S.clubs.some(function (c) { return c.def; });
      return { title: 'Clubs & setup', body: '<h3>My bag (carry yards)</h3>' + (anyDef ? '<p><span class="ph">DEFAULTS</span> These are starting numbers. Edit them to your own carries.</p>' : '') + rows +
        '<div class="row"><button class="btn" data-act="add-club">Add club</button><button class="btn" data-act="reset-clubs">Restore defaults</button></div>' +
        '<h3>Rules</h3>' + toggleHtml('rules', 'Rules Mode (Hide Plays-Like)', S.settings.rules, 'Also hides club suggestions') + '<p>' + RULES_COPY + '</p>' +
        '<h3>Backup</h3><p>Saves your bag, pin-drop edits, current round and saved rounds in one file. iPhone can clear website storage, so keep a copy.</p>' +
        '<div class="row"><button class="btn btn-primary" data-act="backup">Back up (JSON)</button><button class="btn" data-act="restore">Restore</button></div>' };
    },
    pin: function () {
      var h = H(), ov = S.pinOverrides[String(h.n)] || {}, gpsOk = S.gps.state === 'live';
      return { title: 'Pin-Drop · Hole ' + h.n, body: '<p>Fix this hole’s map. Edits stay on this phone and update yardages right away.' + (FLAGGED.indexOf(h.n) >= 0 ? ' <b style="color:#facc15">Hole ' + h.n + '’s routing is the least certain. Worth checking.</b>' : '') + '</p>' +
        '<h3>Green center' + (ov.green ? ' · edited' : '') + '</h3><div class="row"><button class="btn btn-primary" data-act="pin-green-gps"' + (gpsOk ? '' : ' disabled') + '>Use my GPS</button><button class="btn" data-act="pin-green-tap">Tap on map</button></div>' +
        '<div class="nudge"><button class="btn" data-nudge="short">Short 1 yd</button><button class="btn" data-nudge="long">Long 1 yd</button><button class="btn" data-nudge="left">Left 1 yd</button><button class="btn" data-nudge="right">Right 1 yd</button></div>' +
        '<h3>' + cap(S.settings.tee) + ' tee' + (ov['tee_' + S.settings.tee] ? ' · edited' : '') + '</h3><div class="row"><button class="btn btn-primary" data-act="pin-tee-gps"' + (gpsOk ? '' : ' disabled') + '>Use my GPS</button><button class="btn" data-act="pin-tee-tap">Tap on map</button></div>' +
        (gpsOk ? '' : '<p>“Use my GPS” needs a live fix within ±15 yd.</p>') +
        '<div class="row"><button class="btn" data-act="pin-export">Export edits (JSON)</button><button class="btn btn-danger" data-act="pin-reset-hole">Reset hole ' + h.n + '</button></div>' +
        '<div class="row"><button class="btn btn-danger" data-act="pin-reset-all">Reset all edits</button></div>' };
    },
    info: function () {
      return { title: 'Info & credits', body: '<p><b style="color:#fff">Diamond Mountain Golf Course</b><br>470-835 Circle Drive, Susanville, CA<br><a style="color:#fff" href="https://www.cityofsusanville.gov/201/Diamond-Mountain-Golf-Course" target="_blank" rel="noopener">City of Susanville course page</a></p>' +
        '<h3>Map data</h3><p>Hole 1 geometry, boundary, lakes, and streams contain information from OpenStreetMap (© <a style="color:#fff" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>), made available under the <a style="color:#fff" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License (ODbL) 1.0</a>.</p>' +
        '<p>Imagery: USDA NAIP and USGS The National Map: Orthoimagery (public domain). Elevation: USGS 3DEP via The National Map EPQS (public domain).</p>' +
        '<p>Holes 2–18 were traced from public-domain USDA NAIP / USGS orthoimagery; green, tee, and fairway outlines are approximate.</p>' +
        '<h3>Plays-Like</h3><p>' + RULES_COPY + '</p>' + toggleHtml('rules', 'Rules Mode (Hide Plays-Like)', S.settings.rules, 'Also hides club suggestions') +
        '<h3>Scorecard</h3><p>Reference scorecard from third-party / USGA GHIN-backed listings (Par ' + sum(parArr()) + ', Hole 9 Par ' + parArr()[8] + '); not an official City of Susanville scorecard and pending clubhouse confirmation.</p>' };
    }
  };

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button,[data-hole]'); if (!t) return;
    var ds = t.dataset;
    if (t.id === 'holePill' || t.id === 'gridBtn') return openSheet('holes');
    if (t.id === 'teePill') return openSheet('tee');
    if (t.id === 'gpsPill') return openSheet('gps');
    if (t.id === 'menuBtn') return openSheet('menu');
    if (t.id === 'creditsBtn') return openSheet('info');
    if (t.id === 'sheetClose') return closeSheet();
    if (t.id === 'prevBtn') { S.view = 'hole'; return setHole(S.hole - 1, true); }
    if (t.id === 'nextBtn') { S.view = 'hole'; return setHole(S.hole + 1, true); }
    if (t.id === 'overviewBtn') { S.view = S.view === 'overview' ? 'hole' : 'overview'; return render(); }
    if (t.id === 'lockBtn') return resumeAuto();
    if (t.id === 'clearLayup') { S.layup = null; return render(); }
    if (ds.score) return bumpScore(ds.score);
    if (ds.pick) { setHole(+ds.pick, false); return; }
    if (ds.cancel) { S.mode = 'normal'; return render(); }
    if (ds.hole) { S.view = 'hole'; setHole(+ds.hole, true); return closeSheet(); }
    if (ds.tee) { S.settings.tee = ds.tee; save('settings', S.settings); S.layup = null; render(); return refreshSheet(); }
    if (ds.open) return openSheet(ds.open);
    if (ds.toggle) {
      if (ds.toggle === 'rules') S.settings.rules = !S.settings.rules;
      if (ds.toggle === 'auto') { var on = !(S.settings.auto && !(S.tracker && S.tracker.locked)); if (on) resumeAuto(); else { S.settings.auto = false; if (S.tracker) S.tracker.locked = true; } }
      save('settings', S.settings); render(); return refreshSheet();
    }
    if (ds.nudge) { nudgeGreen(ds.nudge); return refreshSheet(); }
    if (ds.delclub) { S.clubs.splice(+ds.delclub, 1); save('clubs', S.clubs); render(); return refreshSheet(); }
    if (ds.act) return act(ds.act);
  });
  $('backdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && curSheet) closeSheet();
    if (!curSheet && S.course && document.activeElement === document.body) {
      if (e.key === 'ArrowRight') setHole(S.hole + 1, true); if (e.key === 'ArrowLeft') setHole(S.hole - 1, true);
    }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.club != null) {
      var c = S.clubs[+t.dataset.club]; if (!c) return;
      if (t.dataset.f === 'yd') { var v = parseInt(t.value, 10); if (v > 0 && v < 400) c.yd = v; else t.value = c.yd; } else c.name = t.value.trim().slice(0, 8) || c.name;
      c.def = false; S.clubs.sort(function (a, b) { return b.yd - a.yd; }); save('clubs', S.clubs); render(); refreshSheet();
    }
  });
  function download(name, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function stamp() { return new Date().toISOString().slice(0, 10); }
  function act(a) {
    var h = H();
    if (a === 'refresh-gps') { S.manualXY = null; S.forceTee = false; startGps(); toast('Refreshing GPS…'); return refreshSheet(); }
    if (a === 'place-me') { S.mode = 'place-me'; closeSheet(); return render(); }
    if (a === 'use-tee') { S.manualXY = null; S.forceTee = true; S.layup = null; closeSheet(); toast('Measuring from the ' + S.settings.tee + ' tee'); return render(); }
    if (a === 'pin-green-tap') { S.mode = 'pin-green'; closeSheet(); return render(); }
    if (a === 'pin-tee-tap') { S.mode = 'pin-tee'; closeSheet(); return render(); }
    if (a === 'pin-green-gps' && S.gps.state === 'live') { setOverride('green', [S.gps.lat, S.gps.lon]); render(); return refreshSheet(); }
    if (a === 'pin-tee-gps' && S.gps.state === 'live') { setOverride('tee_' + S.settings.tee, [S.gps.lat, S.gps.lon]); render(); return refreshSheet(); }
    if (a === 'pin-export') return download('caddie-pin-overrides-' + stamp() + '.json', { course: S.raw.slug, exported: new Date().toISOString(), pinOverrides: S.pinOverrides });
    if (a === 'pin-reset-hole') { if (confirm('Reset your edits for hole ' + h.n + '?')) { delete S.pinOverrides[String(h.n)]; save('pinOverrides', S.pinOverrides); rebuild(); render(); refreshSheet(); } return; }
    if (a === 'pin-reset-all') { if (confirm('Reset all pin-drop edits?')) { S.pinOverrides = {}; save('pinOverrides', S.pinOverrides); rebuild(); render(); refreshSheet(); } return; }
    if (a === 'add-club') { S.clubs.push({ name: 'New', yd: 100, def: false }); save('clubs', S.clubs); return refreshSheet(); }
    if (a === 'reset-clubs') { if (confirm('Replace your bag with the default numbers?')) { S.clubs = DEFAULT_CLUBS.map(function (c) { return { name: c[0], yd: c[1], def: true }; }); save('clubs', S.clubs); render(); refreshSheet(); } return; }
    if (a === 'finish-round') {
      if (!S.round || !roundStats(S.round).played) return toast('Enter at least one score first');
      var rd = Object.assign({}, S.round, { finished: new Date().toISOString() }); S.rounds.push(rd); save('rounds', S.rounds);
      S.round = null; save('round', null); render(); toast('Round saved'); return refreshSheet();
    }
    if (a === 'reset-round') { if (confirm('Clear all scores for the current round?')) { S.round = null; save('round', null); render(); refreshSheet(); } return; }
    if (a === 'backup') return download('caddie-backup-' + stamp() + '.json', { app: 'baggar-caddie-golf', version: 1, exported: new Date().toISOString(), clubs: S.clubs, pinOverrides: S.pinOverrides, round: S.round, rounds: S.rounds, settings: S.settings });
    if (a === 'update-check') return checkUpdate();
    if (a === 'restore') { $('fileIn').click(); return; }
  }
  $('fileIn').addEventListener('change', function () {
    var f = this.files[0]; if (!f) return; var rd = new FileReader(), self = this;
    rd.onerror = function () { toast('Could not read that file', 4000); };
    rd.onload = function () {
      var j, err;
      try { j = JSON.parse(rd.result); } catch (e) { toast('Backup rejected: not valid JSON. Nothing was changed.', 4500); return; }
      err = validBackup(j, S.raw && S.raw.bbox);
      if (err) { toast('Backup rejected: ' + err + '. Nothing was changed.', 4500); return; }
      if (!confirm('Replace bag, pin-drop edits and rounds on this phone with this backup?')) return;
      S.clubs = j.clubs; S.pinOverrides = j.pinOverrides; S.round = j.round; S.rounds = j.rounds;
      S.settings = Object.assign({}, j.settings, { tee: String(j.settings.tee).toLowerCase() });
      save('clubs', S.clubs); save('pinOverrides', S.pinOverrides); save('round', S.round); save('rounds', S.rounds); save('settings', S.settings);
      rebuild(); render(); refreshSheet(); toast('Backup restored');
    };
    rd.readAsText(f); self.value = '';
  });
  $('offnote').addEventListener('click', hideOffNote);
  window.addEventListener('resize', scheduleRender);
  window.addEventListener('orientationchange', function () { scheduleRender(); setTimeout(scheduleRender, 250); setTimeout(scheduleRender, 700); });
  window.addEventListener('pageshow', scheduleRender);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleRender);
  if (window.ResizeObserver) new ResizeObserver(scheduleRender).observe($('mapwrap'));
  window.addEventListener('online', function () { S.online = true; Object.keys(S.tiles).forEach(function (k) { if (S.tiles[k].err) delete S.tiles[k]; }); Object.keys(S.naip).forEach(function (k) { if (S.naip[k].err) delete S.naip[k]; }); render(); });
  window.addEventListener('offline', function () { S.online = false; render(); });

  /* ---------- boot ---------- */
  function boot() {
    Promise.all([
      fetch(COURSE_URL).then(function (r) { if (!r.ok) throw new Error('course'); return r.json(); }),
      fetch(ELEV_URL).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
    ]).then(function (res) {
      S.raw = res[0];
      if (!validOverrides(S.pinOverrides, S.raw.bbox)) { S.pinOverrides = {}; save('pinOverrides', {}); }
      if (!isObj(res[1])) res[1] = {};
      S.seed = Object.keys(res[1]).map(function (k) { var p = k.split(','); return [+p[0], +p[1], res[1][k]]; });
      rebuild();
      if (!S.course.holes[S.hole]) S.hole = 1;
      S.tracker.current = S.hole;
      if (!S.clubs) S.clubs = DEFAULT_CLUBS.map(function (c) { return { name: c[0], yd: c[1], def: true }; });
      if (S.round && S.round.course !== S.raw.slug) S.round = null;
      render(); startGps(); prefetchElev();
      /* warm imagery for the whole course so the SW can serve it offline */
      var b = S.raw.bbox; if (navigator.onLine) tilesForBBox(b.minlat - 0.002, b.minlon - 0.003, b.maxlat + 0.002, b.maxlon + 0.003);
    }).catch(function () {
      $('yardage').innerHTML = '<div style="grid-column:1/-1;text-align:center"><b>Course data didn’t load.</b><br><button class="btn btn-primary" onclick="location.reload()">Try again</button></div>';
    });
  }
  initUpdates();
  boot();
})();
