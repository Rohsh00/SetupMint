import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  CHECKLIST_RULE_PRESETS,
  DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
  PROP_FIRM_ONBOARDING_PRESETS,
} from '@tradevault/shared';
import { TradingAccount, User, buildDefaultAccountProfile } from '../db/models/index.js';
import { requireAuth } from '../middleware/auth.js';
import { AccountService } from '../services/account.service.js';
import { PreTradeChecklistService } from '../services/pre-trade-checklist.service.js';
import { StarterPlaybooksService } from '../services/starter-playbooks.service.js';

const completeOnboardingSchema = z.object({
  account: z
    .object({
      accountId: z.string().optional(),
      name: z.string().trim().min(1).max(120),
      broker: z.string().trim().min(1).max(100),
      accountType: z.enum([
        'EQUITY',
        'COMMODITY',
        'FUTURES_OPTIONS',
        'FOREX',
        'CRYPTO',
        'PROP_FIRM',
        'DEMO',
        'OTHER',
      ]),
      baseCurrency: z.string().trim().min(3).max(5).toUpperCase(),
      initialBalance: z.number().min(0).max(1_000_000_000),
      propFirmPresetKey: z.string().optional(),
      propFirmCustom: z
        .object({
          firm: z.enum(['THE5ERS', 'FTMO', 'FUNDED_NEXT', 'APEX', 'TOPSTEP', 'CUSTOM']).optional(),
          planName: z.string().max(120).optional(),
          dailyLossLimitPercent: z.number().min(0.5).max(50).optional(),
          maxLossLimitPercent: z.number().min(1).max(80).optional(),
          targetProfitPercent: z.number().min(1).max(100).optional(),
          minTradingDays: z.number().min(0).max(60).optional(),
        })
        .optional(),
    })
    .optional(),
  riskProfile: z.enum(['CONSERVATIVE', 'STANDARD', 'AGGRESSIVE']).optional(),
  checklistPreset: z.enum(['PROP_SURVIVAL', 'SMC_PRICE_ACTION', 'INDIA_FNO_DISCIPLINE', 'DISCIPLINE_20_TRADE', 'NONE']).optional(),
  checklistEnforcementMode: z.enum(['OFF', 'ADVISORY', 'STRICT']).optional(),
  seedStarterPlaybooks: z.boolean().optional(),
  playbookPack: z.enum(['GLOBAL_SMC', 'INDIA_FNO', 'AUTO']).optional(),
});

const updateOnboardingStateSchema = z.object({
  completed: z.boolean().optional(),
  skipped: z.boolean().optional(),
  needsWelcomeWizard: z.boolean().optional(),
  quickStartDismissed: z.boolean().optional(),
});

export const onboardingRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('preHandler', requireAuth);

  // Complete guided onboarding wizard (updates starter account, risk guardrails, checklist pack & starter playbooks)
  app.post('/complete', async (req: any, reply) => {
    const parseResult = completeOnboardingSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid onboarding configuration',
          details: parseResult.error.format(),
        },
      });
    }

    const data = parseResult.data;
    const user = await User.findById(req.user!.id);
    if (!user) {
      return reply.status(404).send({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'User not found' },
      });
    }

    let updatedAccount: any = null;
    let effectiveBalance = 10000;

    // 1. Update starter (or specified) account with real capital, broker, profile & prop firm preset
    if (data.account) {
      const accInput = data.account;
      effectiveBalance = accInput.initialBalance > 0 ? accInput.initialBalance : 10000;

      let targetAccount = null as any;
      if (accInput.accountId && mongoose.Types.ObjectId.isValid(accInput.accountId)) {
        targetAccount = await TradingAccount.findOne({
          _id: accInput.accountId,
          userId: user._id,
        });
      }
      if (!targetAccount) {
        targetAccount = await TradingAccount.findOne({
          userId: user._id,
          status: { $ne: 'ARCHIVED' },
        }).sort({ createdAt: 1 });
      }

      const propPreset = accInput.propFirmPresetKey
        ? PROP_FIRM_ONBOARDING_PRESETS.find((p) => p.key === accInput.propFirmPresetKey)
        : undefined;

      const isProp = accInput.accountType === 'PROP_FIRM';
      const propFirmConfig = isProp
        ? {
            enabled: true,
            firm: accInput.propFirmCustom?.firm || propPreset?.firm || 'THE5ERS',
            planName: accInput.propFirmCustom?.planName || propPreset?.planName || `${accInput.broker} Challenge`,
            phase: 'PHASE_1' as const,
            initialBalance: accInput.initialBalance,
            targetProfitPercent: accInput.propFirmCustom?.targetProfitPercent ?? propPreset?.targetProfitPercent ?? 8,
            dailyLossLimitPercent: accInput.propFirmCustom?.dailyLossLimitPercent ?? propPreset?.dailyLossLimitPercent ?? 5,
            dailyLossReference: 'MAX_BALANCE_EQUITY_EOD' as const,
            maxLossLimitPercent: accInput.propFirmCustom?.maxLossLimitPercent ?? propPreset?.maxLossLimitPercent ?? 10,
            maxLossType: 'STATIC_FROM_INITIAL' as const,
            maxLossFloor: Number(
              (
                accInput.initialBalance *
                (1 - ((accInput.propFirmCustom?.maxLossLimitPercent ?? propPreset?.maxLossLimitPercent ?? 10) / 100))
              ).toFixed(2)
            ),
            minTradingDays: accInput.propFirmCustom?.minTradingDays ?? propPreset?.minTradingDays ?? 3,
            newsTradingAllowed: true,
            weekendHoldingAllowed: true,
            currentPhaseStartedAt: new Date().toISOString().slice(0, 10),
            status: 'ACTIVE' as const,
          }
        : undefined;

      const propFirm = isProp
        ? {
            firmKey: (accInput.propFirmCustom?.firm || propPreset?.firm || 'THE5ERS').toUpperCase(),
            planKey: accInput.propFirmPresetKey || 'CUSTOM',
            phase: 'PHASE_1',
            startingBalance: accInput.initialBalance,
            phaseStartedAt: new Date().toISOString().slice(0, 10),
            status: 'ACTIVE' as const,
          }
        : undefined;

      const decBalance = mongoose.Types.Decimal128.fromString(accInput.initialBalance.toFixed(2));

      if (targetAccount) {
        targetAccount.name = accInput.name;
        targetAccount.broker = accInput.broker;
        targetAccount.accountType = accInput.accountType;
        targetAccount.baseCurrency = accInput.baseCurrency;
        targetAccount.initialBalance = decBalance;
        if (isProp) {
          targetAccount.propFirmConfig = propFirmConfig as any;
          targetAccount.propFirm = propFirm as any;
        } else {
          targetAccount.propFirmConfig = { ...(targetAccount.propFirmConfig || {}), enabled: false } as any;
        }
        targetAccount.profile = buildDefaultAccountProfile(targetAccount) as any;
        await targetAccount.save();
        await AccountService.recalculateAccountBalances(targetAccount._id, user._id);
        updatedAccount = await TradingAccount.findById(targetAccount._id).lean();
      } else {
        const draft: any = {
          userId: user._id,
          name: accInput.name,
          broker: accInput.broker,
          accountType: accInput.accountType,
          baseCurrency: accInput.baseCurrency,
          initialBalance: decBalance,
          currentBalance: decBalance,
          status: 'ACTIVE',
          ...(isProp ? { propFirmConfig, propFirm } : {}),
        };
        draft.profile = buildDefaultAccountProfile(draft);
        const created = await TradingAccount.create(draft);
        await AccountService.recalculateAccountBalances(created._id, user._id);
        updatedAccount = await TradingAccount.findById(created._id).lean();
      }

      // Sync user's default base currency to their starter account currency
      user.baseCurrency = accInput.baseCurrency;
    }

    // 2. Apply Risk Guardrails preset
    if (data.riskProfile) {
      const profileMap = {
        CONSERVATIVE: { riskPct: 0.5, dailyLossPct: 1.5, maxDailyTrades: 3, maxOpenTrades: 2, cooldownMins: 45 },
        STANDARD: { riskPct: 1.0, dailyLossPct: 3.0, maxDailyTrades: 5, maxOpenTrades: 3, cooldownMins: 30 },
        AGGRESSIVE: { riskPct: 2.0, dailyLossPct: 5.0, maxDailyTrades: 8, maxOpenTrades: 4, cooldownMins: 15 },
      }[data.riskProfile];

      const computedMaxDailyLoss = Math.max(10, Math.round(effectiveBalance * (profileMap.dailyLossPct / 100)));
      user.riskSettings = {
        ...(user.riskSettings || {}),
        maxRiskPerTradePercent: profileMap.riskPct,
        maxDailyLoss: computedMaxDailyLoss,
        maxDailyTrades: profileMap.maxDailyTrades,
        maxOpenTrades: profileMap.maxOpenTrades,
        revengeTradingMinutes: profileMap.cooldownMins,
      };
    }

    // 3. Apply Pre-Trade Checklist Preset
    if (data.checklistPreset && data.checklistPreset !== 'NONE') {
      const preset = CHECKLIST_RULE_PRESETS[data.checklistPreset];
      if (preset) {
        const currentChecklist = PreTradeChecklistService.normalizeSettings((user as any).preTradeChecklistSettings);
        user.preTradeChecklistSettings = {
          ...DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS,
          ...currentChecklist,
          enforcementMode: data.checklistEnforcementMode || preset.recommendedMode,
          minRiskRewardDefault: preset.minRiskRewardDefault,
          globalRules: preset.rules.map((r) => ({ ...r })),
        };
      }
    } else if (data.checklistEnforcementMode) {
      const currentChecklist = PreTradeChecklistService.normalizeSettings((user as any).preTradeChecklistSettings);
      user.preTradeChecklistSettings = {
        ...currentChecklist,
        enforcementMode: data.checklistEnforcementMode,
      };
    }

    // 4. Mark onboarding completed on User
    const now = new Date();
    user.onboarding = {
      completed: true,
      skipped: false,
      needsWelcomeWizard: false,
      quickStartDismissed: user.onboarding?.quickStartDismissed ?? false,
      completedAt: now,
    };
    await user.save();

    // 5. Optionally seed market-matched starter strategy playbooks (idempotent)
    let seededStrategies = null as any;
    if (data.seedStarterPlaybooks) {
      seededStrategies = await StarterPlaybooksService.seedForUser(user._id, data.playbookPack || 'AUTO');
    }

    return reply.send({
      success: true,
      data: {
        onboarding: {
          completed: true,
          skipped: false,
          needsWelcomeWizard: false,
          quickStartDismissed: user.onboarding.quickStartDismissed ?? false,
          completedAt: now.toISOString(),
        },
        account: updatedAccount
          ? {
              id: updatedAccount._id.toString(),
              name: updatedAccount.name,
              broker: updatedAccount.broker,
              accountType: updatedAccount.accountType,
              baseCurrency: updatedAccount.baseCurrency,
            }
          : null,
        seededStrategiesCount: seededStrategies?.createdCount ?? 0,
        seededPack: seededStrategies?.pack ?? null,
      },
    });
  });

  // Update persisted onboarding UI state (skip wizard, re-open wizard, dismiss/restore Quick-Start across devices)
  app.patch('/state', async (req: any, reply) => {
    const parseResult = updateOnboardingStateSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid onboarding state update',
          details: parseResult.error.format(),
        },
      });
    }

    const user = await User.findById(req.user!.id);
    if (!user) {
      return reply.status(404).send({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'User not found' },
      });
    }

    const prev = user.onboarding || {};
    const next = {
      completed: parseResult.data.completed ?? prev.completed ?? false,
      skipped: parseResult.data.skipped ?? prev.skipped ?? false,
      needsWelcomeWizard:
        parseResult.data.needsWelcomeWizard ??
        (parseResult.data.skipped || parseResult.data.completed ? false : prev.needsWelcomeWizard ?? false),
      quickStartDismissed: parseResult.data.quickStartDismissed ?? prev.quickStartDismissed ?? false,
      completedAt: parseResult.data.completed ? new Date() : prev.completedAt,
    };

    user.onboarding = next;
    await user.save();

    return reply.send({
      success: true,
      data: {
        onboarding: {
          completed: next.completed,
          skipped: next.skipped,
          needsWelcomeWizard: next.needsWelcomeWizard,
          quickStartDismissed: next.quickStartDismissed,
          ...(next.completedAt ? { completedAt: new Date(next.completedAt).toISOString() } : {}),
        },
      },
    });
  });
};
