const P = require('../poker');
const {score,encode,unit} = require('../ai-score');
const assert = require('node:assert/strict');
for (let i=0;i<30000;i++) {
  const cards = P.shuffle(P.makeDeck()).slice(0,5+i%3);
  const [type,...kickers] = P.evaluate(cards);
  const [a,b,...board] = cards.map(encode);
  assert.equal(score(a,b,board),type*unit+kickers.reduce((s,r)=>16*s+r,0),cards.join(' '));
}
console.log('30000 comparisons passed');
