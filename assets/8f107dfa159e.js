/* backend-flow-story: one question, one key (storyboard.txt beside this file). t = seconds in the graphic. */
(function () {
  'use strict';
  const { $, P, L, c01, px, track, set, camera, words, press, run } = ST, { ITEMS } = DUO;
  set();
  const ph = DUO.phone($('#phone'), 60), card = DUO.kept($('#kept'), 486, 84), FOOD = i => ITEMS[i].cat === 'Food';
  const X0 = 60 + 11, Y0 = 185 + 11, LIFT = 640;                       // the phone's screen on the stage; how far the lid goes up
  const inside = document.getElementById('inside'); ph.box.before(inside);
  const lid = document.createElement('div'); lid.className = 'lid'; ph.box.after(lid);

  // the phone: the question and its answer, then the camera on the bill, then the bill understood
  function phone(t) {
    const cam = P(t, 7.95, .8), got = P(t, 21.05, .8), k = P(t, 4.75, .5), base = { items: ITEMS, ask: { q: 'Food in November?', a: k > 0 ? 'Food in November' : t > 1.15 ? 'Asking the server' : '', total: k > 0 ? 930 : null, totalP: k, rowsP: P(t, 4.95, .7, 'out'), lines: 1, tips: 0, caret: false, keys: 1 - P(t, .9, .5) } };
    const screen = cam <= 0 ? 'ask' : cam < 1 ? { from: 'ask', to: 'scan', p: cam } : got <= 0 ? 'scan' : got < 1 ? { from: 'scan', to: 'scanned', p: got } : 'scanned';
    ph.app.set({ ...base, screen, scan: { read: P(t, 8.9, 1.6, 'sine'), brackets: P(t, 8.4, .6, 'out'), msg: '' }, scanned: { fill: P(t, 21.35, .8, 'out') }, ...press(t, 'send', .72) });
    const up = P(t, 16.15, .85) - P(t, 18.75, .75); ph.box.style.transform = `translateY(${px(-LIFT * up)})`; GL.show(inside, up > 0 ? 1 : 0); GL.show(lid, up > 0 ? c01(up * 4) : 0); lid.style.top = px(ph.sh - LIFT * up);
  }
  // a message goes from one place to the other and stays: a -> b, seen from the moment it leaves
  function send(id, t, at, d, a, b, out) {
    const e = $(id), p = P(t, at, d), s = c01((t - at + .3) / .25) * (1 - (out ? P(t, out, .4, 'in') : 0)), y = L(a[1], b[1], p) - 26 * Math.sin(Math.PI * p);
    GL.show(e, s); e.style.transform = `translate(${px(L(a[0], b[0], p))},${px(y)})`;
  }
  // the server's book: opens with its name, only the food stays
  function book(t) {
    const e = $('#kept'), o = P(t, 2.25, .8), q = P(t, 7.55, .45, 'in'), v = ITEMS.map((_, i) => FOOD(i) ? 1 : 1 - P(t, 2.75, .7)), H = card.height(v.reduce((a, b) => a + b, 0));
    GL.show(e, 1 - q); if (q >= 1) return;
    e.style.left = px(652); e.style.top = px(L(336, 402, o)); e.style.height = px(H); e.style.clipPath = o < 1 ? `inset(${px(76 * (1 - o))} 0 0 0 round 26px)` : ''; $('#kept > h6').style.opacity = c01(o * 2 - .7).toFixed(3); e.style.transform = `translateY(${px(-20 * q)})`;
    card.app.set({ screen: 'list', items: ITEMS.map((r, i) => ({ ...r, v: v[i] })) });
  }
  // the key: over the server room, into the app, taken out, and at last kept in the server room
  const kx = track(895, [[16.3, .85, 316]]), ky = track(520, [[16.3, .85, 850], [17.75, .75, 1320, 'in']]), kz = track(.56, [[16.3, .85, .46]]);
  function key(t) {
    const e = $('#key'), a = P(t, 12.15, .8, 'out'), b = P(t, 18.95, .75, 'out');
    if (t < 18.6) { GL.show(e, c01(a * 1.8)); e.style.transform = `translate(${px(kx(t))},${px(ky(t) + 60 * (1 - a))}) rotate(${L(-9, 0, P(t, 16.3, .85)).toFixed(2)}deg) scale(${kz(t).toFixed(4)})`; }
    else { GL.show(e, c01(b * 1.8)); e.style.transform = `translate(895px,${px(430 + 60 * (1 - b))}) rotate(-9deg) scale(.5)`; }
  }
  function room(t) { $('#server > .veil').style.opacity = (.25 * P(t, 12.1, .7)).toFixed(3); $('#server > img').style.transform = `scale(${L(1, 1.05, P(t, 0, 24, 'sine')).toFixed(4)})`; }
  const mails = t => {
    send('#q1', t, 1.0, .75, [X0 + 34, 330], [652, 272], 7.5); send('#a1', t, 3.75, .01, [652, 868], [652, 868], 7.5);
    if (t > 9 && t < 19.85) send('#q2', t, 9.75, .01, [X0 + 14, 962], [X0 + 14, 962], 15.95); else send('#q2', t, 19.85, .75, [X0 + 14, 962], [652, 610]);
    send('#a2', t, 20.75, .7, [652, 760], [652, 760]);
  };
  // the answer travels as a copy and becomes the app's own number
  const copy = $('#a1').cloneNode(true); copy.id = 'a1b'; $('#a1').after(copy);
  const back = t => { if (t < 4.1 || t > 5.3) return GL.show(copy, 0); const p = P(t, 4.15, .75); GL.show(copy, 1 - P(t, 4.8, .3)); copy.style.transform = `translate(${px(L(652, X0 + 20, p))},${px(L(868, 545, p))})`; };
  const talk = words([
    ['#n-client', .02, 5.7, 60, 142], ['#n-server', .62, 5.7, 620, 142], ['#n-req', 1.15, 7.5, 34, 68], ['#n-res', 3.8, 7.5, 34, 660],
    ['#s-csa', 6.05, 7.75, 60, 142], ['#s-ai', 8.2, 11.75, 60, 142], ['#s-opens', 12.2, 15.95, 60, 142], ['#n-api', 14.15, 16.1, 34, 640], ['#m-api', 14.45, 16.1, 34, 704],
    ['#s-take', 17.45, 18.7, 60, 142], ['#s-stay', 19.15, 99, 34, 82], ['#n-app', 19.1, 99, 60, 142], ['#n-back', 21.6, 99, 620, 142]
  ]);
  run([t => camera(t), phone, room, book, mails, back, key, talk]);
})();
