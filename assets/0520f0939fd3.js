/* the shared set of the backend pair: phone, kept list, sign-in screen. Needs common.js (ST), app2.js, grid.js. */
(function (g) {
  'use strict';
  const { $, $$, px } = ST;
  const DAYS = ['24 Nov', '24 Nov', '23 Nov', '23 Nov', '22 Nov', '22 Nov'];
  const ITEMS = ExpenseApp.ITEMS.map((r, i) => ({ ...r, day: DAYS[i] }));
  const ICON = '<svg viewBox="0 0 24 24"><path d="M6 4.500h12M6 9h12M9.500 4.500c6.500 0 6.500 8.700 0 8.700H6l8.500 7.300"/></svg>';
  // a phone at x; the app sits in .box so that a page can move the screen itself
  function phone(el, x) {
    const ph = GL.phone(el, { x, y: 185, h: 1094, bezel: 11, radius: 66 }); el.classList.add('duo-ph');
    const box = document.createElement('div'); box.style.cssText = `position:absolute;left:0;top:0;width:${ph.sw}px;height:${ph.sh}px;overflow:hidden`; ph.screen.appendChild(box);
    ph.box = box; ph.app = ExpenseApp.mount(box, { width: ph.sw, radius: 0, hairline: false });
    const lens = document.createElement('div'); lens.className = 'gl-lens'; ph.screen.appendChild(lens); return ph;
  }
  // the app's own rows on a card, width w, a head of `top` px above them
  function kept(el, w, top) {
    const k = w / 412, inner = document.createElement('div'); el.appendChild(inner); inner.style.cssText = `position:absolute;left:0;top:${px(top - 276 * k)}`;
    const app = ExpenseApp.mount(inner, { width: w, radius: 0, hairline: false }), rows = $$('.ea-row', $$('.ea-scr', inner)[0]); el.style.width = px(w);
    return { app, rows, k, height: n => top + (n * 76 + 14) * k };
  }
  function sign(ph) {
    const e = document.createElement('div'); e.className = 'sign'; e.style.transform = `scale(${ph.k.toFixed(5)})`;
    e.innerHTML = `<div class="st">9:41</div><div class="app">${ICON}</div><div class="t">Sign in</div><div class="pg"><div class="ac"><i>Y</i><b>Your account</b><s>same as before</s></div><div class="go">Continue</div></div><div class="duo-dot"></div>`;
    ph.box.appendChild(e); return e;
  }
  g.DUO = { ITEMS, phone, kept, sign };
})(window);
