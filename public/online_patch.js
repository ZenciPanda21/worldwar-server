(function () {
  'use strict';

  // ═══════════════════════════════════════════════════════════════
  // AI SAĞLAYICI AYARI
  // 1) Pollinations.ai — API KEY GEREKMEZ, ücretsiz, sınırsız
  // 2) Gemini (opsiyonel, AIzaSy... ile başlayan key varsa)
  // 3) Groq (opsiyonel, gsk_... ile başlayan key varsa)
  // ═══════════════════════════════════════════════════════════════
  var GEMINI_KEY = '';   // AIzaSy... (boş bırakılırsa atlanır)
  var GROQ_KEY   = '';   // gsk_... (boş bırakılırsa atlanır)

  var GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  var GROQ_MODELS   = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

  var aiBroken = false;

  window.WWMP_ONLINE = window.WWMP_ONLINE || false;
  window.WWMP_MY_TURN = window.WWMP_MY_TURN || false;

  function safeToast(m) {
    if (typeof showToast === 'function') showToast(m);
  }

  // ═══════════════ OFFLINE/ONLINE KANCALARI ═══════════════

  var _origSave = saveGameState;
  saveGameState = function () {
    if (window.WWMP_ONLINE) return;
    return _origSave();
  };

  var _origEndGame = endGame;
  endGame = function (win, text) {
    if (window.WWMP_ONLINE) {
      if (window.WWMP && typeof window.WWMP.leave === 'function') window.WWMP.leave();
      return;
    }
    return _origEndGame(win, text);
  };

  var _origMaxAlly = maxAlly;
  maxAlly = function () {
    if (window.WWMP_ONLINE) {
      if (window._onlinePlayersCount) return Math.max(1, Math.floor(window._onlinePlayersCount / 2));
      return 1;
    }
    return _origMaxAlly();
  };

  var _origAttack = attack;
  attack = function (a, d, k) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'attack', to: d, k: k });
      return { ok: true, msg: '⚔️ Saldırı gönderildi', online: true };
    }
    return _origAttack(a, d, k);
  };

  var _origUpgrade = upgrade;
  upgrade = function (a) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'upgrade' });
      return { ok: true, msg: '⚓ Yükseltme gönderildi', online: true };
    }
    return _origUpgrade(a);
  };

  var _origBreak = breakAlliance;
  breakAlliance = function (a, t) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'breakAlliance', to: t });
      return { ok: true, msg: '💔 İttifak bozma gönderildi', online: true };
    }
    return _origBreak(a, t);
  };

  var _origReqAlliance = requestAlliance;
  requestAlliance = async function (a, t) {
    if (window.WWMP_ONLINE) {
      if (!window.WWMP_MY_TURN) return { ok: false, msg: 'Sıra sende değil' };
      if (window.WWMP_SEND) window.WWMP_SEND({ type: 'alliance', to: t });
      return { ok: true, msg: '🤝 İttifak teklifi gönderildi', online: true };
    }
    return await _origReqAlliance(a, t);
  };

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

  var _origEndTurn = endTurn;
  endTurn = async function () {
    if (window.WWMP_ONLINE) return;
    return await _origEndTurn();
  };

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

  // ═══════════════ ONLINE SETUP / STATE / END ═══════════════

  window.ooSetupPreview = function (mySlot) {
    if (!gridBase) return;
    window.WWMP_ONLINE = true;
    window.WWMP_MY_TURN = false;

    var mc = document.getElementById('menu-container');
    if (mc) mc.classList.add('hidden');
    var gu = document.getElementById('game-ui');
    if (gu) gu.classList.add('show');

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

  window.ooApplyOnlineState = function (state, mySlot) {
    try {
      window.WWMP_ONLINE = true;
      window.WWMP_MY_TURN = (state.current === mySlot && !state.over);
      window._onlinePlayersCount = state.players ? Object.keys(state.players).length : 1;

      var mc = document.getElementById('menu-container');
      if (mc) mc.classList.add('hidden');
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
      setTimeout(function() {
        if (typeof resize === 'function') resize();
        needDraw = true;
        updateHud();
        updatePanel();
      }, 150);

      updateHud();
      updatePanel();
      needDraw = true;
    } catch (e) {
      safeToast('❌ Online state hatası: ' + e.message.slice(0, 50));
    }
  };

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
      };
    }
  };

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

  // ═══════════════ İTTİFAK TEKLİFİ MODALI ═══════════════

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
      var done = function (v) { m.classList.remove('show'); resolve(v); };
      document.getElementById('alm-rej').onclick = function () { done(false); };
      document.getElementById('alm-acc').onclick = function () { done(true); };
    });
  };

  // ═══════════════ AI MOTORU (Pollinations birincil) ═══════════════

  function parseMoves(raw) {
    var cleaned = String(raw || '').replace(/```json|```/g, '').trim();
    try { return JSON.parse(cleaned); } catch (e) {}
    var m = cleaned.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
    return null;
  }

  // 1) Pollinations.ai — API key gerekmez, ücretsiz
  async function callPollinations(prompt) {
    var url = 'https://text.pollinations.ai/openai';
    var payload = {
      model: 'openai',
      messages: [
        { role: 'system', content: 'Sadece geçerli JSON döndür, başka hiçbir şey yazma.' },
        { role: 'user', content: prompt }
      ],
      jsonMode: true,
      private: true,
      referrer: 'worldwar-mapgame'
    };
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 25000);
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    var txt = await res.text();
    if (!res.ok) {
      var err = new Error('Pollinations HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    var data = JSON.parse(txt);
    var raw = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    return parseMoves(raw);
  }

  // 2) Gemini (opsiyonel)
  async function callGemini(model, prompt) {
    if (!GEMINI_KEY || !GEMINI_KEY.startsWith('AIza')) throw new Error('Gemini key yok');
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
              model + ':generateContent?key=' + encodeURIComponent(GEMINI_KEY);
    var payload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 1500,
        responseMimeType: 'application/json'
      }
    };
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 20000);
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    var txt = await res.text();
    if (!res.ok) {
      var err = new Error('Gemini HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    var data = JSON.parse(txt);
    var cand = data.candidates && data.candidates[0];
    var raw = cand && cand.content && cand.content.parts
      ? cand.content.parts.map(function (p) { return p.text || ''; }).join('')
      : '';
    return parseMoves(raw);
  }

  // 3) Groq (opsiyonel)
  async function callGroq(model, prompt) {
    if (!GROQ_KEY) throw new Error('Groq key yok');
    var url = 'https://api.groq.com/openai/v1/chat/completions';
    var payload = {
      model: model,
      messages: [
        { role: 'system', content: 'Sadece geçerli JSON döndür.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.4,
      max_tokens: 1500,
      response_format: { type: 'json_object' }
    };
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 20000);
    var res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + GROQ_KEY
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    var txt = await res.text();
    if (!res.ok) {
      var err = new Error('Groq HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    var data = JSON.parse(txt);
    var raw = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : '';
    return parseMoves(raw);
  }

  window.fetchAllAIMoves = async function (extremeBots) {
    if (aiBroken) return null;
    if (!extremeBots || !extremeBots.length) return null;

    var botStates = extremeBots.map(function (b) { return buildBotState(b); });
    var prompt = buildBatchSystemPrompt() + '\n\n' + buildBatchUserPrompt(botStates);

    // 1) Pollinations (ana sağlayıcı, key gerekmez)
    try {
      var moves = await callPollinations(prompt);
      if (moves) {
        console.log('🤖 AI (Pollinations):', moves);
        return moves;
      }
    } catch (e) {
      console.warn('Pollinations fail:', e.message);
    }

    // 2) Gemini (opsiyonel)
    if (GEMINI_KEY) {
      for (var i = 0; i < GEMINI_MODELS.length; i++) {
        try {
          var m2 = await callGemini(GEMINI_MODELS[i], prompt);
          if (m2) { console.log('🤖 AI (Gemini):', m2); return m2; }
        } catch (e) {
          if (e.name === 'AbortError') break;
        }
      }
    }

    // 3) Groq (opsiyonel)
    if (GROQ_KEY) {
      for (var j = 0; j < GROQ_MODELS.length; j++) {
        try {
          var m3 = await callGroq(GROQ_MODELS[j], prompt);
          if (m3) { console.log('🤖 AI (Groq):', m3); return m3; }
        } catch (e) {
          if (e.name === 'AbortError') break;
        }
      }
    }

    // 4) Hiçbiri çalışmadı → yerel bota düş
    aiBroken = true;
    safeToast('⚠️ AI servisine ulaşılamadı. Yerel İmkansız bot oynuyor.');
    return null;
  };

  console.log('✅ online_patch.js yüklendi (Pollinations)');
})();
