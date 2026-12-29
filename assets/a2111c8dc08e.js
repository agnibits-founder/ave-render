/* FX: After Effects toolbox of roadmap-final. Plain script, global FX, no dependencies.
   Every effect returns f(t): it sets the complete state for ANY t, in any order (no clock, no CSS animation, seeded noise).
   Call all of them each frame:  window.setTime = FX.all(cam, title, mark, clip)   (awaits the async ones, e.g. FX.seq)

   Which style property an effect owns (two effects on one element are fine while they own different ones):
     camera -> transform (origin 0 0) · parallax / blurMove / whip -> translate + scale + filter (added to the element's own transform)
     wipe -> mask / clip-path / visibility · type -> only the spans it makes inside el · marker / lift / grain -> a new child of host
   Extra options ([] = default; ease = a name of FX.ease or your own function):
     type      out [none], outDur [.4], outStagger, by 'line', dist (rise, em), amount (blur / track, em), tracking (em), reverse; f.end = s when all rest
     camera    3rd argument {start:'run', end:'run'} = already moving at the first / still moving at the last key; {cx, cy} [960, 540] = where
               the point sits on screen (card layout: cx 630); {snap:true} = whole-pixel baselines. Same key twice = a hold.
     parallax  depth 0 = still, 1 = full move; make the far layer larger than the frame
     wipe      dir = the way the edge travels, soft [80] px, 0 = hard edge, mode 'out' wipes away
     whip      enter:true = el arrives from the other side. Two pictures: put both on ONE strip and whip the strip (no gap at the seam)
     blurMove  from / to also take o (opacity); blur [1] = strength, max [60]
     marker    rect or a list of rects (lines, drawn one after the other); dark (screen) is found from the page colour: over a dark
               SCREENSHOT say dark:true yourself; seed, pad, z
     lift      dim [.5], blur [3], radius [10], out, outDur; f.el = the lifted copy in host px: FX.marker(lifted.el, rectInHostPx, ..)
     seq       img or canvas; ext, pad [4], first [1]; f is async: use FX.all or await it
     replace   4th argument {w, h, radius}; quad = [[x,y] top left, top right, bottom right, bottom left] in host px
     grain     on the fixed stage, not inside the camera
   Never put will-change or transform: translateZ on something the camera zooms: it turns soft. */
(function () {
  'use strict';
  const W = 1920, H = 1080, FPS = 30;

  // ---------------------------------------------------------------- numbers
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const clamp01 = x => clamp(x, 0, 1);
  const lerp = (a, b, p) => a + (b - a) * p;
  const n5 = x => +x.toFixed(5);
  // Chromium snaps the baseline of upright text to whole pixels: in a slow move type then steps up and down by 1 px.
  // This hair of skew (at most 0.5 px at the edge of the frame) switches the snap off: measured 0.9 px steps -> under 0.2 px.
  const HAIR = .0005;

  function bezier(x1, y1, x2, y2) {  // CSS cubic-bezier, solved by bisection-safe Newton
    const f = (a, b, s) => ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
    const d = (a, b, s) => 3 * (1 - 3 * b + 3 * a) * s * s + 2 * (3 * b - 6 * a) * s + 3 * a;
    return p => {
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      let lo = 0, hi = 1, s = p;
      for (let i = 0; i < 24; i++) {
        const e = f(x1, x2, s) - p;
        if (Math.abs(e) < 1e-7) break;
        if (e > 0) hi = s; else lo = s;
        const k = d(x1, x2, s), nx = k > 1e-4 ? s - e / k : -1;
        s = nx > lo && nx < hi ? nx : (lo + hi) / 2;
      }
      return f(y1, y2, s);
    };
  }
  const ease = {
    linear: p => clamp01(p),
    out: bezier(.2, .8, .2, 1),                 // arrivals
    in: bezier(.55, 0, .9, .35),                // exits
    inOut: bezier(.65, 0, .35, 1),              // moves
    expo: bezier(.16, 1, .3, 1),                // fast start, very long soft landing
    back: p => { p = clamp01(p); const c = .9, q = p - 1; return 1 + (c + 1) * q * q * q + c * q * q; },  // about 4% past, once
    sine: p => .5 - .5 * Math.cos(Math.PI * clamp01(p)),   // slow drifts
    whip: bezier(.8, 0, .12, 1),                // whip pan
  };
  const easer = e => typeof e === 'function' ? e : ease[e] || ease.out;
  const prog = (t, at, dur, e = 'out') => dur > 0 ? easer(e)(clamp01((t - at) / dur)) : t >= at ? 1 : 0;

  function rng(seed) {  // mulberry32
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  const hash = (n, seed) => rng((n * 2654435761 + seed * 40503) >>> 0)();

  // ---------------------------------------------------------------- dom
  const NS = 'http://www.w3.org/2000/svg';
  const $ = el => typeof el === 'string' ? document.querySelector(el) : el;
  function svg(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function need(el, who) {
    const e = $(el);
    if (!e) throw new Error(`${who}: element not found: ${el}`);
    return e;
  }
  function place(host) {  // an absolute child needs a positioned host
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  }
  // an <img> cannot have children: use its parent; off() = where the image sits in it (read late: the scene may be hidden now)
  function hostOf(el, who) {
    const own = need(el, who), pic = /^(IMG|CANVAS)$/.test(own.tagName), host = pic ? own.parentElement : own;
    place(host);
    return [host, pic ? () => [own.offsetLeft, own.offsetTop] : () => [0, 0]];
  }

  // ---------------------------------------------------------------- motion blur
  let defs = null, uid = 0;
  function blurDefs() {
    if (!defs || !defs.isConnected) {
      const s = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true' });
      s.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
      (document.body || document.documentElement).appendChild(s);
      defs = svg('defs', {}, s);
    }
    return defs;
  }
  // set(sx, sy): blur in the element's own px, per axis; below 0.4 px the filter is taken off (resting things stay sharp)
  function smear(el) {
    const own = el.style.filter && el.style.filter !== 'none' ? el.style.filter + ' ' : '';
    let f, g, on = false;
    return (sx, sy) => {
      sx = Math.abs(sx); sy = Math.abs(sy);
      if (sx < .4 && sy < .4) {
        if (on) el.style.filter = own.trim();
        on = false;
        return;
      }
      if (!f) {
        const id = 'fxmb' + (++uid);
        f = svg('filter', { id, filterUnits: 'objectBoundingBox', 'color-interpolation-filters': 'sRGB' }, blurDefs());
        g = svg('feGaussianBlur', { in: 'SourceGraphic' }, f);
        f._url = `url(#${id})`;
      }
      const mx = 3 * sx / Math.max(1, el.offsetWidth || W) + .02, my = 3 * sy / Math.max(1, el.offsetHeight || H) + .02;
      f.setAttribute('x', n5(-mx)); f.setAttribute('width', n5(1 + 2 * mx));
      f.setAttribute('y', n5(-my)); f.setAttribute('height', n5(1 + 2 * my));
      g.setAttribute('stdDeviation', `${sx.toFixed(2)} ${sy.toFixed(2)}`);
      el.style.filter = own + f._url;
      on = true;
    };
  }
  const SHUTTER = .2;  // gaussian sigma per px of travel in one frame (about a 250 degree shutter)
  const speed = (pos, t) => (pos(t + .5 / FPS) - pos(t - .5 / FPS));  // px per frame, centred

  // ---------------------------------------------------------------- type
  let fontRev = 0;
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => fontRev++);
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('hi', { granularity: 'grapheme' }) : null;
  const INDIC = /[ऀ-෿]/, DESC = /[gjpqyQJ,;()[\]{}|/@ऀ-෿]/;
  function graphemes(s) {
    const raw = seg ? Array.from(seg.segment(s), x => x.segment) : Array.from(s), out = [];
    for (const g of raw) {  // half letter + next letter stay one shape
      if (out.length && (/[\u094D\u200D]$/.test(out[out.length - 1]) || /^\p{M}/u.test(g))) out[out.length - 1] += g;
      else out.push(g);
    }
    return out;
  }

  const TYPE = {
    rise: { by: 'word', dur: .7, ease: 'expo' },
    mask: { by: 'word', dur: .8, ease: 'expo' },
    blur: { by: 'word', dur: .7, ease: 'out' },
    track: { by: 'char', dur: 1.1, ease: 'expo' },
  };
  const STAGGER = { char: .024, word: .07, line: .12 };

  function type(target, o = {}) {
    const el = need(target, 'FX.type');
    const style = TYPE[o.style] ? o.style : 'rise', d = TYPE[style];
    const at = o.at || 0, by = o.by || d.by, dur = o.dur ?? d.dur, e = easer(o.ease || d.ease);
    const stagger = o.stagger ?? (style === 'track' ? 0 : STAGGER[by]);
    const outAt = o.out ?? Infinity, outDur = o.outDur ?? .4, outStagger = o.outStagger ?? stagger * .4;
    const split = by === 'char' || style === 'track';
    let words = null, units = [], count = 1, rev = -1, ok = false;

    function build() {
      const cs = getComputedStyle(el);
      if (o.tracking !== undefined) el.style.letterSpacing = o.tracking + 'em';
      else if (cs.letterSpacing === 'normal' && parseFloat(cs.fontSize) >= 48 && !INDIC.test(el.textContent))
        el.style.letterSpacing = '-0.012em';
      el.style.fontKerning = 'normal';
      words = [];
      const nodes = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) if (walk.currentNode.nodeValue.trim()) nodes.push(walk.currentNode);
      for (const node of nodes) {
        const frag = document.createDocumentFragment();
        for (const part of node.nodeValue.split(/([ \t\r\n]+)/)) {
          if (!part) continue;
          if (/^[ \t\r\n]+$/.test(part)) { frag.appendChild(document.createTextNode(part)); continue; }
          const w = document.createElement('span');
          w.style.cssText = 'display:inline-block;white-space:nowrap';
          const word = { el: w, text: part, chars: [], indic: INDIC.test(part), parent: node.parentElement, rest: null };
          if (split) {
            for (const g of graphemes(part)) {
              const c = document.createElement('span');
              c.textContent = g;
              w.appendChild(c);
              word.chars.push({ el: c, text: g, margin: 0 });
            }
          } else w.textContent = part;
          frag.appendChild(w);
          words.push(word);
        }
        node.replaceWith(frag);
      }
    }

    function measure() {
      const box = el.getBoundingClientRect();
      if (!box.width || !el.offsetWidth) return false;   // hidden: try again on the next frame
      const k = box.width / el.offsetWidth;
      for (const w of words) {
        w.el.style.transform = w.el.style.clipPath = '';
        for (const c of w.chars) c.el.style.cssText = '';   // inline = shaped together, with kerning
      }
      const probes = new Map();
      for (const w of words) {
        const r = w.el.getBoundingClientRect();
        w.x = (r.left - box.left) / k; w.y = (r.top - box.top) / k; w.w = r.width / k; w.h = r.height / k;
        w.want = w.chars.map(c => { const q = c.el.getBoundingClientRect(); return [(q.left - r.left) / k, q.width / k]; });
        w.em = parseFloat(getComputedStyle(w.el).fontSize);
      }
      for (const w of words) {  // baseline from the top of the word box, once per parent
        if (!probes.has(w.parent)) {
          const p = document.createElement('span');
          p.style.cssText = 'display:inline-block;width:0;height:0';
          w.el.appendChild(p);
          probes.set(w.parent, (p.getBoundingClientRect().bottom - w.el.getBoundingClientRect().top) / k);
          p.remove();
        }
        w.base = probes.get(w.parent);
      }
      for (const w of words) for (const c of w.chars) c.el.style.display = 'inline-block';
      for (const w of words) {
        const own = w.chars.map(c => c.el.getBoundingClientRect().width / k);
        w.chars.forEach((c, i) => {
          c.x = w.want[i][0];
          c.margin = i ? w.want[i][0] - w.want[i - 1][0] - own[i - 1] : w.want[0][0];
        });
        w.rest = null;
      }
      // lines, order, what moves
      let line = -1, y = -1e9;
      const lines = [];
      for (const w of words) {
        if (Math.abs(w.y + w.base - y) > w.em * .5) { line++; y = w.y + w.base; lines.push([]); }
        w.line = line;
        lines[line].push(w);
      }
      const align = getComputedStyle(el).textAlign;
      for (const l of lines) {
        l.desc = l.some(w => DESC.test(w.text));
        l.indic = l.some(w => w.indic);
        const n = l.reduce((s, w) => s + (w.indic ? 1 : w.chars.length || 1), 0) + l.length - 1;
        l.pivot = align === 'center' ? (n - 1) / 2 : /right|end/.test(align) ? n - 1 : 0;
      }
      units = [];
      let ci = 0;
      words.forEach((w, wi) => {
        const l = lines[w.line];
        if (l.k === undefined) l.k = 0;
        const make = (node, i, x) => units.push({ el: node, w, i, x, em: w.em,
          foot: l.indic ? .42 : (by === 'line' ? l.desc : DESC.test(w.text)) ? .25 : .035, head: l.indic ? 1.15 : .84,
          slot: (l.k - l.pivot) });
        if (split) for (const c of w.chars) {
          make(c.el, by === 'char' ? ci : by === 'line' ? w.line : wi, c.x);
          ci++;
          if (!w.indic) l.k++;
        } else make(w.el, by === 'line' ? w.line : wi, 0);
        if (w.indic || !split) l.k++;
        l.k++;
      });
      count = 1 + Math.max(0, ...units.map(u => u.i));
      return true;
    }

    function prepare() {
      if (!words) build();
      if (!ok || rev !== fontRev) { rev = fontRev; ok = measure(); }
    }

    function draw(u, p, q) {  // p: 0 hidden -> 1 in place; q: 0 in place -> 1 gone
      const s = u.el.style, em = u.em;
      if (p <= 0 || q >= 1) { s.opacity = 0; s.transform = s.filter = s.clipPath = ''; return; }
      if (p >= 1 && q <= 0) { s.opacity = s.transform = s.filter = s.clipPath = ''; return; }
      let y = 0, x = 0, a = 1, b = 0;
      if (style === 'mask') {
        const span = (u.head + u.foot + .04) * em;
        y = q > 0 ? -q * span : (1 - p) * span;
        // the window stays on the baseline while the letters move through it
        const bottom = u.w.h - u.w.base - u.foot * em + y, top = u.w.base - (u.head + .12) * em - y;
        s.clipPath = `inset(${q > 0 ? top.toFixed(2) : (-em).toFixed(2)}px -0.4em ${bottom.toFixed(2)}px -0.4em)`;
      } else if (style === 'rise') {
        y = q > 0 ? -q * .3 * em : (1 - p) * (o.dist ?? .55) * em;
        a = q > 0 ? 1 - q : clamp01(p * 1.5);
      } else if (style === 'blur') {
        b = (q > 0 ? q : 1 - p) * (o.amount ?? .16) * em;
        y = q > 0 ? -q * .1 * em : (1 - p) * .14 * em;
        a = q > 0 ? 1 - q : clamp01(p * 1.25);
      } else {
        x = (q > 0 ? q * .5 : 1 - p) * (o.amount ?? .14) * em * u.slot;
        a = q > 0 ? 1 - q : clamp01(p * 1.6);
      }
      s.opacity = a >= 1 ? '' : a.toFixed(4);
      s.transform = `matrix(1,${HAIR},0,1,${x.toFixed(3)},${y.toFixed(3)})`;
      s.filter = b > .15 ? `blur(${b.toFixed(2)}px)` : '';
    }

    function f(t) {
      prepare();
      const state = new Map();
      const e2 = ease.in;
      for (const u of units) {
        const i = o.reverse ? count - 1 - u.i : u.i;
        const p = e(clamp01((t - at - i * stagger) / dur)), q = e2(clamp01((t - outAt - i * outStagger) / outDur));
        u.p = p; u.q = q;
        if (!(p >= 1 && q <= 0)) state.set(u.w, true);
      }
      for (const w of words) if (w.chars.length) {  // a resting word is one normal run of text again
        const rest = !state.has(w);
        if (rest !== w.rest) {
          for (const c of w.chars) {
            c.el.style.display = rest ? 'inline' : 'inline-block';
            c.el.style.marginLeft = rest || !c.margin ? '' : c.margin.toFixed(3) + 'px';
          }
          w.rest = rest;
        }
      }
      for (const u of units) draw(u, u.p, u.q);
    }
    Object.defineProperty(f, 'end', { get: () => { prepare(); return at + (count - 1) * stagger + dur; } });
    return f;
  }

  // ---------------------------------------------------------------- camera
  function pchip(ts, us, startRun, endRun) {  // monotone slopes
    const n = ts.length, m = new Array(n).fill(0), s = [];
    for (let i = 0; i < n - 1; i++) s.push((us[i + 1] - us[i]) / (ts[i + 1] - ts[i]));
    for (let i = 1; i < n - 1; i++) if (s[i - 1] > 0 && s[i] > 0) {
      const h0 = ts[i] - ts[i - 1], h1 = ts[i + 1] - ts[i], w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / s[i - 1] + w2 / s[i]);
    }
    if (startRun) m[0] = s[0];
    if (endRun) m[n - 1] = s[n - 2];
    return m;
  }
  function path(keys, o = {}) {  // -> at(t) = {x, y, z}; also used by FX.camera
    const K = keys.map(k => ({ ...k })).sort((a, b) => a.t - b.t);
    K.forEach((k, i) => {
      const b = i ? K[i - 1] : { x: W / 2, y: H / 2, z: 1 };
      for (const c of ['x', 'y', 'z']) if (k[c] === undefined) k[c] = b[c];
      k.l = Math.log(k.z);
    });
    for (let i = K.length - 1; i > 0; i--) if (K[i].t - K[i - 1].t < 1e-6) K.splice(i - 1, 1);
    const n = K.length;
    if (n === 1) return () => ({ x: K[0].x, y: K[0].y, z: K[0].z });
    const S = [], L = [0];
    for (let i = 0; i < n - 1; i++) {
      const a = K[i], b = K[i + 1], dl = b.l - a.l, zm = Math.exp((a.l + b.l) / 2);
      const d = Math.hypot((b.x - a.x) * zm / 960, (b.y - a.y) * zm / 960, dl);
      const g = Math.abs(dl) < 1e-4 ? q => q : q => Math.expm1(-dl * q) / Math.expm1(-dl);   // straight zoom about one still point
      const dg = Math.abs(dl) < 1e-4 ? () => 1 : q => -dl * Math.exp(-dl * q) / Math.expm1(-dl);
      S.push({ d, g, dg, dl, dx: b.x - a.x, dy: b.y - a.y, T: b.t - a.t });
      L.push(L[i] + d);
    }
    const M = pchip(K.map(k => k.t), L, o.start === 'run', o.end === 'run');
    // speed that each side would have at a key, and the shared one (round corners, no stop)
    S.forEach((s, i) => {
      const r0 = s.d > 1e-9 ? M[i] / s.d : 0, r1 = s.d > 1e-9 ? M[i + 1] / s.d : 0;
      s.n0 = [s.dx * s.dg(0) * r0, s.dy * s.dg(0) * r0, s.dl * r0];
      s.n1 = [s.dx * s.dg(1) * r1, s.dy * s.dg(1) * r1, s.dl * r1];
      s.c0 = [0, 0, 0]; s.c1 = [0, 0, 0];
    });
    for (let i = 1; i < n - 1; i++) {
      const a = S[i - 1].n1, b = S[i].n0, la = Math.hypot(a[0], a[1]), lb = Math.hypot(b[0], b[1]);
      const cos = la > 1e-9 && lb > 1e-9 ? (a[0] * b[0] + a[1] * b[1]) / (la * lb) : 0, w = (1 + cos) / 2;
      const v = [(a[0] + b[0]) / 2 * w, (a[1] + b[1]) / 2 * w, a[2] * b[2] > 0 ? 2 * a[2] * b[2] / (a[2] + b[2]) : 0];
      for (let c = 0; c < 3; c++) { S[i - 1].c1[c] = v[c] - a[c]; S[i].c0[c] = v[c] - b[c]; }
    }
    return t => {
      if (t <= K[0].t && o.start !== 'run') return { x: K[0].x, y: K[0].y, z: K[0].z };
      if (t >= K[n - 1].t && o.end !== 'run') return { x: K[n - 1].x, y: K[n - 1].y, z: K[n - 1].z };
      t = clamp(t, K[0].t, K[n - 1].t);
      let i = 0;
      while (i < n - 2 && t > K[i + 1].t) i++;
      const s = S[i], a = K[i], T = s.T, r = (t - a.t) / T, r2 = r * r, r3 = r2 * r;
      const h10 = r3 - 2 * r2 + r, h11 = r3 - r2;
      const u = s.d * (3 * r2 - 2 * r3) + T * (h10 * M[i] + h11 * M[i + 1]);
      const q = s.d > 1e-9 ? clamp01(u / s.d) : 0, g = s.g(q);
      const fix = c => T * (h10 * s.c0[c] + h11 * s.c1[c]);
      return { x: a.x + s.dx * g + fix(0), y: a.y + s.dy * g + fix(1), z: Math.exp(a.l + s.dl * q + fix(2)) };
    };
  }
  function camera(target, keys, o = {}) {
    const el = need(target, 'FX.camera'), at = path(keys, o), cx = o.cx ?? W / 2, cy = o.cy ?? H / 2, hair = o.snap ? 0 : HAIR;
    el.style.transformOrigin = '0 0';
    const f = t => {
      const c = at(t), z = c.z;
      el.style.transform = `matrix(${n5(z)},${hair},0,${n5(z)},${(cx - el.offsetLeft - z * c.x).toFixed(3)},${(cy - el.offsetTop - z * c.y - hair * c.x).toFixed(3)})`;
      return c;
    };
    f.at = at;
    return f;
  }

  // ---------------------------------------------------------------- parallax
  function parallax(layers, o = {}) {
    const a = { x: 0, y: 0, z: 1, ...o.from }, b = { x: 0, y: 0, z: 1, ...o.to };
    const at = o.at || 0, dur = o.dur ?? 5, e = easer(o.ease || 'sine'), cx = o.cx ?? W / 2, cy = o.cy ?? H / 2;
    const L = layers.map(l => ({ el: need(l.el, 'FX.parallax'), k: l.depth ?? 1 }));
    for (const { el } of L) if (el.textContent.trim()) el.style.rotate = HAIR + 'rad';
    return t => {
      const p = e(clamp01((t - at) / dur)), x = lerp(a.x, b.x, p), y = lerp(a.y, b.y, p);
      const lz = lerp(Math.log(a.z), Math.log(b.z), p);
      for (const { el, k } of L) {
        const s = Math.exp(lz * k);   // scaled about the middle of the frame, whatever the size of the layer
        const mx = el.offsetLeft + el.offsetWidth / 2 - cx, my = el.offsetTop + el.offsetHeight / 2 - cy;
        el.style.scale = n5(s);
        el.style.translate = `${((s - 1) * mx - x * k).toFixed(3)}px ${((s - 1) * my - y * k).toFixed(3)}px`;
      }
    };
  }

  // ---------------------------------------------------------------- wipe
  function wipe(target, o = {}) {
    const el = need(target, 'FX.wipe'), at = o.at || 0, dur = o.dur ?? .8, dir = o.dir || 'r', soft = o.soft ?? 80;
    const e = easer(o.ease || 'inOut'), out = o.mode === 'out', PAD = 60;
    const to = { r: 'right', l: 'left', d: 'bottom', u: 'top' }[dir], flat = dir === 'r' || dir === 'l';
    return t => {
      const p = e(clamp01((t - at) / dur)), s = el.style;
      const done = out ? p <= 0 : p >= 1, gone = out ? p >= 1 : p <= 0;
      s.visibility = gone ? 'hidden' : '';
      if (done || gone) { s.maskImage = s.clipPath = ''; return; }
      const len = (flat ? el.offsetWidth : el.offsetHeight) + 2 * PAD, x = p * (len + soft) - soft;
      if (soft <= 0) {
        const cut = (len - PAD - x).toFixed(2), rest = (x - PAD).toFixed(2), q = { r: 1, d: 2, l: 3, u: 0 };
        const v = [-PAD, -PAD, -PAD, -PAD].map(n => n + 'px');
        v[out ? (q[dir] + 2) % 4 : q[dir]] = (out ? rest : cut - 0) + 'px';
        s.clipPath = `inset(${v.join(' ')})`;
        return;
      }
      const [i, j] = out ? ['transparent', '#000'] : ['#000', 'transparent'];
      const m1 = x + soft * .35, m2 = x + soft * .65;   // eased edge: no visible line where the ramp starts
      const mid = k => `rgba(0,0,0,${out ? 1 - k : k})`;
      s.maskImage = `linear-gradient(to ${to},${i} ${x.toFixed(2)}px,${mid(.82)} ${m1.toFixed(2)}px,${mid(.18)} ${m2.toFixed(2)}px,${j} ${(x + soft).toFixed(2)}px)`;
      s.maskRepeat = 'no-repeat';
      s.maskClip = 'no-clip';
      s.maskOrigin = 'border-box';
      s.maskSize = `calc(100% + ${2 * PAD}px) calc(100% + ${2 * PAD}px)`;
      s.maskPosition = `-${PAD}px -${PAD}px`;
    };
  }

  // ---------------------------------------------------------------- moves with motion blur
  function blurMove(target, o = {}) {
    const el = need(target, 'FX.blurMove'), a = { x: 0, y: 0, s: 1, o: 1, ...o.from }, b = { x: 0, y: 0, s: 1, o: 1, ...o.to };
    const at = o.at || 0, dur = o.dur ?? .7, e = easer(o.ease || 'inOut'), k = (o.blur ?? 1) * SHUTTER, max = o.max ?? 60;
    const blur = smear(el), p = t => e(clamp01((t - at) / dur)), text = !!el.textContent.trim();
    return t => {
      const v = speed(p, t), q = p(t), s = Math.exp(lerp(Math.log(a.s), Math.log(b.s), q));
      el.style.translate = `${lerp(a.x, b.x, q).toFixed(3)}px ${lerp(a.y, b.y, q).toFixed(3)}px`;
      el.style.scale = n5(s);
      const op = lerp(a.o, b.o, clamp01(q * (b.o > a.o ? 1.6 : 1)));
      if (a.o !== 1 || b.o !== 1) el.style.opacity = op >= 1 ? '' : op.toFixed(4);
      // a scale move smears a little on both axes; blur is in own px, so divide by the scale
      const z = Math.abs((b.s - a.s) * v) * Math.min(el.offsetWidth, el.offsetHeight) * .12;
      const lim = n => Math.min(max, n);
      if (text) el.style.rotate = q > 0 && q < 1 ? HAIR + 'rad' : '';
      blur(lim(k * Math.hypot((b.x - a.x) * v, z) / s), lim(k * Math.hypot((b.y - a.y) * v, z) / s));
    };
  }
  function whip(target, o = {}) {
    const el = need(target, 'FX.whip'), at = o.at || 0, dur = o.dur ?? .55, dx = o.dx ?? (o.dy ? 0 : -W), dy = o.dy || 0;
    const e = easer(o.ease || 'whip'), k = (o.blur ?? 1) * SHUTTER, max = o.max ?? 70, off = o.enter ? 1 : 0;
    const blur = smear(el), p = t => e(clamp01((t - at) / dur));
    return t => {
      const v = speed(p, t), q = p(t) - off;
      el.style.translate = `${(dx * q).toFixed(2)}px ${(dy * q).toFixed(2)}px`;
      blur(Math.min(max, k * Math.abs(dx * v)), Math.min(max, k * Math.abs(dy * v)));
    };
  }

  // ---------------------------------------------------------------- colour helpers
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx2 = cv.getContext('2d', { willReadFrequently: true });
  function rgb(c) {
    cx2.clearRect(0, 0, 1, 1); cx2.fillStyle = '#000'; cx2.fillStyle = c; cx2.fillRect(0, 0, 1, 1);
    return Array.from(cx2.getImageData(0, 0, 1, 1).data);
  }
  const lum = c => { const f = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  function pageIsDark(host) {
    for (let n = host; n && n !== document; n = n.parentNode) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (c[3] > 128) return lum(c) < .2;
    }
    return false;
  }

  // ---------------------------------------------------------------- marker
  function noise1(seed, step) {  // smooth 1D noise, -1..1
    const r = rng(seed), v = Array.from({ length: 512 }, () => r() * 2 - 1);
    return x => { const u = x / step, i = Math.floor(u), f = u - i, s = f * f * (3 - 2 * f); return lerp(v[i & 511], v[(i + 1) & 511], s); };
  }
  function marker(target, rect, o = {}) {
    const [host, off] = hostOf(target, 'FX.marker'), rects = Array.isArray(rect) ? rect : [rect];
    const at = o.at || 0, dark = o.dark ?? pageIsDark(host), seed = o.seed ?? 7;
    let c = rgb(o.color || (dark ? '#7F52FF' : '#C4AEFF')).slice(0, 3);
    if (!dark) while (lum(c) < .5) c = c.map(v => v + (255 - v) * .06);   // multiply: black text must stay black on the ink
    else while (lum(c) > .12) c = c.map(v => v * .95);                      // screen: white text must stay readable
    const ink = `rgb(${c.map(Math.round)})`, deep = `rgb(${c.map(v => Math.round(v * (dark ? .8 : .86)))})`;
    const total = rects.reduce((s, r) => s + r.w, 0), dur = o.dur ?? clamp(.25 + total / 1500, .35, 1.4);
    const e = easer(o.ease || 'inOut');
    const S = svg('svg', {});
    S.style.cssText = `position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;mix-blend-mode:${dark ? 'screen' : 'multiply'};z-index:${o.z ?? 5}`;
    host.appendChild(S);
    let from = 0;
    const strokes = rects.map((r, i) => {
      const px = o.pad ?? r.h * .16, py = r.h * .04, h = r.h + 2 * py;
      const s = { x: r.x - px, y: r.y - py, w: r.w + 2 * px, h, a: from / total, b: (from += r.w) / total,
        top: noise1(seed + i * 17, 46), bot: noise1(seed + 5 + i * 17, 61), end: noise1(seed + 9 + i * 17, h / 5),
        amp: clamp(h * .028, .7, 3.2), tilt: (hash(i, seed) - .5) * h * .07, slant: h * .13 };
      s.body = svg('path', { fill: ink }, S);
      s.streak = svg('path', { fill: 'none', stroke: deep, 'stroke-width': n5(h * .07), 'stroke-opacity': .55 }, S);
      s.wet = svg('path', { fill: deep, 'fill-opacity': .5 }, S);
      return s;
    });
    // outline of the stroke from x0 to x1: uneven long edges, slanted chisel ends with soft corners
    function outline(s, x0, x1) {
      const up = [], dn = [], n = Math.max(2, Math.ceil((x1 - x0) / 7)), yy = x => s.tilt * ((x - s.x) / s.w - .5);
      const cr = Math.min(s.h * .1, (x1 - x0) / 3);
      for (let i = 0; i <= n; i++) {
        const x = lerp(x0, x1, i / n), edge = Math.max(0, 1 - Math.min(x - x0, x1 - x) / (cr || 1)), rd = edge * edge * cr;
        up.push([x + s.slant / 2, s.y + yy(x) + s.top(x) * s.amp + rd]);
        dn.push([x - s.slant / 2, s.y + s.h + yy(x) + s.bot(x) * s.amp - rd]);
      }
      const side = (x, sgn) => [.3, .5, .7].map(k => [x + s.slant * (.5 - k) + s.end(k * s.h + (sgn > 0 ? 90 : 0)) * s.amp * .7 + sgn * cr * .3, s.y + s.h * k + yy(x)]);
      return [...up, ...side(x1, 1), ...dn.reverse(), ...side(x0, -1).reverse()];
    }
    const d = pts => 'M' + pts.map(p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';
    return t => {
      const p = clamp01((t - at) / dur);
      S.style.display = p <= 0 ? 'none' : '';
      if (p <= 0) return;
      const [ox, oy] = off();
      S.style.left = ox + 'px'; S.style.top = oy + 'px';
      for (const s of strokes) {
        const q = e(clamp01((p - s.a) / (s.b - s.a))), x1 = s.x + s.w * q;
        const on = q > 0;
        for (const n of [s.body, s.streak, s.wet]) n.style.display = on ? '' : 'none';
        if (!on) continue;
        s.body.setAttribute('d', d(outline(s, s.x, x1)));
        let str = '';
        for (const k of [.09, .9]) {   // ink pools along both edges
          const n = Math.max(1, Math.ceil((x1 - s.x) / 16));
          for (let i = 0; i <= n; i++) {
            const x = lerp(s.x + 3, Math.max(s.x + 3, x1 - 3), i / n);
            str += (i ? 'L' : 'M') + (x + s.slant * (.5 - k)).toFixed(2) + ' ' + (s.y + s.h * k + s.tilt * ((x - s.x) / s.w - .5) + s.top(x * 1.7 + 300 * k) * s.amp * .8).toFixed(2);
          }
        }
        s.streak.setAttribute('d', str);
        s.wet.setAttribute('d', d(outline(s, s.x, Math.min(x1, s.x + s.h * .16))));   // where the pen went down
      }
    };
  }

  // ---------------------------------------------------------------- lift
  function lift(target, rect, o = {}) {
    const [host, off] = hostOf(target, 'FX.lift'), r = rect;
    const at = o.at || 0, dur = o.dur ?? .8, S1 = o.scale ?? 1.6, dx = o.dx || 0, dy = o.dy || 0, e = easer(o.ease || 'inOut');
    const out = o.out ?? Infinity, outDur = o.outDur ?? dur * .8, dim = o.dim ?? .5, bl = o.blur ?? 3, rad = o.radius ?? 10;
    const veil = document.createElement('div'), card = document.createElement('div');
    const page = host.cloneNode(true);
    veil.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:${o.z ?? 20}`;
    card.style.cssText = `position:absolute;width:${r.w}px;height:${r.h}px;overflow:hidden;pointer-events:none;z-index:${(o.z ?? 20) + 1}`;
    for (const [k, v] of Object.entries({ position: 'absolute', right: 'auto', bottom: 'auto', margin: '0', boxSizing: 'border-box', maxWidth: 'none', maxHeight: 'none',
      transform: 'none', translate: 'none', scale: 'none', filter: 'none', opacity: '1', visibility: 'visible', maskImage: 'none', clipPath: 'none' })) page.style[k] = v;
    const cs = host.querySelectorAll('canvas');
    page.querySelectorAll('canvas').forEach((c, i) => c.getContext('2d').drawImage(cs[i], 0, 0));
    for (const i of [...host.querySelectorAll('img'), ...page.querySelectorAll('img')]) i.decoding = 'sync';
    card.appendChild(page);
    host.append(veil, card);
    const f = t => {
      const p = e(clamp01((t - at) / dur)) * (1 - e(clamp01((t - out) / outDur)));
      const on = p > 0;
      veil.style.display = card.style.display = on ? '' : 'none';
      if (!on) return;
      const s = Math.exp(Math.log(S1) * p), b = bl * p, [ox, oy] = off(), x = r.x + ox, y = r.y + oy;
      card.style.left = x + 'px'; card.style.top = y + 'px';
      page.style.left = -x + 'px'; page.style.top = -y + 'px';
      page.style.width = host.offsetWidth + 'px'; page.style.height = host.offsetHeight + 'px';
      veil.style.backgroundColor = `rgba(${o.veil || '15,16,19'},${(dim * p).toFixed(4)})`;
      veil.style.backdropFilter = b > .15 ? `blur(${b.toFixed(2)}px)` : '';
      card.style.transform = `translate(${(dx * p).toFixed(3)}px,${(dy * p).toFixed(3)}px) scale(${n5(s)})`;
      card.style.borderRadius = (rad * p / s).toFixed(2) + 'px';
      const sh = (y, blur, spread, a) => `0 ${(y * p / s).toFixed(2)}px ${(blur * p / s).toFixed(2)}px ${(spread * p / s).toFixed(2)}px rgba(0,0,0,${(a * p).toFixed(3)})`;
      card.style.boxShadow = [sh(2, 4, 0, .22), sh(14, 28, -4, .26), sh(44, 90, -10, .34)].join(',');
    };
    f.el = page;     // the lifted part, in host px: FX.marker(lifted.el, {same host px}, ...) draws on it
    f.card = card;
    return f;
  }

  // ---------------------------------------------------------------- JPG sequence
  function seq(target, o = {}) {
    const el = need(target, 'FX.seq'), count = o.count, fps = o.fps ?? 30, at = o.at || 0, sp = o.speed ?? 1;
    const pad = o.pad ?? 4, ext = o.ext || 'jpg', first = o.first ?? 1, KEEP = o.keep ?? 6;
    if (!o.dir || !count) throw new Error('FX.seq: dir and count are needed');
    const url = i => `${o.dir.replace(/\/$/, '')}/${String(i + first).padStart(pad, '0')}.${ext}`;
    const cache = new Map();
    const canvas = el.tagName === 'CANVAS';
    let now = -1;
    if (!canvas) el.decoding = 'sync';
    function load(i) {
      let c = cache.get(i);
      if (!c) {
        const im = new Image();
        im.decoding = 'sync';
        im.src = url(i);
        c = { im, ready: im.decode().then(() => im) };
        c.ready.catch(() => {});
        cache.set(i, c);
      }
      return c.ready;
    }
    const index = t => clamp(Math.floor((t - at) * fps * sp + 1e-4), 0, count - 1);
    const f = async t => {
      const i = index(t);
      for (const k of cache.keys()) if (Math.abs(k - i) > KEEP) cache.delete(k);
      if (i !== now) {
        let im;
        try { im = await load(i); } catch (e) { throw new Error('FX.seq: cannot load ' + url(i)); }
        if (canvas) {
          if (el.width !== im.naturalWidth) { el.width = im.naturalWidth; el.height = im.naturalHeight; }
          el.getContext('2d').drawImage(im, 0, 0);
        } else {
          el.src = im.src;
          await el.decode();
        }
        now = i;
      }
      for (let k = 1; k <= 3; k++) if (i + k < count) load(i + k);
      return i;
    };
    f.index = index;
    return f;
  }

  // ---------------------------------------------------------------- count
  function counter(target, o = {}) {
    const el = need(target, 'FX.count'), a = o.from ?? 0, b = o.to ?? 0, at = o.at || 0, dur = o.dur ?? 1.1, e = easer(o.ease || 'out');
    const fmt = o.fmt || (v => Math.round(v).toLocaleString('en-IN'));
    el.style.fontVariantNumeric = 'tabular-nums';
    return t => {
      const p = e(clamp01((t - at) / dur)), s = String(fmt(p >= 1 ? b : p <= 0 ? a : lerp(a, b, p)));
      if (el.textContent !== s) el.textContent = s;
    };
  }

  // ---------------------------------------------------------------- screen replacement
  function homography(w, h, q) {  // rectangle 0..w, 0..h -> quad [tl, tr, br, bl]; column-major matrix3d
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q.map(p => Array.isArray(p) ? p : [p.x, p.y]);
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, ax = x1 - x2, bx = x3 - x2, ay = y1 - y2, by = y3 - y2;
    const D = ax * by - bx * ay;
    if (Math.abs(D) < 1e-9) throw new Error('FX.replace: the 4 corners are on one line');
    const g = (sx * by - bx * sy) / D, i = (ax * sy - sx * ay) / D;
    const m = [x1 - x0 + g * x1, y1 - y0 + g * y1, g, x3 - x0 + i * x3, y3 - y0 + i * y3, i];
    return [m[0] / w, m[1] / w, 0, m[2] / w, m[3] / h, m[4] / h, 0, m[5] / h, 0, 0, 1, 0, x0, y0, 0, 1];
  }
  function replace(target, img, quad, o = {}) {
    const host = need(target, 'FX.replace'), el = need(img, 'FX.replace');
    place(host);
    if (!host.contains(el)) host.appendChild(el);
    Object.assign(el.style, { position: 'absolute', left: '0', top: '0', right: 'auto', bottom: 'auto', margin: '0', maxWidth: 'none', transformOrigin: '0 0' });
    if (o.w) el.style.width = o.w + 'px';
    if (o.h) el.style.height = o.h + 'px';
    if (o.radius) { el.style.borderRadius = o.radius + 'px'; el.style.overflow = 'hidden'; }
    let last = quad;
    const set = q => {
      if (q && typeof q === 'object') last = q;   // called by FX.all with a time: only solves again
      const w = el.offsetWidth, h = el.offsetHeight;
      if (w && h) el.style.transform = `matrix3d(${homography(w, h, last).map(v => Number(v.toPrecision(9))).join(',')})`;
    };
    if (window.ResizeObserver) new ResizeObserver(() => set()).observe(el);   // image loaded, scene shown: before that frame is painted
    set();
    return set;   // set(quad) moves it (a tracked shot)
  }

  // ---------------------------------------------------------------- grain
  let tile = null;
  function noiseTile() {  // 512 px, mean exactly 128, soft 1.3 px grains, wraps on all sides
    if (tile) return tile;
    const N = 512, r = rng(20261228), a = new Float32Array(N * N), b = new Float32Array(N * N);
    for (let i = 0; i < a.length; i++) a[i] = r() + r() + r() - 1.5;
    let sum = 0, sq = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const l = (x + N - 1) % N, R = (x + 1) % N, u = ((y + N - 1) % N) * N, d = ((y + 1) % N) * N, m = y * N;
      const v = a[m + x] + .45 * (a[m + l] + a[m + R] + a[u + x] + a[d + x]) + .2 * (a[u + l] + a[u + R] + a[d + l] + a[d + R]);
      b[m + x] = v; sum += v; sq += v * v;
    }
    const mean = sum / b.length, sd = Math.sqrt(sq / b.length - mean * mean);
    tile = document.createElement('canvas');
    tile.width = tile.height = N;
    const c = tile.getContext('2d'), im = c.createImageData(N, N);
    for (let i = 0; i < b.length; i++) {
      const v = clamp(128 + (b[i] - mean) / sd * 51, 0, 255);   // sigma 0.2 of full scale
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255;
    }
    c.putImageData(im, 0, 0);
    return tile;
  }
  function grain(target, o = {}) {
    const stage = need(target, 'FX.grain'), amount = o.amount ?? .035, N = 512;
    place(stage);
    const w = o.w || stage.offsetWidth || W, h = o.h || stage.offsetHeight || H;
    const box = document.createElement('div'), c = document.createElement('canvas');
    box.style.cssText = `position:absolute;inset:0;overflow:hidden;pointer-events:none;mix-blend-mode:overlay;z-index:${o.z ?? 900};opacity:${n5(clamp01(amount / .2))}`;
    c.width = w + N; c.height = h + N;
    c.style.cssText = `position:absolute;left:0;top:0;width:${w + N}px;height:${h + N}px;max-width:none`;
    const g = c.getContext('2d');
    g.fillStyle = g.createPattern(noiseTile(), 'repeat');
    g.fillRect(0, 0, c.width, c.height);
    box.appendChild(c);
    stage.appendChild(box);
    return t => {
      const i = Math.round(t * FPS);
      c.style.transform = `translate(${-Math.floor(hash(i, 3) * N)}px,${-Math.floor(hash(i, 11) * N)}px)`;
    };
  }

  // ---------------------------------------------------------------- all together
  const all = (...fs) => async t => { await Promise.all(fs.flat(Infinity).filter(Boolean).map(f => f(t))); };

  window.FX = { clamp01, lerp, ease, prog, rng, type, camera, path, parallax, wipe, whip, blurMove, marker, lift, seq, count: counter,
    replace, grain, all };
})();
