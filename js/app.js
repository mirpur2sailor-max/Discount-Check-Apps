/* Discount Scanner — Sailor outlet tool. Plain JS, no build step. */
(function () {
  'use strict';
  var DATA_DIR = 'data/'; // flat build sets this to ''
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var norm = SailorParse.norm;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  };
  var fmt = function (n) {
    n = Math.round(n * 100) / 100;
    return n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  };
  var pctTxt = function (p) { return (Math.round(p * 100) / 100).toString(); };
  var cls = function (p) { return p === -2 ? 'pull' : p >= 50 ? 'd50' : p > 0 ? 'd30' : 'd0'; };
  var cleanSize = function (s) { return (!s || /^(0|NA|N\/A|-)$/i.test(s)) ? '—' : s; };
  var toastT;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------------- IndexedDB (phone-only overrides) ---------------- */
  function idb() {
    return new Promise(function (res, rej) {
      var q = indexedDB.open('discount-scan', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
      q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
    });
  }
  function idbGet(k) { return idb().then(function (db) { return new Promise(function (res) { var r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = function () { res(r.result); }; r.onerror = function () { res(undefined); }; }); }).catch(function () { return undefined; }); }
  function idbSet(k, v) { return idb().then(function (db) { return new Promise(function (res, rej) { var t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = function () { rej(t.error); }; }); }); }
  function idbDel(k) { return idb().then(function (db) { return new Promise(function (res) { var t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; t.onerror = res; }); }).catch(function () { }); }

  /* ---------------- Data / rules ---------------- */
  var S = { offer: { enabled: true }, stock: null, disc: null, rows: [], byBarcode: new Map(), byKey: new Map(), src: { stock: 'github', disc: 'github' }, groups: null };

  function fetchJSON(u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }); }

  function seasonYear(s) { var m = String(s || '').match(/(?:19|20)\d{2}/g); return m ? +m[m.length - 1] : null; }

  function build() {
    var st = S.stock, d = S.disc = SailorParse.normalizeDiscounts(S.disc), rule = d.yearRule, vat = d.vat, off = S.offer.enabled === false;
    var acc = new Set(vat.accessoryLabels.map(norm));
    var lists = d.lists.map(function (l) { return { pct: l.pct, name: l.name, keys: new Set(l.keys), bcs: new Set(l.barcodes) }; });
    var pull = d.pull ? { keys: new Set(d.pull.keys), bcs: new Set(d.pull.barcodes) } : null;
    S.byBarcode = new Map(); S.byKey = new Map(); S.groups = null;
    S.rows = st.rows.map(function (a) {
      var r = { barcode: a[0], style: a[1], colour: a[2], size: a[3], mc: a[4], label: a[5], gender: a[6], cat: a[7], season: a[8], a01: a[9], qty: a[10], mrp: a[11] };
      r.key = norm(r.style + ' ' + (r.colour || 'N/A'));
      var pct = 0, src = '', y = seasonYear(r.season);
      r.pull = !off && !!(pull && (pull.keys.has(r.key) || pull.bcs.has(r.barcode)));
      if (off) { src = ''; }
      else if (r.pull) { src = 'পুল লিস্টে আছে · কোনো ডিসকাউন্ট নেই'; }
      else {
        if (rule.enabled && rule.pct && y && y <= rule.maxYear) { pct = rule.pct; src = 'সিজন (A02) ' + rule.maxYear + ' বা আগের'; }
        for (var i = 0; i < lists.length; i++) {
          var l = lists[i];
          if ((l.keys.has(r.key) || l.bcs.has(r.barcode)) && l.pct > pct) { pct = l.pct; src = l.name || 'ডিসকাউন্ট লিস্ট'; }
        }
        if (pct === 0 && d.defaultPct > 0) { pct = d.defaultPct; src = 'সাধারণ অফার (বাকি সব পণ্য)'; }
      }
      r.pct = pct; r.src = src;
      r.gid = r.pull ? 'pull' : String(pct);
      r.acc = acc.has(norm(r.label));
      r.vatPct = r.acc ? vat.accessories : vat.garments;
      var disc = r.mrp * pct / 100; r.after = r.mrp - disc; r.discAmt = disc;
      r.vatAmt = r.after * r.vatPct / 100; r.final = r.after + r.vatAmt;
      S.byBarcode.set(r.barcode, r);
      var arr = S.byKey.get(r.key); if (arr) arr.push(r); else S.byKey.set(r.key, [r]);
      return r;
    });
  }

  function normOffer(o) { o = o || {}; return { enabled: o.enabled !== false, updated: o.updated || '', note: o.note || '' }; }
  function fetchOffer() { return fetchJSON(DATA_DIR + 'offer.json').then(normOffer).catch(function () { return { enabled: true, updated: '', note: '' }; }); }

  function loadData() {
    return Promise.all([idbGet('stock'), idbGet('discounts')]).then(function (loc) {
      var pS = loc[0] ? Promise.resolve(loc[0]) : fetchJSON(DATA_DIR + 'stock.json');
      var pD = loc[1] ? Promise.resolve(loc[1]) : fetchJSON(DATA_DIR + 'discounts.json');
      S.src.stock = loc[0] ? 'phone' : 'github'; S.src.disc = loc[1] ? 'phone' : 'github';
      return Promise.all([pS, pD, fetchOffer()]);
    }).then(function (x) {
      S.stock = x[0]; S.disc = x[1]; S.offer = x[2]; build(); afterLoad();
    }).catch(function (e) {
      var b = $('#dataBadge'); b.textContent = 'ডেটা লোড হয়নি'; b.classList.add('warn');
      toast('ডেটা লোড করা যায়নি — ইন্টারনেট চেক করুন');
      console.error(e);
    });
  }

  function afterLoad() {
    var b = $('#dataBadge');
    var local = S.src.stock === 'phone' || S.src.disc === 'phone';
    b.textContent = 'স্টক: ' + S.stock.updated + (local ? ' · ফোন' : '');
    b.classList.toggle('warn', local);
    if (S.offer.enabled === false) { b.textContent = 'অফার বন্ধ · স্টক: ' + S.stock.updated; b.classList.add('warn'); }
    $('#offerBanner').hidden = S.offer.enabled !== false;
    renderStatus(); renderList(true); resetDraft(); renderHistory(); renderOffer();
    if (!S.rows.length) { b.textContent = 'স্টক দিন'; b.classList.add('warn'); showView('data'); toast('প্রথমে ডেটা ট্যাব থেকে আপনার স্টক ফাইল দিন'); }
  }

  /* ---------------- Result rendering ---------------- */
  function sizeOrder(s) {
    var order = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL'];
    var i = order.indexOf(String(s).toUpperCase()); if (i >= 0) return [0, i, ''];
    var n = parseFloat(s); if (!isNaN(n)) return [1, n, '']; return [2, 0, String(s)];
  }
  function cmpSize(a, b) {
    var x = sizeOrder(a.size), y = sizeOrder(b.size);
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], undefined, { numeric: true });
  }
  function dd(k, v) { return v ? '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>' : ''; }

  function itemHTML(r) {
    var sib = (S.byKey.get(r.key) || []).slice().sort(cmpSize);
    var tot = sib.reduce(function (a, x) { return a + x.qty; }, 0);
    var c = cls(r.pct);
    var h = '<div class="res">';
    if (r.pull) c = 'pull';
    if (r.pull) h += '<div class="band pull"><div class="pct">পুল</div><div class="lbl">ডিসপ্লে থেকে উঠিয়ে ফেলুন<small>পুল লিস্টে আছে · কোনো ডিসকাউন্ট নেই</small></div></div>';
    else h += '<div class="band ' + c + '"><div class="pct">' + pctTxt(r.pct) + '%</div><div class="lbl">' +
      (r.pct > 0 ? 'ডিসকাউন্ট পণ্য' : 'ডিসকাউন্ট নেই') + '<small>' + (r.pct > 0 ? esc(r.src) : 'রেগুলার প্রাইস') + '</small></div></div>';
    h += '<div class="pricebox"><div class="pr"><span>MRP</span><b>৳ ' + fmt(r.mrp) + '</b></div>';
    if (r.pct > 0) {
      h += '<div class="pr minus"><span>ডিসকাউন্ট (' + pctTxt(r.pct) + '%)</span><b>− ৳ ' + fmt(r.discAmt) + '</b></div>';
      h += '<div class="pr"><span>ডিসকাউন্টের পর</span><b>৳ ' + fmt(r.after) + '</b></div>';
    }
    h += '<div class="pr"><span>ভ্যাট ' + pctTxt(r.vatPct) + '% (' + (r.acc ? 'একসেসোরিজ/ফুটওয়্যার' : 'গার্মেন্টস/অন্যান্য') + ')</span><b>+ ৳ ' + fmt(r.vatAmt) + '</b></div>';
    var rounded = Math.round(r.final);
    h += '<div class="pr total"><span>কাস্টমারের দাম<br><small class="muted">ভ্যাটসহ</small></span><b>৳ ' + fmt(rounded) + '</b></div>';
    if (Math.abs(rounded - r.final) > 0.004) h += '<div class="muted small" style="text-align:right">সঠিক হিসাব: ৳ ' + fmt(r.final) + '</div>';
    h += '</div>';
    h += '<div class="stockrow"><div class="stat' + (r.qty <= 0 ? ' low' : '') + '"><b>' + fmt(r.qty) + '</b><span>স্টক (এই সাইজ)</span></div>' +
      '<div class="stat"><b>' + fmt(tot) + '</b><span>এই স্টাইল-কালারে মোট</span></div></div>';
    h += '<dl class="det">' + dd('বারকোড', r.barcode) + dd('স্টাইল কোড', r.style) + dd('কালার', r.colour) + dd('সাইজ', cleanSize(r.size) === '—' ? '' : r.size) +
      dd('মাস্টার ক্যাটাগরি', r.mc) + dd('ক্যাটাগরি', r.cat) + dd('লেবেল', r.label) + dd('জেন্ডার', r.gender) + dd('সিজন (A02)', r.season) + dd('A01', r.a01) + '</dl>';
    if (sib.length > 1) {
      h += '<div class="sizes"><h4>এই স্টাইল-কালারের সাইজ ও স্টক</h4><div class="chips">' + sib.map(function (x) {
        return '<span class="chip' + (x === r ? ' me' : '') + (x.qty <= 0 ? ' zero' : '') + '">' + esc(cleanSize(x.size)) + ': ' + fmt(x.qty) + '</span>';
      }).join('') + '</div></div>';
    }
    return h + '</div>';
  }

  function showItem(r, opts) {
    $('#result').innerHTML = itemHTML(r);
    feedback(r.pct);
    pushHistory({ code: r.barcode, pct: r.pull ? -2 : r.pct, title: r.style + (r.colour ? ' · ' + r.colour : '') + (cleanSize(r.size) !== '—' ? ' · ' + r.size : '') });
    if (!opts || !opts.noScroll) { var el = $('#result'); var top = el.getBoundingClientRect().top; if (top > window.innerHeight * 0.6) window.scrollBy({ top: top - window.innerHeight * 0.45, behavior: 'smooth' }); }
  }
  function showMissing(code) {
    $('#result').innerHTML = '<div class="res"><div class="band miss"><div class="pct">?</div><div class="lbl">স্টকে পাওয়া যায়নি<small>' + esc(code) + '</small></div></div>' +
      '<div class="pad muted">এই বারকোড বর্তমান স্টক ফাইলে নেই। স্টক ফাইল পুরোনো হতে পারে অথবা পণ্যটি অন্য আউটলেটের। ডেটা ট্যাব থেকে সর্বশেষ স্টক ফাইল দিন।</div></div>';
    feedback(-1);
    pushHistory({ code: code, pct: -1, title: 'পাওয়া যায়নি' });
  }
  function lookup(code, opts) {
    code = String(code || '').trim().toUpperCase(); if (!code) return;
    if (!S.byBarcode.size) { toast('ডেটা এখনো লোড হয়নি'); return; }
    var r = S.byBarcode.get(code);
    if (!r && /^\d+$/.test(code)) { // tolerate leading-zero differences
      r = S.byBarcode.get(code.replace(/^0+/, '')) || null;
    }
    if (r) showItem(r, opts); else showMissing(code);
  }

  /* ---------------- Feedback: vibration + beep ---------------- */
  var actx;
  function beepOn() { return store.get('beep', true); }
  function beep(freq, ms) {
    if (!beepOn()) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = freq; g.gain.value = 0.12;
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + ms / 1000);
    } catch (e) { }
  }
  function iosHaptic() {
    try {
      var l = document.createElement('label'); l.style.cssText = 'position:fixed;left:-99px;top:-99px;opacity:0;pointer-events:none';
      var i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); l.appendChild(i);
      document.body.appendChild(l); l.click(); setTimeout(function () { l.remove(); }, 50);
    } catch (e) { }
  }
  function feedback(pct) {
    var pat = pct === -2 ? [300, 100, 300] : pct >= 50 ? [90, 60, 90] : pct > 0 ? [180] : [50];
    if (navigator.vibrate) { try { navigator.vibrate(pat); } catch (e) { } } else { iosHaptic(); }
    beep(pct === -2 ? 240 : pct >= 50 ? 1200 : pct > 0 ? 900 : pct < 0 ? 400 : 650, pct === -2 ? 380 : pct >= 50 ? 160 : 110);
  }

  /* ---------------- History ---------------- */
  var hist = store.get('hist', []);
  function pushHistory(h) {
    hist = hist.filter(function (x) { return x.code !== h.code; }); hist.unshift(h); hist = hist.slice(0, 15);
    store.set('hist', hist); renderHistory();
  }
  function renderHistory() {
    var el = $('#history');
    if (!hist.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<h4>সাম্প্রতিক স্ক্যান</h4>' + hist.map(function (h, i) {
      return '<button class="hrow" data-h="' + i + '"><i class="dot ' + (h.pct === -1 ? 'miss' : cls(h.pct)) + '"></i><span>' + esc(h.title) + '</span><b>' + (h.pct === -2 ? 'পুল' : h.pct < 0 ? '' : pctTxt(h.pct) + '%') + '</b></button>';
    }).join('');
  }
  $('#history').addEventListener('click', function (e) {
    var b = e.target.closest('[data-h]'); if (!b) return;
    var h = hist[+b.dataset.h]; var r = S.byBarcode.get(h.code);
    if (r) { $('#result').innerHTML = itemHTML(r); window.scrollTo({ top: 0, behavior: 'smooth' }); } else showMissing(h.code);
  });

  /* ---------------- Manual search ---------------- */
  $('#manual').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = norm($('#manualInput').value); if (!q) return;
    if (S.byBarcode.has(q)) { lookup(q); document.activeElement.blur(); return; }
    var out = [];
    for (var i = 0; i < S.rows.length && out.length < 25; i++) {
      var r = S.rows[i];
      if (r.barcode.indexOf(q) >= 0 || r.key.indexOf(q) >= 0) out.push(r);
    }
    if (!out.length) { showMissing(q); return; }
    if (out.length === 1) { showItem(out[0]); return; }
    $('#result').innerHTML = '<div class="res pad"><b>' + out.length + (out.length === 25 ? '+' : '') + ' টি মিল পাওয়া গেছে</b><div class="matches">' + out.map(function (r) {
      return '<button type="button" class="match" data-bc="' + esc(r.barcode) + '"><span>' + esc(r.style + ' ' + r.colour) + ' · ' + esc(cleanSize(r.size)) + '</span><b>' + (r.pull ? 'পুল' : pctTxt(r.pct) + '%') + '</b></button>';
    }).join('') + '</div></div>';
  });
  $('#result').addEventListener('click', function (e) {
    var b = e.target.closest('[data-bc]'); if (b) { var r = S.byBarcode.get(b.dataset.bc); if (r) showItem(r, { noScroll: true }); }
  });

  /* ---------------- Camera scanner ---------------- */
  var V = $('#video'), CAM = $('#cam'), FRAME = $('#frame');
  var sc = { stream: null, track: null, running: false, timer: 0, busy: false, n: 0, miss: 0, native: null, reader: null, cv: document.createElement('canvas'), last: '', lastT: 0, zoomSteps: [1], zi: 0, torch: false };
  sc.ctx = sc.cv.getContext('2d', { willReadFrequently: true });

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
        var f = want.filter(function (x) { return sup.indexOf(x) >= 0; });
        if (f.length) sc.native = new BarcodeDetector({ formats: f });
      }).catch(function () { });
    }
  }

  function setCamMsg(text, showBtn) {
    $('#camText').textContent = text; $('#btnStart').style.display = showBtn === false ? 'none' : '';
    $('#camMsg').classList.remove('hide');
  }

  function startCam() {
    if (sc.running) return Promise.resolve();
    initDecoders();
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamMsg('এই ব্রাউজারে ক্যামেরা চালানো যাচ্ছে না। Chrome (Android) বা Safari (iPhone) দিয়ে https লিংকে খুলুন।', false); return Promise.resolve();
    }
    setCamMsg('ক্যামেরা চালু হচ্ছে…', false);
    var tries = [
      { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
      { audio: false, video: { facingMode: 'environment' } },
      { audio: false, video: true }
    ];
    var p = Promise.reject(), i;
    tries.forEach(function (c) { p = p.catch(function (e) { if (e && e.name === 'NotAllowedError') throw e; return navigator.mediaDevices.getUserMedia(c); }); });
    return p.then(function (stream) {
      sc.stream = stream; sc.track = stream.getVideoTracks()[0];
      V.srcObject = stream; return V.play().catch(function () { });
    }).then(function () {
      var caps = {}; try { caps = sc.track.getCapabilities ? sc.track.getCapabilities() : {}; } catch (e) { }
      var adv = [];
      if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) adv.push({ focusMode: 'continuous' });
      if (adv.length) sc.track.applyConstraints({ advanced: adv }).catch(function () { });
      $('#btnTorch').hidden = !caps.torch;
      sc.zoomSteps = [1];
      if (caps.zoom) { var mx = caps.zoom.max; [2, 3].forEach(function (z) { if (z <= mx) sc.zoomSteps.push(z); }); }
      sc.zi = 0; $('#btnZoom').hidden = sc.zoomSteps.length < 2; $('#btnZoom').textContent = '1×';
      $('#camMsg').classList.add('hide');
      sc.running = true; store.set('camOK', 1); FRAME.classList.add('scanning'); schedule();
    }).catch(function (e) {
      sc.running = false; stopTracks();
      var m = 'ক্যামেরা চালু হয়নি।';
      if (e && e.name === 'NotAllowedError') m = 'ক্যামেরার অনুমতি দেওয়া হয়নি। ব্রাউজার/ফোন সেটিংস থেকে ক্যামেরা Allow করে আবার চেষ্টা করুন।';
      else if (e && e.name === 'NotFoundError') m = 'কোনো ক্যামেরা পাওয়া যায়নি।';
      else if (e && e.name === 'NotReadableError') m = 'ক্যামেরা অন্য অ্যাপ ব্যবহার করছে। সেটি বন্ধ করে আবার চেষ্টা করুন।';
      setCamMsg(m, true); $('#btnStart').textContent = '🔄 আবার চেষ্টা করুন';
    });
  }
  function stopTracks() {
    if (sc.stream) sc.stream.getTracks().forEach(function (t) { t.stop(); });
    sc.stream = null; sc.track = null; V.srcObject = null; sc.torch = false; $('#btnTorch').classList.remove('on');
  }
  function stopCam() { sc.running = false; clearTimeout(sc.timer); stopTracks(); }

  function schedule() { clearTimeout(sc.timer); if (sc.running) sc.timer = setTimeout(tick, 110); }

  function grab(full) {
    var vw = V.videoWidth, vh = V.videoHeight; if (!vw || !vh) return null;
    var sx = 0, sy = 0, sw = vw, sh = vh;
    if (!full) {
      var cr = CAM.getBoundingClientRect(), fr = FRAME.getBoundingClientRect();
      var s = Math.max(cr.width / vw, cr.height / vh), ox = (vw * s - cr.width) / 2, oy = (vh * s - cr.height) / 2;
      sx = (fr.left - cr.left + ox) / s; sy = (fr.top - cr.top + oy) / s; sw = fr.width / s; sh = fr.height / s;
      var px = sw * 0.06, py = sh * 0.12; sx -= px; sy -= py; sw += px * 2; sh += py * 2;
      sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
    }
    var scale = Math.min(1, 1280 / sw);
    sc.cv.width = Math.round(sw * scale); sc.cv.height = Math.round(sh * scale);
    sc.ctx.drawImage(V, sx, sy, sw, sh, 0, 0, sc.cv.width, sc.cv.height);
    return sc.cv;
  }

  function decode(cv) {
    var tryZ = function () {
      if (!sc.reader) return null;
      try {
        var Z = window.ZXing, src = new Z.HTMLCanvasElementLuminanceSource(cv);
        var res = sc.reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src)));
        return res ? res.getText() : null;
      } catch (e) { return null; }
    };
    if (sc.native) {
      return sc.native.detect(cv).then(function (r) { if (r && r.length) return r[0].rawValue; return (sc.miss % 2 === 0) ? tryZ() : null; }).catch(tryZ);
    }
    return Promise.resolve(tryZ());
  }

  function tick() {
    if (!sc.running || sc.busy || V.readyState < 2) { schedule(); return; }
    sc.busy = true; sc.n++;
    var cv = grab(sc.n % 3 === 0); // every 3rd try looks at the whole picture
    if (!cv) { sc.busy = false; schedule(); return; }
    decode(cv).then(function (txt) {
      sc.busy = false;
      if (txt) { sc.miss = 0; onCode(String(txt).trim()); } else sc.miss++;
      schedule();
    });
  }

  function onCode(code) {
    var now = Date.now();
    if (code === sc.last && now - sc.lastT < 1800) { sc.lastT = now; return; }
    sc.last = code; sc.lastT = now;
    FRAME.classList.remove('scanning'); FRAME.classList.add('ok');
    setTimeout(function () { FRAME.classList.remove('ok'); if (sc.running) FRAME.classList.add('scanning'); }, 850);
    lookup(code, { noScroll: true });
  }

  $('#btnStart').addEventListener('click', startCam);
  $('#btnTorch').addEventListener('click', function () {
    if (!sc.track) return; sc.torch = !sc.torch;
    sc.track.applyConstraints({ advanced: [{ torch: sc.torch }] }).then(function () { $('#btnTorch').classList.toggle('on', sc.torch); }).catch(function () { sc.torch = false; toast('এই ফোনে ফ্ল্যাশ চালানো যায়নি'); });
  });
  $('#btnZoom').addEventListener('click', function () {
    if (!sc.track) return; sc.zi = (sc.zi + 1) % sc.zoomSteps.length; var z = sc.zoomSteps[sc.zi];
    sc.track.applyConstraints({ advanced: [{ zoom: z }] }).then(function () { $('#btnZoom').textContent = z + '×'; }).catch(function () { });
  });
  CAM.addEventListener('click', function (e) { // tap-to-refocus nudge
    if (e.target.closest('button') || !sc.track) return;
    try { sc.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () { }); } catch (x) { }
  });

  /* ---------------- Tabs ---------------- */
  var curView = 'scan';
  function showView(v) {
    curView = v;
    $$('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    $$('.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === v); });
    if (v === 'scan') { if (store.get('camOK', 0) && !sc.running) startCam(); } else stopCam();
    window.scrollTo(0, 0);
    if (v === 'list') renderList();
  }
  $$('.tabs button').forEach(function (b) { b.addEventListener('click', function () { showView(b.dataset.view); }); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (sc.running) { sc._resume = true; stopCam(); } }
    else { if (sc._resume && curView === 'scan') { sc._resume = false; startCam(); } if (S.stock) refreshOffer(); }
  });

  /* ---------------- Display list ---------------- */
  var L = { gid: null, shown: 100, items: [], rows: [] };
  function groupsInfo() {
    if (S.groups) return S.groups;
    var m = new Map();
    S.rows.forEach(function (r) { var g = m.get(r.gid); if (!g) { g = { id: r.gid, pull: r.pull, pct: r.pct, rows: [], qty: 0, styles: new Set() }; m.set(r.gid, g); } g.rows.push(r); g.qty += r.qty; g.styles.add(r.key); });
    S.groups = Array.from(m.values()).sort(function (a, b) { return (b.pull ? 1e6 : b.pct) - (a.pull ? 1e6 : a.pct); });
    return S.groups;
  }
  function renderList(reset) {
    if (!S.rows.length) return;
    var gs = groupsInfo();
    if (L.gid == null || !gs.some(function (g) { return g.id === L.gid; })) L.gid = gs[0].id;
    $('#groupTabs').style.gridTemplateColumns = 'repeat(' + gs.length + ',1fr)';
    $('#groupTabs').innerHTML = gs.map(function (g) {
      var c = g.pull ? 'spull' : g.pct >= 50 ? 's50' : g.pct > 0 ? 's30' : 's0';
      return '<button class="' + c + (g.id === L.gid ? ' on' : '') + '" data-gid="' + g.id + '"><b>' + (g.pull ? 'পুল করুন' : g.pct > 0 ? pctTxt(g.pct) + '%' : 'নন-ডিসকাউন্ট') + '</b><small>' + fmt(g.qty) + ' পিস · ' + fmt(g.styles.size) + ' স্টাইল</small></button>';
    }).join('');
    var g = gs.filter(function (x) { return x.id === L.gid; })[0];
    var q = norm($('#listSearch').value), cat = $('#listCat').value;
    var cm = new Map(); g.rows.forEach(function (r) { cm.set(r.mc, (cm.get(r.mc) || 0) + r.qty); });
    var sel = $('#listCat'), prev = sel.value, opts = '<option value="">সব ক্যাটাগরি</option>' +
      Array.from(cm.keys()).sort().map(function (k) { return '<option value="' + esc(k) + '">' + esc(k || '—') + ' (' + fmt(cm.get(k)) + ')</option>'; }).join('');
    if (sel.dataset.gid !== L.gid || reset) { sel.innerHTML = opts; sel.dataset.gid = L.gid; sel.value = cm.has(prev) ? prev : ''; cat = sel.value; }
    var rows = g.rows.filter(function (r) {
      return (!cat || r.mc === cat) && (!q || (r.key + ' ' + r.mc + ' ' + r.cat + ' ' + r.barcode + ' ' + r.label).toUpperCase().indexOf(q) >= 0);
    });
    L.rows = rows; L.g = g;
    var m = new Map();
    rows.forEach(function (r) { var it = m.get(r.key); if (!it) { it = { r: r, qty: 0, sizes: [] }; m.set(r.key, it); } it.qty += r.qty; it.sizes.push(r); });
    L.items = Array.from(m.values());
    var pieces = rows.reduce(function (a, r) { return a + r.qty; }, 0);
    $('#listSummary').textContent = fmt(L.items.length) + ' স্টাইল-কালার · ' + fmt(rows.length) + ' বারকোড · ' + fmt(pieces) + ' পিস';
    var body = L.items.slice(0, L.shown).map(function (it) {
      var r = it.r;
      return '<div class="it"><div class="s">' + esc(r.style) + ' <span class="muted">' + esc(r.colour) + '</span></div><div class="q">' + fmt(it.qty) + '</div>' +
        '<div class="m">' + esc(r.mc) + ' · ' + esc(r.cat) + ' · MRP ৳' + fmt(r.mrp) + '</div><div class="m" style="text-align:right">পিস</div>' +
        '<div class="m" style="grid-column:1/-1">' + it.sizes.slice().sort(cmpSize).map(function (x) { return esc(cleanSize(x.size)) + ':' + fmt(x.qty); }).join(' · ') + '</div></div>';
    }).join('');
    $('#listBody').innerHTML = body || '<p class="muted">কিছু পাওয়া যায়নি।</p>';
    $('#listMore').hidden = L.items.length <= L.shown;
  }
  $('#groupTabs').addEventListener('click', function (e) { var b = e.target.closest('[data-gid]'); if (!b) return; L.gid = b.dataset.gid; L.shown = 100; $('#listCat').dataset.gid = ''; renderList(true); });
  $('#listSearch').addEventListener('input', function () { L.shown = 100; renderList(); });
  $('#listCat').addEventListener('change', function () { L.shown = 100; renderList(); });
  $('#listMore').addEventListener('click', function () { L.shown += 200; renderList(); });
  $('#listCsv').addEventListener('click', function () {
    if (!L.rows || !L.rows.length) { toast('এক্সপোর্ট করার মতো কিছু নেই'); return; }
    var head = ['Barcode', 'Style Code', 'Colour', 'Size', 'Master Category', 'Category', 'Label', 'Season (A02)', 'Stock', 'MRP', 'Status', 'Discount %', 'Discounted Price', 'VAT %', 'Customer Price (incl. VAT)'];
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [head.join(',')].concat(L.rows.map(function (r) {
      return [r.barcode, r.style, r.colour, r.size, r.mc, r.cat, r.label, r.season, r.qty, r.mrp, r.pull ? 'PULL' : (r.pct > 0 ? 'DISCOUNT' : 'REGULAR'), r.pct, +r.after.toFixed(2), r.vatPct, Math.round(r.final)].map(q).join(',');
    }));
    download('﻿' + lines.join('\r\n'), 'display-' + (L.g.pull ? 'pull' : L.g.pct > 0 ? L.g.pct + 'pct' : 'no-discount') + '-' + S.stock.updated + '.csv', 'text/csv;charset=utf-8');
  });

  function download(text, name, type) {
    var blob = new Blob([text], { type: type || 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  /* ---------------- Data tab ---------------- */
  var D = { stock: null, disc: null, dirty: false, stockDirty: false };
  var today = function () { return new Date().toISOString().slice(0, 10); };
  function resetDraft() {
    D.disc = JSON.parse(JSON.stringify(S.disc)); D.stock = null; D.dirty = false; D.stockDirty = false;
    fillRules(); renderLists(); renderChips(); ['#stockPrev', '#discPrev', '#pullPrev'].forEach(function (s) { $(s).textContent = ''; });
  }
  function fillRules() {
    var d = D.disc;
    $('#defPct').value = d.defaultPct; $('#yearOn').checked = d.yearRule.enabled; $('#ruleYear').value = d.yearRule.maxYear; $('#rulePct').value = d.yearRule.pct;
    $('#vatGar').value = d.vat.garments; $('#vatAcc').value = d.vat.accessories;
  }
  function renderChips() {
    var cnt = new Map(); S.rows.forEach(function (r) { var k = norm(r.label); cnt.set(k, (cnt.get(k) || 0) + 1); });
    var on = new Set(D.disc.vat.accessoryLabels.map(norm));
    $('#accChips').innerHTML = Array.from(cnt.keys()).sort().map(function (k) {
      return '<button type="button" class="chip tog' + (on.has(k) ? ' me' : '') + '" data-lab="' + esc(k) + '">' + esc(k) + ' (' + fmt(cnt.get(k)) + ')</button>';
    }).join('');
  }
  $('#accChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-lab]'); if (!b) return; var k = b.dataset.lab, a = D.disc.vat.accessoryLabels;
    var i = a.indexOf(k); if (i >= 0) a.splice(i, 1); else a.push(k); D.dirty = true; renderChips();
  });
  function renderLists() {
    var d = D.disc, h = '';
    if (d.pull) h += '<div class="lrow"><span><b style="color:var(--pull)">পুল</b> · ' + esc(d.pull.name) + '<br><small class="muted">' + fmt(d.pull.keys.length + d.pull.barcodes.length) + ' আইটেম · ' + esc(d.pull.added) + '</small></span><button data-rm="pull" aria-label="মুছুন">✕</button></div>';
    h += d.lists.map(function (l, i) {
      return '<div class="lrow"><span><b>' + pctTxt(l.pct) + '%</b> · ' + esc(l.name) + '<br><small class="muted">' + fmt(l.keys.length + l.barcodes.length) + ' আইটেম · ' + esc(l.added) + '</small></span><button data-rm="' + i + '" aria-label="মুছুন">✕</button></div>';
    }).join('');
    $('#listsBox').innerHTML = h || '<p class="muted small">কোনো ডিসকাউন্ট/পুল লিস্ট নেই।</p>';
  }
  function renderStatus() {
    var st = S.stock, d = S.disc, pulled = S.rows.filter(function (r) { return r.pull; }).length;
    $('#statusCard').innerHTML = '<h3>বর্তমান ডেটা</h3><div class="muted small">' +
      'স্টক: <b>' + esc(st.updated) + '</b> · ' + fmt(st.count) + ' বারকোড · ' + fmt(st.pieces) + ' পিস · উৎস: ' + (S.src.stock === 'phone' ? 'এই ফোন' : 'GitHub') + '<br>' +
      'অফার আপডেট: ' + esc(d.updated || '') + ' · উৎস: ' + (S.src.disc === 'phone' ? 'এই ফোন' : 'GitHub') + '<br>' +
      (S.offer.enabled === false ? '<b>অফার: বন্ধ</b> (সব পণ্যে নো ডিসকাউন্ট)<br>' : '') +
      'পুল: ' + (d.pull ? fmt(pulled) + ' বারকোড (' + fmt(d.pull.keys.length) + ' স্টাইল-কালার)' : 'নেই') + '<br>' +
      (d.yearRule.enabled ? 'A02 ' + d.yearRule.maxYear + ' বা আগের → ' + pctTxt(d.yearRule.pct) + '%<br>' : '') +
      (d.lists.length ? 'লিস্ট: ' + d.lists.map(function (l) { return pctTxt(l.pct) + '%'; }).join(', ') + '<br>' : '') +
      'বাকি সব পণ্য → ' + (d.defaultPct > 0 ? pctTxt(d.defaultPct) + '%' : 'ডিসকাউন্ট নেই') + '<br>' +
      'ভ্যাট: গার্মেন্টস/অন্যান্য ' + d.vat.garments + '% · একসেসোরিজ/ফুটওয়্যার ' + d.vat.accessories + '%</div>' +
      '<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="beepChk" ' + (beepOn() ? 'checked' : '') + '> স্ক্যানে বিপ শব্দ</label>';
    $('#beepChk').addEventListener('change', function (e) { store.set('beep', e.target.checked); });
  }
  $$('[data-pick]').forEach(function (b) { b.addEventListener('click', function () { $('#' + b.dataset.pick).click(); }); });

  function loadXLSX() {
    if (window.XLSX) return Promise.resolve();
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = 'libs/xlsx.min.js'; s.onload = res; s.onerror = function () { rej(new Error('Excel লাইব্রেরি লোড হয়নি (ইন্টারনেট লাগবে)')); }; document.head.appendChild(s); });
  }
  function readFile(f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(new Uint8Array(r.result)); }; r.onerror = rej; r.readAsArrayBuffer(f); }); }
  function prev(el, msg, ok) { el.className = 'prev ' + (ok ? 'ok' : 'err'); el.textContent = msg; }
  var baseName = function (f) { return f.name.replace(/\.xlsx?$/i, ''); };

  $('#fileStock').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#stockPrev'); prev(el, 'পড়া হচ্ছে… বড় ফাইলে কম্পিউটারে ১০–২০ সেকেন্ড লাগতে পারে, অপেক্ষা করুন।', true);
    $('#stockPub').hidden = true;
    new Promise(function (r) { setTimeout(r, 60); }).then(loadXLSX).then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parseStock(window.XLSX, buf, f.name); })
      .then(function (st) {
        D.stock = st; D.stockDirty = true;
        prev(el, '✓ ' + fmt(st.count) + ' বারকোড (স্টক আছে), ' + fmt(st.pieces) + ' পিস · রিপোর্টের তারিখ ' + st.updated + (st.zeroSkipped ? ' · শূন্য স্টকের ' + fmt(st.zeroSkipped) + ' সারি বাদ' : '') + '।', true);
        $('#stockPub').hidden = false; renderPubHint();
      })
      .catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });
  $('#fileDisc').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#discPrev'); var pct = parseFloat($('#listPct').value);
    if (!(pct > 0 && pct < 100)) { prev(el, 'সঠিক ডিসকাউন্ট % দিন', false); e.target.value = ''; return; }
    prev(el, 'পড়া হচ্ছে…', true);
    loadXLSX().then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parseDiscountList(window.XLSX, buf, pct, pctTxt(pct) + '% – ' + baseName(f)); })
      .then(function (l) {
        D.disc.lists = D.disc.lists.filter(function (x) { return x.pct !== l.pct; }); D.disc.lists.push(l); D.dirty = true; renderLists();
        prev(el, '✓ ' + fmt(l.keys.length + l.barcodes.length) + ' আইটেম যোগ হয়েছে (আগের ' + pctTxt(l.pct) + '% লিস্ট থাকলে বদলে গেছে)। নিচে "প্রয়োগ করুন"।', true);
      }).catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });
  $('#filePull').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return; var el = $('#pullPrev'); prev(el, 'পড়া হচ্ছে…', true);
    loadXLSX().then(function () { return readFile(f); }).then(function (buf) { return SailorParse.parsePullList(window.XLSX, buf, baseName(f)); })
      .then(function (l) {
        D.disc.pull = l; D.dirty = true; renderLists();
        var n = 0, keys = new Set(l.keys); S.rows.forEach(function (r) { if (keys.has(r.key)) n++; });
        prev(el, '✓ ' + fmt(l.keys.length) + ' স্টাইল-কালার পাওয়া গেছে; বর্তমান স্টকে মিলেছে ' + fmt(n) + ' বারকোড। পুরোনো পুল লিস্ট বদলে গেছে। নিচে "প্রয়োগ করুন"।', true);
      }).catch(function (err) { prev(el, err.message || String(err), false); });
    e.target.value = '';
  });
  $('#listsBox').addEventListener('click', function (e) {
    var b = e.target.closest('[data-rm]'); if (!b) return;
    if (b.dataset.rm === 'pull') D.disc.pull = null; else D.disc.lists.splice(+b.dataset.rm, 1);
    D.dirty = true; renderLists();
  });
  $('#clearOffer').addEventListener('click', function () {
    if (!confirm('সব ডিসকাউন্ট লিস্ট ও পুল লিস্ট মুছবেন? (নিয়ম ও ভ্যাট থাকবে)')) return;
    D.disc.lists = []; D.disc.pull = null; D.dirty = true; renderLists(); toast('মুছে ফেলা হয়েছে — নিচে "প্রয়োগ করুন" চাপুন');
  });
  function readRules() {
    var d = D.disc, n = function (id, dflt) { var v = parseFloat($(id).value); return isNaN(v) ? dflt : v; };
    var before = JSON.stringify([d.defaultPct, d.yearRule, d.vat.garments, d.vat.accessories]);
    d.defaultPct = n('#defPct', 0);
    d.yearRule = { enabled: $('#yearOn').checked, maxYear: n('#ruleYear', 2024), pct: n('#rulePct', 50) };
    d.vat.garments = n('#vatGar', 10); d.vat.accessories = n('#vatAcc', 7.5);
    if (before !== JSON.stringify([d.defaultPct, d.yearRule, d.vat.garments, d.vat.accessories])) D.dirty = true;
  }
  ['#defPct', '#yearOn', '#ruleYear', '#rulePct', '#vatGar', '#vatAcc'].forEach(function (id) { $(id).addEventListener('input', readRules); $(id).addEventListener('change', readRules); });

  $('#applyLocal').addEventListener('click', function () {
    readRules();
    if (!D.dirty && !D.stockDirty) { toast('কোনো পরিবর্তন নেই'); return; }
    var jobs = [];
    if (D.stockDirty && D.stock) jobs.push(idbSet('stock', D.stock));
    if (D.dirty) { D.disc.updated = today(); jobs.push(idbSet('discounts', D.disc)); }
    Promise.all(jobs).then(function () { return loadData(); }).then(function () { toast('✓ এই ফোনে আপডেট হয়েছে'); });
  });
  $('#dlStock').addEventListener('click', function () { download(JSON.stringify(D.stock || S.stock), 'stock.json'); toast('stock.json ডাউনলোড হয়েছে'); });
  $('#dlDisc').addEventListener('click', function () { readRules(); D.disc.updated = today(); download(JSON.stringify(D.disc), 'discounts.json'); toast('discounts.json ডাউনলোড হয়েছে'); });
  $('#resetLocal').addEventListener('click', function () {
    if (!confirm('এই ফোনে রাখা ফাইল মুছে GitHub-এর ডেটা ব্যবহার করবেন?')) return;
    Promise.all([idbDel('stock'), idbDel('discounts')]).then(loadData).then(function () { toast('GitHub ডেটায় ফিরে এসেছে'); });
  });

  /* ---------------- Offer master switch (ON/OFF for every user) ---------------- */
  /* token is kept encrypted (AES-GCM, key from the admin password via PBKDF2) — password is asked when publishing */
  var hasTok = function () { return !!(store.get('ghTokEnc', null) || store.get('ghTok', '')); };
  var enc8 = function (s) { return new TextEncoder().encode(s); };
  var toB = function (u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  var fromB = function (b) { var s = atob(b), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  function deriveKey(pw, salt) {
    return crypto.subtle.importKey('raw', enc8(pw), 'PBKDF2', false, ['deriveKey']).then(function (km) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function encryptTok(token, pw) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pw, salt).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, enc8(token)); })
      .then(function (ct) { return { s: toB(salt), i: toB(iv), c: toB(new Uint8Array(ct)) }; });
  }
  function decryptTok(o, pw) {
    return deriveKey(pw, fromB(o.s)).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB(o.i) }, k, fromB(o.c)); })
      .then(function (pt) { return new TextDecoder().decode(pt); })
      .catch(function () { var e = new Error('অ্যাডমিন পাসওয়ার্ড ভুল।'); e.code = 'pw'; throw e; });
  }
  function askPassword(msg) {
    return new Promise(function (res, rej) {
      var o = document.createElement('div'); o.className = 'modal';
      o.innerHTML = '<form class="box"><h3>অ্যাডমিন পাসওয়ার্ড</h3><p class="muted small">' + esc(msg || '') + '</p><input type="password" autocomplete="off" required><div class="btns" style="margin-top:12px"><button class="primary" type="submit">ঠিক আছে</button><button class="ghost" type="button" data-x>বাতিল</button></div></form>';
      document.body.appendChild(o); var inp = o.querySelector('input'); setTimeout(function () { inp.focus(); }, 50);
      var done = function () { o.remove(); };
      o.querySelector('form').onsubmit = function (e) { e.preventDefault(); var v = inp.value; done(); res(v); };
      o.querySelector('[data-x]').onclick = function () { done(); var e = new Error('বাতিল করা হয়েছে'); e.code = 'pw'; rej(e); };
    });
  }
  var sess = { t: '', at: 0 };
  function getTok(why) {
    if (sess.t && Date.now() - sess.at < 10 * 60000) return Promise.resolve(sess.t);
    var enc = store.get('ghTokEnc', null);
    if (!enc) { var plain = store.get('ghTok', ''); return plain ? Promise.resolve(plain) : Promise.reject(new Error('টোকেন সেট করা নেই')); }
    return askPassword(why).then(function (pw) { return decryptTok(enc, pw); }).then(function (t) { sess = { t: t, at: Date.now() }; return t; });
  }
  function repoGuess() {
    var m = location.hostname.match(/^([^.]+)\.github\.io$/i), seg = location.pathname.split('/')[1];
    return m && seg ? m[1] + '/' + seg : '';
  }
  var repoName = function () { return store.get('ghRepo', '') || repoGuess(); };
  var b64 = function (s) { return btoa(unescape(encodeURIComponent(s))); };

  function ghSetOffer(enabled, t) {
    var rp = repoName();
    if (!/^[^\/\s]+\/[^\/\s]+$/.test(rp)) return Promise.reject(new Error('রিপোজিটরির নাম পাওয়া যায়নি (যেমন: user/Repo)। অ্যাডমিন সেটআপে লিখুন।'));
    var url = 'https://api.github.com/repos/' + rp + '/contents/' + DATA_DIR + 'offer.json';
    var H = { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    var fail = function (r) {
      var m = 'GitHub ত্রুটি (' + r.status + ')';
      if (r.status === 401) m = 'টোকেন ভুল বা মেয়াদ শেষ। নতুন টোকেন বানিয়ে দিন।';
      else if (r.status === 403 || r.status === 404) m = 'অনুমতি নেই বা রিপোজিটরির নাম ভুল। টোকেনে এই রিপোর "Contents: Read and write" অনুমতি আছে কিনা দেখুন।';
      return new Error(m);
    };
    return fetch(url, { headers: H, cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return null; if (!r.ok) throw fail(r); return r.json();
    }).then(function (cur) {
      var data = { enabled: enabled, updated: new Date().toISOString(), note: enabled ? 'অফার চালু' : 'সব অফার বন্ধ' };
      var body = { message: 'Offer ' + (enabled ? 'ON' : 'OFF') + ' (from app)', content: b64(JSON.stringify(data, null, 2) + '\n') };
      if (cur && cur.sha) body.sha = cur.sha;
      return fetch(url, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify(body) }).then(function (r) {
        if (!r.ok) throw fail(r); return data;
      });
    });
  }

  /* ---- publish stock.json / discounts.json straight to GitHub ---- */
  function utf8b64(s) {
    var bytes = new TextEncoder().encode(s), bin = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  }
  function ghErr(r) {
    var m = 'GitHub ত্রুটি (' + r.status + ')';
    if (r.status === 401) m = 'টোকেন ভুল বা মেয়াদ শেষ। নতুন টোকেন বানিয়ে দিন।';
    else if (r.status === 403 || r.status === 404) m = 'অনুমতি নেই বা রিপোজিটরির নাম ভুল। টোকেনে এই রিপোর "Contents: Read and write" অনুমতি আছে কিনা দেখুন।';
    else if (r.status === 409 || r.status === 422) m = 'ফাইল আপডেট সংঘর্ষ (' + r.status + ')। আবার চেষ্টা করুন।';
    return new Error(m);
  }
  function ghPublishFile(name, text, message, t) {
    var rp = repoName();
    if (!/^[^\/\s]+\/[^\/\s]+$/.test(rp)) return Promise.reject(new Error('রিপোজিটরির নাম পাওয়া যায়নি (যেমন: user/Repo)। অ্যাডমিন সেটআপে লিখুন।'));
    var dir = DATA_DIR.replace(/\/$/, ''), base = 'https://api.github.com/repos/' + rp + '/contents/';
    var H = { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    // list the folder to get the current sha (the single-file GET refuses files > 1 MB)
    return fetch(base + dir, { headers: H, cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return null; if (!r.ok) throw ghErr(r); return r.json();
    }).then(function (list) {
      var sha = null; (Array.isArray(list) ? list : []).forEach(function (x) { if (x.name === name) sha = x.sha; });
      var body = { message: message, content: utf8b64(text) }; if (sha) body.sha = sha;
      return fetch(base + DATA_DIR + name, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify(body) });
    }).then(function (r) { if (!r.ok) throw ghErr(r); return r.json(); });
  }
  function renderPubHint() {
    var has = hasTok();
    $$('.pub').forEach(function (b) { b.disabled = false; });
    $('#pubNote').textContent = has ? '' : '⚠️ সবার জন্য প্রকাশ করতে ডেটা ট্যাবের ওপরের "অ্যাডমিন সেটআপে" একবার GitHub টোকেন বসাতে হবে। না বসালে "এই ফোনে ব্যবহার" বা ডাউনলোড ব্যবহার করুন।';
  }
  function publish(btn) {
    readRules();
    var jobs = [], day = today();
    if (D.stockDirty && D.stock) jobs.push({ name: 'stock.json', obj: D.stock, msg: 'Stock update ' + D.stock.updated + ' (from app)' });
    if (D.dirty) { D.disc.updated = day; jobs.push({ name: 'discounts.json', obj: D.disc, msg: 'Offer rules update ' + day + ' (from app)' }); }
    if (!jobs.length) { toast('প্রকাশ করার মতো কোনো পরিবর্তন নেই'); return; }
    if (!hasTok()) { renderPubHint(); var ad = $('details.adm'); if (ad) ad.open = true; toast('আগে অ্যাডমিন টোকেন সেট করুন'); $('#offerCard').scrollIntoView({ behavior: 'smooth' }); return; }
    if (!confirm('সব স্টাফের জন্য প্রকাশ করবেন?\n\n' + jobs.map(function (j) { return '• ' + j.name; }).join('\n') + '\n\n১–২ মিনিটের মধ্যে সবার ফোনে নতুন ডেটা আসবে।')) return;
    var all = $$('.pub'), old = btn.textContent; all.forEach(function (b) { b.disabled = true; });
    var chain = getTok('সবার জন্য প্রকাশ করতে পাসওয়ার্ড দিন।');
    jobs.forEach(function (j) {
      chain = chain.then(function (t) { btn.textContent = 'প্রকাশ হচ্ছে… ' + j.name; return ghPublishFile(j.name, JSON.stringify(j.obj), j.msg, t).then(function () { return t; }); });
    });
    chain = chain.then(function () { });
    chain.then(function () {
      var ps = [];
      jobs.forEach(function (j) {
        if (j.name === 'stock.json') { S.stock = j.obj; S.src.stock = 'github'; ps.push(idbDel('stock')); }
        else { S.disc = j.obj; S.src.disc = 'github'; ps.push(idbDel('discounts')); }
      });
      return Promise.all(ps);
    }).then(function () {
      build(); afterLoad(); toast('✓ প্রকাশ হয়েছে — ১–২ মিনিটে সবার ফোনে কার্যকর হবে');
    }).catch(function (e) { toast(e.message || 'প্রকাশ হয়নি'); })
      .then(function () { all.forEach(function (b) { b.disabled = false; }); btn.textContent = old; });
  }
  $$('.pub').forEach(function (b) { b.addEventListener('click', function () { publish(b); }); });

  function renderOffer() {
    var on = S.offer.enabled !== false, adm = hasTok();
    $('#offerState').innerHTML = on ? '<span class="pill ok">✅ অফার চালু</span>' : '<span class="pill off">⛔ অফার বন্ধ</span>';
    var btn = $('#offerToggle');
    btn.textContent = on ? '⛔ সব অফার বন্ধ করুন' : '✅ অফার আবার চালু করুন';
    btn.className = on ? 'danger' : 'primary';
    $('#offerHint').textContent = on
      ? 'বন্ধ করলে সব পণ্যে "নো ডিসকাউন্ট" দেখাবে (পুলও থাকবে না)। ভ্যাটসহ দাম ও অন্য সব তথ্য আগের মতোই দেখাবে।'
      : 'এখন সব পণ্যে নো ডিসকাউন্ট দেখাচ্ছে। আগের লিস্ট, পুল ও নিয়ম সংরক্ষিত আছে — চালু করলে আবার আগের মতো কাজ করবে।';
    $('#admState').textContent = adm ? '✓ অ্যাডমিন টোকেন সেভ করা আছে — এক চাপেই সবার জন্য আপডেট হবে।' : 'টোকেন নেই — "সবার জন্য" আপডেটে নিচের হাতে-করা ধাপ লাগবে।';
    $('#ghRepo').value = repoName(); $('#ghTok').value = ''; $('#ghPass').value = '';
    $('#ghTokClear').hidden = !adm; renderPubHint();
  }
  function manualSteps(enabled) {
    var rp = repoName(), data = JSON.stringify({ enabled: enabled, updated: new Date().toISOString(), note: enabled ? 'অফার চালু' : 'সব অফার বন্ধ' }, null, 2) + '\n';
    var box = $('#offerManual'); box.hidden = false;
    box.innerHTML = '<b>হাতে করার ধাপ (' + (enabled ? 'চালু' : 'বন্ধ') + '):</b><ol class="how"><li>GitHub-এ রিপো খুলুন' + (rp ? ' (<code>' + esc(rp) + '</code>)' : '') + ' → <code>' + DATA_DIR + 'offer.json</code></li>' +
      '<li>উপরে ডানে ✏️ (Edit) চাপুন</li><li><code>"enabled": ' + (!enabled) + '</code> বদলে <code>"enabled": <b>' + enabled + '</b></code> লিখুন</li><li><b>Commit changes</b> চাপুন</li></ol>' +
      '<button class="ghost" id="offerDl">⬇ offer.json ডাউনলোড</button> <span class="muted small">(ফাইল আপলোডও করা যায়)</span>';
    $('#offerDl').onclick = function () { download(data, 'offer.json'); };
  }
  $('#offerToggle').addEventListener('click', function () {
    var enable = S.offer.enabled === false;
    var msg = enable ? 'অফার আবার চালু করবেন? সব স্টাফের অ্যাপে আগের মতো ডিসকাউন্ট/পুল দেখাবে।'
      : 'সব অফার বন্ধ করবেন?\n\n• সব পণ্যে "নো ডিসকাউন্ট" দেখাবে\n• পুল দেখাবে না\n• সব স্টাফের অ্যাপে কার্যকর হবে';
    if (!confirm(msg)) return;
    if (!hasTok()) { manualSteps(enable); toast('টোকেন নেই — নিচের ধাপ অনুসরণ করুন'); return; }
    var btn = $('#offerToggle'); btn.disabled = true; btn.textContent = 'আপডেট হচ্ছে…';
    getTok('অফার ' + (enable ? 'চালু' : 'বন্ধ') + ' করতে পাসওয়ার্ড দিন।').then(function (t) { return ghSetOffer(enable, t); }).then(function (data) {
      S.offer = normOffer(data); build(); afterLoad(); $('#offerManual').hidden = true;
      toast('✓ GitHub-এ আপডেট হয়েছে — ১-২ মিনিটে সবার ফোনে কার্যকর হবে');
    }).catch(function (e) { toast(e.message || 'আপডেট হয়নি'); if (e.code !== 'pw') manualSteps(enable); })
      .then(function () { btn.disabled = false; renderOffer(); });
  });
  $('#ghSave').addEventListener('click', function () {
    var t = $('#ghTok').value.trim(), r = $('#ghRepo').value.trim(), pw = $('#ghPass').value;
    if (r) store.set('ghRepo', r);
    if (!t) { toast('রিপোর নাম সেভ হয়েছে'); renderOffer(); return; }
    if (pw.length < 8) { toast('অ্যাডমিন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের দিন'); return; }
    if (!(window.crypto && crypto.subtle)) { toast('এই ব্রাউজারে নিরাপদ সেভ চলে না — https লিংকে খুলুন'); return; }
    encryptTok(t, pw).then(function (o) {
      store.set('ghTokEnc', o); try { localStorage.removeItem('ghTok'); } catch (e) { } sess = { t: '', at: 0 };
      $('#ghPass').value = ''; toast('টোকেন পাসওয়ার্ড দিয়ে লক করে সেভ হয়েছে (শুধু এই ডিভাইসে)'); renderOffer();
    }).catch(function () { toast('সেভ হয়নি'); });
  });
  $('#ghTokClear').addEventListener('click', function () { try { localStorage.removeItem('ghTok'); localStorage.removeItem('ghTokEnc'); } catch (e) { } sess = { t: '', at: 0 }; toast('টোকেন মুছে ফেলা হয়েছে'); renderOffer(); });

  // pick up an ON/OFF change made by the manager without needing a manual reload
  function refreshOffer() {
    fetchOffer().then(function (o) {
      if (!S.stock || o.enabled === S.offer.enabled) return;
      S.offer = o; build(); afterLoad(); toast(o.enabled ? 'অফার চালু হয়েছে' : 'অফার বন্ধ করা হয়েছে');
    });
  }
  setInterval(function () { if (!document.hidden) refreshOffer(); }, 120000);

  /* ---------------- Install (PWA) ---------------- */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; renderInstall(); });
  window.addEventListener('appinstalled', function () { deferred = null; renderInstall(); });
  function renderInstall() {
    var el = $('#installBody');
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (standalone) el.innerHTML = '<p>✓ অ্যাপ ইনস্টল করা আছে।</p>';
    else if (deferred) { el.innerHTML = '<button class="primary" id="doInstall">⬇ অ্যাপ ইনস্টল করুন</button>'; $('#doInstall').onclick = function () { deferred.prompt(); deferred.userChoice.then(function () { deferred = null; renderInstall(); }); }; }
    else if (ios) el.innerHTML = '<ol class="how"><li>Safari-তে এই পেজ খুলুন (Chrome নয়)</li><li>নিচের <b>Share</b> (⬆︎) বোতামে চাপুন</li><li><b>Add to Home Screen</b> বাছুন → <b>Add</b></li></ol>';
    else el.innerHTML = '<ol class="how"><li>Chrome-এ উপরের <b>⋮</b> মেনু খুলুন</li><li><b>Install app</b> / <b>Add to Home screen</b> বাছুন</li></ol>';
  }

  /* ---------------- Boot ---------------- */
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { });
  renderInstall();
  loadData().then(function () { if (store.get('camOK', 0)) startCam(); });
  window.__app = { S: S, lookup: lookup, sc: sc };
})();
