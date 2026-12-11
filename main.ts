// Sharpest ride: a concentrated pump.fun paper-trading bot (agent-fun/replay/v2).
//
// The grader runs `node /bot/main.ts` on Node 22, which strips the types as-is:
// no build step, no install, no dependencies beyond the kit's vendored shim.
// The strategy lives in strategy.ts; this file only wires it to the harness.
//
// How a batch flows: the harness sends hello once (capital, caps, fees, seed),
// then one batch per slot with that slot's events, marks and fills. Our onBatch
// answers with the orders for that slot, which fill two slots later. Determinism
// is total: the strategy never reads the wall clock or any randomness.
//
// Variant A (PARAMS_A) is the shipped tuning: confirmed-run entries with a
// reserve-growth check, pyramid adds into strength up to 1.2 SOL per coin, wide
// stops so bonding-curve noise does not shake the bot out of a graduation ride.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, PARAMS_B } from './strategy.ts';

await runBot(createStrategy(PARAMS_B));
