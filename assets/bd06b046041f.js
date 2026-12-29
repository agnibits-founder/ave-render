/* ExpenseApp, second design ("ink + lime"): the running example of roadmap-final. Drop-in for app.js: same global, same calls, same state keys, same rect names.
   const app = ExpenseApp.mount(el, {width: 420, radius: 36, hairline: true});  el becomes width x width*892/412 px
   app.set(state)   draws any state in any order.      app.rect(name[, state]) -> {x, y, w, h} in px of the mounted box.
   State keys and rect names: KEYS block at the end of this file; new screens (scan, scanned, detail) in APP2_READY.md. */
(function (global) {
  'use strict';
  var W = 412, H = 892, RH = 76, GAP = 2;
  var ITEMS = [
    { name: 'Swiggy', amount: 250, cat: 'Food', day: 'Today' },
    { name: 'Auto', amount: 120, cat: 'Travel', day: 'Today' },
    { name: 'Groceries', amount: 640, cat: 'Food', day: 'Yesterday' },
    { name: 'Mobile recharge', amount: 299, cat: 'Bills', day: 'Yesterday' },
    { name: 'Chai', amount: 40, cat: 'Food', day: 'Monday' },
    { name: 'Metro', amount: 200, cat: 'Travel', day: 'Monday' }
  ];
  var CATS = ['Food', 'Travel', 'Bills'], FILTERS = ['All', 'Food', 'Travel', 'Bills'];
  // the picture a row carries: a real merchant logo or a real photo (classes .lg-* in app2.css); every other name gets its category icon
  var LOGO = { swiggy: 'swiggy', auto: 'uber', cab: 'uber', uber: 'uber', groceries: 'blinkit', blinkit: 'blinkit', 'mobile recharge': 'airtel', recharge: 'airtel', broadband: 'airtel',
    airtel: 'airtel', chai: 'chai', metro: 'metro', zomato: 'zomato', netflix: 'netflix', dinner: 'dish', lunch: 'dish', 'team lunch': 'dish', 'gaurav food': 'dish', food: 'dish', biryani: 'dish',
    restaurant: 'dish', 'restaurant bill': 'dish', bill: 'bill' };
  // the bill of the scan screen (app2/scene.jpg), as printed on it
  var BILL = { name: 'Restaurant bill', amount: 3128, cat: 'Food', date: '27 Oct 2015', items: [['Fish platter', 980], ['Prawns', 300], ['Fish finger', 250]], more: ['6 more items + tax', 1598] };
  // where each printed line lies in the picture, dp of the full screen: top left, top right, bottom right, bottom left
  var LINES = [
    ['date', 177.1, 250.4, 311.7, 245.5, 312.2, 262.2, 177.4, 267.1],
    ['i0', 64.3, 351.4, 332.4, 341.8, 333, 357.2, 64.5, 366.8], ['i1', 64.5, 367.4, 333, 357.9, 333.6, 373.6, 64.7, 383.1], ['i2', 64.7, 383.6, 333.6, 374, 334.1, 389.8, 64.8, 399.3],
    ['i3', 64.8, 400, 334.2, 390.4, 334.7, 406.2, 65, 415.8], ['i4', 65, 416.5, 334.7, 406.9, 335.3, 422.8, 65.1, 432.3], ['i5', 65.1, 432.8, 335.3, 423.2, 335.9, 439.1, 65.3, 448.6],
    ['i6', 65.3, 449.1, 335.9, 439.6, 336.5, 456, 65.4, 465.5], ['i7', 65.4, 465.5, 336.5, 456, 337.1, 472.2, 65.6, 481.7], ['i8', 65.6, 482.2, 337.1, 472.7, 337.7, 488.8, 65.8, 498.2],
    ['total', 64.7, 632.9, 342.5, 623.5, 343.1, 640.8, 64.8, 650.1]];

  // colour roles: [light, dark]. ink = the header, row = the sheet, p = the one accent
  var ROLE = {
    ink: ['#101311', '#060807'], hd: ['#FFFFFF', '#FFFFFF'], hd2: ['#A7ADA7', '#A7ADA7'], btn: ['#222724', '#1A1E1B'],
    bg: ['#F4F5F2', '#101311'], row: ['#FFFFFF', '#181C19'], fill: ['#F2F3F0', '#242925'], on: ['#0E110F', '#F1F4EF'], onv: ['#6B716B', '#9DA49D'],
    line: ['#0E110F', '#F1F4EF'], linev: ['#E4E6E1', '#2C322D'], p: ['#C8F250', '#C8F250'], op: ['#0E110F', '#0E110F'],
    pc: ['#E6F8AE', '#36421A'], opc: ['#1D2608', '#E6F8AE'], sel: ['#E6F8AE', '#36421A'], osel: ['#1D2608', '#E6F8AE'],
    hi: ['#EDFAC5', '#2B3517'], trk: ['#ECEEE9', '#2A302B'], kb: ['#E6E8E3', '#0F120F'], key: ['#FFFFFF', '#2A2F2B'], key2: ['#D3D6CF', '#1D211E'],
    Food: ['#FF7A3D', '#FF8A52'], FoodC: ['#FFE9DE', '#41261A'], FoodO: ['#D2500F', '#FFB591'],
    Travel: ['#3F85FF', '#5C99FF'], TravelC: ['#E0EBFF', '#1B2C4B'], TravelO: ['#1C5FD6', '#A9C8FF'],
    Bills: ['#12B5A2', '#2CC8B5'], BillsC: ['#D6F4F0', '#12352F'], BillsO: ['#087F71', '#8DE8DC']
  };
  function rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
  ROLE.ph = ['#A5ABA5', '#6F766F']; ROLE.off = ['#E9EBE6', '#262B27'];
  Object.keys(ROLE).forEach(function (k) { ROLE[k] = ROLE[k].map(rgb); });

  var P = {
    back: '<path class="s" d="M19.5 12H5M11 5.5 4.5 12l6.500 6.500"/>',
    close: '<path class="s" d="M6 6l12 12M18 6 6 18"/>',
    add: '<path class="s" d="M12 5v14M5 12h14"/>',
    check: '<path class="s" d="m5 12.500 4.700 4.700L19.500 7.300"/>',
    Food: '<path transform="translate(1 .9) scale(.92)" d="M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-9.03C11.34 12.84 13 11.12 13 9V2h-2v7zm5-3v8h2.500v8H21V2c-2.760 0-5 2.240-5 4z"/>',
    Travel: '<path class="s" d="M8 3.500h8a3 3 0 0 1 3 3v9.250a1.750 1.750 0 0 1-1.750 1.750H6.750A1.750 1.750 0 0 1 5 15.750V6.500a3 3 0 0 1 3-3zM5 11.250h14M7.500 17.500v2.750M16.500 17.500v2.750"/><circle cx="8.400" cy="14.400" r="1.150"/><circle cx="15.600" cy="14.400" r="1.150"/>',
    Bills: '<path class="s" d="M5.500 3.200 7.100 4.600 8.750 3.200l1.600 1.400L12 3.200l1.650 1.400 1.600-1.400 1.650 1.400 1.600-1.400v17.600l-1.600-1.400-1.650 1.400-1.600-1.400L12 20.800l-1.650-1.400-1.600 1.400-1.650-1.400-1.600 1.400zM9 9h6M9 13h6"/>',
    cal: '<path class="s" d="M6 5h12a2 2 0 0 1 2 2v11.500a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 9.750h16M8 3v3.500M16 3v3.500"/>',
    pen: '<path class="s" d="m4.500 19.500.9-4.100L16.300 4.500a1.800 1.800 0 0 1 2.500 0l.7.7a1.800 1.800 0 0 1 0 2.500L8.600 18.600z"/>',
    chart: '<path class="s" d="M5 19v-6M12 19V5M19 19v-9" style="stroke-width:2.400"/>',
    ask: '<path class="s" d="M5.500 4.500h13A2.500 2.500 0 0 1 21 7v8a2.500 2.500 0 0 1-2.500 2.500H9.500L5 21v-3.550A2.500 2.500 0 0 1 3 15V7a2.500 2.500 0 0 1 2.500-2.500z"/>',
    scan: '<path class="s" d="M4 8.500V6.500A2.500 2.500 0 0 1 6.500 4h2M15.500 4h2A2.500 2.500 0 0 1 20 6.500v2M20 15.500v2a2.500 2.500 0 0 1-2.500 2.500h-2M8.500 20h-2A2.500 2.500 0 0 1 4 17.500v-2M8 12h8"/>',
    flash: '<path class="s" d="M13 3 5.500 13.500H12L11 21l7.500-10.500H12z"/>',
    del2: '<path class="s" d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7"/>',
    send: '<path class="s" d="M12 19.500V5M5.500 11 12 4.500l6.500 6.500" style="stroke-width:2.300"/>',
    wifi: '<path d="M12 4.200c4.300 0 8.100 1.700 11 4.500l-2.300 2.500A12.600 12.600 0 0 0 12 7.700c-3.300 0-6.400 1.300-8.700 3.500L1 8.700a15.800 15.800 0 0 1 11-4.500zm0 6.400c2.600 0 4.900 1 6.700 2.600l-2.300 2.500a6.500 6.500 0 0 0-8.800 0l-2.300-2.500a9.900 9.900 0 0 1 6.700-2.600zm0 6.300c1 0 1.900.4 2.500 1L12 20.600l-2.500-2.700c.6-.6 1.500-1 2.500-1z"/>',
    cell: '<path d="M2 15.500h3.600V20H2zM7.500 12h3.600v8H7.500zM13 8h3.600v12H13zM18.500 4h3.600v16h-3.600z"/>',
    batt: '<path class="s" d="M4 6.500h14a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3z" style="stroke-width:1.600"/><path d="M4.600 9h12.800c.6 0 1 .4 1 1v4c0 .6-.4 1-1 1H4.600c-.6 0-1-.4-1-1v-4c0-.6.4-1 1-1zM22.300 10.300c1 .3 1.600.9 1.600 1.700s-.6 1.400-1.600 1.700z"/>',
    del: '<path class="s" d="M8.500 5.500H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8.500L3 12zM11.500 9.500l5 5M16.500 9.500l-5 5"/>',
    space: '<path class="s" d="M5 10.500v4h14v-4"/>',
    shift: '<path class="s" d="M12 4.500 4.500 12.500h4v6.500h7v-6.500h4z"/>',
    ret: '<path class="s" d="M20 6v5.500H5M9.500 7 5 11.500 9.500 16"/>'
  };
  function ico(n) { return '<svg viewBox="0 0 24 24">' + P[n] + '</svg>'; }

  function c01(x) { return x < 0 ? 0 : x > 1 ? 1 : +x || 0; }
  function lerp(a, b, p) { return a + (b - a) * p; }
  function r3(x) { return Math.round(x * 1000) / 1000; }
  function s3(x) { return String(r3(x)); }
  function dflt(x, d) { return x == null ? d : c01(x); }
  function soft(p) { p = c01(p); return p * p * (3 - 2 * p); }
  function mix(a, b, p) { p = c01(p); return p <= 0 ? a : p >= 1 ? b : 'color-mix(in srgb, ' + b + ' ' + r3(p * 100) + '%, ' + a + ')'; }
  function v(n) { return 'var(--' + n + ')'; }
  function num(n) { // 154900 -> 1,54,900
    var s = String(Math.abs(Math.round(n))), h = s.slice(-3), t = s.slice(0, -3);
    return (n < 0 ? '-' : '') + (t ? t.replace(/\B(?=(\d\d)+$)/g, ',') + ',' : '') + h;
  }
  function rs(n) { return '\u20B9' + num(n); }

  function mk(cls, parent, html, tag) {
    var e = document.createElement(tag || 'div'); if (cls) e.className = cls; if (html) e.innerHTML = html;
    if (parent) parent.appendChild(e); return e;
  }
  function css(e, k, val) { var c = e._c || (e._c = {}); if (c[k] !== val) { c[k] = val; if (k.charAt(0) === '-') e.style.setProperty(k, val); else e.style[k] = val; } }
  function txt(e, t) { t = String(t); if (e._t !== t) { e._t = t; e.textContent = t; } }
  function put(e, x, y) { e._x = x; e._y = y; css(e, 'transform', 'translate(' + r3(x) + 'px,' + r3(y) + 'px)'); }
  // money in the big style: a smaller, raised, quieter rupee sign and tabular figures
  function big(parent, cls) { var e = mk(cls, parent); mk('ru', e, '\u20B9', 'span'); e._d = mk('dg', e, '', 'span'); return e; }
  function bigTxt(e, n) { txt(e._d, num(n)); }
  // the 48 dp picture of a row: a real logo, a real photo, or the category icon on its tint
  function face(e, name, cat, logo) {
    var l = logo || LOGO[String(name || '').toLowerCase()] || '', key = l + '|' + cat; if (e._fc === key) return; e._fc = key;
    var base = e._b0 || (e._b0 = e.className);
    e.className = base + (l ? ' lg lg-' + l : ''); e.innerHTML = l ? '' : ico(P[cat] ? cat : 'Bills');
    var cn = ROLE[cat] ? cat : 'Bills'; css(e, 'backgroundColor', l ? '#FFFFFF' : v(cn + 'C')); css(e, 'color', v(cn + 'O'));
  }

  function mount(el, opt) {
    opt = opt || {};
    var width = opt.width || 420, k = width / W, N = {}, press = {}, last = {};
    var box = mk('ea ea2', el);
    box.style.width = width + 'px'; box.style.height = r3(H * k) + 'px';
    box.style.borderRadius = (opt.radius == null ? 36 : opt.radius) + 'px';
    var root = mk('ea-root', box); root.style.transform = 'scale(' + k + ')';
    if (opt.hairline !== false) mk('ea-hair', box);
    if (document.fonts && document.fonts.load) document.fonts.load('600 16px "EA Geist"', '0\u20B9');

    // the layers behind the screens: what the camera sees, the photo of one expense, the white sheet
    var cam = mk('ea-cam', root), pic = mk('ea-pic', cam), SV = 'http://www.w3.org/2000/svg', hs = document.createElementNS(SV, 'svg'), hl = [];
    hs.setAttribute('viewBox', '0 0 412 892'); hs.setAttribute('class', 'ea-hl'); cam.appendChild(hs);
    LINES.forEach(function () { var p = document.createElementNS(SV, 'path'); hs.appendChild(p); hl.push(p); });
    var dph = mk('ea-dph', root), shade = mk('ea-shade', root), sheet = mk('ea-sheet', root); N.sheet = sheet;

    function pressable(e, name) { press[name] = e; e._rp = mk('ea-rp', e); N[name] = e; return e; }
    function bar(scr, title, back, icon) {
      var t = mk('ea-top', scr);
      if (back) pressable(mk('ea-ib', t, ico(icon || 'back')), 'back-' + back).style.left = '20px';
      var h = mk('', t, '', 'h1'); h.textContent = title; h.style.left = back ? '78px' : '24px';
      return t;
    }
    function rowEl(parent, cls) {
      var e = mk('ea-row ' + (cls || ''), parent), i = mk('in', e);
      e._in = i; e._ic = mk('ic', i); e._nm = mk('nm', i); e._sb = mk('sb', i); e._am = mk('am', i); e._rp = mk('ea-rp', e);
      css(e, 'visibility', 'hidden'); return e;
    }
    function pool(parent, n, cls) { var a = []; while (a.length < n) a.push(rowEl(parent, cls)); return a; }
    // rows: each folds by v
    function drawRows(rows, pl, parent, h, cls) {
      while (pl.length < rows.length) pl.push(rowEl(parent, cls));
      var y = 0, i;
      for (i = 0; i < pl.length; i++) {
        var e = pl[i], r = rows[i], vis = r ? r.v : 0;
        css(e, 'visibility', vis > 0.001 ? 'inherit' : 'hidden');
        if (!r) { e._h = 0; put(e, 0, y); continue; }
        e._h = h * vis; put(e, 0, y); css(e, 'height', r3(h * vis) + 'px');
        css(e, 'backgroundColor', mix(v('row'), v('hi'), r.hi || 0)); css(e, 'opacity', s3(c01(vis * 3)));
        css(e._in, 'opacity', s3(c01((vis - 0.35) / 0.5)));
        css(e._in, 'transform', 'translateY(' + r3((h * vis - h) * (r.anchor == null ? 0.5 : r.anchor)) + 'px)');
        txt(e._nm, r.name); txt(e._sb, r.sub || ''); txt(e._am, rs(r.amount));
        face(e._ic, cls === 'ea-leg' ? '' : r.name, r.cat, r.logo);
        y += (h + GAP) * vis;
      }
      return Math.max(0, y - GAP);
    }
    function sub(it) { return it.sub || it.cat + (it.day ? ' \u00B7 ' + it.day : ''); }

    /* ---- list ---- */
    var S = {}, scr;
    ['list', 'add', 'chart', 'ask', 'scan', 'scanned', 'detail'].forEach(function (n) { S[n] = mk('ea-scr', root); });
    scr = S.list;
    N.top = bar(scr, '');
    pressable(mk('ea-ib', N.top, ico('ask')), 'act-ask').style.left = '294px';
    pressable(mk('ea-ib', N.top, ico('chart')), 'act-chart').style.left = '348px';
    var sum = mk('ea-sum', scr), lbA = mk('lb', sum), lbB = mk('lb', sum), tot = big(sum, 'to'), cnt = mk('n', sum), sp = mk('sp', sum), spl = {};
    lbA.textContent = 'Spent this month'; N.summary = sum; N.total = tot; N.count = cnt; N.split = sp;
    CATS.forEach(function (c) { spl[c] = mk('', sp, '', 'i'); });
    var chips = mk('ea-chips', scr), chip = {}; N.chips = chips;
    FILTERS.forEach(function (f) { var c = mk('ea-chip', chips); mk('', c).textContent = f; chip[f] = pressable(c, 'chip-' + f.toLowerCase()); });
    var list = mk('ea-rows', scr); list.style.top = '276px'; N.list = list;
    var rowsL = pool(list, 7);
    var empty = mk('ea-empty', scr); empty.textContent = 'No expenses yet'; N.empty = empty;
    var fab = mk('ea-fab', scr, ico('add') + '<span>Add expense</span>'), snap = mk('ea-snap', fab, ico('scan')); pressable(fab, 'fab'); pressable(snap, 'act-scan');

    function drawList(s) {
      var f = s.filter || 'All', fp = f === 'All' ? 0 : c01(s.filterP == null ? 1 : s.filterP), hi = s.hi || [];
      var its = s.items || ITEMS, ad = c01(s.add), rows = [], total = 0, n = 0, all = 0, by = { Food: 0, Travel: 0, Bills: 0 }, sumAll = 0;
      if (ad > 0) {
        var ni = s.newItem || { name: 'Lunch', amount: 180, cat: 'Food', day: 'Today' };
        rows.push({ it: ni, v: ad, hi: c01((1 - ad) / 0.3), anchor: 1 });
      }
      its.forEach(function (it, i) { rows.push({ it: it, v: c01(it.v == null ? 1 : it.v), hi: c01(hi[i]) }); });
      rows.forEach(function (r) {
        all += r.v; by[by[r.it.cat] == null ? 'Bills' : r.it.cat] += r.it.amount * r.v; sumAll += r.it.amount * r.v;
        if (f !== 'All' && r.it.cat !== f) r.v *= 1 - fp;
        r.name = r.it.name; r.amount = r.it.amount; r.cat = r.it.cat; r.logo = r.it.logo; r.sub = sub(r.it);
        total += r.amount * r.v; if (r.v > 0.5) n++;
      });
      list._hh = drawRows(rows, rowsL, list, RH); list._n = ad > 0 ? 1 : 0;
      bigTxt(tot, s.count == null ? total : s.count); txt(cnt, n + (n === 1 ? ' expense' : ' expenses'));
      if (f !== 'All') txt(lbB, f + ' this month');
      css(lbA, 'opacity', s3(c01(1 - fp * 4))); css(lbB, 'opacity', s3(c01(fp * 4 - 1)));
      css(empty, 'opacity', s3(c01(1 - all * 2)));
      var x = 0, live = CATS.filter(function (c) { return sumAll > 0 && by[c] > 0.5; }), free = 364 - 4 * Math.max(0, live.length - 1);
      CATS.forEach(function (c) {
        var w = live.indexOf(c) < 0 ? 0 : by[c] / sumAll * free; css(spl[c], 'left', r3(x) + 'px'); css(spl[c], 'width', r3(w) + 'px');
        css(spl[c], 'opacity', s3(f === 'All' || c === f ? 1 : 1 - 0.76 * fp)); if (w) x += w + 4;
      });
      var on3 = c01(fp * 3);
      FILTERS.forEach(function (x) {
        var on = x === 'All' ? 1 - on3 : x === f ? on3 : 0, c = chip[x];
        css(c, 'backgroundColor', mix(v('btn'), v('hd'), on)); css(c, 'color', mix(v('hd2'), v('op'), on));
      });
    }

    /* ---- add ---- */
    scr = S.add; N['top-add'] = bar(scr, 'Add expense', 'add');
    var fA = mk('ea-amt', scr); mk('ru', fA, '\u20B9', 'span'); fA._tx = mk('dg', fA, '', 'span'); fA._ca = mk('ea-car', fA, '', 'i'); pressable(fA, 'field-amount');
    function cell(parent, label, x, y, w, icon) {
      var e = mk('ea-cell', parent); e.style.left = x + 'px'; e.style.top = y + 'px'; e.style.width = w + 'px'; mk('la', e).textContent = label;
      e._vl = mk('vl', e); e._tx = mk('', e._vl, '', 'span'); e._ca = mk('ea-car', e._vl, '', 'i'); if (icon) e._tr = mk('tr', e, ico(icon)); return e;
    }
    var laC = mk('ea-lab', scr); laC.textContent = 'Category';
    var cats = mk('ea-cats', scr), cat = {}; N['field-category'] = cats;
    CATS.forEach(function (c, i) { var e = mk('ea-cat', cats, ico(c)); mk('', e, '', 'span').textContent = c; e._i = i; cat[c] = pressable(e, 'cat-' + c.toLowerCase()); });
    var fD = pressable(cell(scr, 'Date', 24, 376, 364, 'cal'), 'field-date'), fN = pressable(cell(scr, 'Note', 24, 456, 364, 'pen'), 'field-note');
    var save = mk('ea-save', scr); mk('', save, '', 'span').textContent = 'Save'; pressable(save, 'save');
    function drawField(e, val, ph, focus, caret) {
      var has = val !== '' && val != null;
      txt(e._tx, has ? val : ph); css(e._tx, 'color', has ? v('on') : v('ph')); css(e._tx, 'order', has || !focus ? '0' : '2');
      css(e, 'boxShadow', focus > 0 ? 'inset 0 0 0 ' + r3(2 * focus) + 'px ' + v('on') : 'none'); css(e._ca, 'opacity', focus && caret ? '1' : '0');
    }
    function drawAdd(s) {
      var f = s.form || {}, fo = f.focus, fp = c01(f.focusP == null ? 1 : f.focusP), ca = f.caret !== false;
      var am = f.amount == null ? '' : String(f.amount), cp = f.category ? c01(f.cat == null ? 1 : f.cat) : 0;
      if (/^\d+$/.test(am)) am = num(+am);
      txt(fA._tx, am === '' ? '0' : am); css(fA._tx, 'color', am === '' ? v('hd3') : v('hd')); css(fA._ca, 'opacity', fo === 'amount' && ca && fp > 0.5 ? '1' : '0');
      drawField(fD, f.date, 'Select date', fo === 'date' ? fp : 0, false);
      drawField(fN, f.note, 'What was it for?', fo === 'note' ? fp : 0, ca);
      css(laC, 'color', mix(v('onv'), v('on'), fo === 'category' ? fp : 0));
      CATS.forEach(function (c) {
        var e = cat[c], on = c === f.category ? cp : 0;
        css(e, 'backgroundColor', mix(v('fill'), v('on'), on)); css(e, 'color', mix(v('on'), v('row'), on)); css(e.firstChild, 'color', v(c));
      });
      var ok = am !== '';
      css(save, 'backgroundColor', ok ? v('p') : v('off')); css(save, 'color', ok ? v('op') : v('ph'));
      keys(kbN, f.keys, f.key);
    }

    /* ---- chart ---- */
    scr = S.chart; N['top-chart'] = bar(scr, 'By category', 'chart');
    var card = mk('ea-card', scr); N.chart = card;
    var don = document.createElementNS(SV, 'svg'), seg = {};
    don.setAttribute('viewBox', '-132 -132 264 264'); don.setAttribute('class', 'ea-donut'); card.appendChild(don);
    var trk = document.createElementNS(SV, 'circle'); trk.setAttribute('r', '112'); trk.style.cssText = 'fill:none;stroke:var(--btn);stroke-width:32'; don.appendChild(trk);
    CATS.forEach(function (c) { var p = document.createElementNS(SV, 'path'); p.style.cssText = 'fill:var(--' + c + ');stroke:var(--' + c + ');stroke-width:8;stroke-linejoin:round'; don.appendChild(p); seg[c] = p; });
    var dl = mk('ea-dc l', card, 'Total'), dt = mk('ea-dc t', card), dtb = big(dt, 'b'); N['chart-total'] = dt;
    var leg = mk('ea-rows', scr); leg.style.top = '436px'; N.legend = leg;
    var rowsC = pool(leg, 3, 'ea-leg');
    rowsC.forEach(function (e) { mk('tk', e._in); e._br = mk('br', e._in); e._pc = mk('pc', e._in); });
    CATS.forEach(function (c, i) { N['legend-' + c.toLowerCase()] = rowsC[i]; });
    function sector(a0, a1, ro, ri) { // angles in turns, from the top, clockwise
      function pt(r, a) { a = a * 2 * Math.PI; return r3(Math.sin(a) * r) + ' ' + r3(-Math.cos(a) * r); }
      var L = a1 - a0 > 0.5 ? 1 : 0;
      return 'M' + pt(ro, a0) + 'A' + ro + ' ' + ro + ' 0 ' + L + ' 1 ' + pt(ro, a1) + 'L' + pt(ri, a1) + 'A' + ri + ' ' + ri + ' 0 ' + L + ' 0 ' + pt(ri, a0) + 'Z';
    }
    function drawChart(s) {
      var p = c01(s.chart == null ? 1 : s.chart), its = (s.items || ITEMS).slice(), by = {}, total = 0;
      if (c01(s.add) > 0.5 && s.newItem) its.unshift(s.newItem);
      CATS.forEach(function (c) { by[c] = 0; });
      its.forEach(function (it) { var a = it.amount * c01(it.v == null ? 1 : it.v), c = by[it.cat] == null ? 'Bills' : it.cat; by[c] += a; total += a; });
      var a0 = 0, rows = [], hi = s.hiCat;
      CATS.forEach(function (c) {
        var sh = total ? by[c] / total : 0, a1 = Math.min(a0 + sh, p), g = sh >= 0.999 ? 0 : 0.0105;
        seg[c].setAttribute('d', a1 - a0 > g * 2 + 0.002 ? sector(a0 + g, a1 - g, 124, 100) : '');
        css(seg[c], 'opacity', hi && hi !== c ? '.26' : '1');
        rows.push({ name: c, amount: Math.round(by[c]), cat: c, v: 1, hi: 0, share: sh, g: c01((p - a0 * 0.6) / Math.max(0.001, 1 - a0 * 0.6)) });
        a0 += sh;
      });
      drawRows(rows, rowsC, leg, 92, 'ea-leg');
      rows.forEach(function (r, i) {
        var e = rowsC[i], w = 240 * r.share * r.g; css(e._br, 'width', r3(w) + 'px'); css(e._br, 'backgroundColor', v(r.cat)); css(e._in, 'opacity', hi && hi !== r.cat ? '.38' : '1');
        txt(e._pc, Math.round(r.share * 100) + '%');
      });
      bigTxt(dtb, s.count == null ? total : s.count);
    }

    /* ---- ask ---- */
    scr = S.ask; N['top-ask'] = bar(scr, 'Ask', 'ask');
    var aq = mk('ea-ask', scr); N['ask-q'] = aq;
    var qv = mk('q', aq), qt = mk('', qv, '', 'span'), qc = mk('ea-car', qv, '', 'i');
    var send = pressable(mk('ea-send', aq, ico('send')), 'send');
    var ans = mk('ea-ans', scr), at = mk('tx', ans), ato = big(ans, 'to'), arw = mk('ea-rows', ans); N['ask-a'] = ans; N['ask-total'] = ato; N['ask-rows'] = arw;
    var tips = mk('ea-tips', scr, '<b>Try asking</b><span>Food this month</span><span>Biggest expense</span><span>Travel last week</span>'); N['ask-tips'] = tips;
    var rowsA = pool(arw, 3);
    function drawAsk(s) {
      var a = s.ask || {}, q = a.q || '', t = a.a || '', lines = a.lines == null ? 2 : a.lines, c = a.cat === undefined ? 'Food' : a.cat;
      txt(qt, q || 'Ask about your expenses'); css(qt, 'color', q ? v('hd') : v('hd2')); css(qc, 'opacity', a.caret === false || t ? '0' : '1');
      css(send, 'backgroundColor', q ? v('p') : v('hd3')); css(send, 'color', q ? v('op') : v('hd2'));
      css(tips, 'opacity', s3(a.tips != null ? c01(a.tips) : q || t || a.total != null ? 0 : 1)); css(tips, 'top', ans.offsetTop + 'px');
      txt(at, t);
      var tp = a.total == null ? 0 : c01(a.totalP == null ? 1 : a.totalP), y = lines * 30 + 6;
      bigTxt(ato, a.total || 0); css(ato, 'top', y + 'px'); css(ato, 'opacity', s3(c01(tp * 2.5))); put(ato, 0, r3(14 * (1 - tp)));
      css(arw, 'top', y + 84 + 'px');
      var src = (s.items || ITEMS).filter(function (it) { return c && (c === 'All' || it.cat === c); });
      var hh = drawRows(src.map(function (it, i) {
        return { name: it.name, amount: it.amount, cat: it.cat, logo: it.logo, sub: sub(it), v: a.rowsP == null ? (tp >= 1 ? 1 : 0) : c01(a.rowsP * (src.length + 1) / 2 - i / 2), anchor: 1 };
      }), rowsA, arw, RH);
      ans._hh = tp > 0 ? y + (hh ? 84 + hh : 66) : lines * 30; ans._ww = 1; arw._hh = hh;
      keys(kbQ, a.keys, a.key);
    }

    /* ---- scan: the phone camera on a real paper bill ---- */
    scr = S.scan; N['top-scan'] = bar(scr, 'Scan bill', 'scan', 'close');
    var br = mk('ea-br', scr, '<svg viewBox="0 0 372 500"><path d="M3 52V25A22 22 0 0 1 25 3H52M320 3h27a22 22 0 0 1 22 22v27M369 448v27a22 22 0 0 1-22 22h-27M52 497H25A22 22 0 0 1 3 475v-27"/></svg>'); N.bill = br;
    var msg = mk('ea-msg', scr), shut = mk('ea-shut', scr); pressable(shut, 'shutter'); N['scan-msg'] = msg;
    var ai = mk('ea-ai', scr), slot = mk('sl', ai), slotL = mk('gm', slot), aiA = mk('a', ai), aiB = mk('b', ai), aiC = mk('b', ai);
    aiA.textContent = 'AI model'; N['ai-slot'] = slot; N['ai'] = ai;
    function drawScan(s, wScan, wDone) { // w = how far the scan / the result screen is in, 0..1
      var a = s.scan || {}, n = LINES.length, rd = c01(a.read), ls = a.lines, z = a.zoom || 1, i, y = 0;
      css(cam, 'transform', 'translateY(' + r3(-346 * wDone) + 'px) scale(' + r3(z) + ')');
      for (i = 0; i < n; i++) {
        var L = LINES[i], p = ls ? c01(ls[i]) : a.read == null ? (wDone > 0 && i === n - 1 ? 1 : 0) : soft(rd * (n + 1) / 1.6 - i / 1.6), d = '';
        if (p > 0.003) d = 'M' + L[1] + ' ' + L[2] + 'L' + r3(lerp(L[1], L[3], p)) + ' ' + r3(lerp(L[2], L[4], p)) + 'L' + r3(lerp(L[7], L[5], p)) + ' ' + r3(lerp(L[8], L[6], p)) + 'L' + L[7] + ' ' + L[8] + 'Z';
        if (hl[i]._p !== d) { hl[i]._p = d; hl[i].setAttribute('d', d); }
      }
      var b = a.brackets == null ? 1 : c01(a.brackets); css(br, 'opacity', s3(b)); css(br, 'transform', 'scale(' + r3(lerp(1.07, 1, b)) + ')');
      var has = a.ai != null, g = c01(a.ai); css(ai, 'visibility', has ? 'inherit' : 'hidden'); css(shut, 'visibility', has ? 'hidden' : 'inherit'); css(msg, 'visibility', has ? 'hidden' : 'inherit');
      txt(msg, a.msg == null ? (rd > 0 && rd < 1 ? 'Reading the bill' : rd >= 1 ? 'Done' : 'Fit the whole bill in the frame') : a.msg);
      txt(aiB, a.aiOff == null ? 'None yet' : a.aiOff); txt(aiC, a.aiName || 'Gemini');
      css(aiB, 'opacity', s3(c01(1 - g * 2.2))); css(aiC, 'opacity', s3(c01(g * 2.2 - 1.2))); css(aiC, 'transform', 'translateY(' + r3(8 * (1 - soft(g))) + 'px)');
      css(slot, 'backgroundColor', 'rgba(255,255,255,' + s3(soft(g * 2)) + ')'); css(slot, 'borderColor', 'rgba(255,255,255,' + s3(0.62 * (1 - soft(g * 2))) + ')'); css(slotL, 'opacity', g > 0 ? '1' : '0');
    }

    /* ---- scanned: what the app understood, filled in ---- */
    scr = S.scanned; mk('ea-grab', scr);
    var rTh = mk('ea-th', scr), rNm = mk('ea-h', scr), rSb = mk('ea-s', scr), rSg = mk('gm', rSb), rSt = mk('', rSb, '', 'span'), rAm = big(scr, 'ea-amb');
    N['scan-thumb'] = rTh; N['scan-name'] = rNm; N['scan-amount'] = rAm;
    var rCt = cell(scr, 'Category', 24, 0, 178), rDt = cell(scr, 'Date', 210, 0, 178); rCt.style.top = rDt.style.top = ''; rCt.classList.add('two'); rDt.classList.add('two');
    var rCi = mk('ci', rCt); N['scan-category'] = rCt; N['scan-date'] = rDt;
    var rIt = mk('ea-items', scr); N['scan-items'] = rIt;
    var rSv = mk('ea-save', scr); var svA = mk('', rSv, '', 'span'), svB = mk('ok', rSv, ico('check') + 'Saved', 'span'); svA.textContent = 'Save'; pressable(rSv, 'scan-save');
    function part(e, f, a, b, dy) { var p = soft((f - a) / (b - a)); css(e, 'opacity', s3(p)); put(e, 0, (dy == null ? 12 : dy) * (1 - p)); }
    function drawScanned(s) {
      var a = s.scanned || {}, f = dflt(a.fill, 1), d = {}, q; for (q in BILL) d[q] = a[q] == null ? BILL[q] : a[q];
      css(rTh, 'backgroundImage', ''); txt(rNm, d.name); txt(rSt, a.sub != null ? a.sub : a.by ? 'Read by ' + a.by : '9 items'); css(rSg, 'display', a.by && a.sub == null ? 'block' : 'none');
      bigTxt(rAm, a.count == null ? d.amount : a.count); txt(rCt._tx, d.cat); txt(rDt._tx, d.date);
      if (rCi._k !== d.cat) { rCi._k = d.cat; rCi.innerHTML = ico(P[d.cat] ? d.cat : 'Bills'); css(rCi, 'backgroundColor', v(d.cat + 'C')); css(rCi, 'color', v(d.cat + 'O')); }
      var rows = d.items.concat(d.more ? [d.more] : []), sig = JSON.stringify(rows);
      if (rIt._k !== sig) { rIt._k = sig; rIt.innerHTML = ''; rIt._r = rows.map(function (r, i) { var e = mk(i === d.items.length ? 'm' : '', rIt); mk('', e, '', 'span').textContent = r[0]; mk('', e, '', 'b').textContent = rs(r[1]); return e; }); }
      part(rTh, f, 0, 0.2); part(rNm, f, 0.04, 0.24); part(rSb, f, 0.08, 0.28); part(rAm, f, 0.18, 0.44, 18); part(rCt, f, 0.36, 0.58); part(rDt, f, 0.46, 0.68);
      rIt._r.forEach(function (e, i) { part(e, f, 0.54 + 0.07 * i, 0.74 + 0.07 * i); }); part(rSv, f, 0.8, 1);
      var ok = c01(a.saved); css(svA, 'opacity', s3(c01(1 - ok * 2))); css(svB, 'opacity', s3(c01(ok * 2 - 1))); css(rSv, 'backgroundColor', v('p')); css(rSv, 'color', v('op'));
    }

    /* ---- detail: one finished expense ---- */
    scr = S.detail; N['top-detail'] = bar(scr, '', 'detail');
    var dLg = mk('ea-dlg', scr), dNm = mk('ea-h d', scr), dAm = big(scr, 'ea-amb d'), dCt = cell(scr, 'Category', 24, 0, 178), dDt = cell(scr, 'Date', 210, 0, 178), dCi = mk('ci', dCt), dBl = mk('ea-cell b', scr, '<div class="la">Bill photo</div><div class="vl">9 items</div><div class="bt"></div>');
    dCt.style.top = dDt.style.top = ''; dCt.classList.add('two', 'd'); dDt.classList.add('two', 'd'); N['detail-name'] = dNm; N['detail-amount'] = dAm; N['detail-bill'] = dBl; N['detail-category'] = dCt; N['detail-date'] = dDt; N['detail-photo'] = dph;
    var ed = mk('ea-save g', scr); mk('', ed, '', 'span').textContent = 'Edit'; pressable(ed, 'edit');
    function drawDetail(s) {
      var a = s.detail || {}, nm = a.name || BILL.name, c = a.cat || BILL.cat, ph = a.photo == null ? LOGO[nm.toLowerCase()] === 'dish' : a.photo;
      txt(dNm, nm); bigTxt(dAm, a.amount == null ? BILL.amount : a.amount); txt(dCt._tx, c); txt(dDt._tx, a.date || (a.name ? 'Today' : BILL.date));
      face(dLg, nm, c, a.logo); css(dLg, 'visibility', ph ? 'hidden' : 'inherit'); dph._on = ph ? 1 : 0;
      if (dCi._k !== c) { dCi._k = c; dCi.innerHTML = ico(P[c] ? c : 'Bills'); css(dCi, 'backgroundColor', v(c + 'C')); css(dCi, 'color', v(c + 'O')); }
      css(dBl, 'visibility', (a.bill == null ? !a.name || a.name === BILL.name : a.bill) ? 'inherit' : 'hidden'); css(ed, 'backgroundColor', v('fill')); css(ed, 'color', v('on'));
    }

    /* ---- keyboards (Gboard layout) ---- */
    function kb(rows, parent) {
      var e = mk('ea-kb', parent); e._k = {};
      rows.forEach(function (r, j) {
        var x = r.x || 0; r.k.forEach(function (d) {
          var name = d[0], w = d[1], i = mk(d[2] || '', e, P[name] ? ico(name) : '', 'i'); if (!P[name]) i.textContent = d[3] == null ? name : d[3];
          i.style.cssText = 'left:' + x + 'px;top:' + (10 + j * r.h) + 'px;width:' + w + 'px;height:' + (r.h - 8) + 'px;line-height:' + (r.h - 8) + 'px'; x += w + r.g; e._k[name] = i;
        });
      });
      return e;
    }
    function keys(e, p, key) {
      p = c01(p); css(e, 'visibility', p > 0 ? 'inherit' : 'hidden'); css(e, 'transform', 'translateY(' + r3(304 * (1 - p)) + 'px)'); e._p = p;
      Object.keys(e._k).forEach(function (n) { css(e._k[n], 'boxShadow', key != null && n === String(key) ? 'inset 0 0 0 60px ' + v('sel') : 'none'); });
    }
    function qr(s) { return s.split('').map(function (c) { return [c, 34.4]; }); }
    var kbN = kb([['1', '2', '3', ['-', 58, 'fn']], ['4', '5', '6', ['space', 58, 'fn']], ['7', '8', '9', ['del', 58, 'fn']], [[',', 105, 'fn'], '0', ['.', 105, 'fn'], ['check', 58, 'go']]]
      .map(function (r) { return { x: 8, g: 7, h: 64, k: r.map(function (d) { return typeof d === 'string' ? [d, 105] : d; }) }; }), S.add);
    var kbQ = kb([{ x: 6, g: 6.2, h: 60, k: qr('qwertyuiop') }, { x: 26, g: 6.2, h: 60, k: qr('asdfghjkl') },
      { x: 6, g: 6.2, h: 60, k: [['shift', 54.6, 'fn']].concat(qr('zxcvbnm'), [['del', 54.6, 'fn']]) },
      { x: 6, g: 6.2, h: 60, k: [['?123', 54.6, 'fn sm'], [',', 34.4, 'fn'], [' ', 196, '', ''], ['.', 34.4, 'fn'], ['ret', 55.8, 'go']] }], S.ask);
    N['keys-num'] = kbN; N['keys-abc'] = kbQ;

    var stat = mk('ea-stat', root, '<span>9:41</span>' + ico('cell') + ico('wifi') + ico('batt')), ic = stat.querySelectorAll('svg');
    ic[0].style.left = '316px'; ic[1].style.left = '338px'; ic[2].style.left = '361px'; N.status = stat;
    var gest = mk('ea-gest', root), touch = mk('ea-touch', root); N.screen = root;

    function paint(d) {
      if (root._d === d) return; root._d = d;
      function at(a, b, p) { return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(lerp(a[i], b[i], p)); }).join(',') + ')'; }
      var t = c01((d - 0.47) / 0.06);   // type and icons turn over quickly in the middle, so the screen stays readable while the surfaces cross
      Object.keys(ROLE).forEach(function (n) { css(root, '--' + n, at(ROLE[n][0], ROLE[n][1], /^(on|onv|op|opc|osel|ph|.*O)$/.test(n) ? t : d)); });
    }

    // where the white sheet starts on each screen (dp); 930 = not there
    function top(n) { return n === 'ask' ? ans.offsetTop - 26 : { list: 262, add: 240, chart: 424, scan: 930, scanned: 330, detail: 292 }[n]; }
    var CAMS = { scan: 1, scanned: 1 };

    function set(s) {
      s = s || {}; last = s;
      paint(r3(c01(s.dark)));
      var sc = s.screen || 'list', from = sc, to = sc, p = 1;
      if (typeof sc === 'object') { from = sc.from; to = sc.to; p = c01(sc.p); }
      if (!S[from]) from = 'list'; if (!S[to]) to = 'list';
      var back = to === 'list' && from !== 'list' ? -1 : 1, ride = CAMS[from] || CAMS[to], ty = lerp(top(from), top(to), p);
      css(sheet, 'transform', 'translateY(' + r3(ty) + 'px)'); css(sheet, 'visibility', ty > 900 ? 'hidden' : 'inherit'); sheet._y = ty; sheet._hh = H - ty;
      Object.keys(S).forEach(function (n) {
        var o = 0, x = 0, y = 0;
        if (n === to && (p >= 1 || from !== to)) { o = c01((p - 0.22) / 0.5); x = 30 * back * (1 - p); }
        if (n === from && p < 1) { o = from === to ? 1 : c01(1 - p / 0.38); x = from === to ? 0 : -30 * back * p; }
        if (ride) { x = 0; if ((n === 'scanned' || n === 'detail') && o >= 0) { y = ty - top(n); if (from === 'scan' && n === to) o = 1; } }
        css(S[n], 'visibility', o > 0 ? 'inherit' : 'hidden'); css(S[n], 'opacity', s3(o));
        css(S[n], 'transform', x || y ? 'translate(' + r3(x) + 'px,' + r3(y) + 'px)' : 'none');
      });
      var wC = lerp(CAMS[from] || 0, CAMS[to] || 0, c01(p * 1.5)), wD = lerp(from === 'scanned' ? 1 : 0, to === 'scanned' ? 1 : 0, p), wP = lerp(from === 'detail' ? 1 : 0, to === 'detail' ? 1 : 0, p);
      if (from === 'scanned' && to !== 'scan') wD = 1;
      drawList(s); drawAdd(s); drawChart(s); drawAsk(s); drawScan(s, wC, wD); drawScanned(s); drawDetail(s);
      css(cam, 'opacity', s3(wC)); css(cam, 'visibility', wC > 0 ? 'inherit' : 'hidden'); css(shade, 'opacity', s3(Math.max(wC, wP * dph._on)));
      css(dph, 'opacity', s3(wP * dph._on)); css(dph, 'visibility', wP * dph._on > 0 ? 'inherit' : 'hidden');
      css(gest, 'backgroundColor', ty > 880 ? '#FFFFFF' : v('on'));
      var cur = p < 0.5 ? from : to, name = s.press === 'back' ? 'back-' + cur : s.press, pp = s.pressP == null ? 0.5 : c01(s.pressP);
      var hit = name && (press[name] || N[name]) || null;
      if (name && /^row\d$/.test(name)) hit = rowsL[+name.slice(3) + list._n];
      Object.keys(press).forEach(function (n) { ripple(press[n], press[n] === hit ? pp : -1); });
      rowsL.forEach(function (e) { ripple(e, e === hit ? pp : -1); });
      var th = s.touch === true ? 1 : c01(s.touch);
      if (th && hit) { var b = box0(hit); put(touch, b.x + b.w * (b.w > 250 ? 0.76 : 0.5), b.y + b.h * (b.w > 100 && b.w < 250 ? 0.7 : 0.5)); }
      css(touch, 'opacity', hit ? s3(th) : '0');
      return api;
    }
    function ripple(e, p) {
      var o = p < 0 ? 0 : 0.17 * c01(p / 0.12) * c01((1 - p) / 0.35), r = 30 + 90 * c01(p / 0.55);
      css(e._rp, 'opacity', s3(o)); if (o) css(e._rp, 'background', 'radial-gradient(farthest-corner at 50% 50%, currentColor ' + r3(r) + '%, transparent ' + r3(r + 1) + '%)');
    }
    function box0(e) { // dp in the root, without the screen's own slide
      var x = 0, y = 0, w = e.offsetWidth, h = e._hh != null ? e._hh : e._h != null ? e._h : e.offsetHeight, n = e;
      while (n && n !== root) { x += n.offsetLeft + (n._x || 0); y += n.offsetTop + (n._y || 0); n = n.offsetParent; }
      if (e === ans) { x += 16; w = 380; }
      return { x: x, y: y, w: w, h: h };
    }
    function rect(name, state) {
      var keep = last, e, m, b = null; if (state) set(state);
      if (name === 'back') name = 'back-' + (typeof last.screen === 'object' ? last.screen.to : last.screen || 'add');
      if ((m = /^line-(\w+)$/.exec(name))) { // one printed line of the bill
        LINES.forEach(function (L) { if (L[0] === m[1]) b = { x: L[1], y: Math.min(L[2], L[4]), w: L[3] - L[1], h: Math.max(L[6], L[8]) - Math.min(L[2], L[4]) }; });
      } else {
        if ((m = /^row(\d+)$/.exec(name))) e = rowsL[+m[1] + list._n]; else if (name === 'row-new') e = rowsL[0]; else e = N[name];
        b = e ? box0(e) : null;
      }
      if (state) set(keep);
      if (!b) throw new Error('ExpenseApp.rect: no "' + name + '" (' + names().join(', ') + ')');
      return { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k };
    }
    function names() { return Object.keys(N).concat(['back', 'row0..row' + (rowsL.length - 1 - list._n), 'row-new', 'line-date, line-i0..line-i8, line-total']); }
    var api = { el: box, width: width, height: H * k, scale: k, set: set, rect: rect, names: names };
    return set({});
  }
  ROLE.hd3 = ['#4B514C', '#4B514C'].map(rgb);

  global.ExpenseApp = { mount: mount, ITEMS: ITEMS, BILL: BILL, WIDTH: W, HEIGHT: H, money: rs, sum: function (cat, items) { return (items || ITEMS).reduce(function (a, it) { return a + (!cat || cat === 'All' || it.cat === cat ? it.amount : 0); }, 0); } };
  /* KEYS (all optional; every 0..1 value is driven and eased by the caller)
     screen 'list'|'add'|'chart'|'ask'|'scan'|'scanned'|'detail' or {from, to, p}     dark 0..1     press name     pressP 0..1 (ripple, default .5)     touch 0..1 (Android "show taps" dot on the pressed part)
     list:  (row0.. = the items, row-new = the row that add slides in)
            filter 'All'|'Food'|'Travel'|'Bills', filterP 0..1 (default 1), items [{name, amount, cat, day, v: 0..1 own fold, logo 'swiggy' (optional), sub (optional second line)}], hi [0..1 per item] (row tint),
            add 0..1 + newItem {name, amount, cat, day}, count n (overrides the number on top)
     form:  {amount, category, cat 0..1, date, note, focus 'amount'|'category'|'date'|'note', focusP 0..1, caret bool, keys 0..1 (number keyboard), key '5'}
     chart: 0..1 (default 1), hiCat 'Food'
     ask:   {q, a, total, totalP 0..1, cat 'Food'|'All'|null (rows under the answer), rowsP 0..1, lines 2 (reserved for a), caret bool, keys 0..1 (keyboard), key 'h', tips 0..1 (the "Try asking" lines; on by default only while nothing is typed)}
     scan:  {read 0..1 (the printed lines are marked one after another), lines [0..1 per line: date, 9 items, total], brackets 0..1 (default 1), msg text, zoom 1, ai 0..1 (shows the "AI model" place instead of the shutter: 0 = empty, 1 = Gemini in it), aiOff, aiName}
     scanned: {fill 0..1 (the parts arrive one after another, default 1), name, amount, cat, date, items [[name, amount]], more [label, amount], by 'Gemini' ("Read by Gemini"), sub, saved 0..1 (Save turns into Saved)}
     detail: {name, amount, cat, date, photo bool, logo, bill bool} */
})(window);
