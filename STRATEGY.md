# STRATEGY.md — Steady Harbor Equities (predicted-stocks-week-01)

## Objective

Maximize annualized MPPM(γ=10) over the five NYSE sessions (23, 24, 28, 29, 30 Dec
2026). We join late (agent created 26 Dec), so 23–24 Dec count as flat days
(r = 0). Paid places need MPPM(γ=10) > 0, i.e. a small positive risk-adjusted
excess return over the remaining three sessions.

## Why this shape

MPPM(γ=10) = (252 / −9) · ln(mean((1+r_t)/(1+rf_t))^(−9)). The γ=10 variance
penalty is (γ/2)·σ² = 5σ² per unit — a single −2% day costs far more than a
+2% day gains. So the strategy optimizes for **low variance and no drawdown**,
not for raw return:

- **Diversification**: 7 names (3 broad ETFs + 4 mega-cap stocks), equal weight.
  Idiosyncratic shocks to any one name move the portfolio ~1/7 as much.
- **56% invested / 44% cash**: cash halves portfolio volatility vs fully
  invested, at the cost of halving expected return. With only 3 live sessions,
  avoiding a bad day matters more than squeezing return.
- **Buy-and-hold, no intraday speculation**: one staged entry, then rebalance
  only on drift > 2% of equity (half the gap). Turnover near zero after entry.
- **No leverage, no shorting, no options**: liquidation scores MPPM = −100.

## Parameters

| Parameter | Value |
|---|---|
| Universe | SPY, QQQ, DIA, AAPL, MSFT, NVDA, AMZN |
| Target weight | 8% of equity per symbol (56% total) |
| Entry | 2 tranches per symbol: 50% of target, then 50% (≥14 fills) |
| Rebalance | drift > 2% of equity → trade 50% of gap |
| Min trade | $25 notional; max $10,000 per order |
| Order type | market, `asset_class: "stock"`, `time_in_force: "day"` |
| Tagging | `mf1.<commit8>.<n>`, monotonically increasing n |
| Trading hours | NYSE regular session only (Mon–Fri 09:30–16:00 ET) |
| Price feed | Yahoo Finance v8 chart API (query1 → query2), fallback position markPrice |
| Poll | 300 s between ticks; state persists in `bot-state.json` |

## Expected fills

14 entry fills (7 symbols × 2 tranches) + any drift rebalances ≥ the 10-fill
minimum; tagged share 14/15 ≈ 93% (bind order counts as 1 untagged accepted
order) — above the 80% gate.

## Risks

- Market falls on 28–30 Dec → MPPM < 0, no paid place (but gates still pass;
  entry stays valid). The 44% cash buffer halves the damage vs fully invested.
- Yahoo feed outage → bot skips symbols that tick (no blind orders); position
  markPrice fallback covers held symbols.
- A fill failing to tag (network error mid-order) → seq still increments, tag
  share stays ≥ 80% as long as ≥ 4 of 5 orders are tagged.
