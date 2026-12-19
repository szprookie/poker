process.env.POKER_OFFLINE='1';
const {Room}=require('../server');
const Bot=require('../bot');
const {profile,texture}=require('../strategy');
const {encode}=require('../ai-score');
const assert=require('node:assert/strict');
const room=new Room('TEST');
room.setTurn=function(i){this.currentTurn=i;};
room.scheduleBotVotes=()=>{};
const hero=room.addBot('elite').player;
const other=room.addBot('master').player;
room.startHand();
function act(kind,n) {
  const p=room.players[room.currentTurn];
  assert(!room.action(p.id,kind,n)?.err);
}
act('raise',40);
act('raise',120);
act('raise',400);
act('allin');
act('allin');
assert.equal(room.stats[hero.id].vpip,1);
assert.equal(room.stats[hero.id].pfr,1);
assert.equal(room.stats[other.id].pfr,1);
assert.equal(room.line.at(-1).kind,'call');
assert.equal(room.lastRaiserId,other.id);
assert(room.runItPending);
const aggressive={recent:Array(30).fill({kind:'raise',street:5,jam:true,re:true,faced:true})};
assert(profile(aggressive,5,1).pressure>.6);
assert(profile({recent:[aggressive.recent[0]]},5,1).pressure<.5);
assert(texture(encode('As'),encode('Qh'),['Ks','8s','3d','6s'].map(encode)).blocker);
assert(texture(encode('5s'),encode('6h'),['7s','8h','2d'].map(encode)).draw);

// 禁止读取对手底牌、牌堆或未公开记录。
room.board=['Ks','8s','3d','6s','2h'];
room.line=[];room.minRaise=10;room.currentBet=0;room.pot=120;room.streetRaises=0;
room.needToAct=[hero.id];room.stage='river';
hero.hand=['As','Qs'];
for (const p of room.players) Object.assign(p,{chips:900,bet:0,allIn:false});
for (const [o,key] of [[other,'hand'],[room,'deck'],[room,'originalDeck'],[room,'handHistory']]) {
  Object.defineProperty(o,key,{get(){throw Error('private '+key);}});
}
for(const level of ['master','elite']) {
  hero.botLevel=level;
  const sizes=new Set();
  for(let i=0;i<60;i++) {
    const d=Bot.decide(room,hero);
    assert.equal(d.act,'raise');
    sizes.add(d.amount);
  }
  assert(sizes.size>=2);
  other.allIn=true;other.bet=900;other.chips=0;room.currentBet=900;room.pot=1020;
  assert.equal(Bot.decide(room,hero).act,'call');
  other.allIn=false;other.bet=0;other.chips=900;room.currentBet=0;room.pot=120;
}
console.log('AI stats, range inputs, sizing, nut defense and hidden cards passed');

