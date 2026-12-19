// 9 人桌测试：9 人上限、第 10 人拒绝、9 人完整对局
const { server, rooms } = require('../server');
const WebSocket = require('ws');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

class TC {
  constructor(name) { this.name = name; this.state = null; this.msgs = []; }
  connect() {
    return new Promise(res => {
      this.ws = new WebSocket('ws://localhost:9000');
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
  const A = new TC('桌主');
  await A.connect(); A.send({ type: 'create', name: '桌主' });
  await sleep(100);
  const room = rooms.get(A.code);
  room.botThinkMs = 5; room.botJitterMs = 10; room.botVoteMs = 10;

  // 加 8 个 AI = 9 人
  const levels = ['master', 'semi', 'semi', 'pro', 'pro', 'pro', 'easy', 'easy'];
  for (const l of levels) { A.send({ type: 'addbot', level: l }); await sleep(60); }
  assert(room.players.length === 9, '9 人坐满（' + room.players.length + '）');

  // 第 9 个 AI 和第 10 个人都被拒
  A.send({ type: 'addbot', level: 'easy' });
  await sleep(100);
  assert(A.msgs.some(m => m.indexOf('最多9人') >= 0), '第 10 座 AI 被拒');
  const X = new TC('挤不进');
  await X.connect(); X.send({ type: 'join', code: A.code, name: '挤不进' });
  await sleep(150);
  assert(X.msgs.some(m => m.indexOf('最多9人') >= 0), '第 10 个真人被拒');

  // 打 2 手 9 人局
  for (let hand = 1; hand <= 2; hand++) {
    A.send({ type: 'start' });
    await sleep(150);
    let guard = 0, st;
    while (guard++ < 3000) {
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
    assert(guard < 3000, '9 人局第' + hand + '手完成（stage=' + (st && st.stage) + '）');
    assert(st.players.length === 9, '仍是 9 人（' + st.players.length + '）');
    const sumChips = room.players.reduce((s, p) => s + p.chips, 0);
    const sumBuyIn = room.players.reduce((s, p) => s + p.buyIn, 0);
    assert(sumChips === sumBuyIn, '第' + hand + '手筹码守恒（' + sumChips + '/' + sumBuyIn + '）');
    // 庄位轮转正常
    assert(room.dealerIdx >= 0 && room.dealerIdx < 9, '庄位索引合法（' + room.dealerIdx + '）');
    await sleep(100);
  }

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
