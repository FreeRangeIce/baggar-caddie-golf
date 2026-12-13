/* Baggar Caddie's Golf - math.js
 * Client-side port of /workspace/caddie/caddie.py geometry + caddie math.
 * Coordinates: local meters (x east, y north) around course origin via Proj.
 */
(function (root) {
  'use strict';
  var YD = 1.0936133;

  function Proj(lat0, lon0) {
    this.lat0 = lat0; this.lon0 = lon0;
    var p = lat0 * Math.PI / 180;
    this.my = 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p);
    this.mx = 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p);
  }
  Proj.prototype.xy = function (lat, lon) { return [(lon - this.lon0) * this.mx, (lat - this.lat0) * this.my]; };
  Proj.prototype.ll = function (x, y) { return [this.lat0 + y / this.my, this.lon0 + x / this.mx]; };

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  function mul(a, k) { return [a[0] * k, a[1] * k]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1]; }
  function cross(a, b) { return a[0] * b[1] - a[1] * b[0]; }
  function norm(a) { return Math.hypot(a[0], a[1]); }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  function unit(a) { var n = norm(a); return n > 1e-9 ? [a[0] / n, a[1] / n] : [0, 1]; }
  function y(m) { return m * YD; }

  function segClosest(p, a, b) {
    var ab = sub(b, a), L2 = dot(ab, ab);
    var t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2));
    return { q: add(a, mul(ab, t)), t: t };
  }
  function pointInRing(p, ring) {
    var inside = false, n = ring.length, j = n - 1;
    for (var i = 0; i < n; i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi + 1e-18) + xi) inside = !inside;
      j = i;
    }
    return inside;
  }
  function inPoly(p, poly) {
    if (!pointInRing(p, poly.ring)) return false;
    return !(poly.inner || []).some(function (h) { return pointInRing(p, h); });
  }
  function closestOnPoly(p, poly) {
    var best = 1e18, bq = null, r = poly.ring, n = r.length;
    for (var i = 0; i < n; i++) {
      var s = segClosest(p, r[i], r[(i + 1) % n]), d = dist(p, s.q);
      if (d < best) { best = d; bq = s.q; }
    }
    if (inPoly(p, poly)) return { d: 0, q: p };
    return { d: best, q: bq };
  }
  function ringAreaCentroid(ring) {
    var a = 0, cx = 0, cy = 0, n = ring.length;
    for (var i = 0; i < n; i++) {
      var x0 = ring[i][0], y0 = ring[i][1], x1 = ring[(i + 1) % n][0], y1 = ring[(i + 1) % n][1];
      var c = x0 * y1 - x1 * y0; a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
    }
    if (Math.abs(a) < 1e-9) {
      var sx = 0, sy = 0; ring.forEach(function (p) { sx += p[0]; sy += p[1]; });
      return { area: 0, c: [sx / n, sy / n] };
    }
    return { area: a / 2, c: [cx / (3 * a), cy / (3 * a)] };
  }
  function rayHits(o, u, ring) {
    var ts = [], n = ring.length;
    for (var i = 0; i < n; i++) {
      var a = ring[i], b = ring[(i + 1) % n], e = sub(b, a), den = cross(u, e);
      if (Math.abs(den) < 1e-12) continue;
      var w = sub(a, o), t = cross(w, e) / den, s = cross(w, u) / den;
      if (s >= -1e-9 && s <= 1 + 1e-9) ts.push(t);
    }
    return ts;
  }
  function polylineLen(line) { var s = 0; for (var i = 0; i < line.length - 1; i++) s += dist(line[i], line[i + 1]); return s; }
  function projectOnLine(line, p) {
    var best = null, acc = 0;
    for (var i = 0; i < line.length - 1; i++) {
      var a = line[i], b = line[i + 1], sc = segClosest(p, a, b), d = dist(p, sc.q);
      if (!best || d < best.d) {
        var sgn = cross(unit(sub(b, a)), sub(p, sc.q));
        best = { s: acc + sc.t * dist(a, b), d: d, lat: sgn >= 0 ? d : -d, q: sc.q, seg: i };
      }
      acc += dist(a, b);
    }
    return best;
  }
  function lineAt(line, s) {
    var acc = 0;
    for (var i = 0; i < line.length - 1; i++) {
      var L = dist(line[i], line[i + 1]);
      if (acc + L >= s) { var t = L ? (s - acc) / L : 0; return add(line[i], mul(sub(line[i + 1], line[i]), t)); }
      acc += L;
    }
    return line[line.length - 1];
  }

  /* ---------- course model ---------- */
  function mkPoly(f, P, key) {
    var ring = f.ring.map(function (p) { return P.xy(p[0], p[1]); });
    var ac = ringAreaCentroid(ring);
    return {
      id: f.id, cat: key, ring: ring, inner: (f.inner || []).map(function (r) { return r.map(function (p) { return P.xy(p[0], p[1]); }); }),
      extra: (f.extra_outer || []).map(function (r) { return r.map(function (p) { return P.xy(p[0], p[1]); }); }),
      c: ac.c, area: Math.abs(ac.area), kind: f.kind || null, tee: f.tee || null,
      name: (f.osm_tags && f.osm_tags.name) || null, traced: String(f.id).indexOf('sat/') === 0
    };
  }
  function translatePoly(poly, newC) {
    var d = sub(newC, poly.c);
    var o = Object.assign({}, poly);
    o.ring = poly.ring.map(function (p) { return add(p, d); });
    o.inner = poly.inner.map(function (r) { return r.map(function (p) { return add(p, d); }); });
    o.c = newC.slice(); o.overridden = true;
    return o;
  }

  /* overrides: { "6": { green:[lat,lon], tee_white:[lat,lon] } } */
  function buildCourse(d, overrides) {
    overrides = overrides || {};
    var P = new Proj(d.origin[0], d.origin[1]);
    var F = d.features, fx = {}, byId = {};
    ['greens', 'tees', 'fairways', 'bunkers', 'water', 'rough'].forEach(function (k) {
      fx[k] = (F[k] || []).filter(function (f) { return f.ring; }).map(function (f) { var p = mkPoly(f, P, k); byId[p.id] = p; return p; });
    });
    var waterways = (F.waterways || []).filter(function (f) { return f.line; }).map(function (f) { return f.line.map(function (p) { return P.xy(p[0], p[1]); }); });
    var cartpaths = (F.cartpaths || []).filter(function (f) { return f.line; }).map(function (f) { return f.line.map(function (p) { return P.xy(p[0], p[1]); }); });
    var sc = d.scorecard || {};
    var holes = {};
    Object.keys(d.holes).forEach(function (k) {
      var h = d.holes[k]; if (!h.mapped) return;
      var n = parseInt(k, 10), hf = h.features || {}, ov = overrides[k] || {};
      var greens = (hf.greens || []).map(function (i) { return byId[i]; }).filter(Boolean);
      var green = greens[0] || null;
      if (green && ov.green) {
        green = translatePoly(green, P.xy(ov.green[0], ov.green[1]));
        fx.greens = fx.greens.map(function (g) { return g.id === green.id ? green : g; });
      }
      var tees = {};
      (hf.tees || []).forEach(function (i) {
        var t = byId[i]; if (!t) return;
        var key = t.tee || 'tee';
        if (!tees[key]) {
          var o = ov['tee_' + key];
          tees[key] = o ? translatePoly(t, P.xy(o[0], o[1])) : t;
        }
      });
      var list = function (key) { return (hf[key] || []).map(function (i) { return byId[i]; }).filter(Boolean); };
      holes[n] = {
        n: n, line: h.line.map(function (p) { return P.xy(p[0], p[1]); }), green: green, tees: tees,
        bunkers: list('bunkers'), water: list('water'), fairways: list('fairways'),
        par: sc.par ? sc.par[n - 1] : (h.par_osm || null),
        hcpM: sc.handicap_men ? sc.handicap_men[n - 1] : null,
        hcpW: sc.handicap_women ? sc.handicap_women[n - 1] : null,
        traced: h.source === 'satellite+routing' || (green && green.traced),
        source: h.source || 'osm', overridden: !!(ov.green || Object.keys(ov).some(function (x) { return x.indexOf('tee_') === 0; }))
      };
    });
    return {
      d: d, P: P, fx: fx, holes: holes, byId: byId, waterways: waterways, cartpaths: cartpaths,
      boundary: { ring: d.boundary.map(function (p) { return P.xy(p[0], p[1]); }), inner: [] },
      sc: sc, name: d.name
    };
  }

  function teeFor(h, want) {
    var tees = h.tees;
    if (want) {
      var w = want.toLowerCase();
      for (var k in tees) if (k.toLowerCase() === w || k.toLowerCase().indexOf(w) === 0) return { label: k, poly: tees[k] };
    }
    if (tees.white) return { label: 'white', poly: tees.white };
    var ks = Object.keys(tees); if (ks.length) return { label: ks[0], poly: tees[ks[0]] };
    return { label: null, poly: null };
  }

  function lieAt(course, p) {
    var order = [['bunkers', 'bunker'], ['water', 'water'], ['greens', 'green'], ['tees', 'tee'], ['fairways', 'fairway']];
    for (var i = 0; i < order.length; i++) {
      var list = course.fx[order[i][0]];
      for (var j = 0; j < list.length; j++) {
        var poly = list[j];
        if (inPoly(p, poly) || poly.extra.some(function (r) { return pointInRing(p, r); })) return { lie: order[i][1], poly: poly };
      }
    }
    return { lie: 'rough', poly: null };
  }

  /* ---------- caddie math ---------- */
  function greenFmb(o, green) {
    var c = green.c, u = unit(sub(c, o)), mid = dist(o, c), ts = rayHits(o, u, green.ring), front, back;
    if (ts.length >= 2) { front = Math.min.apply(null, ts); back = Math.max.apply(null, ts); if (front < 0) front = 0; }
    else { var pr = green.ring.map(function (p) { return dot(sub(p, o), u); }); front = Math.min.apply(null, pr); back = Math.max.apply(null, pr); }
    return { front: y(front), middle: y(mid), back: y(back) };
  }

  function hazardReport(o, gc, haz, kind) {
    var g = unit(sub(gc, o)), L = dist(o, gc), ring = haz.ring;
    var along = ring.map(function (p) { return dot(sub(p, o), g); });
    if (Math.max.apply(null, along) < 1 || Math.min.apply(null, along) > L + 40) return null;
    var u = unit(sub(haz.c, o)), ts = rayHits(o, u, ring), reach, carry;
    if (ts.length >= 2 && Math.max.apply(null, ts) > 0) {
      var pos = ts.filter(function (t) { return t > -1e-9; });
      reach = Math.max(0, pos.length ? Math.min.apply(null, pos) : 0);
      carry = Math.max.apply(null, ts);
    } else {
      reach = closestOnPoly(o, haz).d;
      carry = Math.max.apply(null, ring.map(function (p) { return dist(o, p); }));
    }
    if (inPoly(o, haz)) reach = 0;
    var lats = ring.map(function (p) { return cross(g, sub(p, o)); });
    var gts = rayHits(o, g, ring);
    var crosses = gts.length >= 2 && Math.min.apply(null, gts) <= L && Math.max.apply(null, gts) >= 0;
    var side, off;
    if (crosses) { side = 'center'; off = 0; }
    else {
      var near = lats.reduce(function (a, b) { return Math.abs(b) < Math.abs(a) ? b : a; });
      side = near > 0 ? 'left' : 'right'; off = Math.abs(near);
    }
    return {
      type: kind, id: haz.id, name: haz.name, subtype: haz.kind, reach_yd: Math.round(y(reach)), carry_yd: Math.round(y(carry)),
      side: side, offset_yd: Math.round(y(off)), greenside: closestOnPoly(gc, haz).d < 25
    };
  }

  function holeHazards(h, o) {
    var gc = h.green.c, out = [];
    [['bunker', h.bunkers], ['water', h.water]].forEach(function (pair) {
      pair[1].forEach(function (hz) { var r = hazardReport(o, gc, hz, pair[0]); if (r) out.push(r); });
    });
    out.sort(function (a, b) { return a.reach_yd - b.reach_yd || a.carry_yd - b.carry_yd; });
    return out;
  }

  function routePoints(h, o) {
    var line = h.line, s0 = projectOnLine(line, o).s, pts = [o], acc = 0;
    for (var i = 0; i < line.length; i++) {
      if (i > 0) acc += dist(line[i - 1], line[i]);
      if (acc > s0 + 1 && dist(line[i], h.green.c) > 5) pts.push(line[i]);
    }
    pts.push(h.green.c);
    return pts;
  }
  /* caddie.py landing_point: circle of radius shot_m around o intersected with route */
  function landingPoint(h, o, shotM) {
    var pts = routePoints(h, o);
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      if (dist(b, o) >= shotM) {
        var dd = sub(b, a), w = sub(a, o), A = dot(dd, dd), B = 2 * dot(w, dd), C = dot(w, w) - shotM * shotM;
        var disc = B * B - 4 * A * C;
        var t = A > 1e-12 ? (-B + Math.sqrt(Math.max(0, disc))) / (2 * A) : 1;
        t = Math.max(0, Math.min(1, t));
        return { p: add(a, mul(dd, t)), reaches: false };
      }
    }
    return { p: pts[pts.length - 1], reaches: true };
  }

  function nearbyHazards(course, p, forward, radiusYd) {
    radiusYd = radiusYd || 20;
    var out = [], f = unit(forward), r = [f[1], -f[0]];
    [['bunker', 'bunkers'], ['water', 'water']].forEach(function (pair) {
      course.fx[pair[1]].forEach(function (hz) {
        var cp = closestOnPoly(p, hz), d = cp.d;
        if (y(d) <= radiusYd) {
          var v = sub(cp.q, p), fw = dot(v, f), lt = dot(v, r), where;
          if (d < 0.5) where = 'inside';
          else if (Math.abs(fw) > 1.5 * Math.abs(lt)) {
            where = fw > 0 ? 'long' : 'short';
            if (Math.abs(lt) > 0.35 * Math.abs(fw)) where += lt > 0 ? '-right' : '-left';
          } else if (Math.abs(lt) > 1.5 * Math.abs(fw)) where = lt > 0 ? 'right' : 'left';
          else where = (fw > 0 ? 'long' : 'short') + (lt > 0 ? '-right' : '-left');
          out.push({ type: pair[0], subtype: hz.kind, id: hz.id, distance_yd: Math.round(y(d)), where: where });
        }
      });
    });
    out.sort(function (a, b) { return a.distance_yd - b.distance_yd; });
    return out;
  }

  function matchClub(yd, clubs) {
    if (!clubs || !clubs.length || !(yd > 0)) return null;
    var best = null;
    clubs.forEach(function (c) { if (c.yd > 0 && (!best || Math.abs(c.yd - yd) < Math.abs(best.yd - yd))) best = c; });
    if (!best) return null;
    var maxYd = Math.max.apply(null, clubs.map(function (c) { return c.yd; }));
    if (yd > maxYd + 25) return null; /* past the longest club: show yardage only */
    return best;
  }

  /* layup to an arbitrary point p (tapped / dragged) */
  function layupSplit(course, h, o, p, clubs) {
    var leg1 = y(dist(o, p)), fmb = greenFmb(p, h.green), lie = lieAt(course, p).lie;
    return {
      leg1_yd: Math.round(leg1), lie: lie,
      remaining: { front: Math.round(fmb.front), middle: Math.round(fmb.middle), back: Math.round(fmb.back) },
      hazards: nearbyHazards(course, p, sub(h.green.c, p), 20),
      club1: matchClub(leg1, clubs), club2: matchClub(fmb.middle, clubs)
    };
  }

  /* layup by shot distance along route (caddie.py compute_layup parity) */
  function layupByYards(course, h, o, shotYd) {
    var lp = landingPoint(h, o, shotYd / YD), fmb = greenFmb(lp.p, h.green), first = greenFmb(o, h.green);
    var ll = course.P.ll(lp.p[0], lp.p[1]);
    return {
      p: lp.p, reaches_green: lp.reaches, to_green_middle_from_origin: Math.round(first.middle),
      landing: { lat: +ll[0].toFixed(7), lon: +ll[1].toFixed(7), lie: lieAt(course, lp.p).lie, distance_from_origin_yd: Math.round(y(dist(o, lp.p))) },
      remaining: { front: Math.round(fmb.front), middle: Math.round(fmb.middle), back: Math.round(fmb.back) },
      hazards_within_20yd: nearbyHazards(course, lp.p, sub(h.green.c, lp.p))
    };
  }

  function playsLike(startFt, greenFt, middleYd) {
    if (startFt == null || greenFt == null) return { ok: false };
    var diff = greenFt - startFt, adj = diff / 3;
    return { ok: true, start_ft: startFt, green_ft: greenFt, diff_ft: Math.round(diff), adj_yd: Math.round(adj), plays_yd: Math.round(middleYd + adj) };
  }

  /* dogleg: corner vertices ahead of o where the hole line bends > 15 deg */
  function dogleg(h, o) {
    var line = h.line; if (line.length < 3) return null;
    var pr = projectOnLine(line, o), acc = 0, corners = [];
    for (var i = 1; i < line.length - 1; i++) {
      acc += dist(line[i - 1], line[i]);
      var a = unit(sub(line[i], line[i - 1])), b = unit(sub(line[i + 1], line[i]));
      var ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI;
      if (ang > 15 && acc > pr.s + 5) corners.push({ p: line[i], ang: ang, side: cross(a, b) > 0 ? 'left' : 'right' });
    }
    if (!corners.length) return null;
    var c = corners[0];
    /* only a real dogleg: corner sits well off the straight line to the green */
    var straight = sub(h.green.c, o), off = Math.abs(cross(unit(straight), sub(c.p, o)));
    if (off < 15) return null;
    if (y(dist(o, c.p) + dist(c.p, h.green.c) - dist(o, h.green.c)) < 10) return null;
    var toCorner = y(dist(o, c.p)), cornerToGreen = y(dist(c.p, h.green.c));
    return { p: c.p, angle: Math.round(c.ang), side: c.side, to_corner_yd: Math.round(toCorner), corner_to_green_yd: Math.round(cornerToGreen),
      via_corner_yd: Math.round(toCorner + cornerToGreen), straight_yd: Math.round(y(dist(o, h.green.c))) };
  }

  /* ---------- hole detection ---------- */
  function holeDistances(course, p) {
    var out = [];
    Object.keys(course.holes).forEach(function (k) {
      var h = course.holes[k], pr = projectOnLine(h.line, p), d = pr.d;
      if (h.green && inPoly(p, h.green)) d = 0;
      var t = teeFor(h, null).poly; if (t && inPoly(p, t)) d = 0;
      out.push({ n: h.n, d_yd: y(d), side: pr.lat > 0 ? 'left' : 'right' });
    });
    out.sort(function (a, b) { return a.d_yd - b.d_yd; });
    return out;
  }

  /* HoleTracker: hysteresis + manual lock + ambiguity */
  function HoleTracker(course) { this.course = course; this.current = null; this.locked = false; }
  HoleTracker.prototype.update = function (p) {
    var c = this.course, ds = holeDistances(c, p), onCourse = inPoly(p, c.boundary), best = ds[0];
    var res = { hole: this.current, ambiguous: null, offCourse: false, distances: ds, onCourse: onCourse };
    if (!best || !(best.d_yd <= 120 || (onCourse && best.d_yd <= 200))) { res.offCourse = true; return res; }
    if (this.locked) return res;
    var self = this, cur = ds.filter(function (x) { return x.n === self.current; })[0];
    // stay on current hole while within 25 yd of its line, or within 10 yd of the best line
    if (cur && (cur.d_yd <= 25 || cur.d_yd - best.d_yd <= 10)) { res.hole = this.current; return res; }
    var second = ds[1];
    if (second && Math.abs(second.d_yd - best.d_yd) < 15 && best.d_yd < 60) {
      // tie-break toward the next hole in sequence if it is one of the two
      if (this.current && (best.n === this.current + 1 || second.n === this.current + 1)) {
        this.current = this.current + 1; res.hole = this.current; return res;
      }
      res.ambiguous = [Math.min(best.n, second.n), Math.max(best.n, second.n)];
      res.hole = this.current; return res;
    }
    this.current = best.n; res.hole = best.n; return res;
  };

  var M = {
    YD: YD, Proj: Proj, sub: sub, add: add, mul: mul, dot: dot, cross: cross, norm: norm, dist: dist, unit: unit, yd: y,
    pointInRing: pointInRing, inPoly: inPoly, closestOnPoly: closestOnPoly, ringAreaCentroid: ringAreaCentroid, rayHits: rayHits,
    polylineLen: polylineLen, projectOnLine: projectOnLine, lineAt: lineAt,
    buildCourse: buildCourse, teeFor: teeFor, lieAt: lieAt, greenFmb: greenFmb, hazardReport: hazardReport, holeHazards: holeHazards,
    routePoints: routePoints, landingPoint: landingPoint, nearbyHazards: nearbyHazards, matchClub: matchClub,
    layupSplit: layupSplit, layupByYards: layupByYards, playsLike: playsLike, dogleg: dogleg,
    holeDistances: holeDistances, HoleTracker: HoleTracker
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = M; else root.CaddieMath = M;
})(this);
