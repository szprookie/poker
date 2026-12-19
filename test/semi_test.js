// 半职业 AI 测试：范围纪律（单元）+ 人机对局 + 对手建模统计（集成）
const Bot = require('../bot');
const { server, rooms } = require('../server');
const WebSocket = require('ws');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 单元：起手牌分级 ----------
assert(Bot.preflopTier(['Ah', 'Ad']) === 1, 'AA 是一级');
assert(Bot.preflopTier(['Ah', 'Kh']) === 1, 'AKs 是一级');
assert(Bot.preflopTier(['Ah', 'Kd']) === 2, 'AKo 是二级');
assert(Bot.preflopTier(['7h', '2c']) === 8, '72o 是垃圾');
assert(Bot.preflopTier(['Th', '9h']) <= 5, 'T9s 是可玩牌（' + Bot.preflopTier(['Th', '9h']) + '级）');

// ---------- 单元：胜率合理性 ----------
const eAA = Bot.equity(['Ah', 'Ad'], [], 1, 400);
const e72 = Bot.equity(['7h', '2c'], [], 1, 400);
assert(eAA > 0.8, 'AA 单挑胜率 >80%（实际 ' + (eAA * 100).toFixed(1) + '%）');
assert(e72 < 0.4, '72o 单挑胜率 <40%（实际 ' + (e72 * 100).toFixed(1) + '%）');

// ---------- 单元：翻前范围纪律 ----------
function mkRoom(botHand, n, dealerIdx, currentBet) {
  var players = [{ id: 'b1', hand: botHand, bet: 0, chips: 1000, folded: false, allIn: false, botLevel: 'semi', persona: { looseness: 1, aggression: 0.65, bluff: 0.12 } }];
  for (var i = 1; i < n; i++) players.push({ id: 'h' + i, hand: ['Ah', 'Kh'], bet: 0, chips: 1000, folded: false, allIn: false });
  return {
    bb: 10, board: [], currentBet: currentBet || 10, minRaise: 10, pot: 15,
    dealerIdx: dealerIdx, players: players, stats: {}, lastRaiserId: null
  };
}
// 4 人桌，bot 在枪口（dist=3）：72o 必须全弃，AA 必须全加注
var folds = 0, raises = 0;
for (var i = 0; i < 40; i++) {
  var d = Bot.decide(mkRoom(['7h', '2c'], 4, 1), mkRoom(['7h', '2c'], 4, 1).players[0]);
  if (d.act === 'fold') folds++;
}
for (var i = 0; i < 40; i++) {
  var r = mkRoom(['Ah', 'Ad'], 4, 1);
  var d2 = Bot.decide(r, r.players[0]);
  if (d2.act === 'raise' || d2.act === 'allin') raises++;
}
assert(folds === 40, '枪口 72o 40/40 弃牌（实际 ' + folds + '）');
assert(raises === 40, '枪口 AA 40/40 加注（实际 ' + raises + '）');
// 庄位（dist=0）范围放宽：87s 应该经常加注
var r2 = mkRoom(['8h', '7h'], 4, 0);
var d3 = Bot.decide(r2, r2.players[0]);
assert(d3.act === 'raise', '庄位 87s 开池加注（实际 ' + d3.act + '）');
// 面对加注 + 紧手加注者：边缘牌弃牌
var r3 = mkRoom(['Kh', '9d'], 4, 1);
r3.currentBet = 30; r3.pot = 45; r3.stats['h1'] = { hands: 10, vpip: 2, pfr: 0, bets: 0, calls: 0 };
r3.lastRaiserId = 'h1';
var semiFolds = 0;
for (var i = 0; i < 40; i++) { if (Bot.decide(r3, r3.players[0]).act === 'fold') semiFolds++; }
assert(semiFolds >= 30, '面对紧手加注 K9o 多数弃牌（' + semiFolds + '/40）');

// ---------- 单元：对手弃牌率画像 ----------
var mroom = {
  players: [{ id: 'b1' }, { id: 'f1', folded: false }, { id: 'f2', folded: true }, { id: 'f3', folded: false }],
  stats: { f1: { facedFold: 8, facedCont: 2 }, f3: { facedFold: 1, facedCont: 1 } }
};
assert(Bot.opponentFoldProfile(mroom, mroom.players[0]) === 1.6, '在场对手弃牌率80% → 多偷（已弃牌者/样本不足者被忽略）');
var mroom2 = {
  players: [{ id: 'b1' }, { id: 'f1', folded: false }],
  stats: { f1: { facedFold: 1, facedCont: 9 } }
};
assert(Bot.opponentFoldProfile(mroom2, mroom2.players[0]) === 0.4, '对手是跟注站（弃牌率10%） → 不偷');
var mroom3 = { players: [{ id: 'b1' }, { id: 'f1', folded: false }], stats: {} };
assert(Bot.opponentFoldProfile(mroom3, mroom3.players[0]) === 1, '无数据 → 中性');

// ---------- 单元：流派（松凶开池更宽 / 岩石更紧） ----------
assert(Bot.preflopTier(['9h', '6h']) === 7, '96s 是七级边缘牌');
function mkArchRoom(archKey) {
  var arch = archKey === 'lag' ? { key: 'lag', tag: '松凶', maxTierDelta: 1 }
    : archKey === 'nit' ? { key: 'nit', tag: '岩石', maxTierDelta: -1 }
    : { key: 'tag', tag: '紧凶', maxTierDelta: 0 };
  var bot = { id: 'b1', hand: ['9h', '6h'], bet: 0, chips: 1000, folded: false, allIn: false, botLevel: 'semi', persona: { looseness: 1, aggression: 0.65, bluff: 0.12 }, archetype: arch };
  var players = [bot];
  for (var i = 1; i < 4; i++) players.push({ id: 'h' + i, hand: ['Ah', 'Kh'], bet: 0, chips: 1000, folded: false, allIn: false });
  return {
    room: { bb: 10, board: [], currentBet: 10, minRaise: 10, pot: 15, dealerIdx: 0, players: players, stats: {}, lastRaiserId: null, needToAct: players.map(p => p.id) },
    bot: bot
  };
}
var lagR = mkArchRoom('lag'), tagR = mkArchRoom('tag');
assert(Bot.decide(lagR.room, lagR.bot).act === 'raise', '松凶在庄位玩 96s（加注）');
assert(Bot.decide(tagR.room, tagR.bot).act === 'fold', '紧凶在庄位弃 96s');
// 名字带流派标签
var archP = Bot.randomSemiPersona({ key: 'lag', tag: '松凶', maxTierDelta: 1 });
assert(/半职业·松凶/.test(archP.tag), '半职业性格标签含流派（' + archP.tag + '）');
var archM = Bot.randomMasterPersona({ key: 'nit', tag: '岩石', maxTierDelta: -1 });
assert(/职业·岩石/.test(archM.tag), '职业性格标签含流派（' + archM.tag + '）');

// ---------- 集成：人机对局 + 对手建模 ----------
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
  const A = new TC('练习生');
  await A.connect(); A.send({ type: 'create', name: '练习生' });
  await sleep(100);
  const room = rooms.get(A.code);
  room.botThinkMs = 5; room.botJitterMs = 10; room.botVoteMs = 10;

  A.send({ type: 'addbot', level: 'semi' });
  await sleep(100);
  const semi = room.players.find(p => p.isBot && p.botLevel === 'semi');
  assert(semi, '半职业 AI 入座');
  assert(/·半职业/.test(semi.name), '名字带半职业标签（' + semi.name + '）');
  assert(semi.persona && semi.persona.looseness >= 0.8 && semi.persona.looseness <= 1.25, '半职业性格：松紧在流派范围内（' + semi.persona.looseness.toFixed(2) + '）');
  assert(semi.persona.aggression >= 0.4 && semi.persona.aggression <= 0.95, '半职业性格：侵略在流派范围内（' + semi.persona.aggression.toFixed(2) + '）');
  assert(/半职业·(紧凶|松凶|岩石)/.test(semi.persona.tag), '半职业性格标签含流派（' + semi.persona.tag + '）');

  // 打 3 手：真人翻前必跟（制造 VPIP 数据）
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

  // 对手建模数据已记录
  const stA = room.stats[A.playerId];
  assert(stA && stA.hands >= 3, '真人的手数被统计（' + (stA && stA.hands) + '）');
  assert(stA.vpip >= 1, '真人翻前跟注被记为 VPIP（' + stA.vpip + '）');
  const stB = room.stats[semi.id];
  assert(stB && stB.hands >= 3, 'AI 的手数也被统计（' + (stB && stB.hands) + '）');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
