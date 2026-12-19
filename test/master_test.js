// 职业 AI 测试：S-C push/fold + 范围加权胜率 + 剥削函数 + 摊牌学习 + 人机对局
const Bot = require('../bot');
const { Room, server, rooms } = require('../server');
const WebSocket = require('ws');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 单元：S-C 表 ----------
assert(Object.keys(Bot.SC_TABLE).length === 169, 'S-C 表完整 169 手');
assert(Bot.scValue(['Ah', 'Ad']) > 1e8, 'AA 无限推');
assert(Bot.scValue(['7h', '2c']) < 3, '72o 最小（' + Bot.scValue(['7h', '2c']).toFixed(1) + '）');
assert(Bot.scValue(['Kh', 'Qd']) === Bot.SC_TABLE['KQo'], 'KQo 查表正确');

// ---------- 单元：短码 push/fold ----------
function mkMaster(hand, chips, opts) {
  opts = opts || {};
  var bot = { id: 'b1', hand: hand, bet: opts.bet || 0, chips: chips, folded: false, allIn: false, botLevel: 'master', persona: { looseness: 1, aggression: 0.7, bluff: 0.12 } };
  var players = [bot];
  var n = opts.n || 2;
  for (var i = 1; i < n; i++) players.push({ id: 'h' + i, hand: ['Ah', 'Kh'], bet: opts.oppBet || 0, chips: 1000, folded: false, allIn: false });
  var room = {
    bb: 10, board: [], currentBet: opts.currentBet || 10, minRaise: 10, pot: opts.pot || 15,
    dealerIdx: opts.dealerIdx !== undefined ? opts.dealerIdx : 1, players: players, stats: {},
    lastRaiserId: opts.lastRaiserId || null, preflopRaiserId: opts.preflopRaiserId || null,
    needToAct: players.map(p => p.id), preflopCalls: 0
  };
  return { room: room, bot: bot };
}
// 10bb 筹码、单挑（身后1人）：KQo（SC 58.8）推，72o（SC 2.2）弃
var m1 = mkMaster(['Kh', 'Qd'], 100);
assert(Bot.decide(m1.room, m1.bot).act === 'allin', '10bb 单挑 KQo 全下');
var m2 = mkMaster(['7h', '2c'], 100);
assert(Bot.decide(m2.room, m2.bot).act === 'fold', '10bb 单挑 72o 弃牌');
// 10bb 但身后 3 人：K9o（SC 35.8/3≈12）10bb 可推；Q2o（SC 11.3/3≈3.8）弃
var m3 = mkMaster(['Kh', '9d'], 100, { n: 4 });
assert(Bot.decide(m3.room, m3.bot).act === 'allin', '10bb 四人桌 K9o 全下（阈值除以身后人数）');
var m4 = mkMaster(['Qh', '2d'], 100, { n: 4 });
assert(Bot.decide(m4.room, m4.bot).act === 'fold', '10bb 四人桌 Q2o 弃牌');
// 面对全下：TT 跟注，A5o 弃（紧手）
var m5 = mkMaster(['Th', 'Td'], 120, { currentBet: 110, pot: 220, lastRaiserId: 'h1', n: 2 });
m5.room.stats['h1'] = { hands: 10, vpip: 1, pfr: 0, bets: 5, calls: 0 };
assert(Bot.decide(m5.room, m5.bot).act === 'call', '12bb 面对全下 TT 跟注');

// 盲注防守：庄位加注 3bb，小盲 JQo（5 级）必须防守；同样牌对枪口加注则弃
// n=6, dealerIdx=5 → h5 庄位(dist 0)，h4 关煞(dist 5)，h2 枪口(dist 3)，bot 是小盲(dist 1)
var m6 = mkMaster(['Jh', 'Qd'], 1000, { n: 6, dealerIdx: 5, currentBet: 30, pot: 45, bet: 5, lastRaiserId: 'h5', preflopRaiserId: 'h5' });
assert(Bot.decide(m6.room, m6.bot).act === 'call', '小盲 JQo 对庄位加注跟注防守');
var m6b = mkMaster(['Jh', 'Qd'], 1000, { n: 6, dealerIdx: 5, currentBet: 30, pot: 45, bet: 5, lastRaiserId: 'h4', preflopRaiserId: 'h4' });
assert(Bot.decide(m6b.room, m6b.bot).act === 'call', '小盲 JQo 对关煞位加注跟注防守');
var m7 = mkMaster(['Jh', 'Qd'], 1000, { n: 6, dealerIdx: 5, currentBet: 30, pot: 45, bet: 5, lastRaiserId: 'h2', preflopRaiserId: 'h2' });
assert(Bot.decide(m7.room, m7.bot).act === 'fold', '小盲 JQo 对枪口加注弃牌');
// 顶对级别对后位加注可以 3-bet 或跟注，绝不弃牌
var m8 = mkMaster(['Ah', 'Qd'], 1000, { n: 4, dealerIdx: 2, currentBet: 30, pot: 45, bet: 5, lastRaiserId: 'h2', preflopRaiserId: 'h2' });
assert(Bot.decide(m8.room, m8.bot).act !== 'fold', '小盲 AQo 对庄位加注不弃牌');

// ---------- 单元：加注战争防守 ----------
// 翻前对拧（streetRaises>=2）：AQo 弃，AKs 继续
var w1 = mkMaster(['Ah', 'Qd'], 1000, { n: 2, currentBet: 100, pot: 250, lastRaiserId: 'h1', preflopRaiserId: 'h1' });
w1.room.streetRaises = 2;
assert(Bot.decide(w1.room, w1.bot).act === 'fold', '翻前对拧时 AQo 弃牌');
var w2 = mkMaster(['Ah', 'Kh'], 1000, { n: 2, currentBet: 100, pot: 250, lastRaiserId: 'h1', preflopRaiserId: 'h1' });
w2.room.streetRaises = 2;
assert(Bot.decide(w2.room, w2.bot).act !== 'fold', '翻前对拧时 AKs 不弃牌');
// 翻后对拧：顶对弱踢脚弃牌，坚果继续
function mkWar(hand, board) {
  var bot = { id: 'b1', hand: hand, bet: 0, chips: 1000, folded: false, allIn: false, botLevel: 'master', persona: { looseness: 1, aggression: 0.7, bluff: 0.12 } };
  var opp = { id: 'h1', hand: ['Ah', 'Kh'], bet: 100, chips: 900, folded: false, allIn: false };
  return {
    room: { bb: 10, board: board, currentBet: 100, minRaise: 50, pot: 200, dealerIdx: 1, players: [bot, opp], stats: {}, lastRaiserId: 'h1', preflopRaiserId: null, needToAct: ['b1'], preflopCalls: 0, streetRaises: 2 },
    bot: bot
  };
}
var w3 = mkWar(['6h', '6d'], ['Qh', '7c', '2d']); // 对子 6，胜率~0.61 → 弃牌
assert(Bot.decide(w3.room, w3.bot).act === 'fold', '翻后对拧时第二对子弃牌');
var w3b = mkWar(['Jh', '9d'], ['Jc', '7c', '2d']); // 顶对 J，胜率~0.82 → 控池跟注
assert(Bot.decide(w3b.room, w3b.bot).act === 'call', '翻后对拧时顶对只跟注不再加');
var w4 = mkWar(['Qh', 'Qd'], ['Qh', '7c', '2d']); // 三条 Q，坚果级
assert(Bot.decide(w4.room, w4.bot).act !== 'fold', '翻后对拧时坚果继续');

// ---------- 单元：范围加权蒙特卡洛 ----------
const eRandom = Bot.equity(['7h', '2c'], [], 1, 300);
const eRanged = Bot.equityRanged(['7h', '2c'], [], [{ id: 'x', rangeTag: 'raiser' }], 300);
assert(eRanged < eRandom - 0.05, '72o 对加注者范围胜率显著低于随机范围（' + (eRanged * 100).toFixed(1) + '% vs ' + (eRandom * 100).toFixed(1) + '%）');

// ---------- 单元：剥削函数 ----------
var br = { stats: { x: { bluffCaught: 4, valueShown: 1 } } };
assert(Bot.bettorBluffScore(br, 'x') === 0.8, '诈唬信用分 4/5=0.8');
assert(Bot.bettorBluffScore({ stats: { x: { bluffCaught: 1, valueShown: 0 } } }, 'x') === null, '样本不足返回 null');
var ar = {
  players: [{ id: 'b1' }, { id: 'a', folded: false }, { id: 'c', folded: false }],
  stats: { a: { facedFold: 4, facedCont: 1 }, c: { facedFold: 3, facedCont: 2 } }
};
var pF = Bot.allFoldProb(ar, ar.players[0]);
assert(Math.abs(pF - 0.8 * 0.6) < 0.001, '全弃概率=各人弃牌率连乘（' + pF.toFixed(2) + '）');
var cr = {
  players: [{ id: 'b1' }, { id: 'a', folded: false }],
  stats: { a: { cbetFaced: 10, cbetFold: 8 } }
};
assert(Bot.cbetBluffMult(cr, cr.players[0]) === 1.5, 'cbet 弃牌率80% → 翻牌多偷 ×1.5');

// ---------- 单元：摊牌学习（recordHand） ----------
var lr = new Room('LRN1');
lr.players = [
  { id: 'a', name: '偷鸡哥', hand: ['7h', '2c'], folded: false },
  { id: 'b', name: '老实人', hand: ['Ah', 'Kd'], folded: false }
];
lr.board = ['3s', '5h', '9d', 'Jc', 'Qs'];
lr.boards = []; lr.handHistory = []; lr.fairHash = 'x'; lr.originalDeck = null; lr.stats = {};
lr.lastRaiserId = 'a'; // 偷鸡哥最后加注，亮出高牌7
lr.recordHand([{ name: '老实人', amount: 100, handName: '一对' }], true);
assert(lr.stats['a'].bluffCaught === 1, '加注者亮高牌 → 记一次抓到诈唬');
lr.lastRaiserId = 'b'; // 老实人亮 AK 高牌也算被抓? A高也是cat0 —— 换三条测试
lr.players[1].hand = ['Ah', 'Ad'];
lr.board = ['3s', '5h', 'Ad', 'Jc', 'Qs']; // A 三条
lr.recordHand([{ name: '老实人', amount: 100, handName: '三条' }], true);
assert(lr.stats['b'].valueShown === 1, '加注者亮三条 → 记一次实牌');

// ---------- 集成：职业 AI 入座打牌 ----------
class TC {
  constructor(name) { this.name = name; this.state = null; this.msgs = []; }
  connect() {
    return new Promise(res => {
      this.ws = new WebSocket('ws://127.0.0.1:' + (process.env.PORT || 9000));
      this.ws.on('open', res);
      this.ws.on('message', raw => {
        const m = JSON.parse(raw);
        if (m.type === 'joined') { this.code = m.code; this.playerId = m.playerId; }
        if (m.type === 'state') this.state = m;
        if (m.type === 'error') this.msgs.push(m.msg);
      });
    });
  }
  send(o) { try { this.ws.send(JSON.stringify(o)); } catch (e) {} }
}

(async () => {
  await new Promise(r => { if (server.listening) return r(); server.once('listening', r); });
  const A = new TC('挑战者');
  await A.connect(); A.send({ type: 'create', name: '挑战者' });
  await sleep(100);
  const room = rooms.get(A.code);
  room.botThinkMs = 5; room.botJitterMs = 10; room.botVoteMs = 10;

  A.send({ type: 'addbot', level: 'master' });
  await sleep(100);
  const master = room.players.find(p => p.isBot && p.botLevel === 'master');
  assert(master, '职业 AI 入座');
  assert(/·职业/.test(master.name), '名字带职业标签（' + master.name + '）');

  for (let hand = 1; hand <= 3; hand++) {
    A.send({ type: 'start' });
    await sleep(100);
    let guard = 0, st;
    while (guard++ < 2000) {
      await sleep(20);
      st = A.state;
      if (!st) continue;
      if (st.stage === 'lobby' || st.stage === 'showdown') break;
      if (st.runItPending) {
        const p = st.players.find(q => q.id === A.playerId);
        if (p && !p.folded) A.send({ type: 'runit', times: 1 });
        continue;
      }
      const tp = st.players[st.currentTurn];
      if (!tp || tp.isBot || tp.id !== A.playerId) continue;
      const meSt = st.players.find(p => p.id === A.playerId);
      if (!meSt || meSt.folded) continue;
      const toCall = st.currentBet - meSt.bet;
      A.send({ type: 'action', action: toCall > 0 ? 'call' : 'check' });
    }
    assert(guard < 2000, '第' + hand + '手完成（stage=' + (st && st.stage) + '）');
    const sumChips = room.players.reduce((s, p) => s + p.chips, 0);
    const sumBuyIn = room.players.reduce((s, p) => s + p.buyIn, 0);
    assert(sumChips === sumBuyIn, '第' + hand + '手筹码守恒');
    await sleep(100);
  }
  // 范围标记被记录（真人翻前跟注 → caller）
  const stA = room.stats[A.playerId];
  assert(stA && stA.hands >= 3, '真人手数被统计');
  assert(room.players.find(p => p.id === A.playerId).rangeTag === 'caller' || room.players.find(p => p.id === A.playerId).rangeTag === null, '范围标记字段存在');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
