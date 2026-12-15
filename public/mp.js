(function () {
  'use strict';

  var SERVER = window.WW_SERVER || location.origin;
  var W = 200, H = 70;

  var socket = null, connecting = null;
  var room = null, game = null, mySlot = null, selected = 0;
  var lastSlot = null, wasMyTurn = false, pendingCenter = false;
  var root, ov, gm, canvas, ctx;
  var dpr = 1, cw = 0, ch = 0, fit = 4, vs = 4, vx = 0, vy = 0, dirty = true;
  var ptrs = {}, startPt = null, didMove = false, lastDist = 0;
  var setupCols = null;

  var CSS = [
    '#mpx{position:absolute;inset:0;z-index:5000;display:none;background:#050a06;font-family:sans-serif;color:#222;user-select:none;overflow:hidden}',
    '#mpx.show{display:block}',
    '#mpx-ov{position:absolute;inset:0;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.85);backdrop-filter:blur(6px);z-index:20}',
    '#mpx-ov.show{display:flex}',
    '#mpx-gm{position:absolute;inset:0;display:none}',
    '#mpx-gm.show{display:block}',
    '#mpx-cv{position:absolute;inset:0;width:100%;height:100%;touch-action:none;display:block}',
    '#mpx-hud{position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;gap:6px;padding:6px;font-size:12px;z-index:10;pointer-events:none}',
    '.chip{background:rgba(255,255,255,.92);border-radius:8px;padding:5px 10px;box-shadow:0 2px 6px rgba(0,0,0,.25);font-weight:600;color:#222;pointer-events:auto}',
    '.chip.pes{background:#c0392b;color:#fff;cursor:pointer}',
    '#mpx-log{position:absolute;top:50px;left:6px;right:6px;font-size:11px;pointer-events:none;z-index:10}',
    '#mpx-log div{background:rgba(0,0,0,.65);color:#fff;border-radius:6px;padding:3px 8px;display:inline-block;max-width:100%}',
    '#mpx-panel{position:absolute;left:0;right:0;bottom:0;background:rgba(255,255,255,.97);border-radius:14px 14px 0 0;padding:8px 12px 10px;box-shadow:0 -3px 12px rgba(0,0,0,.3);z-index:10;color:#222;max-height:45%;overflow:auto}',
    '#mpx-panel:empty{display:none}',
    '#mpx-panel h3{margin:0 0 2px;font-size:13px}',
    '.meta{font-size:11px;color:#555;margin-bottom:5px;line-height:1.3}',
    '.mrow{display:flex;align-items:center;gap:8px;font-size:11px;margin:4px 0}',
    '.mrow input{flex:1}',
    '.btns{display:flex;flex-wrap:wrap;gap:6px}',
    'button.game-btn{border:0;border-radius:8px;padding:7px 11px;font-size:12px;background:#2d6cdf;color:#fff;font-weight:600;cursor:pointer}',
    'button.game-btn:disabled{background:#bbb;cursor:not-allowed}',
    'button.game-btn.red{background:#d64545}',
    'button.game-btn.green{background:#2fa35b}',
    'button.game-btn.gray{background:#6c757d}',
    '.card{background:linear-gradient(180deg,#1c2a1e,#0d150e);border:3px solid #d4af37;border-radius:16px;padding:22px;width:100%;max-width:380px;text-align:center;color:#fff;max-height:94%;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.7)}',
    '.card h2{margin:0 0 10px;color:#d4af37;font-family:Georgia,serif}',
    '.card p{font-size:14px;color:#aaa;margin:6px 0}',
    '.big-country{font-size:28px;font-weight:bold;color:#d4af37;margin:10px 0;text-shadow:0 0 10px rgba(212,175,55,.3)}',
    '.start-btn{width:100%;background:linear-gradient(90deg,#d4af37,#f1c40f);color:#000;padding:13px;border-radius:8px;border:none;font-weight:bold;font-size:15px;cursor:pointer;margin:6px 0}',
    '.start-btn:disabled{background:#333;color:#777;cursor:not-allowed}',
    '.blue-btn{background:#2d6cdf;color:#fff;padding:12px;border-radius:8px;border:none;font-weight:bold;font-size:15px;cursor:pointer;margin:6px 0}',
    '.blue-btn:disabled{background:#333;color:#777}',
    '.ghost{width:100%;background:transparent;color:#bbb;border:2px solid #444;padding:10px;border-radius:8px;cursor:pointer;margin:6px 0}',
    '.bot-row{display:flex;gap:5px;flex-wrap:wrap;justify-content:center;margin:6px 0 12px}',
    '.bc-btn{flex:1;min-width:34px;padding:9px 4px;background:#0a0f0b;border:2px solid #3a4a3c;color:#e8d8b0;border-radius:6px;font-size:13px;font-weight:bold;cursor:pointer}',
    '.bc-btn.active{background:#d4af37;color:#000;border-color:#d4af37}',
    '.bc-btn:disabled{opacity:.6}',
    '.code-in{width:100%;padding:12px;background:#0a0f0b;border:2px solid #3a4a3c;color:#fff;border-radius:8px;font-size:20px;text-align:center;letter-spacing:4px;text-transform:uppercase;box-sizing:border-box}',
    '.mp-code{font-size:34px;font-weight:bold;letter-spacing:6px;color:#d4af37;margin:8px 0;font-family:monospace}',
    '.plist{list-style:none;padding:0;margin:8px 0;text-align:left}',
    '.plist li{padding:6px 0;border-bottom:1px solid #2a3a2c;font-size:14px;color:#ddd}',
    '.err{color:#ff8a8a;font-size:13px;min-height:18px;margin-top:6px}',
    '.lbl{font-size:13px;color:#aaa;margin:8px 0 2px}',
    '.red-t{color:#d64545;font-weight:bold}'
  ].join('');

  /* ---------- YARDIMCILAR ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function settings() {
    try { return JSON.parse(localStorage.getItem('hs_settings_v4')) || {}; } catch (e) { return {}; }
  }
  function myName() { return settings().name || 'Oyuncu'; }
  function theme() {
    var st = getComputedStyle(document.body);
    return {
      sea: st.getPropertyValue('--map-sea').trim() || '#a8dbf5',
      shallow: st.getPropertyValue('--map-shallow').trim() || '#d1ecfa'
    };
  }
  function landColor(id) {
    var hue = ((id - 1) * 137.508) % 360;
    if (hue >= 180 && hue <= 260) hue = (hue + 120) % 360;
    return 'hsl(' + hue + ', 75%, 55%)';
  }
  function gridSrc() {
    return (typeof gridBase !== 'undefined' && gridBase) ? gridBase : null;
  }
  function currentSrc() {
    return game ? game.grid : gridSrc();
  }
  function setupColors() {
    var n = (room && room.names) ? room.names.length : 0;
    if (!setupCols || setupCols.length !== n) {
      setupCols = [''];
      for (var c = 1; c < n; c++) setupCols.push(landColor(c));
    }
    return setupCols;
  }
  function perks() {
    var P = {};
    try { P = JSON.parse(localStorage.getItem('hs_purchased_v4')) || {}; } catch (e) {}
    var rr = 0;
    for (var i = 1; i <= 5; i++) if (P['reroll' + i] && i > rr) rr = i;
    return {
      navy: P.navy5 ? 5 : P.navy4 ? 4 : P.navy3 ? 3 : P.navy2 ? 2 : P.navy1 ? 1 : 0,
      rerollMax: rr,
      luck1: !!P.luck1,
      commando: !!P.commando,
      fortress: !!P.fortress,
      blitz: !!P.blitz,
      medic: !!P.medic,
      cheat1: !!P.cheat1,
      god1: !!P.god1,
      vet1: !!P.vet1
    };
  }
  function me() {
    if (!room || !socket) return {};
    for (var i = 0; i < room.players.length; i++) {
      if (room.players[i].id === socket.id) return room.players[i];
    }
    return {};
  }

  /* ---------- KURULUM ---------- */
  function build() {
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    root = document.createElement('div');
    root.id = 'mpx';
    root.innerHTML =
      '<div id="mpx-ov"></div>' +
      '<div id="mpx-gm">' +
        '<canvas id="mpx-cv"></canvas>' +
        '<div id="mpx-hud"><div class="chip" id="mpx-h1"></div><div class="chip" id="mpx-h2"></div>' +
        '<div class="chip pes" id="mpx-pes">🏳️ Çık</div></div>' +
        '<div id="mpx-log"></div>' +
        '<div id="mpx-panel"></div>' +
      '</div>';
    (document.getElementById('rotate-wrapper') || document.body).appendChild(root);

    ov = root.querySelector('#mpx-ov');
    gm = root.querySelector('#mpx-gm');
    canvas = root.querySelector('#mpx-cv');
    ctx = canvas.getContext('2d');

    root.querySelector('#mpx-pes').onclick = leave;
    var panel = root.querySelector('#mpx-panel');
    panel.addEventListener('click', onPanelClick);
    panel.addEventListener('input', onPanelInput);

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    window.addEventListener('resize', function () {
      if (gm.classList.contains('show')) { sizeCanvas(); dirty = true; }
    });

    (function loop() {
      if (dirty && gm.classList.contains('show')) draw();
      requestAnimationFrame(loop);
    })();

    setInterval(function () {
      if (gm.classList.contains('show')) renderHud();
    }, 250);
  }

  function show() { root.classList.add('show'); }
  function openOv(html) { gm.classList.remove('show'); ov.innerHTML = html; ov.classList.add('show'); }
  function setOv(html) { ov.innerHTML = html; ov.classList.add('show'); }
  function closeOv() { ov.classList.remove('show'); ov.innerHTML = ''; }
  function setErr(t) {
    var e = ov.querySelector('.err');
    if (e) e.textContent = t || '';
  }
  function flash(t) {
    var l = document.getElementById('mpx-log');
    if (l) l.innerHTML = '<div>' + esc(t) + '</div>';
  }

  /* ---------- MENÜ ---------- */
  function showMenu() {
    openOv(
      '<div class="card"><h2>🤝 Arkadaşlarla Oyna</h2>' +
      '<p>Oda kur ya da arkadaşının kodunu gir.</p>' +
      '<button class="start-btn" id="b-host">🏰 Oda Kur</button>' +
      '<button class="blue-btn" id="b-join" style="width:100%">🔑 Odaya Katıl</button>' +
      '<button class="ghost" id="b-close">Kapat</button>' +
      '<div class="err"></div></div>'
    );
    ov.querySelector('#b-host').onclick = host;
    ov.querySelector('#b-join').onclick = showJoin;
    ov.querySelector('#b-close').onclick = function () { root.classList.remove('show'); };
  }

  function showJoin() {
    openOv(
      '<div class="card"><h2>🔑 Odaya Katıl</h2>' +
      '<p>Arkadaşının verdiği 6 haneli kodu gir.</p>' +
      '<input class="code-in" id="j-code" maxlength="6" autocomplete="off">' +
      '<button class="start-btn" id="j-go">Katıl</button>' +
      '<button class="ghost" id="j-back">Geri</button>' +
      '<div class="err"></div></div>'
    );
    ov.querySelector('#j-go').onclick = function () { join(ov.querySelector('#j-code').value); };
    ov.querySelector('#j-back').onclick = showMenu;
  }

  /* ---------- BAĞLANTI ---------- */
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
        socket.on('disconnect', function () { setErr('Bağlantı koptu'); });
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
    setErr('Oda kuruluyor...');
    connect().then(function (s) {
      s.emit('createRoom', { name: myName(), perks: perks() }, function (r) {
        if (!r || !r.ok) setErr((r && r.msg) || 'Oda kurulamadı');
      });
    }, function (e) { setErr(e.message); });
  }

  function join(raw) {
    var code = String(raw || '').trim().toUpperCase();
    if (code.length !== 6) return setErr('Kod 6 haneli olmalı');
    setErr('Katılınıyor...');
    connect().then(function (s) {
      s.emit('joinRoom', { code: code, name: myName(), perks: perks() }, function (r) {
        if (!r || !r.ok) setErr((r && r.msg) || 'Katılınamadı');
      });
    }, function (e) { setErr(e.message); });
  }

  /* ---------- LOBİ ---------- */
  function showLobby() {
    var isHost = socket && room.host === socket.id;
    var total = room.players.length + room.bots;
    var list = room.players.map(function (p) {
      return '<li>' + esc(p.name) + (p.id === room.host ? ' 👑' : '') + (p.id === socket.id ? ' (sen)' : '') + '</li>';
    }).join('');

    var bots = '';
    for (var i = 0; i <= 10; i++) {
      bots += '<button class="bc-btn' + (i === room.bots ? ' active' : '') + '" data-bots="' + i + '"' + (isHost ? '' : ' disabled') + '>' + i + '</button>';
    }
    var diffs = [['easy', 'Kolay'], ['medium', 'Orta'], ['hard', 'Zor']].map(function (x) {
      return '<button class="bc-btn' + (x[0] === room.diff ? ' active' : '') + '" data-diff="' + x[0] + '"' + (isHost ? '' : ' disabled') + '>' + x[1] + '</button>';
    }).join('');

    setOv(
      '<div class="card"><h2>🏰 Oda Lobisi</h2>' +
      '<p>Bu kodu arkadaşlarınla paylaş:</p>' +
      '<div class="mp-code">' + esc(room.code) + '</div>' +
      '<ul class="plist">' + list + '</ul>' +
      (isHost
        ? '<p class="lbl">Bot sayısı (0–10)</p><div class="bot-row">' + bots + '</div>' +
          '<p class="lbl">Bot zorluğu</p><div class="bot-row">' + diffs + '</div>' +
          '<button class="start-btn" id="l-start"' + (total < 2 ? ' disabled' : '') + '>⚔️ Oyunu Başlat</button>'
        : '<p>Kurucunun oyunu başlatması bekleniyor...</p>') +
      '<button class="ghost" id="l-leave">Odadan Çık</button>' +
      '<div class="err"></div></div>'
    );

    ov.querySelector('#l-leave').onclick = leave;
    if (isHost) {
      ov.querySelectorAll('[data-bots]').forEach(function (b) {
        b.onclick = function () {
          socket.emit('setBots', { bots: Number(b.getAttribute('data-bots')), diff: room.diff });
        };
      });
      ov.querySelectorAll('[data-diff]').forEach(function (b) {
        b.onclick = function () {
          socket.emit('setBots', { bots: room.bots, diff: b.getAttribute('data-diff') });
        };
      });
      ov.querySelector('#l-start').onclick = function () {
        socket.emit('startGame', function (r) {
          if (!r || !r.ok) setErr((r && r.msg) || 'Başlatılamadı');
        });
      };
    }
  }

  /* ---------- ÜLKE SEÇİMİ (çevrimdışıdaki gibi) ---------- */
  function actSetup(type) {
    if (!socket) return;
    socket.emit('setupAction', { type: type }, function (r) {
      if (!r || !r.ok) setErr((r && r.msg) || 'Olmadı');
    });
  }

  function showSetup() {
    gm.classList.add('show');
    sizeCanvas();
    var m = me();
    var name = (room.names && m.slot != null) ? room.names[m.slot] : '-';
    var rows = room.players.map(function (p) {
      return '<li>' + esc(p.name) + (p.id === socket.id ? ' (sen)' : '') +
             ' — ' + (p.ready ? '✅ hazır' : '⏳ bekliyor') + '</li>';
    }).join('');
    var rr = m.rerolls || 0;

    setOv(
      '<div class="card"><h2>📍 Rastgele Ülken</h2>' +
      '<div class="big-country">' + esc(name || '-') + '</div>' +
      (m.ready
        ? '<p>Diğer oyuncular bekleniyor...</p>'
        : '<p>Kalan Değiştirme Hakkı: <b class="red-t">' + rr + '</b></p>' +
          '<div style="display:flex;gap:10px;margin-top:12px">' +
          '<button class="blue-btn" id="s-re" style="flex:1"' + (rr > 0 ? '' : ' disabled') + '>🎲 Değiştir</button>' +
          '<button class="start-btn" id="s-ok" style="flex:1;margin:0">✅ Başla</button></div>') +
      '<ul class="plist">' + rows + '</ul>' +
      '<button class="ghost" id="s-leave">Odadan Çık</button>' +
      '<div class="err"></div></div>'
    );

    var re = ov.querySelector('#s-re');
    if (re) re.onclick = function () { actSetup('reroll'); };
    var ok = ov.querySelector('#s-ok');
    if (ok) ok.onclick = function () { actSetup('accept'); };
    ov.querySelector('#s-leave').onclick = leave;

    renderHud();
    renderPanel();
    dirty = true;
  }

  /* ---------- OYUN DURUMU ---------- */
  function onRoom(d) {
    room = d;
    if (!root) build();
    show();

    if (room.state === 'lobby') {
      gm.classList.remove('show');
      return showLobby();
    }
    if (room.state === 'setup') {
      var ms = me().slot;
      ms = (ms === undefined) ? null : ms;
      if (ms !== lastSlot) {
        lastSlot = ms;
        mySlot = ms;
        selected = ms || 0;
        pendingCenter = true;
      }
      return showSetup();
    }
    if (game) showGame();
  }

  function findMySlot() {
    if (!socket || !game) return null;
    var f = null;
    Object.keys(game.players).forEach(function (k) {
      if (game.players[k].socketId === socket.id) f = Number(k);
    });
    return f;
  }

  function onGame(d) {
    var fresh = !game;
    game = d;
    if (!root) build();
    show();
    mySlot = findMySlot();
    if (fresh && mySlot != null) {
      selected = mySlot;
      pendingCenter = true;
    }
    showGame();
  }

  function nameOf(s) {
    var p = game.players[s];
    return p ? p.name : (game.names[s] || '?');
  }
  function navyOf(s) { return game.navy[s] || 0; }
  function isAllied(s) {
    return mySlot != null && s !== mySlot && game.group[s] !== 0 && game.group[s] === game.group[mySlot];
  }
  function isAdj(s) {
    return mySlot != null && game.adj[mySlot].indexOf(s) >= 0;
  }
  function landOf(s) {
    var grp = game.group[s], t = 0;
    for (var i = 1; i < game.counts.length; i++) {
      if (i === s || (grp && game.group[i] === grp)) t += game.counts[i];
    }
    return t;
  }
  function landPct() {
    var total = 0;
    for (var i = 1; i < game.counts.length; i++) total += game.counts[i];
    return total ? Math.floor(100 * landOf(mySlot) / total) : 0;
  }
  function membersOf(grp) {
    var c = 0;
    for (var i = 1; i < game.group.length; i++) if (game.group[i] === grp) c++;
    return c;
  }
  function chanceOf(a, d) {
    var r = game.counts[a] / (game.counts[a] + game.counts[d]);
    var c = Math.min(0.65, Math.max(0.40, 0.5 + (r - 0.5) * 0.8));
    c += game.aB[a] || 0;
    c -= game.dB[d] || 0;
    return Math.round(Math.min(0.95, Math.max(0.05, c)) * 100);
  }
  function reqOf(s, L) {
    var b = game.baseCells[s];
    return b + Math.max(L, Math.ceil(b * 0.05 * L));
  }
  function canUpgradeC(s) {
    if (navyOf(s) >= 5) return false;
    if (game.coast[s] === 0 && !game.island[s]) return false;
    return game.counts[s] >= reqOf(s, navyOf(s) + 1);
  }

  function endHtml() {
    var w = game.winner;
    var won = w != null && w === mySlot;
    var title = won ? '🏆 ZAFER!' : (w == null ? 'BERABERE' : 'YENİLGİ');
    var text = won ? 'Tüm rakipleri yendin!' : (w == null ? 'Kimse kalmadı...' : esc(nameOf(w)) + ' kazandı.');
    return '<div class="card"><div style="font-size:60px">' + (won ? '🏆' : '💀') + '</div>' +
      '<h2>' + title + '</h2><p>' + text + '</p>' +
      '<div class="mrow" style="justify-content:space-around"><div>Tur<br><b>' + game.turn + '</b></div>' +
      '<div>Toprak<br><b>' + landOf(mySlot) + '</b></div></div>' +
      '<button class="start-btn" id="e-exit">Odadan Çık</button></div>';
  }

  function showGame() {
    gm.classList.add('show');
    if (game.over) {
      setOv(endHtml());
      var b = ov.querySelector('#e-exit');
      if (b) b.onclick = leave;
    } else {
      closeOv();
    }
    sizeCanvas();
    renderHud();
    renderLog();
    renderPanel();
    dirty = true;
  }

  function renderHud() {
    var h1 = document.getElementById('mpx-h1');
    var h2 = document.getElementById('mpx-h2');
    if (!h1 || !h2) return;

    if (game) {
      var cur = game.current;
      var secs = game.deadline ? Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000)) : 0;
      var turnTxt;
      if (game.over) turnTxt = 'Oyun bitti';
      else if (cur === mySlot) turnTxt = '🟢 Senin sıran ⏱' + secs + 's';
      else turnTxt = '⏳ Sıra: ' + (cur != null && game.players[cur] ? game.players[cur].name : '-');
      h1.textContent = 'Tur ' + game.turn + ' · ' + turnTxt;
      if (mySlot != null) {
        var size = game.group[mySlot] ? membersOf(game.group[mySlot]) : 1;
        h2.textContent = 'Donanma Lv ' + navyOf(mySlot) + '/5 · İttifak ' + size + '/' + game.maxAlly + ' · %' + landPct();
      }
    } else if (room && room.state === 'setup') {
      h1.textContent = 'Ülke seçimi';
      h2.textContent = 'Değiştirme hakkı: ' + (me().rerolls || 0);
    } else {
      h1.textContent = '';
      h2.textContent = '';
    }
  }

  function renderLog() {
    var l = document.getElementById('mpx-log');
    if (!l) return;
    var last = game.log && game.log.length ? game.log[game.log.length - 1] : '';
    l.innerHTML = last ? '<div>' + esc(last) + '</div>' : '';
  }

  function gb(label, act, disabled, cls) {
    return '<button class="game-btn ' + (cls || '') + '"' +
      (act ? ' data-act="' + act + '"' : '') + (disabled ? ' disabled' : '') + '>' + label + '</button>';
  }

  function renderPanel() {
    var box = document.getElementById('mpx-panel');
    if (!box) return;
    if (!game || game.over || mySlot == null || !selected) {
      box.innerHTML = '';
      return;
    }
    var s = selected;
    var mine = s === mySlot;
    var myTurn = game.current === mySlot;
    var rel;
    if (mine) rel = 'Senin';
    else if (isAllied(s)) rel = 'Müttefik';
    else if (isAdj(s)) rel = 'Komşu';
    else if (game.coast[s] > 0) rel = navyOf(mySlot) === 5 ? 'Deniz hedefi' : 'Deniz (Lv5 gerekli)';
    else rel = 'Erişilemez';

    var pl = game.players[s];
    var owner = pl ? (pl.isBot ? ' · Bot' : ' · Oyuncu') : '';
    var ch2 = '';
    if (!mine && !isAllied(s) && game.counts[mySlot] > 0 && game.counts[s] > 0) {
      var c = chanceOf(mySlot, s);
      ch2 = ' · Şans: <b style="color:' + (c >= 50 ? '#2fa35b' : '#d64545') + '">%' + c + '</b>';
    }

    var html = '<h3>' + esc(game.names[s] || '') + (pl ? ' (' + esc(pl.name) + ')' : '') +
      (mine ? ' (Senin ülken)' : '') + '</h3>';
    html += '<div class="meta">Kare: <b>' + game.counts[s] + '</b> · ⚓' + navyOf(s) + '/5 · ' +
      rel + owner + ch2 + '</div>';

    var btns = '';
    if (mine) {
      if (!game.island[s] && game.coast[s] === 0) {
        btns += gb('⚓ Denize sınır yok', '', true, '');
      } else if (navyOf(s) < 5) {
        var nx = navyOf(s) + 1;
        btns += gb('⚓ Lv' + navyOf(s) + '→' + nx + ' (' + game.counts[s] + '/' + reqOf(s, nx) + ')',
          'up', !myTurn || !canUpgradeC(s), 'green');
      } else {
        btns += gb('⚓ Lv5 (Maks)', '', true, '');
      }
      btns += gb('⏭️ Geç', 'pass', !myTurn, 'gray');
    } else if (isAllied(s)) {
      btns += gb('💔 İttifakı Boz', 'ally', !myTurn, 'gray');
      btns += gb('⏭️ Geç', 'pass', !myTurn, 'gray');
    } else {
      var adj = isAdj(s);
      var canAtk = game.counts[s] > 0 && game.counts[mySlot] > 0 &&
                   (adj || (navyOf(mySlot) === 5 && game.coast[s] > 0));
      if (canAtk) {
        var half = Math.max(1, Math.floor(game.counts[mySlot] / 2));
        html += '<div class="mrow"><span>Kare</span><input type="range" id="mpx-k" min="1" max="' +
          game.counts[mySlot] + '" value="' + half + '"><span id="mpx-kv">' + half + '</span></div>';
        btns += gb('⚔ Saldır', 'atk', !myTurn, 'red');
      } else {
        btns += gb(navyOf(mySlot) === 5 || adj ? '⚔ Saldıramaz' : '⚔ Lv5 gerekli', '', true, '');
      }
      if (adj) btns += gb('🤝 İttifak', 'ally', !myTurn, 'green');
      btns += gb('⏭️ Geç', 'pass', !myTurn, 'gray');
    }

    if (!myTurn) html += '<div class="meta">⏳ Sıra sende değil</div>';
    html += '<div class="btns">' + btns + '</div>';
    box.innerHTML = html;
  }

  function onPanelClick(e) {
    var b = e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!b || b.disabled) return;
    var act = b.getAttribute('data-act');
    if (act === 'atk') {
      var k = Number((document.getElementById('mpx-k') || {}).value) || 1;
      send('attack', selected, k);
    } else if (act === 'up') {
      send('upgrade', 0, 0);
    } else if (act === 'ally') {
      send('alliance', selected, 0);
    } else if (act === 'pass') {
      send('pass', 0, 0);
    }
  }

  function onPanelInput(e) {
    if (e.target && e.target.id === 'mpx-k') {
      var kv = document.getElementById('mpx-kv');
      if (kv) kv.textContent = e.target.value;
    }
  }

  function send(type, to, k) {
    if (!socket) return;
    socket.emit('action', { type: type, to: to, k: k }, function (r) {
      if (!r || !r.ok) flash((r && r.msg) || 'Hamle reddedildi');
    });
  }

  /* ---------- ÇİZİM VE KAMERA (çevrimdışıyla aynı) ---------- */
  function sizeCanvas() {
    dpr = window.devicePixelRatio || 1;
    cw = gm.clientWidth;
    ch = gm.clientHeight;
    canvas.width = cw * dpr;
    canvas.height = ch * dpr;
    fit = Math.min(cw / W, ch / H);
    if (vs < fit) vs = fit;
    clampView();
    dirty = true;
  }

  function clampView() {
    var mw = W * vs, mh = H * vs;
    vx = mw < cw ? (cw - mw) / 2 : Math.min(0, Math.max(cw - mw, vx));
    vy = mh < ch ? (ch - mh) / 2 : Math.min(0, Math.max(ch - mh, vy));
  }

  function centerOn(src, s) {
    var sx = 0, sy = 0, n = 0;
    for (var i = 0; i < W * H; i++) {
      if (src[i] === s) { sx += i % W; sy += Math.floor(i / W); n++; }
    }
    if (!n || !cw) return;
    vs = Math.min(60, Math.max(fit * 0.9, Math.min(cw / W, ch / H) * 2.2));
    vx = cw / 2 - (sx / n) * vs;
    vy = ch / 2 - (sy / n) * vs;
    clampView();
    dirty = true;
  }

  function zoomAt(sx, sy, f) {
    var ns = Math.min(60, Math.max(fit * 0.9, vs * f));
    var r = ns / vs;
    vx = sx - (sx - vx) * r;
    vy = sy - (sy - vy) * r;
    vs = ns;
    clampView();
    dirty = true;
  }

  function draw() {
    dirty = false;
    if (!gm.classList.contains('show') || !cw) return;

    var th = theme();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = th.sea;
    ctx.fillRect(0, 0, cw, ch);

    var src = currentSrc();
    if (!src) return;

    if (pendingCenter && mySlot != null) {
      centerOn(src, mySlot);
      pendingCenter = false;
    }

    var cols = game ? game.colors : setupColors();
    var pg = (game && mySlot != null) ? game.group[mySlot] : 0;
    var isNb = new Uint8Array(cols.length);
    if (game && selected && game.adj[selected]) {
      game.adj[selected].forEach(function (c) { isNb[c] = 1; });
    }

    var s = vs;
    var x0 = Math.max(0, Math.floor(-vx / s)), x1 = Math.min(W - 1, Math.floor((cw - vx) / s));
    var y0 = Math.max(0, Math.floor(-vy / s)), y1 = Math.min(H - 1, Math.floor((ch - vy) / s));
    var gap = s >= 4 ? Math.max(0.6, s * 0.07) : 0;

    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var i = y * W + x, o = src[i];
        var px = vx + x * s, py = vy + y * s;
        ctx.fillStyle = o ? cols[o] : th.shallow;
        ctx.fillRect(px + gap, py + gap, s - 2 * gap, s - 2 * gap);
        if (o) {
          if (o === selected) ctx.fillStyle = 'rgba(255,255,255,.35)';
          else if (isNb[o]) ctx.fillStyle = 'rgba(255,224,58,.45)';
          else if (pg && game.group[o] === pg) ctx.fillStyle = 'rgba(61,220,132,.35)';
          else continue;
          ctx.fillRect(px + gap, py + gap, s - 2 * gap, s - 2 * gap);
        }
      }
    }

    if (s >= 2.5) {
      var bmap = { thin: 0.08, thick: 0.25 };
      var bm = bmap[settings().border] || 0.16;
      var t = Math.max(1, s * bm);
      for (var yy = y0; yy <= y1; yy++) {
        for (var xx = x0; xx <= x1; xx++) {
          var j = yy * W + xx, oo = src[j];
          if (!oo) continue;
          var qx = vx + xx * s, qy = vy + yy * s;
          if (xx < W - 1 && src[j + 1] && src[j + 1] !== oo) {
            ctx.fillStyle = (oo === mySlot || src[j + 1] === mySlot) ? '#ffffff' : '#222';
            ctx.fillRect(qx + s - t / 2, qy, t, s);
          }
          if (yy < H - 1 && src[j + W] && src[j + W] !== oo) {
            ctx.fillStyle = (oo === mySlot || src[j + W] === mySlot) ? '#ffffff' : '#222';
            ctx.fillRect(qx, qy + s - t / 2, s, t);
          }
        }
      }
    }
  }

  /* ---------- DOKUNMA ---------- */
  function onDown(e) {
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    var ids = Object.keys(ptrs);
    if (ids.length === 1) { startPt = { x: e.clientX, y: e.clientY }; didMove = false; }
    if (ids.length === 2) {
      var a = ptrs[ids[0]], b = ptrs[ids[1]];
      lastDist = Math.hypot(a.x - b.x, a.y - b.y);
      didMove = true;
    }
  }

  function onMove(e) {
    if (!ptrs[e.pointerId]) return;
    var prev = ptrs[e.pointerId];
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(ptrs);
    if (ids.length === 1) {
      if (startPt && Math.hypot(e.clientX - startPt.x, e.clientY - startPt.y) > 8) didMove = true;
      if (didMove) {
        vx += e.clientX - prev.x;
        vy += e.clientY - prev.y;
        clampView();
        dirty = true;
      }
    } else if (ids.length === 2) {
      var a = ptrs[ids[0]], b = ptrs[ids[1]];
      var d = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastDist > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / lastDist);
      lastDist = d;
    }
  }

  function onUp(e) {
    var wasSingle = Object.keys(ptrs).length === 1;
    var moved = didMove;
    delete ptrs[e.pointerId];
    if (e.type === 'pointerup' && wasSingle && !moved) tap(e.clientX, e.clientY);
    if (Object.keys(ptrs).length === 0) { didMove = false; lastDist = 0; }
  }

  function onWheel(e) {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }

  function tap(x, y) {
    if (!game || game.over) return;
    var cx = Math.floor((x - vx) / vs), cy = Math.floor((y - vy) / vs);
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return;
    var o = game.grid[cy * W + cx];
    if (!o) {
      for (var r = 1; r <= 2 && !o; r++) {
        for (var dy = -r; dy <= r && !o; dy++) {
          for (var dx = -r; dx <= r && !o; dx++) {
            var nx = cx + dx, ny = cy + dy;
            if (nx >= 0 && ny >= 0 && nx < W && ny < H && game.grid[ny * W + nx]) {
              o = game.grid[ny * W + nx];
            }
          }
        }
      }
    }
    if (!o) { flash('Okyanus seçildi'); return; }
    selected = o;
    dirty = true;
    renderPanel();
  }

  /* ---------- ÇIKIŞ VE AÇILIŞ ---------- */
  function leave() {
    if (socket) socket.emit('leaveRoom');
    room = null;
    game = null;
    mySlot = null;
    selected = 0;
    lastSlot = null;
    wasMyTurn = false;
    pendingCenter = false;
    if (gm) gm.classList.remove('show');
    closeOv();
    showMenu();
  }

  function open() {
    if (!root) build();
    show();
    if (room && game && (room.state === 'playing' || room.state === 'over')) return showGame();
    if (room && room.state === 'lobby') return showLobby();
    if (room && room.state === 'setup') return showSetup();
    showMenu();
  }

  window.WWMP = { open: open };
})();
