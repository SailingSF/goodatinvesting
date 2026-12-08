// Real-world & dark-comedy dilemma event deck grounded in The Three Prices of a Megawatt.

import { HALL_TEMPLATES, HALVING_MONTH, buyPod, findFreeBaysForPod, formatMonthDate, getPodPrice, getPodSpec, leaseHall, mulberry32, repriceTranche } from './sim.js';

export const EVENTS = [
  {
    id: 'free_a100_pallet',
    minMonth: 4,
    maxMonth: 20,
    portrait: 'influencer',
    speaker: 'Busted Crypto-to-AI Founder',
    title: 'A Pallet of "Free" A100s!',
    body: 'A failed crypto-miner-turned-AI-wrapper just folded and left 256 paid-off A100s on your loading dock for $0. "Literally infinite ROI, bro!" Remember: an A100 burns $0.39/hr in cash power & colo.',
    condition: (s) => findFreeBaysForPod(s, 'a100', 1).length > 0,
    choices: [
      {
        label: 'Take the $0 A100 Pod! (Free silicon!)',
        tone: 'warn',
        apply: (s) => {
          const bays = findFreeBaysForPod(s, 'a100', 1);
          if (bays.length > 0) {
            buyPod(s, bays[0].hallId, bays[0].col, bays[0].row, 'a100', true);
            return `Bolted 256 "free" A100s into ${bays[0].hall.name}. Watch that power bill once Blackwell floods the market!`;
          }
          return 'No open slot left.';
        }
      },
      {
        label: 'Politely Decline & Auction for Scrap (+$450k)',
        tone: 'good',
        apply: (s) => {
          s.cash += 450_000;
          return 'You read the power bill. Sold the pallet to someone still using 2023 spreadsheet math (+$450k).';
        }
      }
    ]
  },
  {
    id: 'twitter_money_printer',
    minMonth: 5,
    maxMonth: 22,
    portrait: 'influencer',
    speaker: 'FinTwit Thread Guy',
    title: 'Viral Thread: "1.1-Year GPU Payback!!"',
    body: 'A mega-viral post claims your GPUs earn back their purchase price in 13 months because they used $0.15/kWh residential power and forgot liquid colo, 13% spares, and debt. Your stock jumps +40% for 3 months!',
    condition: (s) => s.pods.length >= 2,
    choices: [
      {
        label: 'Issue $15M of 2.25% Convertibles RIGHT NOW',
        tone: 'good',
        apply: (s) => {
          s.stockSentimentMult = 1.4;
          s.stockSentimentMonths = 3;
          s.debts.push({
            id: s.nextDebtId++,
            kind: 'convertible',
            label: 'Viral-Hype 2.25% Converts',
            principal: 15_000_000,
            originalPrincipal: 15_000_000,
            rate: 0.0225,
            monthsLeft: 60,
            amortizing: false,
            spv: false,
            monthlyPayment: 0,
            tailMonths: 0
          });
          s.cash += 15_000_000;
          return 'Raised $15M at 2.25% before Twitter discovered what a Coolant Distribution Unit costs.';
        }
      },
      {
        label: 'Publish an Honest Unit Economics Blog Post (-50 bps Spreads)',
        tone: 'neutral',
        apply: (s) => {
          s.creditSpreadShockBps = Math.max(-75, s.creditSpreadShockBps - 50);
          return 'Stock cools off, but Wall Street credit analysts love your transparency (-50 bps borrowing spreads).';
        }
      }
    ]
  },
  {
    id: 'leather_jacket_allocation',
    minMonth: 7,
    maxMonth: 24,
    portrait: 'gpu_ceo',
    speaker: 'Leather-Jacket GPU Rep',
    title: 'Priority Blackwell Allocation Offer',
    body: '"Our 74.8% gross margin is basically a public service," smiles the vendor rep. He offers you a 15% hyperscaler-style bulk discount on a B200 pod — if you wire cash today.',
    condition: (s) => s.cash >= getPodPrice(s, getPodSpec(s.econ, 'b200')) && findFreeBaysForPod(s, 'b200', 1).length > 0,
    choices: [
      {
        label: 'Buy a B200 Pod at 15% Off Market',
        tone: 'good',
        apply: (s) => {
          const bays = findFreeBaysForPod(s, 'b200', 1);
          if (bays.length > 0) {
            const price = Math.round(getPodPrice(s, getPodSpec(s.econ, 'b200')) * 0.85);
            s.cash -= price;
            s.cumulativeCapex += price;
            const res = buyPod(s, bays[0].hallId, bays[0].col, bays[0].row, 'b200', true);
            if (res.ok) res.pod.capex = price;
            return `Slotted a bulk-discounted B200 pod into ${bays[0].hall.name}. Almost hyperscaler TCO!`;
          }
          return 'No free bay — allocation went to Meta instead.';
        }
      },
      {
        label: 'Pass — Preserve Liquidity for Deal Equity',
        tone: 'neutral',
        apply: () => 'Passed on the spot allocation. Your CFO exhales slightly.'
      }
    ]
  },
  {
    id: 'amazon_blinks_depreciation',
    minMonth: 10,
    maxMonth: 26,
    portrait: 'banker',
    speaker: 'Senior Credit Analyst',
    title: 'Hyperscaler Blinks: 6 → 5 Yr Server Life!',
    body: 'Amazon just walked AI server useful life back down from 6 years to 5 years at a -$1.0B net income hit. High-yield neocloud debt spreads jump +125 bps. Your CFO asks if you want to adjust your books too.',
    condition: (s) => s.pods.length >= 2,
    choices: [
      {
        label: 'Hold the Line at 6+ Years ("Our GPUs age like fine wine")',
        tone: 'warn',
        apply: (s) => {
          s.creditSpreadShockBps += 125;
          return 'GAAP Net Income stays pretty, but lenders hike your spreads +125 bps.';
        }
      },
      {
        label: 'Cut Useful Life to 5.0 Years (Conservative GAAP)',
        tone: 'good',
        apply: (s) => {
          s.depreciationLifeYears = 5.0;
          s.creditSpreadShockBps = Math.max(-50, s.creditSpreadShockBps - 25);
          return 'Took the GAAP earnings hit upfront. Bondholders respect the honesty (-25 bps spreads).';
        }
      }
    ]
  },
  {
    id: 'anthropic_tpu_cancel',
    minMonth: 14,
    maxMonth: 30,
    portrait: 'lab_exec',
    speaker: 'Frontier Lab Infrastructure VP',
    title: '5 GW Broadcom TPU v7 Cluster Energizes!',
    body: '"Loved renting your bridge capacity at $48M/MW-yr, truly! Anyway, our internal TPU v7 pods just came online at $8.8M/MW-yr. We’re exercising our 60-day cancellation clause." Spot rates shudder.',
    condition: (s) => s.pods.some((p) => p.contractId === 'bridge') || s.month >= 18,
    choices: [
      {
        label: 'Absorb Cancellation & Pivot to Spot (-14% Spot for 3 Mo)',
        tone: 'warn',
        apply: (s) => {
          let count = 0;
          for (const p of s.pods) {
            if (p.contractId === 'bridge') {
              p.contractId = 'spot';
              p.contractMonthsLeft = 0;
              p.contractMwYrM = null;
              count += 1;
            }
          }
          s.spotShockMult = 0.86;
          s.spotShockMonths = 3;
          s.tickerItems.unshift('BREAKING: Frontier lab exits $48M/MW bridge rentals as 5 GW Broadcom TPU v7 ramps');
          return count > 0
            ? `${count} bridge pod(s) dumped onto Ornn Spot just as rates dip -14%!`
            : 'Spot rents dip -14% for 3 months as 740 MW of bridge GPUs hit the market.';
        }
      }
    ]
  },
  {
    id: 'vera_rubin_launch',
    minMonth: 18,
    maxMonth: 28,
    portrait: 'gpu_ceo',
    speaker: 'Leather-Jacket GPU Rep',
    title: 'Vera Rubin NVL72 (207 kW) Launches!',
    body: '"The more you buy, the more you save!" Vera Rubin NVL72 just shipped with 35 PF dense NVFP4 and 19.4 TB/s HBM4 per GPU — 1.58× more FLOPs/MW than GB300! It’s now unlocked in Build & Deals, accelerating the retirement clock on older racks.',
    condition: (s) => s.month >= s.scenario.rubinMonth,
    choices: [
      {
        label: 'Acknowledge — Unlock Vera Rubin in Build & Deals',
        tone: 'good',
        apply: (s) => {
          s.tickerItems.unshift(`VERA RUBIN NVL72 LIVE (${formatMonthDate(s.month)}): 207 kW liquid racks deliver 1.58x FP4/MW vs GB300!`);
          return 'Vera Rubin NVL72 is now available in Liquid DLC Halls & Contract Deals.';
        }
      }
    ]
  },
  {
    id: 'bitcoin_halving',
    minMonth: HALVING_MONTH,
    maxMonth: HALVING_MONTH + 10,
    portrait: 'influencer',
    speaker: 'Bitcoin Miner CEO',
    title: 'The Halving Just Cut Our Revenue in Half',
    body: '"Block reward went 3.125 → 1.5625 BTC overnight and our ASICs are underwater. We have 2.6 MW of energized West Texas shell and a grid demand-response contract. Your GPUs can have the power for FREE — we keep the curtailment payments, you power down ~10% of hours at grid peaks." Free-Power PPAs are now in Build. Cheap power is what keeps old, paid-off air-cooled chips above the Free GPU Paradox line.',
    condition: (s) => s.month >= HALVING_MONTH,
    choices: [
      {
        label: `Sign a Free-Power PPA Site Now (${'$'}${(HALL_TEMPLATES.miner_ppa.setup_capex / 1e6).toFixed(1)}M)`,
        tone: 'good',
        apply: (s) => {
          const res = leaseHall(s, 'miner_ppa');
          return res.ok
            ? `Opened ${res.hall.name}: $0.00/kWh power for air-cooled pods. Park aging B200s/H200s here when spot cools.`
            : res.reason;
        }
      },
      {
        label: 'Pass for Now (Available Anytime in Build)',
        tone: 'neutral',
        apply: (s) => {
          s.tickerItems.unshift('HALVING: Bitcoin miners now offering $0/kWh behind-the-meter power to GPU tenants');
          return 'Noted. Free-Power PPA halls are available in the Build tab whenever your air fleet needs cheaper power.';
        }
      }
    ]
  },
  {
    id: 'second_life_wakeup',
    minMonth: 24,
    maxMonth: 62,
    portrait: 'cfo',
    speaker: 'Sweating CFO',
    title: 'Second-Life Wake-Up Call!',
    body: '"Boss, our first multi-year contract just rolled off! We own those GPUs free and clear — just like the CoreWeave IPO pitch! Bad news: spot rents depreciated sharply, liquid colo still costs $220/kW-mo, and Google’s TPU v7 ceiling is capping upside."',
    condition: (s) => s.secondLifePodsCount >= 1,
    choices: [
      {
        label: 'Keep Running Them While Spot > Cash OpEx',
        tone: 'good',
        apply: () => 'Smart — paid-off GPUs are still worth running until spot falls below cash power & colo, then evict them for Rubin!'
      },
      {
        label: 'Hire Sales AEs to Fight for Utilization (-$1.0M, +1 Sales Lvl)',
        tone: 'neutral',
        apply: (s) => {
          s.cash -= 1_000_000;
          s.salesLevel = Math.min(3, s.salesLevel + 1);
          return 'Boosted sales coverage (+3% fleet utilization) to keep your Second-Life fleet busy.';
        }
      }
    ]
  },
  {
    id: 'rocm_kernel_meltdown',
    minMonth: 12,
    maxMonth: 44,
    portrait: 'ops_lead',
    speaker: 'Datacenter Ops Lead',
    title: 'ROCm Kernel Meltdown on New MoE Checkpoint',
    body: 'A hot new open-weight model dropped with hybrid Delta/Latent Attention. Nvidia pods booted it in vLLM at 9am Monday. Your AMD pods are throwing cryptic HIP memory faults and spot tenants are bouncing!',
    condition: (s) => s.pods.some((p) => p.vendor === 'AMD'),
    choices: [
      {
        label: 'Hire Emergency Compiler Mercenaries (-$1.8M, +1 ROCm Lvl)',
        tone: 'good',
        apply: (s) => {
          s.cash -= 1_800_000;
          s.rocmLevel = Math.min(3, s.rocmLevel + 1);
          return 'Paid $1.8M to kernel wizards. Your ROCm stack leveled up permanently (+7.5% AMD util)!';
        }
      },
      {
        label: 'Tell Tenants "PRs Welcome" (AMD Pods Fault 2 Mo)',
        tone: 'warn',
        apply: (s) => {
          for (const p of s.pods) {
            if (p.vendor === 'AMD') p.faultMonths = 2;
          }
          return 'Enterprise tenants rage-quit to CUDA. AMD pods stall for 2 months.';
        }
      }
    ]
  },
  {
    id: 'polymarket_tail_panic',
    minMonth: 16,
    maxMonth: 38,
    portrait: 'polymarket',
    speaker: 'Polymarket Orderbook Degen',
    title: 'Polymarket Prices 2028 H100 Below $0.25/hr!',
    body: 'Thin tail contracts on Polymarket just gave 16% odds that H100s rent for $0.25/hr in Dec 2028 — which would mean landlords paying renters 30¢/hr in electricity! Your DDTL bank syndicate is panicking.',
    condition: (s) => s.debts.length > 0,
    choices: [
      {
        label: 'Walk Lenders Through Orderbook Microstructure (-$400k IR)',
        tone: 'good',
        apply: (s) => {
          s.cash -= 400_000;
          return 'Bankers calmed down after seeing the 1¢ spread & cash-opex floor math (-$400k).';
        }
      },
      {
        label: 'Buy Up the Polymarket YES Shares Yourself! (-$1.0M, +Sentiment)',
        tone: 'neutral',
        apply: (s) => {
          s.cash -= 1_000_000;
          s.stockSentimentMult = 1.2;
          s.stockSentimentMonths = 4;
          return 'You single-handedly moved the Polymarket median back up (+20% stock for 4 mo).';
        }
      }
    ]
  },
  {
    id: 'cfo_depreciation_audit',
    minMonth: 28,
    maxMonth: 62,
    portrait: 'cfo',
    speaker: 'Sweating CFO',
    title: 'Short-Seller Report Attacks Your Depreciation!',
    body: '"Uh, boss... a famous short-seller just tweeted a 40-slide deck mocking our 8.3-year GPU useful life assumption. They titled it ‘K80 Accounting in a Rubin World’!"',
    condition: (s) => s.depreciationLifeYears >= 8.0,
    choices: [
      {
        label: 'Restate to 5.5 Years Immediately (-$1.5M Legal/Audit)',
        tone: 'good',
        apply: (s) => {
          s.depreciationLifeYears = 5.5;
          s.cash -= 1_500_000;
          return 'Restated to Meta’s 5.5-yr standard. Painful quarter, but credibility restored.';
        }
      },
      {
        label: 'Double Down: "GPUs Last 10 Years!" (-25% Stock, +150 bps)',
        tone: 'warn',
        apply: (s) => {
          s.stockSentimentMult = 0.75;
          s.stockSentimentMonths = 6;
          s.creditSpreadShockBps += 150;
          return 'Bond traders dumped your notes to 65¢ on the dollar. Bold strategy!';
        }
      }
    ]
  },
  {
    id: 'asic_ceiling_2030',
    minMonth: 40,
    maxMonth: 52,
    portrait: 'banker',
    speaker: 'Senior Credit Analyst',
    title: 'The 2030 ASIC Ceiling Arrives ($0.031/M Tokens)',
    body: 'Google TPU v7/v8 and AWS Trainium3 now serve 74% of frontier lab base-load at $0.031/M tokens — 3× below neocloud B200 break-even. Year 6–8 second-life salvage windfalls just evaporated across the industry.',
    condition: (s) => s.month >= 40,
    choices: [
      {
        label: 'Lean Into Locked Contracts, Bank Cages & Low Debt',
        tone: 'neutral',
        apply: (s) => {
          s.tickerItems.unshift('ASIC CEILING: Google TPU v7 ($7.5M/MW-yr) compresses uncontracted Second-Life GPU margins');
          return 'The 6.7x spread is collapsing. Paid-off chips on spot earn thin cash margins — contracts & owned power win.';
        }
      }
    ]
  }
];

export function maybePickEvent(state) {
  if (state.pendingEvent || state.gameOver) return null;
  const lastEvMonth = state.eventLog.length ? state.eventLog[state.eventLog.length - 1].month : -5;

  for (const ev of EVENTS) {
    if (state.triggeredEvents[ev.id]) continue;
    if (state.month < ev.minMonth || state.month > ev.maxMonth) continue;

    const isMilestone = ['vera_rubin_launch', 'asic_ceiling_2030', 'second_life_wakeup', 'bitcoin_halving'].includes(ev.id);
    if (!isMilestone && state.month - lastEvMonth < 9) continue;
    if (isMilestone && state.month - lastEvMonth < 4) continue;

    if (!ev.condition || ev.condition(state)) {
      if (isMilestone || ((state.month * 37 + state.seed + ev.id.length * 13) % 100) < 22) {
        state.triggeredEvents[ev.id] = true;
        state.pendingEvent = ev;
        return ev;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// CRISIS DECK — random monthly hazards. Any of these can sink an over-levered neocloud.
// hazard(state) = probability per month; at most one crisis every CRISIS_COOLDOWN months.
// ---------------------------------------------------------------------------------------------
const CRISIS_COOLDOWN = 9;
const SLA_PER_MW = 320_000;

function contractedDealGroups(s) {
  const groups = {};
  for (const p of s.pods) {
    if (p.contractId !== 'take_or_pay' && p.contractId !== 'bank_cage') continue;
    const key = p.financedByDeal ? `${p.financedByDeal}:${p.installedMonth}` : `pod${p.id}`;
    (groups[key] ||= []).push(p);
  }
  return Object.values(groups);
}

export const CRISES = [
  {
    id: 'shortage_breaks',
    once: true,
    portrait: 'polymarket',
    speaker: 'Polymarket Orderbook',
    title: 'The Shortage Just Broke a Year Early',
    body: 'Blackwell supply caught up overnight. The Ornn index gapped down and Polymarket repriced every GPU-month to the old 25th-percentile path (Dec ’28 B200 ≈ $2.55, H100 ≈ $0.88). At p25, none of the four chips in the post pay back inside two years. Spot pods, falling collateral values and refinancing all hit at once.',
    hazard: (s) => (s.month >= 6 && s.month <= 36 && s.scenario.curveMode !== 'p25' ? (s.scenario.curveMode === 'p75' ? 0.01 : 0.03) : 0),
    choices: [
      {
        label: 'Brace: spot rents now follow the p25 curve',
        tone: 'warn',
        apply: (s) => {
          s.scenario = { ...s.scenario, curveMode: 'p25', asicFloorStrength: Math.max(1.1, s.scenario.asicFloorStrength) };
          s.tickerItems.unshift('SHORTAGE BREAKS: Ornn GPU index reprices to Polymarket p25 path');
          return 'Spot curve reset to the 25th percentile. Check the CFO stress test and your lender LTVs.';
        }
      }
    ]
  },
  {
    id: 'tenant_default',
    portrait: 'lab_exec',
    speaker: 'Restructuring Counsel',
    title: 'Your Contract Tenant Just Filed Chapter 11',
    body: 'An AI lab renting a block of your racks ran out of runway. Take-or-pay only works if the taker can pay. Their contract is gone, the SPV lender has lost its investment-grade cash flow and is repricing the loan as a recourse DDTL, and those GPUs are now marked to market.',
    hazard: (s) => Math.min(0.045, 0.012 * contractedDealGroups(s).length),
    choices: [
      {
        label: 'Re-let in place at 60% of the old rate for 12 months (CCIR distress playbook)',
        tone: 'neutral',
        apply: (s) => defaultTenant(s, 'relet')
      },
      {
        label: 'Dump the racks onto Ornn spot',
        tone: 'warn',
        apply: (s) => defaultTenant(s, 'spot')
      }
    ]
  },
  {
    id: 'credit_crunch',
    portrait: 'banker',
    speaker: 'Private Credit Desk',
    title: 'Private Credit Freezes GPU Lending',
    body: 'A rival neocloud missed a DDTL payment and GPU-backed loans have been repriced across the market. Floating-rate DDTLs reset +250 bps and new lending gets more expensive. Neoclouds borrow at roughly 9% while hyperscalers borrow at 5%, and that gap just widened.',
    hazard: (s) => (s.debts.some((d) => d.kind === 'ddtl') ? 0.018 : s.debts.length ? 0.008 : 0),
    choices: [
      {
        label: 'Eat the reset (+250 bps on every DDTL)',
        tone: 'warn',
        apply: (s) => {
          for (const d of s.debts) if (d.kind === 'ddtl') repriceTranche(d, d.rate + 0.025);
          s.creditSpreadShockBps += 250;
          return 'Every floating DDTL just got 2.5 points more expensive. Your debt service went up.';
        }
      },
      {
        label: 'Pay down the priciest DDTL by up to $8M (halves the reset)',
        tone: 'neutral',
        apply: (s) => {
          const ddtls = s.debts.filter((d) => d.kind === 'ddtl').sort((a, b) => b.rate - a.rate);
          const pay = Math.min(8_000_000, ddtls[0]?.principal || 0, Math.max(0, s.cash));
          if (ddtls[0] && pay > 0) {
            ddtls[0].principal -= pay;
            s.cash -= pay;
          }
          for (const d of s.debts) if (d.kind === 'ddtl') repriceTranche(d, d.rate + 0.0125);
          s.creditSpreadShockBps += 125;
          return `Paid down $${(pay / 1e6).toFixed(1)}M. Remaining DDTLs reset +125 bps.`;
        }
      }
    ]
  },
  {
    id: 'cdu_failure',
    portrait: 'ops_lead',
    speaker: 'Datacenter Ops Lead',
    title: 'Coolant Distribution Unit Failure!',
    body: 'A CDU pump seized in a liquid hall and every NVL72 rack on that loop thermal-throttled to a halt. A 72-GPU NVLink domain has an 18× blast radius, and contract tenants are invoking SLA credits.',
    hazard: (s) => (s.pods.some((p) => p.cooling === 'liquid') ? 0.014 : 0),
    choices: [
      {
        label: 'Emergency rebuild: $1.5M, back online next month',
        tone: 'neutral',
        apply: (s) => coolingFailure(s, 1, 1_500_000)
      },
      {
        label: 'Wait for the OEM: free, hall down 3 months',
        tone: 'warn',
        apply: (s) => coolingFailure(s, 3, 0)
      }
    ]
  },
  {
    id: 'power_spike',
    portrait: 'cfo',
    speaker: 'Sweating CFO',
    title: 'Heat Dome: Grid Power Spikes 3×',
    body: 'A summer heat dome sent wholesale power prices through the roof. Every hall on grid power pays 3× its electricity bill for 2 months. Free-power PPA halls are not affected; this is the volatility the bitcoin miners sold you out of.',
    hazard: (s) => (s.pods.some((p) => s.halls.find((h) => h.id === p.hallId)?.power_kwh !== 0) ? 0.015 : 0),
    choices: [
      {
        label: 'Pay the spot power bill (3× for 2 months)',
        tone: 'warn',
        apply: (s) => {
          s.powerShockMult = 3;
          s.powerShockMonths = 2;
          return 'Grid power costs 3× for 2 months. Watch the OpEx line in the CFO bar.';
        }
      },
      {
        label: 'Buy an emergency fixed-price power hedge ($0.8M, caps it at 1.3×)',
        tone: 'neutral',
        apply: (s) => {
          s.cash -= 800_000;
          s.powerShockMult = 1.3;
          s.powerShockMonths = 2;
          return 'Hedged for $0.8M. Power runs 1.3× for 2 months.';
        }
      }
    ]
  }
];

function defaultTenant(s, mode) {
  const groups = contractedDealGroups(s);
  if (!groups.length) return 'The tenant’s racks were already gone.';
  const rng = mulberry32(s.seed + s.month * 104729 + 7);
  const pods = groups[Math.floor(rng() * groups.length)];
  const ids = new Set(pods.map((p) => p.id));
  for (const p of pods) {
    const oldRate = p.contractMwYrM || 0;
    p.prepaidMonths = 0;
    p.contractCustomer = null;
    if (mode === 'relet') {
      p.contractId = 'take_or_pay';
      p.contractMwYrM = oldRate * 0.6;
      p.contractMonthsLeft = 12;
      p.contractTotalMonths = 12;
    } else {
      p.contractId = 'spot';
      p.contractMwYrM = null;
      p.contractMonthsLeft = 0;
    }
  }
  for (const d of s.debts) {
    if (d.backedPodIds && d.backedPodIds.some((id) => ids.has(id)) && d.spv) {
      d.spv = false;
      d.kind = 'ddtl';
      repriceTranche(d, d.rate + 0.03);
    }
  }
  s.tickerItems.unshift(`TENANT DEFAULT: ${pods.length}× ${pods[0].short} contract voided`);
  return mode === 'relet'
    ? `Re-let ${pods.length}× ${pods[0].short} at 60% of the old rate for 12 months. The loan repriced +300 bps as recourse.`
    : `${pods.length}× ${pods[0].short} dumped onto spot. The loan repriced +300 bps and the lender now marks those GPUs to market.`;
}

function coolingFailure(s, months, cost) {
  const liquidHalls = s.halls.filter((h) => h.cooling === 'liquid' && s.pods.some((p) => p.hallId === h.id));
  if (!liquidHalls.length) return 'The leak was in an empty hall. Lucky.';
  const rng = mulberry32(s.seed + s.month * 7907);
  const hall = liquidHalls[Math.floor(rng() * liquidHalls.length)];
  let sla = 0;
  for (const p of s.pods) {
    if (p.hallId !== hall.id) continue;
    p.faultMonths = Math.max(p.faultMonths, months);
    if (p.contractId === 'take_or_pay' || p.contractId === 'bank_cage') sla += p.itMw * SLA_PER_MW * months;
  }
  s.cash -= cost + sla;
  return `${hall.name} is down ${months} mo. Repair $${(cost / 1e6).toFixed(1)}M + SLA credits $${(sla / 1e6).toFixed(1)}M.`;
}

export function maybePickCrisis(state) {
  if (state.pendingEvent || state.gameOver || state.twitterMathActive || state.pods.length === 0) return null;
  if (state.month - state.lastCrisisMonth < CRISIS_COOLDOWN) return null;
  const rng = mulberry32(state.seed + state.month * 104723);
  for (const c of CRISES) {
    if (c.once && state.triggeredEvents[c.id]) continue;
    const p = c.hazard(state);
    if (p > 0 && rng() < p) {
      state.triggeredEvents[c.id] = true;
      state.lastCrisisMonth = state.month;
      state.pendingEvent = { ...c, crisis: true };
      return state.pendingEvent;
    }
  }
  return null;
}
