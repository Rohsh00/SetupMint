/**
 * SetupMint — Customizable Multi-Account Discipline Challenge & Analytics Service
 *
 * Supports:
 * - Single-account (e.g. Elefin or FYERS), Multi-account custom selection (e.g. Elefin + FYERS + The5ers),
 *   or All Active Accounts (with optional excludeDemoAccounts)
 * - Optional filters (symbols, strategyIds, sessions)
 * - Custom start date/time + manual trade pinning (includedTradeIds) & exclusion (excludedTradeIds)
 * - 100% customizable rules (auto parametric evaluators + custom manual rules) & custom prep checklists
 * - Dynamic Pre-Trade Checklist guardrail sync (zero hardcoded thresholds)
 * - Optional per-account sub-filter slice for inspecting 1 account inside a multi-account challenge
 * - Full 8-section quantitative analytics via @tradevault/financial-engine
 */

import mongoose from 'mongoose';
import {
  DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
  DISCIPLINE_CHALLENGE_TEMPLATES,
  DisciplineAccountMode,
  DisciplineChallengeTemplateKey,
  IDisciplineAccountRef,
  IDisciplineChallenge,
  IDisciplineChallengeConfig,
  IDisciplineChallengeListItem,
  IDisciplineChallengeScopeFilters,
  IDisciplineCustomRule,
  IDisciplinePrepItem,
  IDisciplineRuleOverride,
} from '@tradevault/shared';
import {
  DisciplineChallengeTradeInput,
  evaluateDisciplineChallenge,
} from '@tradevault/financial-engine';
import {
  Attachment,
  DisciplineChallenge,
  IDisciplineChallengeDoc,
  Trade,
  TradingAccount,
  User,
} from '../db/models/index.js';
import { PreTradeChecklistService } from './pre-trade-checklist.service.js';

function normalizePrepChecklist(raw?: any[]): IDisciplinePrepItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && String(item.label || '').trim().length > 0)
    .map((item, idx) => {
      const id = String(item.id || item.key || `prep-${idx + 1}`).trim();
      return {
        id,
        key: String(item.key || id).trim(),
        label: String(item.label).trim().slice(0, 200),
        description: String(item.description || '').trim().slice(0, 400),
        checked: Boolean(item.checked),
        checkedAt: item.checkedAt,
      };
    });
}

function normalizeRules(raw?: any[]): IDisciplineCustomRule[] {
  if (!Array.isArray(raw)) {
    return DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE.rules.map((r) => ({
      ...r,
      params: { ...(r.params || {}) },
    }));
  }
  return raw
    .filter((r) => r && String(r.label || '').trim().length > 0)
    .map((r, idx) => ({
      id: String(r.id || `rule-${idx + 1}`).trim(),
      label: String(r.label).trim().slice(0, 200),
      description: String(r.description || '').trim().slice(0, 400),
      category: r.category || 'CUSTOM',
      severity: r.severity === 'CRITICAL' ? 'CRITICAL' : 'STANDARD',
      active: r.active !== false,
      evaluatorType: r.evaluatorType || 'MANUAL',
      params: r.params && typeof r.params === 'object' ? { ...r.params } : {},
    }));
}

function normalizeConfig(
  raw?: Partial<IDisciplineChallengeConfig>
): IDisciplineChallengeConfig {
  return {
    maxRiskPerTradePercent:
      typeof raw?.maxRiskPerTradePercent === 'number' && raw.maxRiskPerTradePercent > 0
        ? raw.maxRiskPerTradePercent
        : DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxRiskPerTradePercent,
    maxDailyTrades:
      typeof raw?.maxDailyTrades === 'number' && raw.maxDailyTrades >= 1
        ? Math.floor(raw.maxDailyTrades)
        : DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxDailyTrades,
    postProfitCooldownMinutes:
      typeof raw?.postProfitCooldownMinutes === 'number' && raw.postProfitCooldownMinutes >= 0
        ? Math.floor(raw.postProfitCooldownMinutes)
        : DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.postProfitCooldownMinutes,
    maxDailyWinsBeforePause:
      typeof raw?.maxDailyWinsBeforePause === 'number' && raw.maxDailyWinsBeforePause >= 1
        ? Math.floor(raw.maxDailyWinsBeforePause)
        : DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxDailyWinsBeforePause,
    requireTargetPlan:
      raw?.requireTargetPlan ?? DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireTargetPlan,
    requireEmotionalState:
      raw?.requireEmotionalState ?? DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireEmotionalState,
    requireExplicitReview:
      raw?.requireExplicitReview ?? DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireExplicitReview,
  };
}

function normalizeFilters(raw?: Partial<IDisciplineChallengeScopeFilters>): IDisciplineChallengeScopeFilters {
  return {
    symbols: Array.isArray(raw?.symbols)
      ? Array.from(new Set(raw!.symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean)))
      : [],
    strategyIds: Array.isArray(raw?.strategyIds)
      ? Array.from(new Set(raw!.strategyIds.map((s) => String(s).trim()).filter(Boolean)))
      : [],
    sessions: Array.isArray(raw?.sessions)
      ? Array.from(new Set(raw!.sessions.map((s) => String(s).trim().toUpperCase()).filter(Boolean)))
      : [],
  };
}

function resolveDocAccountScope(doc: any): {
  accountMode: DisciplineAccountMode;
  accountIds: string[];
  accountScope: string;
} {
  const rawIds: string[] = Array.isArray(doc.accountIds)
    ? doc.accountIds.map((id: any) => id?.toString()).filter((id: string) => mongoose.Types.ObjectId.isValid(id))
    : [];

  // Legacy migration: single accountId without accountIds array
  if (rawIds.length === 0 && doc.accountId && mongoose.Types.ObjectId.isValid(doc.accountId.toString())) {
    rawIds.push(doc.accountId.toString());
  }

  const uniqueIds = Array.from(new Set(rawIds));
  let mode: DisciplineAccountMode = doc.accountMode;
  if (!mode || !['ALL', 'SINGLE', 'MULTI'].includes(mode)) {
    if (uniqueIds.length === 0) mode = 'ALL';
    else if (uniqueIds.length === 1) mode = 'SINGLE';
    else mode = 'MULTI';
  }

  if (mode === 'ALL') {
    return { accountMode: 'ALL', accountIds: [], accountScope: 'ALL' };
  }
  if (mode === 'SINGLE' && uniqueIds.length >= 1) {
    return {
      accountMode: 'SINGLE',
      accountIds: [uniqueIds[0]],
      accountScope: `ACCOUNT:${uniqueIds[0]}`,
    };
  }
  if (uniqueIds.length === 0) {
    return { accountMode: 'ALL', accountIds: [], accountScope: 'ALL' };
  }
  return {
    accountMode: uniqueIds.length === 1 ? 'SINGLE' : 'MULTI',
    accountIds: uniqueIds,
    accountScope:
      uniqueIds.length === 1 ? `ACCOUNT:${uniqueIds[0]}` : `MULTI:${uniqueIds.join(',')}`,
  };
}

export class DisciplineChallengeService {
  /**
   * Resolves the trading accounts associated with a challenge and builds the trade query.
   */
  static async evaluateChallenge(
    userId: string | mongoose.Types.ObjectId,
    doc: IDisciplineChallengeDoc | any,
    opts?: { filterAccountId?: string }
  ): Promise<IDisciplineChallenge> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const prepChecklist = normalizePrepChecklist(doc.prepChecklist);
    const rules = normalizeRules(doc.rules);
    const config = normalizeConfig(doc.config);
    const filters = normalizeFilters(doc.filters);
    const excludeDemoAccounts = doc.excludeDemoAccounts !== false;

    const { accountMode, accountIds, accountScope } = resolveDocAccountScope(doc);

    const includedTradeIds: string[] = Array.isArray(doc.includedTradeIds)
      ? doc.includedTradeIds
          .map((id: any) => String(id || ''))
          .filter((id: string) => mongoose.Types.ObjectId.isValid(id))
      : [];
    const excludedTradeIds: string[] = Array.isArray(doc.excludedTradeIds)
      ? doc.excludedTradeIds
          .map((id: any) => String(id || ''))
          .filter((id: string) => mongoose.Types.ObjectId.isValid(id))
      : [];

    const manualOverrides: IDisciplineRuleOverride[] = Array.isArray(doc.manualOverrides)
      ? doc.manualOverrides.map((ov: any) => ({
          tradeId: String(ov.tradeId),
          ruleKey: String(ov.ruleKey),
          status: ov.status,
          note: ov.note,
          updatedAt: ov.updatedAt,
        }))
      : [];

    // Fetch all user accounts so we always know account names, brokers, currencies, and demo flags
    const allUserAccounts = await TradingAccount.find({ userId: uId })
      .select('name broker baseCurrency accountType status')
      .lean();
    const accountLookup = new Map<string, any>();
    for (const acc of allUserAccounts) {
      accountLookup.set(acc._id.toString(), acc);
    }

    // Determine effective scoped accounts
    let scopedAccountDocs: any[];
    if (accountMode === 'ALL') {
      scopedAccountDocs = allUserAccounts.filter((a: any) => {
        if (a.status === 'ARCHIVED') return false;
        if (excludeDemoAccounts && a.accountType === 'DEMO') return false;
        return true;
      });
    } else {
      scopedAccountDocs = accountIds
        .map((id) => accountLookup.get(id))
        .filter(Boolean);
    }

    const accountsRef: IDisciplineAccountRef[] = scopedAccountDocs.map((a: any) => ({
      id: a._id.toString(),
      name: a.name,
      broker: a.broker,
      baseCurrency: (a.baseCurrency || 'USD').toUpperCase(),
      accountType: a.accountType,
    }));

    const accountNameLabel =
      accountMode === 'ALL'
        ? excludeDemoAccounts
          ? 'All Live Accounts'
          : 'All Accounts'
        : accountsRef.length === 1
        ? accountsRef[0].name
        : accountsRef.length > 1
        ? `${accountsRef.length} Accounts (${accountsRef.map((a) => a.name).join(', ')})`
        : 'All Accounts';

    const activeAccountFilterId =
      opts?.filterAccountId && mongoose.Types.ObjectId.isValid(opts.filterAccountId)
        ? opts.filterAccountId
        : undefined;

    let tradeInputs: DisciplineChallengeTradeInput[] = [];
    const includedSet = new Set(includedTradeIds);
    const excludedSet = new Set(excludedTradeIds);

    // Fetch trades if challenge has startedAt OR has manually pinned trades
    if (doc.startedAt || includedTradeIds.length > 0) {
      const orClauses: any[] = [];

      if (doc.startedAt) {
        const autoQuery: Record<string, any> = {
          userId: uId,
          status: { $in: ['CLOSED', 'OPEN'] },
          entryTime: { $gte: new Date(doc.startedAt) },
        };

        if (doc.completedAt) {
          autoQuery.entryTime.$lte = new Date(doc.completedAt);
        }

        const effectiveAccIds = scopedAccountDocs.map((a) => a._id);
        if (accountMode !== 'ALL' || excludeDemoAccounts) {
          if (effectiveAccIds.length > 0) {
            autoQuery.accountId = { $in: effectiveAccIds };
          } else if (accountMode !== 'ALL') {
            autoQuery.accountId = { $in: [] };
          }
        }

        if (filters.symbols && filters.symbols.length > 0) {
          autoQuery.symbol = { $in: filters.symbols };
        }
        if (filters.strategyIds && filters.strategyIds.length > 0) {
          const validStrats = filters.strategyIds
            .filter((s) => mongoose.Types.ObjectId.isValid(s))
            .map((s) => new mongoose.Types.ObjectId(s));
          if (validStrats.length > 0) {
            autoQuery.strategyId = { $in: validStrats };
          }
        }
        if (filters.sessions && filters.sessions.length > 0) {
          autoQuery.session = { $in: filters.sessions };
        }

        orClauses.push(autoQuery);
      }

      if (includedTradeIds.length > 0) {
        orClauses.push({
          userId: uId,
          _id: { $in: includedTradeIds.map((id) => new mongoose.Types.ObjectId(id)) },
          status: { $in: ['CLOSED', 'OPEN'] },
        });
      }

      const combinedQuery: Record<string, any> =
        orClauses.length === 1 ? orClauses[0] : { $or: orClauses };

      const targetLimit =
        doc.targetTrades === null || doc.targetTrades === undefined
          ? 500
          : Math.max(Number(doc.targetTrades) || 20, 20) + excludedTradeIds.length + 25;

      const rawTrades = await Trade.find(combinedQuery)
        .populate('strategyId', 'name')
        .sort({ entryTime: 1, createdAt: 1 })
        .limit(Math.min(targetLimit, 600))
        .lean();

      // Remove explicitly excluded trades & apply optional per-account view slice
      const filteredTrades = rawTrades.filter((t: any) => {
        const idStr = t._id.toString();
        if (excludedSet.has(idStr)) return false;
        if (activeAccountFilterId && t.accountId?.toString() !== activeAccountFilterId) {
          return false;
        }
        return true;
      });

      const tradeIds = filteredTrades.map((t: any) => t._id);
      const attachmentSet = new Set<string>();
      if (tradeIds.length > 0) {
        const attachments = await Attachment.find({
          userId: uId,
          tradeId: { $in: tradeIds },
        })
          .select('tradeId')
          .lean();
        for (const att of attachments) {
          if (att.tradeId) attachmentSet.add(att.tradeId.toString());
        }
      }

      tradeInputs = filteredTrades.map((t: any) => {
        const accIdStr = t.accountId ? t.accountId.toString() : '';
        const accInfo = accountLookup.get(accIdStr);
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
          t.risk?.plannedRiskAmount ??
          t.risk?.estimatedRiskAmount ??
          t.risk?.riskBudgetAmount;
        const riskPercent =
          t.risk?.riskPercentage ?? t.risk?.riskAsPercentOfEquity;

        return {
          id: t._id.toString(),
          accountId: accIdStr,
          accountName: accInfo?.name || 'Account',
          broker: accInfo?.broker,
          symbol: t.symbol,
          direction: t.direction,
          strategyId: t.strategyId?._id ? t.strategyId._id.toString() : t.strategyId?.toString(),
          strategyName: t.strategyId?.name || t.strategyName || 'Discretionary',
          session: t.session || 'UNSPECIFIED',
          tradeDate: t.tradeDate,
          entryTime: t.entryTime,
          exitTime: t.exitTime,
          status: t.status,
          outcome: t.calculated?.outcome,
          netPnL: Number(t.calculated?.netPnL || 0),
          currency: (t.currency || accInfo?.baseCurrency || 'USD').toUpperCase(),
          realizedRMultiple: t.calculated?.realizedRMultiple,
          quantity,
          entryPrice,
          exitPrice,
          plannedEntryPrice: t.risk?.plannedEntryPrice,
          initialStopLoss: t.risk?.initialStopLoss,
          plannedTarget: t.risk?.plannedTarget,
          plannedRiskAmount,
          riskPercent,
          suggestedQuantity: t.risk?.suggestedQuantity,
          stopLossMoved: Boolean(t.psychology?.stopLossMoved),
          hasWidenedStop: Boolean(t.calculated?.stopMoveSummary?.hasWidenedRisk),
          positionSizeViolation: Boolean(t.psychology?.positionSizeViolation),
          revengeTrading: Boolean(t.psychology?.revengeTrading),
          overtrading: Boolean(t.psychology?.overtrading),
          emotionBefore: t.psychology?.emotionBefore,
          emotionDuring: t.psychology?.emotionDuring,
          emotionAfter: t.psychology?.emotionAfter,
          mistakes: t.psychology?.mistakes || [],
          lessonsLearned: t.psychology?.lessonsLearned,
          notes: t.psychology?.notes,
          hasAttachments: attachmentSet.has(t._id.toString()),
          isReviewed: Boolean(t.review?.isReviewed || t.review?.reviewedAt),
          reviewedAt: t.review?.reviewedAt,
          isPinned: includedSet.has(t._id.toString()),
          preTradeChecklist: t.preTradeChecklist
            ? {
                scorePercent: t.preTradeChecklist.scorePercent,
                passedAllRequired: t.preTradeChecklist.passedAllRequired,
                overridden: t.preTradeChecklist.overridden,
              }
            : null,
          excursion: t.calculated?.excursion
            ? {
                status: t.calculated.excursion.status,
                mfeR: t.calculated.excursion.mfeR,
                maeR: t.calculated.excursion.maeR,
                exitEfficiency: t.calculated.excursion.exitEfficiency,
              }
            : null,
        };
      });
    }

    const evaluation = evaluateDisciplineChallenge({
      trades: tradeInputs,
      targetTrades: doc.targetTrades === null ? null : doc.targetTrades || 20,
      rules,
      config,
      manualOverrides,
    });

    const prepCompletedCount = prepChecklist.filter((p) => p.checked).length;

    return {
      id: doc._id.toString(),
      title: doc.title,
      cycleNumber: doc.cycleNumber || 1,
      status: doc.status,
      accountMode,
      accountScope,
      accountId: accountIds.length === 1 ? accountIds[0] : undefined,
      accountIds,
      accounts: accountsRef,
      accountName: accountNameLabel,
      excludeDemoAccounts,
      filters,
      includedTradeIds,
      excludedTradeIds,
      targetTrades: doc.targetTrades === null ? null : doc.targetTrades || 20,
      rules,
      prepChecklist,
      prepCompletedCount,
      prepTotalCount: prepChecklist.length,
      config,
      manualOverrides,
      startedAt: doc.startedAt ? new Date(doc.startedAt).toISOString() : undefined,
      completedAt: doc.completedAt ? new Date(doc.completedAt).toISOString() : undefined,
      completionNotes: doc.completionNotes,
      nextCycleFocusRule: doc.nextCycleFocusRule,
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
      activeAccountFilterId,
      slots: evaluation.slots,
      metrics: evaluation.metrics,
      analytics: evaluation.analytics,
    };
  }

  /**
   * Lists all discipline challenges for a user (newest cycle first) with summary metrics.
   */
  static async listChallenges(
    userId: string | mongoose.Types.ObjectId,
    opts?: { accountId?: string; includeArchived?: boolean }
  ): Promise<IDisciplineChallengeListItem[]> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const filter: Record<string, any> = { userId: uId };
    if (!opts?.includeArchived) {
      filter.status = { $ne: 'ARCHIVED' };
    }
    if (opts?.accountId && mongoose.Types.ObjectId.isValid(opts.accountId)) {
      const accObjId = new mongoose.Types.ObjectId(opts.accountId);
      filter.$or = [
        { accountMode: 'ALL' },
        { accountIds: accObjId },
        { accountId: accObjId },
        { accountId: null, accountIds: { $size: 0 } },
      ];
    }

    const docs = await DisciplineChallenge.find(filter)
      .sort({ cycleNumber: -1, createdAt: -1 })
      .limit(50)
      .lean();

    const evaluated = await Promise.all(docs.map((d) => this.evaluateChallenge(uId, d)));

    return evaluated.map((c) => ({
      id: c.id,
      title: c.title,
      cycleNumber: c.cycleNumber,
      status: c.status,
      accountMode: c.accountMode,
      accountScope: c.accountScope,
      accountId: c.accountId,
      accountIds: c.accountIds,
      accountNames: c.accounts.map((a) => a.name),
      accountName: c.accountName,
      targetTrades: c.targetTrades,
      rulesCount: c.rules.filter((r) => r.active !== false).length,
      prepCompletedCount: c.prepCompletedCount,
      prepTotalCount: c.prepTotalCount,
      completedTradesCount: c.metrics.completedTradesCount,
      cleanTradesCount: c.metrics.cleanTradesCount,
      cleanExecutionRate: c.metrics.cleanExecutionRate,
      overallDisciplineScore: c.metrics.overallDisciplineScore,
      totalR: c.analytics.totalR,
      startedAt: c.startedAt,
      completedAt: c.completedAt,
      createdAt: c.createdAt,
    }));
  }

  /**
   * Returns the currently active or preparing challenge (or most recent completed one).
   */
  static async getActiveOrLatest(
    userId: string | mongoose.Types.ObjectId,
    opts?: { accountId?: string; filterAccountId?: string }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const baseFilter: Record<string, any> = { userId: uId, status: { $ne: 'ARCHIVED' } };

    let doc: any = null;
    if (opts?.accountId && mongoose.Types.ObjectId.isValid(opts.accountId)) {
      const accObjId = new mongoose.Types.ObjectId(opts.accountId);
      doc = await DisciplineChallenge.findOne({
        ...baseFilter,
        status: { $in: ['ACTIVE', 'PREPARING'] },
        $or: [{ accountIds: accObjId }, { accountId: accObjId }],
      }).sort({ updatedAt: -1 });
    }

    if (!doc) {
      doc = await DisciplineChallenge.findOne({
        ...baseFilter,
        status: { $in: ['ACTIVE', 'PREPARING'] },
      }).sort({ updatedAt: -1 });
    }

    if (!doc) {
      doc = await DisciplineChallenge.findOne(baseFilter).sort({
        cycleNumber: -1,
        createdAt: -1,
      });
    }

    if (!doc) return null;
    return this.evaluateChallenge(uId, doc, { filterAccountId: opts?.filterAccountId });
  }

  /**
   * Creates a new fully customizable Discipline Challenge.
   */
  static async createChallenge(
    userId: string | mongoose.Types.ObjectId,
    input: {
      title?: string;
      templateKey?: DisciplineChallengeTemplateKey;
      targetTrades?: number | null;
      accountMode?: DisciplineAccountMode;
      accountId?: string | null;
      accountIds?: string[];
      accountScope?: string;
      excludeDemoAccounts?: boolean;
      filters?: Partial<IDisciplineChallengeScopeFilters>;
      rules?: IDisciplineCustomRule[];
      prepChecklist?: IDisciplinePrepItem[];
      includedTradeIds?: string[];
      startedAt?: string | null;
      startImmediately?: boolean;
      config?: Partial<IDisciplineChallengeConfig>;
      archiveExistingActive?: boolean;
    }
  ): Promise<IDisciplineChallenge> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    // Validate all requested accountIds belong to this user
    const rawAccountIds: string[] = [];
    if (Array.isArray(input.accountIds) && input.accountIds.length > 0) {
      rawAccountIds.push(...input.accountIds);
    } else if (input.accountId && mongoose.Types.ObjectId.isValid(input.accountId)) {
      rawAccountIds.push(input.accountId);
    }

    const validObjIds = Array.from(new Set(rawAccountIds))
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const ownedAccounts =
      validObjIds.length > 0
        ? await TradingAccount.find({ _id: { $in: validObjIds }, userId: uId })
            .select('_id')
            .lean()
        : [];
    const resolvedAccountIds = ownedAccounts.map((a) => a._id as mongoose.Types.ObjectId);

    let resolvedMode: DisciplineAccountMode = input.accountMode || 'ALL';
    if (!input.accountMode) {
      if (resolvedAccountIds.length === 0) resolvedMode = 'ALL';
      else if (resolvedAccountIds.length === 1) resolvedMode = 'SINGLE';
      else resolvedMode = 'MULTI';
    }
    if (resolvedMode === 'ALL') {
      resolvedAccountIds.length = 0;
    }

    const resolvedScope =
      resolvedMode === 'ALL'
        ? 'ALL'
        : resolvedAccountIds.length === 1
        ? `ACCOUNT:${resolvedAccountIds[0].toString()}`
        : `MULTI:${resolvedAccountIds.map((id) => id.toString()).join(',')}`;

    if (input.archiveExistingActive) {
      await DisciplineChallenge.updateMany(
        { userId: uId, status: { $in: ['ACTIVE', 'PREPARING'] } },
        { $set: { status: 'ARCHIVED' } }
      );
    }

    const latest = (await DisciplineChallenge.findOne({ userId: uId })
      .sort({ cycleNumber: -1 })
      .select('cycleNumber')
      .lean()) as { cycleNumber?: number } | null;
    const nextCycle = (latest?.cycleNumber || 0) + 1;

    const user = await User.findById(uId).select('riskSettings').lean();
    const defaultCfg = normalizeConfig({
      maxRiskPerTradePercent: user?.riskSettings?.maxRiskPerTradePercent ?? 1.0,
      maxDailyTrades: user?.riskSettings?.maxDailyTrades ?? 3,
      ...(input.config || {}),
    });

    const template =
      DISCIPLINE_CHALLENGE_TEMPLATES[input.templateKey || 'CLASSIC_20_TRADE'] ||
      DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE;

    // Build rules: use custom input.rules if provided, else clone from template with config applied
    const rules = Array.isArray(input.rules)
      ? normalizeRules(input.rules)
      : template.rules.map((r) => {
          const cloned: IDisciplineCustomRule = { ...r, params: { ...(r.params || {}) } };
          if (input.config) {
            if (cloned.evaluatorType === 'POSITION_SIZE_CAP' && input.config.maxRiskPerTradePercent) {
              cloned.params!.maxRiskPercent = input.config.maxRiskPerTradePercent;
            }
            if (cloned.evaluatorType === 'NO_POST_PROFIT_OVERTRADING') {
              if (input.config.maxDailyTrades) cloned.params!.maxDailyTrades = input.config.maxDailyTrades;
              if (input.config.postProfitCooldownMinutes !== undefined) {
                cloned.params!.postProfitCooldownMinutes = input.config.postProfitCooldownMinutes;
              }
              if (input.config.maxDailyWinsBeforePause) {
                cloned.params!.maxDailyWinsBeforePause = input.config.maxDailyWinsBeforePause;
              }
            }
            if (cloned.evaluatorType === 'MAX_DAILY_TRADES' && input.config.maxDailyTrades) {
              cloned.params!.maxDailyTrades = input.config.maxDailyTrades;
            }
          }
          return cloned;
        });

    const prepChecklist = Array.isArray(input.prepChecklist)
      ? normalizePrepChecklist(input.prepChecklist)
      : template.prepChecklist.map((p) => ({
          id: p.id,
          key: p.id,
          label: p.label,
          description: p.description,
          checked: false,
        }));

    const targetTrades =
      input.targetTrades === null
        ? null
        : typeof input.targetTrades === 'number'
        ? Math.max(1, Math.min(500, Math.floor(input.targetTrades)))
        : template.defaultTargetTrades ?? 20;

    const title =
      input.title?.trim() ||
      (targetTrades === null ? 'Ongoing Discipline Tracker' : `${targetTrades}-Trade Challenge`);

    const includedTradeIds = Array.isArray(input.includedTradeIds)
      ? input.includedTradeIds
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id))
      : [];

    const parsedStart = input.startedAt ? new Date(input.startedAt) : undefined;
    const isValidStart = parsedStart && !isNaN(parsedStart.getTime());
    const status = input.startImmediately ? 'ACTIVE' : 'PREPARING';

    const created = await DisciplineChallenge.create({
      userId: uId,
      title,
      cycleNumber: nextCycle,
      status,
      accountMode: resolvedMode,
      accountScope: resolvedScope,
      accountId: resolvedAccountIds.length === 1 ? resolvedAccountIds[0] : null,
      accountIds: resolvedAccountIds,
      excludeDemoAccounts: input.excludeDemoAccounts !== false,
      filters: normalizeFilters(input.filters),
      includedTradeIds,
      excludedTradeIds: [],
      targetTrades,
      rules,
      prepChecklist,
      config: defaultCfg,
      manualOverrides: [],
      startedAt: isValidStart ? parsedStart : input.startImmediately ? new Date() : undefined,
    });

    return this.evaluateChallenge(uId, created);
  }

  /**
   * Updates account scope, filters, title, targetTrades, or start date/time.
   */
  static async updateScope(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: {
      title?: string;
      targetTrades?: number | null;
      accountMode?: DisciplineAccountMode;
      accountIds?: string[];
      excludeDemoAccounts?: boolean;
      filters?: Partial<IDisciplineChallengeScopeFilters>;
      startedAt?: string | null;
      includedTradeIds?: string[];
      excludedTradeIds?: string[];
    }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    if (input.title !== undefined && input.title.trim()) {
      doc.title = input.title.trim();
    }
    if (input.targetTrades !== undefined) {
      doc.targetTrades =
        input.targetTrades === null
          ? null
          : Math.max(1, Math.min(500, Math.floor(input.targetTrades)));
    }
    if (input.excludeDemoAccounts !== undefined) {
      doc.excludeDemoAccounts = input.excludeDemoAccounts;
    }

    if (input.accountMode !== undefined || input.accountIds !== undefined) {
      const requestedIds: string[] = Array.isArray(input.accountIds)
        ? input.accountIds
        : (doc.accountIds || []).map((id: any) => String(id || ''));

      const validObjIds = Array.from(new Set<string>(requestedIds))
        .filter((id: string) => mongoose.Types.ObjectId.isValid(id))
        .map((id: string) => new mongoose.Types.ObjectId(id));

      const ownedAccounts =
        validObjIds.length > 0
          ? await TradingAccount.find({ _id: { $in: validObjIds }, userId: uId })
              .select('_id')
              .lean()
          : [];
      const resolvedIds = ownedAccounts.map((a) => a._id as mongoose.Types.ObjectId);

      const mode =
        input.accountMode ||
        (resolvedIds.length === 0 ? 'ALL' : resolvedIds.length === 1 ? 'SINGLE' : 'MULTI');

      doc.accountMode = mode;
      doc.accountIds = mode === 'ALL' ? [] : resolvedIds;
      doc.accountId = doc.accountIds.length === 1 ? doc.accountIds[0] : null;
      doc.accountScope =
        mode === 'ALL'
          ? 'ALL'
          : doc.accountIds.length === 1
          ? `ACCOUNT:${doc.accountIds[0].toString()}`
          : `MULTI:${doc.accountIds.map((id: any) => id.toString()).join(',')}`;
    }

    if (input.filters !== undefined) {
      doc.filters = normalizeFilters(input.filters);
    }

    if (input.startedAt !== undefined) {
      if (input.startedAt === null) {
        doc.startedAt = undefined;
      } else {
        const parsed = new Date(input.startedAt);
        if (!isNaN(parsed.getTime())) {
          doc.startedAt = parsed;
        }
      }
    }

    if (Array.isArray(input.includedTradeIds)) {
      doc.includedTradeIds = input.includedTradeIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
    }

    if (Array.isArray(input.excludedTradeIds)) {
      doc.excludedTradeIds = input.excludedTradeIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
    }

    await doc.save();
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Replaces the full customizable rules array (add, edit, toggle, reorder, or delete rules).
   */
  static async updateRules(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    rules: IDisciplineCustomRule[]
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    doc.rules = normalizeRules(rules);
    await doc.save();
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Replaces the full customizable preparation checklist array (add, edit, reorder, delete).
   */
  static async updatePrepList(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    prepChecklist: IDisciplinePrepItem[]
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    doc.prepChecklist = normalizePrepChecklist(prepChecklist);
    await doc.save();
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Toggles a single preparation checklist item or checks/unchecks all items.
   */
  static async togglePrepItem(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: { id?: string; key?: string; checked: boolean; all?: boolean }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    const nowIso = new Date().toISOString();
    const items = normalizePrepChecklist(doc.prepChecklist);
    const lookupKey = input.id || input.key;

    if (input.all) {
      for (const item of items) {
        item.checked = input.checked;
        item.checkedAt = input.checked ? nowIso : undefined;
      }
    } else if (lookupKey) {
      const target = items.find((i) => i.id === lookupKey || i.key === lookupKey);
      if (target) {
        target.checked = input.checked;
        target.checkedAt = input.checked ? nowIso : undefined;
      }
    }

    doc.prepChecklist = items;
    await doc.save();
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Manually attaches (pins) or excludes existing taken trades across accounts.
   */
  static async updateLinkedTrades(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: {
      addTradeIds?: string[];
      removeTradeIds?: string[];
      excludeTradeIds?: string[];
      unexcludeTradeIds?: string[];
    }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    const included = new Set<string>((doc.includedTradeIds || []).map((id: any) => String(id || '')));
    const excluded = new Set<string>((doc.excludedTradeIds || []).map((id: any) => String(id || '')));

    if (Array.isArray(input.addTradeIds) && input.addTradeIds.length > 0) {
      const validIds = input.addTradeIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
      // Verify trade ownership before pinning
      const owned = await Trade.find({ _id: { $in: validIds }, userId: uId })
        .select('_id')
        .lean();
      for (const t of owned) {
        const s = t._id.toString();
        included.add(s);
        excluded.delete(s);
      }
    }

    for (const id of input.removeTradeIds || []) {
      included.delete(id);
    }

    for (const id of input.excludeTradeIds || []) {
      if (mongoose.Types.ObjectId.isValid(id)) {
        excluded.add(id);
        included.delete(id);
      }
    }

    for (const id of input.unexcludeTradeIds || []) {
      excluded.delete(id);
    }

    doc.includedTradeIds = Array.from(included).map((id) => new mongoose.Types.ObjectId(id));
    doc.excludedTradeIds = Array.from(excluded).map((id) => new mongoose.Types.ObjectId(id));
    await doc.save();

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Lists recent user trades so the trader can manually attach or exclude trades across Elefin, FYERS, etc.
   */
  static async getAvailableTrades(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    opts?: { accountId?: string; search?: string; limit?: number }
  ) {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId }).lean();
    if (!doc) return null;

    const allAccounts = await TradingAccount.find({ userId: uId })
      .select('name broker baseCurrency')
      .lean();
    const accMap = new Map(allAccounts.map((a) => [a._id.toString(), a]));

    const query: Record<string, any> = {
      userId: uId,
      status: { $in: ['CLOSED', 'OPEN'] },
    };

    if (opts?.accountId && mongoose.Types.ObjectId.isValid(opts.accountId)) {
      query.accountId = new mongoose.Types.ObjectId(opts.accountId);
    }
    if (opts?.search && opts.search.trim()) {
      const escaped = opts.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.symbol = { $regex: escaped, $options: 'i' };
    }

    const trades = await Trade.find(query)
      .sort({ entryTime: -1 })
      .limit(Math.min(Math.max(opts?.limit || 60, 10), 150))
      .select('symbol direction status tradeDate entryTime exitTime accountId currency calculated.netPnL calculated.outcome calculated.realizedRMultiple')
      .lean();

    const includedSet = new Set(((doc as any).includedTradeIds || []).map((id: any) => id.toString()));
    const excludedSet = new Set(((doc as any).excludedTradeIds || []).map((id: any) => id.toString()));

    return trades.map((t: any) => {
      const acc = accMap.get(t.accountId?.toString() || '');
      const idStr = t._id.toString();
      return {
        id: idStr,
        symbol: t.symbol,
        direction: t.direction,
        status: t.status,
        entryTime: t.entryTime,
        accountId: t.accountId?.toString() || '',
        accountName: acc?.name || 'Account',
        broker: acc?.broker,
        currency: (t.currency || acc?.baseCurrency || 'USD').toUpperCase(),
        netPnL: Number(t.calculated?.netPnL || 0),
        outcome: t.calculated?.outcome || 'OPEN',
        realizedRMultiple: t.calculated?.realizedRMultiple,
        isPinned: includedSet.has(idStr),
        isExcluded: excludedSet.has(idStr),
      };
    });
  }

  /**
   * Starts a PREPARING challenge and optionally syncs its custom rules & thresholds
   * dynamically into SetupMint's Pre-Trade Checklist settings (zero hardcoded values).
   */
  static async startChallenge(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input?: { startedAt?: string; syncChecklistGuards?: boolean }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    doc.status = 'ACTIVE';
    if (input?.startedAt) {
      const d = new Date(input.startedAt);
      if (!isNaN(d.getTime())) doc.startedAt = d;
    } else if (!doc.startedAt) {
      doc.startedAt = new Date();
    }
    await doc.save();

    if (input?.syncChecklistGuards) {
      const user = await User.findById(uId).select('preTradeChecklistSettings').lean();
      const existing = PreTradeChecklistService.normalizeSettings(
        (user as any)?.preTradeChecklistSettings
      );

      const activeRules = normalizeRules(doc.rules).filter((r) => r.active !== false);
      const postProfitRule = activeRules.find((r) => r.evaluatorType === 'NO_POST_PROFIT_OVERTRADING');
      const minRrRule = activeRules.find((r) => r.evaluatorType === 'MIN_RISK_REWARD');
      const hasPostLossRule = activeRules.some((r) => r.evaluatorType === 'NO_POST_LOSS_RISK_INCREASE');
      const hasReviewRule = activeRules.some((r) => r.evaluatorType === 'TRADE_REVIEWED');

      // Map the challenge's custom active rules into pre-trade global rules
      const syncedGlobalRules = activeRules
        .filter((r) => r.evaluatorType !== 'TRADE_REVIEWED')
        .map((r) => ({
          id: `challenge-${r.id}`,
          label: r.label,
          required: r.severity === 'CRITICAL' || true,
          category:
            r.category === 'RISK'
              ? ('RISK' as const)
              : r.category === 'PSYCHOLOGY'
              ? ('PSYCHOLOGY' as const)
              : r.category === 'PLAN'
              ? ('STRUCTURE' as const)
              : ('EXECUTION' as const),
          active: true,
        }));

      const synced = PreTradeChecklistService.normalizeSettings({
        ...existing,
        enforcementMode: 'STRICT',
        minRiskRewardDefault:
          typeof minRrRule?.params?.minRR === 'number'
            ? minRrRule.params.minRR
            : existing.minRiskRewardDefault,
        postProfitCooldownMinutes:
          typeof postProfitRule?.params?.postProfitCooldownMinutes === 'number'
            ? postProfitRule.params.postProfitCooldownMinutes
            : doc.config?.postProfitCooldownMinutes ?? existing.postProfitCooldownMinutes,
        maxDailyWinsBeforePause:
          typeof postProfitRule?.params?.maxDailyWinsBeforePause === 'number'
            ? postProfitRule.params.maxDailyWinsBeforePause
            : doc.config?.maxDailyWinsBeforePause ?? existing.maxDailyWinsBeforePause,
        autoGuards: {
          ...existing.autoGuards,
          checkDailyLoss: true,
          checkMaxTrades: true,
          checkRevengeCooldown: true,
          checkMinRiskReward: true,
          checkPostLossRiskEscalation: hasPostLossRule || existing.autoGuards.checkPostLossRiskEscalation,
          checkPostProfitOvertrading: Boolean(postProfitRule) || existing.autoGuards.checkPostProfitOvertrading,
          checkUnreviewedPreviousTrade: hasReviewRule || existing.autoGuards.checkUnreviewedPreviousTrade,
        },
        globalRules: syncedGlobalRules.length > 0 ? syncedGlobalRules : existing.globalRules,
      });

      await User.findByIdAndUpdate(uId, { $set: { preTradeChecklistSettings: synced } });
    }

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Updates challenge thresholds / title (syncs matching rule params automatically).
   */
  static async updateConfig(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: Partial<IDisciplineChallengeConfig> & { title?: string; targetTrades?: number | null }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    if (input.title) doc.title = input.title.trim();
    if (input.targetTrades !== undefined) {
      doc.targetTrades =
        input.targetTrades === null
          ? null
          : Math.max(1, Math.min(500, Math.floor(input.targetTrades)));
    }

    const { title: _t, targetTrades: _tt, ...cfgPartial } = input;
    doc.config = normalizeConfig({ ...doc.config, ...cfgPartial });

    // Also update matching dynamic rules so thresholds stay in sync
    const rules = normalizeRules(doc.rules).map((r) => {
      const next = { ...r, params: { ...(r.params || {}) } };
      if (r.evaluatorType === 'POSITION_SIZE_CAP' && cfgPartial.maxRiskPerTradePercent !== undefined) {
        next.params.maxRiskPercent = cfgPartial.maxRiskPerTradePercent;
      }
      if (r.evaluatorType === 'MAX_DAILY_TRADES' && cfgPartial.maxDailyTrades !== undefined) {
        next.params.maxDailyTrades = cfgPartial.maxDailyTrades;
      }
      if (r.evaluatorType === 'NO_POST_PROFIT_OVERTRADING') {
        if (cfgPartial.maxDailyTrades !== undefined) next.params.maxDailyTrades = cfgPartial.maxDailyTrades;
        if (cfgPartial.postProfitCooldownMinutes !== undefined) {
          next.params.postProfitCooldownMinutes = cfgPartial.postProfitCooldownMinutes;
        }
        if (cfgPartial.maxDailyWinsBeforePause !== undefined) {
          next.params.maxDailyWinsBeforePause = cfgPartial.maxDailyWinsBeforePause;
        }
      }
      if (r.evaluatorType === 'PREDEFINED_PLAN' && cfgPartial.requireTargetPlan !== undefined) {
        next.params.requireTarget = cfgPartial.requireTargetPlan;
      }
      if (r.evaluatorType === 'TRADE_REVIEWED' && cfgPartial.requireExplicitReview !== undefined) {
        next.params.requireExplicitSignOff = cfgPartial.requireExplicitReview;
      }
      return next;
    });
    doc.rules = rules;

    await doc.save();
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Sets or clears a manual self-audit rule override for any trade & custom rule ID.
   */
  static async setRuleOverride(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: {
      tradeId: string;
      ruleKey: string;
      status: 'PASS' | 'FAIL' | null;
      note?: string;
    }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    const existing = (doc.manualOverrides || []).filter(
      (o: IDisciplineRuleOverride) =>
        !(o.tradeId === input.tradeId && o.ruleKey === input.ruleKey)
    );

    if (input.status === 'PASS' || input.status === 'FAIL') {
      existing.push({
        tradeId: input.tradeId,
        ruleKey: input.ruleKey,
        status: input.status,
        note: input.note?.trim() || undefined,
        updatedAt: new Date().toISOString(),
      });
    }

    doc.manualOverrides = existing;
    await doc.save();

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Marks a challenge as COMPLETED and records final reflections / next focus rule.
   */
  static async completeChallenge(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: { completionNotes?: string; nextCycleFocusRule?: string }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    doc.status = 'COMPLETED';
    doc.completedAt = doc.completedAt || new Date();
    if (input.completionNotes !== undefined) {
      doc.completionNotes = input.completionNotes.trim();
    }
    if (input.nextCycleFocusRule !== undefined) {
      doc.nextCycleFocusRule = input.nextCycleFocusRule.trim();
    }
    await doc.save();

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Cycle-over-cycle progression analytics across all user cycles.
   */
  static async getCycleAnalytics(userId: string | mongoose.Types.ObjectId) {
    const list = await this.listChallenges(userId, { includeArchived: false });
    return [...list]
      .sort((a, b) => a.cycleNumber - b.cycleNumber)
      .map((c) => ({
        id: c.id,
        cycleNumber: c.cycleNumber,
        label: `Cycle #${c.cycleNumber}`,
        title: c.title,
        status: c.status,
        accountName: c.accountName,
        completedTradesCount: c.completedTradesCount,
        targetTrades: c.targetTrades,
        overallDisciplineScore: c.overallDisciplineScore,
        cleanExecutionRate: c.cleanExecutionRate,
        totalR: c.totalR,
      }));
  }

  /**
   * Archives (soft-deletes) a challenge owned by this user.
   */
  static async archiveChallenge(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string
  ): Promise<boolean> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return false;

    const res = await DisciplineChallenge.findOneAndUpdate(
      { _id: challengeId, userId: uId },
      { $set: { status: 'ARCHIVED' } }
    );
    return Boolean(res);
  }
}
