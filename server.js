const http = require('http');
const fs = require('fs');
const path = require('path');
const https = require('https');
const vm = require('vm');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MAX_HUMANS = 6;
const MAX_BOTS = 10;
const TURN_SECONDS = 60;
const ALLIANCE_TIMEOUT = 20000;
const W = 200, H = 70, LAT_N = 84, LAT_S = -58;
const DEFAULT_AI_KEY = process.env.GEMINI_API_KEY || 'AQ.Ab8RN6L03-SGgCxLAzbIytUt2jnuY_PWLC7UbdSDZxcSxn913Q';

const LOADER = `
<script>
(function () {
  window.WW_SERVER = location.origin;
  function load(src) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = resolve;
      document.head.appendChild(s);
    });
  }
  window.addEventListener('load', function () {
    setTimeout(function () {
      load('/online_patch.js').then(function () {
        return load('/mp.js');
      });
    }, 250);
  });
})();
</script>
`;

let gridBase = null;
let names = [''];
let M = 0;

function inPoly(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function fetchText(url) {
  return new Promise((res, rej) => {
    https.get(url, r => {
      if (r.statusCode !== 200) return rej(new Error('HTTP ' + r.statusCode));
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => res(d));
      r.on('error', rej);
    }).on('error', rej);
  });
}

async function loadMap() {
  const text = await fetchText('https://cdn.amcharts.com/lib/5/geodata/worldLow.js');
  const ctx = { window: {}, self: {}, navigator: {}, console };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(text, ctx);
  const data = ctx.am5geodata_worldLow;
  if (!data || !data.features) throw new Error('Harita verisi okunamadi');
  buildGrid(data.features);
}

function buildGrid(features) {
  const feats = features.map(f => {
    const g = f.geometry;
    let polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    const wrap = polys.some(p => p.some(r => {
      let lo = 1e9, hi = -1e9;
      r.forEach(([x]) => { if (x < lo) lo = x; if (x > hi) hi = x; });
      return hi - lo > 180;
    }));
    if (wrap) polys = polys.map(p => p.map(r => r.map(([x, y]) => [x < 0 ? x + 360 : x, y])));
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    polys.forEach(p => p.forEach(r => r.forEach(([x, y]) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    })));
    return { name: f.properties.name || '?', polys, wrap, minX, maxX, minY, maxY };
  });
  M = feats.length;
  names = [''].concat(feats.map(f => f.name));
  gridBase = new Int16Array(W * H);
  for (let y = 0; y < H; y++) {
    const lat = LAT_N - (y + 0.5) * (LAT_N - LAT_S) / H;
    for (let x = 0; x < W; x++) {
      const lon = -180 + (x + 0.5) * 360 / W;
      let owner = 0;
      for (let f = 0; f < M && !owner; f++) {
        const F = feats[f];
        const sLon = F.wrap && lon < 0 ? lon + 360 : lon;
        if (sLon < F.minX || sLon > F.maxX || lat < F.minY || lat > F.maxY) continue;
        for (const poly of F.polys) {
          if (inPoly(sLon, lat, poly)) { owner = f + 1; break; }
        }
      }
      gridBase[y * W + x] = owner;
    }
  }
}

function NB8(i) {
  const x = i % W, y = (i / W) | 0, r = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H) r.push(ny * W + nx);
  }
  return r;
}

function newGame() {
  return {
    grid: gridBase.slice(),
    counts: new Int32Array(M + 1),
    coast: new Int32Array(M + 1),
    adj: Array.from({ length: M + 1 }, () => new Set()),
    navy: new Int8Array(M + 1),
    group: new Int32Array(M + 1),
    baseCells: new Int32Array(M + 1),
    landTotal: 0,
    players: {},
    order: [],
    turnIdx: 0,
    turn: 1,
    over: false,
    winner: null,
    groupSeq: 1,
    log: []
  };
}

function recompute(g) {
  g.counts.fill(0);
  g.coast.fill(0);
  g.adj = Array.from({ length: M + 1 }, () => new Set());
  g.baseCells = new Int32Array(M + 1);
  g.landTotal = 0;
  for (let i = 0; i < g.grid.length; i++) {
    if (g.grid[i]) { g.baseCells[g.grid[i]]++; g.landTotal++; }
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = g.grid[i];
    if (!o) continue;
    g.counts[o]++;
    const coast = (x > 0 && g.grid[i - 1] === 0) || (x < W - 1 && g.grid[i + 1] === 0) ||
                  (y > 0 && g.grid[i - W] === 0) || (y < H - 1 && g.grid[i + W] === 0);
    if (coast) g.coast[o]++;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy; if (ny < 0 || ny >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; if (nx < 0 || nx >= W) continue;
        const b = g.grid[ny * W + nx];
        if (b && b !== o) g.adj[o].add(b);
      }
    }
  }
}

function allied(g, a, b) { return g.group[a] !== 0 && g.group[a] === g.group[b]; }
function members(g, grp) { let c = 0; for (let i = 1; i <= M; i++) if (g.group[i] === grp) c++; return c; }
function maxAlly(g) { return Math.max(1, Math.floor(Object.keys(g.players).length / 2)); }

function winChance(g, a, d) {
  const r = g.counts[a] / (g.counts[a] + g.counts[d]);
  const c = Math.min(0.65, Math.max(0.40, 0.5 + (r - 0.5) * 0.8));
  return Math.min(0.95, Math.max(0.05, c));
}

function transfer(g, from, to, k, sea) {
  const target = sea ? 0 : to;
  const isSeed = i => {
    if (g.grid[i] !== from) return false;
    const x = i % W, y = (i / W) | 0;
    return (x > 0 && g.grid[i - 1] === target) || (x < W - 1 && g.grid[i + 1] === target) ||
           (y > 0 && g.grid[i - W] === target) || (y < H - 1 && g.grid[i + W] === target);
  };
  const seed = () => { const s = []; for (let i = 0; i < W * H; i++) if (isSeed(i)) s.push(i); return s; };
  let queue = seed(), moved = 0;
  while (moved < k) {
    if (!queue.length) { queue = seed(); if (!queue.length) break; }
    const i = queue.shift(); if (g.grid[i] !== from) continue;
    g.grid[i] = to; moved++;
    for (const nb of NB8(i)) if (g.grid[nb] === from) queue.push(nb);
  }
  return moved;
}

function isIsland(g, c) {
  for (let i = 0; i < W * H; i++) {
    if (g.grid[i] !== c) continue;
    for (const nb of NB8(i)) if (g.grid[nb] && g.grid[nb] !== c) return false;
  }
  return true;
}

function canUpgrade(g, a) {
  if (g.navy[a] >= 5) return false;
  if (g.coast[a] === 0 && !isIsland(g, a)) return false;
  const lv = g.navy[a] + 1;
  const req = g.baseCells[a] + Math.max(lv, Math.ceil(g.baseCells[a] * 0.05 * lv));
  return g.counts[a] >= req;
}

function doAttack(g, a, d, k) {
  if (a === d || g.counts[a] <= 0 || g.counts[d] <= 0) return { ok: false, msg: 'Saldırı yapılamaz' };
  if (allied(g, a, d)) return { ok: false, msg: 'Müttefike saldıramazsın' };
  const sea = !g.adj[a].has(d);
  if (sea && !(g.navy[a] === 5 && g.coast[d] > 0)) return { ok: false, msg: 'Deniz saldırısı için Lv5 donanma gerekli' };
  k = Math.max(1, Math.min(k, g.counts[a]));
  const chance = winChance(g, a, d);
  let msg;
  if (Math.random() < chance) {
    const m = transfer(g, d, a, Math.min(k, g.counts[d]), sea);
    msg = `${names[a]} → ${names[d]}: ${m} kare ele geçirdi`;
  } else if (sea) {
    msg = `${names[a]} deniz saldırısında ${names[d]}'e yenildi`;
  } else {
    const m = transfer(g, a, d, Math.min(k, g.counts[a]), false);
    msg = `${names[a]}, ${names[d]}'e ${m} kare kaybetti`;
  }
  recompute(g);
  return { ok: true, msg };
}

function doUpgrade(g, a) {
  if (!canUpgrade(g, a)) return { ok: false, msg: 'Donanma yükseltilemez' };
  g.navy[a]++;
  return { ok: true, msg: `${names[a]} donanma Lv${g.navy[a]}` };
}

function doAllianceCreate(g, a, t) {
  if (g.group[a] && g.group[a] === g.group[t]) return { ok: false, msg: 'Zaten müttefik' };
  if (g.group[t]) return { ok: false, msg: 'Hedef başka ittifakta' };
  if (!g.adj[a].has(t)) return { ok: false, msg: 'Sadece komşularla ittifak kurulabilir' };
  const grp = g.group[a] || g.groupSeq;
  const size = g.group[a] ? members(g, grp) : 1;
  if (size + 1 > maxAlly(g)) return { ok: false, msg: `İttifak limiti: ${maxAlly(g)}` };
  if (!g.group[a]) g.groupSeq++;
  g.group[a] = grp;
  g.group[t] = grp;
  return { ok: true, msg: `${names[a]} - ${names[t]} ittifak kuruldu` };
}

function doBreakAlliance(g, a, t) {
  if (!(g.group[a] && g.group[a] === g.group[t])) return { ok: false, msg: 'Müttefik değilsiniz' };
  const grp = g.group[a];
  g.group[t] = 0;
  if (members(g, grp) < 2) {
    for (let i = 1; i <= M; i++) if (g.group[i] === grp) g.group[i] = 0;
  }
  return { ok: true, msg: `${names[a]} - ${names[t]} ittifakı bozuldu` };
}

function checkEnd(g) {
  const alive = g.order.filter(s => g.counts[s] > 0);
  if (alive.length === 0) { g.over = true; g.winner = null; return true; }
  if (alive.length === 1) { g.over = true; g.winner = alive[0]; return true; }
  return false;
}

function botDecideAlliance(g, targetSlot, proposerSlot) {
  const d = g.players[targetSlot].diff || 'medium';
  const ratio = g.counts[proposerSlot] / Math.max(1, g.counts[targetSlot]);
  let chance = 0.5;
  if (d === 'easy') chance = 0.75;
  else if (d === 'medium') chance = 0.55;
  else if (d === 'hard') chance = ratio > 1.3 ? 0.7 : 0.25;
  else if (d === 'extreme') chance = ratio > 1.8 ? 0.6 : 0.1;
  return Math.random() < chance;
}

function botTurn(g, slot) {
  const d = g.players[slot].diff;
  const mine = g.counts[slot];
  if (mine === 0) return;
  const hard = d === 'hard' || d === 'extreme', med = d === 'medium';

  if (canUpgrade(g, slot) && Math.random() < (hard ? 0.9 : med ? 0.6 : 0.3)) {
    const r = doUpgrade(g, slot);
    if (r.ok) g.log.push(r.msg);
    return;
  }

  if (d === 'easy') {
    const nb = [...g.adj[slot]].filter(t => g.counts[t] > 0 && !allied(g, slot, t));
    if (nb.length && Math.random() < 0.7) {
      const t = nb[Math.floor(Math.random() * nb.length)];
      const k = Math.max(1, Math.floor(mine * (0.3 + Math.random() * 0.4)));
      g.log.push(doAttack(g, slot, t, k).msg);
    }
    return;
  }

  const nb = [...g.adj[slot]].filter(t => g.counts[t] > 0 && !allied(g, slot, t));
  nb.sort((x, y) => g.counts[x] - g.counts[y]);
  if (!nb.length) return;

  const weak = hard ? nb.find(t => g.counts[t] < mine * 0.8) : nb.find(t => g.counts[t] < mine);
  if (weak !== undefined) {
    let commit = hard
      ? Math.floor(mine * (mine / Math.max(1, g.counts[weak]) > 2 ? 0.9 : 0.8))
      : Math.floor(mine * (0.5 + Math.random() * 0.3));
    commit = Math.max(1, Math.min(mine, commit));
    g.log.push(doAttack(g, slot, weak, commit).msg);
    return;
  }

  if (hard || Math.random() < 0.5) {
    const k = Math.max(1, Math.floor(mine * (hard ? 0.6 : 0.4)));
    g.log.push(doAttack(g, slot, nb[0], k).msg);
  }
}

const rooms = {};
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  let c;
  do { c = ''; for (let i = 0; i < 6; i++) c += CHARS[Math.floor(Math.random() * CHARS.length)]; }
  while (rooms[c]);
  return c;
}

function publicRoom(r) {
  return {
    code: r.code,
    host: r.host,
    state: r.state,
    bots: r.bots,
    diff: r.diff,
    names,
    players: r.players.map(p => ({
      id: p.id,
      name: p.name,
      slot: p.slot ?? null,
      rerolls: p.rerolls ?? 0,
      ready: !!p.ready
    }))
  };
}

function broadcastRoom(code) {
  const r = rooms[code];
  if (!r) return;
  io.to(code).emit('roomUpdate', publicRoom(r));
}

function broadcastGame(code) {
  const r = rooms[code];
  if (!r || !r.game) return;
  const g = r.game;
  io.to(code).emit('gameState', {
    grid: Array.from(g.grid),
    counts: Array.from(g.counts),
    navy: Array.from(g.navy),
    group: Array.from(g.group),
    names,
    turn: g.turn,
    over: g.over,
    winner: g.winner,
    current: g.order[g.turnIdx] ?? null,
    deadline: r.turnDeadline,
    players: Object.fromEntries(Object.entries(g.players).map(([s, p]) => [
      s, { name: p.name, isBot: p.isBot, diff: p.diff || null, socketId: p.socketId || null }
    ])),
    order: g.order,
    log: g.log.slice(-6)
  });
}

function startGame(code) {
  const r = rooms[code];
  if (!r || r.state !== 'lobby' || !gridBase) return;
  const totalSlots = r.players.length + r.bots;
  if (totalSlots < 2) return;

  const g = newGame();
  const lands = [];
  for (let i = 1; i <= M; i++) if (g.baseCells[i] > 0) lands.push(i);
  for (let i = lands.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [lands[i], lands[j]] = [lands[j], lands[i]];
  }
  const slots = lands.slice(0, totalSlots);

  r.players.forEach((p, idx) => {
    p.slot = slots[idx];
    p.rerolls = 3 + ((p.perks && p.perks.extraRerolls) || 0);
    p.ready = false;
  });
  for (let b = 0; b < r.bots; b++) {
    const s = slots[r.players.length + b];
    g.players[s] = { name: 'Bot ' + (b + 1), isBot: true, diff: r.diff };
  }
  r.players.forEach(p => {
    g.players[p.slot] = { name: p.name, isBot: false, socketId: p.id };
  });
  g.order = slots;
  r.game = g;
  r.state = 'setup';
  broadcastRoom(code);
}

function beginPlaying(code) {
  const r = rooms[code];
  if (!r || !r.game) return;
  const g = r.game;
  g.order.forEach(s => { if (isIsland(g, s) && g.navy[s] === 0) g.navy[s] = 1; });
  r.state = 'playing';
  recompute(g);
  broadcastRoom(code);
  roundStart(code);
}

function roundStart(code) {
  const r = rooms[code];
  if (!r || !r.game || r.state !== 'playing') return;
  const g = r.game;

  if (checkEnd(g)) return endRoom(code);

  while (g.turnIdx < g.order.length && g.counts[g.order[g.turnIdx]] === 0) g.turnIdx++;
  if (g.turnIdx >= g.order.length) return nextRound(code);

  const slot = g.order[g.turnIdx];
  const p = g.players[slot];

  if (p.isBot) {
    botTurn(g, slot);
    recompute(g);
    g.turnIdx++;
    broadcastGame(code);
    return roundStart(code);
  }

  r.turnDeadline = Date.now() + TURN_SECONDS * 1000;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    g.log.push(`⏱️ ${p.name} süresini doldurdu, sıra geçti`);
    g.turnIdx++;
    broadcastGame(code);
    roundStart(code);
  }, TURN_SECONDS * 1000);
  broadcastGame(code);
}

function nextRound(code) {
  const r = rooms[code];
  const g = r.game;
  g.turnIdx = 0;
  g.turn++;
  r.turnDeadline = null;
  broadcastGame(code);
  roundStart(code);
}

function endRoom(code) {
  const r = rooms[code];
  if (!r) return;
  clearTimeout(r.timer);
  r.state = 'over';
  broadcastGame(code);
  broadcastRoom(code);
}

function handleAction(code, socket, action) {
  return new Promise(resolve => {
    const r = rooms[code];
    if (!r || r.state !== 'playing' || !r.game || r.game.over) {
      return resolve({ ok: false, msg: 'Oyun aktif değil' });
    }
    const g = r.game;
    const slot = g.order[g.turnIdx];
    const p = g.players[slot];
    if (!p || p.isBot || p.socketId !== socket.id) {
      return resolve({ ok: false, msg: 'Sıra sende değil' });
    }

    const finish = res => {
      if (res.ok) {
        g.log.push(res.msg);
        recompute(g);
        clearTimeout(r.timer);
        g.turnIdx++;
        if (checkEnd(g)) { endRoom(code); return resolve(res); }
        broadcastGame(code);
        roundStart(code);
      }
      resolve(res);
    };

    const to = Number(action.to);

    if (action.type === 'attack') return finish(doAttack(g, slot, to, Number(action.k) || 1));
    if (action.type === 'upgrade') return finish(doUpgrade(g, slot));
    if (action.type === 'pass') return finish({ ok: true, msg: `${p.name} geçti` });
    if (action.type === 'breakAlliance') return finish(doBreakAlliance(g, slot, to));

    if (action.type === 'alliance') {
      const tp = g.players[to];
      if (!tp) return finish({ ok: false, msg: 'Hedef yok' });
      if (allied(g, slot, to)) return finish({ ok: false, msg: 'Zaten müttefik' });

      if (tp.isBot) {
        const accepted = botDecideAlliance(g, to, slot);
        if (accepted) return finish(doAllianceCreate(g, slot, to));
        return finish({ ok: true, msg: `${names[to]} ittifak teklifini reddetti` });
      }

      clearTimeout(r.timer);
      r.pendingAlliance = r.pendingAlliance || {};
      const pendingKey = slot;
      r.pendingAlliance[pendingKey] = { resolve: null, targetSocketId: tp.socketId };

      let resolved = false;
      const responsePromise = new Promise(res => {
        r.pendingAlliance[pendingKey].resolve = val => { if (!resolved) { resolved = true; res(val); } };
      });
      const timeoutPromise = new Promise(res => setTimeout(() => { if (!resolved) { resolved = true; res(false); } }, ALLIANCE_TIMEOUT));

      io.to(tp.socketId).emit('allianceIncoming', {
        fromSlot: slot,
        fromName: p.name,
        fromCountry: names[slot]
      });

      Promise.race([responsePromise, timeoutPromise]).then(accepted => {
        delete r.pendingAlliance[pendingKey];
        if (accepted) finish(doAllianceCreate(g, slot, to));
        else finish({ ok: true, msg: `${names[to]} ittifak teklifini reddetti` });
      });
      return;
    }
    finish({ ok: false, msg: 'Bilinmeyen hamle' });
  });
}

function sendFile(res, file, type) {
  fs.readFile(path.join(__dirname, 'public', file), (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(file + ' bulunamadi');
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('ok');
  }

  if (url === '/ai-proxy' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const model = parsed.model || 'gemini-2.0-flash';
        const payload = parsed.payload || parsed;
        const key = DEFAULT_AI_KEY;
        const r1 = await fetch('https://aiplatform.googleapis.com/v1/publishers/google/models/' + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload)
        });
        const text1 = await r1.text();
        if (r1.ok) {
          res.writeHead(r1.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          return res.end(text1);
        }
        const r2 = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload)
        });
        const text2 = await r2.text();
        res.writeHead(r2.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(text2);
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (url === '/' || url === '/oyun.html') {
    return fs.readFile(path.join(__dirname, 'public', 'oyun.html'), 'utf8', (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Oyun dosyasi bulunamadi');
      }
      const page = html.includes('</body>') ? html.replace('</body>', () => LOADER + '</body>') : html + LOADER;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(page);
    });
  }

  if (url === '/mp.js') return sendFile(res, 'mp.js', 'application/javascript; charset=utf-8');
  if (url === '/online_patch.js') return sendFile(res, 'online_patch.js', 'application/javascript; charset=utf-8');

  res.writeHead(404);
  res.end();
});

const io = new Server(server, { cors: { origin: '*' } });

function cleanName(n) { return String(n || 'Oyuncu').trim().slice(0, 12) || 'Oyuncu'; }
function findRoomOf(socket) { return [...socket.rooms].find(c => rooms[c]); }

io.on('connection', socket => {
  socket.on('createRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    if (!gridBase) return ack({ ok: false, msg: 'Harita yükleniyor' });
    const code = makeCode();
    rooms[code] = {
      code, host: socket.id, state: 'lobby',
      players: [{ id: socket.id, name: cleanName(data && data.name), perks: (data && data.perks) || {} }],
      bots: 0, diff: 'medium', game: null, timer: null, turnDeadline: null, pendingAlliance: {}
    };
    socket.join(code);
    ack({ ok: true, code });
    broadcastRoom(code);
  });

  socket.on('joinRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = String((data && data.code) || '').trim().toUpperCase();
    const r = rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda bulunamadı' });
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun başladı' });
    if (r.players.some(p => p.id === socket.id)) return ack({ ok: true, code });
    if (r.players.length >= MAX_HUMANS) return ack({ ok: false, msg: 'Oda dolu' });
    r.players.push({ id: socket.id, name: cleanName(data && data.name), perks: (data && data.perks) || {} });
    socket.join(code);
    ack({ ok: true, code });
    broadcastRoom(code);
  });

  socket.on('setBots', data => {
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.host !== socket.id || r.state !== 'lobby') return;
    r.bots = Math.max(0, Math.min(MAX_BOTS, Number(data && data.bots) || 0));
    r.diff = ['easy', 'medium', 'hard', 'extreme'].includes(data && data.diff) ? data.diff : 'medium';
    broadcastRoom(code);
  });

  socket.on('startGame', cb => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda yok' });
    if (r.host !== socket.id) return ack({ ok: false, msg: 'Sadece kurucu başlatabilir' });
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun zaten başladı' });
    if (r.players.length + r.bots < 2) return ack({ ok: false, msg: 'En az 2 oyuncu gerekli' });
    startGame(code);
    ack({ ok: true });
  });

  socket.on('setupReroll', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.state !== 'setup') return ack({ ok: false, msg: 'Kurulum aşamasında değil' });
    const p = r.players.find(x => x.id === socket.id);
    if (!p || p.ready) return ack({ ok: false, msg: 'Hazırsın' });
    if (p.rerolls <= 0) return ack({ ok: false, msg: 'Hakkın kalmadı' });

    const g = r.game;
    const used = new Set(r.players.map(x => x.slot));
    const candidates = [];
    for (let i = 1; i <= M; i++) {
      if (g.baseCells[i] > 0 && !used.has(i)) candidates.push(i);
    }
    if (!candidates.length) return ack({ ok: false, msg: 'Uygun ülke yok' });
    const newSlot = candidates[Math.floor(Math.random() * candidates.length)];
    const oldPlayerObj = g.players[p.slot];
    delete g.players[p.slot];
    g.players[newSlot] = { ...oldPlayerObj, name: p.name, isBot: false, socketId: p.id };
    g.order[g.order.indexOf(p.slot)] = newSlot;
    p.slot = newSlot;
    p.rerolls--;
    recompute(g);
    ack({ ok: true });
    broadcastRoom(code);
  });

  socket.on('setupReady', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.state !== 'setup') return ack({ ok: false, msg: 'Kurulum aşamasında değil' });
    const p = r.players.find(x => x.id === socket.id);
    if (!p) return ack({ ok: false, msg: 'Oyuncu yok' });
    p.ready = true;
    ack({ ok: true });
    broadcastRoom(code);
    if (r.players.every(x => x.ready)) beginPlaying(code);
  });

  socket.on('action', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    if (!code) return ack({ ok: false, msg: 'Odada değilsin' });
    handleAction(code, socket, data || {}).then(ack);
  });

  socket.on('allianceResponse', (data) => {
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || !r.game || !r.pendingAlliance) return;
    const keys = Object.keys(r.pendingAlliance);
    for (const k of keys) {
      const pend = r.pendingAlliance[k];
      if (pend && pend.resolve && pend.targetSocketId === socket.id) {
        pend.resolve(!!data.accepted);
        break;
      }
    }
  });

  socket.on('leaveRoom', () => removeFromRoom(socket));
  socket.on('disconnect', () => removeFromRoom(socket));
});

function removeFromRoom(socket) {
  for (const code of Object.keys(rooms)) {
    const r = rooms[code];
    const idx = r.players.findIndex(p => p.id === socket.id);
    if (idx === -1) continue;
    r.players.splice(idx, 1);
    socket.leave(code);
    if (r.players.length === 0) { clearTimeout(r.timer); delete rooms[code]; continue; }
    if (r.host === socket.id) r.host = r.players[0].id;
    if (r.game && r.state === 'playing') {
      const slot = Object.keys(r.game.players).find(s => r.game.players[s].socketId === socket.id);
      if (slot) {
        const p = r.game.players[slot];
        p.isBot = true; p.diff = r.diff; p.socketId = null; p.name += ' (bot)';
        r.game.log.push(`${p.name} bağlantısı koptu, bot devraldı`);
        if (r.game.order[r.game.turnIdx] === Number(slot)) {
          clearTimeout(r.timer);
          roundStart(code);
        }
      }
    }
    broadcastRoom(code);
  }
}

loadMap()
  .then(() => console.log('Harita hazır, M =', M))
  .catch(e => console.error('Harita yüklenemedi:', e.message));

server.listen(PORT, '0.0.0.0', () => console.log('Sunucu calisiyor:', PORT));const http = require('http');
const fs = require('fs');
const path = require('path');
const https = require('https');
const vm = require('vm');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MAX_HUMANS = 6;
const MAX_BOTS = 10;
const TURN_SECONDS = 60;
const ALLIANCE_TIMEOUT = 20000;
const W = 200, H = 70, LAT_N = 84, LAT_S = -58;
const DEFAULT_AI_KEY = process.env.GEMINI_API_KEY || 'AQ.Ab8RN6L03-SGgCxLAzbIytUt2jnuY_PWLC7UbdSDZxcSxn913Q';

const LOADER = `
<script>
(function () {
  window.WW_SERVER = location.origin;
  function load(src) {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = resolve;
      document.head.appendChild(s);
    });
  }
  window.addEventListener('load', function () {
    setTimeout(function () {
      load('/online_patch.js').then(function () {
        return load('/mp.js');
      });
    }, 250);
  });
})();
</script>
`;

let gridBase = null;
let names = [''];
let M = 0;

function inPoly(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function fetchText(url) {
  return new Promise((res, rej) => {
    https.get(url, r => {
      if (r.statusCode !== 200) return rej(new Error('HTTP ' + r.statusCode));
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => res(d));
      r.on('error', rej);
    }).on('error', rej);
  });
}

async function loadMap() {
  const text = await fetchText('https://cdn.amcharts.com/lib/5/geodata/worldLow.js');
  const ctx = { window: {}, self: {}, navigator: {}, console };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(text, ctx);
  const data = ctx.am5geodata_worldLow;
  if (!data || !data.features) throw new Error('Harita verisi okunamadi');
  buildGrid(data.features);
}

function buildGrid(features) {
  const feats = features.map(f => {
    const g = f.geometry;
    let polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    const wrap = polys.some(p => p.some(r => {
      let lo = 1e9, hi = -1e9;
      r.forEach(([x]) => { if (x < lo) lo = x; if (x > hi) hi = x; });
      return hi - lo > 180;
    }));
    if (wrap) polys = polys.map(p => p.map(r => r.map(([x, y]) => [x < 0 ? x + 360 : x, y])));
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    polys.forEach(p => p.forEach(r => r.forEach(([x, y]) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    })));
    return { name: f.properties.name || '?', polys, wrap, minX, maxX, minY, maxY };
  });
  M = feats.length;
  names = [''].concat(feats.map(f => f.name));
  gridBase = new Int16Array(W * H);
  for (let y = 0; y < H; y++) {
    const lat = LAT_N - (y + 0.5) * (LAT_N - LAT_S) / H;
    for (let x = 0; x < W; x++) {
      const lon = -180 + (x + 0.5) * 360 / W;
      let owner = 0;
      for (let f = 0; f < M && !owner; f++) {
        const F = feats[f];
        const sLon = F.wrap && lon < 0 ? lon + 360 : lon;
        if (sLon < F.minX || sLon > F.maxX || lat < F.minY || lat > F.maxY) continue;
        for (const poly of F.polys) {
          if (inPoly(sLon, lat, poly)) { owner = f + 1; break; }
        }
      }
      gridBase[y * W + x] = owner;
    }
  }
}

function NB8(i) {
  const x = i % W, y = (i / W) | 0, r = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H) r.push(ny * W + nx);
  }
  return r;
}

function newGame() {
  return {
    grid: gridBase.slice(),
    counts: new Int32Array(M + 1),
    coast: new Int32Array(M + 1),
    adj: Array.from({ length: M + 1 }, () => new Set()),
    navy: new Int8Array(M + 1),
    group: new Int32Array(M + 1),
    baseCells: new Int32Array(M + 1),
    landTotal: 0,
    players: {},
    order: [],
    turnIdx: 0,
    turn: 1,
    over: false,
    winner: null,
    groupSeq: 1,
    log: []
  };
}

function recompute(g) {
  g.counts.fill(0);
  g.coast.fill(0);
  g.adj = Array.from({ length: M + 1 }, () => new Set());
  g.baseCells = new Int32Array(M + 1);
  g.landTotal = 0;
  for (let i = 0; i < g.grid.length; i++) {
    if (g.grid[i]) { g.baseCells[g.grid[i]]++; g.landTotal++; }
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = g.grid[i];
    if (!o) continue;
    g.counts[o]++;
    const coast = (x > 0 && g.grid[i - 1] === 0) || (x < W - 1 && g.grid[i + 1] === 0) ||
                  (y > 0 && g.grid[i - W] === 0) || (y < H - 1 && g.grid[i + W] === 0);
    if (coast) g.coast[o]++;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy; if (ny < 0 || ny >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; if (nx < 0 || nx >= W) continue;
        const b = g.grid[ny * W + nx];
        if (b && b !== o) g.adj[o].add(b);
      }
    }
  }
}

function allied(g, a, b) { return g.group[a] !== 0 && g.group[a] === g.group[b]; }
function members(g, grp) { let c = 0; for (let i = 1; i <= M; i++) if (g.group[i] === grp) c++; return c; }
function maxAlly(g) { return Math.max(1, Math.floor(Object.keys(g.players).length / 2)); }

function winChance(g, a, d) {
  const r = g.counts[a] / (g.counts[a] + g.counts[d]);
  const c = Math.min(0.65, Math.max(0.40, 0.5 + (r - 0.5) * 0.8));
  return Math.min(0.95, Math.max(0.05, c));
}

function transfer(g, from, to, k, sea) {
  const target = sea ? 0 : to;
  const isSeed = i => {
    if (g.grid[i] !== from) return false;
    const x = i % W, y = (i / W) | 0;
    return (x > 0 && g.grid[i - 1] === target) || (x < W - 1 && g.grid[i + 1] === target) ||
           (y > 0 && g.grid[i - W] === target) || (y < H - 1 && g.grid[i + W] === target);
  };
  const seed = () => { const s = []; for (let i = 0; i < W * H; i++) if (isSeed(i)) s.push(i); return s; };
  let queue = seed(), moved = 0;
  while (moved < k) {
    if (!queue.length) { queue = seed(); if (!queue.length) break; }
    const i = queue.shift(); if (g.grid[i] !== from) continue;
    g.grid[i] = to; moved++;
    for (const nb of NB8(i)) if (g.grid[nb] === from) queue.push(nb);
  }
  return moved;
}

function isIsland(g, c) {
  for (let i = 0; i < W * H; i++) {
    if (g.grid[i] !== c) continue;
    for (const nb of NB8(i)) if (g.grid[nb] && g.grid[nb] !== c) return false;
  }
  return true;
}

function canUpgrade(g, a) {
  if (g.navy[a] >= 5) return false;
  if (g.coast[a] === 0 && !isIsland(g, a)) return false;
  const lv = g.navy[a] + 1;
  const req = g.baseCells[a] + Math.max(lv, Math.ceil(g.baseCells[a] * 0.05 * lv));
  return g.counts[a] >= req;
}

function doAttack(g, a, d, k) {
  if (a === d || g.counts[a] <= 0 || g.counts[d] <= 0) return { ok: false, msg: 'Saldırı yapılamaz' };
  if (allied(g, a, d)) return { ok: false, msg: 'Müttefike saldıramazsın' };
  const sea = !g.adj[a].has(d);
  if (sea && !(g.navy[a] === 5 && g.coast[d] > 0)) return { ok: false, msg: 'Deniz saldırısı için Lv5 donanma gerekli' };
  k = Math.max(1, Math.min(k, g.counts[a]));
  const chance = winChance(g, a, d);
  let msg;
  if (Math.random() < chance) {
    const m = transfer(g, d, a, Math.min(k, g.counts[d]), sea);
    msg = `${names[a]} → ${names[d]}: ${m} kare ele geçirdi`;
  } else if (sea) {
    msg = `${names[a]} deniz saldırısında ${names[d]}'e yenildi`;
  } else {
    const m = transfer(g, a, d, Math.min(k, g.counts[a]), false);
    msg = `${names[a]}, ${names[d]}'e ${m} kare kaybetti`;
  }
  recompute(g);
  return { ok: true, msg };
}

function doUpgrade(g, a) {
  if (!canUpgrade(g, a)) return { ok: false, msg: 'Donanma yükseltilemez' };
  g.navy[a]++;
  return { ok: true, msg: `${names[a]} donanma Lv${g.navy[a]}` };
}

function doAllianceCreate(g, a, t) {
  if (g.group[a] && g.group[a] === g.group[t]) return { ok: false, msg: 'Zaten müttefik' };
  if (g.group[t]) return { ok: false, msg: 'Hedef başka ittifakta' };
  if (!g.adj[a].has(t)) return { ok: false, msg: 'Sadece komşularla ittifak kurulabilir' };
  const grp = g.group[a] || g.groupSeq;
  const size = g.group[a] ? members(g, grp) : 1;
  if (size + 1 > maxAlly(g)) return { ok: false, msg: `İttifak limiti: ${maxAlly(g)}` };
  if (!g.group[a]) g.groupSeq++;
  g.group[a] = grp;
  g.group[t] = grp;
  return { ok: true, msg: `${names[a]} - ${names[t]} ittifak kuruldu` };
}

function doBreakAlliance(g, a, t) {
  if (!(g.group[a] && g.group[a] === g.group[t])) return { ok: false, msg: 'Müttefik değilsiniz' };
  const grp = g.group[a];
  g.group[t] = 0;
  if (members(g, grp) < 2) {
    for (let i = 1; i <= M; i++) if (g.group[i] === grp) g.group[i] = 0;
  }
  return { ok: true, msg: `${names[a]} - ${names[t]} ittifakı bozuldu` };
}

function checkEnd(g) {
  const alive = g.order.filter(s => g.counts[s] > 0);
  if (alive.length === 0) { g.over = true; g.winner = null; return true; }
  if (alive.length === 1) { g.over = true; g.winner = alive[0]; return true; }
  return false;
}

function botDecideAlliance(g, targetSlot, proposerSlot) {
  const d = g.players[targetSlot].diff || 'medium';
  const ratio = g.counts[proposerSlot] / Math.max(1, g.counts[targetSlot]);
  let chance = 0.5;
  if (d === 'easy') chance = 0.75;
  else if (d === 'medium') chance = 0.55;
  else if (d === 'hard') chance = ratio > 1.3 ? 0.7 : 0.25;
  else if (d === 'extreme') chance = ratio > 1.8 ? 0.6 : 0.1;
  return Math.random() < chance;
}

function botTurn(g, slot) {
  const d = g.players[slot].diff;
  const mine = g.counts[slot];
  if (mine === 0) return;
  const hard = d === 'hard' || d === 'extreme', med = d === 'medium';

  if (canUpgrade(g, slot) && Math.random() < (hard ? 0.9 : med ? 0.6 : 0.3)) {
    const r = doUpgrade(g, slot);
    if (r.ok) g.log.push(r.msg);
    return;
  }

  if (d === 'easy') {
    const nb = [...g.adj[slot]].filter(t => g.counts[t] > 0 && !allied(g, slot, t));
    if (nb.length && Math.random() < 0.7) {
      const t = nb[Math.floor(Math.random() * nb.length)];
      const k = Math.max(1, Math.floor(mine * (0.3 + Math.random() * 0.4)));
      g.log.push(doAttack(g, slot, t, k).msg);
    }
    return;
  }

  const nb = [...g.adj[slot]].filter(t => g.counts[t] > 0 && !allied(g, slot, t));
  nb.sort((x, y) => g.counts[x] - g.counts[y]);
  if (!nb.length) return;

  const weak = hard ? nb.find(t => g.counts[t] < mine * 0.8) : nb.find(t => g.counts[t] < mine);
  if (weak !== undefined) {
    let commit = hard
      ? Math.floor(mine * (mine / Math.max(1, g.counts[weak]) > 2 ? 0.9 : 0.8))
      : Math.floor(mine * (0.5 + Math.random() * 0.3));
    commit = Math.max(1, Math.min(mine, commit));
    g.log.push(doAttack(g, slot, weak, commit).msg);
    return;
  }

  if (hard || Math.random() < 0.5) {
    const k = Math.max(1, Math.floor(mine * (hard ? 0.6 : 0.4)));
    g.log.push(doAttack(g, slot, nb[0], k).msg);
  }
}

const rooms = {};
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  let c;
  do { c = ''; for (let i = 0; i < 6; i++) c += CHARS[Math.floor(Math.random() * CHARS.length)]; }
  while (rooms[c]);
  return c;
}

function publicRoom(r) {
  return {
    code: r.code,
    host: r.host,
    state: r.state,
    bots: r.bots,
    diff: r.diff,
    names,
    players: r.players.map(p => ({
      id: p.id,
      name: p.name,
      slot: p.slot ?? null,
      rerolls: p.rerolls ?? 0,
      ready: !!p.ready
    }))
  };
}

function broadcastRoom(code) {
  const r = rooms[code];
  if (!r) return;
  io.to(code).emit('roomUpdate', publicRoom(r));
}

function broadcastGame(code) {
  const r = rooms[code];
  if (!r || !r.game) return;
  const g = r.game;
  io.to(code).emit('gameState', {
    grid: Array.from(g.grid),
    counts: Array.from(g.counts),
    navy: Array.from(g.navy),
    group: Array.from(g.group),
    names,
    turn: g.turn,
    over: g.over,
    winner: g.winner,
    current: g.order[g.turnIdx] ?? null,
    deadline: r.turnDeadline,
    players: Object.fromEntries(Object.entries(g.players).map(([s, p]) => [
      s, { name: p.name, isBot: p.isBot, diff: p.diff || null, socketId: p.socketId || null }
    ])),
    order: g.order,
    log: g.log.slice(-6)
  });
}

function startGame(code) {
  const r = rooms[code];
  if (!r || r.state !== 'lobby' || !gridBase) return;
  const totalSlots = r.players.length + r.bots;
  if (totalSlots < 2) return;

  const g = newGame();
  const lands = [];
  for (let i = 1; i <= M; i++) if (g.baseCells[i] > 0) lands.push(i);
  for (let i = lands.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [lands[i], lands[j]] = [lands[j], lands[i]];
  }
  const slots = lands.slice(0, totalSlots);

  r.players.forEach((p, idx) => {
    p.slot = slots[idx];
    p.rerolls = 3 + ((p.perks && p.perks.extraRerolls) || 0);
    p.ready = false;
  });
  for (let b = 0; b < r.bots; b++) {
    const s = slots[r.players.length + b];
    g.players[s] = { name: 'Bot ' + (b + 1), isBot: true, diff: r.diff };
  }
  r.players.forEach(p => {
    g.players[p.slot] = { name: p.name, isBot: false, socketId: p.id };
  });
  g.order = slots;
  r.game = g;
  r.state = 'setup';
  broadcastRoom(code);
}

function beginPlaying(code) {
  const r = rooms[code];
  if (!r || !r.game) return;
  const g = r.game;
  g.order.forEach(s => { if (isIsland(g, s) && g.navy[s] === 0) g.navy[s] = 1; });
  r.state = 'playing';
  recompute(g);
  broadcastRoom(code);
  roundStart(code);
}

function roundStart(code) {
  const r = rooms[code];
  if (!r || !r.game || r.state !== 'playing') return;
  const g = r.game;

  if (checkEnd(g)) return endRoom(code);

  while (g.turnIdx < g.order.length && g.counts[g.order[g.turnIdx]] === 0) g.turnIdx++;
  if (g.turnIdx >= g.order.length) return nextRound(code);

  const slot = g.order[g.turnIdx];
  const p = g.players[slot];

  if (p.isBot) {
    botTurn(g, slot);
    recompute(g);
    g.turnIdx++;
    broadcastGame(code);
    return roundStart(code);
  }

  r.turnDeadline = Date.now() + TURN_SECONDS * 1000;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    g.log.push(`⏱️ ${p.name} süresini doldurdu, sıra geçti`);
    g.turnIdx++;
    broadcastGame(code);
    roundStart(code);
  }, TURN_SECONDS * 1000);
  broadcastGame(code);
}

function nextRound(code) {
  const r = rooms[code];
  const g = r.game;
  g.turnIdx = 0;
  g.turn++;
  r.turnDeadline = null;
  broadcastGame(code);
  roundStart(code);
}

function endRoom(code) {
  const r = rooms[code];
  if (!r) return;
  clearTimeout(r.timer);
  r.state = 'over';
  broadcastGame(code);
  broadcastRoom(code);
}

function handleAction(code, socket, action) {
  return new Promise(resolve => {
    const r = rooms[code];
    if (!r || r.state !== 'playing' || !r.game || r.game.over) {
      return resolve({ ok: false, msg: 'Oyun aktif değil' });
    }
    const g = r.game;
    const slot = g.order[g.turnIdx];
    const p = g.players[slot];
    if (!p || p.isBot || p.socketId !== socket.id) {
      return resolve({ ok: false, msg: 'Sıra sende değil' });
    }

    const finish = res => {
      if (res.ok) {
        g.log.push(res.msg);
        recompute(g);
        clearTimeout(r.timer);
        g.turnIdx++;
        if (checkEnd(g)) { endRoom(code); return resolve(res); }
        broadcastGame(code);
        roundStart(code);
      }
      resolve(res);
    };

    const to = Number(action.to);

    if (action.type === 'attack') return finish(doAttack(g, slot, to, Number(action.k) || 1));
    if (action.type === 'upgrade') return finish(doUpgrade(g, slot));
    if (action.type === 'pass') return finish({ ok: true, msg: `${p.name} geçti` });
    if (action.type === 'breakAlliance') return finish(doBreakAlliance(g, slot, to));

    if (action.type === 'alliance') {
      const tp = g.players[to];
      if (!tp) return finish({ ok: false, msg: 'Hedef yok' });
      if (allied(g, slot, to)) return finish({ ok: false, msg: 'Zaten müttefik' });

      if (tp.isBot) {
        const accepted = botDecideAlliance(g, to, slot);
        if (accepted) return finish(doAllianceCreate(g, slot, to));
        return finish({ ok: true, msg: `${names[to]} ittifak teklifini reddetti` });
      }

      clearTimeout(r.timer);
      r.pendingAlliance = r.pendingAlliance || {};
      const pendingKey = slot;
      r.pendingAlliance[pendingKey] = { resolve: null, targetSocketId: tp.socketId };

      let resolved = false;
      const responsePromise = new Promise(res => {
        r.pendingAlliance[pendingKey].resolve = val => { if (!resolved) { resolved = true; res(val); } };
      });
      const timeoutPromise = new Promise(res => setTimeout(() => { if (!resolved) { resolved = true; res(false); } }, ALLIANCE_TIMEOUT));

      io.to(tp.socketId).emit('allianceIncoming', {
        fromSlot: slot,
        fromName: p.name,
        fromCountry: names[slot]
      });

      Promise.race([responsePromise, timeoutPromise]).then(accepted => {
        delete r.pendingAlliance[pendingKey];
        if (accepted) finish(doAllianceCreate(g, slot, to));
        else finish({ ok: true, msg: `${names[to]} ittifak teklifini reddetti` });
      });
      return;
    }
    finish({ ok: false, msg: 'Bilinmeyen hamle' });
  });
}

function sendFile(res, file, type) {
  fs.readFile(path.join(__dirname, 'public', file), (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(file + ' bulunamadi');
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('ok');
  }

  if (url === '/ai-proxy' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const model = parsed.model || 'gemini-2.0-flash';
        const payload = parsed.payload || parsed;
        const key = DEFAULT_AI_KEY;
        const r1 = await fetch('https://aiplatform.googleapis.com/v1/publishers/google/models/' + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload)
        });
        const text1 = await r1.text();
        if (r1.ok) {
          res.writeHead(r1.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          return res.end(text1);
        }
        const r2 = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload)
        });
        const text2 = await r2.text();
        res.writeHead(r2.status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(text2);
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (url === '/' || url === '/oyun.html') {
    return fs.readFile(path.join(__dirname, 'public', 'oyun.html'), 'utf8', (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Oyun dosyasi bulunamadi');
      }
      const page = html.includes('</body>') ? html.replace('</body>', () => LOADER + '</body>') : html + LOADER;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(page);
    });
  }

  if (url === '/mp.js') return sendFile(res, 'mp.js', 'application/javascript; charset=utf-8');
  if (url === '/online_patch.js') return sendFile(res, 'online_patch.js', 'application/javascript; charset=utf-8');

  res.writeHead(404);
  res.end();
});

const io = new Server(server, { cors: { origin: '*' } });

function cleanName(n) { return String(n || 'Oyuncu').trim().slice(0, 12) || 'Oyuncu'; }
function findRoomOf(socket) { return [...socket.rooms].find(c => rooms[c]); }

io.on('connection', socket => {
  socket.on('createRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    if (!gridBase) return ack({ ok: false, msg: 'Harita yükleniyor' });
    const code = makeCode();
    rooms[code] = {
      code, host: socket.id, state: 'lobby',
      players: [{ id: socket.id, name: cleanName(data && data.name), perks: (data && data.perks) || {} }],
      bots: 0, diff: 'medium', game: null, timer: null, turnDeadline: null, pendingAlliance: {}
    };
    socket.join(code);
    ack({ ok: true, code });
    broadcastRoom(code);
  });

  socket.on('joinRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = String((data && data.code) || '').trim().toUpperCase();
    const r = rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda bulunamadı' });
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun başladı' });
    if (r.players.some(p => p.id === socket.id)) return ack({ ok: true, code });
    if (r.players.length >= MAX_HUMANS) return ack({ ok: false, msg: 'Oda dolu' });
    r.players.push({ id: socket.id, name: cleanName(data && data.name), perks: (data && data.perks) || {} });
    socket.join(code);
    ack({ ok: true, code });
    broadcastRoom(code);
  });

  socket.on('setBots', data => {
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.host !== socket.id || r.state !== 'lobby') return;
    r.bots = Math.max(0, Math.min(MAX_BOTS, Number(data && data.bots) || 0));
    r.diff = ['easy', 'medium', 'hard', 'extreme'].includes(data && data.diff) ? data.diff : 'medium';
    broadcastRoom(code);
  });

  socket.on('startGame', cb => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda yok' });
    if (r.host !== socket.id) return ack({ ok: false, msg: 'Sadece kurucu başlatabilir' });
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun zaten başladı' });
    if (r.players.length + r.bots < 2) return ack({ ok: false, msg: 'En az 2 oyuncu gerekli' });
    startGame(code);
    ack({ ok: true });
  });

  socket.on('setupReroll', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.state !== 'setup') return ack({ ok: false, msg: 'Kurulum aşamasında değil' });
    const p = r.players.find(x => x.id === socket.id);
    if (!p || p.ready) return ack({ ok: false, msg: 'Hazırsın' });
    if (p.rerolls <= 0) return ack({ ok: false, msg: 'Hakkın kalmadı' });

    const g = r.game;
    const used = new Set(r.players.map(x => x.slot));
    const candidates = [];
    for (let i = 1; i <= M; i++) {
      if (g.baseCells[i] > 0 && !used.has(i)) candidates.push(i);
    }
    if (!candidates.length) return ack({ ok: false, msg: 'Uygun ülke yok' });
    const newSlot = candidates[Math.floor(Math.random() * candidates.length)];
    const oldPlayerObj = g.players[p.slot];
    delete g.players[p.slot];
    g.players[newSlot] = { ...oldPlayerObj, name: p.name, isBot: false, socketId: p.id };
    g.order[g.order.indexOf(p.slot)] = newSlot;
    p.slot = newSlot;
    p.rerolls--;
    recompute(g);
    ack({ ok: true });
    broadcastRoom(code);
  });

  socket.on('setupReady', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || r.state !== 'setup') return ack({ ok: false, msg: 'Kurulum aşamasında değil' });
    const p = r.players.find(x => x.id === socket.id);
    if (!p) return ack({ ok: false, msg: 'Oyuncu yok' });
    p.ready = true;
    ack({ ok: true });
    broadcastRoom(code);
    if (r.players.every(x => x.ready)) beginPlaying(code);
  });

  socket.on('action', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = findRoomOf(socket);
    if (!code) return ack({ ok: false, msg: 'Odada değilsin' });
    handleAction(code, socket, data || {}).then(ack);
  });

  socket.on('allianceResponse', (data) => {
    const code = findRoomOf(socket);
    const r = code && rooms[code];
    if (!r || !r.game || !r.pendingAlliance) return;
    const keys = Object.keys(r.pendingAlliance);
    for (const k of keys) {
      const pend = r.pendingAlliance[k];
      if (pend && pend.resolve && pend.targetSocketId === socket.id) {
        pend.resolve(!!data.accepted);
        break;
      }
    }
  });

  socket.on('leaveRoom', () => removeFromRoom(socket));
  socket.on('disconnect', () => removeFromRoom(socket));
});

function removeFromRoom(socket) {
  for (const code of Object.keys(rooms)) {
    const r = rooms[code];
    const idx = r.players.findIndex(p => p.id === socket.id);
    if (idx === -1) continue;
    r.players.splice(idx, 1);
    socket.leave(code);
    if (r.players.length === 0) { clearTimeout(r.timer); delete rooms[code]; continue; }
    if (r.host === socket.id) r.host = r.players[0].id;
    if (r.game && r.state === 'playing') {
      const slot = Object.keys(r.game.players).find(s => r.game.players[s].socketId === socket.id);
      if (slot) {
        const p = r.game.players[slot];
        p.isBot = true; p.diff = r.diff; p.socketId = null; p.name += ' (bot)';
        r.game.log.push(`${p.name} bağlantısı koptu, bot devraldı`);
        if (r.game.order[r.game.turnIdx] === Number(slot)) {
          clearTimeout(r.timer);
          roundStart(code);
        }
      }
    }
    broadcastRoom(code);
  }
}

loadMap()
  .then(() => console.log('Harita hazır, M =', M))
  .catch(e => console.error('Harita yüklenemedi:', e.message));

server.listen(PORT, '0.0.0.0', () => console.log('Sunucu calisiyor:', PORT));
