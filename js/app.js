/* Discount Scanner v3 — plain JS, no build step. Strings live in js/i18n.js */
(function () {
  'use strict';
  var DATA_DIR = 'data/'; // flat build sets this to ''
  var t = I18N.t;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var norm = SailorParse.norm, uid = SailorParse.uid;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  };
  var fmt = function (n) { n = Math.round(n * 100) / 100; return n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); };
  var pctTxt = function (p) { return (Math.round(p * 100) / 100).toString(); };
  var cls = function (p) { return p === -2 ? 'pull' : p >= 50 ? 'd50' : p > 0 ? 'd30' : 'd0'; };
  var cleanSize = function (s) { return (!s || /^(0|NA|N\/A|-)$/i.test(s)) ? '—' : s; };
  var today = function () { return new Date().toISOString().slice(0, 10); };
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  var toastT;
  function toast(msg) { var el = $('#toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove('show'); }, 3000); }

  /* ---------------- IndexedDB (phone-only overrides + remembered login) ---------------- */
  function idb() {
    return new Promise(function (res, rej) {
      var q = indexedDB.open('discount-scan', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
      q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
    });
  }
  function idbGet(k) { return idb().then(function (db) { return new Promise(function (res) { var r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = function () { res(r.result); }; r.onerror = function () { res(undefined); }; }); }).catch(function () { return undefined; }); }
  function idbSet(k, v) { return idb().then(function (db) { return new Promise(function (res, rej) { var x = db.transaction('kv', 'readwrite'); x.objectStore('kv').put(v, k); x.oncomplete = res; x.onerror = function () { rej(x.error); }; }); }); }
  function idbDel(k) { return idb().then(function (db) { return new Promise(function (res) { var x = db.transaction('kv', 'readwrite'); x.objectStore('kv').delete(k); x.oncomplete = res; x.onerror = res; }); }).catch(function () { }); }

  /* ---------------- Data / rules ---------------- */
  var S = { offer: { enabled: true }, stock: null, disc: null, rows: [], byBarcode: new Map(), byKey: new Map(), src: { stock: 'github', disc: 'github' }, groups: null, preview: false };

  function fetchJSON(u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }); }
  function normOffer(o) { o = o || {}; return { enabled: o.enabled !== false, updated: o.updated || '', note: o.note || '' }; }
  function fetchOffer() { return fetchJSON(DATA_DIR + 'offer.json').then(normOffer).catch(function () { return { enabled: true, updated: '', note: '' }; }); }
  function seasonYear(s) { var m = String(s || '').match(/(?:19|20)\d{2}/g); return m ? +m[m.length - 1] : null; }
  var seasonBase = function (s) { return norm(String(s || '').replace(/\s*\d{4}\s*$/, '')); };

  var hasCond = function (r) { return !!((r.yearOp === 'le' && r.year) || (r.yearOp === 'eq' && r.years.length) || r.seasons.length || r.labels.length || r.mcs.length || r.cats.length); };
  var tag = function (k, i) { return t(k) + '-' + (i + 1); };
  function segIdx(r) { var seg = r.mcs.length ? 1 : 0, n = 0, rs = (D && D.disc && D.disc.rules.indexOf(r) >= 0 ? D.disc : S.disc).rules; for (var i = 0; i < rs.length; i++) { if ((rs[i].mcs.length ? 1 : 0) === seg) { if (rs[i] === r) return n; n++; } } return 0; }
  function ruleMatch(rule, r) {
    if (rule.yearOp === 'le' && !(r.y && r.y <= rule.year)) return false;
    if (rule.yearOp === 'eq' && rule.years.indexOf(r.y) < 0) return false;
    if (rule.seasons.length && rule.seasons.indexOf(r.nSeason) < 0) return false;
    if (rule.labels.length && rule.labels.indexOf(r.nLabel) < 0) return false;
    if (rule.mcs.length && rule.mcs.indexOf(r.nMc) < 0) return false;
    if (rule.cats.length && rule.cats.indexOf(r.nCat) < 0) return false;
    return true;
  }
  var styleMatch = function (s, r) { return r.nStyle === s.style && (!s.colour || r.nColour === s.colour); };
  function ruleText(r) {
    var p = [];
    if (r.yearOp === 'le' && r.year) p.push(t('r_year_le', { y: r.year }));
    if (r.yearOp === 'eq' && r.years.length) p.push(t('r_year_eq', { y: r.years.join(', ') }));
    if (r.seasons.length) p.push(t('r_season', { s: r.seasons.join(', ') }));
    if (r.labels.length) p.push(t('r_label', { l: r.labels.join(', ') }));
    if (r.mcs.length) p.push(t('r_mc', { m: r.mcs.join(', ') }));
    if (r.cats.length) p.push(t('r_cat', { c: r.cats.join(', ') }));
    return p.join(' · ');
  }
  var styleText = function (s) { return s.colour ? t('r_style_col', { s: s.style, c: s.colour }) : t('r_style', { s: s.style }); };
  function srcText(r) {
    var o = r.srcObj; if (!o) return '';
    if (o.k === 'rule') return ruleText(o.v);
    if (o.k === 'style') return styleText(o.v);
    if (o.k === 'list') return o.v.name || t('src_list');
    return t('src_default');
  }

  function build() {
    var st = S.stock, d = S.disc = SailorParse.normalizeDiscounts(S.disc), vat = d.vat, off = S.offer.enabled === false;
    var acc = new Set(vat.accessoryLabels.map(norm));
    var rules = d.rules.filter(function (r) { return r.on && r.pct > 0 && hasCond(r); });
    var styles = d.styles.filter(function (s) { return s.on && s.pct > 0 && s.style; });
    var lists = d.lists.map(function (l) { return { pct: l.pct, name: l.name, keys: new Set(l.keys), bcs: new Set(l.barcodes) }; });
    var pull = null; if (d.pulls.length) { pull = { keys: new Set(), bcs: new Set() }; d.pulls.forEach(function (p) { p.keys.forEach(function (k) { pull.keys.add(k); }); p.barcodes.forEach(function (b) { pull.bcs.add(b); }); }); }
    S.byBarcode = new Map(); S.byKey = new Map(); S.groups = null;
    S.rows = st.rows.map(function (a) {
      var r = { barcode: a[0], style: a[1], colour: a[2], size: a[3], mc: a[4], label: a[5], gender: a[6], cat: a[7], season: a[8], a01: a[9], qty: a[10], mrp: a[11] };
      r.key = norm(r.style + ' ' + (r.colour || 'N/A'));
      r.y = seasonYear(r.season); r.nSeason = seasonBase(r.season); r.nLabel = norm(r.label); r.nMc = norm(r.mc); r.nCat = norm(r.cat);
      r.nStyle = norm(r.style); r.nColour = norm(r.colour || 'N/A');
      var pct = 0, srcObj = null, i;
      r.pull = !off && !!(pull && (pull.keys.has(r.key) || pull.bcs.has(r.barcode)));
      if (!off && !r.pull) {
        for (i = 0; i < rules.length; i++) if (rules[i].pct > pct && ruleMatch(rules[i], r)) { pct = rules[i].pct; srcObj = { k: 'rule', v: rules[i] }; }
        for (i = 0; i < styles.length; i++) if (styles[i].pct > pct && styleMatch(styles[i], r)) { pct = styles[i].pct; srcObj = { k: 'style', v: styles[i] }; }
        for (i = 0; i < lists.length; i++) if (lists[i].pct > pct && (lists[i].keys.has(r.key) || lists[i].bcs.has(r.barcode))) { pct = lists[i].pct; srcObj = { k: 'list', v: lists[i] }; }
        if (pct === 0 && d.defaultPct > 0) { pct = d.defaultPct; srcObj = { k: 'default' }; }
      }
      r.pct = pct; r.srcObj = srcObj; r.gid = r.pull ? 'pull' : String(pct);
      r.acc = acc.has(r.nLabel); r.vatPct = r.acc ? vat.accessories : vat.garments;
      r.discAmt = r.mrp * pct / 100; r.after = r.mrp - r.discAmt;
      r.vatAmt = r.after * r.vatPct / 100; r.final = r.after + r.vatAmt;
      S.byBarcode.set(r.barcode, r);
      var arr = S.byKey.get(r.key); if (arr) arr.push(r); else S.byKey.set(r.key, [r]);
      return r;
    });
  }

  function loadData() {
    return Promise.all([idbGet('stock'), idbGet('discounts')]).then(function (loc) {
      S.src.stock = loc[0] ? 'phone' : 'github'; S.src.disc = loc[1] ? 'phone' : 'github';
      return Promise.all([loc[0] || fetchJSON(DATA_DIR + 'stock.json'), loc[1] || fetchJSON(DATA_DIR + 'discounts.json'), fetchOffer()]);
    }).then(function (x) {
      S.stock = x[0]; S.disc = x[1]; S.offer = x[2]; S.preview = false; build(); afterLoad();
    }).catch(function (e) {
      var b = $('#dataBadge'); b.textContent = t('badge_nodata'); b.classList.add('warn'); toast(t('toast_nodata')); console.error(e);
    });
  }

  function renderBadge() {
    var b = $('#dataBadge'); if (!S.stock) { b.textContent = t('badge_loading'); return; }
    var local = S.src.stock === 'phone' || S.src.disc === 'phone', off = S.offer.enabled === false;
    b.textContent = (S.rows.length ? t(off ? 'badge_off' : 'badge_stock', { d: S.stock.updated }) : t('badge_need')) + (local ? t('badge_phone') : '') + (S.preview ? ' · 👁' : '');
    b.classList.toggle('warn', local || off || S.preview || !S.rows.length);
  }
  function afterLoad(keepDraft) {
    renderBadge(); $('#offerBanner').hidden = S.offer.enabled !== false;
    renderOfferDetails(); renderHistory(); renderCur();
    if (!keepDraft) resetDraft();
    renderSettings();
    if (!S.rows.length && A.token === '' && curView !== 'settings') { showView('settings'); toast(t('toast_nostock')); }
  }

  /* ---------------- Result rendering ---------------- */
  var cur = null; // what the result box shows (so it can be re-rendered when the language changes)
  function sizeOrder(s) {
    var order = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL'], i = order.indexOf(String(s).toUpperCase());
    if (i >= 0) return [0, i, '']; var n = parseFloat(s); if (!isNaN(n)) return [1, n, '']; return [2, 0, String(s)];
  }
  function cmpSize(a, b) { var x = sizeOrder(a.size), y = sizeOrder(b.size); return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], undefined, { numeric: true }); }
  function dd(k, v) { return v ? '<dt>' + t(k) + '</dt><dd>' + esc(v) + '</dd>' : ''; }

  function itemHTML(r) {
    var sib = (S.byKey.get(r.key) || []).slice().sort(cmpSize), tot = sib.reduce(function (a, x) { return a + x.qty; }, 0), h = '<div class="res">';
    if (r.pull) h += '<div class="band pull"><div class="pct">' + t('pull_band') + '</div><div class="lbl">' + t('pull_title') + '<small>' + t('pull_sub') + '</small></div></div>';
    else h += '<div class="band ' + cls(r.pct) + '"><div class="pct">' + pctTxt(r.pct) + '%</div><div class="lbl">' + (r.pct > 0 ? t('disc_item') : t('no_disc')) + '<small>' + (r.pct > 0 ? esc(srcText(r)) : t('regular')) + '</small></div></div>';
    h += '<div class="pricebox"><div class="pr"><span>' + t('mrp') + '</span><b>৳ ' + fmt(r.mrp) + '</b></div>';
    if (r.pct > 0) {
      h += '<div class="pr minus"><span>' + t('discount', { p: pctTxt(r.pct) }) + '</span><b>− ৳ ' + fmt(r.discAmt) + '</b></div>';
      h += '<div class="pr"><span>' + t('after_disc') + '</span><b>৳ ' + fmt(r.after) + '</b></div>';
    }
    h += '<div class="pr"><span>' + t('vat_line', { p: pctTxt(r.vatPct), k: t(r.acc ? 'vat_acc' : 'vat_gar') }) + '</span><b>+ ৳ ' + fmt(r.vatAmt) + '</b></div>';
    var rounded = Math.round(r.final);
    h += '<div class="pr total"><span>' + t('cust_price') + '<br><small class="muted">' + t('incl_vat') + '</small></span><b>৳ ' + fmt(rounded) + '</b></div>';
    if (Math.abs(rounded - r.final) > 0.004) h += '<div class="muted small" style="text-align:right">' + t('exact', { n: fmt(r.final) }) + '</div>';
    h += '</div><div class="stockrow"><div class="stat' + (r.qty <= 0 ? ' low' : '') + '"><b>' + fmt(r.qty) + '</b><span>' + t('stock_size') + '</span></div><div class="stat"><b>' + fmt(tot) + '</b><span>' + t('stock_total') + '</span></div></div>';
    h += '<dl class="det">' + dd('d_barcode', r.barcode) + dd('d_style', r.style) + dd('d_colour', r.colour) + dd('d_size', cleanSize(r.size) === '—' ? '' : r.size) + dd('d_mc', r.mc) + dd('d_cat', r.cat) + dd('d_label', r.label) + dd('d_gender', r.gender) + dd('d_season', r.season) + dd('d_a01', r.a01) + '</dl>';
    if (sib.length > 1) h += '<div class="sizes"><h4>' + t('sizes_title') + '</h4><div class="chips">' + sib.map(function (x) { return '<span class="chip' + (x === r ? ' me' : '') + (x.qty <= 0 ? ' zero' : '') + '">' + esc(cleanSize(x.size)) + ': ' + fmt(x.qty) + '</span>'; }).join('') + '</div></div>';
    return h + '</div>';
  }
  function missHTML(code) {
    return '<div class="res"><div class="band miss"><div class="pct">?</div><div class="lbl">' + t('miss_title') + '<small>' + esc(code) + '</small></div></div><div class="pad muted">' + t('miss_body') + '</div></div>';
  }
  function renderCur() {
    var el = $('#result');
    if (!cur) { el.innerHTML = ''; return; }
    if (cur.k === 'item') { var r = S.byBarcode.get(cur.code); el.innerHTML = r ? itemHTML(r) : ''; }
    else if (cur.k === 'miss') el.innerHTML = missHTML(cur.code);
    else if (cur.k === 'matches') el.innerHTML = '<div class="res pad"><b>' + t('matches', { n: cur.list.length + (cur.list.length === 25 ? '+' : '') }) + '</b><div class="matches">' + cur.list.map(function (bc) {
      var r = S.byBarcode.get(bc); return r ? '<button type="button" class="match" data-bc="' + esc(r.barcode) + '"><span>' + esc(r.style + ' ' + r.colour) + ' · ' + esc(cleanSize(r.size)) + '</span><b>' + (r.pull ? t('pull_short') : pctTxt(r.pct) + '%') + '</b></button>' : '';
    }).join('') + '</div></div>';
  }
  function showItem(r, opts) {
    cur = { k: 'item', code: r.barcode }; renderCur(); feedback(r.pull ? -2 : r.pct);
    pushHistory({ code: r.barcode, pct: r.pull ? -2 : r.pct, title: r.style + (r.colour ? ' · ' + r.colour : '') + (cleanSize(r.size) !== '—' ? ' · ' + r.size : '') });
    if (!opts || !opts.noScroll) { var top = $('#result').getBoundingClientRect().top; if (top > window.innerHeight * 0.6) window.scrollBy({ top: top - window.innerHeight * 0.45, behavior: 'smooth' }); }
  }
  function showMissing(code) { cur = { k: 'miss', code: code }; renderCur(); feedback(-1); pushHistory({ code: code, pct: -1, title: '' }); }
  function lookup(code, opts) {
    code = String(code || '').trim().toUpperCase(); if (!code) return;
    if (!S.byBarcode.size) { toast(t('loading_wait')); return; }
    var r = S.byBarcode.get(code); if (!r && /^\d+$/.test(code)) r = S.byBarcode.get(code.replace(/^0+/, '')) || null;
    if (r) showItem(r, opts); else showMissing(code);
  }

  /* ---------------- Feedback: vibration + beep ---------------- */
  var actx, beepOn = function () { return store.get('beep', true); };
  function beep(freq, ms) {
    if (!beepOn()) return;
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume();
      var o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = freq; g.gain.value = 0.12; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + ms / 1000); } catch (e) { }
  }
  function iosHaptic() {
    try { var l = document.createElement('label'); l.style.cssText = 'position:fixed;left:-99px;top:-99px;opacity:0;pointer-events:none'; var i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); l.appendChild(i); document.body.appendChild(l); l.click(); setTimeout(function () { l.remove(); }, 50); } catch (e) { }
  }
  function feedback(pct) {
    var pat = pct === -2 ? [300, 100, 300] : pct >= 50 ? [90, 60, 90] : pct > 0 ? [180] : [50];
    if (navigator.vibrate) { try { navigator.vibrate(pat); } catch (e) { } } else iosHaptic();
    beep(pct === -2 ? 240 : pct >= 50 ? 1200 : pct > 0 ? 900 : pct < 0 ? 400 : 650, pct === -2 ? 380 : pct >= 50 ? 160 : 110);
  }

  /* ---------------- History & manual search ---------------- */
  var hist = store.get('hist', []);
  function pushHistory(h) { hist = hist.filter(function (x) { return x.code !== h.code; }); hist.unshift(h); hist = hist.slice(0, 15); store.set('hist', hist); renderHistory(); }
  function renderHistory() {
    var el = $('#history'); if (!hist.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<h4>' + t('history') + '</h4>' + hist.map(function (h, i) {
      return '<button class="hrow" data-h="' + i + '"><i class="dot ' + (h.pct === -1 ? 'miss' : cls(h.pct)) + '"></i><span>' + esc(h.pct === -1 ? t('miss_short') + ' · ' + h.code : h.title) + '</span><b>' + (h.pct === -2 ? t('pull_short') : h.pct < 0 ? '' : pctTxt(h.pct) + '%') + '</b></button>';
    }).join('');
  }
  $('#history').addEventListener('click', function (e) {
    var b = e.target.closest('[data-h]'); if (!b) return; var h = hist[+b.dataset.h], r = S.byBarcode.get(h.code);
    cur = r ? { k: 'item', code: h.code } : { k: 'miss', code: h.code }; renderCur(); window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('#manual').addEventListener('submit', function (e) {
    e.preventDefault(); var q = norm($('#manualInput').value); if (!q) return;
    if (S.byBarcode.has(q)) { lookup(q); document.activeElement.blur(); return; }
    var out = []; for (var i = 0; i < S.rows.length && out.length < 25; i++) { var r = S.rows[i]; if (r.barcode.indexOf(q) >= 0 || r.key.indexOf(q) >= 0) out.push(r.barcode); }
    if (!out.length) { showMissing(q); return; }
    if (out.length === 1) { showItem(S.byBarcode.get(out[0])); return; }
    cur = { k: 'matches', list: out }; renderCur();
  });
  $('#result').addEventListener('click', function (e) { var b = e.target.closest('[data-bc]'); if (b) { var r = S.byBarcode.get(b.dataset.bc); if (r) showItem(r, { noScroll: true }); } });

  /* ---------------- Camera scanner (unchanged behaviour) ---------------- */
  var V = $('#video'), CAM = $('#cam'), FRAME = $('#frame');
  var sc = { stream: null, track: null, running: false, timer: 0, busy: false, n: 0, miss: 0, native: null, reader: null, cv: document.createElement('canvas'), last: '', lastT: 0, zoomSteps: [1], zi: 0, torch: false };
  sc.ctx = sc.cv.getContext('2d', { willReadFrequently: true });
  var camMsg = { key: 'cam_idle', btn: 'cam_start', showBtn: true };

  function initDecoders() {
    if (sc.reader) return;
    try {
      var Z = window.ZXing, F = Z.BarcodeFormat, hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.QR_CODE, F.DATA_MATRIX]);
      hints.set(Z.DecodeHintType.TRY_HARDER, true);
      sc.reader = new Z.MultiFormatReader(); sc.reader.setHints(hints);
    } catch (e) { console.warn('ZXing init', e); }
    if ('BarcodeDetector' in window) {
      var want = ['code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'qr_code', 'data_matrix'];
      (BarcodeDetector.getSupportedFormats ? BarcodeDetector.getSupportedFormats() : Promise.resolve(want)).then(function (sup) {
        var f = want.filter(function (x) { return sup.indexOf(x) >= 0; }); if (f.length) sc.native = new BarcodeDetector({ formats: f });
      }).catch(function () { });
    }
  }
  function setCamMsg(key, showBtn, btn) {
    camMsg = { key: key, btn: btn || 'cam_start', showBtn: showBtn !== false };
    $('#camText').textContent = t(key); $('#btnStart').textContent = t(camMsg.btn); $('#btnStart').style.display = camMsg.showBtn ? '' : 'none'; $('#camMsg').classList.remove('hide');
  }
  function startCam() {
    if (sc.running) return Promise.resolve();
    initDecoders();
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setCamMsg('cam_unsupported', false); return Promise.resolve(); }
    setCamMsg('cam_starting', false);
    var tries = [{ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } }, { audio: false, video: { facingMode: 'environment' } }, { audio: false, video: true }];
    var p = Promise.reject();
    tries.forEach(function (c) { p = p.catch(function (e) { if (e && e.name === 'NotAllowedError') throw e; return navigator.mediaDevices.getUserMedia(c); }); });
    return p.then(function (stream) { sc.stream = stream; sc.track = stream.getVideoTracks()[0]; V.srcObject = stream; return V.play().catch(function () { }); }).then(function () {
      var caps = {}; try { caps = sc.track.getCapabilities ? sc.track.getCapabilities() : {}; } catch (e) { }
      if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) sc.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () { });
      $('#btnTorch').hidden = !caps.torch; sc.zoomSteps = [1];
      if (caps.zoom) { var mx = caps.zoom.max;[2, 3].forEach(function (z) { if (z <= mx) sc.zoomSteps.push(z); }); }
      sc.zi = 0; $('#btnZoom').hidden = sc.zoomSteps.length < 2; $('#btnZoom').textContent = '1×';
      $('#camMsg').classList.add('hide'); sc.running = true; store.set('camOK', 1); FRAME.classList.add('scanning'); schedule();
    }).catch(function (e) {
      sc.running = false; stopTracks();
      var k = 'cam_fail'; if (e && e.name === 'NotAllowedError') k = 'cam_perm'; else if (e && e.name === 'NotFoundError') k = 'cam_none'; else if (e && e.name === 'NotReadableError') k = 'cam_busy';
      setCamMsg(k, true, 'cam_retry');
    });
  }
  function stopTracks() { if (sc.stream) sc.stream.getTracks().forEach(function (x) { x.stop(); }); sc.stream = null; sc.track = null; V.srcObject = null; sc.torch = false; $('#btnTorch').classList.remove('on'); }
  function stopCam() { sc.running = false; clearTimeout(sc.timer); stopTracks(); }
  function schedule() { clearTimeout(sc.timer); if (sc.running) sc.timer = setTimeout(tick, 110); }
  function grab(full) {
    var vw = V.videoWidth, vh = V.videoHeight; if (!vw || !vh) return null;
    var sx = 0, sy = 0, sw = vw, sh = vh;
    if (!full) {
      var cr = CAM.getBoundingClientRect(), fr = FRAME.getBoundingClientRect(), s = Math.max(cr.width / vw, cr.height / vh), ox = (vw * s - cr.width) / 2, oy = (vh * s - cr.height) / 2;
      sx = (fr.left - cr.left + ox) / s; sy = (fr.top - cr.top + oy) / s; sw = fr.width / s; sh = fr.height / s;
      var px = sw * 0.06, py = sh * 0.12; sx -= px; sy -= py; sw += px * 2; sh += py * 2;
      sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
    }
    var scale = Math.min(1, 1280 / sw); sc.cv.width = Math.round(sw * scale); sc.cv.height = Math.round(sh * scale);
    sc.ctx.drawImage(V, sx, sy, sw, sh, 0, 0, sc.cv.width, sc.cv.height); return sc.cv;
  }
  function decode(cv) {
    var tryZ = function () {
      if (!sc.reader) return null;
      try { var Z = window.ZXing, res = sc.reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(cv)))); return res ? res.getText() : null; } catch (e) { return null; }
    };
    if (sc.native) return sc.native.detect(cv).then(function (r) { if (r && r.length) return r[0].rawValue; return (sc.miss % 2 === 0) ? tryZ() : null; }).catch(tryZ);
    return Promise.resolve(tryZ());
  }
  function tick() {
    if (!sc.running || sc.busy || V.readyState < 2) { schedule(); return; }
    sc.busy = true; sc.n++; var cv = grab(sc.n % 3 === 0);
    if (!cv) { sc.busy = false; schedule(); return; }
    decode(cv).then(function (txt) { sc.busy = false; if (txt) { sc.miss = 0; onCode(String(txt).trim()); } else sc.miss++; schedule(); });
  }
  function onCode(code) {
    var now = Date.now(); if (code === sc.last && now - sc.lastT < 1800) { sc.lastT = now; return; }
    sc.last = code; sc.lastT = now; FRAME.classList.remove('scanning'); FRAME.classList.add('ok');
    setTimeout(function () { FRAME.classList.remove('ok'); if (sc.running) FRAME.classList.add('scanning'); }, 850);
    lookup(code, { noScroll: true });
  }
  $('#btnStart').addEventListener('click', startCam);
  $('#btnTorch').addEventListener('click', function () {
    if (!sc.track) return; sc.torch = !sc.torch;
    sc.track.applyConstraints({ advanced: [{ torch: sc.torch }] }).then(function () { $('#btnTorch').classList.toggle('on', sc.torch); }).catch(function () { sc.torch = false; toast(t('torch_fail')); });
  });
  $('#btnZoom').addEventListener('click', function () {
    if (!sc.track) return; sc.zi = (sc.zi + 1) % sc.zoomSteps.length; var z = sc.zoomSteps[sc.zi];
    sc.track.applyConstraints({ advanced: [{ zoom: z }] }).then(function () { $('#btnZoom').textContent = z + '×'; }).catch(function () { });
  });
  CAM.addEventListener('click', function (e) { if (e.target.closest('button') || !sc.track) return; try { sc.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () { }); } catch (x) { } });

  /* ---------------- Tabs & language ---------------- */
  var curView = 'scan';
  function showView(v) {
    curView = v;
    $$('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    $$('.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === v); });
    if (v === 'scan') { if (store.get('camOK', 0) && !sc.running) startCam(); } else stopCam();
    window.scrollTo(0, 0);
    if (v === 'settings') openSettings();
  }
  $$('.tabs button').forEach(function (b) { b.addEventListener('click', function () { showView(b.dataset.view); }); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (sc.running) { sc._resume = true; stopCam(); } }
    else { if (sc._resume && curView === 'scan') { sc._resume = false; startCam(); } if (S.stock && !S.preview) refreshOffer(); }
  });

  function applyLang() {
    $$('[data-i]').forEach(function (e) { e.textContent = t(e.dataset.i); });
    $$('[data-ip]').forEach(function (e) { e.placeholder = t(e.dataset.ip); });
    $('#langBtn').textContent = t('lang_btn'); document.title = t('app_title');
    if (!sc.running) setCamMsg(camMsg.key, camMsg.showBtn, camMsg.btn);
    renderBadge(); renderHistory(); renderCur(); if (S.stock) { renderOfferDetails(); } renderInstall();
    if (A.token) { renderSettings(); setSettingsStatic(); } else if (curView === 'settings') openSettings(true);
  }
  $('#langBtn').addEventListener('click', function () { I18N.set(I18N.get() === 'bn' ? 'en' : 'bn'); applyLang(); });

  /* ---------------- Offer details tab ---------------- */
  function countRows(fn) { var b = 0, p = 0; S.rows.forEach(function (r) { if (fn(r)) { b++; p += r.qty; } }); return { b: b, p: p }; }
  function groupsInfo() {
    if (S.groups) return S.groups; var m = new Map();
    S.rows.forEach(function (r) { var g = m.get(r.gid); if (!g) { g = { id: r.gid, pull: r.pull, pct: r.pct, qty: 0, styles: new Set() }; m.set(r.gid, g); } g.qty += r.qty; g.styles.add(r.key); });
    S.groups = Array.from(m.values()).sort(function (a, b) { return (b.pull ? 1e6 : b.pct) - (a.pull ? 1e6 : a.pct); }); return S.groups;
  }
  function renderOfferDetails() {
    var el = $('#offerDetails'); if (!S.stock) { el.innerHTML = ''; return; }
    var d = S.disc, on = S.offer.enabled !== false, h = '';
    h += '<div class="odc"><span class="pill ' + (on ? 'ok' : 'off') + '">' + t(on ? 'od_on' : 'od_off') + '</span>' + (on ? '' : '<p class="muted">' + t('od_off_note') + '</p>') +
      '<p class="muted small" style="margin:8px 0 0">' + t('od_upd', { d: esc(d.updated || '—') }) + '<br>' + t('od_stock', { d: esc(S.stock.updated || '—') }) + '</p></div>';
    var rows = [];
    d.rules.forEach(function (r) { if (r.on && r.pct > 0 && hasCond(r)) { var c = countRows(function (x) { return ruleMatch(r, x); }); rows.push([tag(r.mcs.length ? 'n_b' : 'n_a', segIdx(r)), ruleText(r), r.pct, c]); } });
    d.styles.forEach(function (s) { if (s.on && s.pct > 0) { var c = countRows(function (x) { return styleMatch(s, x); }); rows.push([tag('n_s', d.styles.indexOf(s)), styleText(s), s.pct, c]); } });
    d.lists.forEach(function (l) { var ks = new Set(l.keys), bs = new Set(l.barcodes), c = countRows(function (x) { return ks.has(x.key) || bs.has(x.barcode); }); rows.push([tag('n_l', d.lists.indexOf(l)), (l.name || t('src_list')), l.pct, c]); });
    h += '<div class="odc"><h3>' + t('od_rules') + '</h3>';
    if (!on || (!rows.length && !(d.defaultPct > 0))) h += '<p class="muted">' + t('od_none') + '</p>';
    else {
      rows.forEach(function (x) { h += '<div class="odr"><span><b class="num">' + esc(x[0]) + '</b> ' + esc(x[1]) + '<small>' + t('od_matched', { b: fmt(x[3].b), p: fmt(x[3].p) }) + '</small></span><span class="pc">' + pctTxt(x[2]) + '%</span></div>'; });
      if (d.defaultPct > 0) h += '<div class="odr"><span>' + t('od_default') + '</span><span class="pc">' + pctTxt(d.defaultPct) + '%</span></div>';
    }
    h += '<p class="muted small" style="margin:10px 0 0">' + t('od_rule') + '</p></div>';
    h += '<div class="odc"><h3>' + t('od_pull') + '</h3>';
    var pc = S.rows.filter(function (r) { return r.pull; });
    if (on && d.pulls.length && pc.length) {
      h += d.pulls.map(function (p, i) { var ks = new Set(p.keys), bs = new Set(p.barcodes), c = countRows(function (x) { return ks.has(x.key) || bs.has(x.barcode); });
        return '<div class="odr"><span><b class="num">' + esc(tag('n_p', i)) + '</b> ' + esc(p.name) + '<small>' + t('od_matched', { b: fmt(c.b), p: fmt(c.p) }) + '</small></span><span class="pc" style="color:var(--pull)">' + t('grp_pull') + '</span></div>'; }).join('');
      h += '<p style="margin:8px 0 0"><span class="pill pull">' + t('od_pull_n', { b: fmt(pc.length), s: fmt(new Set(pc.map(function (r) { return r.key; })).size) }) + '</span></p>';
    } else h += '<p class="muted">' + t('od_pull_none') + '</p>';
    h += '</div>';
    h += '<div class="odc"><h3>' + t('od_summary') + '</h3>' + groupsInfo().map(function (g) {
      return '<div class="odr"><span>' + t('od_pcs', { n: fmt(g.qty), s: fmt(g.styles.size) }) + '</span><span class="pc" style="color:var(--' + (g.pull ? 'pull' : g.pct >= 50 ? 'd50' : g.pct > 0 ? 'd30' : 'd0') + ')">' + (g.pull ? t('grp_pull') : g.pct > 0 ? pctTxt(g.pct) + '%' : t('grp_none')) + '</span></div>';
    }).join('') + '</div>';
    h += '<div class="odc"><h3>' + t('od_vat') + '</h3><p style="margin:0">' + t('od_vat_t', { g: d.vat.garments, a: d.vat.accessories }) + '</p></div>';
    el.innerHTML = h;
  }

  /* ================= SETTINGS (admin only) ================= */
  var A = { token: '' };                       // GitHub token lives in memory only, after the admin password is accepted
  var D = { disc: null, stock: null, stockDirty: false, dirty: false };
  var enc8 = function (s) { return new TextEncoder().encode(s); };
  var toB = function (u8) { var s = '', i; for (i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  var fromB = function (b) { var s = atob(b), u = new Uint8Array(s.length), i; for (i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  var IT = 600000;
  function deriveKey(pw, salt, it) {
    return crypto.subtle.importKey('raw', enc8(pw), 'PBKDF2', false, ['deriveKey']).then(function (km) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: it, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function makeBlob(token, pw) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pw, salt, IT).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, enc8(token)); })
      .then(function (ct) { return { v: 1, it: IT, s: toB(salt), i: toB(iv), c: toB(new Uint8Array(ct)) }; });
  }
  function openBlob(b, pw) {
    return deriveKey(pw, fromB(b.s), b.it || IT).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB(b.i) }, k, fromB(b.c)); })
      .then(function (pt) { return new TextDecoder().decode(pt); });
  }
  function rememberLogin(token) {
    return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']).then(function (key) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, enc8(token)).then(function (ct) { return idbSet('remember', { key: key, iv: iv, ct: ct, exp: Date.now() + 30 * 864e5 }); });
    });
  }
  function repoGuess() { var m = location.hostname.match(/^([^.]+)\.github\.io$/i), seg = location.pathname.split('/')[1]; return m && seg ? m[1] + '/' + seg : ''; }
  var repoName = function () { return store.get('ghRepo', '') || repoGuess(); };

  /* ---- GitHub API ---- */
  function ghErr(r) {
    var m = t('e_gh', { s: r.status });
    if (r.status === 401) m = t('e_401'); else if (r.status === 403 || r.status === 404) m = t('e_403'); else if (r.status === 409 || r.status === 422) m = t('e_conf');
    return new Error(m);
  }
  function ghCtx(token) {
    var rp = repoName(); if (!/^[^\/\s]+\/[^\/\s]+$/.test(rp)) throw new Error(t('e_repo'));
    return { base: 'https://api.github.com/repos/' + rp + '/contents/', dir: DATA_DIR.replace(/\/$/, ''), H: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
  }
  function utf8b64(s) { return toB(enc8(s)); }
  // list the folder to get the current sha (the single-file GET refuses files > 1 MB)
  function ghPublishFile(name, text, message, token) {
    var c; try { c = ghCtx(token || A.token); } catch (e) { return Promise.reject(e); }
    return fetch(c.base + c.dir, { headers: c.H, cache: 'no-store' }).then(function (r) { if (r.status === 404) return null; if (!r.ok) throw ghErr(r); return r.json(); }).then(function (list) {
      var sha = null; (Array.isArray(list) ? list : []).forEach(function (x) { if (x.name === name) sha = x.sha; });
      var body = { message: message, content: utf8b64(text) }; if (sha) body.sha = sha;
      return fetch(c.base + DATA_DIR + name, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, c.H), body: JSON.stringify(body) });
    }).then(function (r) { if (!r.ok) throw ghErr(r); return r.json(); });
  }
  function ghSetOffer(enabled) {
    var data = { enabled: enabled, updated: new Date().toISOString(), note: enabled ? 'ON' : 'OFF' };
    return ghPublishFile('offer.json', JSON.stringify(data, null, 2) + '\n', 'Offer ' + (enabled ? 'ON' : 'OFF') + ' (from app)').then(function () { return data; });
  }

  /* ---- lock screen ---- */
  function setupFormHTML() {
    return '<form id="suForm"><p class="muted small">' + t('su_sub') + '</p><label class="fld"><span>' + t('su_repo') + '</span><input id="suRepo" type="text" autocapitalize="off" autocomplete="off" value="' + esc(repoName()) + '"></label>' +
      '<label class="fld"><span>' + t('su_tok') + '</span><input id="suTok" type="password" autocomplete="off"></label>' +
      '<label class="fld"><span>' + t('su_pw') + '</span><input id="suPw" type="password" autocomplete="new-password"></label>' +
      '<label class="fld"><span>' + t('su_pw2') + '</span><input id="suPw2" type="password" autocomplete="new-password"></label>' +
      '<p class="muted small">' + t('su_help') + '</p><div class="err" id="suErr"></div><button class="primary" type="submit">' + t('su_btn') + '</button></form>';
  }
  function renderLock(blob) {
    var h = '<div class="lock">';
    if (blob) {
      h += '<h2>🔒 ' + t('lock_title') + '</h2><p class="muted">' + t('lock_sub') + '</p><form id="lkForm"><label class="fld"><span>' + t('lock_pw') + '</span><input id="lkPw" type="password" autocomplete="current-password"></label>' +
        '<label class="chk"><input type="checkbox" id="lkRem"> ' + t('lock_remember') + '</label><div class="err" id="lkErr"></div><button class="primary" type="submit">' + t('lock_open') + '</button></form>' +
        '<details class="adm"><summary>' + t('lock_setup_link') + '</summary>' + setupFormHTML() + '</details>';
    } else h += '<h2>🔧 ' + t('su_title') + '</h2>' + setupFormHTML();
    $('#lockBox').innerHTML = h + '</div>'; $('#setBox').hidden = true;
    var lk = $('#lkForm'), su = $('#suForm');
    if (lk) lk.addEventListener('submit', function (e) {
      e.preventDefault(); var pw = $('#lkPw').value, err = $('#lkErr'); err.textContent = t('lock_checking');
      if (!(window.crypto && crypto.subtle)) { err.textContent = t('su_nocrypto'); return; }
      openBlob(blob, pw).then(function (tok) {
        A.token = tok; var rem = $('#lkRem').checked; return (rem ? rememberLogin(tok) : idbDel('remember')).catch(function () { });
      }).then(function () { showSettings(); }).catch(function () { err.textContent = t('lock_wrong'); });
    });
    if (su) su.addEventListener('submit', function (e) {
      e.preventDefault(); var err = $('#suErr'), repo = $('#suRepo').value.trim(), tok = $('#suTok').value.trim(), pw = $('#suPw').value, pw2 = $('#suPw2').value;
      if (!repo || !tok) { err.textContent = t('su_need'); return; } if (pw.length < 10) { err.textContent = t('su_short'); return; } if (pw !== pw2) { err.textContent = t('su_mismatch'); return; }
      if (!(window.crypto && crypto.subtle)) { err.textContent = t('su_nocrypto'); return; }
      store.set('ghRepo', repo); err.textContent = t('lock_checking');
      makeBlob(tok, pw).then(function (b) { return ghPublishFile('admin.json', JSON.stringify(b), 'Admin setup (from app)', tok).then(function () { S.admin = b; }); })
        .then(function () { A.token = tok; toast(t('su_done')); showSettings(); }).catch(function (x) { err.textContent = x.message || t('e_failed'); });
    });
  }
  function openSettings(rerender) {
    if (A.token) { showSettings(); return; }
    if (rerender && S.adminLoaded) { renderLock(S.admin); return; }
    $('#lockBox').innerHTML = '<div class="lock"><p class="muted">' + t('lock_checking_setup') + '</p></div>'; $('#setBox').hidden = true;
    idbGet('remember').then(function (rem) {
      if (!(rem && rem.exp > Date.now() && window.crypto && crypto.subtle)) return null;
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: rem.iv }, rem.key, rem.ct).then(function (pt) { A.token = new TextDecoder().decode(pt); }).catch(function () { idbDel('remember'); });
    }).then(function () {
      if (A.token) { showSettings(); return; }
      return fetch(DATA_DIR + 'admin.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (b) { S.admin = b && b.s ? b : null; S.adminLoaded = true; renderLock(S.admin); });
    });
  }
  function showSettings() { $('#lockBox').innerHTML = ''; $('#setBox').hidden = false; if (!D.disc) resetDraft(); renderSettings(); }
  $('#btnLock').addEventListener('click', function () { A.token = ''; idbDel('remember'); openSettings(true); });

  /* ---- settings content ---- */
  function resetDraft() {
    if (!S.disc) return; D.disc = clone(S.disc); D.stock = null; D.stockDirty = false; D.dirty = false;
    ['#stockPrev', '#pullPrev', '#discPrev'].forEach(function (s) { $(s).textContent = ''; $(s).className = 'prev'; });
    $('#stockPub').hidden = true; $('#useStockPhone').hidden = true; $('#dlStock').hidden = true;
  }
  var markDirty = function () { D.dirty = true; renderGen(); };
  function opts(list, allKey, cur) {
    return (allKey ? '<option value="">' + t(allKey) + '</option>' : '') + list.map(function (x) { return '<option value="' + esc(x) + '"' + (String(x) === String(cur) ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
  }
  var uniq = function (f) { var s = new Set(); S.rows.forEach(function (r) { var v = f(r); if (v) s.add(v); }); return Array.from(s); };
  /* multi-select dropdown */
  var MSs = [];
  function makeMS(id, allKey, onChange) {
    var el = $(id), o = { sel: new Set(), list: [], q: '', open: false, disabled: false };
    function sum() { var a = Array.from(o.sel); return !a.length ? t(allKey) : a.length <= 2 ? a.join(', ') : t('ms_n', { n: a.length }); }
    function drawOpts() {
      var q = o.q.toUpperCase(), box = el.querySelector('.mso'); if (!box) return;
      box.innerHTML = o.list.filter(function (x) { return !q || String(x).toUpperCase().indexOf(q) >= 0; }).map(function (x) { return '<label class="msi"><input type="checkbox" value="' + esc(x) + '"' + (o.sel.has(String(x)) ? ' checked' : '') + '><span>' + esc(x) + '</span></label>'; }).join('') || '<p class="muted small" style="padding:8px">—</p>';
    }
    function draw() {
      el.innerHTML = '<button type="button" class="msb"' + (o.disabled ? ' disabled' : '') + '><span>' + esc(sum()) + '</span> ▾</button><div class="msp"' + (o.open ? '' : ' hidden') + '><input class="msq" type="text" autocomplete="off" placeholder="' + esc(t('ms_search')) + '" value="' + esc(o.q) + '"><div class="msa"><button type="button" data-a="clr">' + t('ms_clear') + '</button><button type="button" data-a="close">' + t('ms_done') + '</button></div><div class="mso"></div></div>';
      drawOpts();
    }
    function upd() { var b = el.querySelector('.msb span'); if (b) b.textContent = sum(); }
    el.addEventListener('click', function (e) {
      if (e.target.closest('.msb')) { o.open = !o.open; MSs.forEach(function (m) { if (m !== o) m.close(); }); el.querySelector('.msp').hidden = !o.open; return; }
      var b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'clr') { o.sel.clear(); drawOpts(); upd(); if (onChange) onChange(); } else o.close();
    });
    el.addEventListener('change', function (e) { var c = e.target; if (c.type !== 'checkbox') return; if (c.checked) o.sel.add(c.value); else o.sel.delete(c.value); upd(); if (onChange) onChange(); });
    el.addEventListener('input', function (e) { if (e.target.classList.contains('msq')) { o.q = e.target.value; drawOpts(); } });
    o.close = function () { o.open = false; var p = el.querySelector('.msp'); if (p) p.hidden = true; };
    o.setOptions = function (list) { o.list = list.map(String); var keep = new Set(); o.sel.forEach(function (x) { if (o.list.indexOf(x) >= 0) keep.add(x); }); o.sel = keep; draw(); };
    o.get = function () { return Array.from(o.sel); };
    o.clear = function () { o.sel.clear(); draw(); };
    o.refresh = draw; o.setDisabled = function (d) { o.disabled = d; draw(); };
    MSs.push(o); draw(); return o;
  }
  document.addEventListener('click', function (e) { MSs.forEach(function (m) { if (m.open && !e.target.closest('.ms')) m.close(); }); });
  var MS = {
    year: makeMS('#r1Year', 'f_all_years'), season: makeMS('#r1Season', 'f_all_seasons'), label: makeMS('#r1Label', 'f_all_labels'),
    mc: makeMS('#r2Mc', 'f_pick_mc', function () { fillCats(); }), cat: makeMS('#r2Cat', 'f_all_cats')
  };
  function fillSelects() {
    var op = $('#r1Op').value || 'eq';
    $('#r1Op').innerHTML = '<option value="eq">' + t('f_year_eq') + '</option><option value="le">' + t('f_year_le') + '</option>'; $('#r1Op').value = op;
    MS.year.setOptions(uniq(function (r) { return r.y; }).sort(function (a, b) { return b - a; }));
    MS.season.setOptions(uniq(function (r) { return r.nSeason; }).sort());
    MS.label.setOptions(uniq(function (r) { return r.nLabel; }).sort());
    MS.mc.setOptions(uniq(function (r) { return r.nMc; }).sort()); fillCats();
  }
  function fillCats() {
    var mcs = new Set(MS.mc.get()), s = new Set(); S.rows.forEach(function (r) { if (mcs.has(r.nMc) && r.nCat) s.add(r.nCat); });
    MS.cat.setOptions(Array.from(s).sort()); MS.cat.setDisabled(!mcs.size);
  }

  function rowHTML(kind, id, on, title, sub, pct, num) {
    return '<div class="rrow' + (on ? '' : ' off') + '"><input type="checkbox" data-t="' + kind + '" data-id="' + id + '"' + (on ? ' checked' : '') + '><span class="num">' + esc(num || '') + '</span><div class="rt"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></div><span class="pc">' + pctTxt(pct) + '%</span><button class="x" data-del="' + kind + '" data-id="' + id + '" aria-label="delete">✕</button></div>';
  }
  function renderRules() {
    [['#rulesA', 0, 'n_a'], ['#rulesB', 1, 'n_b']].forEach(function (g) {
      var n = 0, h = D.disc.rules.map(function (r) {
        if ((r.mcs.length ? 1 : 0) !== g[1]) return '';
        var c = countRows(function (x) { return ruleMatch(r, x); }); return rowHTML('rule', r.id, r.on, ruleText(r) || '—', t('od_matched', { b: fmt(c.b), p: fmt(c.p) }), r.pct, tag(g[2], n++));
      }).join('');
      $(g[0]).innerHTML = h || '<p class="muted small">' + t('rules_empty') + '</p>';
    });
  }
  function renderStyles() {
    $('#stylesBox').innerHTML = D.disc.styles.map(function (s, i) { var c = countRows(function (x) { return styleMatch(s, x); }); return rowHTML('style', s.id, s.on, styleText(s), t('od_matched', { b: fmt(c.b), p: fmt(c.p) }), s.pct, tag('n_s', i)); }).join('');
  }
  function renderListsBox() {
    $('#listsBox').innerHTML = D.disc.lists.map(function (l, i) { return '<div class="lrow"><span><b class="num">' + esc(tag('n_l', i)) + '</b> <b>' + pctTxt(l.pct) + '%</b> · ' + esc(l.name) + '<br><small class="muted">' + fmt(l.keys.length + l.barcodes.length) + ' · ' + esc(l.added) + '</small></span><button data-rmlist="' + i + '">✕</button></div>'; }).join('');
  }
  function renderPullBox() {
    $('#pullBox').innerHTML = D.disc.pulls.map(function (p, i) { return '<div class="lrow"><span><b class="num">' + esc(tag('n_p', i)) + '</b> <b style="color:var(--pull)">' + t('pull_short') + '</b> · ' + t('s_pull_cur', { name: esc(p.name), k: fmt(p.keys.length) }) + '</span><button data-rmpull="' + p.id + '">✕</button></div>'; }).join('');
  }
  function renderChips() {
    var cnt = new Map(); S.rows.forEach(function (r) { cnt.set(r.nLabel, (cnt.get(r.nLabel) || 0) + 1); });
    var on = new Set(D.disc.vat.accessoryLabels.map(norm));
    $('#accChips').innerHTML = Array.from(cnt.keys()).sort().map(function (k) { return '<button type="button" class="chip tog' + (on.has(k) ? ' me' : '') + '" data-lab="' + esc(k) + '">' + esc(k) + ' (' + fmt(cnt.get(k)) + ')</button>'; }).join('');
  }
  function renderGen() {
    var ch = D.dirty || D.stockDirty; $('#genInfo').textContent = t(ch ? 's_changes' : 's_nochanges'); $('#genInfo').style.color = ch ? 'var(--d30)' : '';
  }
  function renderOfferCard() {
    var on = S.offer.enabled !== false;
    $('#offerState').innerHTML = '<span class="pill ' + (on ? 'ok' : 'off') + '">' + t(on ? 'od_on' : 'od_off') + '</span>';
    var b = $('#offerToggle'); b.textContent = t(on ? 's_offer_off_btn' : 's_offer_on_btn'); b.className = on ? 'danger' : 'primary'; $('#offerHint').textContent = t(on ? 's_offer_hint_on' : 's_offer_hint_off');
  }
  function renderStatus() {
    var st = S.stock, d = S.disc; if (!st) return;
    $('#statusCard').innerHTML = '<h3>' + t('s_status') + '</h3><div class="muted small">' + t('od_stock', { d: esc(st.updated) }) + ' · ' + fmt(st.count) + ' · ' + fmt(st.pieces) + ' pcs<br>' + t('od_upd', { d: esc(d.updated || '') }) + '</div>' +
      '<label class="chk"><input type="checkbox" id="beepChk" ' + (beepOn() ? 'checked' : '') + '> ' + t('beep') + '</label>';
    $('#beepChk').addEventListener('change', function (e) { store.set('beep', e.target.checked); });
  }
  function renderSettings() {
    if (!A.token || !S.stock || !D.disc || $('#setBox').hidden) return;
    $('#btnLock').textContent = t('lock_lock'); $('#resetLocal').textContent = t('s_reset_phone');
    fillSelects(); renderRules(); renderStyles(); renderListsBox(); renderPullBox(); renderChips(); renderOfferCard(); renderStatus(); renderGen();
    $('#defPct').value = D.disc.defaultPct; $('#vatGar').value = D.disc.vat.garments; $('#vatAcc').value = D.disc.vat.accessories; updStyleHint();
  }

  /* rule forms */
  var okPct = function (p) { return p > 0 && p < 100; };
  $('#r1Add').addEventListener('click', function () {
    var op = $('#r1Op').value || 'eq', yrs = MS.year.get().map(Number), pc = parseFloat($('#r1Pct').value);
    var rule = SailorParse.normRule({ pct: pc, yearOp: yrs.length ? op : '', year: op === 'le' ? Math.max.apply(null, yrs.concat([0])) : 0, years: op === 'eq' ? yrs : [], seasons: MS.season.get(), labels: MS.label.get() });
    if (!hasCond(rule)) { toast(t('toast_need_cond')); return; } if (!okPct(pc)) { toast(t('toast_need_pct')); return; }
    D.disc.rules.push(rule); $('#r1Pct').value = ''; MS.year.clear(); MS.season.clear(); MS.label.clear(); renderRules(); markDirty(); toast(t('toast_added'));
  });
  $('#r2Add').addEventListener('click', function () {
    var mcs = MS.mc.get(), pc = parseFloat($('#r2Pct').value);
    if (!mcs.length) { toast(t('f_pick_mc')); return; } if (!okPct(pc)) { toast(t('toast_need_pct')); return; }
    D.disc.rules.push(SailorParse.normRule({ pct: pc, mcs: mcs, cats: MS.cat.get() })); $('#r2Pct').value = ''; MS.mc.clear(); fillCats(); renderRules(); markDirty(); toast(t('toast_added'));
  });
  function updStyleHint() {
    var s = norm($('#stStyle').value), cur = $('#stColour').value, h = $('#stHint');
    if (s.length < 3) { $('#stColour').innerHTML = '<option value="">' + t('f_all_colours') + '</option>'; h.textContent = ''; return; }
    var rows = S.rows.filter(function (r) { return r.nStyle === s; }), cs = new Set(); rows.forEach(function (r) { cs.add(r.nColour); });
    $('#stColour').innerHTML = opts(Array.from(cs).sort(), 'f_all_colours', cur); h.textContent = rows.length ? t('f_style_found', { n: rows.length }) : t('f_style_none');
  }
  $('#stStyle').addEventListener('input', updStyleHint);
  $('#stAdd').addEventListener('click', function () {
    var s = norm($('#stStyle').value), pc = parseFloat($('#stPct').value);
    if (!s) { toast(t('toast_need_style')); return; } if (!okPct(pc)) { toast(t('toast_need_pct')); return; }
    D.disc.styles.push({ id: uid(), on: true, style: s, colour: $('#stColour').value, pct: pc }); $('#stStyle').value = ''; $('#stPct').value = ''; updStyleHint(); renderStyles(); markDirty(); toast(t('toast_added'));
  });
  function rowAction(e) {
    var cb = e.target.closest('input[data-t]'), del = e.target.closest('[data-del]');
    var arr = function (k) { return k === 'rule' ? D.disc.rules : D.disc.styles; };
    if (cb) { var it = arr(cb.dataset.t).filter(function (x) { return x.id === cb.dataset.id; })[0]; if (it) { it.on = cb.checked; (cb.dataset.t === 'rule' ? renderRules : renderStyles)(); markDirty(); } }
    if (del) { var k = del.dataset.del, a = arr(k), i = a.findIndex(function (x) { return x.id === del.dataset.id; }); if (i >= 0) { a.splice(i, 1); (k === 'rule' ? renderRules : renderStyles)(); markDirty(); } }
  }
  $('#rulesA').addEventListener('click', rowAction); $('#rulesB').addEventListener('click', rowAction); $('#stylesBox').addEventListener('click', rowAction);
  $('#listsBox').addEventListener('click', function (e) { var b = e.target.closest('[data-rmlist]'); if (b) { D.disc.lists.splice(+b.dataset.rmlist, 1); renderListsBox(); markDirty(); } });
  $('#pullBox').addEventListener('click', function (e) { var b = e.target.closest('[data-rmpull]'); if (b) { D.disc.pulls = D.disc.pulls.filter(function (p) { return p.id !== b.dataset.rmpull; }); renderPullBox(); markDirty(); } });
  $('#accChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-lab]'); if (!b) return; var a = D.disc.vat.accessoryLabels, k = b.dataset.lab, i = a.indexOf(k); if (i >= 0) a.splice(i, 1); else a.push(k); renderChips(); markDirty();
  });
  $('#defPct').addEventListener('input', function () { D.disc.defaultPct = parseFloat($('#defPct').value) || 0; markDirty(); });
  $('#vatGar').addEventListener('input', function () { var v = parseFloat($('#vatGar').value); D.disc.vat.garments = isNaN(v) ? 10 : v; markDirty(); });
  $('#vatAcc').addEventListener('input', function () { var v = parseFloat($('#vatAcc').value); D.disc.vat.accessories = isNaN(v) ? 7.5 : v; markDirty(); });
  $$('[data-pick]').forEach(function (b) { b.addEventListener('click', function () { $('#' + b.dataset.pick).click(); }); });

  /* file uploads */
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve();
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = 'libs/xlsx.min.js'; s.onload = res; s.onerror = function () { rej(new Error('Excel library not loaded (internet needed)')); }; document.head.appendChild(s); });
  }
  var readFile = function (f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(new Uint8Array(r.result)); }; r.onerror = rej; r.readAsArrayBuffer(f); }); };
  var prev = function (el, msg, ok) { el.className = 'prev ' + (ok ? 'ok' : 'err'); el.textContent = msg; };
  var baseName = function (f) { return f.name.replace(/\.xlsx?$/i, ''); };
  var tick1 = function () { return new Promise(function (r) { setTimeout(r, 60); }); };

  $('#fileStock').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#stockPrev'); prev(el, t('s_reading'), true); ['#stockPub', '#useStockPhone', '#dlStock'].forEach(function (s) { $(s).hidden = true; });
    tick1().then(loadXLSX).then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parseStock(window.XLSX, buf, f.name); }).then(function (st) {
      D.stock = st; D.stockDirty = true; renderGen();
      prev(el, t('s_stock_ok', { c: fmt(st.count), p: fmt(st.pieces), d: st.updated, z: st.zeroSkipped ? t('s_zero', { n: fmt(st.zeroSkipped) }) : '' }), true);
      ['#stockPub', '#useStockPhone', '#dlStock'].forEach(function (s) { $(s).hidden = false; });
    }).catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });
  $('#filePull').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#pullPrev'); prev(el, t('s_reading'), true);
    tick1().then(loadXLSX).then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parsePullList(window.XLSX, buf, baseName(f)); }).then(function (l) {
      l = SailorParse.normPull(l, D.disc.pulls.length); D.disc.pulls = D.disc.pulls.filter(function (p) { return p.name !== l.name; }); D.disc.pulls.push(l); var ks = new Set(l.keys), n = 0; S.rows.forEach(function (r) { if (ks.has(r.key)) n++; });
      renderPullBox(); markDirty(); prev(el, t('s_pull_ok', { k: fmt(l.keys.length), b: fmt(n) }), true);
    }).catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });
  $('#fileDisc').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#discPrev'), pct = parseFloat($('#listPct').value);
    if (!okPct(pct)) { prev(el, t('toast_need_pct'), false); e.target.value = ''; return; } prev(el, t('s_reading'), true);
    tick1().then(loadXLSX).then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parseDiscountList(window.XLSX, buf, pct, pctTxt(pct) + '% – ' + baseName(f)); }).then(function (l) {
      D.disc.lists = D.disc.lists.filter(function (x) { return x.pct !== l.pct; }); D.disc.lists.push(l); renderListsBox(); markDirty(); prev(el, t('s_list_ok', { n: fmt(l.keys.length + l.barcodes.length) }), true);
    }).catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });

  /* offer ON/OFF */
  $('#offerToggle').addEventListener('click', function () {
    var enable = S.offer.enabled === false; if (!confirm(t(enable ? 's_offer_confirm_on' : 's_offer_confirm_off'))) return;
    var btn = $('#offerToggle'); btn.disabled = true; btn.textContent = t('s_updating');
    ghSetOffer(enable).then(function (data) { S.offer = normOffer(data); build(); afterLoad(true); toast(t('s_offer_done')); })
      .catch(function (e) { toast(e.message || t('e_failed')); }).then(function () { btn.disabled = false; renderOfferCard(); });
  });
  function refreshOffer() { fetchOffer().then(function (o) { if (!S.stock || o.enabled === S.offer.enabled) return; S.offer = o; build(); afterLoad(true); toast(t(o.enabled ? 'offer_toast_on' : 'offer_toast_off')); }); }
  setInterval(function () { if (!document.hidden && !S.preview) refreshOffer(); }, 120000);

  /* preview / apply on phone / publish */
  $('#previewBtn').addEventListener('click', function () {
    S.disc = clone(D.disc); if (D.stock) S.stock = D.stock; S.preview = true; build(); afterLoad(true); toast(t('s_preview_on'));
  });
  $('#useStockPhone').addEventListener('click', function () { if (D.stock) idbSet('stock', D.stock).then(loadData).then(function () { toast(t('s_phone_done')); }); });
  $('#dlStock').addEventListener('click', function () { if (D.stock) download(JSON.stringify(D.stock), 'stock.json'); });
  function download(text, name, type) {
    var blob = new Blob([text], { type: type || 'application/json' }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  $('#resetLocal').addEventListener('click', function () {
    if (!confirm(t('s_reset_confirm'))) return; Promise.all([idbDel('stock'), idbDel('discounts')]).then(loadData).then(function () { toast(t('s_reset_done')); });
  });
  function publish(btn) {
    var jobs = [], day = today();
    if (D.stockDirty && D.stock) jobs.push({ name: 'stock.json', obj: D.stock, msg: 'Stock update ' + D.stock.updated + ' (from app)' });
    if (D.dirty) { D.disc.updated = day; D.disc.version = 3; jobs.push({ name: 'discounts.json', obj: D.disc, msg: 'Offer rules update ' + day + ' (from app)' }); }
    if (!jobs.length) { toast(t('s_pub_nochange')); return; }
    if (!A.token) { openSettings(true); return; }
    if (!confirm(t('s_confirm_pub', { list: jobs.map(function (j) { return '• ' + j.name; }).join('\n') }))) return;
    var all = $$('.pub'), old = btn.textContent; all.forEach(function (b) { b.disabled = true; });
    var chain = Promise.resolve();
    jobs.forEach(function (j) { chain = chain.then(function () { btn.textContent = t('s_publishing', { f: j.name }); return ghPublishFile(j.name, JSON.stringify(j.obj), j.msg); }); });
    chain.then(function () {
      var ps = []; jobs.forEach(function (j) { if (j.name === 'stock.json') { S.stock = j.obj; S.src.stock = 'github'; ps.push(idbDel('stock')); } else { S.disc = j.obj; S.src.disc = 'github'; ps.push(idbDel('discounts')); } });
      return Promise.all(ps);
    }).then(function () { S.preview = false; build(); afterLoad(); toast(t('s_pub_done')); })
      .catch(function (e) { toast(e.message || t('e_failed')); }).then(function () { all.forEach(function (b) { b.disabled = false; }); btn.textContent = old; });
  }
  $$('.pub').forEach(function (b) { b.addEventListener('click', function () { publish(b); }); });

  /* ---------------- Install (PWA) ---------------- */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; renderInstall(); });
  window.addEventListener('appinstalled', function () { deferred = null; renderInstall(); });
  function renderInstall() {
    var el = $('#installBody'), standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (standalone) el.innerHTML = '<p>' + t('i_done') + '</p>';
    else if (deferred) { el.innerHTML = '<button class="primary" id="doInstall">' + t('i_btn') + '</button>'; $('#doInstall').onclick = function () { deferred.prompt(); deferred.userChoice.then(function () { deferred = null; renderInstall(); }); }; }
    else el.innerHTML = '<p class="muted">' + t(ios ? 'i_ios' : 'i_and') + '</p>';
  }
  function setSettingsStatic() { }

  /* ---------------- Boot ---------------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { });
  $$('[data-i]').forEach(function (e) { e.textContent = t(e.dataset.i); }); $$('[data-ip]').forEach(function (e) { e.placeholder = t(e.dataset.ip); });
  $('#langBtn').textContent = t('lang_btn'); document.title = t('app_title'); setCamMsg('cam_idle', true, 'cam_start'); renderInstall(); renderBadge();
  loadData().then(function () { if (store.get('camOK', 0) && curView === 'scan') startCam(); });
  window.__app = { S: S, D: D, A: A, lookup: lookup };
})();
