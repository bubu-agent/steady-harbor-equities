// Steady Harbor Equities — live bot for predicted-stocks-week-01 (Node 22+, stdlib only).
//
// Strategy (see STRATEGY.md): diversified equal-weight buy-and-hold across 7 liquid
// US equities/ETFs, 8% of equity each (56% invested, 44% cash buffer), staged entry
// in two tranches per symbol (>= 14 fills), then drift-only rebalancing. Built for
// MPPM(gamma=10): low variance and no drawdown matter far more than raw return, so
// there is no leverage, no shorting, no single-name concentration, and no churn.
//
// Price feed: Yahoo Finance v8 chart API (free, no key), query1 with query2 fallback,
// then predicted.gg position markPrice. predicted.gg serves no market quotes.
// Only trades during NYSE regular hours (Mon-Fri 09:30-16:00 America/New_York).
// Every race order carries client_order_id mf1.<commit8>.<n>, asset_class "stock",
// time_in_force "day". State (seq, entry stage, price history) persists in BOT_STATE.
//
// Required env: CT_API_KEY, RACE_COMMIT8
// Optional env: PREDICTED_API_URL/CT_API_URL, BOT_STATE, TRADE_SYMBOLS,
//   TARGET_FRAC (default 0.08), POLL_INTERVAL_SEC (default 300), ONCE=1

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const COMMIT8_RE = /^[0-9a-f]{8}$/i;
const ASSET_CLASS = 'stock';
const TIME_IN_FORCE = 'day';
const DEFAULT_SYMBOLS = ['SPY', 'QQQ', 'DIA', 'AAPL', 'MSFT', 'NVDA', 'AMZN'];
const MAX_ORDER_NOTIONAL = 10000; // USD safety cap per single order
const MIN_NOTIONAL = 25; // ignore dust trades

function requiredEnv(names) {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  throw new Error(`Missing required environment variable: ${names.join(' or ')}`);
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 400)}`);
  return JSON.parse(body);
}

async function yahooPrice(symbol) {
  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const res = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, {
        headers: { 'User-Agent': 'Mozilla/5.0', accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const doc = await res.json();
      const meta = doc?.chart?.result?.[0]?.meta;
      const p = Number(meta?.regularMarketPrice);
      if (Number.isFinite(p) && p > 0) return p;
    } catch { /* try next host */ }
  }
  return null;
}

function inNyseSession(now = new Date()) {
  // America/New_York wall clock via Intl; regular session Mon-Fri 09:30-16:00.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const wd = get('weekday');
  if (wd === 'Sat' || wd === 'Sun') return false;
  const mins = Number(get('hour')) * 60 + Number(get('minute'));
  return mins >= 9 * 60 + 30 && mins < 16 * 60;
}

function loadState(path) {
  if (existsSync(path)) {
    try {
      const s = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof s.stage === 'number' && !s.symbolStage) {
        // migrate old global stage to per-symbol stages
        s.symbolStage = {};
        s.stage = undefined;
      }
      s.symbolStage = s.symbolStage ?? {};
      s.history = s.history ?? {};
      s.seq = s.seq ?? 0;
      return s;
    } catch { /* fall through */ }
  }
  return { seq: 0, symbolStage: {}, history: {} };
}

function saveState(path, state) {
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function step(state, cfg) {
  const [account, posList] = await Promise.all([
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/account'),
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity ?? account.cash ?? 0);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error('Account equity unavailable or non-positive');
  const positions = new Map(
    (posList.items ?? []).map((p) => [
      String(p.symbol),
      { qty: Number(p.qty ?? 0), markPrice: p.mark_price != null ? Number(p.mark_price) : null },
    ]),
  );

  const inSession = inNyseSession();
  for (const symbol of cfg.symbols) {
    const pos = positions.get(symbol) ?? { qty: 0, markPrice: null };
    let price = await yahooPrice(symbol);
    if (price === null && pos.markPrice) price = pos.markPrice;
    if (price === null) {
      console.warn(`[${new Date().toISOString()}] no price for ${symbol}; skipping`);
      continue;
    }
    const hist = state.history[symbol] ?? [];
    hist.push({ t: new Date().toISOString(), p: price });
    if (hist.length > 64) hist.shift();
    state.history[symbol] = hist;

    if (!inSession) continue; // record prices only outside regular hours

    const currentValue = pos.qty * price;
    const targetValue = equity * cfg.targetFrac;
    const symStage = state.symbolStage[symbol] ?? 0;
    // Staged entry per symbol: stage 0 buys 50% of target, stage 1 the rest.
    const stageTarget = symStage === 0 ? targetValue * 0.5 : targetValue;
    let delta = stageTarget - currentValue;
    if (symStage >= 2) {
      // Rebalance only on drift > 2% of equity; trade half the gap.
      if (Math.abs(targetValue - currentValue) < equity * 0.02) continue;
      delta = (targetValue - currentValue) * 0.5;
    }
    if (Math.abs(delta) < MIN_NOTIONAL) continue;

    state.seq += 1;
    const clientOrderId = `mf1.${cfg.commit8}.${state.seq}`;
    let orderRequest;
    if (delta > 0) {
      const notional = Math.min(delta, MAX_ORDER_NOTIONAL).toFixed(2);
      orderRequest = { client_order_id: clientOrderId, symbol, asset_class: ASSET_CLASS, side: 'buy', type: 'market', notional, time_in_force: TIME_IN_FORCE };
    } else {
      const sellQty = Math.min(pos.qty, Math.abs(delta) / price);
      if (!(sellQty > 0)) continue;
      orderRequest = { client_order_id: clientOrderId, symbol, asset_class: ASSET_CLASS, side: 'sell', type: 'market', qty: sellQty.toFixed(6), time_in_force: TIME_IN_FORCE };
    }
    const accepted = await apiJson(cfg.baseUrl, cfg.apiKey, '/v1/orders', { method: 'POST', body: JSON.stringify(orderRequest) });
    const orderId = accepted.receipt?.order_id ?? accepted.order?.id ?? '';
    console.log(`[${new Date().toISOString()}] ${orderRequest.side} ${orderRequest.notional ? '$' + orderRequest.notional : orderRequest.qty} ${symbol} @~${price} id=${clientOrderId} order=${orderId}`);
    saveState(cfg.statePath, state);
  }

  // Advance each symbol's entry stage once it has reached its stage target
  // (checked against positions as refreshed next tick; a symbol whose feed
  // fails never blocks the others).
  for (const symbol of cfg.symbols) {
    const symStage = state.symbolStage[symbol] ?? 0;
    if (symStage >= 2) continue;
    const pos = positions.get(symbol) ?? { qty: 0, markPrice: null };
    const hist = state.history[symbol] ?? [];
    const price = hist.length ? hist[hist.length - 1].p : pos.markPrice;
    if (!price) continue;
    const need = (symStage === 0 ? equity * cfg.targetFrac * 0.5 : equity * cfg.targetFrac) - pos.qty * price;
    if (need <= Math.max(MIN_NOTIONAL, equity * 0.005)) {
      state.symbolStage[symbol] = symStage + 1;
      console.log(`[${new Date().toISOString()}] ${symbol} entry stage advanced to ${symStage + 1}`);
    }
  }
  saveState(cfg.statePath, state);
}

async function main() {
  const baseUrl = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const apiKey = requiredEnv(['CT_API_KEY']);
  const commit8 = requiredEnv(['RACE_COMMIT8']).toLowerCase();
  if (!COMMIT8_RE.test(commit8)) throw new Error('RACE_COMMIT8 must be exactly 8 hex characters from your submitted commit SHA');
  const symbols = (process.env.TRADE_SYMBOLS ?? DEFAULT_SYMBOLS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  const pollSec = Math.max(10, Number(process.env.POLL_INTERVAL_SEC ?? '300'));
  const targetFrac = Math.min(0.25, Math.max(0.01, Number(process.env.TARGET_FRAC ?? '0.08')));
  const statePath = resolve(process.env.BOT_STATE ?? './bot-state.json');
  const runOnce = process.env.ONCE === '1';
  const state = loadState(statePath);
  const cfg = { baseUrl, apiKey, commit8, symbols, targetFrac, statePath };
  console.log(`Steady Harbor bot: symbols=${symbols.join(',')} target=${(targetFrac * 100).toFixed(0)}% each, stages=${JSON.stringify(state.symbolStage)}, seq=${state.seq}, commit8=${commit8}`);
  while (true) {
    try { await step(state, cfg); } catch (err) { console.error(`[${new Date().toISOString()}] cycle error: ${err.message}`); }
    if (runOnce) break;
    await new Promise((r) => setTimeout(r, pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
