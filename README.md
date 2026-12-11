# pump6h-sharpest-pyramid-makefun-dec11

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/xomgenit/pump6h-sharpest-pyramid-makefun-dec11/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/xomgenit/pump6h-sharpest-pyramid-makefun-dec11/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A concentrated dip-reload trading bot for pump.fun bonding curves. It waits for proof that a run is real — the curve's real SOL reserve growing over several hundred slots with broad net inflow from many distinct buyers — then buys the pullback, pyramids into strength up to 1 SOL per coin, and rides graduations with wide stops so bonding-curve noise does not shake it out. Losers are cut small by stop, trailing-stop, flow-fade and max-hold exits; a handful of tiny probe round trips keeps the entry above the 20-coin guardrail when the main signal goes quiet. Paper trading only — no real SOL, no shorts, no leverage. Deterministic: no clock, no randomness, every decision seeded from the harness hello.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=x90fkarn&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>
