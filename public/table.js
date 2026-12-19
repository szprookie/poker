// 从自己开始沿桌沿排座。多人桌为中央的公共牌保留完整一行。
const layouts = [
  [], [], [[50,13]], [[20,22],[80,22]],
  [[12,50],[50,13],[88,50]],
  [[12,59],[30,13],[70,13],[88,59]],
  [[12,66],[12,33],[50,13],[88,33],[88,66]],
  [[12,66],[12,34],[33,13],[67,13],[88,34],[88,66]],
  [[12,66],[12,36],[20,13],[50,13],[80,13],[88,36],[88,66]],
  [[20,87],[12,62],[12,36],[34,13],[66,13],[88,36],[88,62],[80,87]]
];

function stack(amount) {
  return '<span class="stack" aria-hidden="true">' +
    '<i></i>'.repeat(Math.min(5, Math.max(1, Math.ceil(Math.log10(amount + 1))))) + '</span>';
}

function center(el) {
  const r = el.getBoundingClientRect();
  return [r.left + r.width/2, r.top + r.height/2];
}

function fly(el, from, to, delay = 0) {
  if (!el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const [x,y] = center(el);
  const pose = ([a,b], angle) => ({
    transform: 'translate(' + (a-x) + 'px,' + (b-y) + 'px) rotate(' + angle + 'deg)'
  });
  return el.animate([pose(from,-18), pose(to,0)], {
    duration: 320, delay, easing:'cubic-bezier(.22,.7,.25,1)',fill:'backwards'
  });
}

function flyStack(from, to, delay) {
  const chip = document.createElement('div');
  chip.className = 'flying';
  chip.innerHTML = stack(100);
  document.body.append(chip);
  const animation = fly(chip,from,to,delay);
  if (animation) animation.onfinish = () => chip.remove();
  else chip.remove();
}

let previous;
function paintTable(players) {
  const ended = ['showdown','lobby'].includes(state.stage);
  const prev = previous && previous.code === state.code && previous.you === myId ? previous : null;
  const deal = prev && state.stage === 'preflop' && ['lobby','showdown'].includes(prev.stage);
  const payout = prev && !prev.lastWinners && state.lastWinners?.length;
  const pot = $('pot-center');
  const winners = state.lastWinners || [];
  const total = winners.reduce((sum,w) => sum + w.amount,0);
  pot.innerHTML = state.pot || total
    ? '<span class="pile">'+stack(30)+stack(state.pot || total)+stack(9)+'</span>' +
      (total ? '派彩' : '底池') + ' <b>' + (state.pot || total) + '</b>'
    : '小盲 5 &nbsp; / &nbsp; 大盲 10';
  const origin = center(pot);
  const table = $('table');
  table.className = players.length >= 7 ? 'compact' : '';
  $('seats').innerHTML = players.map((p,i) => {
    const [x,y] = i ? layouts[players.length][i-1] : [50,87];
    const me = p.id === myId;
    const active = !ended && !state.runItPending && state.players[state.currentTurn] === p;
    const won = winners.some(w => w.name === p.name);
    const dealer = state.players[state.dealer] === p;
    const kick = state.hostId === myId && !me;
    const cls = [me?'me':'',active?'active':'',won?'won':'',p.folded?'folded':''].join(' ');
    const action = !p.connected ? '离线' : p.handName || (p.folded?'弃牌':p.allIn?'全下':p.lastAction || '');
    const bet = !ended && p.bet && !p.folded && state.stage !== 'running' && !state.runItPending;
    return `<div class="seat ${cls}" style="--x:${x}%;top:${y}%">
      <div class="cards">${p.hand.map(c => cardHtml(c,!me)).join('')}</div>
      <div class="badge">
        ${dealer?'<b class="dealer">D</b>':''}
        <div class="avatar" style="background:${avatarColor(p.name)}">${esc(Array.from(p.name)[0] || '?')}</div>
        <div class="info">
          <div class="name">${p.id===state.hostId?'♛ ':''}${me?'你 · ':''}${esc(p.name)}</div>
          <div class="chips">${p.chips} <small class="${p.profit<0?'loss':''}">${p.profit>=0?'+':''}${p.profit}</small></div>
        </div>
        ${kick?'<button class="kick" aria-label="请离房间">×</button>':''}
      </div>
      <div class="bet">${bet ? stack(p.bet) : ''}${esc(bet ? (action.replace(/\s*\d+.*$/,'').replace('加注到','加注')+' '+p.bet) : action)}</div>
    </div>`;
  }).join('');
  document.querySelectorAll('.seat').forEach((el,i) => {
    const p = players[i];
    el.querySelector('.name').title = p.name + (p.isBot?' · AI':'');
    const kick = el.querySelector('.kick');
    if (kick) kick.onclick = () => kickPlayer(p.id);
    const old = prev?.players.find(q => q.id === p.id);
    const here = center(el.querySelector('.badge'));
    if (deal) el.querySelectorAll('.card').forEach((card,j) =>
      fly(card,origin,center(card),(j*players.length+i)*32));
    if (old && !deal && (old.bet || p.chips < old.chips) && (ended || prev.stage !== state.stage || state.runItPending && !prev.runItPending)
        && prev.stage !== 'running' && !prev.runItPending && !prev.lastWinners) flyStack(here,origin,0);
    if (payout && el.classList.contains('won')) flyStack(origin,here,360);
    const chip = el.querySelector('.stack');
    if (chip && p.bet > (old?.bet || 0)) fly(chip,here,center(chip));
  });

  const rows = state.boards?.length === 2 ? state.boards : [state.board];
  const board = $('board');
  board.className = rows.length === 2 ? 'double' : '';
  board.innerHTML = rows.map(row => '<div class="row">' +
    Array.from({length:5},(_,i) => row[i]?cardHtml(row[i]):'<div class="card slot"></div>').join('') +
    '</div>').join('');
  board.querySelectorAll('.row').forEach((row,j) => {
    const before = prev?.boards?.[j] || prev?.board || [];
    row.querySelectorAll('.card:not(.slot)').forEach((el,i) => {
      if (rows[j][i] !== before[i]) fly(el,origin,center(el),i*45);
    });
  });
  $('win-banner').textContent = winners.map(w => w.name+' · '+w.handName+' +'+w.amount).join('　/　');
  previous = state;
}

let sizing = null;
function preview(amount, typing = false) {
  if (!sizing) return;
  const {min,max,bet,opening} = sizing;
  const valid = Number.isInteger(amount) && amount >= min && amount <= max;
  if (!typing) $('raise-amount').value = amount;
  $('slider').value = amount;
  $('btn-raise').disabled = !valid;
  $('btn-raise').textContent = !valid ? '金额无效' : amount === max ? '全下至 '+max :
    (opening?'下注 ':'加注到 ')+amount;
  ctrlMsg(valid ? '轮到你 · 本次投入 '+(amount-bet)+' · 剩余 '+(max-amount) : '请输入整数 '+min+' – '+max);
}

function configureBetting(me,myTurn) {
  const player = state.players[state.currentTurn];
  const waiting = !myTurn && player && !state.runItPending && ['preflop','flop','turn','river'].includes(state.stage);
  $('controls').classList.toggle('waiting', !!waiting);
  $('watch').hidden = !waiting;
  if (waiting) $('watch').textContent = '当前注额 '+state.currentBet+'　·　我的下注 '+(me?.bet || 0)+'　·　剩余筹码 '+(me?.chips || 0);
  $('betting').hidden = !myTurn;
  if (!myTurn) {
    sizing = null;
    ctrlMsg(state.runItPending ? '全下 · 等待跑马投票' : state.stage==='running' ? '正在发公共牌' :
      player && !['lobby','showdown'].includes(state.stage) ? '等待 '+player.name+' 行动' :
      state.hostId !== myId ? '等待房主发牌' : state.players.length < 2 ? '邀请好友或添加 AI 开局' : '');
    return;
  }
  const call = Math.max(0,state.currentBet-me.bet);
  const max = me.chips+me.bet;
  const min = state.currentBet+state.minRaise;
  const key = [myId,state.stage,state.pot,me.bet,min,max].join('/');
  $('btn-call').hidden = !call;
  $('btn-check').hidden = !!call;
  $('btn-call').textContent = (call >= me.chips ? '全下跟注 ' : '跟注 ')+Math.min(call,me.chips);
  $('btn-allin').hidden = call >= me.chips;
  $('btn-allin').textContent = '全下 '+me.chips;
  $('btn-raise').hidden = $('presets').parentElement.hidden = max <= min;
  if (max <= min) {
    sizing = null;
    ctrlMsg(call >= me.chips ? '跟注将投入所有剩余筹码' : '轮到你 · 加注需全下');
    return;
  }
  if (sizing?.key === key) return;
  sizing = {min,max,bet:me.bet,key,opening:state.currentBet===0};
  for (const input of [$('slider'),$('raise-amount')]) {
    input.min = min;
    input.max = max;
    input.oninput = () => preview(input.valueAsNumber,input.id==='raise-amount');
  }
  for (const button of $('presets').children) {
    const target = state.currentBet + Math.round((state.pot+call)*Number(button.dataset.part));
    const amount = Math.max(min,Math.min(max,target));
    button.title = '到 '+amount;
    button.onclick = () => preview(amount);
  }
  preview(min);
}

function actRaise() {
  const amount = $('raise-amount').valueAsNumber;
  if (!sizing || !Number.isInteger(amount) || amount < sizing.min || amount > sizing.max) return;
  if (amount === sizing.max) return act('allin');
  ws.send(JSON.stringify({type:'action', action:'raise', amount}));
}
