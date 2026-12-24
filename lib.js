// Pure helpers with no DOM or storage access. Loaded as a classic script in the
// browser (functions become globals) and require()-able from Node for tests.

// Money is stored as integer cents (v2 data) so sums are exact: 10 + 20 === 30.
// With dollar floats, 0.1 + 0.2 is 0.30000000000000004.
const DATA_VERSION = 2;

function toCents(value){
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

// Validation message for a money input, or '' if it's a valid positive amount.
function amountError(raw, emptyMsg = 'Enter an amount.'){
  if(String(raw).trim() === '') return emptyMsg;
  const cents = toCents(raw);
  return Number.isFinite(cents) && cents > 0 ? '' : 'Enter an amount greater than 0.';
}

// Amounts are stored in cents, so only currencies with 2 minor digits are offered.
const CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'INR', 'UZS'];
const DEFAULT_CURRENCY = 'USD';

const moneyFormatters = new Map();
function moneyFormatter(currency, locale, compact){
  const key = `${currency}|${locale || ''}|${compact ? 'c' : ''}`;
  if(!moneyFormatters.has(key)){
    moneyFormatters.set(key, new Intl.NumberFormat(locale, compact
      ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }
      : { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }
  return moneyFormatters.get(key);
}
function formatMoney(cents, currency = DEFAULT_CURRENCY, locale){
  return moneyFormatter(currency, locale, false).format(cents / 100);
}
// Short form for tight spaces like chart labels: $2.2K, €950.
function formatMoneyCompact(cents, currency = DEFAULT_CURRENCY, locale){
  return moneyFormatter(currency, locale, true).format(cents / 100);
}

// Local calendar date as YYYY-MM-DD. (toISOString() is UTC, which flips to
// "tomorrow" in the evening for anyone west of Greenwich.)
function localISO(d){
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// Bring stored data up to DATA_VERSION. v1 stored dollar floats; v2 stores cents.
// Returns { data, changed } and never converts twice.
function migrateData(data){
  const out = {
    ...data,
    transactions: Array.isArray(data && data.transactions) ? data.transactions : [],
    goals: Array.isArray(data && data.goals) ? data.goals : []
  };
  if(out.v === DATA_VERSION) return { data: out, changed: false };
  const c = x => Math.round((Number(x) || 0) * 100);
  out.transactions = out.transactions.map(t => ({ ...t, amount: c(t.amount) }));
  out.goals = out.goals.map(g => ({ ...g, target: c(g.target), saved: c(g.saved) }));
  out.v = DATA_VERSION;
  return { data: out, changed: true };
}

// Stored or imported data in the shape the app expects: current version, every list
// present, and a unique id on each item (merging devices matches items by id).
function normalizeState(raw){
  const { data } = migrateData(raw);
  ['transactions', 'goals', 'recurring', 'trash', 'transfers'].forEach(key => {
    const seen = new Set();
    data[key] = (Array.isArray(data[key]) ? data[key] : []).map(item => {
      const id = item.id && !seen.has(item.id) ? item.id : uid();
      seen.add(id);
      return item.id === id ? item : { ...item, id };
    });
  });
  if(!isPlainObject(data.recurringGenerated)) data.recurringGenerated = {};
  return data;
}
function uid(){ return Math.random().toString(36).slice(2, 10); }

// Backup files are outside input: each clean* helper copies only known fields and
// drops values of the wrong shape. A new stored field has to be added here, or a
// restore will lose it.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isPlainObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
// Ids end up in HTML attributes. An empty id is replaced on import.
const cleanId = id => /^[\w-]+$/.test(String(id)) ? String(id) : '';
function cleanTags(tags){ return Array.isArray(tags) ? tags.map(String).filter(Boolean) : []; }

function cleanTransaction(t){
  const tx = {
    id: cleanId(t.id), type: t.type, amount: Math.round(Number(t.amount)),
    category: String(t.category || 'Other'), date: String(t.date), note: String(t.note || '')
  };
  if(t.account) tx.account = String(t.account);
  const tags = cleanTags(t.tags);
  if(tags.length) tx.tags = tags;
  if(CURRENCIES.includes(t.currency) && Number(t.originalAmount) > 0){
    tx.currency = t.currency;
    tx.originalAmount = Math.round(Number(t.originalAmount));
  }
  if(tx.type === 'expense' && Array.isArray(t.splits)){
    const splits = t.splits.map(p => ({ category: String((p && p.category) || 'Other'), amount: Math.round(Number(p && p.amount)) }));
    if(splits.every(p => p.amount > 0) && checkSplits(splits, tx.amount).ok) tx.splits = splits;
  }
  return tx;
}

function cleanGoal(g){
  const goal = { id: cleanId(g.id), name: g.name, target: Math.round(Number(g.target)), saved: Math.round(Number(g.saved)) };
  if(g.linkedCategory) goal.linkedCategory = String(g.linkedCategory);
  if(ISO_DATE.test(String(g.deadline))) goal.deadline = g.deadline;
  if(Array.isArray(g.contributions)){
    goal.contributions = g.contributions
      .filter(c => c && ISO_DATE.test(String(c.date)) && Number.isFinite(Number(c.amount)))
      .map(c => ({ date: c.date, amount: Math.round(Number(c.amount)) }));
  }
  return goal;
}

function cleanSettings(raw){
  const s = isPlainObject(raw) ? raw : {};
  const out = {};
  if(CURRENCIES.includes(s.currency)) out.currency = s.currency;
  if(s.theme === 'light' || s.theme === 'dark') out.theme = s.theme;
  if(isPlainObject(s.budgets)){
    out.budgets = Object.fromEntries(Object.entries(s.budgets).map(([cat, v]) => [cat, Math.round(Number(v))]).filter(([, v]) => v > 0));
  }
  if(isPlainObject(s.accountStarts)){
    out.accountStarts = Object.fromEntries(Object.entries(s.accountStarts).map(([name, v]) => [name, Math.round(Number(v))]).filter(([, v]) => v));
  }
  ['customExpenseCats', 'customIncomeCats', 'accounts', 'tileOrder'].forEach(k => { if(Array.isArray(s[k])) out[k] = s[k].map(String); });
  ['budgetCarryOver', 'billReminders', 'onboarded'].forEach(k => { if(typeof s[k] === 'boolean') out[k] = s[k]; });
  if(Array.isArray(s.templates)){
    out.templates = s.templates
      .filter(t => t && (t.type === 'income' || t.type === 'expense') && Number(t.amount) > 0)
      .map(t => {
        const tpl = { type: t.type, category: String(t.category || 'Other'), note: String(t.note || ''), amount: Math.round(Number(t.amount)) };
        if(t.account) tpl.account = String(t.account);
        const tags = cleanTags(t.tags);
        if(tags.length) tpl.tags = tags;
        return tpl;
      });
  }
  return out;
}

function cleanRecurring(r){
  const out = { ...r, id: cleanId(r.id), type: r.type === 'income' ? 'income' : 'expense', amount: Math.round(Number(r.amount)) };
  const inRange = { dayOfMonth: [1, 31], dayOfWeek: [0, 6], monthOfYear: [1, 12] };
  Object.entries(inRange).forEach(([key, [min, max]]) => {
    if(key in r && !(Number.isInteger(r[key]) && r[key] >= min && r[key] <= max)) delete out[key];
  });
  ['startDate', 'activeFrom'].forEach(key => { if(key in r && !ISO_DATE.test(String(r[key]))) delete out[key]; });
  ['category', 'note', 'account'].forEach(key => { if(key in r) out[key] = String(r[key]); });
  return out;
}
function cleanTransfer(t){
  return { id: cleanId(t.id), amount: Math.round(Number(t.amount)), from: String(t.from), to: String(t.to), date: String(t.date), note: String(t.note || '') };
}

// Validate a parsed backup file. Returns { data } (migrated to the current
// version) or { error } with a message suitable for showing to the user.
function parseBackup(obj){
  if(!obj || typeof obj !== 'object' || Array.isArray(obj)) return { error: 'That file is not a Ledger backup.' };
  if(!Array.isArray(obj.transactions) || !Array.isArray(obj.goals)) return { error: 'That file is not a Ledger backup (no transactions or goals list).' };
  if(typeof obj.v === 'number' && obj.v > DATA_VERSION) return { error: 'This backup was made by a newer version of the app.' };
  const okTx = t => t && typeof t === 'object' && (t.type === 'income' || t.type === 'expense')
    && ISO_DATE.test(String(t.date)) && Number.isFinite(Number(t.amount));
  const okGoal = g => g && typeof g === 'object' && typeof g.name === 'string'
    && Number.isFinite(Number(g.target)) && Number.isFinite(Number(g.saved));
  const badTx = obj.transactions.findIndex(t => !okTx(t));
  if(badTx >= 0) return { error: `Transaction ${badTx + 1} in the file is invalid.` };
  const badGoal = obj.goals.findIndex(g => !okGoal(g));
  if(badGoal >= 0) return { error: `Goal ${badGoal + 1} in the file is invalid.` };
  const { data } = migrateData(obj);
  const recurring = (Array.isArray(data.recurring) ? data.recurring : [])
    .filter(r => isPlainObject(r) && Number.isFinite(Number(r.amount)))
    .map(cleanRecurring);
  const trash = (Array.isArray(data.trash) ? data.trash : [])
    .filter(t => okTx(t) && !Number.isNaN(Date.parse(t._deletedAt)))
    .map(t => ({ ...cleanTransaction(t), _deletedAt: new Date(t._deletedAt).toISOString() }));
  const transfers = (Array.isArray(data.transfers) ? data.transfers : [])
    .filter(t => isPlainObject(t) && Number(t.amount) > 0 && ISO_DATE.test(String(t.date)) && t.from && t.to && t.from !== t.to)
    .map(cleanTransfer);
  return { data: {
    v: DATA_VERSION,
    transactions: data.transactions.map(cleanTransaction),
    goals: data.goals.map(cleanGoal),
    settings: cleanSettings(data.settings),
    recurring,
    recurringGenerated: isPlainObject(data.recurringGenerated) ? data.recurringGenerated : {},
    trash,
    transfers
  } };
}

// Flat rows for spreadsheet exports, oldest first. A split entry becomes one row per
// category so that totals by category still add up in the spreadsheet.
function exportRows(transactions){
  return transactions.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).flatMap(t =>
    (t.splits && t.splits.length ? t.splits : [t]).map(p => ({
      date: t.date, type: t.type, category: p.category, amount: p.amount,
      note: t.note || '', account: t.account || '', tags: (t.tags || []).join(', ')
    }))
  );
}

// CSV of transactions with amounts in dollars. Fields are quoted, and cells
// starting with = + - @ are prefixed with ' so spreadsheets don't run them as formulas.
function transactionsToCSV(transactions){
  const cell = v => {
    let s = String(v);
    if(/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const rows = [['date', 'type', 'category', 'amount', 'note']];
  exportRows(transactions).forEach(r => {
    rows.push([r.date, r.type, r.category, (r.amount / 100).toFixed(2), r.note]);
  });
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Case-insensitive text match on note and category, plus exact type/category filters.
function filterTransactions(transactions, { query = '', type = 'all', category = 'all', dateFrom = '', dateTo = '', tag = '' } = {}){
  const q = String(query).trim().toLowerCase();
  const from = dateFrom || '';
  const to = dateTo || '';
  const t_tag = String(tag || '').trim().toLowerCase();
  const catsOf = t => t.splits && t.splits.length ? t.splits.map(p => p.category) : [t.category];
  return transactions.filter(t =>
    (type === 'all' || t.type === type) &&
    (category === 'all' || catsOf(t).includes(category)) &&
    (!from || String(t.date) >= from) &&
    (!to || String(t.date) <= to) &&
    (!q || String(t.note || '').toLowerCase().includes(q) || catsOf(t).some(c => String(c || '').toLowerCase().includes(q))) &&
    (!t_tag || (t.tags && t.tags.some(tg => tg.toLowerCase() === t_tag)))
  );
}

// Adds a transaction to a category -> cents map, one part per category when it is split.
function addByCategory(byCategory, t){
  const parts = t.splits && t.splits.length ? t.splits : [t];
  parts.forEach(p => { byCategory[p.category] = (byCategory[p.category] || 0) + p.amount; });
}

// Whether split parts add up to the entry total. diff is what is still unallocated.
function checkSplits(splits, total){
  const diff = total - splits.reduce((sum, p) => sum + p.amount, 0);
  return { ok: splits.length >= 2 && diff === 0, diff };
}

// Expenses for the current calendar month, grouped by category.
function currentMonthByCategory(transactions, now){
  const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const byCategory = {};
  transactions.forEach(t => {
    if(t.type === 'expense' && String(t.date).startsWith(prefix)){
      addByCategory(byCategory, t);
    }
  });
  return byCategory;
}

function previousMonthByCategory(transactions, now){
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prefix = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  const byCategory = {};
  transactions.forEach(t => {
    if(t.type === 'expense' && String(t.date).startsWith(prefix)){
      addByCategory(byCategory, t);
    }
  });
  return byCategory;
}

function sumTotals(transactions){
  let income = 0, expense = 0;
  const byCategory = {};
  transactions.forEach(t => {
    if(t.type === 'income') income += t.amount;
    else {
      expense += t.amount;
      addByCategory(byCategory, t);
    }
  });
  return { income, expense, balance: income - expense, byCategory };
}

// What each account holds at the end of `asOf`: its starting amount, plus income, minus
// expenses, plus or minus transfers. Entries without an account count toward `fallback`.
function accountBalances(names, { transactions = [], transfers = [], starts = {}, fallback, asOf }){
  const balances = Object.fromEntries(names.map(n => [n, starts[n] || 0]));
  const add = (name, cents) => { if(name in balances) balances[name] += cents; };
  transactions.filter(t => t.date <= asOf).forEach(t => add(t.account || fallback, t.type === 'income' ? t.amount : -t.amount));
  transfers.filter(t => t.date <= asOf).forEach(t => { add(t.from, -t.amount); add(t.to, t.amount); });
  return balances;
}

function sumDay(transactions, dateStr){
  let income = 0, expense = 0;
  transactions.forEach(tx => {
    if(tx.date !== dateStr) return;
    if(tx.type === 'income') income += tx.amount; else expense += tx.amount;
  });
  return { income, expense, net: income - expense };
}

// Expenses for the `months` consecutive calendar months ending with `now`'s month.
// Months with no expenses are included as 0 so gaps are visible on the chart.
function monthlyExpenseSeries(transactions, now, months = 6){
  const buckets = {};
  transactions.forEach(tx => {
    if(tx.type !== 'expense') return;
    const key = String(tx.date).slice(0, 7);
    buckets[key] = (buckets[key] || 0) + tx.amount;
  });
  const keys = [];
  for(let i = months - 1; i >= 0; i--){
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push({ d, key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` });
  }
  const spansYears = keys[0].d.getFullYear() !== keys[keys.length - 1].d.getFullYear();
  return keys.map(({ d, key }) => ({
    key,
    label: spansYears
      ? d.toLocaleString(undefined, { month: 'short', year: '2-digit' })
      : d.toLocaleString(undefined, { month: 'short' }),
    total: buckets[key] || 0
  }));
}

function monthlyIncomeExpenseSeries(transactions, now, months = 6){
  const inc = {}, exp = {};
  transactions.forEach(tx => {
    const key = String(tx.date).slice(0, 7);
    if(tx.type === 'income') inc[key] = (inc[key] || 0) + tx.amount;
    else exp[key] = (exp[key] || 0) + tx.amount;
  });
  const keys = [];
  for(let i = months - 1; i >= 0; i--){
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push({ d, key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` });
  }
  const spansYears = keys[0].d.getFullYear() !== keys[keys.length - 1].d.getFullYear();
  return keys.map(({ d, key }) => ({
    key,
    label: spansYears
      ? d.toLocaleString(undefined, { month: 'short', year: '2-digit' })
      : d.toLocaleString(undefined, { month: 'short' }),
    income: inc[key] || 0,
    expense: exp[key] || 0
  }));
}

function balanceOverTime(transactions, now, months = 6){
  const byMonth = {};
  transactions.forEach(tx => {
    const key = String(tx.date).slice(0, 7);
    if(!byMonth[key]) byMonth[key] = 0;
    byMonth[key] += tx.type === 'income' ? tx.amount : -tx.amount;
  });
  const keys = [];
  for(let i = months - 1; i >= 0; i--){
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push({ d, key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` });
  }
  const spansYears = keys[0].d.getFullYear() !== keys[keys.length - 1].d.getFullYear();
  let running = 0;
  transactions.forEach(tx => {
    const key = String(tx.date).slice(0, 7);
    if(key < keys[0].key) running += tx.type === 'income' ? tx.amount : -tx.amount;
  });
  return keys.map(({ d, key }) => {
    running += byMonth[key] || 0;
    return {
      key,
      label: spansYears
        ? d.toLocaleString(undefined, { month: 'short', year: '2-digit' })
        : d.toLocaleString(undefined, { month: 'short' }),
      balance: running
    };
  });
}

function mergeCats(builtIn, custom){
  if(!custom || !custom.length) return builtIn;
  return [...builtIn, ...custom.filter(c => !builtIn.includes(c))];
}

function parseISO(iso){
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d, n){ return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

// Dates (YYYY-MM-DD, inclusive range) on which a recurring entry falls.
// Biweekly counts 14-day steps from startDate, so it stays every other week
// across month boundaries. Nothing falls before startDate or activeFrom.
function recurringDates(r, from, to){
  const out = [];
  const clampedDay = (y, m) => localISO(new Date(y, m, Math.min(r.dayOfMonth || 1, new Date(y, m + 1, 0).getDate())));
  const start = [from, r.startDate, r.activeFrom].filter(Boolean).sort().pop();
  const first = parseISO(start);
  const last = parseISO(to);
  if(r.frequency === 'weekly' || r.frequency === 'biweekly'){
    const step = r.frequency === 'weekly' ? 7 : 14;
    let d = r.frequency === 'biweekly' && r.startDate
      ? parseISO(r.startDate)
      : addDays(first, ((r.dayOfWeek ?? 1) - first.getDay() + 7) % 7);
    for(; d <= last; d = addDays(d, step)) if(d >= first) out.push(localISO(d));
  } else if(r.frequency === 'yearly'){
    for(let y = first.getFullYear(); y <= last.getFullYear(); y++) out.push(clampedDay(y, (r.monthOfYear || 1) - 1));
  } else {
    for(let d = new Date(first.getFullYear(), first.getMonth(), 1); d <= last; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)){
      out.push(clampedDay(d.getFullYear(), d.getMonth()));
    }
  }
  return out.filter(iso => iso >= start && iso <= to);
}

function isMonthly(r){ return !['weekly', 'biweekly', 'yearly'].includes(r.frequency); }
function recurringKey(r, date){ return `${r.id}:${isMonthly(r) ? date.slice(0, 7) : date}`; }

// Monthly entries are created for the whole current month up front. Other
// frequencies are created once their date arrives, including any dates missed
// while the app wasn't opened.
function generateRecurringEntries(recurring, recurringGenerated, now, idFn){
  const entries = [];
  const generated = {};
  const today = localISO(now);
  const monthStart = localISO(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = localISO(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  (recurring || []).forEach(r => {
    const dates = isMonthly(r)
      ? recurringDates({ dayOfMonth: r.dayOfMonth }, monthStart, monthEnd)
      : recurringDates(r, r.startDate || r.activeFrom || today, today);
    dates.forEach(date => {
      const key = recurringKey(r, date);
      if(recurringGenerated[key]) return;
      entries.push({
        id: idFn(key), type: r.type, amount: r.amount, category: r.category,
        date, note: r.note ? `${r.note} (recurring)` : '(recurring)',
        ...(r.account ? { account: r.account } : {})
      });
      generated[key] = true;
    });
  });
  return { entries, generated };
}

// First upcoming date that hasn't been turned into a transaction yet.
function nextRecurringDate(r, now, recurringGenerated = {}){
  const from = isMonthly(r) ? new Date(now.getFullYear(), now.getMonth(), 1) : now;
  const to = new Date(now.getFullYear() + 2, now.getMonth(), 1);
  return recurringDates(r, localISO(from), localISO(to)).find(d => !recurringGenerated[recurringKey(r, d)]) || null;
}

// Defined per theme in style.css. The first eight are ordered so that neighbours stay
// apart for colour-blind readers; the rest are tints for people with many categories.
const CAT_COLORS = Array.from({ length: 14 }, (_, i) => `var(--cat-${i + 1})`);
const catColorCache = new Map();
function categoryColor(cat){
  if(catColorCache.has(cat)) return catColorCache.get(cat);
  const color = CAT_COLORS[catColorCache.size % CAT_COLORS.length];
  catColorCache.set(cat, color);
  return color;
}

function isOverBudget(spent, budget){
  return budget > 0 && spent > budget;
}

function dateRange(range, now){
  const y = now.getFullYear(), m = now.getMonth();
  if(range === 'month'){
    return { from: `${y}-${String(m + 1).padStart(2, '0')}-01`, to: localISO(now) };
  }
  if(range === 'lastmonth'){
    const first = new Date(y, m - 1, 1);
    const last = new Date(y, m, 0);
    return { from: localISO(first), to: localISO(last) };
  }
  if(range === 'quarter'){
    const qStart = new Date(y, Math.floor(m / 3) * 3, 1);
    return { from: localISO(qStart), to: localISO(now) };
  }
  if(range === 'year'){
    return { from: `${y}-01-01`, to: localISO(now) };
  }
  return { from: '', to: '' };
}

const DAY_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// Expense total for each of the `days` days ending with `now`, oldest first.
function dailyExpenseSeries(transactions, now, days = 91){
  const totals = {};
  transactions.forEach(t => { if(t.type === 'expense') totals[t.date] = (totals[t.date] || 0) + t.amount; });
  return Array.from({ length: days }, (_, i) => {
    const date = localISO(addDays(now, i - days + 1));
    return { date, total: totals[date] || 0 };
  });
}

// Monthly spend for the biggest categories; the rest is folded into one series.
const REST_LABEL = 'Everything else';
function monthlyCategorySeries(transactions, now, months = 6, top = 6){
  const cols = monthlyExpenseSeries(transactions, now, months);
  const byMonth = Object.fromEntries(cols.map(c => [c.key, {}]));
  const totals = {};
  transactions.forEach(t => {
    const month = byMonth[String(t.date).slice(0, 7)];
    if(t.type !== 'expense' || !month) return;
    addByCategory(month, t);
    addByCategory(totals, t);
  });
  const ranked = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
  const rest = ranked.slice(top);
  const series = ranked.slice(0, top).map(cat => ({ cat, values: cols.map(c => byMonth[c.key][cat] || 0) }));
  if(rest.length) series.push({ cat: REST_LABEL, values: cols.map(c => rest.reduce((sum, cat) => sum + (byMonth[c.key][cat] || 0), 0)) });
  return { cols, series };
}

if(typeof module !== 'undefined' && module.exports){
  module.exports = { DATA_VERSION, CURRENCIES, DEFAULT_CURRENCY, CAT_COLORS, DAY_NAMES, MONTH_NAMES, toCents, amountError, formatMoney, formatMoneyCompact, localISO, escapeHtml, migrateData, normalizeState, parseBackup, transactionsToCSV, filterTransactions, accountBalances, currentMonthByCategory, previousMonthByCategory, sumTotals, sumDay, monthlyExpenseSeries, monthlyIncomeExpenseSeries, balanceOverTime, mergeCats, generateRecurringEntries, isOverBudget, dateRange, categoryColor, dailyExpenseSeries, monthlyCategorySeries, REST_LABEL, recurringDates, nextRecurringDate, checkSplits, exportRows };
}
