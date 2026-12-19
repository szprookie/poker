// 仅用于 AI 模拟。花色占高两位，点数 0..12，结果按牌型和踢脚逐位比较。
// 实际结算仍由 poker.js 负责。
const ranks = '23456789TJQKA';
const encode = c => 'shdc'.indexOf(c[1])*16 + ranks.indexOf(c[0]);
const top = mask => 31 - Math.clz32(mask);
const drop = mask => mask ^ (1 << top(mask));
function straight(mask) {
  const run = mask & (mask<<1) & (mask<<2) & (mask<<3) & (mask<<4);
  return run ? top(run) : (mask & 4111) === 4111 ? 3 : -1;
}
function high(mask,n) {
  let value = 0;
  while (n--) {
    value = value*16 + top(mask);
    mask = drop(mask);
  }
  return value;
}
const unit = 16**5;
function score(a,b,board) {
  let one=0, two=0, three=0, four=0;
  const suits = [0,0,0,0];
  const counts = [0,0,0,0];
  for (let i=-2; i<board.length; i++) {
    const card = i===-2 ? a : i===-1 ? b : board[i];
    const bit = 1 << (card & 15);
    const suit = card >> 4;
    suits[suit] |= bit;
    counts[suit]++;
    four |= three & bit;
    three |= two & bit;
    two |= one & bit;
    one |= bit;
  }
  for (let i=0;i<4;i++) if (counts[i]>=5) {
    const s = straight(suits[i]);
    return s>=0 ? 8*unit+s : 5*unit+high(suits[i],5);
  }
  if (four) return 7*unit+top(four)*16+top(one^four);
  if (three) {
    const other = two ^ (1<<top(three));
    if (other) return 6*unit+top(three)*16+top(other);
  }
  const s = straight(one);
  if (s>=0) return 4*unit+s;
  if (three) return 3*unit+top(three)*256+high(one^three,2);
  if (two && drop(two)) {
    const lo = top(drop(two));
    return 2*unit+top(two)*256+lo*16+top(one ^ (1<<top(two)) ^ (1<<lo));
  }
  if (two) return unit+top(two)*4096+high(one^two,3);
  return high(one,5);
}
module.exports = {encode,score,unit};
