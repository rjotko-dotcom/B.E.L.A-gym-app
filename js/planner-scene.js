/* The Planner's drawn range (18.0). The year is a mountain range drawn by his
   own days: a day's height is its score, a month is one ridge, a good day is a
   star, and one point of light stands where he is. Everything drawn is either
   data or the light that falls on it.

   One world, four cameras. Every view is a plain set of numbers (where each
   ridge stands, how wide a day is, where the light is); moving between views
   is moving those numbers, so any change can be interrupted by the next one.

   mount(host, { reduced(), onPick(hit) }) -> { set, pulse, resize, destroy, stats }
   Nothing here knows about the app: data in, picture out. `days` may reach
   further back than the month shown: the scene keeps every day it has seen. */
(function () {
  'use strict';

  const DAY = 864e5, TAU = Math.PI * 2;
  const MOVE = 720;                 // ms, one view to another
  const INITIAL = 'JFMAMJJASOND';
  const FONT = '"Inter", system-ui, sans-serif';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const outCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const NOISE = Float64Array.from({ length: 2048 }, (_, i) => hash(i + 3));      // whole numbers, looked up: the ridges ask thousands of times a frame
  const seedOf = (n) => NOISE[n & 2047];
  const wave = (x) => { const i = Math.floor(x), f = x - i, a = NOISE[i & 2047]; return a + (NOISE[(i + 1) & 2047] - a) * f * f * (3 - 2 * f); };

  const toDay = (key) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(key || '');
    return m ? Math.round(Date.UTC(+m[1], m[2] - 1, +m[3]) / DAY) : null;
  };
  const toKey = (dn) => new Date(dn * DAY).toISOString().slice(0, 10);
  const absMonth = (dn) => { const d = new Date(dn * DAY); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const firstOf = (abs) => Math.round(Date.UTC(Math.floor(abs / 12), abs - Math.floor(abs / 12) * 12, 1) / DAY);
  const lenOf = (abs) => firstOf(abs + 1) - firstOf(abs);
  const localToday = () => { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };

  function rgb(css, fallback) {
    const s = String(css || '').trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) return m[1].split('').map((c) => parseInt(c + c, 16));
    m = /rgba?\(([^)]+)\)/.exec(s);
    if (m) return m[1].split(/[ ,/]+/).slice(0, 3).map(Number);
    return fallback;
  }

  function mount(host, opts) {
    opts = opts || {};
    const reduced = () => { try { return !!(opts.reduced && opts.reduced()); } catch (e) { return false; } };
    const canvas = document.createElement('canvas');
    canvas.className = 'pln-canvas';
    canvas.setAttribute('role', 'img');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:pan-y;-webkit-tap-highlight-color:transparent';
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.textContent = '';
    host.appendChild(canvas);
    const g = canvas.getContext('2d');

    let W = 0, H = 0, dpr = 1, dead = false, raf = 0, last = 0, frames = 0, twinkleTimer = 0;
    let seen = true;                       // on screen (IntersectionObserver)
    let view = null, data = null;
    let picked = localToday(), today = picked, hour = 12;
    let ink = [245, 245, 244], page = [0, 0, 0], green = [134, 239, 172], dark = true;

    const days = new Map();                // day number -> { v, to, vel, past, won }
    let cur = null, from = null, t0 = 0, moving = false;
    let stars = 0, bornFrom = 0, bornAt = -1e9;
    let runAt = -1e9, runKind = '', fullAt = -1e9, fullNow = false;
    let playAt = -1, twinkle = -1, twinkleAt = -1e9;
    let goal = null, prof = null, profFrom = null, profAt = -1e9;
    let labels = [], reachedAt = -1e9;
    let marks = new Map();                 // day number -> 1, or 2 where a goal was reached

    const I = (a) => 'rgba(' + ink[0] + ',' + ink[1] + ',' + ink[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')';
    const P = (a) => 'rgba(' + page[0] + ',' + page[1] + ',' + page[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')';
    const G = (a) => 'rgba(' + green[0] + ',' + green[1] + ',' + green[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')';
    const haze = (k) => 'rgb(' + [0, 1, 2].map((i) => Math.round(lerp(page[i], ink[i], k))).join(',') + ')';

    function theme() {
      const cs = getComputedStyle(document.documentElement);
      ink = rgb(cs.getPropertyValue('--ink-1'), ink);
      page = rgb(cs.getPropertyValue('--page'), page);
      green = rgb(cs.getPropertyValue('--done'), green);
      dark = page[0] + page[1] + page[2] < 380;
    }

    // ------------------------------------------------------------- the days --
    function put(dn, v, won, future, jump) {
      let d = days.get(dn);
      const to = future || v == null || !isFinite(v) ? 0 : 0.05 + 0.95 * clamp(v, 0, 1);
      if (!d) days.set(dn, d = { v: jump ? to : 0, to, vel: 0 });
      d.to = to; d.won = !!won; d.future = !!future; d.known = !future && v != null;
      if (jump) { d.v = to; d.vel = 0; }
    }
    const height = (dn, far) => {
      const d = days.get(dn);
      if (d) return d.v;
      if (dn >= today) return 0;                 // before he began: level ground, hills far off
      return far ? 0.12 + 0.5 * Math.pow(wave(dn * 0.41), 1.6) : 0.045;
    };
    /* Each day is a peak with its own two slopes; the ridge is the highest of
       them at every point, so a low day beside a high one reads as a shoulder. */
    function around(a, r) {                       // the days whose slopes reach the stretch a..a+1
      const n = Math.ceil(2.9 * r.wide) + (r.focus > 0 ? 1 : 0), out = [];
      for (let d = a - n + 1; d <= a + n; d++) {
        let h = height(d, r.hz > 0.5), more = 0;
        if (r.own > 0 && (d < r.first || d > r.lastDay)) h *= 1 - r.own;
        if (r.focus > 0) { if (d === r.near) more = 0.55 * r.focus; else h *= 1 - 0.3 * r.focus; }
        if (h > 0.001) out.push({ d, h, l: (1.3 + 1.5 * seedOf(d * 3 + 1)) * r.wide + more, r: (1.3 + 1.5 * seedOf(d * 3 + 2)) * r.wide + more });
      }
      r.at = a; r.days = out;
      return out;
    }
    function elev(x, r) {
      const a = Math.floor(x), list = r.at === a && r.days ? r.days : around(a, r); let top = 0;
      for (let i = 0; i < list.length; i++) {
        const q = list[i], off = x - q.d, t = 1 - (off < 0 ? -off / q.l : off / q.r);
        if (t <= 0 || q.h * (t + 0.1) < top) continue;
        // the crags live on the slopes; the top is exactly the day's score
        const crag = ((wave(x * 3.3 + q.d) - 0.5) * 0.2 + (wave(x * 9.1 + q.d * 5) - 0.5) * 0.09) * (1 - t) * Math.min(1, t * 3);
        const y = q.h * (Math.pow(t, 1.12) + crag);
        if (y > top) top = y;
      }
      return top;
    }

    // --------------------------------------------------------- the cameras --
    function sky(v) {
      const isSun = hour >= 6.5 && hour < 19.5;
      const t = isSun ? (hour - 6.5) / 13 : ((hour - 19.5 + 24) % 24) / 11;
      const horizon = v === 'year' ? 27 : v === 'goals' ? 76 : H * (v === 'month' ? 0.36 : 0.48), top = v === 'year' ? 21 : 34;
      const x0 = v === 'goals' ? 0.12 : 0.13, x1 = v === 'goals' ? 0.52 : 0.87;
      return { lx: W * lerp(x0, x1, t), ly: lerp(horizon, top, Math.pow(Math.sin(Math.PI * clamp(t, 0, 1)), 0.7)), sun: isSun ? 1 : 0 };
    }
    function ridge(abs, o) {
      const first = firstOf(abs);
      return Object.assign({ abs, first, lastDay: first + lenOf(abs) - 1, c: first, s: 10, cx: 0, base: H, amp: 40, a: 1, lit: 1, own: 0, wide: 1, focus: 0, x0: -12, x1: W + 12, hz: 0 }, o);
    }
    function target() {
      const v = view || 'day', m0 = absMonth(v === 'year' && data && num(data.year, 0) ? firstOf(data.year * 12) : picked);
      const T = Object.assign({ g: v === 'goals' ? 1 : 0, yr: v === 'year' ? 1 : 0, mon: v === 'month' ? 1 : 0, walk: goal ? goal.at : 0, focusDay: picked, ridges: new Map() }, sky(v));
      const add = (abs, o) => T.ridges.set(abs, ridge(abs, o));
      if (v === 'year') {
        const y0 = m0, top = 78, step = (H - top - 26) / 11, left = 34, right = W - 18;
        for (let i = 0; i < 12; i++) {
          const abs = y0 + i, n = lenOf(abs), s = (right - left) / 31, now = absMonth(today) === abs;
          add(abs, { c: firstOf(abs), s, cx: left + s * 0.6, base: top + i * step, amp: Math.min(38, step * 1.45), own: 1, lit: now ? 1 : 0.5, x0: left, x1: left + s * (n + 0.2), hz: 0 });
        }
        return T;
      }
      if (v === 'month') {
        const n = lenOf(m0), s = (W - 36) / (n - 1);
        add(m0, { c: firstOf(m0), s, cx: 18, base: H - 26, amp: H * 0.38, wide: 1.3 });
        for (let k = 1; k <= 4; k++) add(m0 - k, { c: firstOf(m0 - k), s: s * (1 - k * 0.04), cx: 18 - k * 9, base: H - 26 - k * (H * 0.088), amp: H * (0.34 - k * 0.035), lit: 0.42 - k * 0.075, wide: 1.5 + k * 0.25, hz: k });
        return T;
      }
      // day and goals share the near camera; goals turns the front ridge into the slope
      const s = clamp(W / 14, 22, 34);
      add(m0, { c: picked, s, cx: W * 0.5, base: H - (v === 'goals' ? 20 : 26), amp: v === 'goals' ? H * 0.5 : H * 0.56, focus: v === 'goals' ? 0 : 1 });
      const into = (picked - firstOf(m0)) / 31;          // the far ridges slide less than the near one
      for (let k = 1; k <= 3; k++) {
        const n = lenOf(m0 - k), sk = (W * (1.5 - k * 0.14)) / n;
        add(m0 - k, { c: firstOf(m0 - k) + n * 0.5, s: sk, cx: W * (0.5 + (0.5 - into) * (0.36 - k * 0.09)), base: H - 26 - k * (v === 'goals' ? 14 : 17), amp: H * (0.42 - k * 0.035), lit: (v === 'goals' ? 0.3 : 0.4) - k * 0.08, wide: 1.7 + k * 0.4, hz: k });
      }
      return T;
    }
    const NUMS = ['c', 's', 'cx', 'base', 'amp', 'a', 'lit', 'own', 'wide', 'focus', 'x0', 'x1', 'hz'];
    function mix(A, B, t) {
      if (!A || t >= 1) return B;
      const R = { ridges: new Map(), sun: B.sun, focusDay: B.focusDay };
      for (const k of ['g', 'yr', 'mon', 'walk', 'lx', 'ly', 'sun']) R[k] = lerp(A[k], B[k], t);
      const all = new Set([...A.ridges.keys(), ...B.ridges.keys()]);
      for (const abs of all) {
        let a = A.ridges.get(abs), b = B.ridges.get(abs);
        // arriving from beyond the far ridge, or leaving into the mist
        if (!a) a = Object.assign({}, b, { a: 0, base: b.base + (B.yr ? 46 : -14), s: b.s * 1.12 });
        if (!b) b = Object.assign({}, a, { a: 0, base: a.base + (A.yr ? 46 : -14), s: a.s * 1.12 });
        const r = Object.assign({}, b);
        for (const k of NUMS) r[k] = lerp(a[k], b[k], t);
        R.ridges.set(abs, r);
      }
      return R;
    }

    // ----------------------------------------------------------- the slope --
    function setGoal(d, jump) {
      const steps = (d && Array.isArray(d.steps) ? d.steps : []).filter(Boolean).slice(0, 9).map((s) => ({ label: String(s.label == null ? '' : s.label), done: !!s.done, now: !!s.now }));
      let at = steps.findIndex((s) => s.now);
      if (at < 0) at = steps.findIndex((s) => !s.done);
      const reached = !!(d && d.reached);
      if (reached || (at < 0 && steps.length)) at = steps.length;
      if (at < 0) at = -1;
      if (goal && reached && !goal.reached && goal.id === (d && d.id)) reachedAt = performance.now();
      const was = goal;
      goal = { id: d && d.id, steps, at, reached, none: !d };
      if (!was || was.id !== goal.id || was.steps.length !== steps.length) {
        if (prof && !jump) { profFrom = profile(performance.now()); profAt = performance.now(); }
        prof = null;
      }
    }
    function geometry() {
      const n = goal ? goal.steps.length : 0, foot = H - 30, top = 56, sx = W * 0.8, x0 = 20;
      const L = [];
      for (let i = 0; i < n; i++) {
        const f = (i + 0.62) / (n + 0.62), run = (sx - x0) / (n + 0.62);
        const x = x0 + run * (i + 0.34), w = Math.min(run * 0.62, 54);
        L.push({ x, w, y: lerp(foot, top, f) });
      }
      return { L, foot, top, sx };
    }
    /* The surface as heights at every 2 px, so any slope can become any other. */
    function profile(now) {
      if (!prof || prof.W !== W || prof.H !== H) {
        const geo = geometry(), pts = [[-14, geo.foot + 6]];
        for (const l of geo.L) pts.push([l.x, l.y], [l.x + l.w, l.y]);
        if (!geo.L.length) pts.push([W * 0.3, lerp(geo.foot, geo.top, 0.3)], [W * 0.52, lerp(geo.foot, geo.top, 0.52)]);
        pts.push([geo.sx, geo.top], [W * 0.88, geo.top + H * 0.13], [W * 0.95, geo.top + H * 0.17], [W + 14, geo.top + H * 0.3]);
        const y = []; let j = 0;
        for (let x = -14; x <= W + 14; x += 2) {
          while (j < pts.length - 2 && x > pts[j + 1][0]) j++;
          const a = pts[j], b = pts[j + 1], t = clamp((x - a[0]) / Math.max(0.01, b[0] - a[0]), 0, 1);
          const flat = Math.abs(a[1] - b[1]) < 0.5;
          y.push(lerp(a[1], b[1], t) + (flat ? 0 : (wave(x * 0.21) - 0.5) * 7 * Math.sin(Math.PI * t)));
        }
        prof = { W, H, y, geo };
      }
      const k = profFrom ? ease(clamp((now - profAt) / 620, 0, 1)) : 1;
      if (k >= 1) { profFrom = null; return prof; }
      return { W, H, geo: prof.geo, k, y: prof.y.map((v, i) => lerp(num(profFrom.y[i], v), v, k)) };
    }
    const profY = (p, x) => { const i = clamp((x + 14) / 2, 0, p.y.length - 1.001), a = Math.floor(i); return lerp(p.y[a], p.y[a + 1], i - a); };
    function spot(p, q) {                       // where the light stands at step q
      const L = p.geo.L, at = (i) => (i < 0 ? 12 : i >= L.length ? p.geo.sx : L[i].x + L[i].w * 0.5);
      const i = Math.floor(q), x = lerp(at(i), at(i + 1), q - i);
      return { x, y: profY(p, x) };
    }

    // -------------------------------------------------------------- drawing --
    function glow(x, y, r, col, a) {
      if (a <= 0.003 || r <= 0) return;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, col(a)); gr.addColorStop(0.25, col(a * 0.42)); gr.addColorStop(0.6, col(a * 0.1)); gr.addColorStop(1, col(0));
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function dot(x, y, r, fill) { g.beginPath(); g.arc(x, y, Math.max(0, r), 0, TAU); g.fillStyle = fill; g.fill(); }

    function drawLight(C) {
      const x = C.lx, y = C.ly, s = C.sun, k = 1 - 0.35 * C.yr;
      glow(x, y, (dark ? 170 : 120) * k, I, (dark ? lerp(0.13, 0.2, s) : 0.05));
      if (s > 0.01) {
        glow(x, y, 34 * k, I, (dark ? 0.5 : 0.1) * s);
        dot(x, y, 8.5 * k, dark ? 'rgba(255,255,255,' + s.toFixed(3) + ')' : '#fff');
        if (!dark) { g.lineWidth = 1.1; g.strokeStyle = I(0.55 * s); g.stroke(); }
      }
      if (s < 0.99) {                           // the moon, in tonight's real phase
        const a = 1 - s, r = 9 * k;
        const ph = (((picked + hour / 24 - 10962.76) / 29.530588) % 1 + 1) % 1;       // new moon: 6 Jan 2000
        dot(x, y, r, dark ? I(0.09 * a) : I(0.08 * a));
        const dir = ph < 0.5 ? 1 : -1, bulge = Math.cos(ph * TAU) * r;
        g.beginPath(); g.arc(x, y, r, -Math.PI / 2, Math.PI / 2, dir < 0);
        g.ellipse(x, y, Math.abs(bulge), r, 0, Math.PI / 2, -Math.PI / 2, dir > 0 ? bulge > 0 : bulge < 0);
        g.fillStyle = I((dark ? 0.96 : 0.8) * a); g.fill();
      }
    }

    function wonDays(C) {                       // the year's stars, in the order he earned them
      const y0 = Math.floor(absMonth(C.yr > 0 && view === 'year' && data && data.year ? firstOf(data.year * 12) : picked) / 12) * 12;
      const out = [], a = firstOf(y0), b = firstOf(y0 + 12);
      for (let d = a; d < b; d++) { const x = days.get(d); if (x && x.won) out.push(d); }
      return out;
    }
    function drawStars(C, now) {
      if (stars <= 0 && C.yr === 0) return;
      const won = C.yr > 0.001 ? wonDays(C) : null, n = won && C.yr > 0.999 ? won.length : Math.max(stars, won && view === 'year' ? won.length : 0);
      const born = (now - bornAt) / 1300, floor = lerp(H * 0.62, 200, C.yr), dim = dark ? lerp(1, 0.6, C.sun) : 0.62;
      const seat = apex(C);
      for (let i = 0; i < n; i++) {
        const big = hash(i * 7.3 + 5), y01 = (i * 0.5698402910 + 0.31) % 1;
        let x = 6 + ((i * 0.7548776662 + 0.17 + (hash(i * 3.1) - 0.5) * 0.11) % 1 + 1) % 1 * (W - 12), y = 7 + Math.abs(Math.pow(y01, 1.35) * floor + (hash(i * 5.7) - 0.5) * 34);
        let r = 0.4 + big * big * big * 1.05, a = (0.24 + big * 0.66) * dim * (1 - 0.35 * y01);
        if (C.yr > 0.001) {
          const dn = won[i], rr = dn == null ? null : C.ridges.get(absMonth(dn));
          if (rr) {
            const tx = rr.cx + (dn - rr.c) * rr.s, ty = rr.base - elev(dn, rr) * rr.amp - (marks.has(dn) ? 13 : 4.5), p = playOf(rr);
            const k = smooth(C.yr);
            x = lerp(x, tx, k); y = lerp(y, ty, k) - Math.sin(Math.PI * k) * 14;
            r = lerp(r, 0.95, k); a = lerp(a, dark ? 0.6 + 0.4 * rr.lit : 0.5 + 0.4 * rr.lit, k);
            if (p < 1) { const f = clamp((p * 1.15 - (tx - rr.x0) / (rr.x1 - rr.x0)) * 7, 0, 1); a *= f; r *= 1 + 1.6 * (f > 0 ? 1 - f : 0); }
          } else a *= 1 - C.yr;
        } else {
          const near = Math.hypot(x - C.lx, y - C.ly); a *= smooth((near - 12) / 34);
        }
        if (i >= bornFrom && born < 1 && C.yr === 0) {      // a new good day rises out of today's peak
          const k = ease(clamp(born, 0, 1)); x = lerp(seat.x, x, k); y = lerp(seat.y, y, k) - Math.sin(Math.PI * k) * 22;
          a = Math.max(a, 1 - k * k); r = lerp(2.2, r, k); glow(x, y, 16, I, 0.5 * (1 - k));
        }
        if (i === twinkle) { const k = (now - twinkleAt) / 900; if (k < 1) { const f = Math.sin(Math.PI * k); a = Math.min(1, a + 0.6 * f); r += 0.6 * f; glow(x, y, 10, I, 0.35 * f); } }
        dot(x, y, r, I(a));
      }
    }

    /* A milestone is a small flag on the day it happened, in every view. */
    function drawFlags(C) {
      if (!marks.size || C.g > 0.98) return;
      for (const [dn, kind] of marks) {
        const own = C.ridges.get(absMonth(dn)), r = own && own.own > 0.5 ? own : front(C);
        if (!r || dn > today) continue;
        const x = r.cx + (dn - r.c) * r.s, p = playOf(r);
        if (x < r.x0 - 1 || x > r.x1 + 1 || x < 3 || x > W - 9 || r.x0 + (r.x1 - r.x0) * outCubic(p) < x) continue;
        const y = r.base - elev(dn, r) * r.amp, small = r.amp < 60, tall = small ? 8 : 13, a = (1 - smooth(C.g)) * (small ? 0.55 + 0.45 * r.lit : 1) * r.a, ink2 = kind === 2 ? G : I;
        g.strokeStyle = ink2(0.9 * a); g.lineWidth = small ? 0.9 : 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - tall); g.stroke();
        g.fillStyle = ink2(0.95 * a); g.beginPath(); g.moveTo(x, y - tall); g.lineTo(x + tall * 0.58, y - tall * 0.78); g.lineTo(x, y - tall * 0.56); g.closePath(); g.fill();
      }
    }
    const playOf = (r) => {
      if (playAt < 0) return 1;
      const i = ((r.abs % 12) + 12) % 12;
      return clamp((performance.now() - playAt - i * 270) / 780, 0, 1);
    };
    const front = (C) => C.ridges.get(absMonth(picked));
    function apex(C, dn) {
      const r = front(C); if (!r) return { x: W / 2, y: H };
      const d = dn == null ? picked : dn;
      return { x: r.cx + (d - r.c) * r.s, y: r.base - elev(d, r) * r.amp };
    }

    function samples(r, prf, mixG, now) {
      const pts = [], d0 = r.c + (r.x0 - r.cx) / r.s, d1 = r.c + (r.x1 - r.cx) / r.s;
      const n = clamp(Math.ceil(r.s / 1.9), 5, 16);
      const play = playOf(r), xe = r.x0 + (r.x1 - r.x0) * outCubic(play);
      if (mixG > 0.999) { for (let x = -14, i = 0; x <= W + 14; x += 2, i++) pts.push({ x, y: prf.y[i], d: 0, e: 0 }); return pts; }
      for (let k = Math.floor(d0 * n); k <= Math.ceil(d1 * n); k++) {
        const d = k / n, x = r.cx + (d - r.c) * r.s;
        if (x < r.x0 - 0.5 || x > r.x1 + 0.5) continue;
        if (x > xe) break;
        const e = elev(d, r); let y = r.base - e * r.amp;
        if (mixG > 0) y = lerp(y, profY(prf, x), mixG);
        pts.push({ x, y, d, e, day: k % n === 0 });
      }
      return pts;
    }
    function trace(pts, a, b) { g.beginPath(); for (let i = a; i <= b; i++) i === a ? g.moveTo(pts[i].x, pts[i].y) : g.lineTo(pts[i].x, pts[i].y); }

    /* One ridge: a dark body that hides what is behind it, the faces that turn
       to the light, and the thin lit line of the crest. */
    function drawRidge(r, C, now, isFront, prf) {
      const gm = isFront ? smooth(C.g) : 0, pts = samples(r, prf, gm, now);
      if (pts.length < 2 || r.a < 0.004) return pts;
      const A = r.a, small = r.amp < 60, foot = r.base, last = pts.length - 1;
      // a month from before he began has no ridge, only its days
      let blank = r.own > 0.5; if (blank) for (let d = r.first; d <= r.lastDay && blank; d++) { const x = days.get(d); if (x && (x.known || x.v > 0.002)) blank = false; }
      // how far the past reaches; what is ahead is only a line of dots
      const edge = gm > 0.001 ? Infinity : today + 0.999;
      let end = blank ? -1 : last;
      if (!blank && edge !== Infinity) { end = -1; for (let i = 0; i <= last && (pts[i].d <= edge || pts[i].e > 0.002); i++) end = i; }
      let min = foot; for (let i = 0; i <= end; i++) if (pts[i].y < min) min = pts[i].y;

      if (isFront && gm < 0.98 && r.own < 0.9) {             // level ground in front of the far ridges
        const y = foot, gr = g.createLinearGradient(0, y - 46, 0, y + 1);
        gr.addColorStop(0, P(0)); gr.addColorStop(1, P((1 - gm) * (1 - r.own)));
        g.fillStyle = gr; g.fillRect(0, y - 46, W, 47); g.fillStyle = P((1 - gm) * (1 - r.own)); g.fillRect(0, y, W, H - y);
      }
      if (end > 0) {
        g.globalAlpha = A;
        const deep = foot + (small ? 0 : 40);
        trace(pts, 0, end); g.lineTo(pts[end].x, deep); g.lineTo(pts[0].x, deep); g.closePath();
        const body = g.createLinearGradient(0, min, 0, Math.max(min + 1, foot));
        const hz = r.hz * (dark ? 0.017 : 0.016);
        body.addColorStop(0, haze(hz + (dark ? 0.02 : 0.015))); body.addColorStop(1, haze(hz * (dark ? 1.5 : 0.4)));
        g.fillStyle = body; g.fill();

        // faces: from every summit a crease falls to the foot; one side is lit
        const faces = (1 - gm) * (small ? 0.8 : 1);
        if (faces > 0.02 && r.lit > 0.05) {
          const lo = [0];
          for (let i = 1; i < end; i++) if (pts[i].y > pts[i - 1].y && pts[i].y >= pts[i + 1].y) lo.push(i);
          lo.push(end);
          for (let q = 0; q + 1 < lo.length; q++) {
            let k = lo[q]; for (let i = lo[q]; i <= lo[q + 1]; i++) if (pts[i].y < pts[k].y) k = i;
            const top = pts[k], tall = foot - top.y;
            if (tall < 5 || lo[q + 1] - lo[q] < 2) continue;
            const seed = Math.round(top.d * 4), dir = clamp((C.lx - top.x) / (W * 0.3), -1, 1);
            const wL = top.x - pts[lo[q]].x, wR = pts[lo[q + 1]].x - top.x, lean = (hash(seed) - 0.5) * 0.7 - dir * 0.25;
            const crease = [[top.x, top.y]];
            for (let j = 1; j <= 5; j++) crease.push([top.x + (j / 5) * lean * Math.max(wL, wR) * 1.2 + (hash(seed + j * 9.1) - 0.5) * tall * 0.13 * (j < 5 ? 1 : 0.4), top.y + tall * (j / 5)]);
            for (const side of [-1, 1]) {
              const turned = 0.5 + 0.5 * side * dir, amt = dark ? turned : 1 - turned;      // light paper: shade the far side
              const a = (dark ? 0.03 + 0.31 * amt * amt : 0.02 + 0.15 * amt) * r.lit * faces;
              g.beginPath(); g.moveTo(top.x, top.y);
              const stop = side < 0 ? lo[q] : lo[q + 1];
              for (let i = k; side < 0 ? i >= stop : i <= stop; i += side) g.lineTo(pts[i].x, pts[i].y);
              const v = pts[stop], gully = lerp(v.x, crease[5][0], 0.55);
              g.lineTo(lerp(v.x, gully, 0.45) + (hash(seed + side) - 0.5) * 5, lerp(v.y, foot, 0.4)); g.lineTo(gully, foot); g.lineTo(crease[5][0], foot);
              for (let j = 4; j > 0; j--) g.lineTo(crease[j][0], crease[j][1]);
              g.closePath();
              const f = g.createLinearGradient(0, top.y, 0, foot);
              f.addColorStop(0, I(a)); f.addColorStop(0.4, I(a * 0.45)); f.addColorStop(r.s < 16 && !small ? 0.62 : 0.85, I(0)); f.addColorStop(1, I(0));
              g.fillStyle = f; g.fill();
            }
          }
        }
        if (gm > 0.01) slopeLight(pts, prf, C, gm);
        // the crest
        g.lineJoin = 'round'; g.lineCap = 'round';
        const line = g.createLinearGradient(0, min, 0, foot + 2);
        const la = (dark ? 0.95 : 0.85) * (0.18 + 0.82 * r.lit) * (gm > 0.5 ? lerp(1, 0.5, gm) : 1);
        line.addColorStop(0, I(la)); line.addColorStop(1, I(la * (small ? 0.42 : 0.26)));
        trace(pts, 0, end); g.strokeStyle = line; g.lineWidth = isFront && !small ? 1.35 : small ? 0.9 + 0.35 * r.lit : 0.9; g.stroke();
        g.globalAlpha = 1;
      }
      // the days ahead: one dot each, on level ground
      if (gm < 0.98) {
        const play = playOf(r), xe = r.x0 + (r.x1 - r.x0) * outCubic(play);
        const a0 = Math.max(blank ? -Infinity : today + 1, Math.ceil(r.c + (r.x0 - r.cx) / r.s)), a1 = Math.floor(r.c + (r.x1 - r.cx) / r.s);
        for (let d = a0; d <= a1; d++) {
          if (r.own > 0.5 && (d < r.first || d > r.lastDay)) continue;
          const x = r.cx + (d - r.c) * r.s; if (x > xe) break;
          if (!small && elev(d, r) > 0.02) continue;
          const other = !small && (d < r.first || d > r.lastDay) ? 0.5 : 1;
          dot(x, r.base, small ? 0.7 : 1.05, I((small ? 0.2 + 0.22 * r.lit : 0.42) * A * other * (1 - gm)));
        }
      }
      return pts;
    }
    function mist(y, a) {
      const h = 62, m = g.createLinearGradient(0, y - h, 0, y + 10);
      m.addColorStop(0, dark ? I(0) : P(0)); m.addColorStop(0.75, dark ? I(a) : P(a * 9)); m.addColorStop(1, dark ? I(a * 0.4) : P(a * 6));
      g.fillStyle = m; g.fillRect(0, y - h, W, h + 10);
    }

    function slopeLight(pts, prf, C, k) {
      const foot = H - 6;
      trace(pts, 0, pts.length - 1); g.lineTo(W + 14, foot); g.lineTo(-14, foot); g.closePath();
      const f = g.createLinearGradient(0, prf.geo.top, 0, foot);
      f.addColorStop(0, I((dark ? 0.13 : 0.07) * k)); f.addColorStop(0.6, I((dark ? 0.045 : 0.03) * k)); f.addColorStop(1, I(0));
      g.fillStyle = f; g.fill();
      g.save(); g.clip(); g.lineJoin = 'round';                   // light catching the edge, fading inwards
      for (let q = 0; q < 12; q++) { trace(pts, 0, pts.length - 1); g.strokeStyle = I((dark ? 0.015 : 0.009) * k); g.lineWidth = 3 + q * 5; g.stroke(); }
      g.restore();
    }
    function short(text, max) {
      if (g.measureText(text).width <= max) return text;
      let s = text; while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1);
      return s.trim().replace(/[ ,.;:-]+$/, '') + '…';
    }
    function drawSteps(C, prf, now, crest) {
      const k = smooth((C.g - 0.45) / 0.55); labels = [];
      const surf = (x) => {                       // the surface as it is drawn this frame, mid-move included
        if (C.g > 0.999 || !crest || crest.length < 2) return profY(prf, x);
        let i = 1; while (i < crest.length - 1 && crest[i].x < x) i++;
        const a = crest[i - 1], b = crest[i]; return lerp(a.y, b.y, clamp((x - a.x) / Math.max(0.01, b.x - a.x), 0, 1));
      };
      const sx = prf.geo.sx, ty = surf(sx), full = goal && goal.reached, col = full ? G : I;
      if (k <= 0) return;
      // the marker at the top
      g.strokeStyle = col(0.9 * k); g.lineWidth = 1.3; g.lineCap = 'round';
      g.beginPath(); g.moveTo(sx, ty); g.lineTo(sx, ty - 19 * k); g.stroke();
      g.beginPath(); g.moveTo(sx, ty - 19 * k); g.lineTo(sx + 11, ty - 15.2 * k); g.lineTo(sx, ty - 11.4 * k); g.closePath();
      if (full) { g.fillStyle = G(k); g.fill(); } else g.stroke();
      if (!goal || goal.none) return;
      const L = prf.geo.L, seat = spot(prf, C.walk);
      // the part already behind him, lit
      if (C.walk > -1) {
        g.beginPath(); let on = false;
        for (let x = -14; x <= seat.x; x += 2) { const y = surf(x); on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; }
        g.lineTo(seat.x, surf(seat.x)); g.strokeStyle = I(0.92 * k); g.lineWidth = 1.5; g.stroke();
      }
      L.forEach((l0, i) => {
        const mid = l0.x + l0.w / 2, l = { x: l0.x, w: l0.w, y: C.g > 0.999 && !profFrom ? l0.y : surf(mid) };
        const s = goal.steps[i]; if (!s) return;
        const done = full || s.done, now1 = i === goal.at;
        g.strokeStyle = I((done || now1 ? 1 : 0.62) * k); g.lineWidth = now1 ? 2.2 : 1.7;
        g.beginPath(); g.moveTo(l.x, l.y); g.lineTo(l.x + l.w, l.y); g.stroke();
        g.font = (now1 ? 650 : 520) + ' ' + (L.length > 7 ? 11 : 11.5) + 'px ' + FONT; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
        let x = l.x, y = l.y + 14, edge = W - 10; while (edge > sx && profY(prf, edge) > y - 13) edge -= 4;
        const max = edge - 8 - l.x; let txt = short(s.label, max);
        if (txt !== s.label) {                   // no room in the slope: the sky beside it usually has some
          const room = l.x - 26, alt = short(s.label, room);
          if (alt.length > txt.length) { txt = alt; g.textAlign = 'right'; x = l.x - 12; y = l.y + 3; }
        }
        g.fillStyle = I((now1 ? 1 : done ? 0.62 : 0.62) * k); g.fillText(txt, x, y);
        const w = g.measureText(txt).width;
        labels.push({ i, x: g.textAlign === 'right' ? x - w : x, y: y - 10, w, h: 13, text: txt });
      });
      g.textAlign = 'left';
    }

    /* The point of light: he is here. */
    function lamp(x, y, k, isGreen, now, since) {
      const col = isGreen ? G : I, b = since < 2200 ? 1 - outCubic(since / 2200) : 0;
      glow(x, y, (dark ? 38 : 24) + 60 * b, col, (dark ? 0.5 : 0.2) * k + 0.4 * b * k);
      if (b > 0) { g.beginPath(); g.arc(x, y, 6 + 46 * (1 - b), 0, TAU); g.strokeStyle = col(0.5 * b * k); g.lineWidth = 1.2; g.stroke(); }
      dot(x, y, 3.4 + 1.6 * b, isGreen ? G(k) : dark ? 'rgba(255,255,255,' + clamp(k, 0, 1).toFixed(3) + ')' : I(k));
    }

    function drawRun(pts, stopX, now, dur, col) {
      const t = (now - runAt) / dur; if (t < 0 || t >= 1 || !pts.length) return;
      const head = lerp(pts[0].x, stopX, ease(t)), len = 120, fade = Math.sin(Math.PI * Math.min(1, t * 1.05));
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
      const gr = g.createLinearGradient(head - len, 0, head, 0); gr.addColorStop(0, col(0)); gr.addColorStop(1, col(fade));
      g.beginPath(); let on = false;
      for (const p of pts) { if (p.x < head - len || p.x > head) continue; on ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); on = true; }
      g.strokeStyle = gr; g.lineWidth = 2.4; g.stroke(); g.globalAlpha = 0.22; g.lineWidth = 8; g.stroke();
      g.restore();
    }

    function draw(now) {
      if (!W || !H || !cur) return;
      frames++;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const C = cur, f0 = absMonth(picked), prf = C.g > 0 ? profile(now) : null;
      const list = [...C.ridges.values()].sort((a, b) => a.abs - b.abs);
      for (const r of list) { r.near = picked; r.days = null; }
      drawLight(C);
      if (C.yr < 0.999) { g.globalAlpha = 1; }
      if (C.yr < 0.5) drawStars(C, now);
      let crest = null;
      const still = 1 - C.yr;
      for (const r of list) {
        const isF = r.abs === f0;
        const pts = drawRidge(r, C, now, isF, prf);
        if (isF) crest = pts;
        else if (r.hz > 0.2 && still > 0.05) mist(r.base, 0.05 * r.a * still);
        if (C.yr > 0.02) {
          const p = playOf(r), lit = absMonth(today) === r.abs, n = ((r.abs % 12) + 12) % 12;
          g.font = (lit ? 700 : 550) + ' 11px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
          g.fillStyle = I((lit ? 1 : 0.55) * smooth(C.yr) * r.a * (0.45 + 0.55 * p)); 
          // level with the ridge itself: a month with nothing yet lies on the ground
          let sum = 0; for (let d = r.first; d <= r.lastDay; d++) sum += height(d, false);
          g.fillText(INITIAL[n], 20, r.base + 4 - Math.min(9, (sum / 28) * r.amp * 0.62)); g.textAlign = 'left';
        }
      }
      if (C.yr >= 0.5) drawStars(C, now);
      drawFlags(C);
      // the near ground dissolves into the page
      if (still > 0.02) {
        const m = g.createLinearGradient(0, H - 24, 0, H); m.addColorStop(0, P(0)); m.addColorStop(1, P(still)); g.fillStyle = m; g.fillRect(0, H - 24, W, 24);
      }
      const r = front(C);
      if (r && C.g < 0.6) {
        const k = 1 - smooth(C.g / 0.6), s = apex(C), future = picked > today;
        if (C.mon > 0.02 || future) {           // the picked day, dropped to its place on the ground
          const a = Math.max(C.mon, future ? 1 : 0) * k * still;
          const top = future ? r.base - 30 : s.y, ln = g.createLinearGradient(0, top, 0, r.base + 8);
          ln.addColorStop(0, I(future ? 0 : 0.7 * a)); ln.addColorStop(1, I(future ? 0.6 * a : 0.25 * a));
          g.strokeStyle = ln; g.lineWidth = 1; g.beginPath(); g.moveTo(s.x, top); g.lineTo(s.x, r.base + (future ? -5 : 8)); g.stroke();
        }
        if (picked !== today && r.own < 0.5) {   // today keeps a small ring of its own
          const t = apex(C, today);
          if (t.x > 4 && t.x < W - 4) { g.beginPath(); g.arc(t.x, t.y - 7, 2.6, 0, TAU); g.strokeStyle = I(0.7 * k * still); g.lineWidth = 1.1; g.stroke(); }
        }
        if (future) { if (still > 0.02) { g.beginPath(); g.arc(s.x, s.y, 4, 0, TAU); g.fillStyle = P(1); g.fill(); g.strokeStyle = I(0.95 * k * still); g.lineWidth = 1.4; g.stroke(); } }
        else {
          if (runKind && crest) drawRun(crest, s.x, now, 950, I);
        }
      }
      if (prf) {
        if (crest && runKind && C.g > 0.6) drawRun(crest, spot(prf, C.walk).x, now, 950, I);
        drawSteps(C, prf, now, crest);
      } else labels = [];
      // one light in every view; between them it travels, it never jumps
      if (r) {
        const a = apex(C), here = picked > today || (view === 'year' && picked !== today) ? 1 - Math.max(C.yr, picked > today ? 1 : 0) : 1;
        const k = smooth(C.g), on = goal && !goal.none && prf, b = on ? spot(prf, C.walk) : a, inGoals = C.g > 0.5;
        const alpha = lerp(here * (C.yr > 0.5 ? smooth(playOf(r)) : 1), on ? 1 : 0, k), size = 1 - 0.5 * C.yr;
        g.save(); g.translate(lerp(a.x, b.x, k), lerp(a.y, b.y, k) - 1); g.scale(size, size);
        if (alpha > 0.01) lamp(0, 0, alpha, inGoals ? goal && goal.reached : fullNow, now, now - (inGoals ? reachedAt : fullAt));
        g.restore();
      }
    }

    // --------------------------------------------------------------- motion --
    function settle(dt) {
      let busy = false;
      const n = Math.max(1, Math.ceil(dt / 8)), h = dt / n / 1000;
      for (const d of days.values()) {
        if (Math.abs(d.to - d.v) < 0.0008 && Math.abs(d.vel) < 0.004) { d.v = d.to; d.vel = 0; continue; }
        for (let i = 0; i < n; i++) { d.vel += ((d.to - d.v) * 95 - d.vel * 11.5) * h; d.v = Math.max(0, d.v + d.vel * h); }
        busy = true;
      }
      return busy;
    }
    function step(now) {
      const dt = clamp(now - last, 0, 48); last = now;
      let busy = settle(dt);
      const T = target();
      if (moving) {
        const t = (now - t0) / MOVE;
        if (t >= 1) { moving = false; from = null; cur = T; } else { cur = mix(from, T, ease(clamp(t, 0, 1))); busy = true; }
      } else cur = T;
      if (now - runAt < 950) busy = true; else runKind = '';
      if (now - fullAt < 2200 || now - bornAt < 1300 || now - reachedAt < 2200 || now - twinkleAt < 900 || (profFrom && now - profAt < 640)) busy = true;
      if (playAt >= 0) { if (now - playAt > 11 * 270 + 800) { playAt = -1; busy = true; } else busy = true; }
      draw(now);
      return busy;
    }
    function tick() {
      raf = 0;
      if (dead) return;
      if (!canvas.isConnected || document.hidden || !seen) { last = 0; return; }
      if (step(performance.now())) raf = requestAnimationFrame(tick); else rest();
    }
    function wake() {
      clearTimeout(twinkleTimer); twinkleTimer = 0;
      if (dead || raf) return;
      last = performance.now(); raf = requestAnimationFrame(tick);
    }
    function rest() {                             // now and then one star catches the light
      clearTimeout(twinkleTimer); twinkleTimer = 0;
      if (dead || reduced() || stars < 1 || view === 'year') return;
      twinkleTimer = setTimeout(() => {
        if (dead || !canvas.isConnected || document.hidden || !seen) return;
        twinkle = Math.floor(Math.random() * stars); twinkleAt = performance.now(); wake();
      }, 9000 + Math.random() * 7000);
    }
    function finish() {                           // no motion: straight to where it all ends
      moving = false; from = null; profFrom = null; playAt = -1; runKind = '';
      runAt = fullAt = bornAt = reachedAt = twinkleAt = -1e9;
      for (const d of days.values()) { d.v = d.to; d.vel = 0; }
      cur = target(); cancelAnimationFrame(raf); raf = 0; draw(performance.now()); rest();
    }

    function resize() {
      if (dead) return;
      const w = host.clientWidth, h = host.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;
      if (w === W && h === H && d === dpr && canvas.width) return;
      W = w; H = h; dpr = d; canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
      if (view) { if (!raf && !moving) cur = target(); if (cur) draw(performance.now()); if (!reduced()) wake(); }
    }

    // ----------------------------------------------------------------- data --
    function set(v, d, o) {
      if (dead) return;
      const next = ['day', 'month', 'goals', 'year'].includes(v) ? v : 'day';
      const animate = !(o && o.animate === false) && !reduced() && !!cur;
      const now = performance.now();
      if (animate && W) { from = cur; if (raf || moving) step(now), from = cur; }
      const wasPicked = picked, wasView = view, hadStars = stars, wasFull = fullNow;
      theme(); view = next; data = d || null;
      if (next !== 'goals') { marks = new Map(); for (const f of d && Array.isArray(d.marks) ? d.marks : []) { const dn = f && toDay(f.key); if (dn != null) marks.set(dn, f.goal || marks.get(dn) === 2 ? 2 : 1); } }
      if (next === 'day' || next === 'month') {
        d = d || {};
        today = num(toDay(d.today), localToday()); picked = num(toDay(d.date), today); hour = clamp(num(d.hour, 12), 0, 24);
        for (const x of Array.isArray(d.days) ? d.days : []) {
          const dn = x && toDay(x.key); if (dn == null) continue;
          put(dn, num(x.value, null), x.won, x.future || dn > today, !animate);
        }
        if (picked <= today && num(d.score, null) != null) { const w = days.get(picked); put(picked, d.score, w && w.won, false, !animate); }
        stars = Math.max(0, Math.min(366, Math.round(num(d.stars, 0))));
        fullNow = !!d.full && picked <= today;
        if (animate && wasView === next && picked === wasPicked) {
          if (stars > hadStars) { bornFrom = hadStars; bornAt = now + 250; }
          if (fullNow && !wasFull) fullAt = now + 260;
        }
      } else if (next === 'goals') {
        setGoal(d, !animate);
      } else {
        d = data = Object.assign({}, d || {});
        d.year = num(d.year, new Date().getFullYear());
        const td = toDay(d.today); today = td != null ? td : (d.year < new Date().getFullYear() ? firstOf((d.year + 1) * 12) - 1 : localToday());
        if (Math.floor(absMonth(picked) / 12) !== d.year) picked = Math.floor(absMonth(today) / 12) === d.year ? today : firstOf(d.year * 12);
        let n = 0;
        for (const m of Array.isArray(d.months) ? d.months : []) {
          if (!m || !(m.m >= 0 && m.m < 12)) continue;
          const a = firstOf(d.year * 12 + m.m), list = (Array.isArray(m.days) ? m.days : []).slice(0, 31), len = lenOf(d.year * 12 + m.m);
          // the month says how many good days it had: they are its highest
          const best = new Set(list.map((x, i) => [num(x, -1), i]).filter((x) => x[0] >= 0).sort((p, q) => q[0] - p[0]).slice(0, Math.max(0, num(m.won, 0))).map((x) => x[1]));
          n += best.size;
          list.forEach((x, i) => { if (i < len) put(a + i, num(x, null), best.has(i), a + i > today, !animate); });
        }
        stars = n;
        if (d.play && playAt < 0 && !reduced()) playAt = now + (wasView === 'year' ? 60 : 420);
      }
      if (next !== 'year') playAt = -1;
      canvas.setAttribute('aria-label', describe());
      resize();
      if (!W || !H) return;
      if (!animate) return finish();
      const same = wasView === next && (next !== 'day' && next !== 'month' || wasPicked === picked);
      if (!same || moving || (next === 'goals' && from && goal && from.walk !== goal.at)) { t0 = now; moving = true; }
      wake();
    }
    function describe() {
      if (view === 'goals') return goal && !goal.none ? (goal.reached ? 'Goal reached' : 'Step ' + (goal.at + 1) + ' of ' + goal.steps.length) : 'No goal yet';
      if (view === 'year') return 'The year ' + data.year + ', ' + stars + ' good days';
      const d = data || {};
      return (view === 'month' ? 'The month up to ' : 'The day ') + toKey(picked) + (d.total ? ', ' + num(d.done, 0) + ' of ' + d.total + ' done' : '');
    }
    function pulse(kind) {
      if (dead || reduced()) return;
      const now = performance.now();
      runAt = now; runKind = kind || 'done';
      if (kind === 'full') { if (view === 'goals') reachedAt = now + 700; else fullAt = now + 700; }
      wake();
    }

    // ----------------------------------------------------------------- taps --
    function hit(x, y) {
      if (!cur || !W) return null;
      if (view === 'year') {
        let best = null, bd = 44;
        for (const r of cur.ridges.values()) { if (Math.floor(r.abs / 12) !== data.year) continue; const dd = Math.abs(y - (r.base - 7)); if (dd < bd) { bd = dd; best = r; } }
        return best ? { kind: 'month', m: ((best.abs % 12) + 12) % 12 } : null;
      }
      if (view === 'goals') {
        if (!prof || !goal) return null;
        for (const l of labels) if (x >= l.x - 4 && x <= l.x + l.w + 4 && y >= l.y - 2 && y <= l.y + l.h + 2) return { kind: 'step', i: l.i };
        let best = -1, bd = 44;
        prof.geo.L.forEach((l, i) => { const dd = Math.hypot(Math.max(0, Math.abs(x - l.x - l.w / 2) - l.w / 2), y - l.y); if (dd < bd) { bd = dd; best = i; } });
        return best < 0 ? null : { kind: 'step', i: best };
      }
      const r = front(cur); if (!r) return null;
      let dn = Math.round(r.c + (x - r.cx) / r.s);
      if (view === 'month') dn = clamp(dn, r.first, r.lastDay);
      const s = r.base - elev(dn, r) * r.amp;
      return y > s - 44 && y < r.base + 44 ? { kind: 'day', key: toKey(dn) } : null;
    }
    const onClick = (e) => {
      const b = canvas.getBoundingClientRect(), h = hit(e.clientX - b.left, e.clientY - b.top);
      if (h && opts.onPick) opts.onPick(h);
    };
    canvas.addEventListener('click', onClick);

    // ------------------------------------------------------------- lifecycle --
    const ro = window.ResizeObserver ? new ResizeObserver(() => resize()) : null; if (ro) ro.observe(host);
    const io = window.IntersectionObserver ? new IntersectionObserver((es) => { const was = seen; seen = es[es.length - 1].isIntersecting; if (seen && !was) { if (reduced()) finish(); else wake(); } }) : null; if (io) io.observe(canvas);
    const onShow = () => { if (!document.hidden && view) wake(); };
    document.addEventListener('visibilitychange', onShow);
    const recolour = () => { theme(); if (cur && !raf) draw(performance.now()); };
    const mo = new MutationObserver(recolour); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null; if (mq && mq.addEventListener) mq.addEventListener('change', recolour);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!dead) recolour(); });
    theme(); resize();

    return {
      set, pulse, resize,
      stats: () => ({ frames, busy: !!raf, view, stars, labels: labels.slice(), seat: cur && (view === 'goals' && prof ? spot(prof, cur.walk) : apex(cur)) }),
      destroy() {
        if (dead) return; dead = true;
        cancelAnimationFrame(raf); clearTimeout(twinkleTimer); if (ro) ro.disconnect(); if (io) io.disconnect(); mo.disconnect();
        if (mq && mq.removeEventListener) mq.removeEventListener('change', recolour);
        document.removeEventListener('visibilitychange', onShow); canvas.removeEventListener('click', onClick); canvas.remove();
      },
    };
  }

  window.BelaPlanScene = { mount };
})();
