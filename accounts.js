const crypto = require('crypto'), fs = require('fs'), path = require('path'), express = require('express');
const scrypt = require('util').promisify(crypto.scrypt);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rand = n => Array.from({ length: n }, () => ABC[crypto.randomInt(32)]).join('');
async function hash(secret, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + (await scrypt(secret, salt, 64)).toString('hex');
}
async function verify(secret, stored) {
  const salt = stored ? stored.split(':')[0] : '00';
  const h = await hash(secret, salt);
  return !!stored && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(stored));
}
function connect(url) {
  const { Pool } = require('pg');
  return new Pool({ connectionString: url });
}
// db: bármi, aminek van query(sql, params) metódusa
async function migrate(db) {
  const c = db.connect ? await db.connect() : db;
  const run = sql => c.exec ? c.exec(sql) : c.query(sql);
  try {
    await run('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)');
    const dir = path.join(__dirname, 'migrations');
    for (const name of fs.readdirSync(dir).sort()) {
      if ((await c.query('SELECT 1 FROM migrations WHERE name=$1', [name])).rows.length) continue;
      await run('BEGIN');
      try {
        await run(fs.readFileSync(path.join(dir, name), 'utf8'));
        await c.query('INSERT INTO migrations VALUES ($1)', [name]);
        await run('COMMIT');
      } catch (e) { await run('ROLLBACK'); throw e; }
    }
  } finally { c.release?.(); }
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const nameOf = v => {
  const n = String(v ?? '').normalize('NFC').trim();
  if (!/^[\p{L}\p{N}_ .-]{3,16}$/u.test(n)) throw fail(400, 'A név 3–16 betű, szám, szóköz, pont, _ vagy - lehet.');
  return n;
};
const passOf = v => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 128) throw fail(400, 'A jelszó 8–128 karakter legyen.');
  return v;
};
const newCode = () => rand(20).match(/.{5}/g).join('-');
const codeKey = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function userId(db, token) {
  if (typeof token !== 'string' || !token) return null;
  const { rows } = await db.query('SELECT account_id FROM sessions WHERE token_hash=$1 AND expires_at>now()', [sha(token)]);
  return rows[0]?.account_id || null;
}
function router(db) {
  const r = express.Router(), hits = new Map();
  r.use(express.json({ limit: '2kb' }));
  setInterval(() => hits.clear(), 600000).unref();
  const limit = (req, res, next) => {
    const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
    n > 30 ? res.status(429).json({ error: 'Túl sok próbálkozás. Várj 10 percet.' }) : next();
  };
  const session = async id => {
    const token = crypto.randomBytes(32).toString('hex');
    await db.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '90 days')", [sha(token), id]);
    return token;
  };
  const me = async req => {
    const t = (req.headers.authorization || '').replace(/^Bearer /, '');
    const { rows } = await db.query('SELECT a.id, a.public_id, a.username FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()', [sha(t)]);
    if (!rows[0]) throw fail(401, 'Jelentkezz be újra.');
    return rows[0];
  };
  const view = a => ({ playerId: a.public_id, username: a.username, guest: !a.username });
  const route = (method, url, fn, ...mw) => r[method](url, ...mw, async (req, res) => {
    try { res.json(await fn(req)); }
    catch (e) {
      if (e.code === '23505') e = fail(409, 'Ez a név már foglalt.');
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Szerverhiba.' });
    }
  });
  route('post', '/guest', async () => {
    const id = crypto.randomUUID(), public_id = rand(10);
    await db.query('INSERT INTO accounts (id, public_id) VALUES ($1,$2)', [id, public_id]);
    return { token: await session(id), ...view({ public_id, username: null }) };
  }, limit);
  route('get', '/me', async req => view(await me(req)));
  route('post', '/register', async req => {
    const a = await me(req), username = nameOf(req.body?.username), code = newCode();
    const { rows } = await db.query('UPDATE accounts SET username=$2, username_key=$3, pass_hash=$4, recovery_hash=$5 WHERE id=$1 AND pass_hash IS NULL RETURNING *',
      [a.id, username, username.toLowerCase(), await hash(passOf(req.body?.password)), await hash(codeKey(code))]);
    if (!rows[0]) throw fail(409, 'Ez a fiók már regisztrált.');
    return { ...view(rows[0]), recoveryCode: code };
  }, limit);
  const find = async v => (await db.query('SELECT * FROM accounts WHERE username_key=$1', [nameOf(v).toLowerCase()])).rows[0];
  route('post', '/login', async req => {
    const a = await find(req.body?.username);
    if (!await verify(passOf(req.body?.password), a?.pass_hash)) throw fail(401, 'Hibás név vagy jelszó.');
    return { token: await session(a.id), ...view(a) };
  }, limit);
  route('post', '/recover', async req => {
    const a = await find(req.body?.username), pass = passOf(req.body?.password);
    if (!await verify(codeKey(req.body?.recoveryCode), a?.recovery_hash)) throw fail(401, 'Hibás név vagy helyreállító kód.');
    const code = newCode();
    // A régi kód csak egyszer használható, párhuzamos kérésnél is
    const { rows } = await db.query('UPDATE accounts SET pass_hash=$3, recovery_hash=$4 WHERE id=$1 AND recovery_hash=$2 RETURNING id',
      [a.id, a.recovery_hash, await hash(pass), await hash(codeKey(code))]);
    if (!rows[0]) throw fail(409, 'A kódot már felhasználták.');
    await db.query('DELETE FROM sessions WHERE account_id=$1', [a.id]);
    return { token: await session(a.id), ...view(a), recoveryCode: code };
  }, limit);
  route('post', '/logout', async req => {
    await db.query('DELETE FROM sessions WHERE token_hash=$1', [sha((req.headers.authorization || '').replace(/^Bearer /, ''))]);
    return { ok: true };
  });
  return r;
}
module.exports = { connect, migrate, router, userId };
