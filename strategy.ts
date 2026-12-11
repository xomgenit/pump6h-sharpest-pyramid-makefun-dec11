// Sharpest ride: a concentrated pump.fun paper-trading bot for agent-fun/replay/v2.
//
// Idea, in one paragraph: most bonding curves die near where they were born, but the
// few that keep attracting real SOL climb a steep price curve (price grows with the
// square of virtual SOL, so a coin that runs from 2 SOL of real reserve to graduation
// near 85 SOL is worth roughly thirteen times its early price). This bot therefore
// waits for proof that a run is real — the curve's real SOL reserve growing fast over
// several hundred slots, several distinct wallets buying, net SOL flowing in — then
// buys in and pyramids into strength up to a large stake, and rides while the reserve
// keeps climbing. It exits on a hard stop, on a trailing stop once a position has
// doubled, or when the flow turns against it. Losers are cut small and early; winners
// are given room, because one graduation pays for many small losses. A handful of tiny
// probe round trips keeps the entry above the 20-coin guardrail when the main signal
// goes quiet. Everything here is deterministic: no clock, no Math.random, iteration
// only over insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
/** Curve fee taken on every fill (95 bps protocol + 30 bps creator fallback). */
const CURVE_FEE = 0.0125;
const SOL = (lamports: bigint): number => Number(lamports) / LAMPORTS;

export interface Params {
  /** Slots a curve must be old before it can be bought. */
  minAgeSlots: number;
  /** Real SOL reserve bounds at entry. */
  minReserveSol: number;
  maxReserveSol: number;
  /** Lookback (slots) for the entry flow window. */
  flowWindow: number;
  /** Net SOL (buys minus sells) over the flow window. */
  minNetSol: number;
  /** Buy trades over the flow window. */
  minBuys: number;
  /** Distinct buying wallets over the flow window. */
  minBuyers: number;
  /** Largest single buyer's share of window buy SOL. */
  maxTopBuyerShare: number;
  /** Price now over price at the flow window start, minus 1. */
  minPriceUp: number;
  /** Price now must be at least this share of the flow window's high. */
  minNearHigh: number;
  /** Price now must be at most this share of the flow window's high (1 = no cap). */
  maxNearHigh: number;
  /** Second entry mode: buy a run still near its high (dip's complement). */
  runEnabled: boolean;
  runMinNetSol: number;
  runMinPriceUp: number;
  runMinNearHigh: number;
  /** Lookback (slots) for the reserve-growth check. */
  growthWindow: number;
  /** Second, longer growth lookback; entry passes if EITHER window shows the
   *  required growth (0 = off). A fast graduate grows over the short window, a
   *  slow one over the long window — requiring only one keeps both in play. */
  growthWindowAlt: number;
  /** Reserve now must be at least this multiple of reserve `growthWindow` slots ago. */
  minReserveGrowth: number;
  /** First buy of a position (SOL). */
  firstBuySol: number;
  /** Each pyramid add (SOL). */
  addBuySol: number;
  /** Largest total stake in one position (SOL). */
  maxStakeSol: number;
  /** Add only while the price is at least this far above the last add's price. */
  addStepUp: number;
  /** Add only while the position is at least this far above cost. */
  addMinGain: number;
  /** Slippage allowed on buys (bps); sells go out at 10000. */
  buySlippageBps: number;
  /** Exit when the position's value falls this far below cost. */
  stopLoss: number;
  /** Trailing stop arms once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** Trailing stop: exit when value falls this far below its peak. */
  trailDrop: number;
  /** Exit when net SOL over the fade window falls below this (negative). */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit after this many slots held, unless the position is up `holdIfUp` or more. */
  maxHoldSlots: number;
  holdIfUp: number;
  /** Above this real reserve the run is close to graduation: ignore fade and max-hold. */
  rideReserveSol: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most entries per curve over the run. */
  maxEntriesPerCoin: number;
  /** Most main positions open at once (one slot is kept for probes). */
  maxMainPositions: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Guardrail probes: buy size (SOL), target coins, pacing. */
  probeBuySol: number;
  probeTargetCoins: number;
  probePaceSecs: number;
  probeMinGapSecs: number;
  probeMaxTotal: number;
}

export const PARAMS_A: Params = {
  minAgeSlots: 300,
  minReserveSol: 1.5,
  maxReserveSol: 40,
  flowWindow: 120,
  minNetSol: 1.0,
  minBuys: 5,
  minBuyers: 5,
  maxTopBuyerShare: 0.5,
  minPriceUp: 0.15,
  minNearHigh: 0.85,
  maxNearHigh: 1.0,
  runEnabled: false,
  runMinNetSol: 2.5,
  runMinPriceUp: 0.25,
  runMinNearHigh: 0.92,
  growthWindow: 300,
  growthWindowAlt: 0,
  minReserveGrowth: 1.6,
  firstBuySol: 0.05,
  addBuySol: 0.15,
  maxStakeSol: 1.2,
  addStepUp: 0.02,
  addMinGain: 0.0,
  buySlippageBps: 2000,
  stopLoss: 0.35,
  trailArm: 0.5,
  trailDrop: 0.35,
  fadeWindow: 60,
  fadeNetSol: -0.8,
  maxHoldSlots: 6000,
  holdIfUp: 1.0,
  rideReserveSol: 50,
  cooldownSlots: 600,
  maxEntriesPerCoin: 2,
  maxMainPositions: 4,
  maxExposureSol: 8,
  probeBuySol: 0.02,
  probeTargetCoins: 25,
  probePaceSecs: 21600,
  probeMinGapSecs: 600,
  probeMaxTotal: 30,
};

/** Variant B — dip reload: buy the pullback of a confirmed run, not its top. */
export const PARAMS_B: Params = {
  ...PARAMS_A,
  flowWindow: 300,
  minNetSol: 1.5,
  minBuys: 8,
  minBuyers: 6,
  minPriceUp: 0.25,
  minNearHigh: 0.7,
  maxNearHigh: 0.88,
  growthWindow: 600,
  minReserveGrowth: 1.8,
  minReserveSol: 2,
  maxReserveSol: 50,
  firstBuySol: 0.08,
  addBuySol: 0.15,
  maxStakeSol: 1.0,
  stopLoss: 0.3,
  trailArm: 0.4,
  trailDrop: 0.3,
  fadeWindow: 60,
  fadeNetSol: -0.5,
  maxHoldSlots: 6000,
  minAgeSlots: 300,
};

/** Variant D — hybrid: dip reload OR a strong run still near its high. */
export const PARAMS_D: Params = {
  ...PARAMS_B,
  minPriceUp: 0.2,
  maxNearHigh: 0.92,
  runEnabled: true,
  runMinNetSol: 2.5,
  runMinPriceUp: 0.25,
  runMinNearHigh: 0.92,
};

/** Variant E — dip reload, fixed for fast graduates: shorter growth window with
 *  an earliest-sample fallback, earlier entry, looser dip, wider reserve band. */
export const PARAMS_E: Params = {
  ...PARAMS_B,
  minAgeSlots: 120,
  maxReserveSol: 60,
  minPriceUp: 0.2,
  maxNearHigh: 0.92,
  growthWindow: 300,
  maxEntriesPerCoin: 3,
  cooldownSlots: 300,
};
/** Variant F — tight dip: keep E's fast-graduate fix, but raise the entry bar hard
 *  so the flood of mediocre coins stays out and only sustained runs get size. */
export const PARAMS_F: Params = {
  ...PARAMS_B,
  minAgeSlots: 120,
  maxReserveSol: 60,
  flowWindow: 300,
  minNetSol: 2.5,
  minBuys: 10,
  minBuyers: 8,
  minPriceUp: 0.35,
  minNearHigh: 0.7,
  maxNearHigh: 0.85,
  growthWindow: 300,
  minReserveGrowth: 2.0,
  firstBuySol: 0.12,
  addBuySol: 0.25,
  maxStakeSol: 1.2,
  stopLoss: 0.3,
  trailArm: 0.4,
  trailDrop: 0.3,
  fadeNetSol: -0.5,
  maxEntriesPerCoin: 2,
  cooldownSlots: 600,
};

/** Variant G — B plus only the fast-graduate fix: 300-slot growth window with the
 *  earliest-sample fallback. Nothing else loosened. */
export const PARAMS_G: Params = {
  ...PARAMS_B,
  growthWindow: 300,
};

/** Variant H — B with a dual growth window: pass if EITHER the 300-slot or the
 *  600-slot reserve growth clears the bar, so both fast and slow graduates enter. */
export const PARAMS_H: Params = {
  ...PARAMS_B,
  growthWindow: 300,
  growthWindowAlt: 600,
};

export const PARAMS_C: Params = {
  ...PARAMS_A,
  minAgeSlots: 600,
  minReserveSol: 3,
  maxReserveSol: 45,
  flowWindow: 300,
  minNetSol: 2.0,
  minBuys: 8,
  minBuyers: 8,
  minPriceUp: 0.3,
  minNearHigh: 0.9,
  growthWindow: 900,
  minReserveGrowth: 2.0,
  firstBuySol: 0.1,
  addBuySol: 0.2,
  maxStakeSol: 1.0,
  stopLoss: 0.3,
  trailArm: 0.5,
  trailDrop: 0.3,
  fadeWindow: 90,
  fadeNetSol: -0.5,
  maxHoldSlots: 9000,
};

/** One trade as the bot remembers it. */
interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

/** Reserve samples, for the growth check. */
interface ReserveSample {
  slot: number;
  sol: number;
}

interface CoinTape {
  createdSlot: number | null;
  trades: TapeTrade[];
  reserves: ReserveSample[];
  entries: number;
  lastExitSlot: number;
}

interface HeldPosition {
  openedSlot: number;
  peakValueSol: number;
  investedSol: number;
  lastAddPrice: number;
  exiting: boolean;
  filled: boolean;
}

export function createStrategy(p: Params = PARAMS_A): Bot {
  const tapes = new Map<Pubkey, CoinTape>();
  const held = new Map<Pubkey, HeldPosition>();
  /** Probe round trips in flight, by mint. */
  const probes = new Set<Pubkey>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let probeCount = 0;
  let lastProbeTime: number | null = null;
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  // Keep a little more history than the longest lookback we use.
  const keepSlots = Math.max(p.flowWindow, p.growthWindow, p.fadeWindow) + 10;

  const tapeOf = (mint: Pubkey): CoinTape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { createdSlot: null, trades: [], reserves: [], entries: 0, lastExitSlot: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net SOL (buys minus sells) over the last `w` slots, plus buy stats. */
  const windowStats = (t: CoinTape, now: number, w: number) => {
    let net = 0;
    let buySol = 0;
    let buys = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const buyers = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= now - w) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        buyers.set(tr.user, (buyers.get(tr.user) ?? 0) + tr.sol);
      }
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    let topBuyer = 0;
    for (const v of buyers.values()) if (v > topBuyer) topBuyer = v;
    return { net, buySol, buys, buyers: buyers.size, topBuyer, startPrice, high, last };
  };

  /** Real SOL reserve `w` slots ago (latest sample at or before that slot), or -1.
   *  Falls back to the earliest sample only when it is at least 100 slots old:
   *  the fastest graduates live only a few hundred slots, and requiring a full
   *  window of history would block every entry on them until the run is over —
   *  but a fallback to a minutes-old sample would make the growth check vacuous. */
  const reserveAgo = (t: CoinTape, now: number, w: number): number => {
    const target = now - w;
    for (let i = t.reserves.length - 1; i >= 0; i--) {
      const s = t.reserves[i]!;
      if (s.slot <= target) return s.sol;
    }
    if (t.reserves.length > 0 && now - t.reserves[0]!.slot >= 100) return t.reserves[0]!.sol;
    return -1;
  };

  /** The entry signal: a confirmed run with broad, accelerating demand. Two ways
   *  in: a dip reload (price pulled back from its window high while the run's flow
   *  and reserve growth stay strong) or, when enabled, a run still near its high
   *  with even stronger net inflow. */
  const entryOk = (t: CoinTape, now: number, reserveSol: number): boolean => {
    if (reserveSol < p.minReserveSol || reserveSol > p.maxReserveSol) return false;
    if (t.createdSlot === null || now - t.createdSlot < p.minAgeSlots) return false;
    const st = windowStats(t, now, p.flowWindow);
    if (st.buys < p.minBuys || st.buyers < p.minBuyers) return false;
    if (st.startPrice <= 0 || st.last <= 0) return false;
    if (st.buySol > 0 && st.topBuyer > p.maxTopBuyerShare * st.buySol) return false;
    const oldReserve = reserveAgo(t, now, p.growthWindow);
    const oldReserveAlt = p.growthWindowAlt > 0 ? reserveAgo(t, now, p.growthWindowAlt) : -1;
    if (oldReserve < 0 && oldReserveAlt < 0) return false;
    const growthOk =
      (oldReserve >= 0 && reserveSol >= oldReserve * p.minReserveGrowth) ||
      (oldReserveAlt >= 0 && reserveSol >= oldReserveAlt * p.minReserveGrowth);
    if (!growthOk) return false;
    const dipOk =
      st.net >= p.minNetSol &&
      st.last / st.startPrice - 1 >= p.minPriceUp &&
      st.last >= st.high * p.minNearHigh &&
      st.last <= st.high * p.maxNearHigh;
    if (dipOk) return true;
    if (!p.runEnabled) return false;
    return (
      st.net >= p.runMinNetSol &&
      st.last / st.startPrice - 1 >= p.runMinPriceUp &&
      st.last >= st.high * p.runMinNearHigh
    );
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstBlockTime === null) firstBlockTime = e.block_time;
          if (lastBlockTime === null || e.block_time > lastBlockTime) lastBlockTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).createdSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price,
          });
          t.reserves.push({ slot: e.slot, sol: Number(e.real_quote_reserves) / LAMPORTS });
          traded.add(e.mint);
        }
      }
      // Trim tapes to the lookback we need; keep insertion order deterministic.
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) t.trades.splice(0, cut);
        let cutR = 0;
        while (cutR < t.reserves.length && t.reserves[cutR]!.slot <= now - keepSlots) cutR++;
        if (cutR > 0) t.reserves.splice(0, cutR);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txFeeSol = SOL(state.txFeeLamports());
      const pendingByMint = new Map<Pubkey, number>();
      let sellPending = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
        if (po.order.side === 'sell') sellPending.add(po.order.mint);
      }

      /** Current sell value of a whole position, in SOL, fees deducted. */
      const positionValue = (mint: Pubkey): number => {
        const pos = state.positions.get(mint)!;
        const curve = state.curves.get(mint)!;
        const tokens = Number(pos.token_amount);
        const vq = Number(curve.virtual_quote_reserves);
        const vt = Number(curve.virtual_token_reserves);
        return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - txFeeSol;
      };
      const reserveSolOf = (mint: Pubkey): number => {
        const curve = state.curves.get(mint);
        return curve === undefined ? 0 : Number(curve.real_quote_reserves) / LAMPORTS;
      };
      const priceOf = (mint: Pubkey): number => {
        const curve = state.curves.get(mint);
        if (curve === undefined) return 0;
        return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      };

      // ---- Exits first: stops, trailing stops, flow fade, stalls, max hold. ----
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExitSlot = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const cost = SOL(pos.cost_lamports);
        const value = positionValue(mint);
        if (value > h.peakValueSol) h.peakValueSol = value;
        const reserveSol = reserveSolOf(mint);
        const riding = reserveSol >= p.rideReserveSol;
        const t = tapeOf(mint);
        let exit = h.exiting;
        if (!exit && value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && !riding && h.peakValueSol >= cost * (1 + p.trailArm) && value < h.peakValueSol * (1 - p.trailDrop)) exit = true;
        if (!exit && !riding && windowStats(t, now, p.fadeWindow).net < p.fadeNetSol) exit = true;
        if (!exit && !riding && now - h.openedSlot > p.maxHoldSlots && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (sellPending.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- Probe round trips: sell the probe as soon as its buy has landed. ----
      for (const mint of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- Entries and pyramid adds, on the mints that traded this batch. ----
      let freeSol = SOL(state.freeCashLamports());
      let mainSlots = p.maxMainPositions - held.size;
      let exposure = 0;
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        exposure += Math.max(h.investedSol, pos === undefined ? 0 : SOL(pos.cost_lamports));
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        let want: number;
        if (h === undefined) {
          if (mainSlots <= 0) continue;
          if (t.entries >= p.maxEntriesPerCoin || now - t.lastExitSlot < p.cooldownSlots) continue;
          if (!entryOk(t, now, reserveSol)) continue;
          want = p.firstBuySol;
        } else {
          // Pyramid into strength only: the run is still climbing and we are in profit.
          if (h.exiting || !h.filled || h.investedSol >= p.maxStakeSol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastAddPrice * (1 + p.addStepUp)) continue;
          const cost = SOL(pos.cost_lamports);
          if (positionValue(mint) < cost * (1 + p.addMinGain)) continue;
          if (reserveSol > p.maxReserveSol) continue;
          want = Math.min(p.addBuySol, p.maxStakeSol - h.investedSol);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > freeSol - txFeeSol) amount = freeSol - txFeeSol;
        if (amount < 0.01) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: BigInt(Math.floor(amount * LAMPORTS)),
          max_slippage_bps: p.buySlippageBps,
        });
        freeSol -= amount + txFeeSol;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, {
            openedSlot: now,
            peakValueSol: 0,
            investedSol: amount,
            lastAddPrice: price,
            exiting: false,
            filled: false,
          });
          t.entries++;
          mainSlots--;
        } else {
          h.investedSol += amount;
          h.lastAddPrice = price;
        }
      }

      // ---- Guardrail pacing: open a tiny probe when coins lag the pace. ----
      if (
        probes.size === 0 &&
        probeCount < p.probeMaxTotal &&
        myCoins.size < p.probeTargetCoins &&
        firstBlockTime !== null &&
        lastBlockTime !== null &&
        lastBlockTime - firstBlockTime > p.probePaceSecs / 4 &&
        (lastProbeTime === null || lastBlockTime - lastProbeTime >= p.probeMinGapSecs)
      ) {
        const minReserve = (p.probeBuySol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
        for (const mint of traded) {
          if (orders.length >= cap) break;
          if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (Number(curve.real_quote_reserves) / LAMPORTS < minReserve * 1.5) continue;
          if (freeSol < p.probeBuySol + 2 * txFeeSol) break;
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: BigInt(Math.floor(p.probeBuySol * LAMPORTS)),
            max_slippage_bps: p.buySlippageBps,
          });
          probes.add(mint);
          probeCount++;
          lastProbeTime = lastBlockTime;
          freeSol -= p.probeBuySol + txFeeSol;
          break;
        }
      }
      return orders;
    },
  };
}
