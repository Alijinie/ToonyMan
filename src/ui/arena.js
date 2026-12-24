import { canRequestPayment, payWithAlienBridge } from '../auth/miniapp.js';

const ALIEN_UNIT = 10n ** 9n;

function decimalAlienToBaseUnits(value) {
  const cleaned = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,9})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const padded = frac.padEnd(9, '0');
  return BigInt(whole) * ALIEN_UNIT + BigInt(padded);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createArenaUI({
  api,
  miniAppDeepLink,
  getMiniAppContext = () => null,
  onStartStakedRun = () => {},
}) {
  const dialog = document.querySelector('#arena-dialog');
  const openBtn = document.querySelector('#arena-open-button');
  const readyBtn = document.querySelector('#ready-arena-button');
  const goBtn = document.querySelector('#go-arena-button');
  const closeBtn = document.querySelector('#arena-close-button');
  const refreshBtn = document.querySelector('#arena-refresh-button');
  const chipBalance = document.querySelector('#arena-chip-balance');
  const notice = document.querySelector('#arena-notice');
  const goStatus = document.querySelector('#go-arena-status');

  const availableEl = document.querySelector('#arena-available');
  const escrowedEl = document.querySelector('#arena-escrowed');
  const pendingEl = document.querySelector('#arena-pending');

  const tiersEl = document.querySelector('#arena-deposit-tiers');
  const depositHelp = document.querySelector('#arena-deposit-help');
  const deeplinkBox = document.querySelector('#arena-deeplink-box');
  const deeplinkAnchor = document.querySelector('#arena-deeplink-anchor');

  const poolsList = document.querySelector('#arena-pools-list');
  const lbSection = document.querySelector('#arena-leaderboard-section');
  const lbTitle = document.querySelector('#arena-leaderboard-title');
  const lbList = document.querySelector('#arena-leaderboard-list');
  const lbClose = document.querySelector('#arena-leaderboard-close');

  const withdrawForm = document.querySelector('#arena-withdraw-form');
  const withdrawDest = document.querySelector('#arena-withdraw-dest');
  const withdrawAmount = document.querySelector('#arena-withdraw-amount');

  const linkCreateBtn = document.querySelector('#arena-link-create');
  const linkCodeOutput = document.querySelector('#arena-link-code-output');
  const linkRedeemForm = document.querySelector('#arena-link-redeem-form');
  const linkCodeInput = document.querySelector('#arena-link-code-input');

  let busy = false;

  if (deeplinkAnchor && miniAppDeepLink) {
    deeplinkAnchor.href = `${miniAppDeepLink}?startParam=deposit`;
  }

  function showNotice(message, tone = 'info') {
    if (!notice) return;
    notice.textContent = message;
    notice.dataset.tone = tone;
    notice.hidden = !message;
  }

  function setGameOverStatus(message) {
    if (!goStatus) return;
    goStatus.textContent = message;
    goStatus.hidden = !message;
  }

  function syncPaymentEnvironment() {
    const ctx = getMiniAppContext();
    const bridgeReady = Boolean(ctx) && canRequestPayment(ctx.contractVersion);
    if (deeplinkBox) deeplinkBox.hidden = bridgeReady;
    if (depositHelp) {
      depositHelp.textContent = bridgeReady
        ? 'Native Aliencoin deposits confirm on-chain via the Alien Payments webhook (no fee on deposits; 5% fee applies only to the gross pool pot).'
        : 'In web browser mode you can stake from your existing balance or open the Mini App inside Alien to deposit ALIEN.';
    }
    return bridgeReady;
  }

  function renderBalances(account) {
    if (!account) return;
    if (availableEl) availableEl.textContent = account.availableDisplay;
    if (escrowedEl) escrowedEl.textContent = account.escrowedDisplay;
    if (pendingEl) pendingEl.textContent = account.pendingWithdrawalDisplay;
    if (chipBalance) chipBalance.textContent = account.availableDisplay;
  }

  function renderDepositTiers(tiers = []) {
    if (!tiersEl) return;
    const bridgeReady = syncPaymentEnvironment();
    tiersEl.innerHTML = '';

    for (const tier of tiers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button button--quiet button--small';
      btn.textContent = `Deposit ${tier.label}`;
      btn.disabled = !bridgeReady || busy;
      btn.addEventListener('click', () => {
        void handleDeposit(tier);
      });
      tiersEl.append(btn);
    }
  }

  function renderPools(pools = []) {
    if (!poolsList) return;
    if (!pools.length) {
      poolsList.innerHTML = '<p class="arena-muted">No pools available right now.</p>';
      return;
    }

    poolsList.innerHTML = '';
    for (const pool of pools) {
      const card = document.createElement('article');
      card.className = 'pool-card';

      const kindLabel =
        pool.kind === 'pvp'
          ? '1v1 PvP'
          : pool.kind === 'bracket'
            ? 'Bracket'
            : 'Daily Ladder';

      card.innerHTML = `
        <div class="pool-card__top">
          <h4 class="pool-card__title">${escapeHtml(pool.title)}</h4>
          <span class="arena-badge">${escapeHtml(kindLabel)} · ${escapeHtml(pool.status)}</span>
        </div>
        <div class="pool-card__meta">
          <span>Stake: ${escapeHtml(pool.stakeDisplay)}</span>
          <span>Players: ${pool.playerCount}/${pool.maxPlayers}</span>
          <span>Gross pot: ${escapeHtml(pool.grossPotDisplay)}</span>
          <span>5% fee: ${escapeHtml(pool.feeDisplay)}</span>
          <span>Winner pool: ${escapeHtml(pool.netPayoutDisplay)}</span>
        </div>
      `;

      const actions = document.createElement('div');
      actions.className = 'pool-card__actions';

      if (pool.status === 'open') {
        if (!pool.myStatus) {
          const joinBtn = document.createElement('button');
          joinBtn.type = 'button';
          joinBtn.className = 'button button--primary button--small';
          joinBtn.textContent = `Stake ${pool.stakeDisplay}`;
          joinBtn.addEventListener('click', () => {
            void handleJoinPool(pool);
          });
          actions.append(joinBtn);
        } else if (pool.myStatus === 'joined' || pool.myStatus === 'running') {
          const playBtn = document.createElement('button');
          playBtn.type = 'button';
          playBtn.className = 'button button--primary button--small';
          playBtn.textContent = 'Play Staked Run';
          playBtn.addEventListener('click', () => {
            void handleStartPoolRun(pool);
          });
          actions.append(playBtn);
        } else if (pool.myStatus === 'completed') {
          const doneTag = document.createElement('span');
          doneTag.className = 'arena-badge';
          doneTag.textContent = `Submitted: ${pool.myScore ?? 0} pts`;
          actions.append(doneTag);
        }
      }

      const lbBtn = document.createElement('button');
      lbBtn.type = 'button';
      lbBtn.className = 'button button--quiet button--small';
      lbBtn.textContent = 'Leaderboard';
      lbBtn.addEventListener('click', () => {
        void handleOpenLeaderboard(pool);
      });
      actions.append(lbBtn);

      card.append(actions);
      poolsList.append(card);
    }
  }

  async function refresh() {
    if (!api.enabled) {
      syncPaymentEnvironment();
      showNotice(
        'Set VITE_API_BASE_URL to your deployed Cloudflare Worker (https://toon-man-api.sbagambisa.workers.dev) to enable live ALIEN deposits, pools, and payouts.',
        'info',
      );
      if (poolsList) {
        poolsList.innerHTML =
          '<p class="arena-muted">Free Play works offline right now. Deploy the Worker in <code>worker/</code> to activate staked pools.</p>';
      }
      return;
    }

    try {
      const [me, poolsData] = await Promise.all([api.getMe(), api.getPools()]);
      renderBalances(me.account);
      renderDepositTiers(me.depositTiers);
      renderPools(poolsData.pools);
    } catch (error) {
      showNotice(error?.message ?? 'Could not load Arena data.', 'error');
    }
  }

  async function handleDeposit(tier) {
    const ctx = getMiniAppContext();
    if (!ctx) return;

    busy = true;
    showNotice(`Creating invoice for ${tier.label}…`);
    try {
      const invoiceData = await api.createInvoice(tier.id);
      const result = await payWithAlienBridge({
        ...invoiceData,
        contractVersion: ctx.contractVersion,
      });

      if (result.ok) {
        showNotice(
          `Payment sent! Waiting for on-chain webhook confirmation (${result.txHash?.slice(0, 10) ?? 'tx pending'}).`,
          'success',
        );
        window.setTimeout(() => void refresh(), 2500);
      } else if (result.status === 'cancelled') {
        showNotice('Payment cancelled.', 'info');
      } else {
        showNotice(
          result.error?.message ?? `Payment failed (${result.errorCode ?? 'unknown'}).`,
          'error',
        );
      }
    } catch (error) {
      showNotice(error?.message ?? 'Could not start deposit.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleJoinPool(pool) {
    try {
      showNotice(`Joining ${pool.title}…`);
      await api.joinPool(pool.poolId);
      showNotice(`Stake locked in ${pool.title}. Ready to run!`, 'success');
      await refresh();
    } catch (error) {
      showNotice(error?.message ?? 'Could not join pool.', 'error');
    }
  }

  async function handleStartPoolRun(pool) {
    try {
      const started = await api.startRun({ poolId: pool.poolId });
      close();
      setGameOverStatus('');
      onStartStakedRun(started);
    } catch (error) {
      showNotice(error?.message ?? 'Could not start staked run.', 'error');
    }
  }

  async function handleOpenLeaderboard(pool) {
    if (!lbSection || !lbList || !lbTitle) return;
    try {
      const data = await api.getPool(pool.poolId);
      lbTitle.textContent = `${data.pool.title} · Leaderboard`;
      lbList.innerHTML = '';

      if (!data.leaderboard.length) {
        lbList.innerHTML = '<li><span>No runs submitted yet</span><span>—</span></li>';
      } else {
        for (const row of data.leaderboard) {
          const li = document.createElement('li');
          const scoreLabel = row.score === null ? 'pending' : `${row.score} pts`;
          li.innerHTML = `<span>#${row.rank} ${escapeHtml(row.player)}${row.isMe ? ' (you)' : ''}</span><span>${escapeHtml(scoreLabel)} · ${escapeHtml(row.payoutDisplay)}</span>`;
          lbList.append(li);
        }
      }
      lbSection.hidden = false;
    } catch (error) {
      showNotice(error?.message ?? 'Could not load leaderboard.', 'error');
    }
  }

  function open() {
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    void refresh();
  }

  function close() {
    if (dialog?.open) dialog.close();
  }

  openBtn?.addEventListener('click', open);
  readyBtn?.addEventListener('click', open);
  goBtn?.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  refreshBtn?.addEventListener('click', () => {
    void refresh();
  });
  lbClose?.addEventListener('click', () => {
    if (lbSection) lbSection.hidden = true;
  });

  withdrawForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const amountUnits = decimalAlienToBaseUnits(withdrawAmount?.value);
    if (!amountUnits || amountUnits <= 0n) {
      showNotice('Enter a valid ALIEN withdrawal amount.', 'error');
      return;
    }
    try {
      const result = await api.requestWithdrawal({
        amountUnits: amountUnits.toString(),
        destination: withdrawDest?.value ?? '',
      });
      showNotice(
        `Withdrawal queued (${result.withdrawalId.slice(0, 8)}…). Remaining: ${result.availableDisplay}`,
        'success',
      );
      if (withdrawAmount) withdrawAmount.value = '';
      await refresh();
    } catch (error) {
      showNotice(error?.message ?? 'Withdrawal request failed.', 'error');
    }
  });

  linkCreateBtn?.addEventListener('click', async () => {
    try {
      const data = await api.createLinkCode();
      if (linkCodeOutput) {
        linkCodeOutput.textContent = data.code;
        linkCodeOutput.hidden = false;
      }
      showNotice('Share this 6-character code with your other session (valid 10 min).', 'success');
    } catch (error) {
      showNotice(error?.message ?? 'Could not generate link code.', 'error');
    }
  });

  linkRedeemForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = String(linkCodeInput?.value ?? '').trim().toUpperCase();
    if (!code) return;
    try {
      await api.redeemLinkCode(code);
      showNotice('Accounts linked! Balances are now unified.', 'success');
      if (linkCodeInput) linkCodeInput.value = '';
      await refresh();
    } catch (error) {
      showNotice(error?.message ?? 'Could not link account.', 'error');
    }
  });

  return {
    open,
    close,
    refresh,
    setGameOverStatus,
    syncBalanceQuietly: async () => {
      if (!api.enabled) return;
      try {
        const me = await api.getMe();
        renderBalances(me.account);
      } catch {
        // Keep Arena chip clickable without interrupting game startup
      }
    },
  };
}
