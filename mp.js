(function () {
  'use strict';

  var SERVER = window.WW_SERVER || location.origin;
  var W = 200, H = 70;
  var socket = null, connecting = null;
  var room = null, game = null, mySlot = null, selected = 0, ticker = null;
  var root, menuEl, lobbyEl, gameEl, canvas, ctx, msgEl;

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function myName() {
    try { return appSettings.name || 'Oyuncu'; } catch (e) { return 'Oyuncu'; }
  }
  function msg(t) { if (msgEl) msgEl.textContent = t || ''; }
  function flash(t) { var l = document.getElementById('mp-log'); if (l) l.textContent = t || ''; }

  function addCss() {
    var st = document.createElement('style');
    st.textContent = [
      '#mp-root{position:fixed;inset:0;z-index:5000;background:rgba(0,0,0,.92);display:none;font-family:sans-serif;color:#e8d8b0;user-select:none}',
      '#mp-root.show{display:block}',
      '.mp-screen{position:absolute;inset:0;display:none}',
      '.mp-screen.show{display:flex}',
      '.mp-card{margin:auto;width:min(440px,94%);max-height:94%;overflow:auto;background:#121a14;border:3px solid #d4af37;border-radius:12px;padding:18px;box-sizing:border-box}',
      '.mp-card h2{margin:0 0 10px;color:#d4af37;font-family:Georgia,serif;font-size:20px}',
      '.mp-btn{display:block;width:100%;padding:12px;margin:8px 0;border:none;border-radius:8px;font-weight:bold;font-size:15px;background:linear-gradient(90deg,#d4af37,#f1c40f);color:#000}',
      '.mp-btn.alt{background:#2d6cdf;color:#fff}',
      '.mp-btn.gray{background:#444;color:#eee}',
      '.mp-btn.red{background:#c0392b;color:#fff}',
      '.mp-btn:disabled{background:#333;color:#777}',
      '.mp-in{width:100%;padding:12px;background:#0a0f0b;border:2px solid #3a4a3c;color:#fff;border-radius:8px;font-size:18px;text-align:center;letter-spacing:4px;text-transform:uppercase;box-sizing:border-box}',
      '.mp-code{font-size:34px;font-weight:bold;letter-spacing:6px;text-align:center;color:#d4af37;margin:8px 0;font-family:monospace}',
      '.mp-row{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:6px 0;font-size:14px}',
      '.mp-sel{background:#0a0f0b;color:#fff;border:1px solid #556b58;border-radius:6px;padding:6px}',
      '.mp-list{list-style:none;padding:0;margin:8px 0}',
      '.mp-list li{padding:6px 0;border-bottom:1px solid #2a3a2c;font-size:14px}',
      '.mp-msg{min-height:18px;color:#ff8a8a;font-size:13px;text-align:center;margin-top:6px}',
      '#mp-game{background:#050a06}',
      '#mp-top{position:absolute;left:0;right:0;top:0;height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 10px;background:rgba(18,26,20,.95);font-size:13px;border-bottom:2px solid #3a4a3c;box-sizing:border-box}',
      '#mp-canvas{position:absolute;left:0;right:0;top:44px;bottom:170px;width:100%;height:calc(100% - 214px);display:block;touch-action:none}',
      '#mp-bottom{position:absolute;left:0;right:0;bottom:0;height:170px;background:rgba(18,26,20,.97);border-top:2px solid #3a4a3c;padding:8px 10px;box-sizing:border-box;overflow:auto}',
      '#mp-log{font-size:11px;color:#aaa;min-height:16px;margin-bottom:4px}',
      '.mp-btns{display:flex;flex-wrap:wrap;gap:6px}',
      '.mp-btns button{flex:1 1 30%;padding:9px 4px;border:none;border-radius:6px;font-weight:bold;font-size:12px;background:#2d6cdf;color:#fff}',
      '.mp-btns button.red{background:#c0392b}',
      '.mp-btns button.green{background:#2fa35b}',
      '.mp-btns button.gray{background:#555}',
      '.mp-btns button:disabled{background:#333;color:#777}'
    ].join('');
    document.head.appendChild(st);
  }

  function build() {
    addCss();
    root = document.createElement('div');
    root.id = 'mp-root';
    root.innerHTML =
      '<div class="mp-screen" id="mp-menu"><div class="mp-card"><h2>🤝 Arkadaşlarla Oyna</h2>' +
        '<p style="font-size:13px;color:#aaa">Oda kur ya da arkadaşının kodunu gir.</p>' +
        '<button class="mp-btn" id="mp-b-host">🏰 Oda Kur</button>' +
        '<button class="mp-btn alt" id="mp-b-join">🔑 Odaya Katıl</button>' +
        '<button class="mp-btn gray" id="mp-b-close">Kapat</button>' +
        '<div class="mp-msg" id="mp-msg-menu"></div></div></div>' +
      '<div class="mp-screen" id="mp-lobby"><div class="mp-card" id="mp-lobby-card"></div></div>' +
      '<div class="mp-screen" id="mp-game"><div id="mp-top"></div><canvas id="mp-canvas"></canvas>' +
        '<div id="mp-bottom"><div id="mp-log"></div><div id="mp-actions"></div></div></div>';
    (document.getElementById('rotate-wrapper') || document.body).appendChild(root);

    menuEl = root.querySelector('#mp-menu');
    lobbyEl = root.querySelector('#mp-lobby');
    gameEl = root.querySelector('#mp-game');
    canvas = root.querySelector('#mp-canvas');
    ctx = canvas.getContext('2d');

    root.querySelector('#mp-b-host').onclick = host;
    root.querySelector('#mp-b-join').onclick = showJoin;
    root.querySelector('#mp-b-close').onclick = function () { root.classList.remove('show'); };
    canvas.addEventListener('pointerup', onTap);
    window.addEventListener('resize', function () { if (game) showGame(); });
  }

  function screen(which) {
    [menuEl, lobbyEl, gameEl].forEach(function (el) { el.classList.remove('show'); });
    which.classList.add('show');
  }

  function showMenu() {
    screen(menuEl);
    msgEl = menuEl.querySelector('#mp-msg-menu');
    msg('');
  }

  function showJoin() {
    screen(lobbyEl);
    lobbyEl.querySelector('#mp-lobby-card').innerHTML =
      '<h2>🔑 Odaya Katıl</h2>' +
      '<p style="font-size:13px;color:#aaa">Arkadaşının verdiği 6 haneli kodu gir.</p>' +
      '<input class="mp-in" id="mp-code" maxlength="6" autocomplete="off">' +
      '<button class="mp-btn" id="mp-go">Katıl</button>' +
      '<button class="mp-btn gray" id="mp-back">Geri</button>' +
      '<div class="mp-msg" id="mp-msg"></div>';
    msgEl = lobbyEl.querySelector('#mp-msg');
    lobbyEl.querySelector('#mp-go').onclick = function () {
      join(lobbyEl.querySelector('#mp-code').value);
    };
    lobbyEl.querySelector('#mp-back').onclick = showMenu;
  }

  function loadIO() {
    if (window.io) return Promise.resolve(window.io);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = SERVER + '/socket.io/socket.io.js';
      s.onload = function () { res(window.io); };
      s.onerror = function () { rej(new Error('Sunucu betiği yüklenemedi')); };
      document.head.appendChild(s);
    });
  }

  function connect() {
    if (socket && socket.connected) return Promise.resolve(socket);
    if (connecting) return connecting;
    connecting = loadIO().then(function (io) {
      return new Promise(function (res, rej) {
        if (socket) socket.disconnect();
        socket = io(SERVER, { transports: ['websocket', 'polling'] });
        socket.once('connect', function () { res(socket); });
        socket.once('connect_error', function () { rej(new Error('Sunucuya bağlanılamadı')); });
        socket.on('roomUpdate', onRoom);
        socket.on('gameState', onGame);
        socket.on('disconnect', function () { connecting = null; msg('Bağlantı koptu'); });
      });
    }).then(function (s) {
      connecting = null;
      return s;
    }, function (e) {
      connecting = null;
      throw e;
    });
    return connecting;
  }

  function host() {
    msg('Oda kuruluyor...');
    connect().then(function (s) {
      s.emit('createRoom', { name: myName() }, function (r) {
        if (!r || !r.ok) return msg((r && r.msg) || 'Oda kurulamadı');
        msg('');
      });
    }, function (e) { msg(e.message); });
  }

  function join(raw) {
    var code = String(raw || '').trim().toUpperCase();
    if (code.length !== 6) return msg('Kod 6 haneli olmalı');
    msg('Katılınıyor...');
    connect().then(function (s) {
      s.emit('joinRoom', { code: code, name: myName() }, function (r) {
        if (!r || !r.ok) return msg((r && r.msg) || 'Katılınamadı');
      });
    }, function (e) { msg(e.message); });
  }

  function botOptions(cur) {
    var h = '';
    for (var i = 0; i <= 10; i++) h += '<option value="' + i + '"' + (i === cur ? ' selected' : '') + '>' + i + '</option>';
    return h;
  }
  function diffOptions(cur) {
    var list = [['easy', 'Kolay'], ['medium', 'Orta'], ['hard', 'Zor']];
    return list.map(function (x) {
      return '<option value="' + x[0] + '"' + (x[0] === cur ? ' selected' : '') + '>' + x[1] + '</option>';
    }).join('');
  }

  function showLobby() {
    screen(lobbyEl);
    var card = lobbyEl.querySelector('#mp-lobby-card');
    var isHost = socket && room.host === socket.id;
    var total = room.players.length + room.bots;
    var list = room.players.map(function (p) {
      var tags = (p.id === room.host ? ' 👑' : '') + (socket && p.id === socket.id ? ' (sen)' : '');
      return '<li>' + esc(p.name) + tags + '</li>';
    }).join('');

    card.innerHTML =
      '<h2>🏰 Oda Lobisi</h2>' +
      '<p style="font-size:13px;color:#aaa;margin:0">Bu kodu arkadaşlarınla paylaş:</p>' +
      '<div class="mp-code">' + esc(room.code) + '</div>' +
      '<ul class="mp-list">' + list + '</ul>' +
      '<p style="font-size:13px;color:#aaa">İnsan: ' + room.players.length + ' · Bot: ' + room.bots + '</p>' +
      (isHost
        ? '<div class="mp-row"><span>Bot sayısı (0-10)</span><select class="mp-sel" id="mp-bots">' + botOptions(room.bots) + '</select></div>' +
          '<div class="mp-row"><span>Bot zorluğu</span><select class="mp-sel" id="mp-diff">' + diffOptions(room.diff) + '</select></div>' +
          '<button class="mp-btn" id="mp-start"' + (total < 2 ? ' disabled' : '') + '>⚔️ Oyunu Başlat</button>'
        : '<p style="font-size:13px;color:#aaa;text-align:center">Kurucunun oyunu başlatması bekleniyor...</p>') +
      '<button class="mp-btn red" id="mp-leave">Odadan Çık</button>' +
      '<div class="mp-msg" id="mp-msg"></div>';

    msgEl = card.querySelector('#mp-msg');
    card.querySelector('#mp-leave').onclick = leave;

    if (isHost) {
      var sync = function () {
        socket.emit('setBots', {
          bots: Number(card.querySelector('#mp-bots').value),
          diff: card.querySelector('#mp-diff').value
        });
      };
      card.querySelector('#mp-bots').onchange = sync;
      card.querySelector('#mp-diff').onchange = sync;
      card.querySelector('#mp-start').onclick = function () {
        socket.emit('startGame', function (r) {
          if (!r || !r.ok) msg((r && r.msg) || 'Başlatılamadı');
        });
      };
    }
  }

  function onRoom(d) {
    room = d;
    if (!game) {
      if (!root) build();
      root.classList.add('show');
      showLobby();
    }
  }

  function findMySlot() {
    if (!socket || !game) return null;
    var found = null;
    Object.keys(game.players).forEach(function (s) {
      if (game.players[s].socketId === socket.id) found = Number(s);
    });
    return found;
  }

  function onGame(d) {
    var prev = game;
    game = d;
    mySlot = findMySlot();
    if (!prev || prev.over) selected = mySlot || 0;
    if (!root) build();
    root.classList.add('show');
    var last = game.log && game.log.length ? game.log[game.log.length - 1] : '';
    showGame(last);
  }

  function showGame(lastLog) {
    screen(gameEl);
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    if (lastLog !== undefined) flash(lastLog);
    draw();
    renderBar();
    renderActions();
    if (!ticker) ticker = setInterval(renderBar, 250);
  }

  function landPct() {
    if (mySlot == null) return 0;
    var grp = game.group[mySlot], mine = 0, total = 0;
    for (var i = 1; i < game.counts.length; i++) {
      total += game.counts[i];
      if (i === mySlot || (grp && game.group[i] === grp)) mine += game.counts[i];
    }
    return total ? Math.floor(100 * mine / total) : 0;
  }

  function renderBar() {
    if (!game) return;
    var secs = game.deadline ? Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000)) : 0;
    var curP = game.current != null ? game.players[game.current] : null;
    var turnTxt = game.over ? 'Oyun bitti'
      : (game.current === mySlot ? '🟢 Senin sıran' : '⏳ Sıra: ' + (curP ? curP.name : '-'));
    var timer = (!game.over && game.current === mySlot) ? '⏱ ' + secs + 's' : '';
    document.getElementById('mp-top').innerHTML =
      '<span>Tur ' + game.turn + '</span>' +
      '<span>' + esc(turnTxt) + '</span>' +
      '<span>' + timer + ' %' + landPct() + '</span>';
  }

  function colorOf(o) {
    if (o === mySlot) return '#ff0033';
    if (game.players[o]) return 'hsl(' + ((o * 137.508) % 360) + ',75%,55%)';
    return '#b8b09a';
  }

  function draw() {
    if (!game || !ctx) return;
    var cw = canvas.width, ch = canvas.height;
    var cell = Math.min(cw / W, ch / H);
    var ox = (cw - W * cell) / 2, oy = (ch - H * cell) / 2;
    ctx.fillStyle = '#8fd3f2';
    ctx.fillRect(0, 0, cw, ch);
    var sz = Math.ceil(cell);
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var o = game.grid[y * W + x];
        if (!o) continue;
        ctx.fillStyle = o === selected ? '#ffffff' : colorOf(o);
        ctx.fillRect(ox + x * cell, oy + y * cell, sz, sz);
      }
    }
  }

  function onTap(e) {
    if (!game || game.over) return;
    var rect = canvas.getBoundingClientRect();
    var cell = Math.min(canvas.width / W, canvas.height / H);
    var ox = (canvas.width - W * cell) / 2, oy = (canvas.height - H * cell) / 2;
    var x = Math.floor((e.clientX - rect.left - ox) / cell);
    var y = Math.floor((e.clientY - rect.top - oy) / cell);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    var owner = game.grid[y * W + x];
    if (!owner) return flash('Okyanus seçildi');
    selected = owner;
    draw();
    renderActions();
  }

  function send(type, to, k) {
    if (!socket) return;
    socket.emit('action', { type: type, to: to, k: k }, function (r) {
      if (!r || !r.ok) flash((r && r.msg) || 'Hamle reddedildi');
    });
  }

  function renderActions() {
    if (!game) return;
    var box = document.getElementById('mp-actions');

    if (game.over) {
      var w = game.winner != null
        ? (game.players[game.winner] ? game.players[game.winner].name : game.names[game.winner])
        : null;
      box.innerHTML =
        '<p style="text-align:center;margin:4px 0">' + (w ? '🏆 Kazanan: ' + esc(w) : 'Kimse kalmadı') + '</p>' +
        '<div class="mp-btns"><button class="red" id="mp-x">Odadan Çık</button></div>';
      box.querySelector('#mp-x').onclick = leave;
      return;
    }

    var myTurn = game.current === mySlot;
    var my = mySlot != null ? game.counts[mySlot] : 0;
    var sel = selected || 0;
    var selName = sel
      ? game.names[sel] + (game.players[sel] ? ' (' + game.players[sel].name + ')' : '')
      : 'Bir ülke seç';
    var half = Math.max(1, Math.floor(my / 2));
    var canAtk = myTurn && sel && sel !== mySlot && game.counts[sel] > 0 && my > 0;
    var canAll = myTurn && sel && sel !== mySlot;

    box.innerHTML =
      '<div class="mp-row"><span>' + esc(selName) + '</span><span>' + (sel ? 'kare ' + game.counts[sel] : '') + '</span></div>' +
      '<div class="mp-row"><span>Kare</span>' +
        '<input type="range" id="mp-k" min="1" max="' + Math.max(1, my) + '" value="' + half + '" style="flex:1">' +
        '<span id="mp-kv">' + half + '</span></div>' +
      '<div class="mp-btns">' +
        '<button class="red" id="mp-atk"' + (canAtk ? '' : ' disabled') + '>⚔ Saldır</button>' +
        '<button class="green" id="mp-up"' + (myTurn ? '' : ' disabled') + '>⚓ Yükselt</button>' +
        '<button id="mp-all"' + (canAll ? '' : ' disabled') + '>🤝 İttifak</button>' +
        '<button class="gray" id="mp-pass"' + (myTurn ? '' : ' disabled') + '>⏭ Geç</button>' +
        '<button class="red" id="mp-x">Çık</button>' +
      '</div>';

    var k = box.querySelector('#mp-k');
    k.oninput = function () { box.querySelector('#mp-kv').textContent = k.value; };
    box.querySelector('#mp-atk').onclick = function () { send('attack', sel, Number(k.value)); };
    box.querySelector('#mp-up').onclick = function () { send('upgrade', 0, 0); };
    box.querySelector('#mp-all').onclick = function () { send('alliance', sel, 0); };
    box.querySelector('#mp-pass').onclick = function () { send('pass', 0, 0); };
    box.querySelector('#mp-x').onclick = leave;
  }

  function leave() {
    if (socket) socket.emit('leaveRoom');
    room = null; game = null; mySlot = null; selected = 0;
    if (ticker) { clearInterval(ticker); ticker = null; }
    showMenu();
  }

  function open() {
    if (!root) build();
    root.classList.add('show');
    if (game && !game.over) return showGame();
    if (room) return showLobby();
    showMenu();
  }

  window.WWMP = { open: open };
})();
