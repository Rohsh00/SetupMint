import mongoose, { Document, Schema } from 'mongoose';
import {
  DEFAULT_DISCIPLINE_CHALLENGE_CONFIG,
  DISCIPLINE_CHALLENGE_TEMPLATES,
  DisciplineAccountMode,
  DisciplineChallengeStatus,
  IDisciplineChallengeConfig,
  IDisciplineChallengeScopeFilters,
  IDisciplineCustomRule,
  IDisciplinePrepItem,
  IDisciplineRuleOverride,
} from '@tradevault/shared';

export interface IDisciplineChallengeDoc extends Document {
  userId: mongoose.Types.ObjectId;
  title: string;
  cycleNumber: number;
  status: DisciplineChallengeStatus;
  accountMode: DisciplineAccountMode;
  accountScope: string;
  accountId?: mongoose.Types.ObjectId | null;
  accountIds: mongoose.Types.ObjectId[];
  excludeDemoAccounts: boolean;
  filters: IDisciplineChallengeScopeFilters;
  includedTradeIds: mongoose.Types.ObjectId[];
  excludedTradeIds: mongoose.Types.ObjectId[];
  targetTrades: number | null;
  rules: IDisciplineCustomRule[];
  prepChecklist: IDisciplinePrepItem[];
  config: IDisciplineChallengeConfig;
  manualOverrides: IDisciplineRuleOverride[];
  startedAt?: Date;
  completedAt?: Date;
  completionNotes?: string;
  nextCycleFocusRule?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CustomRuleSchema = new Schema(
  {
    id: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: {
      type: String,
      enum: ['PLAN', 'RISK', 'PSYCHOLOGY', 'EXECUTION', 'REVIEW', 'CUSTOM'],
      default: 'CUSTOM',
    },
    severity: {
      type: String,
      enum: ['CRITICAL', 'STANDARD'],
      default: 'STANDARD',
    },
    active: { type: Boolean, default: true },
    evaluatorType: {
      type: String,
      enum: [
        'PREDEFINED_PLAN',
        'POSITION_SIZE_CAP',
        'NO_POST_LOSS_RISK_INCREASE',
        'NO_CHASING_ENTRY',
        'MAX_DAILY_TRADES',
        'NO_POST_PROFIT_OVERTRADING',
        'MIN_RISK_REWARD',
        'PRETRADE_CHECKLIST_CLEARED',
        'EMOTIONAL_STATE_LOGGED',
        'TRADE_REVIEWED',
        'MANUAL',
      ],
      default: 'MANUAL',
    },
    params: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false }
);

const PrepItemSchema = new Schema(
  {
    id: { type: String, required: true, trim: true },
    key: { type: String, trim: true },
    label: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    checked: { type: Boolean, default: false },
    checkedAt: { type: String },
  },
  { _id: false }
);

const RuleOverrideSchema = new Schema(
  {
    tradeId: { type: String, required: true },
    ruleKey: { type: String, required: true, trim: true },
    status: { type: String, enum: ['PASS', 'FAIL'], required: true },
    note: { type: String, trim: true },
    updatedAt: { type: String, required: true },
  },
  { _id: false }
);

const DisciplineChallengeSchema = new Schema<IDisciplineChallengeDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      default: '20-Trade Challenge',
    },
    cycleNumber: {
      type: Number,
      required: true,
      default: 1,
    },
    status: {
      type: String,
      enum: ['PREPARING', 'ACTIVE', 'COMPLETED', 'ARCHIVED'],
      default: 'PREPARING',
      index: true,
    },
    accountMode: {
      type: String,
      enum: ['ALL', 'SINGLE', 'MULTI'],
      default: 'ALL',
    },
    accountScope: {
      type: String,
      default: 'ALL',
      trim: true,
    },
    accountId: {
      type: Schema.Types.ObjectId,
      ref: 'TradingAccount',
      default: null,
      index: true,
    },
    accountIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'TradingAccount' }],
      default: [],
      index: true,
    },
    excludeDemoAccounts: {
      type: Boolean,
      default: true,
    },
    filters: {
      symbols: { type: [String], default: [] },
      strategyIds: { type: [String], default: [] },
      sessions: { type: [String], default: [] },
    },
    includedTradeIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Trade' }],
      default: [],
    },
    excludedTradeIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Trade' }],
      default: [],
    },
    targetTrades: {
      type: Number,
      default: 20,
      min: 1,
      max: 500,
    },
    rules: {
      type: [CustomRuleSchema],
      default: () =>
        DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE.rules.map((r) => ({
          ...r,
          params: { ...(r.params || {}) },
        })),
    },
    prepChecklist: {
      type: [PrepItemSchema],
      default: () =>
        DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE.prepChecklist.map((p) => ({
          id: p.id,
          key: p.id,
          label: p.label,
          description: p.description,
          checked: false,
        })),
    },
    config: {
      maxRiskPerTradePercent: {
        type: Number,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxRiskPerTradePercent,
      },
      maxDailyTrades: {
        type: Number,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxDailyTrades,
      },
      postProfitCooldownMinutes: {
        type: Number,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.postProfitCooldownMinutes,
      },
      maxDailyWinsBeforePause: {
        type: Number,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.maxDailyWinsBeforePause,
      },
      requireTargetPlan: {
        type: Boolean,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireTargetPlan,
      },
      requireEmotionalState: {
        type: Boolean,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireEmotionalState,
      },
      requireExplicitReview: {
        type: Boolean,
        default: DEFAULT_DISCIPLINE_CHALLENGE_CONFIG.requireExplicitReview,
      },
    },
    manualOverrides: {
      type: [RuleOverrideSchema],
      default: [],
    },
    startedAt: { type: Date },
    completedAt: { type: Date },
    completionNotes: { type: String, trim: true },
    nextCycleFocusRule: { type: String, trim: true },
  },
  { timestamps: true }
);

DisciplineChallengeSchema.index({ userId: 1, status: 1, createdAt: -1 });
DisciplineChallengeSchema.index({ userId: 1, cycleNumber: -1 });

export const DisciplineChallenge =
  mongoose.models.DisciplineChallenge ||
  mongoose.model<IDisciplineChallengeDoc>('DisciplineChallenge', DisciplineChallengeSchema);
