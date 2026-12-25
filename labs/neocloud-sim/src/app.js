// Main application loop wiring IsoRenderer, simulation engine, Deals, Infinite Halls, events, audio & UI.

import {
  applyLease,
  borrowDebt,
  evictLosingPods,
  buyPod,
  deployPods,
  createInitialState,
  getHall,
  getPodSpec,
  leaseHall,
  maxAffordablePods,
  repayDebt,
  scrapPod,
  signContractDeal,
  stepMonth,
  takePrepayment,
  turnOnReality
} from './sim.js';
import { maybePickCrisis, maybePickEvent } from './events.js';
import { IsoRenderer } from './iso_renderer.js';
import { sfx } from './audio.js';
import {
  fmtM,
  fmtSignedM,
  getComparablePods,
  renderDrawer,
  renderEndModal,
  renderHud,
  renderLeaseDesk,
  renderPodInspector,
  renderScenarioModal,
  renderTelemetryDock,
  renderTicker,
  showToast
} from './ui.js';

let econ = null;
let manifest = null;
let state = null;
let renderer = null;

let activeTab = 'deals';
let placementPodType = null;
let selectedPodId = null;
let selectedEmptyBay = null;
let simAccum = 0;
let lastFrame = performance.now();

const SPEED_MS = { 1: 7500, 2: 3500, 4: 1500 };

async function boot() {
  const [econRes, manRes] = await Promise.all([
    fetch('./data/economics.json'),
    fetch('./assets/manifest.json')
  ]);
  econ = await econRes.json();
  manifest = await manRes.json();

  const canvas = document.getElementById('iso-canvas');
  renderer = new IsoRenderer(canvas, manifest, {
    onSelectPod: (pod) => {
      selectedPodId = pod ? pod.id : null;
      selectedEmptyBay = null;
      renderer.selectedEmptyBay = null;
      if (pod) sfx.click();
      renderPodInspector(state, pod, inspectorActions());
    },
    onSelectEmptyBay: (hall, col, row) => {
      sfx.click();
      selectedPodId = null;
      selectedEmptyBay = { hallId: hall.id, col, row };
      renderer.selectedEmptyBay = selectedEmptyBay;
      renderPodInspector(state, null, inspectorActions());
      // Switch cleanly to Build tab so the player can pick a pod for this exact bay!
      if (activeTab !== 'build') {
        switchTab('build');
      } else {
        refreshUI();
      }
      showToast(`Bay selected in ${hall.name} — pick a chip in Build to fill it!`, 'good');
    },
    onPlacePod: (hallId, col, row, podTypeId) => {
      const res = buyPod(state, hallId, col, row, podTypeId);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.build();
      renderer.spawnSparks(col, row, '#38bdf8', 18);
      renderer.spawnPopup(col, row, `-${fmtM(res.pod.capex)}`, '#f59e0b');
      showToast(`Deployed ${res.pod.short} pod!`, 'good');
      selectedPodId = res.pod.id;
      renderer.selectedPodId = res.pod.id;
      selectedEmptyBay = null;
      renderer.selectedEmptyBay = null;
      refreshUI();
      renderPodInspector(state, res.pod, inspectorActions());
    },
    onClickExpansionPad: () => {
      sfx.click();
      switchTab('build');
      showToast('Pick an Air, Liquid DLC, Miner, or Owned Campus Hall at the top of Build!', 'info');
    }
  });

  await renderer.loadSprites();
  bindChromeControls();

  renderScenarioModal((scenarioId) => {
    document.getElementById('modal-start').classList.add('hidden');
    startGame(scenarioId);
  });

  startGame('reality', false);
  document.getElementById('modal-start').classList.remove('hidden');

  requestAnimationFrame(loop);
}

function switchTab(tabId) {
  activeTab = tabId;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });
  refreshUI();
}

function startGame(scenarioId, announce = true) {
  state = createInitialState(econ, scenarioId, Date.now() % 999999);
  placementPodType = null;
  selectedPodId = null;
  selectedEmptyBay = null;
  simAccum = 0;
  renderer.setState(state);
  renderer.selectedPodId = null;
  renderer.selectedEmptyBay = null;
  renderer.placementPodType = null;
  renderer.focusHall(state.halls[0].id, true);
  updatePlacementBanner();
  updateSpeedButtons();
  renderPodInspector(state, null, inspectorActions());
  refreshUI();
  renderTicker(state);
  if (!announce) return; // backdrop game behind the title screen
  if (scenarioId === 'twitter') {
    showToast('Twitter Math Active! $0 colo, 0% spares, $10/hr forever. Hit TURN ON REALITY whenever you dare!', 'good');
  } else {
    showToast('Paused at Dec 2026 — sign a Contract-Backed Deal in the Deals tab, then hit ▶ Play!', 'info');
  }
}

function drawerActions() {
  return {
    onSignDeal: (dealId) => {
      const res = signContractDeal(state, dealId);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.cash();
      for (const pod of res.pods) {
        renderer.spawnSparks(pod.col, pod.row, '#10b981', 14);
        renderer.spawnPopup(pod.col, pod.row, `${pod.short} · SPV`, '#34d399');
      }
      if (res.pods.length > 0) {
        renderer.focusHall(res.pods[0].hallId);
      }
      showToast(
        `Closed ${res.deal.customer}! Deployed ${res.pods.length}× ${res.deal.spec.short} (${fmtM(res.deal.equityDown)} down + ${fmtM(res.deal.loanAmount)} debt).`,
        'good'
      );
      renderTicker(state);
      refreshUI();
    },
    onLeaseHall: (templateId) => {
      const res = leaseHall(state, templateId);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.build();
      renderer.focusHall(res.hall.id);
      showToast(`Opened ${res.hall.name} (+${res.hall.mw_cap.toFixed(1)} MW, ${res.hall.cols * res.hall.rows} bays)!`, 'good');
      refreshUI();
    },
    onQuickDeploy: openBuyDesk,
    onSelectPlacePod: (podId) => {
      sfx.click();
      placementPodType = placementPodType === podId ? null : podId;
      renderer.placementPodType = placementPodType;
      updatePlacementBanner();
      refreshUI();
    },
    onClearSelectedBay: () => {
      selectedEmptyBay = null;
      renderer.selectedEmptyBay = null;
      refreshUI();
    },
    onSetSpares: (val) => {
      sfx.click();
      state.nvlSpareReserve = val;
      showToast(`NVL72 spare reserve set to ${Math.round(val * 100)}%.`, 'info');
      refreshUI();
    },
    onHireSales: () => {
      if (state.salesLevel >= 3) return;
      sfx.cash();
      state.salesLevel += 1;
      showToast(`Sales AEs upgraded to Lvl ${state.salesLevel} (+3% utilization).`, 'good');
      refreshUI();
    },
    onHireRocm: () => {
      if (state.rocmLevel >= 3) return;
      sfx.cash();
      state.rocmLevel += 1;
      showToast(`ROCm Compiler Team upgraded to Lvl ${state.rocmLevel} (+7.5% AMD util).`, 'good');
      refreshUI();
    },
    onBorrow: (prodId, amt) => {
      const res = borrowDebt(state, prodId, amt);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.cash();
      showToast(`Drew ${fmtM(res.tranche.principal)} (${res.tranche.label} @ ${(res.tranche.rate * 100).toFixed(2)}%)`, 'good');
      refreshUI();
    },
    onRepay: (debtId) => {
      const res = repayDebt(state, debtId, 5_000_000);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.click();
      showToast(`Paid down ${fmtM(res.paid)} of debt principal.`, 'good');
      refreshUI();
    },
    onSetDep: (yrs) => {
      sfx.click();
      state.depreciationLifeYears = yrs;
      showToast(`GAAP useful life set to ${yrs} years.`, 'info');
      refreshUI();
    }
  };
}

function inspectorActions() {
  return {
    onCloseInspector: () => {
      selectedPodId = null;
      renderer.selectedPodId = null;
      renderPodInspector(state, null, inspectorActions());
    },
    onPrepay: (podId) => {
      const res = takePrepayment(state, podId);
      if (!res.ok) {
        sfx.warn();
        showToast(res.reason, 'bad');
        return;
      }
      sfx.cash();
      showToast(`Collected ${fmtM(res.netCash)} upfront prepayment (${res.monthsToPrepay}m)!`, 'good');
      refreshUI();
      const pod = state.pods.find((p) => p.id === podId);
      renderPodInspector(state, pod, inspectorActions());
    },
    onScrap: (podId) => {
      const res = scrapPod(state, podId);
      if (!res.ok) return;
      sfx.warn();
      selectedPodId = null;
      renderer.selectedPodId = null;
      showToast(`Evicted ${res.name} pod. Salvage: +${fmtM(res.salvage)}${res.breakFee ? ` (Break fee -${fmtM(res.breakFee)})` : ''}`, 'info');
      refreshUI();
      renderPodInspector(state, null, inspectorActions());
    }
  };
}

function updatePlacementBanner() {
  const banner = document.getElementById('placement-banner');
  if (!placementPodType) {
    banner.classList.add('hidden');
    return;
  }
  const spec = getPodSpec(econ, placementPodType);
  document.getElementById('placement-text').textContent = `Placing ${spec.name} (${spec.cooling.toUpperCase()}) — Click any glowing green bay`;
  banner.classList.remove('hidden');
}

function updateSpeedButtons() {
  const pauseBtn = document.getElementById('btn-pause');
  pauseBtn.textContent = state.paused ? '▶ Play' : '⏸ Pause';
  pauseBtn.classList.toggle('play-cta', state.paused);
  pauseBtn.classList.toggle('active', !state.paused);
  document.querySelectorAll('[data-speed]').forEach((b) => {
    b.classList.toggle('active', !state.paused && parseInt(b.dataset.speed, 10) === state.speed);
  });
}

function refreshUI() {
  if (!state) return;
  renderHud(state);
  renderDrawer(state, activeTab, placementPodType, selectedEmptyBay, drawerActions());
  if (selectedPodId) {
    const pod = state.pods.find((p) => p.id === selectedPodId);
    renderPodInspector(state, pod || null, inspectorActions());
  }
}

function doStepMonth() {
  stepMonth(state);

  for (const ev of state.lastTickEvents) {
    if (ev.type === 'fault') {
      sfx.warn();
      renderer.spawnSparks(ev.col, ev.row, '#ef4444', 18);
      renderer.spawnPopup(ev.col, ev.row, ev.label, '#f87171', 1);
    } else if (ev.type === 'second_life') {
      sfx.warn();
      renderer.spawnPopup(ev.col, ev.row, '2ND LIFE', '#d8b4fe', 1);
    } else if (ev.type === 'margin_call') {
      sfx.alert();
      showToast(ev.label, 'bad');
    } else if (ev.type === 'maturity') {
      sfx.warn();
      showToast(ev.label, 'bad');
    }
  }

  // Per-pod cash popups only while the floor is small enough to read them
  for (const pod of state.pods.length <= 12 ? state.pods : []) {
    if (Math.abs(pod.lastNetCashMo) > 50_000) {
      const k = Math.round(pod.lastNetCashMo / 1000);
      renderer.spawnPopup(
        pod.col,
        pod.row,
        `${k >= 0 ? '+' : ''}$${k}k`,
        k >= 0 ? '#34d399' : '#f87171'
      );
    }
  }

  renderTicker(state);
  refreshUI();

  if (state.gameOver) {
    state.paused = true;
    updateSpeedButtons();
    renderEndModal(state, () => {
      document.getElementById('modal-start').classList.remove('hidden');
    });
    return;
  }

  // Contracts that just ended: one decision per chip type. Dilemmas wait for a quieter month.
  const ended = state.lastTickEvents.filter((ev) => ev.type === 'second_life').map((ev) => state.pods.find((p) => p.id === ev.podId));
  if (ended.length) {
    const groups = Object.values(Object.groupBy(ended, (p) => p.typeId)).map((pods) => pods.map((p) => p.id));
    openRenewals(groups);
    return;
  }

  const dilemma = maybePickCrisis(state) || maybePickEvent(state);
  if (dilemma) {
    showEventModal(dilemma);
  }
}

// Freeze time and compare every option for a group of GPUs. cfg: see renderLeaseDesk.
function openDesk(cfg, onPick, onCancel = () => {}) {
  const wasPaused = state.paused;
  state.paused = true;
  state.pendingEvent = { desk: true }; // blocks the clock, +1M and Space while deciding
  updateSpeedButtons();
  const close = () => {
    state.pendingEvent = null;
    state.paused = wasPaused;
    document.getElementById('modal-desk').classList.add('hidden');
    updateSpeedButtons();
  };
  const show = () => renderLeaseDesk(state, cfg, {
    count: (n) => {
      sfx.click();
      cfg.count = Math.max(1, Math.min(cfg.max, n));
      show();
    },
    pick: (option, refNav) => {
      close();
      onPick(option, refNav);
      refreshUI();
    },
    cancel: () => {
      close();
      onCancel();
    }
  });
  show();
}

function announceLease(option, count, typeId, refNav, versus) {
  sfx.cash();
  const diff = option.nav - refNav;
  const effect = Math.abs(diff) >= 1e5 ? ` Forecast net worth ${fmtSignedM(diff, 1)} ${versus}.` : '';
  showToast(`${count}× ${getPodSpec(econ, typeId).short}: ${option.name}.${effect}`, diff >= 0 ? 'good' : 'info');
}

function openRenewals(groups) {
  const [ids, ...rest] = groups;
  if (!ids) return;
  const typeId = state.pods.find((p) => p.id === ids[0]).typeId;
  sfx.alert();
  const cfg = { podTypeId: typeId, podIds: ids, renewal: true, count: ids.length, max: ids.length };
  openDesk(cfg, (option, refNav) => {
    changeLease(ids.slice(0, cfg.count), option, typeId, refNav);
    const left = ids.slice(cfg.count);
    openRenewals(left.length ? [left, ...rest] : rest);
  });
}

function changeLease(ids, option, typeId, refNav) {
  const pods = state.pods.filter((p) => ids.includes(p.id));
  const res = applyLease(state, ids, option);
  if (!res.ok) {
    sfx.warn();
    showToast(res.reason, 'bad');
    return;
  }
  for (const p of pods) renderer.spawnSparks(p.col, p.row, option.id === 'sell' ? '#94a3b8' : '#10b981', 12);
  announceLease(option, ids.length, typeId, refNav, 'vs riding spot');
}

function openFleetDesk(typeId) {
  const ids = getComparablePods(state, typeId, selectedPodId).map((p) => p.id);
  if (!ids.length) return;
  sfx.click();
  const cfg = { podTypeId: typeId, podIds: ids, count: ids.length, max: ids.length };
  openDesk(cfg, (option, refNav) => changeLease(ids.slice(0, cfg.count), option, typeId, refNav));
}

function openBuyDesk(typeId) {
  const { max, limit } = maxAffordablePods(state, typeId);
  if (max < 1) {
    sfx.warn();
    showToast('No open bay or not enough cash for that chip right now.', 'bad');
    return;
  }
  sfx.click();
  const cfg = { podTypeId: typeId, buy: true, bay: selectedEmptyBay, count: 1, max, limit };
  openDesk(cfg, (option, refNav) => {
    const res = deployPods(state, typeId, cfg.count, selectedEmptyBay);
    if (!res.ok) {
      sfx.warn();
      showToast(res.reason, 'bad');
      return;
    }
    applyLease(state, res.pods.map((p) => p.id), option);
    for (const p of res.pods) {
      renderer.spawnSparks(p.col, p.row, '#38bdf8', 18);
      renderer.spawnPopup(p.col, p.row, `-${fmtM(p.capex)}`, '#f59e0b');
    }
    renderer.focusHall(res.pods[0].hallId);
    selectedEmptyBay = null;
    renderer.selectedEmptyBay = null;
    announceLease(option, res.pods.length, typeId, refNav, 'vs not buying');
  });
}

function showEventModal(ev) {
  const wasPaused = state.paused;
  state.paused = true;
  updateSpeedButtons();
  sfx.alert();

  const modal = document.getElementById('modal-event');
  modal.querySelector('.event-card').classList.toggle('crisis', !!ev.crisis);
  document.getElementById('event-portrait').src = `./assets/portraits/${ev.portrait}.png`;
  document.getElementById('event-speaker').textContent = ev.crisis ? `⚠ CRISIS · ${ev.speaker}` : ev.speaker;
  document.getElementById('event-title').textContent = ev.title;
  document.getElementById('event-body').textContent = ev.body;

  const choicesEl = document.getElementById('event-choices');
  choicesEl.innerHTML = ev.choices
    .map((c, idx) => `<button class="choice-btn ${c.tone || ''}" data-cidx="${idx}">${c.label}</button>`)
    .join('');

  choicesEl.querySelectorAll('[data-cidx]').forEach((btn) => {
    btn.onclick = () => {
      const c = ev.choices[parseInt(btn.dataset.cidx, 10)];
      const msg = c.apply(state);
      state.eventLog.push({ month: state.month, title: ev.title, choice: c.label, crisis: !!ev.crisis });
      state.pendingEvent = null;
      modal.classList.add('hidden');
      sfx.click();
      showToast(msg, c.tone === 'warn' ? 'bad' : 'good');
      state.paused = wasPaused;
      updateSpeedButtons();
      renderTicker(state);
      refreshUI();
    };
  });

  modal.classList.remove('hidden');
}

function runCfoAction(act) {
  if (act === 'evict') {
    const res = evictLosingPods(state);
    if (!res.count) return;
    sfx.warn();
    selectedPodId = null;
    renderer.selectedPodId = null;
    renderPodInspector(state, null, inspectorActions());
    showToast(`Evicted ${res.count} money-losing pod${res.count > 1 ? 's' : ''}: +${fmtM(res.salvage)} salvage, stops ${fmtM(res.savedMo)}/mo of losses.`, 'good');
    refreshUI();
  } else if (act.startsWith('tab:')) {
    sfx.click();
    switchTab(act.slice(4));
  } else if (act.startsWith('buy:')) {
    openBuyDesk(act.slice(4));
  } else if (act.startsWith('lease:')) {
    openFleetDesk(act.slice(6));
  }
}

function bindChromeControls() {
  // One delegated handler for every "Next move" / evict button (CFO bar + drawer re-render constantly)
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cfo]');
    if (btn && state) runCfoAction(btn.dataset.cfo);
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.onclick = () => {
      sfx.click();
      switchTab(btn.dataset.tab);
    };
  });

  document.getElementById('btn-pause').onclick = () => {
    sfx.click();
    state.paused = !state.paused;
    updateSpeedButtons();
    renderHud(state);
  };

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.onclick = () => {
      sfx.click();
      state.speed = parseInt(btn.dataset.speed, 10);
      state.paused = false;
      updateSpeedButtons();
      renderHud(state);
    };
  });

  document.getElementById('btn-step').onclick = () => {
    sfx.click();
    if (!state.pendingEvent && !state.gameOver) doStepMonth();
  };

  document.getElementById('btn-reality').onclick = () => {
    sfx.alert();
    turnOnReality(state);
    showToast('REALITY ACTIVATED! Liquid colo, 13% spares & Polymarket curves are now LIVE!', 'bad');
    renderTicker(state);
    refreshUI();
  };

  document.getElementById('btn-cancel-place').onclick = () => {
    placementPodType = null;
    renderer.placementPodType = null;
    updatePlacementBanner();
    refreshUI();
  };

  document.getElementById('btn-mute').onclick = (e) => {
    sfx.muted = !sfx.muted;
    e.currentTarget.textContent = sfx.muted ? '🔇' : '🔊';
  };

  document.getElementById('btn-new').onclick = () => {
    state.paused = true;
    updateSpeedButtons();
    document.getElementById('modal-start').classList.remove('hidden');
  };

  document.getElementById('btn-toggle-telemetry').onclick = (e) => {
    const dock = document.getElementById('telemetry-dock');
    const showDetail = dock.dataset.view === 'cash';
    dock.dataset.view = showDetail ? 'detail' : 'cash';
    e.currentTarget.textContent = showDetail ? 'Forecast' : 'More charts';
    renderTelemetryDock(state);
  };

  document.getElementById('btn-zoom-in').onclick = () => {
    renderer.zoom = Math.min(1.65, renderer.zoom * 1.15);
  };
  document.getElementById('btn-zoom-out').onclick = () => {
    renderer.zoom = Math.max(0.5, renderer.zoom * 0.87);
  };
  document.getElementById('btn-center').onclick = () => {
    renderer.zoom = 1.05;
    if (state && state.halls.length > 0) renderer.focusHall(state.halls[0].id);
  };

  window.addEventListener('resize', () => {
    if (state) renderTelemetryDock(state);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.pendingEvent?.desk) {
        document.getElementById('desk-cancel')?.click(); // renewals have no cancel: you must choose
        return;
      }
      placementPodType = null;
      renderer.placementPodType = null;
      selectedEmptyBay = null;
      renderer.selectedEmptyBay = null;
      updatePlacementBanner();
      refreshUI();
    } else if (e.code === 'Space' && !state.pendingEvent && document.getElementById('modal-start').classList.contains('hidden')) {
      e.preventDefault();
      state.paused = !state.paused;
      updateSpeedButtons();
      renderHud(state);
    }
  });
}

function loop(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (state && !state.paused && !state.pendingEvent && !state.gameOver) {
    simAccum += dt * 1000;
    const stepMs = SPEED_MS[state.speed] || 7500;
    const tickBar = document.getElementById('hud-month-tick');
    if (tickBar) tickBar.style.width = `${Math.min(100, (simAccum / stepMs) * 100)}%`;
    if (simAccum >= stepMs) {
      simAccum -= stepMs;
      doStepMonth();
    }
  }

  if (renderer) {
    renderer.update(dt);
    renderer.render();
  }
  requestAnimationFrame(loop);
}

boot();
