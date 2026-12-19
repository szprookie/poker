// 扑克核心库：牌、洗牌、7选5最优牌型评估、比牌（服务端/测试通用）
(function (root) {
  var P = {};

  var SUITS = ['s', 'h', 'd', 'c']; // 黑桃 红桃 方块 梅花
  var SUIT_CN = { s: '♠', h: '♥', d: '♦', c: '♣' };
  var RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

  P.makeDeck = function () {
    var d = [];
    for (var s = 0; s < 4; s++) for (var r = 0; r < 13; r++) d.push(RANKS[r] + SUITS[s]);
    return d;
  };

  // Fisher-Yates 洗牌，使用密码学随机数（Node/浏览器通用）
  P.shuffle = function (deck) {
    var d = deck.slice();
    var cryptoObj = (typeof globalThis !== 'undefined' && globalThis.crypto) ||
      (typeof window !== 'undefined' && window.crypto);
    var rnd = cryptoObj.getRandomValues(new Uint32Array(d.length));
    for (var i = d.length - 1; i > 0; i--) {
      var j = rnd[i] % (i + 1);
      var t = d[i]; d[i] = d[j]; d[j] = t;
    }
    return d;
  };

  P.cardStr = function (c) { return RANKS.indexOf(c[0]) !== -1 ? c[0] + SUIT_CN[c[1]] : c; };

  // ---- 牌型评估：7张牌选出最优5张 ----
  // 返回 [category, tiebreakers...]，category 越大牌越大：
  // 8同花顺 7四条 6葫芦 5同花 4顺子 3三条 2两对 1一对 0高牌
  function evaluate5(cards) {
    var ranks = cards.map(function (c) { return RANKS.indexOf(c[0]); }).sort(function (a, b) { return b - a; });
    var suits = cards.map(function (c) { return c[1]; });
    var flush = suits.every(function (s) { return s === suits[0]; });

    // 顺子检测（含 A2345 轮子）
    var uniq = ranks.filter(function (v, i) { return ranks.indexOf(v) === i; });
    var straight = null;
    for (var i = 0; i + 4 < uniq.length + (uniq[uniq.length - 1] === 0 ? 1 : 0); i++) {
      if (uniq[i] - (uniq[i + 4] !== undefined ? uniq[i + 4] : -99) === 4) { straight = uniq[i]; break; }
    }
    if (straight === null && uniq.indexOf(12) >= 0 && uniq.indexOf(3) >= 0 && uniq.indexOf(2) >= 0 && uniq.indexOf(1) >= 0 && uniq.indexOf(0) >= 0) straight = 3; // A2345，5高

    // 计数
    var count = {};
    ranks.forEach(function (r) { count[r] = (count[r] || 0) + 1; });
    var groups = Object.keys(count).map(function (r) { return { r: +r, n: count[r] }; })
      .sort(function (a, b) { return b.n - a.n || b.r - a.r; });

    if (flush && straight !== null) return [8, straight];
    if (groups[0].n === 4) return [7, groups[0].r, groups[1].r];
    if (groups[0].n === 3 && groups[1] && groups[1].n >= 2) return [6, groups[0].r, groups[1].r];
    if (flush) return [5].concat(ranks);
    if (straight !== null) return [4, straight];
    if (groups[0].n === 3) return [3, groups[0].r, groups[1].r, groups[2].r];
    if (groups[0].n === 2 && groups[1] && groups[1].n === 2) {
      var hi = Math.max(groups[0].r, groups[1].r), lo = Math.min(groups[0].r, groups[1].r);
      return [2, hi, lo, groups[2].r];
    }
    if (groups[0].n === 2) return [1, groups[0].r, groups[1].r, groups[2].r, groups[3].r];
    return [0].concat(ranks);
  }

  // n张取最优5张（n=5~7）：遍历所有剔除组合
  P.evaluate = function (cards) {
    var n = cards.length;
    if (n === 5) return evaluate5(cards);
    var drop = n - 5;
    var best = null;
    function rec(start, dropped, idxs) {
      if (dropped === drop) {
        var five = [];
        for (var i = 0; i < n; i++) if (idxs.indexOf(i) < 0) five.push(cards[i]);
        var score = evaluate5(five);
        if (!best || P.compareScore(score, best) > 0) best = score;
        return;
      }
      for (var i = start; i < n; i++) rec(i + 1, dropped + 1, idxs.concat(i));
    }
    rec(0, 0, []);
    return best;
  };

  P.compareScore = function (a, b) {
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] === undefined ? -1 : a[i], y = b[i] === undefined ? -1 : b[i];
      if (x !== y) return x - y;
    }
    return 0;
  };

  // winners(seats) → 返回胜者索引数组（支持平分）
  P.winners = function (hands) {
    var scores = hands.map(P.evaluate);
    var winIdx = [0];
    for (var i = 1; i < hands.length; i++) {
      var c = P.compareScore(scores[i], scores[winIdx[0]]);
      if (c > 0) winIdx = [i];
      else if (c === 0) winIdx.push(i);
    }
    return winIdx;
  };

  var CATEGORY_CN = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];
  P.categoryName = function (score) {
    if (score[0] === 8 && score[1] === 12) return '皇家同花顺';
    return CATEGORY_CN[score[0]];
  };

  root.POKER = P;
  if (typeof module !== 'undefined') module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
