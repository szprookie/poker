// AI 内战模拟：1 半职业 + 3 业余 + 2 入门，全机器人对打，看盈利榜
const { Room } = require('../server');
const Bot = require('../bot');
const sleep = ms => new Promise(r => setTimeout(r, ms));

Bot.setIters(80, 150); // 模拟提速（决策质量略降，趋势不变）

const HANDS = parseInt(process.argv[2] || '200', 10);

(async () => {
  const room = new Room('SIMU');
  room.botThinkMs = 2; room.botJitterMs = 3; room.botVoteMs = 2;

  // 阵容可通过第二个参数定制，如： node sim_match.js 400 master,semi,pro,pro,easy,easy
  const lineup = (process.argv[3] || 'semi,pro,pro,pro,easy,easy').split(',');
  lineup.forEach(l => room.addBot(l.trim()));

  console.log('========== 参赛选手 ==========');
  room.players.forEach(p => {
    const ps = p.persona;
    console.log(
      (p.botLevel === 'elite' ? '【大师】' : p.botLevel === 'master' ? '【职业】' : p.botLevel === 'semi' ? '【半职业】' : p.botLevel === 'pro' ? '【业余】' : '【入门】') +
      p.name +
      (ps ? '  松紧' + ps.looseness.toFixed(2) + ' 侵略' + ps.aggression.toFixed(2) + ' 诈唬' + ps.bluff.toFixed(2) : '')
    );
  });
  console.log('==============================\n打 ' + HANDS + ' 手牌…\n');

  let done = 0;
  for (let h = 1; h <= HANDS; h++) {
    const r = room.startHand();
    if (r && r.err) { console.error('开局失败:', r.err); break; }
    let guard = 0;
    while (guard++ < 10000) {
      await sleep(10);
      if (room.stage === 'lobby' || room.stage === 'showdown') break;
    }
    if (guard >= 10000) { console.error('第' + h + '手卡死！'); break; }
    done++;
    // 筹码守恒检查
    const sumChips = room.players.reduce((s, p) => s + p.chips, 0);
    const sumBuyIn = room.players.reduce((s, p) => s + p.buyIn, 0);
    if (sumChips !== sumBuyIn) {
      console.error('第' + h + '手筹码不守恒！', sumChips, sumBuyIn);
      console.error('--- 最近日志 ---');
      room.logs.slice(-40).forEach(l => console.error('  ' + l));
      console.error('--- 玩家状态 ---');
      room.players.forEach(p => console.error('  ' + p.name + ' chips=' + p.chips + ' buyIn=' + p.buyIn + ' totalBet=' + p.totalBet));
      const last = room.handHistory[room.handHistory.length - 1];
      if (last) console.error('--- 最后一手结算 ---', JSON.stringify(last.winners));
      break;
    }
    if (h % 50 === 0) console.log('  …已打 ' + h + ' 手');
  }

  // 盈利榜
  const board = room.players.map(p => ({
    name: p.name,
    level: { elite: '大师', master: '职业', semi: '半职业', pro: '业余', easy: '入门' }[p.botLevel] || p.botLevel,
    profit: p.chips - p.buyIn,
    rebuys: Math.round((p.buyIn - 1000) / 1000)
  })).sort((a, b) => b.profit - a.profit);

  console.log('\n========== ' + done + ' 手后盈利榜 ==========');
  board.forEach((b, i) => {
    console.log(
      '#' + (i + 1) + '  ' + b.name +
      '（' + b.level + '）  ' +
      (b.profit >= 0 ? '+' : '') + b.profit +
      (b.rebuys > 0 ? '  [补码' + b.rebuys + '次]' : '')
    );
  });
  // 按难度汇总
  const byLevel = {};
  board.forEach(b => {
    byLevel[b.level] = byLevel[b.level] || { total: 0, n: 0 };
    byLevel[b.level].total += b.profit; byLevel[b.level].n++;
  });
  console.log('\n按难度平均盈利：');
  ['大师','职业', '半职业', '业余', '入门'].forEach(l => {
    if (byLevel[l]) console.log('  ' + l + '：' + (byLevel[l].total / byLevel[l].n >= 0 ? '+' : '') + Math.round(byLevel[l].total / byLevel[l].n));
  });
  process.exit(0);
})().catch(e => { console.error('ERROR:', e); process.exit(1); });
