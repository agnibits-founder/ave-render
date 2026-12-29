/* Grid look (GRID_LOOK.md): small parts, all drawn from t. Needs grid.css; no other dependency.
   GL.board(svg, {step 60, major 4})              the square grid, lives inside the world so it moves with the camera
   GL.wire(svg, 'M..L..', {color, width 3, ports})  line that draws itself: w.draw(p, back) p 0..1 (back = it goes away towards its start) · w.fade(o) · w.at(u) = {x, y}
   GL.way([[x,y],..], r)                          path text along grid lines, corners rounded by r
   GL.outline(card, color, {side 'l'|'b'|'t'|'r'})  coloured edge that runs round the card from where the line arrives: o(p, opacity)
   GL.carry(el, 'M..', {at, dur, lift, s0, grow, end, fade})  the travelling thing: rises from its place, goes along the path, rests; f(t)
   GL.phone(el, {x, y, h, bezel})                 body + screen from a height: {w, h, sx, sy, sw, sh, screen, shade, dp(x, y) -> world}
   GL.show(el, o)                                 opacity + visibility */
(function (global) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const c01 = x => x < 0 ? 0 : x > 1 ? 1 : x, r2 = x => Math.round(x * 100) / 100;
  const inOut = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2, out = p => 1 - Math.pow(1 - p, 3);
  const mk = (n, parent, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (parent) parent.appendChild(e); return e; };
  function show(el, o) { el.style.visibility = o > .002 ? 'visible' : 'hidden'; el.style.opacity = o >= 1 ? '' : r2(o * 100) / 100; }

  function board(svg, o = {}) {
    const s = o.step || 60, m = o.major || 4, x0 = -240, x1 = 2160, y0 = -240, y1 = 1320;
    let a = '', b = '';
    for (let x = x0; x <= x1; x += s) { const d = `M${x} ${y0}V${y1}`; if ((x / s) % m) a += d; else b += d; }
    for (let y = y0; y <= y1; y += s) { const d = `M${x0} ${y}H${x1}`; if ((y / s) % m) a += d; else b += d; }
    mk('path', svg, { d: a, stroke: '#fff', 'stroke-opacity': .045, 'stroke-width': 2 });
    mk('path', svg, { d: b, stroke: '#fff', 'stroke-opacity': .085, 'stroke-width': 2 });
  }
  function way(pts, r = 24) {
    let d = `M${pts[0]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i], [px, py] = pts[i - 1], n = pts[i + 1];
      if (!n) { d += `L${x} ${y}`; break; }
      const l1 = Math.hypot(x - px, y - py), l2 = Math.hypot(n[0] - x, n[1] - y), k = Math.min(r, l1 / 2, l2 / 2);
      d += `L${r2(x - (x - px) / l1 * k)} ${r2(y - (y - py) / l1 * k)}Q${x} ${y} ${r2(x + (n[0] - x) / l2 * k)} ${r2(y + (n[1] - y) / l2 * k)}`;
    }
    return d;
  }
  function wire(svg, d, o = {}) {
    const g = mk('g', svg), p = mk('path', g, { d, stroke: o.color, 'stroke-width': o.width || 3 }), len = p.getTotalLength();
    const at = u => { const q = p.getPointAtLength(c01(u) * len); return { x: q.x, y: q.y }; };
    const dot = u => { const q = at(u); return mk('circle', g, { cx: q.x, cy: q.y, r: 6, fill: o.color, stroke: '#0B0D11', 'stroke-width': 2 }); };
    const A = dot(0), B = dot(1);
    return { len, at, el: g,
      draw(v, back) {
        const v1 = c01(v); g.style.visibility = v1 > 0 ? 'visible' : 'hidden';
        p.style.strokeDasharray = v1 >= 1 ? 'none' : `${r2(v1 * len)} ${r2(len + 20)}`;
        A.setAttribute('r', r2(6 * c01(v1 * 8))); B.setAttribute('r', r2(6 * c01((v1 - .9) * 10)));
      },
      fade(v) { g.style.opacity = r2(v); } };
  }
  function outline(card, color, o = {}) {
    const w = card.offsetWidth - 2, h = card.offsetHeight - 2, r = 19, side = o.side || 'l';
    const S = document.createElementNS(NS, 'svg'); S.setAttribute('class', 'gl-svg'); S.style.cssText = `width:${w + 2}px;height:${h + 2}px`; card.appendChild(S);
    const pos = o.pos, a = 1, b = 1, R = a + w, B = b + h;
    const c = { tr: `A${r} ${r} 0 0 1 ${R} ${b + r}`, br: `A${r} ${r} 0 0 1 ${R - r} ${B}`, bl: `A${r} ${r} 0 0 1 ${a} ${B - r}`, tl: `A${r} ${r} 0 0 1 ${a + r} ${b}` };
    const top = `L${R - r} ${b}${c.tr}`, right = `L${R} ${B - r}${c.br}`, bottom = `L${a + r} ${B}${c.bl}`, left = `L${a} ${b + r}${c.tl}`;
    let d;
    if (side === 'l') { const y = pos ?? h / 2; d = `M${a} ${y}${left}${top}${right}${bottom}L${a} ${y}`; }
    else { const x = pos ?? w / 2; d = `M${x} ${B}${bottom}${left}${top}${right}L${x} ${B}`; }
    const p = mk('path', S, { d, stroke: color, 'stroke-width': 2.5 }), len = p.getTotalLength();
    return (v, op = 1) => {
      v = c01(v); S.style.visibility = v > 0 && op > .01 ? 'inherit' : 'hidden'; S.style.opacity = r2(op);
      p.style.strokeDasharray = v >= 1 ? 'none' : `${r2(len * v / 2)} ${r2(len * (1 - v))} ${r2(len * v / 2)} 0`;
    };
  }

  // a little blur along the way while a thing moves (at most 3 px: the words stay readable)
  let n = 0, defs = null;
  function smear(el) {
    if (!defs) { const s = mk('svg', document.body, { width: 0, height: 0 }); s.style.position = 'absolute'; defs = mk('defs', s); }
    const id = 'gl-sm' + n++, f = mk('filter', defs, { id, x: '-20%', y: '-40%', width: '140%', height: '180%' }), g = mk('feGaussianBlur', f, { stdDeviation: '0 0' });
    return (vx, vy) => {   // px per frame
      const a = Math.min(3, Math.abs(vx) * .06), b = Math.min(3, Math.abs(vy) * .06);
      if (a < .5 && b < .5) { el.style.filter = ''; return; }
      g.setAttribute('stdDeviation', `${r2(a)} ${r2(b)}`); el.style.filter = `url(#${id})`;
    };
  }
  const ruler = mk('svg', null, {});
  function carry(el, d, o) {
    const p = mk('path', ruler, { d }), len = p.getTotalLength(), sm = smear(el);
    const at = o.at, dur = o.dur || .9, lift = o.lift ?? .2, s0 = o.s0 ?? .8, s1 = o.s1 ?? 1, end = o.end ?? at + lift + dur, fade = o.fade ?? .15;
    const pos = t => p.getPointAtLength(inOut(c01((t - at - lift) / dur)) * len);
    return t => {
      if (t <= at || t >= end + fade) { el.style.visibility = 'hidden'; el.style.filter = ''; return; }
      const q = pos(t), q0 = pos(t - 1 / 30), k = (o.grow ? inOut : out)(c01((t - at) / (o.grow || lift + .1))), z = c01((t - at - lift) / dur);
      const s = (s0 + (1 - s0) * k) * (1 + (s1 - 1) * inOut(c01((z - .5) * 2)));
      el.style.transform = `translate(${r2(q.x)}px,${r2(q.y)}px) translate(-50%,-50%) scale(${Math.round(s * 1e4) / 1e4})`;
      show(el, Math.min(c01((t - at) / .12), 1 - c01((t - end) / fade)));
      sm(q.x - q0.x, q.y - q0.y);
    };
  }

  function phone(el, o) {
    const b = o.bezel || 9, sh = o.h - 2 * b, sw = sh * 412 / 892, w = sw + 2 * b, k = sw / 412, R = o.radius || 52;
    el.style.cssText += `;left:${o.x}px;top:${o.y}px;width:${w}px;height:${o.h}px;border-radius:${R}px`;
    const add = (c, parent) => { const e = document.createElement('div'); e.className = c; parent.appendChild(e); return e; };
    const screen = add('gl-screen', el), rim = add('gl-rim', el), shade = add('gl-shade', el);
    screen.style.cssText = `left:${b}px;top:${b}px;width:${sw}px;height:${sh}px;border-radius:${R - b}px`;
    rim.style.borderRadius = shade.style.borderRadius = R + 'px';
    return { x: o.x, y: o.y, w, h: o.h, sx: o.x + b, sy: o.y + b, sw, sh, k, screen, shade, right: o.x + w, dp: (x, y) => ({ x: o.x + b + x * k, y: o.y + b + y * k }) };
  }

  global.GL = { board, way, wire, outline, carry, phone, show, smear, c01, inOut, out };
})(window);
