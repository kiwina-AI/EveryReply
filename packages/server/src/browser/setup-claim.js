// @ts-nocheck: browser script, inlined into the page as text
// The claim page's one inline script. It is served as
// written, with the configuration object in place of the marker, and its
// sha256 is in the page's Content-Security-Policy.
(function () {
  'use strict';
  var C = /*CONFIG*/{};
  var d = document;
  var form = d.getElementById('claim');
  var email = d.getElementById('email');
  var pw = d.getElementById('password');
  var pw2 = d.getElementById('password2');
  var show = d.getElementById('show');
  var rule = d.getElementById('rule');
  var err = d.getElementById('err');
  var submit = form.querySelector('button[type=submit]');
  var token = new URLSearchParams(location.search).get('token') || '';

  function clear() { err.textContent = ''; rule.textContent = ''; }
  [email, pw, pw2].forEach(function (f) { f.addEventListener('input', clear); });
  show.addEventListener('change', function () {
    var type = show.checked ? 'text' : 'password';
    pw.type = type;
    pw2.type = type;
  });

  function answer(res) {
    return res.text().then(function (text) {
      var body = null;
      try { body = JSON.parse(text); } catch (x) { body = null; }
      return { ok: res.ok, body: body };
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clear();
    if (pw.value !== pw2.value) { err.textContent = C.mismatch; pw2.focus(); return; }
    submit.disabled = true;
    fetch('/api/setup', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, email: email.value, password: pw.value }),
    }).then(answer).then(function (r) {
      if (r.ok) { location.href = '/'; return; }
      submit.disabled = false;
      var b = r.body || {};
      err.textContent = typeof b.error === 'string' && b.error ? b.error : C.generic;
      if (typeof b.rules === 'string' && b.rules) rule.textContent = C.rule.split('{rules}').join(b.rules);
    }, function () {
      submit.disabled = false;
      err.textContent = C.network;
    });
  });

  var buttons = d.querySelectorAll('[data-provider]');
  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener('click', function () {
      var id = this.getAttribute('data-provider');
      location.href = '/sso/' + encodeURIComponent(id) + '/start?mode=signup&token=' + encodeURIComponent(token);
    });
  }
})();
