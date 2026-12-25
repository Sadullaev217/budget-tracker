// Overview tab rendering. Loaded after lib.js, chart.js, and app.js globals.

let overviewSearch = '';
let layoutEditing = false;
const SEARCH_LIMIT = 10;
const TILES = {
  balance: 'Balance', income: 'Income', expense: 'Expenses', stats: 'Quick stats', accounts: 'Account balances',
  categories: 'Spending by category', chart: 'Expenses by month', 'ie-chart': 'Income vs. expenses',
  'cat-chart': 'Expenses by category', trend: 'Balance trend', heatmap: 'Daily spending',
  stacked: 'Category trends', burndown: 'Budget burn-down', goals: 'Savings goals'
};

// Saved order first, then any tile the saved order doesn't know about.
function tileOrder(){
  const saved = ((state.settings && state.settings.tileOrder) || []).filter(id => TILES[id]);
  return Array.from(new Set([...saved, ...Object.keys(TILES)]));
}
function moveTile(id, targetId){
  const order = tileOrder();
  const from = order.indexOf(id), to = order.indexOf(targetId);
  if(from < 0 || to < 0 || from === to) return;
  order.splice(to, 0, order.splice(from, 1)[0]);
  state.settings = { ...(state.settings || {}), tileOrder: order };
  save(); render();
}

function renderOverviewSearch(){
  if(!overviewSearch.trim()) return '';
  const matches = filterTransactions(state.transactions, { query: overviewSearch })
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  let lastDate = '';
  const lines = matches.slice(0, SEARCH_LIMIT).map(tx => {
    const heading = tx.date === lastDate ? '' : `<div class="ledger-month">${parseISO(tx.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</div>`;
    lastDate = tx.date;
    return heading + renderLedgerLine(tx);
  }).join('');
  return `
    <div class="card" id="overview-results">
      <div class="filter-summary">
        <span role="status">${matches.length} ${matches.length === 1 ? 'entry matches' : 'entries match'}${matches.length > SEARCH_LIMIT ? `, showing the latest ${SEARCH_LIMIT}` : ''}</span>
        ${matches.length ? '<button type="button" class="link-btn" id="overview-search-all">Open in Transactions</button>' : ''}
      </div>
      ${lines}
    </div>`;
}

function renderAccountBalances(){
  const names = accountNames();
  const balances = accountBalances(names, {
    transactions: state.transactions, transfers: state.transfers,
    starts: (state.settings && state.settings.accountStarts) || {}, fallback: accounts()[0], asOf: todayISO()
  });
  const row = (label, cents, cls = '') => `<div class="stat-row${cls}"><span>${escapeHtml(label)}</span><span${cents < 0 ? ' class="net-negative"' : ''}>${fmt(cents)}</span></div>`;
  return `<h2>Account balances <span class="tile-range">today</span></h2>
    ${names.map(n => row(n, balances[n])).join('')}
    ${row('Total', names.reduce((sum, n) => sum + balances[n], 0), ' stat-total')}
    <button type="button" class="link-btn" id="go-transfer-btn">Transfer money</button>`;
}

function renderOverview(){
  const now = new Date();
  let from, to;
  if(overviewRange === 'custom'){
    from = customRange.from || '';
    to = customRange.to || '';
  } else {
    ({ from, to } = dateRange(overviewRange, now));
  }
  const acctFiltered = activeAccount === 'all' ? state.transactions : state.transactions.filter(tx => accountOf(tx) === activeAccount);
  const filtered = from
    ? acctFiltered.filter(tx => (!from || tx.date >= from) && (!to || tx.date <= to))
    : acctFiltered;

  const t = sumTotals(filtered);

  const balClass = t.balance < 0 ? 'negative' : 'positive';
  const budgets = (state.settings && state.settings.budgets) || {};
  const monthSpend = currentMonthByCategory(acctFiltered, now);
  const catEntries = Object.entries(t.byCategory).sort((a,b)=>b[1]-a[1]);
  const maxCat = catEntries.length ? catEntries[0][1] : 1;

  const RANGES = [
    { key: 'month', label: 'This month' },
    { key: 'lastmonth', label: 'Last month' },
    { key: 'quarter', label: 'Quarter' },
    { key: 'year', label: 'Year' },
    { key: 'all', label: 'All time' },
    { key: 'custom', label: 'Custom' }
  ];
  const customInputs = overviewRange === 'custom' ? `
    <div class="custom-range-inputs">
      <div class="field">
        <label for="custom-range-from">From</label>
        <input type="date" id="custom-range-from" value="${customRange.from}">
      </div>
      <div class="field">
        <label for="custom-range-to">To</label>
        <input type="date" id="custom-range-to" value="${customRange.to}">
      </div>
    </div>` : '';
  const rangePicker = `<div class="range-picker" role="group" aria-label="Date range">${
    RANGES.map(r => `<button type="button" class="range-btn${overviewRange === r.key ? ' active' : ''}" data-range="${r.key}">${r.label}</button>`).join('')
  }</div>${customInputs}`;

  // Budget alerts (always current month, independent of date range)
  const carryOver = !!(state.settings && state.settings.budgetCarryOver);
  const prevSpend = carryOver ? previousMonthByCategory(acctFiltered, now) : {};
  const ALERT_THRESHOLD = 0.8;
  const alertRows = [];
  Object.keys(budgets).forEach(cat => {
    let budget = budgets[cat];
    if(budget <= 0) return;
    const carry = carryOver ? Math.max(0, budget - (prevSpend[cat] || 0)) : 0;
    const effective = budget + carry;
    const spent = monthSpend[cat] || 0;
    const pct = spent / effective;
    const carryLabel = carry > 0 ? ` (incl. ${fmt(carry)} carry-over)` : '';
    if(spent > effective){
      alertRows.push(`<div class="budget-alert over"><span class="alert-cat">${escapeHtml(cat)}</span> over budget — ${fmt(spent)} of ${fmt(effective)} spent${carryLabel}</div>`);
    } else if(pct >= ALERT_THRESHOLD){
      alertRows.push(`<div class="budget-alert warn"><span class="alert-cat">${escapeHtml(cat)}</span> at ${Math.round(pct * 100)}% — ${fmt(spent)} of ${fmt(effective)} spent${carryLabel}</div>`);
    }
  });
  const alertsHtml = alertRows.length
    ? `<div class="budget-alerts"><h3>Monthly budget alerts (${alertRows.length}) <button type="button" class="alerts-toggle" id="alerts-toggle">${alertsCollapsed ? 'Show' : 'Hide'}</button></h3>${alertsCollapsed ? '' : alertRows.join('')}</div>`
    : '';

  const catRows = catEntries.length ? catEntries.map(([cat, amt]) => {
    const baseBudget = budgets[cat];
    const carry = (carryOver && baseBudget > 0) ? Math.max(0, baseBudget - (prevSpend[cat] || 0)) : 0;
    const effectiveBudget = baseBudget > 0 ? baseBudget + carry : 0;
    const spent = monthSpend[cat] || 0;
    const over = effectiveBudget > 0 && spent > effectiveBudget;
    const carryNote = carry > 0 ? ` (+${fmt(carry)} carry-over)` : '';
    const budgetInfo = effectiveBudget > 0
      ? `<span class="budget-info${over ? ' over-budget' : ''}">${fmt(spent)} / ${fmt(effectiveBudget)} this month${carryNote}${over ? ' — over budget!' : ''}</span>`
      : '';
    return `
    <div class="cat-row cat-link${over ? ' over-budget-row' : ''}" data-cat-link="${escapeHtml(cat)}" role="button" tabindex="0" aria-label="View ${escapeHtml(cat)} transactions">
      <div class="cat-top"><span>${escapeHtml(cat)}</span><span class="amt">${fmt(amt)}</span></div>
      ${budgetInfo}
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round((amt/maxCat)*100)}%;background:${categoryColor(cat)}"></div></div>
    </div>`;
  }).join('') : `<div class="empty">No expenses logged yet. Add one from the Transactions tab.</div>`;

  const goalsSummary = state.goals.length ? state.goals.map(g => {
    const autoContrib = g.linkedCategory ? state.transactions.filter(tx => tx.type === 'income' && tx.category === g.linkedCategory).reduce((s, tx) => s + tx.amount, 0) : 0;
    const totalSaved = g.saved + autoContrib;
    const pct = g.target > 0 ? Math.min(100, Math.round((totalSaved / g.target)*100)) : 0;
    return `
      <div class="cat-row">
        <div class="cat-top"><span>${escapeHtml(g.name)}</span><span class="amt">${fmt(totalSaved)} / ${fmt(g.target)} (${pct}%)</span></div>
        <div class="bar-track"><div class="bar-fill gold" style="width:${pct}%"></div></div>
      </div>`;
  }).join('') : `<div class="empty">No savings goals yet. Set one from the Savings Goals tab.</div>`;

  // Transaction statistics
  const expenses = filtered.filter(tx => tx.type === 'expense');
  const expDays = new Set(expenses.map(tx => tx.date));
  const dayCount = expDays.size || 1;
  const avgDaily = expenses.length ? Math.round(t.expense / dayCount) : 0;
  const topDay = expenses.length
    ? Array.from(expDays).map(d => ({ d, total: expenses.filter(tx => tx.date === d).reduce((s, tx) => s + tx.amount, 0) })).sort((a, b) => b.total - a.total)[0]
    : null;
  const txCount = filtered.length;

  // Spending trends — compare this month vs last month
  const thisMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthPrefix = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const thisMonthExp = acctFiltered.filter(tx => tx.type === 'expense' && tx.date.startsWith(thisMonthPrefix)).reduce((s, tx) => s + tx.amount, 0);
  const lastMonthExp = acctFiltered.filter(tx => tx.type === 'expense' && tx.date.startsWith(lastMonthPrefix)).reduce((s, tx) => s + tx.amount, 0);
  let trendText = '';
  if(lastMonthExp > 0 && thisMonthExp > 0){
    const change = Math.round(((thisMonthExp - lastMonthExp) / lastMonthExp) * 100);
    if(change > 0) trendText = `Spending is up ${change}% vs last month (${fmt(thisMonthExp)} vs ${fmt(lastMonthExp)}).`;
    else if(change < 0) trendText = `Spending is down ${Math.abs(change)}% vs last month (${fmt(thisMonthExp)} vs ${fmt(lastMonthExp)}).`;
    else trendText = `Spending is flat vs last month (${fmt(thisMonthExp)}).`;
  } else if(thisMonthExp > 0){
    trendText = `${fmt(thisMonthExp)} spent so far this month.`;
  }

  // These charts always show the last six months, whatever period is picked.
  const chartSeries = monthlyExpenseSeries(acctFiltered, now);
  const ieSeries = monthlyIncomeExpenseSeries(acctFiltered, now);
  const balSeries = balanceOverTime(acctFiltered, now);
  const hasBudgets = Object.keys(budgets).some(k => budgets[k] > 0);

  let rangeLabel = RANGES.find(r => r.key === overviewRange).label;
  if(overviewRange === 'custom' && customRange.from && customRange.to){
    rangeLabel = customRange.from + ' — ' + customRange.to;
  } else if(overviewRange === 'custom'){
    rangeLabel = customRange.from || customRange.to || 'Custom';
  }

  // --chars lets the stylesheet shrink a long amount to fit its tile.
  const amount = (cents, cls = '') => {
    const text = fmt(cents);
    return `<div class="tile-amount ${cls}" style="--chars:${text.length}">${text}</div>`;
  };
  const tileHtml = {
    balance: `<div class="tile-label">Balance <span class="tile-range">${escapeHtml(rangeLabel)}</span></div>
      ${amount(t.balance, balClass)}`,
    income: `<div class="tile-label">Income <span class="tile-range">${escapeHtml(rangeLabel)}</span></div>
      ${amount(t.income)}`,
    expense: `<div class="tile-label">Expenses <span class="tile-range">${escapeHtml(rangeLabel)}</span></div>
      ${amount(t.expense)}`,
    stats: `<h2>Quick stats</h2>
      <div class="stat-row"><span>Transactions</span><span>${txCount}</span></div>
      <div class="stat-row"><span>Avg daily spend</span><span>${fmt(avgDaily)}</span></div>
      ${topDay ? `<div class="stat-row"><span>Top spending day</span><span>${topDay.d} (${fmt(topDay.total)})</span></div>` : ''}
      <div class="stat-row"><span>Days with expenses</span><span>${expDays.size}</span></div>`,
    accounts: renderAccountBalances(),
    categories: `<h2>Spending by category</h2>${catRows}`,
    chart: renderChart(chartSeries),
    'ie-chart': renderIncomeExpenseChart(ieSeries),
    'cat-chart': `<h2>Expenses by category</h2>${renderCategoryChart(t.byCategory)}`,
    trend: renderBalanceTrend(balSeries),
    heatmap: renderHeatmap(acctFiltered, now),
    stacked: renderCategoryTrends(acctFiltered, now),
    burndown: hasBudgets ? renderBudgetBurndown(carryOver ? Object.fromEntries(Object.entries(budgets).map(([c,b]) => [c, b + Math.max(0, b - (prevSpend[c]||0))])) : budgets, monthSpend) : '',
    goals: `<h2>Savings goals</h2>${goalsSummary}`
  };
  const visible = tileOrder().filter(id => tileHtml[id]);
  const tilesHtml = visible.map((id, i) => `
      <div class="tile tile-${id}" data-tile="${id}"${layoutEditing ? ' draggable="true"' : ''}>
        ${layoutEditing ? `<div class="tile-move">
          <span aria-hidden="true">Drag to move</span>
          <button type="button" data-tile-move="${id}:back" aria-label="Move ${TILES[id]} earlier"${i === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" data-tile-move="${id}:on" aria-label="Move ${TILES[id]} later"${i === visible.length - 1 ? ' disabled' : ''}>↓</button>
        </div>` : ''}
        ${tileHtml[id]}
      </div>`).join('');

  return `
    <input type="search" id="overview-search" class="overview-search" aria-label="Search all transactions" placeholder="Search all transactions by note or category" value="${escapeHtml(overviewSearch)}" autocomplete="off">
    ${renderOverviewSearch()}
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <div style="flex:1">${rangePicker}</div>
      <button type="button" class="btn ghost" id="download-report-btn" style="font-size:0.78rem;padding:6px 14px;">Download report</button>
    </div>
    <div class="range-picker" role="group" aria-label="Account filter" style="margin-top:6px;">
      <button type="button" class="range-btn${activeAccount === 'all' ? ' active' : ''}" data-acct="all">All accounts</button>
      ${accountNames().map(a => `<button type="button" class="range-btn${activeAccount === a ? ' active' : ''}" data-acct="${escapeHtml(a)}">${escapeHtml(a)}</button>`).join('')}
    </div>
    ${alertsHtml}
    ${trendText ? `<div class="trend-insight">${trendText}</div>` : ''}
    <div class="layout-actions">
      ${layoutEditing ? '<button type="button" class="link-btn" id="reset-layout-btn">Reset to default</button>' : ''}
      <button type="button" class="link-btn" id="edit-layout-btn">${layoutEditing ? 'Done' : 'Rearrange tiles'}</button>
    </div>
    <div class="bento-grid${layoutEditing ? ' arranging' : ''}">${tilesHtml}
    </div>
  `;
}

function attachOverviewHandlers(){
  const search = document.getElementById('overview-search');
  if(!search) return;
  search.addEventListener('input', () => { overviewSearch = search.value; render(); });
  const openAll = document.getElementById('overview-search-all');
  if(openAll) openAll.addEventListener('click', () => {
    txFilter = { query: overviewSearch, type: 'all', category: 'all', dateFrom: '', dateTo: '', tag: '' };
    activeTab = 'transactions';
    pendingFocus = '#filter-query';
    render();
  });

  document.getElementById('go-transfer-btn').addEventListener('click', () => {
    activeTab = 'transactions';
    pendingFocus = '#transfer-amount';
    render();
  });

  document.getElementById('edit-layout-btn').addEventListener('click', () => { layoutEditing = !layoutEditing; render(); });
  const reset = document.getElementById('reset-layout-btn');
  if(!reset) return;
  reset.addEventListener('click', () => {
    if(state.settings) delete state.settings.tileOrder;
    save(); render();
  });

  // Buttons as well as dragging: HTML drag and drop needs a mouse.
  document.querySelectorAll('[data-tile-move]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [id, dir] = btn.dataset.tileMove.split(':');
      const tile = btn.closest('.tile');
      const target = dir === 'back' ? tile.previousElementSibling : tile.nextElementSibling;
      if(!target) return;
      moveTile(id, target.dataset.tile);
      const same = document.querySelector(`[data-tile-move="${id}:${dir}"]:not([disabled])`);
      (same || document.querySelector(`[data-tile-move^="${id}:"]:not([disabled])`)).focus();
    });
  });
  let dragId = null;
  document.querySelectorAll('.tile[draggable]').forEach(tile => {
    tile.addEventListener('dragstart', e => {
      dragId = tile.dataset.tile;
      tile.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    tile.addEventListener('dragend', () => { tile.classList.remove('dragging'); dragId = null; });
    tile.addEventListener('dragover', e => {
      if(!dragId) return;
      e.preventDefault();
      if(tile.dataset.tile !== dragId) tile.classList.add('drag-over');
    });
    tile.addEventListener('dragleave', e => { if(!tile.contains(e.relatedTarget)) tile.classList.remove('drag-over'); });
    tile.addEventListener('drop', e => {
      e.preventDefault();
      tile.classList.remove('drag-over');
      if(dragId) moveTile(dragId, tile.dataset.tile);
    });
  });
}
