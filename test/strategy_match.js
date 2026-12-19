// node test/strategy_match.js 500 elite master [baseline模块路径]
// 每手重置为100BB，轮换庄位，统计沿用，跳过动画和落盘。
process.env.POKER_OFFLINE='1';
const {Room}=require('../server');
const Bot=require('../bot');
const assert=require('node:assert/strict');
const [count='500',first='elite',second='master',path]=process.argv.slice(2);
const legacy=path && require(require('path').resolve(path));
const room=new Room('TEST');
room.setTurn=function(i){ this.currentTurn=i; };
room.scheduleBotVotes=()=>{};
room.log=()=>{};
for(const level of [first,second]) room.addBot(['master','elite','semi','easy','pro'].includes(level)?level:'master');
if(process.env.STYLE && first==='elite') {
  const players=[];
  do {
    const persona=Bot.elitePersona(players);
    room.players[0].persona=persona;
    players.push({persona});
  } while(players.length<6 && room.players[0].persona.alias!==process.env.STYLE);
}
if (legacy) legacy.setIters(60,60,60);
Bot.setIters(80,80,120);
let profit=0, decisions=0, longest=0;
for (let h=0;h<Number(count);h++) {
  room.players.forEach(p=>p.chips=1000);
  assert(!room.startHand()?.err);
  let guard=0;
  while(!['lobby','showdown'].includes(room.stage)) {
    assert(++guard<100);
    if(room.runItPending) {
      const board=room.board.slice();
      while(board.length<5) board.push(room.deck.pop());
      room.board=board;
      room.finishRunIt(1,[board]);
      break;
    }
    const p=room.players[room.currentTurn];
    const start=performance.now();
    let action;
    if(p===room.players[1] && second==='shove') action={act:'allin'};
    else if(p===room.players[1] && second==='station') action={act:p.bet<room.currentBet?'call':'check'};
    else if(p===room.players[1] && second==='reraise') action=room.streetRaises<3 && room.currentBet+room.minRaise<p.chips+p.bet ?
      {act:'raise',amount:room.currentBet+room.minRaise} : {act:p.bet<room.currentBet?'call':'check'};
    else action=(p===room.players[1] && legacy ? legacy : Bot).decide(room,p);
    longest=Math.max(longest,performance.now()-start);
    decisions++;
    if(action.act==='raise') assert(Number.isInteger(action.amount) && action.amount>=room.currentBet+room.minRaise && action.amount<=p.bet+p.chips);
    assert(!room.action(p.id,action.act,action.amount)?.err);
  }
  assert.equal(room.players[0].chips+room.players[1].chips,2000);
  profit+=room.players[0].chips-1000;
}
console.log(room.players[0].persona?.alias || first,first,legacy?'legacy':second,count,'hands',decisions,'actions',profit/10,'BB', 'max ms',Math.round(longest));

