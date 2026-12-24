// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const { DATA_VERSION, CURRENCIES, DEFAULT_CURRENCY, toCents, amountError, formatMoney, formatMoneyCompact, localISO, escapeHtml, migrateData, parseBackup, transactionsToCSV, filterTransactions, currentMonthByCategory, sumTotals, sumDay, monthlyExpenseSeries, monthlyIncomeExpenseSeries, balanceOverTime, mergeCats, generateRecurringEntries, isOverBudget, dateRange } = require('../lib.js');

test('toCents converts dollar strings to integer cents', () => {
  assert.equal(toCents('12.34'), 1234);
  assert.equal(toCents('0.1') + toCents('0.2'), toCents('0.3'));
  assert.equal(toCents('19.99'), 1999);
  assert.ok(Number.isNaN(toCents('')));
  assert.ok(Number.isNaN(toCents('abc')));
});

test('amountError explains empty, zero, negative and sub-cent input', () => {
  assert.equal(amountError(''), 'Enter an amount.');
  assert.equal(amountError('   ', 'Enter a target.'), 'Enter a target.');
  assert.equal(amountError('0'), 'Enter an amount greater than 0.');
  assert.equal(amountError('-5'), 'Enter an amount greater than 0.');
  assert.equal(amountError('0.001'), 'Enter an amount greater than 0.');
  assert.equal(amountError('12.50'), '');
});

test('formatMoney formats cents with sign and currency', () => {
  assert.equal(formatMoney(1230, 'USD', 'en-US'), '$12.30');
  assert.equal(formatMoney(-5, 'USD', 'en-US'), '-$0.05');
  assert.equal(formatMoney(0, 'USD', 'en-US'), '$0.00');
  assert.equal(formatMoney(123456, 'USD', 'en-US'), '$1,234.56');
  assert.equal(formatMoney(1230, 'EUR', 'en-US'), '€12.30');
  assert.equal(formatMoney(1230, 'CAD', 'en-CA'), '$12.30');   // narrow symbol: not "CA$" or "US$"
});

test('formatMoneyCompact shortens large amounts', () => {
  assert.equal(formatMoneyCompact(17500, 'USD', 'en-US'), '$175');
  assert.equal(formatMoneyCompact(215075, 'USD', 'en-US'), '$2.2K');
});

test('every offered currency formats with exactly 2 decimals', () => {
  for (const c of CURRENCIES) assert.match(formatMoney(1999, c, 'en-US'), /19\.99/, c);
});

test('localISO uses the local calendar date, not UTC', () => {
  // 10:30pm local on 27 Oct must stay the 27th in every timezone.
  assert.equal(localISO(new Date(2026, 9, 27, 22, 30)), '2026-10-27');
  assert.equal(localISO(new Date(2026, 0, 1, 0, 5)), '2026-01-01');
});

test('escapeHtml neutralises markup', () => {
  assert.equal(escapeHtml('<img src=x onerror="a()">'), '&lt;img src=x onerror=&quot;a()&quot;&gt;');
  assert.equal(escapeHtml("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s');
});

test('migrateData converts v1 dollars to v2 cents exactly once', () => {
  const v1 = { transactions: [{ id: 'a', type: 'expense', amount: 1240.5 }], goals: [{ id: 'g', target: 5000, saved: 1800.25 }] };
  const first = migrateData(v1);
  assert.equal(first.changed, true);
  assert.equal(first.data.v, DATA_VERSION);
  assert.equal(first.data.transactions[0].amount, 124050);
  assert.deepEqual([first.data.goals[0].target, first.data.goals[0].saved], [500000, 180025]);

  const second = migrateData(first.data);
  assert.equal(second.changed, false);
  assert.equal(second.data.transactions[0].amount, 124050);
});

test('migrateData tolerates missing or bad fields', () => {
  const { data } = migrateData({});
  assert.deepEqual([data.transactions, data.goals], [[], []]);
  assert.equal(migrateData({ transactions: [{ amount: 'oops' }] }).data.transactions[0].amount, 0);
});

const txs = [
  { type: 'income', amount: 30, category: 'Gift', date: '2026-10-20' },
  { type: 'expense', amount: 10, category: 'Food', date: '2026-10-20' },
  { type: 'expense', amount: 20, category: 'Food', date: '2026-10-20' },
  { type: 'expense', amount: 500, category: 'Housing', date: '2026-10-21' }
];

test('sumTotals adds income, expenses and per-category spend', () => {
  assert.deepEqual(sumTotals(txs), { income: 30, expense: 530, balance: -500, byCategory: { Food: 30, Housing: 500 } });
});

test('sumDay nets to exactly zero when income equals expenses', () => {
  assert.deepEqual(sumDay(txs, '2026-10-20'), { income: 30, expense: 30, net: 0 });
  assert.deepEqual(sumDay(txs, '2026-01-01'), { income: 0, expense: 0, net: 0 });
});

test('monthlyExpenseSeries returns 6 consecutive months with zero-filled gaps', () => {
  const data = [
    { type: 'expense', amount: 100, date: '2026-07-04' },
    { type: 'expense', amount: 250, date: '2026-09-12' },
    { type: 'income', amount: 9999, date: '2026-08-01' },
    { type: 'expense', amount: 7, date: '2025-01-01' }
  ];
  const s = monthlyExpenseSeries(data, new Date(2026, 9, 15));
  assert.deepEqual(s.map(m => m.key), ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
  assert.deepEqual(s.map(m => m.total), [0, 0, 100, 0, 250, 0]);
});

test('monthlyExpenseSeries labels include the year when the window spans two years', () => {
  const s = monthlyExpenseSeries([], new Date(2027, 1, 10));
  assert.equal(s[0].key, '2026-09');
  assert.equal(s[5].key, '2027-02');
  assert.match(s[0].label, /26/);
});

test('parseBackup accepts a valid v2 backup and normalises fields', () => {
  const { data, error } = parseBackup({ v: 2, transactions: [{ id: 'a', type: 'expense', amount: 1999, category: 'Food', date: '2026-10-01', note: 'Lunch' }], goals: [{ id: 'g', name: 'Car', target: 10000, saved: 500 }] });
  assert.equal(error, undefined);
  assert.equal(data.v, DATA_VERSION);
  assert.equal(data.transactions[0].amount, 1999);
  assert.equal(data.goals[0].name, 'Car');
});

test('parseBackup migrates a v1 (dollar) backup', () => {
  const { data } = parseBackup({ transactions: [{ type: 'income', amount: 12.5, category: 'Gift', date: '2026-01-02' }], goals: [] });
  assert.equal(data.transactions[0].amount, 1250);
});

test('parseBackup rejects files that are not backups', () => {
  assert.match(parseBackup(null).error, /not a Ledger backup/);
  assert.match(parseBackup([]).error, /not a Ledger backup/);
  assert.match(parseBackup({ foo: 1 }).error, /no transactions or goals/);
  assert.match(parseBackup({ v: 99, transactions: [], goals: [] }).error, /newer version/);
  assert.match(parseBackup({ transactions: [{ type: 'expense', amount: 5, date: 'yesterday' }], goals: [] }).error, /Transaction 1/);
  assert.match(parseBackup({ transactions: [], goals: [{ name: 'x', target: 'lots', saved: 0 }] }).error, /Goal 1/);
});

test('transactionsToCSV quotes fields, sorts by date and defuses formulas', () => {
  const csv = transactionsToCSV([
    { date: '2026-10-02', type: 'expense', category: 'Food', amount: 1999, note: 'Lunch, "big"' },
    { date: '2026-10-01', type: 'income', category: 'Gift', amount: 5000, note: '=HYPERLINK("x")' }
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], '"date","type","category","amount","note"');
  assert.equal(lines[1], '"2026-10-01","income","Gift","50.00","\'=HYPERLINK(""x"")"');
  assert.equal(lines[2], '"2026-10-02","expense","Food","19.99","Lunch, ""big"""');
});

test('parseBackup keeps a valid currency setting and drops an unknown one', () => {
  assert.equal(parseBackup({ transactions: [], goals: [], settings: { currency: 'EUR' } }).data.settings.currency, 'EUR');
  assert.equal(parseBackup({ transactions: [], goals: [], settings: { currency: 'BTC' } }).data.settings.currency, undefined);
});

test('filterTransactions matches note/category text and type/category filters', () => {
  const data = [
    { id: 1, type: 'expense', category: 'Food', note: 'Groceries at Metro' },
    { id: 2, type: 'expense', category: 'Transport', note: '' },
    { id: 3, type: 'income', category: 'Salary', note: 'Paycheck' },
    { id: 4, type: 'expense', category: 'Food', note: 'Lunch' }
  ];
  const ids = f => filterTransactions(data, f).map(t => t.id);
  assert.deepEqual(ids({}), [1, 2, 3, 4]);
  assert.deepEqual(ids({ query: 'metro' }), [1]);
  assert.deepEqual(ids({ query: '  FOOD ' }), [1, 4]);          // category text, trimmed, case-insensitive
  assert.deepEqual(ids({ type: 'income' }), [3]);
  assert.deepEqual(ids({ category: 'Food', query: 'lunch' }), [4]);
  assert.deepEqual(ids({ type: 'income', category: 'Food' }), []);
});

test('filterTransactions supports date-range filtering', () => {
  const data = [
    { id: 1, type: 'expense', category: 'Food', note: '', date: '2026-10-01' },
    { id: 2, type: 'expense', category: 'Food', note: '', date: '2026-10-15' },
    { id: 3, type: 'expense', category: 'Food', note: '', date: '2026-10-31' },
    { id: 4, type: 'expense', category: 'Food', note: '', date: '2026-09-15' }
  ];
  const ids = f => filterTransactions(data, f).map(t => t.id);
  assert.deepEqual(ids({ dateFrom: '2026-10-01', dateTo: '2026-10-31' }), [1, 2, 3]);
  assert.deepEqual(ids({ dateFrom: '2026-10-10' }), [2, 3]);
  assert.deepEqual(ids({ dateTo: '2026-10-01' }), [1, 4]);
  assert.deepEqual(ids({ dateFrom: '2026-10-15', dateTo: '2026-10-15' }), [2]);
});

test('currentMonthByCategory sums only current-month expenses per category', () => {
  const data = [
    { type: 'expense', amount: 1000, category: 'Food', date: '2026-10-05' },
    { type: 'expense', amount: 2000, category: 'Food', date: '2026-10-18' },
    { type: 'expense', amount: 500, category: 'Transport', date: '2026-10-10' },
    { type: 'expense', amount: 9999, category: 'Food', date: '2026-09-30' },   // previous month
    { type: 'income', amount: 5000, category: 'Salary', date: '2026-10-01' }   // income ignored
  ];
  const result = currentMonthByCategory(data, new Date(2026, 9, 20));   // Oct 2026
  assert.deepEqual(result, { Food: 3000, Transport: 500 });
});

test('mergeCats appends custom categories without duplicating built-in ones', () => {
  const builtIn = ['Food', 'Housing', 'Other'];
  assert.deepEqual(mergeCats(builtIn, ['Pets', 'Gym']), ['Food', 'Housing', 'Other', 'Pets', 'Gym']);
  assert.deepEqual(mergeCats(builtIn, ['Food', 'Pets']), ['Food', 'Housing', 'Other', 'Pets']);
  assert.deepEqual(mergeCats(builtIn, []), builtIn);
  assert.deepEqual(mergeCats(builtIn, null), builtIn);
});

test('generateRecurringEntries creates entries with day clamping', () => {
  let counter = 0;
  const idFn = () => `id-${++counter}`;
  const recurring = [
    { id: 'r1', type: 'expense', amount: 100000, category: 'Rent', dayOfMonth: 1, note: 'Rent' },
    { id: 'r2', type: 'expense', amount: 5000, category: 'Gym', dayOfMonth: 31, note: '' }
  ];
  const feb = new Date(2026, 1, 15); // Feb 2026 has 28 days
  const { entries, generated } = generateRecurringEntries(recurring, {}, feb, idFn);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].date, '2026-02-01');
  assert.equal(entries[0].note, 'Rent (recurring)');
  assert.equal(entries[1].date, '2026-02-28'); // clamped from 31
  assert.equal(entries[1].note, '(recurring)');
  assert.equal(generated['r1:2026-02'], true);
  assert.equal(generated['r2:2026-02'], true);
});

test('generateRecurringEntries is idempotent — skips already-generated months', () => {
  let counter = 0;
  const idFn = () => `id-${++counter}`;
  const recurring = [{ id: 'r1', type: 'expense', amount: 1000, category: 'Food', dayOfMonth: 5, note: '' }];
  const alreadyGenerated = { 'r1:2026-10': true };
  const { entries } = generateRecurringEntries(recurring, alreadyGenerated, new Date(2026, 9, 20), idFn);
  assert.equal(entries.length, 0);
});

test('isOverBudget detects when spending exceeds budget', () => {
  assert.equal(isOverBudget(60000, 50000), true);
  assert.equal(isOverBudget(40000, 50000), false);
  assert.equal(isOverBudget(50000, 50000), false);
  assert.equal(isOverBudget(10000, 0), false);
});

test('DEFAULT_CURRENCY is USD', () => {
  assert.equal(DEFAULT_CURRENCY, 'USD');
});

test('toCents rounds sub-cent values via Math.round on float*100', () => {
  // 1.005 * 100 = 100.49999... in IEEE 754, so Math.round gives 100
  assert.equal(toCents('1.005'), 100);
  assert.equal(toCents('1.006'), 101);
  assert.equal(toCents('99.999'), 10000);
});

test('monthlyIncomeExpenseSeries splits income and expenses over 6 months', () => {
  const data = [
    { type: 'income', amount: 5000, date: '2026-07-01' },
    { type: 'expense', amount: 2000, date: '2026-07-15' },
    { type: 'income', amount: 6000, date: '2026-09-01' },
    { type: 'expense', amount: 1500, date: '2026-09-10' },
    { type: 'expense', amount: 500, date: '2026-09-20' },
    { type: 'income', amount: 9999, date: '2025-01-01' },
  ];
  const s = monthlyIncomeExpenseSeries(data, new Date(2026, 9, 15));
  assert.deepEqual(s.map(m => m.key), ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
  assert.deepEqual(s.map(m => m.income), [0, 0, 5000, 0, 6000, 0]);
  assert.deepEqual(s.map(m => m.expense), [0, 0, 2000, 0, 2000, 0]);
});

test('monthlyIncomeExpenseSeries returns zeros when no transactions exist', () => {
  const s = monthlyIncomeExpenseSeries([], new Date(2026, 9, 15));
  assert.equal(s.length, 6);
  s.forEach(m => {
    assert.equal(m.income, 0);
    assert.equal(m.expense, 0);
  });
});

test('balanceOverTime computes running balance including pre-window transactions', () => {
  const data = [
    { type: 'income', amount: 10000, date: '2026-01-01' },
    { type: 'expense', amount: 3000, date: '2026-01-15' },
    { type: 'income', amount: 5000, date: '2026-07-01' },
    { type: 'expense', amount: 2000, date: '2026-08-10' },
  ];
  const s = balanceOverTime(data, new Date(2026, 9, 15));
  assert.deepEqual(s.map(m => m.key), ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
  assert.equal(s[0].balance, 7000);
  assert.equal(s[1].balance, 7000);
  assert.equal(s[2].balance, 12000);
  assert.equal(s[3].balance, 10000);
  assert.equal(s[4].balance, 10000);
  assert.equal(s[5].balance, 10000);
});

test('balanceOverTime with no transactions returns all zeros', () => {
  const s = balanceOverTime([], new Date(2026, 9, 15));
  assert.equal(s.length, 6);
  s.forEach(m => assert.equal(m.balance, 0));
});

test('balanceOverTime labels include year when spanning two years', () => {
  const s = balanceOverTime([], new Date(2027, 1, 10));
  assert.equal(s[0].key, '2026-09');
  assert.equal(s[5].key, '2027-02');
  assert.match(s[0].label, /26/);
});

test('sumTotals with empty array returns zero totals', () => {
  const result = sumTotals([]);
  assert.deepEqual(result, { income: 0, expense: 0, balance: 0, byCategory: {} });
});

test('filterTransactions with all filters combined', () => {
  const data = [
    { id: 1, type: 'expense', category: 'Food', note: 'Groceries', date: '2026-10-05' },
    { id: 2, type: 'expense', category: 'Food', note: 'Lunch', date: '2026-10-15' },
    { id: 3, type: 'income', category: 'Salary', note: '', date: '2026-10-10' },
    { id: 4, type: 'expense', category: 'Food', note: 'Groceries', date: '2026-09-01' },
  ];
  const result = filterTransactions(data, { query: 'groceries', type: 'expense', category: 'Food', dateFrom: '2026-10-01', dateTo: '2026-10-31' });
  assert.deepEqual(result.map(t => t.id), [1]);
});

test('transactionsToCSV handles empty list', () => {
  const csv = transactionsToCSV([]);
  assert.equal(csv.trim(), '"date","type","category","amount","note"');
});

test('transactionsToCSV handles special characters in notes', () => {
  const csv = transactionsToCSV([
    { date: '2026-10-01', type: 'expense', category: 'Food', amount: 500, note: '+tabbed\tnote' }
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[1], '"2026-10-01","expense","Food","5.00","\''+'+tabbed\tnote"');
});

test('dateRange returns correct bounds for each range type', () => {
  const now = new Date(2026, 9, 15); // Oct 15, 2026
  const month = dateRange('month', now);
  assert.equal(month.from, '2026-10-01');
  assert.equal(month.to, '2026-10-15');

  const last = dateRange('lastmonth', now);
  assert.equal(last.from, '2026-09-01');
  assert.equal(last.to, '2026-09-30');

  const quarter = dateRange('quarter', now);
  assert.equal(quarter.from, '2026-10-01');
  assert.equal(quarter.to, '2026-10-15');

  const year = dateRange('year', now);
  assert.equal(year.from, '2026-01-01');
  assert.equal(year.to, '2026-10-15');

  const all = dateRange('all', now);
  assert.equal(all.from, '');
  assert.equal(all.to, '');
});

test('parseBackup round-trip preserves recurring, budgets, and custom categories', () => {
  const backup = {
    v: DATA_VERSION,
    transactions: [{ id: 't1', type: 'expense', amount: 500, category: 'Food', date: '2026-10-01', note: '' }],
    goals: [{ id: 'g1', name: 'Car', target: 100000, saved: 5000 }],
    recurring: [{ id: 'r1', type: 'expense', amount: 2000, category: 'Rent', day: 1, note: 'Monthly rent' }],
    recurringGenerated: { '2026-10': true },
    settings: {
      currency: 'EUR',
      budgets: { Food: 50000, Transport: 20000 },
      customExpenseCats: ['Pets', 'Gym'],
      customIncomeCats: ['Freelance']
    }
  };
  const { data, error } = parseBackup(backup);
  assert.equal(error, undefined);
  assert.deepEqual(data.recurring, backup.recurring);
  assert.deepEqual(data.recurringGenerated, backup.recurringGenerated);
  assert.equal(data.settings.currency, 'EUR');
  assert.deepEqual(data.settings.budgets, { Food: 50000, Transport: 20000 });
  assert.deepEqual(data.settings.customExpenseCats, ['Pets', 'Gym']);
  assert.deepEqual(data.settings.customIncomeCats, ['Freelance']);
});

const { previousMonthByCategory, recurringDates, nextRecurringDate, dailyExpenseSeries, monthlyCategorySeries, REST_LABEL, checkSplits, exportRows } = require('../lib.js');
const SPLIT_TX = { id: 's', type: 'expense', amount: 5000, category: 'Food', date: '2026-10-05', note: 'Costco', splits: [{ category: 'Food', amount: 3500 }, { category: 'Health', amount: 1500 }] };

test('split entries count toward each category once', () => {
  assert.deepEqual(sumTotals([SPLIT_TX]).byCategory, { Food: 3500, Health: 1500 });
  assert.equal(sumTotals([SPLIT_TX]).expense, 5000);
  assert.deepEqual(currentMonthByCategory([SPLIT_TX], new Date(2026, 9, 20)), { Food: 3500, Health: 1500 });
  assert.deepEqual(previousMonthByCategory([SPLIT_TX], new Date(2026, 10, 2)), { Food: 3500, Health: 1500 });
});

test('split entries are found by any of their categories', () => {
  assert.equal(filterTransactions([SPLIT_TX], { category: 'Health' }).length, 1);
  assert.equal(filterTransactions([SPLIT_TX], { query: 'heal' }).length, 1);
  assert.equal(filterTransactions([SPLIT_TX], { category: 'Housing' }).length, 0);
});

test('checkSplits needs two parts that add up to the total', () => {
  assert.deepEqual(checkSplits(SPLIT_TX.splits, 5000), { ok: true, diff: 0 });
  assert.deepEqual(checkSplits(SPLIT_TX.splits, 6000), { ok: false, diff: 1000 });
  assert.equal(checkSplits([{ category: 'Food', amount: 5000 }], 5000).ok, false);
});

test('exports write one row per split part and keep the total', () => {
  const rows = exportRows([SPLIT_TX]);
  assert.deepEqual(rows.map(r => [r.category, r.amount]), [['Food', 3500], ['Health', 1500]]);
  assert.match(transactionsToCSV([SPLIT_TX]), /"Health","15.00","Costco"/);
});

test('parseBackup keeps valid splits and drops ones that do not add up', () => {
  const load = tx => parseBackup({ v: 2, transactions: [tx], goals: [] }).data.transactions[0];
  assert.deepEqual(load(SPLIT_TX).splits, SPLIT_TX.splits);
  assert.equal(load({ ...SPLIT_TX, amount: 9999 }).splits, undefined);
});

test('weekly dates honour Sunday (day 0)', () => {
  assert.deepEqual(recurringDates({ frequency: 'weekly', dayOfWeek: 0 }, '2026-10-01', '2026-10-31'), ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25']);
});

test('biweekly dates stay 14 days apart across months and clock changes', () => {
  const dates = recurringDates({ frequency: 'biweekly', startDate: '2026-10-02' }, '2026-10-01', '2026-12-31');
  assert.deepEqual(dates, ['2026-10-02', '2026-10-16', '2026-10-30', '2026-11-13', '2026-11-27', '2026-12-11', '2026-12-25']);
});

test('yearly dates fall once a year and clamp Feb 29', () => {
  assert.deepEqual(recurringDates({ frequency: 'yearly', monthOfYear: 2, dayOfMonth: 29 }, '2026-03-01', '2028-12-31'), ['2027-02-28', '2028-02-29']);
});

test('weekly entries catch up on missed dates, never run ahead, and never repeat', () => {
  const r = { id: 'w', type: 'expense', amount: 100, category: 'Food', frequency: 'weekly', dayOfWeek: 1, startDate: '2026-09-28' };
  let n = 0;
  const first = generateRecurringEntries([r], {}, new Date(2026, 9, 14), () => String(n++));
  assert.deepEqual(first.entries.map(e => e.date), ['2026-09-28', '2026-10-05', '2026-10-12']);
  assert.equal(generateRecurringEntries([r], first.generated, new Date(2026, 9, 14), () => 'x').entries.length, 0);
  assert.equal(nextRecurringDate(r, new Date(2026, 9, 14), first.generated), '2026-10-19');
});

test('changing a schedule does not backfill dates before activeFrom', () => {
  const r = { id: 'b', type: 'income', amount: 100, category: 'Salary', frequency: 'biweekly', startDate: '2026-01-02', activeFrom: '2026-10-14' };
  assert.deepEqual(generateRecurringEntries([r], {}, new Date(2026, 9, 31), () => 'x').entries.map(e => e.date), ['2026-10-23']);
});

test('nextRecurringDate for monthly moves on once this month is generated', () => {
  const r = { id: 'm', dayOfMonth: 31 };
  assert.equal(nextRecurringDate(r, new Date(2026, 9, 20), {}), '2026-10-31');
  assert.equal(nextRecurringDate(r, new Date(2026, 9, 20), { 'm:2026-10': true }), '2026-11-30');
});

test('dailyExpenseSeries is contiguous and ends today', () => {
  const s = dailyExpenseSeries([SPLIT_TX], new Date(2026, 10, 5), 91);
  assert.equal(s.length, 91);
  assert.equal(new Set(s.map(d => d.date)).size, 91);
  assert.equal(s[90].date, '2026-11-05');
  assert.equal(s.find(d => d.date === '2026-10-05').total, 5000);
});

test('monthlyCategorySeries folds small categories without losing spend', () => {
  const txs = ['A', 'B', 'C', 'Other'].map((category, i) => ({ type: 'expense', amount: 400 - i * 100, category, date: '2026-10-01' }));
  const { cols, series } = monthlyCategorySeries(txs, new Date(2026, 9, 20), 6, 2);
  assert.deepEqual(series.map(s => s.cat), ['A', 'B', REST_LABEL]);
  assert.equal(series.reduce((sum, s) => sum + s.values[5], 0), cols[5].total);
});

test('parseBackup restores everything the app stores', () => {
  const backup = {
    v: DATA_VERSION,
    transactions: [
      { ...SPLIT_TX, account: 'Bank', tags: ['bulk', 'home'] },
      { id: 'f', type: 'expense', amount: 1370, category: 'Food', date: '2026-10-06', note: '', account: 'Cash', currency: 'EUR', originalAmount: 1000 }
    ],
    goals: [{ id: 'g', name: 'Trip', target: 100000, saved: 2500, linkedCategory: 'Gift', deadline: '2027-06-01', contributions: [{ date: '2026-10-01', amount: 2500 }] }],
    recurring: [{ id: 'r', type: 'income', amount: 100, category: 'Salary', note: '', frequency: 'biweekly', startDate: '2026-10-02', activeFrom: '2026-10-10', account: 'Bank' }],
    recurringGenerated: { 'r:2026-10-16': true },
    transfers: [{ id: 't', amount: 7500, from: 'Bank', to: 'Visa', date: '2026-10-05', note: 'Card payment' }],
    trash: [{ id: 'd', type: 'expense', amount: 300, category: 'Other', date: '2026-10-03', note: 'Oops', account: 'Bank', _deletedAt: '2026-10-04T10:00:00.000Z' }],
    settings: {
      currency: 'CAD', theme: 'dark', budgets: { Food: 50000 }, customExpenseCats: ['Pets'], customIncomeCats: ['Rent'],
      accounts: ['Bank', 'Cash', 'Visa'], accountStarts: { Bank: 120000, Visa: -4500 }, tileOrder: ['goals', 'balance'], budgetCarryOver: true, billReminders: false, onboarded: true,
      templates: [{ type: 'expense', category: 'Food', note: 'Coffee', amount: 450, account: 'Visa', tags: ['cafe'] }]
    }
  };
  const { data, error } = parseBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(error, undefined);
  assert.deepEqual(data, backup);
});

test('parseBackup drops malformed optional fields instead of storing them', () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const { data } = parseBackup({
    v: 2,
    transactions: [{ id: bad, type: 'expense', amount: 100, category: 'Food', date: '2026-10-01', tags: 'nope', currency: 'BTC', originalAmount: 5 }],
    goals: [{ id: 'g', name: 'x', target: 1, saved: 0, deadline: bad, contributions: [{ date: bad, amount: 1 }, null] }],
    recurring: [null, { id: bad, type: bad, amount: 1 }],
    trash: [{ type: 'expense', amount: 1, date: '2026-10-01', _deletedAt: 'whenever' }, null],
    settings: { theme: bad, templates: [null, { type: 'expense', amount: -5 }], accounts: 'Bank', onboarded: 'yes' }
  });
  assert.deepEqual(data.transactions, [{ id: '', type: 'expense', amount: 100, category: 'Food', date: '2026-10-01', note: '' }]);
  assert.deepEqual(data.goals, [{ id: 'g', name: 'x', target: 1, saved: 0, contributions: [] }]);
  assert.deepEqual(data.recurring, [{ id: '', type: 'expense', amount: 1 }]);
  assert.deepEqual(data.trash, []);
  assert.deepEqual(data.settings, { templates: [] });
});
