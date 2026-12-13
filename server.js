const http = require('http');
const { Server } = require('socket.io');

const server = http.createServer();
const io = new Server(server, { cors: { origin: '*' } });

const rooms = {}; // { kod: { players: [id], turn: 0 } }

io.on('connection', (socket) => {
  socket.on('createRoom', (cb) => {
      const code = Math.random().toString(36).substring(2, 8).toUpperCase();
          rooms[code] = { players: [socket.id], turn: 0 };
              socket.join(code);
                  cb({ ok: true, code });
                    });

                      socket.on('joinRoom', (code, cb) => {
                          const room = rooms[code];
                              if (!room) return cb({ ok: false, msg: 'Oda bulunamadı' });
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
                                                                        server.listen(PORT, () => console.log('Sunucu çalışıyor:', PORT));