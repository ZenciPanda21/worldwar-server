const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const MAX_PLAYERS = 6;

// Oyun sayfasına eklenen küçük yükleyici (tarayıcıda çalışır)
const LOADER = `
<script>
(function () {
  var SERVER = location.protocol === 'file:' ? 'https://worldwar-server.onrender.com' : location.origin;
  window.WW_SERVER = SERVER;
  var ready = null;
  function say(m) { if (typeof showToast === 'function') showToast(m); }
  function load(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = res;
      s.onerror = function () { rej(new Error('Modul yuklenemedi')); };
      document.head.appendChild(s);
    });
  }
  function ensure() {
    if (window.WWMP) return Promise.resolve();
    if (!ready) {
      say('Sunucu uyandiriliyor, birkac saniye bekle...');
      ready = fetch(SERVER + '/health', { cache: 'no-store' })
        .then(function () { return load(SERVER + '/mp.js'); })
        .catch(function () { ready = null; throw new Error('Sunucuya ulasilamadi. Internetini kontrol et.'); });
    }
    return ready;
  }
  function openMP() {
    ensure().then(function () { window.WWMP.open(); }, function (e) { say(e.message); });
  }
  var yeni = document.querySelector('.mm-btn[data-tut="yeni"]');
  if (yeni && !document.querySelector('[data-tut="arkadas"]')) {
    var b = document.createElement('button');
    b.className = 'mm-btn';
    b.setAttribute('data-tut', 'arkadas');
    b.textContent = '🤝 Arkadaşlarla Oyna';
    b.onclick = openMP;
    yeni.insertAdjacentElement('afterend', b);
  }
  if (typeof TUT_STEPS !== 'undefined') {
    var i = TUT_STEPS.findIndex(function (s) { return s.target === '.mm-btn[data-tut="yeni"]'; });
    if (i >= 0 && !TUT_STEPS.some(function (s) { return s.target === '.mm-btn[data-tut="arkadas"]'; })) {
      TUT_STEPS.splice(i + 1, 0, {
        kind: 'menu',
        target: '.mm-btn[data-tut="arkadas"]',
        title: '🤝 Arkadaşlarla Oyna',
        text: 'Arkadaşlarınla aynı haritada oynamak için oda kur ya da koda katıl.'
      });
    }
  }
})();
</script>
`;

// Çok oyunculu ekran (sadece butona basınca yüklenir)
const MP_JS = `
(function () {
  'use strict';
  var SERVER = window.WW_SERVER;
  var MAX = ${MAX_PLAYERS};

  var st = document.createElement('style');
  st.textContent = '.mp-overlay{position:fixed;inset:0;background:rgba(0,0,0,.85);display:none;align-items:center;justify-content:center;z-index:4000;padding:15px;font-family:sans-serif}' +
    '.mp-overlay.show{display:flex}' +
    '.mp-box{width:100%;max-width:420px;background:#121a14;border:3px solid #d4af37;border-radius:12px;padding:20px;color:#e8d8b0;box-shadow:0 0 40px rgba(212,175,55,.3)}' +
    '.mp-head{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #3a4a3c;padding-bottom:10px;margin-bottom:15px}' +
    '.mp-head h2{margin:0;color:#d4af37;font-size:20px;font-family:Georgia,serif}' +
    '.mp-x{background:none;border:none;color:#aaa;font-size:28px;cursor:pointer}' +
    '.mp-btn{display:block;width:100%;padding:12px;margin:8px 0;border:none;border-radius:8px;font-weight:bold;font-size:15px;cursor:pointer;background:linear-gradient(90deg,#d4af37,#f1c40f);color:#000}' +
    '.mp-btn.alt{background:#2d6cdf;color:#fff}' +
    '.mp-btn.gray{background:#333;color:#ccc}' +
    '.mp-btn:disabled{background:#333;color:#777;cursor:not-allowed}' +
    '.mp-input{width:100%;padding:12px;background:#0a0f0b;border:2px solid #3a4a3c;color:#fff;border-radius:8px;font-size:20px;text-align:center;text-transform:uppercase;letter-spacing:4px;outline:none}' +
    '.mp-code{font-size:34px;font-weight:bold;letter-spacing:6px;text-align:center;color:#d4af37;margin:10px 0;font-family:monospace}' +
    '.mp-text{font-size:13px;color:#aaa;text-align:center;line-height:1.4;margin:6px 0}' +
    '.mp-list{list-style:none;padding:0;margin:10px 0}' +
    '.mp-list li{padding:8px 10px;border-bottom:1px solid #2a3a2c;display:flex;justify-content:space-between;font-size:14px}' +
    '.mp-err{color:#ff6b6b;font-size:13px;text-align:center;min-height:18px;margin-top:6px}' +
    '.mp-tag{font-size:11px;color:#9bd;margin-left:6px}';
  document.head.appendChild(st);

  var socket = null, socketReady = null, currentCode = null;
  var players = [], hostId = null, overlay = null, body = null;

  function myName() {
    try { return appSettings.name || 'Oyuncu'; } catch (e) { return 'Oyuncu'; }
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function loadIO() {
    if (window.io) return Promise.resolve(window.io);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = SERVER + '/socket.io/socket.io.js';
      s.onload = function () { res(window.io); };
      s.onerror = function () { rej(new Error('Sunucu betigi yuklenemedi')); };
      document.head.appendChild(s);
    });
  }
  function connect() {
    if (socket && socket.connected) return Promise.resolve(socket);
    if (socketReady) return socketReady;
    socketReady = loadIO().then(function (io) {
      return new Promise(function (res, rej) {
        socket = io(SERVER, { transports: ['websocket', 'polling'] });
        var fail = function () {
          try { socket.disconnect(); } catch (e) {}
          socket = null; socketReady = null;
          rej(new Error('Sunucuya baglanilamadi'));
        };
        socket.once('connect_error', fail);
        socket.once('connect', function () { socket.off('connect_error', fail); res(socket); });
        socket.on('roomUpdate', function (d) {
          if (d.code !== currentCode) return;
          players = d.players; hostId = d.host; renderRoom();
        });
        socket.on('disconnect', function () {
          socketReady = null;
          if (!currentCode) return;
          currentCode = null; players = []; hostId = null;
          if (overlay && overlay.classList.contains('show')) showMenu('Baglanti koptu, odaya yeniden katil.');
        });
      });
    });
    socketReady.catch(function () {});
    return socketReady;
  }
  function build() {
    overlay = document.createElement('div');
    overlay.id = 'mp-modal';
    overlay.className = 'mp-overlay';
    overlay.innerHTML = '<div class="mp-box"><div class="mp-head"><h2>🤝 Arkadaşlarla Oyna</h2>' +
      '<button class="mp-x" id="mp-close">×</button></div><div id="mp-body"></div></div>';
    document.body.appendChild(overlay);
    body = overlay.querySelector('#mp-body');
    overlay.querySelector('#mp-close').onclick = function () { overlay.classList.remove('show'); };
  }
  function setErr(msg) {
    var e = body.querySelector('#mp-err');
    if (e) e.textContent = msg || '';
  }
  function setBusy(msg) {
    body.innerHTML = '<p class="mp-text">' + esc(msg) + '</p>';
  }
  function showMenu(msg) {
    currentCode = null; players = []; hostId = null;
    body.innerHTML =
      '<p class="mp-text">Arkadaşlarınla aynı haritada savaşmak için oda kur ya da koda girerek katıl.</p>' +
      '<button class="mp-btn" id="mp-host">🏰 Oda Kur</button>' +
      '<button class="mp-btn alt" id="mp-join">🔑 Odaya Katıl</button>' +
      '<div class="mp-err" id="mp-err">' + esc(msg || '') + '</div>';
    body.querySelector('#mp-host').onclick = hostRoom;
    body.querySelector('#mp-join').onclick = showJoin;
  }
  function showJoin() {
    body.innerHTML =
      '<p class="mp-text">Arkadaşının verdiği 6 haneli kodu gir.</p>' +
      '<input class="mp-input" id="mp-code" maxlength="6" placeholder="------" autocomplete="off">' +
      '<button class="mp-btn" id="mp-go">Katıl</button>' +
      '<button class="mp-btn gray" id="mp-back">Geri</button>' +
      '<div class="mp-err" id="mp-err"></div>';
    body.querySelector('#mp-go').onclick = function () { joinRoom(body.querySelector('#mp-code').value); };
    body.querySelector('#mp-back').onclick = function () { showMenu(); };
  }
  function renderRoom() {
    var me = socket ? socket.id : null;
    var list = players.map(function (p) {
      var tag = p.id === me ? '<span class="mp-tag">(sen)</span>' : '';
      var crown = p.id === hostId ? '👑' : '';
      return '<li><span>' + esc(p.name) + tag + '</span><span>' + crown + '</span></li>';
    }).join('');
    body.innerHTML =
      '<p class="mp-text">Bu kodu arkadaşlarınla paylaş:</p>' +
      '<div class="mp-code">' + esc(currentCode) + '</div>' +
      '<p class="mp-text">Oyuncular (' + players.length + '/' + MAX + ')</p>' +
      '<ul class="mp-list">' + list + '</ul>' +
      '<button class="mp-btn" disabled>⚔️ Oyunu Başlat (yakında)</button>' +
      '<button class="mp-btn gray" id="mp-leave">Odadan Çık</button>' +
      '<div class="mp-err" id="mp-err"></div>';
    body.querySelector('#mp-leave').onclick = function () {
      if (socket) socket.emit('leaveRoom');
      showMenu();
    };
  }
  function hostRoom() {
    if (currentCode) return renderRoom();
    setBusy('Oda kuruluyor...');
    connect().then(function (s) {
      s.emit('createRoom', { name: myName() }, function (r) {
        if (!r || !r.ok) return showMenu((r && r.msg) || 'Oda kurulamadi');
        currentCode = r.code;
      });
    }, function (e) { showMenu(e.message); });
  }
  function joinRoom(raw) {
    var code = String(raw || '').trim().toUpperCase();
    if (code.length !== 6) return setErr('Kod 6 haneli olmali');
    setErr('Katiliniyor...');
    connect().then(function (s) {
      s.emit('joinRoom', { code: code, name: myName() }, function (r) {
        if (!r || !r.ok) return setErr((r && r.msg) || 'Katilinamadi');
        currentCode = r.code;
      });
    }, function (e) { setErr(e.message); });
  }
  function openMP() {
    if (!overlay) build();
    overlay.classList.add('show');
    if (currentCode) renderRoom(); else showMenu();
  }
  window.WWMP = { open: openMP };
})();
`;

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('ok');
  }

  if (url === '/mp.js') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*'
    });
    return res.end(MP_JS);
  }

  if (url === '/' || url === '/oyun.html') {
    return fs.readFile(path.join(__dirname, 'public', 'oyun.html'), 'utf8', (err, html) => {
      if (err) {
        res.writeHead(500);
        return res.end('Oyun dosyasi bulunamadi');
      }
      const page = html.includes('</body>')
        ? html.replace('</body>', () => LOADER + '</body>')
        : html + LOADER;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(page);
    });
  }

  res.writeHead(404);
  res.end();
});

const io = new Server(server, { cors: { origin: '*' } });
const rooms = {}; // { KOD: { host: socketId, players: [{ id, name }] } }

function cleanName(n) {
  return String(n || 'Oyuncu').trim().slice(0, 12) || 'Oyuncu';
}
function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms[code]);
  return code;
}
function broadcast(code) {
  const r = rooms[code];
  if (!r) return;
  io.to(code).emit('roomUpdate', {
    code,
    host: r.host,
    players: r.players.map(p => ({ id: p.id, name: p.name }))
  });
}
function removeFromRoom(socket) {
  for (const code of Object.keys(rooms)) {
    const r = rooms[code];
    const idx = r.players.findIndex(p => p.id === socket.id);
    if (idx === -1) continue;
    r.players.splice(idx, 1);
    socket.leave(code);
    if (r.players.length === 0) {
      delete rooms[code];
      continue;
    }
    if (r.host === socket.id) r.host = r.players[0].id;
    broadcast(code);
  }
}

io.on('connection', (socket) => {
  socket.on('createRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    removeFromRoom(socket);
    const code = makeCode();
    rooms[code] = { host: socket.id, players: [{ id: socket.id, name: cleanName(data && data.name) }] };
    socket.join(code);
    ack({ ok: true, code });
    broadcast(code);
  });

  socket.on('joinRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = String((data && data.code) || '').trim().toUpperCase();
    const r = rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda bulunamadi' });
    if (r.players.some(p => p.id === socket.id)) return ack({ ok: true, code });
    if (r.players.length >= MAX_PLAYERS) return ack({ ok: false, msg: 'Oda dolu' });
    removeFromRoom(socket);
    r.players.push({ id: socket.id, name: cleanName(data && data.name) });
    socket.join(code);
    ack({ ok: true, code });
    broadcast(code);
  });

  socket.on('leaveRoom', () => removeFromRoom(socket));
  socket.on('disconnect', () => removeFromRoom(socket));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('Sunucu calisiyor:', PORT));
