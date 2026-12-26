const test = require('node:test'), assert = require('node:assert'), express = require('express');
const G = require('../game'), A = require('../accounts');
const { PGlite } = require('@electric-sql/pglite');

test('érvénytelen cél nem vesz el lapot és nem szennyez prototípust', () => {
  const g = G.deal(2); G.refill(g);
  const s = g.seats[g.turn]; s.stock.push(0);
  const before = JSON.stringify(g);
  for (const to of ['length', '__proto__', -1, 9, 1.5]) {
    assert.equal(G.play(g, 'stock', 0, to), false);
    assert.equal(G.discard(g, 0, to), false);
  }
  assert.equal(JSON.stringify(g), before);
});
test('botok végigjátszanak meccseket 2–6 fővel', () => {
  for (let n = 2; n <= 6; n++) {
    const g = G.deal(n); G.refill(g);
    for (let i = 0; i < 100000 && g.winner === null; i++) G.botStep(g);
    assert.notEqual(g.winner, null);
  }
});
test('fiók: vendég, regisztráció, belépés, helyreállítás', async t => {
  const db = new PGlite();
  await A.migrate(db); await A.migrate(db);
  const app = express().use('/api', A.router(db)), srv = app.listen(0);
  t.after(() => srv.close());
  const call = async (url, body, token, method = 'POST') => {
    const r = await fetch(`http://localhost:${srv.address().port}/api${url}`, { method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
    return { status: r.status, ...await r.json() };
  };
  const g = await call('/guest');
  assert.equal(g.guest, true);
  const reg = await call('/register', { username: 'Árvíz', password: 'titkos-jelszo' }, g.token);
  assert.ok(reg.recoveryCode);
  const row = (await db.query('SELECT * FROM accounts')).rows[0];
  assert.ok(!JSON.stringify(row).includes('titkos-jelszo') && !JSON.stringify(row).includes(reg.recoveryCode));
  const other = await call('/guest');
  assert.equal((await call('/register', { username: 'árvíz', password: 'masik-jelszo' }, other.token)).status, 409);
  assert.equal((await call('/login', { username: 'árvíz', password: 'rossz-jelszo' })).status, 401);
  assert.equal((await call('/login', { username: 'árvíz', password: 'titkos-jelszo' })).playerId, g.playerId);
  const rec = { username: 'Árvíz', password: 'uj-jelszo-123', recoveryCode: reg.recoveryCode };
  assert.equal((await call('/recover', rec)).status, 200);
  assert.equal((await call('/recover', rec)).status, 401);
  assert.equal((await call('/me', null, g.token, 'GET')).status, 401);
});
test('bolt: jutalom csak egyszer, vásárlás nem mehet mínuszba', async () => {
  const S = require('../shop'), db = new PGlite(), id = require('crypto').randomUUID();
  await A.migrate(db);
  await db.query("INSERT INTO accounts (id, public_id) VALUES ($1,'x')", [id]);
  const players = [{ acc: id }, { bot: true }];
  assert.equal((await S.award(db, 'm1', players, 0)).length, 1);
  assert.equal((await S.award(db, 'm1', players, 0)).length, 0);
  assert.equal((await S.state(db, id)).coins, S.cfg.win + S.cfg.daily);
  assert.equal(await S.buy(db, id, 'double', 'order-0001'), false);
  await db.query('UPDATE accounts SET coins=1000');
  const both = await Promise.all([S.buy(db, id, 'double', 'order-0002'), S.buy(db, id, 'double', 'order-0003')]);
  assert.deepEqual(both.sort(), [false, true]);
  const st = await S.state(db, id);
  assert.equal(st.coins, 0);
  assert.equal(st.items[0].owned, 1);
  assert.equal(await S.change(db, id, 'double', -1), true);
  assert.equal(await S.change(db, id, 'double', -1), false);
  for (let i = 2; i <= 5; i++) await S.award(db, 'm' + i, players, 0);
  assert.equal((await S.state(db, id)).coins, 4 * S.cfg.win + S.cfg.streakBonus);
});
test('plusz kéz: 6. lap, körönként egyszer', () => {
  const g = G.deal(2); G.refill(g);
  assert.equal(G.extraHand(g), true);
  assert.equal(g.seats[g.turn].hand.length, 6);
  assert.equal(G.extraHand(g), false);
  const me = g.turn;
  G.discard(g, 0, 0);
  assert.equal(g.seats[me].hand.length, 5);
  assert.equal(g.extraUsed, false);
});
