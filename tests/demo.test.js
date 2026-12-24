const test = require('node:test');
const assert = require('node:assert');
const { demoState } = require('../demo.js');
const { parseBackup, checkSplits, localISO } = require('../lib.js');

for(const now of [new Date(2026, 0, 1), new Date(2026, 1, 28), new Date(2026, 11, 24)]){
  test('demo data is valid and never in the future on ' + localISO(now), () => {
    const s = demoState(now);
    assert.ok(s.transactions.length > 80);
    assert.ok([...s.transactions, ...s.transfers].every(t => t.date <= localISO(now)));
    s.transactions.filter(t => t.splits).forEach(t => assert.ok(checkSplits(t.splits, t.amount).ok));
    const { data, error } = parseBackup(JSON.parse(JSON.stringify(s)));
    assert.equal(error, undefined);
    assert.deepEqual(data.transactions, s.transactions.map(t => ({ ...t })));
    assert.deepEqual(data.transfers, s.transfers);
    assert.deepEqual(data.goals, s.goals);
  });
}
