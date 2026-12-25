// Pure financial & silicon physics simulation engine for MegaWatt Tycoon.
// Grounded directly in blog_research/gpu_unit_economics/data/*.csv and CoreWeave's real financing model.

export const HOURS_PER_MONTH = 730;
export const HOURS_PER_YEAR = 8760;
export const CAMPAIGN_MONTHS = 72; // Dec 2026 -> Dec 2032
export const HALVING_MONTH = 16; // Apr 2028 bitcoin halving: hashprice halves, miners start selling power to GPU tenants
export const BANKRUPT_CASH = -5_000_000; // 2 straight months below this = Chapter 11
export const LTV_CALL = 0.85; // lender marks pledged GPUs to market; above this LTV you get a margin call…
export const LTV_CURE = 0.7; // …and must pay the loan back down to this
export const STRESS_SPOT_CUT = 0.4; // CFO-bar stress test: what if spot fell 40% tomorrow (≈ median → p25)
export const DEAL_COOLDOWN_MONTHS = 6; // a customer who just signed won't sign again for a while
export const RATE_FLOOR_MW_YR = 7.5; // Google internal TPU v7: new GPU leases converge toward the ASIC cost line

export const SCENARIOS = {
  reality: {
    id: 'reality',
    name: 'Nov 2026 Reality',
    badge: 'STANDARD',
    color: '#38bdf8',
    startCash: 26_000_000,
    curveMode: 'median_stochastic',
    asicFloorStrength: 1.0,
    rubinMonth: 18,
    twitterMath: false,
    desc: 'Spot tracks Polymarket’s Nov 29 forward distributions (p25–p75), 13% NVL72 spares apply, and the 2030 ASIC ceiling compresses Second-Life rents.'
  },
  crash: {
    id: 'crash',
    name: 'The p25 Crash',
    badge: 'HARD',
    color: '#ef4444',
    startCash: 24_000_000,
    curveMode: 'p25',
    asicFloorStrength: 1.25,
    rubinMonth: 14,
    twitterMath: false,
    desc: 'Shortage breaks a year early (Dec ’28 H100 $0.88, B200 $2.55). Debt-to-contract mismatches (DDTL 5.5) get crushed in Second Life!'
  },
  shortage: {
    id: 'shortage',
    name: 'Permanent Shortage',
    badge: 'BULL',
    color: '#10b981',
    startCash: 26_000_000,
    curveMode: 'p75',
    asicFloorStrength: 0.65,
    rubinMonth: 24,
    twitterMath: false,
    desc: 'Polymarket p75 path: AI demand stays red-hot through 2029. Easy to make money — even easier to over-lever into a maturity wall.'
  },
  twitter: {
    id: 'twitter',
    name: 'Twitter Math Mode',
    badge: 'COMEDY',
    color: '#f59e0b',
    startCash: 20_000_000,
    curveMode: 'median_stochastic',
    asicFloorStrength: 1.0,
    rubinMonth: 18,
    twitterMath: true,
    desc: 'Starts with 1.1-yr payback Twitter math ($0 colo, 0% spares, $10/hr forever). Hit “TURN ON REALITY” whenever you dare!'
  }
};

export const HALL_TEMPLATES = {
  air: {
    id: 'air',
    label: 'Air-Cooled Colo Hall',
    short: 'Air Colo',
    cooling: 'air',
    owned: false,
    mw_cap: 2.6,
    cols: 4,
    rows: 3,
    setup_capex: 2_500_000,
    infraSprite: 'infra/chiller.png',
    desc: '12 bays · 2.6 MW air-cooled colocation ($172.50/kW-mo, PUE 1.30). Fits A100, H100, H200, B200, B300, MI300X.'
  },
  liquid: {
    id: 'liquid',
    label: 'Liquid DLC Hall',
    short: 'Liquid DLC',
    cooling: 'liquid',
    owned: false,
    mw_cap: 3.6,
    cols: 4,
    rows: 3,
    setup_capex: 6_500_000,
    infraSprite: 'infra/cdu.png',
    desc: '12 bays · 3.6 MW direct-to-chip liquid ($220/kW-mo, PUE 1.15). Required for GB200/GB300 NVL72, MI355X & Vera Rubin.'
  },
  miner: {
    id: 'miner',
    label: 'Ex-Bitcoin Miner Annex',
    short: 'Miner Site',
    cooling: 'miner',
    owned: false,
    mw_cap: 2.2,
    cols: 3,
    rows: 3,
    setup_capex: 1_800_000,
    infraSprite: 'infra/miner_box.png',
    desc: '9 bays · 2.2 MW cheap converted miner power ($120/kW-mo, $0.055/kWh), air-only, 1.85× hardware fault rate.'
  },
  campus: {
    id: 'campus',
    label: 'Owned Liquid Campus',
    short: 'Owned DLC',
    cooling: 'liquid',
    owned: true,
    mw_cap: 4.2,
    cols: 4,
    rows: 3,
    setup_capex: 20_000_000,
    infraSprite: 'infra/campus_plant.png',
    desc: '12 bays · 4.2 MW self-owned DLC campus! Cuts colo & power bills in half — closes the hyperscaler cost wedge.'
  },
  miner_ppa: {
    id: 'miner_ppa',
    label: 'Bitcoin Miner Free-Power PPA',
    short: 'Free-Power PPA',
    cooling: 'miner',
    owned: false,
    mw_cap: 2.6,
    cols: 4,
    rows: 3,
    setup_capex: 2_200_000,
    power_kwh: 0,
    colo_kw_mo: 70,
    curtail: 0.10,
    unlockMonth: HALVING_MONTH,
    infraSprite: 'infra/miner_box.png',
    desc: '12 bays · 2.6 MW at a post-halving bitcoin miner. $0.00/kWh power (the miner keeps the grid demand-response payments) + $70/kW-mo shell, but you curtail ~10% of hours at grid peaks. Air-only, 1.85× faults. Great for cheap, aging chips; bad for shortage-priced or SLA-bound ones.'
  }
};

// Effective facility rates for a hall (PPA halls override the generic miner/air/liquid rates).
export function hallRates(state, hall) {
  const fc = state.econ.facility_costs;
  const fac = fc[hall.cooling === 'miner' ? 'miner' : hall.cooling === 'liquid' ? 'liquid' : 'air'];
  return {
    pue: fac.pue,
    power: hall.power_kwh ?? (hall.owned ? fac.owned_power_usd_kwh : fac.power_usd_kwh),
    colo: hall.colo_kw_mo ?? (hall.owned ? fac.owned_colo_usd_kw_month : fac.colo_usd_kw_month),
    curtail: hall.curtail || 0
  };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function interpolateCurve(points, month, field) {
  if (month <= points[0].m) return points[0][field];
  const last = points[points.length - 1];
  if (month >= last.m) return last[field];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (month >= a.m && month <= b.m) {
      const t = (month - a.m) / (b.m - a.m);
      return a[field] + (b[field] - a[field]) * t;
    }
  }
  return last[field];
}

export function formatMonthDate(monthIndex) {
  const startYear = 2026;
  const startMonth = 11; // 0-indexed Dec
  const total = startYear * 12 + startMonth + monthIndex;
  const yr = Math.floor(total / 12);
  const mo = total % 12;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[mo]} ${yr}`;
}

export function getHallSlotCoords(index) {
  // Clean 2-column infinite campus layout separated by a central walkway at col=4
  const colBlock = index % 2;
  const rowBlock = Math.floor(index / 2);
  return {
    origin_col: colBlock === 0 ? 0 : 5,
    origin_row: rowBlock * 4,
    side: colBlock === 0 ? 'left' : 'right'
  };
}

function makeHallObject(index, templateId, customName = null) {
  const tpl = HALL_TEMPLATES[templateId] || HALL_TEMPLATES.air;
  const coords = getHallSlotCoords(index);
  const num = index + 1;
  const letter = String.fromCharCode(65 + (index % 26)) + (index >= 26 ? String(Math.floor(index / 26)) : '');
  return {
    id: `hall_${num}`,
    index,
    code: letter,
    templateId: tpl.id,
    short: tpl.short,
    name: customName || `Hall ${letter} — ${tpl.short}`,
    cooling: tpl.cooling,
    owned: tpl.owned,
    mw_cap: tpl.mw_cap,
    cols: tpl.cols,
    rows: tpl.rows,
    origin_col: coords.origin_col,
    origin_row: coords.origin_row,
    side: coords.side,
    infraSprite: index === 0 ? 'infra/substation.png' : tpl.infraSprite,
    power_kwh: tpl.power_kwh,
    colo_kw_mo: tpl.colo_kw_mo,
    curtail: tpl.curtail || 0,
    unlocked: true,
    unlock_capex: tpl.setup_capex
  };
}

export function computePodBreakEvenHr(podSpec, econ, opts = {}) {
  const {
    interestRate = 0.087,
    lifeYears = 6,
    util = 0.85,
    sgaPct = econ.facility_costs.sga_rev_pct,
    owned = false,
    spares = podSpec.rec_spares
  } = opts;

  const activeCapexPerGpu = podSpec.capex_per_gpu / (1 - spares);
  const r = interestRate;
  const crf = (r * Math.pow(1 + r, lifeYears)) / (Math.pow(1 + r, lifeYears) - 1);
  const annualCapexCharge = activeCapexPerGpu * crf;

  const fac = econ.facility_costs[podSpec.cooling === 'liquid' ? 'liquid' : 'air'];
  const pue = fac.pue;
  const coloKwMo = owned ? fac.owned_colo_usd_kw_month : fac.colo_usd_kw_month;
  const pwrKwh = owned ? fac.owned_power_usd_kwh : fac.power_usd_kwh;
  const itKwPerGpu = (podSpec.it_mw * 1000) / podSpec.gpus;

  const annualPower = itKwPerGpu * pue * HOURS_PER_YEAR * pwrKwh;
  const annualColo = itKwPerGpu * coloKwMo * 12;
  const annualMaint = podSpec.capex_per_gpu * econ.facility_costs.maint_annual_capex_pct;
  const annualOpexActive = (annualPower + annualColo + annualMaint) / (1 - spares);

  const billableHrsYr = HOURS_PER_YEAR * util;
  const revNeededYr = (annualCapexCharge + annualOpexActive) / (1 - sgaPct);
  return {
    breakEvenHr: revNeededYr / billableHrsYr,
    runOpexHr: annualOpexActive / HOURS_PER_YEAR,
    activeCapexPerGpu
  };
}

export function createInitialState(econ, scenarioId = 'reality', seed = 202612) {
  const scenario = SCENARIOS[scenarioId] || SCENARIOS.reality;
  const rng = mulberry32(seed);

  // Start with Hall A (Air Colo, 12 bays, 2.6 MW) — players can lease infinite halls!
  const hallA = makeHallObject(0, 'air', 'Hall A — Air Colo');
  const halls = [hallA];

  // Smooth AR(1) market regime path
  const marketRegime = [];
  let z = 0;
  for (let m = 0; m <= CAMPAIGN_MONTHS; m++) {
    const shock = (rng() - 0.5) * 0.28;
    z = Math.max(-1.0, Math.min(1.0, z * 0.78 + shock));
    marketRegime.push(z);
  }

  const state = {
    econ,
    scenarioId: scenario.id,
    scenario,
    seed,
    month: 0,
    paused: true,
    speed: 1,
    twitterMathActive: !!scenario.twitterMath,
    realityTriggeredMonth: null,

    // Financials
    cash: scenario.startCash,
    startEquity: scenario.startCash,
    equityRaised: scenario.startCash,
    cumulativeNetCashFlow: 0,
    cumulativeRevenue: 0,
    cumulativeCapex: 0,
    cumulativeInterestPaid: 0,
    cumulativePrincipalPaid: 0,
    cumulativeContractNetCash: 0,
    cumulativeSecondLifeNetCash: 0,
    cumulativeNaiveSecondLifeCash: 0,
    secondLifePodsCount: 0,
    peakActiveMw: 0,
    worstUtil: 1.0,
    negativeCashMonths: 0,
    creditSpreadShockBps: 0,
    spotShockMult: 1.0,
    spotShockMonths: 0,
    powerShockMult: 1.0,
    powerShockMonths: 0,
    lastCrisisMonth: -99,
    stockSentimentMult: 1.0,
    stockSentimentMonths: 0,

    // CFO & Team levers
    depreciationLifeYears: 6.0,
    salesLevel: 0,
    rocmLevel: 0,
    nvlSpareReserve: 0.13,

    // Infinite Campus Halls, Pods, Debt, Contract Deals
    halls,
    pods: [],
    nextPodId: 1,
    debts: [],
    nextDebtId: 1,
    signedDealsCount: 0,

    // Market
    marketRegime,
    spotPrices: {},
    history: [],
    eventLog: [],
    triggeredEvents: {},
    pendingEvent: null,
    tickerItems: [
      'COREWEAVE PLAYBOOK: Sign a 3–5 yr take-or-pay deal → finance 80–85% of GPUs with SPV/DDTL debt → keep paid-off GPUs for Second Life!',
      'ORNN INDEX: B200 $9.43/hr (+55% YoY) | H200 $6.64/hr | H100 $3.06/hr',
      'POLYMARKET DEC-28: B200 median $5.42/hr (p25 $2.55) | H100 $1.87/hr',
      'SECOND-LIFE REALITY: Naive models expect $28.8B Year 6–8 cash; real liquid colo + 6-yr life + TPU ceiling cuts 98.6%!',
      'META PROMETHEUS DISCLOSURE: NVL72 clusters carry 13% spare GPUs (64 active + 8 in-rack)'
    ],

    lastTickEvents: [],
    lastPnL: {
      revenue: 0,
      powerCost: 0,
      coloCost: 0,
      maintCost: 0,
      sgaCost: 0,
      teamCost: 0,
      slaPenalties: 0,
      totalCashCosts: 0,
      ebitda: 0,
      ebitdaMarginPct: 0,
      netMarginPct: 0,
      interest: 0,
      principal: 0,
      gaapDep: 0,
      gaapNetIncome: 0,
      freeCashFlow: 0,
      activeMw: 0,
      mwCap: hallA.mw_cap,
      avgUtil: 0,
      stockPrice: 25.0,
      equityValue: scenario.startCash,
      creditRating: 'A',
      netDebtToEbitda: 0,
      revPerMwYrM: 0
    },
    gameOver: false,
    bankrupt: false,
    endReason: null
  };

  state.spotPrices = computeSpotPrices(state, 0);
  state.spotHistory = [{ month: 0, ...state.spotPrices }];
  return state;
}

// Hardware prices follow the rental market: a used B200 in 2030 doesn't cost Dec-2026 sticker.
export function getPodPrice(state, spec) {
  const base = spec.id === 'a100' ? spec.capex_pod_usd * (1 - spec.used_discount_pct) : spec.capex_pod_usd;
  if (state.twitterMathActive) return Math.round(base);
  const launch = spec.id === 'rubin' ? state.scenario.rubinMonth : 0;
  if (state.month <= launch) return Math.round(base);
  const start = computeSpotPrices(state, launch, { expected: true })[spec.id];
  const now = state.spotPrices[spec.id] || start;
  return Math.round(base * Math.pow(Math.max(0.15, Math.min(1, now / start)), 0.75));
}

function avgExpectedB200(state, from, term, opts = { expected: true }) {
  let sum = 0;
  for (let t = from; t < from + term; t++) sum += computeSpotPrices(state, t, opts).b200;
  return sum / term;
}

// New contracts are priced off the scenario's own forward curve, relative to the median curve the list rates were
// quoted on (so a p25 crash drags contract rates down with hardware prices): a 5-yr lock signed in 2029 prices 2029–2034 rents, not 2026's.
export function getContractRate(state, contractId, baseRate = null, termMonths = null, baseMonth = 0) {
  const c = state.econ.contracts.find((x) => x.id === contractId);
  const base = baseRate ?? c?.mw_yr_m;
  if (!base) return null;
  if (state.twitterMathActive) return base;
  const term = Math.max(1, termMonths ?? c.duration_months);
  let mult = Math.min(1, avgExpectedB200(state, state.month, term, { forward: true }) / avgExpectedB200(state, baseMonth, term));
  if (contractId === 'bank_cage') mult = Math.sqrt(mult); // enterprise self-hosting demand is stickier (TPU-immune)
  return Math.max(RATE_FLOOR_MW_YR, base * mult);
}

// Spot $/GPU-hr -> $M per MW-yr, so every chip and every contract sits on one axis (the post's unit).
export function spotToMwYr(state, spec, hr) {
  const spares = spec.gpus_per_server === 72 ? state.nvlSpareReserve : spec.rec_spares;
  return (hr * spec.gpus * (1 - spares) * spec.base_util * HOURS_PER_YEAR) / spec.it_mw / 1e6;
}

export function isContractEligible(state, spec, contract) {
  if (contract.requires_hbm_gb && spec.node_hbm_gb < contract.requires_hbm_gb) return false;
  if (contract.requires_cuda && spec.vendor !== 'NVIDIA') return false;
  if (contract.id === 'bridge' && state.month > 22) return false;
  return true;
}

// Spot-vs-lock call for one chip: best eligible lock vs forecast spot averaged over that lock's term.
export function getLockVsSpot(state, spec) {
  const nowMw = spotToMwYr(state, spec, state.spotPrices[spec.id] || spec.dec26_spot_hr);
  let best = null;
  for (const c of state.econ.contracts) {
    if (c.id === 'spot' || !isContractEligible(state, spec, c)) continue;
    const rate = getContractRate(state, c.id);
    if (!best || rate > best.rate) best = { id: c.id, name: c.short, rate, term: c.duration_months };
  }
  const term = best ? best.term : 24;
  let sum = 0;
  for (let t = state.month; t < state.month + term; t++) {
    sum += spotToMwYr(state, spec, computeSpotPrices(state, t, { forward: true })[spec.id]);
  }
  const fwdAvgMw = sum / term;
  const call = !best ? 'SPOT ONLY' : best.rate >= fwdAvgMw ? 'LOCK' : 'SPOT';
  return { nowMw, fwdAvgMw, best, call, term };
}

export function getPodSpec(econ, podTypeId) {
  return econ.pods.find((p) => p.id === podTypeId);
}

export function getHall(state, hallId) {
  return state.halls.find((h) => h.id === hallId) || null;
}

export function getHallUsedMw(state, hallId) {
  return state.pods
    .filter((p) => p.hallId === hallId)
    .reduce((acc, p) => acc + p.itMw, 0);
}

export function getCampusCapacity(state) {
  let airCap = 0;
  let liquidCap = 0;
  let minerCap = 0;
  let totalCap = 0;
  for (const h of state.halls) {
    totalCap += h.mw_cap;
    if (h.cooling === 'air') airCap += h.mw_cap;
    else if (h.cooling === 'liquid') liquidCap += h.mw_cap;
    else if (h.cooling === 'miner') minerCap += h.mw_cap;
  }
  return { airCap, liquidCap, minerCap, totalCap };
}

export function hasLiquidHall(state) {
  return state.halls.some((h) => h.cooling === 'liquid');
}

export function leaseHall(state, templateId) {
  const tpl = HALL_TEMPLATES[templateId];
  if (!tpl) return { ok: false, reason: 'Unknown facility type.' };
  if (tpl.unlockMonth && state.month < tpl.unlockMonth) {
    return { ok: false, reason: `${tpl.label} opens after the ${formatMonthDate(tpl.unlockMonth)} bitcoin halving.` };
  }
  if (state.cash < tpl.setup_capex) {
    return { ok: false, reason: `Need $${(tpl.setup_capex / 1e6).toFixed(1)}M cash to open ${tpl.label}.` };
  }
  state.cash -= tpl.setup_capex;
  state.cumulativeCapex += tpl.setup_capex;
  const hall = makeHallObject(state.halls.length, templateId);
  state.halls.push(hall);
  return { ok: true, hall };
}

export function findFreeBaysForPod(state, podTypeId, count = 1, preferredHallId = null, revMwYrM = null) {
  const spec = getPodSpec(state.econ, podTypeId);
  if (!spec) return [];

  // Effective $/kW-yr of a hall for this pod: power + colo + revenue lost to curtailment.
  const revKwYr = (revMwYrM ?? spotToMwYr(state, spec, state.spotPrices[spec.id] || spec.dec26_spot_hr)) * 1000;
  const hallCost = (h) => {
    const r = hallRates(state, h);
    return r.colo * 12 + r.pue * HOURS_PER_YEAR * r.power + r.curtail * revKwYr;
  };

  // Preferred hall, then exact cooling match (air pods don't waste liquid bays), then cheapest effective hall
  const orderedHalls = [...state.halls].sort((a, b) => {
    if (preferredHallId && a.id === preferredHallId) return -1;
    if (preferredHallId && b.id === preferredHallId) return 1;
    const aExact = (spec.cooling === 'liquid' ? a.cooling === 'liquid' : a.cooling !== 'liquid') ? 0 : 1;
    const bExact = (spec.cooling === 'liquid' ? b.cooling === 'liquid' : b.cooling !== 'liquid') ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const dc = hallCost(a) - hallCost(b);
    if (Math.abs(dc) > 1) return dc;
    return a.index - b.index;
  });

  const picked = [];
  const addedMwByHall = {};

  for (const h of orderedHalls) {
    if (spec.cooling === 'liquid' && h.cooling !== 'liquid') continue;
    const usedMw = getHallUsedMw(state, h.id) + (addedMwByHall[h.id] || 0);
    let remMw = h.mw_cap - usedMw;

    for (let r = h.origin_row; r < h.origin_row + h.rows; r++) {
      for (let c = h.origin_col; c < h.origin_col + h.cols; c++) {
        if (picked.length >= count) return picked;
        if (remMw + 0.001 < spec.it_mw) break;
        const occ = state.pods.some((p) => p.col === c && p.row === r) ||
          picked.some((p) => p.col === c && p.row === r);
        if (!occ) {
          picked.push({ hallId: h.id, col: c, row: r, hall: h });
          remMw -= spec.it_mw;
          addedMwByHall[h.id] = (addedMwByHall[h.id] || 0) + spec.it_mw;
        }
      }
    }
  }
  return picked;
}

export function estimatePodUnitEcon(state, podSpec, contractId = 'spot', hallOverride = null, mwYrOverride = null) {
  const econ = state.econ;
  const facCosts = econ.facility_costs;
  const cost = getPodPrice(state, podSpec);

  let spares = podSpec.rec_spares;
  if (podSpec.gpus_per_server === 72) spares = state.twitterMathActive ? 0 : state.nvlSpareReserve;
  else if (state.twitterMathActive) spares = 0;

  const activeGpus = podSpec.gpus * (1 - spares);
  let util = podSpec.base_util;
  if (podSpec.vendor === 'AMD') util = Math.min(0.88, podSpec.base_util + state.rocmLevel * 0.075);
  if (contractId === 'take_or_pay' || contractId === 'bank_cage' || contractId === 'bridge') {
    util = Math.min(0.95, 0.90 + state.salesLevel * 0.015);
  } else {
    util = Math.min(0.93, util + state.salesLevel * 0.03);
  }

  const curtail = hallOverride && !state.twitterMathActive ? hallRates(state, hallOverride).curtail : 0;
  let revHr = state.spotPrices[podSpec.id] || podSpec.dec26_spot_hr;
  let grossRevMo = activeGpus * HOURS_PER_MONTH * util * (1 - curtail) * revHr;
  if (contractId !== 'spot') {
    const rateMw = mwYrOverride || getContractRate(state, contractId);
    if (rateMw) {
      grossRevMo = ((podSpec.it_mw * rateMw * 1e6) / 12) * (1 - curtail);
      revHr = grossRevMo / Math.max(1, activeGpus * HOURS_PER_MONTH * util);
    }
  }

  let powerMo = 0;
  let coloMo = 0;
  let maintMo = 0;
  if (state.twitterMathActive) {
    powerMo = podSpec.it_mw * 1000 * HOURS_PER_MONTH * 0.15 * 0.65;
  } else {
    const r = hallRates(state, hallOverride || { cooling: podSpec.cooling === 'liquid' ? 'liquid' : 'air' });
    powerMo = podSpec.it_mw * 1000 * r.pue * HOURS_PER_MONTH * r.power;
    coloMo = podSpec.it_mw * 1000 * r.colo;
    maintMo = (cost * facCosts.maint_annual_capex_pct) / 12;
  }

  const sgaMo = state.twitterMathActive ? 0 : grossRevMo * facCosts.sga_rev_pct;
  const opexMo = powerMo + coloMo + maintMo + sgaMo;
  const netMo = grossRevMo - opexMo;
  const marginPct = grossRevMo > 0 ? (netMo / grossRevMo) * 100 : 0;
  const paybackYrs = netMo > 0 ? cost / (netMo * 12) : Infinity;
  const cashOpexHr = (powerMo + coloMo + maintMo) / Math.max(1, activeGpus * HOURS_PER_MONTH);
  const revMwYrM = podSpec.it_mw > 0 ? ((grossRevMo * 12) / podSpec.it_mw) / 1e6 : 0;

  return {
    cost,
    revHr,
    cashOpexHr,
    util,
    grossRevMo,
    opexMo,
    netMo,
    marginPct,
    paybackYrs,
    revMwYrM
  };
}

// CoreWeave-inspired Turnkey Contract-Backed Financing Deals!
// Sign a multi-year customer contract -> borrow 80–85% LTV of hardware upfront ->
// amortize debt from contract cash flows -> keep the GPUs in "Second Life" to sell at depreciated spot!
export function getAvailableContractDeals(state) {
  const m = state.month;
  const rubinReady = m >= state.scenario.rubinMonth;
  const baseDeals = [
    {
      id: 'meta_b200_3yr',
      customer: 'Meta / Hyperscaler SPV',
      badge: 'MATCHED SPV · 7.0%',
      badgeColor: '#10b981',
      podTypeId: 'b200',
      podCount: 3,
      contractId: 'take_or_pay',
      contractMonths: 36,
      mwYrM: 25.5,
      ltv: 0.85,
      debtKind: 'spv',
      debtRate: 0.070,
      debtMonths: 36,
      amortizing: true,
      lesson: 'CoreWeave DDTL 4.0 style: 85% non-recourse SPV paid off completely by Month 36 — then you own 3 debt-free B200 pods for Second Life!'
    },
    {
      id: 'bank_b300_3yr',
      customer: 'Wall St. Bank — Kimi K3 Cage',
      badge: 'ENTERPRISE · 7.5%',
      badgeColor: '#38bdf8',
      podTypeId: 'b300',
      podCount: 2,
      contractId: 'bank_cage',
      contractMonths: 36,
      mwYrM: 31.0,
      ltv: 0.85,
      debtKind: 'spv',
      debtRate: 0.075,
      debtMonths: 36,
      amortizing: true,
      lesson: '2.3 TB HBM fits Kimi K3 (2.8T) in one air box! Only 15% down; high $31M/MW-yr cash flows pay off the loan cleanly.'
    },
    {
      id: 'ddtl55_gb200_tail',
      customer: 'AI Lab 3-Yr Deal (DDTL 5.5 Mismatch)',
      badge: 'RE-LEASE TAIL · 11.0%',
      badgeColor: '#f59e0b',
      podTypeId: 'gb200',
      podCount: 3,
      contractId: 'take_or_pay',
      contractMonths: 24,
      mwYrM: 29.0,
      ltv: 0.85,
      debtKind: 'ddtl',
      debtRate: 0.110,
      debtMonths: 48,
      amortizing: true,
      lesson: 'Real CoreWeave DDTL 5.5 structure! Contract ends at Month 24, but debt runs 48 months — forcing you to repay the last 2 years from depreciated Second-Life spot!'
    },
    {
      id: 'hyperscaler_gb300_5yr',
      customer: 'Big Tech 5-Yr Take-or-Pay',
      badge: '5-YR LOCK · 7.2%',
      badgeColor: '#a855f7',
      podTypeId: 'gb300',
      podCount: 3,
      contractId: 'take_or_pay',
      contractMonths: 60,
      mwYrM: 22.5,
      ltv: 0.85,
      debtKind: 'spv',
      debtRate: 0.072,
      debtMonths: 60,
      amortizing: true,
      lesson: 'The classic 5-yr $22.5M/MW-yr neocloud deal (3.6-yr financed payback). Boring during a shortage — bulletproof in 2029–2031.'
    },
    {
      id: 'openai_bridge_2yr',
      customer: 'Frontier Lab 2-Yr Sprint (H200)',
      badge: 'HIGH CASH · 10.5%',
      badgeColor: '#ec4899',
      podTypeId: 'h200',
      podCount: 4,
      contractId: 'take_or_pay',
      contractMonths: 24,
      mwYrM: 34.0,
      ltv: 0.80,
      debtKind: 'ddtl',
      debtRate: 0.105,
      debtMonths: 36,
      amortizing: true,
      lesson: 'Captures H200’s 2.0× HBM scarcity premium for 24 months, leaving a 12-month Second-Life tail as Hopper ages past 2028.'
    }
  ];

  if (rubinReady) {
    baseDeals.unshift({
      id: 'rubin_flagship_3yr',
      customer: 'Frontier Lab — Vera Rubin Cluster',
      badge: 'HBM4 NEXT-GEN · 7.5%',
      badgeColor: '#a855f7',
      podTypeId: 'rubin',
      podCount: 3,
      contractId: 'take_or_pay',
      contractMonths: 36,
      mwYrM: 36.0,
      ltv: 0.85,
      debtKind: 'spv',
      debtRate: 0.075,
      debtMonths: 36,
      amortizing: true,
      lesson: '1.58× FP4/MW & 1.64× HBM4 bandwidth vs GB300 — 85% SPV financed with strong Second-Life staying power.'
    });
  }

  return baseDeals.map((d0) => {
    const spec = getPodSpec(state.econ, d0.podTypeId);
    const launchMwYrM = d0.mwYrM;
    const baseMonth = d0.podTypeId === 'rubin' ? state.scenario.rubinMonth : 0;
    const d = { ...d0, launchMwYrM, mwYrM: getContractRate(state, d0.contractId, d0.mwYrM, d0.contractMonths, baseMonth) };
    const podPrice = getPodPrice(state, spec);
    const totalCapex = podPrice * d.podCount;
    const loanAmount = Math.round(totalCapex * d.ltv);
    const equityDown = totalCapex - loanAmount;
    const r = d.debtRate / 12;
    const monthlyDebtPmt = (loanAmount * r * Math.pow(1 + r, d.debtMonths)) / (Math.pow(1 + r, d.debtMonths) - 1);
    const perPod = estimatePodUnitEcon(state, spec, d.contractId, null, d.mwYrM);
    const totalContractNetBeforeDebt = perPod.netMo * d.podCount;
    const netDuringContractMo = totalContractNetBeforeDebt - monthlyDebtPmt;
    // Estimate Second-Life monthly cash at month + contractMonths on the market forecast
    const futureMonth = Math.min(CAMPAIGN_MONTHS, state.month + d.contractMonths);
    const futureSpotMap = computeSpotPrices(state, futureMonth, { forward: true });
    const futureSpotHr = futureSpotMap[d.podTypeId] || spec.dec26_spot_hr * 0.35;
    const activeGpus = spec.gpus * (1 - spec.rec_spares);
    const futureRevMo = activeGpus * HOURS_PER_MONTH * spec.base_util * futureSpotHr;
    const futureNetPerPod = futureRevMo - perPod.opexMo;
    const tailMonths = Math.max(0, d.debtMonths - d.contractMonths);
    const freeBays = findFreeBaysForPod(state, d.podTypeId, d.podCount, null, d.mwYrM);

    return {
      ...d,
      spec,
      podPrice,
      totalCapex,
      loanAmount,
      equityDown,
      monthlyDebtPmt,
      netDuringContractMo,
      futureMonth,
      futureSpotHr,
      estSecondLifeNetMo: futureNetPerPod * d.podCount,
      tailMonths,
      hasSpace: freeBays.length >= d.podCount,
      availableMonth: (state.dealCooldowns || {})[d.id] || 0,
      freeBaysCount: freeBays.length,
      canAfford: state.cash >= equityDown
    };
  });
}

export function signContractDeal(state, dealId) {
  const deal = getAvailableContractDeals(state).find((d) => d.id === dealId);
  if (!deal) return { ok: false, reason: 'Deal offer not found.' };
  if (state.month < deal.availableMonth) {
    return { ok: false, reason: `${deal.customer} just signed with you. Next offer ${formatMonthDate(deal.availableMonth)}.` };
  }
  if (!deal.hasSpace) {
    const need = deal.spec.cooling === 'liquid' ? 'a Liquid DLC Hall' : 'an Air or Miner Hall';
    return {
      ok: false,
      reason: `Need ${deal.podCount} open ${deal.spec.cooling.toUpperCase()} bays with enough MW (found ${deal.freeBaysCount}). Lease ${need} first!`
    };
  }
  if (state.cash < deal.equityDown) {
    return { ok: false, reason: `Need $${(deal.equityDown / 1e6).toFixed(1)}M equity down (you have $${(state.cash / 1e6).toFixed(1)}M).` };
  }

  const bays = findFreeBaysForPod(state, deal.podTypeId, deal.podCount, null, deal.mwYrM);
  state.cash -= deal.equityDown;
  state.cumulativeCapex += deal.totalCapex;
  state.signedDealsCount += 1;
  state.dealCooldowns = { ...(state.dealCooldowns || {}), [deal.id]: state.month + DEAL_COOLDOWN_MONTHS };

  const deployedPods = [];
  for (const bay of bays) {
    const res = buyPod(state, bay.hallId, bay.col, bay.row, deal.podTypeId, true);
    if (res.ok) {
      res.pod.capex = deal.podPrice;
      res.pod.contractId = deal.contractId;
      res.pod.contractMonthsLeft = deal.contractMonths;
      res.pod.contractTotalMonths = deal.contractMonths;
      res.pod.contractMwYrM = deal.mwYrM;
      res.pod.contractCustomer = deal.customer;
      res.pod.financedByDeal = deal.id;
      deployedPods.push(res.pod);
    }
  }

  // Originate the contract-backed loan!
  const spreadAdj = state.creditSpreadShockBps / 10000;
  const effRate = Math.max(0.055, deal.debtRate + (deal.debtKind === 'spv' ? spreadAdj * 0.4 : spreadAdj));
  const r = effRate / 12;
  const n = deal.debtMonths;
  const monthlyPayment = (deal.loanAmount * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);

  const tranche = {
    id: state.nextDebtId++,
    kind: deal.debtKind,
    label: `${deal.customer.split('—')[0].trim()} ${deal.debtKind.toUpperCase()} #${state.nextDebtId - 1}`,
    principal: deal.loanAmount,
    originalPrincipal: deal.loanAmount,
    rate: effRate,
    monthsLeft: deal.debtMonths,
    contractMonthsAtStart: deal.contractMonths,
    tailMonths: deal.tailMonths,
    amortizing: true,
    spv: deal.debtKind === 'spv',
    monthlyPayment,
    backedPodIds: deployedPods.map((p) => p.id)
  };
  state.debts.push(tranche);

  state.tickerItems.unshift(
    `DEAL CLOSED: Signed ${deal.podCount}× ${deal.spec.short} with ${deal.customer} ($${(deal.totalCapex / 1e6).toFixed(1)}M CapEx, ${Math.round(deal.ltv * 100)}% debt financed @ ${(effRate * 100).toFixed(1)}%)`
  );

  return { ok: true, deal, pods: deployedPods, tranche };
}

export function getTotalDebt(state) {
  return state.debts.reduce((acc, d) => acc + d.principal, 0);
}

export function getBorrowingHeadroom(state) {
  // Lenders advance against what the GPUs would fetch today, not against book value.
  const totalHardwareBook = state.pods.reduce((acc, p) => acc + getPodPrice(state, getPodSpec(state.econ, p.typeId)), 0);
  const existingDdtl = state.debts
    .filter((d) => d.kind === 'ddtl')
    .reduce((acc, d) => acc + d.principal, 0);
  const ddtlAvail = Math.max(0, totalHardwareBook * 0.70 - existingDdtl);

  const igHardware = state.pods
    .filter((p) => p.contractId === 'take_or_pay' || p.contractId === 'bank_cage')
    .reduce((acc, p) => {
      const ageFrac = Math.max(0.25, 1 - p.ageMonths / 72);
      return acc + p.capex * ageFrac;
    }, 0);
  const existingSpv = state.debts
    .filter((d) => d.kind === 'spv')
    .reduce((acc, d) => acc + d.principal, 0);
  const spvAvail = Math.max(0, igHardware * 0.80 - existingSpv);

  const annEbitda = Math.max(0, state.lastPnL.ebitda * 12);
  const existingBullet = state.debts
    .filter((d) => d.kind === 'senior_notes')
    .reduce((acc, d) => acc + d.principal, 0);
  const seniorAvail = state.pods.length > 0
    ? Math.max(0, Math.max(18_000_000, annEbitda * 3.0) - existingBullet)
    : 0;

  const existingConv = state.debts
    .filter((d) => d.kind === 'convertible')
    .reduce((acc, d) => acc + d.principal, 0);
  const convEligible = state.lastPnL.gaapNetIncome > 0 || state.lastPnL.stockPrice >= 28;
  const convAvail = convEligible
    ? Math.max(0, state.lastPnL.equityValue * 0.45 - existingConv)
    : 0;

  return { ddtlAvail, spvAvail, seniorAvail, convAvail, convEligible };
}

// opts.expected: Polymarket Nov-29 median path (no regime noise, no shocks) — the fixed baseline.
// opts.forward: the scenario's own curve without noise or shocks — what the market forecasts from here.
export function computeSpotPrices(state, month, opts = {}) {
  const { econ, twitterMathActive } = state;
  const expected = !!(opts.expected || opts.forward);
  const scenario = opts.expected
    ? { ...state.scenario, curveMode: 'median', asicFloorStrength: 1.0 }
    : state.scenario;
  if (twitterMathActive) {
    return {
      a100: 2.50,
      h100: 4.50,
      h200: 7.50,
      b200: 10.00,
      b300: 12.00,
      gb200: 11.50,
      gb300: 14.00,
      mi300x: 3.50,
      mi355x: 8.50,
      rubin: 17.00
    };
  }

  const curves = econ.polymarket_curves;
  const z = expected ? 0 : state.marketRegime[Math.min(month, state.marketRegime.length - 1)] || 0;

  function sampleKey(key) {
    const pts = curves[key];
    const p25 = interpolateCurve(pts, month, 'p25');
    const med = interpolateCurve(pts, month, 'med');
    const p75 = interpolateCurve(pts, month, 'p75');
    if (scenario.curveMode === 'p25') return p25 * (1 + z * 0.08);
    if (scenario.curveMode === 'p75') return p75 * (1 + z * 0.08);
    if (z >= 0) return med + (p75 - med) * z * 0.65;
    return med + (med - p25) * z * 0.65;
  }

  const shock = !expected && state.spotShockMonths > 0 ? state.spotShockMult : 1.0;

  // Creeping 2030 ASIC token ceiling ($0.031–$0.036/M tokens -> $1.05–$1.45/hr B200 gross cap)
  const asicProgress = Math.max(0, Math.min(1, (month - 20) / 36)) * scenario.asicFloorStrength;

  const h100 = Math.max(0.28, sampleKey('H100') * shock);
  const h200 = Math.max(0.45, sampleKey('H200') * shock);
  const b200Raw = Math.max(0.75, sampleKey('B200') * shock);
  const b300Raw = Math.max(1.05, sampleKey('B300') * shock);

  const b200 = Math.max(1.05, b200Raw * (1 - asicProgress * 0.35));
  const b300 = b300Raw * (1 - asicProgress * 0.22);

  const a100 = Math.max(0.22, Math.min(1.15, b200 * (1200 / 12954) * 1.12));
  const gb200 = Math.max(1.25, b200 * 1.12);
  const gb300 = Math.max(1.65, b300 * 1.20);

  const rocmRelief = state.rocmLevel * 0.065;
  const mi300x = Math.max(0.32, h100 * (3500 / 3821) * (1 - Math.max(0.03, 0.25 - rocmRelief)));
  const mi355x = Math.max(0.85, b200 * (12535 / 12954) * (1 - Math.max(0.02, 0.22 - rocmRelief)));

  // Vera Rubin rents at GB300 throughput parity (25.8k vs 16.8k tok/s) plus a launch-scarcity premium that
  // fades over 24 months — so it rides the same forward curve & ASIC ceiling as everything else.
  const rubinAge = Math.max(0, month - scenario.rubinMonth);
  const rubinPremium = 1 + 0.2 * Math.max(0, 1 - rubinAge / 24);
  const rubin = Math.max(2.4, gb300 * (25800 / 16800) * rubinPremium);

  return {
    a100: +a100.toFixed(2),
    h100: +h100.toFixed(2),
    h200: +h200.toFixed(2),
    b200: +b200.toFixed(2),
    b300: +b300.toFixed(2),
    gb200: +gb200.toFixed(2),
    gb300: +gb300.toFixed(2),
    mi300x: +mi300x.toFixed(2),
    mi355x: +mi355x.toFixed(2),
    rubin: +rubin.toFixed(2)
  };
}

export function canPlacePod(state, hallId, col, row, podTypeId) {
  const hall = getHall(state, hallId);
  if (!hall) return { ok: false, reason: 'Lease a facility hall first.' };
  const spec = getPodSpec(state.econ, podTypeId);
  if (!spec) return { ok: false, reason: 'Unknown hardware.' };
  if (podTypeId === 'rubin' && state.month < state.scenario.rubinMonth) {
    return { ok: false, reason: `Vera Rubin launches in ${formatMonthDate(state.scenario.rubinMonth)}.` };
  }
  if (spec.cooling === 'liquid' && hall.cooling !== 'liquid') {
    return { ok: false, reason: 'Requires Liquid DLC Cooling — lease a Liquid DLC Hall!' };
  }
  const occupied = state.pods.some((p) => p.col === col && p.row === row);
  if (occupied) return { ok: false, reason: 'Bay already occupied.' };

  const usedMw = getHallUsedMw(state, hallId);
  if (usedMw + spec.it_mw > hall.mw_cap + 0.001) {
    return { ok: false, reason: `Exceeds ${hall.name} power cap (${hall.mw_cap.toFixed(1)} MW).` };
  }
  const cost = getPodPrice(state, spec);
  if (state.cash < cost) {
    return { ok: false, reason: `Need $${(cost / 1e6).toFixed(2)}M cash (or use Deals tab for 85% LTV debt!).` };
  }
  return { ok: true, cost };
}

export function buyPod(state, hallId, col, row, podTypeId, freeOverride = false) {
  const spec = getPodSpec(state.econ, podTypeId);
  const check = freeOverride ? { ok: true, cost: 0 } : canPlacePod(state, hallId, col, row, podTypeId);
  if (!check.ok) return check;

  if (!freeOverride) {
    state.cash -= check.cost;
    state.cumulativeCapex += check.cost;
  }

  const pod = {
    id: state.nextPodId++,
    typeId: spec.id,
    name: spec.name,
    short: spec.short,
    vendor: spec.vendor,
    cooling: spec.cooling,
    hallId,
    wingId: hallId, // compatibility alias
    col,
    row,
    gpus: spec.gpus,
    itMw: spec.it_mw,
    capex: check.cost,
    bookCapex: getPodPrice(state, spec),
    ageMonths: 0,
    contractId: 'spot',
    contractMonthsLeft: 0,
    contractTotalMonths: 0,
    contractMwYrM: null,
    contractCustomer: null,
    isSecondLife: false,
    secondLifeStartMonth: null,
    prepaidMonths: 0,
    faultMonths: 0,
    paradox: false,
    lastRevHr: state.spotPrices[spec.id] || spec.dec26_spot_hr,
    lastCashOpexHr: spec.base_run_opex_hr,
    lastNetCashMo: 0,
    lastUtil: spec.base_util,
    installedMonth: state.month
  };

  state.pods.push(pod);
  return { ok: true, pod };
}

export function quickDeployPod(state, podTypeId, preferredHallId = null) {
  const bays = findFreeBaysForPod(state, podTypeId, 1, preferredHallId);
  if (bays.length === 0) {
    const spec = getPodSpec(state.econ, podTypeId);
    const need = spec?.cooling === 'liquid' ? 'Liquid DLC Hall' : 'Air Colo or Miner Hall';
    return { ok: false, reason: `No open ${spec?.cooling?.toUpperCase() || ''} bays available — lease a new ${need}!` };
  }
  return buyPod(state, bays[0].hallId, bays[0].col, bays[0].row, podTypeId);
}

function salvageValue(pod) {
  let salvagePct = pod.cooling === 'liquid' ? 0.18 : 0.42;
  if (pod.typeId === 'h200') salvagePct = 0.58;
  if (pod.typeId === 'a100') salvagePct = 0.12;
  const ageDecay = Math.max(0.15, 1 - pod.ageMonths / 66);
  return Math.round(pod.bookCapex * salvagePct * ageDecay);
}

export function scrapPod(state, podId) {
  const idx = state.pods.findIndex((p) => p.id === podId);
  if (idx === -1) return { ok: false, reason: 'Pod not found.' };
  const pod = state.pods[idx];
  const spec = getPodSpec(state.econ, pod.typeId);

  const salvage = salvageValue(pod);

  let breakFee = 0;
  if ((pod.contractId === 'take_or_pay' || pod.contractId === 'bank_cage') && pod.contractMonthsLeft > 0) {
    breakFee = Math.round(pod.itMw * 2_000_000);
  }

  state.pods.splice(idx, 1);
  state.cash += salvage - breakFee;
  return { ok: true, salvage, breakFee, name: spec.short };
}

// Uncontracted pods whose rent no longer covers their own power, colo & warranty (ignoring one-off fault months).
// Pledged pods are left out: selling collateral makes the whole loan due.
export function getLosingPods(state) {
  const pledged = new Set(state.debts.flatMap((d) => d.backedPodIds || []));
  return state.pods.filter(
    (p) => p.contractId === 'spot' && p.faultMonths === 0 && p.ageMonths > 0 && p.lastNetCashMo < 0 && !pledged.has(p.id)
  );
}

function annuityPayment(principal, rate, months) {
  const r = rate / 12;
  const n = Math.max(1, months);
  return r > 0 ? (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : principal / n;
}

export function repriceTranche(d, newRate) {
  d.rate = newRate;
  if (d.amortizing) d.monthlyPayment = annuityPayment(d.principal, d.rate, d.monthsLeft);
}

// Lender LTV tests on GPU collateral at today's market price. Contract-backed loans are only
// tested once their pods are back on spot (contract ended / tenant defaulted) — the DDTL 5.5 tail.
export function getCollateralTests(state) {
  if (state.twitterMathActive) return [];
  const value = (p) => getPodPrice(state, getPodSpec(state.econ, p.typeId));
  const tests = [];
  const corp = state.debts.filter((d) => d.kind === 'ddtl' && !d.backedPodIds);
  const corpPrin = corp.reduce((a, d) => a + d.principal, 0);
  if (corpPrin > 0) {
    const coll = state.pods.reduce((a, p) => a + value(p), 0);
    tests.push({ tranches: corp, principal: corpPrin, collateral: coll, ltv: corpPrin / Math.max(1, coll), label: 'Corporate DDTL' });
  }
  for (const d of state.debts) {
    if (!d.backedPodIds) continue;
    const pods = state.pods.filter((p) => d.backedPodIds.includes(p.id));
    if (pods.length && pods.every((p) => p.contractId !== 'spot')) continue;
    const coll = pods.reduce((a, p) => a + value(p), 0);
    tests.push({ tranches: [d], principal: d.principal, collateral: coll, ltv: d.principal / Math.max(1, coll), label: d.label });
  }
  return tests;
}

export function evictLosingPods(state) {
  const losers = getLosingPods(state);
  let salvage = 0;
  let savedMo = 0;
  for (const p of losers) {
    savedMo -= p.lastNetCashMo;
    salvage += scrapPod(state, p.id).salvage;
  }
  return { count: losers.length, salvage, savedMo };
}

export function assignContract(state, podId, contractId) {
  const pod = state.pods.find((p) => p.id === podId);
  if (!pod) return { ok: false, reason: 'Pod not found.' };
  const spec = getPodSpec(state.econ, pod.typeId);
  const contract = state.econ.contracts.find((c) => c.id === contractId);
  if (!contract) return { ok: false, reason: 'Unknown contract.' };

  if (pod.contractId !== 'spot' && pod.contractId !== 'bridge' && pod.contractMonthsLeft > 0 && contractId !== pod.contractId) {
    return { ok: false, reason: `Locked in ${pod.contractId} for ${pod.contractMonthsLeft} more months.` };
  }
  if (contractId !== 'spot' && contract.requires_hbm_gb && spec.node_hbm_gb < contract.requires_hbm_gb) {
    return { ok: false, reason: `Needs ≥${(contract.requires_hbm_gb / 1000).toFixed(1)} TB single-node HBM.` };
  }
  if (contract.requires_cuda && spec.vendor !== 'NVIDIA') {
    return { ok: false, reason: 'Tenant requires Day-0 CUDA stack (Nvidia only).' };
  }
  if (contractId === 'bridge' && state.month > 22) {
    return { ok: false, reason: 'Frontier lab bridge rentals dried up once Broadcom TPU v7 came online!' };
  }

  pod.contractId = contractId;
  pod.contractMonthsLeft = contract.duration_months;
  pod.contractTotalMonths = contract.duration_months;
  pod.contractMwYrM = getContractRate(state, contractId);
  if (contractId !== 'spot') pod.isSecondLife = false;
  return { ok: true, pod, contract };
}

export function takePrepayment(state, podId) {
  const pod = state.pods.find((p) => p.id === podId);
  if (!pod) return { ok: false, reason: 'Pod not found.' };
  if (pod.contractId !== 'take_or_pay' && pod.contractId !== 'bank_cage') {
    return { ok: false, reason: 'Only IG Take-or-Pay or Bank Cage tenants prepay.' };
  }
  if (pod.prepaidMonths > 0) {
    return { ok: false, reason: 'Already took prepayment on this pod.' };
  }
  const monthsToPrepay = Math.min(12, pod.contractMonthsLeft);
  if (monthsToPrepay < 6) {
    return { ok: false, reason: 'Not enough contract term remaining.' };
  }
  const grossUpfront = pod.itMw * (pod.contractMwYrM * 1e6) * (monthsToPrepay / 12);
  const netCash = Math.round(grossUpfront * 0.92);
  pod.prepaidMonths = monthsToPrepay;
  state.cash += netCash;
  return { ok: true, netCash, monthsToPrepay };
}

export function borrowDebt(state, productId, amountUsd) {
  const prod = state.econ.debt_products.find((d) => d.id === productId);
  if (!prod) return { ok: false, reason: 'Unknown debt product.' };
  const amt = Math.round(amountUsd);
  if (amt < 1_000_000) return { ok: false, reason: 'Minimum tranche is $1M.' };

  const head = getBorrowingHeadroom(state);
  const capMap = {
    ddtl: head.ddtlAvail,
    spv: head.spvAvail,
    senior_notes: head.seniorAvail,
    convertible: head.convAvail
  };
  if (amt > capMap[productId] + 1000) {
    return { ok: false, reason: `Exceeds lender limit ($${(capMap[productId] / 1e6).toFixed(1)}M available).` };
  }

  const ratingSpread = { AAA: -0.005, AA: -0.0025, A: 0, BBB: 0, BB: 0.01, B: 0.025, CCC: 0.055 }[state.lastPnL.creditRating] || 0;
  const effRate = Math.max(0.0175, prod.rate + (productId === 'convertible' ? 0 : ratingSpread + state.creditSpreadShockBps / 10000));

  let monthlyPayment = 0;
  if (prod.amortizing) {
    const r = effRate / 12;
    const n = prod.term_months;
    monthlyPayment = (amt * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  }

  const tranche = {
    id: state.nextDebtId++,
    kind: prod.id,
    label: `${prod.name} #${state.nextDebtId - 1}`,
    principal: amt,
    originalPrincipal: amt,
    rate: effRate,
    monthsLeft: prod.term_months,
    amortizing: prod.amortizing,
    spv: prod.spv,
    monthlyPayment,
    tailMonths: 0
  };

  state.debts.push(tranche);
  state.cash += amt;
  return { ok: true, tranche };
}

export function repayDebt(state, debtId, amountUsd = null) {
  const idx = state.debts.findIndex((d) => d.id === debtId);
  if (idx === -1) return { ok: false, reason: 'Debt tranche not found.' };
  const d = state.debts[idx];
  const pay = Math.min(d.principal, amountUsd ? amountUsd : d.principal);
  if (state.cash < pay) return { ok: false, reason: 'Insufficient cash.' };
  state.cash -= pay;
  d.principal -= pay;
  state.cumulativePrincipalPaid += pay;
  if (d.principal < 1000) {
    state.debts.splice(idx, 1);
  }
  return { ok: true, paid: pay };
}

export function turnOnReality(state) {
  if (!state.twitterMathActive) return;
  state.twitterMathActive = false;
  state.realityTriggeredMonth = state.month;
  state.spotPrices = computeSpotPrices(state, state.month);
  state.tickerItems.unshift('REALITY CHECK ACTIVATED: Liquid colo $220/kW-mo, 13% NVL72 spares, and Polymarket curves are now LIVE!');
}

// One pod's gross revenue for one month. Shared by the live simulation and the forecast.
function podGross(state, pod, spec, hall, spotHr, month) {
  const spares = state.twitterMathActive ? 0 : spec.gpus_per_server === 72 ? state.nvlSpareReserve : spec.rec_spares;
  const activeGpus = pod.gpus * (1 - spares);
  const curtail = state.twitterMathActive ? 0 : hall.curtail || 0;
  const contracted = pod.contractId !== 'spot';
  let util = spec.vendor === 'AMD' ? Math.min(0.88, spec.base_util + state.rocmLevel * 0.075) : spec.base_util;
  if (contracted) {
    util = Math.min(0.95, 0.90 + state.salesLevel * 0.015);
  } else {
    util = Math.min(0.93, util + state.salesLevel * 0.03);
    if (pod.typeId === 'a100' && month > 12) util *= 0.72;
    if (pod.typeId === 'h100' && month > 30) util *= 0.85;
    if (pod.isSecondLife) util *= 0.90; // aged pods face slightly thinner merchant utilization
  }
  if (pod.faultMonths > 0) util *= spec.gpus_per_server === 72 ? 0.55 : 0.78;
  util *= 1 - curtail;
  const gross = contracted
    ? ((pod.itMw * pod.contractMwYrM * 1e6) / 12) * (pod.faultMonths > 0 ? 0.85 : 1) * (1 - curtail) // curtailed hours = SLA credits
    : activeGpus * HOURS_PER_MONTH * util * spotHr;
  return { util, activeGpus, gross };
}

function podCosts(state, pod, hall, powerMult = 1) {
  if (state.twitterMathActive) return { power: pod.itMw * 1000 * HOURS_PER_MONTH * 0.15 * 0.65, colo: 0, maint: 0 };
  const r = hallRates(state, hall);
  return {
    power: pod.itMw * 1000 * r.pue * HOURS_PER_MONTH * r.power * powerMult,
    colo: pod.itMw * 1000 * r.colo,
    maint: (pod.bookCapex * state.econ.facility_costs.maint_annual_capex_pct) / 12
  };
}

// Never below scrap value, so there's nothing to gain by scrapping the whole fleet in the final month.
function resaleValue(pods) {
  return pods.reduce((acc, p) => acc + Math.max(salvageValue(p), p.bookCapex * Math.max(0, 1 - p.ageMonths / 72) * (p.paradox ? 0.1 : 0.48)), 0);
}

// Net worth = the score: cash + hardware at resale value - debt.
export function getNav(state) {
  return state.cash + resaleValue(state.pods) - getTotalDebt(state);
}

// Month-by-month forecast to Dec 2032 if you change nothing: contracts run off to spot, debt amortizes, unpledged
// pods are sold once they earn less than the resale value they lose by waiting. Excludes surprises (faults, crises, margin calls).
export function projectCash(state, { spotMult = 1, podIds = [] } = {}) {
  const group = new Set(podIds);
  const pledged = new Set(state.debts.flatMap((d) => d.backedPodIds || []));
  const sga = state.twitterMathActive ? 0 : state.econ.facility_costs.sga_rev_pct;
  const team = state.salesLevel * 180_000 + state.rocmLevel * 320_000;
  let pods = state.pods.map((p) => ({ ...p }));
  let debts = state.debts.map((d) => ({ ...d }));
  let cash = state.cash;
  const rows = [];
  for (let month = state.month + 1; month <= CAMPAIGN_MONTHS; month++) {
    const spotHr = computeSpotPrices(state, month, { forward: true });
    const powerMult = month - state.month <= state.powerShockMonths ? state.powerShockMult : 1;
    const row = { month, locked: 0, spot: 0, costs: team, debt: 0, groupNet: 0, groupRev: 0, ending: 0 };
    pods = pods.filter((p) => {
      const spec = getPodSpec(state.econ, p.typeId);
      const hall = getHall(state, p.hallId) || state.halls[0];
      const contracted = p.contractId !== 'spot';
      p.ageMonths += 1;
      if (p.faultMonths > 0) p.faultMonths -= 1;
      let rev = podGross(state, p, spec, hall, spotHr[p.typeId] * spotMult, month).gross;
      const c = podCosts(state, p, hall, powerMult);
      if (p.prepaidMonths > 0 && contracted) {
        p.prepaidMonths -= 1;
        rev = 0;
      }
      const costs = c.power + c.colo + c.maint + rev * sga;
      const lastMonthSalvage = salvageValue({ ...p, ageMonths: p.ageMonths - 1 });
      if (!contracted && rev - costs < lastMonthSalvage - salvageValue(p) && !pledged.has(p.id)) {
        cash += lastMonthSalvage;
        return false;
      }
      if (contracted && p.contractMonthsLeft > 0 && --p.contractMonthsLeft === 0) {
        p.contractId = 'spot';
        p.isSecondLife = true;
        row.ending += 1;
      }
      row[contracted ? 'locked' : 'spot'] += rev;
      row.costs += costs;
      if (group.has(p.id)) {
        row.groupNet += rev - costs;
        row.groupRev += rev;
      }
      return true;
    });
    debts = debts.filter((d) => {
      const interest = d.principal * (d.rate / 12);
      d.monthsLeft -= 1;
      const principal = d.monthsLeft <= 0 ? d.principal : d.amortizing ? Math.min(d.principal, Math.max(0, d.monthlyPayment - interest)) : 0;
      d.principal -= principal;
      row.debt += interest + principal;
      return d.principal > 1000;
    });
    row.net = row.locked + row.spot - row.costs - row.debt;
    cash += row.net;
    row.cash = cash;
    row.nav = cash + resaleValue(pods) - debts.reduce((a, d) => a + d.principal, 0);
    rows.push(row);
  }
  return rows;
}

// Throwaway copy for "what if I did this?" previews: the real actions run on it, then projectCash.
export function forkState(state) {
  const { econ, pendingEvent, ...rest } = state;
  return { ...structuredClone({ ...rest, history: [], spotHistory: [], lastTickEvents: [] }), econ, pendingEvent: null };
}

// How many you can buy right now, and whether cash or open bays is the limit.
export function maxAffordablePods(state, podTypeId) {
  const spec = getPodSpec(state.econ, podTypeId);
  const byCash = Math.floor(state.cash / getPodPrice(state, spec));
  const bays = findFreeBaysForPod(state, podTypeId, byCash + 1).length;
  return { max: Math.min(byCash, bays), limit: bays <= byCash ? 'bays' : 'cash' };
}

// Buy `count` pods, the first into the player's chosen bay when it fits.
export function deployPods(state, podTypeId, count, bay = null) {
  const pods = [];
  let res = { ok: false, reason: 'Nothing to buy.' };
  while (pods.length < count) {
    res = bay && !pods.length ? buyPod(state, bay.hallId, bay.col, bay.row, podTypeId) : { ok: false };
    if (!res.ok) res = quickDeployPod(state, podTypeId);
    if (!res.ok) break;
    pods.push(res.pod);
  }
  return { ok: pods.length > 0, pods, reason: res.reason };
}

export const EXTENSION_MONTHS = 12;
const EXTENSION_DISCOUNT = 0.07; // what the tenant charges you for certainty vs forecast spot

// Put a group of pods on spot, a listed contract, the current tenant's 12-month extension, or sell them.
export function applyLease(state, podIds, option) {
  for (const id of podIds) {
    if (option.id === 'sell') {
      scrapPod(state, id);
      continue;
    }
    const pod = state.pods.find((p) => p.id === id);
    if (option.id === 'extend') {
      Object.assign(pod, {
        contractId: 'take_or_pay',
        contractMonthsLeft: EXTENSION_MONTHS,
        contractTotalMonths: EXTENSION_MONTHS,
        contractMwYrM: option.rate,
        isSecondLife: false
      });
    } else if (option.id !== pod.contractId) {
      const res = assignContract(state, id, option.id);
      if (!res.ok) return res;
    }
  }
  return { ok: true };
}

// Every choice for a group of pods (owned, or about to be bought), each run through the same forecast.
// req: { podTypeId, podIds, renewal } or { podTypeId, buy: count, bay }
export function getLeaseOptions(state, req) {
  const spec = getPodSpec(state.econ, req.podTypeId);
  const start = forkState(state);
  const ids = req.buy ? deployPods(start, req.podTypeId, req.buy, req.bay).pods.map((p) => p.id) : req.podIds;
  if (!ids.length) return [];
  const pods = start.pods.filter((p) => ids.includes(p.id));

  const choices = [{ id: 'spot', name: 'Ride spot', term: 0, rate: null }];
  if (req.renewal) {
    const year = projectCash(start, { podIds: ids }).slice(0, EXTENSION_MONTHS).filter((r) => r.groupRev > 0);
    const mw = pods.reduce((a, p) => a + p.itMw * (1 - (getHall(start, p.hallId).curtail || 0)), 0);
    const rate = year.length ? ((year.reduce((a, r) => a + r.groupRev, 0) * 12) / year.length / mw / 1e6) * (1 - EXTENSION_DISCOUNT) : 0;
    if (rate > 0) choices.push({ id: 'extend', name: 'Short extension', term: EXTENSION_MONTHS, rate });
  }
  for (const c of state.econ.contracts) {
    if (c.id === 'spot' || !isContractEligible(state, spec, c)) continue;
    choices.push({ id: c.id, name: c.name, term: c.duration_months, rate: getContractRate(state, c.id) });
  }
  if (!req.buy) choices.push({ id: 'sell', name: 'Sell them now', term: 0, rate: null });

  const options = choices.map((o) => {
    const s = forkState(start);
    applyLease(s, ids, o);
    const base = projectCash(s, { podIds: ids });
    const stress = projectCash(s, { podIds: ids, spotMult: 1 - STRESS_SPOT_CUT });
    const year = base.slice(0, 12);
    const end = (rows) => (rows.length ? rows[rows.length - 1].nav : getNav(s));
    return {
      ...o,
      proceeds: s.cash - start.cash,
      netMo: year.length ? year.reduce((a, r) => a + r.groupNet, 0) / year.length : 0,
      nav: end(base),
      navStress: end(stress),
      lowCashStress: Math.min(s.cash, ...stress.map((r) => r.cash)),
      path: [getNav(s), ...base.map((r) => r.nav)]
    };
  });
  // A tenant offer that can't cover power + colo isn't worth showing
  const ext = options.findIndex((o) => o.id === 'extend' && o.netMo <= 0);
  if (ext !== -1) options.splice(ext, 1);
  const best = Math.max(...options.map((o) => o.nav));
  const safest = Math.max(...options.map((o) => o.navStress));
  for (const o of options) {
    o.best = o.nav >= best - 1000;
    o.safest = o.navStress >= safest - 1000;
  }
  return options;
}

export function stepMonth(state) {
  if (state.gameOver) return state;

  state.month += 1;
  state.lastTickEvents = [];
  if (state.spotShockMonths > 0) state.spotShockMonths -= 1;
  if (state.stockSentimentMonths > 0) state.stockSentimentMonths -= 1;
  const powerShockActive = state.powerShockMonths > 0;

  const rng = mulberry32(state.seed + state.month * 7919);
  state.spotPrices = computeSpotPrices(state, state.month);
  state.spotHistory.push({ month: state.month, ...state.spotPrices });

  const facCosts = state.econ.facility_costs;
  let totalRev = 0;
  let totalPower = 0;
  let totalColo = 0;
  let totalMaint = 0;
  let totalSlaPenalties = 0;
  let totalActiveMw = 0;
  let totalBookCapex = 0;
  let weightedUtilNum = 0;
  let weightedUtilDen = 0;
  let secondLifeActiveCount = 0;
  let totalSpotRev = 0;

  for (const pod of state.pods) {
    const spec = getPodSpec(state.econ, pod.typeId);
    const hall = getHall(state, pod.hallId) || state.halls[0];
    pod.ageMonths += 1;
    totalActiveMw += pod.itMw;
    totalBookCapex += pod.bookCapex;

    let spares = spec.rec_spares;
    if (spec.gpus_per_server === 72) {
      spares = state.twitterMathActive ? 0.0 : state.nvlSpareReserve;
    } else if (state.twitterMathActive) {
      spares = 0.0;
    }

    if (pod.faultMonths > 0) {
      pod.faultMonths -= 1;
    } else if (!state.twitterMathActive) {
      let failProb = 0.022;
      if (spec.gpus_per_server === 72 && spares < 0.13) {
        failProb += (0.13 - spares) * 2.2;
      }
      if (hall.cooling === 'miner') failProb *= facCosts.miner.failure_mult;
      if (pod.ageMonths > 42) failProb *= 1.35;

      if (rng() < failProb) {
        pod.faultMonths = 1;
        const slaPenalty = pod.contractId === 'take_or_pay' || pod.contractId === 'bank_cage'
          ? Math.round(pod.itMw * 320_000)
          : 0;
        totalSlaPenalties += slaPenalty;
        state.lastTickEvents.push({
          type: 'fault',
          podId: pod.id,
          col: pod.col,
          row: pod.row,
          label: spec.gpus_per_server === 72 ? 'NVL72 TRAY FAULT!' : 'HBM3e FAULT!',
          slaPenalty
        });
      }
    }

    const { util, activeGpus, gross } = podGross(state, pod, spec, hall, state.spotPrices[pod.typeId] || spec.dec26_spot_hr, state.month);
    pod.lastUtil = util;
    weightedUtilNum += util * pod.itMw;
    weightedUtilDen += pod.itMw;

    let podGrossRev = gross;
    const revHr = gross / Math.max(1, activeGpus * HOURS_PER_MONTH * util);
    const wasContracted = pod.contractId !== 'spot';

    if (wasContracted) {
      if (pod.prepaidMonths > 0) {
        pod.prepaidMonths -= 1;
        podGrossRev = 0;
      }
      if (pod.contractMonthsLeft > 0) {
        pod.contractMonthsLeft -= 1;
        if (pod.contractMonthsLeft === 0) {
          pod.contractId = 'spot';
          pod.contractMwYrM = null;
          pod.isSecondLife = true;
          pod.secondLifeStartMonth = state.month;
          state.lastTickEvents.push({
            type: 'second_life',
            podId: pod.id,
            col: pod.col,
            row: pod.row,
            label: `${pod.short} → 2ND LIFE ($${(state.spotPrices[pod.typeId] || 0).toFixed(2)}/h)`
          });
        }
      }
    }

    const { power: podPower, colo: podColo, maint: podMaint } = podCosts(state, pod, hall, state.powerShockMonths > 0 ? state.powerShockMult : 1);
    const podCashOpex = podPower + podColo + podMaint;
    const cashOpexHr = podCashOpex / Math.max(1, activeGpus * HOURS_PER_MONTH);
    pod.lastRevHr = revHr;
    pod.lastCashOpexHr = cashOpexHr;
    if (pod.contractId === 'spot' && !wasContracted) totalSpotRev += podGrossRev;
    pod.lastNetCashMo = podGrossRev - podCashOpex;

    // Track Contract Cash vs. Actual Second-Life Cash vs. Naive Wall St. Second-Life Pitch!
    // Naive CoreWeave baseline from post: $11.3M/MW-yr rent minus $3.51M/MW-yr air opex = $7.79M/MW-yr!
    if (pod.isSecondLife) {
      secondLifeActiveCount += 1;
      state.cumulativeSecondLifeNetCash += pod.lastNetCashMo;
      state.cumulativeNaiveSecondLifeCash += (pod.itMw * (11.3 - 3.51) * 1e6) / 12;
    } else if (wasContracted) {
      state.cumulativeContractNetCash += pod.lastNetCashMo;
    }

    pod.paradox = !state.twitterMathActive && pod.contractId === 'spot' && (revHr * util < cashOpexHr);

    totalRev += podGrossRev;
    totalPower += podPower;
    totalColo += podColo;
    totalMaint += podMaint;
  }

  state.secondLifePodsCount = secondLifeActiveCount;
  if (powerShockActive) state.powerShockMonths -= 1;

  const sgaCost = state.twitterMathActive ? 0 : totalRev * facCosts.sga_rev_pct;
  const teamCost = state.salesLevel * 180_000 + state.rocmLevel * 320_000;
  const ebitda = totalRev - totalPower - totalColo - totalMaint - sgaCost - teamCost - totalSlaPenalties;

  let totalInterest = 0;
  let totalPrincipal = 0;
  const remainingDebts = [];
  for (const d of state.debts) {
    const interest = d.principal * (d.rate / 12);
    let principalPay = 0;
    d.monthsLeft -= 1;
    if (d.amortizing) {
      principalPay = Math.min(d.principal, Math.max(0, d.monthlyPayment - interest));
      if (d.monthsLeft <= 0) principalPay = d.principal;
    } else if (d.monthsLeft <= 0) {
      principalPay = d.principal;
      state.lastTickEvents.push({
        type: 'maturity',
        label: `MATURITY WALL: $${(d.principal / 1e6).toFixed(1)}M ${d.label}`
      });
    }
    totalInterest += interest;
    totalPrincipal += principalPay;
    d.principal -= principalPay;
    if (d.principal > 1000) remainingDebts.push(d);
  }
  state.debts = remainingDebts;

  let marginCalls = 0;
  for (const t of getCollateralTests(state)) {
    if (t.ltv <= LTV_CALL) continue;
    const call = Math.min(t.principal, t.principal - LTV_CURE * t.collateral);
    for (const d of t.tranches) {
      d.principal -= call * (d.principal / t.principal);
      if (d.amortizing) d.monthlyPayment = annuityPayment(d.principal, d.rate, d.monthsLeft);
    }
    marginCalls += call;
    state.lastTickEvents.push({
      type: 'margin_call',
      label: `MARGIN CALL: ${t.label} at ${Math.round(t.ltv * 100)}% LTV — paid down ${(call / 1e6).toFixed(1)}M`
    });
  }
  state.debts = state.debts.filter((d) => d.principal > 1000);
  totalPrincipal += marginCalls;
  state.cumulativeMarginCalls = (state.cumulativeMarginCalls || 0) + marginCalls;

  const freeCashFlow = ebitda - totalInterest - totalPrincipal;
  state.cash += freeCashFlow;
  state.cumulativeRevenue += totalRev;
  state.cumulativeInterestPaid += totalInterest;
  state.cumulativePrincipalPaid += totalPrincipal;
  state.cumulativeNetCashFlow += freeCashFlow;

  const gaapDep = totalBookCapex / (state.depreciationLifeYears * 12);
  const gaapNetIncome = ebitda - totalInterest - gaapDep;

  const totalDebt = getTotalDebt(state);
  const annEbitda = ebitda * 12;
  const annRev = totalRev * 12;
  const netDebt = Math.max(0, totalDebt - state.cash);
  const netDebtToEbitda = annEbitda > 1_000_000 ? netDebt / annEbitda : (netDebt > 0 ? 12 : 0);

  let creditRating = 'BBB';
  if (totalDebt === 0) creditRating = 'A';
  else if (netDebtToEbitda < 2.0 && ebitda > totalInterest * 3) creditRating = 'A';
  else if (netDebtToEbitda < 3.6 && ebitda > totalInterest * 1.9) creditRating = 'BBB';
  else if (netDebtToEbitda < 5.5 && ebitda > totalInterest * 1.2) creditRating = 'BB';
  else if (netDebtToEbitda < 8.0 && ebitda > 0) creditRating = 'B';
  else creditRating = 'CCC';

  const gaapBoost = gaapNetIncome > 0 ? gaapNetIncome * 12 * 3.5 : 0;
  const ev = Math.max(state.startEquity * 0.5, annRev * 2.2 + Math.max(0, annEbitda) * 5.5 + gaapBoost);
  const sentiment = state.stockSentimentMonths > 0 ? state.stockSentimentMult : 1.0;
  const equityValue = Math.max(0, (ev - netDebt) * sentiment);
  const stockPrice = Math.max(0.5, (equityValue / state.startEquity) * 25.0);

  const avgUtil = weightedUtilDen > 0 ? weightedUtilNum / weightedUtilDen : 0;
  if (totalActiveMw > state.peakActiveMw) state.peakActiveMw = totalActiveMw;
  if (weightedUtilDen > 0 && avgUtil < state.worstUtil) state.worstUtil = avgUtil;

  const caps = getCampusCapacity(state);
  const totalCashCosts = totalPower + totalColo + totalMaint + sgaCost + teamCost + totalSlaPenalties + totalInterest;
  const ebitdaMarginPct = totalRev > 1 ? (ebitda / totalRev) * 100 : 0;
  const netMarginPct = totalRev > 1 ? (freeCashFlow / totalRev) * 100 : 0;
  const pnl = {
    month: state.month,
    date: formatMonthDate(state.month),
    revenue: totalRev,
    powerCost: totalPower,
    coloCost: totalColo,
    maintCost: totalMaint,
    sgaCost,
    teamCost,
    slaPenalties: totalSlaPenalties,
    totalCashCosts,
    ebitda,
    ebitdaMarginPct,
    netMarginPct,
    interest: totalInterest,
    principal: totalPrincipal,
    gaapDep,
    gaapNetIncome,
    freeCashFlow,
    cash: state.cash,
    totalDebt,
    activeMw: totalActiveMw,
    mwCap: caps.totalCap,
    avgUtil,
    stockPrice,
    equityValue,
    creditRating,
    netDebtToEbitda,
    revPerMwYrM: totalActiveMw > 0.01 ? ((totalRev * 12) / totalActiveMw) / 1e6 : 0,
    spotRevenue: totalSpotRev,
    marginCalls,
    nav: getNav(state),
    b200Spot: state.spotPrices.b200,
    h100Spot: state.spotPrices.h100
  };
  state.lastPnL = pnl;
  state.history.push(pnl);

  if (state.cash < BANKRUPT_CASH) state.negativeCashMonths += 1;
  else state.negativeCashMonths = 0;

  if (state.negativeCashMonths >= 2 || state.cash < -22_000_000) {
    state.gameOver = true;
    state.bankrupt = true;
    state.endReason = 'bankruptcy';
  } else if (state.month >= CAMPAIGN_MONTHS) {
    state.gameOver = true;
    state.bankrupt = false;
    state.endReason = 'completed';
  }

  return state;
}

export function computeFinalScore(state) {
  const years = Math.max(0.5, state.month / 12);
  const nav = getNav(state);
  const finalVal = state.bankrupt ? 0 : Math.max(0, nav);
  const moic = finalVal / state.startEquity;
  const irr = state.bankrupt ? -1.0 : Math.pow(Math.max(0.01, moic), 1 / years) - 1;

  const amdCount = state.pods.filter((p) => p.vendor === 'AMD').length;
  const ppaCount = state.pods.filter((p) => getHall(state, p.hallId)?.templateId === 'miner_ppa').length;
  const igCount = state.pods.filter((p) => p.contractId === 'take_or_pay' || p.contractId === 'bank_cage').length;
  let rank = 'Merchant Survivor';
  let subtitle = 'You made it to 2032 without handing the keys to Blackstone.';

  if (state.bankrupt) {
    rank = 'Chapter 11: Re-Let in Place (60¢/$)';
    subtitle = 'Per the CCIR distress study, zero NVL72s went to auction — lenders just re-leased your racks at 60% of prior rent after 6 months vacancy.';
  } else if (state.depreciationLifeYears >= 8.0 && moic >= 1.5) {
    rank = 'GAAP Illusionist (8.3-Yr Wizard)';
    subtitle = 'You stretched depreciation to V100-era fantasy lives, juiced your stock, and somehow lived to tell the tale.';
  } else if (amdCount >= 3 && moic < 1.2) {
    rank = 'ROCm Bagholder';
    subtitle = 'The cheap MI300X/MI355X CapEx looked great in a spreadsheet until 65% merchant utilization snapped shut.';
  } else if (ppaCount >= 4 && moic >= 1.8) {
    rank = 'Stranded-Power Arbitrageur';
    subtitle = 'You parked cheap, aging silicon on free post-halving miner power and pushed the Free GPU Paradox years down the road.';
  } else if (moic >= 4.0 && state.peakActiveMw >= 5.0) {
    rank = 'CoreWeave Perfected';
    subtitle = 'You scaled multi-hall capacity with matched SPV debt, captured contract spreads, and didn’t bet the house on Year 6–8 salvage!';
  } else if ((igCount >= 3 || state.signedDealsCount >= 2) && moic >= 2.0) {
    rank = 'Disciplined Landlord';
    subtitle = 'You traded fleeting spot fantasies for contract-backed SPVs & paid off your silicon before the 2030 ASIC ceiling hit.';
  } else if (moic >= 2.2) {
    rank = 'Shortage Surfing Legend';
    subtitle = 'You timed the Polymarket forward curve like a savant and de-levered before the ASIC cliff.';
  } else if (moic < 1.0) {
    rank = 'Zombie Neocloud';
    subtitle = 'Still technically solvent, mostly kept alive by customer prepayments and prayer.';
  }

  return {
    rank,
    subtitle,
    finalVal,
    nav,
    moic,
    irr,
    peakMw: state.peakActiveMw,
    totalRev: state.cumulativeRevenue,
    totalInterest: state.cumulativeInterestPaid,
    secondLifeReal: state.cumulativeSecondLifeNetCash,
    secondLifeNaive: state.cumulativeNaiveSecondLifeCash,
    hallsCount: state.halls.length,
    avgRevPerMwYrM: state.history.length
      ? state.history.reduce((a, h) => a + h.revPerMwYrM, 0) / state.history.length
      : 0
  };
}
