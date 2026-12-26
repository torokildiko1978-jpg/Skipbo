const express = require('express'), http = require('http'), path = require('path'), crypto = require('crypto');
const { Server } = require('socket.io');
const G = require('./game');
const accounts = require('./accounts');
const app = express(), server = http.createServer(app), io = new Server(server, { maxHttpBufferSize: 1e4 });
const VER = crypto.createHash('sha1').update(require('fs').readFileSync(path.join(__dirname, 'index.html'))).digest('hex');
for (const f of ['', 'index.html', 'manifest.webmanifest', 'sw.js', 'icon-180.png', 'icon-192.png', 'icon-512.png'])
  app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f || 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
const rooms = new Map();
let db = null;
const shop = require('./shop');
// Fiókok csak adatbázissal; nélküle a játék a régi módon fut
if (process.env.DATABASE_URL) {
  app.set('trust proxy', 1);
  db = accounts.connect(process.env.DATABASE_URL);
  app.use('/api', accounts.router(db));
  app.use('/api', shop.router(db, accounts.userId));
  io.use(async (s, next) => { s.data.acc = await accounts.userId(db, s.handshake.auth?.session).catch(() => null); next(); });
  accounts.migrate(db).catch(e => { console.error('Migrációs hiba:', e); process.exit(1); });
}
const clean = (s, n) => String(s ?? '').trim().slice(0, n);
const color = c => /^#[0-9a-f]{6}$/i.test(c) ? c : '#e8b84b';
const bot = r => ({ id: crypto.randomUUID(), name: 'Robi ' + (r.players.filter(p => p.bot).length + 1), color: '#8fa3b8', bot: true, on: true });

function send(r) {
  const g = r.game;
  r.players.forEach((p, me) => {
    if (p.bot || !p.on) return;
    io.to(p.sid).emit('state', {
      code: r.code, me, host: r.players.findIndex(x => x.id === r.host), public: r.public,
      left: r.deadline && g && g.winner === null ? Math.max(0, r.deadline - Date.now()) : null,
      players: r.players.map(x => ({ name: x.name, color: x.color, bot: x.bot, on: x.on, wins: x.wins || 0 })),
      game: g && { extraUsed: !!g.extraUsed, turn: g.turn, winner: g.winner, deck: g.deck.length, build: g.build.map(b => ({ n: b.length, top: b.at(-1) })),
        hand: g.seats[me].hand,
        seats: g.seats.map(s => ({ stock: s.stock.length, top: s.stock.at(-1), hand: s.hand.length, discards: s.discards })) }
    });
  });
}
// Időzítés: botok, lecsatlakozottak, körlimit
function tick(r) {
  clearTimeout(r.clock);
  const g = r.game;
  if (g && g.winner !== null && !r.counted) { r.counted = true; r.players[g.winner].wins = (r.players[g.winner].wins || 0) + 1;
    if (db) shop.award(db, r.matchId, r.players, g.winner).then(l => l.forEach(x => io.to(x.p.sid).emit('coins', x.amount))).catch(console.error);
  }
  if (g && g.winner === null && r.players.some(p => !p.bot && p.on)) {
    if (r.turnSeen !== g.turn) { r.turnSeen = g.turn; r.deadline = r.timer ? Date.now() + r.timer * 1000 : 0; }
    const p = r.players[g.turn];
    let wait = null;
    if (p.bot) wait = 800;
    else if (!p.on) wait = Math.max(800, p.offAt + 20000 - Date.now());
    else if (r.deadline) wait = Math.max(0, r.deadline - Date.now());
    if (wait !== null) r.clock = setTimeout(() => {
      if (p.bot || !p.on) G.botStep(g);
      else G.discard(g, 0, Math.random() * 4 | 0);
      tick(r);
    }, wait);
  }
  send(r);
}
function start(r) {
  r.matchId = crypto.randomUUID();
  r.game = G.deal(r.players.length); G.refill(r.game);
  r.turnSeen = null; r.counted = false; tick(r);
}
function leave(s) {
  const r = rooms.get(s.data.code); s.data.code = null;
  if (!r) return;
  const i = r.players.findIndex(p => p.sid === s.id);
  if (i < 0) return;
  const p = r.players[i];
  if (r.game) Object.assign(p, { bot: true, on: true, sid: null, token: null, name: p.name + ' (bot)' });
  else r.players.splice(i, 1);
  const next = r.players.find(x => !x.bot);
  if (!next) { clearTimeout(r.clock); rooms.delete(r.code); return; }
  if (r.host === p.id) r.host = next.id;
  tick(r);
}

io.on('connection', s => {
  s.emit('ver', VER);
  const on = (ev, fn) => s.on(ev, (data, ack) => {
    try { fn(data || {}, typeof ack === 'function' ? ack : () => {}); } catch (e) { console.error(e); }
  });
  const human = d => ({ id: crypto.randomUUID(), token: crypto.randomUUID(), sid: s.id, name: clean(d.name, 16) || 'Játékos', color: color(d.color), on: true });
  const enter = (r, p, ack) => { p.acc = s.data.acc; s.data.code = r.code; ack({ code: r.code, token: p.token }); tick(r); };
  const mine = () => {
    const r = rooms.get(s.data.code), i = r ? r.players.findIndex(p => p.sid === s.id) : -1;
    return i < 0 ? {} : { r, i, p: r.players[i] };
  };

  on('auth', d => {
    if (db) accounts.userId(db, d.session).then(id => { s.data.acc = id; const { p } = mine(); if (p) p.acc = id; }).catch(console.error);
  });
  on('create', (d, ack) => {
    leave(s);
    if (rooms.size >= 500) return ack({ error: 'A szerver megtelt.' });
    let code;
    do code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while (rooms.has(code));
    const p = human(d), bots = Math.min(5, Math.max(0, d.bots | 0));
    const r = { code, host: p.id, players: [p], public: !!d.public && !bots, timer: [30, 60, 90].includes(d.timer) ? d.timer : 0 };
    for (let k = 0; k < bots; k++) r.players.push(bot(r));
    rooms.set(code, r);
    enter(r, p, ack);
    if (bots) start(r);
  });
  on('join', (d, ack) => {
    const code = clean(d.code, 5).toUpperCase(), r = rooms.get(code);
    if (!r) return ack({ error: 'Nincs ilyen szoba. Ellenőrizd a kódot.' });
    let p = d.token && r.players.find(x => x.token === d.token);
    if (s.data.code && s.data.code !== code) leave(s);
    p ||= r.players.find(x => x.sid === s.id);
    if (p) {
      if (p.sid !== s.id) io.to(p.sid).emit('kicked');
      p.sid = s.id; p.on = true;
    } else {
      if (r.game) return ack({ error: 'Ez a játék már elindult.' });
      if (r.players.length >= 6) return ack({ error: 'A szoba megtelt (6 fő).' });
      r.players.push(p = human(d));
    }
    enter(r, p, ack);
  });
  on('list', (d, ack) => ack([...rooms.values()].filter(r => r.public && !r.game && r.players.length < 6)
    .map(r => ({ code: r.code, n: r.players.length, host: r.players.find(p => p.id === r.host)?.name }))));
  on('start', () => {
    const { r, p } = mine();
    if (r && p.id === r.host && r.players.length >= 2 && (!r.game || r.game.winner !== null)) start(r);
  });
  on('addbot', () => {
    const { r, p } = mine();
    if (r && !r.game && p.id === r.host && r.players.length < 6) { r.players.push(bot(r)); tick(r); }
  });
  const move = fn => d => {
    const { r, i } = mine();
    if (r?.game && r.game.winner === null && r.game.turn === i && fn(r.game, d)) tick(r);
  };
  on('play', move((g, d) => G.play(g, d.from, d.i, d.to)));
  on('discard', move((g, d) => G.discard(g, d.i, d.to)));
  on('extraHand', () => {
    const { r, i, p } = mine(), g = r?.game;
    if (!db || !g || g.turn !== i || !p.acc || p.busy || !G.canExtra(g)) return;
    p.busy = true;
    const turnNo = g.turnNo, acc = p.acc;
    shop.change(db, acc, 'extraHand', -1).then(async ok => {
      if (!ok) return;
      if (r.game !== g || g.turnNo !== turnNo || !G.extraHand(g)) return shop.change(db, acc, 'extraHand', 1);
      r.players.forEach(x => x.sid && io.to(x.sid).emit('ability', p.name + ': Plusz kéz!'));
      s.emit('inv');
      tick(r);
    }).catch(console.error).finally(() => p.busy = false);
  });
  on('chat', d => {
    const { r, p } = mine(), text = clean(d.text, 200);
    if (!r || !text || Date.now() - (p.said || 0) < 500) return;
    p.said = Date.now();
    r.players.forEach(x => x.sid && io.to(x.sid).emit('chat', { name: p.name, color: p.color, text }));
  });
  on('leave', () => leave(s));
  s.on('disconnect', () => {
    const { r, p } = mine();
    if (!r) return;
    p.on = false; p.offAt = Date.now(); tick(r);
  });
});
// Elhagyott szobák törlése 30 perc után
setInterval(() => rooms.forEach(r => {
  if (r.players.some(p => !p.bot && p.on)) r.idle = 0;
  else if ((r.idle = (r.idle || 0) + 1) > 30) { clearTimeout(r.clock); rooms.delete(r.code); }
}), 60000);
server.listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
