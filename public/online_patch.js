(function () {
  'use strict';

  var AI_KEY = 'AQ.Ab8RN6L03-SGgCxLAzbIytUt2jnuY_PWLC7UbdSDZxcSxn913Q';
  var AI_MODELS = ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-1.5-flash', 'gemini-2.0-flash-001'];

  window.WWMP_ONLINE = window.WWMP_ONLINE || false;
  window.WWMP_MY_TURN = window.WWMP_MY_TURN || false;

  function safeToast(m) {
    if (typeof showToast === 'function') showToast(m);
  }

  /* 1) Çevrimdışı kaydetmeyi online'da engelle */
  var _origSave = saveGameState;
  saveGameState = function () {
    if (window.WWMP_ONLINE) return;
    return _origSave();
  };

  /* 2) Online'da Pes Et -> odadan çık */
  var _origEndGame = endGame;
  endGame = function (win, text) {
    if (window.WWMP_ONLINE) {
      if (window.WWMP && typeof window.WWMP.leave === 'function') window.WWMP.leave();
      return;
    }
    return _origEndGame(win, text);
  };

  /* 3) maxAlly online uyum */
  var _origMaxAlly = maxAlly;
  maxAlly = function () {
    if (window.WWMP_ONLINE) {
      if (window._onlinePlayersCount) return Math.max(1, Math.floor(window._onlinePlayersCount / 2));
      return 1;
    }
    return _origMaxAlly();
  };

  /* 4) Saldırı */
  var _origAttack = attack;
  attack = function (a, d, k) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'attack', to: d, k: k });
      return { ok: true, msg: '⚔️ Saldırı gönderildi', online: true };
    }
    return _origAttack(a, d, k);
  };

  /* 5) Yükseltme */
  var _origUpgrade = upgrade;
  upgrade = function (a) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'upgrade' });
      return { ok: true, msg: '⚓ Yükseltme gönderildi', online: true };
    }
    return _origUpgrade(a);
  };

  /* 6) İttifakı boz */
  var _origBreak = breakAlliance;
  breakAlliance = function (a, t) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'breakAlliance', to: t });
      return { ok: true, msg: '💔 İttifak bozma gönderildi', online: true };
    }
    return _origBreak(a, t);
  };

  /* 7) İttifak teklifi */
  var _origReqAlliance = requestAlliance;
  requestAlliance = async function (a, t) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'alliance', to: t });
      return { ok: true, msg: '🤝 İttifak teklifi gönderildi', online: true };
    }
    return await _origReqAlliance(a, t);
  };

  /* 8) playerAct */
  var _origPlayerAct = playerAct;
  playerAct = async function (fn) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) {
        safeToast('⏳ Sıra sende değil');
        return;
      }
      var r = await fn();
      if (r && r.msg && typeof addLog === 'function') addLog(r.msg);
      if (!r || !r.ok) return;
      if (r.online) return;
      if (r.msg === 'Tur geçildi') {
        if (window.WWMP_SEND) window.WWMP_SEND({ type: 'pass' });
      }
      return;
    }
    return await _origPlayerAct(fn);
  };

  /* 9) endTurn */
  var _origEndTurn = endTurn;
  endTurn = async function () {
    if (window.WWMP_ONLINE) return;
    return await _origEndTurn();
  };

  /* 10) updatePanel */
  var _origUpdatePanel = updatePanel;
  updatePanel = function () {
    _origUpdatePanel();
    if (window.WWMP_ONLINE && !window.WWMP_MY_TURN && !over) {
      var pBtns = document.getElementById('pBtns');
      if (pBtns) pBtns.innerHTML = '<button class="game-btn gray" disabled>⏳ Sıra diğer oyuncuda...</button>';
      var sw = document.getElementById('sliderWrap');
      if (sw) sw.style.display = 'none';
    }
  };

  /* 11) Online kurulum önizlemesi */
  window.ooSetupPreview = function (mySlot) {
    if (!gridBase) return;
    window.WWMP_ONLINE = true;
    window.WWMP_MY_TURN = false;

    grid = gridBase.slice();
    playerId = mySlot;
    turn = 0;
    over = false;
    isBotTurn = true;

    baseCells = new Int32Array(M + 1);
    landTotal = 0;
    for (var i = 0; i < grid.length; i++) {
      if (grid[i]) { baseCells[grid[i]]++; landTotal++; }
    }
    recompute();

    colors = [''];
    for (var c = 1; c <= M; c++) {
      var hue = ((c - 1) * 137.508) % 360;
      if (hue >= 180 && hue <= 260) hue = (hue + 120) % 360;
      colors[c] = 'hsl(' + hue + ', 75%, 55%)';
    }
    if (mySlot > 0 && mySlot <= M) colors[mySlot] = '#ff0033';

    isIsland = new Array(M + 1).fill(false);
    for (var j = 1; j <= M; j++) {
      if (counts[j] > 0 && landNbr[j] && landNbr[j].size === 0) isIsland[j] = true;
    }

    selected = mySlot;
    if (typeof resize === 'function') resize();
    if (typeof centerOnCountry === 'function') centerOnCountry(mySlot);
    needDraw = true;

    var panel = document.getElementById('panel');
    if (panel) panel.classList.remove('show');
    var hud1 = document.getElementById('hud1');
    var hud2 = document.getElementById('hud2');
    if (hud1) hud1.textContent = '📍 Ülke Seçimi';
    if (hud2) hud2.textContent = names[mySlot] || '';
  };

  /* 12) Online oyun durumu */
  window.ooApplyOnlineState = function (state, mySlot) {
    window.WWMP_ONLINE = true;
    window.WWMP_MY_TURN = (state.current === mySlot && !state.over);
    window._onlinePlayersCount = state.players ? Object.keys(state.players).length : 1;

    var gameUI = document.getElementById('game-ui');
    if (gameUI) gameUI.classList.add('show');
    var mpx = document.getElementById('mpx');
    if (mpx) mpx.style.display = 'none';
    var ov = document.getElementById('overlay');
    if (ov) ov.classList.add('hidden');
    var cvEl = document.getElementById('cv');
    if (cvEl) cvEl.style.pointerEvents = '';

    if (state.names && state.names.length > M) {
      names = state.names;
      M = names.length - 1;
    }
    grid = new Int16Array(state.grid);
    navy = new Int8Array(state.navy);
    group = new Int32Array(state.group);
    playerId = mySlot;
    turn = state.turn || 1;
    over = !!state.over;
    isBotTurn = false;

    baseCells = new Int32Array(M + 1);
    landTotal = 0;
    for (var i = 0; i < grid.length; i++) {
      if (grid[i]) { baseCells[grid[i]]++; landTotal++; }
    }
    recompute();

    colors = [''];
    for (var c = 1; c <= M; c++) {
      var hue = ((c - 1) * 137.508) % 360;
      if (hue >= 180 && hue <= 260) hue = (hue + 120) % 360;
      colors[c] = 'hsl(' + hue + ', 75%, 55%)';
    }
    if (mySlot > 0 && mySlot <= M) colors[mySlot] = '#ff0033';

    if (state.players) {
      var BOT_C = ['#00e5ff','#a200ff','#ffea00','#00ff66','#ff8c00','#ff00ff','#ffffff','#8b0000','#008080','#b8860b','#ff6b9d','#4a90e2','#7ed321','#ffb74d','#ba68c8'];
      var bi = 0;
      Object.keys(state.players).forEach(function (k) {
        var s = Number(k);
        if (s === mySlot) return;
        if (state.players[k].isBot) {
          colors[s] = BOT_C[bi % BOT_C.length];
          bi++;
        }
      });
    }

    isIsland = new Array(M + 1).fill(false);
    for (var j = 1; j <= M; j++) {
      if (counts[j] > 0 && landNbr[j] && landNbr[j].size === 0) isIsland[j] = true;
    }

    if (!selected || counts[selected] === 0) selected = mySlot;

    var curKey = turn + ':' + state.current + ':' + (over ? 'over' : 'on');
    if (!window._onlineCentered || window._lastOnlineKey !== curKey) {
      window._onlineCentered = true;
      window._lastOnlineKey = curKey;
      if (window.WWMP_MY_TURN) {
        if (typeof centerOnCountry === 'function') centerOnCountry(mySlot);
      } else if (state.current != null && appSettings && appSettings.camFollow) {
        if (typeof centerOnCountry === 'function') centerOnCountry(state.current);
      }
    }

    if (typeof resize === 'function') resize();
    updateHud();
    updatePanel();
    needDraw = true;
  };

  /* 13) Online bitiş */
  window.ooShowOnlineEnd = function (state, mySlot) {
    var won = state.winner === mySlot;
    var ec = document.getElementById('endCard');
    if (!ec) return;
    ec.className = 'card ' + (won ? 'win' : 'lose');
    var eIcon = document.getElementById('endIcon');
    var eTitle = document.getElementById('endTitle');
    var eText = document.getElementById('endText');
    var sTurn = document.getElementById('statTurn');
    var sLand = document.getElementById('statLand');
    var sBat = document.getElementById('statBattles');
    if (eIcon) eIcon.textContent = won ? '🏆' : '💀';
    if (eTitle) eTitle.textContent = won ? 'ZAFER!' : 'YENİLGİ';
    var winnerName = (state.winner != null && state.players && state.players[state.winner]) ? state.players[state.winner].name : '?';
    if (eText) eText.textContent = won ? 'Tebrikler, kazandın!' : winnerName + ' kazandı.';
    if (sTurn) sTurn.textContent = state.turn || 0;
    if (sLand) sLand.textContent = counts[mySlot] || 0;
    if (sBat) sBat.textContent = '-';

    var sc = document.getElementById('setupCard');
    var rc = document.getElementById('rerollCard');
    if (sc) sc.style.display = 'none';
    if (rc) rc.style.display = 'none';
    ec.style.display = 'block';
    var ov = document.getElementById('overlay');
    if (ov) ov.classList.remove('hidden');

    var againBtn = document.getElementById('againBtn');
    if (againBtn) {
      againBtn.onclick = function () {
        if (window.WWMP && typeof window.WWMP.leave === 'function') window.WWMP.leave();
        else {
          var o = document.getElementById('overlay');
          var g = document.getElementById('game-ui');
          var m = document.getElementById('menu-container');
          if (o) o.classList.add('hidden');
          if (g) g.classList.remove('show');
          if (m) m.classList.remove('hidden');
        }
      };
    }
  };

  /* 14) Online çıkış */
  window.ooLeaveOnline = function () {
    window.WWMP_ONLINE = false;
    window.WWMP_MY_TURN = false;
    window._onlineCentered = false;
    window._lastOnlineKey = null;
    over = true;
    var ov = document.getElementById('overlay');
    var gu = document.getElementById('game-ui');
    var mc = document.getElementById('menu-container');
    var mpx = document.getElementById('mpx');
    var cvEl = document.getElementById('cv');
    if (ov) ov.classList.add('hidden');
    if (gu) gu.classList.remove('show');
    if (mc) mc.classList.remove('hidden');
    if (mpx) mpx.style.display = 'none';
    if (cvEl) cvEl.style.pointerEvents = '';
  };

  /* 15) Gelen ittifak teklifi (online) */
  window.ooHandleOnlineAlliance = function (fromName, fromCountry) {
    return new Promise(function (resolve) {
      var m = document.getElementById('alliance-modal');
      var c = document.getElementById('alliance-card-content');
      if (!m || !c) return resolve(false);
      c.innerHTML =
        '<h3>🤝 İttifak Teklifi</h3>' +
        '<p><b>' + fromName + '</b> (' + fromCountry + ') sana ittifak teklif ediyor.</p>' +
        '<p>Kabul ediyor musun?</p>' +
        '<div class="alliance-buttons">' +
        '<button class="alliance-reject" id="alm-rej">❌ Reddet</button>' +
        '<button class="alliance-accept" id="alm-acc">✅ Kabul Et</button>' +
        '</div>';
      m.classList.add('show');
      var done = function (v) {
        m.classList.remove('show');
        resolve(v);
      };
      document.getElementById('alm-rej').onclick = function () { done(false); };
      document.getElementById('alm-acc').onclick = function () { done(true); };
    });
  };

  /* 16) İmkansız Mod AI — Vertex AI Express + AI Studio fallback */
  window.fetchAllAIMoves = async function (extremeBots) {
    if (!extremeBots || !extremeBots.length) return null;
    var botStates = extremeBots.map(function (b) { return buildBotState(b); });
    var fullPrompt = buildBatchSystemPrompt() + '\n\n' + buildBatchUserPrompt(botStates);

    function parseMoves(raw) {
      var cleaned = String(raw || '').replace(/```json|```/g, '').trim();
      try { return JSON.parse(cleaned); } catch (e) {}
      var m = cleaned.match(/\{[\s\S]*\}/);
      if (m) {
        try { return JSON.parse(m[0]); } catch (e) {}
      }
      throw new Error('Geçersiz JSON');
    }

    var payload = {
      contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 1500,
        responseMimeType: 'application/json'
      }
    };

    var lastErr = null;

    /* A) Vertex AI Express (/v1/publishers/google/models/...) */
    for (var i = 0; i < AI_MODELS.length; i++) {
      var model = AI_MODELS[i];
      try {
        var vurl = 'https://aiplatform.googleapis.com/v1/publishers/google/models/' + model + ':generateContent?key=' + encodeURIComponent(AI_KEY);
        var ctrl = new AbortController();
        var timer = setTimeout(function () { ctrl.abort(); }, 25000);
        var res = await fetch(vurl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': AI_KEY },
          body: JSON.stringify(payload),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        var txt = await res.text();
        if (!res.ok) throw new Error('HTTP ' + res.status + ' — ' + txt.slice(0, 140));
        var data = JSON.parse(txt);
        var cand = data.candidates && data.candidates[0];
        var raw = cand && cand.content && cand.content.parts
          ? cand.content.parts.map(function (p) { return p.text || ''; }).join('')
          : '';
        var moves = parseMoves(raw);
        console.log('🤖 AI Vertex (' + model + '):', moves);
        return moves;
      } catch (e) {
        lastErr = e;
        console.warn('Vertex ' + model + ' fail:', e.message);
        if (e.name === 'AbortError') break;
      }
    }

    /* B) AI Studio (/v1beta/models/...) */
    for (var j = 0; j < AI_MODELS.length; j++) {
      var model2 = AI_MODELS[j];
      try {
        var gurl = 'https://generativelanguage.googleapis.com/v1beta/models/' + model2 + ':generateContent?key=' + encodeURIComponent(AI_KEY);
        var ctrl2 = new AbortController();
        var timer2 = setTimeout(function () { ctrl2.abort(); }, 25000);
        var res2 = await fetch(gurl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': AI_KEY },
          body: JSON.stringify(payload),
          signal: ctrl2.signal
        });
        clearTimeout(timer2);
        var txt2 = await res2.text();
        if (!res2.ok) throw new Error('HTTP ' + res2.status + ' — ' + txt2.slice(0, 140));
        var data2 = JSON.parse(txt2);
        var cand2 = data2.candidates && data2.candidates[0];
        var raw2 = cand2 && cand2.content && cand2.content.parts
          ? cand2.content.parts.map(function (p) { return p.text || ''; }).join('')
          : '';
        var moves2 = parseMoves(raw2);
        console.log('🤖 AI Studio (' + model2 + '):', moves2);
        return moves2;
      } catch (e2) {
        lastErr = e2;
        console.warn('Studio ' + model2 + ' fail:', e2.message);
        if (e2.name === 'AbortError') break;
      }
    }

    /* C) Sunucu proxy */
    try {
      var pres = await fetch(location.origin + '/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: AI_MODELS[0], payload: payload })
      });
      var ptxt = await pres.text();
      if (!pres.ok) throw new Error('Proxy HTTP ' + pres.status);
      var pdata = JSON.parse(ptxt);
      var pcand = pdata.candidates && pdata.candidates[0];
      var praw = pcand && pcand.content && pcand.content.parts
        ? pcand.content.parts.map(function (p) { return p.text || ''; }).join('')
        : '';
      var pmoves = parseMoves(praw);
      console.log('🤖 AI Proxy:', pmoves);
      return pmoves;
    } catch (ep) {
      console.error('AI tamamen başarısız:', ep);
      safeToast('❌ AI Hatası: ' + (lastErr ? lastErr.message.slice(0, 60) : ep.message.slice(0, 60)));
      return null;
    }
  };
})();
