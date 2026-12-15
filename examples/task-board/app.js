// MIT License - Read-only SIC Task Board UI controller (no keys, no wallet connect, no backend)
(function () {
  'use strict';

  const Abi = window.SicAbi;
  const STORAGE_KEY = 'sic_task_board_rpc_v1';

  const els = {
    contractLink: document.getElementById('contract-link'),
    copyContract: document.getElementById('copy-contract'),
    versionBadge: document.getElementById('version-badge'),
    statTotal: document.getElementById('stat-total'),
    statEscrowed: document.getElementById('stat-escrowed'),
    statFee: document.getElementById('stat-fee'),
    statTransport: document.getElementById('stat-transport'),
    rpcInput: document.getElementById('rpc-input'),
    applyRpcBtn: document.getElementById('apply-rpc'),
    resetRpcBtn: document.getElementById('reset-rpc'),
    refreshBtn: document.getElementById('refresh-btn'),
    searchInput: document.getElementById('search-input'),
    pills: document.getElementById('status-pills'),
    bannerArea: document.getElementById('banner-area'),
    tasksList: document.getElementById('tasks-list'),
    lastUpdated: document.getElementById('last-updated'),
  };

  let state = {
    board: null,
    activeFilter: 'All',
    searchQuery: '',
    loading: false,
  };

  function getConfiguredRpc() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const fromQuery = Abi.validateRpcUrl(qs.get('rpc') || '');
      if (fromQuery) return fromQuery;
    } catch (_) {}
    try {
      const saved = Abi.validateRpcUrl(localStorage.getItem(STORAGE_KEY) || '');
      if (saved) return saved;
    } catch (_) {}
    return Abi.DEFAULT_RPCS[0];
  }

  function buildRpcList(primary) {
    const validPrimary = Abi.validateRpcUrl(primary);
    const list = [];
    if (validPrimary) list.push(validPrimary);
    for (const r of Abi.DEFAULT_RPCS) {
      if (!list.includes(r)) list.push(r);
    }
    return list;
  }

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function makeCopyButton(value, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-mini';
    btn.textContent = label || 'Copy';
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(value);
        btn.textContent = 'Copied';
        setTimeout(() => {
          btn.textContent = label || 'Copy';
        }, 1200);
      } catch (_) {
        btn.textContent = 'Failed';
      }
    });
    return btn;
  }

  function makeAddressNode(addr, fallbackText) {
    if (!addr || addr === Abi.ZERO_ADDR) {
      const span = document.createElement('span');
      span.className = 'mono';
      span.style.color = '#64748b';
      span.textContent = fallbackText || 'Unassigned';
      return span;
    }
    const wrap = document.createElement('span');
    wrap.className = 'field-val';
    const a = document.createElement('a');
    a.href = `${Abi.BASESCAN_BASE}/address/${addr}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'mono';
    a.title = addr;
    a.textContent = Abi.shortHex(addr, 6, 4);
    wrap.appendChild(a);
    wrap.appendChild(makeCopyButton(addr));
    return wrap;
  }

  function makeHashNode(hash, emptyLabel) {
    if (!hash || hash === Abi.ZERO_HASH) {
      const span = document.createElement('span');
      span.className = 'mono';
      span.style.color = '#64748b';
      span.textContent = emptyLabel || 'None';
      return span;
    }
    const wrap = document.createElement('span');
    wrap.className = 'field-val';
    const code = document.createElement('span');
    code.className = 'mono';
    code.title = hash;
    code.textContent = Abi.shortHex(hash, 8, 6);
    wrap.appendChild(code);
    wrap.appendChild(makeCopyButton(hash));
    return wrap;
  }

  function showBanner(kind, message, retryAction) {
    clearEl(els.bannerArea);
    if (!message) return;
    const div = document.createElement('div');
    div.className = `banner banner-${kind}`;
    const text = document.createElement('span');
    text.textContent = message;
    div.appendChild(text);
    if (retryAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = 'Retry';
      btn.addEventListener('click', retryAction);
      div.appendChild(btn);
    }
    els.bannerArea.appendChild(div);
  }

  function renderPills(tasks) {
    clearEl(els.pills);
    const counts = { All: tasks.length };
    for (const s of Abi.STATUS_NAMES.slice(1)) counts[s] = 0;
    for (const t of tasks) counts[t.status] = (counts[t.status] || 0) + 1;

    const order = ['All', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled'];
    for (const label of order) {
      if (label !== 'All' && !counts[label] && !['Open', 'Assigned', 'Submitted', 'Accepted'].includes(label)) {
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill' + (state.activeFilter === label ? ' active' : '');
      btn.textContent = `${label} (${counts[label] || 0})`;
      btn.addEventListener('click', () => {
        state.activeFilter = label;
        renderTasks();
      });
      els.pills.appendChild(btn);
    }
  }

  function renderTasks() {
    if (!state.board) return;
    const tasks = state.board.tasks.slice().sort((a, b) => {
      if (a.status === 'Open' && b.status !== 'Open') return -1;
      if (b.status === 'Open' && a.status !== 'Open') return 1;
      return b.id - a.id;
    });

    renderPills(tasks);
    clearEl(els.tasksList);

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = tasks.filter((t) => {
      if (state.activeFilter !== 'All' && t.status !== state.activeFilter) return false;
      if (!q) return true;
      return (
        String(t.id) === q ||
        ('#' + t.id) === q ||
        t.poster.toLowerCase().includes(q) ||
        t.worker.toLowerCase().includes(q) ||
        t.specHash.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No tasks match the current filter.';
      els.tasksList.appendChild(empty);
      return;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    for (const t of filtered) {
      const card = document.createElement('article');
      card.className = 'task-card' + (t.status === 'Open' ? ' is-open' : '');

      const top = document.createElement('div');
      top.className = 'task-top';

      const idGroup = document.createElement('div');
      idGroup.className = 'task-id-group';

      const idEl = document.createElement('span');
      idEl.className = 'task-id';
      idEl.textContent = `Task #${t.id}`;
      idGroup.appendChild(idEl);

      const badge = document.createElement('span');
      badge.className = `status-badge status-${t.status}`;
      badge.textContent = t.status;
      idGroup.appendChild(badge);

      const bsLink = document.createElement('a');
      bsLink.href = `${Abi.BASESCAN_BASE}/address/${state.board.contractAddress}#readContract`;
      bsLink.target = '_blank';
      bsLink.rel = 'noopener noreferrer';
      bsLink.className = 'btn btn-mini';
      bsLink.textContent = 'BaseScan ↗';
      idGroup.appendChild(bsLink);

      const amtBox = document.createElement('div');
      amtBox.className = 'amount-box';
      const amtMain = document.createElement('div');
      amtMain.className = 'amount-main';
      const isTerminal = ['Accepted', 'Refunded', 'Resolved', 'Cancelled'].includes(t.status);
      amtMain.textContent = t.amount === 0n && isTerminal
        ? '0.00 USDC (settled)'
        : `${Abi.formatUsdc(t.amount)} USDC`;
      amtBox.appendChild(amtMain);

      const amtSub = document.createElement('div');
      amtSub.className = 'amount-sub';
      if (t.amount > 0n) {
        const fee = (t.amount * BigInt(t.feeBpsSnapshot)) / 10_000n;
        const net = t.amount - fee;
        amtSub.textContent = `Worker net: ${Abi.formatUsdc(net)} USDC (${t.feeBpsSnapshot} bps fee)`;
      } else {
        amtSub.textContent = `Fee snapshot: ${t.feeBpsSnapshot} bps`;
      }
      amtBox.appendChild(amtSub);

      top.appendChild(idGroup);
      top.appendChild(amtBox);
      card.appendChild(top);

      const grid = document.createElement('div');
      grid.className = 'meta-grid';

      function addField(label, valueNodeOrText) {
        const f = document.createElement('div');
        const lbl = document.createElement('div');
        lbl.className = 'field-label';
        lbl.textContent = label;
        f.appendChild(lbl);
        if (typeof valueNodeOrText === 'string') {
          const val = document.createElement('div');
          val.className = 'field-val mono';
          val.textContent = valueNodeOrText;
          f.appendChild(val);
        } else {
          f.appendChild(valueNodeOrText);
        }
        grid.appendChild(f);
      }

      addField('Deadline (UTC / Relative)', `${Abi.formatUtc(t.deadline)} (${Abi.formatRelative(t.deadline, nowSec)})`);
      addField('Posted At', Abi.formatUtc(t.postedAt));
      addField('Poster', makeAddressNode(t.poster));
      addField('Worker', makeAddressNode(t.worker, 'Open (no worker yet)'));
      addField('Spec Hash', makeHashNode(t.specHash));
      addField(
        'Result / Submitted',
        t.submittedAt ? makeHashNode(t.resultHash, 'Submitted') : 'Not submitted yet'
      );

      card.appendChild(grid);
      els.tasksList.appendChild(card);
    }
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    els.refreshBtn.disabled = true;
    els.refreshBtn.textContent = 'Loading...';
    showBanner('', '');

    if (!state.board) {
      clearEl(els.tasksList);
      const loadingBox = document.createElement('div');
      loadingBox.className = 'empty-state';
      loadingBox.textContent = 'Reading SICEscrow tasks from Base mainnet...';
      els.tasksList.appendChild(loadingBox);
    }

    try {
      const rpcList = buildRpcList(els.rpcInput.value);
      const board = await Abi.fetchBoard(rpcList, Abi.DEFAULT_CONTRACT);
      state.board = board;

      const m = board.meta;
      els.versionBadge.textContent = m.version || 'SICEscrow';
      els.statTotal.textContent = `${board.tasks.length} tasks (nextId: ${m.nextTaskId})`;
      els.statEscrowed.textContent = `${Abi.formatUsdc(m.totalEscrowed)} / ${Abi.formatUsdc(m.maxTotalEscrowed)} USDC`;
      els.statFee.textContent = `${m.feeBps} bps (${(m.feeBps / 100).toFixed(2)}%)${m.newTasksPaused ? ' · PAUSED' : ''}`;
      els.statTransport.textContent = `${board.transport} (${board.latencyMs} ms)`;
      els.lastUpdated.textContent = `Source: ${board.rpcUrl} · Updated ${Abi.formatUtc(Math.floor(Date.now() / 1000))}`;

      if (board.fallbackErrors && board.fallbackErrors.length > 0) {
        const failed = board.fallbackErrors[0];
        showBanner('warn', `Primary RPC (${failed.rpc}) fell back to ${board.rpcUrl}: ${failed.error}`);
      }
      renderTasks();
    } catch (err) {
      showBanner('error', err && err.message ? err.message : 'Failed to load contract state.', refresh);
      if (!state.board) {
        clearEl(els.tasksList);
        const failBox = document.createElement('div');
        failBox.className = 'empty-state';
        failBox.textContent = 'Unable to reach a Base mainnet RPC. Check your RPC URL or retry.';
        els.tasksList.appendChild(failBox);
      }
    } finally {
      state.loading = false;
      els.refreshBtn.disabled = false;
      els.refreshBtn.textContent = 'Refresh';
    }
  }

  function init() {
    els.contractLink.href = `${Abi.BASESCAN_BASE}/address/${Abi.DEFAULT_CONTRACT}`;
    els.contractLink.textContent = Abi.DEFAULT_CONTRACT;
    els.copyContract.replaceWith(makeCopyButton(Abi.DEFAULT_CONTRACT, 'Copy'));

    els.rpcInput.value = getConfiguredRpc();

    els.applyRpcBtn.addEventListener('click', () => {
      const valid = Abi.validateRpcUrl(els.rpcInput.value);
      if (!valid) {
        showBanner('error', 'Invalid RPC URL. Use an https:// endpoint (or http://localhost / 127.0.0.1).');
        return;
      }
      els.rpcInput.value = valid;
      try { localStorage.setItem(STORAGE_KEY, valid); } catch (_) {}
      refresh();
    });

    els.resetRpcBtn.addEventListener('click', () => {
      els.rpcInput.value = Abi.DEFAULT_RPCS[0];
      try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
      refresh();
    });

    els.refreshBtn.addEventListener('click', refresh);

    els.searchInput.addEventListener('input', (ev) => {
      state.searchQuery = ev.target.value || '';
      renderTasks();
    });

    refresh();
  }

  init();
})();
