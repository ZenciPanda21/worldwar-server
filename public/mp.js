(function() {
  'use strict';
  if (window._mpLoaded) return;
  window._mpLoaded = true;

  const SERVER = window.WW_SERVER || window.location.origin;
  let socket = null;
  let room = null;
  let game = null;
  let mySlot = null;
  let connecting = null;
  let lastSetupSlot = null;

  window.WWMP_ONLINE = false;
  window.WWMP_MY_TURN = false;

  var dbgLines = [];
  function dbg(msg) {
    try {
      dbgLines.push(new Date().toLocaleTimeString() + ' ' + msg);
      if (dbgLines.length > 8) dbgLines.shift();
      var b = document.getElementById('mp-dbg');
      if (!b) {
        b = document.createElement('div');
        b.id = 'mp-dbg';
        b.style.cssText = 'position:fixed;left:4px;bottom:4px;max-width:70vw;z-index:99999;background:rgba(0,0,0,0.8);color:#0f0;font:11px monospace;padding:4px 6px;border-radius:4px;pointer-events:none;white-space:pre-wrap;';
        document.body.appendChild(b);
      }
      b.textContent = dbgLines.join('\n');
    } catch (e) {}
  }

  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  }
  function myName() {
    try { return (JSON.parse(localStorage.getItem('hs_settings_v4')) || {}).name || 'Oyuncu'; }
    catch(e) { return 'Oyuncu'; }
  }
  function perks() {
    let P = {};
    try { P = JSON.parse(localStorage.getItem('hs_purchased_v4')) || {}; } catch(e) {}
    let rb = 0;
    for (let i = 1; i <= 5; i++) if (P['reroll' + i]) rb = i;
    return {
      navy: P.navy5 ? 5 : P.navy4 ? 4 : P.navy3 ? 3 : P.navy2 ? 2 : P.navy1 ? 1 : 0,
      extraRerolls: (P.luck1 ? 1 : 0) + rb,
      commando: !!P.commando, fortress: !!P.fortress, blitz: !!P.blitz,
      medic: !!P.medic, cheat1: !!P.cheat1, god1: !!P.god1, vet1: !!P.vet1
    };
  }

  function showGameCanvas() {
    var mc = document.getElementById('menu-container');
    if (mc) mc.classList.add('hidden');
    var gu = document.getElementById('game-ui');
    if (gu) gu.classList.add('show');
    var ov = document.getElementById('overlay');
    if (ov) ov.classList.add('hidden');
    ['setupCard', 'rerollCard', 'endCard'].forEach(id => {
      var el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    var cvEl = document.getElementById('cv');
    if (cvEl) cvEl.style.pointerEvents = '';
    if (typeof resize === 'function') resize();
    setTimeout(function() { if (typeof resize === 'function') resize(); window.needDraw = true; }, 150);
  }

  function loadIO() {
    if (window.io) return Promise.resolve(window.io);
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = SERVER + '/socket.io/socket.io.js';
      s.onload = () => res(window.io);
      s.onerror = () => rej(new Error('socket.io yuklenemedi'));
      document.head.appendChild(s);
    });
  }

  function connect() {
    if (socket && socket.connected) return Promise.resolve(socket);
    if (connecting) return connecting;
    connecting = loadIO().then(io => new Promise((res, rej) => {
      socket = io(SERVER, { transports: ['websocket', 'polling'] });
      dbg('socket açılıyor: ' + SERVER);
      socket.once('connect', () => { dbg('bağlandı, id=' + socket.id); res(socket); });
      socket.on('connect_error', e => { dbg('connect_error: ' + (e && e.message)); });
      socket.once('connect_error', () => rej(new Error('Sunucuya ulasilamadi')));
      socket.on('roomUpdate', onRoomUpdate);
      socket.on('gameState', onGameState);
      socket.on('log', msg => { if (typeof window.addLog === 'function') window.addLog(msg); });
      socket.on('allianceIncoming', onAllianceIncoming);
      socket.on('disconnect', () => toast('⚠️ Bağlantı koptu'));
    })).then(s => { connecting = null; return s; }, e => { connecting = null; throw e; });
    return connecting;
  }

  window.WWMP_SEND = function(action) {
    if (!socket || !socket.connected) return toast('Bağlantı yok');
    socket.emit('action', action, r => {
      if (!r || !r.ok) toast((r && r.msg) || 'Hamle reddedildi');
    });
  };

  async function onAllianceIncoming(data) {
    let accepted = false;
    if (typeof window.ooHandleOnlineAlliance === 'function') {
      accepted = await window.ooHandleOnlineAlliance(data.fromName, data.fromCountry);
    }
    socket.emit('allianceResponse', { accepted });
  }

  function onGameState(state) {
    game = state;

    if (socket) {
      mySlot = null;
      Object.keys(state.players).forEach(k => {
        if (state.players[k].socketId === socket.id) mySlot = Number(k);
      });
    }

    window.WWMP_ONLINE = true;
    window.WWMP_MY_TURN = (state.current === mySlot && !state.over);

    const mpx = document.getElementById('mpx');
    if (mpx) mpx.style.display = 'none';

    showGameCanvas();

    if (typeof window.ooApplyOnlineState === 'function') {
      window.ooApplyOnlineState(state, mySlot);
    }

    if (state.over) {
      window.WWMP_ONLINE = false;
      window.WWMP_MY_TURN = false;
      if (typeof window.ooShowOnlineEnd === 'function') {
        window.ooShowOnlineEnd(state, mySlot);
      }
    }
  }

  function onRoomUpdate(r) {
    room = r;
    dbg('roomUpdate: state=' + r.state + ', oyuncu=' + r.players.length);
    if (r.state === 'lobby') {
      lastSetupSlot = null;
      showLobbyModal(r);
    } else if (r.state === 'setup') {
      showSetupPreview(r);
    } else if (r.state === 'playing') {
      const mpx = document.getElementById('mpx');
      if (mpx) mpx.style.display = 'none';
      showGameCanvas();
    }
  }

  function ensureMpx() {
    let mpx = document.getElementById('mpx');
    if (!mpx) {
      mpx = document.createElement('div');
      mpx.id = 'mpx';
      mpx.style.cssText = 'position:fixed;inset:0;z-index:5000;display:none;background:rgba(0,0,0,0.92);align-items:center;justify-content:center;padding:16px;overflow:auto;font-family:sans-serif;';
      const parent = document.getElementById('rotate-wrapper') || document.body;
      parent.appendChild(mpx);
    }
    return mpx;
  }

  function showLobbyModal(r) {
    const mpx = ensureMpx();
    mpx.style.display = 'flex';
    mpx.style.background = 'rgba(0,0,0,0.92)';
    mpx.style.pointerEvents = 'auto';
    mpx.innerHTML = renderLobby(r);
    bindLobby(r);
  }

  function showSetupPreview(r) {
    try {
      showSetupPreviewInner(r);
    } catch (e) {
      dbg('KURULUM HATASI: ' + (e && e.message) + ' @ ' + (e && e.stack ? e.stack.split('\n')[1] : ''));
      toast('Kurulum hatası: ' + (e && e.message ? e.message.slice(0, 60) : ''));
    }
  }

  function showSetupPreviewInner(r) {
    const me = r.players.find(p => p.id === socket.id) || {};
    dbg('setup: benim slot=' + me.slot + ', socket=' + (socket && socket.id) + ', oyuncular=' + JSON.stringify(r.players.map(p => p.id + ':' + p.slot)));
    if (me.slot == null) { dbg('slot boş, kurulum çizilmedi'); return; }

    const mpx = ensureMpx();
    mpx.style.display = 'flex';
    mpx.style.background = 'transparent';
    mpx.style.pointerEvents = 'none';

    var mc = document.getElementById('menu-container');
    if (mc) mc.classList.add('hidden');
    var gameUI = document.getElementById('game-ui');
    if (gameUI) gameUI.classList.add('show');
    var overlay = document.getElementById('overlay');
    if (overlay) overlay.classList.add('hidden');
    ['setupCard', 'rerollCard', 'endCard'].forEach(id => {
      var el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });

    mpx.innerHTML = `
      <div style="pointer-events:auto;position:absolute;bottom:20px;left:50%;transform:translateX(-50%);background:linear-gradient(180deg,#1c2a1e,#0d150e);border:3px solid #d4af37;border-radius:16px;padding:18px 22px;width:100%;max-width:420px;text-align:center;color:#fff;font-family:sans-serif;">
        ${renderSetup(r)}
      </div>
    `;
    bindSetup(r);
    try {
      if (typeof window.ooSetupPreview === 'function' && lastSetupSlot !== me.slot) {
        window.ooSetupPreview(me.slot);
        lastSetupSlot = me.slot;
      }
    } catch (e) {
      console.error('ooSetupPreview hatası:', e);
      dbg('HARITA HATASI: ' + (e && e.message) + ' @ ' + (e && e.stack ? e.stack.split('\n')[1] : ''));
      toast('Harita hatası: ' + (e && e.message ? e.message.slice(0, 60) : ''));
    }

    var gameCanvas = document.getElementById('cv');
    if (gameCanvas) gameCanvas.style.pointerEvents = 'none';
    if (typeof resize === 'function') setTimeout(resize, 100);
  }

  function renderLobby(r) {
    const isHost = socket && socket.id === r.host;
    const total = r.players.length + r.bots;
    const list = r.players.map(p =>
      `<li style="padding:6px 0;border-bottom:1px solid #2a3a2c;color:#ddd;">${esc(p.name)}${p.id === r.host ? ' 👑' : ''}${p.id === socket?.id ? ' (sen)' : ''}</li>`
    ).join('');
    let bots = '', diffs = '';
    for (let i = 0; i <= 10; i++) {
      bots += `<button data-bots="${i}" style="flex:1;min-width:34px;padding:9px 4px;background:${i === r.bots ? '#d4af37' : '#0a0f0b'};border:2px solid #3a4a3c;color:${i === r.bots ? '#000' : '#e8d8b0'};border-radius:6px;font-size:13px;font-weight:bold;cursor:pointer;${isHost ? '' : 'opacity:0.5;cursor:not-allowed;'}"${isHost ? '' : ' disabled'}>${i}</button>`;
    }
    [['easy', 'Kolay'], ['medium', 'Orta'], ['hard', 'Zor'], ['extreme', '💀 İmkansız']].forEach(([k, v]) => {
      diffs += `<button data-diff="${k}" style="flex:1;min-width:60px;padding:9px 4px;background:${k === r.diff ? '#d4af37' : '#0a0f0b'};border:2px solid #3a4a3c;color:${k === r.diff ? '#000' : '#e8d8b0'};border-radius:6px;font-size:12px;font-weight:bold;cursor:pointer;${isHost ? '' : 'opacity:0.5;cursor:not-allowed;'}"${isHost ? '' : ' disabled'}>${v}</button>`;
    });
    return `<div style="background:linear-gradient(180deg,#1c2a1e,#0d150e);border:3px solid #d4af37;border-radius:16px;padding:22px;width:100%;max-width:420px;text-align:center;color:#fff;max-height:94vh;overflow:auto;">
      <h2 style="color:#d4af37;margin:0 0 10px;">🏰 Oda Lobisi</h2>
      <p style="color:#aaa;font-size:12px;margin:6px 0;">Kodu paylaş:</p>
      <div style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#d4af37;font-family:monospace;margin:8px 0;">${r.code}</div>
      <ul style="list-style:none;padding:0;margin:8px 0;text-align:left;">${list}</ul>
      ${isHost ? `
        <p style="color:#aaa;font-size:12px;margin:8px 0 4px;">Bot sayısı</p>
        <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:center;margin-bottom:10px;">${bots}</div>
        <p style="color:#aaa;font-size:12px;margin:8px 0 4px;">Zorluk</p>
        <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:center;margin-bottom:10px;">${diffs}</div>
        <button id="mp-start" style="width:100%;background:${total < 2 ? '#333' : 'linear-gradient(90deg,#d4af37,#f1c40f)'};color:${total < 2 ? '#777' : '#000'};padding:13px;border-radius:8px;border:none;font-weight:bold;font-size:15px;cursor:${total < 2 ? 'not-allowed' : 'pointer'};margin:6px 0;"${total < 2 ? ' disabled' : ''}>⚔️ Oyunu Başlat</button>
      ` : '<p style="color:#aaa;margin:10px 0;">Kurucunun başlatması bekleniyor...</p>'}
      <button id="mp-leave" style="width:100%;background:transparent;color:#bbb;border:2px solid #444;padding:10px;border-radius:8px;cursor:pointer;margin-top:8px;">Odadan Çık</button>
    </div>`;
  }

  function bindLobby(r) {
    document.getElementById('mp-leave').onclick = leave;
    if (socket && socket.id === r.host) {
      document.querySelectorAll('[data-bots]').forEach(b => {
        if (b.disabled) return;
        b.onclick = () => socket.emit('setBots', { bots: Number(b.dataset.bots), diff: r.diff });
      });
      document.querySelectorAll('[data-diff]').forEach(b => {
        if (b.disabled) return;
        b.onclick = () => socket.emit('setBots', { bots: r.bots, diff: b.dataset.diff });
      });
      const startBtn = document.getElementById('mp-start');
      if (startBtn) startBtn.onclick = () => {
        startBtn.disabled = true;
        socket.emit('startGame', res => {
          if (!res || !res.ok) {
            toast((res && res.msg) || 'Başlatılamadı');
            startBtn.disabled = false;
          }
        });
      };
    }
  }

  function renderSetup(r) {
    const me = r.players.find(p => p.id === socket.id) || {};
    const myCountry = me.slot != null && r.names ? (r.names[me.slot] || '?') : '?';
    return `
      <h2 style="color:#d4af37;margin:0 0 6px;font-size:18px;">📍 Ülke Seçimi</h2>
      <div style="font-size:24px;font-weight:bold;color:#d4af37;margin:8px 0;">${esc(myCountry)}</div>
      <p style="color:#aaa;font-size:12px;margin:6px 0;">Kalan değiştirme: <b style="color:#d64545;">${me.rerolls ?? 0}</b></p>
      <div style="display:flex;gap:8px;margin-top:10px;">
        <button id="mp-reroll" style="flex:1;background:${(me.rerolls > 0) ? '#f0ad4e' : '#333'};color:#fff;border:none;border-radius:8px;padding:11px;font-weight:bold;cursor:${(me.rerolls > 0) ? 'pointer' : 'not-allowed'};"${(me.rerolls > 0) ? '' : ' disabled'}>🎲 Değiştir</button>
        <button id="mp-ready" style="flex:1;background:#2fa35b;color:#fff;border:none;border-radius:8px;padding:11px;font-weight:bold;cursor:pointer;">✅ Hazırım</button>
      </div>
      <button id="mp-leave" style="width:100%;background:transparent;color:#bbb;border:2px solid #444;padding:10px;border-radius:8px;cursor:pointer;margin-top:8px;">Odadan Çık</button>
    `;
  }

  function bindSetup(r) {
    document.getElementById('mp-leave').onclick = leave;
    const rerollBtn = document.getElementById('mp-reroll');
    if (rerollBtn && !rerollBtn.disabled) {
      rerollBtn.onclick = () => socket.emit('setupReroll', {}, res => {
        if (!res || !res.ok) toast((res && res.msg) || 'Değiştirilemedi');
      });
    }
    document.getElementById('mp-ready').onclick = () => {
      socket.emit('setupReady', {}, res => {
        if (!res || !res.ok) toast((res && res.msg) || 'Hazır olamadın');
      });
    };
  }

  function leave() {
    if (socket) socket.emit('leaveRoom');
    room = null;
    game = null;
    mySlot = null;
    lastSetupSlot = null;
    window.WWMP_ONLINE = false;
    window.WWMP_MY_TURN = false;
    const mpx = document.getElementById('mpx');
    if (mpx) mpx.style.display = 'none';
    const gameCanvas = document.getElementById('cv');
    if (gameCanvas) gameCanvas.style.pointerEvents = '';
    if (typeof window.ooLeaveOnline === 'function') window.ooLeaveOnline();
  }

  function showMenu() {
    const mpx = ensureMpx();
    mpx.style.display = 'flex';
    mpx.style.background = 'rgba(0,0,0,0.92)';
    mpx.style.pointerEvents = 'auto';
    mpx.innerHTML = `<div style="background:linear-gradient(180deg,#1c2a1e,#0d150e);border:3px solid #d4af37;border-radius:16px;padding:22px;width:100%;max-width:400px;text-align:center;color:#fff;">
      <h2 style="color:#d4af37;margin:0 0 10px;">🌐 Online Oyna</h2>
      <button id="mp-host" style="width:100%;background:linear-gradient(90deg,#d4af37,#f1c40f);color:#000;padding:13px;border-radius:8px;border:none;font-weight:bold;font-size:15px;cursor:pointer;margin:6px 0;">🏰 Oda Kur</button>
      <input id="mp-code" maxlength="6" placeholder="ODA KODU" style="width:100%;padding:12px;background:#0a0f0b;border:2px solid #3a4a3c;color:#fff;border-radius:8px;font-size:20px;text-align:center;letter-spacing:4px;text-transform:uppercase;margin:8px 0;box-sizing:border-box;font-family:monospace;">
      <button id="mp-join" style="width:100%;background:#2d6cdf;color:#fff;padding:12px;border-radius:8px;border:none;font-weight:bold;font-size:15px;cursor:pointer;margin:6px 0;">🔑 Odaya Katıl</button>
      <button id="mp-close" style="width:100%;background:transparent;color:#bbb;border:2px solid #444;padding:10px;border-radius:8px;cursor:pointer;margin-top:8px;">Kapat</button>
    </div>`;

    document.getElementById('mp-host').onclick = async () => {
      dbg('Oda kur tıklandı');
      try {
        await connect();
        socket.emit('createRoom', { name: myName(), perks: perks() }, res => {
          dbg('createRoom yanıtı: ' + JSON.stringify(res));
          if (!res || !res.ok) toast((res && res.msg) || 'Oda kurulamadı');
        });
      } catch(e) { dbg('kurma hatası: ' + e.message); toast('Sunucuya bağlanılamadı'); }
    };

    document.getElementById('mp-join').onclick = async () => {
      const code = document.getElementById('mp-code').value.trim().toUpperCase();
      dbg('Katıl tıklandı, kod=' + code + ' (' + code.length + ' hane)');
      if (code.length !== 6) return toast('6 haneli kod gir');
      try {
        await connect();
        dbg('joinRoom gönderiliyor');
        socket.emit('joinRoom', { code, name: myName(), perks: perks() }, res => {
          dbg('joinRoom yanıtı: ' + JSON.stringify(res));
          if (!res || !res.ok) toast((res && res.msg) || 'Katılınamadı');
        });
      } catch(e) { dbg('katılma hatası: ' + e.message); toast('Sunucuya bağlanılamadı'); }
    };

    document.getElementById('mp-close').onclick = () => { mpx.style.display = 'none'; };
  }

  window.WWMP = { open: showMenu, leave: leave };

  function addButton() {
    if (document.getElementById('mm-online-btn')) return;
    const menu = document.querySelector('.mm-left');
    if (!menu) return;
    const btn = document.createElement('button');
    btn.id = 'mm-online-btn';
    btn.className = 'mm-btn';
    btn.textContent = '🌐 Online Oyna';
    btn.onclick = showMenu;
    const yeni = document.querySelector('.mm-btn[data-tut="yeni"]');
    if (yeni) yeni.insertAdjacentElement('afterend', btn);
    else menu.insertBefore(btn, menu.firstChild);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(addButton, 500));
  } else {
    setTimeout(addButton, 500);
  }
})();
