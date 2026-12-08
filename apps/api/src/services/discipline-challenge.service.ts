/**
 * SetupMint — 20-Trade Challenge & Discipline Tracker Service
 *
 * Manages challenge lifecycle (PREPARING -> ACTIVE -> COMPLETED -> ARCHIVED),
 * 0/7 preparation checklist, optional Pre-Trade Checklist guardrail syncing,
 * per-trade self-audit rule overrides, and real-time trade evaluation via
 * @tradevault/financial-engine.
 */

import mongoose from 'mongoose';
import {
  CHECKLIST_RULE_PRESETS,
  DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
  DEFAULT_DISCIPLINE_CHALLENGE_RULES,
  DisciplineRuleKey,
  IDisciplineChallenge,
  IDisciplineChallengeConfig,
  IDisciplineChallengeListItem,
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

function normalizePrepChecklist(raw?: IDisciplinePrepItem[]): IDisciplinePrepItem[] {
  const map = new Map<string, IDisciplinePrepItem>();
  for (const item of raw || []) {
    if (item && item.key) {
      map.set(item.key, item);
    }
  }
  return DEFAULT_DISCIPLINE_CHALLENGE_RULES.map((def) => {
    const existing = map.get(def.key);
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      checked: Boolean(existing?.checked),
      checkedAt: existing?.checkedAt,
    };
  });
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

export class DisciplineChallengeService {
  /**
   * Queries trades belonging to this challenge and runs the deterministic
   * financial-engine discipline evaluator.
   */
  static async evaluateChallenge(
    userId: string | mongoose.Types.ObjectId,
    doc: IDisciplineChallengeDoc | any
  ): Promise<IDisciplineChallenge> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const prepChecklist = normalizePrepChecklist(doc.prepChecklist);
    const config = normalizeConfig(doc.config);
    const manualOverrides: IDisciplineRuleOverride[] = Array.isArray(doc.manualOverrides)
      ? doc.manualOverrides.map((ov: any) => ({
          tradeId: String(ov.tradeId),
          ruleKey: ov.ruleKey,
          status: ov.status,
          note: ov.note,
          updatedAt: ov.updatedAt,
        }))
      : [];

    let accountName: string | undefined;
    if (doc.accountId) {
      const acc = await TradingAccount.findOne({ _id: doc.accountId, userId: uId })
        .select('name')
        .lean();
      accountName = acc?.name;
    }

    let tradeInputs: DisciplineChallengeTradeInput[] = [];

    if (doc.startedAt) {
      const filter: Record<string, any> = {
        userId: uId,
        status: { $in: ['CLOSED', 'OPEN'] },
        entryTime: { $gte: new Date(doc.startedAt) },
      };

      if (doc.completedAt) {
        filter.entryTime.$lte = new Date(doc.completedAt);
      }

      if (doc.accountId) {
        filter.accountId = doc.accountId;
      }

      const trades = await Trade.find(filter)
        .sort({ entryTime: 1, createdAt: 1 })
        .limit(Math.max(doc.targetTrades || 20, 20) + 10)
        .lean();

      const tradeIds = trades.map((t: any) => t._id);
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

      tradeInputs = trades.map((t: any) => {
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
          symbol: t.symbol,
          direction: t.direction,
          tradeDate: t.tradeDate,
          entryTime: t.entryTime,
          exitTime: t.exitTime,
          status: t.status,
          outcome: t.calculated?.outcome,
          netPnL: Number(t.calculated?.netPnL || 0),
          currency: (t.currency || 'USD').toUpperCase(),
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
        };
      });
    }

    const evaluation = evaluateDisciplineChallenge({
      trades: tradeInputs,
      targetTrades: doc.targetTrades || 20,
      config,
      manualOverrides,
    });

    const prepCompletedCount = prepChecklist.filter((p) => p.checked).length;

    return {
      id: doc._id.toString(),
      title: doc.title,
      cycleNumber: doc.cycleNumber || 1,
      status: doc.status,
      accountScope: doc.accountScope || 'ALL',
      accountId: doc.accountId ? doc.accountId.toString() : undefined,
      accountName,
      targetTrades: doc.targetTrades || 20,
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
      slots: evaluation.slots,
      metrics: evaluation.metrics,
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
      filter.$or = [{ accountId: new mongoose.Types.ObjectId(opts.accountId) }, { accountId: null }];
    }

    const docs = await DisciplineChallenge.find(filter)
      .sort({ cycleNumber: -1, createdAt: -1 })
      .limit(50)
      .lean();

    const evaluated = await Promise.all(
      docs.map((d) => this.evaluateChallenge(uId, d))
    );

    return evaluated.map((c) => ({
      id: c.id,
      title: c.title,
      cycleNumber: c.cycleNumber,
      status: c.status,
      accountScope: c.accountScope,
      accountId: c.accountId,
      accountName: c.accountName,
      targetTrades: c.targetTrades,
      prepCompletedCount: c.prepCompletedCount,
      prepTotalCount: c.prepTotalCount,
      completedTradesCount: c.metrics.completedTradesCount,
      cleanTradesCount: c.metrics.cleanTradesCount,
      overallDisciplineScore: c.metrics.overallDisciplineScore,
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
    accountId?: string
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const baseFilter: Record<string, any> = { userId: uId, status: { $ne: 'ARCHIVED' } };

    // Prefer exact account match if an accountId is specified, else fallback to ALL-scope challenge
    let doc: any = null;
    if (accountId && mongoose.Types.ObjectId.isValid(accountId)) {
      const accObjId = new mongoose.Types.ObjectId(accountId);
      doc = await DisciplineChallenge.findOne({
        ...baseFilter,
        accountId: accObjId,
        status: { $in: ['ACTIVE', 'PREPARING'] },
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
    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Creates a new Discipline Challenge (starts in PREPARING state with 0/7 prep checklist).
   */
  static async createChallenge(
    userId: string | mongoose.Types.ObjectId,
    input: {
      title?: string;
      targetTrades?: number;
      accountId?: string | null;
      accountScope?: string;
      config?: Partial<IDisciplineChallengeConfig>;
      archiveExistingActive?: boolean;
    }
  ): Promise<IDisciplineChallenge> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    let resolvedAccountId: mongoose.Types.ObjectId | null = null;
    let resolvedScope = input.accountScope || 'ALL';

    if (input.accountId && mongoose.Types.ObjectId.isValid(input.accountId)) {
      const acc = await TradingAccount.findOne({
        _id: new mongoose.Types.ObjectId(input.accountId),
        userId: uId,
      })
        .select('_id')
        .lean();
      if (acc) {
        resolvedAccountId = acc._id as mongoose.Types.ObjectId;
        resolvedScope = `ACCOUNT:${resolvedAccountId.toString()}`;
      }
    }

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

    // Default config inherits user's risk settings where sensible
    const user = await User.findById(uId).select('riskSettings').lean();
    const defaultCfg = normalizeConfig({
      maxRiskPerTradePercent: user?.riskSettings?.maxRiskPerTradePercent ?? 1.0,
      maxDailyTrades: user?.riskSettings?.maxDailyTrades ?? 3,
      ...(input.config || {}),
    });

    const targetTrades = input.targetTrades || 20;
    const title = input.title?.trim() || `${targetTrades}-Trade Challenge`;

    const created = await DisciplineChallenge.create({
      userId: uId,
      title,
      cycleNumber: nextCycle,
      status: 'PREPARING',
      accountScope: resolvedScope,
      accountId: resolvedAccountId,
      targetTrades,
      prepChecklist: normalizePrepChecklist([]),
      config: defaultCfg,
      manualOverrides: [],
    });

    return this.evaluateChallenge(uId, created);
  }

  /**
   * Toggles a single preparation checklist item or checks/unchecks all 7 items.
   */
  static async togglePrepItem(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: { key?: DisciplineRuleKey; checked: boolean; all?: boolean }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    const nowIso = new Date().toISOString();
    const items = normalizePrepChecklist(doc.prepChecklist);

    if (input.all) {
      for (const item of items) {
        item.checked = input.checked;
        item.checkedAt = input.checked ? nowIso : undefined;
      }
    } else if (input.key) {
      const target = items.find((i) => i.key === input.key);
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
   * Starts a PREPARING challenge (flips to ACTIVE, locks startedAt, and optionally
   * syncs SetupMint's Pre-Trade Checklist guardrails to STRICT + 20-Trade Pack).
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
    doc.startedAt = input?.startedAt ? new Date(input.startedAt) : new Date();
    await doc.save();

    if (input?.syncChecklistGuards) {
      const user = await User.findById(uId).select('preTradeChecklistSettings').lean();
      const existing = PreTradeChecklistService.normalizeSettings(
        (user as any)?.preTradeChecklistSettings
      );
      const pack = CHECKLIST_RULE_PRESETS.DISCIPLINE_20_TRADE;
      const synced = PreTradeChecklistService.normalizeSettings({
        ...existing,
        enforcementMode: 'STRICT',
        autoGuards: {
          ...existing.autoGuards,
          checkDailyLoss: true,
          checkMaxTrades: true,
          checkRevengeCooldown: true,
          checkMinRiskReward: true,
          checkPostLossRiskEscalation: true,
          checkPostProfitOvertrading: true,
          checkUnreviewedPreviousTrade: true,
        },
        globalRules: pack.rules.map((r) => ({ ...r })),
      });
      await User.findByIdAndUpdate(uId, { $set: { preTradeChecklistSettings: synced } });
    }

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Updates challenge thresholds or title.
   */
  static async updateConfig(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: Partial<IDisciplineChallengeConfig> & { title?: string; targetTrades?: number }
  ): Promise<IDisciplineChallenge | null> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    if (!mongoose.Types.ObjectId.isValid(challengeId)) return null;

    const doc = await DisciplineChallenge.findOne({ _id: challengeId, userId: uId });
    if (!doc) return null;

    if (input.title) doc.title = input.title.trim();
    if (typeof input.targetTrades === 'number' && input.targetTrades >= 5 && input.targetTrades <= 100) {
      doc.targetTrades = Math.floor(input.targetTrades);
    }

    const { title: _t, targetTrades: _tt, ...cfgPartial } = input;
    doc.config = normalizeConfig({ ...doc.config, ...cfgPartial });
    await doc.save();

    return this.evaluateChallenge(uId, doc);
  }

  /**
   * Sets or clears a manual self-audit rule override for a specific trade & rule.
   */
  static async setRuleOverride(
    userId: string | mongoose.Types.ObjectId,
    challengeId: string,
    input: {
      tradeId: string;
      ruleKey: DisciplineRuleKey;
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
   * Marks an active challenge as COMPLETED and records final reflections / next focus rule.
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
