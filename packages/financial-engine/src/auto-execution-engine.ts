import Decimal from './decimal.js';
import { calculateIndianCharges } from './charges.js';
import { FeeModelRegistry } from './registries/fee-registry.js';
import type {
  AssetClass,
  ConsistencyBadge,
  EdgeFreshnessBadge,
  FeeModelKey,
  IAutoExecutionConsistencyMetrics,
  IAutoExecutionDrilldownBucket,
  IAutoExecutionEquityPoint,
  IAutoExecutionPeriodTelemetry,
  IAutoExecutionPeriodWindow,
  IAutoExecutionSimulationCurrencyBreakdown,
  IAutoExecutionSimulationInput,
  IAutoExecutionSimulationResult,
  IAutoExecutionSimulationTradeRow,
  IAutoExecutionSimulationTranche,
  IRiskLabResult,
  IRiskLabSizingRow,
  IRiskLabSlRow,
  MarketRegimeType,
  MarketSegment,
} from '@tradevault/shared';

function roundToTick(price: Decimal, tickSize: number, direction: 'LONG' | 'SHORT'): number {
  const tick = new Decimal(tickSize > 0 ? tickSize : 0.01);
  // For LONG SL, floor to tick so we never overshoot above LTP; for SHORT SL, ceil to tick
  const steps =
    direction === 'LONG'
      ? price.dividedBy(tick).floor()
      : price.dividedBy(tick).ceil();
  return Number(steps.times(tick).toFixed(6));
}

export interface DynamicTrailingInput {
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  currentLtp: number;
  peakPrice?: number;
  initialStopLoss?: number;
  currentStopLoss?: number;
  currentR: number;
  peakR?: number;
  tickSize?: number;
  beCushionTicks?: number;
  autoBreakevenEnabled?: boolean;
  autoBreakevenTriggerR?: number;
  dynamicTrailingEnabled?: boolean;
  dynamicTriggerR?: number;
  dynamicTrailType?: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE';
  dynamicStepR?: number;
  dynamicTrailPoints?: number;
  recentSwingPrice?: number;
}

export interface DynamicTrailingEvaluation {
  shouldModifySl: boolean;
  newStopLoss?: number;
  triggerType?: 'AUTO_BREAKEVEN' | 'DYNAMIC_STEP_R' | 'DYNAMIC_POINTS' | 'DYNAMIC_SWING';
  reason?: string;
}

/**
 * Pure Decimal.js evaluator for standalone Auto-Breakeven + Continuous Dynamic Trailing SL.
 * Enforces the strict favorable-only invariant (NEVER widens stop loss, NEVER crosses current LTP).
 */
export function evaluateDynamicTrailingStop(input: DynamicTrailingInput): DynamicTrailingEvaluation {
  const {
    direction,
    entryPrice,
    currentLtp,
    initialStopLoss,
    currentStopLoss,
    currentR,
    tickSize = 0.05,
    beCushionTicks = 2,
  } = input;

  if (!entryPrice || entryPrice <= 0 || !currentLtp || currentLtp <= 0) {
    return { shouldModifySl: false };
  }

  const entryD = new Decimal(entryPrice);
  const ltpD = new Decimal(currentLtp);
  const tickD = new Decimal(tickSize > 0 ? tickSize : 0.05);
  const cushionD = tickD.times(Math.max(0, beCushionTicks));
  const riskDistD =
    initialStopLoss && initialStopLoss > 0
      ? entryD.minus(initialStopLoss).abs()
      : new Decimal(0);

  const candidates: Array<{
    sl: Decimal;
    type: 'AUTO_BREAKEVEN' | 'DYNAMIC_STEP_R' | 'DYNAMIC_POINTS' | 'DYNAMIC_SWING';
    reason: string;
  }> = [];

  // 1. Standalone Auto-Breakeven trigger
  const beTriggerR = input.autoBreakevenTriggerR ?? 1.0;
  if (input.autoBreakevenEnabled && currentR >= beTriggerR) {
    const beSl = direction === 'LONG' ? entryD.plus(cushionD) : entryD.minus(cushionD);
    candidates.push({
      sl: beSl,
      type: 'AUTO_BREAKEVEN',
      reason: `Auto-BE triggered at +${currentR.toFixed(2)}R (threshold +${beTriggerR}R)`,
    });
  }

  // 2. Continuous Dynamic Trailing SL
  const dynTriggerR = input.dynamicTriggerR ?? 1.5;
  const effectivePeakR = Math.max(currentR, input.peakR ?? currentR);
  if (input.dynamicTrailingEnabled && effectivePeakR >= dynTriggerR) {
    const mode = input.dynamicTrailType || 'STEP_R';

    if (mode === 'STEP_R' && riskDistD.gt(0)) {
      const stepR = Math.max(0.25, input.dynamicStepR ?? 0.5);
      // Lock in R one full step behind current R floor (e.g., at +2.1R with 0.5R step -> lock +1.5R)
      const steppedR = new Decimal(currentR).dividedBy(stepR).floor().times(stepR).minus(stepR);
      if (steppedR.gte(0)) {
        const offset = riskDistD.times(steppedR);
        const stepSl =
          direction === 'LONG'
            ? entryD.plus(offset).plus(steppedR.eq(0) ? cushionD : 0)
            : entryD.minus(offset).minus(steppedR.eq(0) ? cushionD : 0);
        candidates.push({
          sl: stepSl,
          type: 'DYNAMIC_STEP_R',
          reason: `Step-R trail locked +${steppedR.toFixed(2)}R at +${currentR.toFixed(2)}R`,
        });
      }
    } else if (mode === 'HIGH_WATER_POINTS') {
      const trailPts = new Decimal(Math.max(tickSize, input.dynamicTrailPoints ?? 15));
      const anchor =
        input.peakPrice && input.peakPrice > 0
          ? direction === 'LONG'
            ? Decimal.max(ltpD, input.peakPrice)
            : Decimal.min(ltpD, input.peakPrice)
          : ltpD;
      const ptsSl = direction === 'LONG' ? anchor.minus(trailPts) : anchor.plus(trailPts);
      candidates.push({
        sl: ptsSl,
        type: 'DYNAMIC_POINTS',
        reason: `High-water trail (${trailPts.toFixed(2)} pts behind ${anchor.toFixed(2)})`,
      });
    } else if (mode === 'SWING_CANDLE' && input.recentSwingPrice && input.recentSwingPrice > 0) {
      const swingD = new Decimal(input.recentSwingPrice);
      const swingSl = direction === 'LONG' ? swingD.minus(cushionD) : swingD.plus(cushionD);
      candidates.push({
        sl: swingSl,
        type: 'DYNAMIC_SWING',
        reason: `Swing-candle trail behind ${swingD.toFixed(2)}`,
      });
    }
  }

  if (candidates.length === 0) {
    return { shouldModifySl: false };
  }

  // Pick the most protective valid candidate (strictly on the safe side of LTP and tighter than current SL)
  const minBufferFromLtp = tickD.times(2);
  let best: (typeof candidates)[0] | null = null;

  for (const c of candidates) {
    // Must stay safely behind current LTP so we don't immediately stop out due to crossing price
    if (direction === 'LONG' && c.sl.gte(ltpD.minus(minBufferFromLtp))) continue;
    if (direction === 'SHORT' && c.sl.lte(ltpD.plus(minBufferFromLtp))) continue;

    if (!best) {
      best = c;
    } else if (direction === 'LONG' ? c.sl.gt(best.sl) : c.sl.lt(best.sl)) {
      best = c;
    }
  }

  if (!best) {
    return { shouldModifySl: false };
  }

  const snapped = roundToTick(best.sl, tickSize, direction);
  const currentSlNum = currentStopLoss && currentStopLoss > 0 ? currentStopLoss : undefined;

  // Strict favorable-only invariant (must improve by at least 1 tick)
  if (currentSlNum !== undefined) {
    const diff =
      direction === 'LONG'
        ? new Decimal(snapped).minus(currentSlNum)
        : new Decimal(currentSlNum).minus(snapped);
    if (diff.lt(tickD)) {
      return { shouldModifySl: false };
    }
  }

  return {
    shouldModifySl: true,
    newStopLoss: snapped,
    triggerType: best.type,
    reason: best.reason,
  };
}

export interface EquityKillSwitchInput {
  currency: string;
  todayRealizedPnL: number;
  todayFloatingPnL: number;
  todayTotalR?: number;
  dailyLossLimit?: number; // positive number, e.g. 5000 INR or 250 USD
  equityKillSwitchEnabled?: boolean;
  dailyLossAutoFlattenPercent?: number; // e.g. 90
  dailyProfitTargetLockEnabled?: boolean;
  dailyProfitTargetAmount?: number; // positive number in account currency
  dailyProfitTargetR?: number; // positive R target
  dailyProfitTargetAction?: 'LOCK_BE' | 'FLATTEN_AND_LOCK';
}

export interface EquityKillSwitchEvaluation {
  triggered: boolean;
  action?: 'FLATTEN_DAILY_LOSS' | 'LOCK_BE_PROFIT_TARGET' | 'FLATTEN_PROFIT_TARGET';
  totalDailyPnL: number;
  reason?: string;
}

/**
 * Pure per-account (single-currency) evaluator for Hard Daily Loss Auto-Flatten
 * and Green-Day Profit Target Lock.
 */
export function evaluateEquityKillSwitch(input: EquityKillSwitchInput): EquityKillSwitchEvaluation {
  const totalDailyPnL = new Decimal(input.todayRealizedPnL || 0)
    .plus(input.todayFloatingPnL || 0)
    .toDecimalPlaces(2)
    .toNumber();

  // 1. Hard Daily Loss / Prop Drawdown Kill-Switch (highest priority)
  if (input.equityKillSwitchEnabled && input.dailyLossLimit && input.dailyLossLimit > 0) {
    const thresholdPct = Math.min(100, Math.max(50, input.dailyLossAutoFlattenPercent ?? 90));
    const triggerLoss = new Decimal(input.dailyLossLimit).times(thresholdPct).dividedBy(100);
    if (new Decimal(totalDailyPnL).lte(triggerLoss.negated())) {
      return {
        triggered: true,
        action: 'FLATTEN_DAILY_LOSS',
        totalDailyPnL,
        reason: `Daily equity loss (${totalDailyPnL.toFixed(2)} ${input.currency}) hit ${thresholdPct}% of ${input.dailyLossLimit.toFixed(2)} ${input.currency} limit.`,
      };
    }
  }

  // 2. Green-Day Profit Target Lock
  if (input.dailyProfitTargetLockEnabled) {
    const hitAmount =
      input.dailyProfitTargetAmount &&
      input.dailyProfitTargetAmount > 0 &&
      totalDailyPnL >= input.dailyProfitTargetAmount;
    const hitR =
      input.dailyProfitTargetR &&
      input.dailyProfitTargetR > 0 &&
      typeof input.todayTotalR === 'number' &&
      input.todayTotalR >= input.dailyProfitTargetR;

    if (hitAmount || hitR) {
      const action =
        input.dailyProfitTargetAction === 'FLATTEN_AND_LOCK'
          ? 'FLATTEN_PROFIT_TARGET'
          : 'LOCK_BE_PROFIT_TARGET';
      const detail = hitAmount
        ? `daily P&L +${totalDailyPnL.toFixed(2)} ${input.currency} >= +${input.dailyProfitTargetAmount} ${input.currency}`
        : `daily R +${(input.todayTotalR || 0).toFixed(2)}R >= +${input.dailyProfitTargetR}R`;
      return {
        triggered: true,
        action,
        totalDailyPnL,
        reason: `Green-Day Profit Target reached (${detail}).`,
      };
    }
  }

  return { triggered: false, totalDailyPnL };
}

export type AutoSlCalculationMode =
  | 'HYBRID_ADAPTIVE'
  | 'ATR_VOLATILITY'
  | 'HISTORICAL_MAE'
  | 'RISK_PERCENT'
  | 'FIXED_POINTS';

export interface NakedSlRescueInput {
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  currentLtp: number;
  quantity: number;
  contractMultiplier?: number;
  accountBalance?: number;
  tickSize?: number;
  ageSeconds: number;
  graceSeconds?: number; // 0 = instant on open
  mode?: AutoSlCalculationMode;
  riskPercent?: number; // e.g. 1.0% (also acts as risk ceiling in adaptive modes)
  defaultPoints?: number; // fixed points or fallback stop distance
  atrValue?: number | null; // Live ATR(14) in price points
  atrMultiplier?: number; // e.g. 1.5
  historicalMaePoints?: number | null; // Percentile MAE of past winning trades in price points
  historicalSampleCount?: number;
  minPoints?: number;
  maxPoints?: number;
}

export interface NakedSlRescueEvaluation {
  shouldAttachSl: boolean;
  rescueStopLoss?: number;
  computedDistancePoints?: number;
  sourceUsed?: 'HYBRID' | 'ATR' | 'HISTORICAL_MAE' | 'RISK_PERCENT' | 'FIXED_POINTS';
  wasRiskCapped?: boolean;
  wasClamped?: boolean;
  reason?: string;
}

/**
 * Pure 30-digit Decimal Wilder ATR calculation from OHLC candles.
 * Requires at least 3 valid candles; returns null if insufficient data.
 */
export function computeAtrFromCandles(
  candles: Array<{ high: number; low: number; close: number }>,
  period = 14
): number | null {
  const valid = (candles || []).filter(
    (c) =>
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.high > 0 &&
      c.low > 0
  );
  if (valid.length < 3) return null;

  const trs: Decimal[] = [];
  for (let i = 0; i < valid.length; i++) {
    const h = new Decimal(valid[i].high);
    const l = new Decimal(valid[i].low);
    if (i === 0) {
      trs.push(h.minus(l));
    } else {
      const prevClose = new Decimal(valid[i - 1].close);
      const tr = Decimal.max(
        h.minus(l),
        h.minus(prevClose).abs(),
        l.minus(prevClose).abs()
      );
      trs.push(tr);
    }
  }

  const p = Math.max(2, Math.min(period, trs.length));
  let atr = trs
    .slice(0, p)
    .reduce((acc, v) => acc.plus(v), new Decimal(0))
    .dividedBy(p);

  for (let i = p; i < trs.length; i++) {
    atr = atr.times(p - 1).plus(trs[i]).dividedBy(p);
  }

  const out = Number(atr.toFixed(6));
  return Number.isFinite(out) && out > 0 ? out : null;
}

/**
 * Pure percentile estimator (linear interpolation) for positive numeric samples (e.g. historical winning-trade MAE).
 */
export function computePercentileFromSamples(values: number[], percentile = 80): number | null {
  const clean = (values || [])
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];

  const p = Math.max(1, Math.min(99, percentile)) / 100;
  const idx = p * (clean.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return clean[lo];

  const frac = idx - lo;
  const interp = new Decimal(clean[lo]).plus(
    new Decimal(clean[hi]).minus(clean[lo]).times(frac)
  );
  return Number(interp.toFixed(6));
}

/**
 * Computes an automatic broker Stop-Loss for open positions missing an active SL order.
 * Supports Global, Account, and Instrument-Wise configs across 5 calculation modes:
 * HYBRID_ADAPTIVE (Live ATR + Historical Win-MAE capped by Max Risk %), ATR_VOLATILITY,
 * HISTORICAL_MAE, RISK_PERCENT, and FIXED_POINTS.
 */
export function evaluateNakedPositionRescueSL(input: NakedSlRescueInput): NakedSlRescueEvaluation {
  const grace = Math.max(0, input.graceSeconds ?? 45);
  if (input.ageSeconds < grace) {
    return { shouldAttachSl: false };
  }
  if (!input.entryPrice || input.entryPrice <= 0 || !input.currentLtp || input.currentLtp <= 0 || input.quantity <= 0) {
    return { shouldAttachSl: false };
  }

  const tick = input.tickSize && input.tickSize > 0 ? input.tickSize : 0.05;
  const mult = input.contractMultiplier && input.contractMultiplier > 0 ? input.contractMultiplier : 1;
  const mode: AutoSlCalculationMode = input.mode || 'RISK_PERCENT';

  const fallbackPoints = new Decimal(Math.max(tick * 5, input.defaultPoints ?? 25));

  // Optional Risk-% ceiling / distance from account balance
  let maxRiskDist: Decimal | null = null;
  if (input.accountBalance && input.accountBalance > 0 && input.riskPercent && input.riskPercent > 0) {
    const maxRiskMoney = new Decimal(input.accountBalance).times(input.riskPercent).dividedBy(100);
    const derivedDist = maxRiskMoney.dividedBy(new Decimal(input.quantity).times(mult));
    if (derivedDist.gt(tick * 3)) {
      maxRiskDist = derivedDist;
    }
  }

  // Optional Live ATR distance
  const atrMult = input.atrMultiplier && input.atrMultiplier > 0 ? input.atrMultiplier : 1.5;
  const atrDist =
    input.atrValue && Number.isFinite(input.atrValue) && input.atrValue > 0
      ? new Decimal(input.atrValue).times(atrMult)
      : null;

  // Optional Historical Winning-Trade MAE distance (+10% breathing cushion so noise doesn't clip winners)
  const histDist =
    input.historicalMaePoints && Number.isFinite(input.historicalMaePoints) && input.historicalMaePoints > 0
      ? new Decimal(input.historicalMaePoints).times(1.1)
      : null;

  let stopDist = fallbackPoints;
  let sourceUsed: 'HYBRID' | 'ATR' | 'HISTORICAL_MAE' | 'RISK_PERCENT' | 'FIXED_POINTS' = 'FIXED_POINTS';
  let wasRiskCapped = false;
  let wasClamped = false;

  if (mode === 'FIXED_POINTS') {
    stopDist = fallbackPoints;
    sourceUsed = 'FIXED_POINTS';
  } else if (mode === 'RISK_PERCENT') {
    if (maxRiskDist) {
      stopDist = maxRiskDist;
      sourceUsed = 'RISK_PERCENT';
    } else {
      stopDist = fallbackPoints;
      sourceUsed = 'FIXED_POINTS';
    }
  } else if (mode === 'ATR_VOLATILITY') {
    if (atrDist) {
      stopDist = atrDist;
      sourceUsed = 'ATR';
    } else if (maxRiskDist) {
      stopDist = maxRiskDist;
      sourceUsed = 'RISK_PERCENT';
    } else {
      stopDist = fallbackPoints;
      sourceUsed = 'FIXED_POINTS';
    }
  } else if (mode === 'HISTORICAL_MAE') {
    if (histDist) {
      stopDist = histDist;
      sourceUsed = 'HISTORICAL_MAE';
    } else if (maxRiskDist) {
      stopDist = maxRiskDist;
      sourceUsed = 'RISK_PERCENT';
    } else {
      stopDist = fallbackPoints;
      sourceUsed = 'FIXED_POINTS';
    }
  } else {
    // HYBRID_ADAPTIVE: blend live ATR volatility (55%) + historical win-MAE (45%)
    if (atrDist && histDist) {
      stopDist = atrDist.times(0.55).plus(histDist.times(0.45));
      sourceUsed = 'HYBRID';
    } else if (atrDist) {
      stopDist = atrDist;
      sourceUsed = 'ATR';
    } else if (histDist) {
      stopDist = histDist;
      sourceUsed = 'HISTORICAL_MAE';
    } else if (maxRiskDist) {
      stopDist = maxRiskDist;
      sourceUsed = 'RISK_PERCENT';
    } else {
      stopDist = fallbackPoints;
      sourceUsed = 'FIXED_POINTS';
    }
  }

  // In adaptive modes, enforce Max Risk % ceiling so volatility spikes never exceed risk budget
  if (
    (mode === 'HYBRID_ADAPTIVE' || mode === 'ATR_VOLATILITY' || mode === 'HISTORICAL_MAE') &&
    maxRiskDist &&
    stopDist.gt(maxRiskDist)
  ) {
    stopDist = maxRiskDist;
    wasRiskCapped = true;
  }

  // Optional instrument-wise min/max points clamps
  const minFloor = new Decimal(Math.max(tick * 5, input.minPoints && input.minPoints > 0 ? input.minPoints : 0));
  if (stopDist.lt(minFloor)) {
    stopDist = minFloor;
    wasClamped = true;
  }
  if (input.maxPoints && input.maxPoints > 0) {
    const maxCap = new Decimal(input.maxPoints);
    if (stopDist.gt(maxCap)) {
      stopDist = maxCap;
      wasClamped = true;
    }
  }

  // Anchor from the worse of entryPrice and currentLtp so the stop is ALWAYS valid on the broker
  const entryD = new Decimal(input.entryPrice);
  const ltpD = new Decimal(input.currentLtp);
  const rawSl =
    input.direction === 'LONG'
      ? Decimal.min(entryD.minus(stopDist), ltpD.minus(new Decimal(tick).times(5)))
      : Decimal.max(entryD.plus(stopDist), ltpD.plus(new Decimal(tick).times(5)));

  if (rawSl.lte(0)) {
    return { shouldAttachSl: false };
  }

  const rescueStopLoss = roundToTick(rawSl, tick, input.direction);
  const computedDistancePoints = Number(stopDist.toFixed(4));

  const sourceLabel =
    sourceUsed === 'HYBRID'
      ? `Hybrid Adaptive (ATR + ${input.historicalSampleCount ?? 0}-win MAE)`
      : sourceUsed === 'ATR'
      ? `Live ATR (${atrMult}x)`
      : sourceUsed === 'HISTORICAL_MAE'
      ? `Historical Win-MAE (${input.historicalSampleCount ?? 0} wins)`
      : sourceUsed === 'RISK_PERCENT'
      ? `${input.riskPercent}% Account Risk`
      : `Fixed ${computedDistancePoints} pts`;

  const capNote = wasRiskCapped ? ` [capped at ${input.riskPercent}% max risk]` : '';
  const timingNote = grace === 0 ? 'Instant Auto-SL on open' : `Naked position open ${Math.round(input.ageSeconds)}s (>${grace}s grace)`;

  return {
    shouldAttachSl: true,
    rescueStopLoss,
    computedDistancePoints,
    sourceUsed,
    wasRiskCapped,
    wasClamped,
    reason: `${timingNote} — ${sourceLabel}${capNote} -> SL attached at ${rescueStopLoss} (${computedDistancePoints} pts).`,
  };
}

export interface AutoSlReanchorInput {
  initialStopSource?: string | null;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  newStopLoss: number;
  existingInitialStopLoss?: number | null;
  quantity?: number;
  contractMultiplier?: number;
  tradeAgeMinutes?: number;
  calibrationWindowMinutes?: number; // Default 15 mins
  hasExecutedLadderOrBe?: boolean;
}

export interface AutoSlReanchorEvaluation {
  shouldReanchor: boolean;
  newInitialStopLoss?: number;
  recalculatedRiskAmount?: number;
  reason: string;
}

/**
 * Determines whether a broker-terminal SL modification should re-anchor `risk.initialStopLoss`
 * when the original SL was placed automatically (`initialStopSource === 'AUTO_SL'`).
 *
 * Guardrails:
 * 1. Only applies once while `initialStopSource === 'AUTO_SL'` (caller flips source to 'BROKER_ORDERBOOK' after re-anchor).
 * 2. Only applies if the new SL is strictly on the risk side of entry (never overwrites initial SL with BE/profit locks).
 * 3. Never applies after any ladder target or Auto-BE has executed.
 * 4. Only applies within the setup calibration window (default 15 minutes from entry).
 */
export function shouldReanchorAutoInitialStop(input: AutoSlReanchorInput): AutoSlReanchorEvaluation {
  if (input.initialStopSource !== 'AUTO_SL') {
    return { shouldReanchor: false, reason: 'Initial SL was not auto-attached.' };
  }
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0 || !Number.isFinite(input.newStopLoss) || input.newStopLoss <= 0) {
    return { shouldReanchor: false, reason: 'Invalid entry or stop price.' };
  }
  if (input.existingInitialStopLoss && Math.abs(input.newStopLoss - input.existingInitialStopLoss) < 1e-8) {
    return { shouldReanchor: false, reason: 'Stop price unchanged.' };
  }
  if (input.hasExecutedLadderOrBe) {
    return { shouldReanchor: false, reason: 'Trade already executed ladder/breakeven step.' };
  }

  const windowMin = input.calibrationWindowMinutes ?? 15;
  if (typeof input.tradeAgeMinutes === 'number' && Number.isFinite(input.tradeAgeMinutes) && input.tradeAgeMinutes > windowMin) {
    return {
      shouldReanchor: false,
      reason: `Trade age (${input.tradeAgeMinutes.toFixed(1)}m) exceeded ${windowMin}m setup calibration window.`,
    };
  }

  const isRiskSide =
    input.direction === 'LONG'
      ? input.newStopLoss < input.entryPrice
      : input.newStopLoss > input.entryPrice;

  if (!isRiskSide) {
    return {
      shouldReanchor: false,
      reason: 'New SL is at breakeven or in profit — preserving initialStopLoss anchor.',
    };
  }

  let recalculatedRiskAmount: number | undefined;
  const qty = Number(input.quantity || 0);
  const mult = Number(input.contractMultiplier || 1);
  if (qty > 0 && mult > 0) {
    recalculatedRiskAmount = Number(
      new Decimal(input.entryPrice).minus(input.newStopLoss).abs().times(qty).times(mult).toFixed(2)
    );
  }

  return {
    shouldReanchor: true,
    newInitialStopLoss: input.newStopLoss,
    recalculatedRiskAmount,
    reason: `Re-anchored Auto-SL (${input.existingInitialStopLoss ?? 'none'}) to broker setup SL (${input.newStopLoss}).`,
  };
}

export interface RiskFreeScaleInInput {
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  currentLtp: number;
  currentStopLoss?: number;
  existingQuantity: number;
  lotSize?: number;
  tickSize?: number;
  currentR: number;
  scaleInTriggerR?: number;
  scaleInSizePercent?: number; // e.g. 25
  scaleInCondition?: 'AFTER_TRUE_BE' | 'AFTER_T1' | 'ALWAYS';
  t1Executed?: boolean;
}

export interface RiskFreeScaleInEvaluation {
  shouldScaleIn: boolean;
  addQuantity?: number;
  combinedBreakevenSl?: number;
  reason?: string;
}

/**
 * Evaluates risk-free pyramiding: verifies trigger R and risk-free condition (SL >= Entry),
 * calculates add quantity snapped to lotSize, and calculates the new combined SL so total net risk stays <= 0R.
 */
export function evaluateRiskFreeScaleIn(input: RiskFreeScaleInInput): RiskFreeScaleInEvaluation {
  const triggerR = input.scaleInTriggerR ?? 1.5;
  if (input.currentR < triggerR) {
    return { shouldScaleIn: false };
  }

  const cond = input.scaleInCondition || 'AFTER_TRUE_BE';
  if (cond === 'AFTER_TRUE_BE') {
    if (!input.currentStopLoss || input.currentStopLoss <= 0) {
      return { shouldScaleIn: false };
    }
    const isAtBe =
      input.direction === 'LONG'
        ? input.currentStopLoss >= input.entryPrice
        : input.currentStopLoss <= input.entryPrice;
    if (!isAtBe) {
      return { shouldScaleIn: false };
    }
  } else if (cond === 'AFTER_T1' && !input.t1Executed) {
    return { shouldScaleIn: false };
  }

  const pct = Math.min(100, Math.max(5, input.scaleInSizePercent ?? 25));
  const lot = input.lotSize && input.lotSize > 0 ? input.lotSize : 1;
  const rawAdd = new Decimal(input.existingQuantity).times(pct).dividedBy(100);
  const addQty = rawAdd.dividedBy(lot).floor().times(lot).toNumber();

  if (addQty <= 0) {
    return { shouldScaleIn: false };
  }

  // Weighted average entry of combined position = (existingQty * entry + addQty * ltp) / (existingQty + addQty)
  // Setting combined SL to weighted avg entry (+1 tick cushion) keeps net combined trade risk <= 0R!
  const q1 = new Decimal(input.existingQuantity);
  const q2 = new Decimal(addQty);
  const avgEntry = q1.times(input.entryPrice).plus(q2.times(input.currentLtp)).dividedBy(q1.plus(q2));
  const tick = input.tickSize && input.tickSize > 0 ? input.tickSize : 0.05;
  const cushion = new Decimal(tick).times(2);
  const targetSl = input.direction === 'LONG' ? avgEntry.plus(cushion) : avgEntry.minus(cushion);

  // Ensure new SL does not cross current LTP
  const ltpD = new Decimal(input.currentLtp);
  if (input.direction === 'LONG' && targetSl.gte(ltpD.minus(cushion))) {
    return { shouldScaleIn: false };
  }
  if (input.direction === 'SHORT' && targetSl.lte(ltpD.plus(cushion))) {
    return { shouldScaleIn: false };
  }

  const combinedBreakevenSl = roundToTick(targetSl, tick, input.direction);
  return {
    shouldScaleIn: true,
    addQuantity: addQty,
    combinedBreakevenSl,
    reason: `Risk-free scale-in (+${addQty} units at +${input.currentR.toFixed(2)}R) with combined breakeven SL at ${combinedBreakevenSl}.`,
  };
}

export interface StagnationTimeStopInput {
  ageMinutes: number;
  currentR: number;
  peakR?: number;
  stagnationMinutes?: number;
  stagnationMaxMoveR?: number;
}

export function evaluateStagnationTimeStop(input: StagnationTimeStopInput): { shouldExit: boolean; reason?: string } {
  const maxMins = Math.max(5, input.stagnationMinutes ?? 45);
  const maxMoveR = Math.max(0.05, input.stagnationMaxMoveR ?? 0.3);
  const peak = input.peakR ?? Math.max(0, input.currentR);

  if (input.ageMinutes >= maxMins && Math.abs(input.currentR) <= maxMoveR && peak <= maxMoveR + 0.15) {
    return {
      shouldExit: true,
      reason: `Trade stagnated for ${Math.round(input.ageMinutes)}m (≥${maxMins}m) within ±${maxMoveR}R (current ${input.currentR.toFixed(2)}R).`,
    };
  }
  return { shouldExit: false };
}

/**
 * Checks if `now` is within `minutesBeforeClose` of Friday Forex/Gold weekly close (21:00 UTC).
 */
export function evaluateWeekendGapShield(
  now: Date,
  minutesBeforeClose = 15
): { shouldFlatten: boolean; reason?: string } {
  const utcDay = now.getUTCDay(); // 5 = Friday
  if (utcDay !== 5) return { shouldFlatten: false };

  const utcMins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const closeMins = 21 * 60; // 21:00 UTC (5:00 PM EDT / 4:00 PM EST conservative close window)
  const windowStart = closeMins - Math.max(5, Math.min(120, minutesBeforeClose));

  if (utcMins >= windowStart && utcMins <= closeMins + 15) {
    return {
      shouldFlatten: true,
      reason: `Friday Weekend Gap Shield active (${closeMins - utcMins}m to weekly market close).`,
    };
  }
  return { shouldFlatten: false };
}

export interface SimulationCandle {
  t: number; // epoch seconds or ms
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

export interface SimulationHistoricalTrade {
  id: string;
  symbol: string;
  direction?: 'LONG' | 'SHORT';
  session?: string;
  date: string;
  currency: string;
  netPnL: number;
  grossPnL?: number;
  totalCosts?: number;
  quantity?: number;
  contractMultiplier?: number;
  assetClass?: AssetClass;
  marketSegment?: MarketSegment;
  exchange?: string;
  holdingType?: 'INTRADAY' | 'DELIVERY';
  feeModelKey?: FeeModelKey;
  broker?: string;
  brokerFlatFeePerLeg?: number;
  commissionPerLot?: number;
  swapAmount?: number;
  isSpreadOnly?: boolean;
  isMt5?: boolean;
  realizedR?: number;
  initialRiskAmount?: number;
  entryPrice?: number;
  exitPrice?: number;
  initialStopLoss?: number;
  tickSize?: number;
  entryTimeMs?: number;
  exitTimeMs?: number;
  peakMfeR?: number;
  maeR?: number;
  strategyName?: string;
  variantName?: string;
  /** Optional pre-entry context OHLC bars (strictly before entryTimeMs) for zero-lookahead regime classification */
  preEntryCandles?: SimulationCandle[];
  candles?: SimulationCandle[];
  candleResolution?: string;
}

export function classifyTradingSession(entryTimeMs?: number, currency?: string): string {
  if (!entryTimeMs || !Number.isFinite(entryTimeMs)) return 'OFF_HOURS';
  const d = new Date(entryTimeMs);
  const utcMins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if ((currency || '').toUpperCase() === 'INR') {
    const istMins = (utcMins + 330) % 1440;
    if (istMins >= 9 * 60 && istMins < 15 * 60 + 30) return 'NSE_REGULAR';
    if (istMins >= 15 * 60 + 30 && istMins <= 23 * 60 + 55) return 'MCX_EVENING';
    return 'OFF_HOURS';
  }
  if (utcMins >= 0 && utcMins < 7 * 60) return 'ASIA';
  if (utcMins >= 7 * 60 && utcMins < 12 * 60 + 30) return 'LONDON';
  if (utcMins >= 12 * 60 + 30 && utcMins < 20 * 60 + 30) return 'NEW_YORK';
  return 'OFF_HOURS';
}

export const SESSION_DISPLAY_LABELS: Record<string, string> = {
  NSE_REGULAR: 'NSE Regular (09:00–15:30 IST)',
  MCX_EVENING: 'MCX Evening (15:30–23:55 IST)',
  ASIA: 'Asia Session',
  LONDON: 'London Session',
  NEW_YORK: 'New York Session',
  OFF_HOURS: 'Off-Hours / Late',
};

export const MARKET_REGIME_LABELS: Record<MarketRegimeType, string> = {
  BULLISH_TREND: 'Bullish Trend',
  BEARISH_TREND: 'Bearish Trend',
  CONSOLIDATION: 'Consolidation / Chop',
  VOLATILE_BREAKOUT: 'Volatile Breakout',
};

/**
 * Classifies a trade's market phase from OHLC candles using Kaufman's directional
 * Efficiency Ratio (|netMove| / sum(barRanges)) and ATR-to-Risk volatility ratio.
 * Zero-lookahead priority: prefers pre-entry candles (`preEntryCandles` or bars strictly
 * before `entryTimeMs`) so regime labels reflect live pre-entry conditions; falls back to
 * in-trade bars only when pre-entry context is unavailable.
 */
export function classifyMarketRegime(t: SimulationHistoricalTrade): MarketRegimeType {
  let sample: SimulationCandle[] | undefined;

  if (t.preEntryCandles && t.preEntryCandles.length >= 3) {
    sample = t.preEntryCandles.slice(-40);
  } else if (t.candles && t.candles.length >= 3 && t.entryTimeMs) {
    const preBars = t.candles.filter((c) => normalizeCandleMs(c.t) < t.entryTimeMs!);
    if (preBars.length >= 3) {
      sample = preBars.slice(-40);
    }
  }

  if (!sample) {
    const candles = t.candles;
    if (!candles || candles.length < 3) {
      const move =
        t.entryPrice && t.exitPrice ? t.exitPrice - t.entryPrice : (t.direction === 'SHORT' ? -1 : 1) * (t.netPnL || 0);
      if (Math.abs(t.realizedR ?? 0) >= 2.0) return 'VOLATILE_BREAKOUT';
      if (Math.abs(t.realizedR ?? 0) < 0.35) return 'CONSOLIDATION';
      return move >= 0 ? 'BULLISH_TREND' : 'BEARISH_TREND';
    }
    sample = candles.slice(0, Math.min(40, candles.length));
  }

  const firstOpen = sample[0].o || sample[0].c;
  const lastClose = sample[sample.length - 1].c;
  const netMove = lastClose - firstOpen;

  let sumRange = 0;
  for (let i = 0; i < sample.length; i++) {
    const r = Math.abs(sample[i].h - sample[i].l);
    if (Number.isFinite(r)) sumRange += r;
  }
  const avgRange = sumRange / Math.max(1, sample.length);
  const efficiency = sumRange > 0 ? Math.abs(netMove) / sumRange : 0;

  const riskDist =
    t.entryPrice && t.initialStopLoss && t.initialStopLoss > 0
      ? Math.abs(t.entryPrice - t.initialStopLoss)
      : avgRange * 2;
  const volRatio = riskDist > 0 ? avgRange / riskDist : 0;

  if (volRatio >= 0.45 && efficiency >= 0.25) {
    return 'VOLATILE_BREAKOUT';
  }
  if (efficiency >= 0.24) {
    return netMove >= 0 ? 'BULLISH_TREND' : 'BEARISH_TREND';
  }
  return 'CONSOLIDATION';
}

function normalizeCandleMs(t: number): number {
  return t < 1e11 ? t * 1000 : t;
}

interface CandleReplayOutcome {
  simRD: Decimal;
  peakMfeR: number;
  frictionR: Decimal;
  candleCount: number;
  riskDistancePoints: number;
  triggeredRules: string[];
  tranches: IAutoExecutionSimulationTranche[];
  stoppedAtBe: boolean;
  isUnchanged: boolean;
}

function formatTrancheFormula(
  tranches: IAutoExecutionSimulationTranche[],
  totalSimNetR: Decimal,
  totalSimCostsD?: Decimal,
  currency?: string
): string {
  const costSuffix =
    totalSimCostsD && totalSimCostsD.gt(0)
      ? ` − ${totalSimCostsD.toFixed(2)} ${currency || ''} costs`
      : '';
  if (tranches.length === 0) {
    return `100% × Actual Exit = ${totalSimNetR.gte(0) ? '+' : ''}${totalSimNetR.toFixed(2)}R net`;
  }
  const parts = tranches.map((tr) => {
    const rSign = tr.exitR >= 0 ? '+' : '';
    const fric = tr.frictionR > 0 ? ` − ${tr.frictionR.toFixed(2)}R` : '';
    return `${tr.weightPercent}% × (${rSign}${tr.exitR.toFixed(2)}R${fric})`;
  });
  return `${parts.join(' + ')}${costSuffix} = ${totalSimNetR.gte(0) ? '+' : ''}${totalSimNetR.toFixed(2)}R net`;
}

/**
 * Computes exact all-in simulated execution costs (brokerage per order, STT/CTT, exchange fees,
 * SEBI, stamp duty, 18% GST, Forex commissions & swaps) across 1 entry order + K partial exit orders.
 * Guarantees 100% penny-exact parity on unchanged trades and accurate incremental per-order costs
 * whenever a trade is split into multiple partial exit tranches.
 */
function computeSimulatedTrancheCosts(params: {
  trade: SimulationHistoricalTrade;
  tranches: IAutoExecutionSimulationTranche[];
  actualCostsD: Decimal;
  isUnchanged: boolean;
  slMult: number;
}): { totalSimCostsD: Decimal; trancheCostsD: Decimal[] } {
  const { trade: t, tranches, actualCostsD, isUnchanged, slMult } = params;
  const count = tranches.length;
  if (count === 0) {
    return { totalSimCostsD: actualCostsD, trancheCostsD: [] };
  }

  const weights = tranches.map((tr) => new Decimal(Math.max(0, tr.weightPercent)).dividedBy(100));
  const weightSum = weights.reduce((acc, w) => acc.plus(w), new Decimal(0));
  const normWeights = weightSum.gt(0)
    ? weights.map((w) => w.dividedBy(weightSum))
    : tranches.map(() => new Decimal(1).dividedBy(count));

  if (isUnchanged) {
    const trancheCostsD = normWeights.map((w) => actualCostsD.times(w));
    return { totalSimCostsD: actualCostsD, trancheCostsD };
  }

  const safeSlMult = slMult > 0.1 ? slMult : 1;
  const qty = t.quantity && t.quantity > 0 ? new Decimal(t.quantity).dividedBy(safeSlMult) : new Decimal(0);
  const currencyUpper = (t.currency || 'USD').toUpperCase();
  const resolvedFeeModel: FeeModelKey | undefined =
    t.feeModelKey || (currencyUpper === 'INR' && t.assetClass ? 'INDIA_STATUTORY' : undefined);

  // Path A: Exact Indian statutory + per-order flat brokerage calculation per partial exit leg
  if (
    resolvedFeeModel === 'INDIA_STATUTORY' &&
    t.assetClass &&
    t.entryPrice &&
    t.entryPrice > 0 &&
    qty.gt(0)
  ) {
    const dir = t.direction === 'SHORT' ? 'SHORT' : 'LONG';
    const entrySide: 'BUY' | 'SELL' = dir === 'SHORT' ? 'SELL' : 'BUY';
    const exitSide: 'BUY' | 'SELL' = dir === 'SHORT' ? 'BUY' : 'SELL';
    const flatFee = t.brokerFlatFeePerLeg ?? 20;

    const entryLegCost = calculateIndianCharges({
      direction: dir,
      assetClass: t.assetClass,
      marketSegment: t.marketSegment,
      exchange: t.exchange,
      symbol: t.symbol,
      holdingType: t.holdingType || 'INTRADAY',
      entryPrice: t.entryPrice,
      quantity: qty,
      contractMultiplier: t.contractMultiplier ?? 1,
      brokerFlatFeePerLeg: flatFee,
      broker: t.broker,
      currency: currencyUpper,
      tradeDate: t.date,
      isSingleLeg: true,
      legSide: entrySide,
      entryOrdersCount: 1,
      exitOrdersCount: 0,
    }).totalCostsDecimal;

    const trancheCostsD: Decimal[] = [];
    let totalSimCostsD = new Decimal(0);
    for (let i = 0; i < count; i++) {
      const tr = tranches[i];
      const w = normWeights[i];
      const trQty = qty.times(w);
      const exitPx =
        tr.price && tr.price > 0
          ? tr.price
          : t.exitPrice && t.exitPrice > 0
            ? t.exitPrice
            : t.entryPrice;

      const exitLegCost = calculateIndianCharges({
        direction: dir,
        assetClass: t.assetClass,
        marketSegment: t.marketSegment,
        exchange: t.exchange,
        symbol: t.symbol,
        holdingType: t.holdingType || 'INTRADAY',
        entryPrice: exitPx,
        quantity: trQty,
        contractMultiplier: t.contractMultiplier ?? 1,
        brokerFlatFeePerLeg: flatFee,
        broker: t.broker,
        currency: currencyUpper,
        tradeDate: t.date,
        isSingleLeg: true,
        legSide: exitSide,
        entryOrdersCount: 0,
        exitOrdersCount: 1,
      }).totalCostsDecimal;

      const trCost = entryLegCost.times(w).plus(exitLegCost);
      trancheCostsD.push(trCost);
      totalSimCostsD = totalSimCostsD.plus(trCost);
    }

    return { totalSimCostsD, trancheCostsD };
  }

  // Path B: Custom flat fee per executed order (1 entry + K partial exit orders)
  if (resolvedFeeModel === 'CUSTOM' && t.brokerFlatFeePerLeg !== undefined && t.brokerFlatFeePerLeg > 0) {
    const perLeg = new Decimal(t.brokerFlatFeePerLeg);
    const trancheCostsD = normWeights.map((w) => perLeg.times(w).plus(perLeg));
    const totalSimCostsD = perLeg.times(1 + count);
    return { totalSimCostsD, trancheCostsD };
  }

  // Path C: Forex / Prop Commission & Swap (volume-linear per lot; preserves recorded broker commission + swap)
  if (resolvedFeeModel === 'FOREX_COMMISSION') {
    let totalSimCostsD: Decimal;
    if (actualCostsD.gt(0)) {
      totalSimCostsD = actualCostsD.dividedBy(safeSlMult);
    } else if (qty.gt(0)) {
      totalSimCostsD = FeeModelRegistry.calculate('FOREX_COMMISSION', {
        direction: t.direction === 'SHORT' ? 'SHORT' : 'LONG',
        assetClass: t.assetClass || 'FOREX',
        symbol: t.symbol,
        entryPrice: t.entryPrice || 1,
        exitPrice: t.exitPrice || t.entryPrice || 1,
        quantity: qty,
        contractMultiplier: t.contractMultiplier ?? 1,
        broker: t.broker,
        currency: currencyUpper,
        commissionPerLot: t.commissionPerLot,
        swapAmount: t.swapAmount,
        isSpreadOnly: t.isSpreadOnly,
        isMt5: t.isMt5,
      }).totalCostsDecimal;
    } else {
      totalSimCostsD = new Decimal(0);
    }
    const trancheCostsD = normWeights.map((w) => totalSimCostsD.times(w));
    return { totalSimCostsD, trancheCostsD };
  }

  // Path D: Fallback when actual recorded totalCosts > 0 (even without full instrument metadata)
  if (actualCostsD.gt(0)) {
    const baseCost = actualCostsD.dividedBy(safeSlMult);
    if (count > 1 && currencyUpper === 'INR') {
      // Each additional partial exit order incurs extra flat brokerage + 18% GST
      const extraPerExitOrder = new Decimal(t.brokerFlatFeePerLeg ?? 20).times('1.18');
      const trancheCostsD = normWeights.map((w, idx) =>
        idx === 0 ? baseCost.times(w) : baseCost.times(w).plus(extraPerExitOrder)
      );
      const totalSimCostsD = baseCost.plus(extraPerExitOrder.times(count - 1));
      return { totalSimCostsD, trancheCostsD };
    }
    const trancheCostsD = normWeights.map((w) => baseCost.times(w));
    return { totalSimCostsD: baseCost, trancheCostsD };
  }

  // Path E: Zero fee model or unit tests with no cost metadata
  const zero = new Decimal(0);
  return { totalSimCostsD: zero, trancheCostsD: tranches.map(() => zero) };
}

interface NormalizedBar {
  tMs: number;
  h: number;
  l: number;
  c: number;
}

const NORMALIZED_CANDLES_CACHE = new WeakMap<object, Map<string, NormalizedBar[]>>();

function getCachedSortedCandles(
  t: SimulationHistoricalTrade,
  canExtendPostExit: boolean
): NormalizedBar[] {
  if (!t.candles || t.candles.length === 0) return [];
  const cacheKey = `${canExtendPostExit ? '1' : '0'}|${t.entryTimeMs ?? ''}|${t.exitTimeMs ?? ''}`;
  let byKey = NORMALIZED_CANDLES_CACHE.get(t.candles);
  if (byKey) {
    const hit = byKey.get(cacheKey);
    if (hit) return hit;
  } else {
    byKey = new Map();
    NORMALIZED_CANDLES_CACHE.set(t.candles, byKey);
  }

  const out: NormalizedBar[] = [];
  for (let i = 0; i < t.candles.length; i++) {
    const bar = t.candles[i];
    const tMs = normalizeCandleMs(bar.t);
    if (t.entryTimeMs && tMs + 60_000 < t.entryTimeMs) continue;
    if (!canExtendPostExit && t.exitTimeMs && tMs > t.exitTimeMs) continue;
    if (Number.isFinite(bar.h) && Number.isFinite(bar.l) && Number.isFinite(bar.c)) {
      out.push({ tMs, h: bar.h, l: bar.l, c: bar.c });
    }
  }
  out.sort((a, b) => a.tMs - b.tMs);
  byKey.set(cacheKey, out);
  return out;
}

/**
 * Chronological OHLC candle-by-candle bar replay with conservative intrabar ordering
 * (checks moved protective stops BEFORE favorable excursion so mid-trade pullbacks that
 * would have stopped out an Auto-BE or trailed runner are accurately captured).
 */
function replayTradeWithCandles(
  t: SimulationHistoricalTrade,
  actualRD: Decimal,
  actualGrossRD: Decimal,
  rules: {
    autoBe: boolean;
    beTriggerR: number;
    beCushionTicks: number;
    t1R: number;
    t1Ratio: number;
    t1MoveSlToBe: boolean;
    t2Enabled: boolean;
    t2R: number;
    t2Ratio: number;
    finalTargetEnabled: boolean;
    finalTargetR: number;
    dynTrail: boolean;
    dynTriggerR: number;
    dynTrailType: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE' | 'ATR_CHANDELIER';
    dynStepR: number;
    dynTrailPoints: number;
    swingLookbackBars: number;
    atrTrailMultiplier: number;
    scaleInEnabled: boolean;
    scaleInTriggerR: number;
    scaleInSizePercent: number;
    weekendGapShieldEnabled: boolean;
    gbEnabled: boolean;
    gbMinPeakR: number;
    gbMaxPct: number;
    stagEnabled: boolean;
    stagMins: number;
    stagMaxR: number;
    limitSlippageR: Decimal;
    stopSlippageR: Decimal;
    allowPostExitCandles: boolean;
    stopLossMultiplier?: number;
  }
): CandleReplayOutcome | 'REJECTED_CORRUPT' | null {
  if (!t.candles || t.candles.length === 0 || !t.entryPrice || t.entryPrice <= 0) {
    return null;
  }

  const direction: 'LONG' | 'SHORT' = t.direction === 'SHORT' ? 'SHORT' : 'LONG';
  const entryD = new Decimal(t.entryPrice);

  let riskDistD = new Decimal(0);
  const hasProtectiveSl = Boolean(
    t.initialStopLoss &&
      t.initialStopLoss > 0 &&
      (direction === 'LONG' ? t.initialStopLoss < t.entryPrice : t.initialStopLoss > t.entryPrice)
  );
  if (hasProtectiveSl && t.initialStopLoss) {
    riskDistD = entryD.minus(t.initialStopLoss).abs();
  } else if (t.exitPrice && t.exitPrice > 0 && actualRD.abs().gte(0.15)) {
    riskDistD = new Decimal(t.exitPrice).minus(entryD).abs().dividedBy(actualRD.abs());
  }
  if (riskDistD.lte(0)) {
    return null;
  }

  const slMult =
    rules.stopLossMultiplier && Number.isFinite(rules.stopLossMultiplier) && rules.stopLossMultiplier > 0.1
      ? rules.stopLossMultiplier
      : 1;
  if (Math.abs(slMult - 1) > 1e-6) {
    riskDistD = riskDistD.times(slMult);
  }

  // Smart tick size inference so Forex pairs (EURUSD/GBPUSD) never default to 0.05 (50R!)
  const inferredTick =
    t.tickSize && t.tickSize > 0
      ? t.tickSize
      : t.entryPrice < 5
        ? 0.0001
        : t.entryPrice < 200 && riskDistD.lt(1)
          ? 0.001
          : riskDistD.lt(10)
            ? 0.01
            : 0.05;
  const tickD = new Decimal(inferredTick);

  const canExtendPostExit =
    (rules.allowPostExitCandles || Math.abs(slMult - 1) > 1e-6) &&
    (Math.abs(slMult - 1) > 1e-6 ? true : actualRD.gt(-0.95));

  const sortedCandles = getCachedSortedCandles(t, canExtendPostExit);

  if (sortedCandles.length === 0) {
    return null;
  }

  const hasPostExitCandles = Boolean(
    canExtendPostExit && t.exitTimeMs && sortedCandles[sortedCandles.length - 1].tMs > t.exitTimeMs
  );

  // ── INTEGRITY GUARD 1: Entry-Bar Basis Calibration & Corrupted-Feed Rejection ──
  // Eliminates phantom Bar-0 profit from broker-vs-feed basis gaps (e.g. MT5 Spot XAUUSD vs GC=F Futures
  // or MT5 ETHUSD markup vs public CFD feed) and rejects wildly mismatched/corrupted snapshots (>2.5% off).
  const firstBar = sortedCandles[0];
  const clampedEntry = Math.min(Math.max(t.entryPrice, firstBar.l), firstBar.h);
  const basisOffset = t.entryPrice - clampedEntry;
  if (Math.abs(basisOffset) / t.entryPrice > 0.025) {
    return 'REJECTED_CORRUPT';
  }

  // ── INTEGRITY GUARD 2: Exit-Bar Alignment Verification ──
  if (!hasPostExitCandles && t.exitPrice && t.exitPrice > 0) {
    const lastBar = sortedCandles[sortedCandles.length - 1];
    const adjLastL = lastBar.l + basisOffset;
    const adjLastH = lastBar.h + basisOffset;
    const clampedExit = Math.min(Math.max(t.exitPrice, adjLastL), adjLastH);
    if (Math.abs(t.exitPrice - clampedExit) / t.exitPrice > 0.025) {
      return 'REJECTED_CORRUPT';
    }
  }

  const priceToR = (p: Decimal): Decimal =>
    direction === 'LONG'
      ? p.minus(entryD).dividedBy(riskDistD)
      : entryD.minus(p).dividedBy(riskDistD);

  const rToPrice = (r: Decimal): Decimal =>
    direction === 'LONG'
      ? entryD.plus(riskDistD.times(r))
      : entryD.minus(riskDistD.times(r));

  // Cap BE cushion to at most 10% of 1R distance so tiny stops never jump above entry by an unrealistic R multiple
  const cushionD = Decimal.min(
    tickD.times(Math.max(0, rules.beCushionTicks)),
    riskDistD.times(0.1)
  );
  const bePriceD = direction === 'LONG' ? entryD.plus(cushionD) : entryD.minus(cushionD);
  const initialSlPriceD = direction === 'LONG' ? entryD.minus(riskDistD) : entryD.plus(riskDistD);

  let remainingWeight = new Decimal(1);
  let bankedR = new Decimal(0);
  let totalFrictionR = new Decimal(0);
  let peakR = new Decimal(0);
  let peakFavorablePrice = entryD;
  let t1Hit = false;
  let t2Hit = false;
  let stoppedAtBe = false;
  let activeMovedSlPrice: Decimal | null = null;
  let activeSlLabel = '';
  const triggeredRules: string[] = [];
  const tranches: IAutoExecutionSimulationTranche[] = [];

  const entryNum = entryD.toNumber();
  const riskDistNum = riskDistD.toNumber();
  const initialSlNum = initialSlPriceD.toNumber();
  let activeMovedSlNum: number | null = null;
  let peakRNum = 0;
  let scaledIn = false;
  let scaleInExtraWeight = new Decimal(0);
  let scaleInEntryR = new Decimal(0);
  let prevBarCloseNum: number | null = null;
  let runningAtr = 0;
  let atrWarmupSum = 0;
  const atrPeriod = 14;

  // Helper: computes total R contribution of closing `w` (plus any risk-free pyramid add-on when closing the full remainder)
  const calcExitContrib = (
    w: Decimal,
    rawExitR: Decimal,
    slip: Decimal,
    includePyramid: boolean
  ): { contrib: Decimal; totalW: Decimal; fric: Decimal } => {
    const netBaseR = rawExitR.minus(slip);
    let contrib = w.times(netBaseR);
    let totalW = w;
    let fric = w.times(slip);
    if (includePyramid && scaleInExtraWeight.gt(0)) {
      const pyrNetR = rawExitR.minus(scaleInEntryR).minus(slip);
      contrib = contrib.plus(scaleInExtraWeight.times(pyrNetR));
      totalW = totalW.plus(scaleInExtraWeight);
      fric = fric.plus(scaleInExtraWeight.times(slip));
    }
    return { contrib, totalW, fric };
  };

  const tightenSl = (candidateSl: Decimal, label: string) => {
    const candNum = candidateSl.toNumber();
    if (!activeMovedSlPrice) {
      activeMovedSlPrice = candidateSl;
      activeMovedSlNum = candNum;
      activeSlLabel = label;
      return true;
    }
    const isTighter =
      direction === 'LONG'
        ? candidateSl.gt(activeMovedSlPrice)
        : candidateSl.lt(activeMovedSlPrice);
    if (isTighter) {
      activeMovedSlPrice = candidateSl;
      activeMovedSlNum = candNum;
      activeSlLabel = label;
      return true;
    }
    return false;
  };

  for (let bi = 0; bi < sortedCandles.length; bi++) {
    const bar = sortedCandles[bi];
    if (remainingWeight.lte(0)) break;

    const barH = bar.h + basisOffset;
    const barL = bar.l + basisOffset;
    const barC = bar.c + basisOffset;
    const getBarIso = () => new Date(bar.tMs).toISOString();

    // Update incremental Wilder ATR(14) for ATR_CHANDELIER trailing
    const trNum =
      prevBarCloseNum === null
        ? Math.abs(barH - barL)
        : Math.max(
            Math.abs(barH - barL),
            Math.abs(barH - prevBarCloseNum),
            Math.abs(barL - prevBarCloseNum)
          );
    if (bi < atrPeriod) {
      atrWarmupSum += trNum;
      runningAtr = atrWarmupSum / (bi + 1);
    } else {
      runningAtr = (runningAtr * (atrPeriod - 1) + trNum) / atrPeriod;
    }
    prevBarCloseNum = barC;

    // 1. CONSERVATIVE STOP CHECK FIRST: did this candle hit an active moved SL (Auto-BE / Trail)?
    const currentMovedSl = activeMovedSlPrice as Decimal | null;
    if (currentMovedSl !== null && activeMovedSlNum !== null) {
      const stopHit =
        direction === 'LONG'
          ? barL <= activeMovedSlNum
          : barH >= activeMovedSlNum;
      if (stopHit) {
        const rawStopR = priceToR(currentMovedSl);
        const { contrib, totalW, fric } = calcExitContrib(remainingWeight, rawStopR, rules.stopSlippageR, true);
        const netStopR = rawStopR.minus(rules.stopSlippageR);
        bankedR = bankedR.plus(contrib);
        totalFrictionR = totalFrictionR.plus(fric);
        if (activeSlLabel.includes('BE')) stoppedAtBe = true;
        tranches.push({
          label: activeSlLabel,
          weightPercent: Number(totalW.times(100).toFixed(1)),
          exitR: Number(rawStopR.toFixed(2)),
          frictionR: Number(rules.stopSlippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
          price: Number(currentMovedSl.toFixed(4)),
          timestamp: getBarIso(),
        });
        triggeredRules.push(
          `${activeSlLabel} hit @ ${netStopR.gte(0) ? '+' : ''}${netStopR.toFixed(2)}R (${currentMovedSl.toFixed(2)})`
        );
        remainingWeight = new Decimal(0);
        scaleInExtraWeight = new Decimal(0);
        break;
      }
    } else if (
      (hasPostExitCandles && t.exitTimeMs && bar.tMs > t.exitTimeMs) ||
      Math.abs(slMult - 1) > 1e-6
    ) {
      // Enforce the (possibly scaled) -1R initial Stop Loss FIRST
      const initialSlHit =
        direction === 'LONG'
          ? barL <= initialSlNum
          : barH >= initialSlNum;
      if (initialSlHit) {
        const netSlR = new Decimal(-1).minus(rules.stopSlippageR);
        const contrib = remainingWeight.times(netSlR);
        bankedR = bankedR.plus(contrib);
        totalFrictionR = totalFrictionR.plus(remainingWeight.times(rules.stopSlippageR));
        tranches.push({
          label: 'Initial SL Hit (Post-Exit Hold)',
          weightPercent: Number(remainingWeight.times(100).toFixed(1)),
          exitR: -1,
          frictionR: Number(rules.stopSlippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
          price: Number(initialSlPriceD.toFixed(4)),
          timestamp: getBarIso(),
        });
        triggeredRules.push(`Initial SL hit @ ${netSlR.toFixed(2)}R (post-exit)`);
        remainingWeight = new Decimal(0);
        break;
      }
    }

    // 2. Track running peak favorable excursion (fast native pre-check, Decimal.js on peak update)
    // Conservative Bar-0 Guard: if the entry minute started BEFORE exact entryTimeMs, use barC so
    // pre-entry wicks from before the user clicked Buy/Sell cannot falsely trigger targets.
    const isPartialEntryBar = bi === 0 && Boolean(t.entryTimeMs && bar.tMs < t.entryTimeMs);
    const barFavNum = isPartialEntryBar ? barC : direction === 'LONG' ? barH : barL;
    const barFavRNum =
      direction === 'LONG'
        ? (barFavNum - entryNum) / riskDistNum
        : (entryNum - barFavNum) / riskDistNum;
    const peakUpdatedThisBar = barFavRNum > peakRNum;
    if (peakUpdatedThisBar) {
      const barFavPrice = new Decimal(barFavNum);
      const barFavR = priceToR(barFavPrice);
      if (barFavR.gt(peakR)) {
        peakR = barFavR;
        peakRNum = barFavR.toNumber();
        peakFavorablePrice = barFavPrice;
      }
    }

    // 3. T1 Partial Profit Booking (Limit TP -> limitSlippageR)
    if (!t1Hit && rules.t1Ratio > 0 && barFavRNum >= rules.t1R - 1e-9 && priceToR(new Decimal(barFavNum)).gte(rules.t1R)) {
      t1Hit = true;
      const w = Decimal.min(remainingWeight, new Decimal(rules.t1Ratio));
      const fillR = new Decimal(rules.t1R).minus(rules.limitSlippageR);
      const contrib = w.times(fillR);
      bankedR = bankedR.plus(contrib);
      totalFrictionR = totalFrictionR.plus(w.times(rules.limitSlippageR));
      remainingWeight = remainingWeight.minus(w);
      const t1Price = rToPrice(new Decimal(rules.t1R));
      tranches.push({
        label: `T1 Partial (+${rules.t1R}R)`,
        weightPercent: Number(w.times(100).toFixed(1)),
        exitR: Number(rules.t1R.toFixed(2)),
        frictionR: Number(rules.limitSlippageR.toFixed(3)),
        contributionR: Number(contrib.toFixed(3)),
        price: Number(t1Price.toFixed(4)),
        timestamp: getBarIso(),
      });
      triggeredRules.push(`T1 ${w.times(100).toFixed(0)}% @ +${rules.t1R}R`);

      if (rules.t1MoveSlToBe && remainingWeight.gt(0)) {
        if (tightenSl(bePriceD, 'T1 BE SL')) {
          triggeredRules.push(`SL -> BE (${bePriceD.toFixed(2)})`);
        }
      }
    }

    // 4. T2 Partial Profit Booking (Limit TP -> limitSlippageR)
    if (
      !t2Hit &&
      rules.t2Enabled &&
      rules.t2Ratio > 0 &&
      remainingWeight.gt(0) &&
      barFavRNum >= rules.t2R - 1e-9 &&
      priceToR(new Decimal(barFavNum)).gte(rules.t2R)
    ) {
      t2Hit = true;
      const w = Decimal.min(remainingWeight, new Decimal(rules.t2Ratio));
      const fillR = new Decimal(rules.t2R).minus(rules.limitSlippageR);
      const contrib = w.times(fillR);
      bankedR = bankedR.plus(contrib);
      totalFrictionR = totalFrictionR.plus(w.times(rules.limitSlippageR));
      remainingWeight = remainingWeight.minus(w);
      const t2Price = rToPrice(new Decimal(rules.t2R));
      tranches.push({
        label: `T2 Partial (+${rules.t2R}R)`,
        weightPercent: Number(w.times(100).toFixed(1)),
        exitR: Number(rules.t2R.toFixed(2)),
        frictionR: Number(rules.limitSlippageR.toFixed(3)),
        contributionR: Number(contrib.toFixed(3)),
        price: Number(t2Price.toFixed(4)),
        timestamp: getBarIso(),
      });
      triggeredRules.push(`T2 ${w.times(100).toFixed(0)}% @ +${rules.t2R}R`);
    }

    // 4b. Final Runner / Hard RR Target (Limit TP -> limitSlippageR)
    if (
      rules.finalTargetEnabled &&
      rules.finalTargetR > 0 &&
      remainingWeight.gt(0) &&
      barFavRNum >= rules.finalTargetR - 1e-9 &&
      priceToR(new Decimal(barFavNum)).gte(rules.finalTargetR)
    ) {
      const targetR = new Decimal(rules.finalTargetR);
      const { contrib, totalW, fric } = calcExitContrib(remainingWeight, targetR, rules.limitSlippageR, true);
      bankedR = bankedR.plus(contrib);
      totalFrictionR = totalFrictionR.plus(fric);
      const ftPrice = rToPrice(targetR);
      tranches.push({
        label: `Final Target (1:${rules.finalTargetR} RR)`,
        weightPercent: Number(totalW.times(100).toFixed(1)),
        exitR: Number(rules.finalTargetR.toFixed(2)),
        frictionR: Number(rules.limitSlippageR.toFixed(3)),
        contributionR: Number(contrib.toFixed(3)),
        price: Number(ftPrice.toFixed(4)),
        timestamp: getBarIso(),
      });
      triggeredRules.push(`Target 1:${rules.finalTargetR} hit (${totalW.times(100).toFixed(0)}%)`);
      remainingWeight = new Decimal(0);
      scaleInExtraWeight = new Decimal(0);
      break;
    }

    if (remainingWeight.lte(0)) break;

    // 5. Giveback Auto-Exit check on pullback after hitting minPeakR (Market exit -> stopSlippageR)
    if (rules.gbEnabled && peakRNum >= rules.gbMinPeakR - 1e-9 && peakR.gte(rules.gbMinPeakR)) {
      const gbFloorR = peakR.times(new Decimal(100 - rules.gbMaxPct).dividedBy(100));
      const retraceNum = peakUpdatedThisBar
        ? barC
        : direction === 'LONG'
          ? barL
          : barH;
      const retraceR = priceToR(new Decimal(retraceNum));
      if (retraceR.lte(gbFloorR)) {
        const { contrib, totalW, fric } = calcExitContrib(remainingWeight, gbFloorR, rules.stopSlippageR, true);
        const netGbR = gbFloorR.minus(rules.stopSlippageR);
        bankedR = bankedR.plus(contrib);
        totalFrictionR = totalFrictionR.plus(fric);
        tranches.push({
          label: `Giveback Shield (${rules.gbMaxPct}% off +${peakR.toFixed(2)}R peak)`,
          weightPercent: Number(totalW.times(100).toFixed(1)),
          exitR: Number(gbFloorR.toFixed(2)),
          frictionR: Number(rules.stopSlippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
          price: Number(rToPrice(gbFloorR).toFixed(4)),
          timestamp: getBarIso(),
        });
        triggeredRules.push(
          `Giveback Exit @ ${netGbR.gte(0) ? '+' : ''}${netGbR.toFixed(2)}R (peak +${peakR.toFixed(2)}R)`
        );
        remainingWeight = new Decimal(0);
        scaleInExtraWeight = new Decimal(0);
        break;
      }
    }

    // 6. Auto-BE & Continuous Dynamic Trailing SL updates (active starting next candle)
    if (rules.autoBe && peakRNum >= rules.beTriggerR - 1e-9 && peakR.gte(rules.beTriggerR)) {
      if (tightenSl(bePriceD, 'Auto-BE SL')) {
        triggeredRules.push(`Auto-BE armed @ +${rules.beTriggerR}R`);
      }
    }

    // 6b. Risk-Free Pyramiding / Scale-In once SL is safely locked at Breakeven
    const slBeforeScaleIn = activeMovedSlPrice as Decimal | null;
    if (
      rules.scaleInEnabled &&
      !scaledIn &&
      slBeforeScaleIn !== null &&
      remainingWeight.gt(0) &&
      peakRNum >= rules.scaleInTriggerR - 1e-9 &&
      peakR.gte(rules.scaleInTriggerR)
    ) {
      const slAtBe =
        direction === 'LONG'
          ? slBeforeScaleIn.gte(entryD)
          : slBeforeScaleIn.lte(entryD);
      if (slAtBe) {
        const addFrac = Math.min(100, Math.max(10, rules.scaleInSizePercent)) / 100;
        const addW = remainingWeight.times(addFrac);
        const trigR = new Decimal(rules.scaleInTriggerR);
        const addPrice = rToPrice(trigR);
        const combinedAvgEntry = remainingWeight
          .times(entryD)
          .plus(addW.times(addPrice))
          .dividedBy(remainingWeight.plus(addW));
        const combinedBeSl =
          direction === 'LONG'
            ? combinedAvgEntry.plus(cushionD)
            : combinedAvgEntry.minus(cushionD);
        scaledIn = true;
        scaleInExtraWeight = addW;
        scaleInEntryR = trigR;
        tightenSl(combinedBeSl, `Pyramid Combined BE SL`);
        triggeredRules.push(
          `Risk-Free Pyramid +${addW.times(100).toFixed(0)}% @ +${rules.scaleInTriggerR}R (SL→${combinedBeSl.toFixed(2)})`
        );
      }
    }

    if (rules.dynTrail && peakRNum >= rules.dynTriggerR - 1e-9 && peakR.gte(rules.dynTriggerR)) {
      if (rules.dynTrailType === 'HIGH_WATER_POINTS') {
        const dist = new Decimal(Math.max(tickD.toNumber(), rules.dynTrailPoints));
        const ptsSl =
          direction === 'LONG'
            ? peakFavorablePrice.minus(dist)
            : peakFavorablePrice.plus(dist);
        const ptsR = priceToR(ptsSl);
        if (ptsR.gte(0)) {
          tightenSl(ptsSl, `Pts Trail SL`);
        }
      } else if (rules.dynTrailType === 'SWING_CANDLE') {
        const lookback = Math.max(2, Math.min(15, Math.round(rules.swingLookbackBars || 3)));
        if (bi >= lookback - 1) {
          let swingExtreme = direction === 'LONG' ? Infinity : -Infinity;
          for (let k = bi - lookback + 1; k <= bi; k++) {
            const b = sortedCandles[k];
            const val = direction === 'LONG' ? b.l + basisOffset : b.h + basisOffset;
            if (direction === 'LONG' ? val < swingExtreme : val > swingExtreme) {
              swingExtreme = val;
            }
          }
          if (Number.isFinite(swingExtreme)) {
            const swingSl =
              direction === 'LONG'
                ? new Decimal(swingExtreme).minus(cushionD)
                : new Decimal(swingExtreme).plus(cushionD);
            const swingR = priceToR(swingSl);
            if (swingR.gte(0)) {
              tightenSl(swingSl, `Swing-${lookback} Trail SL`);
            }
          }
        }
      } else if (rules.dynTrailType === 'ATR_CHANDELIER') {
        if (runningAtr > 0) {
          const atrMult = Math.max(0.5, Math.min(6, rules.atrTrailMultiplier || 2.0));
          const atrDist = new Decimal(runningAtr).times(atrMult);
          const atrSl =
            direction === 'LONG'
              ? peakFavorablePrice.minus(atrDist)
              : peakFavorablePrice.plus(atrDist);
          const atrR = priceToR(atrSl);
          if (atrR.gte(0)) {
            tightenSl(atrSl, `ATR ${atrMult}x Chandelier SL`);
          }
        }
      } else {
        const lockedR = peakR
          .dividedBy(rules.dynStepR)
          .floor()
          .times(rules.dynStepR)
          .minus(rules.dynStepR);
        if (lockedR.gte(0)) {
          const stepSl = lockedR.eq(0) ? bePriceD : rToPrice(lockedR);
          tightenSl(stepSl, `Step Trail (+${lockedR.toFixed(2)}R)`);
        }
      }
    }

    // 7. Stagnation Time-Stop check (Market exit -> stopSlippageR)
    if (rules.stagEnabled && t.entryTimeMs) {
      const elapsedMins = (bar.tMs - t.entryTimeMs) / 60_000;
      if (elapsedMins >= rules.stagMins && peakRNum <= rules.stagMaxR + 0.15 + 1e-9) {
        const barCloseD = new Decimal(barC);
        const closeR = priceToR(barCloseD);
        if (
          closeR.abs().lte(rules.stagMaxR) &&
          peakR.lte(rules.stagMaxR + 0.15)
        ) {
          const { contrib, totalW, fric } = calcExitContrib(remainingWeight, closeR, rules.stopSlippageR, true);
          const netStagR = closeR.minus(rules.stopSlippageR);
          bankedR = bankedR.plus(contrib);
          totalFrictionR = totalFrictionR.plus(fric);
          tranches.push({
            label: `Stagnation Time-Stop (${Math.round(elapsedMins)}m)`,
            weightPercent: Number(totalW.times(100).toFixed(1)),
            exitR: Number(closeR.toFixed(2)),
            frictionR: Number(rules.stopSlippageR.toFixed(3)),
            contributionR: Number(contrib.toFixed(3)),
            price: Number(barCloseD.toFixed(4)),
            timestamp: getBarIso(),
          });
          triggeredRules.push(
            `Stagnation Exit @ ${netStagR.gte(0) ? '+' : ''}${netStagR.toFixed(2)}R (${Math.round(elapsedMins)}m)`
          );
          remainingWeight = new Decimal(0);
          scaleInExtraWeight = new Decimal(0);
          break;
        }
      }
    }

    // 8. Friday Weekend Gap Shield auto-flatten (Market exit -> stopSlippageR)
    if (rules.weekendGapShieldEnabled) {
      const wg = evaluateWeekendGapShield(new Date(bar.tMs), 15);
      if (wg.shouldFlatten) {
        const barCloseD = new Decimal(barC);
        const closeR = priceToR(barCloseD);
        const { contrib, totalW, fric } = calcExitContrib(remainingWeight, closeR, rules.stopSlippageR, true);
        bankedR = bankedR.plus(contrib);
        totalFrictionR = totalFrictionR.plus(fric);
        tranches.push({
          label: 'Weekend Gap Shield (Friday Close)',
          weightPercent: Number(totalW.times(100).toFixed(1)),
          exitR: Number(closeR.toFixed(2)),
          frictionR: Number(rules.stopSlippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
          price: Number(barCloseD.toFixed(4)),
          timestamp: getBarIso(),
        });
        triggeredRules.push(`Weekend Gap Shield flatten @ ${closeR.gte(0) ? '+' : ''}${closeR.toFixed(2)}R`);
        remainingWeight = new Decimal(0);
        scaleInExtraWeight = new Decimal(0);
        break;
      }
    }
  }

  // Remaining runner exits at the trade's actual closing R (or last post-exit close when extending)
  const isUnchanged =
    tranches.length === 0 &&
    remainingWeight.eq(1) &&
    scaleInExtraWeight.eq(0) &&
    !hasPostExitCandles &&
    Math.abs(slMult - 1) <= 1e-6;

  if (remainingWeight.gt(0)) {
    const lastBar = sortedCandles[sortedCandles.length - 1];
    const adjLastClose = lastBar.c + basisOffset;
    // When unchanged (100% actual exit), preserve exact actualRD (Net R).
    // When a partial exit/pyramid already occurred or SL was scaled, use actualGrossRD so costs are subtracted ONCE across all tranches.
    const finalExitR = hasPostExitCandles
      ? priceToR(new Decimal(adjLastClose))
      : Math.abs(slMult - 1) > 1e-6
        ? actualGrossRD.dividedBy(slMult)
        : isUnchanged
          ? actualRD
          : actualGrossRD;
    const finalExitPrice = hasPostExitCandles ? adjLastClose : t.exitPrice;
    const { contrib, totalW } = calcExitContrib(remainingWeight, finalExitR, new Decimal(0), true);
    bankedR = bankedR.plus(contrib);
    tranches.push({
      label: hasPostExitCandles
        ? 'Remaining Runner (Post-Exit Window Close)'
        : tranches.length > 0 || scaleInExtraWeight.gt(0)
          ? 'Remaining Runner (Actual Exit)'
          : 'Full Position (Actual Exit)',
      weightPercent: Number(totalW.times(100).toFixed(1)),
      exitR: Number(finalExitR.toFixed(2)),
      frictionR: 0,
      contributionR: Number(contrib.toFixed(3)),
      price: finalExitPrice,
    });
  }

  return {
    simRD: bankedR,
    peakMfeR: Number(Decimal.max(peakR, actualRD.gt(0) ? actualRD : 0).toFixed(2)),
    frictionR: totalFrictionR,
    candleCount: sortedCandles.length,
    riskDistancePoints: Number(riskDistD.toFixed(4)),
    triggeredRules,
    tranches,
    stoppedAtBe,
    isUnchanged,
  };
}

export interface SimulationProgressEvent {
  processed: number;
  total: number;
  symbol: string;
  candlesScanned: number;
  candleReplayedSoFar: number;
}

function getIsoWeekKey(dateStr: string): string {
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ts)) return dateStr || 'Unknown';
  const d = new Date(ts);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeEquitySmoothnessPercent(curve: IAutoExecutionEquityPoint[]): number {
  const n = curve.length;
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += i + 1;
    sumY += curve[i].simulatedCumR;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = i + 1 - meanX;
    const dy = curve[i].simulatedCumR - meanY;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx <= 0 || syy <= 0 || sxy <= 0) return 0; // downward or flat curve has 0 positive smoothness
  const r2 = (sxy * sxy) / (sxx * syy);
  return Math.max(0, Math.min(100, Math.round(r2 * 100)));
}

function computeConsistencyMetrics(params: {
  rows: IAutoExecutionSimulationTradeRow[];
  equityCurve: IAutoExecutionEquityPoint[];
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  byDate: IAutoExecutionDrilldownBucket[];
  tradesImproved: number;
  tradesHurt: number;
  totalActualR: Decimal;
  totalSimR: Decimal;
}): IAutoExecutionConsistencyMetrics {
  const { rows, equityCurve, byCurrency, byDate, tradesImproved, tradesHurt, totalActualR, totalSimR } = params;
  const n = rows.length;
  const isSingle = byCurrency.length === 1;
  const singleCurr = isSingle ? byCurrency[0] : undefined;
  const totalDeltaR = totalSimR.minus(totalActualR).toNumber();
  const totalSimRNum = totalSimR.toNumber();

  if (n === 0) {
    return {
      consistencyScore: 0,
      badge: 'LOW_SAMPLE',
      isSingleTradeSpike: false,
      top1ContributionPercent: 0,
      exTop1SimulatedR: 0,
      exTop1DeltaR: 0,
      daysEvaluated: 0,
      daysImproved: 0,
      daysImprovedPercent: 0,
      weeksEvaluated: 0,
      weeksImproved: 0,
      weeksImprovedPercent: 0,
      equitySmoothnessPercent: 0,
      bootstrapBeatActualPercent: 0,
      summaryReason: 'No evaluated trades available for consistency analysis.',
    };
  }

  // 1. Identify #1 highest-impact trade (by real money delta when single-currency, else by deltaR)
  let top1 = rows[0];
  let top1Metric = isSingle ? top1.deltaPnL : top1.deltaR;
  for (let i = 1; i < n; i++) {
    const m = isSingle ? rows[i].deltaPnL : rows[i].deltaR;
    if (m > top1Metric) {
      top1 = rows[i];
      top1Metric = m;
    }
  }

  // Ex-Top-1 background stress test (all trades still counted in real totals!)
  const exTop1SimulatedR = Number((totalSimRNum - top1.simulatedR).toFixed(2));
  const exTop1DeltaR = Number((totalDeltaR - top1.deltaR).toFixed(2));
  const exTop1PrimaryPnL = singleCurr
    ? Number((singleCurr.simulatedNetPnL - top1.simulatedPnL).toFixed(2))
    : undefined;
  const exTop1DeltaPrimaryPnL = singleCurr
    ? Number((singleCurr.deltaPnL - top1.deltaPnL).toFixed(2))
    : undefined;

  // Top-1 Concentration %
  let top1ContributionPercent = 0;
  if (singleCurr && singleCurr.deltaPnL > 0.01) {
    top1ContributionPercent = Math.max(0, Math.min(100, Number(((top1.deltaPnL / singleCurr.deltaPnL) * 100).toFixed(1))));
  } else if (!singleCurr && totalDeltaR > 0.01) {
    top1ContributionPercent = Math.max(0, Math.min(100, Number(((top1.deltaR / totalDeltaR) * 100).toFixed(1))));
  } else if (totalSimRNum > 0.01) {
    const maxSimRow = rows.reduce((best, r) => (r.simulatedR > best.simulatedR ? r : best), rows[0]);
    top1ContributionPercent = Math.max(0, Math.min(100, Number(((maxSimRow.simulatedR / totalSimRNum) * 100).toFixed(1))));
  }

  // 2. Multi-Day & Multi-Week Consistency
  const daysEvaluated = byDate.length;
  const daysImproved = byDate.filter((d) => {
    if (isSingle && d.byCurrency.length === 1) return d.byCurrency[0].deltaPnL > 0.01;
    return d.deltaR > 0.01;
  }).length;
  const daysImprovedPercent = daysEvaluated > 0 ? Number(((daysImproved / daysEvaluated) * 100).toFixed(1)) : 0;

  const weekDeltas = new Map<string, number>();
  for (const r of rows) {
    const wk = getIsoWeekKey(r.date);
    const val = isSingle ? r.deltaPnL : r.deltaR;
    weekDeltas.set(wk, (weekDeltas.get(wk) || 0) + val);
  }
  const weeksEvaluated = weekDeltas.size;
  let weeksImproved = 0;
  for (const v of weekDeltas.values()) {
    if (v > 0.01) weeksImproved++;
  }
  const weeksImprovedPercent = weeksEvaluated > 0 ? Number(((weeksImproved / weeksEvaluated) * 100).toFixed(1)) : 0;

  // 3. Equity Curve Smoothness (R^2)
  const equitySmoothnessPercent = computeEquitySmoothnessPercent(equityCurve);

  // 4. Deterministic 300-run Bootstrap Resampling Probability of Beating Actual
  const deltas = rows.map((r) => (isSingle ? r.deltaPnL : r.deltaR));
  const trials = 300;
  const rand = mulberry32(n * 2654435761 + Math.round(Math.abs(totalDeltaR * 100)));
  let beatCount = 0;
  for (let t = 0; t < trials; t++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += deltas[Math.floor(rand() * n)];
    }
    if (sum > 0.01) beatCount++;
  }
  const bootstrapBeatActualPercent = Number(((beatCount / trials) * 100).toFixed(1));

  const beatsActual = singleCurr ? singleCurr.deltaPnL > 0.01 : totalDeltaR > 0.02;
  const exTop1StillBeats = singleCurr ? (exTop1DeltaPrimaryPnL ?? 0) > 0.01 : exTop1DeltaR > 0.01;

  // Single-trade spike detector:
  // If the rule beats actual overall, yet removing 1 trade wipes out the gain OR >65% came from 1 trade OR <2 trades improved -> 1-Trade Spike!
  const isSingleTradeSpike = Boolean(
    beatsActual &&
      (tradesImproved < 2 || top1ContributionPercent > 65 || !exTop1StillBeats)
  );

  // 5. Composite Consistency Score (0 - 100)
  let score = 20;
  if (beatsActual) score += 15;
  if (exTop1StillBeats) score += 20;
  score += Math.round((100 - top1ContributionPercent) * 0.15); // lower single-trade share = higher score
  score += Math.round(daysImprovedPercent * 0.12);
  score += Math.round(equitySmoothnessPercent * 0.08);
  score += Math.round(bootstrapBeatActualPercent * 0.15);
  const netBreadth = tradesImproved - tradesHurt;
  if (netBreadth >= 3) score += 8;
  else if (netBreadth >= 1) score += 4;
  else if (netBreadth < 0) score -= 12;
  if (isSingleTradeSpike) score = Math.min(score, 42);
  if (!beatsActual) score = Math.min(score, 48);
  const consistencyScore = Math.max(0, Math.min(100, Math.round(score)));

  let badge: ConsistencyBadge = 'MODERATE';
  let summaryReason = '';
  if (n < 5) {
    badge = 'LOW_SAMPLE';
    summaryReason = `Only ${n} trade(s) evaluated — need 5+ trades to verify multi-trade consistency.`;
  } else if (isSingleTradeSpike) {
    badge = 'SINGLE_TRADE_SPIKE';
    summaryReason = `1-Trade Spike: ${top1ContributionPercent}% of extra gain came from 1 trade (${top1.symbol} on ${top1.date}). Without that trade, extra gain drops to ${exTop1DeltaR >= 0 ? '+' : ''}${exTop1DeltaR}R.`;
  } else if (beatsActual && tradesImproved >= 2 && exTop1StillBeats && bootstrapBeatActualPercent >= 60 && consistencyScore >= 55) {
    badge = 'CONSISTENT_EDGE';
    summaryReason = `Consistent multi-trade edge: improved ${tradesImproved} trades across ${daysImproved}/${daysEvaluated} days (${bootstrapBeatActualPercent}% bootstrap confidence) and still beats actual without the #1 trade.`;
  } else if (!beatsActual) {
    badge = 'MODERATE';
    summaryReason = `Did not beat your actual profit overall (${tradesImproved} improved vs ${tradesHurt} reduced).`;
  } else {
    badge = 'MODERATE';
    summaryReason = `Moderate consistency: ${tradesImproved} trades improved across ${daysImproved}/${daysEvaluated} days (${top1ContributionPercent}% from #1 trade, ${bootstrapBeatActualPercent}% bootstrap confidence).`;
  }

  return {
    consistencyScore,
    badge,
    isSingleTradeSpike,
    top1ContributionPercent,
    top1TradeSymbol: top1.symbol,
    top1TradeDate: top1.date,
    top1TradeDeltaR: top1.deltaR,
    exTop1SimulatedR,
    exTop1DeltaR,
    exTop1PrimaryPnL,
    exTop1DeltaPrimaryPnL,
    daysEvaluated,
    daysImproved,
    daysImprovedPercent,
    weeksEvaluated,
    weeksImproved,
    weeksImprovedPercent,
    equitySmoothnessPercent,
    bootstrapBeatActualPercent,
    summaryReason,
  };
}

/**
 * Pure What-If Auto-Execution Simulator (Feature #8 — Upgraded with Exact OHLC Candle Replay,
 * Step-by-Step Tranche Math Proof, Equity Curves, Before/After KPIs, and Multi-Trade Consistency Audit).
 */
function simulateAutoExecutionRulesCore(
  trades: SimulationHistoricalTrade[],
  rules: IAutoExecutionSimulationInput,
  onProgress?: (ev: SimulationProgressEvent) => void
): { result: IAutoExecutionSimulationResult; chronologicalRows: IAutoExecutionSimulationTradeRow[] } {
  const autoBe = Boolean(rules.autoBreakevenEnabled);
  const beTriggerR = rules.autoBreakevenTriggerR ?? 1.0;
  const beCushionTicks = rules.beCushionTicks ?? 2;
  const t1R = rules.t1MultipleR ?? 1.0;
  const t1Ratio = Math.min(1, Math.max(0, rules.t1ExitRatio ?? 0.5));
  const t1MoveSlToBe = rules.t1MoveSlToBe !== false;
  const t2Enabled = Boolean(rules.t2Enabled);
  const t2R = rules.t2MultipleR ?? 2.0;
  const t2Ratio = Math.min(1 - t1Ratio, Math.max(0, rules.t2ExitRatio ?? 0.25));
  const finalTargetEnabled = Boolean(rules.finalTargetEnabled);
  const finalTargetR = Math.max(0.5, rules.finalTargetR ?? 5.0);
  const dynTrail = Boolean(rules.dynamicTrailingEnabled);
  const dynTriggerR = rules.dynamicTriggerR ?? 1.5;
  const dynTrailType = rules.dynamicTrailType || 'STEP_R';
  const dynStepR = Math.max(0.25, rules.dynamicStepR ?? 0.5);
  const dynTrailPoints = Math.max(0.5, rules.dynamicTrailPoints ?? 15);
  const swingLookbackBars = Math.max(2, Math.min(15, Math.round(rules.swingLookbackBars ?? 3)));
  const atrTrailMultiplier = Math.max(0.5, Math.min(6, rules.atrTrailMultiplier ?? 2.0));
  const scaleInEnabled = Boolean(rules.scaleInEnabled);
  const scaleInTriggerR = Math.max(0.5, rules.scaleInTriggerR ?? 1.5);
  const scaleInSizePercent = Math.min(100, Math.max(10, rules.scaleInSizePercent ?? 25));
  const weekendGapShieldEnabled = Boolean(rules.weekendGapShieldEnabled);
  const gbEnabled = Boolean(rules.givebackAutoExitEnabled);
  const gbMinPeakR = rules.givebackMinPeakR ?? 1.5;
  const gbMaxPct = Math.min(90, Math.max(10, rules.givebackMaxPercent ?? 35));
  const stagEnabled = Boolean(rules.stagnationAutoExitEnabled);
  const stagMins = Math.max(5, rules.stagnationMinutes ?? 45);
  const stagMaxR = Math.max(0.05, rules.stagnationMaxMoveR ?? 0.3);
  const baseSlippageR = new Decimal(Math.max(0, rules.slippageRPerFill ?? 0.02));
  const limitSlippageR =
    typeof rules.limitSlippageR === 'number' && Number.isFinite(rules.limitSlippageR)
      ? new Decimal(Math.max(0, rules.limitSlippageR))
      : baseSlippageR;
  const stopSlippageR =
    typeof rules.stopSlippageR === 'number' && Number.isFinite(rules.stopSlippageR)
      ? new Decimal(Math.max(0, rules.stopSlippageR))
      : baseSlippageR;
  const slippageR = stopSlippageR;
  const onlyCandleReplayed = Boolean(rules.onlyCandleReplayed);
  const allowPostExitCandles = Boolean(rules.allowPostExitCandles);
  const stopLossMultiplier =
    rules.stopLossMultiplier && Number.isFinite(rules.stopLossMultiplier) && rules.stopLossMultiplier > 0.1
      ? rules.stopLossMultiplier
      : 1;

  // Optional symbol / direction / session / marketRegime / strategyName filters + chronological ascending sort
  const symFilter =
    rules.symbol && rules.symbol.trim().toUpperCase() !== 'ALL'
      ? rules.symbol.trim().toUpperCase()
      : null;
  const dirFilter =
    rules.direction && rules.direction !== 'ALL'
      ? rules.direction
      : null;
  const sessFilter =
    rules.session && rules.session.trim().toUpperCase() !== 'ALL'
      ? rules.session.trim().toUpperCase()
      : null;
  const regimeFilter =
    rules.marketRegime && rules.marketRegime !== 'ALL'
      ? rules.marketRegime
      : null;
  const stratFilter =
    rules.strategyName && rules.strategyName.trim().toUpperCase() !== 'ALL'
      ? rules.strategyName.trim().toUpperCase()
      : null;
  const scopedTrades = trades.filter((t) => {
    if (symFilter && (t.symbol || '').trim().toUpperCase() !== symFilter) return false;
    if (dirFilter && (t.direction || 'LONG') !== dirFilter) return false;
    if (sessFilter) {
      const trSess = (t.session || classifyTradingSession(t.entryTimeMs, t.currency)).toUpperCase();
      if (trSess !== sessFilter) return false;
    }
    if (regimeFilter && classifyMarketRegime(t) !== regimeFilter) return false;
    if (stratFilter && (t.strategyName || 'UNCLASSIFIED').trim().toUpperCase() !== stratFilter) return false;
    return true;
  });
  const chronologicalTrades = [...scopedTrades].sort((a, b) => {
    const ta = a.entryTimeMs ?? Date.parse(a.date || '1970-01-01');
    const tb = b.entryTimeMs ?? Date.parse(b.date || '1970-01-01');
    return ta - tb;
  });

  const rows: IAutoExecutionSimulationTradeRow[] = [];
  const equityCurve: IAutoExecutionEquityPoint[] = [];
  const currencyMap = new Map<
    string,
    {
      tradesCount: number;
      candleReplayedCount: number;
      actualPnL: Decimal;
      simPnL: Decimal;
      actualR: Decimal;
      simR: Decimal;
      actualCosts: Decimal;
      simCosts: Decimal;
    }
  >();

  let tradesImproved = 0;
  let tradesHurt = 0;
  let tradesUnchanged = 0;
  let candleReplayedCount = 0;
  let mfeEstimatedCount = 0;
  let skippedNoRiskCount = 0;
  let totalCandlesScanned = 0;
  let givebacksRescuedCount = 0;
  let choppyBeStopOutsCount = 0;

  let totalActualR = new Decimal(0);
  let totalSimR = new Decimal(0);
  let totalFrictionR = new Decimal(0);

  let actualWins = 0;
  let simWins = 0;
  let actualGrossWinR = new Decimal(0);
  let actualGrossLossR = new Decimal(0);
  let simGrossWinR = new Decimal(0);
  let simGrossLossR = new Decimal(0);

  let actualPeakCumR = new Decimal(0);
  let actualMaxDdR = new Decimal(0);
  let simPeakCumR = new Decimal(0);
  let simMaxDdR = new Decimal(0);

  for (let i = 0; i < chronologicalTrades.length; i++) {
    const t = chronologicalTrades[i];
    const actualPnLD = new Decimal(t.netPnL || 0);
    const actualCostsD =
      typeof t.totalCosts === 'number' && Number.isFinite(t.totalCosts)
        ? new Decimal(t.totalCosts).abs()
        : typeof t.grossPnL === 'number' && Number.isFinite(t.grossPnL)
          ? Decimal.max(0, new Decimal(t.grossPnL).minus(actualPnLD))
          : new Decimal(0);
    const actualGrossPnLD =
      typeof t.grossPnL === 'number' && Number.isFinite(t.grossPnL)
        ? new Decimal(t.grossPnL)
        : actualPnLD.plus(actualCostsD);

    let riskUnitD: Decimal;
    let actualRD: Decimal;

    if (t.initialRiskAmount && t.initialRiskAmount > 0) {
      riskUnitD = new Decimal(t.initialRiskAmount);
      // Use full-precision netPnL / initialRiskAmount when available so unchanged trades have zero rounding drift
      actualRD = actualPnLD.dividedBy(riskUnitD);
    } else if (typeof t.realizedR === 'number' && Number.isFinite(t.realizedR) && Math.abs(t.realizedR) >= 0.15) {
      actualRD = new Decimal(t.realizedR);
      riskUnitD = actualPnLD.dividedBy(actualRD).abs();
    } else {
      skippedNoRiskCount++;
      onProgress?.({
        processed: i + 1,
        total: chronologicalTrades.length,
        symbol: t.symbol,
        candlesScanned: totalCandlesScanned,
        candleReplayedSoFar: candleReplayedCount,
      });
      continue;
    }

    const actualGrossRD = riskUnitD.gt(0) ? actualGrossPnLD.dividedBy(riskUnitD) : actualRD;

    const candleOutcome = replayTradeWithCandles(t, actualRD, actualGrossRD, {
      autoBe,
      beTriggerR,
      beCushionTicks,
      t1R,
      t1Ratio,
      t1MoveSlToBe,
      t2Enabled,
      t2R,
      t2Ratio,
      finalTargetEnabled,
      finalTargetR,
      dynTrail,
      dynTriggerR,
      dynTrailType,
      dynStepR,
      dynTrailPoints,
      swingLookbackBars,
      atrTrailMultiplier,
      scaleInEnabled,
      scaleInTriggerR,
      scaleInSizePercent,
      weekendGapShieldEnabled,
      gbEnabled,
      gbMinPeakR,
      gbMaxPct,
      stagEnabled,
      stagMins,
      stagMaxR,
      limitSlippageR,
      stopSlippageR,
      allowPostExitCandles,
      stopLossMultiplier,
    });

    if (onlyCandleReplayed && (!candleOutcome || candleOutcome === 'REJECTED_CORRUPT')) {
      onProgress?.({
        processed: i + 1,
        total: chronologicalTrades.length,
        symbol: t.symbol,
        candlesScanned: totalCandlesScanned,
        candleReplayedSoFar: candleReplayedCount,
      });
      continue;
    }

    let simGrossRD: Decimal;
    let peakMfeR: number;
    let rowFrictionR: Decimal;
    let triggeredRules: string[];
    let tranches: IAutoExecutionSimulationTranche[];
    let replayMethod: 'CANDLE_REPLAY' | 'MFE_ESTIMATE';
    let candleCount: number | undefined;
    let riskDistancePoints: number | undefined;
    let isUnchanged = false;
    let stoppedAtBe = false;

    if (candleOutcome && candleOutcome !== 'REJECTED_CORRUPT') {
      replayMethod = 'CANDLE_REPLAY';
      candleReplayedCount++;
      totalCandlesScanned += candleOutcome.candleCount;
      simGrossRD = candleOutcome.simRD;
      peakMfeR = candleOutcome.peakMfeR;
      rowFrictionR = candleOutcome.frictionR;
      triggeredRules = candleOutcome.triggeredRules;
      tranches = candleOutcome.tranches;
      candleCount = candleOutcome.candleCount;
      riskDistancePoints = candleOutcome.riskDistancePoints;
      isUnchanged = candleOutcome.isUnchanged;
      stoppedAtBe = candleOutcome.stoppedAtBe;
    } else if (candleOutcome === 'REJECTED_CORRUPT') {
      // Corrupted candle snapshot (>2.5% price mismatch) — NEVER fall back to corrupted peakMfeR;
      // preserve exact actual trade outcome with 0 delta so phantom profit can never be manufactured!
      replayMethod = 'MFE_ESTIMATE';
      mfeEstimatedCount++;
      simGrossRD = actualRD;
      isUnchanged = true;
      peakMfeR = actualRD.gt(0) ? actualRD.toNumber() : 0;
      rowFrictionR = new Decimal(0);
      triggeredRules = ['Misaligned OHLC snapshot rejected (>2.5% gap) — kept actual outcome'];
      tranches = [
        {
          label: 'Actual Exit (OHLC Rejected)',
          weightPercent: 100,
          exitR: Number(actualRD.toFixed(2)),
          frictionR: 0,
          contributionR: Number(actualRD.toFixed(3)),
          price: t.exitPrice,
        },
      ];
    } else {
      replayMethod = 'MFE_ESTIMATE';
      mfeEstimatedCount++;
      peakMfeR = Math.max(
        typeof t.peakMfeR === 'number' && Number.isFinite(t.peakMfeR) ? t.peakMfeR : 0,
        actualRD.gt(0) ? actualRD.toNumber() : 0
      );
      triggeredRules = [];
      tranches = [];
      let remainingWeight = new Decimal(1);
      let bankedR = new Decimal(0);
      rowFrictionR = new Decimal(0);

      if (t1Ratio > 0 && peakMfeR >= t1R) {
        const w = Decimal.min(remainingWeight, new Decimal(t1Ratio));
        const fillR = new Decimal(t1R).minus(slippageR);
        const contrib = w.times(fillR);
        bankedR = bankedR.plus(contrib);
        rowFrictionR = rowFrictionR.plus(w.times(slippageR));
        remainingWeight = remainingWeight.minus(w);
        tranches.push({
          label: `T1 Partial (+${t1R}R, MFE Est.)`,
          weightPercent: Number(w.times(100).toFixed(1)),
          exitR: Number(t1R.toFixed(2)),
          frictionR: Number(slippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
        });
        triggeredRules.push(`T1 ${w.times(100).toFixed(0)}% @ +${t1R}R`);
      }

      if (t2Enabled && t2Ratio > 0 && remainingWeight.gt(0) && peakMfeR >= t2R) {
        const w = Decimal.min(remainingWeight, new Decimal(t2Ratio));
        const fillR = new Decimal(t2R).minus(slippageR);
        const contrib = w.times(fillR);
        bankedR = bankedR.plus(contrib);
        rowFrictionR = rowFrictionR.plus(w.times(slippageR));
        remainingWeight = remainingWeight.minus(w);
        tranches.push({
          label: `T2 Partial (+${t2R}R, MFE Est.)`,
          weightPercent: Number(w.times(100).toFixed(1)),
          exitR: Number(t2R.toFixed(2)),
          frictionR: Number(slippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
        });
        triggeredRules.push(`T2 ${w.times(100).toFixed(0)}% @ +${t2R}R`);
      }

      if (finalTargetEnabled && finalTargetR > 0 && remainingWeight.gt(0) && peakMfeR >= finalTargetR) {
        const w = remainingWeight;
        const fillR = new Decimal(finalTargetR).minus(slippageR);
        const contrib = w.times(fillR);
        bankedR = bankedR.plus(contrib);
        rowFrictionR = rowFrictionR.plus(w.times(slippageR));
        remainingWeight = new Decimal(0);
        tranches.push({
          label: `Final Target (1:${finalTargetR} RR, MFE Est.)`,
          weightPercent: Number(w.times(100).toFixed(1)),
          exitR: Number(finalTargetR.toFixed(2)),
          frictionR: Number(slippageR.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
        });
        triggeredRules.push(`Target 1:${finalTargetR} hit (${w.times(100).toFixed(0)}%)`);
      }

      let runnerFloorTriggered = false;
      let runnerLabel = tranches.length > 0 ? 'Remaining Runner (Actual Exit)' : 'Full Position (Actual Exit)';
      let runnerFriction = new Decimal(0);
      let runnerExitR = tranches.length > 0 ? actualGrossRD : actualRD;
      if (remainingWeight.gt(0)) {
        let protectedFloorR: Decimal | null = null;
        let floorName = '';

        if ((autoBe && peakMfeR >= beTriggerR) || (t1MoveSlToBe && t1Ratio > 0 && peakMfeR >= t1R)) {
          protectedFloorR = new Decimal(0.02);
          floorName = 'BE Floor (Est.)';
          triggeredRules.push(floorName);
        }

        if (dynTrail && peakMfeR >= dynTriggerR && dynTrailType === 'STEP_R') {
          const trailFloor = new Decimal(peakMfeR)
            .dividedBy(dynStepR)
            .floor()
            .times(dynStepR)
            .minus(dynStepR);
          if (trailFloor.gt(protectedFloorR ?? new Decimal(-999))) {
            protectedFloorR = trailFloor;
            floorName = `Trail Floor +${trailFloor.toFixed(2)}R (Est.)`;
            triggeredRules.push(floorName);
          }
        }

        if (gbEnabled && peakMfeR >= gbMinPeakR) {
          const gbFloor = new Decimal(peakMfeR).times(new Decimal(100 - gbMaxPct).dividedBy(100));
          if (gbFloor.gt(protectedFloorR ?? new Decimal(-999))) {
            protectedFloorR = gbFloor;
            floorName = `Giveback Shield +${gbFloor.toFixed(2)}R (Est.)`;
            triggeredRules.push(floorName);
          }
        }

        if (protectedFloorR !== null && runnerExitR.lt(protectedFloorR)) {
          runnerExitR = protectedFloorR.minus(slippageR);
          runnerLabel = floorName;
          runnerFriction = slippageR;
          runnerFloorTriggered = true;
          rowFrictionR = rowFrictionR.plus(remainingWeight.times(slippageR));
        }

        const contrib = remainingWeight.times(runnerExitR);
        tranches.push({
          label: runnerLabel,
          weightPercent: Number(remainingWeight.times(100).toFixed(1)),
          exitR: Number(runnerExitR.plus(runnerFriction).toFixed(2)),
          frictionR: Number(runnerFriction.toFixed(3)),
          contributionR: Number(contrib.toFixed(3)),
          price: runnerFloorTriggered ? undefined : t.exitPrice,
        });
      }

      isUnchanged =
        tranches.length === 1 &&
        !runnerFloorTriggered &&
        remainingWeight.eq(1) &&
        Math.abs(stopLossMultiplier - 1) <= 1e-6;
      simGrossRD = bankedR.plus(remainingWeight.times(runnerExitR));
    }

    // Always compute ALL-IN NET P&L with exact broker/statutory/partial-execution costs included!
    const { totalSimCostsD, trancheCostsD } = computeSimulatedTrancheCosts({
      trade: t,
      tranches,
      actualCostsD,
      isUnchanged,
      slMult: stopLossMultiplier,
    });

    let simGrossPnLD: Decimal;
    let simPnLD: Decimal;
    let simRD: Decimal;
    let deltaPnLD: Decimal;
    let deltaRD: Decimal;

    if (isUnchanged) {
      // Unchanged trade: 100% penny-exact parity with actual Net P&L and actual recorded costs
      simGrossPnLD = actualGrossPnLD;
      simPnLD = actualPnLD;
      simRD = actualRD;
      deltaPnLD = new Decimal(0);
      deltaRD = new Decimal(0);
      for (let ti = 0; ti < tranches.length; ti++) {
        const tr = tranches[ti];
        const trCost = trancheCostsD[ti] || new Decimal(0);
        const wFrac = new Decimal(tr.weightPercent).dividedBy(100);
        const trGrossMoney = actualGrossPnLD.times(wFrac);
        const trNetMoney = actualPnLD.times(wFrac);
        const trCostR = riskUnitD.gt(0) ? trCost.dividedBy(riskUnitD) : new Decimal(0);
        tr.grossPnL = Number(trGrossMoney.toFixed(2));
        tr.costMoney = Number(trCost.toFixed(2));
        tr.netPnL = Number(trNetMoney.toFixed(2));
        tr.costR = Number(trCostR.toFixed(3));
      }
    } else {
      simGrossPnLD = simGrossRD.times(riskUnitD);
      simPnLD = simGrossPnLD.minus(totalSimCostsD);
      simRD = riskUnitD.gt(0) ? simPnLD.dividedBy(riskUnitD) : simGrossRD;
      deltaPnLD = simPnLD.minus(actualPnLD);
      deltaRD = simRD.minus(actualRD);

      for (let ti = 0; ti < tranches.length; ti++) {
        const tr = tranches[ti];
        const trGrossR = new Decimal(tr.contributionR);
        const trGrossMoney = trGrossR.times(riskUnitD);
        const trCost = trancheCostsD[ti] || new Decimal(0);
        const trCostR = riskUnitD.gt(0) ? trCost.dividedBy(riskUnitD) : new Decimal(0);
        const trNetMoney = trGrossMoney.minus(trCost);
        const trNetR = trGrossR.minus(trCostR);
        tr.grossPnL = Number(trGrossMoney.toFixed(2));
        tr.costMoney = Number(trCost.toFixed(2));
        tr.netPnL = Number(trNetMoney.toFixed(2));
        tr.costR = Number(trCostR.toFixed(3));
        tr.contributionR = Number(trNetR.toFixed(3));
      }
    }

    if (stoppedAtBe && actualRD.gt(simRD.plus(0.25))) {
      choppyBeStopOutsCount++;
    }

    if (actualRD.lte(0) && simRD.gt(0.25) && peakMfeR >= 1.0) {
      givebacksRescuedCount++;
    }

    totalActualR = totalActualR.plus(actualRD);
    totalSimR = totalSimR.plus(simRD);
    totalFrictionR = totalFrictionR.plus(rowFrictionR);

    if (actualRD.gt(0)) {
      actualWins++;
      actualGrossWinR = actualGrossWinR.plus(actualRD);
    } else if (actualRD.lt(0)) {
      actualGrossLossR = actualGrossLossR.plus(actualRD.abs());
    }

    if (simRD.gt(0)) {
      simWins++;
      simGrossWinR = simGrossWinR.plus(simRD);
    } else if (simRD.lt(0)) {
      simGrossLossR = simGrossLossR.plus(simRD.abs());
    }

    // Track cumulative equity & max drawdown in R
    if (totalActualR.gt(actualPeakCumR)) actualPeakCumR = totalActualR;
    const actDd = actualPeakCumR.minus(totalActualR);
    if (actDd.gt(actualMaxDdR)) actualMaxDdR = actDd;

    if (totalSimR.gt(simPeakCumR)) simPeakCumR = totalSimR;
    const simDd = simPeakCumR.minus(totalSimR);
    if (simDd.gt(simMaxDdR)) simMaxDdR = simDd;

    equityCurve.push({
      index: equityCurve.length + 1,
      date: t.date,
      symbol: t.symbol,
      actualCumR: Number(totalActualR.toFixed(2)),
      simulatedCumR: Number(totalSimR.toFixed(2)),
      deltaCumR: Number(totalSimR.minus(totalActualR).toFixed(2)),
    });

    if (deltaRD.gt(0.02)) tradesImproved++;
    else if (deltaRD.lt(-0.02)) tradesHurt++;
    else tradesUnchanged++;

    const cur = (t.currency || 'USD').toUpperCase();
    const bucket = currencyMap.get(cur) || {
      tradesCount: 0,
      candleReplayedCount: 0,
      actualPnL: new Decimal(0),
      simPnL: new Decimal(0),
      actualR: new Decimal(0),
      simR: new Decimal(0),
      actualCosts: new Decimal(0),
      simCosts: new Decimal(0),
    };
    bucket.tradesCount++;
    if (replayMethod === 'CANDLE_REPLAY') bucket.candleReplayedCount++;
    bucket.actualPnL = bucket.actualPnL.plus(actualPnLD);
    bucket.simPnL = bucket.simPnL.plus(simPnLD);
    bucket.actualR = bucket.actualR.plus(actualRD);
    bucket.simR = bucket.simR.plus(simRD);
    bucket.actualCosts = bucket.actualCosts.plus(actualCostsD);
    bucket.simCosts = bucket.simCosts.plus(totalSimCostsD);
    currencyMap.set(cur, bucket);

    rows.push({
      tradeId: t.id,
      symbol: t.symbol,
      direction: t.direction,
      marketRegime: classifyMarketRegime(t),
      date: t.date,
      currency: cur,
      replayMethod,
      candleResolution: replayMethod === 'CANDLE_REPLAY' ? t.candleResolution : undefined,
      candleCount,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      initialStopLoss: t.initialStopLoss,
      riskDistancePoints,
      riskUnitMoney: Number(riskUnitD.toFixed(2)),
      actualR: Number(actualRD.toFixed(2)),
      simulatedR: Number(simRD.toFixed(2)),
      deltaR: Number(deltaRD.toFixed(2)),
      actualPnL: Number(actualPnLD.toFixed(2)),
      simulatedPnL: Number(simPnLD.toFixed(2)),
      deltaPnL: Number(deltaPnLD.toFixed(2)),
      actualTotalCosts: Number(actualCostsD.toFixed(2)),
      simulatedTotalCosts: Number(totalSimCostsD.toFixed(2)),
      deltaCosts: Number(totalSimCostsD.minus(actualCostsD).toFixed(2)),
      simulatedGrossPnL: Number(simGrossPnLD.toFixed(2)),
      exitOrdersCount: Math.max(1, tranches.length),
      peakMfeR: Number(peakMfeR.toFixed(2)),
      estimatedFrictionR: Number(rowFrictionR.toFixed(3)),
      triggeredRules,
      tranches,
      formulaSummary: formatTrancheFormula(tranches, simRD, totalSimCostsD, cur),
    });

    onProgress?.({
      processed: i + 1,
      total: chronologicalTrades.length,
      symbol: t.symbol,
      candlesScanned: totalCandlesScanned,
      candleReplayedSoFar: candleReplayedCount,
    });
  }

  const byCurrency: IAutoExecutionSimulationCurrencyBreakdown[] = Array.from(currencyMap.entries()).map(
    ([currency, b]) => ({
      currency,
      tradesCount: b.tradesCount,
      candleReplayedCount: b.candleReplayedCount,
      actualNetPnL: Number(b.actualPnL.toFixed(2)),
      simulatedNetPnL: Number(b.simPnL.toFixed(2)),
      deltaPnL: Number(b.simPnL.minus(b.actualPnL).toFixed(2)),
      actualTotalR: Number(b.actualR.toFixed(2)),
      simulatedTotalR: Number(b.simR.toFixed(2)),
      deltaR: Number(b.simR.minus(b.actualR).toFixed(2)),
      actualTotalCosts: Number(b.actualCosts.toFixed(2)),
      simulatedTotalCosts: Number(b.simCosts.toFixed(2)),
      deltaCosts: Number(b.simCosts.minus(b.actualCosts).toFixed(2)),
    })
  );

  // Build strict per-currency dimensional drill-down breakdowns (By Symbol, By Direction, By Date)
  const buildDrilldown = (
    keyFn: (r: IAutoExecutionSimulationTradeRow) => string,
    labelFn: (k: string) => string,
    sortMode: 'DELTA' | 'DATE_DESC'
  ): IAutoExecutionDrilldownBucket[] => {
    const groups = new Map<string, IAutoExecutionSimulationTradeRow[]>();
    for (const row of rows) {
      const k = keyFn(row);
      const arr = groups.get(k) || [];
      arr.push(row);
      groups.set(k, arr);
    }
    const buckets: IAutoExecutionDrilldownBucket[] = [];
    for (const [key, list] of groups.entries()) {
      let actR = new Decimal(0);
      let simR = new Decimal(0);
      let actW = 0;
      let simW = 0;
      let cCount = 0;
      const cMap = new Map<
        string,
        { count: number; cCount: number; actP: Decimal; simP: Decimal; actR: Decimal; simR: Decimal }
      >();
      for (const r of list) {
        const aR = new Decimal(r.actualR);
        const sR = new Decimal(r.simulatedR);
        actR = actR.plus(aR);
        simR = simR.plus(sR);
        if (r.actualR > 0) actW++;
        if (r.simulatedR > 0) simW++;
        if (r.replayMethod === 'CANDLE_REPLAY') cCount++;
        const cb = cMap.get(r.currency) || {
          count: 0,
          cCount: 0,
          actP: new Decimal(0),
          simP: new Decimal(0),
          actR: new Decimal(0),
          simR: new Decimal(0),
        };
        cb.count++;
        if (r.replayMethod === 'CANDLE_REPLAY') cb.cCount++;
        cb.actP = cb.actP.plus(r.actualPnL);
        cb.simP = cb.simP.plus(r.simulatedPnL);
        cb.actR = cb.actR.plus(aR);
        cb.simR = cb.simR.plus(sR);
        cMap.set(r.currency, cb);
      }
      buckets.push({
        key,
        label: labelFn(key),
        tradesCount: list.length,
        candleReplayedCount: cCount,
        actualWinRate: list.length > 0 ? Number(((actW / list.length) * 100).toFixed(1)) : 0,
        simulatedWinRate: list.length > 0 ? Number(((simW / list.length) * 100).toFixed(1)) : 0,
        actualTotalR: Number(actR.toFixed(2)),
        simulatedTotalR: Number(simR.toFixed(2)),
        deltaR: Number(simR.minus(actR).toFixed(2)),
        byCurrency: Array.from(cMap.entries()).map(([currency, b]) => ({
          currency,
          tradesCount: b.count,
          candleReplayedCount: b.cCount,
          actualNetPnL: Number(b.actP.toFixed(2)),
          simulatedNetPnL: Number(b.simP.toFixed(2)),
          deltaPnL: Number(b.simP.minus(b.actP).toFixed(2)),
          actualTotalR: Number(b.actR.toFixed(2)),
          simulatedTotalR: Number(b.simR.toFixed(2)),
          deltaR: Number(b.simR.minus(b.actR).toFixed(2)),
        })),
      });
    }
    if (sortMode === 'DATE_DESC') {
      buckets.sort((a, b) => b.key.localeCompare(a.key));
    } else {
      buckets.sort((a, b) => Math.abs(b.deltaR) - Math.abs(a.deltaR));
    }
    return buckets;
  };

const MONTH_SHORT_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MONTH_SHORT_NAMES[idx] || m[2]} ${m[1]}`;
}

function computePeriodTelemetry(params: {
  rows: IAutoExecutionSimulationTradeRow[];
  byDate: IAutoExecutionDrilldownBucket[];
  byWeek: IAutoExecutionDrilldownBucket[];
  byMonth: IAutoExecutionDrilldownBucket[];
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
}): IAutoExecutionPeriodTelemetry {
  const { rows, byDate, byWeek, byMonth, byCurrency } = params;
  const isSingle = byCurrency.length === 1;

  let anchorDate: string | undefined;
  let anchorMs = 0;
  for (const r of rows) {
    if (r.date && r.date.length >= 10) {
      const ms = Date.parse(`${r.date.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(ms) && ms > anchorMs) {
        anchorMs = ms;
        anchorDate = r.date.slice(0, 10);
      }
    }
  }

  const buildWindow = (
    windowKey: '7D' | '14D' | '30D' | '90D' | 'ALL',
    label: string,
    maxDays?: number
  ): IAutoExecutionPeriodWindow => {
    const cutoffMs = maxDays !== undefined && anchorMs > 0 ? anchorMs - (maxDays - 1) * 86400_000 : 0;
    const subset =
      maxDays === undefined || anchorMs === 0
        ? rows
        : rows.filter((r) => {
            if (!r.date || r.date.length < 10) return false;
            const ms = Date.parse(`${r.date.slice(0, 10)}T00:00:00Z`);
            return Number.isFinite(ms) && ms >= cutoffMs;
          });

    let actR = new Decimal(0);
    let simR = new Decimal(0);
    let actW = 0;
    let simW = 0;
    const cMap = new Map<
      string,
      { count: number; cCount: number; actP: Decimal; simP: Decimal; actR: Decimal; simR: Decimal }
    >();

    for (const r of subset) {
      actR = actR.plus(r.actualR);
      simR = simR.plus(r.simulatedR);
      if (r.actualR > 0) actW++;
      if (r.simulatedR > 0) simW++;
      const cur = r.currency || 'USD';
      const b = cMap.get(cur) || {
        count: 0,
        cCount: 0,
        actP: new Decimal(0),
        simP: new Decimal(0),
        actR: new Decimal(0),
        simR: new Decimal(0),
      };
      b.count++;
      if (r.replayMethod === 'CANDLE_REPLAY') b.cCount++;
      b.actP = b.actP.plus(r.actualPnL);
      b.simP = b.simP.plus(r.simulatedPnL);
      b.actR = b.actR.plus(r.actualR);
      b.simR = b.simR.plus(r.simulatedR);
      cMap.set(cur, b);
    }

    const currList: IAutoExecutionSimulationCurrencyBreakdown[] = Array.from(cMap.entries()).map(
      ([currency, b]) => ({
        currency,
        tradesCount: b.count,
        candleReplayedCount: b.cCount,
        actualNetPnL: Number(b.actP.toFixed(2)),
        simulatedNetPnL: Number(b.simP.toFixed(2)),
        deltaPnL: Number(b.simP.minus(b.actP).toFixed(2)),
        actualTotalR: Number(b.actR.toFixed(2)),
        simulatedTotalR: Number(b.simR.toFixed(2)),
        deltaR: Number(b.simR.minus(b.actR).toFixed(2)),
      })
    );

    const deltaR = Number(simR.minus(actR).toFixed(2));
    const beatsActual = currList.length === 1 ? currList[0].deltaPnL > 0.01 : deltaR > 0.01;

    return {
      windowKey,
      label,
      tradesCount: subset.length,
      actualTotalR: Number(actR.toFixed(2)),
      simulatedTotalR: Number(simR.toFixed(2)),
      deltaR,
      actualWinRate: subset.length > 0 ? Number(((actW / subset.length) * 100).toFixed(1)) : 0,
      simulatedWinRate: subset.length > 0 ? Number(((simW / subset.length) * 100).toFixed(1)) : 0,
      beatsActual,
      byCurrency: currList,
    };
  };

  const recentWindows: IAutoExecutionPeriodWindow[] = [
    buildWindow('7D', 'Last 7D', 7),
    buildWindow('14D', 'Last 14D', 14),
    buildWindow('30D', 'Last 30D', 30),
    buildWindow('90D', 'Last 90D', 90),
    buildWindow('ALL', 'All Time'),
  ];

  const bucketImproved = (b: IAutoExecutionDrilldownBucket): boolean =>
    isSingle && b.byCurrency.length === 1 ? b.byCurrency[0].deltaPnL > 0.01 : b.deltaR > 0.01;

  const daysEvaluated = byDate.length;
  const daysImproved = byDate.filter(bucketImproved).length;
  const daysImprovedPercent = daysEvaluated > 0 ? Number(((daysImproved / daysEvaluated) * 100).toFixed(1)) : 0;

  const weeksEvaluated = byWeek.length;
  const weeksImproved = byWeek.filter(bucketImproved).length;
  const weeksImprovedPercent = weeksEvaluated > 0 ? Number(((weeksImproved / weeksEvaluated) * 100).toFixed(1)) : 0;

  const monthsEvaluated = byMonth.length;
  const monthsImproved = byMonth.filter(bucketImproved).length;
  const monthsImprovedPercent = monthsEvaluated > 0 ? Number(((monthsImproved / monthsEvaluated) * 100).toFixed(1)) : 0;

  const redDaysTurnedGreen = byDate.filter((d) => {
    if (isSingle && d.byCurrency.length === 1) {
      return d.byCurrency[0].actualNetPnL < -0.01 && d.byCurrency[0].simulatedNetPnL > 0.01;
    }
    return d.actualTotalR < -0.01 && d.simulatedTotalR > 0.01;
  }).length;

  const w7 = recentWindows[0];
  const w14 = recentWindows[1];
  const wAll = recentWindows[4];
  const recentWin = w7.tradesCount >= 3 ? w7 : w14;
  const recentDelta = isSingle && recentWin.byCurrency.length === 1 ? recentWin.byCurrency[0].deltaPnL : recentWin.deltaR;
  const recentSim = isSingle && recentWin.byCurrency.length === 1 ? recentWin.byCurrency[0].simulatedNetPnL : recentWin.simulatedTotalR;
  const allDelta = isSingle && wAll.byCurrency.length === 1 ? wAll.byCurrency[0].deltaPnL : wAll.deltaR;

  let freshness: EdgeFreshnessBadge = 'STEADY';
  let freshnessLabel = 'Steady Across Periods';
  let freshnessReason = `Improved ${weeksImproved}/${weeksEvaluated} weeks & ${monthsImproved}/${monthsEvaluated} months.`;

  if (rows.length < 5) {
    freshness = 'LOW_SAMPLE';
    freshnessLabel = 'Low Sample';
    freshnessReason = `Only ${rows.length} trade(s) in scope — expand date range to confirm freshness.`;
  } else if (recentDelta > 0.01 && recentSim > 0 && allDelta > 0.01 && weeksImprovedPercent >= 50) {
    freshness = 'HOT_NOW';
    freshnessLabel = 'Hot Right Now';
    freshnessReason = `Active edge in ${recentWin.label} (${recentWin.tradesCount} trades) + won ${weeksImproved}/${weeksEvaluated} weeks.`;
  } else if (allDelta > 0.01 && recentDelta < -0.01) {
    freshness = 'COOLING';
    freshnessLabel = 'Cooling Recently';
    freshnessReason = `Strong overall, but lagged actual in ${recentWin.label} (${recentWin.tradesCount} trades) — verify current regime.`;
  } else if (recentDelta > 0.01 && allDelta <= 0.01) {
    freshness = 'RECENT_SURGE';
    freshnessLabel = 'Recent Surge Only';
    freshnessReason = `Beating actual in ${recentWin.label}, but lagged in earlier months.`;
  } else if (weeksImprovedPercent >= 55 || monthsImprovedPercent >= 60) {
    freshness = 'STEADY';
    freshnessLabel = 'Steady Across Periods';
    freshnessReason = `Consistent across ${weeksImproved}/${weeksEvaluated} weeks & ${monthsImproved}/${monthsEvaluated} months.`;
  } else {
    freshness = 'COOLING';
    freshnessLabel = 'Mixed Across Periods';
    freshnessReason = `Improved ${weeksImproved}/${weeksEvaluated} weeks (${weeksImprovedPercent}%).`;
  }

  return {
    freshness,
    freshnessLabel,
    freshnessReason,
    anchorDate,
    recentWindows,
    daysEvaluated,
    daysImproved,
    daysImprovedPercent,
    weeksEvaluated,
    weeksImproved,
    weeksImprovedPercent,
    monthsEvaluated,
    monthsImproved,
    monthsImprovedPercent,
    redDaysTurnedGreen,
    byWeek,
    byMonth,
  };
}

  const bySymbol = buildDrilldown((r) => r.symbol || 'UNKNOWN', (k) => k, 'DELTA');
  const byDirection = buildDrilldown((r) => r.direction || 'LONG', (k) => k, 'DELTA');
  const byDate = buildDrilldown((r) => r.date || 'Unknown', (k) => k, 'DATE_DESC');
  const byWeek = buildDrilldown((r) => getIsoWeekKey(r.date || ''), (k) => k, 'DATE_DESC');
  const byMonth = buildDrilldown(
    (r) => (r.date && r.date.length >= 7 ? r.date.slice(0, 7) : 'Unknown'),
    (k) => formatMonthLabel(k),
    'DATE_DESC'
  );

  const consistency = computeConsistencyMetrics({
    rows,
    equityCurve,
    byCurrency,
    byDate,
    tradesImproved,
    tradesHurt,
    totalActualR,
    totalSimR,
  });

  const periodTelemetry = computePeriodTelemetry({
    rows,
    byDate,
    byWeek,
    byMonth,
    byCurrency,
  });

  const chronologicalRows = [...rows];
  rows.sort((a, b) => Math.abs(b.deltaR) - Math.abs(a.deltaR));

  const n = rows.length;
  const calcPf = (winR: Decimal, lossR: Decimal): number =>
    lossR.gt(0) ? Number(winR.dividedBy(lossR).toFixed(2)) : winR.gt(0) ? 99.99 : 0;

  return {
    chronologicalRows,
    result: {
      tradesEvaluated: n,
      candleReplayedCount,
      mfeEstimatedCount,
      skippedNoRiskCount,
      candleCoveragePercent: n > 0 ? Number(((candleReplayedCount / n) * 100).toFixed(1)) : 0,
      totalCandlesScanned,
      tradesImproved,
      tradesHurt,
      tradesUnchanged,
      givebacksRescuedCount,
      choppyBeStopOutsCount,
      actualTotalR: Number(totalActualR.toFixed(2)),
      simulatedTotalR: Number(totalSimR.toFixed(2)),
      deltaR: Number(totalSimR.minus(totalActualR).toFixed(2)),
      actualWinRate: n > 0 ? Number(((actualWins / n) * 100).toFixed(1)) : 0,
      simulatedWinRate: n > 0 ? Number(((simWins / n) * 100).toFixed(1)) : 0,
      actualProfitFactor: calcPf(actualGrossWinR, actualGrossLossR),
      simulatedProfitFactor: calcPf(simGrossWinR, simGrossLossR),
      actualMaxDrawdownR: Number(actualMaxDdR.toFixed(2)),
      simulatedMaxDrawdownR: Number(simMaxDdR.toFixed(2)),
      totalFrictionR: Number(totalFrictionR.toFixed(2)),
      consistency,
      periodTelemetry,
      byCurrency,
      bySymbol,
      byDirection,
      byDate,
      equityCurve,
      topImpactedTrades: rows.slice(0, 250),
    },
  };
}

/**
 * Pure What-If Auto-Execution Simulator (Feature #8 — Upgraded with Exact OHLC Candle Replay,
 * Step-by-Step Tranche Math Proof, Equity Curves, Before/After KPIs, and Multi-Trade Consistency Audit).
 */
export function simulateAutoExecutionRules(
  trades: SimulationHistoricalTrade[],
  rules: IAutoExecutionSimulationInput,
  onProgress?: (ev: SimulationProgressEvent) => void
): IAutoExecutionSimulationResult {
  return simulateAutoExecutionRulesCore(trades, rules, onProgress).result;
}

/**
 * Quant Risk & SL Sensitivity Lab:
 * 1) Replays stored OHLC candles at 0.75x, 1.0x, 1.25x, 1.5x, and 2.0x Stop-Loss distances
 *    (constant dollar risk via proportional lot sizing) to test if stops are too tight or too wide.
 * 2) Simulates Daily Loss Limit (Daily Tilt Lock -2R / -3R) & Anti-Tilt Loss-Streak Half-Sizing
 *    over the EXACT full chronological trade sequence (oldest -> newest, uncapped, evaluating
 *    the simulated rule outcomes under each money-management guard).
 */
export function runQuantRiskLab(
  trades: SimulationHistoricalTrade[],
  baseRules: IAutoExecutionSimulationInput
): IRiskLabResult {
  const { result: baseline, chronologicalRows: orderedRows } = simulateAutoExecutionRulesCore(trades, {
    ...baseRules,
    stopLossMultiplier: 1.0,
  });

  const multipliers: Array<{ mult: number; label: string }> = [
    { mult: 0.75, label: '0.75× Tighter SL (+33% lots)' },
    { mult: 1.0, label: '1.00× Your Actual SL (Baseline)' },
    { mult: 1.25, label: '1.25× Wider SL (-20% lots)' },
    { mult: 1.5, label: '1.50× Wider SL (-33% lots)' },
    { mult: 2.0, label: '2.00× Wide Breathing SL (-50% lots)' },
  ];

  const slSensitivity: IRiskLabSlRow[] = multipliers.map(({ mult, label }) => {
    const sim =
      mult === 1.0
        ? baseline
        : simulateAutoExecutionRules(trades, {
            ...baseRules,
            stopLossMultiplier: mult,
          });
    return {
      multiplier: mult,
      label,
      tradesEvaluated: sim.tradesEvaluated,
      simulatedTotalR: sim.simulatedTotalR,
      deltaVsBaselineR: Number((sim.simulatedTotalR - baseline.simulatedTotalR).toFixed(2)),
      simulatedWinRate: sim.simulatedWinRate,
      simulatedProfitFactor: sim.simulatedProfitFactor,
      simulatedMaxDrawdownR: sim.simulatedMaxDrawdownR,
      byCurrency: sim.byCurrency,
    };
  });

  const bestSlRow = slSensitivity.reduce(
    (best, row) => (row.simulatedTotalR > best.simulatedTotalR ? row : best),
    slSensitivity[1] || slSensitivity[0]
  );

  let slInsight = 'Your current 1.0× Stop-Loss distance is already optimal for your trades.';
  if (bestSlRow.multiplier > 1.0 && bestSlRow.deltaVsBaselineR > 0.25) {
    slInsight = `Widening your SL to ${bestSlRow.multiplier}× (with proportionally smaller lot size) adds +${bestSlRow.deltaVsBaselineR.toFixed(2)}R — you are getting wicked out by tight stops before winners run.`;
  } else if (bestSlRow.multiplier < 1.0 && bestSlRow.deltaVsBaselineR > 0.25) {
    slInsight = `Tightening your SL to ${bestSlRow.multiplier}× (keeping dollar risk constant) adds +${bestSlRow.deltaVsBaselineR.toFixed(2)}R — your entries are sharp enough to support tighter invalidation.`;
  }

  const evalSizingGuard = (
    id: string,
    label: string,
    description: string,
    opts: { dailyMaxLossR?: number; streakScaleAfter2?: number }
  ): IRiskLabSizingRow => {
    let cumR = 0;
    let peakCumR = 0;
    let maxDdR = 0;
    let consecutiveLosses = 0;
    let tradesTaken = 0;
    let tradesSkipped = 0;
    const dailyR = new Map<string, number>();
    const currMap = new Map<string, { tradesCount: number; actualPnL: number; simPnL: number; actualR: number; simR: number }>();

    for (const r of orderedRows) {
      const curDayR = dailyR.get(r.date) || 0;
      const cur = (r.currency || 'USD').toUpperCase();
      const b = currMap.get(cur) || { tradesCount: 0, actualPnL: 0, simPnL: 0, actualR: 0, simR: 0 };
      b.tradesCount += 1;
      b.actualPnL += r.actualPnL;
      b.actualR += r.actualR;

      if (opts.dailyMaxLossR && curDayR <= -opts.dailyMaxLossR + 1e-6) {
        tradesSkipped += 1;
        currMap.set(cur, b);
        continue;
      }

      const scale = opts.streakScaleAfter2 && consecutiveLosses >= 2 ? opts.streakScaleAfter2 : 1.0;
      const baseR = r.simulatedR;
      const basePnL = r.simulatedPnL;
      const tradeR = baseR * scale;
      const tradePnL = basePnL * scale;
      tradesTaken += 1;
      cumR += tradeR;
      dailyR.set(r.date, curDayR + tradeR);
      if (cumR > peakCumR) peakCumR = cumR;
      const dd = peakCumR - cumR;
      if (dd > maxDdR) maxDdR = dd;

      if (baseR < -0.05) consecutiveLosses += 1;
      else if (baseR > 0.05) consecutiveLosses = 0;

      b.simPnL += tradePnL;
      b.simR += tradeR;
      currMap.set(cur, b);
    }

    const byCurrency: IAutoExecutionSimulationCurrencyBreakdown[] = Array.from(currMap.entries()).map(
      ([currency, b]) => ({
        currency,
        tradesCount: b.tradesCount,
        candleReplayedCount: b.tradesCount,
        actualNetPnL: Number(b.actualPnL.toFixed(2)),
        simulatedNetPnL: Number(b.simPnL.toFixed(2)),
        deltaPnL: Number((b.simPnL - b.actualPnL).toFixed(2)),
        actualTotalR: Number(b.actualR.toFixed(2)),
        simulatedTotalR: Number(b.simR.toFixed(2)),
        deltaR: Number((b.simR - b.actualR).toFixed(2)),
      })
    );

    return {
      id,
      label,
      description,
      tradesTaken,
      tradesSkippedByGuard: tradesSkipped,
      simulatedTotalR: Number(cumR.toFixed(2)),
      deltaVsActualR: Number((cumR - baseline.actualTotalR).toFixed(2)),
      simulatedMaxDrawdownR: Number(maxDdR.toFixed(2)),
      drawdownReductionR: Number((baseline.actualMaxDrawdownR - maxDdR).toFixed(2)),
      byCurrency,
    };
  };

  const sizingGuards: IRiskLabSizingRow[] = [
    evalSizingGuard('NONE', 'No Risk Guard (Your Actual)', 'Every trade taken at 1.0× risk with no daily loss cap.', {}),
    evalSizingGuard(
      'DAILY_2R',
      'Daily Tilt Lock (-2R Cap)',
      'Automatically stops taking new trades for the day once daily loss reaches -2.0R.',
      { dailyMaxLossR: 2.0 }
    ),
    evalSizingGuard(
      'DAILY_3R',
      'Daily Tilt Lock (-3R Cap)',
      'Automatically stops taking new trades for the day once daily loss reaches -3.0R.',
      { dailyMaxLossR: 3.0 }
    ),
    evalSizingGuard(
      'STREAK_HALF',
      'Anti-Tilt Half Size (0.5× after 2 Losses)',
      'Cuts risk to 0.5× after 2 consecutive losing trades until you book a winning trade.',
      { streakScaleAfter2: 0.5 }
    ),
    evalSizingGuard(
      'COMBO_2R_HALF',
      'Prop-Firm Shield (-2R Daily + 0.5× Streak)',
      'Combines -2R Daily Tilt Lock with 0.5× risk step-down during losing streaks.',
      { dailyMaxLossR: 2.0, streakScaleAfter2: 0.5 }
    ),
  ];

  const bestGuard = sizingGuards.reduce((best, g) => {
    const scoreG = g.simulatedTotalR - g.simulatedMaxDrawdownR * 0.5;
    const scoreB = best.simulatedTotalR - best.simulatedMaxDrawdownR * 0.5;
    return scoreG > scoreB ? g : best;
  }, sizingGuards[0]);

  return {
    tradesEvaluated: baseline.tradesEvaluated,
    candleReplayedCount: baseline.candleReplayedCount,
    actualTotalR: baseline.actualTotalR,
    actualMaxDrawdownR: baseline.actualMaxDrawdownR,
    slSensitivity,
    bestSlMultiplier: bestSlRow.multiplier,
    slInsight,
    sizingGuards,
    bestSizingGuardId: bestGuard.id,
  };
}
