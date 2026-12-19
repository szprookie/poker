// 客户端：WebSocket 连接 + 大厅 + 牌桌渲染
var ws = null, state = null, myId = null, roomCode = null, myName = null, manualLeave = false, reconnectTimer = null;
// 设备记忆（免输昵称 + 自动回座）
var savedName = localStorage.getItem('poker_name') || '';
var savedCode = localStorage.getItem('poker_code') || '';
var lastJoin = null; // 最近一次的 join 参数（用于同名挤号确认）

var SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
var RANK_CN = { T: '10', J: 'J', Q: 'Q', K: 'K', A: 'A' };
function cardText(c) { return (RANK_CN[c[0]] || c[0]) + SUIT[c[1]]; }
function isRed(c) { return c[1] === 'h' || c[1] === 'd'; }

function suitClass(c) { return c === '??' ? '' : 'suit-' + c[1]; }
function cardHtml(c, small) {
  if (c === '??') return '<div class="card back' + (small ? ' small' : '') + '">🂠</div>';
  return '<div class="card' + (small ? ' small' : '') + ' ' + suitClass(c) + '">' +
    '<span class="rank">' + (RANK_CN[c[0]] || c[0]) + '</span><span class="suit">' + SUIT[c[1]] + '</span></div>';
}

// ---- 声音提示（浏览器要求先有一次用户交互才允许发声） ----
var audioCtx = null;
document.addEventListener('click', function initAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) {}
}, { once: false });

function beep() {
  try {
    if (!audioCtx) return;
    var t = audioCtx.currentTime;
    [880, 1175].forEach(function (f, i) {
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.18, t + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.12 + 0.35);
      o.start(t + i * 0.12); o.stop(t + i * 0.12 + 0.4);
    });
  } catch (e) {}
}
var prevTurnId = null;

function $(id) { return document.getElementById(id); }
function lobbyMsg(m) { $('lobby-msg').textContent = m; }

function connect(cb) {
  var proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host);
  ws.onopen = cb;
  ws.onmessage = function (e) {
    var m = JSON.parse(e.data);
    if (m.type === 'joined') {
      myId = m.playerId; roomCode = m.code; manualLeave = false;
      localStorage.setItem('poker_name', myName);
      localStorage.setItem('poker_code', m.code);
      showTable();
    }
    else if (m.type === 'state') { state = m; renderTable(); }
    else if (m.type === 'history') { renderHistory(m.hands); }
    else if (m.type === 'left') {
      state = null; myId = null;
      manualLeave = true;  // 被踢/主动离开都不自动重连
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      $('table-screen').style.display = 'none';
      $('lobby').style.display = 'block';
      if (ws) { ws.close(); ws = null; }
    }
    else if (m.type === 'left') {
      state = null; myId = null;
      manualLeave = true;  // 被踢/主动离开都不自动重连
      localStorage.removeItem('poker_code');
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      $('table-screen').style.display = 'none';
      $('lobby').style.display = 'block';
      if (m.reason) { lobbyMsg(m.reason); }
      if (ws) { ws.close(); ws = null; }
    }
    else if (m.type === 'error') {
      if (m.msg === '房间不存在') { localStorage.removeItem('poker_code'); lobbyMsg(m.msg + '（已清除回座记录）'); }
      else if (m.msg.indexOf('已被占用') >= 0 && lastJoin) {
        // 同名在线：询问是否挤掉旧连接
        var j = lastJoin;
        if (confirm('昵称「' + j.name + '」仍在线（可能是你刚才掉线的旧连接）。\n要挤掉旧连接并坐回座位吗？')) {
          if (ws) { ws.close(); }
          connect(function () { ws.send(JSON.stringify({ type: 'join', code: j.code, name: j.name, takeover: true })); });
        } else {
          lobbyMsg('已取消。请换个昵称，或等旧连接超时后再进');
        }
      } else { lobbyMsg(m.msg); ctrlMsg(m.msg); }
    }
  };
  ws.onclose = function () {
    // 主动离开不重连
    if (manualLeave || !roomCode) { ctrlMsg('连接已断开'); return; }
    ctrlMsg('连接断开，自动重连中…');
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(autoReconnect, 2000);
  };
}

// 自动重连：用原来的昵称+房间码坐回原位
function autoReconnect() {
  lastJoin = { code: roomCode, name: myName };
  connect(function () {
    ws.send(JSON.stringify({ type: 'join', code: roomCode, name: myName }));
  });
}

function createRoom() {
  var name = $('name-input').value.trim() || '无名';
  myName = name;
  connect(function () { ws.send(JSON.stringify({ type: 'create', name: name })); });
}
function joinRoom() {
  var name = $('name-input').value.trim() || '无名';
  var code = $('code-input').value.trim();
  if (!/^\d{4}$/.test(code)) { lobbyMsg('房间码是4位数字'); return; }
  myName = name;
  lastJoin = { code: code, name: name };
  connect(function () { ws.send(JSON.stringify({ type: 'join', code: code, name: name })); });
}

function showTable() {
  $('lobby').style.display = 'none';
  $('table-screen').style.display = 'block';
  $('room-code').textContent = roomCode;
}

function ctrlMsg(m) { if ($('ctrl-msg')) $('ctrl-msg').textContent = m || ''; }

function avatarColor(name) {
  var h = 0;
  for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return 'hsl(' + h + ', 45%, 38%)';
}

function renderTable() {
  if (!state) return;
  $('stage-label').textContent = stageName(state.stage);
  paintTable(rotateToMe(state.players,myId));
  // 行动音效：谁的 lastAction 变了就放对应声音
  state.players.forEach(function (p) {
    var cur = p.lastAction || '';
    if (cur && cur !== prevActions[p.id]) {
      if (cur === '过牌') knock();
      else if (/跟注|加注|全下/.test(cur)) coins();
    }
    prevActions[p.id] = cur;
  });
  var turnP2 = state.players[state.currentTurn];
  var myTurnNow = !state.runItPending && turnP2 && turnP2.id === myId;
  var curTurnId = turnP2 ? turnP2.id : null;
  if (myTurnNow && prevTurnId !== myId) beep();
  prevTurnId = curTurnId;

  // 聊天记录（含系统日志）
  var cl = $('chat-log');
  cl.innerHTML = (state.logs || []).map(function (l) { return '<div class="sys">' + esc(l) + '</div>'; }).join('');
  cl.scrollTop = cl.scrollHeight;
  // 操作区
  renderControls();
}

function renderControls() {
  var me = state.players.find(p => p.id === myId);
  var myTurn = me && !state.runItPending && ['preflop','flop','turn','river'].includes(state.stage) && state.players[state.currentTurn] === me;
  configureBetting(me,myTurn);
  // 开局按钮：大厅或摊牌阶段且我是房主
  var isHost = state && state.hostId === myId;
  var inLobby = state && (state.stage === 'lobby' || state.stage === 'showdown');

  // 跑马投票：全下后由未弃牌者决定跑几次
  var runItShow = state && state.runItPending && me && !me.folded;
  $('btn-runit1').style.display = runItShow ? 'inline-block' : 'none';
  $('btn-runit2').style.display = runItShow ? 'inline-block' : 'none';
  // 亮牌按钮：牌局结束后，我没被摊牌亮出（弃牌/对手弃牌获胜）且手里有牌
  var showShow = inLobby && me && me.hand && me.hand.length === 2 && (me.folded || state.stage === 'lobby');
  $('btn-show1').style.display = showShow ? 'inline-block' : 'none';
  $('btn-show2').style.display = showShow ? 'inline-block' : 'none';
  $('btn-showall').style.display = showShow ? 'inline-block' : 'none';
  $('btn-start').style.display = (inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-addbot-easy').style.display = (inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-addbot-pro').style.display = (inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-addbot-semi').style.display = (inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-addbot-master').style.display = (inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-addbot-master').textContent = state.aiVersion === 2 ? '＋ 职业 AI 2.0' : '＋ 职业 AI';
  $('btn-addbot-elite').style.display = (state.aiVersion === 2 && inLobby && isHost) ? 'inline-block' : 'none';
  $('btn-borrow').style.display = inLobby ? 'inline-block' : 'none';
  // 倒计时 + 加时卡
  var tb = $('btn-timebank');
  if (tb) {
    var showTb = myTurn && me && (me.timeBank || 0) > 0;
    tb.style.display = showTb ? 'inline-block' : 'none';
    tb.textContent = '加时 ×' + (me ? me.timeBank : 0);
  }
  if (state && state.turnEndsIn) syncCountdown(state.turnEndsIn, !!myTurn);
  else syncCountdown(0, false);
}

function act(a) {
  ws.send(JSON.stringify({ type: 'action', action: a }));
}
function sendStart() { ws.send(JSON.stringify({ type: 'start' })); }

function leaveRoom() {
  manualLeave = true;
  localStorage.removeItem('poker_code'); // 主动离开不再自动回座
  if (ws) ws.send(JSON.stringify({ type: 'leave' }));
}

function borrow() {
  ws.send(JSON.stringify({ type: 'borrow' }));
}
function voteRunIt(t) {
  ws.send(JSON.stringify({ type: 'runit', times: t }));
}
function showCards(cards) {
  ws.send(JSON.stringify({ type: 'show', cards: cards }));
}
function useTimeBank() {
  ws.send(JSON.stringify({ type: 'timebank' }));
}

// ---- 行动倒计时 ----
var tickTimer = null, tickLeft = 0, tickIsMyTurn = false;
function syncCountdown(secs, isMyTurn) {
  tickLeft = secs; tickIsMyTurn = isMyTurn;
  if (!tickTimer) {
    tickTimer = setInterval(function () {
      if (tickLeft > 0) { tickLeft--; }
      updateCountdownLabel();
      if (tickIsMyTurn && tickLeft > 0 && tickLeft <= 5) tick();
    }, 1000);
  }
  updateCountdownLabel();
}
function updateCountdownLabel() {
  var el = $('turn-countdown');
  if (!el) return;
  el.textContent = tickLeft > 0 ? tickLeft + 's' : '';
  el.style.color = tickLeft <= 5 ? '#ff9c9c' : '#ebc989';
}
function tick() {
  try {
    if (!audioCtx) return;
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    o.frequency.value = 660; o.type = 'sine';
    g.gain.setValueAtTime(0.12, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.15);
    o.start(); o.stop(audioCtx.currentTime + 0.18);
  } catch (e) {}
}

// 敲桌面声（过牌）：噪声低频冲击，像手指敲桌沿
function knock() {
  try {
    if (!audioCtx) return;
    var t = audioCtx.currentTime;
    for (var i = 0; i < 2; i++) {
      var tt = t + i * 0.16;
      var buf = audioCtx.createBuffer(1, audioCtx.sampleRate * 0.08, audioCtx.sampleRate);
      var data = buf.getChannelData(0);
      for (var j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / data.length, 2.5);
      var src = audioCtx.createBufferSource();
      src.buffer = buf;
      var filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 400;
      var g = audioCtx.createGain();
      g.gain.value = 0.6;
      src.connect(filter); filter.connect(g); g.connect(audioCtx.destination);
      src.start(tt);
    }
  } catch (e) {}
}

// 硬币哗啦声（下注/跟注/全下）：金属高频散落
function coins() {
  try {
    if (!audioCtx) return;
    var t0 = audioCtx.currentTime;
    for (var i = 0; i < 8; i++) {
      var t = t0 + i * 0.05 + Math.random() * 0.03;
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.type = 'triangle';
      o.frequency.value = 2600 + Math.random() * 2000;
      g.gain.setValueAtTime(0.07, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      o.start(t); o.stop(t + 0.09);
    }
  } catch (e) {}
}
var prevActions = {};

function toggleHistory() {
  var p = $('history-panel');
  if (p.style.display === 'block') { p.style.display = 'none'; return; }
  p.style.display = 'block';
  $('history-list').innerHTML = '<div style="color:#7a8a9d">加载中…</div>';
  ws.send(JSON.stringify({ type: 'history' }));
}

// 收到历史记录
function renderHistory(hands) {
  var el = $('history-list');
  if (!hands || !hands.length) { el.innerHTML = '<div style="color:#7a8a9d">还没有打完的牌局</div>'; return; }
  el.innerHTML = hands.slice().reverse().map(function (h, ri) {
    var idx = hands.length - 1 - ri;
    var winners = h.winners.map(function (w) { return esc(w.name) + ' ' + esc(w.handName) + ' +' + w.amount; }).join('；');
    var board = h.board.map(function (c) { return cardText(c); }).join(' ');
    var handsTxt = (h.hands || []).map(function (p) {
      if (!p.hand) return esc(p.name) + (p.folded ? '(弃)' : '') + ': 未开牌';
      return esc(p.name) + (p.folded ? '(弃)' : '') + ': ' + p.hand.map(function (c) { return c === '??' ? '🂠' : cardText(c); }).join(' ') + (p.handName ? ' ' + p.handName : '');
    }).join('；');
    var verifyHtml = h.fairDeck
      ? '<div class="verify" onclick="document.getElementById(\'deck-' + idx + '\').style.display=document.getElementById(\'deck-' + idx + '\').style.display===\'block\'?\'none\':\'block\'">🔒 公平承诺 ' + (h.fairHash || '').slice(0, 12) + '…（点击查看牌序验证）</div>' +
        '<div class="deck" id="deck-' + idx + '">🔓 牌序：' + h.fairDeck.map(cardText).join(' ') + '</div>'
      : '<div style="color:#5a6a7d">🔒 未摊牌，手牌与牌序不公开（公平承诺 ' + (h.fairHash || '').slice(0, 12) + '…）</div>';
    return '<div class="hist-entry"><div class="t">' + h.t + '</div>' +
      '<div>公共牌：' + (board || '（未发出）') + '</div>' +
      '<div class="w">🏆 ' + winners + '</div>' +
      '<div style="color:#8a9a8d">' + handsTxt + '</div>' +
      verifyHtml +
      '</div>';
  }).join('');
}

function addBot(level) {
  ws.send(JSON.stringify({ type: 'addbot', level: level }));
}

function kickPlayer(pid) {
  if (!confirm('确定把 TA 请出房间吗？')) return;
  ws.send(JSON.stringify({ type: 'kick', playerId: pid }));
}

function sendChat() {
  var v = $('chat-input').value.trim();
  if (!v) return;
  $('chat-input').value = '';
  ws.send(JSON.stringify({ type: 'chat', text: v }));
}
$('chat-input') && $('chat-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') sendChat(); });

function stageName(s) {
  return { lobby: '大厅', preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌', running: '跑马翻牌中…' }[s] || s;
}
function esc(s) { return String(s).replace(/</g, '&lt;'); }
function rotateToMe(players, meId) {
  var i = players.findIndex(function (p) { return p.id === meId; });
  if (i < 0) return players;
  return players.slice(i).concat(players.slice(0, i));
}

// 设备记忆初始化：预填昵称/房间码；有回座记录则自动回座
(function init() {
  if (savedName) $('name-input').value = savedName;
  if (savedCode) $('code-input').value = savedCode;
  if (savedName && savedCode) {
    myName = savedName;
    lastJoin = { code: savedCode, name: savedName };
    lobbyMsg('正在自动回座…');
    connect(function () {
      ws.send(JSON.stringify({ type: 'join', code: savedCode, name: savedName }));
    });
  }
})();
