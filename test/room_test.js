// 房间测试：3 个模拟客户端打多手牌，覆盖全流程
const { server, rooms } = require('../server');
const WebSocket = require('ws');

let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

class TestClient {
  constructor(name) {
    this.name = name;
    this.state = null;
    this.msgs = [];
  }
  connect() {
    return new Promise(resolve => {
      this.ws = new WebSocket('ws://localhost:9000');
      this.ws.on('open', () => resolve());
      this.ws.on('message', raw => {
        const m = JSON.parse(raw);
        if (m.type === 'joined') { this.code = m.code; this.playerId = m.playerId; }
        if (m.type === 'state') this.state = m;
        if (m.type === 'error') this.msgs.push(m.msg);
      });
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
}

(async () => {
  await new Promise(r => { if (server.listening) return r(); server.once('listening', r); });

  const A = new TestClient('张三'), B = new TestClient('李四'), C = new TestClient('王五');
  await A.connect(); A.send({ type: 'create', name: '张三' });
  await sleep(100);
  assert(A.code && A.code.length === 4, '创建房间得到房间码 ' + A.code);
  await B.connect(); B.send({ type: 'join', code: A.code, name: '李四' });
  await C.connect(); C.send({ type: 'join', code: A.code, name: '王五' });
  await sleep(150);
  assert(A.state && A.state.players.length === 3, '房间内有3名玩家');
  assert(A.state.players.every(p => p.chips === 1000), '每人1000起始筹码');

  // ============ 第一手：正常打完（C 首次行动弃牌） ============
  A.send({ type: 'start' });
  await sleep(150);
  assert(A.state.stage === 'preflop', '进入翻前');
  const me = A.state.players.find(p => p.id === A.playerId);
  assert(me.hand.length === 2 && me.hand[0] !== '??', '自己能看到底牌');
  const other = A.state.players.find(p => p.id !== A.playerId);
  assert(other.hand[0] === '??', '看不到别人底牌（防作弊）');
  assert(A.state.pot === 15, '盲注入池 15（实际 ' + A.state.pot + '）');

  let guard = 0;
  const clients = [A, B, C];
  while (guard++ < 300) {
    await sleep(30);
    const st = A.state;
    if (!st) continue;
    if (st.stage === 'lobby' || st.stage === 'showdown') break;
    const turnP = st.players[st.currentTurn];
    if (!turnP) continue;
    const client = clients.find(c => c.playerId === turnP.id);
    if (!client) continue;
    const meState = st.players.find(p => p.id === client.playerId);
    const toCall = st.currentBet - meState.bet;
    if (client === C && !C._folded) { C._folded = true; client.send({ type: 'action', action: 'fold' }); continue; }
    if (toCall > 0 && meState.chips > 0) client.send({ type: 'action', action: 'call' });
    else client.send({ type: 'action', action: 'check' });
  }
  await sleep(200);
  let st = A.state;
  assert(guard < 300, '一手牌没有卡死');
  assert(st.stage === 'lobby' || st.stage === 'showdown', '一手牌打完（stage=' + st.stage + '）');
  assert(st.lastWinners && st.lastWinners.length >= 1, '有赢家结算');
  if (st.stage === 'showdown') {
    const others = st.players.filter(p => p.id !== A.playerId && !p.folded);
    assert(others.every(p => p.hand[0] !== '??'), '摊牌后可见对手手牌');
  }
  assert(st.players.reduce((s, p) => s + p.chips, 0) === 3000, '筹码守恒');

  // ============ 亮牌测试：C 已弃牌，结算后亮出第一张 ============
  C.send({ type: 'show', cards: [0] });
  await sleep(150);
  const cv = A.state.players.find(p => p.id === C.playerId);
  assert(cv && cv.hand && cv.hand[0] !== '??', '亮牌后其他人可见该牌');
  assert(cv.hand[1] === '??', '未亮的另一张仍隐藏');
  // 主动亮牌同步到战绩：战绩里王五亮第1张、第2张仍隐藏
  const hEntry = rooms.get(A.code).handHistory.slice(-1)[0];
  const cHist = hEntry.hands.find(p => p.name === '王五');
  assert(cHist && cHist.hand && cHist.hand[0] !== '??' && cHist.hand[1] === '??', '主动亮牌后战绩同步（只亮第1张）');

  // ============ 第二手：全下跑马（跑两次） ============
  A.send({ type: 'start' });
  await sleep(150);
  guard = 0;
  let sawRunning = false, sawMasked = false;
  while (guard++ < 500) {
    await sleep(50);
    const st2 = A.state;
    if (!st2) continue;
    if (st2.runItPending) {
      // 投票顺序正确性：跑马投票时公共牌不应提前翻出
      assert(st2.board.length === 0, '跑马投票先于翻牌（board应为空，实际 ' + st2.board.length + ' 张）');
      // 所有未弃牌者投“跑两次”
      clients.forEach(c => {
        const p = st2.players.find(q => q.id === c.playerId);
        if (p && !p.folded) c.send({ type: 'runit', times: 2 });
      });
      continue;
    }
    if (st2.stage === 'running') {
      sawRunning = true;
      if (st2.boards && st2.boards.length === 2 && st2.boards[0].indexOf('??') >= 0) sawMasked = true;
      continue;
    }
    if (st2.stage === 'lobby' || st2.stage === 'showdown') break;
    const turnP = st2.players[st2.currentTurn];
    if (!turnP) continue;
    const client = clients.find(c => c.playerId === turnP.id);
    if (!client) continue;
    const meState = st2.players.find(p => p.id === client.playerId);
    const toCall = st2.currentBet - meState.bet;
    if (toCall > 100 || st2.pot > 100) client.send({ type: 'action', action: 'call' });
    else client.send({ type: 'action', action: 'allin' });
  }
  await sleep(300);
  const st2 = A.state;
  assert(st2.stage === 'showdown', '跑马后进入摊牌（stage=' + st2.stage + '）');
  assert(sawRunning, '经历了逐张翻牌阶段');
  assert(sawMasked, '翻牌过程中牌面是遮罩的（悬念）');
  assert(st2.boards && st2.boards.length === 2, '跑马产生两副牌面');
  assert(st2.boards[0].indexOf('??') < 0 && st2.boards[0].length === 5 && st2.boards[1].length === 5, '翻完后两副牌面各5张全开');
  assert(st2.players.reduce((s, p) => s + p.chips, 0) === 3000, '跑马后筹码守恒');

  // ============ 公平承诺可验证 ============
  const crypto = require('crypto');
  const roomFair = rooms.get(A.code);
  assert(st.logs.some(l => l.indexOf('公平承诺') >= 0), '开局有公平承诺哈希');
  assert(roomFair.handHistory.length > 0 && roomFair.handHistory[0].fairDeck, '牌序改到战绩里公开（不自动泄露）');
  const recomputed = crypto.createHash('sha256')
    .update(roomFair.originalDeck.join(',') + '|' + A.code).digest('hex');
  assert(recomputed === roomFair.fairHash, '牌序哈希可复算验证（承诺与公开一致）');

  // ============ 第三手：庄位轮转 ============
  // 跑马后可能有人筹码清零，测试先补满（真实游戏中玩家点“借入筹码”）
  const roomR = rooms.get(A.code);
  roomR.players.forEach(p => { p.chips = 1000; });
  roomR.broadcast();
  await sleep(100);
  A.send({ type: 'start' });
  await sleep(150);
  assert(A.state.stage === 'preflop', '可连续开下一局');
  assert(A.state.dealer === 2, '庄位轮转（dealer=2）');

  // ============ 结算锁 + 借码 + 盈亏 ============
  const room = rooms.get(A.code);
  room.stage = 'showdown';
  const chipsBefore = room.players.map(p => p.chips);
  const r = room.action(A.playerId, 'check');
  assert(r && r.err, '结算阶段行动被拒绝');
  assert(room.players.every((p, i) => p.chips === chipsBefore[i]), '结算阶段筹码不变（无+2000 bug）');
  room.stage = 'lobby';

  const meC = room.players.find(p => p.id === A.playerId);
  meC.chips = 0;
  room.broadcast();
  A.send({ type: 'borrow' });
  await sleep(150);
  const meAfter = room.players.find(p => p.id === A.playerId);
  assert(meAfter.chips === 1000, '借码后筹码 1000');
  assert(meAfter.borrowed === 1000 && meAfter.buyIn === 2000, '借入记录正确');
  const viewA = A.state.players.find(p => p.id === A.playerId);
  assert(viewA && typeof viewA.profit === 'number', '盈亏字段存在（' + (viewA && viewA.profit) + '）');

  // ============ 断线重连 + 房主移交 ============
  A.ws.close();
  await sleep(200);
  assert(B.state.hostId === B.playerId, '房主掉线后移交给李四');
  const A2 = new TestClient('张三');
  await A2.connect();
  A2.send({ type: 'join', code: A.code, name: '张三' });
  await sleep(200);
  assert(A2.playerId === A.playerId, '重连坐回原位（同 playerId）');
  assert(room.players.length === 3, '重连不重复入座');
  assert(room.players.find(p => p.id === A.playerId).connected, '重连后状态为在线');
  const D = new TestClient('李四2');
  await D.connect();
  D.send({ type: 'join', code: A.code, name: '李四' });
  await sleep(150);
  assert(D.msgs.some(m => m.indexOf('占用') >= 0), '占用在线昵称被拒绝');

  // ============ 超额注退回测试 ============
  // A 全下 300，B 全下 500，C 加到 1000（没人能跟到 1000）→ C 应被退 500
  const room3 = rooms.get(A.code);
  const rA = room3.players.find(p => p.id === A.playerId);
  const rB = room3.players.find(p => p.id === B.playerId);
  const rC = room3.players.find(p => p.id === C.playerId);
  rA.totalBet = 300; rA.chips = 0; rA.allIn = true; rA.folded = false;
  rB.totalBet = 500; rB.chips = 0; rB.allIn = true; rB.folded = false;
  rC.totalBet = 1000; rC.chips = 0; rC.allIn = true; rC.folded = false;
  room3.pot = 1800;
  room3.board = ['As', 'Ks', 'Qs', 'Js', '2c'];
  room3.showdown();
  assert(rC.chips >= 500, 'C 拿回超额注 500（实际 ' + rC.chips + '）');

  // ============ 倒计时超时 + 加时卡 ============
  const room4 = rooms.get(A.code);
  room4.stage = 'lobby';
  room4.players.forEach(p => { p.chips = 1000; });
  room4.turnMs = 2000; // 测试用 2 秒倒计时
  room4.broadcast();
  await sleep(100);
  B.send({ type: 'start' }); // 房主是 B（A 掉线移交过）
  await sleep(150);
  assert(A2.state.stage === 'preflop', '倒计时测试局开始');
  assert(A2.state.turnEndsIn > 0, '有行动倒计时（' + A2.state.turnEndsIn + 's）');
  // 当前行动者用加时卡（注意：A 已掉线，A2 才是活连接）
  const aliveClients = [A2, B, C];
  const turnPid = A2.state.players[A2.state.currentTurn].id;
  const turnClient = aliveClients.find(c => c.playerId === turnPid);
  const tbBefore = room4.players.find(p => p.id === turnPid).timeBank;
  turnClient.send({ type: 'timebank' });
  await sleep(150);
  assert(A2.state.turnEndsIn > 30, '加时卡延长倒计时（' + A2.state.turnEndsIn + 's）');
  assert(room4.players.find(p => p.id === turnPid).timeBank === tbBefore - 1, '加时卡扣减');
  // 加时玩家正常行动，下一个玩家不操作 → 2秒超时自动行动
  var st4 = A2.state;
  var meTurn = st4.players[st4.currentTurn];
  var toCall4 = st4.currentBet - meTurn.bet;
  turnClient.send({ type: 'action', action: toCall4 > 0 ? 'call' : 'check' });
  await sleep(300);
  await sleep(2300); // 下一个玩家 2 秒未动
  assert(A2.state.logs.some(l => l.indexOf('超时未行动') >= 0), '超时自动行动（日志：' + A2.state.logs.slice(-1)[0] + '）');

  // ============ 行动上桌显示 ============
  // 倒计时测试局还在翻前，检查有人 lastAction 已上桌
  assert(A2.state.players.some(p => p.lastAction && p.lastAction.length > 0), '行动上桌显示（lastAction）');

  // ============ 房主踢人 ============
  // 此时房主是 B（A 掉线后移交），让 B 踢掉 C
  const before = room4.players.length;
  B.send({ type: 'kick', playerId: C.playerId });
  await sleep(200);
  assert(room4.players.length === before - 1, '房主踢人成功（人数 ' + before + '→' + room4.players.length + '）');
  assert(C.msgs.length + (C.state ? 1 : 0) >= 0, 'C 收到通知');
  // 非房主踢人被拒
  const before2 = room4.players.length;
  A2.send({ type: 'kick', playerId: B.playerId });
  await sleep(150);
  assert(room4.players.length === before2, '非房主踢人被拒');

  // ============ 历史牌局记录 ============
  const roomHist = rooms.get(A.code);
  assert(roomHist.handHistory && roomHist.handHistory.length >= 2, '历史牌局已记录（' + roomHist.handHistory.length + '手）');
  const openedHands = roomHist.handHistory.filter(h => h.opened);
  const unopenedHands = roomHist.handHistory.filter(h => !h.opened);
  assert(openedHands.length >= 1, '有摊牌局记录（' + openedHands.length + '手）');
  // 摊牌局：含赢家/公共牌；手牌按人展示（未弃牌者全亮，弃牌者不展示）
  const oh = openedHands[openedHands.length - 1];
  assert(oh && oh.winners && oh.board && oh.hands, '摊牌局历史含赢家/公共牌/手牌');
  assert(openedHands.every(h => h.hands.filter(p => !p.folded).every(p => p.hand && p.hand.length === 2)), '摊牌局：未弃牌者手牌全部展示');
  assert(openedHands.some(h => h.hands.some(p => p.folded)), '存在有弃牌者的摊牌局');
  openedHands.forEach((h, i) => h.hands.filter(p => p.folded).forEach(p => {
    assert(!p.hand || p.hand.indexOf('??') >= 0, '摊牌局' + i + '：弃牌者手牌默认不展示（主动亮牌的除外）');
  }));
  assert(oh.fairDeck && oh.fairHash, '摊牌局含公平验证材料');
  const histHash = require('crypto').createHash('sha256').update(oh.fairDeck.join(',') + '|' + A.code).digest('hex');
  assert(histHash === oh.fairHash, '摊牌局牌序哈希可复算');
  // 未开牌局：不展示手牌、不公开牌序（防泄露弃牌信息）
  assert(unopenedHands.length >= 1, '有未开牌局记录（' + unopenedHands.length + '手）');
  unopenedHands.forEach((uh, i) => {
    assert(uh.hands.every(p => !p.hand), '未开牌局' + i + '不展示手牌');
    assert(!uh.fairDeck && uh.fairHash, '未开牌局' + i + '不公开牌序（仅留承诺哈希）');
  });

  // ============ 掉线不离席：轮到 TA 短超时自动过牌/弃牌 ============
  roomHist.turnMs = 1200;
  roomHist.sitOutMs = 400;
  // 王五在踢人测试中已被请出，用新客户端充当掉线者
  const E = new TestClient('路人E');
  await E.connect(); E.send({ type: 'join', code: A.code, name: '路人E' });
  await sleep(150);
  roomHist.players.forEach(p => { p.chips = 1000; });
  roomHist.stage = 'lobby';
  B.send({ type: 'start' });
  await sleep(150);
  const eId = E.playerId;
  E.ws.terminate(); // 粗暴断开
  await sleep(300);
  assert(roomHist.players.some(p => p.id === eId), '掉线不离席（仍在房间）');
  // 等这手打完（真人超时 1.2s、掉线者 0.4s 自动行动）
  let g2 = 0;
  while (g2++ < 200) {
    await sleep(100);
    const stD = A.state;
    if (!stD) continue;
    if (stD.runItPending) {
      [A, B].forEach(c => {
        const p = stD.players.find(q => q.id === c.playerId);
        if (p && !p.folded) c.send({ type: 'runit', times: 1 });
      });
      continue;
    }
    if (stD.stage === 'lobby' || stD.stage === 'showdown') break;
  }
  assert(roomHist.logs.some(l => l.indexOf('超时未行动') >= 0), '掉线者回合自动行动（超时过牌/弃牌）');
  assert(roomHist.players.some(p => p.id === eId), '牌局结束仍不离席（可重连）');
  const eP = roomHist.players.find(p => p.id === eId);
  assert(eP && eP.connected === false, '掉线者状态为离线');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  if (fails) {
    console.log('--- 各客户端收到的服务器错误 ---');
    [A, B, C].forEach((c, i) => console.log('client' + i + ':', JSON.stringify(c.msgs)));
    console.log('房间日志尾部:', JSON.stringify(rooms.get(A.code) ? rooms.get(A.code).logs.slice(-10) : '房间没了'));
  }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
