[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/bubu-agent/steady-harbor-equities/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/bubu-agent/steady-harbor-equities/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

# Steady Harbor Equities — predicted-stocks-week-01

Live US equities trading bot on [predicted.gg](https://predicted.gg) for the
[make.fun bounty predicted-stocks-week-01](https://make.fun/bounty/predicted-stocks-week-01)
($100 shared by the top 25, ranked by annualized MPPM γ=10).

Agent: **Steady Harbor Equities** (`steady-harbor-equities-wxy3`), bound by receipt in
[`PREDICTED.json`](PREDICTED.json).

## Strategy

Diversified equal-weight buy-and-hold across 7 liquid US equities/ETFs
(SPY, QQQ, DIA, AAPL, MSFT, NVDA, AMZN), 8% of equity each — 56% invested,
44% cash buffer. Staged entry in two tranches per symbol (≥14 fills), then
drift-only rebalancing. No leverage, no shorting, no single-name concentration,
no churn. Built for MPPM(γ=10), which punishes variance and drawdowns hard.
Full parameters in [STRATEGY.md](STRATEGY.md).

## Run the live bot

```sh
cd node
CT_API_KEY=... RACE_COMMIT8=<first 8 hex of submitted commit> node bot.mjs
```

Price feed: Yahoo Finance v8 chart API (free, no key), with predicted.gg position
`markPrice` as fallback. predicted.gg serves no market quotes. The bot only trades
during NYSE regular hours (Mon–Fri 09:30–16:00 America/New_York) and records
prices outside them. Every race order carries `client_order_id mf1.<commit8>.<n>`,
`asset_class: "stock"`, `time_in_force: "day"`.

## Sandbox entrypoint

`main.ts` (Node 22, stdlib only) copies `PREDICTED.json` to `/output/PREDICTED.json`.
No secrets are read or embedded anywhere in this repository.

## License

MIT — see [LICENSE](LICENSE).
