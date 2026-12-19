// 同名挤号测试：takeover 坐回原位 + 旧连接收到提示
const { server, rooms } = require('../server');
const WebSocket = require('ws');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

class TC {
  constructor(name) { this.name = name; this.state = null; this.msgs = []; this.leftMsg = null; }
  connect() {
    return new Promise(res => {
      this.ws = new WebSocket('ws://localhost:9000');
      this.ws.on('open', res);
      this.ws.on('message', raw => {
        const m = JSON.parse(raw);
        if (m.type === 'joined') { this.code = m.code; this.playerId = m.playerId; }
        if (m.type === 'state') this.state = m;
        if (m.type === 'error') this.msgs.push(m.msg);
        if (m.type === 'left') this.leftMsg = m.reason || 'kicked';
      });
    });
  }
  send(o) { try { this.ws.send(JSON.stringify(o)); } catch (e) {} }
}

(async () => {
  await new Promise(r => { if (server.listening) return r(); server.once('listening', r); });
  const A = new TC('张三');
  await A.connect(); A.send({ type: 'create', name: '张三' });
  await sleep(120);
  const oldId = A.playerId;
  const room = rooms.get(A.code);
  assert(room.players.length === 1, '初始 1 人');

  // 不带 takeover：同名被拒
  const B = new TC('张三');
  await B.connect(); B.send({ type: 'join', code: A.code, name: '张三' });
  await sleep(120);
  assert(B.msgs.some(m => m.indexOf('已被占用') >= 0), '同名不带 takeover 被拒');

  // 带 takeover：挤号成功，坐回原位（同 playerId），旧连接收到 left 提示
  B.send({ type: 'join', code: A.code, name: '张三', takeover: true });
  await sleep(150);
  assert(B.playerId === oldId, '挤号后坐回原位（同 playerId）');
  assert(room.players.length === 1, '人数不重复（' + room.players.length + '）');
  assert(A.leftMsg && A.leftMsg.indexOf('挤下线') >= 0, '旧连接收到挤下线提示（' + A.leftMsg + '）');
  await sleep(150);
  assert(room.players[0].connected === true, '旧连接关闭后座位仍在线（新连接接管）');
  assert(B.state && B.state.players.length === 1, '新连接能收到牌桌状态');

  // 挤号后能正常开局（B 是房主，加一个 AI 凑人）
  B.send({ type: 'addbot', level: 'easy' });
  await sleep(100);
  B.send({ type: 'start' });
  await sleep(200);
  assert(B.state && B.state.stage === 'preflop', '挤号后能正常开局');

  console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
