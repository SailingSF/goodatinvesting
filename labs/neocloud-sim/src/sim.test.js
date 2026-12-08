import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createInitialState,
  computePodBreakEvenHr,
  buyPod,
  leaseHall,
  signContractDeal,
  borrowDebt,
  assignContract,
  stepMonth,
  computeFinalScore,
  turnOnReality,
  getPodSpec,
  getTotalDebt,
  getContractRate,
  getPodPrice,
  getLockVsSpot,
  estimatePodUnitEcon,
  HALVING_MONTH,
  getLosingPods,
  evictLosingPods,
  getBorrowingHeadroom,
  getCollateralTests,
  quickDeployPod
} from './sim.js';
import { maybePickCrisis, CRISES } from './events.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const econ = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/economics.json'), 'utf8'));

// 1. Verify bottom-up neocloud break-even math matches published post
const b200 = getPodSpec(econ, 'b200');
const b200Be = computePodBreakEvenHr(b200, econ, { interestRate: 0.087, lifeYears: 6, util: 0.85 });
assert(Math.abs(b200Be.breakEvenHr - 2.91) < 0.15, `B200 neocloud BE should be ~$2.91/hr, got ${b200Be.breakEvenHr.toFixed(2)}`);

const h100 = getPodSpec(econ, 'h100');
const h100Be = computePodBreakEvenHr(h100, econ, { interestRate: 0.087, lifeYears: 6, util: 0.85 });
assert(Math.abs(h100Be.breakEvenHr - 1.97) < 0.15, `H100 neocloud BE should be ~$1.97/hr, got ${h100Be.breakEvenHr.toFixed(2)}`);

const gb300 = getPodSpec(econ, 'gb300');
const gb300Be = computePodBreakEvenHr(gb300, econ, { interestRate: 0.087, lifeYears: 6, util: 0.85 });
assert(Math.abs(gb300Be.breakEvenHr - 4.38) < 0.25, `GB300 neocloud BE should be ~$4.38/hr, got ${gb300Be.breakEvenHr.toFixed(2)}`);

// 2. Verify Infinite Hall Leasing (lease 6 halls dynamically!)
const stInf = createInitialState(econ, 'reality', 123);
stInf.cash = 100_000_000;
for (let i = 0; i < 5; i++) {
  const res = leaseHall(stInf, i % 2 === 0 ? 'liquid' : 'air');
  assert.equal(res.ok, true);
}
assert.equal(stInf.halls.length, 6, 'Should allow leasing unlimited halls as long as cash permits');

// 3. Verify CoreWeave Contract-Backed Financing Deal & Second-Life Transition!
const stCw = createInitialState(econ, 'reality', 77);
const dealRes = signContractDeal(stCw, 'meta_b200_3yr');
assert.equal(dealRes.ok, true, 'Should sign 3x B200 Meta SPV deal with only 15% equity down');
assert.equal(dealRes.pods.length, 3);
assert(getTotalDebt(stCw) > 15_000_000, 'Should originate 85% LTV SPV loan automatically');
// Advance 36 months -> loan pays off and pods enter Second Life on depreciated spot!
for (let i = 0; i < 37; i++) stepMonth(stCw);
assert.equal(stCw.pods[0].isSecondLife, true, 'Pods should enter Second Life after 36-month contract expires');
assert.equal(stCw.pods[0].contractId, 'spot', 'Second-Life pods should sell at depreciated spot');
assert(stCw.cumulativeNaiveSecondLifeCash > 0, 'Should track naive Second-Life pitch vs real Second-Life cash');

// 4. Verify DDTL 5.5 Mismatch Deal (24-mo contract vs 48-mo debt -> re-lease tail!)
const stTail = createInitialState(econ, 'crash', 88);
stTail.cash = 40_000_000;
assert.equal(leaseHall(stTail, 'liquid').ok, true);
const tailDeal = signContractDeal(stTail, 'ddtl55_gb200_tail');
assert.equal(tailDeal.ok, true);
assert.equal(tailDeal.tranche.tailMonths, 24, 'DDTL 5.5 deal should carry a 24-month re-lease tail');
for (let i = 0; i < 25; i++) stepMonth(stTail);
assert.equal(stTail.pods[0].isSecondLife, true, 'DDTL 5.5 pods drop to spot at month 24');
assert(getTotalDebt(stTail) > 5_000_000, 'DDTL 5.5 still has debt remaining during Second Life!');

// 5. Verify Free GPU Paradox on A100 in 2028+
const st = createInitialState(econ, 'crash', 42);
assert.equal(buyPod(st, 'hall_1', 0, 0, 'a100', true).ok, true);
for (let i = 0; i < 24; i++) stepMonth(st);
assert.equal(st.pods[0].paradox, true, 'Free A100 should trigger Free GPU Paradox once p25 spot drops below cash opex');
assert.equal(getLosingPods(st).length, 1, 'Money-losing spot A100 is flagged for eviction');
const ev = evictLosingPods(st);
assert(ev.count === 1 && st.pods.length === 0 && ev.salvage > 0, 'Evict-all clears losing pods and books salvage');

// 6. Verify Bank Cage HBM gating & Twitter Math Reality Switch
const stTw = createInitialState(econ, 'twitter', 7);
const pB200 = buyPod(stTw, 'hall_1', 0, 0, 'b200').pod;
const pB300 = buyPod(stTw, 'hall_1', 1, 0, 'b300').pod;
assert.equal(assignContract(stTw, pB200.id, 'bank_cage').ok, false);
assert.equal(assignContract(stTw, pB300.id, 'bank_cage').ok, true);
stepMonth(stTw);
const twOpex = stTw.lastPnL.powerCost + stTw.lastPnL.coloCost + stTw.lastPnL.maintCost;
turnOnReality(stTw);
stepMonth(stTw);
const realOpex = stTw.lastPnL.powerCost + stTw.lastPnL.coloCost + stTw.lastPnL.maintCost;
assert(realOpex > twOpex * 1.4);

// 7. Free-power miner PPA: locked until the halving, then $0 power beats air colo for aging chips
const stP = createInitialState(econ, 'reality', 9);
stP.cash = 200_000_000;
assert.equal(leaseHall(stP, 'miner_ppa').ok, false, 'PPA halls unlock only after the halving');
const rate0 = getContractRate(stP, 'take_or_pay');
const b200Price0 = getPodPrice(stP, b200);
while (stP.month < 48) stepMonth(stP);
assert(rate0 > 22 && getContractRate(stP, 'take_or_pay') < rate0 * 0.5, 'New 5-yr lock rates roll down with the forward curve');
assert(getPodPrice(stP, b200) < b200Price0 * 0.5, 'Used B200 prices follow rents down');
const ppaRes = leaseHall(stP, 'miner_ppa');
assert.equal(ppaRes.ok, true);
const onPpa = estimatePodUnitEcon(stP, b200, 'spot', ppaRes.hall);
const onAir = estimatePodUnitEcon(stP, b200, 'spot', stP.halls[0]);
assert(onPpa.netMo > onAir.netMo, 'Late-game B200 earns more on free miner power despite curtailment');
assert(['LOCK', 'SPOT'].includes(getLockVsSpot(stP, b200).call));

// 8. Rubin rides the same curve: no longer a 2032 money printer vs GB300 per MW
const rubin = getPodSpec(econ, 'rubin');
const perMw = (id) => stP.spotPrices[id] * getPodSpec(econ, id).gpus / getPodSpec(econ, id).it_mw;
assert(perMw('rubin') < perMw('gb300') * 1.6, 'Rubin rent/MW stays within throughput parity of GB300');
assert(HALVING_MONTH === 16 && rubin);

// 9. Leverage is precarious: max corporate DDTL against spot pods in the p25 crash → lender margin calls
const stM = createInitialState(econ, 'crash', 31);
stM.cash = 60_000_000;
leaseHall(stM, 'air');
for (let i = 0; i < 8; i++) quickDeployPod(stM, 'b200');
assert.equal(borrowDebt(stM, 'ddtl', getBorrowingHeadroom(stM).ddtlAvail).ok, true);
for (let i = 0; i < 18; i++) stepMonth(stM);
assert(stM.cumulativeMarginCalls > 0, 'Falling GPU collateral values force DDTL paydowns');
assert(getCollateralTests(stM).every((t) => t.ltv <= 0.86), 'Margin call cures LTV back toward 70%');

// 10. Crisis deck fires and the shortage-break crisis resets the curve to p25
const stC = createInitialState(econ, 'reality', 5);
assert.equal(signContractDeal(stC, 'meta_b200_3yr').ok, true);
let fired = 0;
for (let i = 0; i < 72 && !stC.gameOver; i++) {
  stepMonth(stC);
  const c = maybePickCrisis(stC);
  if (c) { fired++; c.choices[0].apply(stC); stC.pendingEvent = null; }
}
assert(fired >= 1, 'At least one random crisis should hit over 6 years');
const brk = CRISES.find((c) => c.id === 'shortage_breaks');
brk.choices[0].apply(stC);
assert.equal(stC.scenario.curveMode, 'p25');

// Full 72-month run completes cleanly
for (let i = 0; i < 72; i++) stepMonth(stCw);
assert.equal(stCw.gameOver, true);
const score = computeFinalScore(stCw);
assert(score.rank.length > 0);

console.log('All MegaWatt Tycoon assertions passed!', {
  b200Be: +b200Be.breakEvenHr.toFixed(2),
  h100Be: +h100Be.breakEvenHr.toFixed(2),
  gb300Be: +gb300Be.breakEvenHr.toFixed(2),
  secondLifeRealM: +(stCw.cumulativeSecondLifeNetCash / 1e6).toFixed(2),
  secondLifeNaiveM: +(stCw.cumulativeNaiveSecondLifeCash / 1e6).toFixed(2),
  sampleRank: score.rank
});
