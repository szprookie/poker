// 评估器对拍测试：随机10万手牌，对比自研评估器 vs 暴力穷举参考实现
const P = require('../poker.js');

// 暴力参考实现：直接、显然正确（慢但无争议）
const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A'];
function refEval5(cards) {
  const rs = cards.map(c => RANKS.indexOf(c[0])).sort((a,b)=>a-b);
  const flush = cards.every(c => c[1] === cards[0][1]);
  const uniq = [...new Set(rs)];
  let straight = -1;
  for (let i = 0; i + 4 < uniq.length; i++) {
    if (uniq[i+4] - uniq[i] === 4) straight = uniq[i+4];
  }
  if (uniq.includes(12) && uniq.includes(0) && uniq.includes(1) && uniq.includes(2) && uniq.includes(3)) straight = Math.max(straight, 3);
  const cnt = {};
  rs.forEach(r => cnt[r] = (cnt[r]||0)+1);
  const groups = Object.keys(cnt).map(r => ({r:+r, n:cnt[r]})).sort((a,b)=>b.n-a.n||b.r-a.r);
  if (flush && straight >= 0) return [8, straight];
  if (groups[0].n === 4) return [7, groups[0].r, groups[1].r];
  if (groups[0].n === 3 && groups[1] && groups[1].n >= 2) return [6, groups[0].r, groups[1].r];
  if (flush) return [5].concat(rs.slice().reverse());
  if (straight >= 0) return [4, straight];
  if (groups[0].n === 3) return [3, groups[0].r, groups[1].r, groups[2].r];
  if (groups[0].n === 2 && groups[1] && groups[1].n === 2) {
    return [2, Math.max(groups[0].r, groups[1].r), Math.min(groups[0].r, groups[1].r), groups[2].r];
  }
  if (groups[0].n === 2) return [1, groups[0].r, groups[1].r, groups[2].r, groups[3].r];
  return [0].concat(rs.slice().reverse());
}
function refEval(seven) {
  let best = null;
  for (let a = 0; a < 7; a++) for (let b = a+1; b < 7; b++) {
    const five = [];
    for (let i = 0; i < 7; i++) if (i !== a && i !== b) five.push(seven[i]);
    const s = refEval5(five);
    if (!best || P.compareScore(s, best) > 0) best = s;
  }
  return best;
}

let fails = 0, checked = 0, mismatches = [];
const SUITS = ['s','h','d','c'];
function randHand() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  // 简单洗牌
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, 7);
}

for (let i = 0; i < 100000; i++) {
  const hand = randHand();
  const mine = P.evaluate(hand);
  const ref = refEval(hand);
  checked++;
  if (P.compareScore(mine, ref) !== 0) {
    fails++;
    if (mismatches.length < 5) mismatches.push({ hand: hand.join(' '), mine, ref });
  }
}

console.log('对拍 ' + checked + ' 手牌, 不一致: ' + fails);
mismatches.forEach(m => console.log('不一致:', m.hand, '自研:', JSON.stringify(m.mine), '参考:', JSON.stringify(m.ref)));
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
