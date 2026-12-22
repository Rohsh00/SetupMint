import { describe, it, expect } from 'vitest';
import {
  computeAtrFromCandles,
  computePercentileFromSamples,
  evaluateDynamicTrailingStop,
  evaluateEquityKillSwitch,
  evaluateNakedPositionRescueSL,
  evaluateRiskFreeScaleIn,
  evaluateStagnationTimeStop,
  evaluateWeekendGapShield,
  shouldReanchorAutoInitialStop,
  simulateAutoExecutionRules,
} from '../src/auto-execution-engine.js';

describe('Auto-Execution Financial Engine', () => {
  it('1. Auto-BE & Step-R dynamic trailing strictly tighten SL and never widen it', () => {
    // Auto-BE on LONG at +1.0R
    const beEval = evaluateDynamicTrailingStop({
      direction: 'LONG',
      entryPrice: 100,
      currentLtp: 110,
      initialStopLoss: 90,
      currentStopLoss: 90,
      currentR: 1.0,
      tickSize: 0.1,
      beCushionTicks: 2,
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
    });
    expect(beEval.shouldModifySl).toBe(true);
    expect(beEval.triggerType).toBe('AUTO_BREAKEVEN');
    expect(beEval.newStopLoss).toBe(100.2);

    // Step-R trail at +2.2R with 0.5R step -> locks +1.5R (115.0)
    const stepEval = evaluateDynamicTrailingStop({
      direction: 'LONG',
      entryPrice: 100,
      currentLtp: 122,
      initialStopLoss: 90,
      currentStopLoss: 100.2,
      currentR: 2.2,
      tickSize: 0.1,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 1.5,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 0.5,
    });
    expect(stepEval.shouldModifySl).toBe(true);
    expect(stepEval.triggerType).toBe('DYNAMIC_STEP_R');
    expect(stepEval.newStopLoss).toBe(115);

    // Never widens if current SL is already tighter (e.g. 117 > 115)
    const noWiden = evaluateDynamicTrailingStop({
      direction: 'LONG',
      entryPrice: 100,
      currentLtp: 122,
      initialStopLoss: 90,
      currentStopLoss: 117,
      currentR: 2.2,
      tickSize: 0.1,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 1.5,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 0.5,
    });
    expect(noWiden.shouldModifySl).toBe(false);
  });

  it('2. Equity Kill-Switch triggers Daily Loss Auto-Flatten and Green-Day Profit Lock', () => {
    const lossKill = evaluateEquityKillSwitch({
      currency: 'USD',
      todayRealizedPnL: -200,
      todayFloatingPnL: -260,
      dailyLossLimit: 500,
      equityKillSwitchEnabled: true,
      dailyLossAutoFlattenPercent: 90,
    });
    expect(lossKill.triggered).toBe(true);
    expect(lossKill.action).toBe('FLATTEN_DAILY_LOSS');

    const greenLock = evaluateEquityKillSwitch({
      currency: 'INR',
      todayRealizedPnL: 8500,
      todayFloatingPnL: 2000,
      dailyProfitTargetLockEnabled: true,
      dailyProfitTargetAmount: 10000,
      dailyProfitTargetAction: 'LOCK_BE',
    });
    expect(greenLock.triggered).toBe(true);
    expect(greenLock.action).toBe('LOCK_BE_PROFIT_TARGET');
  });

  it('3. Naked Position Rescue SL attaches after grace period sized by account risk %', () => {
    const tooEarly = evaluateNakedPositionRescueSL({
      direction: 'LONG',
      entryPrice: 2650,
      currentLtp: 2648,
      quantity: 1,
      contractMultiplier: 100,
      accountBalance: 50000,
      tickSize: 0.1,
      ageSeconds: 20,
      graceSeconds: 45,
      riskPercent: 1,
    });
    expect(tooEarly.shouldAttachSl).toBe(false);

    const rescue = evaluateNakedPositionRescueSL({
      direction: 'LONG',
      entryPrice: 2650,
      currentLtp: 2648,
      quantity: 1,
      contractMultiplier: 100,
      accountBalance: 50000, // 1% = $500 -> 5 points on 100oz
      tickSize: 0.1,
      ageSeconds: 60,
      graceSeconds: 45,
      riskPercent: 1,
    });
    expect(rescue.shouldAttachSl).toBe(true);
    expect(rescue.rescueStopLoss).toBe(2645);
  });

  it('3b. Data-Adaptive Auto-SL supports instant 0s grace, Hybrid ATR+MAE blending, Max Risk % capping, and Fixed Points', () => {
    // Pure ATR calculation
    const atr = computeAtrFromCandles(
      [
        { high: 105, low: 95, close: 102 },
        { high: 108, low: 100, close: 106 },
        { high: 112, low: 104, close: 110 },
        { high: 115, low: 107, close: 112 },
      ],
      3
    );
    expect(atr).not.toBeNull();
    expect(atr!).toBeGreaterThan(7);

    // Pure percentile calculation
    const p80 = computePercentileFromSamples([2, 4, 6, 8, 10], 80);
    expect(p80).toBe(8.4);

    // Hybrid Adaptive with instant 0s grace:
    // atrDist = 4 * 1.5 = 6.0; histDist = 10 * 1.1 = 11.0
    // blend = 0.55 * 6 + 0.45 * 11 = 3.3 + 4.95 = 8.25 pts
    // maxRiskDist = (100000 * 1%) / (1 * 100) = 10 pts -> not capped
    const hybrid = evaluateNakedPositionRescueSL({
      direction: 'LONG',
      entryPrice: 2650,
      currentLtp: 2650,
      quantity: 1,
      contractMultiplier: 100,
      accountBalance: 100000,
      tickSize: 0.1,
      ageSeconds: 0,
      graceSeconds: 0,
      mode: 'HYBRID_ADAPTIVE',
      riskPercent: 1,
      atrValue: 4,
      atrMultiplier: 1.5,
      historicalMaePoints: 10,
      historicalSampleCount: 18,
    });
    expect(hybrid.shouldAttachSl).toBe(true);
    expect(hybrid.sourceUsed).toBe('HYBRID');
    expect(hybrid.wasRiskCapped).toBe(false);
    expect(hybrid.computedDistancePoints).toBe(8.25);
    expect(hybrid.rescueStopLoss).toBe(2641.7); // 2650 - 8.25 = 2641.75 -> floored to 0.1 tick for LONG

    // Risk % Cap kicks in when adaptive distance (8.25) > maxRiskDist (5.0 on $50k balance)
    const riskCapped = evaluateNakedPositionRescueSL({
      direction: 'SHORT',
      entryPrice: 2650,
      currentLtp: 2650,
      quantity: 1,
      contractMultiplier: 100,
      accountBalance: 50000, // 1% = $500 -> 5 pts max
      tickSize: 0.1,
      ageSeconds: 1,
      graceSeconds: 0,
      mode: 'HYBRID_ADAPTIVE',
      riskPercent: 1,
      atrValue: 4,
      atrMultiplier: 1.5,
      historicalMaePoints: 10,
    });
    expect(riskCapped.shouldAttachSl).toBe(true);
    expect(riskCapped.wasRiskCapped).toBe(true);
    expect(riskCapped.computedDistancePoints).toBe(5);
    expect(riskCapped.rescueStopLoss).toBe(2655);

    // Instrument-wise FIXED_POINTS ignores risk % and uses exact configured points
    const fixed = evaluateNakedPositionRescueSL({
      direction: 'LONG',
      entryPrice: 24500,
      currentLtp: 24500,
      quantity: 75,
      contractMultiplier: 1,
      accountBalance: 200000,
      tickSize: 0.05,
      ageSeconds: 0,
      graceSeconds: 0,
      mode: 'FIXED_POINTS',
      defaultPoints: 18,
      riskPercent: 1,
    });
    expect(fixed.shouldAttachSl).toBe(true);
    expect(fixed.sourceUsed).toBe('FIXED_POINTS');
    expect(fixed.rescueStopLoss).toBe(24482);
  });

  it('3c. Auto-SL Setup Calibration Re-Anchoring re-anchors once on risk-side setup SL and blocks BE/profit/late overwrites', () => {
    // 1. Valid first calibration on LONG (Auto-SL 2642 -> Setup SL 2638 within 3m)
    const ok = shouldReanchorAutoInitialStop({
      initialStopSource: 'AUTO_SL',
      direction: 'LONG',
      entryPrice: 2650,
      newStopLoss: 2638,
      existingInitialStopLoss: 2642,
      quantity: 1,
      contractMultiplier: 100,
      tradeAgeMinutes: 3,
      hasExecutedLadderOrBe: false,
    });
    expect(ok.shouldReanchor).toBe(true);
    expect(ok.newInitialStopLoss).toBe(2638);
    expect(ok.recalculatedRiskAmount).toBe(1200);

    // 2. Blocked once source flipped to BROKER_ORDERBOOK
    const secondMove = shouldReanchorAutoInitialStop({
      initialStopSource: 'BROKER_ORDERBOOK',
      direction: 'LONG',
      entryPrice: 2650,
      newStopLoss: 2630,
      existingInitialStopLoss: 2638,
      tradeAgeMinutes: 4,
    });
    expect(secondMove.shouldReanchor).toBe(false);

    // 3. Blocked if dragged to breakeven or profit (>= entryPrice for LONG)
    const beMove = shouldReanchorAutoInitialStop({
      initialStopSource: 'AUTO_SL',
      direction: 'LONG',
      entryPrice: 2650,
      newStopLoss: 2652,
      existingInitialStopLoss: 2642,
      tradeAgeMinutes: 2,
    });
    expect(beMove.shouldReanchor).toBe(false);

    // 4. Blocked after 15m setup window or after ladder step executed
    const lateMove = shouldReanchorAutoInitialStop({
      initialStopSource: 'AUTO_SL',
      direction: 'SHORT',
      entryPrice: 2650,
      newStopLoss: 2662,
      existingInitialStopLoss: 2658,
      tradeAgeMinutes: 20,
    });
    expect(lateMove.shouldReanchor).toBe(false);

    const postLadder = shouldReanchorAutoInitialStop({
      initialStopSource: 'AUTO_SL',
      direction: 'SHORT',
      entryPrice: 2650,
      newStopLoss: 2662,
      existingInitialStopLoss: 2658,
      tradeAgeMinutes: 2,
      hasExecutedLadderOrBe: true,
    });
    expect(postLadder.shouldReanchor).toBe(false);
  });

  it('4. Risk-Free Scale-In requires SL >= Entry and computes risk-free combined SL', () => {
    // Blocked if SL is still below entry
    const blocked = evaluateRiskFreeScaleIn({
      direction: 'LONG',
      entryPrice: 100,
      currentLtp: 115,
      currentStopLoss: 95,
      existingQuantity: 100,
      lotSize: 10,
      tickSize: 0.1,
      currentR: 1.5,
      scaleInTriggerR: 1.5,
      scaleInSizePercent: 25,
      scaleInCondition: 'AFTER_TRUE_BE',
    });
    expect(blocked.shouldScaleIn).toBe(false);

    // Allowed once SL >= Entry
    const allowed = evaluateRiskFreeScaleIn({
      direction: 'LONG',
      entryPrice: 100,
      currentLtp: 115,
      currentStopLoss: 100.5,
      existingQuantity: 100,
      lotSize: 10,
      tickSize: 0.1,
      currentR: 1.5,
      scaleInTriggerR: 1.5,
      scaleInSizePercent: 25,
      scaleInCondition: 'AFTER_TRUE_BE',
    });
    expect(allowed.shouldScaleIn).toBe(true);
    expect(allowed.addQuantity).toBe(20); // floor(25/10)*10
    // Avg entry = (100*100 + 20*115) / 120 = 102.5 + 0.2 cushion = 102.7
    expect(allowed.combinedBreakevenSl).toBe(102.7);
  });

  it('5. Stagnation Time-Stop & Friday Weekend Gap Shield fire accurately', () => {
    const stag = evaluateStagnationTimeStop({
      ageMinutes: 50,
      currentR: 0.1,
      peakR: 0.25,
      stagnationMinutes: 45,
      stagnationMaxMoveR: 0.3,
    });
    expect(stag.shouldExit).toBe(true);

    // Friday 20:50 UTC (10 mins before 21:00 UTC close)
    const friClose = evaluateWeekendGapShield(new Date('2026-12-11T20:50:00Z'), 15);
    expect(friClose.shouldFlatten).toBe(true);

    // Wednesday 20:50 UTC -> false
    const wed = evaluateWeekendGapShield(new Date('2026-12-09T20:50:00Z'), 15);
    expect(wed.shouldFlatten).toBe(false);
  });

  it('6. What-If Auto-Execution Simulator preserves per-currency isolation and rescues round-trip givebacks', () => {
    const sim = simulateAutoExecutionRules(
      [
        {
          id: 't1',
          symbol: 'CRUDEOILMINI',
          date: '2026-12-09',
          currency: 'INR',
          netPnL: -1242,
          realizedR: -0.25,
          initialRiskAmount: 5000,
          peakMfeR: 2.1, // Was up +2.1R, round-tripped to -0.25R!
        },
        {
          id: 't2',
          symbol: 'XAUUSD',
          date: '2026-12-09',
          currency: 'USD',
          netPnL: 300,
          realizedR: 1.5,
          initialRiskAmount: 200,
          peakMfeR: 1.8,
        },
      ],
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 1.0,
        t1MultipleR: 1.0,
        t1ExitRatio: 0.5,
        givebackAutoExitEnabled: true,
        givebackMinPeakR: 1.5,
        givebackMaxPercent: 35,
      }
    );

    expect(sim.tradesEvaluated).toBe(2);
    expect(sim.byCurrency.length).toBe(2); // INR and USD strictly isolated!
    const inr = sim.byCurrency.find((c) => c.currency === 'INR')!;
    expect(inr.simulatedNetPnL).toBeGreaterThan(0); // Rescued the -1242 INR round-trip into strong profit!
    expect(sim.tradesImproved).toBeGreaterThanOrEqual(1);
    expect(sim.mfeEstimatedCount).toBe(2);
    expect(sim.candleReplayedCount).toBe(0);
  });

  it('7. Candle-by-Candle Replay catches mid-trade Auto-BE stop-out on choppy winner (zero lookahead bias)', () => {
    const t0 = Date.parse('2026-12-10T10:00:00Z');
    const sim = simulateAutoExecutionRules(
      [
        {
          id: 'choppy-winner',
          symbol: 'XAUUSD',
          direction: 'LONG',
          date: '2026-12-10',
          currency: 'USD',
          netPnL: 600,
          realizedR: 3.0,
          initialRiskAmount: 200,
          entryPrice: 100,
          exitPrice: 130,
          initialStopLoss: 90,
          tickSize: 0.1,
          entryTimeMs: t0,
          exitTimeMs: t0 + 15 * 60_000,
          candleResolution: '5',
          candles: [
            // Bar 1: spikes to +1.1R (arms Auto-BE @ 100.2 for next bar)
            { t: t0 / 1000, o: 100, h: 111, l: 99, c: 108 },
            // Bar 2: pulls back to 99.5 BEFORE the big run -> MUST stop out Auto-BE runner!
            { t: (t0 + 5 * 60_000) / 1000, o: 108, h: 109, l: 99.5, c: 106 },
            // Bar 3: later rockets to 130 (+3R)
            { t: (t0 + 10 * 60_000) / 1000, o: 106, h: 130, l: 105, c: 130 },
          ],
        },
      ],
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 1.0,
        t1ExitRatio: 0, // no T1 partial, 100% runner to test pure Auto-BE stop-out
        slippageRPerFill: 0.02,
      }
    );

    expect(sim.candleReplayedCount).toBe(1);
    const row = sim.topImpactedTrades[0];
    expect(row.replayMethod).toBe('CANDLE_REPLAY');
    expect(row.candleResolution).toBe('5');
    expect(row.candleCount).toBe(3);
    // Stopped out on Bar 2 at BE (+0.02R) minus 0.02R slippage = 0.00R (NOT +3.0R!)
    expect(row.simulatedR).toBeCloseTo(0, 1);
    expect(row.deltaR).toBeLessThan(-2.5);
    expect(row.triggeredRules.some((r) => r.includes('Auto-BE SL hit'))).toBe(true);
  });

  it('8. Candle-by-Candle Replay accurately books T1 + Giveback Exit on SHORT round-trip reversal', () => {
    const t0 = Date.parse('2026-12-09T09:00:00Z');
    const sim = simulateAutoExecutionRules(
      [
        {
          id: 'crude-short-roundtrip',
          symbol: 'CRUDEOILMINI',
          direction: 'SHORT',
          date: '2026-12-09',
          currency: 'INR',
          netPnL: -2500,
          realizedR: -0.5,
          initialRiskAmount: 5000,
          entryPrice: 6200,
          exitPrice: 6210,
          initialStopLoss: 6220, // 1R = 20 pts
          tickSize: 1,
          entryTimeMs: t0,
          exitTimeMs: t0 + 20 * 60_000,
          candleResolution: '5',
          candles: [
            // Bar 1: drops to 6178 (+1.1R -> books T1 50% @ +1.0R and moves SL to BE 6198)
            { t: t0 / 1000, o: 6200, h: 6205, l: 6178, c: 6182 },
            // Bar 2: drops to 6158 (+2.1R peak)
            { t: (t0 + 5 * 60_000) / 1000, o: 6182, h: 6185, l: 6158, c: 6162 },
            // Bar 3: bounces back to 6175 (+1.25R -> gave back >35% of +2.1R peak -> Giveback exits remaining 50% @ +1.365R!)
            { t: (t0 + 10 * 60_000) / 1000, o: 6162, h: 6175, l: 6160, c: 6174 },
            // Bar 4: full reversal to 6210 (-0.5R actual loss)
            { t: (t0 + 15 * 60_000) / 1000, o: 6174, h: 6212, l: 6172, c: 6210 },
          ],
        },
      ],
      {
        t1MultipleR: 1.0,
        t1ExitRatio: 0.5,
        t1MoveSlToBe: true,
        givebackAutoExitEnabled: true,
        givebackMinPeakR: 1.5,
        givebackMaxPercent: 35,
        slippageRPerFill: 0.02,
      }
    );

    expect(sim.candleReplayedCount).toBe(1);
    const row = sim.topImpactedTrades[0];
    expect(row.replayMethod).toBe('CANDLE_REPLAY');
    expect(row.peakMfeR).toBe(2.1);
    // 50% @ (1.0 - 0.02) + 50% @ (1.365 - 0.02) = 0.49 + 0.6725 = +1.16R vs actual -0.50R!
    expect(row.simulatedR).toBeGreaterThan(1.1);
    expect(row.simulatedPnL).toBeGreaterThan(5500);
    expect(row.estimatedFrictionR).toBeGreaterThan(0);
    expect(row.triggeredRules.some((r) => r.includes('T1 50%'))).toBe(true);
    expect(row.triggeredRules.some((r) => r.includes('Giveback Exit'))).toBe(true);
  });

  it('9. Entry-Bar Basis Calibration eliminates phantom Bar-0 profit from futures/broker feed offset', () => {
    const t0 = Date.parse('2026-11-25T20:00:00Z');
    const sim = simulateAutoExecutionRules(
      [
        {
          id: 'xau-gc-basis',
          symbol: 'XAUUSD',
          direction: 'LONG',
          date: '2026-11-25',
          currency: 'USD',
          netPnL: -100,
          realizedR: -1.0,
          initialRiskAmount: 100,
          entryPrice: 3570,
          exitPrice: 3560,
          initialStopLoss: 3560, // 1R = $10
          tickSize: 0.01,
          entryTimeMs: t0,
          exitTimeMs: t0 + 10 * 60_000,
          candleResolution: '1',
          // Yahoo GC=F Futures feed is +$25 higher than MT5 Spot (0.7% basis) — trade actually went straight down!
          candles: [
            { t: t0 / 1000, o: 3595, h: 3596, l: 3594, c: 3594 },
            { t: (t0 + 5 * 60_000) / 1000, o: 3594, h: 3594, l: 3585, c: 3585 },
          ],
        },
      ],
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 1.0,
        t1ExitRatio: 0,
        finalTargetEnabled: true,
        finalTargetR: 2.0,
        slippageRPerFill: 0.02,
      }
    );

    expect(sim.candleReplayedCount).toBe(1);
    // MUST remain -1.0R loss (NOT phantom +2.0R win from the +$25 GC=F futures basis!)
    expect(sim.simulatedTotalR).toBeCloseTo(-1.0, 2);
  });

  it('10. Corrupted-Candle Rejection Guard rejects wildly misaligned snapshots (>2.5% off exit)', () => {
    const t0 = Date.parse('2026-11-16T10:00:00Z');
    const sim = simulateAutoExecutionRules(
      [
        {
          id: 'eth-corrupted-exit',
          symbol: 'ETHUSD',
          direction: 'SHORT',
          date: '2026-11-16',
          currency: 'USD',
          netPnL: -16.42,
          realizedR: -1.3,
          initialRiskAmount: 12.63,
          entryPrice: 1808.2,
          exitPrice: 1816.41,
          initialStopLoss: 1814.5,
          tickSize: 0.01,
          entryTimeMs: t0,
          exitTimeMs: t0 + 10 * 60_000,
          candleResolution: '1',
          candles: [
            { t: t0 / 1000, o: 1808, h: 1809, l: 1807, c: 1808 },
            // Corrupted 10% drop candle that disagrees with real exit 1816.41!
            { t: (t0 + 5 * 60_000) / 1000, o: 1633, h: 1634, l: 1628, c: 1630 },
          ],
        },
      ],
      {
        dynamicTrailingEnabled: true,
        dynamicTriggerR: 1.0,
        dynamicStepR: 0.25,
        t1ExitRatio: 0,
      }
    );

    // Corrupted candle snapshot MUST be rejected (candleReplayedCount = 0), falling back cleanly!
    expect(sim.candleReplayedCount).toBe(0);
    expect(sim.simulatedTotalR).toBeCloseTo(-1.3, 2);
  });
});
