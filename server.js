const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MAX_HUMANS = 6;
const MAX_BOTS = 10;
const TURN_SECONDS = 60;
const W = 200, H = 70, LAT_N = 84, LAT_S = -58;

/* ===================== HARİTA ===================== */
// Harita verisi sunucuda sabit tutulur. Kaynak: amCharts worldLow (sunucu başlarken indirilir).
let mapFeatures = null;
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

async function loadMap() {
  const https = require('https');
  const text = await new Promise((res, rej) => {
    https.get('https://cdn.amcharts.com/lib/5/geodata/worldLow.js', r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); r.on('error', rej);
    }).on('error', rej);
  });
  const sandbox = {};
  new Function('window', 'am5geodata_worldLow_sandbox', text.replace(/^[\s\S]*?=\s*/, 'am5geodata_worldLow_sandbox.data = ').replace(/;\s*$/, ';'))
    (null, sandbox);
  const data = sandbox.data || JSON.parse(text.slice(text.indexOf('{')));
  mapFeatures = data.features;
  buildGrid();
}

function buildGrid() {
  const feats = mapFeatures.map(f => {
    const g = f.geometry;
    let polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    const wrap = polys.some(p => p.some(r => {
      let lo = 1e9, hi = -1e9; r.forEach(([x]) => { if (x < lo) lo = x; if (x > hi) hi = x; }); return hi - lo > 180;
    }));
    if (wrap) polys = polys.map(p => p.map(r => r.map(([x, y]) => [x < 0 ? x + 360 : x, y])));
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    polys.forEach(p => p.forEach(r => r.forEach(([x, y]) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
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
        for (const poly of F.polys) if (inPoly(sLon, lat, poly)) { owner = f + 1; break; }
      }
      gridBase[y * W + x] = owner;
    }
  }
}

/* ===================== OYUN MOTORU ===================== */
const NB8 = i => {
  const x = i % W, y = (i / W) | 0, r = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H) r.push(ny * W + nx);
  }
  return r;
};

function newGame(players) {
  const g = {
    grid: gridBase.slice(),
    counts: null, coast: null, adj: null,
    navy: null, group: null,
    baseCells: new Int32Array(M + 1),
    landTotal: 0,
    players: {},          // slot -> { id, name, isBot, diff, socketId, alive }
    order: [],            // oynama sırası (slot listesi)
    turnIdx: 0,
    turn: 1,
    over: false,
    winner: null,
    groupSeq: 1,
    log: []
  };
  for (let i = 0; i < g.grid.length; i++) if (g.grid[i]) { g.baseCells[g.grid[i]]++; g.landTotal++; }
  g.navy = new Int8Array(M + 1);
  g.group = new Int32Array(M + 1);
  return g;
}

function recompute(g) {
  g.counts = new Int32Array(M + 1);
  g.coast = new Int32Array(M + 1);
  g.adj = Array.from({ length: M + 1 }, () => new Set());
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

const allied = (g, a, b) => g.group[a] !== 0 && g.group[a] === g.group[b];
const members = (g, grp) => { let c = 0; for (let i = 1; i <= M; i++) if (g.group[i] === grp) c++; return c; };
const maxAlly = g => Math.floor(Object.keys(g.players).length / 2) || 1;

function winChance(g, a, d) {
  const r = g.counts[a] / (g.counts[a] + g.counts[d]);
  let c = Math.min(0.65, Math.max(0.40, 0.5 + (r - 0.5) * 0.8));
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
    const i = queue.shift();
    if (g.grid[i] !== from) continue;
    g.grid[i] = to; moved++;
    for (const nb of NB8(i)) if (g.grid[nb] === from) queue.push(nb);
  }
  return moved;
}

function isIsland(g, c) {
  // ada: hiçbir komşu kara yok
  for (let i = 0; i < W * H; i++) if (g.grid[i] === c) {
    for (const nb of NB8(i)) if (g.grid[nb] && g.grid[nb] !== c) return false;
  }
  return true;
}

function canUpgrade(g, a) {
  if (g.navy[a] >= 5) return false;
  if (g.coast[a] === 0 && !isIsland(g, a)) return false;
  const req = g.baseCells[a] + Math.max(g.navy[a] + 1, Math.ceil(g.baseCells[a] * 0.05 * (g.navy[a] + 1)));
  return g.counts[a] >= req;
}

function doAttack(g, a, d, k) {
  const sea = !g.adj[a].has(d);
  if (g.counts[a] <= 0 || g.counts[d] <= 0 || a === d || allied(g, a, d)) return { ok: false, msg: 'Saldırı yapılamaz' };
  if (sea && !(g.navy[a] === 5 && g.coast[d] > 0)) return { ok: false, msg: 'Deniz saldırısı için Lv5 donanma gerekli' };
  if (!sea && !g.adj[a].has(d)) return { ok: false, msg: 'Komşu değil' };
  k = Math.max(1, Math.min(k, g.counts[a]));
  const chance = winChance(g, a, d);
  let msg;
  if (Math.random() < chance) {
    const m = transfer(g, d, a, Math.min(k, g.counts[d]), sea);
    msg = `${g.players[a] ? g.players[a].name : names[a]} → ${names[d]}: ${m} kare ele geçirdi`;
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
  if (!canUpgrade(g, a)) return { ok: false, msg: 'Donanma yükseltilemez (yetersiz toprak ya da sınır)' };
  g.navy[a]++;
  return { ok: true, msg: `${names[a]} donanma Lv${g.navy[a]}` };
}

function doAlliance(g, a, t) {
  if (g.group[a] && g.group[a] === g.group[t]) {
    const grp = g.group[a];
    g.group[t] = 0;
    if (members(g, grp) < 2) for (let i = 1; i <= M; i++) if (g.group[i] === grp) g.group[i] = 0;
    return { ok: true, msg: `${names[a]} - ${names[t]} ittifakı bozuldu` };
  }
  if (g.group[t]) return { ok: false, msg: 'Hedef başka ittifakta' };
  if (!g.adj[a].has(t)) return { ok: false, msg: 'Sadece komşularla ittifak kurulabilir' };
  const grp = g.group[a] || g.groupSeq;
  const size = g.group[a] ? members(g, grp) : 1;
  if (size + 1 > maxAlly(g)) return { ok: false, msg: `İttifak limiti: ${maxAlly(g)}` };
  if (!g.group[a]) g.groupSeq++;
  g.group[a] = grp; g.group[t] = grp;
  return { ok: true, msg: `${names[a]} - ${names[t]} ittifak kuruldu` };
}

function landOf(g, slot) {
  let t = 0;
  for (let i = 1; i <= M; i++) if (i === slot || (g.group[slot] && g.group[i] === g.group[slot])) t += g.counts[i];
  return t;
}

function checkEnd(g) {
  const alive = g.order.filter(s => g.counts[s] > 0);
  if (alive.length === 0) { g.over = true; g.winner = null; return true; }
  if (alive.length === 1) { g.over = true; g.winner = alive[0]; return true; }
  return false;
}

/* ===================== BOT YAPAY ZEKASI ===================== */
function botTurn(g, slot) {
  const d = g.players[slot].diff, mine = g.counts[slot];
  if (mine === 0) return;
  const hard = d === 'hard', med = d === 'medium';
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
  if (nb.length) {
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
      const t = nb[0];
      const k = Math.max(1, Math.floor(mine * (hard ? 0.6 : 0.4)));
      g.log.push(doAttack(g, slot, t, k).msg);
    }
  }
}

/* ===================== ODALAR ===================== */
const rooms = {}; // KOD -> { code, host, players: [{id,name}], bots, diff, game, state, timer, turnDeadline }
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let c;
  do { c = ''; for (let i = 0; i < 6; i++) c += CHARS[Math.floor(Math.random() * CHARS.length)]; } while (rooms[c]);
  return c;
}

function publicRoom(r) {
  return {
    code: r.code,
    host: r.host,
    state: r.state,                 // 'lobby' | 'playing' | 'over'
    bots: r.bots,
    diff: r.diff,
    players: r.players.map(p => ({ id: p.id, name: p.name })),
    maxHumans: MAX_HUMANS
  };
}

function broadcastRoom(code) {
  const r = rooms[code]; if (!r) return;
  io.to(code).emit('roomUpdate', publicRoom(r));
}

function broadcastGame(code) {
  const r = rooms[code]; if (!r || !r.game) return;
  const g = r.game;
  const slotOwner = {};
  Object.values(g.players).forEach((p, idx) => {});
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
    players: Object.fromEntries(Object.entries(g.players).map(([s, p]) => [s, { name: p.name, isBot: p.isBot, diff: p.diff, socketId: p.socketId || null }])),
    order: g.order,
    log: g.log.slice(-6)
  });
}

function startGame(code) {
  const r = rooms[code]; if (!r || r.state !== 'lobby') return;
  if (!gridBase) return;
  const g = newGame();
  const totalSlots = r.players.length + r.bots;
  if (totalSlots < 2) return;

  // Rastgele ülke ataması
  const lands = []; for (let i = 1; i <= M; i++) if (g.baseCells[i] > 0) lands.push(i);
  for (let i = lands.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [lands[i], lands[j]] = [lands[j], lands[i]]; }
  const slots = lands.slice(0, totalSlots);

  r.players.forEach((p, idx) => {
    const s = slots[idx];
    g.players[s] = { name: p.name, isBot: false, socketId: p.id };
    g.order.push(s);
  });
  for (let b = 0; b < r.bots; b++) {
    const s = slots[r.players.length + b];
    g.players[s] = { name: 'Bot ' + (b + 1), isBot: true, diff: r.diff };
    g.order.push(s);
  }
  // Ada/donanma başlangıcı
  recompute(g);
  g.order.forEach(s => { if (isIsland(g, s)) g.navy[s] = 1; });

  r.game = g;
  r.state = 'playing';
  roundStart(code);
}

function roundStart(code) {
  const r = rooms[code]; const g = r.game;
  if (checkEnd(g)) return endRoom(code);

  // Sıradaki canlı slota bak
  while (g.turnIdx < g.order.length && g.counts[g.order[g.turnIdx]] === 0) g.turnIdx++;
  if (g.turnIdx >= g.order.length) return nextRound(code);

  const slot = g.order[g.turnIdx];
  const p = g.players[slot];

  if (p.isBot) {
    // Bot sırası: hemen oyna
    botTurn(g, slot);
    recompute(g);
    g.turnIdx++;
    return roundStart(code);
  }

  // İnsan sırası: 60 saniye sayaç
  r.turnDeadline = Date.now() + TURN_SECONDS * 1000;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    g.log.push(`⏱️ ${p.name} süresini doldurdu, sıra geçti`);
    g.turnIdx++;
    roundStart(code);
  }, TURN_SECONDS * 1000);
  broadcastGame(code);
}

function nextRound(code) {
  const r = rooms[code]; const g = r.game;
  g.turnIdx = 0;
  g.turn++;
  r.turnDeadline = null;
  broadcastGame(code);
  roundStart(code);
}

function endRoom(code) {
  const r = rooms[code]; if (!r) return;
  clearTimeout(r.timer);
  r.state = 'over';
  broadcastGame(code);
  broadcastRoom(code);
}

// Bir insan oyuncunun hamlesini işle
function handleAction(code, socket, action) {
  const r = rooms[code];
  if (!r || r.state !== 'playing' || !r.game || r.game.over) return { ok: false, msg: 'Oyun aktif değil' };
  const g = r.game;
  const slot = g.order[g.turnIdx];
  const p = g.players[slot];
  if (!p || p.isBot || p.socketId !== socket.id) return { ok: false, msg: 'Sıra sende değil' };

  let res;
  const a = Number(action.from), d = Number(action.to);
  switch (action.type) {
    case 'attack': res = doAttack(g, slot, d, Number(action.k) || 1); break;
    case 'upgrade': res = doUpgrade(g, slot); break;
    case 'alliance': res = doAlliance(g, slot, d); break;
    case 'pass': res = { ok: true, msg: `${p.name} geçti` }; break;
    default: return { ok: false, msg: 'Bilinmeyen hamle' };
  }
  if (!res.ok) return res;

  g.log.push(res.msg);
  recompute(g);
  clearTimeout(r.timer);
  g.turnIdx++;
  broadcastGame(code);
  roundStart(code);
  return { ok: true };
}

/* ===================== HTTP + SOCKET ===================== */
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('ok');
  }
  if (url === '/mp.js') {
    fs.readFile(path.join(__dirname, 'public', 'mp.js'), (err, data) => {
      if (err) { res.writeHead(404); return res.end('mp.js yok'); }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  if (url === '/oyun-coklu.html') {
    fs.readFile(path.join(__dirname, 'public', 'oyun-coklu.html'), (err, data) => {
      if (err) { res.writeHead(404); return res.end('Çok oyunculu sayfa henüz yüklenmedi'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end();
});

const io = new Server(server, { cors: { origin: '*' } });

function cleanName(n) { return String(n || 'Oyuncu').trim().slice(0, 12) || 'Oyuncu'; }

io.on('connection', socket => {
  socket.on('createRoom', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    if (!gridBase) return ack({ ok: false, msg: 'Sunucu harita yüklüyor, birkaç saniye sonra dene' });
    const code = makeCode();
    rooms[code] = {
      code, host: socket.id, state: 'lobby',
      players: [{ id: socket.id, name: cleanName(data && data.name) }],
      bots: 0, diff: 'medium', game: null, timer: null, turnDeadline: null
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
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun başladı, katılamazsın' });
    if (r.players.some(p => p.id === socket.id)) return ack({ ok: true, code });
    if (r.players.length >= MAX_HUMANS) return ack({ ok: false, msg: 'Oda dolu' });
    r.players.push({ id: socket.id, name: cleanName(data && data.name) });
    socket.join(code);
    ack({ ok: true, code });
    broadcastRoom(code);
  });

  socket.on('setBots', (data) => {
    const code = [...socket.rooms].find(c => rooms[c]);
    const r = code && rooms[code];
    if (!r || r.host !== socket.id || r.state !== 'lobby') return;
    r.bots = Math.max(0, Math.min(MAX_BOTS, Number(data.bots) || 0));
    r.diff = ['easy', 'medium', 'hard'].includes(data.diff) ? data.diff : 'medium';
    broadcastRoom(code);
  });

  socket.on('startGame', (cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = [...socket.rooms].find(c => rooms[c]);
    const r = code && rooms[code];
    if (!r) return ack({ ok: false, msg: 'Oda yok' });
    if (r.host !== socket.id) return ack({ ok: false, msg: 'Sadece oda kurucusu başlatabilir' });
    if (r.state !== 'lobby') return ack({ ok: false, msg: 'Oyun zaten başladı' });
    if (r.players.length + r.bots < 2) return ack({ ok: false, msg: 'En az 2 oyuncu gerekli' });
    startGame(code);
    ack({ ok: true });
  });

  socket.on('action', (data, cb) => {
    const ack = typeof cb === 'function' ? cb : () => {};
    const code = [...socket.rooms].find(c => rooms[c]);
    if (!code) return ack({ ok: false, msg: 'Odada değilsin' });
    ack(handleAction(code, socket, data || {}));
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
    if (r.players.length === 0) {
      clearTimeout(r.timer);
      delete rooms[code];
      continue;
    }
    if (r.host === socket.id) r.host = r.players[0].id;
    if (r.game && r.state === 'playing') {
      // Oyuncu düştü: slotunu bota çevir (sıra geçmesin diye hemen devam ettirilir)
      const slot = Object.keys(r.game.players).find(s => r.game.players[s].socketId === socket.id);
      if (slot) {
        r.game.players[slot].isBot = true;
        r.game.players[slot].diff = r.diff;
        r.game.players[slot].name += ' (bot)';
        r.game.log.push(`${r.game.players[slot].name} bağlantısı koptu, bot devraldı`);
        const cur = r.game.order[r.game.turnIdx];
        if (cur === Number(slot)) { clearTimeout(r.timer); roundStart(code); }
      }
    }
    broadcastRoom(code);
  }
}

/* ===================== BAŞLAT ===================== */
loadMap()
  .then(() => console.log('Harita hazır, M =', M))
  .catch(e => console.error('Harita yüklenemedi:', e.message));

server.listen(PORT, '0.0.0.0', () => console.log('Sunucu calisiyor:', PORT));
