import { z } from 'zod';
import { isValidCalendarDate } from './date-range.js';
import type { IPreTradeChecklistSnapshot } from './types.js';

export const registerSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  name: z.string().min(2, 'Name must be at least 2 characters long'),
  baseCurrency: z.string().optional(),
  accountPreset: z.enum(['FOREX_CFD', 'INDIA_EQUITIES_FNO', 'PROP_FIRM', 'CUSTOM']).optional(),
  acceptedTerms: z.boolean().optional(),
});

export const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordRequestSchema = z.object({
  email: z.string().email('Invalid email address'),
});
export type ForgotPasswordRequestInput = z.infer<typeof forgotPasswordRequestSchema>;

export const forgotPasswordConfirmSchema = z.object({
  email: z.string().email('Invalid email address'),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be a 6-digit number'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters long'),
});
export type ForgotPasswordConfirmInput = z.infer<typeof forgotPasswordConfirmSchema>;

// Backwards-compatible export — strictly requires verified 6-digit OTP
export const forgotPasswordSchema = forgotPasswordConfirmSchema;
export type ForgotPasswordInput = ForgotPasswordConfirmInput;

export const accountScopeSchema = z.object({
  mode: z.enum(['ALL', 'ACCOUNT', 'TYPE', 'PROP_FIRM']).default('ALL'),
  accountId: z.string().optional(),
  accountType: z.string().optional(),
  firmKey: z.string().optional(),
  includeArchived: z.boolean().optional().default(false),
});
export type AccountScopeInput = z.infer<typeof accountScopeSchema>;

export const propFirmPhaseRuleSchema = z.object({
  phase: z.string().min(1),
  name: z.string().optional(),
  profitTargetPct: z.number().nonnegative().optional(),
  minTradingDays: z.number().int().nonnegative().optional(),
  maxCalendarDays: z.number().int().positive().optional(),
});

export const propFirmDailyLossRuleSchema = z.object({
  limitPct: z.number().positive(),
  basis: z.enum([
    'START_OF_DAY_BALANCE',
    'START_OF_DAY_EQUITY',
    'HIGHER_OF_BALANCE_EQUITY',
    'PREVIOUS_EOD_EQUITY',
  ]),
  resetTimezone: z.string().default('UTC'),
  resetTime: z.string().default('00:00'),
  includesFloating: z.boolean().default(true),
});

export const propFirmMaxLossRuleSchema = z.object({
  type: z.enum([
    'STATIC',
    'TRAILING_INTRADAY',
    'TRAILING_EOD',
    'TRAILING_UNTIL_BREAKEVEN_THEN_LOCK',
    'STATIC_FROM_INITIAL',
    'TRAILING_INTRADAY_HIGH',
  ]),
  limitPct: z.number().positive(),
  floorLockRule: z.enum(['INITIAL_BALANCE', 'BREAKEVEN', 'TRAILS_ALWAYS']).optional(),
});

export const propFirmConsistencyRuleSchema = z.object({
  type: z.enum(['BEST_DAY_PCT_OF_TOTAL', 'NONE']),
  maxPct: z.number().positive().optional(),
});

export const propFirmPayoutRulesSchema = z.object({
  minDays: z.number().int().nonnegative().optional(),
  minProfit: z.number().nonnegative().optional(),
  firstPayoutDays: z.number().int().positive().optional(),
});

export const propFirmRuleSetSchema = z.object({
  firmKey: z.string().min(1),
  planKey: z.string().min(1),
  displayName: z.string().min(1),
  currency: z.string().default('USD'),
  accountSize: z.number().positive(),
  phases: z.array(propFirmPhaseRuleSchema).min(1),
  dailyLoss: propFirmDailyLossRuleSchema.optional(),
  maxLoss: propFirmMaxLossRuleSchema.optional(),
  consistencyRule: propFirmConsistencyRuleSchema.optional(),
  holdOvernight: z.boolean().optional(),
  holdWeekend: z.boolean().optional(),
  newsTradingRestriction: z.boolean().optional(),
  newsWindowMinutes: z.number().int().nonnegative().optional(),
  maxLotsOrContracts: z.number().positive().optional(),
  mandatoryStopLoss: z.boolean().optional(),
  maxRiskPerTradePct: z.number().positive().optional(),
  copyTradingAllowed: z.boolean().optional(),
  profitSplit: z.number().nonnegative().max(100).optional(),
  payoutRules: propFirmPayoutRulesSchema.optional(),
  rulesVerifiedAt: z.string().optional(),
  sourceUrl: z.string().optional(),
});

export const propFirmAccountDataSchema = z.object({
  firmKey: z.string().min(1),
  planKey: z.string().min(1),
  phase: z.string().default('PHASE_1'),
  ruleSetOverrides: z.record(z.any()).optional(),
  phaseStartedAt: z.string().optional(),
  startingBalance: z.number().positive().optional(),
  status: z.enum(['ACTIVE', 'PASSED', 'FAILED']).default('ACTIVE'),
  breachedAt: z.string().optional(),
  breachedRule: z.string().optional(),
  breachReason: z.string().optional(),
});

export const propFirmConfigSchema = z.object({
  enabled: z.boolean().default(true),
  firm: z.enum(['THE5ERS', 'FTMO', 'FUNDED_NEXT', 'APEX', 'TOPSTEP', 'CUSTOM']).default('THE5ERS'),
  planName: z.string().min(1, 'Plan name is required'),
  phase: z.enum(['PHASE_1', 'PHASE_2', 'FUNDED']).default('PHASE_1'),
  initialBalance: z.number().positive('Initial balance must be positive'),
  targetProfitPercent: z.number().nonnegative(),
  dailyLossLimitPercent: z.number().positive(),
  dailyLossReference: z.enum(['MAX_BALANCE_EQUITY_EOD', 'STARTING_BALANCE', 'STARTING_EQUITY']).default('MAX_BALANCE_EQUITY_EOD'),
  maxLossLimitPercent: z.number().positive(),
  maxLossType: z.enum(['STATIC_FROM_INITIAL', 'TRAILING_EOD', 'TRAILING_INTRADAY_HIGH']).default('STATIC_FROM_INITIAL'),
  maxLossFloor: z.number().optional(),
  minTradingDays: z.number().optional().default(0),
  newsTradingAllowed: z.boolean().optional().default(true),
  weekendHoldingAllowed: z.boolean().optional().default(true),
  currentPhaseStartedAt: z.string().optional(),
  status: z.enum(['ACTIVE', 'PASSED', 'BREACHED']).optional().default('ACTIVE'),
});

export const tradingAccountCapabilitiesSchema = z.object({
  canPlaceOrders: z.boolean().default(false),
  canModifyStopLoss: z.boolean().default(false),
  canExitPositions: z.boolean().default(false),
  canScaleLadder: z.boolean().default(false),
  canAutoExecute: z.boolean().default(false),
  canSyncFunds: z.boolean().default(false),
  canFetchHistory: z.boolean().default(false),
  canStreamQuotes: z.boolean().default(false),
});

export const accountRiskRulesSchema = z.object({
  maxDailyLoss: z.number().optional(),
  maxRiskPerTradePercent: z.number().optional(),
  maxOpenTrades: z.number().optional(),
  maxDailyTrades: z.number().optional(),
  lotCap: z.number().optional(),
  maxLoss: z.number().optional(),
  prohibitNewsTrading: z.boolean().optional(),
  prohibitWeekendHolding: z.boolean().optional(),
  requireStopLoss: z.boolean().optional(),
});

export const tradingAccountProfileSchema = z.object({
  marketRegion: z.enum(['IN', 'US', 'EU', 'GLOBAL']).default('GLOBAL'),
  baseCurrency: z.string().min(1, 'Base currency is required'),
  timezone: z.string().min(1, 'Timezone is required'),
  feeModelKey: z.enum(['INDIA_STATUTORY', 'FOREX_COMMISSION', 'NONE', 'CUSTOM']).default('NONE'),
  executionAdapterKey: z.enum(['FYERS', 'ELEFIN_MT5', 'PROP_SIM', 'MANUAL']).default('MANUAL'),
  positionModel: z.enum(['NETTING_FIFO', 'HEDGING']).default('NETTING_FIFO'),
  sessionCalendarKey: z.enum(['NSE', 'MCX', 'FOREX_24_5', 'CRYPTO_24_7']).default('FOREX_24_5'),
  riskRules: accountRiskRulesSchema.optional(),
  capabilities: tradingAccountCapabilitiesSchema,
});

export const createAccountObjectSchema = z.object({
  name: z.string().min(1, 'Account name is required'),
  broker: z.string().min(1, 'Broker name is required'),
  accountNumber: z.string().optional(),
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
  baseCurrency: z.string().min(1, 'Base currency is required'),
  currency: z.string().optional(),
  initialBalance: z.number().nonnegative('Initial balance cannot be negative'),
  profile: tradingAccountProfileSchema.optional(),
  riskRules: z
    .object({
      maxDailyLoss: z.number().optional(),
      maxRiskPerTradePercent: z.number().optional(),
      maxOpenTrades: z.number().optional(),
    })
    .optional(),
  propFirmConfig: propFirmConfigSchema.optional(),
  propFirm: propFirmAccountDataSchema.optional(),
  notes: z.string().optional(),
});

export const createAccountSchema = z.preprocess(
  (val: any) => {
    if (val && typeof val === 'object') {
      if (!val.baseCurrency && val.currency) {
        return { ...val, baseCurrency: val.currency };
      }
    }
    return val;
  },
  createAccountObjectSchema
);

export const updateAccountSchema = z.preprocess(
  (val: any) => {
    if (val && typeof val === 'object') {
      if (!val.baseCurrency && val.currency) {
        return { ...val, baseCurrency: val.currency };
      }
    }
    return val;
  },
  createAccountObjectSchema.partial()
);

export const accountTransactionSourceSchema = z.enum([
  'MANUAL',
  'BROKER_LEDGER_IMPORT',
  'BROKER_SYNC',
]);

export const accountTransactionStatusSchema = z.enum([
  'CONFIRMED',
  'PENDING_REVIEW',
  'REJECTED',
]);

export const brokerImportKindSchema = z.enum(['TRADES', 'CASH_FLOWS']);

export const accountTransactionSchema = z
  .object({
    accountId: z.string().min(1, 'Account is required'),
    type: z.enum(['DEPOSIT', 'WITHDRAWAL', 'TRANSFER', 'ADJUSTMENT']),
    amount: z.number().refine((value) => value !== 0, 'Amount must not be zero'),
    currency: z.string().min(1, 'Currency is required'),
    date: z.string().min(1, 'Date is required'),
    notes: z.string().optional(),
    source: accountTransactionSourceSchema.optional(),
    status: accountTransactionStatusSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type !== 'ADJUSTMENT' && value.amount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'Amount must be positive for deposits, withdrawals, and transfers',
      });
    }
  });

export const ledgerImportRowSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  type: z.enum(['DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT', 'IGNORE']),
  amount: z.number().refine((value) => value !== 0, 'Amount must not be zero'),
  description: z.string().optional(),
  runningBalance: z.number().optional(),
  externalType: z.string().optional(),
});

export const ledgerImportCommitSchema = z.object({
  accountId: z.string().min(1, 'Account is required'),
  importKind: z.literal('CASH_FLOWS'),
  rows: z.array(ledgerImportRowSchema).min(1, 'At least one row is required'),
  broker: z.string().optional(),
  saveMapping: z.boolean().optional(),
  mapping: z.record(z.string()).optional(),
});

export const createInstrumentSchema = z.object({
  symbol: z.string().min(1, 'Symbol is required').transform((s) => s.toUpperCase().trim()),
  displayName: z.string().min(1, 'Display name is required'),
  assetClass: z.enum(['EQUITY', 'FUTURES', 'OPTIONS', 'COMMODITY', 'FOREX', 'CRYPTO', 'INDEX']),
  exchange: z.string().min(1, 'Exchange is required'),
  marketSegment: z.enum([
    'NSE_EQ',
    'NSE_FNO',
    'BSE_EQ',
    'BSE_FNO',
    'MCX',
    'FOREX',
    'CRYPTO',
    'US_EQUITY',
    'CME',
    'OTHER',
  ]),
  quoteCurrency: z.string().default('USD'),
  contractMultiplier: z.number().positive('Contract multiplier must be positive').default(1),
  lotSize: z.number().positive('Lot size must be positive').default(1),
  tickSize: z.number().positive('Tick size must be positive').default(0.05),
  quantityIncrement: z.number().positive('Quantity increment must be positive').default(1),
  pricePrecision: z.number().int().nonnegative().default(2),
  isActive: z.boolean().default(true),
  source: z.enum(['AUTO', 'CUSTOM']).default('CUSTOM'),
  needsReview: z.boolean().default(false),
  expiryDate: z.string().optional(),
  optionType: z.enum(['CALL', 'PUT']).optional(),
  strikePrice: z.number().optional(),
  description: z.string().optional(),
});

export const strategyVariantExpectedSchema = z
  .object({
    direction: z.enum(['LONG', 'SHORT']).optional(),
    liquiditySide: z.enum(['SELL_SIDE', 'BUY_SIDE', 'NONE']).optional(),
    patternType: z.enum(['EQUAL_LOWS', 'EQUAL_HIGHS', 'W', 'M', 'OTHER']).optional(),
    secondLegStatus: z.enum(['SWEPT', 'UNSWEPT', 'NOT_APPLICABLE']).optional(),
    momentumRelation: z.enum(['WITH_HTF', 'AGAINST_HTF', 'UNKNOWN']).optional(),
  })
  .passthrough();

export const strategyVariantSchema = z.object({
  key: z
    .string()
    .min(1, 'Variant key is required')
    .max(60, 'Variant key must be under 60 characters')
    .transform((val) => val.trim().toUpperCase()),
  name: z.string().min(1, 'Variant name is required'),
  description: z.string().default(''),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  expected: strategyVariantExpectedSchema.optional().default({}),
  entryRules: z.array(z.string()).optional(),
  stopLossRules: z.array(z.string()).optional(),
  targetRules: z.array(z.string()).optional(),
  invalidationCriteria: z.array(z.string()).optional(),
  checklist: z.array(z.string()).optional(),
  minRiskReward: z.number().nonnegative().nullable().optional(),
});

export const createStrategySchema = z.object({
  name: z.string().min(1, 'Strategy name is required'),
  description: z.string().default(''),
  assetClasses: z.array(z.string()).default([]),
  timeframes: z.array(z.string()).default([]),
  entryRules: z.array(z.string()).default([]),
  stopLossRules: z.array(z.string()).default([]),
  targetRules: z.array(z.string()).default([]),
  invalidationCriteria: z.array(z.string()).default([]),
  checklist: z.array(z.string()).default([]),
  minRiskReward: z.number().nonnegative().default(1.5),
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
  isActive: z.boolean().default(true),
  variants: z
    .array(strategyVariantSchema)
    .max(12, 'Maximum of 12 variants allowed per strategy')
    .default([])
    .refine(
      (variants) => {
        const keys = variants.map((v) => v.key);
        return new Set(keys).size === keys.length;
      },
      { message: 'Variant keys must be unique within a strategy' }
    ),
});
export const updateStrategySchema = createStrategySchema.partial();
export type CreateStrategyInput = z.infer<typeof createStrategySchema>;
export type UpdateStrategyInput = z.infer<typeof updateStrategySchema>;


const emptyStringToUndefined = (val: unknown) =>
  val === null || (typeof val === 'string' && val.trim() === '') ? undefined : val;

const optionalNumber = (val: unknown) => {
  if (val === '' || val === null || val === undefined) return undefined;
  if (typeof val === 'number' && Number.isNaN(val)) return undefined;
  return typeof val === 'string' ? Number(val) : val;
};

export function isValidPreTradeChecklistSnapshot(val: unknown): val is IPreTradeChecklistSnapshot {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.scorePercent === 'number' &&
    Number.isFinite(obj.scorePercent) &&
    typeof obj.totalCount === 'number' &&
    Number.isFinite(obj.totalCount)
  );
}

export function sanitizePreTradeChecklistSnapshot<T = IPreTradeChecklistSnapshot>(val: unknown): T | undefined {
  if (!val || typeof val !== 'object') return undefined;
  const plain =
    typeof (val as any).toObject === 'function' ? (val as any).toObject() : (val as Record<string, unknown>);
  if (!isValidPreTradeChecklistSnapshot(plain)) return undefined;
  return plain as T;
}

const emptyChecklistShellToUndefined = (val: unknown) => {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const hasCoreFields =
      obj.scorePercent !== undefined ||
      obj.totalCount !== undefined ||
      obj.checkedCount !== undefined ||
      obj.requiredCount !== undefined ||
      obj.requiredPassedCount !== undefined ||
      obj.passedAllRequired !== undefined ||
      obj.completedAt !== undefined ||
      (Array.isArray(obj.items) && obj.items.length > 0);
    if (!hasCoreFields) return undefined;
  }
  return val;
};

export const tradeFillSchema = z.object({
  fillId: z.string(),
  type: z.enum(['ENTRY', 'EXIT']),
  price: z.number().positive('Price must be greater than zero'),
  quantity: z.number().positive('Quantity must be greater than zero'),
  timestamp: z.string().min(1, 'Fill timestamp is required'),
  fee: z.preprocess((val) => (val === '' || Number.isNaN(val) || val === undefined ? 0 : Number(val)), z.number().nonnegative().default(0)),
  brokerage: z.preprocess((val) => (val === '' || Number.isNaN(val) || val === undefined ? 0 : Number(val)), z.number().nonnegative().default(0)),
  exchangeFee: z.preprocess((val) => (val === '' || Number.isNaN(val) || val === undefined ? 0 : Number(val)), z.number().nonnegative().default(0)),
  taxes: z.preprocess((val) => (val === '' || Number.isNaN(val) || val === undefined ? 0 : Number(val)), z.number().nonnegative().default(0)),
  notes: z.preprocess((val) => (val === null || val === undefined ? '' : String(val)), z.string().default('')),
});

export const simpleExecutionSchema = z.object({
  entryPrice: z.number().positive('Entry price must be positive'),
  exitPrice: z.preprocess(optionalNumber, z.number().positive('Exit price must be positive').optional()),
  quantity: z.number().positive('Quantity must be positive'),
  contractMultiplier: z.number().positive().default(1),
  brokerage: z.number().nonnegative().default(0),
  exchangeFees: z.number().nonnegative().default(0),
  regulatoryFees: z.number().nonnegative().default(0),
  taxes: z.number().nonnegative().default(0),
  otherFees: z.number().nonnegative().default(0),
  explicitAdjustments: z.number().default(0),
  adjustmentsReason: z.preprocess(emptyStringToUndefined, z.string().optional()),
  spreadPoints: z.preprocess(optionalNumber, z.number().nonnegative().optional()),
  spreadCost: z.preprocess(optionalNumber, z.number().nonnegative().optional()),
});

const sanitizeDateParam = (val: unknown) => {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    if (trimmed.includes('T')) {
      const part = trimmed.split('T')[0];
      if (/^\d{4}-\d{2}-\d{2}$/.test(part)) return part;
    }
    return trimmed;
  }
  return val;
};

export const emotionEnum = z.enum([
  'CALM',
  'CONFIDENT',
  'DISCIPLINED',
  'PATIENT',
  'FOCUSED',
  'RELIEVED',
  'NEUTRAL',
  'BORED',
  'HESITANT',
  'DOUBTFUL_OF_LEVEL',
  'ANXIOUS',
  'FEARFUL',
  'GREEDY',
  'EUPHORIC',
  'FRUSTRATED',
  'IMPATIENT',
  'FOMO',
  'OVERCONFIDENT',
  'STRESSED',
  'TILTED',
  'REVENGEFUL',
  'REGRETFUL',
  'FEAR_OF_STOP_HUNT',
]);

export const tradeSetupSchema = z.object({
  variantKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
  variantStatus: z.enum(['CLASSIFIED', 'UNCLASSIFIED', 'NOT_APPLICABLE']).default('UNCLASSIFIED'),
  alsoMatches: z.array(z.string()).default([]),
  htfBias: z.preprocess(emptyStringToUndefined, z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']).optional()),
  executionTimeframe: z.preprocess(emptyStringToUndefined, z.string().optional()),
  liquiditySide: z.preprocess(emptyStringToUndefined, z.enum(['SELL_SIDE', 'BUY_SIDE', 'NONE']).optional()),
  patternType: z.preprocess(emptyStringToUndefined, z.enum(['EQUAL_LOWS', 'EQUAL_HIGHS', 'W', 'M', 'OTHER']).optional()),
  secondLegStatus: z.preprocess(emptyStringToUndefined, z.enum(['SWEPT', 'UNSWEPT', 'NOT_APPLICABLE']).optional()),
  liquidityLevel: z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : Number(val)),
    z.number().optional()
  ),
  sweepExtreme: z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : Number(val)),
    z.number().optional()
  ),
  entryModel: z.preprocess(emptyStringToUndefined, z.enum(['CONFIRMATION_CANDLE', 'RETEST', 'OTHER']).optional()),
});
export type TradeSetupInput = z.infer<typeof tradeSetupSchema>;

export const createTradeSchema = z.object({
  accountId: z.string().min(1, 'Trading account is required'),
  symbol: z.string().min(1, 'Symbol is required').transform((s) => s.toUpperCase().trim()),
  instrumentId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  instrumentName: z.preprocess(emptyStringToUndefined, z.string().optional()),
  underlying: z.preprocess(emptyStringToUndefined, z.string().optional()),
  optionType: z.preprocess(emptyStringToUndefined, z.enum(['CALL', 'PUT']).optional()),
  strikePrice: z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : Number(val)),
    z.number().optional()
  ),
  expiryDate: z.preprocess(emptyStringToUndefined, z.string().optional()),
  assetClass: z.enum(['EQUITY', 'FUTURES', 'OPTIONS', 'COMMODITY', 'FOREX', 'CRYPTO', 'INDEX']),
  exchange: z.string().min(1, 'Exchange is required'),
  marketSegment: z.enum([
    'NSE_EQ',
    'NSE_FNO',
    'BSE_EQ',
    'BSE_FNO',
    'MCX',
    'FOREX',
    'CRYPTO',
    'US_EQUITY',
    'CME',
    'OTHER',
  ]),
  currency: z.string().min(1, 'Currency is required').optional(),
  direction: z.enum(['LONG', 'SHORT']),
  status: z.enum(['PLANNED', 'OPEN', 'CLOSED', 'CANCELLED']).default('CLOSED'),
  strategyId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  strategyName: z.preprocess(emptyStringToUndefined, z.string().optional()),
  tags: z.array(z.string()).default([]),
  tradeDate: z.string().min(1, 'Trade date is required'),
  timeZone: z.string().optional(),
  entryTime: z.string().min(1, 'Entry time is required'),
  exitTime: z.preprocess(emptyStringToUndefined, z.string().optional()),
  session: z.preprocess(
    emptyStringToUndefined,
    z.enum(['NSE_REGULAR', 'MCX_EVENING', 'ASIA', 'LONDON', 'NEW_YORK', 'OFF_HOURS']).optional()
  ),
  tradeTitle: z.preprocess(emptyStringToUndefined, z.string().optional()),
  externalBrokerOrderRef: z.preprocess(emptyStringToUndefined, z.string().optional()),
  templateId: z.preprocess(emptyStringToUndefined, z.string().optional()),

  executionMode: z.enum(['SIMPLE', 'ADVANCED']).default('SIMPLE'),
  simpleExecution: simpleExecutionSchema.optional(),
  fills: z.array(tradeFillSchema).default([]),

  risk: z
    .object({
      plannedEntryPrice: z.preprocess(optionalNumber, z.number().optional()),
      initialStopLoss: z.preprocess(optionalNumber, z.number().optional()),
      initialStopSource: z.preprocess(
        emptyStringToUndefined,
        z.enum(['MANUAL', 'TEMPLATE', 'BROKER_ORDERBOOK', 'AUTO_SL']).optional()
      ),
      slReviewReason: z.preprocess(emptyStringToUndefined, z.string().optional()),
      slReviewCandidates: z.array(z.any()).optional(),
      plannedTarget: z.preprocess(optionalNumber, z.number().optional()),
      riskBudgetAmount: z.preprocess(optionalNumber, z.number().optional()),
      riskPercentage: z.preprocess(optionalNumber, z.number().optional()),
      suggestedQuantity: z.preprocess(optionalNumber, z.number().optional()),
      actualQuantity: z.preprocess(optionalNumber, z.number().optional()),
      estimatedRiskAmount: z.preprocess(optionalNumber, z.number().optional()),
      riskAsPercentOfEquity: z.preprocess(optionalNumber, z.number().optional()),
      plannedRewardRiskRatio: z.preprocess(optionalNumber, z.number().optional()),
      realizedRMultiple: z.preprocess(optionalNumber, z.number().optional()),
      riskRuleViolations: z.array(z.string()).default([]),
    })
    .default({ riskRuleViolations: [] }),

  thesis: z
    .object({
      preMarketBias: z.preprocess(emptyStringToUndefined, z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']).optional()),
      marketStructure: z.preprocess(
        emptyStringToUndefined,
        z.enum(['TRENDING_UP', 'TRENDING_DOWN', 'RANGING', 'VOLATILE']).optional()
      ),
      entryRationale: z.preprocess(emptyStringToUndefined, z.string().optional()),
      entryConfirmation: z.preprocess(emptyStringToUndefined, z.string().optional()),
      stopLossRationale: z.preprocess(emptyStringToUndefined, z.string().optional()),
      targetRationale: z.preprocess(emptyStringToUndefined, z.string().optional()),
      exitRationale: z.preprocess(emptyStringToUndefined, z.string().optional()),
      invalidationConditions: z.preprocess(emptyStringToUndefined, z.string().optional()),
      higherTimeframeContext: z.preprocess(emptyStringToUndefined, z.string().optional()),
      confluences: z.array(z.any()).default([]),
      customTechnicalLabels: z.array(z.string()).default([]),
    })
    .default({ confluences: [], customTechnicalLabels: [] }),

  psychology: z
    .object({
      emotionBefore: z.preprocess(emptyStringToUndefined, emotionEnum.optional()),
      emotionDuring: z.preprocess(emptyStringToUndefined, emotionEnum.optional()),
      emotionAfter: z.preprocess(emptyStringToUndefined, emotionEnum.optional()),
      confidenceScore: z.preprocess(optionalNumber, z.number().int().min(1).max(5).optional()),
      disciplineScore: z.number().int().min(1).max(5).default(4),
      checklistCompleted: z.boolean().default(true),
      rulesFollowed: z.boolean().default(true),
      mistakes: z.array(z.any()).default([]),
      revengeTrading: z.boolean().default(false),
      overtrading: z.boolean().default(false),
      prematureExit: z.boolean().default(false),
      stopLossMoved: z.boolean().default(false),
      positionSizeViolation: z.boolean().default(false),
      lessonsLearned: z.preprocess(emptyStringToUndefined, z.string().optional()),
      notes: z.preprocess(emptyStringToUndefined, z.string().optional()),
    })
    .default({
      disciplineScore: 4,
      checklistCompleted: true,
      rulesFollowed: true,
      mistakes: [],
      revengeTrading: false,
      overtrading: false,
      prematureExit: false,
      stopLossMoved: false,
      positionSizeViolation: false,
    }),

  setup: tradeSetupSchema.optional(),
  preTradeChecklist: z.preprocess(
    emptyChecklistShellToUndefined,
    z
      .object({
        completedAt: z.preprocess(
          (val) => (val instanceof Date ? val.toISOString() : emptyStringToUndefined(val)),
          z.string().optional()
        ),
        enforcementMode: z.enum(['OFF', 'ADVISORY', 'STRICT']).default('ADVISORY'),
        scorePercent: z.number().min(0).max(100),
        totalCount: z.number().int().min(0),
        checkedCount: z.number().int().min(0),
        requiredCount: z.number().int().min(0),
        requiredPassedCount: z.number().int().min(0),
        passedAllRequired: z.boolean(),
        overridden: z.boolean().default(false),
        overrideReason: z.preprocess(emptyStringToUndefined, z.string().max(300).optional()),
        strategyId: z.preprocess(emptyStringToUndefined, z.string().optional()),
        strategyName: z.preprocess(emptyStringToUndefined, z.string().optional()),
        variantKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
        items: z
          .array(
            z.object({
              id: z.preprocess(emptyStringToUndefined, z.string().optional()),
              label: z.string(),
              source: z.enum(['AUTO_GUARD', 'GLOBAL', 'STRATEGY']),
              required: z.boolean(),
              checked: z.boolean(),
              category: z.preprocess(
                emptyStringToUndefined,
                z.enum(['STRUCTURE', 'RISK', 'PSYCHOLOGY', 'EXECUTION']).optional()
              ),
              autoStatus: z.preprocess(emptyStringToUndefined, z.enum(['PASS', 'WARN', 'FAIL']).optional()),
              detail: z.preprocess(emptyStringToUndefined, z.string().optional()),
            })
          )
          .default([]),
      })
      .optional()
  ),
  customLadderRules: z.record(z.string(), z.any()).optional(),
  screenshotIds: z.array(z.string()).default([]),
  preTradeVoiceNoteIds: z.array(z.string()).optional(),
});

export const updateTradeSchema = createTradeSchema.partial().extend({
  simpleExecution: simpleExecutionSchema.partial().optional(),
});
export type UpdateTradeInput = z.infer<typeof updateTradeSchema>;

const tradeDateRangeRefinement = (data: { startDate?: string; endDate?: string }) => {
  if (data.startDate && data.endDate) {
    return data.startDate <= data.endDate;
  }
  return true;
};

export const tradeFilterQueryBaseSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
  search: z.preprocess(emptyStringToUndefined, z.string().optional()),
  accountId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  account: z.preprocess(emptyStringToUndefined, z.string().optional()),
  scope: z.preprocess(emptyStringToUndefined, z.enum(['ALL', 'ACCOUNT', 'TYPE', 'PROP_FIRM']).optional()),
  mode: z.preprocess(emptyStringToUndefined, z.enum(['ALL', 'ACCOUNT', 'TYPE', 'PROP_FIRM']).optional()),
  firmKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
  firm: z.preprocess(emptyStringToUndefined, z.string().optional()),
  accountType: z.preprocess(emptyStringToUndefined, z.string().optional()),
  type: z.preprocess(emptyStringToUndefined, z.string().optional()),
  includeArchived: z.preprocess((v) => v === 'true' || v === true, z.boolean().optional()),
  accountIds: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()) : v),
    z.array(z.string()).optional()
  ),
  symbol: z.preprocess(emptyStringToUndefined, z.string().optional()),
  assetClass: z.preprocess(emptyStringToUndefined, z.string().optional()),
  direction: z.preprocess(emptyStringToUndefined, z.enum(['LONG', 'SHORT']).optional()),
  status: z.preprocess(emptyStringToUndefined, z.enum(['PLANNED', 'OPEN', 'CLOSED', 'CANCELLED']).optional()),
  outcome: z.preprocess(emptyStringToUndefined, z.enum(['WIN', 'LOSS', 'BREAKEVEN', 'OPEN', 'CANCELLED']).optional()),
  strategyId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  templateId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  session: z.preprocess(emptyStringToUndefined, z.string().optional()),
  startDate: z.preprocess(
    sanitizeDateParam,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid startDate format (expected YYYY-MM-DD)')
      .refine(isValidCalendarDate, 'Invalid calendar startDate')
      .optional()
  ),
  endDate: z.preprocess(
    sanitizeDateParam,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid endDate format (expected YYYY-MM-DD)')
      .refine(isValidCalendarDate, 'Invalid calendar endDate')
      .optional()
  ),
  tags: z.preprocess(emptyStringToUndefined, z.string().optional()), // Comma-separated
  hasVoiceNotes: z.preprocess((v) => (v === 'true' || v === true ? true : v === 'false' || v === false ? false : undefined), z.boolean().optional()),
  variantKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
  variantStatus: z.preprocess(emptyStringToUndefined, z.enum(['CLASSIFIED', 'UNCLASSIFIED', 'NOT_APPLICABLE']).optional()),
  entryModel: z.preprocess(emptyStringToUndefined, z.enum(['CONFIRMATION_CANDLE', 'RETEST', 'OTHER']).optional()),
  sortBy: z.string().default('tradeDate'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const tradeFilterQuerySchema = tradeFilterQueryBaseSchema.refine(
  tradeDateRangeRefinement,
  {
    message: 'startDate must be on or before endDate',
    path: ['startDate'],
  }
);
export type TradeFilterQuery = z.infer<typeof tradeFilterQueryBaseSchema>;

export const extendedTradeFilterBaseSchema = tradeFilterQueryBaseSchema.extend({
  date: z.preprocess(sanitizeDateParam, z.string().optional()),
  dateRange: z.preprocess(emptyStringToUndefined, z.string().optional()),
  weekday: z.preprocess(emptyStringToUndefined, z.string().optional()),
  emotion: z.preprocess(emptyStringToUndefined, z.string().optional()),
  mistakeTag: z.preprocess(emptyStringToUndefined, z.string().optional()),
  disciplineScore: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  netPnLMin: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  netPnLMax: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  mfeRMin: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  mfeRMax: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  maeRMin: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  maeRMax: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  holdingTimeMin: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  holdingTimeMax: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  excursionFlag: z.preprocess(emptyStringToUndefined, z.string().optional()),
  excursionFlags: z.preprocess(emptyStringToUndefined, z.union([z.string(), z.array(z.string())]).optional()),
  killZone: z.preprocess(emptyStringToUndefined, z.string().optional()),
  quantityMin: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
  quantityMax: z.preprocess(emptyStringToUndefined, z.coerce.number().optional()),
});

export const extendedTradeFilterSchema = extendedTradeFilterBaseSchema.refine(
  tradeDateRangeRefinement,
  {
    message: 'startDate must be on or before endDate',
    path: ['startDate'],
  }
);
export type ExtendedTradeFilter = z.infer<typeof extendedTradeFilterBaseSchema>;

export const drillDescriptorSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('TRADE'),
    tradeId: z.string().min(1, 'tradeId is required'),
    label: z.string().optional(),
    targetTradeId: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal('TRADES'),
    tradeIds: z.array(z.string()).min(1).max(200),
    label: z.string().optional(),
    targetTradeId: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal('FILTER'),
    filter: extendedTradeFilterBaseSchema.partial().refine(tradeDateRangeRefinement, {
      message: 'startDate must be on or before endDate',
      path: ['startDate'],
    }),
    label: z.string().optional().default('Filtered Trades'),
    metadata: z.record(z.any()).optional(),
    targetTradeId: z.string().nullable().optional(),
  }),
]);
export type DrillDescriptor = z.infer<typeof drillDescriptorSchema>;

export const drilldownRequestSchema = z.object({
  descriptor: drillDescriptorSchema,
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
  sortBy: z.string().default('tradeDate'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
export type DrilldownRequestInput = z.infer<typeof drilldownRequestSchema>;

export const bulkClassifySchema = z.object({
  tradeIds: z.array(z.string()).min(1, 'At least one trade ID is required'),
  strategyId: z.preprocess(emptyStringToUndefined, z.string().optional()),
  variantKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
  variantStatus: z.preprocess(emptyStringToUndefined, z.enum(['CLASSIFIED', 'UNCLASSIFIED', 'NOT_APPLICABLE']).optional()),
});
export type BulkClassifyInput = z.infer<typeof bulkClassifySchema>;

export const slRuleSchema = z.object({
  type: z.enum(['PERCENT', 'POINTS', 'PREMIUM_PERCENT', 'MANUAL']),
  value: z.number().optional(),
  manualHint: z.string().optional(),
});

export const createTradeTemplateSchema = z.object({
  name: z.string().min(1, 'Template name is required'),
  description: z.string().default(''),
  group: z
    .enum(['FNO', 'STOCKS', 'FOREX_GOLD', 'CRYPTO', 'MCX', 'PRICE_ACTION', 'CUSTOM'])
    .default('CUSTOM'),
  markets: z
    .array(z.enum(['EQUITY', 'FUTURES', 'OPTIONS', 'COMMODITY', 'FOREX', 'CRYPTO', 'INDEX']))
    .min(1, 'At least one market is required'),
  direction: z.enum(['LONG', 'SHORT']).optional(),
  strategyName: z.string().optional(),
  slRule: slRuleSchema,
  minRR: z.number().nonnegative().default(1.5),
  titlePattern: z.string().min(1, 'Title pattern is required'),
  tags: z.array(z.string()).default([]),
  confluences: z.array(z.string()).optional(),
  checklist: z.array(z.string()).optional(),
  timeWindow: z
    .object({
      start: z.string(),
      end: z.string(),
    })
    .optional(),
  expiryDayOnly: z.boolean().optional(),
  session: z.preprocess(
    emptyStringToUndefined,
    z.enum(['NSE_REGULAR', 'MCX_EVENING', 'ASIA', 'LONDON', 'NEW_YORK', 'OFF_HOURS']).optional()
  ),
  isFavorite: z.boolean().optional(),
  clonedFromId: z.string().optional(),
});

export const updateTradeTemplateSchema = createTradeTemplateSchema.partial();
export type CreateTradeTemplateInput = z.infer<typeof createTradeTemplateSchema>;
export type UpdateTradeTemplateInput = z.infer<typeof updateTradeTemplateSchema>;

export const aiCoachDebriefSchema = z.object({
  date: z.string(),
  verdict: z.string(),
  disciplineScore: z.number().min(1).max(5),
  summary: z.string(),
  strengths: z.array(z.string()),
  leaks: z.array(z.string()),
  ruleForTomorrow: z.string(),
  isAiGenerated: z.boolean(),
  modelUsed: z.string().optional(),
  generatedAt: z.string(),
}).passthrough();

export const dailyJournalSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  marketConditions: z.string().optional(),
  marketBias: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']).optional(),
  bestTradeId: z.string().nullable().optional(),
  worstTradeId: z.string().nullable().optional(),
  mistakes: z.array(z.string()).default([]),
  emotionalState: emotionEnum.optional(),
  disciplineRating: z.number().int().min(1).max(5).optional(),
  lessonsLearned: z.string().optional(),
  nextDayPlan: z.string().optional(),
  notes: z.string().optional(),
  aiDebrief: aiCoachDebriefSchema.optional(),
});

export const riskCalculatorQuerySchema = z.object({
  accountEquity: z.coerce.number().positive('Account equity must be positive'),
  riskPercent: z.coerce.number().positive().optional(),
  fixedRiskAmount: z.coerce.number().positive().optional(),
  entryPrice: z.coerce.number().positive('Entry price must be positive'),
  stopLossPrice: z.coerce.number().positive('Stop loss must be positive'),
  targetPrice: z.coerce.number().positive().optional(),
  direction: z.enum(['LONG', 'SHORT']),
  contractMultiplier: z.coerce.number().positive().default(1),
  lotSize: z.coerce.number().positive().default(1),
  tickSize: z.coerce.number().positive().default(0.05),
  quantityIncrement: z.coerce.number().positive().default(1),
  estimatedCosts: z.coerce.number().nonnegative().default(0),
});

export const riskSettingsSchema = z.object({
  maxDailyLoss: z.coerce.number().nonnegative().optional(),
  maxDailyTrades: z.coerce.number().int().positive().optional(),
  maxOpenTrades: z.coerce.number().int().positive().optional(),
  maxRiskPerTradePercent: z.coerce.number().positive().optional(),
  revengeTradingMinutes: z.coerce.number().int().positive().optional(),
});

export const excursionSettingsSchema = z.object({
  gaveBackMinMfeR: z.coerce.number().positive().optional(),
  gaveBackEfficiencyThreshold: z.coerce.number().min(0).max(1).optional(),
  earlyExitEfficiencyThreshold: z.coerce.number().min(0).max(1).optional(),
  stopTooTightReversalR: z.coerce.number().positive().optional(),
  stopTooTightCandleLookahead: z.coerce.number().int().positive().optional(),
  stopTooTightMaxBreachBufferR: z.coerce.number().nonnegative().optional(),
  entryQualityCandleCount: z.coerce.number().int().positive().optional(),
  postExitLookaheadMinutes: z.coerce.number().int().nonnegative().optional(),
  adaptiveLookahead: z.boolean().optional(),
  clampToSessionClose: z.boolean().optional(),
  optimalExitMinAdverseR: z.coerce.number().positive().optional(),
  optimalExitMaxRunBeyondR: z.coerce.number().nonnegative().optional(),
});

export const patternDetectionSettingsSchema = z.object({
  defaultHtf: z.string().optional(),
  defaultLtf: z.string().optional(),
  autoDetectOnImport: z.boolean().optional(),
  autoDetectMistakes: z.boolean().optional(),
  instrumentOverrides: z
    .array(
      z.object({
        symbol: z.string(),
        htf: z.string(),
        mtf: z.string().optional(),
        ltf: z.string(),
        timeframes: z.array(z.string()).optional(),
        preferredStrategyId: z.string().optional(),
        preferredStrategyName: z.string().optional(),
      })
    )
    .optional(),
  excursionSettings: excursionSettingsSchema.optional(),
});

export const watcherLayoutPresetSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  refreshIntervalSec: z.coerce.number().min(1).max(60),
  cardDensity: z.enum(['glance', 'standard', 'deep']),
  ladderViewMode: z.enum(['classic', 'vertical']),
  sortMode: z.enum(['urgency', 'entryTime']),
  scalperHotkeysEnabled: z.boolean(),
  isBuiltIn: z.boolean().optional(),
});

export const liveWatcherDisplaySettingsSchema = z.object({
  autoExpandCharts: z.boolean().optional(),
  showChartIndicators: z.boolean().optional(),
  showChartTradeLevels: z.boolean().optional(),
  showChartVolume: z.boolean().optional(),
  showPortfolioRiskBanner: z.boolean().optional(),
  showCostBreakdown: z.boolean().optional(),
  showSparklines: z.boolean().optional(),
  showScalingLadder: z.boolean().optional(),
  showGivebackMeter: z.boolean().optional(),
  showActionHints: z.boolean().optional(),
  showQuickActionButtons: z.boolean().optional(),
  showOptionsGreeks: z.boolean().optional(),
});

export const telegramForexPresetsSchema = z.object({
  goldDefaultLot: z.coerce.number().positive().default(0.10),
  goldSlPoints: z.coerce.number().positive().default(35),
  goldRrRatio: z.coerce.number().positive().default(2.0),
  ethDefaultLot: z.coerce.number().positive().default(1.0),
  ethSlPrice: z.coerce.number().positive().default(30),
  ethRrRatio: z.coerce.number().positive().default(2.5),
  defaultDollarRisk: z.coerce.number().positive().default(50),
});

export const liveWatcherSettingsSchema = z.object({
  defaultAutoExecute: z.boolean().optional(),
  defaultTargetMode: z.enum(['T1_ONLY', 'T1_FREE_RUNNER', 'TWO_TARGETS_RUNNER', 'CLASSIC_THREE']).optional(),
  t1MultipleR: z.coerce.number().positive().optional(),
  t1ExitRatio: z.coerce.number().min(0).max(1.0).optional(),
  t1TrailingAction: z.enum(['TRUE_BE_WITH_FEES', 'NOMINAL_BE', 'CUSTOM_POINTS', 'NONE']).optional(),
  t1TrailPoints: z.coerce.number().positive().optional(),
  t2Enabled: z.boolean().optional(),
  t2MultipleR: z.coerce.number().positive().optional(),
  t2ExitRatio: z.coerce.number().min(0).max(1.0).optional(),
  t2TrailingAction: z.enum(['TRAIL_T1', 'CUSTOM_POINTS', 'NONE']).optional(),
  t2TrailPoints: z.coerce.number().positive().optional(),
  isFreeRunner: z.boolean().optional(),
  t3MultipleR: z.coerce.number().positive().optional(),
  dynamicTrailingEnabled: z.boolean().optional(),
  dynamicTriggerR: z.coerce.number().positive().optional(),
  dynamicTrailType: z.enum(['STEP_R', 'HIGH_WATER_POINTS']).optional(),
  dynamicStepR: z.coerce.number().positive().optional(),
  dynamicTrailPoints: z.coerce.number().positive().optional(),
  givebackAutoExitEnabled: z.boolean().optional(),
  givebackMinPeakR: z.coerce.number().positive().optional(),
  givebackMaxPercent: z.coerce.number().min(1).max(100).optional(),
  misSquareOffEnabled: z.boolean().optional(),
  misSquareOffTime: z.string().optional(),
  scalperHotkeysEnabled: z.boolean().optional(),
  soundAlertsEnabled: z.boolean().optional(),
  defaultRefreshIntervalSec: z.coerce.number().int().min(1).max(60).optional(),
  paperExecutionMode: z.boolean().optional(),
  serverSideExecutionEnabled: z.boolean().optional(),
  executionAlgorithm: z.enum(['PEGGED_CHASE', 'TWAP_SLICING', 'INSTANT_MARKET']).optional(),
  maxSlippagePercent: z.coerce.number().min(0).max(5).optional(),
  maxSlippagePoints: z.coerce.number().min(0).optional(),
  spreadSurgeProtectionEnabled: z.boolean().optional(),
  spreadSurgeMultiplier: z.coerce.number().min(1).max(10).optional(),
  antiLoopProtectionEnabled: z.boolean().optional(),
  orderRateLimitPer5Sec: z.coerce.number().int().min(1).max(20).optional(),
  targetDistributionMode: z.enum(['DEFENSIVE_50_30_20', 'CONVEX_20_30_50', 'EQUAL_SPLIT', 'CUSTOM']).optional(),
  beCushionTicks: z.coerce.number().int().min(0).max(10).optional(),
  assetProfile: z.enum(['INDEX_FUTURES', 'FOREX_COMMODITIES', 'CRYPTO_EQUITIES', 'CUSTOM']).optional(),
  openingBellFreezeEnabled: z.boolean().optional(),
  openingBellFreezeMinutes: z.coerce.number().int().min(1).max(60).optional(),
  macroNewsLockoutEnabled: z.boolean().optional(),
  scaleInEnabled: z.boolean().optional(),
  scaleInTriggerR: z.coerce.number().positive().optional(),
  scaleInSizePercent: z.coerce.number().min(1).max(100).optional(),
  scaleInCondition: z.enum(['AFTER_TRUE_BE', 'AFTER_T1', 'ALWAYS']).optional(),
  telegramNotifyOnAutoExecution: z.boolean().optional(),
  telegramAlertsEnabled: z.boolean().optional(),
  telegramBotToken: z.string().optional(),
  telegramChatId: z.string().optional(),
  telegramAlertEvents: z.object({
    stopThreatCritical: z.boolean().optional(),
    givebackLeaking: z.boolean().optional(),
    dailyLossBreached: z.boolean().optional(),
    nakedPositionWarning: z.boolean().optional(),
    tokenExpiryWarning: z.boolean().optional(),
    ladderMilestoneReached: z.boolean().optional(),
    tradeOpened: z.boolean().optional(),
    tradeClosed: z.boolean().optional(),
    eodSummaryDigest: z.boolean().optional(),
    goldNewsReminder: z.boolean().optional(),
    energyNewsReminder: z.boolean().optional(),
    goldNewsResultAlert: z.boolean().optional(),
    sessionTransition: z.boolean().optional(),
  }).optional(),
  goldNewsReminderMinutes: z.coerce.number().int().positive().optional(),
  goldNewsLeadTimesMinutes: z.array(z.coerce.number().int().positive()).optional(),
  goldNewsImpactFilter: z.enum(['ALL_GOLD_MOVERS', 'HIGH_IMPACT_ONLY']).optional(),
  hardDisciplineLockoutEnabled: z.boolean().optional(),
  hardDisciplineLockoutDurationMins: z.coerce.number().int().positive().optional(),
  staleDataThresholdSeconds: z.coerce.number().int().min(2).max(120).optional(),
  requireHoldToConfirm: z.boolean().optional(),
  cardDensity: z.enum(['glance', 'standard', 'deep']).optional(),
  sortMode: z.enum(['urgency', 'entryTime']).optional(),
  ladderViewMode: z.enum(['classic', 'vertical']).optional(),
  layoutPresets: z.array(watcherLayoutPresetSchema).optional(),
  activePresetId: z.string().optional(),
  clearTelegramCredentials: z.boolean().optional(),
  displaySettings: liveWatcherDisplaySettingsSchema.optional(),
  telegramForexPresets: telegramForexPresetsSchema.optional(),
  telegramPinnedCockpitMessageId: z.number().optional(),
  telegramPinnedCockpitChatId: z.union([z.string(), z.number()]).optional(),
  restrictTelegramTradeExecution: z.boolean().optional(),
  enforceTelegramOrderGuardrails: z.boolean().optional(),
  enforceAdaptiveDayRiskGuardrails: z.boolean().optional(),
  // Auto-Execution Suite & Simulator Applied Metadata
  autoBreakevenEnabled: z.boolean().optional(),
  autoBreakevenTriggerR: z.coerce.number().positive().optional(),
  equityKillSwitchEnabled: z.boolean().optional(),
  dailyLossAutoFlattenPercent: z.coerce.number().min(10).max(100).optional(),
  dailyProfitTargetLockEnabled: z.boolean().optional(),
  dailyProfitTargetAmount: z.coerce.number().min(0).optional(),
  dailyProfitTargetR: z.coerce.number().min(0).optional(),
  dailyProfitTargetAction: z.enum(['LOCK_BE', 'FLATTEN_AND_LOCK']).optional(),
  nakedSlAutoRescueEnabled: z.boolean().optional(),
  nakedSlRunIndependently: z.boolean().optional(),
  nakedSlMode: z.enum(['HYBRID_ADAPTIVE', 'ATR_VOLATILITY', 'HISTORICAL_MAE', 'RISK_PERCENT', 'FIXED_POINTS']).optional(),
  nakedSlGraceSeconds: z.coerce.number().min(0).max(600).optional(),
  nakedSlRiskPercent: z.coerce.number().min(0.1).max(10).optional(),
  nakedSlDefaultPoints: z.coerce.number().positive().optional(),
  nakedSlAtrMultiplier: z.coerce.number().min(0.3).max(6).optional(),
  nakedSlAtrTimeframe: z.enum(['5m', '15m']).optional(),
  nakedSlMaePercentile: z.coerce.number().min(50).max(95).optional(),
  nakedSlMinPoints: z.coerce.number().min(0).optional(),
  nakedSlMaxPoints: z.coerce.number().min(0).optional(),
  newsBlackoutPolicy: z.enum(['LOCK_BE_IF_GREEN', 'PARTIAL_50_AND_BE', 'AUTO_FLATTEN_BEFORE_NEWS']).optional(),
  newsBlackoutMinutesBefore: z.coerce.number().min(1).max(60).optional(),
  weekendGapShieldEnabled: z.boolean().optional(),
  weekendFlattenMinutesBeforeClose: z.coerce.number().min(1).max(120).optional(),
  stagnationAutoExitEnabled: z.boolean().optional(),
  stagnationMinutes: z.coerce.number().min(5).max(1440).optional(),
  stagnationMaxMoveR: z.coerce.number().min(0.05).max(3).optional(),
  executionConfirmationMode: z.enum(['FULL_AUTO', 'CONFIRM_TELEGRAM', 'COUNTDOWN_ABORT']).optional(),
  countdownAbortSeconds: z.coerce.number().min(5).max(120).optional(),
  limitFallbackToMarketSeconds: z.coerce.number().min(2).max(120).optional(),
  webhookAutoEntryEnabled: z.boolean().optional(),
  webhookDefaultAccountId: z.string().optional(),
  webhookDefaultRiskPercent: z.coerce.number().min(0.1).max(10).optional(),
  appliedScenarioName: z.string().max(160).optional(),
  appliedAt: z.string().max(64).optional(),
});

export const updateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  baseCurrency: z.string().optional(),
  theme: z.enum(['dark', 'light', 'system']).optional(),
  riskSettings: riskSettingsSchema.optional(),
  patternDetectionSettings: patternDetectionSettingsSchema.optional(),
  liveWatcherSettings: liveWatcherSettingsSchema.optional(),
});

export const excursionAnalyticsQuerySchema = z
  .object({
    accountId: z.preprocess(emptyStringToUndefined, z.string().optional()),
    scope: z.string().optional(),
    mode: z.string().optional(),
    firmKey: z.string().optional(),
    firm: z.string().optional(),
    accountType: z.string().optional(),
    type: z.string().optional(),
    includeArchived: z.union([z.boolean(), z.string()]).optional(),
    symbol: z.preprocess(emptyStringToUndefined, z.string().optional()),
    strategyId: z.preprocess(emptyStringToUndefined, z.string().optional()),
    variantKey: z.preprocess(emptyStringToUndefined, z.string().optional()),
    startDate: z.preprocess(
      emptyStringToUndefined,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid startDate format (expected YYYY-MM-DD)')
        .refine(isValidCalendarDate, 'Invalid calendar startDate')
        .optional()
    ),
    endDate: z.preprocess(
      emptyStringToUndefined,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid endDate format (expected YYYY-MM-DD)')
        .refine(isValidCalendarDate, 'Invalid calendar endDate')
        .optional()
    ),
    session: z
      .enum(['NSE_REGULAR', 'MCX_EVENING', 'ASIA', 'LONDON', 'NEW_YORK', 'OFF_HOURS'])
      .optional(),
    customMfeSteps: z.preprocess((val) => {
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.split(',').map((v) => Number(v.trim())).filter((n) => !isNaN(n) && n > 0);
      }
      if (Array.isArray(val)) {
        return val.map((v) => Number(v)).filter((n) => !isNaN(n) && n > 0);
      }
      return undefined;
    }, z.array(z.number().positive()).optional()),
    funnelMode: z.enum(['AUTO', 'PLANNED_TARGETS', 'CUSTOM', 'STANDARD']).optional(),
  })
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return data.startDate <= data.endDate;
      }
      return true;
    },
    {
      message: 'startDate must be on or before endDate',
      path: ['startDate'],
    }
  );

export const excursionBackfillSchema = z.object({
  accountId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  limit: z.coerce.number().int().positive().max(500).default(50),
  provider: z.enum(['AUTO', 'ANGEL_ONE']).optional(),
  forceRecompute: z.boolean().optional(),
});

export const stopMoveDetectionSchema = z.object({
  manualModifications: z
    .array(
      z.object({
        stopPrice: z.coerce.number().positive(),
        modifiedAt: z.union([z.string(), z.number(), z.date()]),
        orderId: z.string().optional(),
        orderType: z.number().optional(),
        reason: z.string().optional(),
      })
    )
    .optional(),
});

export const angelOneConfigSchema = z.object({
  apiKey: z.string().trim().min(1, 'API key is required'),
  clientCode: z.string().trim().min(1, 'Client code is required'),
  pin: z.string().trim().min(4, 'PIN/MPIN must be at least 4 digits'),
});

export const angelOneConnectSchema = z.object({
  totp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'TOTP must be a valid 6-digit numeric string'),
});

export const excursionComputeOptionsSchema = z.object({
  forceRefetch: z.boolean().optional(),
  provider: z.enum(['AUTO', 'ANGEL_ONE']).default('AUTO'),
});

export const chartResolutionSchema = z.enum(['1', '5', '15', '30', '60', '240', 'D']);

export const generateChartSchema = z
  .object({
    force: z.boolean().default(false),
    provider: z.enum(['AUTO', 'ANGEL_ONE']).default('AUTO'),
    resolutions: z
      .array(chartResolutionSchema)
      .min(1)
      .max(5)
      .refine((items) => new Set(items).size === items.length, {
        message: 'Resolutions must be unique',
      })
      .optional(),
    paddingBefore: z.number().int().min(0).max(200).default(45),
    paddingAfter: z.number().int().min(0).max(200).default(45),
  })
  .strict();

export const chartGenerateOptionsSchema = generateChartSchema;

export const analyticsFilterSchema = z
  .object({
    accountId: z.string().optional(),
    account: z.string().optional(),
    scope: z.string().optional(),
    mode: z.string().optional(),
    firmKey: z.string().optional(),
    firm: z.string().optional(),
    accountType: z.string().optional(),
    type: z.string().optional(),
    includeArchived: z.union([z.boolean(), z.string()]).optional(),
    symbol: z.string().optional(),
    assetClass: z.string().optional(),
    marketSegment: z.string().optional(),
    direction: z.enum(['LONG', 'SHORT']).optional(),
    strategyId: z.string().optional(),
    variantKey: z.string().optional(),
    session: z.string().optional(),
    startDate: z.preprocess(
      emptyStringToUndefined,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid startDate format (expected YYYY-MM-DD)')
        .refine(isValidCalendarDate, 'Invalid calendar startDate')
        .optional()
    ),
    endDate: z.preprocess(
      emptyStringToUndefined,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid endDate format (expected YYYY-MM-DD)')
        .refine(isValidCalendarDate, 'Invalid calendar endDate')
        .optional()
    ),
    tags: z.string().optional(),
  })
  .partial()
  .strict()
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return data.startDate <= data.endDate;
      }
      return true;
    },
    {
      message: 'startDate must be on or before endDate',
      path: ['startDate'],
    }
  );

export const whatIfRequestSchema = z
  .object({
    filters: analyticsFilterSchema.optional().default({}),
    stopRGrid: z
      .array(z.union([z.number().min(0.25).max(3.0), z.null()]))
      .default([null, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0]),
    targetRGrid: z
      .array(z.union([z.number().min(0.5).max(10.0), z.null()]))
      .default([null, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0]),
    fillModel: z.enum(['GAP_AWARE', 'AT_LEVEL']).default('GAP_AWARE'),
    slippageTicks: z.number().int().min(0).max(20).default(0),
    resolutionPolicy: z.enum(['FINEST_AVAILABLE', 'ONE_MINUTE_ONLY']).default('FINEST_AVAILABLE'),
    excludeManagedStopTrades: z.boolean().default(true),
    holdoutFraction: z.number().min(0.2).max(0.5).default(0.3),
  })
  .strict()
  .refine(
    (data) => {
      const stopCount = data.stopRGrid.length;
      const targetCount = data.targetRGrid.length;
      return stopCount * targetCount <= 100;
    },
    {
      message: 'Grid cannot exceed 100 cells (stopRGrid.length * targetRGrid.length <= 100)',
    }
  );

export type WhatIfRequestInput = z.infer<typeof whatIfRequestSchema>;

// ==========================================
// WEEKLY REVIEW SCHEMAS
// ==========================================

export const weeklyReviewWeekRegex = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

export const weeklyReviewParamsSchema = z.object({
  week: z
    .string()
    .regex(weeklyReviewWeekRegex, 'Invalid week format (expected YYYY-Www, e.g. 2026-W43)')
    .optional(),
  accountId: z.string().optional(),
  scope: z.string().optional(),
  firmKey: z.string().optional(),
  firm: z.string().optional(),
  accountType: z.string().optional(),
  type: z.string().optional(),
  includeArchived: z.union([z.boolean(), z.string()]).optional(),
});
export type WeeklyReviewParams = z.infer<typeof weeklyReviewParamsSchema>;

export const saveWeeklyReviewSchema = z.object({
  focusRule: z
    .object({
      code: z.string().min(1, 'Rule code is required'),
      text: z.string().min(1, 'Rule text is required'),
      metric: z.record(z.any()).optional(),
      source: z.enum(['SUGGESTED', 'CUSTOM']).optional(),
    })
    .optional(),
  notes: z.string().max(5000, 'Notes cannot exceed 5000 characters').optional(),
  status: z.enum(['DRAFT', 'FINALIZED']).optional(),
  accountId: z.string().nullable().optional(),
  scope: z.string().optional(),
  firmKey: z.string().optional(),
  firm: z.string().optional(),
  accountType: z.string().optional(),
  type: z.string().optional(),
  includeArchived: z.union([z.boolean(), z.string()]).optional(),
  followedLastRule: z.boolean().nullable().optional(),
  recalculate: z.boolean().optional(),
});
export type SaveWeeklyReviewInput = z.infer<typeof saveWeeklyReviewSchema>;

// ==========================================
// CUSTOMIZABLE DISCIPLINE CHALLENGE & ANALYTICS SCHEMAS
// ==========================================

export const disciplineEvaluatorTypeEnum = z.enum([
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
]);

export const disciplineRuleCategoryEnum = z.enum([
  'PLAN',
  'RISK',
  'PSYCHOLOGY',
  'EXECUTION',
  'REVIEW',
  'CUSTOM',
]);

export const disciplineCustomRuleSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  description: z.string().max(400).optional().default(''),
  category: disciplineRuleCategoryEnum.default('CUSTOM'),
  severity: z.enum(['CRITICAL', 'STANDARD']).default('STANDARD'),
  active: z.boolean().default(true),
  evaluatorType: disciplineEvaluatorTypeEnum.default('MANUAL'),
  params: z.record(z.any()).optional().default({}),
});

export const disciplinePrepItemInputSchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  description: z.string().max(400).optional().default(''),
  checked: z.boolean().optional().default(false),
  checkedAt: z.string().optional(),
});

export const disciplineChallengeConfigSchema = z.object({
  maxRiskPerTradePercent: z.coerce.number().min(0.1).max(25).default(1.0),
  maxDailyTrades: z.coerce.number().int().min(1).max(50).default(3),
  postProfitCooldownMinutes: z.coerce.number().int().min(0).max(240).default(15),
  maxDailyWinsBeforePause: z.coerce.number().int().min(1).max(30).default(3),
  requireTargetPlan: z.boolean().default(true),
  requireEmotionalState: z.boolean().default(true),
  requireExplicitReview: z.boolean().default(true),
});

export const disciplineScopeFiltersSchema = z.object({
  symbols: z.array(z.string().trim().min(1)).optional().default([]),
  strategyIds: z.array(z.string().trim().min(1)).optional().default([]),
  sessions: z.array(z.string().trim().min(1)).optional().default([]),
});

export const createDisciplineChallengeSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  templateKey: z.enum(['CLASSIC_20_TRADE', 'PROP_SURVIVAL', 'BLANK']).optional().default('CLASSIC_20_TRADE'),
  targetTrades: z.union([z.coerce.number().int().min(1).max(500), z.null()]).optional().default(20),
  accountMode: z.enum(['ALL', 'SINGLE', 'MULTI']).optional(),
  accountId: z.string().nullable().optional(),
  accountIds: z.array(z.string()).optional(),
  accountScope: z.string().optional(),
  excludeDemoAccounts: z.boolean().optional().default(true),
  filters: disciplineScopeFiltersSchema.partial().optional(),
  rules: z.array(disciplineCustomRuleSchema).optional(),
  prepChecklist: z.array(disciplinePrepItemInputSchema).optional(),
  includedTradeIds: z.array(z.string()).optional(),
  startedAt: z.string().nullable().optional(),
  startImmediately: z.boolean().optional().default(false),
  config: disciplineChallengeConfigSchema.partial().optional(),
  archiveExistingActive: z.boolean().optional().default(false),
});

export const toggleDisciplinePrepSchema = z.object({
  id: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  checked: z.boolean(),
  all: z.boolean().optional(),
});

export const updateDisciplinePrepListSchema = z.object({
  prepChecklist: z.array(disciplinePrepItemInputSchema).max(50),
});

export const updateDisciplineRulesSchema = z.object({
  rules: z.array(disciplineCustomRuleSchema).max(50),
});

export const updateDisciplineScopeSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  targetTrades: z.union([z.coerce.number().int().min(1).max(500), z.null()]).optional(),
  accountMode: z.enum(['ALL', 'SINGLE', 'MULTI']).optional(),
  accountIds: z.array(z.string()).optional(),
  excludeDemoAccounts: z.boolean().optional(),
  filters: disciplineScopeFiltersSchema.partial().optional(),
  startedAt: z.string().nullable().optional(),
  includedTradeIds: z.array(z.string()).optional(),
  excludedTradeIds: z.array(z.string()).optional(),
});

export const updateDisciplineTradesLinkSchema = z.object({
  addTradeIds: z.array(z.string()).optional(),
  removeTradeIds: z.array(z.string()).optional(),
  excludeTradeIds: z.array(z.string()).optional(),
  unexcludeTradeIds: z.array(z.string()).optional(),
});

export const startDisciplineChallengeSchema = z.object({
  startedAt: z.string().optional(),
  syncChecklistGuards: z.boolean().optional().default(false),
  forceStartIncompletePrep: z.boolean().optional().default(true),
});

export const updateDisciplineChallengeConfigSchema = disciplineChallengeConfigSchema.partial().extend({
  title: z.string().trim().min(1).max(120).optional(),
  targetTrades: z.union([z.coerce.number().int().min(1).max(500), z.null()]).optional(),
});

export const disciplineRuleOverrideSchema = z.object({
  tradeId: z.string().min(1),
  ruleKey: z.string().min(1).max(80),
  status: z.enum(['PASS', 'FAIL']).nullable(),
  note: z.string().max(400).optional(),
});

export const completeDisciplineChallengeSchema = z.object({
  completionNotes: z.string().max(4000).optional(),
  nextCycleFocusRule: z.string().max(400).optional(),
});

export const markTradeReviewedSchema = z.object({
  isReviewed: z.boolean().default(true),
  reviewNote: z.string().max(2000).optional(),
  emotionBefore: z.string().max(64).optional(),
  emotionAfter: z.string().max(64).optional(),
  lessonsLearned: z.string().max(4000).optional(),
});




