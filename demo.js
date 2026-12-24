// Sample data for the demo, which runs without an account and saves nothing.
// Dates are relative to `now`, so the charts always have something to show.
function demoState(now){
  const today = localISO(now);
  const transactions = [], transfers = [];
  const day = (monthsAgo, d) => localISO(new Date(now.getFullYear(), now.getMonth() - monthsAgo, d));
  const add = (monthsAgo, d, type, category, dollars, note, account, extra) => {
    const date = day(monthsAgo, d);
    if(date > today) return;
    transactions.push({ id: `demo-${transactions.length}`, type, amount: Math.round(dollars * 100), category, date, note, account, ...extra });
  };
  // Small month-to-month changes, the same on every visit.
  const vary = (base, m, d) => base * (0.8 + ((m * 7 + d * 3) % 9) / 20);

  for(let m = 5; m >= 0; m--){
    add(m, 1, 'income', 'Salary', 3850, 'Monthly pay', 'Bank');
    if(m % 2 === 0) add(m, 12, 'income', 'Freelance', vary(640, m, 12), 'Website for a client', 'Bank');
    if(m > 0) add(m, 1, 'expense', 'Housing', 1450, 'Rent', 'Bank');   // this month's rent comes from the recurring entry
    [2, 6, 9, 13, 16, 20, 23, 27].forEach(d => add(m, d, 'expense', 'Food', vary(58, m, d), d % 2 ? 'Groceries' : 'Dinner out', d % 2 ? 'Credit card' : 'Cash', d % 2 ? {} : { tags: ['eating-out'] }));
    [3, 10, 17, 24].forEach(d => add(m, d, 'expense', 'Transport', vary(34, m, d), d === 3 ? 'Transit pass' : 'Taxi', 'Credit card'));
    add(m, 5, 'expense', 'Utilities', vary(118, m, 5), 'Electricity and internet', 'Bank');
    add(m, 8, 'expense', 'Entertainment', vary(52, m, 8), 'Concert tickets', 'Credit card', { tags: ['music'] });
    add(m, 19, 'expense', 'Entertainment', vary(27, m, 19), 'Records', 'Cash', { tags: ['music'] });
    add(m, 14, 'expense', 'Health', vary(46, m, 14), 'Pharmacy', 'Credit card');
    add(m, 11, 'expense', 'Food', 96, 'Supermarket', 'Credit card', { splits: [{ category: 'Food', amount: 6900 }, { category: 'Health', amount: 2700 }] });
    if(day(m, 18) <= today) transfers.push({ id: `demo-t${m}`, amount: 52000, from: 'Bank', to: 'Credit card', date: day(m, 18), note: 'Credit card payment' });
  }

  return normalizeState({
    v: DATA_VERSION,
    transactions, transfers,
    recurring: [
      { id: 'demo-rent', type: 'expense', amount: 145000, category: 'Housing', note: 'Rent', account: 'Bank', frequency: 'monthly', dayOfMonth: 1, activeFrom: today },
      { id: 'demo-music', type: 'expense', amount: 1099, category: 'Entertainment', note: 'Music streaming', account: 'Credit card', frequency: 'weekly', dayOfWeek: (now.getDay() + 2) % 7, activeFrom: today }
    ],
    goals: [
      { id: 'demo-g1', name: 'Trip to Japan', target: 500000, saved: 215000, deadline: day(-9, 1), contributions: [{ date: day(2, 2), amount: 90000 }, { date: day(1, 2), amount: 125000 }] },
      { id: 'demo-g2', name: 'Emergency fund', target: 900000, saved: 640000, contributions: [{ date: day(3, 4), amount: 640000 }] }
    ],
    settings: {
      onboarded: true,
      accountStarts: { Cash: 180000, Bank: 420000, 'Credit card': -31000 },
      budgets: { Food: 60000, Transport: 15000, Entertainment: 11000 },
      templates: [{ type: 'expense', category: 'Food', note: 'Coffee', amount: 450, account: 'Cash' }]
    }
  });
}

if(typeof module !== 'undefined' && module.exports){
  Object.assign(globalThis, require('./lib.js'));   // globals in the browser
  module.exports = { demoState };
}
