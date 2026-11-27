const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager } = require('./rooms');

const HOST_COMMANDS = new Set(['setBlindTimer', 'rename', 'kick', 'start', 'pause', 'resume', 'end', 'setLock', 'transferHost', 'setTurnTimer', 'approveRebuy', 'denyRebuy']);
const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);

function createServer() {
  const app = express();
  app.get('/healthz', (_req, res) => res.send('ok'));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  const httpServer = http.createServer(app);
  const io = new Server(httpServer);
  const rooms = new RoomManager();
  const members = new Map(); // code -> Set<socket>

  const broadcast = (room) => {
    for (const s of members.get(room.code) || []) s.emit('state', room.viewFor(s.data.token));
  };

  const wire = (room) => {
    if (members.has(room.code)) return;
    members.set(room.code, new Set());
    room.on('update', () => broadcast(room));
    room.on('chat', (msg) => {
      for (const s of members.get(room.code) || []) s.emit('chat', msg);
    });
    room.on('emote', (e) => {
      for (const s of members.get(room.code) || []) s.emit('emote', e);
    });
    room.on('kicked', (token) => {
      for (const s of [...(members.get(room.code) || [])]) {
        if (s.data.token === token) {
          s.emit('kicked');
          members.get(room.code).delete(s);
          s.data.code = null;
        }
      }
    });
  };

  const attach = (socket, room, token) => {
    detach(socket);
    socket.data.token = token;
    socket.data.code = room.code;
    members.get(room.code).add(socket);
    socket.emit('state', room.viewFor(token));
    socket.emit('chatHistory', room.chatLog);
  };

  const detach = (socket) => {
    const code = socket.data.code;
    if (!code) return;
    const set = members.get(code);
    if (set) set.delete(socket);
    socket.data.code = null;
    const room = rooms.get(code);
    if (room && ![...(set || [])].some((s) => s.data.token === socket.data.token)) room.setConnected(socket.data.token, false);
    if (!rooms.get(code)) members.delete(code);
  };

  const handler = (fn) => (data, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      reply({ ok: true, ...(fn(data || {}) || {}) });
    } catch (e) {
      reply({ ok: false, error: e.message || 'error' });
    }
  };

  io.on('connection', (socket) => {
    const roomOf = () => {
      const room = socket.data.code && rooms.get(socket.data.code);
      if (!room) throw new Error('not in a room');
      return room;
    };

    socket.on('create', handler(({ token, name, roomName, buyIn, sb, bb, timerSec, blindMinutes }) => {
      if (!validToken(token)) throw new Error('bad token');
      if (!String(name || '').trim()) throw new Error('name required');
      const room = rooms.create({ token, name, roomName, buyIn, sb, bb, timerSec, blindMinutes });
      wire(room);
      attach(socket, room, token);
      return { code: room.code };
    }));

    socket.on('join', handler(({ token, name, code }) => {
      if (!validToken(token)) throw new Error('bad token');
      const room = rooms.get(code);
      if (!room) throw new Error('not found');
      const r = room.join(token, name);
      if (!r.ok) throw new Error(r.error);
      wire(room);
      attach(socket, room, token);
      room.setConnected(token, true);
      return { code: room.code };
    }));

    socket.on('act', handler(({ action }) => { roomOf().act(socket.data.token, action); }));
    socket.on('chat', handler(({ text }) => { roomOf().chat(socket.data.token, text); }));
    socket.on('emote', handler(({ emote }) => { roomOf().emote(socket.data.token, emote); }));
    socket.on('sitOut', handler(({ sittingOut }) => { roomOf().setSitOut(socket.data.token, sittingOut); }));
    socket.on('show', handler(() => { roomOf().showCards(socket.data.token); }));
    socket.on('rebuy', handler(() => { roomOf().requestRebuy(socket.data.token); }));
    socket.on('host', handler(({ cmd, args }) => {
      if (!HOST_COMMANDS.has(cmd)) throw new Error('unknown command');
      const room = roomOf();
      room[cmd](socket.data.token, ...(Array.isArray(args) ? args.slice(0, 2) : []));
    }));
    socket.on('leave', handler(() => {
      const room = roomOf();
      const token = socket.data.token;
      detach(socket);
      room.leave(token);
    }));
    socket.on('disconnect', () => detach(socket));
  });

  return { httpServer, io, rooms, app };
}

if (require.main === module) {
  const { httpServer } = createServer();
  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, () => console.log(`Poker server on http://localhost:${port}`));
}

module.exports = { createServer };
