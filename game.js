// Tiszta szabálylogika. 0 = joker.
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const need = pile => pile.length + 1;
const fits = (c, pile) => c === 0 || c === need(pile);

const idx = (v, n) => Number.isInteger(v) && v >= 0 && v < n;
function deal(n) {
  const deck = [];
  for (let v = 1; v <= 12; v++) for (let k = 0; k < 12; k++) deck.push(v);
  for (let k = 0; k < 18; k++) deck.push(0);
  shuffle(deck);
  const seats = Array.from({ length: n }, () => ({ stock: deck.splice(0, n <= 4 ? 30 : 20), hand: [], discards: [[], [], [], []] }));
  return { deck, done: [], build: [[], [], [], []], seats, turn: Math.random() * n | 0, winner: null };
}
function refill(g) {
  const h = g.seats[g.turn].hand;
  while (h.length < 5) {
    if (!g.deck.length) g.deck = shuffle(g.done.splice(0));
    if (!g.deck.length) break;
    h.push(g.deck.pop());
  }
}
// Plusz kéz: körönként egyszer, teli (5 lapos) kézhez jön egy hatodik
function canExtra(g) {
  return g.winner === null && !g.extraUsed && g.seats[g.turn].hand.length === 5 && g.deck.length + g.done.length > 0;
}
function extraHand(g) {
  if (!canExtra(g)) return false;
  if (!g.deck.length) g.deck = shuffle(g.done.splice(0));
  g.seats[g.turn].hand.push(g.deck.pop());
  g.extraUsed = true;
  return true;
}
function play(g, from, i, to) {
  const s = g.seats[g.turn], pile = g.build[to];
  const src = from === 'hand' ? s.hand : from === 'stock' ? s.stock : from === 'discard' ? s.discards[i] : null;
  if (!idx(to, g.build.length) || !src) return false;
  const at = from === 'hand' ? i : src.length - 1;
  if (!Number.isInteger(at) || at < 0 || at >= src.length || !fits(src[at], pile)) return false;
  pile.push(src.splice(at, 1)[0]);
  if (pile.length === 12) g.done.push(...pile.splice(0));
  if (!s.stock.length) g.winner = g.turn;
  else if (!s.hand.length) refill(g);
  return true;
}
function discard(g, i, to) {
  const s = g.seats[g.turn], d = s.discards[to];
  if (!idx(to, 4)) return false;
  if (s.hand.length) {
    if (!Number.isInteger(i) || i < 0 || i >= s.hand.length) return false;
    d.push(s.hand.splice(i, 1)[0]);
  }
  g.turn = (g.turn + 1) % g.seats.length;
  g.extraUsed = false;
  g.turnNo = (g.turnNo || 0) + 1;
  refill(g);
  return true;
}
// Egyetlen bot-lépés
function botStep(g) {
  const s = g.seats[g.turn];
  const sources = [['stock', 0, s.stock.at(-1)], ...s.discards.map((d, i) => ['discard', i, d.at(-1)]),
    ...s.hand.map((c, i) => ['hand', i, c]).sort((a, b) => (a[2] === 0) - (b[2] === 0))];
  for (const [from, i, c] of sources) {
    if (c === undefined) continue;
    const to = g.build.findIndex(p => fits(c, p));
    if (to >= 0) return play(g, from, i, to);
  }
  const i = s.hand.indexOf(Math.max(...s.hand)), c = s.hand[i];
  let to = s.discards.findIndex(d => d.length && (d.at(-1) === c || d.at(-1) === c + 1));
  if (to < 0) to = s.discards.reduce((best, d, k) => d.length < s.discards[best].length ? k : best, 0);
  return discard(g, i, to);
}
module.exports = { canExtra, extraHand, deal, refill, play, discard, botStep };
