// 对手建模透视：跑 N 手后打印半职业 AI “眼中”的每个对手统计数据
const { Room } = require('../server');
const Bot = require('../bot');
const sleep = ms => new Promise(r => setTimeout(r, ms));

Bot.setIters(80, 150);
const HANDS = parseInt(process.argv[2] || '150', 10);

(async () => {
  const room = new Room('PEEK');
  room.botThinkMs = 2; room.botJitterMs = 3; room.botVoteMs = 2;
  room.addBot('semi');
  room.addBot('pro'); room.addBot('pro'); room.addBot('pro');
  room.addBot('easy'); room.addBot('easy');

  for (let h = 1; h <= HANDS; h++) {
    room.startHand();
    let guard = 0;
    while (guard++ < 10000) {
      await sleep(10);
      if (room.stage === 'lobby' || room.stage === 'showdown') break;
    }
    if (guard >= 10000) { console.error('第' + h + '手卡死'); break; }
  }

  console.log('\n======== ' + HANDS + ' 手后：半职业 AI 看到的对手数据 ========');
  console.log('选手                实际性格          | VPIP   PFR    AF     面对下注弃牌率');
  room.players.forEach(p => {
    const st = room.stats[p.id] || { hands: 0, vpip: 0, pfr: 0, bets: 0, calls: 0, facedFold: 0, facedCont: 0 };
    const vpip = st.hands ? (st.vpip / st.hands * 100).toFixed(0) + '%' : '-';
    const pfr = st.hands ? (st.pfr / st.hands * 100).toFixed(0) + '%' : '-';
    const af = st.calls ? (st.bets / st.calls).toFixed(2) : (st.bets ? '∞' : '0');
    const fb = (st.facedFold + st.facedCont) >= 3 ? (st.facedFold / (st.facedFold + st.facedCont) * 100).toFixed(0) + '%' : '-';
    const persona = p.botLevel === 'semi' ? '本人'
      : p.botLevel === 'easy' ? '入门(有牌才打)'
      : p.persona.tag + ' 松' + p.persona.looseness.toFixed(2) + ' 诈' + p.persona.bluff.toFixed(2);
    console.log(
      (p.name + ' '.repeat(20)).slice(0, 20) +
      (persona + ' '.repeat(18)).slice(0, 18) + '| ' +
      (vpip + ' '.repeat(7)).slice(0, 7) +
      (pfr + ' '.repeat(7)).slice(0, 7) +
      (af + ' '.repeat(7)).slice(0, 7) + fb
    );
  });

  // 半职业视角：当前牌桌定性
  const semi = room.players.find(p => p.botLevel === 'semi');
  console.log('\n半职业对牌桌的定性（tableProfile）：' + Bot.tableProfile(room, semi));
  console.log('（neutral=混合桌无法整体定性，只能靠“最近加注者”单点读人）');
  process.exit(0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
