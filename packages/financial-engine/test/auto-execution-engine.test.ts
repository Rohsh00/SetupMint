import { describe, it, expect } from 'vitest';
import {
  evaluateDynamicTrailingStop,
  evaluateEquityKillSwitch,
  evaluateNakedPositionRescueSL,
  evaluateRiskFreeScaleIn,
  evaluateStagnationTimeStop,
  evaluateWeekendGapShield,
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
  });
});
