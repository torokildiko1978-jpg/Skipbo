const express = require('express'), cfg = require('./shop.json');
// Egy utasítás = atomi; ugyanaz a ref csak egyszer fizet
const give = (db, id, ref, amount, win = 0, loss = 0) => db.query(
  `WITH l AS (INSERT INTO coin_ledger (account_id,ref,amount) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING amount)
   UPDATE accounts SET coins=coins+l.amount, wins=wins+$4, losses=losses+$5 FROM l WHERE id=$1 RETURNING coins`,
  [id, ref, amount, win, loss]).then(r => r.rows.length > 0);

async function award(db, matchId, players, winner) {
  if (!cfg.botGames && players.filter(p => !p.bot).length < 2) return [];
  const paid = [], order = [winner, ...players.keys()].filter((v, i, a) => a.indexOf(v) === i);
  for (const i of order) {
    const p = players[i], won = i === winner, amount = won ? cfg.win : cfg.loss;
    if (!p.bot && p.acc && await give(db, p.acc, 'match:' + matchId, amount, +won, +!won)) paid.push({ p, amount });
  }
  return paid;
}
async function state(db, id) {
  await give(db, id, 'daily:' + new Date().toISOString().slice(0, 10), cfg.daily);
  const a = (await db.query('SELECT coins,wins,losses,username FROM accounts WHERE id=$1', [id])).rows[0];
  const own = (await db.query('SELECT item, count(*)::int AS n FROM coin_ledger WHERE account_id=$1 AND item IS NOT NULL GROUP BY item', [id])).rows;
  return { ...a, items: Object.entries(cfg.items).map(([key, v]) => ({ key, ...v, owned: own.find(o => o.item === key)?.n || 0 })) };
}
async function buy(db, id, item, orderId) {
  if (!Object.hasOwn(cfg.items, item) || !/^[\w-]{8,64}$/.test(orderId)) return false;
  const ref = 'buy:' + orderId, price = cfg.items[item].price;
  try {
    const r = await db.query(
      `WITH u AS (UPDATE accounts SET coins=coins-$3 WHERE id=$1 AND coins>=$3 RETURNING id)
       INSERT INTO coin_ledger (account_id,ref,amount,item) SELECT id,$2,-$3::int,$4 FROM u RETURNING ref`, [id, ref, price, item]);
    return r.rows.length > 0;
  } catch (e) { if (e.code === '23505') return true; throw e; }
}
function router(db, userId) {
  const r = express.Router();
  const route = (method, url, fn) => r[method](url, express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const id = await userId(db, (req.headers.authorization || '').replace(/^Bearer /, ''));
      if (!id) return res.status(401).json({ error: 'Jelentkezz be újra.' });
      await fn(req, res, id);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Szerverhiba.' }); }
  });
  route('get', '/shop', async (req, res, id) => res.json(await state(db, id)));
  route('post', '/shop/buy', async (req, res, id) => {
    if (!await buy(db, id, req.body?.item, String(req.body?.orderId))) return res.status(400).json({ error: 'Nincs elég coinod.' });
    res.json(await state(db, id));
  });
  return r;
}
module.exports = { router, award, state, buy, cfg };
