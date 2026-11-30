
const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 10000;
const rooms = new Map();
const DATA_DIR = process.env.KASINO_DATA_DIR || path.join(__dirname, 'data');
const SEASON_FILE = path.join(DATA_DIR, 'seasons.json');
const SEASON_MS = 30 * 24 * 60 * 60 * 1000;
const SEASON_START = Date.UTC(2026, 0, 1);

let seasonStore = { currentId: null, seasons: {}, pending: {} };

function loadSeasonStore() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(SEASON_FILE)) {
      seasonStore = JSON.parse(fs.readFileSync(SEASON_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('No se pudo cargar el archivo de temporadas:', err.message);
  }
}

function saveSeasonStore() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = SEASON_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(seasonStore));
    fs.renameSync(tmp, SEASON_FILE);
  } catch (err) {
    console.error('No se pudo guardar el archivo de temporadas:', err.message);
  }
}

function seasonId(now = Date.now()) {
  return Math.max(0, Math.floor((now - SEASON_START) / SEASON_MS));
}

function seasonInfo(id = seasonId()) {
  const start = SEASON_START + id * SEASON_MS;
  return {
    id,
    number: id + 1,
    label: 'World Tour ' + (id + 1),
    startsAt: start,
    endsAt: start + SEASON_MS
  };
}

function finalizeSeason(id) {
  const data = seasonStore.seasons[String(id)];
  if (!data || data.finalized) return;

  const ranked = Object.entries(data.players || {})
    .sort((a, b) => b[1].points - a[1].points)
    .slice(0, 3);

  const prizes = [100000, 50000, 25000];
  const titles = ['Campeón', 'Élite', 'Élite'];

  ranked.forEach(([key, p], i) => {
    if (p.points > 0) {
      seasonStore.pending[key] ||= [];
      seasonStore.pending[key].push({
        season: id,
        amount: prizes[i],
        title: titles[i]
      });
    }
  });

  data.finalized = true;
  data.finalizedAt = Date.now();
  saveSeasonStore();
}

function ensureSeason() {
  const current = seasonId();

  if (seasonStore.currentId === null) {
    seasonStore.currentId = current;
  }

  if (current > seasonStore.currentId) {
    for (let id = seasonStore.currentId; id < current; id++) {
      finalizeSeason(id);
    }
    seasonStore.currentId = current;
  }

  seasonStore.seasons[String(current)] ||= {
    players: {},
    finalized: false
  };

  saveSeasonStore();
  return current;
}

function recordSeasonPoints(player, points) {
  if (!player || !player.accountKey) return;

  const id = ensureSeason();
  const data = seasonStore.seasons[String(id)];

  const row = data.players[player.accountKey] ||= {
    name: player.name,
    points: 0
  };

  row.name = player.name;
  row.points += points;
  row.updatedAt = Date.now();

  saveSeasonStore();
}

loadSeasonStore();
ensureSeason();

const suits = ['♠', '♥', '♦', '♣'];
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const games = ['cards', 'blackjack', 'poker', 'lowcard', 'dice', 'coin'];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/season' && req.method === 'GET') {
    const id = ensureSeason();
    const info = seasonInfo(id);
    const key = String(url.searchParams.get('playerKey') || '').slice(0, 100);
    const data = seasonStore.seasons[String(id)] || { players: {} };

    const leaderboard = Object.entries(data.players || {})
      .map(([playerKey, p]) => ({
        playerKey,
        name: p.name,
        points: p.points
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
      .slice(0, 100);

    const pending = seasonStore.pending[key] || [];

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });

    return res.end(JSON.stringify({
      season: info,
      leaderboard,
      you: {
        points: data.players?.[key]?.points || 0,
        pendingReward: pending.reduce((n, x) => n + x.amount, 0),
        pending
      }
    }));
  }

  if (url.pathname === '/api/season/claim' && req.method === 'POST') {
    let body = '';

    req.on('data', chunk => {
      body += chunk;
      if (body.length > 4096) req.destroy();
    });

    req.on('end', () => {
      let input;
      try {
        input = JSON.parse(body || '{}');
      } catch {
        input = {};
      }

      const key = String(input.playerKey || '').slice(0, 100);
      const pending = seasonStore.pending[key] || [];

      if (!key || !pending.length) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8'
        });
        return res.end(JSON.stringify({
          error: 'No tienes premios pendientes.'
        }));
      }

      const reward = pending.shift();

      if (!pending.length) {
        delete seasonStore.pending[key];
      }

      saveSeasonStore();

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      res.end(JSON.stringify({ reward }));
    });

    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8'
    });
    return res.end('ok');
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
      if (err) {
        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8'
        });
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

  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8'
  });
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
    wss.emit(
      'connection',
      ws,
      code,
      url.searchParams.get('name') || 'Jugador',
      url.searchParams.get('playerKey') || ''
    )
  );
});

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function shuffledDeck() {
  const deck = [];

  for (let value = 2; value <= 14; value++) {
    for (const suit of suits) {
      deck.push({
        value,
        rank: ranks[value - 2],
        suit
      });
    }
  }

  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  return deck;
}

function pokerRank(cards) {
  const values = cards.map(c => c.value).sort((a, b) => b - a);
  const counts = new Map();

  values.forEach(v => counts.set(v, (counts.get(v) || 0) + 1));

  const groups = [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || b.value - a.value);

  const flush = cards.every(c => c.suit === cards[0].suit);

  let straight = values.every(
    (v, i) => i === 0 || values[i - 1] - v === 1
  );

  let high = values[0];

  if (values.join(',') === '14,5,4,3,2') {
    straight = true;
    high = 5;
  }

  let category = 0;
  let tie = values;

  if (straight && flush) {
    category = 8;
    tie = [high];
  } else if (groups[0].count === 4) {
    category = 7;
    tie = [groups[0].value, groups[1].value];
  } else if (groups[0].count === 3 && groups[1].count === 2) {
    category = 6;
    tie = [groups[0].value, groups[1].value];
  } else if (flush) {
    category = 5;
    tie = values;
  } else if (straight) {
    category = 4;
    tie = [high];
  } else if (groups[0].count === 3) {
    category = 3;
    tie = [
      groups[0].value,
      ...groups.slice(1).map(g => g.value).sort((a, b) => b - a)
    ];
  } else if (groups[0].count === 2 && groups[1].count === 2) {
    category = 2;
    tie = [
      Math.max(groups[0].value, groups[1].value),
      Math.min(groups[0].value, groups[1].value),
      groups[2].value
    ];
  } else if (groups[0].count === 2) {
    category = 1;
    tie = [
      groups[0].value,
      ...groups.slice(1).map(g => g.value).sort((a, b) => b - a)
    ];
  }

  return { category, tie };
}

function compareArrays(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff;
  }

  return 0;
}

function compareDraws(gameType, a, b) {
  if (gameType === 'poker') {
    if (a.poker.category !== b.poker.category) {
      return a.poker.category - b.poker.category;
    }

    return compareArrays(a.poker.tie, b.poker.tie);
  }

  if (gameType === 'lowcard') {
    return b.value - a.value;
  }

  return a.value - b.value;
}

function snapshot(room, viewerId) {
  const players = [...room.players.values()];
  const visibleDraws = {};

  for (const [pid, result] of Object.entries(room.draws)) {
    if (room.gameType === 'poker' &&
        room.phase === 'exchange' &&
        pid !== viewerId) {
      visibleDraws[pid] = {
        display: '🂠 🂠 🂠 🂠 🂠',
        detail: 'Cambiando cartas'
      };
    } else {
      visibleDraws[pid] = result;
    }
  }

  return {
    type: 'state',
    players: players.map(p => ({
      id: p.id,
      name: p.name,
      money: p.money || 0
    })),
    leaderboard: players
      .map(p => ({
        id: p.id,
        name: p.name,
        money: p.money || 0
      }))
      .sort((a, b) => b.money - a.money),
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    gameType: room.gameType,
    draws: visibleDraws,
    exchanged: room.exchanged || {},
    score: room.score,
    winner: room.winner,
    statusText: room.phase === 'exchange'
      ? 'Todos pueden cambiar hasta tres cartas.'
      : room.phase === 'reveal'
        ? 'Ronda terminada.'
        : room.phase === 'playing'
          ? 'Esperando las jugadas.'
          : 'Esperando al anfitrión.'
  };
}

function broadcast(room) {
  for (const p of room.players.values()) {
    send(p.ws, snapshot(room, p.id));
  }
}

function finishRound(room) {
  if (room.phase !== 'playing') return;

  const players = [...room.players.values()];

  if (!players.length || players.some(p => !room.draws[p.id])) {
    return;
  }

  let best = null;
  let winners = [];

  for (const p of players) {
    const result = room.draws[p.id];

    if (best === null) {
      best = result;
      winners = [p];
      continue;
    }

    const comparison = compareDraws(room.gameType, result, best);

    if (comparison > 0) {
      best = result;
      winners = [p];
    } else if (comparison === 0) {
      winners.push(p);
    }
  }

  if (room.gameType === 'blackjack' && best && best.value < 0) {
    winners = [];
  }

  room.winner = winners.length === 1 ? winners[0].id : 'tie';

  if (winners.length === 1) {
    room.score[winners[0].id] =
      (room.score[winners[0].id] || 0) + 1;

    recordSeasonPoints(winners[0], 10);
  } else if (winners.length > 1) {
    winners.forEach(p => recordSeasonPoints(p, 3));
  }

  room.phase = 'reveal';
  broadcast(room);
}

wss.on('connection', (ws, code, rawName, rawAccountKey) => {
  let room = rooms.get(code);

  if (!room) {
    room = {
      code,
      players: new Map(),
      hostId: null,
      phase: 'waiting',
      round: 1,
      gameType: 'cards',
      deck: [],
      draws: {},
      exchanged: {},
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

  const accountKey = String(rawAccountKey)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 100);

  const player = {
    id,
    name,
    ws,
    money: 250,
    accountKey
  };

  room.players.set(id, player);
  room.score[id] = 0;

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

    if (msg.type === 'money') {
      const amount = Number(msg.amount);

      if (Number.isFinite(amount) && amount >= 0) {
        player.money = Math.min(amount, 1e15);
        broadcast(room);
      }

      return;
    }

    if (
      msg.type === 'chooseGame' &&
      id === room.hostId &&
      room.phase === 'waiting' &&
      games.includes(msg.gameType)
    ) {
      room.gameType = msg.gameType;
      broadcast(room);
      return;
    }

    if (
      msg.type === 'start' &&
      id === room.hostId &&
      room.phase === 'waiting' &&
      room.players.size >= 1
    ) {
      room.phase = 'playing';
      room.draws = {};
      room.exchanged = {};
      room.winner = null;
      room.deck = shuffledDeck();
      broadcast(room);
      return;
    }

    if (
      msg.type === 'draw' &&
      room.phase === 'playing' &&
      !room.draws[id]
    ) {
      let result;

      if (room.gameType === 'dice') {
        const value = 1 + Math.floor(Math.random() * 6);
        result = {
          display: '🎲 ' + value,
          value
        };
      } else if (room.gameType === 'coin') {
        const value = 1 + Math.floor(Math.random() * 2);
        result = {
          display: value === 2 ? 'CARA' : 'CRUZ',
          value
        };
      } else {
        const count =
          room.gameType === 'poker' ? 5 :
          room.gameType === 'blackjack' ? 2 : 1;

        const cards = [];

        for (let i = 0; i < count; i++) {
          if (!room.deck.length) {
            room.deck = shuffledDeck();
          }

          cards.push(room.deck.pop());
        }

        const display = cards
          .map(c => `${c.rank}${c.suit}`)
          .join(' · ');

        if (room.gameType === 'poker') {
          const poker = pokerRank(cards);
          const names = [
            'Carta alta',
            'Pareja',
            'Doble pareja',
            'Trío',
            'Escalera',
            'Color',
            'Full',
            'Póker',
            'Escalera de color'
          ];

          result = {
            cards,
            display,
            value: poker.category,
            poker,
            detail: names[poker.category]
          };
        } else if (room.gameType === 'blackjack') {
          let value = cards.reduce(
            (sum, c) =>
              sum + (
                c.value === 14 ? 11 :
                c.value > 10 ? 10 :
                c.value
              ),
            0
          );

          let aces = cards.filter(c => c.value === 14).length;

          while (value > 21 && aces > 0) {
            value -= 10;
            aces--;
          }

          result = {
            cards,
            display,
            value: value > 21 ? -1 : value,
            detail: value > 21 ? 'Te pasaste' : `${value} puntos`
          };
        } else {
          const c = cards[0];

          result = {
            cards,
            display,
            rank: c.rank,
            suit: c.suit,
            value: c.value
          };
        }
      }

      room.draws[id] = result;

      if (room.gameType === 'poker') {
        if ([...room.players.keys()].every(pid => room.draws[pid])) {
          room.phase = 'exchange';
        }

        broadcast(room);
      } else {
        finishRound(room);

        if (room.phase === 'playing') {
          broadcast(room);
        }
      }

      return;
    }

    if (
      msg.type === 'exchange' &&
      room.gameType === 'poker' &&
      room.phase === 'exchange' &&
      room.draws[id] &&
      !room.exchanged[id]
    ) {
      const indices = Array.isArray(msg.indices)
        ? [...new Set(
            msg.indices
              .map(Number)
              .filter(n => Number.isInteger(n) && n >= 0 && n < 5)
          )].slice(0, 3)
        : [];

      const hand = room.draws[id].cards;

      for (const index of indices) {
        if (!room.deck.length) {
          room.deck = shuffledDeck();
        }

        hand[index] = room.deck.pop();
      }

      const poker = pokerRank(hand);
      const names = [
        'Carta alta',
        'Pareja',
        'Doble pareja',
        'Trío',
        'Escalera',
        'Color',
        'Full',
        'Póker',
        'Escalera de color'
      ];

      room.draws[id] = {
        cards: hand,
        display: hand.map(c => `${c.rank}${c.suit}`).join(' · '),
        value: poker.category,
        poker,
        detail: names[poker.category]
      };

      room.exchanged[id] = true;

      if ([...room.players.keys()].every(pid => room.exchanged[pid])) {
        room.phase = 'playing';
        finishRound(room);
      }

      broadcast(room);
      return;
    }

    if (
      msg.type === 'next' &&
      id === room.hostId &&
      room.phase === 'reveal'
    ) {
      room.round += 1;
      room.draws = {};
      room.exchanged = {};
      room.winner = null;
      room.phase = 'playing';
      room.deck = shuffledDeck();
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

    if (
      room.phase === 'exchange' &&
      [...room.players.keys()].every(pid => room.exchanged[pid])
    ) {
      room.phase = 'playing';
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
