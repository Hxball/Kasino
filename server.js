
const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 10000;
const rooms = new Map();
const suits = ['♠', '♥', '♦', '♣'];
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('ok');
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('No se pudo cargar Kasino.');
      }

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      res.end(data);
    });

    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('No encontrado');
});

const wss = new WebSocket.Server({
  noServer: true,
  maxPayload: 16 * 1024
});

server.on('upgrade', (req, socket, head) => {
  let url;

  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    socket.destroy();
    return;
  }

  const code = (url.searchParams.get('room') || '').toUpperCase();

  if (url.pathname !== '/ws' || !/^[A-Z0-9]{4,6}$/.test(code)) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, ws =>
    wss.emit('connection', ws, code, url.searchParams.get('name') || 'Jugador')
  );
});

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function snapshot(room) {
  return {
    type: 'state',
    players: [...room.players.values()].map(p => ({
      id: p.id,
      name: p.name
    })),
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    draws: room.draws,
    score: room.score,
    winner: room.winner
  };
}

function broadcast(room) {
  const data = snapshot(room);

  for (const p of room.players.values()) {
    send(p.ws, data);
  }
}

function finishRound(room) {
  if (room.phase !== 'playing') return;

  const players = [...room.players.values()];

  if (!players.length || players.some(p => !room.draws[p.id])) {
    return;
  }

  const max = Math.max(...players.map(p => room.draws[p.id].value));
  const winners = players.filter(p => room.draws[p.id].value === max);

  room.winner = winners.length === 1 ? winners[0].id : 'tie';

  if (winners.length === 1) {
    room.score[winners[0].id] =
      (room.score[winners[0].id] || 0) + 1;
  }

  room.phase = 'reveal';
  broadcast(room);
}

wss.on('connection', (ws, code, rawName) => {
  let room = rooms.get(code);

  if (!room) {
    room = {
      code,
      players: new Map(),
      hostId: null,
      phase: 'waiting',
      round: 1,
      draws: {},
      score: {},
      winner: null
    };

    rooms.set(code, room);
  }

  if (room.players.size >= 8) {
    send(ws, {
      type: 'error',
      message: 'La sala está llena (máximo 8 jugadores).'
    });

    ws.close();
    return;
  }

  const id = randomUUID();

  const name = String(rawName)
    .replace(/[<>\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 18) || 'Jugador';

  const player = { id, name, ws };

  room.players.set(id, player);
  room.score[id] = room.score[id] || 0;

  if (!room.hostId) {
    room.hostId = id;
  }

  ws.id = id;
  ws.roomCode = code;

  send(ws, {
    type: 'welcome',
    id,
    hostId: room.hostId
  });

  broadcast(room);

  ws.on('message', raw => {
    let msg;

    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (
      msg.type === 'start' &&
      id === room.hostId &&
      room.phase === 'waiting' &&
      room.players.size >= 1
    ) {
      room.phase = 'playing';
      room.draws = {};
      room.winner = null;
      broadcast(room);
      return;
    }

    if (
      msg.type === 'draw' &&
      room.phase === 'playing' &&
      !room.draws[id]
    ) {
      const index = Math.floor(Math.random() * ranks.length);
      const suit = suits[Math.floor(Math.random() * suits.length)];

      room.draws[id] = {
        rank: ranks[index],
        suit,
        value: index + 2
      };

      finishRound(room);

      if (room.phase === 'playing') {
        broadcast(room);
      }

      return;
    }

    if (
      msg.type === 'next' &&
      id === room.hostId &&
      room.phase === 'reveal'
    ) {
      room.round += 1;
      room.draws = {};
      room.winner = null;
      room.phase = 'playing';
      broadcast(room);
    }
  });

  ws.on('close', () => {
    room.players.delete(id);
    delete room.draws[id];
    delete room.score[id];

    if (room.hostId === id) {
      room.hostId = room.players.keys().next().value || null;
    }

    if (room.players.size === 0) {
      rooms.delete(code);
      return;
    }

    if (room.phase === 'playing') {
      finishRound(room);
    }

    broadcast(room);
  });

  ws.on('error', () => {});
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }

    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
});

server.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Kasino listo en el puerto ${PORT}`);
});
