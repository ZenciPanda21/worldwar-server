(function () {
  'use strict';

  window.WWMP_ONLINE = window.WWMP_ONLINE || false;
  window.WWMP_MY_TURN = window.WWMP_MY_TURN || false;

  function safeToast(m) {
    if (typeof showToast === 'function') showToast(m);
  }

  // ═══════════ OFFLINE/ONLINE KANCALARI ═══════════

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

  // ═══════════ ONLINE SETUP / STATE / END ═══════════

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

  // ═══════════ YEREL SÜPER BOT (İMKANSIZ) ═══════════

  // Ağ AI çağrılarını tamamen iptal et
  fetchAllAIMoves = async function () {
    return null;
  };

  // hardFallbackTurn'ü süper bot ile değiştir
  hardFallbackTurn = async function (b) {
    try {
      if (over || counts[b] <= 0) return;
      var my = counts[b];

      function canAllyWith(t) {
        if (t === b) return false;
        if (allied(b, t)) return false;
        if (group[t] !== 0) return false;
        if (!adj[b].has(t)) return false;
        var g = group[b] || 0;
        var size = g ? members(g) : 1;
        if (size + 1 > maxAlly()) return false;
        return true;
      }

      // 1) Erken oyun: diğer botlarla ittifak kur (oyuncuya karşı blok)
      if (turn <= 3) {
        var botNeighbors = [...adj[b]].filter(function (t) {
          return t !== playerId && counts[t] > 0 && canAllyWith(t);
        });
        if (botNeighbors.length) {
          botNeighbors.sort(function (x, y) { return counts[y] - counts[x]; });
          await botAllianceWithAnim(b, botNeighbors[0]);
          return;
        }
      }

      // 2) Tehdit altındaysak diğer botlarla ittifak dene
      var hostiles = [...adj[b]].filter(function (t) { return counts[t] > 0 && !allied(b, t); });
      var maxThreat = 0;
      hostiles.forEach(function (t) { if (counts[t] > maxThreat) maxThreat = counts[t]; });
      if (maxThreat > my * 1.4) {
        var botAllies = hostiles.filter(function (t) { return t !== playerId && canAllyWith(t); });
        if (botAllies.length) {
          botAllies.sort(function (x, y) { return counts[y] - counts[x]; });
          await botAllianceWithAnim(b, botAllies[0]);
          return;
        }
      }

      // 3) Saldırı adaylarını değerlendir
      function evalTarget(t) {
        if (t === b || counts[t] <= 0) return null;
        if (allied(b, t)) return null;
        var sea = !adj[b].has(t);
        if (sea) {
          if (navy[b] !== 5) return null;
          if (coastCnt[t] === 0) return null;
        }
        var chance = winChance(b, t);
        if (chance <= 0.5) return null;
        var enemy = counts[t];
        var commitAbs = Math.min(enemy, my);
        if (commitAbs <= 0) return null;
        var frac = commitAbs / my;
        if (maxThreat > my * 1.4) frac *= 0.85;
        frac = Math.max(0.1, Math.min(1.0, frac));
        var ev = (2 * chance - 1) * commitAbs;
        var score = ev * (t === playerId ? 1.15 : 1.0);
        return { target: t, chance: chance, ev: ev, score: score, frac: frac };
      }

      var candidates = [];
      for (var t1 of adj[b]) {
        if (counts[t1] > 0 && !allied(b, t1)) {
          var e1 = evalTarget(t1);
          if (e1) candidates.push(e1);
        }
      }
      if (navy[b] === 5) {
        for (var i = 1; i <= M; i++) {
          if (counts[i] > 0 && coastCnt[i] > 0 && i !== b && !adj[b].has(i) && !allied(b, i)) {
            var e2 = evalTarget(i);
            if (e2) candidates.push(e2);
          }
        }
      }

      candidates.sort(function (a, b2) { return b2.score - a.score; });
      var best = candidates.length ? candidates[0] : null;
      var canUp = canUpgrade(b);

      // 4) Yükseltme veya saldırı kararı
      if (canUp && (!best || best.ev < my * 0.12 || turn <= 2)) {
        await botUpgradeWithAnim(b);
        return;
      }

      if (best) {
        var k = Math.max(1, Math.floor(my * best.frac));
        await botAttackWithAnim(b, best.target, k);
        return;
      }

      if (canUp) {
        await botUpgradeWithAnim(b);
        return;
      }

      // 5) Deniz hedefi fallback
      if (navy[b] === 5) {
        var seaTargets = [];
        for (var i2 = 1; i2 <= M; i2++) {
          if (counts[i2] > 0 && coastCnt[i2] > 0 && i2 !== b && !adj[b].has(i2) && !allied(b, i2)) {
            seaTargets.push(i2);
          }
        }
        if (seaTargets.length) {
          seaTargets.sort(function (x, y) { return counts[x] - counts[y]; });
          var st = seaTargets[0];
          await botAttackWithAnim(b, st, Math.max(1, Math.floor(my * 0.5)));
          return;
        }
      }

      // 6) Son çare: bot komşuyla ittifak dene
      var lastAllies = hostiles.filter(function (t) { return t !== playerId && canAllyWith(t); });
      if (lastAllies.length) {
        lastAllies.sort(function (x, y) { return counts[y] - counts[x]; });
        await botAllianceWithAnim(b, lastAllies[0]);
        return;
      }

      // 7) Pas geç
    } catch (e) {
      console.error('Extreme bot error:', e);
    }
  };

  console.log('✅ online_patch.js yüklendi (yerel süper bot)');
})();
