// contribs: [{id, amount, folded}] -> [{amount, eligible}] (main pot first)
function buildPots(contribs) {
  const levels = [...new Set(contribs.filter((c) => !c.folded && c.amount > 0).map((c) => c.amount))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contribs) amount += Math.max(0, Math.min(c.amount, level) - prev);
    const eligible = contribs.filter((c) => !c.folded && c.amount >= level).map((c) => c.id);
    if (amount > 0) pots.push({ amount, eligible });
    prev = level;
  }
  // chips above the highest live level (only possible from folded players) go to the last pot
  let extra = 0;
  for (const c of contribs) extra += Math.max(0, c.amount - prev);
  if (extra > 0 && pots.length) pots[pots.length - 1].amount += extra;
  // merge consecutive pots with identical eligibility
  const merged = [];
  for (const p of pots) {
    const last = merged[merged.length - 1];
    if (last && last.eligible.join() === p.eligible.join()) last.amount += p.amount;
    else merged.push({ amount: p.amount, eligible: [...p.eligible] });
  }
  return merged;
}

// winnersOf(eligibleIds) -> winner ids; order: seat order starting left of the button
function awardPots(pots, winnersOf, order) {
  const payouts = new Map();
  for (const pot of pots) {
    const winners = winnersOf(pot.eligible);
    const sorted = [...winners].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const share = Math.floor(pot.amount / sorted.length);
    let rem = pot.amount - share * sorted.length;
    for (const id of sorted) {
      const amt = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      payouts.set(id, (payouts.get(id) || 0) + amt);
    }
  }
  return payouts;
}

module.exports = { buildPots, awardPots };
