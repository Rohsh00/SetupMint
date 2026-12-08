/**
 * SetupMint — 20-Trade Challenge & Discipline Tracker Evaluator
 *
 * Pure, deterministic 30-digit Decimal.js evaluation engine that grades every
 * trade in a discipline challenge block across all 7 core process rules,
 * computes process-vs-outcome attribution, streaks, and strictly per-currency
 * cost-of-indiscipline metrics (Zero Cross-Currency Aggregation Invariant).
 */

import Decimal from './decimal.js';
import {
  DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
  DEFAULT_DISCIPLINE_CHALLENGE_RULES,
  DisciplineRuleKey,
  DisciplineRuleStatus,
  DisciplineTradeProcessStatus,
  IDisciplineChallengeConfig,
  IDisciplineChallengeMetrics,
  IDisciplineCurrencyComparison,
  IDisciplineProcessOutcomeMatrix,
  IDisciplineRuleAdherenceSummary,
  IDisciplineRuleOverride,
  IDisciplineRuleResult,
  IDisciplineTradeSlot,
} from '@tradevault/shared';

export interface DisciplineChallengeTradeInput {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  tradeDate: Date | string;
  entryTime: Date | string;
  exitTime?: Date | string | null;
  status: string;
  outcome?: 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN' | 'CANCELLED';
  netPnL: number;
  currency: string;
  realizedRMultiple?: number;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  plannedEntryPrice?: number;
  initialStopLoss?: number;
  plannedTarget?: number;
  plannedRiskAmount?: number;
  riskPercent?: number;
  suggestedQuantity?: number;
  stopLossMoved?: boolean;
  hasWidenedStop?: boolean;
  positionSizeViolation?: boolean;
  revengeTrading?: boolean;
  overtrading?: boolean;
  emotionBefore?: string;
  emotionDuring?: string;
  emotionAfter?: string;
  mistakes?: string[];
  lessonsLearned?: string;
  notes?: string;
  hasAttachments?: boolean;
  isReviewed?: boolean;
  reviewedAt?: Date | string | null;
}

export interface EvaluateDisciplineChallengeInput {
  trades: DisciplineChallengeTradeInput[];
  targetTrades?: number;
  config?: Partial<IDisciplineChallengeConfig>;
  manualOverrides?: IDisciplineRuleOverride[];
}

export interface EvaluateDisciplineChallengeOutput {
  slots: IDisciplineTradeSlot[];
  metrics: IDisciplineChallengeMetrics;
}

const CHASING_MISTAKE_TAGS = new Set([
  'FOMO',
  'FOMO_ENTRY',
  'CHASED_MARKET',
  'LATE_ENTRY',
  'FAKE_BREAKOUT_CHASE',
]);

const EUPHORIC_EMOTIONS = new Set(['EUPHORIC', 'OVERCONFIDENT', 'GREEDY']);

function toIsoString(val?: Date | string | null): string | undefined {
  if (!val) return undefined;
  const d = val instanceof Date ? val : new Date(val);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

function getDateKey(val: Date | string): string {
  const d = val instanceof Date ? val : new Date(val);
  if (isNaN(d.getTime())) return '1970-01-01';
  return d.toISOString().split('T')[0];
}

function deriveOutcome(trade: DisciplineChallengeTradeInput): 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN' {
  if (trade.status === 'OPEN') return 'OPEN';
  if (trade.outcome === 'WIN' || trade.outcome === 'LOSS' || trade.outcome === 'BREAKEVEN') {
    return trade.outcome;
  }
  const pnl = new Decimal(trade.netPnL || 0);
  if (pnl.greaterThan(0)) return 'WIN';
  if (pnl.lessThan(0)) return 'LOSS';
  return 'BREAKEVEN';
}

function getRuleLabel(key: DisciplineRuleKey): string {
  const found = DEFAULT_DISCIPLINE_CHALLENGE_RULES.find((r) => r.key === key);
  return found ? found.label : key;
}

/**
 * Evaluates a chronological list of challenge trades against all 7 discipline rules.
 */
export function evaluateDisciplineChallenge(
  input: EvaluateDisciplineChallengeInput
): EvaluateDisciplineChallengeOutput {
  const targetTrades = Math.max(1, Math.min(200, Math.floor(input.targetTrades || 20)));
  const config: IDisciplineChallengeConfig = {
    ...DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
    ...(input.config || {}),
  };

  // Build override lookup: `${tradeId}::${ruleKey}` -> override
  const overrideMap = new Map<string, IDisciplineRuleOverride>();
  for (const ov of input.manualOverrides || []) {
    if (ov && ov.tradeId && ov.ruleKey) {
      overrideMap.set(`${ov.tradeId}::${ov.ruleKey}`, ov);
    }
  }

  // Filter out cancelled trades and sort chronologically by entryTime
  const eligibleTrades = [...(input.trades || [])]
    .filter((t) => t && t.status !== 'CANCELLED')
    .sort((a, b) => {
      const tA = new Date(a.entryTime || a.tradeDate).getTime();
      const tB = new Date(b.entryTime || b.tradeDate).getTime();
      return (Number.isFinite(tA) ? tA : 0) - (Number.isFinite(tB) ? tB : 0);
    })
    .slice(0, targetTrades);

  // Track running day stats & prior closed trade for cross-trade behavioral rules
  const dayTradeCountMap = new Map<string, number>();
  const dayWinCountMap = new Map<string, number>();
  let lastClosedTrade: DisciplineChallengeTradeInput | null = null;
  const lastClosedByDay = new Map<string, DisciplineChallengeTradeInput>();

  const slots: IDisciplineTradeSlot[] = [];

  for (let idx = 0; idx < eligibleTrades.length; idx++) {
    const trade = eligibleTrades[idx];
    const outcome = deriveOutcome(trade);
    const isClosed = trade.status === 'CLOSED';
    const dayKey = getDateKey(trade.entryTime || trade.tradeDate);
    const dayIndex = (dayTradeCountMap.get(dayKey) || 0) + 1;
    dayTradeCountMap.set(dayKey, dayIndex);
    const priorWinsToday = dayWinCountMap.get(dayKey) || 0;
    const prevClosedSameDay = lastClosedByDay.get(dayKey) || null;

    const mistakes = (trade.mistakes || []).map((m) => String(m).toUpperCase());
    const emotionBefore = trade.emotionBefore ? String(trade.emotionBefore).toUpperCase() : undefined;
    const emotionAfter = trade.emotionAfter ? String(trade.emotionAfter).toUpperCase() : undefined;

    const ruleResults: IDisciplineRuleResult[] = [];

    // ------------------------------------------------------------------
    // RULE 1: PREDEFINED_PLAN — Predefined entry, SL and exit plan
    // ------------------------------------------------------------------
    {
      const hasSL = typeof trade.initialStopLoss === 'number' && trade.initialStopLoss > 0;
      const hasTarget = typeof trade.plannedTarget === 'number' && trade.plannedTarget > 0;
      const widenedStop = Boolean(
        trade.hasWidenedStop || trade.stopLossMoved || mistakes.includes('STOP_MOVED')
      );

      let status: DisciplineRuleStatus = 'PASS';
      let reason = 'Entry, initial Stop Loss, and exit target plan intact.';

      if (!hasSL) {
        status = 'FAIL';
        reason = 'Missing initial Stop Loss plan before entry.';
      } else if (config.requireTargetPlan && !hasTarget) {
        status = 'FAIL';
        reason = 'Missing predefined exit target plan.';
      } else if (widenedStop) {
        status = 'FAIL';
        reason = 'Stop Loss was moved/widened away from planned invalidation.';
      } else if (!hasTarget) {
        reason = 'Initial Stop Loss set (target plan optional).';
      }

      ruleResults.push(applyOverride(trade.id, 'PREDEFINED_PLAN', status, reason, overrideMap));
    }

    // ------------------------------------------------------------------
    // RULE 2: POSITION_SIZE_CALCULATED — Position size calculated before entry
    // ------------------------------------------------------------------
    {
      const hasRiskCalc =
        (typeof trade.plannedRiskAmount === 'number' && trade.plannedRiskAmount > 0) ||
        (typeof trade.riskPercent === 'number' && trade.riskPercent > 0) ||
        (typeof trade.suggestedQuantity === 'number' && trade.suggestedQuantity > 0);
      const exceedsRiskPct =
        typeof trade.riskPercent === 'number' &&
        trade.riskPercent > config.maxRiskPerTradePercent;
      const exceedsSuggestedQty =
        typeof trade.suggestedQuantity === 'number' &&
        trade.suggestedQuantity > 0 &&
        new Decimal(trade.quantity || 0).greaterThan(
          new Decimal(trade.suggestedQuantity).times(1.05)
        );
      const sizeViolationFlag = Boolean(
        trade.positionSizeViolation || mistakes.includes('SIZE_VIOLATION')
      );

      let status: DisciplineRuleStatus = 'PASS';
      let reason =
        typeof trade.riskPercent === 'number'
          ? `Sized within cap (${trade.riskPercent.toFixed(2)}% ≤ ${config.maxRiskPerTradePercent}%).`
          : 'Position size calculated and within plan.';

      if (sizeViolationFlag) {
        status = 'FAIL';
        reason = 'Flagged with a position size violation.';
      } else if (exceedsRiskPct) {
        status = 'FAIL';
        reason = `Planned risk ${trade.riskPercent!.toFixed(2)}% exceeded challenge max ${config.maxRiskPerTradePercent}%.`;
      } else if (exceedsSuggestedQty) {
        status = 'FAIL';
        reason = `Actual quantity (${trade.quantity}) exceeded calculated size (${trade.suggestedQuantity}).`;
      } else if (!hasRiskCalc) {
        status = 'FAIL';
        reason = 'No pre-entry risk budget or calculated position size logged.';
      }

      ruleResults.push(
        applyOverride(trade.id, 'POSITION_SIZE_CALCULATED', status, reason, overrideMap)
      );
    }

    // ------------------------------------------------------------------
    // RULE 3: NO_POST_LOSS_RISK_INCREASE — No increasing risk after losses
    // ------------------------------------------------------------------
    {
      let status: DisciplineRuleStatus = 'PASS';
      let reason = 'Risk remained controlled with no post-loss escalation.';

      const isRevengeFlagged = Boolean(
        trade.revengeTrading || mistakes.includes('REVENGE_TRADING')
      );

      if (isRevengeFlagged) {
        status = 'FAIL';
        reason = 'Revenge trading / post-loss impulsive entry flagged.';
      } else if (lastClosedTrade && deriveOutcome(lastClosedTrade) === 'LOSS') {
        const prevRisk = lastClosedTrade.plannedRiskAmount;
        const currRisk = trade.plannedRiskAmount;
        if (
          typeof prevRisk === 'number' &&
          prevRisk > 0 &&
          typeof currRisk === 'number' &&
          currRisk > 0
        ) {
          const ratio = new Decimal(currRisk).dividedBy(prevRisk);
          if (ratio.greaterThan(1.05)) {
            status = 'FAIL';
            reason = `Increased planned risk after a loss (${ratio.toFixed(2)}x previous losing trade risk).`;
          } else {
            reason = `Kept risk controlled after prior loss (${ratio.toFixed(2)}x of prior loss risk).`;
          }
        } else if (
          lastClosedTrade.quantity > 0 &&
          trade.quantity > 0 &&
          new Decimal(trade.quantity).greaterThan(new Decimal(lastClosedTrade.quantity).times(1.05))
        ) {
          const qtyRatio = new Decimal(trade.quantity).dividedBy(lastClosedTrade.quantity);
          status = 'FAIL';
          reason = `Increased position size after a loss (${trade.quantity} vs ${lastClosedTrade.quantity}, ${qtyRatio.toFixed(2)}x).`;
        } else {
          reason = 'Maintained or reduced size after previous losing trade.';
        }
      }

      ruleResults.push(
        applyOverride(trade.id, 'NO_POST_LOSS_RISK_INCREASE', status, reason, overrideMap)
      );
    }

    // ------------------------------------------------------------------
    // RULE 4: NO_CHASING_MISSED_SETUPS — No chasing missed setups
    // ------------------------------------------------------------------
    {
      let status: DisciplineRuleStatus = 'PASS';
      let reason = 'Entered at planned zone without FOMO or chasing.';

      const matchedChaseTag = mistakes.find((m) => CHASING_MISTAKE_TAGS.has(m));
      if (matchedChaseTag) {
        status = 'FAIL';
        reason = `Chasing/FOMO mistake recorded (${matchedChaseTag.replace(/_/g, ' ')}).`;
      } else if (emotionBefore === 'FOMO') {
        status = 'FAIL';
        reason = 'Pre-trade emotional state logged as FOMO / Chasing Move.';
      } else if (
        typeof trade.plannedEntryPrice === 'number' &&
        trade.plannedEntryPrice > 0 &&
        trade.entryPrice > 0
      ) {
        const planned = new Decimal(trade.plannedEntryPrice);
        const actual = new Decimal(trade.entryPrice);
        const adverseChase =
          trade.direction === 'LONG' ? actual.minus(planned) : planned.minus(actual);
        if (adverseChase.greaterThan(0)) {
          if (typeof trade.initialStopLoss === 'number' && trade.initialStopLoss > 0) {
            const stopDist = planned.minus(trade.initialStopLoss).abs();
            if (stopDist.greaterThan(0)) {
              const chaseR = adverseChase.dividedBy(stopDist);
              if (chaseR.greaterThan(0.35)) {
                status = 'FAIL';
                reason = `Entry chased ${chaseR.toFixed(2)}R beyond planned entry (${trade.entryPrice} vs planned ${trade.plannedEntryPrice}).`;
              }
            }
          } else {
            const chasePct = adverseChase.dividedBy(planned).times(100);
            if (chasePct.greaterThan(1.0)) {
              status = 'FAIL';
              reason = `Entry drifted ${chasePct.toFixed(2)}% adversely from planned entry price.`;
            }
          }
        }
      }

      ruleResults.push(
        applyOverride(trade.id, 'NO_CHASING_MISSED_SETUPS', status, reason, overrideMap)
      );
    }

    // ------------------------------------------------------------------
    // RULE 5: NO_POST_PROFIT_OVERTRADING — No emotional overtrading after profits
    // ------------------------------------------------------------------
    {
      let status: DisciplineRuleStatus = 'PASS';
      let reason = `Within daily cap (${dayIndex}/${config.maxDailyTrades}) with calm post-win pacing.`;

      const isOvertradingFlagged = Boolean(
        trade.overtrading || mistakes.includes('OVERTRADING')
      );

      if (isOvertradingFlagged) {
        status = 'FAIL';
        reason = 'Overtrading flagged on this trade.';
      } else if (dayIndex > config.maxDailyTrades) {
        status = 'FAIL';
        reason = `Exceeded challenge daily trade limit (Trade #${dayIndex} > max ${config.maxDailyTrades}/day).`;
      } else if (priorWinsToday >= config.maxDailyWinsBeforePause) {
        status = 'FAIL';
        reason = `Continued trading after already locking ${priorWinsToday} wins today (pause threshold: ${config.maxDailyWinsBeforePause}).`;
      } else if (prevClosedSameDay && deriveOutcome(prevClosedSameDay) === 'WIN') {
        const prevExitMs = prevClosedSameDay.exitTime
          ? new Date(prevClosedSameDay.exitTime).getTime()
          : 0;
        const currEntryMs = new Date(trade.entryTime).getTime();
        const minsAfterWin =
          prevExitMs > 0 && currEntryMs >= prevExitMs
            ? (currEntryMs - prevExitMs) / 60000
            : null;
        const euphoric = Boolean(emotionBefore && EUPHORIC_EMOTIONS.has(emotionBefore));
        const upsizedAfterWin =
          prevClosedSameDay.quantity > 0 &&
          new Decimal(trade.quantity || 0).greaterThan(
            new Decimal(prevClosedSameDay.quantity).times(1.15)
          );

        if (
          minsAfterWin !== null &&
          minsAfterWin < config.postProfitCooldownMinutes &&
          (euphoric || upsizedAfterWin)
        ) {
          status = 'FAIL';
          reason = `Re-entered ${Math.round(minsAfterWin)}m after a win with ${
            euphoric ? `euphoric mindset (${emotionBefore})` : 'escalated size'
          } (cooldown: ${config.postProfitCooldownMinutes}m).`;
        } else if (euphoric) {
          status = 'FAIL';
          reason = `Traded in ${emotionBefore} state right after a profitable trade.`;
        }
      }

      ruleResults.push(
        applyOverride(trade.id, 'NO_POST_PROFIT_OVERTRADING', status, reason, overrideMap)
      );
    }

    // ------------------------------------------------------------------
    // RULE 6: EMOTIONAL_STATE_RECORDED — Record emotional state in SetupMint
    // ------------------------------------------------------------------
    {
      const hasEmotionBefore = Boolean(emotionBefore && emotionBefore.trim().length > 0);
      const hasEmotionAfter = Boolean(emotionAfter && emotionAfter.trim().length > 0);
      const hasAnyEmotion = hasEmotionBefore || hasEmotionAfter || Boolean(trade.emotionDuring);

      let status: DisciplineRuleStatus = 'PASS';
      let reason = hasEmotionBefore
        ? `Emotional state recorded (${emotionBefore}${hasEmotionAfter ? ` → ${emotionAfter}` : ''}).`
        : 'Emotional state recorded.';

      if (!hasAnyEmotion) {
        status = isClosed ? 'PENDING' : 'PENDING';
        reason = 'Emotional state not logged yet — record emotion before/after trade.';
      } else if (config.requireEmotionalState && !hasEmotionBefore && isClosed) {
        status = 'PASS';
        reason = `Post-trade emotion recorded (${emotionAfter || trade.emotionDuring}).`;
      }

      ruleResults.push(
        applyOverride(trade.id, 'EMOTIONAL_STATE_RECORDED', status, reason, overrideMap)
      );
    }

    // ------------------------------------------------------------------
    // RULE 7: TRADE_REVIEWED — Review every completed trade
    // ------------------------------------------------------------------
    {
      const explicitlyReviewed = Boolean(trade.isReviewed || trade.reviewedAt);
      const hasSubstantiveReview = Boolean(
        (trade.lessonsLearned && trade.lessonsLearned.trim().length > 0) ||
          (trade.notes && trade.notes.trim().length > 0)
      );
      const hasEmotion = Boolean(emotionBefore || emotionAfter || trade.emotionDuring);

      let status: DisciplineRuleStatus = 'PASS';
      let reason = 'Completed post-trade review signed off.';

      if (!isClosed) {
        status = 'PENDING';
        reason = 'Trade is still open — review once closed.';
      } else if (explicitlyReviewed) {
        status = 'PASS';
        reason = 'Trade explicitly marked as Reviewed.';
      } else if (!config.requireExplicitReview && hasSubstantiveReview && hasEmotion) {
        status = 'PASS';
        reason = 'Review notes and emotional state completed.';
      } else {
        status = 'PENDING';
        reason = 'Awaiting post-trade review sign-off.';
      }

      ruleResults.push(applyOverride(trade.id, 'TRADE_REVIEWED', status, reason, overrideMap));
    }

    // Compute per-slot summary
    const passedRulesCount = ruleResults.filter((r) => r.status === 'PASS').length;
    const failedRulesCount = ruleResults.filter((r) => r.status === 'FAIL').length;
    const pendingRulesCount = ruleResults.filter((r) => r.status === 'PENDING').length;
    const totalRulesCount = ruleResults.length;
    const scorePercent =
      totalRulesCount > 0
        ? Math.round((passedRulesCount / totalRulesCount) * 100)
        : 0;

    let processStatus: DisciplineTradeProcessStatus;
    if (failedRulesCount >= 2) {
      processStatus = 'BROKEN';
    } else if (failedRulesCount === 1) {
      processStatus = 'PARTIAL';
    } else if (pendingRulesCount > 0) {
      processStatus = 'PENDING_REVIEW';
    } else {
      processStatus = 'CLEAN';
    }

    slots.push({
      slotNumber: idx + 1,
      tradeId: trade.id,
      symbol: trade.symbol,
      direction: trade.direction,
      tradeDate: toIsoString(trade.tradeDate) || new Date().toISOString(),
      entryTime: toIsoString(trade.entryTime) || toIsoString(trade.tradeDate) || new Date().toISOString(),
      exitTime: toIsoString(trade.exitTime),
      status: trade.status,
      outcome,
      netPnL: Number(new Decimal(trade.netPnL || 0).toFixed(2)),
      currency: (trade.currency || 'USD').toUpperCase(),
      realizedRMultiple:
        typeof trade.realizedRMultiple === 'number'
          ? Number(new Decimal(trade.realizedRMultiple).toFixed(2))
          : undefined,
      quantity: trade.quantity,
      riskPercent: trade.riskPercent,
      plannedRiskAmount: trade.plannedRiskAmount,
      initialStopLoss: trade.initialStopLoss,
      plannedTarget: trade.plannedTarget,
      emotionBefore: trade.emotionBefore,
      emotionAfter: trade.emotionAfter,
      lessonsLearned: trade.lessonsLearned,
      isReviewed: Boolean(trade.isReviewed || trade.reviewedAt),
      reviewedAt: toIsoString(trade.reviewedAt),
      processStatus,
      passedRulesCount,
      failedRulesCount,
      pendingRulesCount,
      totalRulesCount,
      scorePercent,
      ruleResults,
    });

    // Update running post-trade memory for subsequent slots
    if (isClosed) {
      lastClosedTrade = trade;
      lastClosedByDay.set(dayKey, trade);
      if (outcome === 'WIN') {
        dayWinCountMap.set(dayKey, priorWinsToday + 1);
      }
    }
  }

  // =========================================================================
  // AGGREGATE CHALLENGE METRICS
  // =========================================================================
  const closedSlots = slots.filter((s) => s.status === 'CLOSED');
  const openSlots = slots.filter((s) => s.status === 'OPEN');

  const cleanTradesCount = closedSlots.filter((s) => s.processStatus === 'CLEAN').length;
  const pendingReviewCount = closedSlots.filter((s) => s.processStatus === 'PENDING_REVIEW').length;
  const partialTradesCount = closedSlots.filter((s) => s.processStatus === 'PARTIAL').length;
  const brokenTradesCount = closedSlots.filter((s) => s.processStatus === 'BROKEN').length;

  const progressPercent = Math.min(
    100,
    Math.round((closedSlots.length / targetTrades) * 100)
  );

  // Overall discipline score across closed slots (average of scorePercent)
  const overallDisciplineScore =
    closedSlots.length > 0
      ? Math.round(
          closedSlots.reduce((acc, s) => acc + s.scorePercent, 0) / closedSlots.length
        )
      : 0;

  // Clean execution rate: trades with 0 failed rules (CLEAN or PENDING_REVIEW) vs total closed
  const zeroFailClosedCount = cleanTradesCount + pendingReviewCount;
  const cleanExecutionRate =
    closedSlots.length > 0
      ? Math.round((zeroFailClosedCount / closedSlots.length) * 100)
      : 0;

  // Streaks (consecutive closed trades with 0 failed rules)
  let currentCleanStreak = 0;
  let bestCleanStreak = 0;
  for (const s of closedSlots) {
    if (s.failedRulesCount === 0) {
      currentCleanStreak++;
      if (currentCleanStreak > bestCleanStreak) {
        bestCleanStreak = currentCleanStreak;
      }
    } else {
      currentCleanStreak = 0;
    }
  }

  // Rule-by-rule adherence breakdown
  const ruleAdherence: IDisciplineRuleAdherenceSummary[] = DEFAULT_DISCIPLINE_CHALLENGE_RULES.map(
    (def) => {
      let passed = 0;
      let failed = 0;
      let pending = 0;
      for (const s of closedSlots) {
        const res = s.ruleResults.find((r) => r.key === def.key);
        if (!res) continue;
        if (res.status === 'PASS') passed++;
        else if (res.status === 'FAIL') failed++;
        else pending++;
      }
      const decided = passed + failed;
      const totalEvaluated = passed + failed + pending;
      const adherencePercent =
        totalEvaluated > 0
          ? Math.round((passed / (decided > 0 ? totalEvaluated : totalEvaluated)) * 100)
          : 100;

      return {
        key: def.key,
        label: def.label,
        category: def.category,
        passed,
        failed,
        pending,
        totalEvaluated,
        adherencePercent,
      };
    }
  );

  // Weakest rule (among rules with at least 1 failure)
  const failedRulesSorted = [...ruleAdherence]
    .filter((r) => r.failed > 0)
    .sort((a, b) => b.failed - a.failed || a.adherencePercent - b.adherencePercent);

  const weakestRule = failedRulesSorted[0]
    ? {
        key: failedRulesSorted[0].key,
        label: failedRulesSorted[0].label,
        failCount: failedRulesSorted[0].failed,
        adherencePercent: failedRulesSorted[0].adherencePercent,
      }
    : undefined;

  // Process vs Outcome 2x2 Matrix (0 failed rules = disciplined process)
  const processVsOutcomeMatrix: IDisciplineProcessOutcomeMatrix = {
    disciplinedWin: 0,
    disciplinedLoss: 0,
    disciplinedBreakeven: 0,
    indisciplinedWin: 0,
    indisciplinedLoss: 0,
    indisciplinedBreakeven: 0,
  };

  for (const s of closedSlots) {
    const disciplined = s.failedRulesCount === 0;
    if (disciplined) {
      if (s.outcome === 'WIN') processVsOutcomeMatrix.disciplinedWin++;
      else if (s.outcome === 'LOSS') processVsOutcomeMatrix.disciplinedLoss++;
      else processVsOutcomeMatrix.disciplinedBreakeven++;
    } else {
      if (s.outcome === 'WIN') processVsOutcomeMatrix.indisciplinedWin++;
      else if (s.outcome === 'LOSS') processVsOutcomeMatrix.indisciplinedLoss++;
      else processVsOutcomeMatrix.indisciplinedBreakeven++;
    }
  }

  // Strictly Per-Currency Clean vs Broken Comparison (Zero Cross-Currency Aggregation Invariant)
  const currencyMap = new Map<
    string,
    { clean: IDisciplineTradeSlot[]; broken: IDisciplineTradeSlot[] }
  >();
  for (const s of closedSlots) {
    const curr = s.currency || 'USD';
    const bucket = currencyMap.get(curr) || { clean: [], broken: [] };
    if (s.failedRulesCount === 0) {
      bucket.clean.push(s);
    } else {
      bucket.broken.push(s);
    }
    currencyMap.set(curr, bucket);
  }

  const byCurrencyComparison: IDisciplineCurrencyComparison[] = Array.from(
    currencyMap.entries()
  ).map(([currency, bucket]) => {
    const summarize = (list: IDisciplineTradeSlot[]) => {
      const count = list.length;
      const wins = list.filter((x) => x.outcome === 'WIN').length;
      const losses = list.filter((x) => x.outcome === 'LOSS').length;
      const totalPnL = list.reduce(
        (sum, x) => sum.plus(new Decimal(x.netPnL || 0)),
        new Decimal(0)
      );
      const avgPnL = count > 0 ? totalPnL.dividedBy(count) : new Decimal(0);
      const winRate = count > 0 ? Math.round((wins / count) * 1000) / 10 : 0;
      return {
        count,
        wins,
        losses,
        winRate,
        netPnL: Number(totalPnL.toFixed(2)),
        avgPnL: Number(avgPnL.toFixed(2)),
      };
    };

    const cleanStats = summarize(bucket.clean);
    const brokenStats = summarize(bucket.broken);
    const disciplineEdgePnL = Number(
      new Decimal(cleanStats.netPnL).minus(brokenStats.netPnL).toFixed(2)
    );

    return {
      currency,
      cleanTrades: cleanStats,
      brokenTrades: brokenStats,
      disciplineEdgePnL,
    };
  });

  return {
    slots,
    metrics: {
      completedTradesCount: closedSlots.length,
      openTradesCount: openSlots.length,
      targetTradesCount: targetTrades,
      progressPercent,
      cleanTradesCount,
      pendingReviewCount,
      partialTradesCount,
      brokenTradesCount,
      overallDisciplineScore,
      cleanExecutionRate,
      currentCleanStreak,
      bestCleanStreak,
      ruleAdherence,
      weakestRule,
      byCurrencyComparison,
      processVsOutcomeMatrix,
    },
  };
}

function applyOverride(
  tradeId: string,
  key: DisciplineRuleKey,
  autoStatus: DisciplineRuleStatus,
  autoReason: string,
  overrideMap: Map<string, IDisciplineRuleOverride>
): IDisciplineRuleResult {
  const ov = overrideMap.get(`${tradeId}::${key}`);
  if (ov) {
    return {
      key,
      label: getRuleLabel(key),
      status: ov.status,
      autoDetected: false,
      reason: ov.note?.trim()
        ? `Self-audit override: ${ov.note.trim()}`
        : `Self-audit marked ${ov.status} (auto: ${autoStatus})`,
      overridden: true,
      overrideNote: ov.note,
    };
  }
  return {
    key,
    label: getRuleLabel(key),
    status: autoStatus,
    autoDetected: true,
    reason: autoReason,
    overridden: false,
  };
}
