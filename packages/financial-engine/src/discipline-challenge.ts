/**
 * SetupMint — Customizable Multi-Account Discipline Challenge & Analytics Engine
 *
 * Pure, deterministic 30-digit Decimal.js engine supporting:
 * - Arbitrary user-defined rules (10 parametric auto-evaluators + custom manual self-audit rules)
 * - Single-account, multi-account subset, or all-accounts trade streams
 * - Finite N-trade blocks (1..500) OR open-ended ongoing trackers (targetTrades = null)
 * - Complete quantitative analytics:
 *     1. Actual vs. Counterfactual 100%-Disciplined Cumulative R Curve
 *     2. Per-Account Performance & Discipline Breakdown (native currency per account)
 *     3. Rule Leak Cost Attribution (Win Rate Followed vs Broken, R Lost, Per-Currency P&L)
 *     4. Chronological Block Fatigue Segments
 *     5. Emotion & Mindset Breakdown
 *     6. Symbol, Strategy, and Session Breakdowns
 *     7. MFE / MAE / Exit Efficiency & Round-Trip Giveback Summary
 *     8. Process vs. Outcome 2x2 Matrix & Per-Currency Clean vs. Broken Edge
 *
 * Zero Cross-Currency Aggregation Invariant: monetary totals are strictly grouped
 * per ISO-4217 currency or per account's native currency — never summed across currencies.
 */

import Decimal from './decimal.js';
import {
  DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
  DISCIPLINE_CHALLENGE_TEMPLATES,
  DisciplineRuleStatus,
  DisciplineTradeProcessStatus,
  IDisciplineAccountBreakdown,
  IDisciplineChallengeAnalytics,
  IDisciplineChallengeConfig,
  IDisciplineChallengeMetrics,
  IDisciplineCurrencyBucket,
  IDisciplineCurrencyComparison,
  IDisciplineCustomRule,
  IDisciplineDimensionBreakdown,
  IDisciplineEmotionBreakdown,
  IDisciplineEquityPoint,
  IDisciplineExcursionSummary,
  IDisciplineFatigueSegment,
  IDisciplineProcessOutcomeMatrix,
  IDisciplineRuleAdherenceSummary,
  IDisciplineRuleOverride,
  IDisciplineRuleResult,
  IDisciplineTradeSlot,
} from '@tradevault/shared';

export interface DisciplineChallengeTradeInput {
  id: string;
  accountId?: string;
  accountName?: string;
  broker?: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  strategyId?: string;
  strategyName?: string;
  session?: string;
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
  isPinned?: boolean;
  preTradeChecklist?: {
    scorePercent?: number;
    passedAllRequired?: boolean;
    overridden?: boolean;
  } | null;
  excursion?: {
    status?: string;
    mfeR?: number;
    maeR?: number;
    exitEfficiency?: number;
  } | null;
}

export interface EvaluateDisciplineChallengeInput {
  trades: DisciplineChallengeTradeInput[];
  targetTrades?: number | null;
  rules?: IDisciplineCustomRule[];
  config?: Partial<IDisciplineChallengeConfig>;
  manualOverrides?: IDisciplineRuleOverride[];
}

export interface EvaluateDisciplineChallengeOutput {
  slots: IDisciplineTradeSlot[];
  metrics: IDisciplineChallengeMetrics;
  analytics: IDisciplineChallengeAnalytics;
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

function resolveRealizedR(trade: DisciplineChallengeTradeInput): number {
  if (typeof trade.realizedRMultiple === 'number' && Number.isFinite(trade.realizedRMultiple)) {
    return Number(new Decimal(trade.realizedRMultiple).toFixed(2));
  }
  if (typeof trade.plannedRiskAmount === 'number' && trade.plannedRiskAmount > 0) {
    return Number(
      new Decimal(trade.netPnL || 0).dividedBy(trade.plannedRiskAmount).toFixed(2)
    );
  }
  return 0;
}

function buildCurrencyBuckets(slots: IDisciplineTradeSlot[]): IDisciplineCurrencyBucket[] {
  const map = new Map<string, { count: number; total: Decimal }>();
  for (const s of slots) {
    const curr = s.currency || 'USD';
    const rec = map.get(curr) || { count: 0, total: new Decimal(0) };
    rec.count += 1;
    rec.total = rec.total.plus(new Decimal(s.netPnL || 0));
    map.set(curr, rec);
  }
  return Array.from(map.entries()).map(([currency, rec]) => ({
    currency,
    count: rec.count,
    netPnL: Number(rec.total.toFixed(2)),
    avgPnL: rec.count > 0 ? Number(rec.total.dividedBy(rec.count).toFixed(2)) : 0,
  }));
}

/**
 * Resolves the active rule list. If custom rules are provided (including an empty array
 * for a Blank custom challenge), respects them strictly; only falls back to the classic
 * 7-rule template when `rules` is `undefined` (legacy callers).
 */
function resolveRules(
  rules: IDisciplineCustomRule[] | undefined,
  config: IDisciplineChallengeConfig
): IDisciplineCustomRule[] {
  if (Array.isArray(rules)) {
    return rules.filter((r) => r && r.active !== false);
  }
  // Legacy fallback: map config thresholds into the classic 7 rules
  return DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE.rules.map((r) => {
    const cloned: IDisciplineCustomRule = { ...r, params: { ...(r.params || {}) } };
    if (cloned.evaluatorType === 'PREDEFINED_PLAN') {
      cloned.params!.requireTarget = config.requireTargetPlan;
    } else if (cloned.evaluatorType === 'POSITION_SIZE_CAP') {
      cloned.params!.maxRiskPercent = config.maxRiskPerTradePercent;
    } else if (cloned.evaluatorType === 'NO_POST_PROFIT_OVERTRADING') {
      cloned.params!.maxDailyTrades = config.maxDailyTrades;
      cloned.params!.postProfitCooldownMinutes = config.postProfitCooldownMinutes;
      cloned.params!.maxDailyWinsBeforePause = config.maxDailyWinsBeforePause;
    } else if (cloned.evaluatorType === 'TRADE_REVIEWED') {
      cloned.params!.requireExplicitSignOff = config.requireExplicitReview;
    }
    return cloned;
  });
}

/**
 * Evaluates a single rule against a single trade (with running cross-trade context).
 */
function evaluateSingleRule(
  rule: IDisciplineCustomRule,
  ctx: {
    trade: DisciplineChallengeTradeInput;
    isClosed: boolean;
    dayIndex: number;
    priorWinsToday: number;
    lastClosedTrade: DisciplineChallengeTradeInput | null;
    prevClosedSameDay: DisciplineChallengeTradeInput | null;
    mistakes: string[];
    emotionBefore?: string;
    emotionAfter?: string;
    fallbackConfig: IDisciplineChallengeConfig;
  }
): { status: DisciplineRuleStatus; reason: string; autoDetected: boolean } {
  const {
    trade,
    isClosed,
    dayIndex,
    priorWinsToday,
    lastClosedTrade,
    prevClosedSameDay,
    mistakes,
    emotionBefore,
    emotionAfter,
    fallbackConfig,
  } = ctx;
  const p = rule.params || {};

  switch (rule.evaluatorType) {
    case 'PREDEFINED_PLAN': {
      const requireStopLoss = p.requireStopLoss !== false;
      const requireTarget = p.requireTarget ?? fallbackConfig.requireTargetPlan;
      const disallowWidenedStop = p.disallowWidenedStop !== false;

      const hasSL = typeof trade.initialStopLoss === 'number' && trade.initialStopLoss > 0;
      const hasTarget = typeof trade.plannedTarget === 'number' && trade.plannedTarget > 0;
      const widenedStop = Boolean(
        trade.hasWidenedStop || trade.stopLossMoved || mistakes.includes('STOP_MOVED')
      );

      if (requireStopLoss && !hasSL) {
        return { status: 'FAIL', reason: 'Missing initial Stop Loss plan before entry.', autoDetected: true };
      }
      if (requireTarget && !hasTarget) {
        return { status: 'FAIL', reason: 'Missing predefined exit target plan.', autoDetected: true };
      }
      if (disallowWidenedStop && widenedStop) {
        return {
          status: 'FAIL',
          reason: 'Stop Loss was moved/widened away from planned invalidation.',
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason: hasTarget
          ? 'Entry, initial Stop Loss, and exit target plan intact.'
          : 'Initial Stop Loss set cleanly.',
        autoDetected: true,
      };
    }

    case 'POSITION_SIZE_CAP': {
      const maxRiskPct =
        typeof p.maxRiskPercent === 'number' && p.maxRiskPercent > 0
          ? p.maxRiskPercent
          : fallbackConfig.maxRiskPerTradePercent;
      const requireRiskCalc = p.requireRiskCalc !== false;
      const qtyTolFactor = 1 + Math.max(0, Number(p.maxQtyTolerancePercent ?? 5)) / 100;

      const hasRiskCalc =
        (typeof trade.plannedRiskAmount === 'number' && trade.plannedRiskAmount > 0) ||
        (typeof trade.riskPercent === 'number' && trade.riskPercent > 0) ||
        (typeof trade.suggestedQuantity === 'number' && trade.suggestedQuantity > 0);
      const exceedsRiskPct =
        typeof trade.riskPercent === 'number' && trade.riskPercent > maxRiskPct;
      const exceedsSuggestedQty =
        typeof trade.suggestedQuantity === 'number' &&
        trade.suggestedQuantity > 0 &&
        new Decimal(trade.quantity || 0).greaterThan(
          new Decimal(trade.suggestedQuantity).times(qtyTolFactor)
        );
      const sizeViolationFlag = Boolean(
        trade.positionSizeViolation || mistakes.includes('SIZE_VIOLATION')
      );

      if (sizeViolationFlag) {
        return { status: 'FAIL', reason: 'Flagged with a position size violation.', autoDetected: true };
      }
      if (exceedsRiskPct) {
        return {
          status: 'FAIL',
          reason: `Planned risk ${trade.riskPercent!.toFixed(2)}% exceeded rule cap ${maxRiskPct}%.`,
          autoDetected: true,
        };
      }
      if (exceedsSuggestedQty) {
        return {
          status: 'FAIL',
          reason: `Actual quantity (${trade.quantity}) exceeded calculated size (${trade.suggestedQuantity}).`,
          autoDetected: true,
        };
      }
      if (requireRiskCalc && !hasRiskCalc) {
        return {
          status: 'FAIL',
          reason: 'No pre-entry risk budget or calculated position size logged.',
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason:
          typeof trade.riskPercent === 'number'
            ? `Sized within cap (${trade.riskPercent.toFixed(2)}% ≤ ${maxRiskPct}%).`
            : 'Position size calculated and within plan.',
        autoDetected: true,
      };
    }

    case 'NO_POST_LOSS_RISK_INCREASE': {
      const maxMult =
        typeof p.maxRiskMultiplier === 'number' && p.maxRiskMultiplier > 0
          ? p.maxRiskMultiplier
          : 1.05;
      const checkRevenge = p.checkRevengeFlag !== false;

      if (checkRevenge && (trade.revengeTrading || mistakes.includes('REVENGE_TRADING'))) {
        return {
          status: 'FAIL',
          reason: 'Revenge trading / post-loss impulsive entry flagged.',
          autoDetected: true,
        };
      }

      if (lastClosedTrade && deriveOutcome(lastClosedTrade) === 'LOSS') {
        const prevRisk = lastClosedTrade.plannedRiskAmount;
        const currRisk = trade.plannedRiskAmount;
        if (
          typeof prevRisk === 'number' &&
          prevRisk > 0 &&
          typeof currRisk === 'number' &&
          currRisk > 0
        ) {
          const ratio = new Decimal(currRisk).dividedBy(prevRisk);
          if (ratio.greaterThan(maxMult)) {
            return {
              status: 'FAIL',
              reason: `Increased planned risk after a loss (${ratio.toFixed(2)}x previous losing trade risk, max ${maxMult}x).`,
              autoDetected: true,
            };
          }
          return {
            status: 'PASS',
            reason: `Kept risk controlled after prior loss (${ratio.toFixed(2)}x of prior loss risk).`,
            autoDetected: true,
          };
        }
        if (
          lastClosedTrade.quantity > 0 &&
          trade.quantity > 0 &&
          new Decimal(trade.quantity).greaterThan(new Decimal(lastClosedTrade.quantity).times(maxMult))
        ) {
          const qtyRatio = new Decimal(trade.quantity).dividedBy(lastClosedTrade.quantity);
          return {
            status: 'FAIL',
            reason: `Increased position size after a loss (${trade.quantity} vs ${lastClosedTrade.quantity}, ${qtyRatio.toFixed(2)}x).`,
            autoDetected: true,
          };
        }
        return {
          status: 'PASS',
          reason: 'Maintained or reduced size after previous losing trade.',
          autoDetected: true,
        };
      }

      return {
        status: 'PASS',
        reason: 'Risk remained controlled with no post-loss escalation.',
        autoDetected: true,
      };
    }

    case 'NO_CHASING_ENTRY': {
      const maxChaseR = typeof p.maxChaseR === 'number' && p.maxChaseR > 0 ? p.maxChaseR : 0.35;
      const maxChasePct =
        typeof p.maxChasePercent === 'number' && p.maxChasePercent > 0 ? p.maxChasePercent : 1.0;
      const checkFomo = p.checkFomoTags !== false;

      if (checkFomo) {
        const matchedChaseTag = mistakes.find((m) => CHASING_MISTAKE_TAGS.has(m));
        if (matchedChaseTag) {
          return {
            status: 'FAIL',
            reason: `Chasing/FOMO mistake recorded (${matchedChaseTag.replace(/_/g, ' ')}).`,
            autoDetected: true,
          };
        }
        if (emotionBefore === 'FOMO') {
          return {
            status: 'FAIL',
            reason: 'Pre-trade emotional state logged as FOMO / Chasing Move.',
            autoDetected: true,
          };
        }
      }

      if (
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
              if (chaseR.greaterThan(maxChaseR)) {
                return {
                  status: 'FAIL',
                  reason: `Entry chased ${chaseR.toFixed(2)}R beyond planned entry (limit ${maxChaseR}R).`,
                  autoDetected: true,
                };
              }
            }
          } else {
            const chasePct = adverseChase.dividedBy(planned).times(100);
            if (chasePct.greaterThan(maxChasePct)) {
              return {
                status: 'FAIL',
                reason: `Entry drifted ${chasePct.toFixed(2)}% adversely from planned entry (limit ${maxChasePct}%).`,
                autoDetected: true,
              };
            }
          }
        }
      }

      return {
        status: 'PASS',
        reason: 'Entered at planned zone without FOMO or chasing.',
        autoDetected: true,
      };
    }

    case 'MAX_DAILY_TRADES': {
      const maxDaily =
        typeof p.maxDailyTrades === 'number' && p.maxDailyTrades >= 1
          ? Math.floor(p.maxDailyTrades)
          : fallbackConfig.maxDailyTrades;
      if (dayIndex > maxDaily) {
        return {
          status: 'FAIL',
          reason: `Exceeded daily trade cap (Trade #${dayIndex} > max ${maxDaily}/day).`,
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason: `Within daily cap (Trade #${dayIndex}/${maxDaily}).`,
        autoDetected: true,
      };
    }

    case 'NO_POST_PROFIT_OVERTRADING': {
      const maxDaily =
        typeof p.maxDailyTrades === 'number' && p.maxDailyTrades >= 1
          ? Math.floor(p.maxDailyTrades)
          : fallbackConfig.maxDailyTrades;
      const cooldownMins =
        typeof p.postProfitCooldownMinutes === 'number' && p.postProfitCooldownMinutes >= 0
          ? p.postProfitCooldownMinutes
          : fallbackConfig.postProfitCooldownMinutes;
      const maxDailyWins =
        typeof p.maxDailyWinsBeforePause === 'number' && p.maxDailyWinsBeforePause >= 1
          ? Math.floor(p.maxDailyWinsBeforePause)
          : fallbackConfig.maxDailyWinsBeforePause;
      const checkEuphoria = p.checkEuphoriaEmotions !== false;
      const maxSizeMult =
        typeof p.maxPostWinSizeMultiplier === 'number' && p.maxPostWinSizeMultiplier > 0
          ? p.maxPostWinSizeMultiplier
          : 1.15;

      if (trade.overtrading || mistakes.includes('OVERTRADING')) {
        return { status: 'FAIL', reason: 'Overtrading flagged on this trade.', autoDetected: true };
      }
      if (dayIndex > maxDaily) {
        return {
          status: 'FAIL',
          reason: `Exceeded challenge daily trade limit (Trade #${dayIndex} > max ${maxDaily}/day).`,
          autoDetected: true,
        };
      }
      if (priorWinsToday >= maxDailyWins) {
        return {
          status: 'FAIL',
          reason: `Continued trading after already locking ${priorWinsToday} wins today (pause limit: ${maxDailyWins}).`,
          autoDetected: true,
        };
      }
      if (prevClosedSameDay && deriveOutcome(prevClosedSameDay) === 'WIN') {
        const prevExitMs = prevClosedSameDay.exitTime
          ? new Date(prevClosedSameDay.exitTime).getTime()
          : 0;
        const currEntryMs = new Date(trade.entryTime).getTime();
        const minsAfterWin =
          prevExitMs > 0 && currEntryMs >= prevExitMs ? (currEntryMs - prevExitMs) / 60000 : null;
        const euphoric = Boolean(checkEuphoria && emotionBefore && EUPHORIC_EMOTIONS.has(emotionBefore));
        const upsizedAfterWin =
          prevClosedSameDay.quantity > 0 &&
          new Decimal(trade.quantity || 0).greaterThan(
            new Decimal(prevClosedSameDay.quantity).times(maxSizeMult)
          );

        if (minsAfterWin !== null && minsAfterWin < cooldownMins && (euphoric || upsizedAfterWin)) {
          return {
            status: 'FAIL',
            reason: `Re-entered ${Math.round(minsAfterWin)}m after a win with ${
              euphoric ? `euphoric mindset (${emotionBefore})` : 'escalated size'
            } (cooldown: ${cooldownMins}m).`,
            autoDetected: true,
          };
        }
        if (euphoric) {
          return {
            status: 'FAIL',
            reason: `Traded in ${emotionBefore} state right after a profitable trade.`,
            autoDetected: true,
          };
        }
      }
      return {
        status: 'PASS',
        reason: `Within daily cap (${dayIndex}/${maxDaily}) with calm post-win pacing.`,
        autoDetected: true,
      };
    }

    case 'MIN_RISK_REWARD': {
      const minRR = typeof p.minRR === 'number' && p.minRR > 0 ? p.minRR : 1.5;
      const entry = trade.plannedEntryPrice || trade.entryPrice;
      const sl = trade.initialStopLoss;
      const target = trade.plannedTarget;
      if (!entry || !sl || !target) {
        return {
          status: 'FAIL',
          reason: `Entry, Stop Loss, and Target are required to verify min 1:${minRR} R:R.`,
          autoDetected: true,
        };
      }
      const risk = new Decimal(entry).minus(sl).abs();
      const reward = new Decimal(target).minus(entry).abs();
      if (risk.lessThanOrEqualTo(0)) {
        return { status: 'FAIL', reason: 'Invalid zero Stop Loss distance.', autoDetected: true };
      }
      const rr = reward.dividedBy(risk);
      if (rr.lessThan(minRR)) {
        return {
          status: 'FAIL',
          reason: `Planned R:R (1:${rr.toFixed(2)}) is below rule minimum 1:${minRR}.`,
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason: `Planned R:R 1:${rr.toFixed(2)} meets minimum 1:${minRR}.`,
        autoDetected: true,
      };
    }

    case 'PRETRADE_CHECKLIST_CLEARED': {
      const minScore = typeof p.minScorePercent === 'number' ? p.minScorePercent : 100;
      const disallowOverride = p.disallowOverride !== false;
      const ck = trade.preTradeChecklist;
      if (!ck) {
        return {
          status: 'FAIL',
          reason: 'No Pre-Trade Checklist snapshot logged on this trade.',
          autoDetected: true,
        };
      }
      if (disallowOverride && ck.overridden) {
        return {
          status: 'FAIL',
          reason: 'Pre-Trade Checklist blockers were overridden.',
          autoDetected: true,
        };
      }
      const score = Number(ck.scorePercent ?? 0);
      if (score < minScore) {
        return {
          status: 'FAIL',
          reason: `Pre-Trade Checklist score (${score}%) below required ${minScore}%.`,
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason: `Pre-Trade Checklist cleared (${score}%).`,
        autoDetected: true,
      };
    }

    case 'EMOTIONAL_STATE_LOGGED': {
      const requireBefore = Boolean(p.requireBefore);
      const requireAfter = Boolean(p.requireAfter);
      const hasBefore = Boolean(emotionBefore && emotionBefore.trim().length > 0);
      const hasAfter = Boolean(emotionAfter && emotionAfter.trim().length > 0);
      const hasAny = hasBefore || hasAfter || Boolean(trade.emotionDuring);

      if (requireBefore && !hasBefore) {
        return { status: 'PENDING', reason: 'Pre-trade emotional state not logged yet.', autoDetected: true };
      }
      if (requireAfter && isClosed && !hasAfter) {
        return { status: 'PENDING', reason: 'Post-trade emotional state not logged yet.', autoDetected: true };
      }
      if (!hasAny) {
        return {
          status: 'PENDING',
          reason: 'Emotional state not logged yet — record emotion before/after trade.',
          autoDetected: true,
        };
      }
      return {
        status: 'PASS',
        reason: hasBefore
          ? `Emotional state recorded (${emotionBefore}${hasAfter ? ` → ${emotionAfter}` : ''}).`
          : `Emotional state recorded (${emotionAfter || trade.emotionDuring}).`,
        autoDetected: true,
      };
    }

    case 'TRADE_REVIEWED': {
      const requireExplicit = p.requireExplicitSignOff ?? fallbackConfig.requireExplicitReview;
      const requireLesson = Boolean(p.requireLesson);
      const explicitlyReviewed = Boolean(trade.isReviewed || trade.reviewedAt);
      const hasLesson = Boolean(trade.lessonsLearned && trade.lessonsLearned.trim().length > 0);
      const hasNotes = Boolean(hasLesson || (trade.notes && trade.notes.trim().length > 0));
      const hasEmotion = Boolean(emotionBefore || emotionAfter || trade.emotionDuring);

      if (!isClosed) {
        return { status: 'PENDING', reason: 'Trade is still open — review once closed.', autoDetected: true };
      }
      if (requireLesson && !hasLesson) {
        return {
          status: 'PENDING',
          reason: 'Awaiting written lesson learned in post-trade review.',
          autoDetected: true,
        };
      }
      if (explicitlyReviewed) {
        return { status: 'PASS', reason: 'Trade explicitly marked as Reviewed.', autoDetected: true };
      }
      if (!requireExplicit && hasNotes && hasEmotion) {
        return { status: 'PASS', reason: 'Review notes and emotional state completed.', autoDetected: true };
      }
      return { status: 'PENDING', reason: 'Awaiting post-trade review sign-off.', autoDetected: true };
    }

    case 'MANUAL':
    default: {
      const defaultPending = Boolean(p.defaultPending);
      return {
        status: defaultPending ? 'PENDING' : 'PASS',
        reason: defaultPending
          ? 'Custom rule — click Pass or Fail to self-audit.'
          : 'Custom rule — assumed Pass unless marked Fail in self-audit.',
        autoDetected: false,
      };
    }
  }
}

/**
 * Evaluates a chronological list of challenge trades against arbitrary custom rules
 * and computes the complete quantitative analytics suite.
 */
export function evaluateDisciplineChallenge(
  input: EvaluateDisciplineChallengeInput
): EvaluateDisciplineChallengeOutput {
  const targetTrades =
    input.targetTrades === null
      ? null
      : Math.max(1, Math.min(500, Math.floor(input.targetTrades ?? 20)));

  const config: IDisciplineChallengeConfig = {
    ...DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
    ...(input.config || {}),
  };

  const activeRules = resolveRules(input.rules, config);

  // Build override lookup: `${tradeId}::${ruleId}` -> override
  const overrideMap = new Map<string, IDisciplineRuleOverride>();
  for (const ov of input.manualOverrides || []) {
    if (ov && ov.tradeId && ov.ruleKey) {
      overrideMap.set(`${ov.tradeId}::${ov.ruleKey}`, ov);
    }
  }

  // Filter out cancelled trades and sort chronologically by entryTime
  const sortedAll = [...(input.trades || [])]
    .filter((t) => t && t.status !== 'CANCELLED')
    .sort((a, b) => {
      const tA = new Date(a.entryTime || a.tradeDate).getTime();
      const tB = new Date(b.entryTime || b.tradeDate).getTime();
      return (Number.isFinite(tA) ? tA : 0) - (Number.isFinite(tB) ? tB : 0);
    });

  const eligibleTrades = targetTrades === null ? sortedAll : sortedAll.slice(0, targetTrades);

  // Running cross-trade state
  const dayTradeCountMap = new Map<string, number>();
  const dayWinCountMap = new Map<string, number>();
  let lastClosedTrade: DisciplineChallengeTradeInput | null = null;
  const lastClosedByDay = new Map<string, DisciplineChallengeTradeInput>();

  const slots: IDisciplineTradeSlot[] = [];
  const tradeByIdMap = new Map<string, DisciplineChallengeTradeInput>();

  for (let idx = 0; idx < eligibleTrades.length; idx++) {
    const trade = eligibleTrades[idx];
    tradeByIdMap.set(trade.id, trade);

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

    const ruleResults: IDisciplineRuleResult[] = activeRules.map((rule) => {
      const ov = overrideMap.get(`${trade.id}::${rule.id}`);
      if (ov) {
        return {
          key: rule.id,
          label: rule.label,
          category: rule.category,
          severity: rule.severity,
          evaluatorType: rule.evaluatorType,
          status: ov.status,
          autoDetected: false,
          reason: ov.note?.trim()
            ? `Self-audit override: ${ov.note.trim()}`
            : `Self-audit marked ${ov.status}`,
          overridden: true,
          overrideNote: ov.note,
        };
      }

      const evaluated = evaluateSingleRule(rule, {
        trade,
        isClosed,
        dayIndex,
        priorWinsToday,
        lastClosedTrade,
        prevClosedSameDay,
        mistakes,
        emotionBefore,
        emotionAfter,
        fallbackConfig: config,
      });

      return {
        key: rule.id,
        label: rule.label,
        category: rule.category,
        severity: rule.severity,
        evaluatorType: rule.evaluatorType,
        status: evaluated.status,
        autoDetected: evaluated.autoDetected,
        reason: evaluated.reason,
        overridden: false,
      };
    });

    const passedRulesCount = ruleResults.filter((r) => r.status === 'PASS').length;
    const failedRulesCount = ruleResults.filter((r) => r.status === 'FAIL').length;
    const pendingRulesCount = ruleResults.filter((r) => r.status === 'PENDING').length;
    const totalRulesCount = ruleResults.length;
    const scorePercent =
      totalRulesCount > 0 ? Math.round((passedRulesCount / totalRulesCount) * 100) : 100;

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

    const rVal =
      typeof trade.realizedRMultiple === 'number' && Number.isFinite(trade.realizedRMultiple)
        ? Number(new Decimal(trade.realizedRMultiple).toFixed(2))
        : typeof trade.plannedRiskAmount === 'number' && trade.plannedRiskAmount > 0 && isClosed
        ? Number(new Decimal(trade.netPnL || 0).dividedBy(trade.plannedRiskAmount).toFixed(2))
        : undefined;

    slots.push({
      slotNumber: idx + 1,
      tradeId: trade.id,
      accountId: trade.accountId || 'UNKNOWN',
      accountName: trade.accountName || 'Account',
      broker: trade.broker,
      symbol: trade.symbol,
      direction: trade.direction,
      strategyId: trade.strategyId,
      strategyName: trade.strategyName || 'Discretionary',
      session: trade.session || 'UNSPECIFIED',
      tradeDate: toIsoString(trade.tradeDate) || new Date().toISOString(),
      entryTime:
        toIsoString(trade.entryTime) || toIsoString(trade.tradeDate) || new Date().toISOString(),
      exitTime: toIsoString(trade.exitTime),
      status: trade.status,
      outcome,
      netPnL: Number(new Decimal(trade.netPnL || 0).toFixed(2)),
      currency: (trade.currency || 'USD').toUpperCase(),
      realizedRMultiple: rVal,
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
      isPinned: Boolean(trade.isPinned),
      processStatus,
      passedRulesCount,
      failedRulesCount,
      pendingRulesCount,
      totalRulesCount,
      scorePercent,
      ruleResults,
    });

    if (isClosed) {
      lastClosedTrade = trade;
      lastClosedByDay.set(dayKey, trade);
      if (outcome === 'WIN') {
        dayWinCountMap.set(dayKey, priorWinsToday + 1);
      }
    }
  }

  // =========================================================================
  // AGGREGATE METRICS
  // =========================================================================
  const closedSlots = slots.filter((s) => s.status === 'CLOSED');
  const openSlots = slots.filter((s) => s.status === 'OPEN');

  const cleanTradesCount = closedSlots.filter((s) => s.processStatus === 'CLEAN').length;
  const pendingReviewCount = closedSlots.filter((s) => s.processStatus === 'PENDING_REVIEW').length;
  const partialTradesCount = closedSlots.filter((s) => s.processStatus === 'PARTIAL').length;
  const brokenTradesCount = closedSlots.filter((s) => s.processStatus === 'BROKEN').length;

  const progressPercent =
    targetTrades === null
      ? closedSlots.length > 0
        ? 100
        : 0
      : Math.min(100, Math.round((closedSlots.length / targetTrades) * 100));

  const overallDisciplineScore =
    closedSlots.length > 0
      ? Math.round(
          closedSlots.reduce((acc, s) => acc + s.scorePercent, 0) / closedSlots.length
        )
      : 0;

  const zeroFailClosedCount = cleanTradesCount + pendingReviewCount;
  const cleanExecutionRate =
    closedSlots.length > 0
      ? Math.round((zeroFailClosedCount / closedSlots.length) * 100)
      : 0;

  let currentCleanStreak = 0;
  let bestCleanStreak = 0;
  for (const s of closedSlots) {
    if (s.failedRulesCount === 0) {
      currentCleanStreak++;
      if (currentCleanStreak > bestCleanStreak) bestCleanStreak = currentCleanStreak;
    } else {
      currentCleanStreak = 0;
    }
  }

  // Rule-by-rule adherence & leak cost attribution
  const ruleAdherence: IDisciplineRuleAdherenceSummary[] = activeRules.map((rule) => {
    const followedSlots: IDisciplineTradeSlot[] = [];
    const brokenSlots: IDisciplineTradeSlot[] = [];
    let pending = 0;

    for (const s of closedSlots) {
      const res = s.ruleResults.find((r) => r.key === rule.id);
      if (!res) continue;
      if (res.status === 'PASS') followedSlots.push(s);
      else if (res.status === 'FAIL') brokenSlots.push(s);
      else pending++;
    }

    const passed = followedSlots.length;
    const failed = brokenSlots.length;
    const totalEvaluated = passed + failed + pending;
    const adherencePercent =
      totalEvaluated > 0 ? Math.round((passed / totalEvaluated) * 100) : 100;

    const followedWins = followedSlots.filter((s) => s.outcome === 'WIN').length;
    const brokenWins = brokenSlots.filter((s) => s.outcome === 'WIN').length;
    const winRateWhenFollowed =
      passed > 0 ? Math.round((followedWins / passed) * 1000) / 10 : 0;
    const winRateWhenBroken =
      failed > 0 ? Math.round((brokenWins / failed) * 1000) / 10 : 0;

    const totalRWhenBroken = Number(
      brokenSlots
        .reduce((acc, s) => acc.plus(new Decimal(s.realizedRMultiple ?? 0)), new Decimal(0))
        .toFixed(2)
    );

    return {
      key: rule.id,
      label: rule.label,
      category: rule.category,
      severity: rule.severity,
      evaluatorType: rule.evaluatorType,
      passed,
      failed,
      pending,
      totalEvaluated,
      adherencePercent,
      winRateWhenFollowed,
      winRateWhenBroken,
      totalRWhenBroken,
      byCurrencyPnLWhenBroken: buildCurrencyBuckets(brokenSlots),
    };
  });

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

  // Process vs Outcome 2x2 Matrix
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

  // Per-Currency Clean vs Broken Comparison (Zero Cross-Currency Aggregation)
  const currencyMap = new Map<
    string,
    { clean: IDisciplineTradeSlot[]; broken: IDisciplineTradeSlot[] }
  >();
  for (const s of closedSlots) {
    const curr = s.currency || 'USD';
    const bucket = currencyMap.get(curr) || { clean: [], broken: [] };
    if (s.failedRulesCount === 0) bucket.clean.push(s);
    else bucket.broken.push(s);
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

  // =========================================================================
  // FULL CHALLENGE ANALYTICS SUITE
  // =========================================================================

  // 1. Cumulative R vs Counterfactual 100%-Disciplined Curve
  let runningR = new Decimal(0);
  let runningDiscR = new Decimal(0);
  let runningIndiscR = new Decimal(0);

  const equityAndRCurve: IDisciplineEquityPoint[] = closedSlots.map((s) => {
    const r = new Decimal(s.realizedRMultiple ?? 0);
    const isDisciplined = s.failedRulesCount === 0;
    runningR = runningR.plus(r);
    if (isDisciplined) {
      runningDiscR = runningDiscR.plus(r);
    } else {
      runningIndiscR = runningIndiscR.plus(r);
    }
    return {
      slotNumber: s.slotNumber,
      tradeId: s.tradeId,
      symbol: s.symbol,
      accountId: s.accountId,
      accountName: s.accountName,
      date: s.entryTime,
      outcome: s.outcome,
      processStatus: s.processStatus,
      isDisciplined,
      realizedR: Number(r.toFixed(2)),
      cumulativeR: Number(runningR.toFixed(2)),
      disciplinedCumulativeR: Number(runningDiscR.toFixed(2)),
      scorePercent: s.scorePercent,
      netPnL: s.netPnL,
      currency: s.currency,
    };
  });

  const totalR = Number(runningR.toFixed(2));
  const disciplinedTotalR = Number(runningDiscR.toFixed(2));
  const indisciplinedTotalR = Number(runningIndiscR.toFixed(2));
  const rSavedByDiscipline = Number(runningDiscR.minus(runningR).toFixed(2));

  const totalClosedWins = closedSlots.filter((s) => s.outcome === 'WIN').length;
  const cleanClosedSlots = closedSlots.filter((s) => s.failedRulesCount === 0);
  const brokenClosedSlots = closedSlots.filter((s) => s.failedRulesCount > 0);
  const overallWinRate =
    closedSlots.length > 0 ? Math.round((totalClosedWins / closedSlots.length) * 1000) / 10 : 0;
  const cleanWinRate =
    cleanClosedSlots.length > 0
      ? Math.round(
          (cleanClosedSlots.filter((s) => s.outcome === 'WIN').length / cleanClosedSlots.length) *
            1000
        ) / 10
      : 0;
  const brokenWinRate =
    brokenClosedSlots.length > 0
      ? Math.round(
          (brokenClosedSlots.filter((s) => s.outcome === 'WIN').length / brokenClosedSlots.length) *
            1000
        ) / 10
      : 0;
  const avgR =
    closedSlots.length > 0 ? Number(runningR.dividedBy(closedSlots.length).toFixed(2)) : 0;

  // 2. Per-Account Performance & Discipline Breakdown (native currency per account!)
  const accountMap = new Map<
    string,
    {
      accountId: string;
      accountName: string;
      broker?: string;
      currency: string;
      closed: IDisciplineTradeSlot[];
      openCount: number;
    }
  >();

  for (const s of slots) {
    const key = s.accountId || 'UNKNOWN';
    const rec = accountMap.get(key) || {
      accountId: key,
      accountName: s.accountName || 'Account',
      broker: s.broker,
      currency: s.currency || 'USD',
      closed: [],
      openCount: 0,
    };
    if (s.status === 'OPEN') rec.openCount += 1;
    else rec.closed.push(s);
    accountMap.set(key, rec);
  }

  const byAccount: IDisciplineAccountBreakdown[] = Array.from(accountMap.values())
    .map((acc) => {
      const n = acc.closed.length;
      const cleanCount = acc.closed.filter((x) => x.processStatus === 'CLEAN').length;
      const pendingCount = acc.closed.filter((x) => x.processStatus === 'PENDING_REVIEW').length;
      const brokenCount = acc.closed.filter((x) => x.failedRulesCount > 0).length;
      const cleanRate = n > 0 ? Math.round(((cleanCount + pendingCount) / n) * 100) : 0;
      const avgDisciplineScore =
        n > 0 ? Math.round(acc.closed.reduce((sum, x) => sum + x.scorePercent, 0) / n) : 0;

      const wins = acc.closed.filter((x) => x.outcome === 'WIN').length;
      const losses = acc.closed.filter((x) => x.outcome === 'LOSS').length;
      const breakevens = n - wins - losses;
      const winRate = n > 0 ? Math.round((wins / n) * 1000) / 10 : 0;

      let grossProfit = new Decimal(0);
      let grossLoss = new Decimal(0);
      let netSum = new Decimal(0);
      let rSum = new Decimal(0);

      for (const x of acc.closed) {
        const pnl = new Decimal(x.netPnL || 0);
        netSum = netSum.plus(pnl);
        if (pnl.greaterThan(0)) grossProfit = grossProfit.plus(pnl);
        else if (pnl.lessThan(0)) grossLoss = grossLoss.plus(pnl.abs());
        rSum = rSum.plus(new Decimal(x.realizedRMultiple ?? 0));
      }

      const profitFactor = grossLoss.greaterThan(0)
        ? Number(grossProfit.dividedBy(grossLoss).toFixed(2))
        : grossProfit.greaterThan(0)
        ? 999.99
        : 0;

      const avgPnL = n > 0 ? Number(netSum.dividedBy(n).toFixed(2)) : 0;
      const totalAccR = Number(rSum.toFixed(2));
      const avgAccR = n > 0 ? Number(rSum.dividedBy(n).toFixed(2)) : 0;

      return {
        accountId: acc.accountId,
        accountName: acc.accountName,
        broker: acc.broker,
        currency: acc.currency,
        tradeCount: n,
        openCount: acc.openCount,
        cleanCount,
        pendingCount,
        brokenCount,
        cleanRate,
        avgDisciplineScore,
        wins,
        losses,
        breakevens,
        winRate,
        netPnL: Number(netSum.toFixed(2)),
        avgPnL,
        profitFactor,
        totalR: totalAccR,
        avgR: avgAccR,
        expectancyR: avgAccR,
      };
    })
    .sort((a, b) => b.tradeCount - a.tradeCount);

  // 3. Block Fatigue Segments (adaptive 2-4 chronological buckets)
  const fatigueSegments: IDisciplineFatigueSegment[] = [];
  if (closedSlots.length >= 2) {
    const segCount = closedSlots.length >= 12 ? 4 : closedSlots.length >= 6 ? 3 : 2;
    const segSize = Math.ceil(closedSlots.length / segCount);
    for (let i = 0; i < segCount; i++) {
      const start = i * segSize;
      const slice = closedSlots.slice(start, start + segSize);
      if (slice.length === 0) continue;
      const fromSlot = slice[0].slotNumber;
      const toSlot = slice[slice.length - 1].slotNumber;
      const cleanInSeg = slice.filter((x) => x.failedRulesCount === 0).length;
      const winsInSeg = slice.filter((x) => x.outcome === 'WIN').length;
      const segScore = Math.round(
        slice.reduce((sum, x) => sum + x.scorePercent, 0) / slice.length
      );
      const segR = Number(
        slice
          .reduce((sum, x) => sum.plus(new Decimal(x.realizedRMultiple ?? 0)), new Decimal(0))
          .toFixed(2)
      );
      fatigueSegments.push({
        label: fromSlot === toSlot ? `Trade #${fromSlot}` : `Trades #${fromSlot}–${toSlot}`,
        fromSlot,
        toSlot,
        count: slice.length,
        avgDisciplineScore: segScore,
        cleanRate: Math.round((cleanInSeg / slice.length) * 100),
        winRate: Math.round((winsInSeg / slice.length) * 1000) / 10,
        totalR: segR,
      });
    }
  }

  // 4. Emotion Breakdown
  const emotionMap = new Map<string, IDisciplineTradeSlot[]>();
  for (const s of closedSlots) {
    const emo = (s.emotionBefore || s.emotionAfter || 'UNLOGGED').toUpperCase();
    const list = emotionMap.get(emo) || [];
    list.push(s);
    emotionMap.set(emo, list);
  }

  const byEmotion: IDisciplineEmotionBreakdown[] = Array.from(emotionMap.entries())
    .map(([emotion, list]) => {
      const n = list.length;
      const wins = list.filter((x) => x.outcome === 'WIN').length;
      const losses = list.filter((x) => x.outcome === 'LOSS').length;
      const broken = list.filter((x) => x.failedRulesCount > 0).length;
      const rSum = list.reduce(
        (sum, x) => sum.plus(new Decimal(x.realizedRMultiple ?? 0)),
        new Decimal(0)
      );
      return {
        emotion,
        count: n,
        wins,
        losses,
        winRate: n > 0 ? Math.round((wins / n) * 1000) / 10 : 0,
        avgR: n > 0 ? Number(rSum.dividedBy(n).toFixed(2)) : 0,
        ruleBreakRate: n > 0 ? Math.round((broken / n) * 100) : 0,
        avgDisciplineScore:
          n > 0 ? Math.round(list.reduce((sum, x) => sum + x.scorePercent, 0) / n) : 0,
        byCurrencyPnL: buildCurrencyBuckets(list),
      };
    })
    .sort((a, b) => b.count - a.count);

  // 5. Dimension Breakdown Helper (Symbol, Strategy, Session)
  const buildDimension = (
    extractor: (s: IDisciplineTradeSlot) => { key: string; label: string }
  ): IDisciplineDimensionBreakdown[] => {
    const map = new Map<string, { label: string; list: IDisciplineTradeSlot[] }>();
    for (const s of closedSlots) {
      const { key, label } = extractor(s);
      const rec = map.get(key) || { label, list: [] };
      rec.list.push(s);
      map.set(key, rec);
    }
    return Array.from(map.entries())
      .map(([key, rec]) => {
        const list = rec.list;
        const n = list.length;
        const wins = list.filter((x) => x.outcome === 'WIN').length;
        const losses = list.filter((x) => x.outcome === 'LOSS').length;
        const clean = list.filter((x) => x.failedRulesCount === 0).length;
        const rSum = list.reduce(
          (sum, x) => sum.plus(new Decimal(x.realizedRMultiple ?? 0)),
          new Decimal(0)
        );
        return {
          key,
          label: rec.label,
          count: n,
          wins,
          losses,
          winRate: n > 0 ? Math.round((wins / n) * 1000) / 10 : 0,
          avgDisciplineScore:
            n > 0 ? Math.round(list.reduce((sum, x) => sum + x.scorePercent, 0) / n) : 0,
          cleanRate: n > 0 ? Math.round((clean / n) * 100) : 0,
          totalR: Number(rSum.toFixed(2)),
          avgR: n > 0 ? Number(rSum.dividedBy(n).toFixed(2)) : 0,
          byCurrencyPnL: buildCurrencyBuckets(list),
        };
      })
      .sort((a, b) => b.count - a.count);
  };

  const bySymbol = buildDimension((s) => ({ key: s.symbol, label: s.symbol }));
  const byStrategy = buildDimension((s) => ({
    key: s.strategyId || s.strategyName || 'DISCRETIONARY',
    label: s.strategyName || 'Discretionary',
  }));
  const bySession = buildDimension((s) => ({
    key: s.session || 'UNSPECIFIED',
    label: (s.session || 'UNSPECIFIED').replace(/_/g, ' '),
  }));

  // 6. Execution Quality / Excursion Summary
  let trackedExcursion = 0;
  let mfeSum = new Decimal(0);
  let maeSum = new Decimal(0);
  let effSum = new Decimal(0);
  let effCount = 0;
  let roundTripGivebackCount = 0;

  for (const s of closedSlots) {
    const raw = tradeByIdMap.get(s.tradeId);
    const exc = raw?.excursion;
    if (exc && exc.status === 'COMPUTED') {
      trackedExcursion++;
      const mfe = typeof exc.mfeR === 'number' ? exc.mfeR : 0;
      const mae = typeof exc.maeR === 'number' ? exc.maeR : 0;
      mfeSum = mfeSum.plus(new Decimal(mfe));
      maeSum = maeSum.plus(new Decimal(mae));
      if (typeof exc.exitEfficiency === 'number') {
        effSum = effSum.plus(new Decimal(exc.exitEfficiency));
        effCount++;
      }
      if (mfe >= 1.0 && s.outcome === 'LOSS') {
        roundTripGivebackCount++;
      }
    }
  }

  const excursionSummary: IDisciplineExcursionSummary = {
    trackedCount: trackedExcursion,
    avgMfeR: trackedExcursion > 0 ? Number(mfeSum.dividedBy(trackedExcursion).toFixed(2)) : 0,
    avgMaeR: trackedExcursion > 0 ? Number(maeSum.dividedBy(trackedExcursion).toFixed(2)) : 0,
    avgExitEfficiencyPercent:
      effCount > 0 ? Math.round(Number(effSum.dividedBy(effCount).times(100).toFixed(1))) : 0,
    roundTripGivebackCount,
  };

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
    analytics: {
      totalR,
      disciplinedTotalR,
      indisciplinedTotalR,
      rSavedByDiscipline,
      overallWinRate,
      cleanWinRate,
      brokenWinRate,
      avgR,
      equityAndRCurve,
      byAccount,
      fatigueSegments,
      byEmotion,
      bySymbol,
      byStrategy,
      bySession,
      excursionSummary,
    },
  };
}

// Re-export helper so callers can compute realized R consistently if needed
export { resolveRealizedR };
