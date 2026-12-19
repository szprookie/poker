// AI 机器人测试：人机混桌完整对局
const { server, rooms } = require('../server');
const WebSocket = require('ws');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const A = new TC('真人A'), B = new TC('真人B');
  await A.connect(); A.send({ type: 'create', name: '真人A' });
  await sleep(100);
  await B.connect(); B.send({ type: 'join', code: A.code, name: '真人B' });
  await sleep(150);

  const room = rooms.get(A.code);
  room.botThinkMs = 5; room.botJitterMs = 10; room.botVoteMs = 10;

  // 非房主加 AI 被拒
  B.send({ type: 'addbot', level: 'easy' });
  await sleep(100);
  assert(B.msgs.some(m => m.indexOf('只有房主') >= 0), '非房主加 AI 被拒');
  assert(room.players.length === 2, '拒绝后人数不变（' + room.players.length + '）');

  // 房主加 入门 + 业余 AI
  A.send({ type: 'addbot', level: 'easy' });
  await sleep(100);
  A.send({ type: 'addbot', level: 'pro' });
  await sleep(100);
  assert(room.players.length === 4, '加了 2 个 AI（共 ' + room.players.length + ' 人）');
  const easyBot = room.players.find(p => p.isBot && p.botLevel === 'easy');
  const proBot = room.players.find(p => p.isBot && p.botLevel === 'pro');
  assert(easyBot && proBot, '两种 AI 都在座位上');
  assert(proBot.persona && proBot.persona.looseness >= 0.75 && proBot.persona.looseness <= 1.35, '业余 AI 性格：松紧 ' + proBot.persona.looseness.toFixed(2));
  assert(proBot.persona.aggression >= 0.15 && proBot.persona.aggression <= 0.85, '业余 AI 性格：侵略性 ' + proBot.persona.aggression.toFixed(2));
  assert(proBot.persona.bluff >= 0.03 && proBot.persona.bluff <= 0.28, '业余 AI 性格：诈唬 ' + proBot.persona.bluff.toFixed(2));
  assert(/·[松紧][凶稳]/.test(proBot.name), '业余 AI 名字带性格标签（' + proBot.name + '）');
  const stv = A.state.players.find(p => p.id === proBot.id);
  assert(stv && stv.isBot === true, '前端可见 isBot 标记');

  // 打 3 手牌：真人只跟/过，AI 自动行动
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
        // 真人投票跑 1 次
        [A, B].forEach(c => {
          const p = st.players.find(q => q.id === c.playerId);
          if (p && !p.folded) c.send({ type: 'runit', times: 1 });
        });
        continue;
      }
      const tp = st.players[st.currentTurn];
      if (!tp || tp.isBot) continue; // AI 会自己动
      const client = [A, B].find(c => c.playerId === tp.id);
      if (!client) continue;
      const meSt = st.players.find(p => p.id === client.playerId);
      if (!meSt || meSt.folded) continue;
      const toCall = st.currentBet - meSt.bet;
      client.send({ type: 'action', action: toCall > 0 ? 'call' : 'check' });
    }
    assert(guard < 2000, '第' + hand + '手牌完成不卡死（stage=' + (st && st.stage) + '）');
    // 筹码守恒：总筹码 == 总买入
    const sumChips = room.players.reduce((s, p) => s + p.chips, 0);
    const sumBuyIn = room.players.reduce((s, p) => s + p.buyIn, 0);
    assert(sumChips === sumBuyIn, '第' + hand + '手后筹码守恒（' + sumChips + '/' + sumBuyIn + '）');
    await sleep(100);
  }

  // AI 确实行动过（日志含 AI 的动作）
  const botNames = [easyBot.name, proBot.name];
  const acted = room.logs.some(l => botNames.some(n => l.indexOf(n) >= 0 && /跟注|加注|弃牌|过牌|全下/.test(l)));
  assert(acted, '日志里能看到 AI 的行动');

  // 房主移交不落到 AI 头上
  room.players.forEach(p => { p.chips = 1000; });
  A.send({ type: 'leave' });
  await sleep(150);
  assert(room.hostId === B.playerId, '房主移交给真人 B（不是 AI）');

  // B 成为房主后继续开一局（真人 B + 2 AI）
  B.send({ type: 'start' });
  await sleep(100);
  let guard = 0, st;
  while (guard++ < 2000) {
    await sleep(20);
    st = B.state;
    if (!st) continue;
    if (st.stage === 'lobby' || st.stage === 'showdown') break;
    if (st.runItPending) {
      const p = st.players.find(q => q.id === B.playerId);
      if (p && !p.folded) B.send({ type: 'runit', times: 1 });
      continue;
    }
    const tp = st.players[st.currentTurn];
    if (!tp || tp.isBot) continue;
    if (tp.id !== B.playerId) continue;
    const meSt = st.players.find(p => p.id === B.playerId);
    if (!meSt || meSt.folded) continue;
    const toCall = st.currentBet - meSt.bet;
    B.send({ type: 'action', action: toCall > 0 ? 'call' : 'check' });
  }
  assert(guard < 2000, 'A 离开后牌局照常完成（stage=' + (st && st.stage) + '）');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
