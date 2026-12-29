/* shared helpers of architecture-story, backend-sync-story, backend-flow-story. Needs kit/fx.js + kit/grid/grid.js. t = seconds in the graphic. */
(function (g) {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const P = (t, a, d, e) => FX.prog(t, a, d, e || 'inOut'), L = FX.lerp, c01 = GL.c01, px = v => v.toFixed(2) + 'px';
  // keys [start, seconds, to, ease]
  const track = (v0, keys) => t => { let v = v0; for (const [a, d, to, e] of keys) { if (t < a) break; v = L(v, to, P(t, a, d, e)); } return v; };
  const slow = t => .5 - .5 * Math.cos(t * Math.PI * 2 / 17 + .35);

  function set() {
    const stage = $('#stage'), fit = () => { stage.style.transform = `scale(${innerWidth / 1920})`; };
    fit(); addEventListener('resize', fit);
    const d = ['', '']; for (let x = -720; x <= 3600; x += 60) d[+(x % 240 === 0)] += `M${x} -720V1920`; for (let y = -720; y <= 1920; y += 60) d[+(y % 240 === 0)] += `M-720 ${y}H3600`;
    d.forEach((p, i) => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'path'); e.setAttribute('d', p); e.setAttribute('stroke', '#fff'); e.setAttribute('stroke-opacity', i ? .085 : .045); e.setAttribute('stroke-width', 2); $('#board').appendChild(e); });
  }
  // the camera: panX, and a push so slow that nobody sees it
  function camera(t, x = 0) { const z = 1 + .014 * slow(t); $('#desk').style.transform = `translate(${px(615 * (1 - z) - x * z)},${px(540 * (1 - z))}) scale(${z.toFixed(5)})`; }

  // rows: [selector, in, out, x, baseline of the first row, seconds between rows or a list of them]
  function words(list) {
    const S = list.map(([id, a, b, x, y, gap]) => {
      const el = $(id), size = parseFloat(getComputedStyle(el).fontSize);
      const rows = [...el.children].map(p => { p.innerHTML = `<i><b>${p.innerHTML}</b></i>`; return $('b', p); });
      el.style.left = x + 'px'; el.style.top = px(y - size * .92);
      return { el, a, b, rows, at: i => Array.isArray(gap) ? gap[i] : i * (gap || .08) };
    });
    return t => { for (const s of S) {
      const on = t > s.a && t < s.b + .55; GL.show(s.el, on ? 1 : 0); if (!on) continue;
      s.rows.forEach((r, i) => { const p = P(t, s.a + s.at(i), .6, 'out'), q = P(t, s.b + i * .03, .34, 'in'); r.style.transform = `translateY(${(104 * (1 - p) - 104 * q).toFixed(2)}%)`; });
    } };
  }
  // a thing that arrives: short way + fade
  function rise(el, t, a, o = {}) { const p = P(t, a, o.d || .55, 'out'), q = o.out ? P(t, o.out, .4, 'in') : 0; GL.show(el, c01(p * 1.8) * (1 - q)); el.style.transform = `translate(${px((o.x || 0) * (1 - p))},${px((o.y == null ? 36 : o.y) * (1 - p) - 24 * q)}) scale(${L(o.s || .96, 1, p).toFixed(4)}) rotate(${o.turn || 0}deg)`; }
  const press = (t, name, at) => t > at - .22 && t < at + .5 ? { press: name, pressP: c01((t - at) / .5), touch: Math.min(c01((t - at + .22) / .15), 1 - c01((t - at - .22) / .2)) } : {};

  function run(parts) {
    const all = FX.all(...parts), fonts = ['650 60px "Inter Tight"', '500 20px "EA Roboto"', '700 20px "EA Roboto"', '600 24px "EA Geist"'];
    window.setTime = t => { all(t); };
    window.renderReady = Promise.all([...fonts.map(f => document.fonts.load(f)), ...$$('img').map(i => i.decode().catch(() => 0))]).then(() => { window.setTime(0); return true; });
    window.setTime(0);
  }
  g.ST = { $, $$, P, L, c01, px, track, slow, set, camera, words, rise, press, run };
})(window);
