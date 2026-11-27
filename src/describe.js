const { Hand: Solver } = require('pokersolver');

const ONE = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: 'Ten', 9: 'Nine', 8: 'Eight', 7: 'Seven', 6: 'Six', 5: 'Five', 4: 'Four', 3: 'Three', 2: 'Two', 1: 'Ace' };
const MANY = { A: 'Aces', K: 'Kings', Q: 'Queens', J: 'Jacks', T: 'Tens', 9: 'Nines', 8: 'Eights', 7: 'Sevens', 6: 'Sixes', 5: 'Fives', 4: 'Fours', 3: 'Threes', 2: 'Twos', 1: 'Aces' };

// pokersolver's descr ("Pair, Q's", "Flush, Kh High") -> "Pair of Queens", "Flush, King high"
function prettyDescr(descr) {
  if (!descr) return descr;
  let s = String(descr)
    .replace(/\b([AKQJT2-9]|10)'s/g, (_, r) => MANY[r === '10' ? 'T' : r])
    .replace(/\b([AKQJT2-9]|10)[shdc]? High/g, (_, r) => `${ONE[r === '10' ? 'T' : r]} high`);
  return s.replace(/^Pair, (\w+)$/, 'Pair of $1');
}

// best description of hole cards + board so far
function describeHand(cards, board) {
  if (!cards || cards.length < 2) return null;
  return prettyDescr(Solver.solve([...cards, ...(board || [])]).descr);
}

module.exports = { describeHand, prettyDescr };
