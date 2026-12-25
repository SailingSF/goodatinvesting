// UI rendering for MegaWatt Tycoon — CFO status bar, Deals (CoreWeave contract-backed financing),
// Build (Infinite Hall Leasing + 1-click Quick Deploy), Debt, Market & P&L,
// Live Chart Dock (GPU market / finances), Pod Inspector, and Wall Street Tear Sheet.

import {
  BANKRUPT_CASH,
  CAMPAIGN_MONTHS,
  LTV_CALL,
  STRESS_SPOT_CUT,
  getCollateralTests,
  HALL_TEMPLATES,
  HALVING_MONTH,
  RATE_FLOOR_MW_YR,
  SCENARIOS,
  computeFinalScore,
  computeSpotPrices,
  estimatePodUnitEcon,
  findFreeBaysForPod,
  forkState,
  formatMonthDate,
  getAvailableContractDeals,
  getBorrowingHeadroom,
  getContractRate,
  getLockVsSpot,
  getLeaseOptions,
  getLosingPods,
  getNav,
  getPodPrice,
  getPodSpec,
  getTotalDebt,
  projectCash,
  signContractDeal,
  spotToMwYr
} from './sim.js';

export const CHIP_COLORS = {
  a100: '#64748b',
  h100: '#fbbf24',
  h200: '#f97316',
  b200: '#38bdf8',
  b300: '#818cf8',
  mi300x: '#f87171',
  gb200: '#2dd4bf',
  gb300: '#10b981',
  mi355x: '#ec4899',
  rubin: '#c084fc'
};
const spotChartView = {
  unit: 'mw',
  focus: 'b200', // chip with the soft fill: the selected pod's, else B200
  hoverMonth: null,
  shown: new Set(['h100', 'h200', 'b200', 'b300', 'gb300', 'rubin'])
};

export function fmtM(usd, digits = 1) {
  if (usd < 0) return `-${fmtM(-usd, digits)}`;
  if (Math.abs(usd) >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (Math.abs(usd) >= 1e6) return `$${(usd / 1e6).toFixed(digits)}M`;
  if (Math.abs(usd) >= 1e3) return `$${Math.round(usd / 1e3)}k`;
  return `$${Math.round(usd)}`;
}

export function fmtSignedM(usd, digits = 2) {
  const s = usd >= 0 ? '+' : '-';
  return `${s}${fmtM(Math.abs(usd), digits)}`;
}

export function renderHud(state) {
  const pnl = state.lastPnL;
  const cashEl = document.getElementById('kpi-cash');
  cashEl.textContent = fmtM(state.cash);
  cashEl.className = `kpi-val ${state.cash < 0 ? 'bad' : state.cash > 15e6 ? 'good' : ''}`;

  document.getElementById('kpi-debt').textContent = fmtM(getTotalDebt(state));
  document.getElementById('kpi-mw').textContent = `${pnl.activeMw.toFixed(2)} / ${pnl.mwCap.toFixed(1)} MW`;

  document.getElementById('hud-date').textContent = formatMonthDate(state.month);
  document.getElementById('hud-progress').style.width = `${Math.min(100, (state.month / CAMPAIGN_MONTHS) * 100)}%`;

  const clockEl = document.getElementById('hud-clock-state');
  if (clockEl) {
    clockEl.textContent = state.paused ? 'PAUSED' : `LIVE ${state.speed}×`;
    clockEl.className = `clock-pill ${state.paused ? 'paused' : 'live'}`;
  }

  const scenPill = document.getElementById('hud-scenario');
  scenPill.textContent = state.twitterMathActive ? 'TWITTER MATH' : state.scenario.badge;
  scenPill.style.background = state.twitterMathActive ? '#f59e0b' : state.scenario.color;
  scenPill.style.color = '#06101f';

  document.getElementById('btn-reality').classList.toggle('hidden', !state.twitterMathActive);
  renderCfoBar(state);
  renderTelemetryDock(state);
}

// One-glance answer to "am I OK?": status, the monthly cash equation, runway to default, what's coming, score.
export function getFinancialStatus(state) {
  const pnl = state.lastPnL;
  const fcf = pnl.freeCashFlow;
  const opex = pnl.powerCost + pnl.coloCost + pnl.maintCost + pnl.sgaCost + pnl.teamCost + pnl.slaPenalties;
  const debtSvc = pnl.interest + pnl.principal;
  const runway = fcf < 0 ? Math.max(0, (state.cash - BANKRUPT_CASH) / -fcf) : Infinity;

  let level = 'good';
  let label = 'SELF-FUNDING';
  if (state.pods.length === 0) {
    level = 'idle';
    label = 'NO REVENUE YET';
  } else if (state.cash < BANKRUPT_CASH) {
    level = 'bad';
    label = `DEFAULT WARNING ${state.negativeCashMonths}/2`;
  } else if (fcf < 0 && runway <= 6) {
    level = 'bad';
    label = 'CASH CRUNCH';
  } else if (fcf < 0) {
    level = 'warn';
    label = 'BURNING CASH';
  }

  const bullets = state.debts
    .filter((d) => !d.amortizing && d.monthsLeft <= 24)
    .sort((a, b) => a.monthsLeft - b.monthsLeft);
  const losers = getLosingPods(state);
  const score = computeFinalScore(state);

  // Stress test: spot revenue −40% (roughly median → p25) with costs and debt service unchanged
  const stressFcf = fcf - STRESS_SPOT_CUT * (pnl.spotRevenue || 0) * (1 - state.econ.facility_costs.sga_rev_pct);
  const stressRunway = stressFcf < 0 ? Math.max(0, (state.cash - BANKRUPT_CASH) / -stressFcf) : Infinity;
  if (level === 'good' && stressFcf < 0) {
    level = 'warn';
    label = 'FRAGILE';
  }
  const worstLtv = getCollateralTests(state).sort((a, b) => b.ltv - a.ltv)[0] || null;

  return { fcf, opex, debtSvc, runway, level, label, bullets, losers, score, stressFcf, stressRunway, worstLtv };
}

// Best cash purchase right now: shortest spot payback among pods that fit an open bay and the bank balance.
export function getBestBuy(state) {
  let best = null;
  for (const p of state.econ.pods) {
    if (p.id === 'rubin' && state.month < state.scenario.rubinMonth) continue;
    const bay = findFreeBaysForPod(state, p.id, 1)[0];
    if (!bay) continue;
    const econ = estimatePodUnitEcon(state, p, 'spot', bay.hall);
    if (!Number.isFinite(econ.paybackYrs)) continue;
    if (!best || econ.paybackYrs < best.econ.paybackYrs) best = { spec: p, bay, econ };
  }
  return best;
}

// The single most useful thing to do next, with a one-click action (data-cfo = tab:<id> | evict | buy:<podId>).
export function getNextMove(state, f = getFinancialStatus(state)) {
  if (state.pods.length === 0) {
    return { tone: 'idle', text: 'Start here: sign a contract deal — the customer contract lets you borrow 85% of the hardware cost.', btn: 'Open Deals', act: 'tab:deals' };
  }
  if (f.losers.length) {
    const lossMo = f.losers.reduce((a, p) => a - p.lastNetCashMo, 0);
    return { tone: 'bad', text: `${f.losers.length} pod${f.losers.length > 1 ? 's' : ''} on spot ${f.losers.length > 1 ? 'lose' : 'loses'} ${fmtM(lossMo)}/mo — rent is below power + colo (Free GPU Paradox).`, btn: f.losers.length > 1 ? `Evict all ${f.losers.length}` : 'Evict it', act: 'evict' };
  }
  if (f.worstLtv && f.worstLtv.ltv > 0.75) {
    return { tone: 'bad', text: `Lender LTV on ${f.worstLtv.label} is ${Math.round(f.worstLtv.ltv * 100)}% (margin call at ${Math.round(LTV_CALL * 100)}%). Pay it down or re-lock those pods before spot slips further.`, btn: 'Open Debt', act: 'tab:capital' };
  }
  if (f.level === 'bad') {
    return { tone: 'bad', text: `Only ${Math.floor(f.runway)} mo of runway. Take a customer prepayment (click a contracted pod) or draw debt.`, btn: 'Open Debt', act: 'tab:capital' };
  }
  const bullet = f.bullets[0];
  if (bullet && bullet.monthsLeft <= 12 && state.cash < bullet.principal) {
    return { tone: 'bad', text: `${fmtM(bullet.principal)} bullet note due ${formatMonthDate(state.month + bullet.monthsLeft)} and you only hold ${fmtM(state.cash)}. Build cash now.`, btn: 'Open Debt', act: 'tab:capital' };
  }
  const best = getBestBuy(state);
  if (best && best.econ.paybackYrs < 3 && state.cash >= best.econ.cost + 2_000_000) {
    return { tone: 'good', text: `Best buy: ${best.spec.short} in ${best.bay.hall.name} — pays back in ${best.econ.paybackYrs.toFixed(1)} yrs at today's spot.`, btn: 'Compare & buy', act: `buy:${best.spec.id}` };
  }
  if (!best) {
    return { tone: 'warn', text: 'No open bay with a positive payback. Lease a hall (Build) or sign a deal that brings its own space.', btn: 'Open Build', act: 'tab:build' };
  }
  return { tone: 'good', text: 'Nothing urgent. Let the cash build — hit ▶ Play.', btn: null, act: null };
}

export function renderCfoBar(state) {
  const el = document.getElementById('cfo-bar');
  if (!el) return;
  const pnl = state.lastPnL;
  const f = getFinancialStatus(state);
  const runwayTxt = !Number.isFinite(f.runway)
    ? '<b class="good">∞</b>'
    : `<b class="${f.runway <= 6 ? 'bad' : 'warn'}">${f.runway < 1 ? '<1' : Math.floor(f.runway)} mo</b>`;

  const move = getNextMove(state, f);

  el.className = `cfo-bar lvl-${f.level}`;
  el.innerHTML = `
    <span class="cfo-status">${f.label}</span>
    <span class="cfo-eq" title="Last month's cash waterfall">
      Rev <b class="good">${fmtM(pnl.revenue)}</b> − OpEx <b>${fmtM(f.opex)}</b> − Debt <b class="warn">${fmtM(f.debtSvc)}</b>
      = <b class="${f.fcf >= 0 ? 'good' : 'bad'}">${fmtSignedM(f.fcf, 1)}/mo</b>
    </span>
    <span class="cfo-item" title="Months until cash falls below ${fmtM(BANKRUPT_CASH)} (2 straight months there = Chapter 11)">Runway ${runwayTxt}</span>
    ${state.pods.length ? `<span class="cfo-item" title="Same month, but spot revenue ${Math.round(STRESS_SPOT_CUT * 100)}% lower: roughly the Polymarket median → p25 gap">If spot −${Math.round(STRESS_SPOT_CUT * 100)}%: <b class="${f.stressFcf >= 0 ? 'good' : 'bad'}">${fmtSignedM(f.stressFcf, 1)}/mo</b>${Number.isFinite(f.stressRunway) ? ` <b class="bad">(${Math.floor(f.stressRunway)} mo)</b>` : ''}</span>` : ''}
    <span class="cfo-move ${move.tone}"><b>NEXT MOVE</b> <span class="cfo-txt" title="${move.text}">${move.text}</span>${move.btn ? ` <button class="cfo-act" data-cfo="${move.act}">${move.btn} →</button>` : ''}</span>
    <span class="cfo-score" title="Your score: net asset value ÷ starting equity. NAV = cash + aging hardware at resale value (about half of cost when new) − debt, so it dips right after you buy or borrow">
      NAV <b>${fmtM(f.score.finalVal)}</b> · <b class="${f.score.moic >= 1 ? 'good' : 'bad'}">${f.score.moic.toFixed(2)}× MOIC</b>
    </span>`;
}

export function renderTelemetryDock(state) {
  const dock = document.getElementById('telemetry-dock');
  if (!dock) return;
  if (dock.dataset.view === 'cash') {
    renderCashPanel(state);
    return;
  }

  const pnl = state.lastPnL;
  const hist = state.history;

  const marginEl = document.getElementById('tele-margin');
  if (marginEl) {
    marginEl.textContent = pnl.revenue > 1
      ? `${pnl.ebitdaMarginPct.toFixed(0)}% EBITDA · ${fmtSignedM(pnl.freeCashFlow, 1)} FCF`
      : 'Sign a Deal to start earning';
    marginEl.style.color = pnl.ebitdaMarginPct >= 40 ? '#10b981' : pnl.ebitdaMarginPct >= 15 ? '#f59e0b' : '#94a3b8';
  }

  const levEl = document.getElementById('tele-leverage');
  if (levEl) {
    levEl.textContent = `${pnl.netDebtToEbitda.toFixed(1)}× Debt/EBITDA`;
    levEl.style.color = pnl.netDebtToEbitda > 5 ? '#ef4444' : pnl.netDebtToEbitda > 3 ? '#f59e0b' : '#38bdf8';
  }

  const mwEl = document.getElementById('tele-mwrev');
  if (mwEl) {
    mwEl.textContent = pnl.revPerMwYrM > 0 ? `$${pnl.revPerMwYrM.toFixed(1)}M/MW-yr` : '$0.0M/MW-yr';
    mwEl.style.color = pnl.revPerMwYrM >= 22.5 ? '#10b981' : pnl.revPerMwYrM >= 14.9 ? '#f59e0b' : '#ec4899';
  }

  drawSparkCanvas(
    document.getElementById('tele-chart-margin'),
    hist,
    [
      { key: 'revenue', color: '#10b981', scale: 1e-6 },
      { key: 'totalCashCosts', color: '#f59e0b', scale: 1e-6 }
    ],
    {
      ySuffix: 'M',
      emptyText: 'Hit ▶ Play or Sign a Deal to stream Revenue vs. Costs',
      overlayPctKey: 'ebitdaMarginPct',
      overlayPctColor: '#38bdf8'
    }
  );

  drawSparkCanvas(
    document.getElementById('tele-chart-balance'),
    hist,
    [
      { key: 'cash', color: '#10b981', scale: 1e-6 },
      { key: 'totalDebt', color: '#ef4444', scale: 1e-6 },
      { key: 'equityValue', color: '#38bdf8', scale: 1e-6 }
    ],
    { ySuffix: 'M', emptyText: 'Tracks Cash, Contract Debt & Equity Value' }
  );

  drawSparkCanvas(
    document.getElementById('tele-chart-spread'),
    hist,
    [{ key: 'revPerMwYrM', color: '#ec4899', scale: 1 }],
    {
      ySuffix: 'M',
      minMaxY: 32,
      emptyText: 'Your Fleet $/MW-yr vs. the 6.7× Megawatt Spread',
      refLines: [
        { val: 22.5, color: '#10b981' },
        { val: 14.9, color: '#f59e0b' },
        { val: 7.5, color: '#64748b' }
      ]
    }
  );
}

function drawSparkCanvas(canvas, hist, series, opts = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 34, r: 8, t: 6, b: 14 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  if (!hist || hist.length < 1) {
    ctx.fillStyle = '#64748b';
    ctx.font = '600 10px "Space Grotesk", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.emptyText || 'Waiting for data…', w / 2, h / 2 + 3);
    return;
  }

  let maxY = opts.minMaxY || 1;
  let minY = 0;
  for (const row of hist) {
    for (const s of series) {
      const v = (row[s.key] || 0) * (s.scale || 1);
      if (v > maxY) maxY = v;
      if (v < minY) minY = v;
    }
  }
  maxY *= 1.15;
  if (minY < 0) minY *= 1.15;
  const spanY = Math.max(0.5, maxY - minY);
  const yToPx = (v) => pad.t + ph - ((v - minY) / spanY) * ph;
  const xToPx = (i) => pad.l + (hist.length === 1 ? pw * 0.5 : (i / (hist.length - 1)) * pw);

  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#64748b';
  ctx.font = '600 9px "Space Grotesk", monospace';
  ctx.textAlign = 'right';
  for (const frac of [0, 0.5, 1]) {
    const val = minY + spanY * frac;
    const py = yToPx(val);
    ctx.beginPath();
    ctx.moveTo(pad.l, py);
    ctx.lineTo(w - pad.r, py);
    ctx.stroke();
    ctx.fillText(`$${val.toFixed(val >= 10 ? 0 : 1)}${opts.ySuffix || ''}`, pad.l - 4, py + 3);
  }

  if (opts.refLines) {
    ctx.save();
    ctx.setLineDash([4, 3]);
    for (const rl of opts.refLines) {
      const py = yToPx(rl.val);
      if (py >= pad.t && py <= h - pad.b) {
        ctx.strokeStyle = rl.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.l, py);
        ctx.lineTo(w - pad.r, py);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  for (const s of series) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    hist.forEach((row, i) => {
      const v = (row[s.key] || 0) * (s.scale || 1);
      const px = xToPx(i);
      const py = yToPx(v);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  if (opts.overlayPctKey) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = opts.overlayPctColor || '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    hist.forEach((row, i) => {
      const pct = Math.max(-20, Math.min(100, row[opts.overlayPctKey] || 0));
      const px = xToPx(i);
      const py = pad.t + ph - ((pct + 20) / 120) * ph;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.restore();
  }
}

export function renderTicker(state) {
  const el = document.getElementById('ticker-content');
  const sp = state.spotPrices;
  const live = `LIVE (${formatMonthDate(state.month)}): ${state.month >= state.scenario.rubinMonth ? `Rubin $${sp.rubin.toFixed(2)}/hr · ` : ""}B200 $${sp.b200.toFixed(2)}/hr · B300 $${sp.b300.toFixed(2)}/hr · H200 $${sp.h200.toFixed(2)}/hr · H100 $${sp.h100.toFixed(2)}/hr · A100 $${sp.a100.toFixed(2)}/hr`;
  el.textContent = [live, ...state.tickerItems.slice(0, 6)].join('   ✦   ');
}

export function renderDrawer(state, activeTab, placementPodType, selectedEmptyBay, actions) {
  const body = document.getElementById('drawer-body');
  // The drawer is rebuilt every month: keep open sections and scroll position unless the tab changed
  const sameTab = body.dataset.tab === activeTab;
  const open = sameTab ? [...body.querySelectorAll('details')].map((d) => d.open) : [];
  const scroll = sameTab ? body.scrollTop : 0;
  body.dataset.tab = activeTab;
  if (activeTab === 'deals') renderDealsTab(state, body, actions);
  else if (activeTab === 'build') renderBuildTab(state, body, placementPodType, selectedEmptyBay, actions);
  else if (activeTab === 'capital') renderCapitalTab(state, body, actions);
  else if (activeTab === 'market') renderMarketTab(state, body);
  body.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
  body.scrollTop = scroll;
}

// TAB 1: COREWEAVE CONTRACT-BACKED FINANCING DEALS!
function renderDealsTab(state, body, actions) {
  const deals = getAvailableContractDeals(state);
  const slCount = state.pods.filter((p) => p.isSecondLife).length;

  const dealCards = deals
    .map((d) => {
      const hasTail = d.tailMonths > 0;
      const tailText = hasTail
        ? `⚠️ <strong>${d.tailMonths}-Mo Re-Lease Tail!</strong> Contract ends M${state.month + d.contractMonths} (${formatMonthDate(d.futureMonth)}), debt runs ${d.debtMonths}m. Must pay off remaining loan from depreciated spot (~$${d.futureSpotHr.toFixed(2)}/hr)!`
        : `♻️ <strong>Second Life (After ${d.contractMonths}m):</strong> Debt hits $0 at contract end — you keep ${d.podCount} paid-off ${d.spec.short} pods on ${formatMonthDate(d.futureMonth)} spot (~$${d.futureSpotHr.toFixed(2)}/hr, est. ${fmtSignedM(d.estSecondLifeNetMo, 1)}/mo).`;

      let btnHtml = '';
      if (state.month < d.availableMonth) {
        btnHtml = `<button class="act-btn" style="width:100%" disabled>Signed. Next offer from this customer ${formatMonthDate(d.availableMonth)}</button>`;
      } else if (!d.hasSpace) {
        const needTpl = d.spec.cooling === 'liquid' ? 'liquid' : 'air';
        const tpl = HALL_TEMPLATES[needTpl];
        btnHtml = `<button class="act-btn" data-lease-for-deal="${needTpl}" style="width:100%" ${state.cash < tpl.setup_capex ? 'disabled' : ''}>
          Need ${d.podCount} ${d.spec.cooling.toUpperCase()} Bays (have ${d.freeBaysCount}) — Lease ${tpl.short} (${fmtM(tpl.setup_capex)})
        </button>`;
      } else {
        btnHtml = `<button class="act-btn primary" data-sign-deal="${d.id}" style="width:100%" ${!d.canAfford ? 'disabled' : ''}>
          Sign &amp; Finance ${d.podCount}× ${d.spec.short} (${fmtM(d.equityDown)} Down + ${fmtM(d.loanAmount)} Debt) →
        </button>`;
      }

      return `<div class="deal-card" data-preview-deal="${d.id}">
        <div class="deal-head">
          <div>
            <div class="deal-title">${d.customer}</div>
            <div style="font-size:0.68rem;color:var(--muted);margin-top:2px;">
              ${d.podCount}× ${d.spec.name} · <strong>$${d.mwYrM.toFixed(1)}M/MW-yr</strong>${d.mwYrM < d.launchMwYrM - 0.05 ? ` <s style="opacity:.6">$${d.launchMwYrM.toFixed(1)}M</s>` : ''} · ${d.contractMonths}m contract
            </div>
          </div>
          <span class="deal-badge" style="background:${d.badgeColor}22;color:${d.badgeColor};border:1px solid ${d.badgeColor}66">${d.badge}</span>
        </div>

        <div class="deal-stack">
          <div><small>CapEx</small><strong>${fmtM(d.totalCapex)}</strong></div>
          <div><small>Loan (${Math.round(d.ltv * 100)}%)</small><strong style="color:#f59e0b">${fmtM(d.loanAmount)}</strong></div>
          <div><small>Your Down</small><strong style="color:#38bdf8">${fmtM(d.equityDown)}</strong></div>
          <div><small>Net/Mo*</small><strong style="color:${d.netDuringContractMo >= 0 ? '#10b981' : '#ef4444'}">${fmtSignedM(d.netDuringContractMo, 1)}</strong></div>
        </div>

        <div class="deal-tail-note ${hasTail ? 'warn' : ''}">${tailText}</div>
        <div style="font-size:0.68rem;color:var(--muted);line-height:1.35;">${d.lesson}</div>
        ${btnHtml}
      </div>`;
    })
    .join('');

  const spotTypes = [...new Set(state.pods.filter((p) => p.contractId === 'spot').map((p) => p.typeId))];
  const fleetRows = spotTypes.map((id) => {
    const pods = state.pods.filter((p) => p.typeId === id && p.contractId === 'spot');
    const net = pods.reduce((a, p) => a + p.lastNetCashMo, 0);
    return `<div class="fleet-row">
      <img src="./assets/pods/${id}.png" alt="" />
      <span><strong>${pods.length}× ${pods[0].short}</strong><small class="${net >= 0 ? 'good' : 'bad'}">${fmtSignedM(net, 1)}/mo last month</small></span>
      <button class="act-btn primary" data-cfo="lease:${id}">Compare →</button>
    </div>`;
  }).join('');

  body.innerHTML = `
    ${fleetRows ? `<div class="sec-title"><span>Your GPUs on Spot</span><span>Lock in or keep riding</span></div><div class="card-box">${fleetRows}</div>` : ''}
    <div class="card-box" style="border-color:rgba(56,189,248,0.45)">
      <h4>The CoreWeave Playbook (Contract-Backed Debt)</h4>
      <p>Sign a multi-year customer contract to borrow <strong>80–85% of the GPU CapEx</strong> upfront! Contract cash flows service the loan; once the contract ends, <strong>you keep the GPUs</strong> and sell them on the depreciated spot market (<strong>Second Life</strong>).${slCount > 0 ? `<br><span style="color:#d8b4fe;font-weight:700">Currently ${slCount} pod(s) operating in Second Life!</span>` : ''}</p>
    </div>

    <div class="sec-title"><span>Turnkey Contract + Debt Deals</span><span>*After debt service</span></div>
    <p style="font-size:0.68rem;color:var(--muted);margin:-2px 0 8px;line-height:1.35;">Lock rates are priced off the market's forward curve — every month you wait, a new contract prices in more of the 2028+ decline (floor: the $${RATE_FLOOR_MW_YR}M TPU v7 line).</p>
    ${dealCards}
  `;

  body.querySelectorAll('[data-sign-deal]').forEach((btn) => {
    btn.onclick = () => actions.onSignDeal(btn.dataset.signDeal);
  });
  // Hovering (or tabbing to) a deal ghosts its effect onto the forecast charts
  body.querySelectorAll('[data-preview-deal]').forEach((card) => {
    const show = () => {
      const fork = forkState(state);
      const res = signContractDeal(fork, card.dataset.previewDeal);
      if (res.ok) renderCashPanel(state, { rows: projectCash(fork), nav: getNav(fork), label: `with ${res.deal.podCount}× ${res.deal.spec.short} deal` });
    };
    const hide = () => renderCashPanel(state);
    card.onpointerenter = show;
    card.onpointerleave = hide;
    card.addEventListener('focusin', show);
    card.addEventListener('focusout', hide);
  });
  body.querySelectorAll('[data-lease-for-deal]').forEach((btn) => {
    btn.onclick = () => actions.onLeaseHall(btn.dataset.leaseForDeal);
  });
}

// TAB 2: INFINITE HALL LEASING + DIRECT HARDWARE BUILD (QUICK DEPLOY OR MANUAL MAP)
function renderBuildTab(state, body, placementPodType, selectedEmptyBay, actions) {
  const leaseButtons = Object.values(HALL_TEMPLATES)
    .filter((tpl) => tpl.id !== 'miner') // the post-halving free-power PPA is the miner story
    .map((tpl) => {
      const locked = tpl.unlockMonth && state.month < tpl.unlockMonth;
      const can = !locked && state.cash >= tpl.setup_capex;
      const sub = locked
        ? `Unlocks ${formatMonthDate(tpl.unlockMonth)} (BTC halving)`
        : tpl.power_kwh === 0
          ? `$0/kWh · ${Math.round(tpl.curtail * 100)}% curtailed · AIR`
          : `${tpl.cols * tpl.rows} bays · ${tpl.mw_cap.toFixed(1)} MW · ${tpl.cooling.toUpperCase()}`;
      return `<button class="lease-btn ${tpl.power_kwh === 0 ? 'ppa' : ''}" data-lease-hall="${tpl.id}" ${!can ? 'disabled' : ''} title="${tpl.desc}">
        <strong>+ ${tpl.short} (${fmtM(tpl.setup_capex)})</strong>
        <small>${sub}</small>
      </button>`;
    })
    .join('');

  const targetBayBanner = selectedEmptyBay
    ? `<div class="card-box" style="border-color:var(--accent);padding:8px 10px;display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:0.74rem;color:#bae6fd"><strong>Target Bay Locked!</strong> The first pod you buy goes into this bay.</span>
        <button class="mini-btn" id="btn-clear-bay">Clear</button>
      </div>`
    : '';

  const rows = state.econ.pods.map((p) => {
    const locked = p.id === 'rubin' && state.month < state.scenario.rubinMonth;
    const bay = !locked ? findFreeBaysForPod(state, p.id, 1)[0] : null;
    const econ = estimatePodUnitEcon(state, p, 'spot', bay ? bay.hall : null);
    const rank = locked ? 1e9 : !bay ? 1e6 + econ.paybackYrs : econ.paybackYrs;
    return { p, locked, bay, econ, rank: Number.isFinite(rank) ? rank : 1e7 };
  });
  rows.sort((a, b) => a.rank - b.rank);
  const bestId = rows[0] && rows[0].bay && Number.isFinite(rows[0].econ.paybackYrs) ? rows[0].p.id : null;
  const losers = getLosingPods(state);

  const podCard = ({ p, locked, bay, econ }) => {
      const selected = placementPodType === p.id;
      const listPrice = p.id === 'a100' ? p.capex_pod_usd * (1 - p.used_discount_pct) : p.capex_pod_usd;
      const netColor = econ.netMo >= 0 ? '#10b981' : '#ef4444';
      const pbTxt = Number.isFinite(econ.paybackYrs) && econ.paybackYrs < 25 ? `${econ.paybackYrs.toFixed(1)}y` : '∞';
      const canCash = !locked && state.cash >= econ.cost;

      return `<div class="pod-card ${selected ? 'selected' : ''} ${locked ? 'locked' : ''}" style="cursor:default">
        <img src="./assets/pods/${p.id}.png" alt="${p.short}" />
        <div>
          <div class="pod-card-top">
            <strong>${p.name}${p.id === bestId ? ' <span class="best-badge">BEST BUY</span>' : ''}</strong>
            <span class="pod-price">${econ.cost < listPrice * 0.97 ? `<s>${fmtM(listPrice)}</s> ` : ''}${fmtM(econ.cost)}</span>
          </div>
          <div class="pod-meta">
            <span class="chip-tag ${p.cooling === 'liquid' ? 'tag-liquid' : 'tag-air'}">${p.cooling.toUpperCase()}</span>
            ${p.vendor === 'AMD' ? '<span class="chip-tag tag-amd">ROCm</span>' : ''}
            ${p.node_hbm_gb >= 2100 ? '<span class="chip-tag tag-kimi">KIMI K3</span>' : ''}
            <span>${p.gpus} GPUs · ${p.it_mw} MW</span>
          </div>
          <div class="pod-hall-note">${bay ? `→ ${bay.hall.name}` : locked ? '' : `No open ${p.cooling === 'liquid' ? 'liquid' : 'air/miner'} bay — lease a hall`}</div>
          <div class="econ-strip">
            <div><small>Spot/hr</small><strong>$${econ.revHr.toFixed(2)}</strong></div>
            <div><small>OpEx/hr</small><strong>$${econ.cashOpexHr.toFixed(2)}</strong></div>
            <div><small>Net/mo</small><strong style="color:${netColor}">${fmtSignedM(econ.netMo, 1)}</strong></div>
            <div><small>Payback</small><strong>${pbTxt}</strong></div>
          </div>
          ${locked
            ? `<div class="pod-tagline" style="color:var(--purple)">Launches ${formatMonthDate(state.scenario.rubinMonth)}</div>`
            : `<div class="pod-actions">
                <button class="act-btn good" data-quick-pod="${p.id}" ${!canCash || !bay ? 'disabled' : ''}>Compare &amp; buy ${fmtM(econ.cost)} →</button>
              </div>`}
        </div>
      </div>`;
  };
  // Show what's actually worth buying; everything else (AMD trap, free-GPU-paradox A100...) one click away.
  const top = rows.filter((r) => r.bay && !r.locked && r.econ.netMo > 0).slice(0, 3);
  const rest = rows.filter((r) => !top.includes(r));
  const podCards = `${top.map(podCard).join('') || '<p style="font-size:0.72rem;color:var(--muted)">No open bay with positive cash flow — lease a hall above.</p>'}
    <details class="more"><summary>All chips (${rest.length} more)</summary>${rest.map(podCard).join('')}</details>`;

  body.innerHTML = `
    ${losers.length ? `<div class="card-box evict-box">
      <span><strong>${losers.length} money-losing pod${losers.length > 1 ? 's' : ''}</strong> on spot (rent &lt; power + colo). Evict to stop the bleed and free the bays.</span>
      <button class="act-btn danger" data-cfo="evict">${losers.length > 1 ? `Evict all ${losers.length}` : 'Evict it'}</button>
    </div>` : ''}
    <div class="sec-title"><span>Lease Unlimited Halls (${state.halls.length} Open)</span><span>Anytime</span></div>
    <div class="lease-grid">${leaseButtons}</div>

    ${targetBayBanner}

    <div class="sec-title"><span>Buy Hardware With Cash — Best Payback First</span><span>100% Equity</span></div>
    <p style="font-size:0.68rem;color:var(--muted);margin:-2px 0 8px;line-height:1.35;">Prices follow the rental market. Numbers assume the cheapest open hall the pod fits in.</p>
    ${podCards}

    <details class="more"><summary>Advanced: spares &amp; team</summary>
    <div class="card-box">
      <h4>NVL72 Hot Spare Reserve: ${Math.round(state.nvlSpareReserve * 100)}%</h4>
      <p>Meta Prometheus runs 13% spares (64 active + 8 in-rack). Cutting spares boosts billable GPUs but spikes rack faults &amp; SLA penalties.</p>
      <div class="btn-row">
        <button class="act-btn ${state.nvlSpareReserve === 0.04 ? 'active' : ''}" data-spare="0.04">4% YOLO</button>
        <button class="act-btn ${state.nvlSpareReserve === 0.08 ? 'active' : ''}" data-spare="0.08">8% Tight</button>
        <button class="act-btn ${state.nvlSpareReserve === 0.13 ? 'active' : ''}" data-spare="0.13">13% Meta Spec</button>
      </div>
    </div>

    <div class="card-box">
      <h4>Enterprise Team</h4>
      <div class="btn-row">
        <button class="act-btn" id="btn-hire-sales" ${state.salesLevel >= 3 ? 'disabled' : ''}>
          Sales AEs Lvl ${state.salesLevel}/3 (+3% util · $180k/m)
        </button>
        <button class="act-btn" id="btn-hire-rocm" ${state.rocmLevel >= 3 ? 'disabled' : ''}>
          ROCm Eng Lvl ${state.rocmLevel}/3 (+7.5% AMD · $320k/m)
        </button>
      </div>
    </div>
    </details>
  `;

  body.querySelectorAll('[data-lease-hall]').forEach((btn) => {
    btn.onclick = () => actions.onLeaseHall(btn.dataset.leaseHall);
  });
  body.querySelectorAll('[data-quick-pod]').forEach((btn) => {
    btn.onclick = () => actions.onQuickDeploy(btn.dataset.quickPod);
  });
  body.querySelectorAll('[data-spare]').forEach((btn) => {
    btn.onclick = () => actions.onSetSpares(parseFloat(btn.dataset.spare));
  });
  const clr = body.querySelector('#btn-clear-bay');
  if (clr) clr.onclick = () => actions.onClearSelectedBay();
  const sBtn = body.querySelector('#btn-hire-sales');
  if (sBtn) sBtn.onclick = () => actions.onHireSales();
  const rBtn = body.querySelector('#btn-hire-rocm');
  if (rBtn) rBtn.onclick = () => actions.onHireRocm();
}

// TAB 3: DEBT STACK, RE-LEASE TAIL MONITOR & CFO GYMNASTICS
function renderCapitalTab(state, body, actions) {
  const head = getBorrowingHeadroom(state);
  const ltvTests = getCollateralTests(state);
  const availMap = {
    ddtl: head.ddtlAvail,
    spv: head.spvAvail,
    senior_notes: head.seniorAvail,
    convertible: head.convAvail
  };

  const tranchesHtml = state.debts.length
    ? state.debts
        .map((d) => {
          const tailTag = d.tailMonths > 0 ? `<span class="tail-badge">${d.tailMonths}m TAIL RISK</span>` : '';
          const test = ltvTests.find((t) => t.tranches.includes(d));
          const ltvTag = test ? `<span class="tail-badge" style="${test.ltv > 0.75 ? 'color:#fca5a5;border-color:#ef4444' : ''}">LTV ${Math.round(test.ltv * 100)}% / call ${Math.round(LTV_CALL * 100)}%</span>` : '';
          return `<div class="tranche-item">
            <div>
              <strong>${d.label}</strong>${tailTag}${ltvTag}
              <div style="color:var(--muted);font-size:0.68rem;">
                ${(d.rate * 100).toFixed(2)}% · ${d.monthsLeft}m left · ${d.amortizing ? `Amort (${fmtM(d.monthlyPayment)}/m)` : 'BULLET WALL'}
              </div>
            </div>
            <div style="text-align:right">
              <strong>${fmtM(d.principal)}</strong><br/>
              <button class="mini-btn" data-repay="${d.id}" ${state.cash < Math.min(d.principal, 5e6) ? 'disabled' : ''}>Pay $5M</button>
            </div>
          </div>`;
        })
        .join('')
    : '<p style="font-size:0.75rem;color:var(--muted)">No debt outstanding. Sign a deal in the Deals tab to finance GPUs at 85% LTV, or draw corporate debt below.</p>';

  const prodHtml = state.econ.debt_products
    .map((p) => {
      const avail = availMap[p.id] || 0;
      const drawAmt = Math.min(avail, 10_000_000);
      return `<div class="card-box">
        <h4>${p.name} (${(p.rate * 100).toFixed(2)}%)</h4>
        <p>${p.desc}</p>
        <div class="btn-row">
          <button class="act-btn good" data-borrow="${p.id}" data-amt="${drawAmt}" ${drawAmt < 1e6 ? 'disabled' : ''}>
            Draw ${fmtM(drawAmt)}
          </button>
          <span style="font-size:0.72rem;color:var(--muted);align-self:center;">Headroom: ${fmtM(avail)}</span>
        </div>
      </div>`;
    })
    .join('');

  body.innerHTML = `
    <div class="sec-title"><span>Active Debt Stack (${fmtM(getTotalDebt(state))})</span><span>Rating: ${state.lastPnL.creditRating}</span></div>
    <div class="card-box">${tranchesHtml}</div>

    <details class="more"><summary>Advanced: corporate credit lines &amp; GAAP depreciation</summary>
    <div class="card-box">
      <h4>Server Useful Life: ${state.depreciationLifeYears.toFixed(1)} Years</h4>
      <p>Extending GAAP depreciation lifts reported Net Income &amp; stock price, <strong>zero effect on actual cash flow</strong>! (Amazon blinked 6→5y; Nvidia’s V100/K80 lasted 8.3y.)</p>
      <div class="btn-row">
        <button class="act-btn ${state.depreciationLifeYears === 5.0 ? 'active' : ''}" data-dep="5.0">5.0y Amazon</button>
        <button class="act-btn ${state.depreciationLifeYears === 5.5 ? 'active' : ''}" data-dep="5.5">5.5y Meta</button>
        <button class="act-btn ${state.depreciationLifeYears === 6.0 ? 'active' : ''}" data-dep="6.0">6.0y CoreWeave</button>
        <button class="act-btn ${state.depreciationLifeYears === 8.3 ? 'active' : ''}" data-dep="8.3">8.3y YOLO</button>
      </div>
    </div>

    ${prodHtml}
    </details>
  `;

  body.querySelectorAll('[data-borrow]').forEach((btn) => {
    btn.onclick = () => actions.onBorrow(btn.dataset.borrow, parseFloat(btn.dataset.amt));
  });
  body.querySelectorAll('[data-repay]').forEach((btn) => {
    btn.onclick = () => actions.onRepay(parseInt(btn.dataset.repay, 10));
  });
  body.querySelectorAll('[data-dep]').forEach((btn) => {
    btn.onclick = () => actions.onSetDep(parseFloat(btn.dataset.dep));
  });
}

// TAB 4: MARKET, SECOND-LIFE REALITY CHECK & FULL MONTHLY P&L
function renderMarketTab(state, body) {
  const pnl = state.lastPnL;
  const sp = state.spotPrices;
  const realSL = state.cumulativeSecondLifeNetCash;
  const naiveSL = state.cumulativeNaiveSecondLifeCash;
  const haircutPct = naiveSL > 1000 ? Math.max(0, Math.round((1 - realSL / naiveSL) * 100)) : 0;

  const spreadItems = [
    { label: 'SpaceXAI / Anthropic Bridge', val: 50.3, color: '#ec4899' },
    { label: 'Dec 2026 Ornn Spot', val: 40.0, color: '#f59e0b' },
    { label: 'Your Fleet Revenue / MW-yr', val: pnl.revPerMwYrM, color: '#38bdf8' },
    { label: '5-Yr Take-or-Pay Neocloud', val: 22.5, color: '#10b981' },
    { label: 'Neocloud B200 Break-Even', val: 14.9, color: '#94a3b8' },
    { label: 'Google Internal TPU v7 Floor', val: 7.5, color: '#64748b' }
  ];

  const unlocked = state.econ.pods.filter((p) => p.id !== 'rubin' || state.month >= state.scenario.rubinMonth);
  const callRows = unlocked
    .map((p) => {
      const lv = getLockVsSpot(state, p);
      const cls = lv.call === 'LOCK' ? 'good' : lv.call === 'SPOT' ? 'warn' : 'muted';
      return `<tr>
        <td><i class="chip-dot" style="background:${CHIP_COLORS[p.id]}"></i>${p.short}</td>
        <td>$${(state.spotPrices[p.id] || 0).toFixed(2)}</td>
        <td>$${lv.nowMw.toFixed(1)}</td>
        <td>$${lv.fwdAvgMw.toFixed(1)}</td>
        <td>${lv.best ? `$${lv.best.rate.toFixed(1)} <small>${lv.best.name}</small>` : '—'}</td>
        <td class="${cls}">${lv.call}</td>
      </tr>`;
    })
    .join('');

  body.innerHTML = `
    <div id="market-panel" class="market-panel">
      <div class="market-head">
        <strong id="market-readout" class="market-readout"></strong>
        <div class="seg">
          <button class="seg-btn" data-spot-unit="mw">$M / MW-yr</button>
          <button class="seg-btn" data-spot-unit="hr">$ / GPU-hr</button>
        </div>
      </div>
      <div id="market-legend" class="chip-toggles"></div>
      <canvas id="chart-spot" class="spot-chart"></canvas>
    </div>

    <div class="sec-title"><span>Sell Spot or Lock a Contract?</span><span>$M / MW-yr</span></div>
    <div class="card-box" style="padding:6px 8px;">
      <table class="call-table">
        <tr><th>Chip</th><th>Spot/hr</th><th>Now</th><th>Fwd avg*</th><th>Best lock</th><th>Call</th></tr>
        ${callRows}
      </table>
      <p style="font-size:0.64rem;color:var(--muted);margin-top:6px;line-height:1.35;">*Market-forecast spot averaged over the best lock's term (24 mo if none). LOCK = the contract beats expected spot <em>and</em> removes the downside tail; SPOT = forecast spot pays more, if you can stomach the downside. Contracts also run 90%+ utilization and unlock cheap SPV debt.</p>
    </div>

    <details class="more"><summary>Second-life check, 6.7× spread &amp; monthly P&amp;L</summary>
    <div class="second-life-box">
      <h4 style="color:#e9d5ff">Second-Life Reality Check (Post-Contract GPUs)</h4>
      <p style="font-size:0.72rem;color:#cbd5e1;line-height:1.4;">
        Naive CoreWeave pitches expect <strong>$28.8B</strong> in Year 6–8 cash from paid-off GPUs. Real liquid colo, 6-yr economic life &amp; the 2030 TPU ceiling wipe out <strong>98.6%</strong>.
      </p>
      <div class="second-life-grid">
        <div class="sl-stat">
          <small>Wall St. Pitch (Naive)</small>
          <strong style="color:#a855f7">${fmtM(naiveSL)}</strong>
        </div>
        <div class="sl-stat">
          <small>Your Real 2nd-Life Cash</small>
          <strong style="color:${realSL >= 0 ? '#10b981' : '#ef4444'}">${fmtSignedM(realSL, 1)}</strong>
        </div>
      </div>
      <div style="font-size:0.68rem;color:#d8b4fe;margin-top:6px;">
        ${naiveSL > 1000
          ? `Reality Haircut So Far: <strong>-${haircutPct}%</strong> vs. naive A100-era salvage assumptions (${state.secondLifePodsCount} pods in 2nd Life).`
          : 'Sign a 24–36m contract in Deals to experience your paid-off GPUs rolling into Second Life!'}
      </div>
    </div>

    <div class="sec-title"><span>The 6.7× Megawatt Spread ($M / MW-yr)</span></div>
    <div class="card-box">
      ${spreadItems
        .map(
          (item) => `<div class="spread-row">
            <span>${item.label}</span>
            <strong style="text-align:right;color:${item.color}">$${item.val.toFixed(1)}M</strong>
            <div class="spread-bar-bg"><div class="spread-bar-fill" style="width:${Math.min(100, (item.val / 52) * 100)}%;background:${item.color}"></div></div>
          </div>`
        )
        .join('')}
    </div>

    <div class="sec-title"><span>Monthly Cash vs. GAAP P&amp;L</span><span>${pnl.date || 'Dec 2026'}</span></div>
    <div class="card-box">
      <table class="pnl-table">
        <tr><td>GPU Compute Revenue</td><td style="color:var(--emerald)">${fmtM(pnl.revenue, 2)}</td></tr>
        <tr><td>Power &amp; Liquid/Air Colo</td><td style="color:var(--red)">-${fmtM(pnl.powerCost + pnl.coloCost, 2)}</td></tr>
        <tr><td>Warranty, SG&amp;A, Team &amp; SLAs</td><td style="color:var(--red)">-${fmtM(pnl.maintCost + pnl.sgaCost + pnl.teamCost + pnl.slaPenalties, 2)}</td></tr>
        <tr class="total"><td>EBITDA (${pnl.ebitdaMarginPct.toFixed(0)}%)</td><td>${fmtSignedM(pnl.ebitda)}</td></tr>
        <tr><td>Interest + Debt Principal</td><td style="color:var(--amber)">-${fmtM(pnl.interest + pnl.principal, 2)}</td></tr>
        <tr class="total"><td>Monthly Free Cash Flow</td><td style="color:${pnl.freeCashFlow >= 0 ? 'var(--emerald)' : 'var(--red)'}">${fmtSignedM(pnl.freeCashFlow)}</td></tr>
        <tr><td>GAAP Net Income (${state.depreciationLifeYears}y dep)</td><td style="color:${pnl.gaapNetIncome >= 0 ? 'var(--accent)' : 'var(--red)'}">${fmtSignedM(pnl.gaapNetIncome)}</td></tr>
      </table>
    </div>
    </details>
  `;
  renderMarketPanel(state);
}

// Spot chart in the Market tab. Controls are bound once per drawer rebuild.
function renderMarketPanel(state) {
  const panel = document.getElementById('market-panel');
  if (!panel) return;
  const canvas = document.getElementById('chart-spot');
  const view = spotChartView;
  view.state = state;
  if (!panel.dataset.bound) {
    panel.dataset.bound = '1';
    document.getElementById('market-legend').innerHTML = state.econ.pods
      .map((p) => `<button class="chip-toggle" data-spot-chip="${p.id}" style="--c:${CHIP_COLORS[p.id]}">${p.short} <span></span></button>`)
      .join('');
    panel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.dataset.spotChip;
      if (btn.dataset.spotUnit) view.unit = btn.dataset.spotUnit;
      else if (view.shown.has(id)) view.shown.delete(id);
      else view.shown.add(id);
      renderMarketPanel(view.state);
    });
    canvas.addEventListener('pointermove', (e) => {
      const { l, r } = spotChartPad();
      const x = (e.offsetX - l) / (canvas.clientWidth - l - r);
      view.hoverMonth = x < 0 || x > 1 ? null : Math.round(x * CAMPAIGN_MONTHS);
      renderMarketPanel(view.state);
    });
    canvas.addEventListener('pointerleave', () => {
      view.hoverMonth = null;
      renderMarketPanel(view.state);
    });
  }

  const month = view.hoverMonth ?? state.month;
  const isForecast = month > state.month;
  const prices = isForecast ? computeSpotPrices(state, month, { forward: true }) : state.spotHistory[month];
  const prev = view.hoverMonth === null && month > 0 ? state.spotHistory[month - 1] : null;
  const hits = state.eventLog.filter((e) => e.crisis && e.month === month).map((e) => ` · ⚠ ${e.title}`).join('');
  document.getElementById('market-readout').textContent =
    `${formatMonthDate(month)} · ${isForecast ? 'market forecast' : 'actual'}${view.hoverMonth === null ? '' : hits}`;

  panel.querySelectorAll('[data-spot-unit]').forEach((b) => b.classList.toggle('active', b.dataset.spotUnit === view.unit));
  panel.querySelectorAll('[data-spot-chip]').forEach((btn) => {
    const id = btn.dataset.spotChip;
    const on = view.shown.has(id);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on);
    let txt = '';
    let cls = '';
    if (on && id === 'rubin' && month < state.scenario.rubinMonth) txt = formatMonthDate(state.scenario.rubinMonth);
    else if (on) {
      const v = prices[id];
      txt = view.unit === 'mw' ? `$${spotToMwYr(state, getPodSpec(state.econ, id), v).toFixed(1)}M` : `$${v.toFixed(2)}`;
      const hadPrice = prev && (id !== 'rubin' || month > state.scenario.rubinMonth);
      const pct = hadPrice ? Math.round((v / prev[id] - 1) * 100) : 0;
      if (pct) {
        txt += ` ${pct > 0 ? '▲' : '▼'}${Math.abs(pct)}%`;
        cls = pct > 0 ? 'up' : 'down';
      }
    }
    btn.lastElementChild.textContent = txt;
    btn.lastElementChild.className = cls;
  });
  drawSpotChart(canvas, state);
}

function spotChartPad() {
  return { l: 38, r: spotChartView.unit === 'mw' ? 78 : 12, t: 16, b: 18 };
}

function drawSpotChart(canvas, state) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  const mw = spotChartView.unit === 'mw';
  const pad = spotChartPad();
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const specs = state.econ.pods.filter((p) => spotChartView.shown.has(p.id));
  const toY = (spec, hr) => (mw ? spotToMwYr(state, spec, hr) : hr);
  const launch = (spec) => (spec.id === 'rubin' ? state.scenario.rubinMonth : 0);

  // Forward (expected) path from now to the end of the campaign
  const fwd = {};
  for (let m = state.month; m <= CAMPAIGN_MONTHS; m += 1) {
    const sp = computeSpotPrices(state, m, { forward: true });
    for (const spec of specs) (fwd[spec.id] ||= []).push([m, toY(spec, sp[spec.id])]);
  }
  const past = {};
  for (const row of state.spotHistory) {
    for (const spec of specs) if (row.month >= launch(spec)) (past[spec.id] ||= []).push([row.month, toY(spec, row[spec.id])]);
  }
  for (const spec of specs) fwd[spec.id] = (fwd[spec.id] || []).filter(([m]) => m >= launch(spec));
  // Start the forecast at today's actual price so the two lines join up
  for (const spec of specs) if (past[spec.id]) fwd[spec.id][0] = past[spec.id][past[spec.id].length - 1];

  const locks = mw && !state.twitterMathActive
    ? [
        { label: '5Y lock', val: getContractRate(state, 'take_or_pay'), color: '#10b981' },
        { label: 'Bank', val: getContractRate(state, 'bank_cage'), color: '#38bdf8' },
        ...(state.month <= 22 ? [{ label: 'Bridge', val: getContractRate(state, 'bridge'), color: '#ec4899' }] : []),
        { label: 'TPU v7', val: 7.5, color: '#64748b' }
      ]
    : [];

  let maxY = 1;
  for (const id of Object.keys(fwd)) for (const [, v] of [...fwd[id], ...(past[id] || [])]) maxY = Math.max(maxY, v);
  for (const l of locks) maxY = Math.max(maxY, l.val);
  maxY = Math.ceil((maxY * 1.08) / (mw ? 10 : 2)) * (mw ? 10 : 2);

  const xOf = (m) => pad.l + (m / CAMPAIGN_MONTHS) * pw;
  const yOf = (v) => pad.t + ph - (Math.min(maxY, Math.max(0, v)) / maxY) * ph;

  ctx.clearRect(0, 0, w, h);
  ctx.font = '600 10px "Space Grotesk", monospace';
  ctx.lineWidth = 1;
  const step = maxY / 4;
  for (let v = 0; v <= maxY + 0.001; v += step) {
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.beginPath();
    ctx.moveTo(pad.l, yOf(v));
    ctx.lineTo(pad.l + pw, yOf(v));
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';
    ctx.fillText(mw ? `$${v.toFixed(0)}M` : `$${v.toFixed(v < 10 ? 1 : 0)}`, pad.l - 4, yOf(v) + 3);
  }
  ctx.textAlign = 'center';
  for (let m = 1; m <= CAMPAIGN_MONTHS; m += 12) ctx.fillText(`’${27 + Math.floor(m / 12)}`, xOf(m), h - 5);

  // Halving + Rubin launch markers
  const markers = [[HALVING_MONTH, '₿ halving'], [state.scenario.rubinMonth, 'Rubin']].sort((a, b) => a[0] - b[0]);
  markers.forEach(([m, txt], i) => {
    ctx.strokeStyle = 'rgba(250,204,21,0.25)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(xOf(m), pad.t);
    ctx.lineTo(xOf(m), pad.t + ph);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(250,204,21,0.6)';
    ctx.textAlign = i ? 'left' : 'right'; // earlier label reads leftward, later one rightward: never collide
    ctx.fillText(txt, xOf(m) + (i ? 2 : -2), pad.t - 5);
  });

  // Crises that hit you
  ctx.textAlign = 'center';
  for (const e of state.eventLog) {
    if (!e.crisis) continue;
    ctx.strokeStyle = 'rgba(239,68,68,0.45)';
    ctx.beginPath();
    ctx.moveTo(xOf(e.month), pad.t);
    ctx.lineTo(xOf(e.month), pad.t + ph);
    ctx.stroke();
    ctx.fillStyle = '#f87171';
    ctx.fillText('⚠', xOf(e.month), pad.t + ph - 3);
  }

  // Contract lock lines (what you could sign *today*)
  ctx.textAlign = 'left';
  let labelY = -Infinity;
  for (const l of locks.sort((a, b) => b.val - a.val)) {
    ctx.save();
    ctx.strokeStyle = l.color;
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.l, yOf(l.val));
    ctx.lineTo(pad.l + pw, yOf(l.val));
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = l.color;
    labelY = Math.max(yOf(l.val) + 3, labelY + 11);
    ctx.fillText(`${l.label} $${l.val.toFixed(1)}`, pad.l + pw + 4, labelY);
  }

  const path = (pts, color, dash, width) => {
    if (!pts || pts.length < 1) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    pts.forEach(([m, v], i) => (i ? ctx.lineTo(xOf(m), yOf(v)) : ctx.moveTo(xOf(m), yOf(v))));
    ctx.stroke();
    ctx.restore();
  };
  for (const spec of specs) {
    const c = CHIP_COLORS[spec.id];
    if (spec.id === spotChartView.focus && past[spec.id]?.length > 1) {
      const pts = past[spec.id];
      const g = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
      g.addColorStop(0, `${c}55`);
      g.addColorStop(1, `${c}00`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(xOf(pts[0][0]), yOf(0));
      for (const [m, v] of pts) ctx.lineTo(xOf(m), yOf(v));
      ctx.lineTo(xOf(pts[pts.length - 1][0]), yOf(0));
      ctx.fill();
    }
    path(fwd[spec.id], c, [3, 3], 1.3);
    path(past[spec.id], c, [], 2.2);
    const last = (past[spec.id] || []).slice(-1)[0];
    if (last) {
      ctx.save();
      ctx.fillStyle = c;
      ctx.shadowColor = c;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(xOf(last[0]), yOf(last[1]), 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // "Now" cursor
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath();
  ctx.moveTo(xOf(state.month), pad.t);
  ctx.lineTo(xOf(state.month), pad.t + ph);
  ctx.stroke();

  // Hover crosshair (date and prices read out in the header and legend)
  const hm = spotChartView.hoverMonth;
  if (hm === null) return;
  ctx.strokeStyle = 'rgba(250,204,21,0.8)';
  ctx.beginPath();
  ctx.moveTo(xOf(hm), pad.t);
  ctx.lineTo(xOf(hm), pad.t + ph);
  ctx.stroke();
  for (const spec of specs) {
    const pt = [...(past[spec.id] || []), ...fwd[spec.id]].find(([m]) => m === hm);
    if (!pt) continue;
    ctx.fillStyle = CHIP_COLORS[spec.id];
    ctx.beginPath();
    ctx.arc(xOf(hm), yOf(pt[1]), 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Pods of one type whose lease you can change today (the inspected one first).
export function getComparablePods(state, typeId, firstId = null) {
  return state.pods
    .filter((p) => p.typeId === typeId && (p.contractId === 'spot' || p.contractId === 'bridge'))
    .sort((a, b) => (b.id === firstId) - (a.id === firstId));
}

// ---- FORECAST DOCK: monthly income vs bills, and the net worth it adds up to ----
const cashView = { hoverMonth: null, last: null, state: null, preview: null };

function fitCanvas(canvas) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = '600 10px "Space Grotesk", monospace';
  return { ctx, w, h };
}

const CASH_PAD = { l: 44, r: 10, t: 8, b: 16 };

export function renderCashPanel(state, preview = null) {
  const flow = document.getElementById('chart-flow');
  const navCanvas = document.getElementById('chart-nav');
  const v = cashView;
  if (!flow.dataset.bound) {
    flow.dataset.bound = '1';
    for (const c of [flow, navCanvas]) {
      c.addEventListener('pointermove', (e) => {
        const x = (e.offsetX - CASH_PAD.l) / (c.clientWidth - CASH_PAD.l - CASH_PAD.r);
        v.hoverMonth = x < 0 || x > 1 ? null : Math.max(1, Math.ceil(x * CAMPAIGN_MONTHS));
        renderCashPanel(v.state, v.preview);
      });
      c.addEventListener('pointerleave', () => {
        v.hoverMonth = null;
        renderCashPanel(v.state, v.preview);
      });
    }
  }
  if (v.state !== state) v.last = null; // new game
  v.state = state;
  v.preview = preview;
  if (flow.clientWidth < 10) return;

  const past = state.history.map((p) => ({
    month: p.month,
    locked: p.revenue - p.spotRevenue,
    spot: p.spotRevenue,
    bills: p.totalCashCosts + p.principal,
    nav: p.nav
  }));
  const toBars = (rows) => rows.map((r) => ({ ...r, bills: r.costs + r.debt }));
  const future = toBars(projectCash(state));
  const shown = preview ? toBars(preview.rows) : future;
  const navNow = getNav(state);
  const endNav = future.length ? future.at(-1).nav : navNow;

  // Headline: where you're heading, and what the last month or decision did to it
  const navEl = document.getElementById('nav-readout');
  const key = `${state.month}|${Math.round(endNav)}`;
  if (!v.last) v.last = { key, end: endNav, delta: 0 };
  else if (v.last.key !== key) v.last = { key, end: endNav, delta: endNav - v.last.end };
  const delta = preview ? preview.rows.at(-1).nav - endNav : v.last.delta;
  const headNav = preview ? preview.rows.at(-1).nav : endNav;
  navEl.innerHTML = `${fmtM(headNav)} by Dec 2032 · ${(headNav / state.startEquity).toFixed(1)}×${Math.abs(delta) >= 1e5
    ? ` <b class="${delta > 0 ? 'good' : 'bad'}">${delta > 0 ? '▲' : '▼'} ${fmtM(Math.abs(delta))}</b>` : ''}${preview ? ` <small>${preview.label}</small>` : ''}`;

  const all = [...past, ...shown];
  const hm = v.hoverMonth ?? Math.min(CAMPAIGN_MONTHS, state.month + (preview ? 1 : 0));
  const row = all.find((r) => r.month === hm);
  document.getElementById('flow-readout').innerHTML = row
    ? `${formatMonthDate(hm)}${hm > state.month ? ' forecast' : ''}: <b style="color:#34d399">${fmtM(row.locked)}</b> contracts + <b style="color:#fbbf24">${fmtM(row.spot)}</b> spot − <b style="color:#f87171">${fmtM(row.bills)}</b> bills = <b class="${row.locked + row.spot >= row.bills ? 'good' : 'bad'}">${fmtSignedM(row.locked + row.spot - row.bills, 1)}</b>${row.ending ? ` · ${row.ending} contract${row.ending > 1 ? 's' : ''} end` : ''}`
    : 'Hover a deal to preview it here';

  drawCashFlow(flow, state, all);
  drawNavPath(navCanvas, state, past, future, preview, navNow);
}

function drawTimeAxis(ctx, w, h, state, xOf) {
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  const every = w < 260 ? 24 : 12;
  for (let m = 1; m <= CAMPAIGN_MONTHS; m += every) ctx.fillText(`’${27 + Math.floor(m / 12)}`, xOf(m + 5.5), h - 4);
  const lines = [[state.month, 'rgba(255,255,255,0.7)']];
  if (cashView.hoverMonth !== null) lines.push([cashView.hoverMonth - 0.5, 'rgba(250,204,21,0.8)']);
  for (const [m, color] of lines) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(xOf(m), CASH_PAD.t);
    ctx.lineTo(xOf(m), h - CASH_PAD.b);
    ctx.stroke();
  }
}

function drawYAxis(ctx, w, min, max, yOf) {
  ctx.textAlign = 'right';
  ctx.lineWidth = 1;
  for (const f of [0, 0.5, 1]) {
    const val = min + (max - min) * f;
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.beginPath();
    ctx.moveTo(CASH_PAD.l, yOf(val));
    ctx.lineTo(w - CASH_PAD.r, yOf(val));
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.fillText(fmtM(val, Math.abs(val) < 1e7 ? 1 : 0), CASH_PAD.l - 5, yOf(val) + 3);
  }
}

function drawCashFlow(canvas, state, rows) {
  const { ctx, w, h } = fitCanvas(canvas);
  const pw = w - CASH_PAD.l - CASH_PAD.r;
  const ph = h - CASH_PAD.t - CASH_PAD.b;
  // Scale to income; a one-off debt maturity may run off the top (hover shows its size)
  const maxRev = Math.max(...rows.map((r) => r.locked + r.spot), 0);
  const maxY = (maxRev > 1e5 ? maxRev : Math.max(1e6, ...rows.map((r) => r.bills))) * 1.15;
  const xOf = (m) => CASH_PAD.l + (m / CAMPAIGN_MONTHS) * pw;
  const yOf = (v) => CASH_PAD.t + ph - (Math.min(maxY, Math.max(0, v)) / maxY) * ph;
  drawYAxis(ctx, w, 0, maxY, yOf);
  const bw = Math.max(1, pw / CAMPAIGN_MONTHS - 1);
  for (const r of rows) {
    const x = xOf(r.month - 1) + 0.5;
    const soft = r.month > state.month;
    ctx.globalAlpha = soft ? 0.62 : 1;
    ctx.fillStyle = '#10b981';
    ctx.fillRect(x, yOf(r.locked), bw, yOf(0) - yOf(r.locked));
    ctx.globalAlpha = soft ? 0.38 : 0.9;
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(x, yOf(r.locked + r.spot), bw, yOf(r.locked) - yOf(r.locked + r.spot));
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const r of rows) {
    ctx.lineTo(xOf(r.month - 1), yOf(r.bills));
    ctx.lineTo(xOf(r.month), yOf(r.bills));
  }
  ctx.stroke();
  ctx.lineWidth = 1;
  // Contract cliffs ahead
  ctx.fillStyle = '#d8b4fe';
  ctx.textAlign = 'center';
  for (const r of rows) if (r.ending) ctx.fillText('▼', xOf(r.month), CASH_PAD.t + 8);
  drawTimeAxis(ctx, w, h, state, xOf);
}

// Shared line plot for the dock and the decision desk
function plotLine(ctx, pts, color, width = 2, dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.stroke();
  ctx.restore();
}

function drawNavPath(canvas, state, past, future, preview, navNow) {
  const { ctx, w, h } = fitCanvas(canvas);
  const pw = w - CASH_PAD.l - CASH_PAD.r;
  const ph = h - CASH_PAD.t - CASH_PAD.b;
  const hist = [[0, state.startEquity], ...past.map((r) => [r.month, r.nav])];
  hist[hist.length - 1] = [state.month, navNow]; // include what you did since the month closed
  const now = [state.month, navNow];
  const fut = [now, ...future.map((r) => [r.month, r.nav])];
  const ghost = preview ? [[state.month, preview.nav], ...preview.rows.map((r) => [r.month, r.nav])] : [];
  const stress = [now, ...projectCash(state, { spotMult: 1 - STRESS_SPOT_CUT }).map((r) => [r.month, r.nav])];
  const vals = [...hist, ...fut, ...ghost, ...stress].map((p) => p[1]);
  const max = Math.max(...vals) * 1.08;
  const min = Math.min(0, ...vals);
  const xOf = (m) => CASH_PAD.l + (m / CAMPAIGN_MONTHS) * pw;
  const yOf = (v) => CASH_PAD.t + ph - ((v - min) / (max - min)) * ph;
  const px = (pts) => pts.map(([m, v]) => [xOf(m), yOf(v)]);
  drawYAxis(ctx, w, min, max, yOf);

  ctx.fillStyle = 'rgba(56,189,248,0.13)'; // forecast down to "spot falls 40%"
  ctx.beginPath();
  for (const [x, y] of [...px(fut), ...px(stress).reverse()]) ctx.lineTo(x, y);
  ctx.fill();
  plotLine(ctx, [[CASH_PAD.l, yOf(state.startEquity)], [w - CASH_PAD.r, yOf(state.startEquity)]], 'rgba(250,204,21,0.45)', 1, [2, 4]);
  plotLine(ctx, px(fut), '#38bdf8', 1.8, [4, 3]);
  plotLine(ctx, px(hist), '#38bdf8', 2.4);
  if (preview) plotLine(ctx, px(ghost), '#34d399', 2.4, [4, 3]);
  drawTimeAxis(ctx, w, h, state, xOf);
}

// ---- DECISION DESK: time stops, every option on one screen ----
export const LEASE_COLORS = { spot: '#f59e0b', extend: '#2dd4bf', take_or_pay: '#10b981', bank_cage: '#38bdf8', bridge: '#ec4899', sell: '#94a3b8' };
const LEASE_NOTES = {
  spot: 'Highest upside and the full downside. You can lock in later at that month’s rate.',
  extend: 'Your current tenant stays one more year, a bit below forecast spot. Then you choose again.',
  take_or_pay: 'Rent is fixed. Boring and hard to kill.',
  bank_cage: 'Rent is fixed with a bank that needs big-memory servers.',
  bridge: 'Top rate for a year, but the lab can walk away when its own chips arrive.',
  sell: 'Take the cash and free the bays. You give up all future rent.'
};

// cfg: { podTypeId, podIds?, renewal?, buy?, bay?, count, max }
export function renderLeaseDesk(state, cfg, on) {
  const modal = document.getElementById('modal-desk');
  const box = document.getElementById('desk-content');
  const spec = getPodSpec(state.econ, cfg.podTypeId);
  const req = cfg.buy ? { ...cfg, buy: cfg.count } : { ...cfg, podIds: cfg.podIds.slice(0, cfg.count) };
  const options = getLeaseOptions(state, req);
  const baseRows = projectCash(state);
  const doNothing = baseRows.length ? baseRows.at(-1).nav : getNav(state);
  const refNav = cfg.buy ? doNothing : options.find((o) => o.id === 'spot').nav;
  const loans = cfg.buy ? 0 : state.debts.filter((d) => d.backedPodIds?.some((id) => req.podIds.includes(id))).reduce((a, d) => a + d.principal, 0);
  const cost = getPodPrice(state, spec) * cfg.count;
  const title = cfg.buy
    ? `Buy ${cfg.count}× ${spec.short} for ${fmtM(cost)}: who rents them?`
    : cfg.renewal
      ? `Contract over: what next for ${cfg.count}× ${spec.short}?`
      : `Spot or contract for ${cfg.count}× ${spec.short}?`;

  const cell = (label, value, cls = '') => `<span class="lo-row"><small>${label}</small><b class="${cls}">${value}</b></span>`;
  const cards = options.map((o) => {
    const diff = o.nav - refNav;
    const isRef = !cfg.buy && o.id === 'spot';
    return `<button class="lease-opt" data-opt="${o.id}" style="--c:${LEASE_COLORS[o.id]}">
      <span class="lo-badges">${o.best ? '<i class="lo-best">HIGHEST FORECAST</i>' : ''}${o.safest ? '<i class="lo-safe">SAFEST</i>' : ''}</span>
      <strong>${o.name}</strong>
      ${cell('Rent', o.id === 'sell' ? '—' : o.rate ? `$${o.rate.toFixed(1)}M/MW-yr` : `$${spotToMwYr(state, spec, state.spotPrices[spec.id]).toFixed(1)}M now, floats`)}
      ${cell('Locked for', o.term ? `${o.term} months` : 'Not locked')}
      ${o.id === 'sell' ? cell('Cash today', fmtSignedM(o.proceeds, 1), 'good') : cell('Profit, next 12 mo', `${fmtSignedM(o.netMo, 1)}/mo`, o.netMo >= 0 ? 'good' : 'bad')}
      ${cell('Net worth 2032', fmtM(o.nav), 'big')}
      ${cell(cfg.buy ? 'vs not buying' : 'vs riding spot', isRef ? '—' : fmtSignedM(diff, 1), isRef ? '' : diff >= 0 ? 'good' : 'bad')}
      ${cell(`If spot drops ${Math.round(STRESS_SPOT_CUT * 100)}%`, fmtM(o.navStress))}
      ${cell('Lowest cash then', fmtM(o.lowCashStress), o.lowCashStress < 0 ? 'bad' : '')}
      <span class="lo-note">${LEASE_NOTES[o.id]}</span>
    </button>`;
  }).join('');

  box.innerHTML = `
    <div class="desk-head">
      <img src="./assets/pods/${spec.id}.png" alt="" />
      <div>
        <div class="event-speaker">${cfg.renewal ? 'Renewal desk · time is paused' : 'Leasing desk · time is paused'}</div>
        <h2 id="desk-title">${title}</h2>
      </div>
      ${!cfg.buy && cfg.max > 1 ? `<div class="desk-qty"><button class="mini-btn" data-qty="-1" aria-label="Fewer" ${cfg.count <= 1 ? 'disabled' : ''}>−</button><b>${cfg.count} of ${cfg.max}</b><button class="mini-btn" data-qty="1" aria-label="More" ${cfg.count >= cfg.max ? 'disabled' : ''}>+</button></div>` : ''}
      ${cfg.renewal ? '' : '<button class="mini-btn" id="desk-cancel">✕ Cancel</button>'}
    </div>
    ${cfg.buy ? `<div class="desk-buy">
      <span>How many?</span>
      <div class="desk-qty"><button class="mini-btn" data-qty="-1" aria-label="Fewer" ${cfg.count <= 1 ? 'disabled' : ''}>−</button><b>${cfg.count}</b><button class="mini-btn" data-qty="1" aria-label="More" ${cfg.count >= cfg.max ? 'disabled' : ''}>+</button></div>
      ${[1, 2, 4, 8].filter((n) => n < cfg.max).map((n) => `<button class="act-btn ${n === cfg.count ? 'active' : ''}" data-set-qty="${n}">${n}</button>`).join('')}
      <button class="act-btn ${cfg.count === cfg.max ? 'active' : ''}" data-set-qty="${cfg.max}">Max (${cfg.max})</button>
      <small>${fmtM(cost)} total · leaves <b>${fmtM(state.cash - cost)}</b> cash · max set by ${cfg.limit === 'bays' ? 'open bays: lease a hall in Build for more' : 'your cash'}</small>
    </div>` : ''}
    <canvas id="desk-chart" class="desk-chart"></canvas>
    <div class="lease-grid-opts">${cards}</div>
    <p class="desk-foot">Lines show your whole company’s net worth (cash + resale value − debt) to Dec 2032 for each choice; anything not locked follows the market forecast and is sold once it earns less than it loses in resale value. Faults, crises and margin calls are not included.${cfg.renewal && cfg.count < cfg.max ? ` You’ll choose for the other ${cfg.max - cfg.count} next.` : ''}${loans ? ` <b>These GPUs back a ${fmtM(loans)} loan: on spot, or if sold, the lender can demand early repayment.</b>` : ''}</p>`;
  modal.classList.remove('hidden');

  const draw = (activeId) => drawDeskChart(document.getElementById('desk-chart'), state, options, activeId, cfg.buy ? [getNav(state), ...baseRows.map((r) => r.nav)] : null);
  const best = options.find((o) => o.best).id;
  draw(best);
  box.querySelectorAll('[data-opt]').forEach((btn) => {
    btn.onpointerenter = btn.onfocus = () => draw(btn.dataset.opt);
    btn.onpointerleave = () => draw(best);
    btn.onclick = () => on.pick(options.find((o) => o.id === btn.dataset.opt), refNav);
  });
  box.querySelectorAll('[data-qty]').forEach((btn) => {
    btn.onclick = () => on.count(cfg.count + Number(btn.dataset.qty));
  });
  box.querySelectorAll('[data-set-qty]').forEach((btn) => {
    btn.onclick = () => on.count(Number(btn.dataset.setQty));
  });
  const cancel = box.querySelector('#desk-cancel');
  if (cancel) cancel.onclick = on.cancel;
}

function drawDeskChart(canvas, state, options, activeId, notBuying) {
  const { ctx, w, h } = fitCanvas(canvas);
  const pw = w - CASH_PAD.l - CASH_PAD.r;
  const ph = h - CASH_PAD.t - CASH_PAD.b;
  const vals = [...options.flatMap((o) => o.path), ...(notBuying || [])];
  const span = Math.max(1e6, Math.max(...vals) - Math.min(...vals));
  const min = Math.min(...vals) - span * 0.06;
  const max = Math.max(...vals) + span * 0.06;
  const months = Math.max(1, CAMPAIGN_MONTHS - state.month);
  const xOf = (i) => CASH_PAD.l + (i / months) * pw;
  const yOf = (v) => CASH_PAD.t + ph - ((v - min) / (max - min)) * ph;
  drawYAxis(ctx, w, min, max, yOf);
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  for (let m = Math.ceil(state.month / 12) * 12 + 1; m < CAMPAIGN_MONTHS; m += 12) ctx.fillText(formatMonthDate(m), xOf(m - state.month), h - 4);
  const px = (path) => path.map((v, i) => [xOf(i), yOf(v)]);
  if (notBuying) plotLine(ctx, px(notBuying), '#64748b', 1.5, [3, 4]);
  for (const o of [...options].sort((a, b) => (a.id === activeId) - (b.id === activeId))) {
    ctx.globalAlpha = o.id === activeId ? 1 : 0.45;
    plotLine(ctx, px(o.path), LEASE_COLORS[o.id], o.id === activeId ? 3.5 : 1.8);
  }
  ctx.globalAlpha = 1;
}

export function renderPodInspector(state, pod, actions) {
  const el = document.getElementById('pod-inspector');
  const focus = pod ? pod.typeId : 'b200';
  if (focus !== spotChartView.focus) {
    spotChartView.focus = focus;
    spotChartView.shown.add(focus);
    renderMarketPanel(state);
  }
  if (!pod) {
    el.classList.add('hidden');
    return;
  }
  const spec = getPodSpec(state.econ, pod.typeId);
  el.classList.remove('hidden');

  const statusPill = pod.isSecondLife
    ? `<span class="chip-tag tag-kimi">2ND LIFE SPOT</span>`
    : pod.contractId !== 'spot'
    ? `<span class="chip-tag" style="background:rgba(16,185,129,0.2);color:#6ee7b7">${pod.contractMonthsLeft}m CONTRACT</span>`
    : `<span class="chip-tag tag-air">MERCHANT SPOT</span>`;

  const locked = pod.contractId !== 'spot' && pod.contractId !== 'bridge' && pod.contractMonthsLeft > 0;
  const siblings = getComparablePods(state, pod.typeId).length;

  const canPrepay = (pod.contractId === 'take_or_pay' || pod.contractId === 'bank_cage') && pod.prepaidMonths === 0 && pod.contractMonthsLeft >= 6;

  el.innerHTML = `
    <div class="insp-head">
      <img src="./assets/pods/${pod.typeId}.png" alt="${pod.short}" />
      <div style="flex:1">
        <h3>${pod.name} #${pod.id} ${statusPill}</h3>
        <div class="insp-sub">${pod.gpus} GPUs · ${pod.itMw} MW · Age ${pod.ageMonths}m</div>
      </div>
      <button class="mini-btn" id="btn-close-insp">✕</button>
    </div>

    ${pod.paradox ? '<div style="background:rgba(239,68,68,0.2);border:1px solid #ef4444;border-radius:7px;padding:6px 8px;font-size:0.72rem;color:#fecaca;margin-bottom:8px;">⚠️ <strong>FREE GPU PARADOX:</strong> Spot rent is below cash power + colo! Evict this pod to stop bleeding cash.</div>' : ''}
    ${pod.isSecondLife && !pod.paradox ? '<div style="background:rgba(168,85,247,0.18);border:1px solid #c084fc;border-radius:7px;padding:6px 8px;font-size:0.72rem;color:#e9d5ff;margin-bottom:8px;">♻️ <strong>SECOND LIFE:</strong> Contract expired — you own this hardware and are earning depreciated spot.</div>' : ''}

    <div class="insp-grid">
      <div><small>Gross Rev/GPU-hr</small><strong>$${pod.lastRevHr.toFixed(2)}</strong></div>
      <div><small>Cash OpEx/GPU-hr</small><strong>$${pod.lastCashOpexHr.toFixed(2)}</strong></div>
      <div><small>Net Cash / Mo</small><strong style="color:${pod.lastNetCashMo >= 0 ? 'var(--emerald)' : 'var(--red)'}">${fmtSignedM(pod.lastNetCashMo)}</strong></div>
      <div><small>Utilization</small><strong>${Math.round(pod.lastUtil * 100)}%</strong></div>
    </div>

    ${locked
      ? `<p class="insp-lock">Locked at <b>$${pod.contractMwYrM.toFixed(1)}M/MW-yr</b> until ${formatMonthDate(state.month + pod.contractMonthsLeft)}. You'll get offers when it ends.</p>`
      : `<button class="act-btn primary insp-compare" data-cfo="lease:${pod.typeId}">Compare spot vs contracts${siblings > 1 ? ` (${siblings}× ${pod.short})` : ''} →</button>`}

    <div class="insp-actions">
      ${canPrepay || pod.prepaidMonths > 0 ? `<button class="act-btn good" id="btn-prepay" style="flex:1" ${!canPrepay ? 'disabled' : ''}>
        ${pod.prepaidMonths > 0 ? `Prepaid (${pod.prepaidMonths}m)` : 'Take 12m Prepay'}
      </button>` : ''}
      <button class="act-btn danger" id="btn-scrap" style="flex:1">Scrap / Evict Pod</button>
    </div>
  `;

  el.querySelector('#btn-close-insp').onclick = () => actions.onCloseInspector();
  const pre = el.querySelector('#btn-prepay');
  if (pre) pre.onclick = () => actions.onPrepay(pod.id);
  el.querySelector('#btn-scrap').onclick = () => actions.onScrap(pod.id);
}

export function renderScenarioModal(onPick) {
  const grid = document.getElementById('scenario-grid');
  grid.innerHTML = Object.values(SCENARIOS)
    .map(
      (sc) => `<button class="scen-card" data-scen="${sc.id}">
        <div class="scen-top">
          <strong>${sc.name}</strong>
          <span class="scen-badge" style="background:${sc.color};color:#050b16">${sc.badge}</span>
        </div>
        <p>${sc.desc}</p>
      </button>`
    )
    .join('');

  grid.querySelectorAll('[data-scen]').forEach((btn) => {
    btn.onclick = () => onPick(btn.dataset.scen);
  });
}

export function renderEndModal(state, onRestart) {
  const modal = document.getElementById('modal-end');
  const box = document.getElementById('end-card-content');
  const score = computeFinalScore(state);
  const slHaircut = score.secondLifeNaive > 1000
    ? `${Math.max(0, Math.round((1 - score.secondLifeReal / score.secondLifeNaive) * 100))}%`
    : 'N/A';

  box.innerHTML = `
    <p class="eyebrow">⚡ MegaWatt Tycoon · ${state.bankrupt ? 'Restructuring Tear Sheet' : '2032 Final Wall Street Tear Sheet'}</p>
    <h1 class="pixel-h1" style="font-size:1.55rem;margin-bottom:6px;">${score.rank}</h1>
    <p style="color:var(--muted);font-size:0.9rem;line-height:1.5;">${score.subtitle}</p>

    <div class="end-tiles">
      <div class="end-tile"><small>Equity MOIC</small><strong style="color:${score.moic >= 1 ? 'var(--emerald)' : 'var(--red)'}">${score.moic.toFixed(2)}×</strong></div>
      <div class="end-tile"><small>Realized IRR</small><strong style="color:${score.irr >= 0 ? 'var(--accent)' : 'var(--red)'}">${(score.irr * 100).toFixed(1)}%</strong></div>
      <div class="end-tile"><small>Final Net Asset Value</small><strong>${fmtM(score.finalVal)}</strong></div>
      <div class="end-tile"><small>Scale (${score.hallsCount} Halls)</small><strong>${score.peakMw.toFixed(2)} MW</strong></div>
      <div class="end-tile"><small>2nd-Life Real vs Naive</small><strong style="color:#d8b4fe">${fmtM(score.secondLifeReal)} / ${fmtM(score.secondLifeNaive)}</strong></div>
      <div class="end-tile"><small>Total Interest Paid</small><strong style="color:var(--amber)">${fmtM(score.totalInterest)}</strong></div>
    </div>

    ${(() => {
      const crises = state.eventLog.filter((e) => e.crisis);
      const mc = state.cumulativeMarginCalls || 0;
      if (!crises.length && mc < 1) return '';
      return `<div class="card-box" style="margin-bottom:14px;border-color:rgba(239,68,68,0.6)">
        <h4>What Hit You</h4>
        <p>${crises.map((e) => `• ${formatMonthDate(e.month)}: ${e.title} (${e.choice})`).join('<br/>')}${mc >= 1 ? `${crises.length ? '<br/>' : ''}• Lender margin calls: ${fmtM(mc)} of forced paydowns` : ''}</p>
      </div>`;
    })()}
    <div class="card-box" style="margin-bottom:14px;">
      <h4>Lessons From "The Three Prices of a Megawatt"</h4>
      <p>
        • <strong>CoreWeave Leverage:</strong> Contract-backed SPVs let you scale 5–10× on 15% equity — but term mismatches (DDTL 5.5) expose you to the Year 4–5 spot cliff.<br/>
        • <strong>The Second-Life Trap (${slHaircut} haircut):</strong> Paid-off GPUs rarely print free money once liquid colo ($220/kW-mo), 13% spares &amp; Google’s $0.031/M TPU v7 ceiling arrive.<br/>
        • <strong>The 6.7× Spread:</strong> Pure landlords earn their keep on locked take-or-pay spreads &amp; owned power, not Year 6 salvage fantasies.<br/>
        • <strong>Power Physics, Not Wear:</strong> Old chips die when rent falls below cash power + colo. Cheap power (owned campuses, post-halving miner PPAs) moves that line; newer silicon (Rubin) moves the rent.
      </p>
    </div>

    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <a href="https://goodatinvesting.com/website/gpu-unit-economics/" target="_blank" rel="noopener" class="act-btn">Read the Full Post ↗</a>
      <button id="btn-play-again" class="act-btn primary">Play Another Scenario</button>
    </div>
  `;

  modal.classList.remove('hidden');
  box.querySelector('#btn-play-again').onclick = () => {
    modal.classList.add('hidden');
    onRestart();
  };
}

export function showToast(text, type = 'info') {
  const stack = document.getElementById('toast-stack');
  for (const t of [...stack.children]) if (t.textContent === text) t.remove(); // repeat message: refresh, don't stack
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  div.textContent = text;
  stack.appendChild(div);
  while (stack.children.length > 3) stack.firstChild.remove(); // keep the floor visible
  setTimeout(() => div.remove(), 4200);
}
