const {score,encode,unit} = require('./ai-score');
const deck = require('./poker').makeDeck();
const clamp = (x,lo=0,hi=1) => Math.min(hi,Math.max(lo,x));
const chance = p => Math.random()<p;

// 名称、打法、入池倾向、攻击性、诈唬倾向、诱捕概率、对手模型权重
const styles = [
  ['鲨鱼','松凶',1.12,.86,.21,.10,.85], ['毒蛇','诱捕',.99,.63,.13,.39,.9],
  ['狐狸','读人',1,.72,.16,.18,1.25], ['冰山','紧凶',.91,.79,.08,.09,.8],
  ['小丑','激进',1.07,.94,.27,.06,.78], ['纳什','均衡',1,.71,.14,.15,.67]
];
function elitePersona(players) {
  const unused = styles.filter(([name]) => !players.some(p => p.persona?.alias===name));
  const pool = unused.length ? unused : styles;
  const [alias,style,looseness,aggression,bluff,trap,adapt] = pool[Math.floor(Math.random()*pool.length)];
  return {alias,tag:'大师·'+style,looseness,aggression,bluff,trap,adapt};
}

// 只使用公开行为。保留先验，近期样本更重，避免被一两手摊牌带偏。
function profile(st={}, street, adapt) {
  let total=0, raises=0, big=0, faced=0, folded=0, reraised=0, weak=0, shown=0;
  const history = st.recent || [];
  for (let i=history.length-1;i>=0;i--) {
    const m = history[i];
    const w = .974**(history.length-1-i) * (street===m.street ? 1 : street && m.street ? .55 : .15);
    total+=w;
    if (m.kind==='raise') raises+=w;
    if (m.size>=.95 || m.jam) big+=w;
    if (m.re) reraised+=w;
    if (m.faced) faced+=w;
    if (m.kind==='fold' && m.faced) folded+=w;
    if (m.shown) {
      shown+=w;
      if (m.shown==='weak') weak+=w;
    }
  }
  const pressure = (raises- .26*total)/(total+8) + (big-.09*total)/(total+6)
    + (reraised-.13*faced)/(faced+7) + (weak-.28*shown)/(shown+4);
  return {
    pressure:clamp(pressure*adapt,-.48,1),
    fold:clamp(.4+adapt*(folded-.4*faced)/(faced+6),.05,.92),
    pfr:((st.pfr||0)+2)/((st.hands||0)+12)
  };
}

function texture(a,b,board) {
  let mask=0;
  const counts=[0,0,0,0];
  for (const c of board) { counts[c>>4]++; mask |= 1<<(c&15); }
  const suited = Math.max(...counts);
  const blocker = [a,b].some(c => (c&15)===12 && counts[c>>4]>=3);
  const flushDraw = [a,b].some(c => counts[c>>4]+1+Number((a>>4)===(b>>4))===4);
  const ranks = mask | (1<<(a&15)) | (1<<(b&15));
  let outs=0, connected=false;
  for (let i=-1;i<=8;i++) {
    const run = i<0 ? 4111 : 31<<i;
    const miss = run & ~ranks;
    if (miss && !(miss & (miss-1)) && (mask&run)!==(ranks&run)) outs |= miss;
    let n=mask & run;
    if (n && (n &= n-1) && (n & (n-1))) connected=true;
  }
  return {blocker,wet:suited>=3 || connected,draw:board.length<5 && (flushDraw || !!(outs & (outs-1)))};
}

// 每个候选组合根据当时已翻开的公共牌打分，不允许使用后来发出的牌解释之前的行动。
function weight(hand,opp,board,tier,elite) {
  const t = tier(hand);
  const loose = opp.read.pressure;
  let w=1;
  if (opp.rangeTag==='raiser') {
    const width = 2.6+clamp(opp.read.pfr-.16,-.1,.5)*6;
    w = clamp(1-(t-width)*.28,.07,1);
  } else if (opp.rangeTag==='caller') w = t<=5 ? .94 : .48;
  const a=encode(hand[0]), b=encode(hand[1]);
  for (const m of opp.moves) {
    if (!m.street) {
      if (m.kind==='raise' && (m.re || m.jam || m.size>2)) {
        w *= t===1 ? 1 : t===2 ? .46 : t===3 ? .13 : .012;
      }
      continue;
    }
    const then = board.slice(0,m.street);
    const made = Math.floor(score(a,b,then)/unit);
    const draw = texture(a,b,then).draw;
    const top = Math.max(...then.map(c=>c&15));
    const pair = made===1 && Math.max(a&15,b&15)>=top &&
      ((a&15)===(b&15) || (a&15)===top || (b&15)===top);
    if (m.kind==='raise') {
      const polarized = m.re || m.size>=.9;
      w *= made>=2 ? 1 : pair ? (polarized ? .41:.82) : draw ? .53 :
        made ? (polarized ? .1:.38) : (polarized ? .055:.18);
    } else if (m.kind==='call') w *= made || draw ? .92 : .23;
    else if (m.kind==='check' && made>=2) w *= .68;
  }
  const confidence = clamp((elite ? .96 : .84) - loose*.68,.2,.99);
  return 1-confidence*(1-w);
}

function estimate(hero,board,opps,tier,iters,elite) {
  const cards=deck.filter(c=>!hero.includes(c) && !board.includes(c));
  const [a,b]=hero.map(encode), known=board.map(encode);
  const caches=opps.map(()=>new Map());
  let points=0;
  for(let i=0;i<iters;i++) {
    const pool=cards.slice(), hands=[];
    for(let j=0;j<opps.length;j++) {
      const opp=opps[j];
      let x,y;
      for(let tries=0;tries<24;tries++) {
        x=Math.floor(Math.random()*pool.length);
        y=Math.floor(Math.random()*(pool.length-1));
        if(y>=x) y++;
        const key=pool[x]+pool[y];
        let w=caches[j].get(key);
        if(w===undefined) {
          w=weight([pool[x],pool[y]],opp,known,tier,elite);
          caches[j].set(key,w);
        }
        if(chance(w)) break;
      }
      hands.push([encode(pool[x]),encode(pool[y])]);
      pool.splice(Math.max(x,y),1);
      pool.splice(Math.min(x,y),1);
    }
    const run=known.slice();
    while(run.length<5) run.push(encode(pool.splice(Math.floor(Math.random()*pool.length),1)[0]));
    const value=score(a,b,run);
    let share=1;
    for (const [x,y] of hands) {
      const other=score(x,y,run);
      if(other>value) {share=0; break;}
      if(other===value) share++;
    }
    if(share) points+=1/share;
  }
  return points/iters;
}

// 强牌和诈唬共用同一组尺度。底池按补齐跟注后的金额计算。
function fraction(wet,river,style,fold) {
  const r=Math.random();
  if (river && r < (style.alias==='小丑' ? .29 : .12)) return 1.26;
  if (r < (wet || fold<.28 ? .57 : .32)) return .82;
  return r<.77 ? .56 : .34;
}

function decide(room,bot,tools) {
  const elite=bot.botLevel==='elite';
  const ps=bot.persona;
  const adapt=elite ? (ps.adapt ?? 1) : .48;
  const board=room.board, street=board.length, line=room.line || [];
  const opps=room.players.filter(p=>!p.folded && p.id!==bot.id).map(p=>{
    const moves=line.filter(m=>m.id===p.id);
    return {id:p.id,rangeTag:p.rangeTag,allIn:p.allIn,chips:p.chips,bet:p.bet,
      read:profile(room.stats?.[p.id],street,adapt),
      moves:elite ? moves : moves.filter(m=>m.street===street)};
  });
  const villain=opps.find(p=>p.id===room.lastRaiserId) || opps[0];
  const pressure=villain?.read.pressure || 0;
  const bb=room.bb || 10;
  const call=Math.min(bot.chips,Math.max(0,room.currentBet-bot.bet));
  const left=bot.chips-call;
  const effective=Math.min(left,Math.max(0,...opps.filter(p=>!p.allIn).map(p=>p.chips+p.bet-room.currentBet)));
  const canRaise=effective>0;
  const pot=room.pot+call;
  // 短码跟注时不能把拿不到的边池算成奖励。
  const excess=left===0 && Number.isFinite(bot.totalBet) ?
    room.players.reduce((sum,p)=>sum+Math.max(0,p.totalBet-bot.totalBet-call),0) : 0;
  const odds=call/Math.max(1,pot-excess);
  const war=(room.streetRaises||0)>=2;
  const pass={act:call?'fold':'check'}, match={act:call?'call':'check'};
  const raise=amount=>canRaise ? tools.mkRaise(room,bot,amount) : match;
  const tier=tools.preflopTier(bot.hand);
  const equity=()=>estimate(bot.hand,board,opps,tools.preflopTier,tools.iters,elite);
  if (!street) {
    const stack=(bot.chips+bot.bet)/bb;
    if (stack<=13 && room.currentBet<=bb) {
      if (!call && tier>2) return match;
      const behind=Math.max(1,room.needToAct?.length-1);
      return stack<=tools.scValue(bot.hand)/behind && canRaise ? {act:'allin'} : pass;
    }
    const pos=tools.preflopPosition(room,bot);
    if(room.currentBet<=bb) {
      const limit=(pos==='early'?4:pos==='middle'?5:6) + Math.round((ps.looseness-1)*9)
        + Number(opps.length===1) - Number(room.preflopCalls>=2);
      if(tier>limit) {
        if (opps.length!==1 || !call || pressure>.2 || !chance(tier===7 ? .66 : .19)) return pass;
        return raise(2.25*bb);
      }
      if(!call && tier>3 && chance(.55)) return match;
      if(tier===1 && opps.length<=2 && chance((ps.trap||.12)*.45)) return match;
      return raise(bb*((chance(.5)?2.5:3)+(room.preflopCalls||0)));
    }
    const tight=tools.raiserIsTight(room), late=tools.raiserIsLate(room);
    if (stack<=15 && call>=bot.chips*.6 && tier<=2) return match;
    if(call>=bot.chips*.45 || call>=bb*16 || !canRaise) {
      if (bot.hand.every(c=>c[0]==='A')) return canRaise ? {act:'allin'} : match;
      if (tier>5 && odds>.35 && pressure<.35) return pass;
      const margin=pressure>.4 ? .012 : .055;
      return equity()>=odds+margin ? match : pass;
    }
    if (war && tier>2 && pressure<.15 && odds>.2) return pass;
    const blindDefense=opps.length===1 && pos==='blind' && !tight && !war && call<=bb*2;
    const limit=(tight?3:late?5:4)+Number(pressure>.24)-Number(war)+Number(blindDefense);
    if (blindDefense && tier===7 && odds<=.3 && chance(.53)) return match;
    if (tier<=2 && chance(ps.aggression) || tier===3 && late && !tight && !war && chance(.33))
      return raise(room.currentBet*(chance(.5)?2.6:3.2));
    if (tier<=Math.max(2,limit) || tier<=6 && odds<.19) return match;
    return pass;
  }

  const [a,b]=bot.hand.map(encode), known=board.map(encode);
  const {draw,wet,blocker}=texture(a,b,known);
  const category=Math.floor(score(a,b,known)/unit);
  const river=street===5;
  const top=Math.max(...known.map(c=>c&15));
  const topPair=category===1 && ((a&15)===top || (b&15)===top ||
    ((a&15)===(b&15) && (a&15)>top));
  const e=equity();
  const fold=opps.reduce((p,q)=>p*(q.allIn?0:q.read.fold),1);
  const size=fraction(wet,river,ps,fold);
  const bet=()=>raise(room.currentBet+Math.min(effective,pot*size));
  const headsUp=opps.length===1;
  const value=clamp(.59+.035*(opps.length-1)+(call ? .085:0)-.05*Number(fold<.28),.52,.83);
  if(call) {
    const risk=clamp(call/Math.max(1,room.pot),0,1);
    // 对连续反加保留强听牌和顶对，结合价格与对手频率防守。
    const penalty=(war ? .16:.035)+risk*.14 + (river ? .025:0) - pressure*.23;
    const cutoff=odds+clamp(penalty,0,.36) - (draw ? .045:0);
    if (e>.96 || (e>value && category>=2 && e>cutoff && chance(ps.aggression))) return bet();
    if (river && score(a,b,known)===8*unit+12) return match;
    if (war && !river && !topPair && category<2 && !draw && pressure<.15 && odds>.24) return pass;
    if (e>=cutoff || topPair && !river && headsUp && odds<=.34 && pressure>=0 && !wet) return match;
    if (elite && draw && !war && fold>.44 && effective>=pot*.55 && chance(ps.bluff)) return bet();
    return pass;
  }
  if(!canRaise) return match;
  const previousStreet=street===3 ? 0 : street-1;
  const continued=line.some(m=>m.id===bot.id && m.street===previousStreet && m.kind==='raise');
  const inPosition=room.needToAct.length===1;
  if(e>=value) {
    const trap=(ps.trap||.13)*(wet ? .4:1)*(pressure>.2?1.5:1);
    if(!inPosition && !river && headsUp && chance(trap)) return match;
    if(river && inPosition && e>.9) return bet();
    return chance(clamp(ps.aggression+.18+(e-value)*.5)) ? bet() : match;
  }
  if (!fold || effective<pot*.22 || opps.length>2) return match;
  // 无摊牌价值的牌优先选有阻断或有前街主动权的组合。
  const candidate=draw || (river ? blocker || continued && category===0 : e>.14 && (continued || inPosition || blocker));
  const leverage=fold-size/(1+size);
  const freq=ps.bluff*(draw?2:1)*(blocker?1.6:1)*(continued && elite?1.4:1)
    *clamp(1+leverage*4,.12,2.3)*(headsUp?1:.32);
  return candidate && chance(Math.min(.68,freq)) ? bet() : match;
}
module.exports={decide,elitePersona,profile,fraction,texture};
