// Transactions tab: ledger rendering, inline edit, filters, settings,
// budgets, recurring, and backup.
// Globals used: state, editingId, txType, txFilter, backupStatus,
//   pendingFocus, escapeHtml, fmt, formatMoney, formatMoneyCompact,
//   userCurrency, toCents, amountError, filterTransactions, sumTotals,
//   transactionsToCSV, CURRENCIES, DATA_VERSION, EXPENSE_CATS, INCOME_CATS,
//   expenseCats, incomeCats, todayISO, uid, save, render, addTransaction,
//   validateFields, clearFields, hideToast, showUndoToast, generateRecurring,
//   currentUser, monthKey.

let editingId = null;
let editingRecurringId = null;
let editingTransferId = null;
// Number of split rows shown in the new-entry and edit forms; 0 means not split.
let splitCount = 0;
let editSplitCount = 0;
const EDIT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';

function renderLedgerLine(tx){
  if(tx.id === editingId) return renderEditForm(tx);
  const label = escapeHtml(tx.note || tx.category);
  const kind = tx.type === 'expense' ? 'expense' : 'income';
  const sign = tx.type === 'expense' ? '-' : '+';
  const foreign = tx.currency && tx.currency !== userCurrency() && tx.originalAmount;
  const amtText = foreign
    ? `${sign}${formatMoney(tx.originalAmount, tx.currency)} <span class="equiv">(${fmt(tx.amount)})</span>`
    : `${sign}${fmt(tx.amount)}`;
  const tagHtml = tx.tags && tx.tags.length ? tx.tags.map(t => `<span class="tx-tag">#${escapeHtml(t)}</span>`).join('') : '';
  const acctHtml = tx.account ? `<span class="tx-tag acct-tag">${escapeHtml(tx.account)}</span>` : '';
  const splitHtml = tx.splits && tx.splits.length
    ? `<div class="split-tags">${tx.splits.map(s => `<span class="cat-tag split-tag">${escapeHtml(s.category)}: ${fmt(s.amount)}</span>`).join('')}</div>`
    : '';
  return `
    <div class="ledger-line">
      <div class="info">
        <span class="desc">${label}</span>
        ${tx.splits && tx.splits.length ? '<span class="cat-tag split-badge">Split</span>' : `<span class="cat-tag">${escapeHtml(tx.category)}</span>`}
        ${acctHtml}${tagHtml}
        ${splitHtml}
      </div>
      <div class="right">
        <span class="amt ${tx.type}">${amtText}</span>
        <button type="button" class="del edit" data-edit="${tx.id}" aria-label="Edit ${label} entry, ${kind} of ${fmt(tx.amount)}">${EDIT_ICON}</button>
        <button type="button" class="del" data-del="${tx.id}" aria-label="Delete ${label} entry, ${kind} of ${fmt(tx.amount)}"><span aria-hidden="true">✕</span></button>
      </div>
    </div>
  `;
}

function categoryOptions(type, selected){
  const cats = type === 'income' ? incomeCats() : expenseCats();
  const list = cats.includes(selected) || !selected ? cats : [selected, ...cats];
  return list.map(c => `<option value="${escapeHtml(c)}"${c === selected ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
}

function renderSplitPanel(prefix, count, splits = []){
  if(!count) return '';
  const cats = expenseCats();
  return `
    <fieldset class="split-panel" id="${prefix}-split-panel">
      <legend>Split across categories</legend>
      ${Array.from({ length: count }, (_, i) => `
      <div class="split-row">
        <select id="${prefix}-split-cat-${i}" class="split-cat" aria-label="Category for part ${i + 1}">${categoryOptions('expense', splits[i] ? splits[i].category : cats[i % cats.length])}</select>
        <input type="number" id="${prefix}-split-amt-${i}" class="split-amt" step="0.01" min="0" placeholder="0.00" inputmode="decimal" aria-label="Amount for part ${i + 1}" value="${splits[i] ? (splits[i].amount / 100).toFixed(2) : ''}">
      </div>`).join('')}
      <button type="button" class="link-btn" data-split-more="${prefix}">+ Add another category</button>
      <div class="split-total" id="${prefix}-split-total" role="status"></div>
    </fieldset>`;
}
// Rows left blank are ignored.
function readSplits(prefix){
  return Array.from(document.querySelectorAll(`#${prefix}-split-panel .split-row`))
    .map(row => ({ category: row.querySelector('.split-cat').value, amount: toCents(row.querySelector('.split-amt').value) }))
    .filter(p => p.amount > 0);
}
// Entry total in the user's own currency, which is what the parts must add up to.
function formTotal(prefix){
  const foreign = document.getElementById(`${prefix}-currency`).value !== userCurrency();
  return toCents(document.getElementById(`${prefix}-${foreign ? 'equiv' : 'amount'}`).value) || 0;
}
function updateSplitTotal(prefix){
  const el = document.getElementById(`${prefix}-split-total`);
  if(!el) return true;
  const splits = readSplits(prefix);
  const { ok, diff } = checkSplits(splits, formTotal(prefix));
  el.textContent = ok ? 'Parts add up to the total.'
    : diff > 0 ? `${fmt(diff)} left to allocate.`
    : diff < 0 ? `${fmt(-diff)} over the total.`
    : 'Enter an amount for at least two categories.';
  el.classList.toggle('match', ok);
  el.classList.toggle('over', diff < 0);
  return ok;
}
function splitsValid(prefix){
  if(updateSplitTotal(prefix)) return true;
  document.getElementById(`${prefix}-split-total`).classList.add('over');
  document.getElementById(`${prefix}-split-amt-0`).focus();
  return false;
}
function clearSplitFields(prefix){
  clearFields(Array.from(document.querySelectorAll(`#${prefix}-split-panel [id]`)).map(el => el.id));
}

function renderEditForm(tx){
  const foreign = tx.currency && tx.currency !== userCurrency();
  const editAmt = foreign ? (tx.originalAmount / 100).toFixed(2) : (tx.amount / 100).toFixed(2);
  return `
    <form class="ledger-line editing${editSplitCount ? ' entry-split' : ''}" id="edit-form" data-edit-form="${tx.id}" aria-label="Edit entry" novalidate>
      <div class="form-row">
        <div class="field">
          <label for="edit-type">Type</label>
          <select id="edit-type">
            <option value="expense"${tx.type === 'expense' ? ' selected' : ''}>Expense</option>
            <option value="income"${tx.type === 'income' ? ' selected' : ''}>Income</option>
          </select>
        </div>
        <div class="field">
          <label for="edit-amount">Amount</label>
          <input type="number" id="edit-amount" step="0.01" min="0" inputmode="decimal" value="${editAmt}">
        </div>
        <div class="field" style="flex: 0 0 80px;">
          <label for="edit-currency">Currency</label>
          <select id="edit-currency">${CURRENCIES.map(c => `<option value="${c}"${c === (tx.currency || userCurrency()) ? ' selected' : ''}>${c}</option>`).join('')}</select>
        </div>
        <div class="field cat-field">
          <label for="edit-category">Category</label>
          <select id="edit-category">${categoryOptions(tx.type, tx.category)}</select>
        </div>
        <div class="field">
          <label for="edit-date">Date</label>
          <input type="date" id="edit-date" value="${tx.date}">
        </div>
        <div class="field" style="flex: 0 0 120px;">
          <label for="edit-account">Account</label>
          <select id="edit-account">${accountOptions(accountOf(tx))}</select>
        </div>
      </div>
      <div class="form-row edit-equiv-row"${foreign ? '' : ' style="display:none;"'}>
        <div class="field">
          <label for="edit-equiv">Equivalent in ${userCurrency()}</label>
          <input type="number" id="edit-equiv" step="0.01" min="0" inputmode="decimal" value="${foreign ? (tx.amount / 100).toFixed(2) : ''}">
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex: 2;">
          <label for="edit-note">Note (optional)</label>
          <input type="text" id="edit-note" value="${escapeHtml(tx.note || '')}">
        </div>
        <div class="field" style="flex: 1;">
          <label for="edit-tags">Tags</label>
          <input type="text" id="edit-tags" value="${tx.tags ? escapeHtml(tx.tags.map(t => '#' + t).join(' ')) : ''}">
        </div>
      </div>
      <div class="split-zone">
        ${renderSplitPanel('edit', editSplitCount, tx.splits)}
        <button type="button" class="link-btn" data-split-toggle="edit">${editSplitCount ? 'Use a single category' : 'Split across categories'}</button>
      </div>
      <div class="edit-actions">
        <button type="submit" class="btn">Save</button>
        <button type="button" class="btn ghost" id="edit-cancel">Cancel</button>
      </div>
    </form>
  `;
}

const EDIT_FIELDS = ['edit-type', 'edit-amount', 'edit-currency', 'edit-equiv', 'edit-category', 'edit-date', 'edit-note', 'edit-tags', 'edit-account'];
function startEdit(id){
  clearFields(EDIT_FIELDS);
  clearSplitFields('edit');
  const tx = state.transactions.find(t => t.id === id);
  editSplitCount = tx && tx.splits ? tx.splits.length : 0;
  editingId = id;
  pendingFocus = '#edit-amount';
  render();
}
function stopEdit(){
  const id = editingId;
  clearFields(EDIT_FIELDS);
  clearSplitFields('edit');
  editingId = null;
  pendingFocus = id ? `[data-edit="${CSS.escape(id)}"]` : null;
  render();
}
function saveEdit(){
  const tx = state.transactions.find(t => t.id === editingId);
  if(!tx){ stopEdit(); return; }
  const amountEl = document.getElementById('edit-amount');
  const dateEl = document.getElementById('edit-date');
  const curSel = document.getElementById('edit-currency');
  const equivEl = document.getElementById('edit-equiv');
  const isForeign = curSel && curSel.value !== userCurrency();
  const checks = [
    [amountEl, amountError(amountEl.value)],
    [dateEl, /^\d{4}-\d{2}-\d{2}$/.test(dateEl.value) ? '' : 'Choose a date.']
  ];
  if(isForeign) checks.push([equivEl, amountError(equivEl.value, 'Enter the equivalent amount.')]);
  if(!validateFields(checks)) return;
  const type = document.getElementById('edit-type').value === 'income' ? 'income' : 'expense';
  const split = editSplitCount > 0 && type === 'expense';
  if(split && !splitsValid('edit')) return;
  tx.type = type;
  if(isForeign){
    tx.originalAmount = toCents(amountEl.value);
    tx.currency = curSel.value;
    tx.amount = toCents(equivEl.value);
  } else {
    tx.amount = toCents(amountEl.value);
    delete tx.originalAmount;
    delete tx.currency;
  }
  if(split){
    tx.splits = readSplits('edit');
    tx.category = tx.splits[0].category;
  } else {
    tx.category = document.getElementById('edit-category').value;
    delete tx.splits;
  }
  tx.date = dateEl.value;
  tx.note = document.getElementById('edit-note').value.trim();
  tx.account = (document.getElementById('edit-account') || {}).value || accounts()[0];
  const editTagsRaw = (document.getElementById('edit-tags') || {}).value || '';
  const editTags = editTagsRaw.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean);
  if(editTags.length) tx.tags = editTags; else delete tx.tags;
  save();
  stopEdit();
}

const FREQUENCIES = { monthly: 'Monthly', weekly: 'Weekly', biweekly: 'Every 2 weeks', yearly: 'Yearly' };
// CSS shows only the fields that apply to the selected frequency (.schedule in style.css).
function renderScheduleFields(prefix, r = {}){
  const opts = (pairs, selected) => pairs.map(([v, label]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${label}</option>`).join('');
  return `
    <div class="schedule">
      <div class="field">
        <label for="${prefix}-frequency">Repeats</label>
        <select id="${prefix}-frequency">${opts(Object.entries(FREQUENCIES), FREQUENCIES[r.frequency] ? r.frequency : 'monthly')}</select>
      </div>
      <div class="field sched-month">
        <label for="${prefix}-month">Month</label>
        <select id="${prefix}-month">${opts(MONTH_NAMES.map((m, i) => [i + 1, m]), r.monthOfYear || new Date().getMonth() + 1)}</select>
      </div>
      <div class="field sched-day">
        <label for="${prefix}-day">Day of month</label>
        <input type="number" id="${prefix}-day" min="1" max="31" value="${r.dayOfMonth || 1}">
      </div>
      <div class="field sched-dow">
        <label for="${prefix}-dow">Day of week</label>
        <select id="${prefix}-dow">${opts(DAY_NAMES.map((d, i) => [i, d]), r.dayOfWeek ?? 1)}</select>
      </div>
      <div class="field sched-start">
        <label for="${prefix}-start">First date</label>
        <input type="date" id="${prefix}-start" value="${escapeHtml(r.startDate || todayISO())}">
      </div>
    </div>`;
}
function readSchedule(prefix){
  const val = name => document.getElementById(`${prefix}-${name}`).value;
  const frequency = val('frequency');
  const dayOfMonth = Math.max(1, Math.min(31, parseInt(val('day'), 10) || 1));
  if(frequency === 'weekly') return { frequency, dayOfWeek: Number(val('dow')) };
  if(frequency === 'biweekly') return { frequency, startDate: val('start') || todayISO() };
  if(frequency === 'yearly') return { frequency, dayOfMonth, monthOfYear: Number(val('month')) };
  return { frequency, dayOfMonth };
}
function describeSchedule(r){
  if(r.frequency === 'weekly') return `Every ${DAY_NAMES[r.dayOfWeek ?? 1]}`;
  if(r.frequency === 'biweekly') return `Every other ${DAY_NAMES[parseISO(r.startDate || todayISO()).getDay()]}`;
  if(r.frequency === 'yearly') return `Yearly, ${MONTH_NAMES[(r.monthOfYear || 1) - 1]} ${r.dayOfMonth || 1}`;
  return `Monthly, day ${r.dayOfMonth || 1}`;
}

function renderRecurringEditForm(r){
  const cats = r.type === 'income' ? incomeCats() : expenseCats();
  const catOpts = cats.map(c => `<option value="${escapeHtml(c)}"${c === r.category ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
  return `
    <form class="ledger-line editing" id="rec-edit-form">
      <div class="form-row">
        <div class="field" style="flex: 0 0 110px;">
          <label for="rec-edit-type">Type</label>
          <select id="rec-edit-type">
            <option value="expense"${r.type==='expense'?' selected':''}>Expense</option>
            <option value="income"${r.type==='income'?' selected':''}>Income</option>
          </select>
        </div>
        <div class="field">
          <label for="rec-edit-amount">Amount</label>
          <input type="number" id="rec-edit-amount" step="0.01" min="0" value="${(r.amount/100).toFixed(2)}" inputmode="decimal">
        </div>
        <div class="field">
          <label for="rec-edit-category">Category</label>
          <select id="rec-edit-category">${catOpts}</select>
        </div>
      </div>
      ${renderScheduleFields('rec-edit', r)}
      <div class="form-row">
        <div class="field">
          <label for="rec-edit-account">Account</label>
          <select id="rec-edit-account">${accountOptions(accountOf(r))}</select>
        </div>
        <div class="field" style="flex: 3;">
          <label for="rec-edit-note">Note (optional)</label>
          <input type="text" id="rec-edit-note" value="${escapeHtml(r.note || '')}">
        </div>
      </div>
      <div class="edit-actions">
        <button type="submit" class="btn">Save</button>
        <button type="button" class="btn ghost" id="rec-edit-cancel">Cancel</button>
      </div>
    </form>
  `;
}

// Drafts are kept by field id, so a form left open would fill in the next one.
const REC_EDIT_FIELDS = ['type', 'amount', 'category', 'account', 'note', 'frequency', 'month', 'day', 'dow', 'start'].map(f => 'rec-edit-' + f);
function startRecurringEdit(id){
  clearFields(REC_EDIT_FIELDS);
  editingRecurringId = id;
  pendingFocus = '#rec-edit-amount';
  render();
}
function stopRecurringEdit(){
  clearFields(REC_EDIT_FIELDS);
  const id = editingRecurringId;
  editingRecurringId = null;
  pendingFocus = id ? `[data-edit-recurring="${CSS.escape(id)}"]` : null;
  render();
}
function saveRecurringEdit(){
  const r = (state.recurring || []).find(x => x.id === editingRecurringId);
  if(!r){ stopRecurringEdit(); return; }
  const amountEl = document.getElementById('rec-edit-amount');
  if(!validateFields([[amountEl, amountError(amountEl.value)]])) return;
  r.type = document.getElementById('rec-edit-type').value === 'income' ? 'income' : 'expense';
  r.amount = toCents(amountEl.value);
  r.category = document.getElementById('rec-edit-category').value;
  const next = readSchedule('rec-edit');
  // A changed schedule applies from today on, so past dates aren't filled in twice.
  if(Object.keys(next).some(k => next[k] !== (r[k] ?? (k === 'frequency' ? 'monthly' : undefined)))){
    ['dayOfMonth', 'dayOfWeek', 'monthOfYear', 'startDate'].forEach(k => delete r[k]);
    Object.assign(r, next, { activeFrom: todayISO() });
  }
  r.note = document.getElementById('rec-edit-note').value.trim();
  r.account = document.getElementById('rec-edit-account').value;
  save();
  generateRecurring();
  stopRecurringEdit();
}

const TRANSFERS_SHOWN = 10;
function renderTransferFields(prefix, t){
  return `
      <div class="form-row">
        <div class="field">
          <label for="${prefix}-amount">Amount</label>
          <input type="number" id="${prefix}-amount" placeholder="0.00" min="0" step="0.01" inputmode="decimal" value="${t.amount ? (t.amount / 100).toFixed(2) : ''}">
        </div>
        <div class="field">
          <label for="${prefix}-from">From</label>
          <select id="${prefix}-from">${accountOptions(t.from)}</select>
        </div>
        <div class="field">
          <label for="${prefix}-to">To</label>
          <select id="${prefix}-to">${accountOptions(t.to)}</select>
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="${prefix}-date">Date</label>
          <input type="date" id="${prefix}-date" value="${escapeHtml(t.date)}">
        </div>
        <div class="field" style="flex: 2;">
          <label for="${prefix}-note">Note (optional)</label>
          <input type="text" id="${prefix}-note" placeholder="e.g. credit card payment" value="${escapeHtml(t.note || '')}">
        </div>
      </div>`;
}
function renderTransfers(){
  const list = state.transfers.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const older = list.slice(TRANSFERS_SHOWN);
  const line = t => t.id === editingTransferId ? `
    <form class="ledger-line editing" id="transfer-edit-form">
      ${renderTransferFields('transfer-edit', t)}
      <div class="edit-actions">
        <button type="submit" class="btn">Save</button>
        <button type="button" class="btn ghost" id="transfer-edit-cancel">Cancel</button>
      </div>
    </form>` : `
    <div class="ledger-line">
      <div class="info">
        <span class="desc">${escapeHtml(t.from)} to ${escapeHtml(t.to)}</span>
        <span class="cat-tag">${escapeHtml(t.date)}</span>
        ${t.note ? `<span class="cat-tag">${escapeHtml(t.note)}</span>` : ''}
      </div>
      <div class="right">
        <span class="amt">${fmt(t.amount)}</span>
        <button type="button" class="del edit" data-edit-transfer="${escapeHtml(t.id)}" aria-label="Edit transfer of ${fmt(t.amount)} from ${escapeHtml(t.from)} to ${escapeHtml(t.to)}">${EDIT_ICON}</button>
        <button type="button" class="del" data-del-transfer="${escapeHtml(t.id)}" aria-label="Delete transfer of ${fmt(t.amount)} from ${escapeHtml(t.from)} to ${escapeHtml(t.to)}"><span aria-hidden="true">✕</span></button>
      </div>
    </div>`;
  return `
    <div class="card">
      <h2>Transfers</h2>
      <p class="card-help">Move money between your accounts. Record credit card payments here, so the spending isn't counted twice.</p>
      ${renderTransferFields('transfer', { from: accounts()[0], to: accounts()[1], date: todayISO() })}
      <button type="button" class="btn" id="add-transfer-btn">Add transfer</button>
      ${list.slice(0, TRANSFERS_SHOWN).map(line).join('')}
      ${older.length ? `<details${older.some(t => t.id === editingTransferId) ? ' open' : ''}><summary>${older.length} older transfers</summary>${older.map(line).join('')}</details>` : ''}
    </div>`;
}
// Returns the form's values, or null after showing what needs fixing.
function readTransfer(prefix){
  const el = name => document.getElementById(`${prefix}-${name}`);
  const from = el('from').value, to = el('to').value;
  if(!validateFields([
    [el('amount'), amountError(el('amount').value)],
    [el('to'), from === to ? 'Choose two different accounts.' : ''],
    [el('date'), el('date').value ? '' : 'Choose a date.']
  ])) return null;
  return { amount: toCents(el('amount').value), from, to, date: el('date').value, note: el('note').value.trim() };
}
function addTransfer(){
  const values = readTransfer('transfer');
  if(!values) return;
  state.transfers.push({ id: uid(), ...values });
  clearFields(['transfer-amount', 'transfer-note']);
  save(); render();
}
const TRANSFER_EDIT_FIELDS = ['amount', 'from', 'to', 'date', 'note'].map(f => 'transfer-edit-' + f);
function startTransferEdit(id){
  clearFields(TRANSFER_EDIT_FIELDS);
  editingTransferId = id;
  pendingFocus = '#transfer-edit-amount';
  render();
}
function stopTransferEdit(){
  clearFields(TRANSFER_EDIT_FIELDS);
  const id = editingTransferId;
  editingTransferId = null;
  render();
  const btn = document.querySelector(`[data-edit-transfer="${CSS.escape(id)}"]`);
  if(!btn) return;
  const older = btn.closest('details');
  if(older) older.open = true;
  btn.focus();
}
function saveTransferEdit(){
  const t = state.transfers.find(x => x.id === editingTransferId);
  if(!t){ stopTransferEdit(); return; }
  const values = readTransfer('transfer-edit');
  if(!values) return;
  Object.assign(t, values);
  save();
  stopTransferEdit();
}
function deleteTransfer(id){
  const idx = state.transfers.findIndex(t => t.id === id);
  if(idx < 0) return;
  const [item] = state.transfers.splice(idx, 1);
  save(); render();
  showUndoToast(`Deleted transfer from ${item.from} to ${item.to}.`, () => {
    state.transfers.splice(Math.min(idx, state.transfers.length), 0, item);
    save(); render();
  });
}

function renderRecurringPreview(){
  if(!state.recurring || !state.recurring.length) return '';
  const now = new Date();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const monthLabel = nextMonth.toLocaleString(undefined, { month: 'long', year: 'numeric' });
  const from = localISO(nextMonth);
  const to = localISO(new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0));
  const entries = state.recurring
    .flatMap(r => recurringDates(r, from, to).map(previewDate => ({ ...r, previewDate })))
    .sort((a, b) => a.previewDate < b.previewDate ? -1 : 1);
  if(!entries.length) return '';
  const total = entries.reduce((s, r) => s + (r.type === 'expense' ? -r.amount : r.amount), 0);
  return `
    <div class="card">
      <h2>Next month preview</h2>
      <p class="card-help">These entries will be auto-generated for ${monthLabel}.</p>
      <div class="recurring-list">
        ${entries.map(r => `
          <div class="ledger-line">
            <div class="info">
              <span class="desc">${escapeHtml(r.note || r.category)}</span>
              <span class="cat-tag">${escapeHtml(r.category)}</span>
              <span class="cat-tag">${r.previewDate}</span>
            </div>
            <div class="right">
              <span class="amt ${r.type}">${r.type==='expense'?'-':'+'}${fmt(r.amount)}</span>
            </div>
          </div>
        `).join('')}
      </div>
      <div class="preview-total" style="text-align:right;padding:8px 0;font-weight:600;">
        Net impact: <span class="${total > 0 ? 'net-positive' : total < 0 ? 'net-negative' : ''}">${total > 0 ? '+' : total < 0 ? '-' : ''}${fmt(Math.abs(total))}</span>
      </div>
    </div>
  `;
}

let txFilter = { query: '', type: 'all', category: 'all', dateFrom: '', dateTo: '', tag: '' };
function isFiltering(){ return !!txFilter.query.trim() || txFilter.type !== 'all' || txFilter.category !== 'all' || !!txFilter.dateFrom || !!txFilter.dateTo || !!txFilter.tag; }

function renderTransactions(t){
  const cats = txType === 'income' ? incomeCats() : expenseCats();
  const catOptions = cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  const budgets = (state.settings && state.settings.budgets) || {};

  const filtered = filterTransactions(state.transactions, txFilter);
  const filtering = isFiltering();
  const sorted = filtered.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const grouped = {};
  sorted.forEach(tx => {
    const mk = monthKey(tx.date);
    grouped[mk] = grouped[mk] || [];
    grouped[mk].push(tx);
  });
  const shownTotals = sumTotals(filtered);

  const emptyMsg = !state.transactions.length
    ? 'No entries yet. Log your first transaction above.'
    : 'No entries match these filters.';
  const lines = Object.keys(grouped).length ? Object.entries(grouped).map(([month, txs]) => `
    <div class="ledger-month">${month}</div>
    ${txs.map(renderLedgerLine).join('')}
  `).join('') : `<div class="empty">${emptyMsg}</div>`;

  const allCats = Array.from(new Set([...expenseCats(), ...incomeCats(), ...state.transactions.map(t => t.category)]));
  const filterBar = state.transactions.length ? `
    <div class="filter-bar" role="search" aria-label="Filter entries">
      <div class="field filter-query">
        <label for="filter-query">Search</label>
        <input type="search" id="filter-query" placeholder="Note or category" value="${escapeHtml(txFilter.query)}" autocomplete="off">
      </div>
      <div class="field">
        <label for="filter-type">Type</label>
        <select id="filter-type">
          <option value="all"${txFilter.type === 'all' ? ' selected' : ''}>All</option>
          <option value="expense"${txFilter.type === 'expense' ? ' selected' : ''}>Expenses</option>
          <option value="income"${txFilter.type === 'income' ? ' selected' : ''}>Income</option>
        </select>
      </div>
      <div class="field">
        <label for="filter-category">Category</label>
        <select id="filter-category">
          <option value="all">All</option>
          ${allCats.map(c => `<option value="${escapeHtml(c)}"${txFilter.category === c ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="filter-date-from">From</label>
        <input type="date" id="filter-date-from" value="${txFilter.dateFrom}">
      </div>
      <div class="field">
        <label for="filter-date-to">To</label>
        <input type="date" id="filter-date-to" value="${txFilter.dateTo}">
      </div>
      ${(function(){
        const allTags = Array.from(new Set(state.transactions.flatMap(t => t.tags || [])));
        return allTags.length ? `<div class="field"><label for="filter-tag">Tag</label><select id="filter-tag"><option value="">All</option>${allTags.map(t => `<option value="${escapeHtml(t)}"${txFilter.tag === t ? ' selected' : ''}>#${escapeHtml(t)}</option>`).join('')}</select></div>` : '';
      })()}
    </div>
    <div class="filter-summary" role="status" aria-live="polite">
      <span id="filter-count">${filtering ? `Showing ${filtered.length} of ${state.transactions.length} entries` : `${state.transactions.length} entries`}</span>
      ${filtering ? '<button type="button" class="link-btn" id="filter-clear">Clear filters</button>' : ''}
    </div>` : '';

  return `
    <div class="card${splitCount ? ' entry-split' : ''}">
      <h2>New entry</h2>
      <div class="form-row">
        <div class="field" style="flex: 0 0 160px;">
          <span class="field-label" id="tx-type-label">Type</span>
          <div class="toggle-group" role="group" aria-labelledby="tx-type-label">
            <button type="button" class="toggle-btn expense ${txType==='expense'?'active':''}" data-type="expense" aria-pressed="${txType==='expense'}">Expense</button>
            <button type="button" class="toggle-btn income ${txType==='income'?'active':''}" data-type="income" aria-pressed="${txType==='income'}">Income</button>
          </div>
        </div>
        <div class="field">
          <label for="tx-amount">Amount</label>
          <input type="number" id="tx-amount" step="0.01" min="0" placeholder="0.00" inputmode="decimal">
        </div>
        <div class="field" style="flex: 0 0 80px;">
          <label for="tx-currency">Currency</label>
          <select id="tx-currency">${CURRENCIES.map(c => `<option value="${c}"${c === userCurrency() ? ' selected' : ''}>${c}</option>`).join('')}</select>
        </div>
        <div class="field cat-field">
          <label for="tx-category">Category</label>
          <select id="tx-category">${catOptions}</select>
        </div>
        <div class="field">
          <label for="tx-date">Date</label>
          <input type="date" id="tx-date" value="${todayISO()}">
        </div>
        <div class="field" style="flex: 0 0 120px;">
          <label for="tx-account">Account</label>
          <select id="tx-account">${accountOptions()}</select>
        </div>
      </div>
      <div class="form-row tx-equiv-row" style="display:none;">
        <div class="field">
          <label for="tx-equiv">Equivalent in ${userCurrency()}</label>
          <input type="number" id="tx-equiv" step="0.01" min="0" placeholder="0.00" inputmode="decimal">
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex: 2;">
          <label for="tx-note">Note (optional)</label>
          <input type="text" id="tx-note" placeholder="e.g. groceries at the market" list="note-suggestions">
        </div>
        <div class="field" style="flex: 1;">
          <label for="tx-tags">Tags (optional)</label>
          <input type="text" id="tx-tags" placeholder="#trip #tax">
        </div>
      </div>
      ${renderSplitPanel('tx', splitCount)}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button class="btn" id="add-tx-btn">Add entry</button>
        <button class="btn ghost" id="save-template-btn" style="font-size:0.82rem;">Save as template</button>
        ${txType === 'expense' ? `<button type="button" class="link-btn" data-split-toggle="tx">${splitCount ? 'Use a single category' : 'Split across categories'}</button>` : ''}
      </div>
      ${(function(){
        const tpls = (state.settings && state.settings.templates) || [];
        if(!tpls.length) return '';
        return `<div class="template-chips" style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;">
          <span style="font-size:0.8rem;opacity:0.7;align-self:center;">Quick add:</span>
          ${tpls.map((tp, i) => `<button type="button" class="btn ghost template-chip" data-tpl-idx="${i}" style="font-size:0.8rem;padding:4px 10px;">${escapeHtml(tp.note || tp.category)} (${tp.type === 'expense' ? '-' : '+'}${fmt(tp.amount)})</button><button type="button" class="chip-remove" data-remove-tpl="${i}" aria-label="Remove template" style="margin-left:-4px;">✕</button>`).join('')}
        </div>`;
      })()}
    </div>
    <div class="card">
      <h2>Entries</h2>
      ${filterBar}
      ${lines}
      ${filtered.length ? `
      <div class="total-line">
        <span>${filtering ? 'Net of shown entries' : 'Net'}</span>
        <span>${fmt(shownTotals.balance)}</span>
      </div>` : ''}
    </div>
    ${(function(){
      const trash = state.trash || [];
      if(!trash.length) return '';
      return `<div class="card">
        <h2>Trash (${trash.length})</h2>
        <p class="card-help">Deleted entries are kept for 30 days. <button type="button" class="link-btn" id="empty-trash-btn">Empty trash</button></p>
        ${trash.slice().reverse().map(tx => {
          const sign = tx.type === 'expense' ? '-' : '+';
          return `<div class="ledger-line">
            <div class="info">
              <span class="desc">${escapeHtml(tx.note || tx.category)}</span>
              <span class="cat-tag">${escapeHtml(tx.category)}</span>
              <span style="font-size:0.75rem;opacity:0.6;">${tx.date}</span>
            </div>
            <div class="right">
              <span class="amt ${tx.type}">${sign}${fmt(tx.amount)}</span>
              <button type="button" class="btn ghost" data-restore="${tx.id}" style="font-size:0.75rem;padding:2px 8px;">Restore</button>
              <button type="button" class="del" data-perm-del="${tx.id}" aria-label="Permanently delete"><span aria-hidden="true">✕</span></button>
            </div>
          </div>`;
        }).join('')}
      </div>`;
    })()}
    ${renderTransfers()}
    <div class="card">
      <h2>Settings</h2>
      <div class="field settings-field">
        <label for="currency-select">Currency</label>
        <select id="currency-select">
          ${CURRENCIES.map(c => `<option value="${c}"${c === userCurrency() ? ' selected' : ''}>${c} (${formatMoney(123456, c)})</option>`).join('')}
        </select>
      </div>
      <div class="custom-cats-section">
        <h3>Custom categories</h3>
        <div class="custom-cats-row">
          <input type="text" id="new-expense-cat" placeholder="New expense category" maxlength="30">
          <button type="button" class="btn ghost" id="add-expense-cat-btn">Add</button>
        </div>
        ${((state.settings && state.settings.customExpenseCats) || []).length ? `
        <div class="custom-cat-tags">Expense: ${((state.settings && state.settings.customExpenseCats) || []).map(c =>
          `<span class="cat-chip">${escapeHtml(c)} <button type="button" class="chip-remove" data-remove-ecat="${escapeHtml(c)}" aria-label="Remove ${escapeHtml(c)}">✕</button></span>`
        ).join('')}</div>` : ''}
        <div class="custom-cats-row">
          <input type="text" id="new-income-cat" placeholder="New income category" maxlength="30">
          <button type="button" class="btn ghost" id="add-income-cat-btn">Add</button>
        </div>
        ${((state.settings && state.settings.customIncomeCats) || []).length ? `
        <div class="custom-cat-tags">Income: ${((state.settings && state.settings.customIncomeCats) || []).map(c =>
          `<span class="cat-chip">${escapeHtml(c)} <button type="button" class="chip-remove" data-remove-icat="${escapeHtml(c)}" aria-label="Remove ${escapeHtml(c)}">✕</button></span>`
        ).join('')}</div>` : ''}
      </div>
      <div class="custom-cats-section">
        <h3>Accounts</h3>
        <div class="custom-cats-row">
          <input type="text" id="new-account" placeholder="New account name" maxlength="30">
          <button type="button" class="btn ghost" id="add-account-btn">Add</button>
        </div>
        <div class="custom-cat-tags">${accounts().map(a =>
          `<span class="cat-chip">${escapeHtml(a)} <button type="button" class="chip-remove" data-remove-acct="${escapeHtml(a)}" aria-label="Remove ${escapeHtml(a)}">✕</button></span>`
        ).join('')}</div>
        <h3>Starting balances</h3>
        <p class="card-help">What each account held before your first entry. Use a minus sign for money you owe.</p>
        <div class="budget-grid">
          ${accountNames().map(a => {
            const start = ((state.settings && state.settings.accountStarts) || {})[a];
            return `
            <div class="budget-row">
              <label for="acct-start-${escapeHtml(a)}">${escapeHtml(a)}</label>
              <input type="number" id="acct-start-${escapeHtml(a)}" class="budget-input" data-acct-start="${escapeHtml(a)}" step="0.01" placeholder="0.00" value="${start ? (start / 100).toFixed(2) : ''}">
            </div>`;
          }).join('')}
        </div>
        <button type="button" class="btn ghost" id="save-starts-btn">Save starting balances</button>
      </div>
    </div>
    <div class="card">
      <h2>Monthly Budgets</h2>
      <p class="card-help">Set a monthly spending limit per category. Leave blank or 0 to remove.</p>
      <div class="budget-grid">
        ${expenseCats().map(cat => {
          const val = budgets[cat] ? (budgets[cat] / 100).toFixed(2) : '';
          return `
          <div class="budget-row">
            <label for="budget-${escapeHtml(cat)}">${escapeHtml(cat)}</label>
            <input type="number" id="budget-${escapeHtml(cat)}" class="budget-input" data-budget-cat="${escapeHtml(cat)}" min="0" step="0.01" placeholder="0.00" value="${val}">
          </div>`;
        }).join('')}
      </div>
      <button type="button" class="btn ghost" id="save-budgets-btn">Save budgets</button>
      <label class="toggle-row" style="margin-top:12px;display:flex;align-items:center;gap:8px;cursor:pointer;">
        <input type="checkbox" id="budget-carryover-toggle" ${(state.settings && state.settings.budgetCarryOver) ? 'checked' : ''}>
        <span>Carry over unspent budget to next month</span>
      </label>
      <label class="toggle-row" style="margin-top:8px;display:flex;align-items:center;gap:8px;cursor:pointer;">
        <input type="checkbox" id="bill-reminders-toggle" ${(state.settings && state.settings.billReminders) ? 'checked' : ''}>
        <span>Bill reminders (browser notifications for recurring entries due within 3 days)</span>
      </label>
    </div>
    <div class="card">
      <h2>Recurring Entries</h2>
      <p class="card-help">Monthly entries are added at the start of each month. Weekly, every-2-weeks and yearly entries are added on the day they fall.</p>
      <div class="recurring-form">
        <div class="filter-bar">
          <div class="field">
            <label for="rec-type">Type</label>
            <select id="rec-type">
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </div>
          <div class="field">
            <label for="rec-amount">Amount</label>
            <input type="number" id="rec-amount" placeholder="0.00" min="0" step="0.01">
          </div>
          <div class="field">
            <label for="rec-category">Category</label>
            <select id="rec-category">
              ${categoryOptions('expense')}
            </select>
          </div>
          <div class="field">
            <label for="rec-account">Account</label>
            <select id="rec-account">${accountOptions()}</select>
          </div>
        </div>
        ${renderScheduleFields('rec')}
        <div class="field" style="margin-bottom:8px">
          <label for="rec-note">Note (optional)</label>
          <input type="text" id="rec-note" placeholder="e.g. Monthly rent">
        </div>
        <button type="button" class="btn ghost" id="add-recurring-btn">Add recurring entry</button>
      </div>
      ${state.recurring && state.recurring.length ? `
      <div class="recurring-list">
        ${state.recurring.map(r => {
          if(r.id === editingRecurringId) return renderRecurringEditForm(r);
          const label = escapeHtml(r.note || r.category);
          const next = nextRecurringDate(r, new Date(), state.recurringGenerated);
          return `
          <div class="ledger-line">
            <div class="info">
              <span class="desc">${label}</span>
              <span class="cat-tag">${escapeHtml(r.category)}</span>
              <span class="cat-tag">${escapeHtml(describeSchedule(r))}</span>
              ${next ? `<span class="cat-tag next-occ">Next: ${parseISO(next).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>` : ''}
            </div>
            <div class="right">
              <span class="amt ${r.type}">${r.type==='expense'?'-':'+'}${fmt(r.amount)}</span>
              <button type="button" class="del edit" data-edit-recurring="${r.id}" aria-label="Edit recurring ${label}">${EDIT_ICON}</button>
              <button type="button" class="del" data-del-recurring="${r.id}" aria-label="Remove recurring ${label}"><span aria-hidden="true">✕</span></button>
            </div>
          </div>`;
        }).join('')}
      </div>` : ''}
    </div>
    ${renderRecurringPreview()}
    <datalist id="note-suggestions">${Array.from(new Set(state.transactions.map(t => t.note).filter(Boolean))).slice(0, 50).map(n => `<option value="${escapeHtml(n)}">`).join('')}</datalist>
    <div class="card">
      <h2>Backup</h2>
      <p class="card-help">Your data is stored in your account in the cloud, with a copy in this browser. A backup file gives you a copy of your own.</p>
      <div class="backup-actions">
        <button type="button" class="btn ghost" id="export-json-btn">Export backup (JSON)</button>
        <button type="button" class="btn ghost" id="export-csv-btn">Export transactions (CSV)</button>
        <button type="button" class="btn ghost" id="export-xlsx-btn">Export to Excel (.xlsx)</button>
        <button type="button" class="btn ghost" id="import-json-btn">Import backup</button>
        <input type="file" id="import-file" accept="application/json,.json" hidden>
      </div>
      <div class="backup-status" id="backup-status" role="status" aria-live="polite">${escapeHtml(backupStatus.msg)}</div>
    </div>
    ${demo ? '' : `<div class="card">
      <h2>Delete account</h2>
      <details class="delete-account">
        <summary>Delete my account and all my data</summary>
        <p>This deletes your sign-in, every transaction, goal, budget and setting, and the copy in this browser. <strong>It can't be undone.</strong> Export a backup first if you want to keep your data.</p>
        <form id="delete-account-form" class="form-row" novalidate>
          <div class="field">
            <label for="delete-confirm">Type DELETE to confirm</label>
            <input type="text" id="delete-confirm" autocomplete="off" autocapitalize="characters" spellcheck="false">
          </div>
          <button type="submit" class="btn danger" id="delete-account-btn">Delete my account</button>
        </form>
        <div class="delete-error" id="delete-error" role="alert"></div>
      </details>
    </div>`}
  `;
}

let backupStatus = { msg: '', isError: false };

function downloadFile(filename, text, type){
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function backupFilename(ext){
  const safeUser = String(currentUser).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 40) || 'user';
  return `ledger-${safeUser}-${todayISO()}.${ext}`;
}
function setBackupStatus(msg, isError){
  backupStatus = { msg, isError };
  const el = document.getElementById('backup-status');
  if(el){ el.textContent = msg; el.classList.toggle('error', isError); }
}

// SheetJS is only fetched when someone exports, so it adds nothing to page load.
// If the version changes, the integrity hash has to change with it.
let sheetJsPromise = null;
function loadSheetJS(){
  if(!sheetJsPromise){
    sheetJsPromise = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.mini.min.js';
      el.integrity = 'sha384-NG/W3xvO3ynQEcDQYIOcZTXRtwUs83cLv1FIl9PuqWPDuNhsMRF6wutlNLFwlb71';
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(window.XLSX);
      el.onerror = () => { sheetJsPromise = null; el.remove(); reject(new Error('SheetJS failed to load')); };
      document.head.appendChild(el);
    });
  }
  return sheetJsPromise;
}

function buildWorkbook(XLSX, transactions, currency, transfers = []){
  const symbol = new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find(p => p.type === 'currency').value;
  const money = cents => ({ t: 'n', v: cents / 100, z: `"${symbol}"#,##0.00` });
  // Excel stores dates as days since 1899-12-30.
  const date = iso => ({ t: 'n', v: Date.parse(iso + 'T00:00:00Z') / 86400000 + 25569, z: 'yyyy-mm-dd' });
  const sheet = (rows, widths) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map(wch => ({ wch }));
    ws['!autofilter'] = { ref: ws['!ref'] };
    return ws;
  };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Date', 'Type', 'Category', 'Amount', 'Note', 'Account', 'Tags'],
    ...exportRows(transactions).map(r => [date(r.date), r.type, r.category, money(r.amount), r.note, r.account, r.tags])
  ], [12, 10, 18, 14, 32, 16, 20]), 'Transactions');
  const byCategory = Object.entries(sumTotals(transactions).byCategory).sort((a, b) => b[1] - a[1]);
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Expense category', 'Total'],
    ...byCategory.map(([cat, cents]) => [cat, money(cents)])
  ], [20, 14]), 'By category');
  if(transfers.length) XLSX.utils.book_append_sheet(wb, sheet([
    ['Date', 'From', 'To', 'Amount', 'Note'],
    ...transfers.map(t => [date(t.date), t.from, t.to, money(t.amount), t.note])
  ], [12, 16, 16, 14, 32]), 'Transfers');
  return wb;
}

async function exportExcel(){
  setBackupStatus('Preparing the Excel file…', false);
  try{
    const XLSX = await loadSheetJS();
    XLSX.writeFile(buildWorkbook(XLSX, state.transactions.map(t => ({ ...t, account: accountOf(t) })), userCurrency(), state.transfers), backupFilename('xlsx'));
    setBackupStatus(`Exported ${state.transactions.length} transactions as Excel.`, false);
  }catch(e){
    setBackupStatus('Could not create the Excel file. Check your connection and try again, or use the CSV export.', true);
  }
}

async function importBackupFile(file){
  let parsed;
  try{
    parsed = JSON.parse(await file.text());
  }catch(e){
    setBackupStatus('That file is not valid JSON.', true);
    return;
  }
  const { data, error } = parseBackup(parsed);
  if(error){ setBackupStatus(error, true); return; }
  const hasData = state.transactions.length || state.goals.length;
  if(hasData && !window.confirm(
    `Replace your current ${state.transactions.length} transactions and ${state.goals.length} goals ` +
    `with the ${data.transactions.length} transactions and ${data.goals.length} goals in this file? This can't be undone.`
  )){
    setBackupStatus('Import cancelled.', false);
    return;
  }
  if(!data.settings.currency && state.settings && state.settings.currency) data.settings.currency = state.settings.currency;
  state = normalizeState(data);
  editingId = null;
  hideToast();
  backupStatus = { msg: `Imported ${data.transactions.length} transactions and ${data.goals.length} goals.`, isError: false };
  save();
  render();
}

function attachTransactionHandlers(t){
  // Transactions panel
  document.querySelectorAll('.toggle-btn[data-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      txType = btn.dataset.type;
      if(txType === 'income'){ clearSplitFields('tx'); splitCount = 0; }
      render();
    });
  });
  const txCurrencySel = document.getElementById('tx-currency');
  if(txCurrencySel){
    txCurrencySel.addEventListener('change', () => {
      const row = document.querySelector('.tx-equiv-row');
      if(row) row.style.display = txCurrencySel.value !== userCurrency() ? '' : 'none';
    });
  }
  const addTxBtn = document.getElementById('add-tx-btn');
  if(addTxBtn){
    addTxBtn.addEventListener('click', () => {
      const amountEl = document.getElementById('tx-amount');
      const curSel = document.getElementById('tx-currency');
      const equivEl = document.getElementById('tx-equiv');
      const isForeign = curSel && curSel.value !== userCurrency();
      const checks = [[amountEl, amountError(amountEl.value)]];
      if(isForeign) checks.push([equivEl, amountError(equivEl.value, 'Enter the equivalent amount.')]);
      if(!validateFields(checks)) return;
      if(splitCount && !splitsValid('tx')) return;
      const category = document.getElementById('tx-category').value;
      const date = document.getElementById('tx-date').value || todayISO();
      const note = document.getElementById('tx-note').value.trim();
      const tagsRaw = (document.getElementById('tx-tags') || {}).value || '';
      const tags = tagsRaw.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean);
      const account = (document.getElementById('tx-account') || {}).value || accounts()[0];
      const entry = { type: txType, category, date, note, account };
      if(tags.length) entry.tags = tags;
      if(isForeign){
        entry.originalAmount = toCents(amountEl.value);
        entry.currency = curSel.value;
        entry.amount = toCents(equivEl.value);
      } else {
        entry.amount = toCents(amountEl.value);
      }
      if(splitCount){
        entry.splits = readSplits('tx');
        entry.category = entry.splits[0].category;
        clearSplitFields('tx');
        splitCount = 0;
      }
      clearFields(['tx-amount', 'tx-equiv', 'tx-category', 'tx-date', 'tx-note', 'tx-tags']);
      if(curSel) curSel.value = userCurrency();
      const row = document.querySelector('.tx-equiv-row');
      if(row) row.style.display = 'none';
      addTransaction(entry);
      pendingFocus = '#tx-amount';
    });
  }
  // Split across categories (new-entry and edit forms)
  const setSplitCount = (prefix, n) => { if(prefix === 'tx') splitCount = n; else editSplitCount = n; };
  document.querySelectorAll('[data-split-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const prefix = btn.dataset.splitToggle;
      const on = !document.getElementById(`${prefix}-split-panel`);
      clearSplitFields(prefix);
      setSplitCount(prefix, on ? 2 : 0);
      if(on) pendingFocus = `#${prefix}-split-amt-0`;
      render();
    });
  });
  document.querySelectorAll('[data-split-more]').forEach(btn => {
    btn.addEventListener('click', () => {
      const prefix = btn.dataset.splitMore;
      const n = document.querySelectorAll(`#${prefix}-split-panel .split-row`).length;
      setSplitCount(prefix, n + 1);
      pendingFocus = `#${prefix}-split-amt-${n}`;
      render();
    });
  });
  ['tx', 'edit'].forEach(prefix => {
    const panel = document.getElementById(`${prefix}-split-panel`);
    if(panel) panel.closest('.card, form').addEventListener('input', () => updateSplitTotal(prefix));
  });

  // Save as template
  const saveTplBtn = document.getElementById('save-template-btn');
  if(saveTplBtn){
    saveTplBtn.addEventListener('click', () => {
      const amountEl = document.getElementById('tx-amount');
      if(!validateFields([[amountEl, amountError(amountEl.value)]])) return;
      const tpl = {
        type: txType,
        category: document.getElementById('tx-category').value,
        note: document.getElementById('tx-note').value.trim(),
        amount: toCents(amountEl.value),
        account: (document.getElementById('tx-account') || {}).value || accounts()[0]
      };
      const tagsRaw = (document.getElementById('tx-tags') || {}).value || '';
      const tags = tagsRaw.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean);
      if(tags.length) tpl.tags = tags;
      const settings = { ...(state.settings || {}) };
      settings.templates = [...(settings.templates || []), tpl];
      state.settings = settings;
      save(); render();
    });
  }
  // Quick-add from template
  document.querySelectorAll('.template-chip[data-tpl-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tpls = (state.settings && state.settings.templates) || [];
      const tpl = tpls[parseInt(btn.dataset.tplIdx, 10)];
      if(!tpl) return;
      addTransaction({ ...tpl, date: todayISO() });
    });
  });
  document.querySelectorAll('.chip-remove[data-remove-tpl]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.removeTpl, 10);
      const settings = { ...(state.settings || {}) };
      const tpls = [...(settings.templates || [])];
      tpls.splice(idx, 1);
      settings.templates = tpls;
      state.settings = settings;
      save(); render();
    });
  });

  // Search and filters
  const filterQuery = document.getElementById('filter-query');
  if(filterQuery){
    filterQuery.addEventListener('input', () => { txFilter.query = filterQuery.value; render(); });
    document.getElementById('filter-type').addEventListener('change', (e) => { txFilter.type = e.target.value; render(); });
    document.getElementById('filter-category').addEventListener('change', (e) => { txFilter.category = e.target.value; render(); });
    const dateFromEl = document.getElementById('filter-date-from');
    const dateToEl = document.getElementById('filter-date-to');
    if(dateFromEl) dateFromEl.addEventListener('change', (e) => { txFilter.dateFrom = e.target.value; render(); });
    if(dateToEl) dateToEl.addEventListener('change', (e) => { txFilter.dateTo = e.target.value; render(); });
    const tagEl = document.getElementById('filter-tag');
    if(tagEl) tagEl.addEventListener('change', (e) => { txFilter.tag = e.target.value; render(); });
    const clearBtn = document.getElementById('filter-clear');
    if(clearBtn) clearBtn.addEventListener('click', () => {
      txFilter = { query: '', type: 'all', category: 'all', dateFrom: '', dateTo: '', tag: '' };
      clearFields(['filter-query', 'filter-type', 'filter-category', 'filter-date-from', 'filter-date-to', 'filter-tag']);
      pendingFocus = '#filter-query';
      render();
    });
  }

  const currencySel = document.getElementById('currency-select');
  if(currencySel){
    currencySel.addEventListener('change', () => {
      state.settings = { ...(state.settings || {}), currency: currencySel.value };
      save(); render();
    });
  }

  // Custom categories
  function addCustomCat(key, inputId){
    const inp = document.getElementById(inputId);
    if(!inp) return;
    const name = inp.value.trim();
    if(!name) return;
    const settings = { ...(state.settings || {}) };
    const list = [...(settings[key] || [])];
    const allBuiltIn = [...EXPENSE_CATS, ...INCOME_CATS];
    if(allBuiltIn.includes(name) || list.includes(name)) return;
    list.push(name);
    settings[key] = list;
    state.settings = settings;
    save(); render();
  }
  const addExpCatBtn = document.getElementById('add-expense-cat-btn');
  if(addExpCatBtn) addExpCatBtn.addEventListener('click', () => addCustomCat('customExpenseCats', 'new-expense-cat'));
  const addIncCatBtn = document.getElementById('add-income-cat-btn');
  if(addIncCatBtn) addIncCatBtn.addEventListener('click', () => addCustomCat('customIncomeCats', 'new-income-cat'));

  document.querySelectorAll('.chip-remove[data-remove-ecat]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.removeEcat;
      const settings = { ...(state.settings || {}) };
      settings.customExpenseCats = (settings.customExpenseCats || []).filter(c => c !== cat);
      state.settings = settings;
      save(); render();
    });
  });
  document.querySelectorAll('.chip-remove[data-remove-icat]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.removeIcat;
      const settings = { ...(state.settings || {}) };
      settings.customIncomeCats = (settings.customIncomeCats || []).filter(c => c !== cat);
      state.settings = settings;
      save(); render();
    });
  });

  // Accounts
  const addAcctBtn = document.getElementById('add-account-btn');
  if(addAcctBtn) addAcctBtn.addEventListener('click', () => {
    const inp = document.getElementById('new-account');
    const name = inp.value.trim();
    if(!name) return;
    const settings = { ...(state.settings || {}) };
    const accts = settings.accounts || [...DEFAULT_ACCOUNTS];
    if(accts.includes(name)) return;
    accts.push(name);
    settings.accounts = accts;
    state.settings = settings;
    clearFields(['new-account']);
    save(); render();
  });
  document.querySelectorAll('.chip-remove[data-remove-acct]').forEach(btn => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.removeAcct;
      const settings = { ...(state.settings || {}) };
      const accts = (settings.accounts || [...DEFAULT_ACCOUNTS]).filter(a => a !== name);
      if(!accts.length) return;
      // Entries without an account belong to the first one, so name it before it goes.
      if(name === accounts()[0]) [...state.transactions, ...state.recurring, ...state.trash].forEach(t => { if(!t.account) t.account = name; });
      settings.accounts = accts;
      state.settings = settings;
      if(activeAccount === name) activeAccount = 'all';
      save(); render();
    });
  });

  const saveStartsBtn = document.getElementById('save-starts-btn');
  if(saveStartsBtn) saveStartsBtn.addEventListener('click', () => {
    const accountStarts = {};
    document.querySelectorAll('[data-acct-start]').forEach(inp => {
      const cents = toCents(inp.value);
      if(cents) accountStarts[inp.dataset.acctStart] = cents;
    });
    state.settings = { ...(state.settings || {}), accountStarts };
    save(); render();
  });
  const addTransferBtn = document.getElementById('add-transfer-btn');
  if(addTransferBtn) addTransferBtn.addEventListener('click', addTransfer);
  document.querySelectorAll('[data-del-transfer]').forEach(btn => {
    btn.addEventListener('click', () => deleteTransfer(btn.dataset.delTransfer));
  });
  document.querySelectorAll('[data-edit-transfer]').forEach(btn => {
    btn.addEventListener('click', () => startTransferEdit(btn.dataset.editTransfer));
  });
  const transferEditForm = document.getElementById('transfer-edit-form');
  if(transferEditForm){
    transferEditForm.addEventListener('submit', e => { e.preventDefault(); saveTransferEdit(); });
    document.getElementById('transfer-edit-cancel').addEventListener('click', stopTransferEdit);
  }

  // Monthly budgets
  const saveBudgetsBtn = document.getElementById('save-budgets-btn');
  if(saveBudgetsBtn){
    saveBudgetsBtn.addEventListener('click', () => {
      const budgets = {};
      document.querySelectorAll('[data-budget-cat]').forEach(inp => {
        const cat = inp.dataset.budgetCat;
        const cents = toCents(inp.value);
        if(Number.isFinite(cents) && cents > 0) budgets[cat] = cents;
      });
      state.settings = { ...(state.settings || {}), budgets };
      save(); render();
    });
  }

  const carryToggle = document.getElementById('budget-carryover-toggle');
  if(carryToggle){
    carryToggle.addEventListener('change', () => {
      state.settings = { ...(state.settings || {}), budgetCarryOver: carryToggle.checked };
      save(); render();
    });
  }

  const billToggle = document.getElementById('bill-reminders-toggle');
  if(billToggle){
    billToggle.addEventListener('change', async () => {
      if(billToggle.checked && 'Notification' in window && Notification.permission === 'default'){
        const perm = await Notification.requestPermission();
        if(perm !== 'granted'){ billToggle.checked = false; return; }
      }
      state.settings = { ...(state.settings || {}), billReminders: billToggle.checked };
      save();
      if(billToggle.checked) checkBillReminders();
    });
  }

  // Recurring entries
  const addRecBtn = document.getElementById('add-recurring-btn');
  if(addRecBtn){
    const recTypeSel = document.getElementById('rec-type');
    const recCatSel = document.getElementById('rec-category');
    if(recTypeSel && recCatSel){
      recTypeSel.addEventListener('change', () => {
        const list = recTypeSel.value === 'income' ? incomeCats() : expenseCats();
        recCatSel.innerHTML = list.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
      });
    }
    addRecBtn.addEventListener('click', () => {
      const amountEl = document.getElementById('rec-amount');
      if(!validateFields([[amountEl, amountError(amountEl.value)]])) return;
      const type = document.getElementById('rec-type').value;
      const amount = toCents(amountEl.value);
      const category = document.getElementById('rec-category').value;
      const note = document.getElementById('rec-note').value.trim();
      const account = document.getElementById('rec-account').value;
      const entry = { id: uid(), type, amount, category, note, account, startDate: todayISO(), ...readSchedule('rec') };
      if(!state.recurring) state.recurring = [];
      state.recurring.push(entry);
      save();
      generateRecurring();
      render();
    });
  }
  document.querySelectorAll('[data-del-recurring]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delRecurring;
      const idx = (state.recurring || []).findIndex(r => r.id === id);
      if(idx < 0) return;
      const [item] = state.recurring.splice(idx, 1);
      save(); render();
      showUndoToast(`Deleted recurring "${item.note || item.category}".`, () => {
        state.recurring.splice(Math.min(idx, state.recurring.length), 0, item);
        save(); render();
      });
    });
  });
  document.querySelectorAll('[data-edit-recurring]').forEach(btn => {
    btn.addEventListener('click', () => startRecurringEdit(btn.dataset.editRecurring));
  });
  const recEditForm = document.getElementById('rec-edit-form');
  if(recEditForm){
    recEditForm.addEventListener('submit', (e) => { e.preventDefault(); saveRecurringEdit(); });
    document.getElementById('rec-edit-cancel').addEventListener('click', stopRecurringEdit);
    recEditForm.addEventListener('keydown', (e) => { if(e.key === 'Escape'){ e.preventDefault(); stopRecurringEdit(); } });
    const recEditTypeSel = document.getElementById('rec-edit-type');
    recEditTypeSel.addEventListener('change', () => {
      const catSel = document.getElementById('rec-edit-category');
      const list = recEditTypeSel.value === 'income' ? incomeCats() : expenseCats();
      catSel.innerHTML = list.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    });
  }

  const deleteForm = document.getElementById('delete-account-form');
  if(deleteForm) deleteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('delete-confirm');
    if(!validateFields([[input, input.value.trim().toUpperCase() === 'DELETE' ? '' : 'Type DELETE to confirm.']])) return;
    const btn = document.getElementById('delete-account-btn');
    const errorBox = document.getElementById('delete-error');
    errorBox.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    const problem = await deleteAccount();
    if(!problem) return;
    errorBox.textContent = problem;
    btn.disabled = false;
    btn.textContent = 'Delete my account';
  });

  const exportJsonBtn = document.getElementById('export-json-btn');
  if(exportJsonBtn){
    exportJsonBtn.addEventListener('click', () => {
      downloadFile(backupFilename('json'), JSON.stringify({ ...state, v: DATA_VERSION, exportedAt: new Date().toISOString() }, null, 2), 'application/json');
      const parts = [`${state.transactions.length} transactions`, `${state.goals.length} goals`];
      if(state.recurring && state.recurring.length) parts.push(`${state.recurring.length} recurring entries`);
      setBackupStatus(`Exported ${parts.join(', ')}.`, false);
    });
    document.getElementById('export-csv-btn').addEventListener('click', () => {
      downloadFile(backupFilename('csv'), transactionsToCSV(state.transactions), 'text/csv');
      setBackupStatus(`Exported ${state.transactions.length} transactions as CSV.`, false);
    });
    document.getElementById('export-xlsx-btn').addEventListener('click', exportExcel);
    const fileInput = document.getElementById('import-file');
    document.getElementById('import-json-btn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if(file) importBackupFile(file);
    });
    document.getElementById('backup-status').classList.toggle('error', backupStatus.isError);
  }

  document.querySelectorAll('[data-del]').forEach(btn => {
    btn.addEventListener('click', () => deleteTransaction(btn.dataset.del));
  });
  document.querySelectorAll('[data-restore]').forEach(btn => {
    btn.addEventListener('click', () => restoreFromTrash(btn.dataset.restore));
  });
  document.querySelectorAll('[data-perm-del]').forEach(btn => {
    btn.addEventListener('click', () => permanentDelete(btn.dataset.permDel));
  });
  const emptyTrashBtn = document.getElementById('empty-trash-btn');
  if(emptyTrashBtn) emptyTrashBtn.addEventListener('click', emptyTrash);

  // Inline edit (Transactions and Daily tabs)
  document.querySelectorAll('[data-edit]').forEach(btn => {
    btn.addEventListener('click', () => startEdit(btn.dataset.edit));
  });
  const editForm = document.getElementById('edit-form');
  if(editForm){
    editForm.addEventListener('submit', (e) => { e.preventDefault(); saveEdit(); });
    document.getElementById('edit-cancel').addEventListener('click', stopEdit);
    editForm.addEventListener('keydown', (e) => { if(e.key === 'Escape'){ e.preventDefault(); stopEdit(); } });
    const typeSel = document.getElementById('edit-type');
    typeSel.addEventListener('change', () => {
      const catSel = document.getElementById('edit-category');
      const list = typeSel.value === 'income' ? incomeCats() : expenseCats();
      catSel.innerHTML = categoryOptions(typeSel.value, list.includes(catSel.value) ? catSel.value : null);
    });
    const editCurSel = document.getElementById('edit-currency');
    if(editCurSel){
      editCurSel.addEventListener('change', () => {
        const row = document.querySelector('.edit-equiv-row');
        if(row) row.style.display = editCurSel.value !== userCurrency() ? '' : 'none';
      });
    }
  }
}
