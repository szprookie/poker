// 复现测试：牌局进行中有人点击"离开房间"，牌局必须能继续
// 注意：离开者收不到后续 state，断言必须读"仍在房内"的客户端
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

// 用观察者客户端把当前一手打完；返回结束时的 stage
async function playOut(observer, clients) {
  let guard = 0, st;
  while (guard++ < 300) {
    await sleep(30);
    st = observer.state;
    if (!st) continue;
    if (st.runItPending) {
      clients.forEach(c => {
        const p = st.players.find(q => q.id === c.playerId);
        if (p && !p.folded) c.send({ type: 'runit', times: 1 });
      });
      continue;
    }
    if (st.stage === 'lobby' || st.stage === 'showdown') break;
    const tp = st.players[st.currentTurn];
    if (!tp) continue;
    const client = clients.find(c => c.playerId === tp.id);
    if (!client) continue; // 轮到的人已离开，等服务器处理
    const meSt = st.players.find(p => p.id === client.playerId);
    if (!meSt || meSt.folded) continue;
    const toCall = st.currentBet - meSt.bet;
    client.send({ type: 'action', action: toCall > 0 ? 'call' : 'check' });
  }
  return { stage: st.stage, guard, st };
}

(async () => {
  await new Promise(r => { if (server.listening) return r(); server.once('listening', r); });
  const A = new TC('A'), B = new TC('B'), C = new TC('C');
  await A.connect(); A.send({ type: 'create', name: 'A' });
  await sleep(100);
  await B.connect(); B.send({ type: 'join', code: A.code, name: 'B' });
  await C.connect(); C.send({ type: 'join', code: A.code, name: 'C' });
  await sleep(150);
  A.send({ type: 'start' });
  await sleep(150);

  const room = rooms.get(A.code);
  const clients = [A, B, C];

  // 场景1：当前行动者点击离开
  let st = B.state;
  let turnP = st.players[st.currentTurn];
  const leaver1 = clients.find(c => c.playerId === turnP.id);
  console.log('场景1: 行动者', turnP.name, '离开房间');
  leaver1.send({ type: 'leave' });
  await sleep(300);

  st = B.state;
  const nowTurn = st.players[st.currentTurn];
  assert(st.players.length === 2, '离开者被移出（剩余 ' + st.players.length + ' 人）');
  assert(nowTurn && nowTurn.id !== turnP.id, '行动轮到下一个人（当前：' + (nowTurn && nowTurn.name) + '）');
  assert(st.turnEndsIn >= 0, '倒计时有值（' + st.turnEndsIn + '）');

  let r1 = await playOut(B, clients);
  assert(r1.guard < 300, '行动者离开后牌局完成不卡死（stage=' + r1.stage + '）');

  // 场景2：非行动者点击离开
  room.players.forEach(p => { p.chips = 1000; });
  const starter = clients.find(c => c.playerId === room.hostId);
  starter.send({ type: 'start' });
  await sleep(150);
  st = starter.state;
  const notTurn = st.players.find(p => p.id !== st.players[st.currentTurn].id);
  const leaver2 = clients.find(c => c.playerId === notTurn.id);
  const survivor = clients.find(c => c.playerId !== notTurn.id && room.players.some(q => q.id === c.playerId));
  console.log('场景2: 非行动者', notTurn.name, '离开房间，观察者', survivor.name);
  leaver2.send({ type: 'leave' });
  await sleep(300);
  st = survivor.state;
  assert(st.players.length === 1, '离开后人少了（' + st.players.length + '）');
  const r2 = await playOut(survivor, clients);
  assert(r2.guard < 300, '非行动者离开后牌局完成不卡死（stage=' + r2.stage + '）');
  assert(r2.st.stage === 'showdown' || r2.st.stage === 'lobby', '剩下1人直接收池结束（stage=' + r2.st.stage + '）');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  if (fails) { console.log('A errors:', A.msgs); console.log('B errors:', B.msgs); console.log('C errors:', C.msgs); }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
