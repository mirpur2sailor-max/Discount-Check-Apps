/* Excel -> compact JSON converters. Runs in the browser (SheetJS) and in Node (build step). */
(function (root) {
  'use strict';

  var norm = function (s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toUpperCase(); };
  var clean = function (s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); };
  var num = function (v) {
    if (typeof v === 'number') return v;
    var n = parseFloat(String(v == null ? '' : v).replace(/,/g, ''));
    return isNaN(n) ? 0 : n;
  };

  function sheetRows(XLSX, buf) {
    var wb = XLSX.read(buf, { type: 'array', dense: true, cellText: false, cellHTML: false, cellFormula: false, cellStyles: false });
    return wb.SheetNames.map(function (name) {
      return { name: name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true }) };
    });
  }

  // find the header row (first 15 rows) that contains all required names
  function findHeader(rows, required) {
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var h = rows[i].map(norm);
      var ok = required.every(function (alts) { return alts.some(function (a) { return h.indexOf(a) >= 0; }); });
      if (ok) return { index: i, headers: h };
    }
    return null;
  }
  function col(headers, alts) {
    for (var i = 0; i < alts.length; i++) { var k = headers.indexOf(alts[i]); if (k >= 0) return k; }
    return -1;
  }

  /* ---------- Stock report ---------- */
  function parseStock(XLSX, buf, fileName) {
    var sheets = sheetRows(XLSX, buf);
    var REQ = [['BARCODE'], ['MRP'], ['BALANCE']];
    var found = null, sh = null;
    for (var s = 0; s < sheets.length && !found; s++) {
      found = findHeader(sheets[s].rows, REQ); sh = sheets[s];
    }
    if (!found) throw new Error('স্টক ফাইলে BARCODE, MRP ও BALANCE কলাম পাওয়া যায়নি। সঠিক Stock Report ফাইল দিন।');
    var H = found.headers;
    var c = {
      barcode: col(H, ['BARCODE']), style: col(H, ['STYLE CODE', 'STYLE_CODE']),
      colour: col(H, ['COLOUR', 'COLOR']), size: col(H, ['SIZE']), mc: col(H, ['MASTER CATEGORY']),
      label: col(H, ['LABEL']), gender: col(H, ['GENDER']), cat: col(H, ['CATEGORY']),
      season: col(H, ['A02']), a01: col(H, ['A01']), qty: col(H, ['BALANCE']), mrp: col(H, ['MRP']),
      key: col(H, ['STYLE CODE & COLOUR', 'STYLE_CODE & COLOR'])
    };
    var get = function (r, k) { return k < 0 ? '' : r[k]; };
    var map = Object.create(null), out = [], pieces = 0, skipped = 0, zero = 0;
    for (var i = found.index + 1; i < sh.rows.length; i++) {
      var r = sh.rows[i];
      var bc = clean(get(r, c.barcode)).toUpperCase();
      if (!bc) { skipped++; continue; }
      var q = num(get(r, c.qty));
      if (q <= 0) { zero++; continue; }                       // শূন্য/নেগেটিভ স্টক বাদ
      var st0 = clean(get(r, c.style));
      if (c.style >= 0 && (!st0 || st0 === '0')) { skipped++; continue; } // মোট/ফুটার সারি বাদ
      if (map[bc] !== undefined) { out[map[bc]][10] += q; pieces += q; continue; }
      var style = clean(get(r, c.style));
      var colour = clean(get(r, c.colour));
      if (!style && c.key >= 0) { style = clean(get(r, c.key)); }
      var size = clean(get(r, c.size));
      map[bc] = out.length;
      out.push([bc, style, colour, size, clean(get(r, c.mc)), clean(get(r, c.label)), clean(get(r, c.gender)),
        clean(get(r, c.cat)), clean(get(r, c.season)), clean(get(r, c.a01)), q, num(get(r, c.mrp))]);
      pieces += q;
    }
    if (!out.length) throw new Error('স্টক ফাইলে স্টক আছে এমন কোনো পণ্য পাওয়া যায়নি।');
    // report date: "Print On: 25-Dec-2026" in the footer, else today
    var rd = '', MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
    for (var k = sh.rows.length - 1; k >= Math.max(0, sh.rows.length - 6) && !rd; k--) {
      var line = sh.rows[k].join(' '), m = /Print On:\s*(\d{1,2})-([A-Za-z]{3})-(\d{4})/i.exec(line);
      if (m && MON[m[2].toUpperCase()]) rd = m[3] + '-' + ('0' + MON[m[2].toUpperCase()]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    }
    return {
      version: 1, updated: rd || new Date().toISOString().slice(0, 10), source: fileName || '',
      cols: ['barcode', 'style', 'colour', 'size', 'mc', 'label', 'gender', 'cat', 'season', 'a01', 'qty', 'mrp'],
      count: out.length, pieces: pieces, zeroSkipped: zero, rows: out
    };
  }

  /* ---------- Discount list (style+colour list or barcode list) ---------- */
  function parseDiscountList(XLSX, buf, pct, name) {
    var sheets = sheetRows(XLSX, buf);
    var keys = Object.create(null), bcs = Object.create(null), nk = 0, nb = 0;
    sheets.forEach(function (sh) {
      var f = findHeader(sh.rows, [['STYLE_CODE & COLOR', 'STYLE_CODE & COLOUR', 'STYLE CODE & COLOUR', 'STYLE CODE & COLOR', 'BARCODE']]);
      if (!f) f = findHeader(sh.rows, [['STYLE_CODE', 'STYLE CODE'], ['COLOR', 'COLOUR']]);
      if (!f) return;
      var H = f.headers;
      var ck = col(H, ['STYLE_CODE & COLOR', 'STYLE_CODE & COLOUR', 'STYLE CODE & COLOUR', 'STYLE CODE & COLOR']);
      var cs = col(H, ['STYLE_CODE', 'STYLE CODE']), cc = col(H, ['COLOR', 'COLOUR']), cb = col(H, ['BARCODE']);
      for (var i = f.index + 1; i < sh.rows.length; i++) {
        var r = sh.rows[i], k = '';
        if (ck >= 0) k = norm(r[ck]);
        else if (cs >= 0) k = norm(norm(r[cs]) + ' ' + (cc >= 0 && norm(r[cc]) ? norm(r[cc]) : 'N/A'));
        if (k && !keys[k]) { keys[k] = 1; nk++; }
        if (ck < 0 && cs < 0 && cb >= 0) {
          var b = norm(r[cb]); if (b && !bcs[b]) { bcs[b] = 1; nb++; }
        }
      }
    });
    if (!nk && !nb) throw new Error('ডিসকাউন্ট ফাইলে STYLE_CODE & COLOR (বা BARCODE) কলাম পাওয়া যায়নি।');
    return { pct: Number(pct), name: name || (pct + '% ডিসকাউন্ট লিস্ট'), added: new Date().toISOString().slice(0, 10),
      keys: Object.keys(keys), barcodes: Object.keys(bcs) };
  }

  /* Pull list: same file shape (STYLE_CODE + COLOR), but no discount % */
  function parsePullList(XLSX, buf, name) {
    var l = parseDiscountList(XLSX, buf, 1, name);
    return { name: name || 'পুল লিস্ট', added: l.added, keys: l.keys, barcodes: l.barcodes };
  }

  var ACC_LABELS = ['ACCESSORIES', 'FOOTWEAR', 'FOOTWEAR ACCESSORIES', 'CARRIER'];
  var uid = function () { return Math.random().toString(36).slice(2, 9); };

  function defaultDiscounts() {
    return {
      version: 3, updated: new Date().toISOString().slice(0, 10),
      defaultPct: 0, rules: [], styles: [], lists: [], pulls: [],
      vat: { garments: 10, accessories: 7.5, accessoryLabels: ACC_LABELS.slice() }
    };
  }
  function normArr(v) { var a = Array.isArray(v) ? v : (v ? [v] : []); var out = []; a.forEach(function (x) { x = norm(x); if (x && out.indexOf(x) < 0) out.push(x); }); return out; }
  function normRule(r) {
    var yo = (r.yearOp === 'le' || r.yearOp === 'eq') ? r.yearOp : '', years = [];
    (Array.isArray(r.years) ? r.years : []).forEach(function (y) { y = Number(y); if (y && years.indexOf(y) < 0) years.push(y); });
    if (yo === 'eq' && !years.length && Number(r.year)) years = [Number(r.year)];
    return { id: r.id || uid(), on: r.on !== false, pct: Number(r.pct) || 0,
      yearOp: yo, year: yo === 'le' ? (Number(r.year) || 0) : 0, years: yo === 'eq' ? years : [],
      seasons: normArr(r.seasons || r.season), labels: normArr(r.labels || r.label), mcs: normArr(r.mcs || r.mc), cats: normArr(r.cats || r.cat) };
  }
  function normPull(l, i) { return { id: l.id || uid(), name: l.name || ('Pull list ' + (i + 1)), added: l.added || '', keys: l.keys || [], barcodes: l.barcodes || [] }; }

  /* accepts old (v1/v2) and new (v3) discounts.json */
  function normalizeDiscounts(d) {
    var n = defaultDiscounts(); d = d || {};
    n.updated = d.updated || n.updated;
    n.defaultPct = Number(d.defaultPct) || 0;
    n.rules = (d.rules || []).map(normRule);
    var y = d.yearRule;                      // v2 → v3: year rule becomes a normal rule
    if (!d.rules && y && y.enabled !== false && Number(y.pct) > 0)
      n.rules.push(normRule({ pct: y.pct, yearOp: 'le', year: y.maxYear || 2024 }));
    n.styles = (d.styles || []).map(function (s) { return { id: s.id || uid(), on: s.on !== false, style: norm(s.style), colour: norm(s.colour), pct: Number(s.pct) || 0 }; });
    n.lists = (d.lists || []).map(function (l) { return { pct: Number(l.pct), name: l.name || '', added: l.added || '', keys: l.keys || [], barcodes: l.barcodes || [] }; });
    n.pulls = (d.pulls || (d.pull ? [d.pull] : [])).filter(function (l) { return l && ((l.keys || []).length || (l.barcodes || []).length); }).map(normPull);
    var v = d.vat || {};
    n.vat = { garments: v.garments != null ? Number(v.garments) : 10, accessories: v.accessories != null ? Number(v.accessories) : 7.5,
      accessoryLabels: (v.accessoryLabels || ACC_LABELS).map(function (x) { return String(x).trim().toUpperCase(); }) };
    return n;
  }

  var api = { norm: norm, uid: uid, normRule: normRule, normPull: normPull, parseStock: parseStock, parseDiscountList: parseDiscountList, parsePullList: parsePullList, defaultDiscounts: defaultDiscounts, normalizeDiscounts: normalizeDiscounts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SailorParse = api;
})(typeof self !== 'undefined' ? self : this);
