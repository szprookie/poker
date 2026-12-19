// AI 机器人决策引擎
// 入门级：规则启发式（起手牌/成牌强度）
// 业余级：蒙特卡洛胜率 + 底池赔率 + 随机性格（诈唬频率/跟注松紧/加注侵略性）
const Strategy = require('./strategy');
const P = require('./poker');
const RANKS = '23456789TJQKA';

// ==================== 性格生成（业余级） ====================
function randomPersona() {
  var looseness = 0.75 + Math.random() * 0.6;  // 跟注松紧：<1 紧，>1 松
  var aggression = 0.15 + Math.random() * 0.7; // 加注侵略性
  var bluff = 0.03 + Math.random() * 0.25;     // 诈唬频率 3%~28%
  var tag = (looseness >= 1.05 ? '松' : '紧') + (aggression >= 0.5 ? '凶' : '稳');
  return { looseness: looseness, aggression: aggression, bluff: bluff, tag: tag };
}

var BOT_NAMES = ['铁头', '老猫', '阿浪', '鲨鱼', '石头', '夜风', '半仙', '刀疤', '肥仔', '阿坤', '小辣椒', '沉默哥'];
var SEMI_NAMES = ['高进', '陈刀仔', '雀圣', '龙五', '赌侠', '左颂星', '赌魔', '千王'];
var MASTER_NAMES = ['纳什', '阿尔法', '索哥', '均衡', '零漏洞', '深算'];

// 职业性格：近乎固定的均衡基线（微小抖动防被读）
function randomMasterPersona(arch) {
  var base = { L: 1.0, A: 0.7, B: 0.12 };
  if (arch && arch.key === 'lag') base = { L: 1.1, A: 0.85, B: 0.18 };
  if (arch && arch.key === 'nit') base = { L: 0.9, A: 0.55, B: 0.06 };
  return {
    looseness: base.L + (Math.random() - 0.5) * 0.1,
    aggression: base.A + (Math.random() - 0.5) * 0.1,
    bluff: Math.max(0.02, base.B + (Math.random() - 0.5) * 0.04),
    tag: '职业' + (arch ? '·' + arch.tag : '')
  };
}

// ==================== 流派（半职业/职业随机抽取） ====================
// TAG 紧凶 50% / LAG 松凶 30% / Nit 岩石 20%
var ARCHETYPES = [
  { key: 'tag', tag: '紧凶', maxTierDelta: 0 },
  { key: 'lag', tag: '松凶', maxTierDelta: 1 },
  { key: 'nit', tag: '岩石', maxTierDelta: -1 }
];
function randomArchetype() {
  var r = Math.random();
  if (r < 0.5) return ARCHETYPES[0];
  if (r < 0.8) return ARCHETYPES[1];
  return ARCHETYPES[2];
}

// ==================== Sklansky-Chubukov 全下表（169 手完整版） ====================
// 含义：单挑场景下，筹码(bb) ≤ SC值 时全下优于弃牌（来源：No Limit Hold'em - Theory and Practice）
var SC_RAW = 'AA:1e9,KK:954,AKs:554.5,QQ:478,AKo:331.9,JJ:319.2,AQs:274.2,TT:239.8,AQo:192.7,99:191.4,AJs:183.2,88:159.3,ATs:138.9,AJo:136.3,77:134.8,66:115.3,ATo:106.3,A9s:104.1,55:98.6,A8s:89.9,KQs:86.6,44:82,A9o:81.6,KJs:72.6,A3s:72.3,A5s:72.3,A8o:71,A6s:70.7,A7s:68.2,A4s:66.7,33:65.4,KTs:62.8,A7o:62.7,KQo:58.8,A2s:58.1,A5o:56.5,A6o:56.2,A4o:51.9,KJo:50.8,QJs:49.5,A3o:48.4,22:48.1,K9s:47.8,A2o:45.2,KTo:44.9,QTs:43.8,K8s:39.9,K7s:37.3,JTs:36.1,K9o:35.8,K6s:34.9,QJo:32.8,Q9s:32.5,K5s:32.3,K8o:30.5,K4s:30.2,QTo:29.7,K7o:28.5,K3s:28.4,K2s:26.7,Q8s:26.7,K6o:26.7,J9s:25.7,K5o:24.7,Q9o:23.4,JTo:23.1,K4o:22.8,Q7s:22.7,T9s:22.5,Q6s:21.8,K3o:21.4,J8s:20.6,Q5s:20.3,K2o:20,Q8o:19.8,Q4s:18.9,J9o:17.8,Q3s:17.7,T8s:17.5,J7s:17.2,Q7o:17.1,Q2s:16.6,Q6o:16.3,98s:15.3,Q5o:15,J8o:14.9,T9o:14.8,J6s:14.7,T7s:14.2,J5s:14,Q4o:13.7,J4s:13,J7o:12.7,Q3o:12.5,97s:12.3,T8o:12.2,J3s:12,T6s:11.9,Q2o:11.3,J2s:11.1,87s:11.1,J6o:10.8,98o:10.3,T7o:10.2,96s:10.1,J5o:10,T5s:9.9,T4s:9.3,86s:9,J4o:8.9,T6o:8.6,97o:8.6,T3s:8.4,76s:8.3,95s:8.3,J3o:7.9,T2s:7.5,87o:7.5,85s:7.2,96o:7.1,T5o:6.9,J2o:6.9,75s:6.6,94s:6.6,T4o:6.2,65s:6.2,86o:6.1,93s:6.1,84s:5.7,95o:5.7,T3o:5.5,76o:5.4,92s:5.4,74s:5.1,54s:4.9,T2o:4.8,85o:4.8,64s:4.8,83s:4.5,94o:4.3,75o:4.3,82s:4.1,73s:4,93o:4,65o:4,53s:3.9,63s:3.8,84o:3.7,92o:3.6,43s:3.4,74o:3.4,72s:3.2,54o:3.2,64o:3.2,52s:3.1,62s:3.1,83o:3,42s:2.8,82o:2.8,73o:2.7,53o:2.6,63o:2.6,32s:2.6,43o:2.4,72o:2.2,52o:2.2,62o:2.1,42o:2,32o:1.8';
var SC_TABLE = {};
SC_RAW.split(',').forEach(function (kv) {
  var p = kv.split(':');
  SC_TABLE[p[0]] = parseFloat(p[1]);
});

// 查表：hand = ['Xh','Yd'] → SC 值
function scValue(hand) {
  var r1 = RANKS.indexOf(hand[0][0]), r2 = RANKS.indexOf(hand[1][0]);
  var hi = Math.max(r1, r2), lo = Math.min(r1, r2);
  var key;
  if (r1 === r2) key = RANKS[hi] + RANKS[lo];
  else key = RANKS[hi] + RANKS[lo] + (hand[0][1] === hand[1][1] ? 's' : 'o');
  return SC_TABLE[key] || 0;
}

// 半职业性格：围绕职业基线小幅抖动（松紧≈1.0 / 侵略≈0.65 / 诈唬≈0.12）
function randomSemiPersona(arch) {
  var base = { L: 1.0, A: 0.65, B: 0.12 };
  if (arch && arch.key === 'lag') base = { L: 1.12, A: 0.8, B: 0.16 };
  if (arch && arch.key === 'nit') base = { L: 0.9, A: 0.5, B: 0.07 };
  return {
    looseness: base.L + (Math.random() - 0.5) * 0.16,
    aggression: base.A + (Math.random() - 0.5) * 0.2,
    bluff: Math.max(0.02, base.B + (Math.random() - 0.5) * 0.06),
    tag: '半职业' + (arch ? '·' + arch.tag : '')
  };
}

function botName(room, level, persona) {
  var used = room.players.map(function (p) { return p.name; });
  if (level === 'elite') {
    const base = persona.alias+'·'+persona.tag;
    let name=base, n=2;
    while (used.includes(name)) name=base+n++;
    return name;
  }
  if (level === 'master') {
    var mp = MASTER_NAMES.filter(function (n) { return used.indexOf(n + '·' + persona.tag) < 0; });
    if (mp.length) return mp[Math.floor(Math.random() * mp.length)] + '·' + persona.tag;
    return '职业AI' + Math.floor(Math.random() * 90 + 10);
  }
  if (level === 'semi') {
    var pool = SEMI_NAMES.filter(function (n) { return used.indexOf(n + '·' + persona.tag) < 0; });
    if (pool.length) return pool[Math.floor(Math.random() * pool.length)] + '·' + persona.tag;
    return '半职业AI' + Math.floor(Math.random() * 90 + 10);
  }
  for (var i = 0; i < BOT_NAMES.length; i++) {
    var base = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    var name = level === 'pro' ? base + '·' + persona.tag : base;
    if (used.indexOf(name) < 0) return name;
  }
  return (level === 'pro' ? 'AI·' + persona.tag : 'AI') + Math.floor(Math.random() * 90 + 10);
}

// 蒙特卡洛迭代次数（模拟测试可调低提速）
var ITERS = { pro: 300, semi: 400, master: 360, elite: 800 };
function setIters(pro, semi, master) { if (pro) ITERS.pro = pro; if (semi) ITERS.semi = semi; if (master) { ITERS.master = master; ITERS.elite = master*2; } }

// ==================== 蒙特卡洛胜率 ====================
// 用剩余牌堆随机补全对手手牌和公共牌，统计胜率（含平分折半）
function equity(hand, board, numOpp, iters) {
  var used = {};
  hand.concat(board).forEach(function (c) { used[c] = 1; });
  var deck = P.makeDeck().filter(function (c) { return !used[c]; });
  var needBoard = 5 - board.length;
  var k = numOpp * 2 + needBoard;
  var win = 0;
  for (var it = 0; it < iters; it++) {
    // 部分 Fisher-Yates：把要抽的 k 张换到尾部
    var d = deck.slice();
    for (var i = 0; i < k; i++) {
      var j = i + Math.floor(Math.random() * (d.length - i));
      var t = d[i]; d[i] = d[j]; d[j] = t;
    }
    var fullBoard = board.concat(d.slice(0, needBoard));
    var myScore = P.evaluate(hand.concat(fullBoard));
    var tied = 1, beaten = false;
    for (var o = 0; o < numOpp; o++) {
      var opp = [d[needBoard + o * 2], d[needBoard + o * 2 + 1]];
      var c = P.compareScore(myScore, P.evaluate(opp.concat(fullBoard)));
      if (c < 0) { beaten = true; break; }
      if (c === 0) tied++;
    }
    if (!beaten) win += 1 / tied;
  }
  return win / iters;
}

// ==================== 入门级：牌力启发式 ====================
function strengthEasy(hand, board) {
  if (!board.length) {
    var r1 = RANKS.indexOf(hand[0][0]), r2 = RANKS.indexOf(hand[1][0]);
    var hi = Math.max(r1, r2), lo = Math.min(r1, r2);
    var suited = hand[0][1] === hand[1][1];
    if (r1 === r2) return r1 >= 8 ? 'strong' : 'medium';      // 对子：TT+ 强
    if (hi === 12 && lo >= 8) return 'strong';                // AT+
    if (hi >= 11 && lo >= 9) return 'medium';                 // KQ/KJ/QJ
    if (hi === 12) return 'medium';                           // A 带小牌
    if (suited && hi >= 8) return 'medium';                   // 同花高牌
    return 'weak';
  }
  var cat = P.evaluate(hand.concat(board))[0];
  if (cat >= 2) return 'strong';  // 两对及以上
  if (cat === 1) return 'medium'; // 一对
  return 'weak';
}

// ==================== 公共：构造加注动作 ====================
function mkRaise(room, bot, raiseTo) {
  raiseTo = Math.round(raiseTo);
  var minTo = room.currentBet + room.minRaise;
  if (raiseTo < minTo) raiseTo = minTo;
  if (raiseTo >= bot.chips + bot.bet) return { act: 'allin' };
  return { act: 'raise', amount: raiseTo };
}

// ==================== 半职业：起手牌分级（Sklansky 式 1~8 级） ====================
function preflopTier(hand) {
  var r1 = RANKS.indexOf(hand[0][0]), r2 = RANKS.indexOf(hand[1][0]);
  var hi = Math.max(r1, r2), lo = Math.min(r1, r2); // 0=2 … 12=A
  var s = hand[0][1] === hand[1][1];
  if (r1 === r2) {
    if (hi >= 10) return 1;  // QQ+
    if (hi >= 8) return 2;   // JJ TT
    if (hi === 7) return 3;  // 99
    if (hi >= 5) return 4;   // 88 77
    if (hi >= 3) return 5;   // 66 55
    return 6;                // 22-44
  }
  if (hi === 12 && lo === 11) return s ? 1 : 2;        // AK
  if (hi === 12 && lo === 10) return s ? 2 : 3;        // AQ
  if (hi === 12 && lo === 9) return s ? 3 : 4;         // AJ
  if (hi === 12 && lo === 8) return s ? 3 : 4;         // AT
  if (hi === 12) return s ? (lo >= 5 ? 4 : 5) : 6;     // Ax
  if (hi === 11 && lo === 10) return s ? 3 : 4;        // KQ
  if (hi === 11 && lo === 9) return s ? 4 : 5;         // KJ
  if (hi === 11 && lo === 8) return s ? 4 : 5;         // KT
  if (hi === 11) return s ? 5 : 6;                     // Kx
  if (hi === 10 && lo === 9) return s ? 4 : 5;         // QJ
  if (hi === 10 && lo === 8) return s ? 4 : 5;         // QT
  if (hi === 9 && lo === 8) return s ? 4 : 5;          // JT
  if (s && hi - lo === 1 && hi >= 4) return 5;         // 98s~54s
  if (s && hi - lo === 2 && hi >= 5) return 6;         // 隔一张同花
  if (hi - lo === 1 && hi >= 8) return 6;              // 大连张 offsuit
  if (s && hi >= 8) return 6;                          // 同花高牌
  if (s && hi >= 5) return 7;                          // 弱同花（LAG 可玩）
  if (hi - lo === 1 && hi >= 6) return 7;              // 弱连张
  if (hi >= 10) return 7;                              // Qx/Jx/Kx 高牌垃圾
  return 8;                                            // 垃圾
}

// 翻前位置：庄位=late，大小盲=blind，枪口=early，其余=middle
function preflopPosition(room, bot) {
  var n = room.players.length;
  var idx = room.players.indexOf(bot);
  var dist = (idx - room.dealerIdx + n) % n;
  if (n === 2) return dist === 0 ? 'late' : 'blind';
  if (dist === 0) return 'late';
  if (dist === 1 || dist === 2) return 'blind';
  if (dist === 3) return 'early';
  return 'middle';
}

// 对手建模：牌桌整体松紧（统计入池率 VPIP，样本不足视为 neutral）
function tableProfile(room, bot) {
  var vp = 0, cnt = 0;
  room.players.forEach(function (q) {
    if (q.id === bot.id) return;
    var st = room.stats && room.stats[q.id];
    if (st && st.hands >= 4) { vp += st.vpip / st.hands; cnt++; }
  });
  if (!cnt) return 'neutral';
  var avg = vp / cnt;
  return avg > 0.5 ? 'loose' : avg < 0.28 ? 'tight' : 'neutral';
}

// 对手建模：当前还在牌局里的对手“面对下注的弃牌率” → 诈唬加成系数
// >55% 弃牌率（有牌才打型）多偷；<30%（跟注站）不偷
function opponentFoldProfile(room, bot) {
  var sum = 0, cnt = 0;
  room.players.forEach(function (q) {
    if (q.id === bot.id || q.folded) return;
    var st = room.stats && room.stats[q.id];
    if (!st) return;
    var f = st.facedFold || 0, c = st.facedCont || 0;
    if (f + c >= 5) { sum += f / (f + c); cnt++; }
  });
  if (!cnt) return 1;
  var avg = sum / cnt;
  if (avg > 0.55) return 1.6;
  if (avg < 0.3) return 0.4;
  return 1;
}
// 对手建模：加注者是否偏紧（PFR < 12% 视为紧）
function raiserIsTight(room) {
  var st = room.stats && room.stats[room.lastRaiserId];
  return !!(st && st.hands >= 6 && st.pfr / st.hands < 0.12);
}

// 翻前加注者是否处于后位（庄位/关煞位）——后位加注范围宽，防守要放宽
function raiserIsLate(room) {
  if (!room.preflopRaiserId) return false;
  var n = room.players.length;
  var idx = room.players.findIndex(function (q) { return q.id === room.preflopRaiserId; });
  if (idx < 0) return false;
  var dist = (idx - room.dealerIdx + n) % n;
  return dist === 0 || dist === n - 1;
}

function decide(room, bot) {
  if (bot.botLevel === 'master' || bot.botLevel === 'elite') {
    return Strategy.decide(room,bot,{mkRaise,preflopTier,preflopPosition,raiserIsTight,raiserIsLate,scValue,iters:ITERS[bot.botLevel]});
  }
  if (bot.botLevel === 'semi') return decideSemi(room, bot);
  return bot.botLevel === 'pro' ? decidePro(room, bot) : decideEasy(room, bot);
}

function decideEasy(room, bot) {
  var s = strengthEasy(bot.hand, room.board);
  var toCall = room.currentBet - bot.bet;
  var potBet = Math.max(room.minRaise, Math.round(room.pot * 0.6));
  if (toCall > 0) {
    if (s === 'strong') {
      if (Math.random() < 0.6) return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, Math.round(room.pot * 0.5)));
      return { act: 'call' };
    }
    if (s === 'medium') {
      return toCall <= Math.max(40, bot.chips * 0.15) ? { act: 'call' } : { act: 'fold' };
    }
    return { act: 'fold' };
  }
  if (s === 'strong' && Math.random() < 0.8) return mkRaise(room, bot, potBet);
  if (s === 'medium' && Math.random() < 0.15) return mkRaise(room, bot, potBet);
  if (s === 'weak' && Math.random() < 0.05) return mkRaise(room, bot, potBet);
  return { act: 'check' };
}

function decidePro(room, bot) {
  var ps = bot.persona;
  var L = ps.looseness, A = ps.aggression, B = ps.bluff;
  var numOpp = room.players.filter(function (q) { return !q.folded && q.id !== bot.id; }).length;
  var E = equity(bot.hand, room.board, numOpp, ITERS.pro);
  var multiAdj = 0.05 * (numOpp - 1); // 多人池收紧：越多人越要少偷、要有真牌
  var toCall = room.currentBet - bot.bet;
  if (toCall > 0) {
    var potOdds = toCall / (room.pot + toCall);
    // 价值加注：胜率明确领先
    if (E >= Math.max(0.45 + A * 0.25 + multiAdj, potOdds)) {
      return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * (0.5 + A * 0.8)));
    }
    // 跟注线：松的性格要求更低的胜率
    if (E >= potOdds / L) {
      if (Math.random() < A * 0.3) return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * 0.4));
      return { act: 'call' };
    }
    // 诈唬（多人池收敛 × 对手弃牌率画像）
    if (Math.random() < B * opponentFoldProfile(room, bot) / numOpp) return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * 0.6));
    return { act: 'fold' };
  }
  if (E >= 0.55 + multiAdj) {
    if (Math.random() < 0.4 + A * 0.6) return mkRaise(room, bot, room.pot * (0.4 + A * 0.6));
    return { act: 'check' }; // 埋伏
  }
  if (Math.random() < B * 0.8 * opponentFoldProfile(room, bot) / numOpp) return mkRaise(room, bot, room.pot * 0.5);
  return { act: 'check' };
}

// ==================== 半职业：范围表 + 胜率 + 对手建模 + SPR ====================
function decideSemi(room, bot) {
  var ps = bot.persona;
  var L = ps.looseness, A = ps.aggression, B = ps.bluff;
  var toCall = room.currentBet - bot.bet;
  var numOpp = room.players.filter(function (q) { return !q.folded && q.id !== bot.id; }).length;
  var bb = room.bb || 10;

  // ---------- 翻前：按位置的范围表 ----------
  if (!room.board.length) {
    var tier = preflopTier(bot.hand);
    if (room.currentBet <= bb) {
      // 未被加注：大盲免费过牌 / 按位置开池
      if (toCall === 0) {
        if (tier <= 4 && Math.random() < 0.7) return mkRaise(room, bot, bb * 3);
        return { act: 'check' };
      }
      var pos = preflopPosition(room, bot);
      var maxTier = pos === 'early' ? 4 : pos === 'middle' ? 5 : 6;
      if (bot.archetype) maxTier += bot.archetype.maxTierDelta; // 流派：松凶+1 岩石-1
      maxTier = Math.max(3, Math.min(7, maxTier));
      if (tableProfile(room, bot) === 'tight') maxTier = Math.min(7, maxTier + 1); // 紧桌多偷
      if (tier <= maxTier) return mkRaise(room, bot, bb * 3);
      return { act: 'fold' };
    }
    // 面对加注：紧手缩范围、后位加注放宽（庄位/关煞开池范围宽）
    var tightRaiser = raiserIsTight(room);
    var lateRaiser = raiserIsLate(room);
    // 翻前加注战争（3-bet/4-bet 对拧）：只有 TT+/AK 才陪，其余直接弃
    if ((room.streetRaises || 0) >= 2 && tier > 2) return { act: 'fold' };
    if (tier <= 2 && Math.random() < 0.7) return mkRaise(room, bot, room.currentBet * 2.5);
    if (tier <= 3 && lateRaiser && !tightRaiser && Math.random() < 0.5) return mkRaise(room, bot, room.currentBet * 2.5);
    var callMax = tightRaiser ? 3 : lateRaiser ? 5 : 4;
    if (tier <= callMax) return { act: 'call' };
    if (tier <= 6 && !tightRaiser && (lateRaiser || toCall <= room.pot * 0.25) && Math.random() < 0.4) return { act: 'call' };
    return { act: 'fold' };
  }

  // ---------- 翻后：胜率 + 赔率 + SPR 承诺 ----------
  var E = equity(bot.hand, room.board, numOpp, ITERS.semi);
  var profile = tableProfile(room, bot);
  var bluffAdj = profile === 'tight' ? 1.5 : profile === 'loose' ? 0.5 : 1;
  var multiAdj = 0.05 * (numOpp - 1); // 多人池收紧
  var spr = bot.chips / Math.max(1, room.pot);
  if (toCall > 0) {
    var potOdds = toCall / (room.pot + toCall);
    var committed = spr < 1 ? E >= 0.3 : (spr < 1.5 && E >= 0.4);
    // 加注战争：只用强牌继续
    var war = room.streetRaises || 0;
    if (war >= 2) {
      if (E >= 0.85) return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * 0.8));
      if (E >= 0.7) return { act: 'call' };
      return { act: 'fold' };
    }
    var valueLine = (profile === 'loose' ? 0.42 : 0.5) + A * 0.15 + multiAdj;
    if (E >= Math.max(valueLine, potOdds)) {
      // 面对加注且牌力未到坚果级：控池跟注，不主动挑起战争
      if (war >= 1 && E < 0.8) return { act: 'call' };
      return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * (0.6 + A * 0.5)));
    }
    if (E >= potOdds / L) return { act: 'call' };
    if (committed) return spr < 0.5 ? { act: 'allin' } : { act: 'call' };
    // 半诈唬：留点胜率后门才偷（多人池收敛 × 对手弃牌率画像）
    if (Math.random() < B * bluffAdj * opponentFoldProfile(room, bot) / numOpp && E > 0.15) {
      return mkRaise(room, bot, room.currentBet + Math.max(room.minRaise, room.pot * 0.55));
    }
    return { act: 'fold' };
  }
  if (E >= 0.55 + multiAdj) {
    if (Math.random() < 0.5 + A * 0.5) return mkRaise(room, bot, room.pot * 0.66);
    return { act: 'check' };
  }
  if (Math.random() < B * bluffAdj * opponentFoldProfile(room, bot) / numOpp && E > 0.2) return mkRaise(room, bot, room.pot * 0.5);
  return { act: 'check' };
}

// ==================== 职业级：范围加权蒙特卡洛 ====================
// 对手按翻前行动采样手牌，宽度随实测数据调整：
// 加注者默认上游(tier<=3)，实测 PFR 高则放宽；跟注者默认中上游(tier<=5)，实测 VPIP 高则放宽
function rangeMaxTier(room, opp) {
  var st = room.stats && room.stats[opp.id];
  if (opp.rangeTag === 'raiser') {
    var pfr = st && st.hands >= 6 ? st.pfr / st.hands : 0.15;
    return pfr > 0.25 ? 5 : pfr > 0.15 ? 4 : 3;
  }
  if (opp.rangeTag === 'caller') {
    var vp = st && st.hands >= 6 ? st.vpip / st.hands : 0.35;
    return vp > 0.5 ? 7 : vp > 0.35 ? 6 : 5;
  }
  return 8;
}

function equityRanged(hand, board, opps, iters, room) {
  if (!opps.some(function (o) { return o.rangeTag; })) return equity(hand, board, opps.length, iters);
  var used = {};
  hand.concat(board).forEach(function (c) { used[c] = 1; });
  var deck = P.makeDeck().filter(function (c) { return !used[c]; });
  var needBoard = 5 - board.length;
  var win = 0, valid = 0;
  for (var it = 0; it < iters; it++) {
    var avail = deck.slice();
    var oppCards = [], ok = true;
    for (var o = 0; o < opps.length; o++) {
      var maxTier = room ? rangeMaxTier(room, opps[o]) : (opps[o].rangeTag === 'raiser' ? 3 : opps[o].rangeTag === 'caller' ? 5 : 8);
      var pick = null;
      for (var att = 0; att < 40; att++) {
        var i1 = Math.floor(Math.random() * avail.length);
        var i2 = Math.floor(Math.random() * (avail.length - 1));
        if (i2 >= i1) i2++;
        if (maxTier >= 8 || preflopTier([avail[i1], avail[i2]]) <= maxTier) { pick = [i1, i2]; break; }
      }
      if (!pick) { ok = false; break; }
      oppCards.push([avail[pick[0]], avail[pick[1]]]);
      avail.splice(Math.max(pick[0], pick[1]), 1);
      avail.splice(Math.min(pick[0], pick[1]), 1);
    }
    if (!ok || avail.length < needBoard) continue;
    valid++;
    var b = board.slice();
    for (var k = 0; k < needBoard; k++) {
      var bi = Math.floor(Math.random() * avail.length);
      b.push(avail[bi]); avail.splice(bi, 1);
    }
    var myScore = P.evaluate(hand.concat(b));
    var tied = 1, beaten = false;
    for (var o2 = 0; o2 < oppCards.length; o2++) {
      var c = P.compareScore(myScore, P.evaluate(oppCards[o2].concat(b)));
      if (c < 0) { beaten = true; break; }
      if (c === 0) tied++;
    }
    if (!beaten) win += 1 / tied;
  }
  return valid ? win / valid : 0.5;
}

// ==================== 职业级：剥削函数 ====================
// 摊牌学习：对手的诈唬信用分（0=老实，1=老偷），样本不足返回 null
function bettorBluffScore(room, playerId) {
  var st = room.stats && room.stats[playerId];
  if (!st) return null;
  var b = st.bluffCaught || 0, v = st.valueShown || 0;
  if (b + v < 3) return null;
  return b / (b + v);
}

// 全弃概率：当前所有对手弃牌率的连乘（无数据默认 0.35）
function allFoldProb(room, bot) {
  var p = 1;
  room.players.forEach(function (q) {
    if (q.id === bot.id || q.folded) return;
    var st = room.stats && room.stats[q.id];
    var f = st ? (st.facedFold || 0) : 0, c = st ? (st.facedCont || 0) : 0;
    p *= (f + c >= 5) ? f / (f + c) : 0.4;
  });
  return p;
}

// cbet 剥削系数：对手面对持续下注弃牌多 → 翻牌多偷
function cbetBluffMult(room, bot) {
  var sum = 0, cnt = 0;
  room.players.forEach(function (q) {
    if (q.id === bot.id || q.folded) return;
    var st = room.stats && room.stats[q.id];
    if (st && (st.cbetFaced || 0) >= 4) { sum += (st.cbetFold || 0) / st.cbetFaced; cnt++; }
  });
  if (!cnt) return 1;
  var avg = sum / cnt;
  if (avg > 0.6) return 1.5;
  if (avg < 0.35) return 0.5;
  return 1;
}

module.exports = {
  elitePersona: Strategy.elitePersona,
  randomPersona: randomPersona, randomSemiPersona: randomSemiPersona, randomMasterPersona: randomMasterPersona,
  randomArchetype: randomArchetype,
  botName: botName, equity: equity, decide: decide, setIters: setIters,
  preflopTier: preflopTier, preflopPosition: preflopPosition, tableProfile: tableProfile,
  opponentFoldProfile: opponentFoldProfile,
  scValue: scValue, SC_TABLE: SC_TABLE, equityRanged: equityRanged,
  bettorBluffScore: bettorBluffScore, allFoldProb: allFoldProb, cbetBluffMult: cbetBluffMult
};

