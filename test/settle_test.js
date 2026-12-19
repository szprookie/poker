// 边池×跑马分池结算单元测试：奇数底池 + 两副牌面赢家不同，筹码必须守恒
const { Room } = require('../server');
let fails = 0;
function assert(cond, msg) { if (!cond) { fails++; console.error('FAIL:', msg); } else console.log('PASS:', msg); }

// 场景：A/B 各投 50，C 投 1（短码全下），跑两次
// 一级边池 = 3（每人1份），二级边池 = 98（A/B）
// 牌面0：A/B 平分（C 输）；牌面1：C 独赢一级边池
// 旧算法在此场景会凭空多出 1 筹码
const room = new Room('TSET');
room.players = [
  { id: 'a', name: 'A', hand: ['Ah', 'Kd'], totalBet: 50, folded: false, chips: 0 },
  { id: 'b', name: 'B', hand: ['Ad', 'Kh'], totalBet: 50, folded: false, chips: 0 },
  { id: 'c', name: 'C', hand: ['7h', '8h'], totalBet: 1, folded: false, chips: 0 }
];
const board0 = ['2c', '3c', '4d', '5d', '9s']; // A/B 完全一样大（平分），C 较小
const board1 = ['7c', '7d', '2s', '3s', '4s']; // C 三条7独赢，A/B 只有一对7

// 验证牌面设定符合预期
const P = require('../poker');
const w0 = P.winners(room.players.map(p => p.hand.concat(board0)));
const w1 = P.winners(room.players.map(p => p.hand.concat(board1)));
assert(w0.length === 2 && w0.indexOf(0) >= 0 && w0.indexOf(1) >= 0, '牌面0 设定为 A/B 平分');
assert(w1.length === 1 && w1[0] === 2, '牌面1 设定为 C 独赢');

const results = [];
room.settleBoard(board0, 2, 0, results, '牌面1');
room.settleBoard(board1, 2, 1, results, '牌面2');

const total = room.players.reduce((s, p) => s + p.chips, 0);
assert(total === 101, '结算后总筹码守恒（' + total + '/101）');
// 一级边池 3：牌面0 A/B 分（各1，零头1给A），牌面1 C 得1 → A=2,B=1,C=1 共4? 不对，重算：
// share=floor(3/2)=1, remainder=1；牌面0：per=floor(1/2)=0, boardLeftover=1 → A: 0+1+1(remainder)=2, B: 0
// 牌面1：per=floor(1/1)=1 → C: 1。一级合计 2+0+1=3 ✓
// 二级边池 98：share=49；牌面0：A/B per=24, boardLeftover=1 → A: 24+1=25, B: 24；牌面1：C 不合格（totalBet=1<50），A/B 赢 per=49... 
// 注意牌面1 二级边池仍是 A/B 比牌（C 不在该层），w1 在整手层面是 C 赢，但二级层 eligible 只有 A/B
assert(room.players[0].chips + room.players[1].chips + room.players[2].chips === 101, '逐人合计 101');
console.log('  明细: A=' + room.players[0].chips + ' B=' + room.players[1].chips + ' C=' + room.players[2].chips);

// 场景2：奇数主池 3 人平分跑两次
const room2 = new Room('TST2');
room2.players = [
  { id: 'a', name: 'A', hand: ['Ah', 'Kd'], totalBet: 33, folded: false, chips: 0 },
  { id: 'b', name: 'B', hand: ['Ad', 'Kh'], totalBet: 33, folded: false, chips: 0 },
  { id: 'c', name: 'C', hand: ['Ac', 'Ks'], totalBet: 33, folded: false, chips: 0 }
];
const tieBoard = ['2c', '3c', '4d', '5d', '9s']; // 三人一样大
const results2 = [];
room2.settleBoard(tieBoard, 2, 0, results2, '牌面1');
room2.settleBoard(tieBoard, 2, 1, results2, '牌面2');
const total2 = room2.players.reduce((s, p) => s + p.chips, 0);
assert(total2 === 99, '场景2 三人平分×跑两次守恒（' + total2 + '/99）');
console.log('  明细: A=' + room2.players[0].chips + ' B=' + room2.players[1].chips + ' C=' + room2.players[2].chips);

console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
process.exit(fails ? 1 : 0);
