import type {
  IAutoExecutionCategoryBest,
  IAutoExecutionConsistencyMetrics,
  IAutoExecutionDirectionBest,
  IAutoExecutionDrilldownBucket,
  IAutoExecutionOptimizerCandidate,
  IAutoExecutionOptimizerInput,
  IAutoExecutionOptimizerResult,
  IAutoExecutionPeriodBestRow,
  IAutoExecutionPeriodTelemetry,
  IAutoExecutionRegimeBest,
  IAutoExecutionRrTierSummary,
  IAutoExecutionSessionBest,
  IAutoExecutionSimulationInput,
  IAutoExecutionStrategyBest,
  IAutoExecutionSymbolBest,
  MarketRegimeType,
  OptimizationObjective,
  OptimizerScenarioCategory,
  WalkForwardRobustness,
} from '@tradevault/shared';
import {
  classifyMarketRegime,
  classifyTradingSession,
  MARKET_REGIME_LABELS,
  SESSION_DISPLAY_LABELS,
  simulateAutoExecutionRules,
  type SimulationHistoricalTrade,
} from './auto-execution-engine.js';

export interface OptimizerScenarioDefinition {
  id: string;
  name: string;
  category: OptimizerScenarioCategory;
  rrMultiple?: number;
  rrTierLabel?: string;
  rules: IAutoExecutionSimulationInput;
}

export interface OptimizerProgressEvent {
  completed: number;
  total: number;
  scenarioName: string;
  bestSoFarName?: string;
  bestSoFarTotalR?: number;
  bestSoFarDeltaR?: number;
}

const CATEGORY_META: Record<
  OptimizerScenarioCategory,
  { label: string; description: string }
> = {
  BASELINE: {
    label: 'Actual Trading Baseline',
    description: 'Your real historical exits with zero automated intervention (control benchmark).',
  },
  PURE_AUTO_BE: {
    label: 'Pure Auto-Breakeven',
    description: 'Full 100% position kept for runners while shifting Stop Loss to Entry + cushion at fixed R milestones.',
  },
  FIXED_RR_FULL: {
    label: 'Fixed Full-Exit RR (1:1 → 1:10)',
    description: 'Strict all-out take-profit targets from 1:1 scalps up to 1:5, 1:7, and 1:10 home runs (with and without BE).',
  },
  HIGH_RR_RUNNER: {
    label: 'High-RR Runners & Scale-Outs (1:3 → 1:10)',
    description: 'Book partial profits early to fund risk-free runners targeting 1:3, 1:5, 1:7, or 1:10.',
  },
  PARTIAL_LADDER: {
    label: 'Partial Profit Ladders (T1 + T2)',
    description: 'Systematic 1-stage and 2-stage profit scaling that banks gains along the move while letting a runner ride.',
  },
  DYNAMIC_TRAIL: {
    label: 'Dynamic Step-R Trailing',
    description: 'Continuous ratcheting Stop Loss locking incremental R profits as price prints new favorable highs/lows.',
  },
  GIVEBACK_SHIELD: {
    label: 'Giveback & Stagnation Shield',
    description: 'Anti-round-trip drawdown shields that exit on pullbacks from peak R and cut dead flat trades early.',
  },
  HYBRID_PRO: {
    label: 'Hybrid Institutional Suites',
    description: 'Combined BE + Partial Ladder + Dynamic Trail + Giveback Shield + High-RR runner targets.',
  },
};

export function describeRuleConfig(r: IAutoExecutionSimulationInput): string {
  const parts: string[] = [];
  if (r.autoBreakevenEnabled && r.autoBreakevenTriggerR) {
    parts.push(`BE @ ${r.autoBreakevenTriggerR}R`);
  }
  const t1Ratio = r.t1ExitRatio ?? 0;
  if (t1Ratio > 0 && r.t1MultipleR) {
    const pct = Math.round(t1Ratio * 100);
    if (pct >= 100) {
      parts.push(`Full Exit @ 1:${r.t1MultipleR}`);
    } else {
      parts.push(`T1 ${pct}% @ ${r.t1MultipleR}R${r.t1MoveSlToBe ? ' (SL→BE)' : ''}`);
    }
  }
  if (r.t2Enabled && (r.t2ExitRatio ?? 0) > 0 && r.t2MultipleR) {
    parts.push(`T2 ${Math.round((r.t2ExitRatio ?? 0) * 100)}% @ ${r.t2MultipleR}R`);
  }
  if (r.finalTargetEnabled && r.finalTargetR) {
    const rem = Math.max(0, Math.round((1 - t1Ratio - (r.t2Enabled ? (r.t2ExitRatio ?? 0) : 0)) * 100));
    parts.push(`Target ${rem === 100 ? '100%' : `Runner ${rem}%`} @ 1:${r.finalTargetR}`);
  }
  if (r.dynamicTrailingEnabled && r.dynamicTriggerR) {
    if (r.dynamicTrailType === 'SWING_CANDLE') {
      parts.push(`Swing-${r.swingLookbackBars ?? 3} Trail @ ${r.dynamicTriggerR}R`);
    } else if (r.dynamicTrailType === 'ATR_CHANDELIER') {
      parts.push(`ATR ${r.atrTrailMultiplier ?? 2.0}× Trail @ ${r.dynamicTriggerR}R`);
    } else {
      parts.push(`Trail ${r.dynamicStepR ?? 0.5}R step @ ${r.dynamicTriggerR}R`);
    }
  }
  if (r.scaleInEnabled && r.scaleInTriggerR) {
    parts.push(`Pyramid +${r.scaleInSizePercent ?? 25}% @ ${r.scaleInTriggerR}R`);
  }
  if (r.givebackAutoExitEnabled && r.givebackMinPeakR) {
    parts.push(`Giveback ${r.givebackMaxPercent ?? 35}% off ${r.givebackMinPeakR}R+`);
  }
  if (r.stagnationAutoExitEnabled && r.stagnationMinutes) {
    parts.push(`Stag ${r.stagnationMinutes}m (±${r.stagnationMaxMoveR ?? 0.3}R)`);
  }
  if (r.weekendGapShieldEnabled) {
    parts.push('Weekend Shield');
  }
  return parts.length > 0 ? parts.join(' · ') : 'No Automation (Actual Exits)';
}

/**
 * Generates the exhaustive multi-scenario catalog covering all 8 scenario families
 * and every RR tier from 1:1 through 1:5, 1:7, and 1:10.
 */
export function buildOptimizerScenarioCatalog(
  baseInput: IAutoExecutionOptimizerInput
): OptimizerScenarioDefinition[] {
  const slippageRPerFill = baseInput.slippageRPerFill ?? 0.02;
  const onlyCandleReplayed = Boolean(baseInput.onlyCandleReplayed);
  const allowPostExitCandles = Boolean(baseInput.allowPostExitCandles);
  const includeHighRr = baseInput.includeHighRrScenarios !== false;

  const common = {
    slippageRPerFill,
    onlyCandleReplayed,
    allowPostExitCandles,
    beCushionTicks: 2,
    t1ExitRatio: 0,
    t1MoveSlToBe: false,
    t2Enabled: false,
    finalTargetEnabled: false,
    autoBreakevenEnabled: false,
    dynamicTrailingEnabled: false,
    givebackAutoExitEnabled: false,
    stagnationAutoExitEnabled: false,
  };

  const scenarios: OptimizerScenarioDefinition[] = [];
  let seq = 1;
  const push = (
    name: string,
    category: OptimizerScenarioCategory,
    patch: Partial<IAutoExecutionSimulationInput>,
    rrMultiple?: number
  ) => {
    scenarios.push({
      id: `scn_${seq++}`,
      name,
      category,
      rrMultiple,
      rrTierLabel: rrMultiple ? `1:${rrMultiple}` : undefined,
      rules: { ...common, ...patch },
    });
  };

  // 1. BASELINE (Actual trading with zero rules)
  push('Actual Exits (Baseline)', 'BASELINE', { allowPostExitCandles: false });

  // 2. PURE AUTO-BE (6 triggers × 2 cushions = 12 scenarios)
  for (const beR of [0.5, 0.75, 1.0, 1.25, 1.5, 2.0]) {
    push(`Pure Auto-BE @ ${beR}R (Zero Cushion)`, 'PURE_AUTO_BE', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: beR,
      beCushionTicks: 0,
    });
    push(`Pure Auto-BE @ ${beR}R (+2 Ticks)`, 'PURE_AUTO_BE', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: beR,
      beCushionTicks: 2,
    });
  }

  // 3. FIXED FULL-EXIT RR TARGETS (1:1 through 1:15 — Pure, with BE, AND with Wide Runner Giveback!)
  const rrTargets = includeHighRr
    ? [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15]
    : [1, 1.5, 2, 2.5, 3];

  for (const rr of rrTargets) {
    // Pure Fixed Target (no BE — hold strictly to -1R SL or 1:RR Target)
    push(
      `Fixed 1:${rr} Full Target (No BE)`,
      'FIXED_RR_FULL',
      {
        finalTargetEnabled: true,
        finalTargetR: rr,
      },
      rr
    );

    // Fixed Target + Auto-BE at logical triggers below the target
    const beChoices =
      rr <= 1.5
        ? [0.75]
        : rr <= 2.5
          ? [0.75, 1.0]
          : rr <= 4
            ? [1.0, 1.5]
            : [1.0, 1.5, 2.0, 2.5];

    for (const beR of beChoices) {
      if (beR < rr) {
        push(
          `Fixed 1:${rr} Full Target + BE @ ${beR}R`,
          'FIXED_RR_FULL',
          {
            autoBreakevenEnabled: true,
            autoBreakevenTriggerR: beR,
            finalTargetEnabled: true,
            finalTargetR: rr,
          },
          rr
        );
      }
    }

    // High-RR Target + Wide Giveback Shield (protects 5R-12R runners from round-tripping!)
    if (rr >= 5) {
      push(
        `Fixed 1:${rr} + Wide Giveback (25% off 3R+)`,
        'HIGH_RR_RUNNER',
        {
          givebackAutoExitEnabled: true,
          givebackMinPeakR: 3.0,
          givebackMaxPercent: 25,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );
      push(
        `Fixed 1:${rr} + BE @ 1.5R + Giveback (25% off 3R+)`,
        'HIGH_RR_RUNNER',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.5,
          givebackAutoExitEnabled: true,
          givebackMinPeakR: 3.0,
          givebackMaxPercent: 25,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );
    }
  }

  // 4. HIGH-RR RUNNERS & SCALE-OUTS (1:3, 1:4, 1:5, 1:7, 1:10 — Every major runner structure!)
  if (includeHighRr) {
    const highRrTiers = [3, 4, 5, 7, 10];
    for (const rr of highRrTiers) {
      // 1-Stage Partial + High-RR Runner
      push(
        `Scale 50% @ 1.0R (BE) + 50% Runner @ 1:${rr}`,
        'HIGH_RR_RUNNER',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.0,
          t1MultipleR: 1.0,
          t1ExitRatio: 0.5,
          t1MoveSlToBe: true,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );
      push(
        `Scale 33% @ 1.5R (BE) + 67% Runner @ 1:${rr}`,
        'HIGH_RR_RUNNER',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.5,
          t1MultipleR: 1.5,
          t1ExitRatio: 0.33,
          t1MoveSlToBe: true,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );
      push(
        `Scale 25% @ 1.5R (BE) + 75% Sniper @ 1:${rr}`,
        'HIGH_RR_RUNNER',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.5,
          t1MultipleR: 1.5,
          t1ExitRatio: 0.25,
          t1MoveSlToBe: true,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );
      push(
        `Scale 50% @ 2.0R (BE) + 50% Runner @ 1:${rr}`,
        'HIGH_RR_RUNNER',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.25,
          t1MultipleR: 2.0,
          t1ExitRatio: 0.5,
          t1MoveSlToBe: true,
          finalTargetEnabled: true,
          finalTargetR: rr,
        },
        rr
      );

      // 2-Stage High-RR Ladder (T1 + T2 + Final 1:5 / 1:7 / 1:10 Runner)
      if (rr >= 5) {
        const t2Lvl = rr >= 10 ? 4.0 : rr >= 7 ? 3.0 : 2.5;
        push(
          `3-Stage Ladder: 33% @ 1.5R + 33% @ ${t2Lvl}R + 34% @ 1:${rr}`,
          'HIGH_RR_RUNNER',
          {
            autoBreakevenEnabled: true,
            autoBreakevenTriggerR: 1.0,
            t1MultipleR: 1.5,
            t1ExitRatio: 0.33,
            t1MoveSlToBe: true,
            t2Enabled: true,
            t2MultipleR: t2Lvl,
            t2ExitRatio: 0.33,
            finalTargetEnabled: true,
            finalTargetR: rr,
          },
          rr
        );
        push(
          `Home-Run Sniper: 25% @ 2R + 25% @ ${rr >= 10 ? 5 : 3}R + 50% @ 1:${rr}`,
          'HIGH_RR_RUNNER',
          {
            autoBreakevenEnabled: true,
            autoBreakevenTriggerR: 1.5,
            t1MultipleR: 2.0,
            t1ExitRatio: 0.25,
            t1MoveSlToBe: true,
            t2Enabled: true,
            t2MultipleR: rr >= 10 ? 5.0 : 3.0,
            t2ExitRatio: 0.25,
            finalTargetEnabled: true,
            finalTargetR: rr,
          },
          rr
        );
        push(
          `Loose Trail Runner (1R Step @ 2R) capped @ 1:${rr}`,
          'HIGH_RR_RUNNER',
          {
            autoBreakevenEnabled: true,
            autoBreakevenTriggerR: 1.25,
            t1MultipleR: 1.5,
            t1ExitRatio: 0.25,
            t1MoveSlToBe: true,
            dynamicTrailingEnabled: true,
            dynamicTriggerR: 2.0,
            dynamicTrailType: 'STEP_R',
            dynamicStepR: 1.0,
            finalTargetEnabled: true,
            finalTargetR: rr,
          },
          rr
        );
      }
    }
  }

  // 5. PARTIAL PROFIT LADDERS (1-Stage & 2-Stage T1/T2 — Open Runner)
  const t1Combos: Array<{ r: number; ratio: number; be: boolean }> = [
    { r: 0.8, ratio: 0.5, be: true },
    { r: 1.0, ratio: 0.33, be: true },
    { r: 1.0, ratio: 0.5, be: true },
    { r: 1.0, ratio: 0.5, be: false },
    { r: 1.0, ratio: 0.6, be: true },
    { r: 1.0, ratio: 0.75, be: true },
    { r: 1.25, ratio: 0.5, be: true },
    { r: 1.5, ratio: 0.33, be: true },
    { r: 1.5, ratio: 0.5, be: true },
    { r: 1.5, ratio: 0.65, be: true },
    { r: 2.0, ratio: 0.5, be: true },
    { r: 2.0, ratio: 0.7, be: true },
  ];
  for (const c of t1Combos) {
    push(
      `T1 ${Math.round(c.ratio * 100)}% @ ${c.r}R${c.be ? ' + SL→BE' : ' (No BE)'}`,
      'PARTIAL_LADDER',
      {
        t1MultipleR: c.r,
        t1ExitRatio: c.ratio,
        t1MoveSlToBe: c.be,
      }
    );
  }

  const twoStageCombos: Array<{ t1R: number; t1Pct: number; t2R: number; t2Pct: number }> = [
    { t1R: 1.0, t1Pct: 0.5, t2R: 2.0, t2Pct: 0.25 },
    { t1R: 1.0, t1Pct: 0.5, t2R: 2.0, t2Pct: 0.5 },
    { t1R: 1.0, t1Pct: 0.4, t2R: 2.0, t2Pct: 0.3 },
    { t1R: 1.0, t1Pct: 0.6, t2R: 1.8, t2Pct: 0.25 },
    { t1R: 1.0, t1Pct: 0.33, t2R: 2.0, t2Pct: 0.33 },
    { t1R: 1.2, t1Pct: 0.5, t2R: 2.5, t2Pct: 0.25 },
    { t1R: 1.5, t1Pct: 0.5, t2R: 3.0, t2Pct: 0.25 },
    { t1R: 1.5, t1Pct: 0.4, t2R: 3.0, t2Pct: 0.4 },
    { t1R: 1.5, t1Pct: 0.33, t2R: 3.0, t2Pct: 0.33 },
    { t1R: 2.0, t1Pct: 0.5, t2R: 4.0, t2Pct: 0.25 },
  ];
  for (const c of twoStageCombos) {
    push(
      `Ladder ${Math.round(c.t1Pct * 100)}% @ ${c.t1R}R + ${Math.round(c.t2Pct * 100)}% @ ${c.t2R}R`,
      'PARTIAL_LADDER',
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: c.t1R,
        t1MultipleR: c.t1R,
        t1ExitRatio: c.t1Pct,
        t1MoveSlToBe: true,
        t2Enabled: true,
        t2MultipleR: c.t2R,
        t2ExitRatio: c.t2Pct,
      }
    );
  }

  // 6. DYNAMIC STEP-R TRAILING (Pure Trail & Partial + Trail)
  const trailGrid: Array<{ trig: number; step: number; be: number }> = [
    { trig: 1.0, step: 0.25, be: 0.75 },
    { trig: 1.0, step: 0.5, be: 0.8 },
    { trig: 1.25, step: 0.5, be: 1.0 },
    { trig: 1.5, step: 0.5, be: 1.0 },
    { trig: 1.5, step: 0.75, be: 1.0 },
    { trig: 2.0, step: 0.5, be: 1.0 },
    { trig: 2.0, step: 0.75, be: 1.25 },
    { trig: 2.0, step: 1.0, be: 1.25 },
    { trig: 2.5, step: 1.0, be: 1.5 },
    { trig: 3.0, step: 1.0, be: 1.5 },
    { trig: 3.0, step: 1.5, be: 2.0 },
    { trig: 4.0, step: 1.0, be: 2.0 },
    { trig: 4.0, step: 1.5, be: 2.0 },
    { trig: 5.0, step: 1.5, be: 2.5 },
  ];
  for (const tg of trailGrid) {
    push(
      `Pure Step Trail (${tg.step}R Step @ ${tg.trig}R, No BE)`,
      'DYNAMIC_TRAIL',
      {
        autoBreakevenEnabled: false,
        dynamicTrailingEnabled: true,
        dynamicTriggerR: tg.trig,
        dynamicTrailType: 'STEP_R',
        dynamicStepR: tg.step,
      }
    );
    push(
      `Pure Step Trail (${tg.step}R Step @ ${tg.trig}R, BE ${tg.be}R)`,
      'DYNAMIC_TRAIL',
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: tg.be,
        dynamicTrailingEnabled: true,
        dynamicTriggerR: tg.trig,
        dynamicTrailType: 'STEP_R',
        dynamicStepR: tg.step,
      }
    );
    push(
      `50% T1 @ 1R + Step Trail (${tg.step}R @ ${tg.trig}R)`,
      'DYNAMIC_TRAIL',
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 1.0,
        t1MultipleR: 1.0,
        t1ExitRatio: 0.5,
        t1MoveSlToBe: true,
        dynamicTrailingEnabled: true,
        dynamicTriggerR: tg.trig,
        dynamicTrailType: 'STEP_R',
        dynamicStepR: tg.step,
      }
    );
  }

  // 6b. SWING-CANDLE & ATR CHANDELIER TRAILING (Price-Action & Volatility-Adaptive Exits)
  for (const lookback of [3, 5]) {
    for (const trig of [1.5, 2.0]) {
      push(
        `Swing-${lookback} Candle Trail @ ${trig}R (BE 1.0R)`,
        'DYNAMIC_TRAIL',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.0,
          dynamicTrailingEnabled: true,
          dynamicTriggerR: trig,
          dynamicTrailType: 'SWING_CANDLE',
          swingLookbackBars: lookback,
        }
      );
    }
  }
  for (const atrMult of [1.5, 2.0, 2.5]) {
    for (const trig of [1.5, 2.0]) {
      push(
        `ATR ${atrMult}× Chandelier Trail @ ${trig}R (BE 1.0R)`,
        'DYNAMIC_TRAIL',
        {
          autoBreakevenEnabled: true,
          autoBreakevenTriggerR: 1.0,
          dynamicTrailingEnabled: true,
          dynamicTriggerR: trig,
          dynamicTrailType: 'ATR_CHANDELIER',
          atrTrailMultiplier: atrMult,
        }
      );
    }
  }

  // 7. GIVEBACK SHIELD & STAGNATION PROTECTION (including Wide Big-Runner Shields!)
  const gbGrid: Array<{ peak: number; maxPct: number; be: number; t1Ratio: number }> = [
    { peak: 1.0, maxPct: 25, be: 0.75, t1Ratio: 0 },
    { peak: 1.0, maxPct: 35, be: 0.8, t1Ratio: 0 },
    { peak: 1.25, maxPct: 25, be: 0.9, t1Ratio: 0.5 },
    { peak: 1.5, maxPct: 20, be: 1.0, t1Ratio: 0 },
    { peak: 1.5, maxPct: 30, be: 1.0, t1Ratio: 0 },
    { peak: 1.5, maxPct: 35, be: 1.0, t1Ratio: 0.5 },
    { peak: 2.0, maxPct: 25, be: 1.0, t1Ratio: 0 },
    { peak: 2.0, maxPct: 35, be: 1.0, t1Ratio: 0.33 },
    { peak: 2.5, maxPct: 30, be: 1.25, t1Ratio: 0 },
    { peak: 3.0, maxPct: 20, be: 0, t1Ratio: 0 },
    { peak: 3.0, maxPct: 25, be: 0, t1Ratio: 0 },
    { peak: 3.0, maxPct: 30, be: 1.5, t1Ratio: 0 },
    { peak: 4.0, maxPct: 20, be: 0, t1Ratio: 0 },
    { peak: 4.0, maxPct: 25, be: 1.5, t1Ratio: 0 },
    { peak: 5.0, maxPct: 20, be: 0, t1Ratio: 0 },
    { peak: 5.0, maxPct: 25, be: 2.0, t1Ratio: 0 },
  ];
  for (const gb of gbGrid) {
    push(
      `Giveback ${gb.maxPct}% off ${gb.peak}R+${gb.be > 0 ? ` (BE ${gb.be}R)` : ' (No BE)'}${gb.t1Ratio > 0 ? ` + ${Math.round(gb.t1Ratio * 100)}% T1` : ''}`,
      'GIVEBACK_SHIELD',
      {
        autoBreakevenEnabled: gb.be > 0,
        autoBreakevenTriggerR: gb.be > 0 ? gb.be : 1.0,
        t1MultipleR: 1.0,
        t1ExitRatio: gb.t1Ratio,
        t1MoveSlToBe: gb.t1Ratio > 0,
        givebackAutoExitEnabled: true,
        givebackMinPeakR: gb.peak,
        givebackMaxPercent: gb.maxPct,
      }
    );
  }

  // Stagnation Time-Stop variants (20m -> 90m)
  for (const mins of [20, 30, 45, 60, 90]) {
    push(
      `Anti-Giveback + ${mins}m Stagnation Time-Stop`,
      'GIVEBACK_SHIELD',
      {
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 0.9,
        t1MultipleR: 1.0,
        t1ExitRatio: 0.5,
        t1MoveSlToBe: true,
        givebackAutoExitEnabled: true,
        givebackMinPeakR: 1.4,
        givebackMaxPercent: 30,
        stagnationAutoExitEnabled: true,
        stagnationMinutes: mins,
        stagnationMaxMoveR: 0.25,
      }
    );
  }
  push('Pure 45m Stagnation Time-Stop (No BE/Partial)', 'GIVEBACK_SHIELD', {
    stagnationAutoExitEnabled: true,
    stagnationMinutes: 45,
    stagnationMaxMoveR: 0.25,
  });

  // 8. HYBRID INSTITUTIONAL PRO SUITES
  push('Balanced Pro 50/25/25 + 0.5R Trail + 35% Giveback', 'HYBRID_PRO', {
    autoBreakevenEnabled: true,
    autoBreakevenTriggerR: 1.0,
    t1MultipleR: 1.0,
    t1ExitRatio: 0.5,
    t1MoveSlToBe: true,
    t2Enabled: true,
    t2MultipleR: 2.0,
    t2ExitRatio: 0.25,
    dynamicTrailingEnabled: true,
    dynamicTriggerR: 1.5,
    dynamicTrailType: 'STEP_R',
    dynamicStepR: 0.5,
    givebackAutoExitEnabled: true,
    givebackMinPeakR: 1.5,
    givebackMaxPercent: 35,
  });

  push('Prop Firm Shield (0.9R BE + 50/30 + 0.4R Trail + 30% GB)', 'HYBRID_PRO', {
    autoBreakevenEnabled: true,
    autoBreakevenTriggerR: 0.9,
    t1MultipleR: 1.0,
    t1ExitRatio: 0.5,
    t1MoveSlToBe: true,
    t2Enabled: true,
    t2MultipleR: 1.8,
    t2ExitRatio: 0.3,
    dynamicTrailingEnabled: true,
    dynamicTriggerR: 1.4,
    dynamicTrailType: 'STEP_R',
    dynamicStepR: 0.4,
    givebackAutoExitEnabled: true,
    givebackMinPeakR: 1.3,
    givebackMaxPercent: 30,
    stagnationAutoExitEnabled: true,
    stagnationMinutes: 45,
    stagnationMaxMoveR: 0.25,
  });

  push('Intraday Scalper Lock (0.75R BE + 60% @ 1R + 25% GB + 1:2 Cap)', 'HYBRID_PRO', {
    autoBreakevenEnabled: true,
    autoBreakevenTriggerR: 0.75,
    t1MultipleR: 1.0,
    t1ExitRatio: 0.6,
    t1MoveSlToBe: true,
    finalTargetEnabled: true,
    finalTargetR: 2.0,
    givebackAutoExitEnabled: true,
    givebackMinPeakR: 1.2,
    givebackMaxPercent: 25,
  }, 2);

  push('Momentum Compounder (1R BE + 40% @ 1.5R + 0.5R Trail + 1:3 Cap)', 'HYBRID_PRO', {
    autoBreakevenEnabled: true,
    autoBreakevenTriggerR: 1.0,
    t1MultipleR: 1.5,
    t1ExitRatio: 0.4,
    t1MoveSlToBe: true,
    dynamicTrailingEnabled: true,
    dynamicTriggerR: 2.0,
    dynamicTrailType: 'STEP_R',
    dynamicStepR: 0.5,
    givebackAutoExitEnabled: true,
    givebackMinPeakR: 2.0,
    givebackMaxPercent: 35,
    finalTargetEnabled: true,
    finalTargetR: 3.0,
  }, 3);

  if (includeHighRr) {
    push('Asymmetric 1:5 Pro (1.2R BE + 30% @ 1.5R + 0.75R Trail + 1:5 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.2,
      t1MultipleR: 1.5,
      t1ExitRatio: 0.3,
      t1MoveSlToBe: true,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 2.25,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 0.75,
      givebackAutoExitEnabled: true,
      givebackMinPeakR: 2.5,
      givebackMaxPercent: 38,
      finalTargetEnabled: true,
      finalTargetR: 5.0,
    }, 5);

    push('Institutional 1:7 Trend Suite (1.5R BE + 25% @ 2R + 1R Trail + 1:7 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.5,
      t1MultipleR: 2.0,
      t1ExitRatio: 0.25,
      t1MoveSlToBe: true,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 3.0,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 1.0,
      givebackAutoExitEnabled: true,
      givebackMinPeakR: 3.0,
      givebackMaxPercent: 40,
      finalTargetEnabled: true,
      finalTargetR: 7.0,
    }, 7);

    push('Home-Run 1:10 Whale Suite (1.5R BE + 20% @ 2R + 20% @ 5R + 1.5R Trail + 1:10 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.5,
      t1MultipleR: 2.0,
      t1ExitRatio: 0.2,
      t1MoveSlToBe: true,
      t2Enabled: true,
      t2MultipleR: 5.0,
      t2ExitRatio: 0.2,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 3.5,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 1.5,
      finalTargetEnabled: true,
      finalTargetR: 10.0,
    }, 10);

    push('Asymmetric Runner Protector (No Early Cut · 20% Giveback off 3.5R+ · 1:10 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: false,
      givebackAutoExitEnabled: true,
      givebackMinPeakR: 3.5,
      givebackMaxPercent: 20,
      finalTargetEnabled: true,
      finalTargetR: 10.0,
    }, 10);

    push('Asymmetric Runner Pro (1.5R BE · 25% Giveback off 3R+ · 1R Trail @ 4R · 1:10 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.5,
      givebackAutoExitEnabled: true,
      givebackMinPeakR: 3.0,
      givebackMaxPercent: 25,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 4.0,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 1.0,
      finalTargetEnabled: true,
      finalTargetR: 10.0,
    }, 10);

    // Risk-Free Pyramiding / Scale-In Suites (Add to winners strictly after BE is locked)
    push('Risk-Free Pyramid +25% @ 1.5R (BE 1R · 0.75R Trail @ 2R · 1:5 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.0,
      scaleInEnabled: true,
      scaleInTriggerR: 1.5,
      scaleInSizePercent: 25,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 2.0,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 0.75,
      finalTargetEnabled: true,
      finalTargetR: 5.0,
    }, 5);

    push('Risk-Free Pyramid +50% @ 2.0R (BE 1.2R · 1R Trail @ 3R · 1:7 Cap)', 'HYBRID_PRO', {
      autoBreakevenEnabled: true,
      autoBreakevenTriggerR: 1.2,
      scaleInEnabled: true,
      scaleInTriggerR: 2.0,
      scaleInSizePercent: 50,
      dynamicTrailingEnabled: true,
      dynamicTriggerR: 3.0,
      dynamicTrailType: 'STEP_R',
      dynamicStepR: 1.0,
      finalTargetEnabled: true,
      finalTargetR: 7.0,
    }, 7);
  }

  return scenarios;
}

function computeCandidateScores(
  c: {
    simulatedTotalR: number;
    actualTotalR: number;
    deltaR: number;
    simulatedWinRate: number;
    simulatedProfitFactor: number;
    simulatedMaxDrawdownR: number;
    givebacksRescuedCount: number;
    choppyBeStopOutsCount: number;
    tradesImproved?: number;
    tradesHurt?: number;
    robustness: WalkForwardRobustness;
    simulatedPrimaryPnL?: number;
    actualPrimaryPnL?: number;
    deltaPrimaryPnL?: number;
    consistency?: IAutoExecutionConsistencyMetrics;
    periodTelemetry?: IAutoExecutionPeriodTelemetry;
  },
  objective: OptimizationObjective,
  avgRiskUnitMoney?: number
): { calmarRatio: number; edgeScore: number; objectiveScore: number } {
  const denomDd = Math.max(1.0, c.simulatedMaxDrawdownR);
  const calmar = Number((c.simulatedTotalR / denomDd).toFixed(2));
  const cappedPf = Math.min(6, Math.max(0, c.simulatedProfitFactor));

  const robustnessMult =
    c.robustness === 'ROBUST_EDGE'
      ? 1.18
      : c.robustness === 'MODERATE'
        ? 1.0
        : c.robustness === 'OVERFIT_RISK'
          ? 0.72
          : 0.92;

  const hasMoney =
    typeof c.simulatedPrimaryPnL === 'number' &&
    typeof c.deltaPrimaryPnL === 'number' &&
    avgRiskUnitMoney &&
    avgRiskUnitMoney > 0;
  const normSimMoneyR = hasMoney ? c.simulatedPrimaryPnL! / avgRiskUnitMoney! : c.simulatedTotalR;
  const normDeltaMoneyR = hasMoney ? c.deltaPrimaryPnL! / avgRiskUnitMoney! : c.deltaR;
  const moneyLossPenalty = hasMoney && c.deltaPrimaryPnL! < -0.01 ? Math.abs(normDeltaMoneyR) * 60 : 0;

  const cons = c.consistency;
  const isSpike = Boolean(cons?.isSingleTradeSpike);
  const normExTop1DeltaR =
    hasMoney && typeof cons?.exTop1DeltaPrimaryPnL === 'number'
      ? cons.exTop1DeltaPrimaryPnL / avgRiskUnitMoney!
      : (cons?.exTop1DeltaR ?? c.deltaR);
  const normExTop1SimR =
    hasMoney && typeof cons?.exTop1PrimaryPnL === 'number'
      ? cons.exTop1PrimaryPnL / avgRiskUnitMoney!
      : (cons?.exTop1SimulatedR ?? c.simulatedTotalR);

  // Composite 0-100 Edge Score
  let rawEdge = 45;
  rawEdge += Math.max(-25, Math.min(25, normDeltaMoneyR * 2.5));
  rawEdge += Math.max(-15, Math.min(20, calmar * 4));
  rawEdge += Math.min(12, Math.max(0, (cappedPf - 1) * 4));
  rawEdge += Math.max(-8, Math.min(8, (c.simulatedWinRate - 45) * 0.2));
  if (c.robustness === 'ROBUST_EDGE') rawEdge += 8;
  if (c.robustness === 'OVERFIT_RISK') rawEdge -= 14;
  if (hasMoney && c.deltaPrimaryPnL! < -0.01) rawEdge -= 12;
  if (isSpike) rawEdge -= 18;
  else if (cons?.badge === 'CONSISTENT_EDGE') rawEdge += 10;
  const edgeScore = Math.max(0, Math.min(100, Math.round(rawEdge)));

  let objectiveScore = 0;
  if (objective === 'MAX_PROFIT') {
    objectiveScore = hasMoney
      ? c.simulatedPrimaryPnL! * 100 + c.deltaPrimaryPnL! * 25 + c.simulatedTotalR * 5 - c.simulatedMaxDrawdownR * 2
      : c.simulatedTotalR * 100 + c.deltaR * 20 - c.simulatedMaxDrawdownR * 2;
  } else if (objective === 'CONSISTENT_PROFIT' || objective === 'RECENT_CONSISTENT') {
    // Overall best real profit that works CONSISTENTLY across many trades, days, and weeks (heavily penalizes 1-trade spikes!)
    const breadth = (c.tradesImproved ?? 0) - (c.tradesHurt ?? 0);
    const spikePenalty = isSpike ? 600 : 0;
    const consBonus = cons?.badge === 'CONSISTENT_EDGE' ? 220 : 0;
    let recencyBoost = 0;
    if (objective === 'RECENT_CONSISTENT' && c.periodTelemetry) {
      const pt = c.periodTelemetry;
      const w14 = pt.recentWindows.find((w) => w.windowKey === '14D');
      const w30 = pt.recentWindows.find((w) => w.windowKey === '30D');
      const d14 = w14 ? (hasMoney && w14.byCurrency.length === 1 ? w14.byCurrency[0].deltaPnL / (avgRiskUnitMoney || 1) : w14.deltaR) : 0;
      const d30 = w30 ? (hasMoney && w30.byCurrency.length === 1 ? w30.byCurrency[0].deltaPnL / (avgRiskUnitMoney || 1) : w30.deltaR) : 0;
      const freshnessBonus =
        pt.freshness === 'HOT_NOW' ? 320 : pt.freshness === 'STEADY' ? 140 : pt.freshness === 'COOLING' ? -180 : 0;
      recencyBoost = d14 * 45 + d30 * 30 + pt.monthsImprovedPercent * 1.4 + freshnessBonus;
    }
    objectiveScore =
      (normSimMoneyR * 35 +
        normDeltaMoneyR * 30 +
        normExTop1SimR * 30 +
        normExTop1DeltaR * 50 +
        (cons?.consistencyScore ?? 40) * 3.0 +
        (cons?.daysImprovedPercent ?? 0) * 1.2 +
        (cons?.weeksImprovedPercent ?? 0) * 1.0 +
        (cons?.bootstrapBeatActualPercent ?? 50) * 1.5 +
        (cons?.equitySmoothnessPercent ?? 0) * 0.6 +
        breadth * 14 +
        calmar * 15 -
        c.simulatedMaxDrawdownR * 8) *
        robustnessMult +
      consBonus +
      recencyBoost -
      spikePenalty -
      moneyLossPenalty;
  } else if (objective === 'PROP_SAFE') {
    const spikePenalty = isSpike ? 250 : 0;
    objectiveScore =
      (normSimMoneyR * 35 +
        normDeltaMoneyR * 35 +
        calmar * 18 +
        c.givebacksRescuedCount * 4 +
        c.simulatedWinRate * 0.4 +
        (cons?.consistencyScore ?? 40) * 1.0 -
        c.simulatedMaxDrawdownR * 18 -
        c.choppyBeStopOutsCount * 2) *
        robustnessMult -
      spikePenalty -
      moneyLossPenalty;
  } else {
    // BEST_EDGE (Risk-Adjusted + Money-Consistent + Walk-Forward Robust + Anti-Outlier)
    const spikePenalty = isSpike ? 180 : 0;
    objectiveScore =
      (normSimMoneyR * 45 +
        normDeltaMoneyR * 40 +
        c.simulatedTotalR * 10 +
        calmar * 20 +
        cappedPf * 8 +
        c.simulatedWinRate * 0.25 +
        (cons?.consistencyScore ?? 40) * 1.2 -
        c.simulatedMaxDrawdownR * 8 -
        c.choppyBeStopOutsCount * 1.5) *
        robustnessMult -
      spikePenalty -
      moneyLossPenalty;
  }

  return {
    calmarRatio: calmar,
    edgeScore,
    objectiveScore: Number(objectiveScore.toFixed(2)),
  };
}

function computeAverageRiskUnitMoney(trades: SimulationHistoricalTrade[]): number | undefined {
  const units: number[] = [];
  for (const t of trades) {
    if (t.initialRiskAmount && t.initialRiskAmount > 0) {
      units.push(t.initialRiskAmount);
    } else if (typeof t.realizedR === 'number' && Number.isFinite(t.realizedR) && Math.abs(t.realizedR) > 0.01 && t.netPnL) {
      units.push(Math.abs(t.netPnL / t.realizedR));
    }
  }
  if (units.length === 0) return undefined;
  return units.reduce((a, b) => a + b, 0) / units.length;
}

function compareByProfit(a: IAutoExecutionOptimizerCandidate, b: IAutoExecutionOptimizerCandidate, isSingleCurrency: boolean): number {
  if (isSingleCurrency && typeof a.simulatedPrimaryPnL === 'number' && typeof b.simulatedPrimaryPnL === 'number') {
    if (b.simulatedPrimaryPnL !== a.simulatedPrimaryPnL) return b.simulatedPrimaryPnL - a.simulatedPrimaryPnL;
  }
  if (b.simulatedTotalR !== a.simulatedTotalR) return b.simulatedTotalR - a.simulatedTotalR;
  return a.simulatedMaxDrawdownR - b.simulatedMaxDrawdownR;
}

function evaluateSingleScenario(
  scn: OptimizerScenarioDefinition,
  chronologicalTrades: SimulationHistoricalTrade[],
  inSampleTrades: SimulationHistoricalTrade[],
  outOfSampleTrades: SimulationHistoricalTrade[],
  canWalkForward: boolean,
  objective: OptimizationObjective,
  avgRiskUnitMoney?: number
): {
  candidate: IAutoExecutionOptimizerCandidate;
  byDate: IAutoExecutionDrilldownBucket[];
  byWeek: IAutoExecutionDrilldownBucket[];
  byMonth: IAutoExecutionDrilldownBucket[];
  tradesEvaluated: number;
  skippedNoRiskCount: number;
  candleReplayedCount: number;
  mfeEstimatedCount: number;
  candleCoveragePercent: number;
  totalCandlesScanned: number;
} {
  const sim = simulateAutoExecutionRules(chronologicalTrades, scn.rules);
  const singleCurr = sim.byCurrency.length === 1 ? sim.byCurrency[0] : undefined;

  let robustness: WalkForwardRobustness = 'SMALL_SAMPLE';
  let inSampleDeltaR: number | undefined;
  let outOfSampleDeltaR: number | undefined;
  let inSampleSimR: number | undefined;
  let outOfSampleSimR: number | undefined;
  let walkForwardWindowsPassed: number | undefined;
  let walkForwardWindowsTotal: number | undefined;

  if (canWalkForward && sim.tradesEvaluated >= 8) {
    if (scn.category === 'BASELINE') {
      robustness = 'MODERATE';
      inSampleDeltaR = 0;
      outOfSampleDeltaR = 0;
    } else {
      const isRes = simulateAutoExecutionRules(inSampleTrades, scn.rules);
      const oosRes = simulateAutoExecutionRules(outOfSampleTrades, scn.rules);
      inSampleDeltaR = isRes.deltaR;
      outOfSampleDeltaR = oosRes.deltaR;
      inSampleSimR = isRes.simulatedTotalR;
      outOfSampleSimR = oosRes.simulatedTotalR;

      const isMoneyOk = singleCurr
        ? (isRes.byCurrency[0]?.deltaPnL ?? 0) >= 0
        : isRes.deltaR >= 0;
      const oosMoneyPos = singleCurr
        ? (oosRes.byCurrency[0]?.deltaPnL ?? 0) > 0
        : oosRes.deltaR > 0;

      if (isRes.deltaR >= 0 && oosRes.deltaR > 0 && isMoneyOk && oosMoneyPos) {
        robustness = 'ROBUST_EDGE';
      } else if (isRes.simulatedTotalR > 0 && oosRes.simulatedTotalR > 0 && oosRes.deltaR >= -0.25 && (!singleCurr || singleCurr.deltaPnL >= 0)) {
        robustness = 'ROBUST_EDGE';
      } else if (sim.deltaR > 0 && oosRes.deltaR >= -0.5 && (!singleCurr || singleCurr.deltaPnL >= 0)) {
        robustness = 'MODERATE';
      } else if (isRes.deltaR > 0.5 && oosRes.deltaR < -0.5) {
        robustness = 'OVERFIT_RISK';
      } else {
        robustness = sim.simulatedTotalR > 0 && (!singleCurr || singleCurr.deltaPnL >= 0) ? 'MODERATE' : 'OVERFIT_RISK';
      }

      // 3-Fold Rolling Walk-Forward verification when >= 24 trades exist (anti-data-snooping guard)
      if (chronologicalTrades.length >= 24) {
        const nTotal = chronologicalTrades.length;
        const startOos = Math.floor(nTotal * 0.5);
        const chunkLen = Math.max(3, Math.floor((nTotal - startOos) / 3));
        const chunks = [
          chronologicalTrades.slice(startOos, startOos + chunkLen),
          chronologicalTrades.slice(startOos + chunkLen, startOos + chunkLen * 2),
          chronologicalTrades.slice(startOos + chunkLen * 2),
        ].filter((ch) => ch.length >= 2);

        if (chunks.length >= 2) {
          let passed = 0;
          for (const ch of chunks) {
            const chRes = simulateAutoExecutionRules(ch, scn.rules);
            const chBeats = singleCurr
              ? (chRes.byCurrency[0]?.deltaPnL ?? 0) > 0.01
              : chRes.deltaR > 0.01;
            if (chBeats) passed++;
          }
          walkForwardWindowsPassed = passed;
          walkForwardWindowsTotal = chunks.length;

          if (robustness === 'ROBUST_EDGE' && passed < Math.ceil(chunks.length * 0.6)) {
            robustness = 'MODERATE';
          } else if (passed === 0 && sim.deltaR > 0.5) {
            robustness = 'OVERFIT_RISK';
          }
        }
      }
    }
  }

  const { calmarRatio, edgeScore, objectiveScore } = computeCandidateScores(
    {
      simulatedTotalR: sim.simulatedTotalR,
      actualTotalR: sim.actualTotalR,
      deltaR: sim.deltaR,
      simulatedWinRate: sim.simulatedWinRate,
      simulatedProfitFactor: sim.simulatedProfitFactor,
      simulatedMaxDrawdownR: sim.simulatedMaxDrawdownR,
      givebacksRescuedCount: sim.givebacksRescuedCount,
      choppyBeStopOutsCount: sim.choppyBeStopOutsCount,
      tradesImproved: sim.tradesImproved,
      tradesHurt: sim.tradesHurt,
      robustness,
      simulatedPrimaryPnL: singleCurr?.simulatedNetPnL,
      actualPrimaryPnL: singleCurr?.actualNetPnL,
      deltaPrimaryPnL: singleCurr?.deltaPnL,
      consistency: sim.consistency,
      periodTelemetry: sim.periodTelemetry,
    },
    objective,
    avgRiskUnitMoney
  );

  // Strict money integrity: on single-currency accounts, a scenario only "beats actual" if it earns MORE real money!
  const beatsActual = singleCurr ? singleCurr.deltaPnL > 0.01 : sim.deltaR > 0.02;

  const candidate: IAutoExecutionOptimizerCandidate = {
    id: scn.id,
    rank: 0,
    name: scn.name,
    category: scn.category,
    categoryLabel: CATEGORY_META[scn.category].label,
    rrTierLabel: scn.rrTierLabel,
    ruleSummary: describeRuleConfig(scn.rules),
    rules: scn.rules,
    simulatedTotalR: sim.simulatedTotalR,
    actualTotalR: sim.actualTotalR,
    deltaR: sim.deltaR,
    simulatedWinRate: sim.simulatedWinRate,
    actualWinRate: sim.actualWinRate,
    simulatedProfitFactor: sim.simulatedProfitFactor,
    actualProfitFactor: sim.actualProfitFactor,
    simulatedMaxDrawdownR: sim.simulatedMaxDrawdownR,
    actualMaxDrawdownR: sim.actualMaxDrawdownR,
    calmarRatio,
    givebacksRescuedCount: sim.givebacksRescuedCount,
    choppyBeStopOutsCount: sim.choppyBeStopOutsCount,
    tradesImproved: sim.tradesImproved,
    tradesHurt: sim.tradesHurt,
    totalFrictionR: sim.totalFrictionR,
    byCurrency: sim.byCurrency,
    primaryCurrency: singleCurr?.currency,
    actualPrimaryPnL: singleCurr?.actualNetPnL,
    simulatedPrimaryPnL: singleCurr?.simulatedNetPnL,
    deltaPrimaryPnL: singleCurr?.deltaPnL,
    edgeScore,
    objectiveScore,
    robustness,
    inSampleDeltaR,
    outOfSampleDeltaR,
    inSampleSimR,
    outOfSampleSimR,
    walkForwardWindowsPassed,
    walkForwardWindowsTotal,
    lowCandleConfidence: sim.tradesEvaluated > 0 && sim.candleCoveragePercent < 50,
    beatsActual,
    consistency: sim.consistency,
    periodTelemetry: sim.periodTelemetry
      ? {
          ...sim.periodTelemetry,
          byWeek: [],
          byMonth: [],
        }
      : undefined,
  };

  return {
    candidate,
    byDate: sim.byDate,
    byWeek: sim.periodTelemetry?.byWeek || [],
    byMonth: sim.periodTelemetry?.byMonth || [],
    tradesEvaluated: sim.tradesEvaluated,
    skippedNoRiskCount: sim.skippedNoRiskCount,
    candleReplayedCount: sim.candleReplayedCount,
    mfeEstimatedCount: sim.mfeEstimatedCount,
    candleCoveragePercent: sim.candleCoveragePercent,
    totalCandlesScanned: sim.totalCandlesScanned,
  };
}

function computePerSymbolBestMatrix(
  chronologicalTrades: SimulationHistoricalTrade[],
  catalog: OptimizerScenarioDefinition[],
  objective: OptimizationObjective
): IAutoExecutionSymbolBest[] {
  const bySym = new Map<string, SimulationHistoricalTrade[]>();
  for (const t of chronologicalTrades) {
    const sym = (t.symbol || 'UNKNOWN').trim().toUpperCase();
    const arr = bySym.get(sym) || [];
    arr.push(t);
    bySym.set(sym, arr);
  }

  // Sort by most traded symbols first (cap at top 12 symbols so scan stays fast)
  const sortedSymbols = Array.from(bySym.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 12);

  const results: IAutoExecutionSymbolBest[] = [];

  for (const [symbol, symTrades] of sortedSymbols) {
    const splitIdx = Math.max(1, Math.floor(symTrades.length * 0.7));
    const canWf = symTrades.length >= 8;
    const isTrades = canWf ? symTrades.slice(0, splitIdx) : [];
    const oosTrades = canWf ? symTrades.slice(splitIdx) : [];
    const avgRisk = computeAverageRiskUnitMoney(symTrades);

    const symCandidates: IAutoExecutionOptimizerCandidate[] = [];
    let evaluated = 0;
    let candleReplayed = 0;

    for (let i = 0; i < catalog.length; i++) {
      const scn = catalog[i];
      const evalRes = evaluateSingleScenario(
        scn,
        symTrades,
        isTrades,
        oosTrades,
        canWf,
        objective,
        avgRisk
      );
      if (i === 0) {
        evaluated = evalRes.tradesEvaluated;
        candleReplayed = evalRes.candleReplayedCount;
      }
      symCandidates.push(evalRes.candidate);
    }

    if (evaluated === 0) continue;

    const baseline = symCandidates.find((c) => c.category === 'BASELINE') || symCandidates[0];
    const nonBase = symCandidates.filter((c) => c.category !== 'BASELINE');
    const isSingle = baseline.byCurrency.length === 1;
    const primaryCurrency = isSingle ? baseline.byCurrency[0].currency : undefined;

    const bestConsistent =
      [...nonBase].sort((a, b) => {
        const sA = computeCandidateScores(a, 'CONSISTENT_PROFIT', avgRisk).objectiveScore;
        const sB = computeCandidateScores(b, 'CONSISTENT_PROFIT', avgRisk).objectiveScore;
        return sB - sA;
      })[0] || baseline;

    const maxProfit =
      [...nonBase].sort((a, b) => compareByProfit(a, b, isSingle))[0] || baseline;

    const beatingActualCount = nonBase.filter((c) => c.beatsActual).length;
    const consistentEdgeCount = nonBase.filter((c) => c.consistency.badge === 'CONSISTENT_EDGE').length;

    results.push({
      symbol,
      tradesCount: evaluated,
      candleReplayedCount: candleReplayed,
      isSingleCurrency: isSingle,
      primaryCurrency,
      actualTotalR: baseline.actualTotalR,
      actualPrimaryPnL: baseline.actualPrimaryPnL,
      beatingActualCount,
      consistentEdgeCount,
      anyScenarioBeatsActual: beatingActualCount > 0,
      bestConsistentScenario: bestConsistent,
      maxProfitScenario: maxProfit,
    });
  }

  return results;
}

function computeDirectionAndSessionBest(
  chronologicalTrades: SimulationHistoricalTrade[],
  catalog: OptimizerScenarioDefinition[],
  objective: OptimizationObjective,
  evaluatedCandidates?: IAutoExecutionOptimizerCandidate[]
): {
  byDirectionBest: IAutoExecutionDirectionBest[];
  bySessionBest: IAutoExecutionSessionBest[];
  byRegimeBest: IAutoExecutionRegimeBest[];
  byStrategyBest: IAutoExecutionStrategyBest[];
} {
  // Smart diverse subset selection: baseline + top 25 ranked overall + best from every category (zero missed winners!)
  let subsetCatalog: OptimizerScenarioDefinition[];
  if (catalog.length <= 50) {
    subsetCatalog = catalog;
  } else if (evaluatedCandidates && evaluatedCandidates.length > 0) {
    const byId = new Map(catalog.map((c) => [c.id, c]));
    const pickedIds = new Set<string>();
    const baseline = catalog.find((c) => c.category === 'BASELINE');
    if (baseline) pickedIds.add(baseline.id);

    const sortedNonBase = [...evaluatedCandidates]
      .filter((c) => c.category !== 'BASELINE')
      .sort((a, b) => b.objectiveScore - a.objectiveScore);

    // Top 28 overall winners
    for (const c of sortedNonBase.slice(0, 28)) {
      pickedIds.add(c.id);
    }
    // Top 2 from each of the 8 strategy categories to preserve full diversity
    const catCounts = new Map<string, number>();
    for (const c of sortedNonBase) {
      const cnt = catCounts.get(c.category) || 0;
      if (cnt < 2) {
        pickedIds.add(c.id);
        catCounts.set(c.category, cnt + 1);
      }
    }
    subsetCatalog = Array.from(pickedIds)
      .map((id) => byId.get(id))
      .filter((x): x is OptimizerScenarioDefinition => Boolean(x));
  } else {
    subsetCatalog = catalog.filter((_, idx) => idx === 0 || idx % 4 === 0);
  }

  const evalSubset = (sliceTrades: SimulationHistoricalTrade[]) => {
    const avgRisk = computeAverageRiskUnitMoney(sliceTrades);
    const cands: IAutoExecutionOptimizerCandidate[] = [];
    for (const scn of subsetCatalog) {
      const res = evaluateSingleScenario(scn, sliceTrades, [], [], false, objective, avgRisk);
      cands.push(res.candidate);
    }
    const base = cands.find((c) => c.category === 'BASELINE') || cands[0];
    const nonBase = cands.filter((c) => c.category !== 'BASELINE');
    const isSingle = base.byCurrency.length === 1;
    const primaryCurrency = isSingle ? base.byCurrency[0].currency : undefined;
    const best =
      [...nonBase].sort((a, b) => {
        const sA = computeCandidateScores(a, objective, avgRisk).objectiveScore;
        const sB = computeCandidateScores(b, objective, avgRisk).objectiveScore;
        return sB - sA;
      })[0] || base;
    return { base, best, isSingle, primaryCurrency };
  };

  const byDirectionBest: IAutoExecutionDirectionBest[] = [];
  for (const dir of ['LONG', 'SHORT'] as const) {
    const dirTrades = chronologicalTrades.filter((t) => (t.direction || 'LONG') === dir);
    if (dirTrades.length < 2) continue;
    const { base, best, isSingle, primaryCurrency } = evalSubset(dirTrades);
    byDirectionBest.push({
      direction: dir,
      tradesCount: dirTrades.length,
      isSingleCurrency: isSingle,
      primaryCurrency,
      actualTotalR: base.actualTotalR,
      actualPrimaryPnL: base.actualPrimaryPnL,
      bestScenario: best,
    });
  }

  const sessBuckets = new Map<string, SimulationHistoricalTrade[]>();
  for (const t of chronologicalTrades) {
    const sess = (t.session || classifyTradingSession(t.entryTimeMs, t.currency)).toUpperCase();
    const arr = sessBuckets.get(sess) || [];
    arr.push(t);
    sessBuckets.set(sess, arr);
  }

  const bySessionBest: IAutoExecutionSessionBest[] = [];
  for (const [session, list] of Array.from(sessBuckets.entries()).sort((a, b) => b[1].length - a[1].length)) {
    if (list.length < 2) continue;
    const { base, best, isSingle, primaryCurrency } = evalSubset(list);
    bySessionBest.push({
      session,
      sessionLabel: SESSION_DISPLAY_LABELS[session] || session,
      tradesCount: list.length,
      isSingleCurrency: isSingle,
      primaryCurrency,
      actualTotalR: base.actualTotalR,
      actualPrimaryPnL: base.actualPrimaryPnL,
      bestScenario: best,
    });
  }

  const regimeBuckets = new Map<MarketRegimeType, SimulationHistoricalTrade[]>();
  for (const t of chronologicalTrades) {
    const reg = classifyMarketRegime(t);
    const arr = regimeBuckets.get(reg) || [];
    arr.push(t);
    regimeBuckets.set(reg, arr);
  }

  const byRegimeBest: IAutoExecutionRegimeBest[] = [];
  for (const [regime, list] of Array.from(regimeBuckets.entries()).sort((a, b) => b[1].length - a[1].length)) {
    if (list.length < 2) continue;
    const { base, best, isSingle, primaryCurrency } = evalSubset(list);
    byRegimeBest.push({
      regime,
      regimeLabel: MARKET_REGIME_LABELS[regime] || regime,
      tradesCount: list.length,
      isSingleCurrency: isSingle,
      primaryCurrency,
      actualTotalR: base.actualTotalR,
      actualPrimaryPnL: base.actualPrimaryPnL,
      bestScenario: best,
    });
  }

  const stratBuckets = new Map<string, SimulationHistoricalTrade[]>();
  for (const t of chronologicalTrades) {
    const st = (t.strategyName || '').trim();
    if (!st) continue;
    const arr = stratBuckets.get(st) || [];
    arr.push(t);
    stratBuckets.set(st, arr);
  }

  const byStrategyBest: IAutoExecutionStrategyBest[] = [];
  for (const [strategyName, list] of Array.from(stratBuckets.entries()).sort((a, b) => b[1].length - a[1].length)) {
    if (list.length < 2) continue;
    const { base, best, isSingle, primaryCurrency } = evalSubset(list);
    byStrategyBest.push({
      strategyName,
      tradesCount: list.length,
      isSingleCurrency: isSingle,
      primaryCurrency,
      actualTotalR: base.actualTotalR,
      actualPrimaryPnL: base.actualPrimaryPnL,
      bestScenario: best,
    });
  }

  return { byDirectionBest, bySessionBest, byRegimeBest, byStrategyBest };
}

/**
 * Stage-2 Local Neighborhood Refinement: generates fine-tuned parameter perturbations
 * around the top 2 winners from the coarse scan to uncover local optima missed by the grid.
 */
function buildLocalRefinementScenarios(
  topWinners: IAutoExecutionOptimizerCandidate[],
  baseSeq: number
): OptimizerScenarioDefinition[] {
  const refined: OptimizerScenarioDefinition[] = [];
  const seenKeys = new Set<string>();
  let seq = baseSeq;

  for (const w of topWinners.slice(0, 2)) {
    const r = w.rules;
    const patches: Array<{ suffix: string; patch: Partial<IAutoExecutionSimulationInput> }> = [];

    if (r.autoBreakevenEnabled && typeof r.autoBreakevenTriggerR === 'number') {
      const lo = Number(Math.max(0.4, r.autoBreakevenTriggerR - 0.15).toFixed(2));
      const hi = Number((r.autoBreakevenTriggerR + 0.15).toFixed(2));
      patches.push({ suffix: `Fine BE ${lo}R`, patch: { autoBreakevenTriggerR: lo } });
      patches.push({ suffix: `Fine BE ${hi}R`, patch: { autoBreakevenTriggerR: hi } });
    }
    if ((r.t1ExitRatio ?? 0) > 0 && (r.t1ExitRatio ?? 0) < 0.95 && typeof r.t1MultipleR === 'number') {
      const loRatio = Number(Math.max(0.15, (r.t1ExitRatio ?? 0.5) - 0.1).toFixed(2));
      const hiRatio = Number(Math.min(0.85, (r.t1ExitRatio ?? 0.5) + 0.1).toFixed(2));
      patches.push({ suffix: `Fine T1 ${Math.round(loRatio * 100)}%`, patch: { t1ExitRatio: loRatio } });
      patches.push({ suffix: `Fine T1 ${Math.round(hiRatio * 100)}%`, patch: { t1ExitRatio: hiRatio } });
    }
    if (r.finalTargetEnabled && typeof r.finalTargetR === 'number' && r.finalTargetR >= 1.5) {
      const loFt = Number(Math.max(1.0, r.finalTargetR - 0.5).toFixed(2));
      const hiFt = Number((r.finalTargetR + 0.5).toFixed(2));
      patches.push({ suffix: `Fine Target 1:${loFt}`, patch: { finalTargetR: loFt } });
      patches.push({ suffix: `Fine Target 1:${hiFt}`, patch: { finalTargetR: hiFt } });
    }
    if (r.dynamicTrailingEnabled && typeof r.dynamicTriggerR === 'number') {
      const loTr = Number(Math.max(0.75, r.dynamicTriggerR - 0.25).toFixed(2));
      const hiTr = Number((r.dynamicTriggerR + 0.25).toFixed(2));
      patches.push({ suffix: `Fine Trail @ ${loTr}R`, patch: { dynamicTriggerR: loTr } });
      patches.push({ suffix: `Fine Trail @ ${hiTr}R`, patch: { dynamicTriggerR: hiTr } });
    }

    for (const p of patches) {
      const merged: IAutoExecutionSimulationInput = { ...r, ...p.patch };
      const key = describeRuleConfig(merged);
      if (seenKeys.has(key) || key === w.ruleSummary) continue;
      seenKeys.add(key);
      refined.push({
        id: `scn_fine_${seq++}`,
        name: `${w.name} [${p.suffix}]`,
        category: w.category,
        rrMultiple: merged.finalTargetEnabled ? merged.finalTargetR : undefined,
        rrTierLabel: merged.finalTargetEnabled && merged.finalTargetR ? `1:${merged.finalTargetR}` : w.rrTierLabel,
        rules: merged,
      });
    }
  }

  return refined.slice(0, 12);
}

/**
 * Parameter Neighborhood Stability Check: flags isolated "Fragile Peaks" where a scenario
 * beats actual while BOTH immediate parameter neighbors in the same category lose vs actual.
 */
function applyNeighborStabilityCheck(candidates: IAutoExecutionOptimizerCandidate[]): void {
  const checkedCats = new Set<OptimizerScenarioCategory>([
    'PURE_AUTO_BE',
    'FIXED_RR_FULL',
    'DYNAMIC_TRAIL',
    'GIVEBACK_SHIELD',
  ]);
  const byCat = new Map<OptimizerScenarioCategory, IAutoExecutionOptimizerCandidate[]>();
  for (const c of candidates) {
    if (!checkedCats.has(c.category) || c.isLocallyRefined) continue;
    const arr = byCat.get(c.category) || [];
    arr.push(c);
    byCat.set(c.category, arr);
  }

  for (const group of byCat.values()) {
    if (group.length < 3) continue;
    for (let i = 1; i < group.length - 1; i++) {
      const cur = group[i];
      if (!cur.beatsActual) continue;
      const prev = group[i - 1];
      const next = group[i + 1];
      if (!prev.beatsActual && !next.beatsActual && prev.deltaR < -0.05 && next.deltaR < -0.05) {
        cur.isFragilePeak = true;
        cur.objectiveScore = Number((cur.objectiveScore - 180).toFixed(2));
        cur.edgeScore = Math.max(0, cur.edgeScore - 12);
      }
    }
  }
}

interface ScenarioPeriodBuckets {
  candidate: IAutoExecutionOptimizerCandidate;
  byDate: IAutoExecutionDrilldownBucket[];
  byWeek: IAutoExecutionDrilldownBucket[];
  byMonth: IAutoExecutionDrilldownBucket[];
}

function computeBestByPeriodMatrix(
  entries: ScenarioPeriodBuckets[],
  overallWinner: IAutoExecutionOptimizerCandidate,
  isSingleCurrency: boolean,
  primaryCurrency?: string
): {
  byMonth: IAutoExecutionPeriodBestRow[];
  byWeek: IAutoExecutionPeriodBestRow[];
  byDay: IAutoExecutionPeriodBestRow[];
} {
  const nonBase = entries.filter((e) => e.candidate.category !== 'BASELINE');
  const overallEntry = entries.find((e) => e.candidate.id === overallWinner.id) || nonBase[0] || entries[0];
  if (!overallEntry || nonBase.length === 0) {
    return { byMonth: [], byWeek: [], byDay: [] };
  }

  const buildForGranularity = (
    granularity: 'MONTH' | 'WEEK' | 'DAY',
    getter: (e: ScenarioPeriodBuckets) => IAutoExecutionDrilldownBucket[],
    maxRows: number
  ): IAutoExecutionPeriodBestRow[] => {
    const baseBuckets = getter(overallEntry).slice(0, maxRows);
    const overallMap = new Map(baseBuckets.map((b) => [b.key, b]));

    const bucketMapsByCand = nonBase.map((e) => ({
      candidate: e.candidate,
      map: new Map(getter(e).map((b) => [b.key, b])),
    }));

    const rows: IAutoExecutionPeriodBestRow[] = [];
    for (const ov of baseBuckets) {
      let bestCand = overallEntry.candidate;
      let bestBucket = ov;
      let bestMetric =
        isSingleCurrency && ov.byCurrency.length === 1
          ? ov.byCurrency[0].simulatedNetPnL
          : ov.simulatedTotalR;

      for (const item of bucketMapsByCand) {
        const b = item.map.get(ov.key);
        if (!b) continue;
        const m =
          isSingleCurrency && b.byCurrency.length === 1
            ? b.byCurrency[0].simulatedNetPnL
            : b.simulatedTotalR;
        if (m > bestMetric) {
          bestMetric = m;
          bestCand = item.candidate;
          bestBucket = b;
        }
      }

      const ovNow = overallMap.get(ov.key) || ov;
      rows.push({
        periodKey: ov.key,
        periodLabel: ov.label,
        granularity,
        tradesCount: ov.tradesCount,
        isSingleCurrency,
        primaryCurrency,
        actualTotalR: ov.actualTotalR,
        actualByCurrency: ov.byCurrency,
        bestScenarioId: bestCand.id,
        bestScenarioName: bestCand.name,
        bestRuleSummary: bestCand.ruleSummary,
        bestSimulatedR: bestBucket.simulatedTotalR,
        bestDeltaR: bestBucket.deltaR,
        bestByCurrency: bestBucket.byCurrency,
        overallBestSimulatedR: ovNow.simulatedTotalR,
        overallBestDeltaR: ovNow.deltaR,
        overallBestByCurrency: ovNow.byCurrency,
        overallMatchesBest: bestCand.id === overallWinner.id,
      });
    }
    return rows;
  };

  return {
    byMonth: buildForGranularity('MONTH', (e) => e.byMonth, 12),
    byWeek: buildForGranularity('WEEK', (e) => e.byWeek, 16),
    byDay: buildForGranularity('DAY', (e) => e.byDate, 20),
  };
}

function finalizeOptimizerResult(
  catalog: OptimizerScenarioDefinition[],
  candidates: IAutoExecutionOptimizerCandidate[],
  meta: {
    objective: OptimizationObjective;
    symbolFilter?: string;
    tradesEvaluated: number;
    skippedNoRiskCount: number;
    candleReplayedCount: number;
    mfeEstimatedCount: number;
    candleCoveragePercent: number;
    totalCandlesScanned: number;
    allowPostExitCandles: boolean;
    avgRiskUnitMoney?: number;
    bySymbolBest?: IAutoExecutionSymbolBest[];
    byDirectionBest?: IAutoExecutionDirectionBest[];
    bySessionBest?: IAutoExecutionSessionBest[];
    byRegimeBest?: IAutoExecutionRegimeBest[];
    byStrategyBest?: IAutoExecutionStrategyBest[];
    periodEntries?: ScenarioPeriodBuckets[];
  }
): IAutoExecutionOptimizerResult {
  // Flag isolated overfit spikes before final ranking
  applyNeighborStabilityCheck(candidates);

  const actualBaseline = candidates.find((c) => c.category === 'BASELINE') || candidates[0];
  const nonBaseline = candidates.filter((c) => c.category !== 'BASELINE');
  const isSingleCurrency = actualBaseline?.byCurrency?.length === 1;
  const primaryCurrency = isSingleCurrency ? actualBaseline.byCurrency[0].currency : undefined;

  const ranked = [...nonBaseline].sort((a, b) => {
    if (b.objectiveScore !== a.objectiveScore) return b.objectiveScore - a.objectiveScore;
    return compareByProfit(a, b, isSingleCurrency);
  });
  ranked.forEach((c, idx) => {
    c.rank = idx + 1;
  });
  actualBaseline.rank = ranked.length + 1;

  const maxProfitScenario =
    [...nonBaseline].sort((a, b) => compareByProfit(a, b, isSingleCurrency))[0] || actualBaseline;

  const bestConsistentScenario =
    [...nonBaseline].sort((a, b) => {
      const sA = computeCandidateScores(a, 'CONSISTENT_PROFIT', meta.avgRiskUnitMoney).objectiveScore;
      const sB = computeCandidateScores(b, 'CONSISTENT_PROFIT', meta.avgRiskUnitMoney).objectiveScore;
      return sB - sA;
    })[0] || actualBaseline;

  const bestEdgeScenario =
    [...nonBaseline].sort((a, b) => {
      const sA = computeCandidateScores(a, 'BEST_EDGE', meta.avgRiskUnitMoney).objectiveScore;
      const sB = computeCandidateScores(b, 'BEST_EDGE', meta.avgRiskUnitMoney).objectiveScore;
      return sB - sA;
    })[0] || actualBaseline;

  const highRrCandidates = nonBaseline.filter(
    (c) =>
      c.category === 'HIGH_RR_RUNNER' ||
      (c.rrTierLabel && ['1:3', '1:4', '1:5', '1:6', '1:7', '1:8', '1:10', '1:12', '1:15'].includes(c.rrTierLabel))
  );
  const bestHighRrScenario =
    highRrCandidates.length > 0
      ? [...highRrCandidates].sort((a, b) => compareByProfit(a, b, isSingleCurrency))[0]
      : null;

  const bestPropSafeScenario =
    [...nonBaseline].sort((a, b) => {
      const sA = computeCandidateScores(a, 'PROP_SAFE', meta.avgRiskUnitMoney).objectiveScore;
      const sB = computeCandidateScores(b, 'PROP_SAFE', meta.avgRiskUnitMoney).objectiveScore;
      return sB - sA;
    })[0] || actualBaseline;

  const categoryOrder: OptimizerScenarioCategory[] = [
    'FIXED_RR_FULL',
    'HIGH_RR_RUNNER',
    'HYBRID_PRO',
    'PARTIAL_LADDER',
    'DYNAMIC_TRAIL',
    'GIVEBACK_SHIELD',
    'PURE_AUTO_BE',
    'BASELINE',
  ];

  const categoryBest: IAutoExecutionCategoryBest[] = categoryOrder
    .map((cat) => {
      const group = candidates.filter((c) => c.category === cat);
      if (group.length === 0) return null;
      const sortedGroup = [...group].sort((a, b) => compareByProfit(a, b, isSingleCurrency));
      return {
        category: cat,
        categoryLabel: CATEGORY_META[cat].label,
        description: CATEGORY_META[cat].description,
        scenariosTested: group.length,
        profitableCount: group.filter((g) =>
          isSingleCurrency && typeof g.simulatedPrimaryPnL === 'number'
            ? g.simulatedPrimaryPnL > 0
            : g.simulatedTotalR > 0
        ).length,
        bestScenario: sortedGroup[0],
      };
    })
    .filter((x): x is IAutoExecutionCategoryBest => x !== null);

  const rrTierBuckets = new Map<number, IAutoExecutionOptimizerCandidate[]>();
  for (let i = 0; i < catalog.length; i++) {
    const rr = catalog[i].rrMultiple;
    if (!rr) continue;
    const cand = candidates[i];
    const arr = rrTierBuckets.get(rr) || [];
    arr.push(cand);
    rrTierBuckets.set(rr, arr);
  }

  const rrTierMatrix: IAutoExecutionRrTierSummary[] = Array.from(rrTierBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rrMultiple, list]) => {
      const best = [...list].sort((a, b) => compareByProfit(a, b, isSingleCurrency))[0];
      return {
        rrMultiple,
        rrLabel: `1:${rrMultiple}`,
        scenariosTestedInTier: list.length,
        bestScenario: best,
      };
    });

  const beatingActualCount = nonBaseline.filter((c) => c.beatsActual).length;
  const consistentEdgeCount = nonBaseline.filter((c) => c.consistency.badge === 'CONSISTENT_EDGE').length;
  const anyScenarioBeatsActual = beatingActualCount > 0;

  const warnings: string[] = [];
  if (meta.skippedNoRiskCount > 0) {
    warnings.push(
      `${meta.skippedNoRiskCount} closed trade(s) had no Initial Stop Loss or 1R risk recorded and were skipped so calculations stay 100% exact.`
    );
  }
  if (!anyScenarioBeatsActual && meta.tradesEvaluated > 0) {
    warnings.push(
      'Your manual exits already outperformed every automated rule in this date range — keeping manual management or loosening triggers is currently more profitable.'
    );
  } else if (consistentEdgeCount === 0 && maxProfitScenario.consistency.isSingleTradeSpike) {
    warnings.push(
      `Outlier Warning: The top raw profit rule ("${maxProfitScenario.name}") got ${maxProfitScenario.consistency.top1ContributionPercent}% of its extra gain from 1 trade (${maxProfitScenario.consistency.top1TradeSymbol} on ${maxProfitScenario.consistency.top1TradeDate}). Expand your date range (30–90+ days) to confirm multi-trade consistency before arming live.`
    );
  }
  if (meta.tradesEvaluated < 15) {
    warnings.push(
      `Small sample size (${meta.tradesEvaluated} evaluated trades). Treat top settings as directional guidance until you reach 25+ trades.`
    );
  }
  if (meta.candleCoveragePercent < 60 && meta.tradesEvaluated > 0) {
    warnings.push(
      `Only ${meta.candleCoveragePercent}% of trades have stored 1m/5m OHLC candles; remaining trades used MFE peak estimates. Enable "Exact Candles Only" for strict bar-by-bar verification.`
    );
  }
  if (meta.allowPostExitCandles) {
    warnings.push(
      'Hypothetical Post-Exit Continuation is ON: Fixed-Target scenarios keep holding past your actual exit until target, original -1R SL, or snapshot end (this can turn early winners into losses if price reverses after exit).'
    );
  }

  const finalBySymbolBest: IAutoExecutionSymbolBest[] =
    meta.bySymbolBest !== undefined
      ? meta.bySymbolBest
      : meta.symbolFilter && meta.tradesEvaluated > 0
        ? [
            {
              symbol: meta.symbolFilter,
              tradesCount: meta.tradesEvaluated,
              candleReplayedCount: meta.candleReplayedCount,
              isSingleCurrency,
              primaryCurrency,
              actualTotalR: actualBaseline.actualTotalR,
              actualPrimaryPnL: actualBaseline.actualPrimaryPnL,
              beatingActualCount,
              consistentEdgeCount,
              anyScenarioBeatsActual,
              bestConsistentScenario,
              maxProfitScenario,
            },
          ]
        : [];

  return {
    objective: meta.objective,
    symbolFilter: meta.symbolFilter,
    tradesEvaluated: meta.tradesEvaluated,
    skippedNoRiskCount: meta.skippedNoRiskCount,
    candleReplayedCount: meta.candleReplayedCount,
    mfeEstimatedCount: meta.mfeEstimatedCount,
    candleCoveragePercent: meta.candleCoveragePercent,
    totalCandlesScanned: meta.totalCandlesScanned,
    allowPostExitCandles: meta.allowPostExitCandles,
    isSingleCurrency,
    primaryCurrency,
    anyScenarioBeatsActual,
    totalScenariosTested: nonBaseline.length,
    profitableScenariosCount: nonBaseline.filter((c) =>
      isSingleCurrency && typeof c.simulatedPrimaryPnL === 'number'
        ? c.simulatedPrimaryPnL > 0
        : c.simulatedTotalR > 0
    ).length,
    beatingActualCount,
    consistentEdgeCount,
    robustEdgeCount: nonBaseline.filter((c) => c.robustness === 'ROBUST_EDGE').length,
    actualBaseline,
    bestConsistentScenario,
    maxProfitScenario,
    bestEdgeScenario,
    bestHighRrScenario,
    bestPropSafeScenario,
    categoryBest,
    rrTierMatrix,
    bySymbolBest: finalBySymbolBest,
    byDirectionBest: meta.byDirectionBest,
    bySessionBest: meta.bySessionBest,
    byRegimeBest: meta.byRegimeBest,
    byStrategyBest: meta.byStrategyBest,
    bestByPeriod: meta.periodEntries
      ? computeBestByPeriodMatrix(
          meta.periodEntries,
          ranked[0] || bestConsistentScenario,
          isSingleCurrency,
          primaryCurrency
        )
      : undefined,
    topScenarios: ranked.slice(0, 30),
    allScenarios: ranked.map((c) =>
      c.periodTelemetry
        ? {
            ...c,
            periodTelemetry: {
              ...c.periodTelemetry,
              recentWindows: [],
              byWeek: [],
              byMonth: [],
            },
          }
        : c
    ),
    warnings,
  };
}

/**
 * Synchronous Exhaustive Multi-Scenario Auto-Optimizer (ideal for deterministic unit tests & fast runs).
 */
export function optimizeAutoExecutionRules(
  trades: SimulationHistoricalTrade[],
  input: IAutoExecutionOptimizerInput = {},
  onProgress?: (ev: OptimizerProgressEvent) => void
): IAutoExecutionOptimizerResult {
  const objective: OptimizationObjective = input.objective || 'CONSISTENT_PROFIT';
  const allowPostExitCandles = Boolean(input.allowPostExitCandles);
  const symbolFilter =
    input.symbol && input.symbol.trim().toUpperCase() !== 'ALL'
      ? input.symbol.trim().toUpperCase()
      : undefined;
  const dirFilter = input.direction && input.direction !== 'ALL' ? input.direction : undefined;
  const sessFilter =
    input.session && input.session.trim().toUpperCase() !== 'ALL'
      ? input.session.trim().toUpperCase()
      : undefined;
  const regimeFilter = input.marketRegime && input.marketRegime !== 'ALL' ? input.marketRegime : undefined;
  const stratFilter =
    input.strategyName && input.strategyName.trim().toUpperCase() !== 'ALL'
      ? input.strategyName.trim().toUpperCase()
      : undefined;
  const scopedTrades = trades.filter((t) => {
    if (symbolFilter && (t.symbol || '').trim().toUpperCase() !== symbolFilter) return false;
    if (dirFilter && (t.direction || 'LONG') !== dirFilter) return false;
    if (sessFilter) {
      const s = (t.session || classifyTradingSession(t.entryTimeMs, t.currency)).toUpperCase();
      if (s !== sessFilter) return false;
    }
    if (regimeFilter && classifyMarketRegime(t) !== regimeFilter) return false;
    if (stratFilter && (t.strategyName || 'UNCLASSIFIED').trim().toUpperCase() !== stratFilter) return false;
    return true;
  });
  const chronologicalTrades = [...scopedTrades].sort(
    (a, b) => (a.entryTimeMs ?? Date.parse(a.date || '1970-01-01')) - (b.entryTimeMs ?? Date.parse(b.date || '1970-01-01'))
  );
  const splitIdx = Math.max(1, Math.floor(chronologicalTrades.length * 0.7));
  const canWalkForward = chronologicalTrades.length >= 8;
  const inSampleTrades = canWalkForward ? chronologicalTrades.slice(0, splitIdx) : [];
  const outOfSampleTrades = canWalkForward ? chronologicalTrades.slice(splitIdx) : [];
  const avgRiskUnitMoney = computeAverageRiskUnitMoney(chronologicalTrades);

  const catalog = buildOptimizerScenarioCatalog(input);
  const candidates: IAutoExecutionOptimizerCandidate[] = [];
  const periodEntries: ScenarioPeriodBuckets[] = [];
  let tradesEvaluated = 0;
  let skippedNoRiskCount = 0;
  let candleReplayedCount = 0;
  let mfeEstimatedCount = 0;
  let candleCoveragePercent = 0;
  let totalCandlesScanned = 0;
  let runningBestScore = -Infinity;
  let runningBestTotalR = 0;
  let runningBestDeltaR = 0;
  let runningBestName = '';

  for (let i = 0; i < catalog.length; i++) {
    const scn = catalog[i];
    const evalRes = evaluateSingleScenario(
      scn,
      chronologicalTrades,
      inSampleTrades,
      outOfSampleTrades,
      canWalkForward,
      objective,
      avgRiskUnitMoney
    );
    if (i === 0) {
      tradesEvaluated = evalRes.tradesEvaluated;
      skippedNoRiskCount = evalRes.skippedNoRiskCount;
      candleReplayedCount = evalRes.candleReplayedCount;
      mfeEstimatedCount = evalRes.mfeEstimatedCount;
      candleCoveragePercent = evalRes.candleCoveragePercent;
      totalCandlesScanned = evalRes.totalCandlesScanned;
    } else if (evalRes.totalCandlesScanned > totalCandlesScanned) {
      totalCandlesScanned = evalRes.totalCandlesScanned;
    }
    candidates.push(evalRes.candidate);
    periodEntries.push({
      candidate: evalRes.candidate,
      byDate: evalRes.byDate,
      byWeek: evalRes.byWeek,
      byMonth: evalRes.byMonth,
    });

    const trackMetric =
      typeof evalRes.candidate.simulatedPrimaryPnL === 'number'
        ? evalRes.candidate.simulatedPrimaryPnL
        : evalRes.candidate.simulatedTotalR;
    if (scn.category !== 'BASELINE' && trackMetric > runningBestScore) {
      runningBestScore = trackMetric;
      runningBestTotalR = evalRes.candidate.simulatedTotalR;
      runningBestDeltaR = evalRes.candidate.deltaR;
      runningBestName = scn.name;
    }

    onProgress?.({
      completed: i + 1,
      total: catalog.length,
      scenarioName: scn.name,
      bestSoFarName: runningBestName || scn.name,
      bestSoFarTotalR: Number.isFinite(runningBestScore) ? runningBestTotalR : evalRes.candidate.simulatedTotalR,
      bestSoFarDeltaR: Number.isFinite(runningBestScore) ? runningBestDeltaR : evalRes.candidate.deltaR,
    });
  }

  // Stage-2 Local Neighborhood Refinement around top 2 coarse winners
  if (input.enableLocalRefinement !== false && chronologicalTrades.length >= 8) {
    const coarseTop = [...candidates]
      .filter((c) => c.category !== 'BASELINE' && c.beatsActual)
      .sort((a, b) => b.objectiveScore - a.objectiveScore);
    const fineScenarios = buildLocalRefinementScenarios(coarseTop, catalog.length + 1);
    for (const fineScn of fineScenarios) {
      const evalRes = evaluateSingleScenario(
        fineScn,
        chronologicalTrades,
        inSampleTrades,
        outOfSampleTrades,
        canWalkForward,
        objective,
        avgRiskUnitMoney
      );
      evalRes.candidate.isLocallyRefined = true;
      catalog.push(fineScn);
      candidates.push(evalRes.candidate);
      periodEntries.push({
        candidate: evalRes.candidate,
        byDate: evalRes.byDate,
        byWeek: evalRes.byWeek,
        byMonth: evalRes.byMonth,
      });
    }
  }

  const distinctSyms = new Set(chronologicalTrades.map((t) => (t.symbol || 'UNKNOWN').trim().toUpperCase()));
  const bySymbolBest =
    !symbolFilter && distinctSyms.size > 1
      ? computePerSymbolBestMatrix(chronologicalTrades, catalog, objective)
      : undefined;
  const resolvedSymFilter = symbolFilter || (distinctSyms.size === 1 ? Array.from(distinctSyms)[0] : undefined);

  const { byDirectionBest, bySessionBest, byRegimeBest, byStrategyBest } =
    chronologicalTrades.length >= 4
      ? computeDirectionAndSessionBest(chronologicalTrades, catalog, objective, candidates)
      : { byDirectionBest: [], bySessionBest: [], byRegimeBest: [], byStrategyBest: [] };

  return finalizeOptimizerResult(catalog, candidates, {
    objective,
    symbolFilter: resolvedSymFilter,
    tradesEvaluated,
    skippedNoRiskCount,
    candleReplayedCount,
    mfeEstimatedCount,
    candleCoveragePercent,
    totalCandlesScanned,
    allowPostExitCandles,
    avgRiskUnitMoney,
    bySymbolBest,
    byDirectionBest,
    bySessionBest,
    byRegimeBest,
    byStrategyBest,
    periodEntries,
  });
}

/**
 * Event-loop friendly async Auto-Optimizer that yields every 6 scenarios so live HTTP polling
 * streams smooth 0% -> 100% progress updates without blocking Fastify.
 */
export async function optimizeAutoExecutionRulesAsync(
  trades: SimulationHistoricalTrade[],
  input: IAutoExecutionOptimizerInput = {},
  onProgress?: (ev: OptimizerProgressEvent) => void
): Promise<IAutoExecutionOptimizerResult> {
  const objective: OptimizationObjective = input.objective || 'CONSISTENT_PROFIT';
  const allowPostExitCandles = Boolean(input.allowPostExitCandles);
  const symbolFilter =
    input.symbol && input.symbol.trim().toUpperCase() !== 'ALL'
      ? input.symbol.trim().toUpperCase()
      : undefined;
  const dirFilter = input.direction && input.direction !== 'ALL' ? input.direction : undefined;
  const sessFilter =
    input.session && input.session.trim().toUpperCase() !== 'ALL'
      ? input.session.trim().toUpperCase()
      : undefined;
  const regimeFilter = input.marketRegime && input.marketRegime !== 'ALL' ? input.marketRegime : undefined;
  const stratFilter =
    input.strategyName && input.strategyName.trim().toUpperCase() !== 'ALL'
      ? input.strategyName.trim().toUpperCase()
      : undefined;
  const scopedTrades = trades.filter((t) => {
    if (symbolFilter && (t.symbol || '').trim().toUpperCase() !== symbolFilter) return false;
    if (dirFilter && (t.direction || 'LONG') !== dirFilter) return false;
    if (sessFilter) {
      const s = (t.session || classifyTradingSession(t.entryTimeMs, t.currency)).toUpperCase();
      if (s !== sessFilter) return false;
    }
    if (regimeFilter && classifyMarketRegime(t) !== regimeFilter) return false;
    if (stratFilter && (t.strategyName || 'UNCLASSIFIED').trim().toUpperCase() !== stratFilter) return false;
    return true;
  });
  const chronologicalTrades = [...scopedTrades].sort(
    (a, b) => (a.entryTimeMs ?? Date.parse(a.date || '1970-01-01')) - (b.entryTimeMs ?? Date.parse(b.date || '1970-01-01'))
  );
  const splitIdx = Math.max(1, Math.floor(chronologicalTrades.length * 0.7));
  const canWalkForward = chronologicalTrades.length >= 8;
  const inSampleTrades = canWalkForward ? chronologicalTrades.slice(0, splitIdx) : [];
  const outOfSampleTrades = canWalkForward ? chronologicalTrades.slice(splitIdx) : [];
  const avgRiskUnitMoney = computeAverageRiskUnitMoney(chronologicalTrades);

  const catalog = buildOptimizerScenarioCatalog(input);
  const candidates: IAutoExecutionOptimizerCandidate[] = [];
  const periodEntries: ScenarioPeriodBuckets[] = [];
  let tradesEvaluated = 0;
  let skippedNoRiskCount = 0;
  let candleReplayedCount = 0;
  let mfeEstimatedCount = 0;
  let candleCoveragePercent = 0;
  let totalCandlesScanned = 0;
  let runningBestScore = -Infinity;
  let runningBestTotalR = 0;
  let runningBestDeltaR = 0;
  let runningBestName = '';

  for (let i = 0; i < catalog.length; i++) {
    const scn = catalog[i];
    const evalRes = evaluateSingleScenario(
      scn,
      chronologicalTrades,
      inSampleTrades,
      outOfSampleTrades,
      canWalkForward,
      objective,
      avgRiskUnitMoney
    );
    if (i === 0) {
      tradesEvaluated = evalRes.tradesEvaluated;
      skippedNoRiskCount = evalRes.skippedNoRiskCount;
      candleReplayedCount = evalRes.candleReplayedCount;
      mfeEstimatedCount = evalRes.mfeEstimatedCount;
      candleCoveragePercent = evalRes.candleCoveragePercent;
      totalCandlesScanned = evalRes.totalCandlesScanned;
    } else if (evalRes.totalCandlesScanned > totalCandlesScanned) {
      totalCandlesScanned = evalRes.totalCandlesScanned;
    }
    candidates.push(evalRes.candidate);
    periodEntries.push({
      candidate: evalRes.candidate,
      byDate: evalRes.byDate,
      byWeek: evalRes.byWeek,
      byMonth: evalRes.byMonth,
    });

    const trackMetric =
      typeof evalRes.candidate.simulatedPrimaryPnL === 'number'
        ? evalRes.candidate.simulatedPrimaryPnL
        : evalRes.candidate.simulatedTotalR;
    if (scn.category !== 'BASELINE' && trackMetric > runningBestScore) {
      runningBestScore = trackMetric;
      runningBestTotalR = evalRes.candidate.simulatedTotalR;
      runningBestDeltaR = evalRes.candidate.deltaR;
      runningBestName = scn.name;
    }

    onProgress?.({
      completed: i + 1,
      total: catalog.length,
      scenarioName: scn.name,
      bestSoFarName: runningBestName || scn.name,
      bestSoFarTotalR: Number.isFinite(runningBestScore) ? runningBestTotalR : evalRes.candidate.simulatedTotalR,
      bestSoFarDeltaR: Number.isFinite(runningBestScore) ? runningBestDeltaR : evalRes.candidate.deltaR,
    });

    if ((i + 1) % 6 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // Stage-2 Local Neighborhood Refinement around top 2 coarse winners
  if (input.enableLocalRefinement !== false && chronologicalTrades.length >= 8) {
    const coarseTop = [...candidates]
      .filter((c) => c.category !== 'BASELINE' && c.beatsActual)
      .sort((a, b) => b.objectiveScore - a.objectiveScore);
    const fineScenarios = buildLocalRefinementScenarios(coarseTop, catalog.length + 1);
    for (const fineScn of fineScenarios) {
      const evalRes = evaluateSingleScenario(
        fineScn,
        chronologicalTrades,
        inSampleTrades,
        outOfSampleTrades,
        canWalkForward,
        objective,
        avgRiskUnitMoney
      );
      evalRes.candidate.isLocallyRefined = true;
      catalog.push(fineScn);
      candidates.push(evalRes.candidate);
      periodEntries.push({
        candidate: evalRes.candidate,
        byDate: evalRes.byDate,
        byWeek: evalRes.byWeek,
        byMonth: evalRes.byMonth,
      });
    }
  }

  const distinctSyms = new Set(chronologicalTrades.map((t) => (t.symbol || 'UNKNOWN').trim().toUpperCase()));
  const bySymbolBest =
    !symbolFilter && distinctSyms.size > 1
      ? computePerSymbolBestMatrix(chronologicalTrades, catalog, objective)
      : undefined;
  const resolvedSymFilter = symbolFilter || (distinctSyms.size === 1 ? Array.from(distinctSyms)[0] : undefined);

  const { byDirectionBest, bySessionBest, byRegimeBest, byStrategyBest } =
    chronologicalTrades.length >= 4
      ? computeDirectionAndSessionBest(chronologicalTrades, catalog, objective, candidates)
      : { byDirectionBest: [], bySessionBest: [], byRegimeBest: [], byStrategyBest: [] };

  return finalizeOptimizerResult(catalog, candidates, {
    objective,
    symbolFilter: resolvedSymFilter,
    tradesEvaluated,
    skippedNoRiskCount,
    candleReplayedCount,
    mfeEstimatedCount,
    candleCoveragePercent,
    totalCandlesScanned,
    allowPostExitCandles,
    avgRiskUnitMoney,
    bySymbolBest,
    byDirectionBest,
    bySessionBest,
    byRegimeBest,
    byStrategyBest,
    periodEntries,
  });
}
