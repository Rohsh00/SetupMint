/**
 * SetupMint — Pre-Trade Execution Checklist & Auto-Guard Service
 *
 * Combines 3 verification layers BEFORE entering a trade:
 *   Layer A — Auto-Verified System Guards (Daily Loss, Max Trades, Open Positions,
 *             Revenge Cooldown, High-Impact News Window, Prop Firm Guardrails, SL & R:R)
 *   Layer B — User's Personal Global Rules (Required / Optional)
 *   Layer C — Dynamic Strategy & Variant Rules (from Strategy Playbook)
 */

import mongoose from 'mongoose';
import {
  DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
  IPreTradeChecklistEvaluateInput,
  IPreTradeChecklistEvaluateResult,
  IPreTradeChecklistRule,
  IPreTradeChecklistSettings,
  IPreTradeChecklistSnapshotItem,
} from '@tradevault/shared';
import { Strategy, Trade, TradingAccount, User } from '../db/models/index.js';
import { AccountScopeService } from './account-scope.service.js';
import { EconomicCalendarService } from './economic-calendar.service.js';

function getCurrencySymbol(currency?: string): string {
  const c = (currency || 'USD').toUpperCase();
  if (c === 'INR') return '₹';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  return '$';
}

export class PreTradeChecklistService {
  /**
   * Merges saved user pre-trade checklist settings with safe defaults.
   */
  static normalizeSettings(raw?: Partial<IPreTradeChecklistSettings> | null): IPreTradeChecklistSettings {
    const base = DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS;
    if (!raw || typeof raw !== 'object') {
      return {
        ...base,
        autoGuards: { ...base.autoGuards },
        globalRules: base.globalRules.map((r) => ({ ...r })),
      };
    }

    const rawObj = typeof (raw as any).toObject === 'function' ? (raw as any).toObject() : raw;

    const enforcementMode =
      rawObj.enforcementMode === 'OFF' ||
      rawObj.enforcementMode === 'ADVISORY' ||
      rawObj.enforcementMode === 'STRICT'
        ? rawObj.enforcementMode
        : base.enforcementMode;

    const autoGuards = {
      checkDailyLoss: rawObj.autoGuards?.checkDailyLoss ?? base.autoGuards.checkDailyLoss,
      checkMaxTrades: rawObj.autoGuards?.checkMaxTrades ?? base.autoGuards.checkMaxTrades,
      checkMaxOpenTrades: rawObj.autoGuards?.checkMaxOpenTrades ?? base.autoGuards.checkMaxOpenTrades,
      checkRevengeCooldown: rawObj.autoGuards?.checkRevengeCooldown ?? base.autoGuards.checkRevengeCooldown,
      checkHighImpactNews: rawObj.autoGuards?.checkHighImpactNews ?? base.autoGuards.checkHighImpactNews,
      checkMinRiskReward: rawObj.autoGuards?.checkMinRiskReward ?? base.autoGuards.checkMinRiskReward,
      checkPropGuardrails: rawObj.autoGuards?.checkPropGuardrails ?? base.autoGuards.checkPropGuardrails,
      checkPostLossRiskEscalation:
        rawObj.autoGuards?.checkPostLossRiskEscalation ??
        base.autoGuards.checkPostLossRiskEscalation ??
        true,
      checkPostProfitOvertrading:
        rawObj.autoGuards?.checkPostProfitOvertrading ??
        base.autoGuards.checkPostProfitOvertrading ??
        true,
      checkUnreviewedPreviousTrade:
        rawObj.autoGuards?.checkUnreviewedPreviousTrade ??
        base.autoGuards.checkUnreviewedPreviousTrade ??
        false,
    };

    const rawRules: IPreTradeChecklistRule[] = Array.isArray(rawObj.globalRules)
      ? rawObj.globalRules
          .filter((r: any) => r && String(r.label || '').trim().length > 0)
          .map((r: any, idx: number) => ({
            id: String(r.id || `rule-${idx + 1}`).trim(),
            label: String(r.label).trim().slice(0, 220),
            required: Boolean(r.required ?? true),
            category:
              r.category === 'STRUCTURE' ||
              r.category === 'RISK' ||
              r.category === 'PSYCHOLOGY' ||
              r.category === 'EXECUTION'
                ? r.category
                : 'EXECUTION',
            active: r.active !== false,
          }))
      : base.globalRules.map((r) => ({ ...r }));

    return {
      enforcementMode,
      telegramGateEnabled: Boolean(rawObj.telegramGateEnabled ?? base.telegramGateEnabled),
      requireOverrideReason: rawObj.requireOverrideReason ?? base.requireOverrideReason,
      minRiskRewardDefault:
        typeof rawObj.minRiskRewardDefault === 'number' && rawObj.minRiskRewardDefault > 0
          ? Number(rawObj.minRiskRewardDefault)
          : base.minRiskRewardDefault,
      postProfitCooldownMinutes:
        typeof rawObj.postProfitCooldownMinutes === 'number' && rawObj.postProfitCooldownMinutes >= 0
          ? Math.floor(rawObj.postProfitCooldownMinutes)
          : base.postProfitCooldownMinutes ?? 15,
      maxDailyWinsBeforePause:
        typeof rawObj.maxDailyWinsBeforePause === 'number' && rawObj.maxDailyWinsBeforePause >= 1
          ? Math.floor(rawObj.maxDailyWinsBeforePause)
          : base.maxDailyWinsBeforePause ?? 3,
      autoGuards,
      globalRules: rawRules,
    };
  }

  /**
   * Evaluates all 3 checklist layers for a prospective trade BEFORE execution.
   */
  static async evaluate(
    userId: string | mongoose.Types.ObjectId,
    input: IPreTradeChecklistEvaluateInput = {}
  ): Promise<IPreTradeChecklistEvaluateResult> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    const validAccountId =
      input.accountId && mongoose.Types.ObjectId.isValid(input.accountId)
        ? new mongoose.Types.ObjectId(input.accountId)
        : undefined;
    const validStrategyId =
      input.strategyId && mongoose.Types.ObjectId.isValid(input.strategyId)
        ? new mongoose.Types.ObjectId(input.strategyId)
        : undefined;

    const [user, account, strategy] = await Promise.all([
      User.findById(uId).lean(),
      validAccountId ? TradingAccount.findOne({ _id: validAccountId, userId: uId }).lean() : null,
      validStrategyId ? Strategy.findOne({ _id: validStrategyId, userId: uId }).lean() : null,
    ]);

    const settings = this.normalizeSettings((user as any)?.preTradeChecklistSettings);

    // Resolve scoped risk settings (account overrides take precedence over user defaults)
    const scopedRisk = await AccountScopeService.resolveScopedRiskSettings(
      uId.toString(),
      validAccountId ? [validAccountId] : [],
      validAccountId ? { mode: 'ACCOUNT', accountId: validAccountId.toString() } : { mode: 'ALL' },
      user?.riskSettings
    );

    const currSym = account?.baseCurrency
      ? getCurrencySymbol(account.baseCurrency)
      : scopedRisk.currencySymbol || getCurrencySymbol(user?.baseCurrency);

    const now = new Date();
    const startOfTodayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));

    const tradeBaseFilter: any = { userId: uId };
    if (validAccountId) {
      tradeBaseFilter.accountId = validAccountId;
    }

    const [todayTrades, openTrades, latestClosedTrade] = await Promise.all([
      Trade.find({
        ...tradeBaseFilter,
        tradeDate: { $gte: startOfTodayUtc },
        status: { $in: ['CLOSED', 'OPEN'] },
      })
        .select('status exitTime symbol calculated.netPnL calculated.floatingNetPnL simpleExecution.quantity calculated.closedQuantity risk.plannedRiskAmount risk.estimatedRiskAmount')
        .sort({ exitTime: -1, createdAt: -1 })
        .lean(),
      Trade.find({
        ...tradeBaseFilter,
        status: 'OPEN',
      })
        .select('symbol direction calculated.floatingNetPnL')
        .lean(),
      Trade.findOne({
        ...tradeBaseFilter,
        status: 'CLOSED',
      })
        .select('symbol exitTime calculated.netPnL simpleExecution.quantity calculated.closedQuantity risk.plannedRiskAmount risk.estimatedRiskAmount risk.riskPercentage psychology.emotionBefore psychology.emotionAfter psychology.lessonsLearned review')
        .sort({ exitTime: -1, updatedAt: -1 })
        .lean(),
    ]);

    const closedToday = todayTrades.filter((t) => t.status === 'CLOSED');
    const realizedTodayPnL = closedToday.reduce((sum, t) => sum + Number(t.calculated?.netPnL || 0), 0);
    const floatingOpenPnL = openTrades.reduce(
      (sum, t) => sum + Number((t.calculated as any)?.floatingNetPnL || 0),
      0
    );
    const totalTodayPnL = Number((realizedTodayPnL + floatingOpenPnL).toFixed(2));
    const todayTradeCount = todayTrades.length;
    const openCount = openTrades.length;

    const maxDailyLoss = Number(scopedRisk.riskSettings.maxDailyLoss || 5000);
    const maxDailyTrades = Number(scopedRisk.riskSettings.maxDailyTrades || 6);
    const maxOpenTrades = Number(scopedRisk.riskSettings.maxOpenTrades || 3);
    const revengeCooldownMins = Number(scopedRisk.riskSettings.revengeTradingMinutes || 30);
    const maxRiskPct = Number(scopedRisk.riskSettings.maxRiskPerTradePercent || 2.0);

    // Find most recent closed losing trade for revenge cooldown
    let lastLossMinutesAgo: number | null = null;
    for (const t of closedToday) {
      if (Number(t.calculated?.netPnL || 0) < 0 && t.exitTime) {
        const diffMins = Math.floor((now.getTime() - new Date(t.exitTime).getTime()) / 60000);
        if (diffMins >= 0) {
          lastLossMinutesAgo = diffMins;
          break;
        }
      }
    }

    // ---------------------------------------------------------
    // LAYER A: Auto-Verified System Guards
    // ---------------------------------------------------------
    const autoGuards: IPreTradeChecklistSnapshotItem[] = [];

    // 1. Daily Loss Buffer
    if (settings.autoGuards.checkDailyLoss) {
      const remainingBuffer = maxDailyLoss + totalTodayPnL;
      const pctUsed = maxDailyLoss > 0 ? Math.max(0, ((-totalTodayPnL) / maxDailyLoss) * 100) : 0;
      const breached = totalTodayPnL <= -Math.abs(maxDailyLoss);
      const warning = !breached && pctUsed >= 75;
      autoGuards.push({
        id: 'auto-daily-loss',
        label: 'Daily Loss Limit Buffer',
        source: 'AUTO_GUARD',
        required: true,
        checked: !breached,
        category: 'RISK',
        autoStatus: breached ? 'FAIL' : warning ? 'WARN' : 'PASS',
        detail: breached
          ? `Daily loss limit breached (${currSym}${totalTodayPnL.toFixed(2)} vs -${currSym}${maxDailyLoss.toLocaleString()})`
          : `${currSym}${Math.max(0, remainingBuffer).toFixed(0)} remaining (${Math.round(pctUsed)}% of ${currSym}${maxDailyLoss.toLocaleString()} limit used)`,
      });
    }

    // 2. Max Trades Per Day
    if (settings.autoGuards.checkMaxTrades) {
      const exceeded = todayTradeCount >= maxDailyTrades;
      const near = !exceeded && todayTradeCount >= Math.max(1, maxDailyTrades - 1);
      autoGuards.push({
        id: 'auto-max-daily-trades',
        label: 'Daily Trade Count Within Cap',
        source: 'AUTO_GUARD',
        required: true,
        checked: !exceeded,
        category: 'PSYCHOLOGY',
        autoStatus: exceeded ? 'FAIL' : near ? 'WARN' : 'PASS',
        detail: exceeded
          ? `Daily cap reached (${todayTradeCount}/${maxDailyTrades} trades taken today)`
          : `${todayTradeCount}/${maxDailyTrades} trades taken today`,
      });
    }

    // 3. Max Concurrent Open Positions
    if (settings.autoGuards.checkMaxOpenTrades) {
      const exceeded = openCount >= maxOpenTrades;
      autoGuards.push({
        id: 'auto-max-open-trades',
        label: 'Concurrent Open Positions Within Limit',
        source: 'AUTO_GUARD',
        required: true,
        checked: !exceeded,
        category: 'RISK',
        autoStatus: exceeded ? 'FAIL' : 'PASS',
        detail: exceeded
          ? `Max open positions reached (${openCount}/${maxOpenTrades} active)`
          : `${openCount}/${maxOpenTrades} open positions active`,
      });
    }

    // 4. Revenge Trading Cooldown
    if (settings.autoGuards.checkRevengeCooldown) {
      const inCooldown = lastLossMinutesAgo !== null && lastLossMinutesAgo < revengeCooldownMins;
      autoGuards.push({
        id: 'auto-revenge-cooldown',
        label: 'Revenge-Trade Cooldown Clear',
        source: 'AUTO_GUARD',
        required: true,
        checked: !inCooldown,
        category: 'PSYCHOLOGY',
        autoStatus: inCooldown ? 'FAIL' : 'PASS',
        detail: inCooldown
          ? `Last loss was ${lastLossMinutesAgo}m ago (cooldown window: ${revengeCooldownMins}m)`
          : lastLossMinutesAgo !== null
          ? `Last loss was ${lastLossMinutesAgo}m ago — outside ${revengeCooldownMins}m cooldown`
          : 'No recent losing trade in cooldown window',
      });
    }

    // 5. High-Impact Macro / Gold News Window
    if (settings.autoGuards.checkHighImpactNews) {
      let newsStatus: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
      let newsDetail = 'No high-impact macro blackout in the next 15m';
      try {
        // Keep test/offline environments fast by bounding calendar lookup
        const cal = await Promise.race([
          EconomicCalendarService.getCalendarOverview(now),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (cal?.activeAlert) {
          if (cal.activeAlert.level === 'BLACKOUT') {
            newsStatus = 'FAIL';
            newsDetail = `RED-FOLDER BLACKOUT: ${cal.activeAlert.eventTitle || cal.activeAlert.headline}`;
          } else if (cal.activeAlert.level === 'IMMINENT') {
            newsStatus = 'WARN';
            newsDetail = `Imminent catalyst (${cal.activeAlert.minutesUntil ?? '?'}m): ${cal.activeAlert.eventTitle || cal.activeAlert.headline}`;
          } else if (cal.activeAlert.level === 'TODAY' && cal.activeAlert.eventTitle) {
            newsDetail = `Clear now — next catalyst today: ${cal.activeAlert.eventTitle}`;
          }
        }
      } catch {
        newsDetail = 'Economic calendar unavailable — verify news manually';
        newsStatus = 'WARN';
      }
      autoGuards.push({
        id: 'auto-macro-news',
        label: 'No Red-Folder Macro News Blackout',
        source: 'AUTO_GUARD',
        required: newsStatus === 'FAIL',
        checked: newsStatus !== 'FAIL',
        category: 'EXECUTION',
        autoStatus: newsStatus,
        detail: newsDetail,
      });
    }

    // 6. Prop Firm Guardrails (only when a PROP_FIRM account is selected)
    if (settings.autoGuards.checkPropGuardrails && account && account.accountType === 'PROP_FIRM') {
      const prop = (account as any).propFirm;
      const dailyLimit = Number(prop?.ruleSetOverrides?.dailyLoss?.limitAmount || account.riskRules?.maxDailyLoss || 0);
      const maxDdLimit = Number(prop?.ruleSetOverrides?.maxDrawdown?.limitAmount || 0);
      const currentEquity = Number(account.currentBalance || account.initialBalance || 0) + floatingOpenPnL;
      const initialBal = Number(account.initialBalance || 0);
      const totalDrawdownUsed = Math.max(0, initialBal - currentEquity);

      const propDailyBreach = dailyLimit > 0 && totalTodayPnL <= -dailyLimit * 0.9;
      const propMaxDdBreach = maxDdLimit > 0 && totalDrawdownUsed >= maxDdLimit * 0.85;
      const failed = propDailyBreach || propMaxDdBreach;

      autoGuards.push({
        id: 'auto-prop-guardrails',
        label: `Prop Firm Guardrails (${prop?.firmName || account.name})`,
        source: 'AUTO_GUARD',
        required: true,
        checked: !failed,
        category: 'RISK',
        autoStatus: failed ? 'FAIL' : 'PASS',
        detail: failed
          ? 'Approaching or breached Prop Firm drawdown threshold — reduce risk or stand down'
          : `Prop Firm drawdown buffers intact (Equity: ${currSym}${currentEquity.toFixed(0)})`,
      });
    }

    // 7. Stop Loss & Minimum R:R Check (when entry/SL parameters are provided)
    if (settings.autoGuards.checkMinRiskReward) {
      const entry = Number(input.entryPrice || 0);
      const sl = Number(input.stopLossPrice || 0);
      const target = Number(input.targetPrice || 0);
      const dir = String(input.direction || 'LONG').toUpperCase();
      const isLong = dir === 'LONG' || dir === 'BUY';

      // Resolve target variant min R:R if present, else strategy minRiskReward, else user default
      const matchedVariant =
        strategy && input.variantKey
          ? (strategy.variants || []).find(
              (v) => v.key.toUpperCase() === String(input.variantKey).toUpperCase()
            )
          : undefined;
      const minRR = Number(
        matchedVariant?.minRiskReward ?? strategy?.minRiskReward ?? settings.minRiskRewardDefault ?? 1.5
      );

      if (entry > 0 && sl > 0) {
        const slValid = isLong ? sl < entry : sl > entry;
        const riskDist = Math.abs(entry - sl);
        const rewardDist = target > 0 ? Math.abs(target - entry) : 0;
        const targetDirectionValid = target > 0 ? (isLong ? target > entry : target < entry) : true;
        const rr = riskDist > 0 && rewardDist > 0 && targetDirectionValid ? Number((rewardDist / riskDist).toFixed(2)) : null;

        let status: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
        let detail = '';
        if (!slValid) {
          status = 'FAIL';
          detail = `Stop Loss (${sl}) is on the wrong side of ${isLong ? 'LONG' : 'SHORT'} entry (${entry})`;
        } else if (rr !== null && rr < minRR) {
          status = 'WARN';
          detail = `Planned R:R (1:${rr}) is below minimum 1:${minRR}`;
        } else if (rr !== null) {
          status = 'PASS';
          detail = `Valid Stop Loss & R:R 1:${rr} (meets min 1:${minRR})`;
        } else {
          status = 'PASS';
          detail = `Stop Loss logically set at ${sl} (add Target to verify R:R ≥ 1:${minRR})`;
        }

        // Also check risk % if supplied
        if (status !== 'FAIL' && input.riskPercent !== undefined && Number(input.riskPercent) > maxRiskPct) {
          status = 'FAIL';
          detail = `Planned risk ${Number(input.riskPercent).toFixed(2)}% exceeds max ${maxRiskPct}% per trade`;
        }

        autoGuards.push({
          id: 'auto-sl-rr',
          label: 'Stop Loss Geometry & Minimum R:R',
          source: 'AUTO_GUARD',
          required: status === 'FAIL',
          checked: status !== 'FAIL',
          category: 'RISK',
          autoStatus: status,
          detail,
        });
      }
    }

    // 8. Post-Loss Risk Escalation Lock (No increasing risk after losses)
    if (settings.autoGuards.checkPostLossRiskEscalation) {
      const lastClosedPnL = Number((latestClosedTrade as any)?.calculated?.netPnL ?? 0);
      const lastWasLoss = Boolean(latestClosedTrade && lastClosedPnL < 0);

      if (lastWasLoss) {
        const prevRiskAmt = Number(
          (latestClosedTrade as any)?.risk?.plannedRiskAmount ??
            (latestClosedTrade as any)?.risk?.estimatedRiskAmount ??
            0
        );
        const prevRiskPct = Number((latestClosedTrade as any)?.risk?.riskPercentage ?? 0);
        const prevQty = Number(
          (latestClosedTrade as any)?.simpleExecution?.quantity ??
            (latestClosedTrade as any)?.calculated?.closedQuantity ??
            0
        );

        const proposedRiskAmt = Number(input.plannedRiskAmount ?? 0);
        const proposedRiskPct = Number(input.riskPercent ?? 0);
        const proposedQty = Number(input.quantity ?? 0);

        let status: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
        let detail = `Last closed trade (${(latestClosedTrade as any).symbol}) was a loss (${currSym}${lastClosedPnL.toFixed(0)}) — keep risk strictly ≤ prior trade.`;

        if (prevRiskAmt > 0 && proposedRiskAmt > prevRiskAmt * 1.05) {
          status = 'FAIL';
          detail = `Proposed risk (${currSym}${proposedRiskAmt.toFixed(0)}) exceeds prior losing trade risk (${currSym}${prevRiskAmt.toFixed(0)}) — no increasing risk after losses.`;
        } else if (prevRiskPct > 0 && proposedRiskPct > prevRiskPct * 1.05) {
          status = 'FAIL';
          detail = `Proposed risk (${proposedRiskPct.toFixed(2)}%) exceeds prior losing trade (${prevRiskPct.toFixed(2)}%) — hold or cut size after losses.`;
        } else if (prevQty > 0 && proposedQty > prevQty * 1.05) {
          status = 'FAIL';
          detail = `Proposed size (${proposedQty}) exceeds prior losing trade size (${prevQty}) — avoid revenge upsizing.`;
        } else if (proposedRiskAmt === 0 && proposedRiskPct === 0 && proposedQty === 0) {
          status = 'WARN';
          detail = `Last trade (${(latestClosedTrade as any).symbol}) was a loss (${currSym}${lastClosedPnL.toFixed(0)}) — verify new risk does not exceed ${
            prevRiskAmt > 0 ? `${currSym}${prevRiskAmt.toFixed(0)}` : `${prevQty} qty`
          }.`;
        } else {
          detail = `Post-loss risk discipline intact (≤ prior losing trade ${
            prevRiskAmt > 0 ? `${currSym}${prevRiskAmt.toFixed(0)}` : `${prevQty} qty`
          }).`;
        }

        autoGuards.push({
          id: 'auto-post-loss-risk',
          label: 'No Post-Loss Risk Escalation',
          source: 'AUTO_GUARD',
          required: status === 'FAIL',
          checked: status !== 'FAIL',
          category: 'RISK',
          autoStatus: status,
          detail,
        });
      } else {
        autoGuards.push({
          id: 'auto-post-loss-risk',
          label: 'No Post-Loss Risk Escalation',
          source: 'AUTO_GUARD',
          required: false,
          checked: true,
          category: 'RISK',
          autoStatus: 'PASS',
          detail: 'Last closed trade was not a loss — baseline sizing clear.',
        });
      }
    }

    // 9. Post-Profit Overtrading & Euphoria Guard
    if (settings.autoGuards.checkPostProfitOvertrading) {
      const winsToday = closedToday.filter((t) => Number(t.calculated?.netPnL || 0) > 0);
      const lastWin = winsToday[0];
      let minsSinceLastWin: number | null = null;
      if (lastWin?.exitTime) {
        const diff = Math.floor((now.getTime() - new Date(lastWin.exitTime).getTime()) / 60000);
        if (diff >= 0) minsSinceLastWin = diff;
      }

      const postWinCooldownMins = Number(settings.postProfitCooldownMinutes ?? 15);
      const maxDailyWinsBeforePause = Number(settings.maxDailyWinsBeforePause ?? 3);
      const inPostWinCooldown =
        postWinCooldownMins > 0 &&
        minsSinceLastWin !== null &&
        minsSinceLastWin < postWinCooldownMins &&
        totalTodayPnL > 0;
      const highWinCountToday = winsToday.length >= maxDailyWinsBeforePause && totalTodayPnL > 0;

      let status: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
      let detail =
        winsToday.length > 0
          ? `${winsToday.length} win(s) today — post-profit pacing clear.`
          : 'No post-profit overtrading risk active.';

      if (highWinCountToday) {
        status = 'WARN';
        detail = `${winsToday.length} wins already booked today (+${currSym}${totalTodayPnL.toFixed(0)}) — guard against euphoria overtrading.`;
      } else if (inPostWinCooldown) {
        status = 'WARN';
        detail = `Last win closed ${minsSinceLastWin}m ago — pause ${postWinCooldownMins - (minsSinceLastWin ?? 0)}m to reset before taking another setup.`;
      }

      autoGuards.push({
        id: 'auto-post-profit-guard',
        label: 'No Emotional Overtrading After Profits',
        source: 'AUTO_GUARD',
        required: false,
        checked: status === 'PASS',
        category: 'PSYCHOLOGY',
        autoStatus: status,
        detail,
      });
    }

    // 10. Previous Trade Reviewed Nudge
    if (settings.autoGuards.checkUnreviewedPreviousTrade && latestClosedTrade) {
      const t = latestClosedTrade as any;
      const isReviewed = Boolean(t.review?.isReviewed || t.review?.reviewedAt);
      const hasEmotion = Boolean(t.psychology?.emotionBefore || t.psychology?.emotionAfter);
      const hasLesson = Boolean(t.psychology?.lessonsLearned?.trim());
      const complete = isReviewed || (hasEmotion && hasLesson);

      autoGuards.push({
        id: 'auto-previous-trade-reviewed',
        label: 'Previous Completed Trade Reviewed',
        source: 'AUTO_GUARD',
        required: false,
        checked: complete,
        category: 'PSYCHOLOGY',
        autoStatus: complete ? 'PASS' : 'WARN',
        detail: complete
          ? `Last trade (${t.symbol}) reviewed and logged.`
          : `Last closed trade (${t.symbol}) is still awaiting post-trade review & emotional log.`,
      });
    }

    // ---------------------------------------------------------
    // LAYER B: User's Personal Global Rules
    // ---------------------------------------------------------
    const globalItems: IPreTradeChecklistSnapshotItem[] = settings.globalRules
      .filter((r) => r.active !== false)
      .map((r) => ({
        id: r.id,
        label: r.label,
        source: 'GLOBAL',
        required: r.required,
        checked: false,
        category: r.category || 'EXECUTION',
      }));

    // ---------------------------------------------------------
    // LAYER C: Dynamic Strategy & Variant Rules
    // ---------------------------------------------------------
    const strategyItems: IPreTradeChecklistSnapshotItem[] = [];
    let variantName: string | undefined;

    if (strategy) {
      const seenLabels = new Set<string>();
      for (let i = 0; i < (strategy.checklist || []).length; i++) {
        const text = String(strategy.checklist[i] || '').trim();
        if (!text || seenLabels.has(text.toLowerCase())) continue;
        seenLabels.add(text.toLowerCase());
        strategyItems.push({
          id: `strategy-${strategy._id.toString()}-${i + 1}`,
          label: text,
          source: 'STRATEGY',
          required: true,
          checked: false,
          category: 'STRUCTURE',
          detail: `Strategy: ${strategy.name}`,
        });
      }

      if (input.variantKey && Array.isArray(strategy.variants)) {
        const matchedVariant = strategy.variants.find(
          (v) => v.key.toUpperCase() === String(input.variantKey).toUpperCase()
        );
        if (matchedVariant) {
          variantName = matchedVariant.name;
          const variantChecklist = matchedVariant.checklist || [];
          for (let i = 0; i < variantChecklist.length; i++) {
            const text = String(variantChecklist[i] || '').trim();
            if (!text || seenLabels.has(text.toLowerCase())) continue;
            seenLabels.add(text.toLowerCase());
            strategyItems.push({
              id: `variant-${matchedVariant.key}-${i + 1}`,
              label: text,
              source: 'STRATEGY',
              required: true,
              checked: false,
              category: 'STRUCTURE',
              detail: `Variant: ${matchedVariant.name}`,
            });
          }
        }
      }
    }

    // Summary calculation
    const autoPassCount = autoGuards.filter((g) => g.autoStatus === 'PASS').length;
    const autoWarnCount = autoGuards.filter((g) => g.autoStatus === 'WARN').length;
    const autoFailCount = autoGuards.filter((g) => g.autoStatus === 'FAIL').length;
    const blockers = autoGuards
      .filter((g) => g.autoStatus === 'FAIL')
      .map((g) => `${g.label}: ${g.detail || 'Failed'}`);

    return {
      settings,
      autoGuards,
      globalItems,
      strategyItems,
      strategyName: strategy?.name,
      variantName,
      accountName: account?.name,
      currencySymbol: currSym,
      summary: {
        autoPassCount,
        autoWarnCount,
        autoFailCount,
        totalAutoCount: autoGuards.length,
        canProceedWithoutOverride: autoFailCount === 0,
        blockers,
      },
    };
  }

  /**
   * Formats a clean Telegram HTML Pre-Trade Checklist card (for `/checklist` & Pre-Execution Gate).
   */
  static formatTelegramChecklistHtml(
    evalResult: IPreTradeChecklistEvaluateResult,
    context?: { symbol?: string; side?: string; volume?: number; ltp?: number }
  ): string {
    const header = context?.symbol
      ? `✅ <b>PRE-TRADE CHECKLIST GATE — ${context.side || ''} ${context.symbol}</b>${
          context.volume ? ` (${context.volume.toFixed(2)}L)` : ''
        }`
      : `✅ <b>PRE-TRADE EXECUTION CHECKLIST</b>`;

    const modeLabel =
      evalResult.settings.enforcementMode === 'STRICT'
        ? '🔒 STRICT'
        : evalResult.settings.enforcementMode === 'ADVISORY'
        ? '⚠️ ADVISORY'
        : '⚪ OFF';

    const autoLines = evalResult.autoGuards.map((g) => {
      const icon = g.autoStatus === 'PASS' ? '🟢' : g.autoStatus === 'WARN' ? '🟡' : '🔴';
      return `${icon} <b>${g.label}:</b> ${g.detail || g.autoStatus}`;
    });

    const ruleLines = [...evalResult.globalItems, ...evalResult.strategyItems].map((item, idx) => {
      const reqBadge = item.required ? ' <i>(Required)</i>' : '';
      return `${idx + 1}. ▫️ ${item.label}${reqBadge}`;
    });

    const blockerBanner =
      evalResult.summary.autoFailCount > 0
        ? `\n🚨 <b>${evalResult.summary.autoFailCount} AUTO-GUARD BLOCKER(S) ACTIVE!</b>\n`
        : `\n🟢 <b>All ${evalResult.summary.autoPassCount}/${evalResult.summary.totalAutoCount} System Guards Clear</b>\n`;

    return (
      `${header}\n` +
      `Mode: <b>${modeLabel}</b> | Telegram Gate: <b>${evalResult.settings.telegramGateEnabled ? 'ON' : 'OFF'}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<b>⚡ AUTO-VERIFIED SYSTEM GUARDS:</b>\n` +
      (autoLines.length > 0 ? autoLines.join('\n') : '• No auto-guards enabled') +
      blockerBanner +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<b>📋 MANDATORY RULES TO CONFIRM:</b>\n` +
      (ruleLines.length > 0 ? ruleLines.join('\n') : '• No custom rules configured yet (edit in Settings → Risk & Guardrails)')
    );
  }
}
