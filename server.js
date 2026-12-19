// 德州扑克服务端：HTTP 静态 + WebSocket 房间 + 牌局状态机（权威逻辑）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const P = require('./poker');
const Bot = require('./bot');

const PORT = process.env.PORT || 9000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
// 牌局全量持久化：每手结算后追加到 logs/hands-日期.jsonl（供复盘分析）
const HANDS_LOG_DIR = path.join(__dirname, 'logs');
try { fs.mkdirSync(HANDS_LOG_DIR, { recursive: true }); } catch (e) {}

// ==================== 牌局状态机 ====================
const SMALL_BLIND = 5, BIG_BLIND = 10, START_CHIPS = 1000;

class Room {
  constructor(code) {
    this.code = code;
    this.players = [];
    this.deck = []; this.board = []; this.pot = 0;
    this.dealerIdx = -1; this.stage = 'lobby';
    this.currentBet = 0; this.currentTurn = -1; this.minRaise = BIG_BLIND;
    this.needToAct = [];
    this.logs = [];
    this.lastWinners = null;
    this.hostId = null;   // 房主（可移交）
    this.runItPending = false;  // 跑马投票中
    this.runItVotes = {};       // playerId -> 1|2
    this.boards = [];           // 跑马的公共牌（可能两副）
    this.revealIdx = 0;         // 逐张翻牌进度
    this.revealTimer = null;
    this.turnDeadline = 0;      // 当前行动截止时间（时间戳）
    this.turnTimer = null;
    this.turnMs = 30000;        // 每回合行动时间（默认30秒，测试可调）
    this.sitOutMs = 5000;       // 掉线者的短超时（自动过牌/弃牌，测试可调）
    this.handHistory = [];      // 历史牌局记录（最近20手）
    this.botTimer = null;     // AI 行动延迟计时器
    this.botThinkMs = 1200;   // AI 思考基础延迟（测试可调小）
    this.botJitterMs = 1800;  // AI 思考随机附加延迟
    this.botVoteMs = 900;     // AI 跑马投票错峰间隔
    this.stats = {};          // 对手建模：playerId -> {hands,vpip,pfr,bets,calls}
    this.lastRaiserId = null; // 最近一次加注者（供 AI 读人）
    this.bb = BIG_BLIND;
  }
  broadcast(obj) {
    this.players.forEach(p => { if (p.connected && p.conn) p.conn.send(JSON.stringify(this.viewFor(p))); });
    if (obj) this.players.forEach(p => { if (p.connected && p.conn) p.conn.send(JSON.stringify(obj)); });
  }
  viewFor(p) {
    return {
      type: 'state', aiVersion: 2,
      code: this.code,
      you: p.id,
      hostId: this.hostId,
      stage: this.stage,
      dealer: this.dealerIdx,
      board: this.stage === 'running' ? this.board.map((c, i) => i < this.revealIdx ? c : '??') : this.board,
      boards: this.boards.map(b => this.stage === 'running' ? b.map((c, i) => i < this.revealIdx ? c : '??') : b),
      pot: this.pot,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      currentTurn: this.currentTurn,
      lastWinners: this.lastWinners,
      turnEndsIn: this.turnDeadline ? Math.max(0, Math.ceil((this.turnDeadline - Date.now()) / 1000)) : 0,
      runItPending: this.runItPending,
      runItVotes: Object.keys(this.runItVotes).length,
      logs: this.logs.slice(-30),
      players: this.players.map(q => {
        var profit = q.chips - q.buyIn;
        // 手牌可见性：摊牌全亮 / 自己全见 / 离局者按 showCards 单张亮
        var showAll = (this.stage === 'showdown' && !q.folded) || q.id === p.id;
        var hand = (q.hand || []).map(function (c, i) {
          if (showAll) return c;
          if (q.showCards && q.showCards[i]) return c;
          return '??';
        });
        if (!q.hand || !q.hand.length) hand = [];
        return {
          id: q.id, name: q.name, chips: q.chips, bet: q.bet, folded: q.folded,
          allIn: q.allIn, connected: q.connected, buyIn: q.buyIn, profit: profit, timeBank: q.timeBank || 0,
          lastAction: q.lastAction || '',
          isBot: !!q.isBot,
          hand: hand,
          handName: (this.stage === 'showdown' && !q.folded) ? q.handName : null
        };
      }, this)
    };
  }
  log(msg) { this.logs.push(msg); }

  addPlayer(conn, name, id, takeover) {
    // 断线重连：同名且已掉线 → 坐回原位
    var existing = this.players.find(q => q.name === name && !q.connected);
    if (existing) {
      existing.conn = conn;
      existing.connected = true;
      this.log(name + ' 重新连接');
      return { player: existing, reconnected: true };
    }
    // 同名在线：默认拒绝；takeover=true 时挤掉旧连接坐回
    var online = this.players.find(q => q.name === name && q.connected);
    if (online) {
      if (!takeover) return { err: '该昵称已被占用，换一个吧' };
      if (online.conn && online.conn !== conn) {
        try {
          online.conn.send(JSON.stringify({ type: 'left', reason: '该昵称已在其他地方登录，你被挤下线了' }));
          online.conn.close();
        } catch (e) {}
      }
      online.conn = conn;
      online.connected = true;
      this.log(name + ' 挤掉旧连接，重新入座');
      return { player: online, reconnected: true };
    }
    if (this.players.length >= 9) return { err: '房间已满（最多9人）' };
    var p = {
      id: id || ('p' + Math.random().toString(36).slice(2, 8)),
      name: name || '无名', conn: conn, chips: START_CHIPS,
      buyIn: START_CHIPS, borrowed: 0,
      hand: [], bet: 0, totalBet: 0, folded: false, allIn: false,
      connected: true, handName: null, showCards: [false, false], timeBank: 10
    };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.log(p.name + ' 入座');
    return { player: p };
  }

  // 添加 AI 机器人（level: easy 入门 / pro 业余 / semi 半职业 / master 职业 2.0 / elite 大师）
  addBot(level) {
    if (this.players.length >= 9) return { err: '房间已满（最多9人）' };
    var arch = (level === 'semi' || level === 'master') ? Bot.randomArchetype() : null;
    var persona = level === 'pro' ? Bot.randomPersona() : level === 'semi' ? Bot.randomSemiPersona(arch) : level === 'master' ? Bot.randomMasterPersona(arch) : null;
    if (level === 'elite') persona = Bot.elitePersona(this.players);
    var name = Bot.botName(this, level, persona);
    var labels = { easy: '入门 AI', pro: '业余 AI', semi: '半职业 AI', master: '职业 AI 2.0', elite: '大师 AI' };
    var p = {
      id: 'bot' + Math.random().toString(36).slice(2, 8),
      name: name, conn: null, chips: START_CHIPS,
      buyIn: START_CHIPS, borrowed: 0,
      hand: [], bet: 0, totalBet: 0, folded: false, allIn: false,
      connected: true, handName: null, showCards: [false, false], timeBank: 10,
      isBot: true, botLevel: level, persona: persona, archetype: arch
    };
    this.players.push(p);
    this.log('🤖 ' + name + '（' + (labels[level] || 'AI') + '）入座');
    return { player: p };
  }

  // 房主移交：房主掉线/离开时，转给第一个在线玩家（AI 不接班）
  ensureHost() {
    var host = this.players.find(p => p.id === this.hostId && p.connected && !p.isBot);
    if (!host) {
      var next = this.players.find(p => p.connected && !p.isBot);
      if (next) {
        this.hostId = next.id;
        this.log(next.name + ' 成为新房主');
      }
    }
  }

  startHand() {
    if (this.stage !== 'lobby' && this.stage !== 'showdown') return { err: '上一手还没结束' };
    // AI 筹码不足时自动补充（相当于自动借码）
    this.players.forEach(p => {
      if (p.isBot && p.chips < BIG_BLIND) {
        p.chips += START_CHIPS; p.buyIn += START_CHIPS;
        this.log(p.name + ' 补充筹码 ' + START_CHIPS);
      }
    });
    var alive = this.players.filter(p => p.chips > 0);
    if (alive.length < 2) return { err: '至少2人有筹码才能开始' };
    // 对手建模：入池手数
    alive.forEach(p => {
      var st = this.stats[p.id] = this.stats[p.id] || { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, facedFold: 0, facedCont: 0, bluffCaught: 0, valueShown: 0, cbetFaced: 0, cbetFold: 0 };
      st.hands++;
      p.rangeTag = null; // 每手重置范围标记（职业 AI 用）
    });
    this.lastRaiserId = null;
    this.line = []; // 本手公开行动，按街记录跟注和加注尺度
    this.preflopCalls = 0;    // 翻前跟注人数（多人池判断）
    this.preflopRaiserId = null;
    this._cbetCounted = {};
    this.streetRaises = 0;    // 本下注轮的加注次数（加注战争检测）
    this.deck = P.shuffle(P.makeDeck());
    // 可验证公平：开局先锁定牌序并公布哈希指纹，打完可验
    this.originalDeck = this.deck.slice();
    this.fairHash = crypto.createHash('sha256').update(this.originalDeck.join(',') + '|' + this.code).digest('hex');
    this.log('🔒 公平承诺: ' + this.fairHash.slice(0, 12) + '…（打完可验牌序）');
    this.board = []; this.pot = 0; this.currentBet = 0; this.minRaise = BIG_BLIND;
    this.stage = 'preflop'; this.lastWinners = null;
    this.players.forEach(p => { p.hand = []; p.bet = 0; p.totalBet = 0; p.folded = p.chips <= 0; p.allIn = false; p.handName = null; p.showCards = [false, false]; p.lastAction = ''; });
    this.runItPending = false; this.runItVotes = {}; this.boards = [];
    this.dealerIdx = (this.dealerIdx + 1) % this.players.length;
    while (this.players[this.dealerIdx].folded) this.dealerIdx = (this.dealerIdx + 1) % this.players.length;
    var n = this.players.filter(p => !p.folded).length;
    // 发牌
    this.players.forEach(p => { if (!p.folded) p.hand = [this.deck.pop(), this.deck.pop()]; });
    // 盲注
    var sbIdx, bbIdx;
    if (n === 2) { sbIdx = this.dealerIdx; bbIdx = this.nextActive(this.dealerIdx); }
    else { sbIdx = this.nextActive(this.dealerIdx); bbIdx = this.nextActive(sbIdx); }
    this.postBlind(sbIdx, SMALL_BLIND, '小盲');
    this.postBlind(bbIdx, BIG_BLIND, '大盲');
    this.currentBet = BIG_BLIND;
    this.currentTurn = this.nextActive(bbIdx); // 翻前大盲后行动
    this.needToAct = this.players.filter(p => !p.folded && !p.allIn).map(p => p.id);
    this.log('—— 新的一手 —— 盲注 ' + SMALL_BLIND + '/' + BIG_BLIND);
    this.setTurn(this.currentTurn);
  }

  // 移除玩家（离开/被踢共用）
  removePlayer(p, reason) {
    if (this.stage !== 'lobby' && this.stage !== 'showdown' && !p.folded) {
      p.folded = true;
      this.needToAct = this.needToAct.filter(id => id !== p.id);
      this.log(p.name + ' ' + reason + '（手中牌弃掉）');
      var remain = this.players.filter(q => !q.folded);
      if (remain.length === 1) this.awardUncontested(remain[0]);
      else if (this.needToAct.length === 0) this.nextStage();
      else if (this.players[this.currentTurn] && this.players[this.currentTurn].id === p.id) {
        this.setTurn(this.nextInRound(this.players.findIndex(q => q.id === p.id)));
      }
    } else {
      this.log(p.name + ' ' + reason);
    }
    this.players = this.players.filter(q => q.id !== p.id);
    this.ensureHost();
  }

  // 设置当前行动者并启动倒计时（超时自动过牌/弃牌）
  setTurn(idx) {
    this.currentTurn = idx;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.botTimer) { clearTimeout(this.botTimer); this.botTimer = null; }
    if (idx < 0 || this.stage === 'lobby' || this.stage === 'showdown' || this.stage === 'running') { this.turnDeadline = 0; return; }
    this.turnDeadline = Date.now() + this.turnMs;
    var self = this;
    var p = this.players[idx];
    // 掉线者用短超时，避免全员干等
    var ms = (p && !p.isBot && !p.connected) ? this.sitOutMs : this.turnMs;
    this.turnDeadline = Date.now() + ms;
    this.turnTimer = setTimeout(function () {
      var toCall = self.currentBet - p.bet;
      self.log(p.name + ' 超时未行动，自动' + (toCall > 0 ? '弃牌' : '过牌'));
      self.action(p.id, toCall > 0 ? 'fold' : 'check');
      self.broadcast();
    }, ms);
    // 轮到 AI：模拟真人思考延迟后自动行动
    if (p && p.isBot) {
      this.botTimer = setTimeout(function () {
        self.botTimer = null;
        if (self.stage === 'lobby' || self.stage === 'showdown' || self.stage === 'running' || self.runItPending) return;
        if (self.players[self.currentTurn] !== p) return; // 牌局已推进/人员变动
        var d = Bot.decide(self, p);
        var r = self.action(p.id, d.act, d.amount);
        if (r && r.err) { // 兜底：决策不合法则过牌/弃牌
          self.action(p.id, (self.currentBet - p.bet) > 0 ? 'fold' : 'check');
        }
        self.broadcast();
      }, self.botThinkMs + Math.random() * self.botJitterMs);
    }
  }

  // 跑马投票中：AI 和掉线者错峰自动投票
  scheduleBotVotes() {
    var self = this;
    var bv = self.botVoteMs;
    this.players.forEach(function (q, i) {
      if (q.folded) return;
      var isAuto = q.isBot || !q.connected;
      if (!isAuto) return;
      setTimeout(function () {
        if (!self.runItPending || self.runItVotes[q.id]) return;
        var choice = !q.isBot ? 1 : q.botLevel === 'pro' ? (Math.random() < 0.45 ? 2 : 1) : 1;
        self.voteRunIt(q.id, choice);
        self.broadcast();
      }, bv + i * bv + Math.random() * bv * 0.9);
    });
  }

  // 加时卡：延长当前行动 30 秒
  useTimeBank(playerId) {
    if (this.stage === 'lobby' || this.stage === 'showdown') return { err: '现在不在行动中' };
    var idx = this.players.findIndex(p => p.id === playerId);
    if (idx !== this.currentTurn) return { err: '还没轮到你' };
    var p = this.players[idx];
    if ((p.timeBank || 0) <= 0) return { err: '加时卡用完了' };
    p.timeBank--;
    this.turnDeadline += 30000;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    var self = this;
    this.turnTimer = setTimeout(function () {
      var toCall = self.currentBet - p.bet;
      self.log(p.name + ' 超时未行动，自动' + (toCall > 0 ? '弃牌' : '过牌'));
      self.action(p.id, toCall > 0 ? 'fold' : 'check');
      self.broadcast();
    }, this.turnDeadline - Date.now());
    this.log(p.name + ' 使用加时卡，+30秒（剩余 ' + p.timeBank + ' 张）');
    return { ok: true };
  }

  nextActive(from) {
    var i = from;
    do { i = (i + 1) % this.players.length; } while (this.players[i].folded || this.players[i].allIn || this.players[i].chips <= 0);
    return i;
  }
  nextInRound(from) { // 可行动者（folded/allIn 跳过，但要允许 allIn 者不参与）
    var i = from;
    do { i = (i + 1) % this.players.length; } while (this.players[i].folded || this.players[i].allIn);
    return i;
  }

  postBlind(idx, amount, label) {
    var p = this.players[idx];
    var a = Math.min(amount, p.chips);
    p.chips -= a; p.bet = a; p.totalBet = a;
    if (p.chips === 0) p.allIn = true;
    this.pot += a;
    this.log(p.name + ' 下' + label + ' ' + a);
  }

  action(playerId, act, amount) {
    // 硬锁：非进行中的牌局拒绝一切操作（防结算界面误触刷筹码）
    if (this.stage === 'lobby' || this.stage === 'showdown') return { err: '牌局未在进行中' };
    if (this.runItPending) return { err: '跑马投票中' };
    var idx = this.players.findIndex(p => p.id === playerId);
    if (idx !== this.currentTurn) return { err: '还没轮到你' };
    var p = this.players[idx];
    const oldBet = this.currentBet, oldPot = this.pot;
    var toCall = this.currentBet - p.bet;

    if (act === 'fold') {
      p.folded = true; p.lastAction = '弃牌'; this.log(p.name + ' 弃牌');
    } else if (act === 'check') {
      if (toCall > 0) return { err: '不能过牌，需跟注 ' + toCall };
      p.lastAction = '过牌';
      this.log(p.name + ' 过牌');
    } else if (act === 'call') {
      var a = Math.min(toCall, p.chips);
      p.chips -= a; p.bet += a; p.totalBet += a; this.pot += a;
      if (p.chips === 0) p.allIn = true;
      p.lastAction = '跟注 ' + a;
      this.log(p.name + ' 跟注 ' + a);
    } else if (act === 'raise') {
      var raiseTo = amount;
      var minTo = this.currentBet + this.minRaise;
      if (raiseTo < minTo && raiseTo < p.chips + p.bet) return { err: '最小加注到 ' + minTo };
      var total = Math.min(raiseTo, p.chips + p.bet);
      var put = total - p.bet;
      p.chips -= put; p.bet = total; p.totalBet += put; this.pot += put;
      this.minRaise = Math.max(this.minRaise, p.bet - this.currentBet);
      this.currentBet = p.bet;
      if (p.chips === 0) p.allIn = true;
      p.lastAction = '加注到 ' + total;
      this.log(p.name + ' 加注到 ' + total);
    } else if (act === 'allin') {
      var all = p.chips;
      p.chips = 0; p.bet += all; p.totalBet += all; this.pot += all; p.allIn = true;
      var raisedAllin = p.bet > this.currentBet;
      if (raisedAllin) {
        this.minRaise = Math.max(this.minRaise, p.bet - this.currentBet);
        this.currentBet = p.bet;
      }
      p.lastAction = '全下 ' + all;
      this.log(p.name + ' 全下 ' + all + '！');
    } else return { err: '未知操作' };

    // 对手建模统计：VPIP/PFR + 攻击频率 + 面对下注弃/跟 + 范围标记 + cbet
    var st2 = this.stats[playerId] = this.stats[playerId] || { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, facedFold: 0, facedCont: 0, bluffCaught: 0, valueShown: 0, cbetFaced: 0, cbetFold: 0 };
    const didRaise = this.currentBet > oldBet;
    const called = !didRaise && (act === 'call' || act === 'allin');
    if (this.stage === 'preflop') {
      if (!p.rangeTag && (didRaise || called)) st2.vpip++;
      if (didRaise) {
        if (p.rangeTag !== 'raiser') st2.pfr++;
        p.rangeTag = 'raiser';
        this.preflopRaiserId = playerId;
      } else if (called) {
        if (!p.rangeTag) p.rangeTag = 'caller';
        this.preflopCalls++;
      }
    }
    const move = { id:playerId, street:this.board.length,
      kind:didRaise ? 'raise' : called ? 'call' : act,
      faced:toCall > 0, re:didRaise && oldBet > (this.board.length ? 0 : BIG_BLIND),
      size:(this.currentBet-oldBet)/Math.max(1,oldPot+toCall), jam:didRaise && p.allIn };
    this.line.push(move);
    (st2.recent ||= []).push(move);
    if (st2.recent.length > 96) st2.recent.shift();
    if (toCall > 0) {
      if (act === 'fold') st2.facedFold = (st2.facedFold || 0) + 1;
      else st2.facedCont = (st2.facedCont || 0) + 1;
      // cbet 统计：翻牌面对翻前加注者的持续下注
      if (this.stage === 'flop' && this.streetRaises === 1 && this.lastRaiserId && this.lastRaiserId === this.preflopRaiserId && !this._cbetCounted[playerId]) {
        this._cbetCounted[playerId] = true;
        st2.cbetFaced = (st2.cbetFaced || 0) + 1;
        if (act === 'fold') st2.cbetFold = (st2.cbetFold || 0) + 1;
      }
    }
    if (didRaise) { st2.bets++; this.lastRaiserId = playerId; }
    else if (called) st2.calls++;

    // 本轮行动记录：行动过就从需行动名单移除；加注/加注性全下则其他人重新需行动
    this.needToAct = this.needToAct.filter(id => id !== p.id);
    if (didRaise) this.streetRaises = (this.streetRaises || 0) + 1; // 加注战争计数
    if (didRaise) {
      this.needToAct = this.players.filter(q => !q.folded && !q.allIn && q.id !== p.id).map(q => q.id);
    }

    // 检查是否只剩一人
    var remain = this.players.filter(q => !q.folded);
    if (remain.length === 1) { this.awardUncontested(remain[0]); return { ok: true }; }
    // 检查本轮是否结束
    if (this.needToAct.length === 0) { this.nextStage(); return { ok: true }; }
    this.setTurn(this.nextInRound(idx));
    return { ok: true };
  }

  nextStage() {
    // 先判断：剩余玩家全 all-in → 先投票决定跑几次，再发牌（发牌在 resolveRunIt 里逐张进行）
    var canAct = this.players.filter(q => !q.folded && !q.allIn);
    if (this.stage !== 'river' && canAct.length <= 1) {
      this.runItPending = true;
      this.runItVotes = {};
      this.log('—— 全下跑马！请选择跑几次 ——');
      this.scheduleBotVotes();
      return;
    }
    if (this.stage === 'preflop') { this.stage = 'flop'; this.board.push(this.deck.pop(), this.deck.pop(), this.deck.pop()); }
    else if (this.stage === 'flop') { this.stage = 'turn'; this.board.push(this.deck.pop()); }
    else if (this.stage === 'turn') { this.stage = 'river'; this.board.push(this.deck.pop()); }
    else if (this.stage === 'river') { this.showdown(); return; }
    this.currentBet = 0; this.minRaise = BIG_BLIND;
    this.streetRaises = 0;    // 新一条街，战争计数清零
    this.players.forEach(p => { p.bet = 0; p.lastAction = ''; });
    this.setTurn(this.nextActive(this.dealerIdx));
    this.needToAct = this.players.filter(p => !p.folded && !p.allIn).map(p => p.id);
    this.log('—— ' + this.stage + ' —— 公共牌：' + this.board.map(P.cardStr).join(' '));
  }

  // 牌局结束时公开原始牌序（玩家可自行 SHA256 验证与开局承诺一致）
  revealFairDeck() {
    if (this.originalDeck) {
      this.log('🔓 牌序公开: ' + this.originalDeck.join(' '));
      this.log('（验证方法：对 "牌序|' + this.code + '" 计算 SHA256，应等于 ' + this.fairHash.slice(0, 12) + '…）');
    }
  }

  // 记录本手结果到历史（含公平验证材料，玩家随时可在“战绩”里查证）
  // opened=true（摊牌/跑马）才记录手牌和原始牌序；未开牌的局不泄露手牌与牌序
  recordHand(results, opened) {
    var entry = {
      t: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      board: this.board.slice(),
      boards: this.boards.length ? this.boards.map(b => b.slice()) : null,
      winners: results.map(r => ({ name: r.name, amount: r.amount, handName: r.handName })),
      // 手牌按人展示：摊牌者 / AI（自动展示）；其余不公开（玩家主动亮牌后会补登，见 showCardsFor）
      hands: this.players.map(p => {
        var reveal = p.isBot || (opened && !p.folded);
        return reveal
          ? { name: p.name, hand: (p.hand || []).slice(), handName: p.handName, folded: p.folded }
          : { name: p.name, folded: p.folded };
      }),
      opened: !!opened,
      fairHash: this.fairHash,
      fairDeck: (opened && this.originalDeck) ? this.originalDeck.slice() : null
    };
    this.handHistory.push(entry);
    if (this.handHistory.length > 20) this.handHistory.shift();
    // 全量落盘（含未公开手牌，仅供复盘分析，不影响战绩面板的展示规则）
    try {
      var day = new Date().toISOString().slice(0, 10);
      if (!process.env.POKER_OFFLINE) fs.appendFileSync(path.join(HANDS_LOG_DIR, 'hands-' + day + '.jsonl'), JSON.stringify(entry) + '\n');
    } catch (e) {}
    // 摊牌学习（职业 AI）：最后加注者亮出高牌 = 抓到诈唬；亮出三条以上 = 实牌
    if (opened && this.lastRaiserId) {
      // 只给实际摊牌的河牌下注打标签，未亮牌及未完成的听牌不作推断。
      for (const m of this.line || []) {
        if (m.street !== 5 || m.kind !== 'raise') continue;
        const who = this.players.find(q => q.id === m.id && !q.folded);
        if (!who) continue;
        const score = P.evaluate(who.hand.concat(this.board));
        const board = P.evaluate(this.board);
        if (P.compareScore(score,board) === 0 || score[0] === 0) m.shown = 'weak';
        else if (score[0] > board[0]) m.shown = 'made';
      }
      var lr = this.players.find(p => p.id === this.lastRaiserId);
      if (lr && !lr.folded && lr.hand && lr.hand.length === 2 && this.board.length >= 3) {
        var cat = P.evaluate(lr.hand.concat(this.board))[0];
        var stl = this.stats[lr.id] = this.stats[lr.id] || { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, facedFold: 0, facedCont: 0, bluffCaught: 0, valueShown: 0, cbetFaced: 0, cbetFold: 0 };
        if (cat === 0) stl.bluffCaught = (stl.bluffCaught || 0) + 1;
        else if (cat >= 3) stl.valueShown = (stl.valueShown || 0) + 1;
      }
    }
  }

  // 牌局结束时公开原始牌序（玩家可自行 SHA256 验证与开局承诺一致）
  revealFairDeck() {
    if (this.originalDeck) {
      this.log('🔓 牌序公开: ' + this.originalDeck.join(' '));
      this.log('（验证方法：对 "牌序|' + this.code + '" 计算 SHA256，应等于 ' + this.fairHash.slice(0, 12) + '…）');
    }
  }

  awardUncontested(winner) {
    var results = [{ name: winner.name, amount: this.pot, handName: '对手全部弃牌' }];
    winner.chips += this.pot;
    this.lastWinners = results;
    this.log(winner.name + ' 赢得底池 ' + this.pot + '（对手全部弃牌）');
    this.pot = 0;
    this.stage = 'lobby';
    this.setTurn(-1);
    this.recordHand(results, false);
  }

  // 结算一副牌面（边池分层 × 跑多次分份）
  settleBoard(board, times, boardIdx, results, label) {
    var remain = this.players.filter(p => !p.folded);
    var levels = this.players.map(p => p.totalBet).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
    var prevLevel = 0;
    levels.forEach(level => {
      var pot = this.players.reduce((s, q) => s + Math.max(0, Math.min(q.totalBet, level) - prevLevel), 0);
      var eligible = remain.filter(q => q.totalBet >= level);
      prevLevel = level;
      if (!eligible.length || pot <= 0) return;
      var share = Math.floor(pot / times);          // 每块牌面应分多少
      var remainder = pot - share * times;          // 整除余数（只在第一块牌面发一次）
      var hands = eligible.map(q => q.hand.concat(board));
      var winIdx = P.winners(hands);
      var per = Math.floor(share / winIdx.length);
      var boardLeftover = share - per * winIdx.length; // 本块牌面分不完的零头
      winIdx.forEach((wi, k) => {
        var q = eligible[wi];
        var gain = per + (k === 0 ? boardLeftover : 0) + (boardIdx === 0 && k === 0 ? remainder : 0);
        q.chips += gain;
        q.handName = P.categoryName(P.evaluate(hands[wi]));
        var existing = results.find(r => r.name === q.name);
        if (existing) existing.amount += gain;
        else results.push({ name: q.name, amount: gain, handName: q.handName, board: label });
      });
    });
  }

  // 退还未被跟注的超额注（比如其他人全下 200，有人加了 500，多出 300 退回）
  returnUncalled() {
    var bets = this.players.map(p => p.totalBet).sort((a, b) => b - a);
    if (bets.length >= 2 && bets[0] > bets[1]) {
      var excess = bets[0] - bets[1];
      var p = this.players.find(q => q.totalBet === bets[0]);
      p.chips += excess;
      p.totalBet -= excess;
      this.pot -= excess;
      if (excess > 0) this.log('退还未被跟注的超额注 ' + excess + ' 给 ' + p.name);
    }
  }

  showdown() {
    this.returnUncalled();
    this.stage = 'showdown';
    var results = [];
    this.settleBoard(this.board, 1, 0, results, '');
    this.pot = 0;
    this.lastWinners = results;
    this.recordHand(results, true);
    results.forEach(r => this.log(r.name + ' 以【' + r.handName + '】赢得 ' + r.amount));
    this.log('—— 本手结束 ——');
    this.setTurn(-1);
    // 停留在摊牌阶段：亮出手牌，直到房主开下一手
  }

  // 跑马投票
  voteRunIt(playerId, times) {
    if (!this.runItPending) return { err: '当前没有跑马' };
    var p = this.players.find(q => q.id === playerId);
    if (!p || p.folded) return { err: '你已弃牌' };
    this.runItVotes[playerId] = times;
    this.log(p.name + ' 选择跑 ' + times + ' 次');
    var involved = this.players.filter(q => !q.folded);
    var allVoted = involved.every(q => this.runItVotes[q.id] || !q.connected);
    if (allVoted) {
      var allTwo = involved.every(q => this.runItVotes[q.id] === 2);
      this.resolveRunIt(allTwo ? 2 : 1);
    }
    return { ok: true };
  }

  resolveRunIt(times) {
    this.runItPending = false;
    this.log(times === 2 ? '—— 跑两次！——' : '—— 跑一次 ——');
    var boards = [];
    for (var b = 0; b < times; b++) {
      var board = this.board.slice();
      while (board.length < 5) board.push(this.deck.pop());
      boards.push(board);
    }
    this.boards = boards;
    var prefixLen = this.board.length; // 先记下当前已翻牌数（下一行 board 被换成完整牌面）
    this.board = boards[0];
    // 逐张翻牌：每 1.4 秒翻一张
    this.stage = 'running';
    this.setTurn(-1);
    this.revealIdx = prefixLen;
    var self = this;
    this.log('—— 翻牌中…… ——');
    this.revealTimer = setInterval(function () {
      self.revealIdx++;
      if (self.revealIdx >= 5) {
        clearInterval(self.revealTimer);
        self.finishRunIt(times, boards);
      }
      self.broadcast();
    }, 1400);
    self.broadcast();
  }

  finishRunIt(times, boards) {
    this.returnUncalled();
    var results = [];
    boards.forEach((board, i) => {
      this.settleBoard(board, times, i, results, times > 1 ? '牌面' + (i + 1) : '');
      this.log('牌面' + (i + 1) + '：' + board.map(P.cardStr).join(' '));
    });
    this.pot = 0;
    this.stage = 'showdown';
    this.lastWinners = results;
    this.recordHand(results, true);
    results.forEach(r => this.log(r.name + ' 以【' + r.handName + '】赢得 ' + r.amount + (r.board ? '（' + r.board + '）' : '')));
    this.log('—— 本手结束 ——');
    this.setTurn(-1);
  }

  // 亮牌：牌局结束后，未亮牌者可选择亮出部分手牌
  showCardsFor(playerId, cardIdxs) {
    if (this.stage !== 'lobby' && this.stage !== 'showdown') return { err: '牌局进行中不能亮牌' };
    var p = this.players.find(q => q.id === playerId);
    if (!p || !p.hand || !p.hand.length) return { err: '没有手牌' };
    cardIdxs.forEach(i => { if (i === 0 || i === 1) p.showCards[i] = true; });
    this.log(p.name + ' 亮出了手牌');
    // 同步到战绩：主动亮牌后，战绩里也可看到亮出的牌
    var entry = this.handHistory[this.handHistory.length - 1];
    if (entry) {
      var hp = entry.hands.find(h => h.name === p.name);
      if (hp && !hp.hand) hp.hand = ['??', '??'];
      if (hp) cardIdxs.forEach(i => { if (i === 0 || i === 1) hp.hand[i] = p.hand[i]; });
    }
    return { ok: true };
  }
}

// ==================== 服务 ====================
const rooms = new Map();
function genCode() {
  var c;
  do { c = String(1000 + Math.floor(Math.random() * 9000)); } while (rooms.has(c));
  return c;
}

const server = http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = path.join(__dirname, 'public', p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

// 心跳保活：每 25 秒 ping 一次，防止穿透隧道/代理掐断空闲连接
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (e) {} return; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  });
}, 25000).unref();

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let room = null, playerId = null;
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    try {
      if (msg.type === 'create') {
        const code = genCode();
        room = new Room(code); rooms.set(code, room);
        const r = room.addPlayer(ws, msg.name);
        if (r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        playerId = r.player.id;
        r.player.conn = ws;
        ws.send(JSON.stringify({ type: 'joined', code, playerId }));
        room.broadcast();
      } else if (msg.type === 'join') {
        room = rooms.get(msg.code);
        if (!room) { ws.send(JSON.stringify({ type: 'error', msg: '房间不存在' })); return; }
        const r = room.addPlayer(ws, msg.name, null, msg.takeover === true);
        if (r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        playerId = r.player.id;
        r.player.conn = ws;
        ws.send(JSON.stringify({ type: 'joined', code: room.code, playerId }));
        room.broadcast();
      } else if (!room) {
        return;
      } else if (msg.type === 'start') {
        if (room.hostId && room.hostId !== playerId) { ws.send(JSON.stringify({ type: 'error', msg: '只有房主能开局' })); return; }
        const r = room.startHand();
        if (r && r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        room.broadcast();
      } else if (msg.type === 'action') {
        const r = room.action(playerId, msg.action, msg.amount);
        if (r && r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        room.broadcast();
      } else if (msg.type === 'chat') {
        const p = room.players.find(q => q.id === playerId);
        room.log((p ? p.name : '?') + '：' + String(msg.text).slice(0, 200));
        room.broadcast();
      } else if (msg.type === 'leave') {
        const p = room.players.find(q => q.id === playerId);
        if (p) {
          room.removePlayer(p, '离开了房间');
          room.broadcast();
          if (!room.players.length) rooms.delete(room.code);
        }
        room = null; playerId = null;
        ws.send(JSON.stringify({ type: 'left' }));
      } else if (msg.type === 'addbot') {
        // 房主添加 AI 机器人（人机训练/补位）
        if (room.hostId !== playerId) { ws.send(JSON.stringify({ type: 'error', msg: '只有房主能添加 AI' })); return; }
        if (room.stage !== 'lobby' && room.stage !== 'showdown') { ws.send(JSON.stringify({ type: 'error', msg: '牌局进行中不能加 AI，等这手打完' })); return; }
        const rb = room.addBot(['pro','semi','master','elite'].includes(msg.level) ? msg.level : 'easy');
        if (rb && rb.err) { ws.send(JSON.stringify({ type: 'error', msg: rb.err })); return; }
        room.broadcast();
      } else if (msg.type === 'kick') {
        // 房主踢人
        if (room.hostId !== playerId) { ws.send(JSON.stringify({ type: 'error', msg: '只有房主能踢人' })); return; }
        const target = room.players.find(q => q.id === msg.playerId);
        if (!target) return;
        if (target.id === playerId) { ws.send(JSON.stringify({ type: 'error', msg: '不能踢自己' })); return; }
        room.removePlayer(target, '被房主请出房间');
        if (target.conn) { try { target.conn.send(JSON.stringify({ type: 'left', reason: '你被房主请出了房间' })); } catch (e) {} }
        room.broadcast();
        if (!room.players.length) rooms.delete(room.code);
      } else if (msg.type === 'timebank') {
        const r = room.useTimeBank(playerId);
        if (r && r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        room.broadcast();
      } else if (msg.type === 'runit') {
        const r = room.voteRunIt(playerId, msg.times === 2 ? 2 : 1);
        if (r && r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        room.broadcast();
      } else if (msg.type === 'history') {
        ws.send(JSON.stringify({ type: 'history', hands: room.handHistory }));
      } else if (msg.type === 'show') {
        const r = room.showCardsFor(playerId, Array.isArray(msg.cards) ? msg.cards : [0]);
        if (r && r.err) { ws.send(JSON.stringify({ type: 'error', msg: r.err })); return; }
        room.broadcast();
      } else if (msg.type === 'rebuy' || msg.type === 'borrow') {
        // 未发牌时（大厅/摊牌结算）可向系统借入筹码
        const p = room.players.find(q => q.id === playerId);
        if (p && (room.stage === 'lobby' || room.stage === 'showdown')) {
          p.chips += START_CHIPS;
          p.buyIn += START_CHIPS;
          p.borrowed += START_CHIPS;
          room.log(p.name + ' 向系统借入筹码 ' + START_CHIPS + '（共借 ' + p.borrowed + '）');
          room.broadcast();
        }
      }
    } catch (e) {
      ws.send(JSON.stringify({ type: 'error', msg: '服务器错误: ' + e.message }));
    }
  });
  ws.on('close', () => {
    if (room && playerId) {
      const p = room.players.find(q => q.id === playerId);
      if (p && p.conn === ws) { // 只处理当前连接的断开；座位被接管后旧连接的断开忽略
        p.connected = false;
        room.log(p.name + ' 掉线（留座，轮到 TA 将自动过牌/弃牌，可随时回来）');
        room.ensureHost();  // 房主掉线则移交
        room.broadcast();
      }
    }
  });
});

if (require.main === module || !process.env.POKER_OFFLINE) server.listen(PORT, process.env.POKER_HOST || '0.0.0.0', () => {
  console.log('======================================');
  console.log('  德州扑克 已启动');
  console.log('  本机: http://localhost:' + PORT);
  console.log('  公网穿透: cloudflared tunnel --url http://localhost:' + PORT);
  console.log('  把生成的 https://xxx.trycloudflare.com 发给朋友即可');
  console.log('======================================');
});

module.exports = { Room, rooms, server };

