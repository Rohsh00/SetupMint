import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import mongoose from 'mongoose';

import {
  detectMistakeSuggestions,
  checkDailyLossBreach,
  calculateDailySessionSummary,
  buildWeeklyReview,
  evaluateFocusRule,
  WeeklyReviewTradeInput,
  ITradeSummaryForDetection,
  getAccountDayBoundaries,
  getAccountISOWeekBoundaries,
} from '@tradevault/financial-engine';
import {
  isoWeekToRange,
  dateToIsoWeek,
  getAdjacentIsoWeek,
  buildDateRangeClause,
  weeklyReviewWeekRegex,
  saveWeeklyReviewSchema,
} from '@tradevault/shared';
import {
  User,
  Trade,
  DailyJournal,
  Attachment,
  WeeklyReview,
  TradeTemplate,
  Strategy,
  ITradeDoc,
} from '../db/models/index.js';
import { requireAuth } from '../middleware/auth.js';
import { validateDateParam } from '../middleware/validate.js';
import { AccountScopeService, resolveAccountContext } from '../services/account-scope.service.js';
import { AiWeeklyReviewService } from '../services/ai-weekly-review.service.js';
import { VoiceNoteService } from '../services/voice-note.service.js';


function toTradeSummary(t: ITradeDoc): ITradeSummaryForDetection {
  const quantity =
    t.simpleExecution?.quantity ??
    t.calculated?.closedQuantity ??
    t.calculated?.openQuantity ??
    0;
  const entryPrice =
    t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? 0;
  const exitPrice =
    t.simpleExecution?.exitPrice ?? t.calculated?.averageExitPrice;
  const plannedRiskAmount =
    t.risk?.estimatedRiskAmount ?? t.risk?.riskBudgetAmount;
  const riskPercent =
    t.risk?.riskPercentage ?? t.risk?.riskAsPercentOfEquity;
  const mistakes = t.psychology?.mistakes || [];

  return {
    id: t._id.toString(),
    symbol: t.symbol,
    direction: t.direction,
    status: t.status,
    entryTime: t.entryTime,
    exitTime: t.exitTime,
    quantity,
    entryPrice,
    exitPrice,
    netPnL: t.calculated?.netPnL,
    plannedRiskAmount,
    riskPercent,
    mistakes,
    confluences: t.thesis?.confluences || [],
    plannedTarget: t.risk?.plannedTarget,
    targetRationale: t.thesis?.targetRationale,
    initialStopLoss: t.risk?.initialStopLoss,
    setup: t.setup,
    excursion: t.calculated?.excursion,
    stopLossMoved: (t.calculated as any)?.stopLossMoved ?? (t as any).tradeManagement?.stopLossMoved,
    stopMoveSummary: t.calculated?.stopMoveSummary,
    stopLossMoveEvents: (t as any).stopLossMoveEvents,
    tickSize: 0.05,
  };
}

function toWeeklyReviewTrade(t: any): WeeklyReviewTradeInput {
  const quantity =
    t.simpleExecution?.quantity ??
    t.calculated?.closedQuantity ??
    t.calculated?.openQuantity ??
    0;
  const entryPrice =
    t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? 0;
  const exitPrice =
    t.simpleExecution?.exitPrice ?? t.calculated?.averageExitPrice;
  const plannedRiskAmount =
    t.risk?.estimatedRiskAmount ?? t.risk?.riskBudgetAmount;
  const mistakes = t.psychology?.mistakes || [];

  return {
    id: t._id ? t._id.toString() : t.id,
    symbol: t.symbol,
    tradeDate: t.tradeDate,
    entryTime: t.entryTime,
    exitTime: t.exitTime,
    status: t.status,
    direction: t.direction,
    session: t.session,
    templateId: t.templateId,
    strategyId: t.strategyId?._id ? t.strategyId._id.toString() : t.strategyId?.toString(),
    strategyName: t.strategyId?.name || t.strategyName,
    quantity,
    entryPrice,
    exitPrice,
    netPnL: t.calculated?.netPnL,
    grossPnL: t.calculated?.grossPnL,
    totalCosts: t.calculated?.totalCosts,
    realizedRMultiple: t.calculated?.realizedRMultiple,
    currency: (t.currency || 'USD').toUpperCase(),
    plannedRiskAmount,
    psychology: {
      disciplineScore: t.psychology?.disciplineScore,
      disciplineRating: t.psychology?.disciplineRating,
      mistakes,
      rulesFollowed: t.psychology?.rulesFollowed,
    },
    mistakes,
    setup: t.setup,
  };
}

function extractFocusRuleFromNotes(notes?: string): string | null {
  if (!notes) return null;
  const match =
    notes.match(/### Focus Rule Commitment for Next Week\s*\n+>\s*"([^"]+)"/i) ||
    notes.match(/### Focus Rule Commitment for Next Week\s*\n+>\s*([^\n\r]+)/i) ||
    notes.match(/### Focus Rule Commitment for Next Week\s*\n+([^\n\r#]+)/i);
  if (match && match[1]?.trim()) {
    return match[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

function resolveFocusRuleFromDoc(doc: any): any | null {
  if (!doc) return null;
  if (doc.focusRule?.text && doc.focusRule.text.trim()) {
    return doc.focusRule;
  }
  if (doc.notes) {
    const extracted = extractFocusRuleFromNotes(doc.notes);
    if (extracted) {
      return {
        code: 'RULE_CUSTOM_AI',
        text: extracted,
        source: 'CUSTOM',
      };
    }
  }
  return null;
}

async function findPreviousReviewDoc(
  userId: mongoose.Types.ObjectId | string,
  prevWeek: string,
  targetAccountId: mongoose.Types.ObjectId | null
) {
  const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

  // 1. Exact match on targetAccountId
  let doc = await WeeklyReview.findOne({
    userId: uId,
    week: prevWeek,
    accountId: targetAccountId,
  });

  // 2. Fallback: if targetAccountId was specified, check global (accountId: null)
  if (!doc && targetAccountId) {
    doc = await WeeklyReview.findOne({
      userId: uId,
      week: prevWeek,
      accountId: null,
    });
  }

  // 3. Fallback: if in ALL mode (targetAccountId is null), or still not found, check any review for prevWeek with a focus rule or notes
  if (!doc) {
    doc = await WeeklyReview.findOne({
      userId: uId,
      week: prevWeek,
      $or: [
        { 'focusRule.text': { $exists: true, $ne: '' } },
        { notes: { $exists: true, $ne: '' } },
      ],
    }).sort({ updatedAt: -1 });
  }

  // 4. Ultimate fallback: any review doc for prevWeek
  if (!doc) {
    doc = await WeeklyReview.findOne({
      userId: uId,
      week: prevWeek,
    }).sort({ updatedAt: -1 });
  }

  return doc;
}

async function computeWeeklySnapshot(
  userId: mongoose.Types.ObjectId | string,
  week: string,
  targetAccountId: mongoose.Types.ObjectId | null,
  accountIds?: mongoose.Types.ObjectId[],
  scope?: any
) {
  const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
  const { startDate, endDate } = isoWeekToRange(week);
  const dateClause = buildDateRangeClause({ startDate, endDate });

  const tradeFilter: any = { userId: uId, ...dateClause };
  if (accountIds && accountIds.length > 0) {
    tradeFilter.accountId = { $in: accountIds };
  } else if (accountIds && accountIds.length === 0) {
    tradeFilter.accountId = { $in: [] };
  } else if (targetAccountId) {
    tradeFilter.accountId = targetAccountId;
  }

  const prevWeek = getAdjacentIsoWeek(week, -1);
  const prevRange = isoWeekToRange(prevWeek);
  const prevDateClause = buildDateRangeClause({
    startDate: prevRange.startDate,
    endDate: prevRange.endDate,
  });

  const prevTradeFilter: any = { userId: uId, ...prevDateClause };
  if (accountIds && accountIds.length > 0) {
    prevTradeFilter.accountId = { $in: accountIds };
  } else if (accountIds && accountIds.length === 0) {
    prevTradeFilter.accountId = { $in: [] };
  } else if (targetAccountId) {
    prevTradeFilter.accountId = targetAccountId;
  }

  const [trades, prevTrades, user, templates, strategies, dailyJournals, prevReviewDoc] =
    await Promise.all([
      Trade.find(tradeFilter).populate('strategyId', 'name').sort({ tradeDate: 1 }),
      Trade.find(prevTradeFilter).populate('strategyId', 'name').sort({ tradeDate: 1 }),
      User.findById(uId),
      TradeTemplate.find({ userId: { $in: [uId, null] }, isActive: true }).select(
        'name tags group'
      ),
      Strategy.find({ userId: uId, isActive: true }).select('name'),
      DailyJournal.find({ userId: uId, date: { $gte: startDate, $lte: endDate } }),
      findPreviousReviewDoc(uId, prevWeek, targetAccountId),
    ]);

  const mappedTrades = trades.map(toWeeklyReviewTrade);
  const mappedPrevTrades = prevTrades.map(toWeeklyReviewTrade);
  const scopedRisk = await AccountScopeService.resolveScopedRiskSettings(
    uId,
    accountIds || (targetAccountId ? [targetAccountId] : []),
    scope,
    user?.riskSettings
  );
  const riskSettings = scopedRisk.riskSettings;

  const previousFocusRule = resolveFocusRuleFromDoc(prevReviewDoc);
  const accountCtx = await resolveAccountContext(
    uId,
    scope || (targetAccountId ? { mode: 'ACCOUNT', accountId: targetAccountId.toString() } : { mode: 'ALL' })
  );

  const snapshot = buildWeeklyReview({
    week,
    startDate,
    endDate,
    trades: mappedTrades,
    previousWeekTrades: mappedPrevTrades,
    riskSettings,
    accountEquity: 0,
    templates: templates.map((t) => ({ id: t._id.toString(), name: t.name })),
    strategies: strategies.map((s) => ({ id: s._id.toString(), name: s.name })),
    dailyJournals: dailyJournals.map((j) => ({
      id: j._id.toString(),
      date: j.date,
      disciplineRating: j.disciplineRating,
      notes: j.notes,
      mistakes: j.mistakes,
    })),
    previousFocusRule,
  });

  if (accountCtx.isMultiCurrency) {
    const byCurrency: Record<string, any> = {};
    for (const curr of accountCtx.currencies) {
      const currTrades = mappedTrades.filter((t: any) => t.currency === curr);
      const currPrevTrades = mappedPrevTrades.filter((t: any) => t.currency === curr);
      byCurrency[curr] = buildWeeklyReview({
        week,
        startDate,
        endDate,
        trades: currTrades,
        previousWeekTrades: currPrevTrades,
        riskSettings,
        accountEquity: 0,
        templates: templates.map((t) => ({ id: t._id.toString(), name: t.name })),
        strategies: strategies.map((s) => ({ id: s._id.toString(), name: s.name })),
        dailyJournals: [],
        previousFocusRule,
      });
    }
    (snapshot as any).byCurrency = byCurrency;
    (snapshot as any).isMultiCurrency = true;
    (snapshot as any).currencies = accountCtx.currencies;
  } else {
    (snapshot as any).currency = accountCtx.primaryCurrency;
    (snapshot as any).isMultiCurrency = false;
  }

  const previousFocusEvaluation = evaluateFocusRule(previousFocusRule, mappedTrades, riskSettings);

  return {
    week,
    startDate,
    endDate,
    targetAccountId,
    snapshot,
    previousFocusRule,
    previousFocusEvaluation,
    riskSettings,
    mappedTrades,
  };
}

export const reviewRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {

  app.addHook('preHandler', requireAuth);

  // GET /api/v1/review/queue - Returns unreviewed trades and days
  app.get('/queue', async (req: any, reply) => {
    const userId = req.user!.id;
    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(userId, scope);

    const user = await User.findById(userId);
    const scopedRisk = await AccountScopeService.resolveScopedRiskSettings(
      userId,
      accountIds,
      scope,
      user?.riskSettings
    );
    const riskSettings = scopedRisk.riskSettings;

    // Look back 60 days for review items (supports optional ?days= query param, default 60)
    const daysParam = req.query.days ? parseInt(req.query.days, 10) : 60;
    const lookbackDays = Math.max(isNaN(daysParam) ? 60 : daysParam, 30);
    const lookbackDate = new Date();
    lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);
    lookbackDate.setHours(0, 0, 0, 0);

    const trades = await Trade.find({
      userId,
      tradeDate: { $gte: lookbackDate },
      accountId: { $in: accountIds },
    })
      .populate('strategyId', 'name')
      .sort({ entryTime: 1 });

    const tradeIds = trades.map((t) => t._id);

    // Fetch attachments for these trades to check for missing screenshots
    const attachments = await Attachment.find({
      userId,
      tradeId: { $in: tradeIds },
    }).select('tradeId');

    const attachmentCounts = new Map<string, number>();
    for (const a of attachments) {
      if (a.tradeId) {
        const idStr = a.tradeId.toString();
        attachmentCounts.set(idStr, (attachmentCounts.get(idStr) || 0) + 1);
      }
    }

    // Convert trades to summary for mistake detection
    const tradeSummaries: ITradeSummaryForDetection[] = trades.map(toTradeSummary);

    // Run mistake detection across recent trades
    const detection = detectMistakeSuggestions({
      trades: tradeSummaries,
      thresholds: riskSettings,
    });

    const suggestionsByTradeId = new Map<string, any[]>();
    for (const s of detection.suggestions) {
      if (s.tradeId) {
        const list = suggestionsByTradeId.get(s.tradeId) || [];
        list.push(s);
        suggestionsByTradeId.set(s.tradeId, list);
      }
    }

    // Group trades by date to find unreviewed trading days
    const tradesByDate = new Map<string, { count: number; netPnL: number }>();
    for (const t of trades) {
      const dStr = t.tradeDate.toISOString().split('T')[0];
      const rec = tradesByDate.get(dStr) || { count: 0, netPnL: 0 };
      rec.count++;
      rec.netPnL += t.calculated?.netPnL || 0;
      tradesByDate.set(dStr, rec);
    }

    // Check which days have DailyJournals
    const dates = Array.from(tradesByDate.keys());
    const existingJournals = await DailyJournal.find({
      userId,
      date: { $in: dates },
    }).select('date');

    const journalDatesSet = new Set(existingJournals.map((j) => j.date));

    const unreviewedDays = dates
      .filter((d) => !journalDatesSet.has(d))
      .sort((a, b) => b.localeCompare(a)) // most recent first
      .map((d) => {
        const info = tradesByDate.get(d)!;
        return {
          date: d,
          tradesCount: info.count,
          netPnL: Number(info.netPnL.toFixed(2)),
          hasJournal: false,
        };
      });

    // Build the trade queue
    const queue: any[] = [];
    let missingExitCount = 0;
    let missingPsychologyCount = 0;
    let missingScreenshotsCount = 0;

    for (const t of trades) {
      const idStr = t._id.toString();
      const missing: Array<'MISSING_EXIT' | 'MISSING_PSYCHOLOGY' | 'MISSING_SCREENSHOTS' | 'SL_AMBIGUOUS'> = [];

      const quantity =
        t.simpleExecution?.quantity ??
        t.calculated?.closedQuantity ??
        t.calculated?.openQuantity ??
        0;
      const entryPrice =
        t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? 0;
      const exitPrice =
        t.simpleExecution?.exitPrice ?? t.calculated?.averageExitPrice;

      // 1. Missing Exit check
      if (t.status === 'OPEN' || (!exitPrice && t.status !== 'CANCELLED')) {
        missing.push('MISSING_EXIT');
        missingExitCount++;
      }

      // 2. Missing Psychology check (only for closed trades)
      if (t.status === 'CLOSED') {
        const hasEmotions = !!(t.psychology?.emotionBefore || t.psychology?.emotionDuring || t.psychology?.emotionAfter);
        const hasNotes = !!(t.psychology?.notes || t.thesis?.entryRationale || t.psychology?.lessonsLearned);
        const hasMistakes = !!(t.psychology?.mistakes && t.psychology.mistakes.length > 0);
        if (!hasEmotions && !hasNotes && !hasMistakes) {
          missing.push('MISSING_PSYCHOLOGY');
          missingPsychologyCount++;
        }
      }

      // 3. Missing Screenshots check (only for closed trades)
      if (t.status === 'CLOSED') {
        const attachCount = attachmentCounts.get(idStr) || 0;
        if (attachCount === 0) {
          missing.push('MISSING_SCREENSHOTS');
          missingScreenshotsCount++;
        }
      }

      // 4. Ambiguous SL check (do not auto-apply, require confirmation)
      const isSlAmbiguous = Boolean(
        t.risk?.slReviewReason ||
          (t.auditLog && t.auditLog.some((a: any) => a.action === 'SL_MATCH_AMBIGUOUS'))
      );
      if (isSlAmbiguous && !t.risk?.initialStopLoss) {
        missing.push('SL_AMBIGUOUS');
      }

      const suggestedMistakes = suggestionsByTradeId.get(idStr) || [];

      // If missing anything OR has suggested mistakes, include in review queue
      if (missing.length > 0 || suggestedMistakes.length > 0) {
        queue.push({
          id: idStr,
          symbol: t.symbol,
          tradeDate: t.tradeDate.toISOString().split('T')[0],
          entryTime: t.entryTime.toISOString(),
          exitTime: t.exitTime ? t.exitTime.toISOString() : undefined,
          status: t.status,
          direction: t.direction,
          strategyName: (t.strategyId as any)?.name || 'Discretionary',
          quantity,
          entryPrice,
          exitPrice,
          netPnL: t.calculated?.netPnL,
          missing,
          reviewReasons: t.risk?.slReviewReason ? [t.risk.slReviewReason] : undefined,
          suggestedMistakes,
        });
      }
    }

    // Sort queue with most recent trades first
    queue.sort((a, b) => new Date(b.entryTime).getTime() - new Date(a.entryTime).getTime());

    // Check today's daily loss breach in account timezone
    const accountCtx = await resolveAccountContext(userId, scope);
    const { start: todayStart, end: todayEnd } = getAccountDayBoundaries(new Date(), accountCtx.primaryTimezone || 'UTC');
    const todayClosedTrades = tradeSummaries.filter(
      (t) =>
        t.status === 'CLOSED' &&
        t.entryTime &&
        new Date(t.entryTime) >= todayStart &&
        new Date(t.entryTime) <= todayEnd
    );
    const dailyLossBreach = checkDailyLossBreach(
      todayClosedTrades,
      riskSettings?.maxDailyLoss ?? 5000,
      scopedRisk.currency
    );

    return reply.send({
      success: true,
      data: {
        queue,
        unreviewedDays,
        dailyLossBreach,
        summary: {
          totalUnreviewedTrades: queue.length,
          missingExitCount,
          missingPsychologyCount,
          missingScreenshotsCount,
          unreviewedDaysCount: unreviewedDays.length,
        },
      },
    });
  });

  // GET /api/v1/review/prefill/:date - Computes prefill data for daily journal
  app.get('/prefill/:date', { preHandler: [validateDateParam('date')] }, async (req: any, reply) => {
    const { date } = req.params;
    const userId = req.user!.id;
    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(userId, scope);

    const user = await User.findById(userId);
    const scopedRisk = await AccountScopeService.resolveScopedRiskSettings(
      userId,
      accountIds,
      scope,
      user?.riskSettings
    );

    const accountCtx = await resolveAccountContext(userId, scope);
    const { start: startOfDay, end: endOfDay } = getAccountDayBoundaries(
      new Date(`${date}T12:00:00Z`),
      accountCtx.primaryTimezone || 'UTC'
    );

    const trades = await Trade.find({
      userId,
      tradeDate: { $gte: startOfDay, $lte: endOfDay },
      accountId: { $in: accountIds },
    }).sort({ entryTime: 1 });

    const tradeSummaries: ITradeSummaryForDetection[] = trades.map(toTradeSummary);

    const prefill = calculateDailySessionSummary(
      date,
      tradeSummaries,
      scopedRisk.riskSettings
    );

    return reply.send({
      success: true,
      data: prefill,
    });
  });

  // GET /api/v1/review/suggest-mistakes/:tradeId - Rule-based mistake suggestions for a trade
  app.get('/suggest-mistakes/:tradeId', async (req: any, reply) => {
    const { tradeId } = req.params;
    const userId = req.user!.id;

    const target = await Trade.findOne({ _id: tradeId, userId });
    if (!target) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Trade not found' },
      });
    }

    const user = await User.findById(userId);
    const targetAccId = target.accountId as mongoose.Types.ObjectId;
    const scopedRisk = await AccountScopeService.resolveScopedRiskSettings(
      userId,
      targetAccId ? [targetAccId] : [],
      { mode: 'ACCOUNT', accountId: targetAccId?.toString() },
      user?.riskSettings
    );

    // Fetch trades within 24h of target trade on the SAME account (never mix prop and live trades)
    const windowStart = new Date(target.entryTime);
    windowStart.setHours(windowStart.getHours() - 24);

    const trades = await Trade.find({
      userId,
      ...(targetAccId ? { accountId: targetAccId } : {}),
      entryTime: { $gte: windowStart, $lte: target.entryTime },
    }).sort({ entryTime: 1 });

    const tradeSummaries: ITradeSummaryForDetection[] = trades.map(toTradeSummary);

    const detection = detectMistakeSuggestions({
      trades: tradeSummaries,
      targetTradeId: tradeId,
      thresholds: scopedRisk.riskSettings,
    });

    return reply.send({
      success: true,
      data: detection.suggestions,
    });
  });

  // GET /api/v1/review/weekly - Single review if ?week=YYYY-Www, or list of last 12 reviews
  app.get('/weekly', async (req: any, reply) => {
    const userId = req.user!.id;
    const { week, accountId } = req.query;
    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(userId, scope);

    if (week) {
      if (!weeklyReviewWeekRegex.test(week)) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Invalid week format: ${week}. Expected YYYY-Www (e.g. 2026-W43)`,
          },
        });
      }

      const effectiveAccId =
        (req.query?.accountId as string) ||
        (req.query?.account as string) ||
        scope.accountId;

      const validTargetAccount =
        effectiveAccId &&
        mongoose.Types.ObjectId.isValid(effectiveAccId) &&
        accountIds.some((id) => id.toString() === String(effectiveAccId));
      const targetAccountId = validTargetAccount
        ? new mongoose.Types.ObjectId(effectiveAccId)
        : null;

      // Only look up an existing WeeklyReview document if:
      // 1) A valid owned single accountId was requested, OR
      // 2) No accountId was requested AND scope.mode === 'ALL' (where accountId: null represents ALL accounts)
      const canUseStoredReview =
        Boolean(targetAccountId) || (!effectiveAccId && scope.mode === 'ALL');

      let existingReview = canUseStoredReview
        ? await WeeklyReview.findOne({
            userId,
            week,
            accountId: targetAccountId,
          })
        : null;

      // Note fallback: if targetAccountId was specified and has no saved review yet,
      // check global review (accountId: null) ONLY to pre-populate focus rule & notes,
      // but do NOT inherit the global snapshot or freeze state.
      const fallbackDoc =
        !existingReview && targetAccountId
          ? await WeeklyReview.findOne({ userId, week, accountId: null })
          : null;

      if (existingReview && existingReview.status === 'FINALIZED') {
        const prevWeek = getAdjacentIsoWeek(week, -1);
        const prevDoc = await findPreviousReviewDoc(userId, prevWeek, targetAccountId);
        const prevFocusRule = resolveFocusRuleFromDoc(prevDoc);

        const isAllAccountsScope = scope.mode === 'ALL' && !targetAccountId;
        const weekVoiceNotes = await VoiceNoteService.getVoiceNotesForDateRange({
          userId,
          startDate: existingReview.startDate,
          endDate: existingReview.endDate,
          accountIds: targetAccountId ? [targetAccountId] : accountIds,
          isAllAccountsScope,
        });

        return reply.send({
          success: true,
          data: {
            id: existingReview._id.toString(),
            week: existingReview.week,
            startDate: existingReview.startDate,
            endDate: existingReview.endDate,
            accountId: existingReview.accountId?.toString() || null,
            currency: (existingReview as any).currency || (existingReview.snapshot as any)?.currency,
            snapshot: existingReview.snapshot,
            focusRule: resolveFocusRuleFromDoc(existingReview),
            previousFocusRule: prevFocusRule,
            previousFocusEvaluation: existingReview.previousFocusEvaluation,
            notes: existingReview.notes || '',
            status: existingReview.status,
            generatedAt: existingReview.generatedAt,
            updatedAt: existingReview.updatedAt || existingReview.generatedAt,
            voiceNotes: weekVoiceNotes,
          },
        });
      }

      const computed = await computeWeeklySnapshot(userId, week, targetAccountId, accountIds, scope);
      const effectiveDocForNotes = existingReview || fallbackDoc;
      const isAllAccountsScope = scope.mode === 'ALL' && !targetAccountId;
      const weekVoiceNotes = await VoiceNoteService.getVoiceNotesForDateRange({
        userId,
        startDate: computed.startDate,
        endDate: computed.endDate,
        accountIds: targetAccountId ? [targetAccountId] : accountIds,
        isAllAccountsScope,
      });

      return reply.send({
        success: true,
        data: {
          id: existingReview?._id ? existingReview._id.toString() : undefined,
          week: computed.week,
          startDate: computed.startDate,
          endDate: computed.endDate,
          accountId: targetAccountId?.toString() || null,
          currency: (existingReview as any)?.currency || (computed.snapshot as any)?.currency,
          snapshot: computed.snapshot,
          focusRule:
            resolveFocusRuleFromDoc(effectiveDocForNotes) || computed.snapshot.focusRuleSuggestion,
          previousFocusRule: computed.previousFocusRule,
          previousFocusEvaluation: computed.previousFocusEvaluation,
          notes: effectiveDocForNotes?.notes || '',
          status: existingReview?.status || 'DRAFT',
          generatedAt: existingReview?.generatedAt || new Date().toISOString(),
          updatedAt: existingReview?.updatedAt || existingReview?.generatedAt,
          voiceNotes: weekVoiceNotes,
        },
      });
    }

    // List recent reviews (last 12)
    const validTargetAccount =
      accountId &&
      mongoose.Types.ObjectId.isValid(accountId) &&
      accountIds.some((id) => id.toString() === String(accountId));
    const targetAccountId = validTargetAccount
      ? new mongoose.Types.ObjectId(accountId)
      : null;

    const filter: any = { userId };
    if (accountId && !validTargetAccount) {
      // Requested an unowned or out-of-scope accountId
      filter.accountId = { $in: [] };
    } else if (targetAccountId) {
      filter.accountId = targetAccountId;
    } else if (scope.mode !== 'ALL') {
      filter.accountId = { $in: accountIds };
    }

    const reviews = await WeeklyReview.find(filter).sort({ week: -1 }).limit(12);

    const reviewList = reviews.map((doc) => ({
      id: doc._id.toString(),
      week: doc.week,
      startDate: doc.startDate,
      endDate: doc.endDate,
      accountId: doc.accountId?.toString() || null,
      status: doc.status,
      netPnL: doc.snapshot?.weekSummary?.netPnL ?? 0,
      winRate: doc.snapshot?.weekSummary?.winRate ?? 0,
      tradeCount: doc.snapshot?.weekSummary?.tradeCount ?? 0,
      avgR: doc.snapshot?.weekSummary?.avgRealizedR ?? 0,
      discipline: doc.snapshot?.discipline?.averageRating ?? 0,
      focusRule: doc.focusRule,
      previousFocusEvaluation: doc.previousFocusEvaluation,
      generatedAt: doc.generatedAt,
    }));

    return reply.send({
      success: true,
      data: reviewList,
    });
  });

  // GET /api/v1/review/weekly/:week - Direct route for week review
  app.get('/weekly/:week', async (req: any, reply) => {
    const { week } = req.params;
    const userId = req.user!.id;
    const { accountId } = req.query;
    const scope = AccountScopeService.parseAccountScope(req.query);
    const accountIds = await AccountScopeService.resolveAccountScope(userId, scope);

    if (!weeklyReviewWeekRegex.test(week)) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid week format: ${week}. Expected YYYY-Www (e.g. 2026-W43)`,
        },
      });
    }

    const effectiveAccId =
      (req.query?.accountId as string) ||
      (req.query?.account as string) ||
      scope.accountId;

    const validTargetAccount =
      effectiveAccId &&
      mongoose.Types.ObjectId.isValid(effectiveAccId) &&
      accountIds.some((id) => id.toString() === String(effectiveAccId));
    const targetAccountId = validTargetAccount
      ? new mongoose.Types.ObjectId(effectiveAccId)
      : null;

    const canUseStoredReview =
      Boolean(targetAccountId) || (!effectiveAccId && scope.mode === 'ALL');

    let existingReview = canUseStoredReview
      ? await WeeklyReview.findOne({
          userId,
          week,
          accountId: targetAccountId,
        })
      : null;

    // Note fallback: if targetAccountId was specified and has no saved review yet,
    // check global review (accountId: null) ONLY to pre-populate focus rule & notes,
    // but do NOT inherit the global snapshot or freeze state.
    const fallbackDoc =
      !existingReview && targetAccountId
        ? await WeeklyReview.findOne({ userId, week, accountId: null })
        : null;

    if (existingReview && existingReview.status === 'FINALIZED') {
      const prevWeek = getAdjacentIsoWeek(week, -1);
      const prevDoc = await findPreviousReviewDoc(userId, prevWeek, targetAccountId);
      const prevFocusRule = resolveFocusRuleFromDoc(prevDoc);
      const isAllAccountsScope = scope.mode === 'ALL' && !targetAccountId;
      const weekVoiceNotes = await VoiceNoteService.getVoiceNotesForDateRange({
        userId,
        startDate: existingReview.startDate,
        endDate: existingReview.endDate,
        accountIds: targetAccountId ? [targetAccountId] : accountIds,
        isAllAccountsScope,
      });

      return reply.send({
        success: true,
        data: {
          id: existingReview._id.toString(),
          week: existingReview.week,
          startDate: existingReview.startDate,
          endDate: existingReview.endDate,
          accountId: existingReview.accountId?.toString() || null,
          currency: (existingReview as any).currency || (existingReview.snapshot as any)?.currency,
          snapshot: existingReview.snapshot,
          focusRule: resolveFocusRuleFromDoc(existingReview),
          previousFocusRule: prevFocusRule,
          previousFocusEvaluation: existingReview.previousFocusEvaluation,
          notes: existingReview.notes || '',
          status: existingReview.status,
          generatedAt: existingReview.generatedAt,
          updatedAt: existingReview.updatedAt || existingReview.generatedAt,
          voiceNotes: weekVoiceNotes,
        },
      });
    }

    const computed = await computeWeeklySnapshot(userId, week, targetAccountId, accountIds, scope);
    const effectiveDocForNotes = existingReview || fallbackDoc;
    const isAllAccountsScope = scope.mode === 'ALL' && !targetAccountId;
    const weekVoiceNotes = await VoiceNoteService.getVoiceNotesForDateRange({
      userId,
      startDate: computed.startDate,
      endDate: computed.endDate,
      accountIds: targetAccountId ? [targetAccountId] : accountIds,
      isAllAccountsScope,
    });

    return reply.send({
      success: true,
      data: {
        id: existingReview?._id ? existingReview._id.toString() : undefined,
        week: computed.week,
        startDate: computed.startDate,
        endDate: computed.endDate,
        accountId: targetAccountId?.toString() || null,
        currency: (existingReview as any)?.currency || (computed.snapshot as any)?.currency,
        snapshot: computed.snapshot,
        focusRule:
          resolveFocusRuleFromDoc(effectiveDocForNotes) || computed.snapshot.focusRuleSuggestion,
        previousFocusRule: computed.previousFocusRule,
        previousFocusEvaluation: computed.previousFocusEvaluation,
        notes: effectiveDocForNotes?.notes || '',
        status: existingReview?.status || 'DRAFT',
        generatedAt: existingReview?.generatedAt || new Date().toISOString(),
        updatedAt: existingReview?.updatedAt || existingReview?.generatedAt,
        voiceNotes: weekVoiceNotes,
      },
    });
  });

  // POST /api/v1/review/weekly/:week - Upsert review, save focusRule, notes, status
  app.post('/weekly/:week', async (req: any, reply) => {
    const { week } = req.params;
    const userId = req.user!.id;

    if (!weeklyReviewWeekRegex.test(week)) {
      return reply.status(400).send({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: `Invalid week format: ${week}` },
      });
    }

    const bodyParsed = saveWeeklyReviewSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: bodyParsed.error.issues.map((i) => i.message).join(', '),
        },
      });
    }

    const { focusRule, notes, status = 'DRAFT', accountId, followedLastRule, recalculate } = bodyParsed.data;
    const scope = AccountScopeService.parseAccountScope({ ...(req.query || {}), ...bodyParsed.data });
    const accountIds = await AccountScopeService.resolveAccountScope(userId, scope);

    const rawAccountId =
      accountId ||
      (req.query?.accountId as string) ||
      (req.query?.account as string) ||
      (req.body?.accountId as string) ||
      (req.body?.account as string) ||
      scope.accountId;

    const validTargetAccount =
      rawAccountId &&
      mongoose.Types.ObjectId.isValid(rawAccountId) &&
      accountIds.some((id) => id.toString() === String(rawAccountId));
    const targetAccountId = validTargetAccount
      ? new mongoose.Types.ObjectId(rawAccountId)
      : null;

    let existing = await WeeklyReview.findOne({ userId, week, accountId: targetAccountId });
    const fallbackDoc =
      !existing && targetAccountId
        ? await WeeklyReview.findOne({ userId, week, accountId: null })
        : null;

    let snapshotToSave: any;
    let previousFocusEvaluation: any;

    const shouldRecalculate =
      Boolean(recalculate) ||
      status === 'DRAFT' ||
      !existing ||
      existing.status !== 'FINALIZED';

    if (!shouldRecalculate) {
      // Existing FINALIZED snapshot stays immutable unless explicitly recalculating or reverting to draft
      snapshotToSave = existing.snapshot;
      previousFocusEvaluation = existing.previousFocusEvaluation;
    } else {
      // Generate live snapshot
      const computed = await computeWeeklySnapshot(userId, week, targetAccountId, accountIds, scope);
      snapshotToSave = computed.snapshot;
      previousFocusEvaluation = computed.previousFocusEvaluation;
    }

    if (followedLastRule !== undefined && followedLastRule !== null) {
      previousFocusEvaluation = {
        ...(previousFocusEvaluation || {}),
        followed: followedLastRule,
        note: previousFocusEvaluation?.note || 'Manually reviewed by trader',
      };
    }

    const range = isoWeekToRange(week);

    // Extract focus rule from notes if not provided or empty
    let finalFocusRule = focusRule;
    if (!finalFocusRule?.text || !finalFocusRule.text.trim()) {
      if (notes) {
        const extracted = extractFocusRuleFromNotes(notes);
        if (extracted) {
          finalFocusRule = {
            code: 'RULE_CUSTOM_AI',
            text: extracted,
            source: 'CUSTOM',
          };
        }
      }
    }
    const effectiveDocForDefaults = existing || fallbackDoc;
    if (!finalFocusRule?.text && effectiveDocForDefaults?.focusRule?.text) {
      finalFocusRule = effectiveDocForDefaults.focusRule;
    }
    if (!finalFocusRule?.text) {
      finalFocusRule = snapshotToSave.focusRuleSuggestion;
    }

    const updateFields: any = {
      userId,
      week,
      currency: (snapshotToSave as any)?.currency || 'USD',
      startDate: existing?.startDate || range.startDate,
      endDate: existing?.endDate || range.endDate,
      accountId: targetAccountId,
      snapshot: snapshotToSave,
      status,
      notes: notes !== undefined ? notes : effectiveDocForDefaults?.notes,
      focusRule: finalFocusRule,
      previousFocusEvaluation,
    };

    if (status === 'FINALIZED' && (!existing || existing.status !== 'FINALIZED')) {
      updateFields.generatedAt = new Date();
    } else if (!existing) {
      updateFields.generatedAt = new Date();
    }

    const doc = await WeeklyReview.findOneAndUpdate(
      { userId, week, accountId: targetAccountId },
      { $set: updateFields },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return reply.send({
      success: true,
      data: doc,
    });
  });

  // GET & POST /api/v1/review/weekly/:week/ai-summary - AI Weekly Executive Review & Focus Directive
  app.get('/weekly/:week/ai-summary', async (req: any, reply) => {
    const { week } = req.params;
    if (!weeklyReviewWeekRegex.test(week)) {
      return reply.status(400).send({
        success: false,
        error: { code: 'INVALID_WEEK_FORMAT', message: 'Week must be formatted as YYYY-Www (e.g. 2026-W42)' },
      });
    }

    try {
      const summary = await AiWeeklyReviewService.getOrGenerateWeeklySummary({
        userId: req.user!.id,
        week,
        accountId: req.query?.accountId,
      });
      return reply.send({ success: true, data: summary });
    } catch (err: any) {
      return reply.status(500).send({
        success: false,
        error: { code: 'AI_WEEKLY_REVIEW_FAILED', message: err.message || 'Failed to generate AI weekly summary' },
      });
    }
  });

  app.post('/weekly/:week/ai-summary', async (req: any, reply) => {
    const { week } = req.params;
    if (!weeklyReviewWeekRegex.test(week)) {
      return reply.status(400).send({
        success: false,
        error: { code: 'INVALID_WEEK_FORMAT', message: 'Week must be formatted as YYYY-Www (e.g. 2026-W42)' },
      });
    }

    try {
      const summary = await AiWeeklyReviewService.getOrGenerateWeeklySummary({
        userId: req.user!.id,
        week,
        accountId: req.body?.accountId || req.query?.accountId,
        forceRegenerate: true,
      });
      return reply.send({ success: true, data: summary });
    } catch (err: any) {
      return reply.status(500).send({
        success: false,
        error: { code: 'AI_WEEKLY_REVIEW_FAILED', message: err.message || 'Failed to regenerate AI weekly summary' },
      });
    }
  });
};

