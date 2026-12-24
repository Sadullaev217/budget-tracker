const test = require('node:test');
const assert = require('node:assert');
const { normalizeState, generateRecurringEntries, parseBackup, accountBalances, sumTotals } = require('../lib.js');
const { mergeStates, createSync } = require('../sync.js');

const copy = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const tx = (id, note = id) => ({ id, type: 'expense', amount: 100, category: 'Food', date: '2026-10-01', note });
const notes = data => data.transactions.map(t => t.note).sort();
const withTx = (...list) => normalizeState({ v: 2, transactions: list });

// One user's row. Set `down` to fail every request, `loseReply` to save but fail the reply.
function fakeCloud(data){
  let n = 1;
  const c = { row: data ? { data: copy(data), rev: 'r1' } : null, down: false, loseReply: false, writes: 0 };
  c.read = async () => { if(c.down) throw new Error('down'); return copy(c.row); };
  c.write = async (id, next, rev) => {
    if(c.down) throw new Error('down');
    if((c.row ? c.row.rev : null) !== rev) return null;
    c.row = { data: copy(next), rev: 'r' + (++n) };
    c.writes++;
    if(c.loseReply){ c.loseReply = false; throw new Error('reply lost'); }
    return c.row.rev;
  };
  return c;
}

function device(cloud, saved = {}){
  const d = { state: normalizeState({}), status: null, saved, storageFull: false, remoteChanges: 0 };
  d.sync = createSync({
    cloud, normalize: normalizeState,
    store: {
      read: id => copy(saved[id]) || null,
      write: (id, c) => { if(d.storageFull) return false; saved[id] = copy(c); return true; }
    },
    getState: () => d.state, setState: s => { d.state = s; },
    onStatus: s => { d.status = s; }, onRemoteChange: () => { d.remoteChanges++; }, retryLater: () => {}
  });
  d.open = (id = 'u') => d.sync.open(id);
  d.add = t => { d.state.transactions.push(t); return d.sync.save(); };   // in place, like the app
  return d;
}

test('an in-place edit right after loading reaches the cloud', async () => {
  const cloud = fakeCloud({ ...withTx(tx('a')), goals: [{ id: 'g', name: 'Trip', target: 500, saved: 100, contributions: [] }] });
  const d = device(cloud);
  await d.open();
  await d.add(tx('b'));
  assert.deepEqual(notes(cloud.row.data), ['a', 'b']);
  d.state.goals[0].saved = 150;
  await d.sync.save();
  assert.equal(cloud.row.data.goals[0].saved, 150);
  assert.equal(d.status, 'synced');
});

test('a failed save is reported, survives a reload and uploads later', async () => {
  const cloud = fakeCloud(withTx(tx('a')));
  const d = device(cloud);
  await d.open();
  cloud.down = true;
  await d.add(tx('offline'));
  assert.equal(d.status, 'offline');
  const offlineReload = device(cloud, d.saved);
  assert.equal(await offlineReload.open(), true);
  assert.deepEqual(notes(offlineReload.state), ['a', 'offline']);
  cloud.down = false;
  const again = device(cloud, d.saved);
  await again.open();
  await again.sync.save();
  assert.deepEqual(notes(again.state), ['a', 'offline']);
  assert.deepEqual(notes(cloud.row.data), ['a', 'offline']);
  assert.equal(again.status, 'synced');
});

test('a failed load with no saved copy cannot overwrite the cloud', async () => {
  const cloud = fakeCloud(withTx(tx('a')));
  const d = device(cloud);
  cloud.down = true;
  assert.equal(await d.open(), false);
  cloud.down = false;
  await d.add(tx('new'));
  assert.deepEqual(notes(cloud.row.data), ['a']);
  assert.deepEqual(d.saved, {});
});

test('two open devices keep both sets of changes', async () => {
  const cloud = fakeCloud(withTx(tx('a')));
  const phone = device(cloud), laptop = device(cloud);
  await phone.open(); await laptop.open();
  await phone.add(tx('phone'));
  await laptop.add(tx('laptop'));
  assert.deepEqual(notes(cloud.row.data), ['a', 'laptop', 'phone']);
  assert.equal(laptop.remoteChanges, 1);
  await phone.sync.flush(true);
  assert.deepEqual(notes(phone.state), ['a', 'laptop', 'phone']);
});

test('a new user gets a row, and two first devices merge', async () => {
  const cloud = fakeCloud(null);
  const a = device(cloud), b = device(cloud);
  await a.open(); await b.open();
  await a.add(tx('a'));
  await b.add(tx('b'));
  assert.deepEqual(notes(cloud.row.data), ['a', 'b']);
});

test('edits made while a save is running are uploaded too', async () => {
  const cloud = fakeCloud(withTx());
  const d = device(cloud);
  await d.open();
  await Promise.all([d.add(tx('one')), d.add(tx('two')), d.add(tx('three'))]);
  assert.deepEqual(notes(cloud.row.data), ['one', 'three', 'two']);
  assert.equal(d.status, 'synced');
});

test('a lost reply does not count goal money twice, even after a reload', async () => {
  const cloud = fakeCloud({ ...withTx(), goals: [{ id: 'g', name: 'Trip', target: 900, saved: 100, contributions: [] }] });
  const d = device(cloud);
  await d.open();
  cloud.loseReply = true;
  d.state.goals[0].saved = 150;
  await d.sync.save();
  assert.equal(d.status, 'offline');
  const again = device(cloud, d.saved);
  cloud.down = true;
  await again.open();
  again.state.goals[0].saved = 180;
  await again.sync.save();
  cloud.down = false;
  await again.sync.flush();
  assert.equal(cloud.row.data.goals[0].saved, 180);
});

test('a copy saved by an older version keeps offline entries and cloud deletions', async () => {
  const cloud = fakeCloud({ ...withTx(tx('a')), trash: [{ ...tx('deleted'), _deletedAt: '2026-10-02' }] });
  const d = device(cloud, { u: { state: withTx(tx('a', 'stale'), tx('deleted'), tx('offline')) } });
  await d.open();
  await d.sync.save();
  assert.deepEqual(notes(cloud.row.data), ['a', 'offline']);
  assert.equal(cloud.row.data.trash.length, 1);
});

test('a deletion on one device is not undone by the other', async () => {
  const cloud = fakeCloud(withTx(tx('a'), tx('b')));
  const one = device(cloud), two = device(cloud);
  await one.open(); await two.open();
  one.state.transactions = one.state.transactions.filter(t => t.id !== 'a');
  await one.sync.save();
  await two.add(tx('c'));
  assert.deepEqual(notes(cloud.row.data), ['b', 'c']);
});

test('switching users never mixes their data', async () => {
  const cloud = fakeCloud(withTx(tx('a')));
  const d = device(cloud);
  await d.open('u');
  const pending = d.add(tx('b'));
  d.sync.close();
  d.state = normalizeState({});
  await pending;
  await d.sync.save();
  assert.deepEqual(notes(cloud.row.data), ['a', 'b']);
  assert.deepEqual(Object.keys(d.saved), ['u']);
});

test('full storage plus no cloud is reported as not saved', async () => {
  const cloud = fakeCloud(withTx());
  const d = device(cloud);
  await d.open();
  cloud.down = true;
  d.storageFull = true;
  await d.add(tx('a'));
  assert.equal(d.status, 'unsaved');
});

test('merging adds goal money and combines settings from both sides', () => {
  const base = normalizeState({ v: 2, goals: [{ id: 'g', saved: 100, contributions: [{ amount: 100 }] }],
    settings: { currency: 'USD', budgets: { Food: 10, Fun: 5 }, accounts: ['Cash', 'Bank'] } });
  const local = copy(base), remote = copy(base);
  local.goals[0].saved = 120; local.goals[0].contributions.push({ amount: 20 });
  remote.goals[0].saved = 130; remote.goals[0].contributions.push({ amount: 30 });
  local.settings.budgets.Food = 20; delete remote.settings.budgets.Fun;
  local.settings.accounts = ['Cash']; remote.settings.accounts.push('Card');
  const m = mergeStates(base, local, remote);
  assert.equal(m.goals[0].saved, 150);
  assert.deepEqual(m.goals[0].contributions.map(c => c.amount), [100, 20, 30]);
  assert.deepEqual(m.settings, { currency: 'USD', budgets: { Food: 20 }, accounts: ['Cash', 'Card'] });
});

test('an entry trashed on one device and edited on the other is in one list only', () => {
  const base = withTx(tx('a'));
  const local = copy(base), remote = copy(base);
  local.trash = local.transactions.splice(0);
  remote.transactions[0].note = 'edited';
  const m = mergeStates(base, local, remote);
  assert.deepEqual(notes(m), ['edited']);
  assert.deepEqual(m.trash, []);
});

test('two devices generate the same recurring entry once', () => {
  const recurring = [{ id: 'r', type: 'expense', amount: 5, category: 'Bills', dayOfMonth: 1 }];
  const make = () => {
    const s = normalizeState({ v: 2, recurring: copy(recurring) });
    const g = generateRecurringEntries(s.recurring, {}, new Date(2026, 9, 5), key => 'rec-' + key.replace(':', '-'));
    s.transactions.push(...g.entries); Object.assign(s.recurringGenerated, g.generated);
    return s;
  };
  assert.equal(mergeStates(normalizeState({ v: 2, recurring }), make(), make()).transactions.length, 1);
});

test('normalizeState fills missing lists and repairs missing or repeated ids', () => {
  const s = normalizeState({ v: 2, transactions: [tx('a'), tx('a'), { ...tx('b'), id: undefined }] });
  assert.equal(new Set(s.transactions.map(t => t.id)).size, 3);
  assert.deepEqual([s.goals, s.recurring, s.trash, s.transfers, s.recurringGenerated], [[], [], [], [], {}]);
});

test('imported recurring entries and budgets drop values of the wrong shape', () => {
  const { data } = parseBackup({ v: 2, transactions: [], goals: [],
    recurring: [{ id: 'r', amount: 500, category: 'Bills', dayOfMonth: '"><img>', startDate: '<b>' }, { id: 'x', amount: 'nope' }],
    settings: { budgets: { Food: 100, Bad: '"><img>' } } });
  assert.equal(data.recurring.length, 1);
  assert.equal('dayOfMonth' in data.recurring[0], false);
  assert.equal('startDate' in data.recurring[0], false);
  assert.deepEqual(data.settings.budgets, { Food: 100 });
});

const move = (id, amount, from, to, date = '2026-10-02') => ({ id, amount, from, to, date, note: '' });

test('account balances include starts and transfers, and stop at the given day', () => {
  const transactions = [
    { ...tx('pay'), type: 'income', amount: 1000, account: 'Bank' },
    { ...tx('card'), amount: 300, account: 'Card' },
    { ...tx('none'), amount: 50 },
    { ...tx('future'), amount: 999, account: 'Bank', date: '2026-12-01' }
  ];
  const transfers = [move('t1', 300, 'Bank', 'Card'), move('t2', 5, 'Bank', 'Card', '2026-12-01')];
  assert.deepEqual(
    accountBalances(['Cash', 'Bank', 'Card'], { transactions, transfers, starts: { Cash: 200, Card: -100 }, fallback: 'Cash', asOf: '2026-10-31' }),
    { Cash: 150, Bank: 700, Card: -100 });
  assert.equal(sumTotals(transactions.slice(0, 3)).expense, 350);
});

test('transfers and starting balances from two devices are merged', () => {
  const base = normalizeState({ v: 2, transfers: [move('a', 1, 'Cash', 'Bank')], settings: { accountStarts: { Cash: 5 } } });
  const local = copy(base), remote = copy(base);
  local.transfers.push(move('b', 2, 'Cash', 'Bank'));
  local.settings.accountStarts.Bank = 7;
  remote.transfers = [move('c', 3, 'Bank', 'Cash')];
  remote.settings.accountStarts.Cash = 6;
  const m = mergeStates(base, local, remote);
  assert.deepEqual(m.transfers.map(t => t.id).sort(), ['b', 'c']);
  assert.deepEqual(m.settings.accountStarts, { Cash: 6, Bank: 7 });
});

test('a backup keeps transfers, starting balances and recurring accounts, and drops bad ones', () => {
  const good = move('a', 100, 'Cash', 'Bank');
  const { data } = parseBackup({ v: 2, transactions: [], goals: [],
    transfers: [good, move('same', 5, 'Cash', 'Cash'), move('neg', -5, 'Cash', 'Bank'), move('date', 5, 'Cash', 'Bank', 'soon'), null],
    recurring: [{ id: 'r', type: 'expense', amount: 5, category: 'Bills', account: 'Card' }],
    settings: { accountStarts: { Card: -2500, Bad: 'x' } } });
  assert.deepEqual(data.transfers, [good]);
  assert.equal(data.recurring[0].account, 'Card');
  assert.deepEqual(data.settings.accountStarts, { Card: -2500 });
});

test('a recurring entry passes its account on to the entries it creates', () => {
  const r = { id: 'r', type: 'expense', amount: 5, category: 'Bills', dayOfMonth: 1, account: 'Card' };
  const { entries } = generateRecurringEntries([r], {}, new Date(2026, 9, 5), key => key);
  assert.equal(entries[0].account, 'Card');
});
