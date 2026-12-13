const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/oyun.html') {
    fs.readFile(path.join(__dirname, 'public', 'oyun.html'), (err, data) => {
      if (err) {
        res.writeHead(500);
        return res.end('Oyun dosyasi bulunamadi');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
  } else {
    res.writeHead(404);
    res.end();
  }
});

const io = new Server(server, { cors: { origin: '*' } });

const rooms = {};

io.on('connection', (socket) => {
  socket.on('createRoom', (cb) => {
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    rooms[code] = { players: [socket.id], turn: 0 };
    socket.join(code);
    cb({ ok: true, code });
  });

  socket.on('joinRoom', (code, cb) => {
    const room = rooms[code];
    if (!room) return cb({ ok: false, msg: 'Oda bulunamadi' });
    room.players.push(socket.id);
    socket.join(code);
    io.to(code).emit('roomUpdate', { players: room.players.length });
    cb({ ok: true });
  });

  socket.on('disconnect', () => {
    for (const code in rooms) {
      rooms[code].players = rooms[code].players.filter(id => id !== socket.id);
      if (rooms[code].players.length === 0) delete rooms[code];
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('Sunucu calisiyor:', PORT));
