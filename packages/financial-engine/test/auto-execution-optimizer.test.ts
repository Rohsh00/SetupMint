import { describe, expect, it } from 'vitest';
import {
  buildOptimizerScenarioCatalog,
  optimizeAutoExecutionRules,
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
});
