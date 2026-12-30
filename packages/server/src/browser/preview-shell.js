// @ts-nocheck: browser script, inlined into the page as text
// The Preview shell's one inline script: sizing, session watch, render poll.
// Every request goes through get(), the one wrapper that reports X-ER-Idle.
// Frame messages are judged by the sender's window, never by its origin.
(function () {
  'use strict';
  var C = /*CONFIG*/{};
  var d = document;
  var site = encodeURIComponent(C.site);
  var ticket = C.t;
  var iframe = d.getElementById('pf');
  var box = d.getElementById('frame');
  var hold = d.getElementById('hold');
  var stage = d.getElementById('stage');
  var size = d.getElementById('size');
  var width = d.getElementById('dw');
  var rotate = d.getElementById('rotate');
  var kinds = d.querySelectorAll('button[data-kind]');
  var DEVICES = { tablet: [834, 1112], mobile: [390, 844] };
  var kind = 'desktop';
  var landscape = false;
  var custom = 0;
  var lastInput = Date.now();
  var signedOut = false;
  var polls = 0;
  var swapped = false;
  var refusedOnce = false;
  var pollTimer = null;
  var framed = window.top !== window;

  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (type) {
    window.addEventListener(type, function () { lastInput = Date.now(); }, { capture: true, passive: true });
  });

  function get(path) {
    if (signedOut) return Promise.reject(new Error('signed out'));
    var idle = String(Math.max(0, Date.now() - lastInput));
    return fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { 'X-ER-Idle': idle } })
      .then(function (res) {
        return res.text().then(function (text) {
          var body = null;
          try { body = JSON.parse(text); } catch (x) { body = null; }
          return { status: res.status, body: body };
        });
      });
  }

  function signOut() {
    if (signedOut) return;
    signedOut = true;
    clearInterval(watch);
    clearTimeout(pollTimer);
    try { window.top.location.replace('/'); } catch (x) { window.location.replace('/'); }
  }

  function refresh() {
    return get('/demo/' + site + '/ticket').then(function (r) {
      if (r.status === 401) { signOut(); return null; }
      if (r.status === 200 && r.body && typeof r.body.t === 'string') { ticket = r.body.t; return ticket; }
      return null;
    }, function () { return null; });
  }

  function reload() {
    return refresh().then(function () {
      if (signedOut) return;
      iframe.src = '/demo/' + site + '/site?t=' + encodeURIComponent(ticket);
    });
  }

  function poll() {
    if (signedOut || swapped || polls >= 46) return;
    polls++;
    get('/demo/' + site + '/render-state?t=' + encodeURIComponent(ticket)).then(function (r) {
      if (signedOut) return;
      if (r.status === 401) {
        if (refusedOnce) return;
        refusedOnce = true;
        refresh().then(function (t) { if (t && !signedOut) pollTimer = setTimeout(poll, 500); });
        return;
      }
      var state = r.body && r.body.state;
      if (state === 'pending') pollTimer = setTimeout(poll, 2000);
      else if (state === 'ready') { swapped = true; reload(); }
    }, function () { return null; });
  }

  function insidePreview(w) {
    for (var i = 0; i <= 4 && w; i++) {
      if (w === iframe.contentWindow) return true;
      if (w === w.parent) return false;
      w = w.parent;
    }
    return false;
  }

  window.addEventListener('message', function (e) {
    if (framed || signedOut) return;
    var m = e.data;
    if (!m || typeof m !== 'object' || m.er !== 'pa?' || !e.source || !insidePreview(e.source)) return;
    var held = typeof m.pa === 'string' ? m.pa.slice(0, 1000) : '';
    var asker = e.source;
    get('/demo/' + site + '/ask-ticket' + (held ? '?pa=' + encodeURIComponent(held) : '')).then(function (r) {
      if (r.status === 200 && r.body && typeof r.body.pa === 'string') asker.postMessage({ er: 'pa', pa: r.body.pa }, '*');
    }, function () { return null; });
  });

  function fmt(text, w, h, pct) {
    return text.split('{width}').join(String(w)).split('{height}').join(String(h)).split('{percent}').join(String(pct));
  }

  function fit() {
    var availW = Math.max(240, stage.clientWidth - 14);
    var availH = Math.max(240, stage.clientHeight - 34);
    var w;
    var h;
    if (kind === 'desktop') {
      w = custom || Math.round(availW);
      h = Math.max(240, Math.round(availH / Math.min(1, availW / w)));
    } else {
      var dev = DEVICES[kind];
      w = landscape ? dev[1] : dev[0];
      h = landscape ? dev[0] : dev[1];
    }
    var k = Math.min(1, availW / w, availH / h);
    box.style.width = w + 'px';
    box.style.height = h + 'px';
    box.style.transform = 'scale(' + k + ')';
    hold.style.width = Math.floor(w * k) + 'px';
    hold.style.height = Math.floor(h * k) + 'px';
    size.textContent = k < 1 ? fmt(C.scaled, w, h, Math.round(k * 100)) : fmt(C.size, w, h, 100);
  }

  function choose(next) {
    kind = next;
    landscape = false;
    for (var i = 0; i < kinds.length; i++) kinds[i].setAttribute('aria-pressed', String(kinds[i].getAttribute('data-kind') === next));
    rotate.disabled = next === 'desktop';
    fit();
  }

  for (var i = 0; i < kinds.length; i++) {
    kinds[i].addEventListener('click', function () { choose(this.getAttribute('data-kind')); });
  }
  rotate.addEventListener('click', function () { if (kind !== 'desktop') { landscape = !landscape; fit(); } });
  d.getElementById('reload').addEventListener('click', reload);
  width.addEventListener('input', function () {
    var n = Number(width.value);
    custom = Number.isInteger(n) && n >= 320 && n <= 3840 ? n : 0;
    choose('desktop');
  });
  window.addEventListener('resize', fit);
  iframe.addEventListener('load', function () {
    if (swapped || signedOut) return;
    clearTimeout(pollTimer);
    poll();
  });
  if (framed) d.getElementById('newtab').hidden = false;

  var watch = setInterval(refresh, 20000);
  d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'visible') refresh(); });
  window.addEventListener('focus', refresh);
  fit();
})();
