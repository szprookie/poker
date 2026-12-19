// 牌型评估单测：皇家同花顺→高牌全覆盖 + 比牌
const P = require('../poker.js');
let fails = 0;
function eq(actual, expected, name) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) { fails++; console.error('FAIL', name, '期望', e, '实际', a); }
  else console.log('PASS', name);
}
function ev(cards) { return P.evaluate(cards); }

// 各类牌型
eq(ev(['As', 'Ks', 'Qs', 'Js', 'Ts', '2d', '3c'])[0], 8, '同花顺');
eq(ev(['As', 'Ks', 'Qs', 'Js', 'Ts', '2s', '3c'])[0], 8, '同花顺(有杂牌干扰)');
eq(ev(['As', 'Ad', 'Ac', 'Ah', '2s', '3c', '4d']), [7, 12, 2], '四条');
eq(ev(['As', 'Ad', 'Ac', '2h', '2s', '3c', '4d']), [6, 12, 0], '葫芦');
eq(ev(['As', 'Ks', '9s', '5s', '3s', '2d', '4c'])[0], 5, '同花');
eq(ev(['9s', '8d', '7c', '6h', '5s', '2d', '3c']), [4, 7], '顺子9高');
eq(ev(['As', '2d', '3c', '4h', '5s', '9d', 'Jc']), [4, 3], '轮子A2345按5高');
eq(ev(['As', 'Ad', 'Ac', 'Ks', 'Qh', '2d', '3c']), [3, 12, 11, 10], '三条A');
eq(ev(['As', 'Ad', 'Kc', 'Kh', 'Qs', '2d', '3c']), [2, 12, 11, 10], '两对AK');
eq(ev(['As', 'Ad', 'Kc', 'Qh', 'Js', '9d', '3c']), [1, 12, 11, 10, 9], '一对A');
eq(ev(['As', 'Kd', 'Qc', 'Jh', '9s', '5d', '3c']), [0, 12, 11, 10, 9, 7], '高牌A');

// 比牌
eq(P.compareScore(ev(['As', 'Ad', 'Kc', 'Qh', 'Js', '9d', '3c']), ev(['Ks', 'Kd', 'Ac', 'Qh', 'Js', '9d', '3c'])) > 0, true, '对A>对K');
eq(P.compareScore(ev(['As', 'Ks', 'Qs', 'Js', 'Ts', '2d', '3c']), ev(['9s', '8s', '7s', '6s', '5s', '2d', '3c'])) > 0, true, '大同花顺>小同花顺');
eq(P.compareScore(ev(['As', 'Ad', 'Ac', 'Kh', 'Ks', '2d', '3c']), ev(['As', 'Ad', 'Ac', 'Qh', 'Qs', '2d', '3c'])) > 0, true, '葫芦A带K>A带Q');

// winners 平分
const w = P.winners([
  ['As', 'Ad', 'Kc', 'Qh', 'Js', '9d', '3c'],
  ['Ah', 'Ac', 'Kd', 'Qs', 'Jh', '9c', '3d'],
  ['2s', '3d', '4c', '6h', '9s', 'Kd', 'Qc']  // 高牌，非顺子
]);
eq(w.sort(), [0, 1], '两个对A平分');

// 洗牌发牌：52张不重复
const deck = P.shuffle(P.makeDeck());
eq(deck.length, 52, '牌堆52张');
eq(new Set(deck).size, 52, '无重复牌');

// 洗牌均匀性：统计每个位置每张牌出现次数，应接近均匀
(function () {
  const N = 52000;
  const counts = {};
  for (let i = 0; i < N; i++) {
    const d = P.shuffle(P.makeDeck());
    const c = d[0];
    counts[c] = (counts[c] || 0) + 1;
  }
  const expect = N / 52;
  let maxDev = 0, worst = null;
  Object.keys(counts).forEach(c => {
    const dev = Math.abs(counts[c] - expect) / expect;
    if (dev > maxDev) { maxDev = dev; worst = c; }
  });
  console.log('洗牌均匀性: ' + Object.keys(counts).length + ' 种牌, 最大偏差 ' + (maxDev * 100).toFixed(1) + '% (' + worst + ')');
  if (Object.keys(counts).length !== 52) { fails++; console.error('FAIL: 洗牌出现缺牌'); }
  else if (maxDev > 0.15) { fails++; console.error('FAIL: 洗牌分布偏差过大'); }
  else console.log('PASS: 洗牌均匀');
})();

console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILURES');
process.exit(fails ? 1 : 0);
