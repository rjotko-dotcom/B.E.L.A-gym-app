/* The season as a survey map.

   One seed makes one mountain: a height field, its contour lines, and a trail
   that switchbacks up it at a steady grade. The trail has a step for every
   day, each leg is a week, and each turn holds a camp. The ground is drawn
   once per camera into an offscreen canvas; only the marks are drawn live. */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const METRES_PER_WEEK = 84;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  /* ---------- the ground ---------- */

  function rng(seed) {
    let a = (seed | 0) ^ 0x9e3779b9;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Gradient noise, about -1..1.
  function makeNoise(rand) {
    const p = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
    const src = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; const t = src[i]; src[i] = src[j]; src[j] = t; }
    for (let i = 0; i < 256; i++) {
      p[i] = p[i + 256] = src[i];
      const a = rand() * TAU; gx[i] = Math.cos(a); gy[i] = Math.sin(a);
    }
    return function (x, y) {
      const fx = Math.floor(x), fy = Math.floor(y), X = fx & 255, Y = fy & 255;
      const u = x - fx, v = y - fy;
      const a = p[p[X] + Y], b = p[p[X + 1] + Y], c = p[p[X] + Y + 1], d = p[p[X + 1] + Y + 1];
      const su = u * u * u * (u * (u * 6 - 15) + 10), sv = v * v * v * (v * (v * 6 - 15) + 10);
      return 1.5 * lerp(
        lerp(gx[a] * u + gy[a] * v, gx[b] * (u - 1) + gy[b] * v, su),
        lerp(gx[c] * u + gy[c] * (v - 1), gx[d] * (u - 1) + gy[d] * (v - 1), su), sv);
    };
  }

  // World units: the summit is 0,0 and the trail starts near 0,1.
  const X0 = -1.7, Y0 = -0.8, STEP = 0.021, NX = 163, NY = 120;

  function buildWorld(seed, weeks) {
    const rand = rng(seed * 7919 + 17);
    const noise = makeNoise(rand);
    const p3 = rand() * TAU, p5 = rand() * TAU, side = rand() < 0.5 ? -1 : 1;
    // Two lesser tops, kept off the trail's own flank.
    const tops = [
      { x: side * lerp(0.56, 0.66, rand()), y: lerp(0.08, 0.28, rand()), s: 0.15, a: 0.30 },
      { x: -side * lerp(0.62, 0.72, rand()), y: lerp(0.5, 0.72, rand()), s: 0.13, a: 0.24 },
      { x: -side * lerp(0.75, 0.95, rand()), y: lerp(-0.45, -0.2, rand()), s: 0.2, a: 0.3 },
      { x: side * 1.2, y: lerp(0.6, 1.1, rand()), s: 0.22, a: 0.34 },
    ];
    const H = new Float32Array(NX * NY);
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const x = X0 + i * STEP, y = Y0 + j * STEP;
        // Warping the plane first is what bends the rings into spurs and gullies.
        const wx = x + 0.10 * noise(x * 2.1 + 9, y * 2.1), wy = y + 0.10 * noise(x * 2.1, y * 2.1 + 31);
        const near = smooth(0, 0.26, Math.hypot(x, y));
        const mx = lerp(x, wx, near), my = lerp(y, wy, near);
        const d = Math.hypot(mx, my), th = Math.atan2(my, mx);
        const spur = 1 + near * (0.13 * Math.cos(3 * th + p3) + 0.07 * Math.cos(5 * th + p5));
        let h = -Math.pow(d * spur * (1 + 0.16 * mx * mx), 0.92);
        const ridge = 1 - Math.abs(noise(x * 2.7 + 50, y * 2.7 + 50)) * 2;
        h += near * (0.055 * ridge + 0.05 * noise(x * 5.2, y * 5.2 + 70) + 0.018 * noise(x * 11, y * 11 + 5));
        for (const t of tops) {
          const q = ((x - t.x) * (x - t.x) + (y - t.y) * (y - t.y)) / (t.s * t.s);
          if (q < 9) h += t.a * Math.exp(-q);
        }
        H[j * NX + i] = h;
      }
    }
    const sample = (F, x, y) => {
      const u = clamp((x - X0) / STEP, 0, NX - 1.001), v = clamp((y - Y0) / STEP, 0, NY - 1.001);
      const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * NX + i;
      return (F[k] * (1 - a) + F[k + 1] * a) * (1 - b) + (F[k + NX] * (1 - a) + F[k + NX + 1] * a) * b;
    };

    // Where each camp sits on the way up, and the height there. Renaming those
    // heights so that a week is always 84 m keeps the figures honest: every
    // week owns the same number of contour lines.
    const rad = [], hs = [];
    // The last leg gets room to itself: seven steps still have to fit up there.
    for (let w = 0; w < weeks; w++) rad.push(lerp(0.99, 0.195, w / (weeks - 1)));
    rad.push(0);
    rad.forEach((r) => {
      let s = 0; for (let k = -2; k <= 2; k++) s += sample(H, Math.sin(k * 0.13) * r, Math.cos(k * 0.13) * r);
      hs.push(s / 5);
    });
    for (let w = 1; w <= weeks; w++) hs[w] = Math.max(hs[w], hs[w - 1] + 0.012);
    hs[weeks] = Math.max(hs[weeks], sample(H, 0, 0));
    const total = weeks * METRES_PER_WEEK;
    const lowSlope = (hs[2] - hs[0]) / 2;
    const toE = (h) => {
      if (h <= hs[0]) return (h - hs[0]) / lowSlope * METRES_PER_WEEK;
      for (let w = 1; w <= weeks; w++) if (h <= hs[w]) return (w - 1 + (h - hs[w - 1]) / (hs[w] - hs[w - 1])) * METRES_PER_WEEK;
      return total;
    };
    const E = new Float32Array(NX * NY);
    for (let k = 0; k < E.length; k++) E[k] = toE(H[k]);
    const elev = (x, y) => sample(E, x, y);

    /* The trail: the angle swings across the flank, the elevation climbs
       steadily, and the ground itself decides how far out that lands. */
    const PER = 48, start = rand() < 0.5 ? -1 : 1;
    let pts = [];
    const swing = (r) => Math.min(1.12, Math.asin(clamp(lerp(0.15, 0.43, Math.pow(r, 0.9)) / Math.max(r, 0.08), 0, 0.92)));
    for (let w = 0; w < weeks; w++) {
      const dir = w % 2 ? -start : start, gap = rad[w] - rad[w + 1];
      if (w === weeks - 1) {
        // The summit leg: across below the top, then round and up onto it.
        const p = [-dir * Math.sin(swing(rad[w])) * rad[w], Math.cos(swing(rad[w])) * rad[w]];
        for (let k = 0; k <= PER; k++) {
          const t = k / PER, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t;
          pts.push([a * p[0] - b * dir * 0.07 + c * dir * 0.27, a * p[1] + b * 0.165 + c * 0.18]);
        }
        break;
      }
      for (let k = 0; k < PER; k++) {
        const t = k / PER;
        // Most of the climbing happens at the turns, so the legs stay apart.
        const up = t + 0.13 * Math.sin(TAU * t), rl = lerp(rad[w], rad[w + 1], up), target = (w + up) * METRES_PER_WEEK;
        const sw = lerp(t * 2 - 1, -Math.cos(Math.PI * t), 0.55);
        const th = dir * sw * swing(rl);
        const sx = Math.sin(th), cy = Math.cos(th);
        let r = rl, best = 1e9;
        for (let q = -28; q <= 28; q++) {
          const rr = rl + q / 28 * gap * 0.75;
          if (rr < 0) continue;
          const miss = Math.abs(elev(sx * rr, cy * rr) - target) + Math.abs(q) * 0.9;
          if (miss < best) { best = miss; r = rr; }
        }
        pts.push([sx * r, cy * r]);
      }
    }
    pts[pts.length - 1] = [0, 0];
    for (let pass = 0; pass < 20; pass++) {
      const q = pts.map((p) => p.slice());
      for (let k = 1; k < pts.length - 1; k++) for (let c = 0; c < 2; c++) q[k][c] = (pts[k - 1][c] + 2 * pts[k][c] + pts[k + 1][c]) / 4;
      pts = q;
    }
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const at = (s) => {
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
      const t = clamp((s - cum[lo]) / (cum[hi] - cum[lo] || 1), 0, 1);
      return { x: lerp(pts[lo][0], pts[hi][0], t), y: lerp(pts[lo][1], pts[hi][1], t), s };
    };
    const days = [], camps = [];
    for (let w = 0; w < weeks; w++) {
      const a = cum[w * PER], b = cum[(w + 1) * PER];
      for (let d = 0; d < 7; d++) days.push(at(lerp(a, b, (d + 0.45) / (w === weeks - 1 ? 7.9 : 7.25))));
      const c = at(b), dir = w % 2 ? -start : start;
      camps.push({ x: c.x, y: c.y, s: b, side: dir });
    }

    /* Contours: marching squares, segments joined end to end by the grid edge
       they cross, so every line is one smooth stroke rather than confetti. */
    const interval = (weeks <= 5 ? 10 : 20) / 2;
    const segs = new Map();
    const V = NX * NY; // edge ids: horizontal k, vertical k + V
    let into = null, intoN = NaN;
    const link = (lv, a, b) => {
      if (lv !== intoN) { into = segs.get(lv); if (!into) segs.set(lv, (into = [])); intoN = lv; }
      into.push(a, b);
    };
    for (let j = 0; j < NY - 1; j++) {
      for (let i = 0; i < NX - 1; i++) {
        const k = j * NX + i, a = E[k], b = E[k + 1], c = E[k + NX + 1], d = E[k + NX];
        const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
        // The tiny offset keeps a line from passing exactly through a grid point.
        for (let n = Math.ceil((lo - 0.003) / interval); n * interval + 0.003 < hi; n++) {
          const L = n * interval + 0.003;
          if (L <= lo) continue;
          const cs = (a > L ? 1 : 0) | (b > L ? 2 : 0) | (c > L ? 4 : 0) | (d > L ? 8 : 0);
          const T = k, R = k + 1 + V, B = k + NX, W = k + V;
          switch (cs) {
            case 1: case 14: link(n, W, T); break;
            case 2: case 13: link(n, T, R); break;
            case 4: case 11: link(n, R, B); break;
            case 8: case 7: link(n, B, W); break;
            case 3: case 12: link(n, W, R); break;
            case 6: case 9: link(n, T, B); break;
            case 5: link(n, W, B); link(n, T, R); break;
            case 10: link(n, W, T); link(n, B, R); break;
          }
        }
      }
    }
    // An edge is crossed once by a level and shared by two cells, so it has at
    // most two neighbours: two flat arrays, wiped after each level.
    const lines = [], na = new Int32Array(2 * V).fill(-1), nb = new Int32Array(2 * V).fill(-1), seen = new Uint8Array(2 * V);
    segs.forEach((q, n) => {
      const tie = (a, b) => { if (na[a] < 0) na[a] = b; else nb[a] = b; };
      for (let i = 0; i < q.length; i += 2) { tie(q[i], q[i + 1]); tie(q[i + 1], q[i]); }
      const L = n * interval + 0.003;
      const point = (id) => {
        const vert = id >= V, k = vert ? id - V : id, i = k % NX, j = (k / NX) | 0;
        const p = E[k], q = E[vert ? k + NX : k + 1], t = clamp((L - p) / (q - p || 1e-6), 0, 1);
        return vert ? [X0 + i * STEP, Y0 + (j + t) * STEP] : [X0 + (i + t) * STEP, Y0 + j * STEP];
      };
      const walk = (from) => {
        const out = [from]; seen[from] = 1;
        for (let cur = from; ;) {
          const a = na[cur], b = nb[cur], nx = a >= 0 && !seen[a] ? a : b >= 0 && !seen[b] ? b : -1;
          if (nx < 0) return { ids: out, closed: out.length > 2 && (a === from || b === from) };
          seen[nx] = 1; out.push(nx); cur = nx;
        }
      };
      const runs = [];
      q.forEach((id) => { if (nb[id] < 0 && !seen[id]) runs.push(walk(id)); });
      q.forEach((id) => { if (!seen[id]) runs.push(walk(id)); });
      q.forEach((id) => { na[id] = nb[id] = -1; seen[id] = 0; });
      runs.forEach((run) => {
        if (run.ids.length < 8) return; // specks read as dirt
        let p = run.ids.map(point);
        const N = p.length;
        for (let pass = 0; pass < 1; pass++) {
          p = p.map((c, k) => {
            if (!run.closed && (k === 0 || k === N - 1)) return c;
            const a = p[(k + N - 1) % N], b = p[(k + 1) % N];
            return [(a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4];
          });
        }
        const bb = [9, 9, -9, -9];
        p.forEach((c) => { bb[0] = Math.min(bb[0], c[0]); bb[1] = Math.min(bb[1], c[1]); bb[2] = Math.max(bb[2], c[0]); bb[3] = Math.max(bb[3], c[1]); });
        lines.push({ n, e: n * interval, p, closed: run.closed, bb });
      });
    });
    lines.sort((a, b) => a.n - b.n);

    // Spot heights on the lesser tops: the highest grid point near each.
    const spots = tops.map((t) => {
      let best = -1e9, at2 = null;
      for (let q = 0; q < 400; q++) {
        const x = t.x + ((q % 20) - 10) * 0.02, y = t.y + (((q / 20) | 0) - 10) * 0.02, v = elev(x, y);
        if (v > best) { best = v; at2 = { x, y, e: v }; }
      }
      return at2;
    }).filter((s) => s.e > 30);

    return { seed, weeks, total, interval, E, elev, lines, trail: pts, cum, per: PER, at, days, camps, spots };
  }

  // The app rebuilds its page on every action, so the ground outlives a mount.
  const worlds = new Map(), layers = new Map();
  const remember = (map, key, make, max) => {
    let v = map.get(key);
    if (v) map.delete(key); else v = make();
    map.set(key, v);
    while (map.size > max) map.delete(map.keys().next().value);
    return v;
  };
  const world = (seed, weeks) => remember(worlds, seed + ':' + weeks, () => buildWorld(seed | 0, weeks), 3);

  /* ---------- colour ---------- */

  let probe = null;
  function rgb(str) {
    if (!probe) { const c = document.createElement('canvas'); c.width = c.height = 1; probe = c.getContext('2d', { willReadFrequently: true }); }
    probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#888'; probe.fillStyle = str; probe.fillRect(0, 0, 1, 1);
    return Array.from(probe.getImageData(0, 0, 1, 1).data).slice(0, 3);
  }
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  // The gaps round the marks must match whatever the map is lying on.
  function surface(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const m = /^rgba?\(([^)]+)\)/.exec(getComputedStyle(n).backgroundColor), v = m && m[1].split(/[ ,/]+/).map(Number);
      if (v && (v[3] === undefined || v[3] > 0.9)) return v.slice(0, 3);
    }
    return null;
  }
  function readColours(el) {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, f) => rgb((cs.getPropertyValue(n) || '').trim() || f);
    const page = surface(el) || v('--page', '#000');
    const o = { page, ink: v('--ink-1', '#f5f5f4'), ink2: v('--ink-2', '#b3b3ae'), muted: v('--ink-muted', '#7c7c77'), done: v('--done', '#34c759') };
    o.light = page[0] + page[1] + page[2] > 380;
    o.key = [o.page, o.ink, o.done].join('|');
    return o;
  }
  // The poster is always the dark sheet, whatever the app is wearing.
  const DARK = { page: [0, 0, 0], ink: [245, 245, 244], ink2: [179, 179, 174], muted: [124, 124, 119], done: [134, 239, 172], light: false, key: 'poster' };
  const FONT = '"Inter", system-ui, sans-serif';

  /* ---------- the data, tidied ---------- */

  function readData(data) {
    const d = data || {};
    const weeks = clamp(Math.round(d.weeks || (d.days ? d.days.length / 7 : 12)) || 12, 2, 26);
    const days = (d.days || []).slice(0, weeks * 7);
    let today = typeof d.today === 'number' ? d.today : days.findIndex((x) => x.state === 'today');
    if (today >= weeks * 7) today = -1;
    const camps = d.camps || [];
    const walked = days.filter((x) => x.state === 'past').length;
    const over = days.length > 0 && walked >= weeks * 7;
    const idx = today >= 0 ? today : over ? weeks * 7 - 1 : 0;
    // How each week went, for the ink: null until there is something behind it.
    const ink = [];
    for (let w = 0; w < weeks; w++) {
      const part = days.slice(w * 7, w * 7 + 7).filter((x) => x.state !== 'future');
      const vals = part.filter((x) => x.state === 'past' || x.value).map((x) => x.value || 0);
      const c = camps[w];
      const finished = part.length === 7 && (w * 7 + 6 < today || over);
      ink.push(!vals.length ? null : { v: vals.reduce((a, b) => a + b, 0) / vals.length, finished: finished || !!(c && c.reached && today === w * 7 + 6), upto: (w + part.length / 7) * METRES_PER_WEEK });
    }
    return { seed: (d.seed | 0) || 1, weeks, days, camps, today, over, idx, ink,
      week: clamp(typeof d.week === 'number' ? d.week : Math.floor(idx / 7), 0, weeks - 1),
      view: d.view === 'full' ? 'full' : d.view === 'week' ? 'week' : null };
  }

  /* ---------- cameras ---------- */

  function camera(W, view, week, w, h, pad) {
    let pts;
    if (view === 'full') pts = W.trail;
    else {
      const a = W.per * week;
      pts = W.trail.slice(a, a + W.per + 1);
    }
    let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
    pts.forEach((p) => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    const P = pad || (view === 'full' ? { t: 44, b: 26, x: 34 } : { t: 72, b: 62, x: 46 });
    let s = Math.min((w - 2 * P.x) / (x1 - x0), (h - P.t - P.b) / (y1 - y0));
    s = clamp(s, Math.max(w / 3.3, h / 2.35), Math.max(900, w * 2.4));
    let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + (P.b - P.t) / 2 / s;
    // Never look past the edge of the sheet.
    cx = clamp(cx, X0 + w / 2 / s + 0.02, X0 + (NX - 1) * STEP - w / 2 / s - 0.02);
    cy = clamp(cy, Y0 + h / 2 / s + 0.02, Y0 + (NY - 1) * STEP - h / 2 / s - 0.02);
    return { cx, cy, s, w, h, zoom: s / (h * 0.78), z: view === 'full' ? 0 : 1 };
  }
  const sx = (c, x) => (x - c.cx) * c.s + c.w / 2;
  const sy = (c, y) => (y - c.cy) * c.s + c.h / 2;
  function between(a, b, t) {
    const s = a.s * Math.pow(b.s / a.s, t);
    const u = Math.abs(a.s - b.s) < 1e-3 ? t : (1 / s - 1 / a.s) / (1 / b.s - 1 / a.s);
    return { cx: lerp(a.cx, b.cx, u), cy: lerp(a.cy, b.cy, u), s, w: b.w, h: b.h, zoom: lerp(a.zoom, b.zoom, t), z: lerp(a.z, b.z, t) };
  }

  /* ---------- drawing the ground ---------- */

  function trace(g, c, line) {
    const p = line.p, N = p.length, X = (k) => sx(c, p[k][0]), Y = (k) => sy(c, p[k][1]);
    const m = 12, bb = line.bb;
    if (sx(c, bb[0]) < -m || sy(c, bb[1]) < -m || sx(c, bb[2]) > c.w + m || sy(c, bb[3]) > c.h + m) {
      // Runs off the sheet: lift the pen for the part nobody sees.
      let down = false;
      for (let k = 0, e = line.closed ? N : N - 1; k < e; k++) {
        const n = (k + 1) % N, x = X(k), y = Y(k), u = X(n), v = Y(n);
        const off = (x < -m && u < -m) || (y < -m && v < -m) || (x > c.w + m && u > c.w + m) || (y > c.h + m && v > c.h + m);
        if (off) { down = false; continue; }
        if (!down) { g.moveTo(x, y); down = true; }
        g.quadraticCurveTo(x, y, (x + u) / 2, (y + v) / 2);
      }
      return;
    }
    if (line.closed) {
      g.moveTo((X(N - 1) + X(0)) / 2, (Y(N - 1) + Y(0)) / 2);
      for (let k = 0; k < N; k++) { const n = (k + 1) % N; g.quadraticCurveTo(X(k), Y(k), (X(k) + X(n)) / 2, (Y(k) + Y(n)) / 2); }
      g.closePath();
    } else {
      g.moveTo(X(0), Y(0));
      for (let k = 1; k < N - 1; k++) g.quadraticCurveTo(X(k), Y(k), (X(k) + X(k + 1)) / 2, (Y(k) + Y(k + 1)) / 2);
      g.lineTo(X(N - 1), Y(N - 1));
    }
  }
  const visible = (c, bb) => sx(c, bb[2]) > 0 && sx(c, bb[0]) < c.w && sy(c, bb[3]) > 0 && sy(c, bb[1]) < c.h;

  function tracePath(g, c, W, s0, s1) {
    const a = W.at(s0), b = W.at(s1);
    g.moveTo(sx(c, a.x), sy(c, a.y));
    for (let k = 0; k < W.trail.length; k++) if (W.cum[k] > s0 && W.cum[k] < s1) g.lineTo(sx(c, W.trail[k][0]), sy(c, W.trail[k][1]));
    g.lineTo(sx(c, b.x), sy(c, b.y));
  }

  // How strongly a contour is inked. Ground not walked yet stays a pencil line.
  function inkFor(D, e, light) {
    const faint = light ? 0.17 : 0.18;
    if (e <= 0) return { a: faint, w: 0, on: false };
    const w = Math.min(D.weeks - 1, Math.ceil(e / METRES_PER_WEEK - 0.001) - 1), k = D.ink[w];
    if (!k || e > k.upto + 0.5) return { a: faint, w: 0, on: false };
    if (!k.finished) return { a: 0.34, w: 0.05, on: false };
    return { a: 0.32 + 0.42 * k.v, w: 0.1 + 0.35 * k.v, on: true };
  }

  function buildLayer(W, D, cam, col, dpr, scale) {
    const cv = document.createElement('canvas');
    cv.width = Math.round(cam.w * dpr); cv.height = Math.round(cam.h * dpr);
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const k = scale || 1; // type and line scale, for the poster
    g.imageSmoothingQuality = 'high';

    const close = cam.z > 0.5, fine = cam.zoom > 1.45;
    g.lineJoin = 'round'; g.lineCap = 'round';
    let cur = null;
    const flush = () => { if (cur !== null) g.stroke(); };
    W.lines.forEach((l) => {
      const half = l.n % 2 !== 0;
      if ((half && !fine) || !visible(cam, l.bb)) return;
      if (cur !== l.n) {
        flush(); cur = l.n;
        const major = l.n % 10 === 0, ink = inkFor(D, l.e, col.light);
        g.beginPath();
        g.lineWidth = ((half ? 0.5 : major ? (ink.on ? 1.3 : 1.05) : 0.65) + ink.w) * k;
        g.strokeStyle = rgba(col.ink, clamp(ink.a * (close && ink.on ? 0.72 : 1) * (half ? 0.45 : major ? 1.35 : 0.85), 0, 0.95));
      }
      trace(g, cam, l);
    });
    flush();

    const cut = (fn) => {
      g.save(); g.globalCompositeOperation = 'destination-out'; g.strokeStyle = g.fillStyle = '#000'; fn(); g.restore();
    };
    // One clean margin beside the trail, like a road on a printed map: wide
    // along the week you are in, a hairline's worth along the rest.
    const total = W.cum[W.cum.length - 1];
    const clear = (s0, s1, wide) => cut(() => { g.lineWidth = wide * k; g.beginPath(); tracePath(g, cam, W, s0, s1); g.stroke(); });
    if (close) {
      const a = W.cum[D.week * W.per], b = W.cum[(D.week + 1) * W.per];
      if (a > 0) clear(W.cum[Math.max(0, D.week - 1) * W.per], a, 12);
      clear(a, b, 22);
    } else {
      const here = D.over ? total : D.today >= 0 ? W.days[D.today].s : 0;
      if (here > 0) clear(0, here, 10);
      if (here < total) clear(here, total, 6);
    }

    /* Figures. Each is tried against what is already placed: the trail, the
       camps, the other figures. A map label that touches something is worse
       than no label. */
    const taken = [];
    const free = (x, y, r) => x > r + 6 && y > r + 4 && x < cam.w - r - 6 && y < cam.h - r - 4 &&
      taken.every((t) => Math.hypot(t[0] - x, t[1] - y) > t[2] + r);
    for (let i = 0; i < W.trail.length; i += 3) taken.push([sx(cam, W.trail[i][0]), sy(cam, W.trail[i][1]), (close ? 38 : 12) * k]);
    W.camps.forEach((c) => taken.push([sx(cam, c.x) + c.side * 14 * k, sy(cam, c.y), 24 * k]));
    taken.push([sx(cam, 0), sy(cam, 0) - 16 * k, 36 * k]);
    g.textAlign = 'center'; g.textBaseline = 'middle';

    W.spots.forEach((s) => {
      const x = sx(cam, s.x), y = sy(cam, s.y);
      if (!free(x + 12 * k, y, 20 * k)) return;
      taken.push([x + 12 * k, y, 30 * k]);
      g.font = '500 ' + 8.5 * k + 'px ' + FONT;
      const t = String(Math.round(s.e)), w = g.measureText(t).width;
      cut(() => { g.beginPath(); g.roundRect(x - 5 * k, y - 7 * k, w + 14 * k, 14 * k, 6 * k); g.fill(); });
      g.fillStyle = rgba(col.ink2, 0.9);
      g.beginPath(); g.arc(x, y, 1.3 * k, 0, TAU); g.fill();
      g.fillText(t, x + 5 * k + w / 2, y + 0.5 * k);
    });

    let placed = 0;
    g.font = '500 ' + 8 * k + 'px ' + FONT;
    for (const l of W.lines) {
      if (placed >= (close ? 4 : 7)) break;
      if (l.e <= 0 || l.n % 10 || l.p.length < 28 || !visible(cam, l.bb)) continue;
      const span = Math.max(2, Math.round(11 * k / (STEP * cam.s)));
      let best = null;
      for (let i = span; i < l.p.length - span; i += 2) {
        const p = l.p[i], x = sx(cam, p[0]), y = sy(cam, p[1]);
        if (!free(x, y, 16 * k)) continue;
        const a = l.p[i - span], b = l.p[i + span];
        const u = Math.atan2(p[1] - a[1], p[0] - a[0]), v = Math.atan2(b[1] - p[1], b[0] - p[0]);
        const bend = Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u)));
        let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        const cost = bend * 2 + Math.abs(ang) * 0.5;
        if (!best || cost < best.cost) best = { x, y, ang, cost };
      }
      if (!best || best.cost > 1.1) continue;
      placed++; taken.push([best.x, best.y, 34 * k]);
      const t = String(l.e), w = g.measureText(t).width;
      g.save(); g.translate(best.x, best.y); g.rotate(best.ang);
      cut(() => g.fillRect(-w / 2 - 3 * k, -5 * k, w + 6 * k, 10 * k));
      g.fillStyle = rgba(col.ink2, inkFor(D, l.e, col.light).on ? 0.95 : 0.7); g.fillText(t, 0, 0.5 * k);
      g.restore();
    }
    return { cv, cam };
  }

  function layerFor(W, D, cam, col, dpr) {
    const key = [W.seed, W.weeks, cam.w, cam.h, cam.cx.toFixed(4), cam.cy.toFixed(4), cam.s.toFixed(2), dpr, col.key, fontReady, cam.z ? D.week : '',
      D.ink.map((k) => (k ? k.v.toFixed(2) + (k.finished ? 'f' : '') + k.upto.toFixed(0) : '-')).join()].join(';');
    return remember(layers, key, () => buildLayer(W, D, cam, col, dpr), 4);
  }
  let fontReady = 0;

  /* ---------- drawing the walk ---------- */

  const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const letter = (key) => { const p = String(key || '').split('-'); return p.length === 3 ? LETTERS[new Date(Date.UTC(+p[0], p[1] - 1, +p[2])).getUTCDay()] : ''; };

  function tent(g, x, y, s, col, st) {
    g.save(); g.translate(x, y); g.lineJoin = 'round'; g.lineCap = 'round';
    const w = s * 0.62, top = -s * 0.52, bot = s * 0.42;
    g.beginPath(); g.moveTo(-w, bot); g.lineTo(0, top); g.lineTo(w, bot); g.closePath();
    const was = g.globalAlpha; g.globalAlpha = 1;
    g.lineWidth = s * 0.36; g.strokeStyle = g.fillStyle = rgba(col.page, 1); g.stroke(); g.fill();
    g.globalAlpha = was;
    // The page shows through the canvas of an empty camp, never a contour.
    g.fillStyle = st.reached ? rgba(col.done, 1) : rgba(col.page, 1); g.fill();
    g.lineWidth = Math.max(1, s * 0.09);
    g.strokeStyle = st.reached ? rgba(col.done, 1) : rgba(col.ink2, st.next ? 1 : st.past ? 0.7 : 0.6);
    g.stroke();
    g.beginPath(); g.moveTo(-w * 0.28, bot); g.lineTo(0, -s * 0.02); g.lineTo(w * 0.28, bot);
    if (st.reached) { g.closePath(); g.fillStyle = rgba(col.page, 1); g.fill(); } else g.stroke();
    // Crossed poles at the top are what make it a tent and not a warning sign.
    g.beginPath(); g.moveTo(-s * 0.09, top - s * 0.16); g.lineTo(0, top); g.lineTo(s * 0.09, top - s * 0.16); g.stroke();
    g.restore();
  }

  /* The line itself. Drawn before the edges are feathered, so a leg that runs
     off the sheet fades with the ground instead of being cut. */
  function drawTrail(g, W, D, c, col, o) {
    const k = o.scale || 1, z = c.z, total = W.cum[W.cum.length - 1];
    const here = D.over ? total : D.today >= 0 ? W.days[D.today].s : 0;
    const a = W.cum[D.week * W.per], b = W.cum[(D.week + 1) * W.per], prev = W.cum[Math.max(0, D.week - 1) * W.per];
    g.lineJoin = 'round'; g.lineCap = 'round';
    const line = (s0, s1, alpha, width, dash) => {
      if (s1 <= s0 || alpha <= 0) return;
      g.beginPath(); tracePath(g, c, W, s0, s1); g.setLineDash(dash || []);
      g.lineWidth = width; g.strokeStyle = rgba(col.ink, alpha); g.stroke(); g.setLineDash([]);
    };
    const dash = [lerp(1.6, 4, z) * k, lerp(3.2, 7, z) * k], d1 = lerp(0.9, 1.6, z) * k, d2 = lerp(0.9, 1, z) * k;
    // Ahead: dashed. Behind: a solid line you have already drawn. Close up,
    // only this week's leg speaks; last week is quiet and the rest a hint.
    line(Math.max(here, b), total, lerp(0.5, col.light ? 0.2 : 0.17, z), d2, dash);
    line(Math.max(here, a), b, 0.5, d1, dash);
    line(0, Math.min(here, prev), lerp(0.55, 0.08, z), lerp(1.2, 1, z) * k);
    line(prev, Math.min(here, a), lerp(0.55, 0.2, z), lerp(1.2, 1.4, z) * k);
    line(a, Math.min(here, b), lerp(0.55, 0.85, z), lerp(1.2, 2.2, z) * k);
  }

  function drawWalk(g, W, D, c, col, o) {
    const k = o.scale || 1, z = c.z; // 0 = whole mountain, 1 = one week
    g.lineJoin = 'round'; g.lineCap = 'round';

    // Steps shrink together where the legs near the top get short.
    // Looking at one week, the others step back and fade out at the edges.
    const quiet = (x, y, level) => (level === 1 ? 1 : lerp(1, level * smooth(8, 40, Math.min(x, y, c.w - x, c.h - y)), z));
    const letters = [];
    const order = D.days.map((d, i) => i).sort((a, b) => (Math.floor(a / 7) === D.week) - (Math.floor(b / 7) === D.week) || a - b);
    order.forEach((i) => {
      const d = D.days[i], p = W.days[i]; if (!p) return;
      const x = sx(c, p.x), y = sy(c, p.y);
      if (x < -30 || y < -30 || x > c.w + 30 || y > c.h + 30) return;
      const q = W.days[i + 1] || W.days[i - 1], gap = Math.hypot(q.x - p.x, q.y - p.y) * c.s;
      const wk = Math.floor(i / 7), inWeek = wk === D.week;
      const R = Math.min(lerp(4.1 * k, inWeek ? 12 : 5, z), gap * 0.44), v = d.value;
      const level = inWeek ? 1 : wk === D.week - 1 ? 0.34 : 0;
      g.globalAlpha = quiet(x, y, level) * (d.state === 'future' && !inWeek ? 1 - z : 1);
      if (g.globalAlpha < 0.01) return;
      let edge = R; // how far the mark really reaches, for its letter
      // The gap round a quiet mark is as clean as any other.
      const clear = (r) => { const was = g.globalAlpha; g.globalAlpha = 1; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = rgba(col.page, 1); g.fill(); g.globalAlpha = was; };
      const solid = rgba(col.ink, 1);
      let grow = 1;
      if (o.pop && o.pop.i === i) grow = 1 + 0.35 * Math.sin(Math.PI * clamp(o.pop.t / 0.35, 0, 1));
      const dot = (r) => { g.beginPath(); g.arc(x, y, r * grow, 0, TAU); g.fillStyle = solid; g.fill(); };
      const size = v == null || v <= 0 ? 0 : v < 0.4 ? 0.46 : v <= 0.75 ? 0.7 : 1;

      if (d.state === 'today') {
        const ring = edge = R + lerp(3, 5, z) * k;
        clear(ring + 2.5 * k);
        g.beginPath(); g.arc(x, y, ring, 0, TAU); g.lineWidth = lerp(1.4, 2, z) * k; g.strokeStyle = solid; g.stroke();
        if (size) dot(R * size); else if (d.rest) { g.beginPath(); g.moveTo(x - R * 0.6, y); g.lineTo(x + R * 0.6, y); g.stroke(); }
      } else if (d.state === 'future') {
        edge = lerp(1.0 * k, 4, z);
        clear(edge + lerp(1.2 * k, 4, z));
        g.beginPath(); g.arc(x, y, edge, 0, TAU);
        g.fillStyle = rgba(col.ink2, lerp(0.7, 0.85, z)); g.fill();
      } else if (d.rest) {
        // A rest day done as planned: calm, not dim.
        const t = R * 0.8; edge = 4; g.beginPath(); g.moveTo(x - t, y); g.lineTo(x + t, y);
        g.lineWidth = lerp(5, 11, z) * k; g.strokeStyle = rgba(col.page, 1); g.stroke();
        g.lineWidth = lerp(2.2, 5, z) * k; g.strokeStyle = solid; g.stroke();
      } else if (!size) {
        // Open and as wide as a full day: at this size the hole is the message.
        const ring = Math.max(R * 0.8, Math.min(2.9 * k, R)); edge = ring;
        clear(ring + lerp(2, 4, z) * k);
        g.beginPath(); g.arc(x, y, ring, 0, TAU);
        g.lineWidth = lerp(1.25, 2, z) * k; g.strokeStyle = rgba(col.ink2, 1); g.stroke();
      } else {
        edge = R * size; clear(edge + lerp(1.4, 4, z) * k); dot(edge);
      }

      if (z > 0.4 && inWeek) {
        // Above the step, square to the trail; where it runs steep, on the outside.
        const b = W.days[i - 1] && i % 7 ? W.days[i - 1] : p, f = W.days[i + 1] || p, tx = f.x - b.x, ty = f.y - b.y, m = Math.hypot(tx, ty) || 1;
        let nx = ty / m, ny = -tx / m;
        if (Math.abs(ny) < 0.5 ? nx * (x - c.w / 2) < 0 : ny > 0) { nx = -nx; ny = -ny; }
        // Lean towards straight up, so each letter stands over its own step.
        if (Math.abs(ny) >= 0.5) { nx *= 0.3; const q2 = Math.hypot(nx, ny); nx /= q2; ny /= q2; }
        const far = edge + 13;
        letters.push([letter(d.key), x + nx * far, y + ny * far, d.state === 'today']);
      }
    });
    // Letters go last, above their steps: the ground ahead is the quiet side.
    g.textAlign = 'center'; g.textBaseline = 'middle';
    letters.forEach((l) => {
      g.globalAlpha = clamp((z - 0.4) / 0.6, 0, 1);
      g.font = (l[3] ? '700 ' : '600 ') + '12px ' + FONT;
      const y = l[2];
      g.lineWidth = 5; g.strokeStyle = rgba(col.page, 1); g.strokeText(l[0], l[1], y);
      g.fillStyle = l[3] ? rgba(col.ink, 1) : rgba(col.ink2, 1); g.fillText(l[0], l[1], y);
    });
    g.globalAlpha = 1;

    // Camps on the outside of every turn; the last one is the summit itself.
    W.camps.forEach((p, w) => {
      if (w === W.weeks - 1) return;
      const st0 = D.camps[w] || {}, off = lerp(11 * k, 19, z);
      const x = sx(c, p.x) + p.side * off, y = sy(c, p.y) - lerp(1 * k, 6, z);
      if (x < -30 || y < -30 || x > c.w + 30 || y > c.h + 30) return;
      const past = D.over || (w + 1) * 7 <= D.idx, st = { reached: !!st0.reached, next: w === D.week && !past, past };
      // Close up there are two camps: the one you left and the one ahead.
      g.globalAlpha = quiet(x, y, w === D.week ? 1 : w === D.week - 1 ? (st.reached ? 0.8 : 0.4) : 0);
      if (g.globalAlpha < 0.01) return;
      let s = lerp((st.reached ? 13 : st.next ? 11.5 : 8.5) * k, w === D.week ? 23 : 15, z);
      if (o.camp && o.camp.w === w) { const t = o.camp.t; s *= 1 + 0.45 * Math.sin(Math.PI * clamp(t / 0.4, 0, 1)) * (1 - t); }
      tent(g, x, y, s, col, st);
      const label = z > 0.55 ? (w === D.week ? 'Camp ' + (w + 1) : '') : String(w + 1);
      if (!label) return;
      g.font = '600 ' + lerp(8.5 * k, 11.5, z) + 'px ' + FONT; g.textBaseline = 'middle';
      const tw = g.measureText(label).width;
      let lx, ly;
      if (z > 0.55) { g.textAlign = 'center'; lx = w === D.week ? clamp(x, tw / 2 + 8, c.w - tw / 2 - 8) : x; ly = y - s * 0.72 - 11; }
      else { g.textAlign = p.side > 0 ? 'left' : 'right'; lx = x + p.side * (s * 0.62 + 3 * k); ly = y + 0.5 * k; }
      g.lineWidth = 6 * k; g.strokeStyle = rgba(col.page, 1); g.strokeText(label, lx, ly);
      g.fillStyle = st.reached || st.next ? rgba(col.ink, 1) : rgba(col.ink2, 0.9); g.fillText(label, lx, ly);
    });
    g.globalAlpha = 1;

    // The summit: the triangle with a dot that surveyors use.
    const X = sx(c, 0), Y = sy(c, 0);
    g.globalAlpha = quiet(X, Y - 14, D.week === W.weeks - 1 ? 1 : 0.35);
    if (X > -40 && Y > -40 && X < c.w + 40 && Y < c.h + 40) {
      const got = !!(D.camps[W.weeks - 1] && D.camps[W.weeks - 1].reached), s = lerp(13 * k, 17, z);
      let q = s; if (o.camp && o.camp.w === W.weeks - 1) q *= 1 + 0.4 * Math.sin(Math.PI * clamp(o.camp.t / 0.4, 0, 1));
      const tri = (r) => { g.beginPath(); g.moveTo(X, Y - r); g.lineTo(X + r * 0.92, Y + r * 0.62); g.lineTo(X - r * 0.92, Y + r * 0.62); g.closePath(); };
      tri(q + 4 * k); g.fillStyle = rgba(col.page, 1); g.fill();
      tri(q); g.lineWidth = lerp(1.9, 2.2, z) * k;
      if (got) { g.fillStyle = rgba(col.done, 1); g.fill(); }
      g.strokeStyle = got ? rgba(col.done, 1) : rgba(col.ink, 1); g.stroke();
      g.beginPath(); g.arc(X, Y + q * 0.08, 1.9 * k, 0, TAU); g.fillStyle = got ? rgba(col.page, 1) : rgba(col.ink, 1); g.fill();
      g.font = '700 ' + lerp(11.5 * k, 12, z) + 'px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
      const t = W.total + ' m', ly = Y - s - 10 * k;
      g.lineWidth = 5 * k; g.strokeStyle = rgba(col.page, 1); g.strokeText(t, X, ly);
      g.fillStyle = rgba(col.ink, 1); g.fillText(t, X, ly);
    }
    g.globalAlpha = 1;
  }

  // The sheet dissolves at its edges instead of being cropped.
  function feather(g, w, h, d) {
    g.save(); g.globalCompositeOperation = 'destination-out';
    [[0, 0, 0, d], [0, h, 0, h - d], [0, 0, d, 0], [w, 0, w - d, 0]].forEach((q) => {
      const gr = g.createLinearGradient(q[0], q[1], q[2], q[3]);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.25, 'rgba(0,0,0,.84)'); gr.addColorStop(0.5, 'rgba(0,0,0,.5)'); gr.addColorStop(0.75, 'rgba(0,0,0,.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    g.restore();
  }

  function describe(D, view) {
    const reached = D.camps.filter((c) => c && c.reached).length, left = D.weeks * 7;
    const where = D.over ? 'The climb is finished' : D.today >= 0 ? 'Day ' + (D.today + 1) + ' of ' + left + ', week ' + (D.week + 1) + ' of ' + D.weeks : 'The climb has not started';
    const wk = D.days.slice(D.week * 7, D.week * 7 + 7), won = wk.filter((d) => d.won).length;
    return 'Trail map. ' + where + '. ' + reached + ' of ' + D.weeks + ' camps reached.' +
      (view === 'week' && D.today >= 0 ? ' This week, ' + won + ' of 7 days won.' : '');
  }

  /* ---------- the live map ---------- */

  let last = null; // the camera of the previous mount, so a re-render can move on from it

  function mount(el, data, opts) {
    const o = opts || {};
    let D = readData(data), W = world(D.seed, D.weeks);
    let view = D.view || o.view || 'week', col = readColours(el);
    let w = 0, h = 0, dpr = 1, cam = null, move = null, cur = null, prev = null;
    let raf = 0, dead = false, onScreen = true, pop = null, camp = null, lastDraw = 0, fresh = -1, freshAt = 0;
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const still = () => !!(o.reducedMotion || (mq && mq.matches));

    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    if (el.clientHeight < 40) el.style.height = '320px';
    const cv = document.createElement('canvas');
    cv.className = 'ascent-canvas';
    cv.setAttribute('role', 'img');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y;-webkit-tap-highlight-color:transparent';
    el.appendChild(cv);
    const g = cv.getContext('2d'), rest = document.createElement('canvas');
    let settled = false, kept = false;

    function blit(layer, c, alpha) {
      const a = layer.cam, z = c.s / a.s;
      g.globalAlpha = alpha;
      g.drawImage(layer.cv, sx(c, a.cx) - a.w / 2 * z, sy(c, a.cy) - a.h / 2 * z, a.w * z, a.h * z);
      g.globalAlpha = 1;
    }

    // The week's own contour lines, drawn round the mountain once: camp reached.
    function sweep(c, wk, t) {
      const lo = wk * METRES_PER_WEEK, hi = lo + METRES_PER_WEEK;
      g.save(); g.lineWidth = 1.6; g.strokeStyle = rgba(col.done, 0.85 * (1 - smooth(0.55, 1, t)));
      W.lines.forEach((l) => {
        if (l.n % 2 || l.e <= lo || l.e > hi || !visible(c, l.bb)) return;
        const len = l.p.length * STEP * c.s * 1.05;
        g.setLineDash([len * easeInOut(clamp(t / 0.75, 0, 1)) + 0.01, len * 2]);
        g.beginPath(); trace(g, c, l); g.stroke();
      });
      g.restore();
    }

    /* At rest only the ring round today moves. The finished sheet is kept, and
       each beat puts back one small square of it and draws the ring. */
    function beat(now) {
      if (!kept) {
        kept = true;
        if (rest.width !== cv.width || rest.height !== cv.height) { rest.width = cv.width; rest.height = cv.height; }
        const q = rest.getContext('2d'); q.globalCompositeOperation = 'copy'; q.drawImage(cv, 0, 0);
      }
      const p = W.days[D.today], x = sx(cam, p.x), y = sy(cam, p.y), z = cam.z;
      const q = W.days[D.today + 1] || W.days[D.today - 1], gap = Math.hypot(q.x - p.x, q.y - p.y) * cam.s;
      const ring = Math.min(lerp(4.1, 12, z), gap * 0.44) + lerp(3, 5, z), t = clamp((now % 3200) / 2200, 0, 1);
      const B = 40, bx = Math.max(0, Math.floor((x - B) * dpr)), by = Math.max(0, Math.floor((y - B) * dpr));
      const bs = Math.min(Math.ceil(2 * B * dpr), cv.width - bx), bt = Math.min(Math.ceil(2 * B * dpr), cv.height - by);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(bx, by, bs, bt); g.drawImage(rest, bx, by, bs, bt, bx, by, bs, bt);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.beginPath(); g.arc(x, y, ring + 1 + easeOut(t) * lerp(6, 10, z), 0, TAU);
      g.lineWidth = 1.2; g.strokeStyle = rgba(col.ink, 0.42 * (1 - t)); g.stroke();
      last.at = now;
    }

    function draw(now) {
      if (!w || !cur) return;
      let c = cam;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      if (move) {
        const t = clamp((now - move.t0) / move.ms, 0, 1), e = easeInOut(t);
        c = between(move.from, cam, e); move.now = c;
        // Pulling back, the old sheet is smaller than the frame: let go of it early.
        const out = cam.s < move.from.s;
        if (prev) blit(prev, c, 1 - smooth(out ? 0 : 0.35, out ? 0.5 : 0.95, e));
        blit(cur, c, smooth(0, out ? 0.4 : 0.65, e));
        if (t >= 1) { move = null; prev = null; c = cam; }
      } else blit(cur, c, 1);
      if (camp) { const t = Math.max(0, now - camp.t0) / 1500; // a frame can carry a time from before the start
        if (t >= 1) camp = null; else { camp.t = t; sweep(c, camp.w, t); } }
      drawTrail(g, W, D, c, col, {}); feather(g, w, h, 30);
      if (pop) { const t = Math.max(0, now - pop.t0) / 620; if (t >= 1) pop = null; else pop.t = t; }
      drawWalk(g, W, D, c, col, { pop, camp });
      if (pop) {
        // The step closes: a ring runs once around it.
        const q = W.days[pop.i], x = sx(c, q.x), y = sy(c, q.y), r = 11 + 17 * easeOut(pop.t);
        g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * easeOut(clamp(pop.t * 1.8, 0, 1)));
        g.lineWidth = 2; g.strokeStyle = rgba(col.ink, 0.8 * (1 - pop.t)); g.stroke();
      }
      last = { seed: D.seed, weeks: D.weeks, cam: c, w, h, at: now };
      settled = !move && !pop && !camp;
      kept = false;
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      if (!cv.isConnected) { if (now - born > 1000) return destroy(); } else {
        const busy = move || pop || camp;
        // The resting pulse does not need sixty frames a second.
        if (busy || now - lastDraw > 48) { lastDraw = now; if (busy || !settled) draw(now); else if (D.today >= 0) beat(now); }
      }
      kick();
    }
    const born = performance.now();
    function kick() {
      if (raf || dead || !onScreen || document.hidden) return;
      if (still() || (D.today < 0 && !move && !pop && !camp)) return;
      raf = requestAnimationFrame(frame);
    }

    function aim(animate, from) {
      const next = camera(W, view, D.week, w, h);
      const at = from || (move && move.now) || cam, old = cur;
      cur = layerFor(W, D, next, col, dpr);
      const same = at && Math.abs(at.s - next.s) < 0.5 && Math.hypot(at.cx - next.cx, at.cy - next.cy) * next.s < 1;
      if (animate && at && !same && !still()) { prev = old || layerFor(W, D, at, col, dpr); move = { from: at, now: at, t0: performance.now(), ms: 820 }; }
      else if (!move || same || !animate) { move = null; prev = null; }
      cam = next;
      cv.setAttribute('aria-label', describe(D, view));
      draw(performance.now()); kick();
    }

    function size() {
      const nw = Math.round(el.clientWidth), nh = Math.round(el.clientHeight);
      if (!nw || !nh) return;
      const nd = Math.min(window.devicePixelRatio || 1, 3);
      if (nw === w && nh === h && nd === dpr) return;
      const first = !w;
      w = nw; h = nh; dpr = nd; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      const l = last, carry = first && l && l.seed === D.seed && l.weeks === D.weeks && l.w === w && l.h === h && performance.now() - l.at < 1500;
      aim(!!carry, carry ? l.cam : null);
    }

    function recolour() {
      const n = readColours(el);
      if (n.key === col.key) return;
      col = n; if (w) { move = null; aim(false); }
    }

    function hit(px, py) {
      let best = -1, bd = 24;
      const c = (move && move.now) || cam; if (!c) return -1;
      W.days.forEach((p, i) => {
        if (!D.days[i]) return;
        const x = sx(c, p.x), y = sy(c, p.y);
        // In the week view the letter over a step belongs to it too.
        const d = Math.hypot(px - x, (view === 'week' && py < y ? Math.max(0, y - py - 16) : py - y));
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    }
    function click(e) {
      const r = cv.getBoundingClientRect(), i = hit(e.clientX - r.left, e.clientY - r.top);
      if (i >= 0) { e.stopPropagation(); o.onDay(i); }
    }
    const active = o.interactive !== false && typeof o.onDay === 'function';
    if (active) { cv.addEventListener('click', click); cv.style.cursor = 'pointer'; }

    const ro = window.ResizeObserver ? new ResizeObserver(size) : null;
    if (ro) ro.observe(el); else window.addEventListener('resize', size);
    const io = window.IntersectionObserver ? new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; kick(); }) : null;
    if (io) io.observe(cv);
    const mo = new MutationObserver(recolour);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    const scheme = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if (scheme && scheme.addEventListener) scheme.addEventListener('change', recolour);
    document.addEventListener('visibilitychange', kick);

    function destroy() {
      if (dead) return;
      dead = true; if (raf) cancelAnimationFrame(raf); raf = 0;
      if (ro) ro.disconnect(); else window.removeEventListener('resize', size);
      if (io) io.disconnect();
      mo.disconnect();
      if (scheme && scheme.removeEventListener) scheme.removeEventListener('change', recolour);
      document.removeEventListener('visibilitychange', kick);
      cv.removeEventListener('click', click); cv.remove();
    }

    function update(next) {
      if (dead) return;
      const old = D; D = readData(next);
      if (D.view) view = D.view;
      const other = old.seed !== D.seed || old.weeks !== D.weeks;
      if (other) { W = world(D.seed, D.weeks); move = null; cam = null; cur = null; }
      // Remember a camp that has just turned, for the celebration that follows.
      D.camps.forEach((c, i) => { if (c && c.reached && !(old.camps[i] && old.camps[i].reached) && !other) { fresh = i; freshAt = performance.now(); } });
      if (w) aim(!other);
    }

    /* celebrate(dayIndex) closes a step; when that day also completed its camp
       (or { camp: true } says so) the camp follows. */
    function celebrate(i, how) {
      if (dead || still() || !W.days[i]) return;
      const wk = Math.floor(i / 7), now = performance.now();
      const reached = D.camps[wk] && D.camps[wk].reached;
      pop = { i, t0: now, t: 0 };
      if (reached && ((how && how.camp) || (fresh === wk && now - freshAt < 6000))) { camp = { w: wk, t0: now, t: 0 }; fresh = -1; }
      kick();
    }

    if (document.fonts && document.fonts.load && !fontReady) {
      document.fonts.load('600 12px Inter').then(() => { if (!fontReady) fontReady = 1; if (!dead && w) aim(false); }).catch(() => {});
    }
    size();
    return { update, destroy, celebrate, hit, position: (i) => { const p = W.days[i]; return p && cam ? { x: sx(cam, p.x), y: sy(cam, p.y) } : null; } };
  }

  /* ---------- the sheet to share ---------- */

  function poster(data, opts) {
    const o = Object.assign({ w: 1080, h: 1350, title: '', sub: '', lines: [] }, opts);
    const D = readData(data), W = world(D.seed, D.weeks), col = DARK, k = o.w / 1080;
    const cv = document.createElement('canvas'); cv.width = o.w; cv.height = o.h;
    const g = cv.getContext('2d'), M = 72 * k, width = o.w - 2 * M;
    g.fillStyle = rgba(col.page, 1); g.fillRect(0, 0, o.w, o.h);

    const lines = (o.lines || []).slice(0, 4), foot = lines.length ? 176 * k : 60 * k;
    // Title: shrink a long one to two lines rather than cutting it.
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    const wrap = (text, font, max) => {
      g.font = font; const out = ['']; String(text).split(/\s+/).forEach((word) => {
        const t = out[out.length - 1] ? out[out.length - 1] + ' ' + word : word;
        if (g.measureText(t).width > max && out[out.length - 1]) out.push(word); else out[out.length - 1] = t;
      }); return out;
    };
    let fs = 76 * k, rows;
    do { rows = wrap(o.title, '700 ' + fs + 'px ' + FONT, width); fs -= 4 * k; } while (rows.length > 2 && fs > 40 * k);
    rows = rows.slice(0, 2); fs += 4 * k;
    let y = M + fs * 0.8;
    g.fillStyle = rgba(col.ink, 1); if ('letterSpacing' in g) g.letterSpacing = -1.6 * k + 'px';
    rows.forEach((r) => { g.font = '700 ' + fs + 'px ' + FONT; g.fillText(r, M, y); y += fs * 1.08; });
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    y -= fs * 1.08;
    if (o.sub) { y += 62 * k; g.font = '400 ' + 30 * k + 'px ' + FONT; g.fillStyle = rgba(col.ink2, 1); g.fillText(wrap(o.sub, g.font, width)[0], M, y); }

    const top = y + 22 * k, mh = o.h - top - foot - 24 * k, sheet = document.createElement('canvas');
    const cam = camera(W, 'full', 0, o.w, mh, { t: 110 * k, b: 60 * k, x: 80 * k });
    const kk = 2.6 * k;
    cam.zoom = 1;
    const layer = buildLayer(W, D, cam, col, 1, kk);
    sheet.width = o.w; sheet.height = Math.round(mh);
    const s = sheet.getContext('2d'); s.drawImage(layer.cv, 0, 0); drawTrail(s, W, D, cam, col, { scale: kk }); feather(s, o.w, mh, 80 * k);
    drawWalk(s, W, D, cam, col, { scale: kk, poster: true });
    g.drawImage(sheet, 0, top);

    if (lines.length) {
      const fy = o.h - M - 86 * k;
      g.fillStyle = rgba(col.ink, 0.22); g.fillRect(M, fy, width, Math.max(1, 1.5 * k));
      const cw = width / lines.length;
      lines.forEach((l, i) => {
        // "24 of 28 days" reads as a figure over its label when it can.
        const x = M + cw * i, obj = l && typeof l === 'object';
        const m = obj ? null : /^([\d.,+\-\u2212%\s]*\d[\d.,%]*(?:\s(?:of\s\d+|kg|lb|m))?)\s+(.+)$/.exec(String(l));
        const big = obj ? String(l.value) : m ? m[1] : '', small = obj ? String(l.label || '') : m ? m[2] : String(l);
        let bs = 42 * k; g.font = '700 ' + bs + 'px ' + FONT;
        while (big && g.measureText(big).width > cw - 20 * k && bs > 20 * k) { bs -= 2 * k; g.font = '700 ' + bs + 'px ' + FONT; }
        g.fillStyle = rgba(col.ink, 1); if (big) g.fillText(big, x, fy + 58 * k);
        g.font = '400 ' + 25 * k + 'px ' + FONT; g.fillStyle = rgba(col.ink2, 1);
        const r = wrap(small, g.font, cw - 20 * k).slice(0, big ? 1 : 2);
        r.forEach((t, q) => g.fillText(t, x, fy + (big ? 94 : 50 + q * 34) * k));
      });
    }
    return cv;
  }

  // Building the ground is the one slow part; call this in an idle moment.
  const warm = (seed, weeks) => { world((seed | 0) || 1, clamp(Math.round(weeks) || 12, 2, 26)); };

  window.BelaAscent = { mount, poster, warm };
})();
