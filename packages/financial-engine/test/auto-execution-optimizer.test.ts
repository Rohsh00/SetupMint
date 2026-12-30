import { describe, expect, it } from 'vitest';
import {
  buildOptimizerScenarioCatalog,
  calculateIndianCharges,
  classifyMarketRegime,
  optimizeAutoExecutionRules,
  runQuantRiskLab,
  simulateAutoExecutionRules,
  type SimulationHistoricalTrade,
} from '../src/index.js';

function makeRunnerTrade(
  id: string,
  dayOffset: number,
  opts: {
    actualR: number;
    postExitPeakR?: number;
    postExitHitsSlFirst?: boolean;
    currency?: string;
  }
): SimulationHistoricalTrade {
  const baseMs = Date.UTC(2026, 0, 1 + dayOffset, 9, 15, 0);
  const entryPrice = 100;
  const initialStopLoss = 90; // 1R = 10 points
  const exitPrice = entryPrice + opts.actualR * 10;
  const candles = [
    { t: baseMs / 1000, o: 100, h: 104, l: 98, c: 103 },
    { t: (baseMs + 5 * 60_000) / 1000, o: 103, h: 112, l: 101, c: 110 },
    { t: (baseMs + 10 * 60_000) / 1000, o: 110, h: Math.max(112, exitPrice), l: 102, c: exitPrice },
  ];

  // Optional post-exit continuation candles
  if (opts.postExitHitsSlFirst) {
    candles.push({ t: (baseMs + 20 * 60_000) / 1000, o: exitPrice, h: exitPrice + 2, l: 88, c: 89 });
    candles.push({ t: (baseMs + 25 * 60_000) / 1000, o: 89, h: 210, l: 89, c: 205 });
  } else if (opts.postExitPeakR && opts.postExitPeakR > opts.actualR) {
    const peakPrice = entryPrice + opts.postExitPeakR * 10;
    candles.push({ t: (baseMs + 20 * 60_000) / 1000, o: exitPrice, h: entryPrice + 30, l: 103, c: entryPrice + 28 });
    candles.push({ t: (baseMs + 25 * 60_000) / 1000, o: entryPrice + 28, h: peakPrice, l: entryPrice + 25, c: peakPrice - 2 });
  }

  return {
    id,
    symbol: 'NIFTY',
    direction: 'LONG',
    date: `2026-01-${String(1 + dayOffset).padStart(2, '0')}`,
    currency: opts.currency || 'INR',
    netPnL: opts.actualR * 1000,
    realizedR: opts.actualR,
    initialRiskAmount: 1000,
    entryPrice,
    exitPrice,
    initialStopLoss,
    tickSize: 0.05,
    entryTimeMs: baseMs,
    exitTimeMs: baseMs + 10 * 60_000,
    candles,
    candleResolution: '5',
  };
}

describe('Auto-Execution High-RR Replay & Multi-Scenario Optimizer', () => {
  it('replays 1:5 and 1:10 final targets using post-exit continuation candles', () => {
    const trade = makeRunnerTrade('t_runner', 0, {
      actualR: 1.0,
      postExitPeakR: 10.5,
    });

    const res5 = simulateAutoExecutionRules([trade], {
      finalTargetEnabled: true,
      finalTargetR: 5,
      allowPostExitCandles: true,
      slippageRPerFill: 0.02,
      t1ExitRatio: 0,
    });
    expect(res5.simulatedTotalR).toBeCloseTo(4.98, 2);
    expect(res5.topImpactedTrades[0].triggeredRules.some((r) => r.includes('1:5'))).toBe(true);

    const res10 = simulateAutoExecutionRules([trade], {
      finalTargetEnabled: true,
      finalTargetR: 10,
      allowPostExitCandles: true,
      slippageRPerFill: 0.02,
      t1ExitRatio: 0,
    });
    expect(res10.simulatedTotalR).toBeCloseTo(9.98, 2);
    expect(res10.topImpactedTrades[0].triggeredRules.some((r) => r.includes('1:10'))).toBe(true);
  });

  it('enforces conservative original -1R initial SL BEFORE hitting 1:10 during post-exit continuation', () => {
    const trade = makeRunnerTrade('t_sl_first', 1, {
      actualR: 1.0,
      postExitHitsSlFirst: true,
    });

    const res = simulateAutoExecutionRules([trade], {
      finalTargetEnabled: true,
      finalTargetR: 10,
      allowPostExitCandles: true,
      slippageRPerFill: 0.02,
      t1ExitRatio: 0,
    });

    // Must stop out at -1R - 0.02R = -1.02R instead of claiming the later 1:10 candle!
    expect(res.simulatedTotalR).toBeCloseTo(-1.02, 2);
    expect(res.topImpactedTrades[0].triggeredRules.some((r) => r.includes('Initial SL hit'))).toBe(true);
  });

  it('scans all 8 scenario families & 1:1 -> 1:10 RR tiers and identifies exact Max Profit + 70/30 Robust Edge', () => {
    const catalog = buildOptimizerScenarioCatalog({ includeHighRrScenarios: true });
    expect(catalog.length).toBeGreaterThanOrEqual(110);

    // Create 10 chronological trades where holding for 1:5 / 1:10 beats early +1R exits in BOTH first 70% and last 30%
    const trades: SimulationHistoricalTrade[] = Array.from({ length: 10 }, (_, idx) =>
      makeRunnerTrade(`t_${idx}`, idx, {
        actualR: idx % 3 === 0 ? -0.5 : 1.0,
        postExitPeakR: idx % 3 === 0 ? 0.4 : idx % 2 === 0 ? 10.5 : 5.5,
      })
    );

    const progressEvents: number[] = [];
    const opt = optimizeAutoExecutionRules(
      trades,
      {
        objective: 'BEST_EDGE',
        includeHighRrScenarios: true,
        allowPostExitCandles: true,
        slippageRPerFill: 0.02,
      },
      (ev) => progressEvents.push(ev.completed)
    );

    expect(progressEvents.length).toBe(catalog.length);
    expect(opt.tradesEvaluated).toBe(10);
    expect(opt.totalScenariosTested).toBeGreaterThanOrEqual(100);
    expect(opt.categoryBest.length).toBe(8);

    // Every RR tier including 1:5, 1:7, 1:10 must be present in rrTierMatrix
    const rrLabels = opt.rrTierMatrix.map((t) => t.rrLabel);
    expect(rrLabels).toContain('1:1');
    expect(rrLabels).toContain('1:2');
    expect(rrLabels).toContain('1:3');
    expect(rrLabels).toContain('1:5');
    expect(rrLabels).toContain('1:7');
    expect(rrLabels).toContain('1:10');

    // Max profit scenario must clearly beat actual baseline and pass walk-forward robustness
    expect(opt.maxProfitScenario.simulatedTotalR).toBeGreaterThan(opt.actualBaseline.simulatedTotalR);
    expect(opt.bestHighRrScenario).not.toBeNull();
    expect(opt.bestHighRrScenario!.simulatedTotalR).toBeGreaterThan(opt.actualBaseline.simulatedTotalR);
    expect(opt.robustEdgeCount).toBeGreaterThan(0);
    expect(opt.maxProfitScenario.byCurrency[0].currency).toBe('INR');
  });

  it('ranks single-currency Max Profit by real money P&L and never marks a money-losing scenario as beatsActual', () => {
    // Trade 1: small risk ($10), actually exited at +1R ($10), peaked at +10.5R in-trade
    // Trade 2: large risk ($100), actually exited at +4R ($400), peaked at +4.5R in-trade
    const base1 = Date.UTC(2026, 0, 1, 9, 15, 0);
    const tSmall: SimulationHistoricalTrade = {
      id: 't_small',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-01-01',
      currency: 'USD',
      netPnL: 10,
      realizedR: 1.0,
      initialRiskAmount: 10,
      entryPrice: 100,
      exitPrice: 110,
      initialStopLoss: 90,
      tickSize: 0.05,
      entryTimeMs: base1,
      exitTimeMs: base1 + 15 * 60_000,
      candles: [
        { t: base1 / 1000, o: 100, h: 112, l: 98, c: 110 },
        { t: (base1 + 5 * 60_000) / 1000, o: 110, h: 205, l: 108, c: 200 },
        { t: (base1 + 10 * 60_000) / 1000, o: 200, h: 200, l: 109, c: 110 },
      ],
      candleResolution: '5',
    };

    const base2 = Date.UTC(2026, 0, 2, 9, 15, 0);
    const tLarge: SimulationHistoricalTrade = {
      id: 't_large',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-01-02',
      currency: 'USD',
      netPnL: 400,
      realizedR: 4.0,
      initialRiskAmount: 100,
      entryPrice: 100,
      exitPrice: 140,
      initialStopLoss: 90,
      tickSize: 0.05,
      entryTimeMs: base2,
      exitTimeMs: base2 + 15 * 60_000,
      candles: [
        { t: base2 / 1000, o: 100, h: 115, l: 99, c: 114 },
        { t: (base2 + 5 * 60_000) / 1000, o: 114, h: 115, l: 100, c: 105 }, // pulls back to BE!
        { t: (base2 + 10 * 60_000) / 1000, o: 105, h: 145, l: 104, c: 140 },
      ],
      candleResolution: '5',
    };

    const opt = optimizeAutoExecutionRules([tSmall, tLarge], {
      objective: 'MAX_PROFIT',
      includeHighRrScenarios: true,
      allowPostExitCandles: false,
      slippageRPerFill: 0.02,
    });

    expect(opt.isSingleCurrency).toBe(true);
    expect(opt.primaryCurrency).toBe('USD');
    // Actual baseline = $410. Fixed 1:10 (No BE) catches $99.80 on tSmall and preserves $400 on tLarge = $499.80!
    expect(opt.maxProfitScenario.simulatedPrimaryPnL).toBeGreaterThan(490);
    expect(opt.maxProfitScenario.deltaPrimaryPnL).toBeGreaterThan(80);
    expect(opt.maxProfitScenario.beatsActual).toBe(true);
    // Any scenario that gets stopped at BE on tLarge loses ~$400 and MUST NOT be marked beatsActual!
    for (const sc of opt.allScenarios) {
      if ((sc.deltaPrimaryPnL ?? 0) <= 0) {
        expect(sc.beatsActual).toBe(false);
      }
    }
  });

  it('infers exact Forex tick size on EURUSD, guarantees zero rounding drift on unchanged trades, and computes Symbol/Direction/Date drill-downs', () => {
    const base = Date.UTC(2026, 0, 5, 13, 0, 0);
    const eurTrade: SimulationHistoricalTrade = {
      id: 'fx_eur',
      symbol: 'EURUSD',
      direction: 'LONG',
      date: '2026-01-05',
      currency: 'USD',
      netPnL: 84.47,
      realizedR: 4.17, // slightly rounded vs 84.47/20 = 4.2235
      initialRiskAmount: 20,
      entryPrice: 1.085,
      exitPrice: 1.0934,
      initialStopLoss: 1.083, // 0.0020 risk distance
      tickSize: undefined, // missing tickSize -> MUST infer 0.0001, NOT 0.05!
      entryTimeMs: base,
      exitTimeMs: base + 15 * 60_000,
      candles: [
        { t: base / 1000, o: 1.085, h: 1.0875, l: 1.0845, c: 1.0872 }, // hits +1.25R -> arms Auto-BE @ 1.0852 (NOT 1.1850!)
        { t: (base + 5 * 60_000) / 1000, o: 1.0872, h: 1.094, l: 1.0865, c: 1.0934 }, // stays above 1.0852 BE -> exits at actual!
      ],
      candleResolution: '5',
    };

    const res = simulateAutoExecutionRules([eurTrade], {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
      beCushionTicks: 2,
      t1ExitRatio: 0,
      slippageRPerFill: 0.02,
    });

    // Must NOT falsely stop out at BE (cushion is 0.0002 = 1.0852, well below candle low 1.0865)
    // And because trade is unchanged, deltaPnL MUST be identically 0.00!
    expect(res.topImpactedTrades[0].deltaPnL).toBe(0);
    expect(res.topImpactedTrades[0].simulatedPnL).toBe(84.47);
    expect(res.bySymbol.length).toBe(1);
    expect(res.bySymbol[0].key).toBe('EURUSD');
    expect(res.byDirection.length).toBe(1);
    expect(res.byDirection[0].key).toBe('LONG');
    expect(res.byDate.length).toBe(1);
    expect(res.byDate[0].key).toBe('2026-01-05');
  });

  it('detects 1-Trade Spikes and ranks broad multi-trade Consistent Profit rules ahead of single-trade flukes', () => {
    // 6 giveback trades across 6 different days where price reaches +1.6R then reverses to -0.8R (rescued by Auto-BE @ 1.0R!)
    // + 1 single monster outlier trade that reaches +12.5R then exits at +1.5R (ONLY Fixed 1:12 catches it; 1 trade!)
    const trades: SimulationHistoricalTrade[] = [];
    for (let i = 0; i < 6; i++) {
      const base = Date.UTC(2026, 0, 1 + i * 2, 10, 0, 0);
      trades.push({
        id: `gb_${i}`,
        symbol: 'CRUDEOILMINI',
        direction: 'LONG',
        date: `2026-01-${String(1 + i * 2).padStart(2, '0')}`,
        currency: 'INR',
        netPnL: -800,
        realizedR: -0.8,
        initialRiskAmount: 1000,
        entryPrice: 100,
        exitPrice: 92,
        initialStopLoss: 90,
        tickSize: 0.05,
        entryTimeMs: base,
        exitTimeMs: base + 15 * 60_000,
        candles: [
          { t: base / 1000, o: 100, h: 116, l: 99, c: 115 }, // hits +1.6R
          { t: (base + 5 * 60_000) / 1000, o: 115, h: 115, l: 91, c: 92 }, // reverses to -0.8R!
        ],
        candleResolution: '5',
      });
    }

    // Single monster outlier trade on Jan 15
    const baseOut = Date.UTC(2026, 0, 15, 10, 0, 0);
    trades.push({
      id: 'outlier_1',
      symbol: 'CRUDEOILMINI',
      direction: 'LONG',
      date: '2026-01-15',
      currency: 'INR',
      netPnL: 1500,
      realizedR: 1.5,
      initialRiskAmount: 1000,
      entryPrice: 100,
      exitPrice: 115,
      initialStopLoss: 90,
      tickSize: 0.05,
      entryTimeMs: baseOut,
      exitTimeMs: baseOut + 15 * 60_000,
      candles: [
        { t: baseOut / 1000, o: 100, h: 108, l: 99, c: 107 },
        { t: (baseOut + 5 * 60_000) / 1000, o: 107, h: 225, l: 106, c: 115 }, // 1-trade +12.5R spike!
      ],
      candleResolution: '5',
    });

    const opt = optimizeAutoExecutionRules(trades, {
      objective: 'CONSISTENT_PROFIT',
      includeHighRrScenarios: true,
      allowPostExitCandles: false,
      slippageRPerFill: 0.02,
    });

    // Fixed 1:12 (No BE) ONLY improved 1 trade -> MUST be tagged SINGLE_TRADE_SPIKE!
    const fixed12 = opt.allScenarios.find((s) => s.name === 'Fixed 1:12 Full Target (No BE)');
    expect(fixed12).toBeDefined();
    expect(fixed12!.consistency.isSingleTradeSpike).toBe(true);
    expect(fixed12!.consistency.badge).toBe('SINGLE_TRADE_SPIKE');
    expect(fixed12!.consistency.top1ContributionPercent).toBeGreaterThanOrEqual(95);

    // Best Consistent scenario MUST be a broad multi-trade rule (NOT a 1-trade spike!)
    expect(opt.consistentEdgeCount).toBeGreaterThan(0);
    expect(opt.bestConsistentScenario.consistency.isSingleTradeSpike).toBe(false);
    expect(opt.bestConsistentScenario.consistency.badge).toBe('CONSISTENT_EDGE');
    expect(opt.bestConsistentScenario.tradesImproved).toBeGreaterThanOrEqual(5);
    expect(opt.bestConsistentScenario.consistency.daysImproved).toBeGreaterThanOrEqual(5);
    expect(opt.bestConsistentScenario.consistency.bootstrapBeatActualPercent).toBeGreaterThanOrEqual(70);
    // And in CONSISTENT_PROFIT objective, rank #1 MUST NOT be a 1-trade spike!
    expect(opt.topScenarios[0].consistency.isSingleTradeSpike).toBe(false);
  });

  it('computes independent best-fit scenarios per symbol in bySymbolBest and filters cleanly by symbol', () => {
    const base = Date.UTC(2026, 0, 10, 9, 30, 0);
    // Symbol 1: CRUDEOILMINI — big runner (+6R peak, exited at +1.2R)
    const crudeTrades: SimulationHistoricalTrade[] = [0, 1].map((idx) => ({
      id: `crude_${idx}`,
      symbol: 'CRUDEOILMINI',
      direction: 'LONG',
      date: `2026-01-${10 + idx}`,
      currency: 'INR',
      netPnL: 1200,
      realizedR: 1.2,
      initialRiskAmount: 1000,
      entryPrice: 7000,
      exitPrice: 7060,
      initialStopLoss: 6950,
      tickSize: 1,
      entryTimeMs: base + idx * 86400_000,
      exitTimeMs: base + idx * 86400_000 + 20 * 60_000,
      candles: [
        { t: (base + idx * 86400_000) / 1000, o: 7000, h: 7310, l: 6990, c: 7300 },
        { t: (base + idx * 86400_000 + 5 * 60_000) / 1000, o: 7300, h: 7300, l: 7050, c: 7060 },
      ],
      candleResolution: '5',
    }));

    // Symbol 2: NIFTY — giveback scalps (+1.5R peak, reversed to -0.8R)
    const niftyTrades: SimulationHistoricalTrade[] = [0, 1].map((idx) => ({
      id: `nifty_${idx}`,
      symbol: 'NIFTY',
      direction: 'LONG',
      date: `2026-01-${12 + idx}`,
      currency: 'INR',
      netPnL: -800,
      realizedR: -0.8,
      initialRiskAmount: 1000,
      entryPrice: 100,
      exitPrice: 92,
      initialStopLoss: 90,
      tickSize: 0.05,
      entryTimeMs: base + (2 + idx) * 86400_000,
      exitTimeMs: base + (2 + idx) * 86400_000 + 20 * 60_000,
      candles: [
        { t: (base + (2 + idx) * 86400_000) / 1000, o: 100, h: 115, l: 99, c: 114 },
        { t: (base + (2 + idx) * 86400_000 + 5 * 60_000) / 1000, o: 114, h: 114, l: 91, c: 92 },
      ],
      candleResolution: '5',
    }));

    const combined = optimizeAutoExecutionRules([...crudeTrades, ...niftyTrades], {
      objective: 'CONSISTENT_PROFIT',
      includeHighRrScenarios: true,
    });
    expect(combined.bySymbolBest.length).toBe(2);
    const crudeBest = combined.bySymbolBest.find((s) => s.symbol === 'CRUDEOILMINI');
    const niftyBest = combined.bySymbolBest.find((s) => s.symbol === 'NIFTY');
    expect(crudeBest?.tradesCount).toBe(2);
    expect(niftyBest?.tradesCount).toBe(2);
    expect(crudeBest?.maxProfitScenario.simulatedTotalR).toBeGreaterThan(crudeBest!.actualTotalR);
    expect(niftyBest?.maxProfitScenario.simulatedTotalR).toBeGreaterThan(niftyBest!.actualTotalR);

    // Filter strictly to NIFTY only
    const niftyOnly = optimizeAutoExecutionRules([...crudeTrades, ...niftyTrades], {
      symbol: 'NIFTY',
      objective: 'CONSISTENT_PROFIT',
    });
    expect(niftyOnly.tradesEvaluated).toBe(2);
    expect(niftyOnly.symbolFilter).toBe('NIFTY');
  });

  it('computes per-scenario periodTelemetry, freshness badges, bestByPeriod (month/week/day), and exact sum reconciliation', () => {
    const dates = [
      '2026-10-15',
      '2026-10-22',
      '2026-11-05',
      '2026-11-18',
      '2026-12-03',
      '2026-12-09',
      '2026-12-11',
      '2026-12-13',
    ];
    const trades: SimulationHistoricalTrade[] = dates.map((d, idx) => {
      const t0 = Date.parse(`${d}T10:00:00Z`);
      return {
        id: `mp_${idx}`,
        symbol: 'XAUUSD',
        direction: 'LONG',
        date: d,
        currency: 'USD',
        netPnL: -50,
        realizedR: -0.5,
        initialRiskAmount: 100,
        entryPrice: 2600,
        exitPrice: 2595,
        initialStopLoss: 2590, // 1R = 10
        tickSize: 0.1,
        entryTimeMs: t0,
        exitTimeMs: t0 + 15 * 60_000,
        candles: [
          { t: t0 / 1000, o: 2600, h: 2622, l: 2599, c: 2620 }, // +2.2R peak
          { t: (t0 + 5 * 60_000) / 1000, o: 2620, h: 2620, l: 2594, c: 2595 }, // reversed to -0.5R
        ],
        candleResolution: '5',
      };
    });

    const opt = optimizeAutoExecutionRules(trades, {
      objective: 'RECENT_CONSISTENT',
      includeHighRrScenarios: false,
    });

    const winner = opt.topScenarios[0];
    expect(winner.periodTelemetry).toBeDefined();
    expect(winner.periodTelemetry!.freshness).toBe('HOT_NOW');
    expect(winner.periodTelemetry!.monthsEvaluated).toBe(3); // Oct, Nov, Dec
    expect(winner.periodTelemetry!.monthsImproved).toBe(3);
    expect(winner.periodTelemetry!.redDaysTurnedGreen).toBeGreaterThanOrEqual(6);
    expect(winner.periodTelemetry!.recentWindows.some((w) => w.windowKey === '7D' && w.beatsActual)).toBe(true);

    // Cross-scenario Best-By-Period matrix
    expect(opt.bestByPeriod?.byMonth.length).toBe(3);
    expect(opt.bestByPeriod?.byWeek.length).toBeGreaterThanOrEqual(5);
    expect(opt.bestByPeriod?.byDay.length).toBe(8);

    // Zero-drift exact reconciliation: Sum(byMonth) === Overall Total
    const sumMonthActual = opt.bestByPeriod!.byMonth.reduce(
      (s, m) => s + (m.actualByCurrency[0]?.actualNetPnL ?? 0),
      0
    );
    expect(sumMonthActual).toBeCloseTo(-400, 2);
  });

  it('always computes all-in Net P&L including exact per-order Indian statutory charges on partial executions', () => {
    // NIFTY Options LONG: Entry 100, SL 90 (1R = 10 pts), Qty 100 -> 1R Risk = ₹1,000
    // Actual exit at 130 (+3R gross = ₹3,000), minus exact Indian statutory charges
    const baseMs = Date.UTC(2026, 4, 10, 4, 0, 0);
    const actualCharges = calculateIndianCharges({
      direction: 'LONG',
      assetClass: 'OPTIONS',
      marketSegment: 'NSE_FNO',
      exchange: 'NSE',
      symbol: 'NIFTY26MAY25000CE',
      holdingType: 'INTRADAY',
      entryPrice: 100,
      exitPrice: 130,
      quantity: 100,
      contractMultiplier: 1,
      brokerFlatFeePerLeg: 20,
      broker: 'FYERS',
      currency: 'INR',
      tradeDate: '2026-05-10',
    }).totalCosts;

    const actualGrossPnL = 3000;
    const actualNetPnL = Number((actualGrossPnL - actualCharges).toFixed(2));

    const trade: SimulationHistoricalTrade = {
      id: 'inr-partial-1',
      symbol: 'NIFTY26MAY25000CE',
      direction: 'LONG',
      date: '2026-05-10',
      currency: 'INR',
      grossPnL: actualGrossPnL,
      totalCosts: actualCharges,
      netPnL: actualNetPnL,
      initialRiskAmount: 1000,
      quantity: 100,
      contractMultiplier: 1,
      assetClass: 'OPTIONS',
      marketSegment: 'NSE_FNO',
      exchange: 'NSE',
      holdingType: 'INTRADAY',
      feeModelKey: 'INDIA_STATUTORY',
      broker: 'FYERS',
      brokerFlatFeePerLeg: 20,
      entryPrice: 100,
      exitPrice: 130,
      initialStopLoss: 90,
      tickSize: 0.05,
      entryTimeMs: baseMs,
      exitTimeMs: baseMs + 15 * 60_000,
      candles: [
        { t: baseMs / 1000, o: 100, h: 105, l: 98, c: 104 },
        { t: (baseMs + 5 * 60_000) / 1000, o: 104, h: 112, l: 103, c: 111 }, // hits +1R (110)
        { t: (baseMs + 10 * 60_000) / 1000, o: 111, h: 122, l: 110, c: 121 }, // hits +2R (120)
        { t: (baseMs + 15 * 60_000) / 1000, o: 121, h: 131, l: 120, c: 130 }, // hits +3R (130)
      ],
    };

    // 1. Full Exit @ 1:3 (exact same exit price 130, 0 slippage): Net P&L MUST equal Actual Net P&L (ZERO phantom profit!)
    const fullExit = simulateAutoExecutionRules([trade], {
      finalTargetEnabled: true,
      finalTargetR: 3.0,
      t1ExitRatio: 0,
      slippageRPerFill: 0,
    });
    const fullRow = fullExit.topImpactedTrades[0];
    expect(fullRow.simulatedGrossPnL).toBeCloseTo(3000, 2);
    expect(fullRow.simulatedTotalCosts).toBeCloseTo(actualCharges, 1);
    expect(fullRow.simulatedPnL).toBeCloseTo(actualNetPnL, 1);
    expect(Math.abs(fullRow.deltaPnL)).toBeLessThan(0.5);
    expect(fullRow.exitOrdersCount).toBe(1);

    // 2. Partial 3-Leg Exit (50% @ +1R, 25% @ +2R, 25% @ +3R, 0 slippage):
    //    Gross = 0.5*1000 + 0.25*2000 + 0.25*3000 = ₹1,750
    //    Costs MUST include 1 entry order + 3 separate exit orders (2 extra ₹20+18% GST = ~₹47.20 extra brokerage+GST!)
    const partial = simulateAutoExecutionRules([trade], {
      t1MultipleR: 1.0,
      t1ExitRatio: 0.5,
      t1MoveSlToBe: true,
      t2Enabled: true,
      t2MultipleR: 2.0,
      t2ExitRatio: 0.25,
      finalTargetEnabled: true,
      finalTargetR: 3.0,
      slippageRPerFill: 0,
    });
    const pRow = partial.topImpactedTrades[0];
    expect(pRow.exitOrdersCount).toBe(3);
    expect(pRow.simulatedGrossPnL).toBeCloseTo(1750, 2);
    // 2 extra ₹20 exit orders + 18% GST = ₹47.20 higher than a single exit (minus small STT diff on lower exit prices)
    expect(pRow.simulatedTotalCosts!).toBeGreaterThan(actualCharges + 40);
    expect(pRow.simulatedPnL).toBeCloseTo(1750 - pRow.simulatedTotalCosts!, 2);
    // Tranche-by-tranche reconciliation: Sum(tranche.netPnL) === simulatedPnL
    const sumTrancheNet = pRow.tranches.reduce((s, tr) => s + (tr.netPnL ?? 0), 0);
    const sumTrancheCosts = pRow.tranches.reduce((s, tr) => s + (tr.costMoney ?? 0), 0);
    expect(sumTrancheCosts).toBeCloseTo(pRow.simulatedTotalCosts!, 1);
    expect(sumTrancheNet).toBeCloseTo(pRow.simulatedPnL, 1);
    // Per-currency summary includes all-in cost totals
    expect(partial.byCurrency[0].actualTotalCosts).toBeCloseTo(actualCharges, 1);
    expect(partial.byCurrency[0].simulatedTotalCosts).toBeCloseTo(pRow.simulatedTotalCosts!, 1);
    expect(partial.byCurrency[0].simulatedNetPnL).toBeCloseTo(pRow.simulatedPnL, 2);
  });

  it('deducts Forex/Prop commissions & swaps cleanly on partial exits without double-counting runner costs', () => {
    // XAUUSD LONG: Entry 2500, SL 2490 (1R = 10 pts), 1R Risk = $100
    // Actual exit at 2530 (+3R gross = $300), recorded commission+swap = $14.50 -> Actual Net = $285.50
    const baseMs = Date.UTC(2026, 4, 12, 13, 0, 0);
    const trade: SimulationHistoricalTrade = {
      id: 'fx-partial-1',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-05-12',
      currency: 'USD',
      grossPnL: 300,
      totalCosts: 14.5,
      netPnL: 285.5,
      initialRiskAmount: 100,
      quantity: 0.1,
      contractMultiplier: 100,
      assetClass: 'COMMODITY',
      feeModelKey: 'FOREX_COMMISSION',
      broker: 'The5ers',
      entryPrice: 2500,
      exitPrice: 2530,
      initialStopLoss: 2490,
      tickSize: 0.01,
      entryTimeMs: baseMs,
      exitTimeMs: baseMs + 10 * 60_000,
      candles: [
        { t: baseMs / 1000, o: 2500, h: 2512, l: 2498, c: 2511 }, // hits +1R (2510)
        { t: (baseMs + 5 * 60_000) / 1000, o: 2511, h: 2531, l: 2510, c: 2530 }, // actual exit 2530 (+3R gross)
      ],
    };

    // Partial T1 50% @ +1R + Remaining 50% exits at Actual Exit (+3R gross, NOT double-deducted net R!)
    // Gross = 0.5*$100 + 0.5*$300 = $200.00; All-in costs = $14.50 -> Simulated Net = $185.50
    const res = simulateAutoExecutionRules([trade], {
      t1MultipleR: 1.0,
      t1ExitRatio: 0.5,
      t1MoveSlToBe: false,
      slippageRPerFill: 0,
    });
    const row = res.topImpactedTrades[0];
    expect(row.simulatedGrossPnL).toBeCloseTo(200, 2);
    expect(row.simulatedTotalCosts).toBeCloseTo(14.5, 2);
    expect(row.simulatedPnL).toBeCloseTo(185.5, 2);
    expect(row.deltaPnL).toBeCloseTo(-100, 2); // $185.50 - $285.50 = -$100.00 exact!
  });

  it('runQuantRiskLab evaluates Daily Tilt Lock & Loss-Streak guards in true chronological order (>250 trades)', () => {
    // Build 260 trades: first 256 are small +0.2R winners on separate days,
    // and the final day has 4 trades: -1R, -1R (hits -2R Daily Tilt Lock!), -1R (must be skipped!), -1R (must be skipped!)
    const trades: SimulationHistoricalTrade[] = [];
    const baseMs = Date.UTC(2025, 0, 1, 9, 15, 0);
    for (let i = 0; i < 256; i++) {
      const tMs = baseMs + i * 86400_000;
      const dateStr = new Date(tMs).toISOString().slice(0, 10);
      trades.push({
        id: `chron-${i}`,
        symbol: 'NIFTY',
        direction: 'LONG',
        date: dateStr,
        currency: 'INR',
        netPnL: 200,
        initialRiskAmount: 1000,
        entryPrice: 100,
        exitPrice: 102,
        initialStopLoss: 90,
        entryTimeMs: tMs,
        exitTimeMs: tMs + 5 * 60_000,
      });
    }
    const tiltDayMs = baseMs + 260 * 86400_000;
    const tiltDate = new Date(tiltDayMs).toISOString().slice(0, 10);
    for (let k = 0; k < 4; k++) {
      const tMs = tiltDayMs + k * 15 * 60_000;
      trades.push({
        id: `tilt-${k}`,
        symbol: 'NIFTY',
        direction: 'LONG',
        date: tiltDate,
        currency: 'INR',
        netPnL: -1000,
        initialRiskAmount: 1000,
        entryPrice: 100,
        exitPrice: 90,
        initialStopLoss: 90,
        entryTimeMs: tMs,
        exitTimeMs: tMs + 5 * 60_000,
      });
    }

    const lab = runQuantRiskLab(trades, { t1ExitRatio: 0 });
    expect(lab.tradesEvaluated).toBe(260);
    const noneGuard = lab.sizingGuards.find((g) => g.id === 'NONE')!;
    const daily2r = lab.sizingGuards.find((g) => g.id === 'DAILY_2R')!;
    const streakHalf = lab.sizingGuards.find((g) => g.id === 'STREAK_HALF')!;

    // All 260 trades evaluated (no 250-trade truncation!)
    expect(noneGuard.tradesTaken).toBe(260);
    // Daily -2R lock skips the 3rd & 4th losses on the tilt day (saving +2.0R)
    expect(daily2r.tradesSkippedByGuard).toBe(2);
    expect(daily2r.tradesTaken).toBe(258);
    expect(daily2r.simulatedTotalR).toBeCloseTo(noneGuard.simulatedTotalR + 2.0, 2);
    // Streak half-size halves the 3rd & 4th consecutive losses (saving +1.0R)
    expect(streakHalf.simulatedTotalR).toBeCloseTo(noneGuard.simulatedTotalR + 1.0, 2);
  });

  it('eliminates lookahead bias in classifyMarketRegime by preferring pre-entry candles', () => {
    const entryMs = Date.UTC(2026, 4, 15, 10, 0, 0);
    const trade: SimulationHistoricalTrade = {
      id: 'regime-pre-1',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-05-15',
      currency: 'USD',
      netPnL: 300,
      initialRiskAmount: 100,
      entryPrice: 2500,
      exitPrice: 2530,
      initialStopLoss: 2490,
      entryTimeMs: entryMs,
      // Pre-entry candles are flat/choppy consolidation (netMove ~ 0), while in-trade candles trend strongly up
      preEntryCandles: [
        { t: (entryMs - 20 * 60_000) / 1000, o: 2500, h: 2503, l: 2497, c: 2501 },
        { t: (entryMs - 15 * 60_000) / 1000, o: 2501, h: 2504, l: 2498, c: 2499 },
        { t: (entryMs - 10 * 60_000) / 1000, o: 2499, h: 2502, l: 2497, c: 2500 },
        { t: (entryMs - 5 * 60_000) / 1000, o: 2500, h: 2503, l: 2498, c: 2500 },
      ],
      candles: [
        { t: entryMs / 1000, o: 2500, h: 2510, l: 2499, c: 2509 },
        { t: (entryMs + 5 * 60_000) / 1000, o: 2509, h: 2520, l: 2508, c: 2519 },
        { t: (entryMs + 10 * 60_000) / 1000, o: 2519, h: 2532, l: 2518, c: 2530 },
      ],
    };

    expect(classifyMarketRegime(trade)).toBe('CONSOLIDATION');
  });

  it('replays SWING_CANDLE trail, ATR_CHANDELIER trail, Risk-Free Pyramiding, Weekend Gap Shield, and asymmetric slippage', () => {
    // Friday 20:40 UTC -> 20:55 UTC (triggers Weekend Gap Shield at 20:45+ UTC)
    const friStartMs = Date.UTC(2026, 4, 15, 20, 30, 0); // 2026-05-15 is a Friday!
    const trade: SimulationHistoricalTrade = {
      id: 'adv-rules-1',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-05-15',
      currency: 'USD',
      netPnL: 100,
      initialRiskAmount: 100,
      entryPrice: 100,
      exitPrice: 110,
      initialStopLoss: 90, // 1R = 10 pts
      tickSize: 0.05,
      entryTimeMs: friStartMs,
      exitTimeMs: friStartMs + 25 * 60_000,
      candles: [
        { t: friStartMs / 1000, o: 100, h: 112, l: 99, c: 111 }, // +1.2R (arms BE @ 1R)
        { t: (friStartMs + 5 * 60_000) / 1000, o: 111, h: 122, l: 110, c: 121 }, // +2.2R (arms Pyramid @ 1.5R + Trail @ 1.5R)
        { t: (friStartMs + 10 * 60_000) / 1000, o: 121, h: 135, l: 120, c: 134 }, // +3.5R
        { t: (friStartMs + 15 * 60_000) / 1000, o: 134, h: 135, l: 118, c: 119 }, // pullback hits swing/ATR trail or Friday 20:45 UTC
        { t: (friStartMs + 20 * 60_000) / 1000, o: 119, h: 120, l: 109, c: 110 }, // actual exit
      ],
    };

    // 1. SWING_CANDLE trail locks above +1R and exits on bar 3 pullback instead of giving back to +1R
    const swingRes = simulateAutoExecutionRules([trade], {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
      t1ExitRatio: 0,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 1.5,
      dynamicTrailType: 'SWING_CANDLE',
      swingLookbackBars: 2,
      stopSlippageR: 0,
      limitSlippageR: 0,
    });
    expect(swingRes.topImpactedTrades[0].triggeredRules.some((r) => r.includes('Swing-2 Trail SL'))).toBe(true);
    expect(swingRes.simulatedTotalR).toBeGreaterThan(1.0);

    // 2. ATR_CHANDELIER trail triggers cleanly
    const atrRes = simulateAutoExecutionRules([trade], {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
      t1ExitRatio: 0,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 1.5,
      dynamicTrailType: 'ATR_CHANDELIER',
      atrTrailMultiplier: 1.5,
      stopSlippageR: 0,
      limitSlippageR: 0,
    });
    expect(atrRes.topImpactedTrades[0].triggeredRules.some((r) => r.includes('ATR 1.5x Chandelier SL'))).toBe(true);
    expect(atrRes.simulatedTotalR).toBeGreaterThan(1.0);

    // 3. Risk-Free Pyramiding (+50% @ 1.5R) with Target 1:3 increases total R above 3.0R!
    const pyrRes = simulateAutoExecutionRules([trade], {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
      t1ExitRatio: 0,
      scaleInEnabled: true,
      scaleInTriggerR: 1.5,
      scaleInSizePercent: 50,
      finalTargetEnabled: true,
      finalTargetR: 3.0,
      limitSlippageR: 0,
      stopSlippageR: 0.05,
    });
    expect(pyrRes.topImpactedTrades[0].triggeredRules.some((r) => r.includes('Risk-Free Pyramid'))).toBe(true);
    // 100% * 3.0R + 50% * (3.0R - 1.5R) = 3.75R with 0 limit slippage!
    expect(pyrRes.simulatedTotalR).toBeCloseTo(3.75, 2);

    // 4. Weekend Gap Shield flattens on Friday 20:45 UTC bar
    const wgRes = simulateAutoExecutionRules([trade], {
      t1ExitRatio: 0,
      weekendGapShieldEnabled: true,
      stopSlippageR: 0,
    });
    expect(wgRes.topImpactedTrades[0].triggeredRules.some((r) => r.includes('Weekend Gap Shield'))).toBe(true);
    expect(wgRes.simulatedTotalR).toBeCloseTo(1.9, 1);

    // 5. Asymmetric slippage: limit TP (0R) vs stop-out (0.05R)
    const asymRes = simulateAutoExecutionRules([trade], {
      t1ExitRatio: 0,
      finalTargetEnabled: true,
      finalTargetR: 2.0,
      limitSlippageR: 0,
      stopSlippageR: 0.08,
    });
    expect(asymRes.simulatedTotalR).toBeCloseTo(2.0, 2);
    expect(asymRes.totalFrictionR).toBe(0);
  });

  it('rejects corrupted OHLC snapshots (>2.5% basis gap) and computes byStrategyBest + 3-fold walk-forward + local refinement', () => {
    // 1. Corrupted snapshot rejection (>2.5% off entryPrice)
    const baseMs = Date.UTC(2026, 4, 1, 9, 15, 0);
    const corruptTrade: SimulationHistoricalTrade = {
      id: 'corrupt-1',
      symbol: 'XAUUSD',
      direction: 'LONG',
      date: '2026-05-01',
      currency: 'USD',
      netPnL: -100,
      initialRiskAmount: 100,
      entryPrice: 2500,
      exitPrice: 2490,
      initialStopLoss: 2490,
      entryTimeMs: baseMs,
      exitTimeMs: baseMs + 10 * 60_000,
      candles: [
        // 10% off real entry price -> MUST be rejected with 0 delta!
        { t: baseMs / 1000, o: 2800, h: 2850, l: 2790, c: 2840 },
      ],
    };
    const corruptRes = simulateAutoExecutionRules([corruptTrade], {
      finalTargetEnabled: true,
      finalTargetR: 2.0,
      t1ExitRatio: 0,
    });
    expect(corruptRes.topImpactedTrades[0].deltaR).toBe(0);
    expect(corruptRes.topImpactedTrades[0].triggeredRules[0]).toContain('rejected');

    // 2. 28 trades across 2 strategies -> triggers 3-fold walk-forward, Stage-2 local refinement, and byStrategyBest
    const stratTrades: SimulationHistoricalTrade[] = [];
    for (let i = 0; i < 28; i++) {
      const tr = makeRunnerTrade(`st-${i}`, i, { actualR: -0.5, postExitPeakR: 4.5, currency: 'USD' });
      tr.strategyName = i % 2 === 0 ? 'ORB Breakout' : 'Mean Reversion';
      stratTrades.push(tr);
    }

    const opt = optimizeAutoExecutionRules(stratTrades, {
      objective: 'CONSISTENT_PROFIT',
      includeHighRrScenarios: false,
      allowPostExitCandles: true,
      enableLocalRefinement: true,
    });

    expect(opt.byStrategyBest?.length).toBe(2);
    expect(opt.byStrategyBest?.map((s) => s.strategyName).sort()).toEqual(['Mean Reversion', 'ORB Breakout']);
    expect(opt.topScenarios[0].walkForwardWindowsTotal).toBe(3);
    expect(opt.allScenarios.some((s) => s.isLocallyRefined === true)).toBe(true);
  });
});
