export type AssetClass =
  | 'EQUITY'
  | 'FUTURES'
  | 'OPTIONS'
  | 'COMMODITY'
  | 'FOREX'
  | 'CRYPTO'
  | 'INDEX';

export type MarketSegment =
  | 'NSE_EQ'
  | 'NSE_FNO'
  | 'BSE_EQ'
  | 'BSE_FNO'
  | 'MCX'
  | 'FOREX'
  | 'CRYPTO'
  | 'US_EQUITY'
  | 'CME'
  | 'OTHER';

export type Direction = 'LONG' | 'SHORT';

export type TradeStatus = 'PLANNED' | 'OPEN' | 'CLOSED' | 'CANCELLED';

export type TradeOutcome = 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN' | 'CANCELLED';

export type ExecutionMode = 'SIMPLE' | 'ADVANCED';

export type FillType = 'ENTRY' | 'EXIT';

export type OptionType = 'CALL' | 'PUT';

export type AccountType =
  | 'EQUITY'
  | 'COMMODITY'
  | 'FUTURES_OPTIONS'
  | 'FOREX'
  | 'CRYPTO'
  | 'PROP_FIRM'
  | 'DEMO'
  | 'OTHER';

export type AccountStatus = 'ACTIVE' | 'ARCHIVED';

export type TransactionType = 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER' | 'ADJUSTMENT';

export type AccountTransactionSource = 'MANUAL' | 'BROKER_LEDGER_IMPORT' | 'BROKER_SYNC';

export type AccountTransactionStatus = 'CONFIRMED' | 'PENDING_REVIEW' | 'REJECTED';

export type BrokerImportKind = 'TRADES' | 'CASH_FLOWS';

export type Emotion =
  // Positive
  | 'CALM'
  | 'CONFIDENT'
  | 'DISCIPLINED'
  | 'PATIENT'
  | 'FOCUSED'
  | 'RELIEVED'
  // Neutral
  | 'NEUTRAL'
  | 'BORED'
  | 'HESITANT'
  | 'DOUBTFUL_OF_LEVEL'
  // Negative
  | 'ANXIOUS'
  | 'FEARFUL'
  | 'GREEDY'
  | 'EUPHORIC'
  | 'FRUSTRATED'
  | 'IMPATIENT'
  | 'FOMO'
  | 'OVERCONFIDENT'
  | 'STRESSED'
  | 'TILTED'
  | 'REVENGEFUL'
  | 'REGRETFUL'
  | 'FEAR_OF_STOP_HUNT';

export type MistakeTag =
  | 'REVENGE_TRADING'
  | 'OVERTRADING'
  | 'PREMATURE_EXIT'
  | 'STOP_MOVED'
  | 'SIZE_VIOLATION'
  | 'FOMO'
  | 'CHASED_MARKET'
  | 'NO_STOP_LOSS'
  | 'EARLY_ENTRY'
  | 'LATE_ENTRY'
  | 'POOR_RR'
  | 'NEWS_GAMBLE'
  // Liquidity & Level Mistakes
  | 'ENTERED_BEFORE_SWEEP'
  | 'NO_LIQUIDITY_TAKEN'
  | 'NO_CONFIRMATION_AFTER_SWEEP'
  | 'TRADED_INTO_HTF_LEVEL'
  | 'TRADED_MID_RANGE'
  | 'STOP_INSIDE_LIQUIDITY_POOL'
  | 'STOP_TOO_TIGHT'
  | 'TARGET_NOT_AT_LIQUIDITY'
  | 'NO_LIQUIDITY_TARGET'
  | 'IGNORED_HTF_BIAS'
  | 'COUNTER_TREND_NO_SWEEP'
  | 'FAKE_BREAKOUT_CHASE'
  | 'FOMO_ENTRY'
  | 'BREAKEVEN_TOO_EARLY'
  | 'ADDED_TO_LOSER'
  | 'TRADED_OUTSIDE_SESSION'
  | 'TRADED_NEWS_EVENT';

export type Confluence =
  // Existing SMC & Technical Core
  | 'BOS'
  | 'CHOCH'
  | 'FVG'
  | 'ORDER_BLOCK'
  | 'LIQUIDITY_SWEEP'
  | 'PDH_PDL'
  | 'PWH_PWL'
  | 'SUPPORT_RESISTANCE'
  | 'TRENDLINE'
  | 'FIBONACCI'
  | 'EMA_CROSS'
  | 'VWAP'
  | 'VOLUME_SPIKE'
  // Liquidity Confluences
  | 'BUY_SIDE_LIQUIDITY_SWEEP'
  | 'SELL_SIDE_LIQUIDITY_SWEEP'
  | 'EQUAL_HIGHS'
  | 'EQUAL_LOWS'
  | 'PREV_DAY_HIGH_SWEEP'
  | 'PREV_DAY_LOW_SWEEP'
  | 'PREV_WEEK_HIGH_SWEEP'
  | 'PREV_WEEK_LOW_SWEEP'
  | 'ASIAN_RANGE_SWEEP'
  | 'SESSION_HIGH_LOW_SWEEP'
  | 'STOP_HUNT'
  | 'INDUCEMENT'
  | 'TRENDLINE_LIQUIDITY'
  | 'LIQUIDITY_VOID'
  | 'LIQUIDITY_POOL_TARGET'
  | 'LIQUIDITY_GRAB_REJECTION'
  // Support / Resistance Confluences
  | 'HTF_SUPPORT'
  | 'HTF_RESISTANCE'
  | 'SUPPORT_RESISTANCE_FLIP'
  | 'SUPPORT_RETEST'
  | 'RESISTANCE_RETEST'
  | 'DEMAND_ZONE'
  | 'SUPPLY_ZONE'
  | 'KEY_LEVEL_REJECTION'
  | 'ROUND_NUMBER_LEVEL'
  | 'PREV_DAY_HIGH_LOW_LEVEL'
  | 'OPENING_RANGE_LEVEL'
  | 'VWAP_LEVEL'
  | 'FAKE_BREAKOUT_RECLAIM'
  | 'DOUBLE_TOP_BOTTOM'
  | 'RANGE_HIGH_LOW_REJECTION'
  | 'OI_WALL_CE'
  | 'OI_WALL_PE'
  // Confirmation / Structure Confluences
  | 'MARKET_STRUCTURE_SHIFT'
  | 'DISPLACEMENT'
  | 'BREAKER_BLOCK'
  | 'MITIGATION_BLOCK'
  | 'PREMIUM_ZONE_ENTRY'
  | 'DISCOUNT_ZONE_ENTRY'
  | 'LTF_CONFIRMATION_CANDLE'
  | 'LEVEL_RECLAIM'
  | 'VOLUME_SPIKE_AT_LEVEL';

export type TradingSession =
  | 'NSE_REGULAR'
  | 'MCX_EVENING'
  | 'ASIA'
  | 'LONDON'
  | 'NEW_YORK'
  | 'OFF_HOURS';

export interface IRiskSettings {
  maxDailyLoss?: number;
  maxDailyTrades?: number;
  maxOpenTrades?: number;
  maxRiskPerTradePercent?: number;
  revengeTradingMinutes?: number;
}

export interface IInstrumentDetectionSetting {
  symbol: string;
  htf: string;
  mtf?: string;
  ltf: string;
  timeframes?: string[];
  preferredStrategyId?: string;
  preferredStrategyName?: string;
}

export interface IExcursionSettings {
  gaveBackMinMfeR?: number;
  gaveBackEfficiencyThreshold?: number;
  earlyExitEfficiencyThreshold?: number;
  stopTooTightReversalR?: number;
  stopTooTightCandleLookahead?: number;
  stopTooTightMaxBreachBufferR?: number;
  entryQualityCandleCount?: number;
  postExitLookaheadMinutes?: number;
  adaptiveLookahead?: boolean;
  clampToSessionClose?: boolean;
  optimalExitMinAdverseR?: number;
  optimalExitMaxRunBeyondR?: number;
}

export const DEFAULT_EXCURSION_SETTINGS: IExcursionSettings = {
  gaveBackMinMfeR: 1.0,
  gaveBackEfficiencyThreshold: 0.5,
  earlyExitEfficiencyThreshold: 0.35,
  stopTooTightReversalR: 1.0,
  stopTooTightCandleLookahead: 20,
  stopTooTightMaxBreachBufferR: 0.75,
  entryQualityCandleCount: 3,
  postExitLookaheadMinutes: 60,
  adaptiveLookahead: false,
  clampToSessionClose: true,
  optimalExitMinAdverseR: 0.75,
  optimalExitMaxRunBeyondR: 0.35,
};

export interface IPatternDetectionSettings {
  defaultHtf: string;
  defaultLtf: string;
  autoDetectOnImport?: boolean;
  autoDetectMistakes?: boolean;
  instrumentOverrides: IInstrumentDetectionSetting[];
  excursionSettings?: IExcursionSettings;
}

export const DEFAULT_PATTERN_DETECTION_SETTINGS: IPatternDetectionSettings = {
  defaultHtf: '240',
  defaultLtf: '5',
  autoDetectOnImport: true,
  autoDetectMistakes: true,
  instrumentOverrides: [
    { symbol: 'NIFTY', htf: '60', ltf: '1' },
    { symbol: 'BANKNIFTY', htf: '60', ltf: '1' },
    { symbol: 'CRUDEOIL', htf: '240', ltf: '5' },
  ],
  excursionSettings: DEFAULT_EXCURSION_SETTINGS,
};

export interface IUserOnboardingState {
  completed: boolean;
  skipped: boolean;
  needsWelcomeWizard: boolean;
  quickStartDismissed: boolean;
  completedAt?: string;
}

export interface IUser {
  id: string;
  email: string;
  name: string;
  baseCurrency: string;
  theme: 'dark' | 'light' | 'system';
  riskSettings?: IRiskSettings;
  patternDetectionSettings?: IPatternDetectionSettings;
  liveWatcherSettings?: ILiveWatcherSettings;
  preTradeChecklistSettings?: IPreTradeChecklistSettings;
  aiSettings?: IUserAiSettings;
  onboarding?: IUserOnboardingState;
  createdAt: string;
  updatedAt: string;
}

export type AccountScopeMode = 'ALL' | 'ACCOUNT' | 'TYPE' | 'PROP_FIRM';

export interface AccountScope {
  mode: AccountScopeMode;
  accountId?: string;
  accountType?: AccountType | 'LIVE' | 'PERSONAL';
  firmKey?: string;
  includeArchived?: boolean;
}

export type PropFirmName =
  | 'THE5ERS'
  | 'FTMO'
  | 'FUNDED_NEXT'
  | 'FUNDING_PIPS'
  | 'APEX'
  | 'TOPSTEP'
  | 'CUSTOM'
  | string;

export type PropPhase = 'PHASE_1' | 'PHASE_2' | 'FUNDED' | string;

export type DailyLossReferenceType =
  | 'MAX_BALANCE_EQUITY_EOD'
  | 'STARTING_BALANCE'
  | 'STARTING_EQUITY';

export type DailyLossBasis =
  | 'START_OF_DAY_BALANCE'
  | 'START_OF_DAY_EQUITY'
  | 'HIGHER_OF_BALANCE_EQUITY'
  | 'PREVIOUS_EOD_EQUITY';

export type MaxLossType =
  | 'STATIC'
  | 'TRAILING_INTRADAY'
  | 'TRAILING_EOD'
  | 'TRAILING_UNTIL_BREAKEVEN_THEN_LOCK'
  | 'STATIC_FROM_INITIAL'
  | 'TRAILING_INTRADAY_HIGH';

export type FloorLockRule = 'INITIAL_BALANCE' | 'BREAKEVEN' | 'TRAILS_ALWAYS';

export type PropThreatLevel = 'SAFE' | 'CAUTION' | 'CRITICAL' | 'BREACHED';

export type PropRuleStatus =
  | 'SAFE'
  | 'CAUTION'
  | 'CRITICAL'
  | 'BREACHED'
  | 'NOT_APPLICABLE'
  | 'NOT_CONFIGURED';

export interface IPropFirmPhaseRule {
  phase: PropPhase;
  name?: string;
  profitTargetPct?: number;
  minTradingDays?: number;
  maxCalendarDays?: number;
}

export interface IPropFirmDailyLossRule {
  limitPct: number;
  basis: DailyLossBasis;
  resetTimezone: string; // e.g. 'America/New_York', 'Europe/Prague', 'UTC', 'Asia/Kolkata'
  resetTime: string; // e.g. '17:00', '00:00'
  includesFloating: boolean;
}

export interface IPropFirmMaxLossRule {
  type: MaxLossType;
  limitPct: number;
  floorLockRule?: FloorLockRule;
}

export interface IPropFirmConsistencyRule {
  type: 'BEST_DAY_PCT_OF_TOTAL' | 'NONE';
  maxPct?: number; // e.g. 50
}

export interface IPropFirmPayoutRules {
  minDays?: number;
  minProfit?: number;
  firstPayoutDays?: number;
}

export interface IPropFirmRuleSet {
  firmKey: string;
  planKey: string;
  displayName: string;
  currency: string;
  accountSize: number;
  phases: IPropFirmPhaseRule[];
  dailyLoss?: IPropFirmDailyLossRule;
  maxLoss?: IPropFirmMaxLossRule;
  consistencyRule?: IPropFirmConsistencyRule;
  holdOvernight?: boolean;
  holdWeekend?: boolean;
  newsTradingRestriction?: boolean;
  newsWindowMinutes?: number;
  maxLotsOrContracts?: number;
  mandatoryStopLoss?: boolean;
  maxRiskPerTradePct?: number;
  copyTradingAllowed?: boolean;
  profitSplit?: number;
  payoutRules?: IPropFirmPayoutRules;
  rulesVerifiedAt?: string;
  sourceUrl?: string;
}

export interface IPropFirmAccountData {
  firmKey: string;
  planKey: string;
  phase: PropPhase;
  ruleSetOverrides?: Record<string, any>;
  phaseStartedAt?: string;
  startingBalance?: number;
  status?: 'ACTIVE' | 'PASSED' | 'FAILED';
  breachedAt?: string;
  breachedRule?: string;
  breachReason?: string;
}

export interface IPropRuleEvaluation {
  ruleKey: string;
  ruleName: string;
  status: PropRuleStatus;
  used?: number;
  limit?: number;
  remaining?: number;
  distanceToBreach?: number;
  resetsAt?: string;
  details?: string;
}

export interface IPropFirmConfig {
  enabled: boolean;
  firm: PropFirmName;
  planName: string;
  phase: PropPhase;
  initialBalance: number;
  targetProfitPercent: number; // e.g., 10 for Phase 1, 5 for Phase 2
  dailyLossLimitPercent: number; // e.g., 3 for The5ers Summer Plan
  dailyLossReference: DailyLossReferenceType;
  maxLossLimitPercent: number; // e.g., 10 for The5ers
  maxLossType: MaxLossType;
  maxLossFloor?: number; // Precomputed or custom static floor (e.g. 90000)
  minTradingDays?: number;
  newsTradingAllowed?: boolean;
  weekendHoldingAllowed?: boolean;
  currentPhaseStartedAt?: string;
  status?: 'ACTIVE' | 'PASSED' | 'BREACHED';
}

export interface IPropFirmHealthSummary {
  accountId: string;
  firm: PropFirmName;
  firmKey?: string;
  planName: string;
  planKey?: string;
  rulesVerifiedAt?: string;
  sourceUrl?: string;
  phase: PropPhase;
  status?: 'ACTIVE' | 'PASSED' | 'FAILED';
  breachedAt?: string;
  breachedRule?: string;
  initialBalance: number;
  currentBalance: number;
  unrealizedPnL: number;
  currentEquity: number;
  highWaterMark?: number;
  targetProfitPercent: number;
  targetProfitAmount: number;
  targetEquity: number;
  profitMadeInPhase: number;
  targetRemaining: number;
  targetProgressPercent: number;
  targetReached: boolean;
  dailyLossReference: number;
  dailyLossLimitAmount: number;
  dailyLossFloor: number;
  todayLossSoFar: number;
  dailyBufferRemaining: number;
  dailyBufferPercent: number;
  dailyLossBreached: boolean;
  maxLossFloor: number;
  maxLossBufferRemaining: number;
  maxLossBufferPercent: number;
  maxLossBreached: boolean;
  threatLevel: PropThreatLevel;
  statusReason: string;
  canAdvancePhase: boolean;
  rules?: Record<string, IPropRuleEvaluation>;
  nearestBreach?: {
    ruleKey: string;
    distanceToBreach: number;
    bufferPercent: number;
  };
}

export type MarketRegion = 'IN' | 'US' | 'EU' | 'GLOBAL';
export type FeeModelKey = 'INDIA_STATUTORY' | 'FOREX_COMMISSION' | 'NONE' | 'CUSTOM';
export type ExecutionAdapterKey = 'FYERS' | 'ELEFIN_MT5' | 'PROP_SIM' | 'MANUAL';
export type PositionModel = 'NETTING_FIFO' | 'HEDGING';
export type SessionCalendarKey = 'NSE' | 'MCX' | 'FOREX_24_5' | 'CRYPTO_24_7';

export interface ITradingAccountCapabilities {
  canPlaceOrders: boolean;
  canModifyStopLoss: boolean;
  canExitPositions: boolean;
  canScaleLadder: boolean;
  canAutoExecute: boolean;
  canSyncFunds: boolean;
  canFetchHistory: boolean;
  canStreamQuotes: boolean;
}

export interface IAccountRiskRules {
  maxDailyLoss?: number;
  maxRiskPerTradePercent?: number;
  maxOpenTrades?: number;
  maxDailyTrades?: number;
  lotCap?: number;
  maxLoss?: number;
  prohibitNewsTrading?: boolean;
  prohibitWeekendHolding?: boolean;
  requireStopLoss?: boolean;
}

export interface ITradingAccountProfile {
  marketRegion: MarketRegion;
  baseCurrency: string;
  timezone: string;
  feeModelKey: FeeModelKey;
  executionAdapterKey: ExecutionAdapterKey;
  positionModel: PositionModel;
  sessionCalendarKey: SessionCalendarKey;
  riskRules?: IAccountRiskRules;
  capabilities: ITradingAccountCapabilities;
}

export interface IAccountUiCapabilities {
  // Identity & Status
  isDemo: boolean;
  isArchived: boolean;
  isMultiAccount: boolean;
  activeAccountCount: number;

  // Currency (never hardcoded)
  currency: {
    code: string;
    symbol: string;
    isSingleCurrency: boolean;
    isMultiCurrency: boolean;
    availableCurrencies: string[];
  };

  // Broker & live execution
  broker: {
    adapter: ExecutionAdapterKey | string;
    isFyers: boolean;
    isConnected: boolean;
    canSyncTrades: boolean;
    canSyncFunds: boolean;
    canExecuteLive: boolean;
    canLinkAccount: boolean;
    needsDailyLogin: boolean;
  };

  // CSV Import & Export presets
  csvImport: {
    tradebook: boolean;
    cashLedger: boolean;
    brokerPresets: string[];
  };

  // Market Data
  marketData: {
    fyersHistory: boolean;
    angelOneFallback: boolean;
    canStreamQuotes: boolean;
    hasExcursionCapability?: boolean;
  };

  // Fees & charges
  fees: {
    model: FeeModelKey | string;
    showStatutoryBreakdown: boolean;
    showCommissionSwap: boolean;
    isSpreadOnly?: boolean;
    costLabel?: string;
  };

  // Instruments & contract specs
  instruments: {
    showLots: boolean;
    showMultiplier: boolean;
    showOptionsFields: boolean;
    showStrikeExpiry: boolean;
  };

  // Position accounting model
  position: {
    model: PositionModel;
    isNetting: boolean;
    isHedging: boolean;
  };

  // Sessions & calendar
  sessions: {
    calendarKey: SessionCalendarKey;
    allowedSessions: TradingSession[];
  };

  // Live tactical features
  live: {
    watcher: boolean;
    scalingLadder: boolean;
    giveback: boolean;
    telegramExecution: boolean;
    killSwitch: boolean;
  };

  // Prop firm evaluation
  prop: {
    isProp: boolean;
    firmKey?: string;
    showChallengePanel: boolean;
    showRuleAdvisories: boolean;
  };

  // Multi-account scope intersection & breakdown
  multiAccountScope: {
    mixedCurrency: boolean;
    mixedBrokers: boolean;
    byCurrency: string[];
  };
}

export interface IMoney {
  amount: number;
  currency: string;
}

export type ByCurrency<T = number> = Record<string, T>;

export interface IAccountContext {
  accountIds: string[];
  accounts: ITradingAccount[];
  currencies: string[];
  isSingleCurrency: boolean;
  isMultiCurrency: boolean;
  profiles: Record<string, ITradingAccountProfile>;
  capabilities: ITradingAccountCapabilities;
  primaryCurrency?: string;
  primaryTimezone?: string;
}

export interface ITradingAccount {
  id: string;
  userId: string;
  name: string;
  broker: string;
  accountNumber?: string;
  accountType: AccountType;
  baseCurrency: string;
  profile: ITradingAccountProfile;
  initialBalance: number;
  currentBalance: number;
  realizedPnL: number;
  totalDeposits: number;
  totalWithdrawals: number;
  totalAdjustments?: number;
  liveBalance?: {
    totalBalance: number;
    clearBalance: number;
    availableBalance: number;
    realizedPnL: number;
    utilizedAmount: number;
    fetchedAt: string;
  } | null;
  brokerLink?: {
    broker: 'FYERS';
    clientId: string;
    linkedAt: string;
  };
  status: AccountStatus;
  riskRules?: {
    maxDailyLoss?: number;
    maxRiskPerTradePercent?: number;
    maxOpenTrades?: number;
  };
  propFirmConfig?: IPropFirmConfig;
  propFirm?: IPropFirmAccountData;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IAccountTransaction {
  id: string;
  userId: string;
  accountId: string;
  type: TransactionType;
  amount: number;
  currency: string;
  date: string;
  notes?: string;
  source: AccountTransactionSource;
  status: AccountTransactionStatus;
  idempotencyKey?: string;
  importBatchId?: string;
  createdAt: string;
  updatedAt?: string;
}

export type InstrumentSource = 'AUTO' | 'CUSTOM';

export interface IInstrument {
  id: string;
  userId?: string;
  symbol: string;
  displayName: string;
  assetClass: AssetClass;
  exchange: string;
  marketSegment: MarketSegment;
  quoteCurrency: string;
  contractMultiplier: number;
  lotSize: number;
  tickSize: number;
  quantityIncrement: number;
  pricePrecision: number;
  isActive: boolean;
  source?: InstrumentSource;
  needsReview?: boolean;
  tradeCount?: number;
  lastTradedAt?: string;
  firstTradedAt?: string;
  netPnL?: number;
  expiryDate?: string;
  optionType?: OptionType;
  strikePrice?: number;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IStrategy {
  id: string;
  userId: string;
  name: string;
  description: string;
  assetClasses: AssetClass[];
  timeframes: string[];
  entryRules: string[];
  stopLossRules: string[];
  targetRules: string[];
  invalidationCriteria: string[];
  checklist: string[];
  minRiskReward: number;
  tags: string[];
  notes?: string;
  isActive: boolean;
  variants?: IStrategyVariant[];
  totalTrades?: number;
  winRate?: number;
  netPnL?: number;
  profitFactor?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ITradeFill {
  fillId: string;
  type: FillType;
  price: number;
  quantity: number;
  timestamp: string;
  fee?: number;
  brokerage?: number;
  exchangeFee?: number;
  taxes?: number;
  notes?: string;
  matchedEntryFillId?: string;
  ticket?: number | string;
}

export interface ISimpleExecution {
  entryPrice: number;
  exitPrice?: number;
  quantity: number;
  contractMultiplier: number;
  brokerage: number;
  exchangeFees: number;
  regulatoryFees: number;
  taxes: number; // STT, GST, Stamp duty
  otherFees: number;
  explicitAdjustments: number;
  adjustmentsReason?: string;
  spreadPoints?: number;
  spreadCost?: number;
}

export type InitialStopSource = 'MANUAL' | 'TEMPLATE' | 'BROKER_ORDERBOOK' | 'AUTO_SL';

export interface IRiskDetails {
  plannedEntryPrice?: number;
  plannedExitPrice?: number;
  initialStopLoss?: number;
  initialStopSource?: InitialStopSource;
  slReviewReason?: string;
  slReviewCandidates?: any[];
  plannedTarget?: number;
  riskBudgetAmount?: number;
  riskPercentage?: number;
  suggestedQuantity?: number;
  actualQuantity?: number;
  estimatedRiskAmount?: number;
  riskAsPercentOfEquity?: number;
  plannedRewardRiskRatio?: number;
  realizedRMultiple?: number;
  riskRuleViolations?: string[];
}

export interface ITradeThesis {
  preMarketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  marketStructure?: 'TRENDING_UP' | 'TRENDING_DOWN' | 'RANGING' | 'VOLATILE';
  entryRationale?: string;
  entryConfirmation?: string;
  stopLossRationale?: string;
  targetRationale?: string;
  exitRationale?: string;
  invalidationConditions?: string;
  higherTimeframeContext?: string;
  confluences: Confluence[];
  customTechnicalLabels: string[];
}

export interface IPsychologyDetails {
  emotionBefore?: Emotion;
  emotionDuring?: Emotion;
  emotionAfter?: Emotion;
  confidenceScore?: number; // 1 to 5
  disciplineScore?: number; // 1 to 5
  checklistCompleted?: boolean;
  rulesFollowed?: boolean;
  mistakes: MistakeTag[];
  revengeTrading: boolean;
  overtrading: boolean;
  prematureExit: boolean;
  stopLossMoved: boolean;
  positionSizeViolation: boolean;
  lessonsLearned?: string;
  notes?: string;
}

export type ExcursionStatus = 'PENDING' | 'COMPUTED' | 'UNAVAILABLE' | 'FAILED';

export type ExcursionFlag =
  | 'GAVE_BACK_PROFIT'
  | 'EXITED_EARLY'
  | 'STOP_TOO_TIGHT_EVIDENCE'
  | 'STOP_TOO_LOOSE_EVIDENCE'
  | 'ENTRY_OUTSIDE_CANDLE'
  | 'EXIT_OUTSIDE_CANDLE'
  | 'LOW_RESOLUTION'
  | 'RUNNER_LEFT_ON_TABLE'
  | 'PREMATURE_EXIT'
  | 'OPTIMAL_EXIT'
  | 'SHAKEOUT_STOP';

export interface ITradeExcursion {
  status: ExcursionStatus;
  computedAt?: string;
  source?: 'FYERS_HISTORY' | 'ANGEL_ONE_HISTORY' | 'UNDERLYING_FALLBACK' | 'MT5_LIVE' | 'MANUAL' | 'GLOBAL_CFD_HISTORY';
  provider?: 'FYERS' | 'ANGEL_ONE' | 'UNDERLYING' | 'SYNTHETIC' | 'MT5_LIVE' | 'MANUAL' | 'GLOBAL_CFD';
  isUnderlyingFallback?: boolean;
  resolution?: string;
  isLowResolution?: boolean;
  failureReason?: string;
  excursionVersion?: number;
  thresholdVersion?: string;
  maePoints?: number;
  mfePoints?: number;
  maeAmount?: number;
  mfeAmount?: number;
  maeR?: number;
  mfeR?: number;
  feeAdjustedMaePoints?: number;
  feeAdjustedMfePoints?: number;
  feeAdjustedMaeAmount?: number;
  feeAdjustedMfeAmount?: number;
  feeAdjustedMaeR?: number;
  feeAdjustedMfeR?: number;
  rLeftOnTable?: number;
  exitEfficiency?: number | null;
  stopEfficiency?: number;
  entryQualityScore?: number;
  earlyMfePoints?: number;
  earlyMaePoints?: number;
  maeBeforeMfe?: boolean;
  timeOrdering?: 'HEAT_FIRST' | 'RUN_FIRST' | 'SIMULTANEOUS';
  stopHit?: boolean;
  reversedAfterStopHit?: boolean;
  timeToMfeMinutes?: number;
  timeToMaeMinutes?: number;
  candleCount?: number;
  excursionFlags?: ExcursionFlag[];
  warnings?: string[];
  postExitMfePoints?: number;
  postExitMfeAmount?: number;
  postExitMfeR?: number;
  postExitPeakPrice?: number;
  postExitPeakTime?: string | Date;
  postExitLookaheadMinutes?: number;
  postExitCandleCount?: number;
  postExitRunBeyondExitPoints?: number;
  postExitRunBeyondExitR?: number;
  postExitMaePoints?: number;
  postExitMaeAmount?: number;
  postExitMaeR?: number;
  postExitTroughPrice?: number;
  postExitTroughTime?: string | Date;
  postExitAdverseBeyondExitPoints?: number;
  postExitAdverseBeyondExitR?: number;
  postExitTimeToPeakMinutes?: number;
  postExitVelocityRPerMin?: number;
  postStopMfePoints?: number;
  postStopMfeR?: number;
  isPostExitPending?: boolean;
  postExitFinalizedAt?: string | Date;
}

export type CandleProviderName = 'FYERS' | 'ANGEL_ONE' | 'UNDERLYING' | 'SYNTHETIC' | 'GLOBAL_CFD';
export type CandleFallbackProvider = 'AUTO' | 'FYERS' | 'ANGEL_ONE';
export type MarketDataProvider = 'ANGEL_ONE';
export type MarketDataStatus = 'DISABLED' | 'IDLE' | 'ERROR';

export type CandleUnavailableReason =
  | 'NO_SYMBOL_TOKEN'
  | 'OUTSIDE_PROVIDER_LOOKBACK'
  | 'DAILY_BUDGET_EXHAUSTED'
  | 'NOT_CONNECTED'
  | 'TOKEN_EXPIRED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'EMPTY_RESULT'
  | 'CIRCUIT_OPEN';

export interface IMarketDataIntegrationStatus {
  provider: MarketDataProvider;
  status: MarketDataStatus;
  hasApiKey: boolean;
  hasClientCode: boolean;
  hasPin: boolean;
  clientCode?: string | null;
  connected: boolean;
  isTokenExpired: boolean;
  instrumentCount: number;
  tokenExpiresAt: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  dailyCallsUsed: number;
  dailyBudget: number;
  instrumentCacheRefreshedAt: string | null;
}

export interface ITradeCandle {
  t: number; // Unix epoch timestamp in seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

export interface ITradeCandleSnapshot {
  id?: string;
  userId: string;
  tradeId: string;
  symbol: string;
  resolution: string;
  candles: ITradeCandle[];
  provider?: 'FYERS' | 'ANGEL_ONE' | 'UNDERLYING' | 'SYNTHETIC';
  isUnderlyingFallback?: boolean;
  droppedRowsCount?: number;
  fetchedAt: string;
}

export interface IExcursionScatterPoint {
  tradeId: string;
  symbol: string;
  maeR?: number;
  mfeR?: number;
  netPnL: number;
  outcome: TradeOutcome;
  exitEfficiency?: number;
  tradeDate: string;
}

export interface IExcursionAnalyticsResponse {
  summary: {
    totalEvaluated: number;
    avgMaeR?: number;
    avgMfeR?: number;
    avgExitEfficiency?: number;
    gaveBackProfitPercent: number;
    reversalAfterStopPercent: number;
  };
  scatterPoints: IExcursionScatterPoint[];
}

export interface IExcursionBackfillResponse {
  processed: number;
  computed: number;
  unavailable: number;
  failed: number;
  remaining: number;
  fyersFilled?: number;
  angelOneFilled?: number;
}

export type StopMoveType = 'TRAILED_FAVORABLY' | 'WIDENED_RISK' | 'UNCHANGED';

export interface IStopLossMoveEvent {
  previousStop: number;
  newStop: number;
  changePoints: number;
  changePercent: number;
  moveType: StopMoveType;
  movedAt: string;
  orderId?: string;
  orderType?: number;
  reason?: string;
}

export interface IStopMoveSummary {
  totalMoves: number;
  widenedCount: number;
  trailedCount: number;
  initialStop?: number;
  finalStop?: number;
  netRiskChangePoints: number;
  hasWidenedRisk: boolean;
  detectedAt?: string;
}

export interface IExecutionSlippage {
  hasSlippageData: boolean;
  entrySlippagePoints?: number;
  entrySlippagePercent?: number;
  entrySlippageCost?: number;
  isEntryAdverse?: boolean;
  exitSlippagePoints?: number;
  exitSlippagePercent?: number;
  exitSlippageCost?: number;
  isExitAdverse?: boolean;
  totalSlippageCost?: number;
  summaryText?: string;
}

export interface ISlippageAggregate {
  totalSlippageCost: number;
  avgSlippagePerTrade: number;
  adverseTradesCount: number;
  favorableTradesCount: number;
  neutralTradesCount: number;
  tradesWithSlippageCount: number;
  adverseEntryCount: number;
  favorableEntryCount: number;
  adverseExitCount: number;
  favorableExitCount: number;
}

export interface ICalculatedDetails {
  grossPnL: number;
  totalCosts: number;
  netPnL: number;
  realizedRMultiple?: number;
  holdingTimeMinutes?: number;
  outcome: TradeOutcome;
  closedQuantity: number;
  openQuantity: number;
  averageEntryPrice: number;
  averageExitPrice?: number;
  excursion?: ITradeExcursion;
  stopMoveSummary?: IStopMoveSummary;
  slippage?: IExecutionSlippage;
}

export type AttachmentCategory =
  | 'SETUP'
  | 'ENTRY'
  | 'EXIT'
  | 'REVIEW'
  | 'OTHER'
  | 'BEFORE_ENTRY'
  | 'ANNOTATED'
  | 'ATTACHMENT'
  | 'AUTO_CHART'
  | 'VOICE_NOTE';

export type VoiceNoteSource = 'TELEGRAM' | 'WEB_MIC' | 'UPLOAD' | 'TEXT_NOTE' | 'TEXT_TO_VOICE';
export type VoiceNotePhase = 'PRE_TRADE' | 'IN_TRADE' | 'POST_TRADE' | 'DAILY' | 'EOD_BRIEF';
export type VoiceTranscriptionStatus = 'COMPLETED' | 'FAILED' | 'PENDING';

export interface IAttachmentVoiceMeta {
  durationSeconds?: number;
  source?: VoiceNoteSource;
  recordedPhase?: VoiceNotePhase;
  transcript?: string;
  transcriptionStatus?: VoiceTranscriptionStatus;
  transcriptionError?: string;
  emotionalState?: string;
  disciplineScore?: number;
  lessonsLearned?: string;
  nextDayPlan?: string;
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  identifiedMistakes?: string[];
  isPinned?: boolean;
  title?: string;
  tags?: string[];
  journalDate?: string; // YYYY-MM-DD
  modelUsed?: string;
}

export interface IVoiceNoteEodDaySummary {
  date: string;
  tradesCount: number;
  winCount: number;
  lossCount: number;
  breakevenCount: number;
  totalR: number;
  byCurrency: Record<string, number>;
}

export interface IChartMeta {
  resolution: string;
  paddingBefore: number;
  paddingAfter: number;
  appliedBefore: number;
  appliedAfter: number;
  truncated: boolean;
  generatedAt: string;
  settingsSource?: string;
  isStale?: boolean;
}

export interface IAttachment {
  id: string;
  userId: string;
  accountId?: string;
  tradeId?: string;
  originalName: string;
  storedFilename?: string;
  mimeType: string;
  sizeBytes: number;
  category: AttachmentCategory;
  caption?: string;
  description?: string;
  timeframe?: string;
  chartTimestamp?: string;
  chartMeta?: IChartMeta;
  voiceMeta?: IAttachmentVoiceMeta;
  downloadUrl?: string;
  createdAt: string;
}

export interface IVoiceNoteTradeSnapshot {
  id: string;
  symbol: string;
  direction: Direction;
  status: TradeStatus;
  outcome?: TradeOutcome;
  netPnL?: number;
  realizedRMultiple?: number;
  currency?: string;
  tradeDate?: string;
  entryTime?: string;
  strategyName?: string;
  accountId?: string;
  accountName?: string;
}

export interface IVoiceNote {
  id: string;
  userId: string;
  accountId?: string;
  accountName?: string;
  tradeId?: string;
  trade?: IVoiceNoteTradeSnapshot | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  streamUrl: string;
  downloadUrl: string;
  description?: string;
  durationSeconds: number;
  source: VoiceNoteSource;
  recordedPhase: VoiceNotePhase;
  transcript: string;
  transcriptionStatus: VoiceTranscriptionStatus;
  transcriptionError?: string;
  emotionalState?: string;
  disciplineScore?: number;
  lessonsLearned?: string;
  nextDayPlan?: string;
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  identifiedMistakes: string[];
  isPinned: boolean;
  title?: string;
  tags: string[];
  journalDate: string;
  eodSummary?: IVoiceNoteEodDaySummary | null;
  mindsetWarning?: string;
  modelUsed?: string;
  createdAt: string;
  updatedAt: string;
}

export type VoiceSynthesisMode = 'DAILY_JOURNAL' | 'VOICE_DIGEST' | 'TRADE_STORY';
export type ChecklistRuleCategory = 'STRUCTURE' | 'RISK' | 'PSYCHOLOGY' | 'EXECUTION';

export interface IVoiceSuggestedRule {
  label: string;
  category: ChecklistRuleCategory;
  reason?: string;
}

export interface IVoiceDigestTheme {
  theme: string;
  count: number;
  quote?: string;
}

export interface IVoiceDigestSummary {
  executiveSummary: string;
  voiceCount: number;
  dateRange?: { startDate?: string; endDate?: string };
  byCurrency?: Record<string, number>;
  dominantEmotions: Array<{ emotion: string; count: number }>;
  recurringThemes: IVoiceDigestTheme[];
  topMistakes: Array<{ mistake: string; count: number }>;
  goldenLessons: string[];
  actionableRules: IVoiceSuggestedRule[];
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
}

export interface IDailyVoiceJournalSynthesis {
  date: string;
  voiceCount: number;
  tradesCount: number;
  byCurrency: Record<string, number>;
  sessionStory: string;
  emotionalArc: string;
  whatWorked: string[];
  whatLeaked: string[];
  marketConditions: string;
  marketBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  recommendedEmotion: string;
  recommendedDisciplineRating: number;
  lessonsLearned: string;
  nextDayPlan: string;
  mistakes: string[];
  actionableRules: IVoiceSuggestedRule[];
  appliedToJournal: boolean;
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
}

export interface ITradeVoiceStorySynthesis {
  tradeId: string;
  symbol: string;
  voiceCount: number;
  stagesCovered: VoiceNotePhase[];
  planVsExecutionDrift: 'ALIGNED' | 'MINOR_DRIFT' | 'MAJOR_DRIFT';
  driftExplanation: string;
  emotionalJourney: {
    before?: string;
    during?: string;
    after?: string;
  };
  storySummary: string;
  suggestedEntryRationale?: string;
  suggestedExitRationale?: string;
  suggestedStopLossRationale?: string;
  keyLesson: string;
  actionableRules: IVoiceSuggestedRule[];
  appliedToTrade: boolean;
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
}

export type JournalAiWriteAction = 'POLISH_ENGLISH' | 'EXPAND_BULLETS' | 'EXTRACT_RULE';

export interface IJournalAiWriteResult {
  action: JournalAiWriteAction;
  originalText: string;
  resultText: string;
  extractedRule?: IVoiceSuggestedRule;
  isAiGenerated: boolean;
  modelUsed?: string;
}

export interface IPromoteChecklistRuleResult {
  added: boolean;
  duplicate: boolean;
  rule: {
    id: string;
    label: string;
    required: boolean;
    category: ChecklistRuleCategory;
    active: boolean;
  };
  totalRules: number;
}

export interface IVoiceNotesSummary {
  totalCount: number;
  eodBriefCount: number;
  pinnedCount: number;
  unlinkedCount: number;
  failedTranscriptionCount: number;
  topEmotion: string | null;
  winCount: number;
  lossCount: number;
  openCount: number;
  dailyCount: number;
  emotionBreakdown: Array<{ emotion: string; count: number }>;
}

export interface IVoiceNotesListResponse {
  voiceNotes: IVoiceNote[];
  summary: IVoiceNotesSummary;
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface IChartGenerateResult {
  resolution: string;
  timeframe: string;
  status: 'CREATED' | 'REPLACED' | 'SKIPPED_EXISTS' | 'FAILED';
  attachment?: IAttachment;
  errorCode?: string;
  requestedBefore: number;
  requestedAfter: number;
  appliedBefore: number;
  appliedAfter: number;
  truncated: boolean;
  warnings: string[];
}

export interface IChartGenerateResponse {
  results: IChartGenerateResult[];
}

export interface IAuditEntry {
  action: string;
  timestamp: string;
  changedBy: string;
  details?: Record<string, any>;
}

export interface ITrade {
  id: string;
  userId: string;
  accountId: string;
  accountName?: string;
  instrumentId?: string;
  symbol: string;
  instrumentName?: string;
  assetClass: AssetClass;
  exchange: string;
  marketSegment: MarketSegment;
  currency: string;
  direction: Direction;
  status: TradeStatus;
  strategyId?: string;
  strategyName?: string;
  tags: string[];
  tradeDate: string; // YYYY-MM-DD
  timeZone: string;
  entryTime: string; // ISO
  exitTime?: string; // ISO
  session?: TradingSession;
  tradeTitle?: string;
  externalBrokerOrderRef?: string;
  externalExecutionId?: string;
  importBatchId?: string;
  templateId?: string;
  underlying?: string;
  optionType?: OptionType;
  strikePrice?: number;
  expiryDate?: string;

  executionMode: ExecutionMode;
  simpleExecution?: ISimpleExecution;
  fills: ITradeFill[];

  risk: IRiskDetails;
  thesis: ITradeThesis;
  psychology: IPsychologyDetails;
  preTradeChecklist?: IPreTradeChecklistSnapshot;
  calculated: ICalculatedDetails;

  screenshotIds: string[];
  voiceNoteCount?: number;
  attachments?: IAttachment[];
  setup?: ITradeSetup;
  stopLossMoveEvents?: IStopLossMoveEvent[];
  customLadderRules?: ICustomLadderRules;
  executedLadderSteps?: string[];
  auditLog: IAuditEntry[];
  aiAnalysis?: ITradeAiAnalysis;

  // Pyramiding & Campaign Grouping
  campaignId?: string;
  isCampaignParent?: boolean;
  isPyramidLayer?: boolean;
  layerIndex?: number;
  pyramidDetails?: {
    parentTicket?: string;
    wasBaseStopProtectedToBE?: boolean;
    rMultipleAtScaleIn?: number;
    standalonePnL?: number;
    blendedEntryAfterAdd?: number;
  };

  createdAt: string;
  updatedAt: string;
}

export interface ITradeAiAnalysis {
  generatedAt: string;
  modelUsed: string;
  setupType: string;
  matchedStrategyId?: string;
  matchedStrategyName?: string;
  matchedVariantKey?: string;
  marketStructure: 'TRENDING_UP' | 'TRENDING_DOWN' | 'RANGING' | 'VOLATILE';
  executionScore: number;
  disciplineScore: number;
  confidence: number;
  chartAnalysis: {
    hasVisionImage: boolean;
    candleContext?: string;
    keyLevelsObserved: string[];
    confluences: string[];
    trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    summary: string;
  };
  entryReview: {
    rating: 'EXCELLENT' | 'GOOD' | 'CHASED' | 'EARLY' | 'LATE';
    summary: string;
    slippagePoints?: number;
  };
  riskManagement: {
    stopPlacementRating: 'OPTIMAL' | 'TOO_TIGHT' | 'TOO_WIDE' | 'NO_STOP';
    summary: string;
    riskRewardRatio?: number;
  };
  exitReview?: {
    rating: 'OPTIMAL' | 'PREMATURE' | 'GAVE_BACK' | 'TRAILED_OUT' | 'STOPPED_OUT';
    summary: string;
    efficiencyPercent?: number;
    rLeftOnTable?: number;
  };
  identifiedMistakes: string[];
  suggestedTags: string[];
  lessonsLearned: string;
  autoApplied: boolean;
}

export interface IAiCoachDebrief {
  date: string;
  verdict: string;
  disciplineScore: number; // 1 to 5
  summary: string;
  strengths: string[];
  leaks: string[];
  ruleForTomorrow: string;
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
}

export interface IUserAiSettings {
  geminiApiKey?: string;
  hasGeminiApiKey?: boolean;
  enabled?: boolean;
  model?: string;
  provider?: 'GEMINI' | 'OLLAMA' | 'LOCAL_OPENAI';
  localEndpoint?: string;
  localModel?: string;
  autoAnalyzeTrades?: boolean;
  autoApplyTradeDetails?: boolean;
  dailyRequestLimit?: number;
  minuteRequestLimit?: number;
  tier?: 'FREE' | 'PAID' | 'CUSTOM' | 'free' | 'payg' | 'custom' | string;
  scheduledMorningBriefingEnabled?: boolean;
  morningBriefingTime?: string;
  scheduledEodDebriefEnabled?: boolean;
  eodDebriefTime?: string;
  userTimezone?: string;
}

export interface IAiQuotaStatus {
  tier: 'free' | 'payg' | 'custom' | 'FREE' | 'PAID' | 'CUSTOM' | string;
  dailyLimit: number;
  requestsToday: number;
  requestsRemainingToday: number;
  percentDailyUsed: number;
  minuteLimit: number;
  requestsThisMinute: number;
  requestsRemainingThisMinute: number;
  isRateLimited: boolean;
  rateLimitedEventsToday: number;
  resetAtUtc: string;
  resetsInHours: number;
  lastRequestAt?: string;
  lastModelUsed?: string;
  lastStatus: 'OK' | 'RATE_LIMITED' | 'ERROR';
  lastErrorMessage?: string;
  featuresToday: Record<string, number>;
}

export interface IAnalyticsAiDirective {
  category: string;
  title: string;
  directive: string;
  rationale: string;
  impact: 'HIGH' | 'MEDIUM' | 'CRITICAL';
}

export interface IAnalyticsAiAudit {
  overallVerdict: string;
  edgeGrade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  executiveSummary: string;
  topStrengths: string[];
  criticalLeaks: string[];
  actionDirectives: IAnalyticsAiDirective[];
  tabInsights: {
    summary: string;
    overview: string;
    psychology: string;
    execution: string;
    sizing: string;
    time: string;
  };
  rulesForNextCycle: string[];
  modelUsed: string;
  generatedAt: string;
  isAiGenerated: boolean;
  latencyMs?: number;
}

export interface IAiPreTradeCheckInput {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLossPrice: number;
  targetPrice?: number;
  riskAmount?: number;
  riskPercent?: number;
  strategyId?: string;
  accountId?: string;
}

export interface IAiPreTradeCheckResult {
  verdict: 'APPROVED_HIGH_EDGE' | 'PROCEED_WITH_DISCIPLINE' | 'WARNING_HIGH_RISK';
  verdictTitle: string;
  summary: string;
  riskRewardRatio: number;
  edgeScore: number; // 0 - 100
  tiltRisk: 'LOW' | 'MODERATE' | 'CRITICAL';
  todayContext: {
    tradesCountToday: number;
    netPnLToday: number;
    consecutiveLosses: number;
    dailyLossRemaining?: number;
    dailyLossLimitBreached: boolean;
  };
  historicalEdge: {
    sampleSize: number;
    winRate: number;
    profitFactor: number;
    avgR: number;
    frequentMistakes: string[];
  };
  keyChecks: Array<{
    text: string;
    passed: boolean;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
  }>;
  ruleReminder: string;
  isAiGenerated: boolean;
  modelUsed?: string;
  latencyMs?: number;
}

export interface IAiDailyBriefing {
  date: string;
  readinessScore: number; // 0 - 100
  marketSessionBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CHOP';
  psychologicalState: string;
  yesterdayRecap: {
    tradesCount: number;
    netPnL: number;
    keyLeak?: string;
    disciplineScore?: number;
  };
  topEdgeInsight: string;
  dailyDirectives: string[];
  focusRuleForToday: string;
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
  latencyMs?: number;
}

export interface IBatchAiAnalyzeResult {
  totalRequested: number;
  succeeded: number;
  failed: number;
  analyzedTrades: Array<{
    id: string;
    symbol: string;
    direction?: string;
    setupType?: string;
    executionScore?: number;
    disciplineScore?: number;
    success: boolean;
    error?: string;
  }>;
}

export interface IAiStrategyAudit {
  strategyId: string;
  strategyName: string;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  avgRealizedR: number;
  edgeStatus: 'STRONG_EDGE' | 'DECAYING_EDGE' | 'NEGATIVE_EDGE' | 'INSUFFICIENT_SAMPLE';
  executiveSummary: string;
  winningTraits: string[];
  losingPitfalls: string[];
  maeMfeOptimization: string;
  recommendedRuleChanges: string[];
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
  latencyMs?: number;
}

export interface IAiWeeklySummary {
  week: string; // YYYY-Www
  weeklyGrade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  executiveSummary: string;
  capitalDisciplineReview: string;
  biggestLeakOfTheWeek: string;
  bestExecutionTrait: string;
  recommendedFocusRule: string;
  coachingAdvice: string;
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
  latencyMs?: number;
}

export interface IAiCopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedActions?: Array<{
    label: string;
    actionType: 'NAVIGATE' | 'DRILLDOWN' | 'FILTER' | 'RETRY';
    path?: string;
    filter?: Record<string, any>;
  }>;
  dataCards?: Array<{
    type: 'STAT_SUMMARY' | 'TRADE_LIST' | 'LEAK_AUDIT' | 'STRATEGY_EDGE';
    title: string;
    metrics: Record<string, any>;
    items?: any[];
  }>;
  modelUsed?: string;
  timestamp: string;
}

export interface IAiCopilotQueryInput {
  question: string;
  scopeKey?: string;
  accountId?: string;
  history?: Array<{
    role: 'user' | 'assistant';
    content: string;
  }>;
}

export interface IAiCopilotResponse {
  message: IAiCopilotMessage;
  latencyMs?: number;
  quotaRemaining?: number;
}

export interface IAiCopilotSuggestion {
  title: string;
  prompt: string;
  category: 'PERFORMANCE' | 'PSYCHOLOGY' | 'STRATEGY' | 'RISK';
}

export interface IOcrStatementParseResult {
  brokerDetected?: string;
  statementDate?: string;
  totalTradesFound: number;
  trades: Array<{
    symbol: string;
    direction: 'LONG' | 'SHORT';
    quantity: number;
    entryPrice: number;
    exitPrice?: number;
    entryTime?: string;
    exitTime?: string;
    orderId?: string;
    netPnL?: number;
    grossPnL?: number;
    totalCosts?: number;
    charges?: Record<string, number>;
  }>;
  rawTextPreview?: string;
  confidenceScore: number;
  modelUsed?: string;
}

export interface IAiEdgeMiningInsight {
  id: string;
  dimension: 'TIME_OF_DAY' | 'DAY_OF_WEEK' | 'HOLDING_DURATION' | 'CONFLUENCE_COMBO' | 'SLIPPAGE_DRAG';
  title: string;
  verdict: 'POSITIVE_EDGE' | 'CRITICAL_LEAK' | 'NEUTRAL';
  sampleSize: number;
  winRate: number;
  profitFactor: number;
  netPnL: number;
  comparisonBaseline: string;
  actionableDirective: string;
}

export interface IAiEdgeMiningReport {
  generatedAt: string;
  totalTradesSampled: number;
  overallWinRate: number;
  overallProfitFactor: number;
  insights: IAiEdgeMiningInsight[];
  topPositiveEdge?: IAiEdgeMiningInsight;
  biggestSurrenderedLeak?: IAiEdgeMiningInsight;
}

export interface IDailyJournal {
  id: string;
  userId: string;
  date: string; // YYYY-MM-DD
  marketConditions?: string;
  marketBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  bestTradeId?: string;
  worstTradeId?: string;
  mistakes: string[];
  emotionalState?: Emotion;
  disciplineRating?: number; // 1 to 5
  lessonsLearned?: string;
  nextDayPlan?: string;
  notes?: string;
  aiDebrief?: IAiCoachDebrief;
  tradesCount?: number;
  netPnL?: number;
  winCount?: number;
  lossCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface IDashboardStats {
  netPnL: number;
  grossPnL: number;
  totalCosts: number;
  openPnL: number;
  closedTradesCount: number;
  openTradesCount: number;
  winningTradesCount: number;
  losingTradesCount: number;
  breakevenTradesCount: number;
  winRate: number;
  lossRate: number;
  avgWinningTrade: number;
  avgLosingTrade: number;
  /** Net Profit Factor = Sum(Winning Trade Net P&L) / |Sum(Losing Trade Net P&L)| */
  profitFactor: number;
  /** Gross Profit Factor = Sum(Winning Trade Gross P&L) / |Sum(Losing Trade Gross P&L)| */
  grossProfitFactor?: number;
  /** Expectancy in account currency per closed trade = Total Net P&L / Closed Count */
  expectancy: number;
  /** Expectancy in R-multiples = (WinRate * AvgWinR) - (LossRate * AvgLossR) */
  expectancyR?: number;
  avgRealizedR: number;
  maxDrawdownAmount: number;
  maxDrawdownPercent: number;
  currentStreak: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingTimeMinutes: number;
  bestTradingDay?: { date: string; netPnL: number };
  worstTradingDay?: { date: string; netPnL: number };
  ruleAdherencePercent: number;

  equityCurve: Array<{
    date: string;
    tradeId?: string;
    symbol?: string;
    netPnL: number;
    cumulativeEquity: number;
    cumulativePnL?: number;
    drawdown: number;
    drawdownPercent: number;
  }>;

  dailyPnL: Array<{
    date: string;
    netPnL: number;
    tradesCount: number;
    winCount: number;
    lossCount: number;
  }>;

  monthlyPnL: Array<{
    yearMonth: string;
    netPnL: number;
    tradesCount: number;
    winRate: number;
  }>;

  performanceByInstrument: Array<{
    symbol: string;
    tradesCount: number;
    netPnL: number;
    winRate: number;
    profitFactor: number;
  }>;

  performanceByStrategy: Array<{
    strategyId: string;
    strategyName: string;
    tradesCount: number;
    netPnL: number;
    winRate: number;
    profitFactor: number;
  }>;

  performanceByWeekday: Array<{
    day: string; // Monday, Tuesday, ...
    tradesCount: number;
    netPnL: number;
    winRate: number;
    profitFactor?: number;
    avgR?: number;
    longCount?: number;
    shortCount?: number;
  }>;

  performanceBySession: Array<{
    session: TradingSession;
    tradesCount: number;
    netPnL: number;
    winRate: number;
    profitFactor?: number;
    avgR?: number;
    longCount?: number;
    shortCount?: number;
  }>;

  performanceByHour?: Array<{
    hour: number; // 0..23
    hourLabel: string; // e.g. "00:00", "01:00", ...
    tradesCount: number;
    netPnL: number;
    winRate: number;
    profitFactor: number;
    avgR?: number;
    longCount: number;
    shortCount: number;
    sessionHint?: string;
  }>;

  pnlDistribution: Array<{
    range: string;
    count: number;
    isProfit: boolean;
  }>;
}

export interface IRiskCalculationParams {
  accountEquity: number;
  riskPercent?: number;
  fixedRiskAmount?: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice?: number;
  direction: Direction;
  contractMultiplier?: number;
  lotSize?: number;
  tickSize?: number;
  quantityIncrement?: number;
  estimatedCosts?: number;
  /** When true, deduct estimatedCosts from usable risk budget before sizing quantity so worst-case stop loss + costs fits within budget */
  includeCostsInBudget?: boolean;
}

export interface IRiskCalculationResult {
  plannedRiskAmount: number;
  riskPercentage: number;
  stopLossDistance: number;
  lossPerUnitAtStop: number;
  rawSuggestedQuantity: number;
  roundedLotQuantity: number;
  estimatedMonetaryLoss: number;
  actualRiskPercentage: number;
  estimatedReward?: number;
  /** Structural geometric R:R = |Target - Entry| / |Entry - Stop| */
  rewardRiskRatio?: number;
  /** Cost-adjusted R:R = (Gross Reward - Estimated Costs) / Estimated Monetary Loss */
  costAdjustedRewardRiskRatio?: number;
  estimatedNetReward?: number;
  isDirectionValid: boolean;
  isStopDistanceZero: boolean;
  warnings: string[];
}

// FYERS Broker Integration Architecture Abstractions
export interface IBrokerFundLimit {
  id?: number;
  title: string;
  equityAmount: number;
  commodityAmount: number;
}

export interface IBrokerFundsSnapshot {
  broker: 'FYERS';
  fetchedAt: string;
  totalBalance: number;
  clearBalance: number;
  availableBalance: number;
  realizedPnL: number;
  utilizedAmount: number;
  fundLimits: IBrokerFundLimit[];
}

export interface IBrokerAuthTokens {
  accessToken: string;
  refreshToken?: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt?: string;
}

export interface IBrokerCredentials {
  appId: string;
  secretKey: string;
  pin?: string;
}

export interface IBrokerAdapter {
  readonly broker: 'FYERS';
  generateLoginUrl(state: string, redirectUri: string): string;
  exchangeAuthCode(authCode: string, credentials: IBrokerCredentials): Promise<IBrokerAuthTokens>;
  refreshAccessToken?(refreshToken: string, credentials: IBrokerCredentials): Promise<IBrokerAuthTokens>;
  fetchFunds(accessToken: string, credentials: Pick<IBrokerCredentials, 'appId'>): Promise<IBrokerFundsSnapshot>;
}

export interface INormalizedExecution {
  broker: 'FYERS';
  brokerTradeId: string;
  brokerOrderId: string;
  symbol: string;
  exchange: string;
  segment: string;
  direction: Direction;
  price: number;
  quantity: number;
  timestamp: string;
  orderType: string;
  productType: string;
  rawPayload?: Record<string, any>;
}

export interface IBrokerSyncJob {
  id: string;
  userId: string;
  broker: 'FYERS';
  status: 'IDLE' | 'SYNCING' | 'COMPLETED' | 'FAILED';
  lastSyncAt?: string;
  syncedExecutionsCount: number;
  reconciledTradesCount: number;
  unreconciledCount: number;
  errorMessage?: string;
}

export interface IReconciliationItem {
  execution: INormalizedExecution;
  matchedTradeId?: string;
  matchConfidence: 'EXACT' | 'HIGH' | 'AMBIGUOUS' | 'NEW';
  status: 'PENDING_REVIEW' | 'MERGED' | 'CREATED_NEW' | 'IGNORED';
}

export type SupportedImportBroker = 'ZERODHA' | 'FYERS' | 'ANGEL_ONE' | 'UPSTOX' | 'CUSTOM';

export interface IBrokerImportMapping {
  id: string;
  userId: string;
  broker: SupportedImportBroker;
  importKind: BrokerImportKind;
  name: string;
  mapping: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface IMistakeSuggestion {
  tradeId?: string;
  rule:
    | 'REVENGE_TRADING'
    | 'OVERTRADING'
    | 'SIZE_VIOLATION'
    | 'NO_LIQUIDITY_TAKEN'
    | 'NO_LIQUIDITY_TARGET'
    | 'STOP_TOO_TIGHT'
    | string;
  mistakeTag: MistakeTag;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
}

export interface IDailyLossBreach {
  breached: boolean;
  maxDailyLoss: number;
  currentDailyLoss: number;
  currency?: string;
  message?: string;
}

export interface IReviewQueueItem {
  id: string;
  symbol: string;
  tradeDate: string;
  entryTime: string;
  exitTime?: string;
  status: string;
  direction?: string;
  strategyName?: string;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  netPnL?: number;
  missing: Array<'MISSING_EXIT' | 'MISSING_PSYCHOLOGY' | 'MISSING_SCREENSHOTS' | 'SL_AMBIGUOUS'>;
  reviewReasons?: string[];
  suggestedMistakes: IMistakeSuggestion[];
}

export interface IUnreviewedDay {
  date: string;
  tradesCount: number;
  netPnL: number;
  hasJournal: boolean;
}

export interface IReviewQueueResponse {
  queue: IReviewQueueItem[];
  unreviewedDays: IUnreviewedDay[];
  dailyLossBreach: IDailyLossBreach;
  summary: {
    totalUnreviewedTrades: number;
    missingExitCount: number;
    missingPsychologyCount: number;
    missingScreenshotsCount: number;
    unreviewedDaysCount: number;
  };
}

export interface IDailyPrefillResponse {
  date: string;
  suggestedBestTrade?: {
    id: string;
    symbol: string;
    netPnL: number;
  } | null;
  suggestedWorstTrade?: {
    id: string;
    symbol: string;
    netPnL: number;
  } | null;
  aggregatedMistakes: MistakeTag[];
  suggestedDisciplineRating: number;
  reasoning: string;
  dailyLossBreach: IDailyLossBreach;
  tradesCount: number;
  netPnL: number;
}

export type TemplateGroup =
  | 'FNO'
  | 'STOCKS'
  | 'FOREX_GOLD'
  | 'CRYPTO'
  | 'MCX'
  | 'PRICE_ACTION'
  | 'CUSTOM';

export type TemplateAssetClass = AssetClass;

export type SlRuleType = 'PERCENT' | 'POINTS' | 'PREMIUM_PERCENT' | 'MANUAL';

export interface SlRule {
  type: SlRuleType;
  value?: number;
  manualHint?: string;
}

export interface ITradeTemplate {
  id: string;
  name: string;
  description: string;
  group: TemplateGroup;
  markets: AssetClass[];
  direction?: Direction;
  strategyName?: string;
  slRule: SlRule;
  minRR: number;
  titlePattern: string;
  tags: string[];
  confluences?: string[];
  checklist?: string[];
  timeWindow?: {
    start: string; // HH:mm in IST
    end: string;   // HH:mm in IST
  };
  expiryDayOnly?: boolean;
  session?: TradingSession;
  isBuiltIn: boolean;
  isFavorite?: boolean;
  usageCount?: number;
  lastUsedAt?: string | Date;
  userId?: string;
  clonedFromId?: string;
  performance?: {
    totalTrades: number;
    winTrades: number;
    winRate: number;
    netPnL: number;
    profitFactor: number;
    meanExpectancyR?: number;
  };
}

export type ProvenanceSource = 'TEMPLATE' | 'RULE' | 'AUTO';

export interface TemplateContext {
  symbol?: string;
  assetClass?: AssetClass;
  direction?: Direction;
  entryPrice?: number;
  tickSize?: number;
  lotSize?: number;
  contractMultiplier?: number;
  entryTime?: string | Date;
  sameDayTradeCount?: number;
  existingTitlesToday?: string[];
  isFavorite?: boolean;
  usageCount?: number;
  globalMeanExpectancyR?: number;
}

export interface TemplatePatch {
  tradeTitle?: string;
  direction?: Direction;
  strategyName?: string;
  tags?: string[];
  confluences?: string[];
  checklist?: string[];
  session?: TradingSession;
  risk?: {
    plannedRewardRiskRatio?: number;
    initialStopLoss?: number;
    plannedTarget?: number;
    slHint?: string;
  };
  provenance: Record<string, ProvenanceSource>;
}

export type LiquiditySide = 'SELL_SIDE' | 'BUY_SIDE' | 'NONE';
export type PatternType = 'EQUAL_LOWS' | 'EQUAL_HIGHS' | 'W' | 'M' | 'OTHER';
export type SecondLegStatus = 'SWEPT' | 'UNSWEPT' | 'NOT_APPLICABLE';
export type MomentumRelation = 'WITH_HTF' | 'AGAINST_HTF' | 'UNKNOWN';
export type EntryModel = 'CONFIRMATION_CANDLE' | 'RETEST' | 'OTHER';
export type VariantStatus = 'CLASSIFIED' | 'UNCLASSIFIED' | 'NOT_APPLICABLE';

export interface IStrategyVariantExpected {
  direction?: Direction;
  liquiditySide?: LiquiditySide;
  patternType?: PatternType;
  secondLegStatus?: SecondLegStatus;
  momentumRelation?: MomentumRelation;
  [key: string]: any;
}

export interface IStrategyVariant {
  key: string;
  name: string;
  description?: string;
  isActive?: boolean;
  sortOrder?: number;
  expected?: IStrategyVariantExpected;
  entryRules?: string[];
  stopLossRules?: string[];
  targetRules?: string[];
  invalidationCriteria?: string[];
  checklist?: string[];
  minRiskReward?: number | null;
  [key: string]: any;
}

export interface ITradeSetup {
  variantKey?: string;
  variantStatus?: VariantStatus;
  alsoMatches?: string[];
  htfBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  executionTimeframe?: string;
  liquiditySide?: LiquiditySide;
  patternType?: PatternType;
  secondLegStatus?: SecondLegStatus;
  liquidityLevel?: number;
  sweepExtreme?: number;
  entryModel?: EntryModel;
}

export function deriveMomentumRelation(
  direction?: Direction | null,
  htfBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null
): MomentumRelation {
  if (!direction || !htfBias || htfBias === 'NEUTRAL') return 'UNKNOWN';
  if ((direction === 'LONG' && htfBias === 'BULLISH') || (direction === 'SHORT' && htfBias === 'BEARISH')) {
    return 'WITH_HTF';
  }
  if ((direction === 'LONG' && htfBias === 'BEARISH') || (direction === 'SHORT' && htfBias === 'BULLISH')) {
    return 'AGAINST_HTF';
  }
  return 'UNKNOWN';
}

export interface VariantSuggestionResult {
  primaryVariantKey?: string;
  suggestedStatus: VariantStatus;
  alsoMatches: string[];
}

/**
 * Pure dynamic suggestion logic for custom strategy setup variants.
 * Matches input trade parameters dynamically against the provided availableVariants.
 * No static keys, no hardcoded variants. Fully custom.
 * UI suggests; user confirms; never silently assigned.
 */
export function suggestTradeVariant(params: {
  direction?: Direction | null;
  patternType?: PatternType | null;
  secondLegStatus?: SecondLegStatus | null;
  liquiditySide?: LiquiditySide | null;
  availableVariants?: IStrategyVariant[];
}): VariantSuggestionResult {
  const { direction, patternType, secondLegStatus, liquiditySide, availableVariants } = params;

  if (!availableVariants || availableVariants.length === 0) {
    return {
      primaryVariantKey: undefined,
      suggestedStatus: 'UNCLASSIFIED',
      alsoMatches: [],
    };
  }

  const candidates = availableVariants.filter((v) => v.isActive !== false);
  const pool = candidates.length > 0 ? candidates : availableVariants;

  const scored: Array<{ variant: IStrategyVariant; score: number }> = [];

  for (const v of pool) {
    const exp = v.expected;
    if (!exp) continue;

    let score = 0;
    let mismatch = false;

    // Direction check
    if (exp.direction && direction) {
      if (exp.direction === direction) {
        score += 10;
      } else {
        mismatch = true;
      }
    }

    // Pattern type check
    if (exp.patternType && patternType) {
      if (exp.patternType === patternType) {
        score += 20;
      } else {
        mismatch = true;
      }
    }

    // Second leg status check
    if (
      exp.secondLegStatus &&
      exp.secondLegStatus !== 'NOT_APPLICABLE' &&
      secondLegStatus &&
      secondLegStatus !== 'NOT_APPLICABLE'
    ) {
      if (exp.secondLegStatus === secondLegStatus) {
        score += 15;
      } else {
        mismatch = true;
      }
    }

    // Liquidity side check
    if (
      exp.liquiditySide &&
      exp.liquiditySide !== 'NONE' &&
      liquiditySide &&
      liquiditySide !== 'NONE'
    ) {
      if (exp.liquiditySide === liquiditySide) {
        score += 10;
      } else {
        mismatch = true;
      }
    }

    if (!mismatch && score > 0) {
      scored.push({ variant: v, score });
    }
  }

  if (scored.length > 0) {
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.variant.sortOrder ?? 0) - (b.variant.sortOrder ?? 0);
    });

    return {
      primaryVariantKey: scored[0].variant.key,
      suggestedStatus: 'CLASSIFIED',
      alsoMatches: scored.slice(1).map((s) => s.variant.key),
    };
  }

  return {
    primaryVariantKey: undefined,
    suggestedStatus: 'UNCLASSIFIED',
    alsoMatches: [],
  };
}

/**
 * Returns effective rules and parameters by combining strategy rules with variant overrides.
 * Empty list on variant inherits parent list. Non-empty combines parent + variant.
 * minRiskReward null/undefined on variant inherits parent.
 */
export function getEffectiveStrategyRules(
  strategy: {
    entryRules?: string[];
    stopLossRules?: string[];
    targetRules?: string[];
    invalidationCriteria?: string[];
    checklist?: string[];
    minRiskReward?: number;
  },
  variant?: {
    entryRules?: string[];
    stopLossRules?: string[];
    targetRules?: string[];
    invalidationCriteria?: string[];
    checklist?: string[];
    minRiskReward?: number | null;
  } | null
) {
  if (!variant) {
    return {
      entryRules: strategy.entryRules || [],
      stopLossRules: strategy.stopLossRules || [],
      targetRules: strategy.targetRules || [],
      invalidationCriteria: strategy.invalidationCriteria || [],
      checklist: strategy.checklist || [],
      minRiskReward: strategy.minRiskReward ?? 1.5,
    };
  }

  const combine = (parentRules?: string[], variantRules?: string[]): string[] => {
    if (!variantRules || variantRules.length === 0) return parentRules || [];
    return [...(parentRules || []), ...variantRules];
  };

  return {
    entryRules: combine(strategy.entryRules, variant.entryRules),
    stopLossRules: combine(strategy.stopLossRules, variant.stopLossRules),
    targetRules: combine(strategy.targetRules, variant.targetRules),
    invalidationCriteria: combine(strategy.invalidationCriteria, variant.invalidationCriteria),
    checklist: combine(strategy.checklist, variant.checklist),
    minRiskReward:
      variant.minRiskReward !== null && variant.minRiskReward !== undefined
        ? variant.minRiskReward
        : (strategy.minRiskReward ?? 1.5),
  };
}

// ----------------------------------------------------------------------------
// WHAT-IF CANDLE-REPLAY SIMULATION TYPES
// ----------------------------------------------------------------------------
export type WhatIfFillModel = 'GAP_AWARE' | 'AT_LEVEL';
export type WhatIfResolutionPolicy = 'FINEST_AVAILABLE' | 'ONE_MINUTE_ONLY';
export type WhatIfPolicy = 'PESSIMISTIC' | 'OPTIMISTIC';
export type WhatIfExclusionReason =
  | 'EXCLUDED_MULTI_FILL'
  | 'EXCLUDED_NO_STOP'
  | 'EXCLUDED_NO_CANDLES'
  | 'EXCLUDED_UNDERLYING_FALLBACK'
  | 'EXCLUDED_MANAGED_STOP'
  | 'EXCLUDED_OTHER';
export type WhatIfVerdict = 'BETTER_ROBUST' | 'WORSE_ROBUST' | 'INCONCLUSIVE';
export type WhatIfCellStatus = 'EVALUABLE' | 'CENSORED';
export type WhatIfOutcome = 'STOP' | 'TARGET' | 'ACTUAL';
export type WhatIfCostModel = 'RECOMPUTED' | 'ACTUAL_FALLBACK';

export interface IWhatIfFilters {
  accountId?: string;
  symbol?: string;
  assetClass?: string;
  direction?: 'LONG' | 'SHORT';
  strategyId?: string;
  session?: string;
  startDate?: string;
  endDate?: string;
  tags?: string;
}

export interface IWhatIfRequest {
  filters?: IWhatIfFilters;
  stopRGrid?: (number | null)[];
  targetRGrid?: (number | null)[];
  fillModel?: WhatIfFillModel;
  slippageTicks?: number;
  resolutionPolicy?: WhatIfResolutionPolicy;
  excludeManagedStopTrades?: boolean;
  holdoutFraction?: number;
}

export interface IWhatIfExclusionsCount {
  EXCLUDED_MULTI_FILL: number;
  EXCLUDED_NO_STOP: number;
  EXCLUDED_NO_CANDLES: number;
  EXCLUDED_UNDERLYING_FALLBACK: number;
  EXCLUDED_MANAGED_STOP: number;
  EXCLUDED_OTHER: number;
}

export interface IWhatIfScope {
  tradesInScope: number;
  nEligible: number;
  exclusions: IWhatIfExclusionsCount;
  resolutionCounts: Record<string, number>;
  costModelCounts: Record<string, number>;
}

export interface IWhatIfCalibration {
  testedCount: number;
  matchingStopCount: number;
  agreement: number;
  pessOptSpread: number;
  calibrationWarning: boolean;
}

export interface IWhatIfCellStats {
  nEval: number;
  nCensored: number;
  nAmbiguous: number;
  meanR_pess: number;
  meanR_opt: number;
  meanR_actual_sameSubset: number;
  totalNet_pess: number;
  totalNet_opt: number;
  totalNet_actual: number;
  winRate_pess: number;
  winRate_opt: number;
  profitFactor_pess: number;
  profitFactor_opt: number;
  stopHitRate: number;
  targetHitRate: number;
  exitsByPartialCandle: number;
}

export interface IWhatIfCellResult {
  stopR: number | null;
  targetR: number | null;
  all: IWhatIfCellStats;
  inSample: IWhatIfCellStats;
  holdout: IWhatIfCellStats;
  verdict: WhatIfVerdict;
  holdsOutOfSample: boolean;
  bootstrapIntervalPess: [number, number];
  bootstrapIntervalOpt: [number, number];
}

export interface IWhatIfDrillTrade {
  tradeId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryTime: string;
  exitTime?: string;
  entryPrice: number;
  actualExitPrice?: number;
  initialStopLoss?: number;
  plannedTarget?: number;
  realizedR?: number;
  reason?: string;
}

export interface IWhatIfDrillDescriptors {
  ambiguous: Array<{
    stopR: number | null;
    targetR: number | null;
    tradeIds: string[];
    count: number;
  }>;
  censored: Array<{
    stopR: number | null;
    targetR: number | null;
    tradeIds: string[];
    count: number;
  }>;
  exclusions: Record<
    WhatIfExclusionReason,
    {
      count: number;
      tradeIds: string[];
      trades?: IWhatIfDrillTrade[];
    }
  >;
}

export interface IWhatIfExcursionDistributionBucket {
  range: string;
  count: number;
  minR: number;
  maxR: number;
  tradeIds: string[];
}

export interface IWhatIfBaseline {
  nEligible: number;
  meanR_actual: number;
  totalNet_actual: number;
  winRate_actual: number;
  profitFactor_actual: number;
}

export interface IWhatIfResponse {
  availableSymbols?: string[];
  selectedSymbol?: string;
  meta: {
    filters: IWhatIfFilters;
    fillModel: WhatIfFillModel;
    slippageTicks: number;
    resolutionPolicy: WhatIfResolutionPolicy;
    excludeManagedStopTrades: boolean;
    holdoutFraction: number;
    generatedAt: string;
  };
  scope: IWhatIfScope;
  calibration: IWhatIfCalibration;
  baseline: IWhatIfBaseline;
  cells: IWhatIfCellResult[];
  drillDescriptors: IWhatIfDrillDescriptors;
  winnersMaeDistribution: IWhatIfExcursionDistributionBucket[];
  allTradesMfeDistribution: IWhatIfExcursionDistributionBucket[];
}

// ============================================================================
// UNIVERSAL TRADE DRILL-DOWN CONTRACTS
// ============================================================================

export interface IDrilldownAggregate {
  count: number;
  closedCount: number;
  netPnL: number;
  grossPnL: number;
  totalCosts: number;
  winRate: number;
  avgR: number;
  winsCount: number;
  lossesCount: number;
  breakevenCount: number;
}

export interface IDrilldownResponse {
  trades: ITrade[];
  totalCount: number;
  page: number;
  limit: number;
  totalPages: number;
  aggregate: IDrilldownAggregate;
  descriptor: any;
  exclusionReasons?: string[];
  metadata?: {
    breachAmount?: number;
    tiltScore?: number;
    tiltComponents?: any;
    label?: string;
  };
}

// ============================================================================
// MULTI-PANEL PERFORMANCE EQUITY CURVES CONTRACTS
// ============================================================================

export interface IStrategyOverlayCurve {
  strategyId: string;
  strategyName: string;
  tradesCount: number;
  winRate: number;
  curve: Array<{
    date: string;
    tradeId?: string;
    symbol?: string;
    rMultiple: number;
    cumulativeR: number;
  }>;
}

export interface IEquityCurvesResponse {
  moneyCurve: Array<{
    date: string;
    tradeId?: string;
    symbol?: string;
    netPnL: number;
    cumulativeEquity: number;
    drawdown: number;
    drawdownPercent: number;
  }>;
  cumulativeRCurve: {
    curve: Array<{
      date: string;
      tradeId?: string;
      symbol?: string;
      rMultiple: number;
      cumulativeR: number;
    }>;
    coveragePercent: number;
    coverageText: string;
    eligibleTrades: number;
    totalTrades: number;
    excludedTrades: number;
  };
  recoveryStats: {
    currentDrawdown: number;
    currentDrawdownPercent: number;
    maxDrawdown: number;
    maxDrawdownPercent: number;
    longestRecoveryDays: number;
    longestRecoveryPoints: number;
  };
  strategyOverlays: IStrategyOverlayCurve[];
  monteCarloCone: Array<{
    step: number;
    p5: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
  }>;
  coneMeta: {
    sampleSize: number;
    edgeVerdict?: string;
    isLowSample: boolean;
    warning?: string;
    tradesPerPath: number;
  };
  eventMarkers: {
    breachDays: Array<{
      date: string;
      maxDailyLoss: number;
      currentDailyLoss: number;
      breachAmount: number;
      tradesCount: number;
    }>;
    tiltDays: Array<{
      date: string;
      tradeId: string;
      symbol: string;
      score: number;
      level: string;
      components: any;
      entryMoment: string;
      explanation: string;
    }>;
  };
  startingEquity: number;
  propReferenceLines?: {
    maxLossFloor?: number;
    profitTarget?: number;
    dailyLossFloor?: number;
    startingBalance?: number;
  };
  currencyBreakdown?: Record<string, number>;
  hasMultipleCurrencies?: boolean;
}

// ==========================================
// LIVE OPEN TRADE WATCHER TYPES
// ==========================================

export type StopThreatLevel = 'SAFE' | 'ATTENTION' | 'CRITICAL' | 'BREACHED' | 'NO_STOP';

export type LiveQuoteProvider = 'FYERS' | 'ANGEL_ONE' | 'SIMULATED' | 'MIXED' | 'MT5_LIVE';

export interface ILiveQuote {
  symbol: string;
  ltp: number;
  change?: number;
  changePercent?: number;
  high?: number;
  low?: number;
  open?: number;
  prevClose?: number;
  timestamp?: number;
  provider?: LiveQuoteProvider;
}

export type GivebackThreatLevel = 'SAFE' | 'WATCH' | 'LEAKING' | 'CRITICAL_REVERSAL';

export interface ILiveGivebackMetric {
  peakFloatingNetPnL: number;
  peakUnrealizedR: number;
  peakLtp: number;
  givebackAmount: number;
  givebackPercent: number; // 0 to 100%
  retentionPercent: number; // 0 to 100%
  threatLevel: GivebackThreatLevel;
  alertMessage?: string;
}

export type TargetLadderStepStatus = 'PENDING' | 'IN_PROGRESS' | 'MET' | 'EXECUTED';

export type CardDensityLevel = 'glance' | 'standard' | 'deep';
export type LiveWatcherSortMode = 'urgency' | 'entryTime';
export type LadderViewMode = 'classic' | 'vertical';

export interface IWatcherLayoutPreset {
  id: string;
  name: string;
  refreshIntervalSec: number;
  cardDensity: CardDensityLevel;
  ladderViewMode: LadderViewMode;
  sortMode: LiveWatcherSortMode;
  scalperHotkeysEnabled: boolean;
  isBuiltIn?: boolean;
}

export const DEFAULT_WATCHER_LAYOUT_PRESETS: IWatcherLayoutPreset[] = [
  {
    id: 'scalping',
    name: 'Scalping',
    refreshIntervalSec: 1,
    cardDensity: 'glance',
    ladderViewMode: 'vertical',
    sortMode: 'urgency',
    scalperHotkeysEnabled: true,
    isBuiltIn: true,
  },
  {
    id: 'positional',
    name: 'Positional',
    refreshIntervalSec: 30,
    cardDensity: 'standard',
    ladderViewMode: 'classic',
    sortMode: 'urgency',
    scalperHotkeysEnabled: false,
    isBuiltIn: true,
  },
  {
    id: 'deep_analytics',
    name: 'Deep Analytics',
    refreshIntervalSec: 5,
    cardDensity: 'deep',
    ladderViewMode: 'vertical',
    sortMode: 'urgency',
    scalperHotkeysEnabled: true,
    isBuiltIn: true,
  },
];

export interface ILiveAlertState {
  id: string;
  type: string;
  state: 'ACTIVE' | 'SNOOZED' | 'CLEARED' | 'RESOLVED';
  severity: number;
  enterCount: number;
  pingCount: number;
  tradeId?: string;
  symbol?: string;
  direction?: 'LONG' | 'SHORT';
  snoozedUntil?: string | null;
  clearedAt?: string | null;
  lastMetricValue?: string;
  firstAt: string;
  lastSentAt: string;
  updatedAt: string;
}

export type NextActionHintType =
  | 'STOP_BREACHED'
  | 'STOP_CRITICAL'
  | 'CRITICAL_REVERSAL'
  | 'LADDER_STEP_MET'
  | 'PROFIT_LEAKING'
  | 'TRADE_STAGNANT';

export interface INextActionHint {
  type: NextActionHintType;
  priority: number; // 1 (highest) to 6
  label: string;
  description: string;
  actionText: string;
  severity: 'error' | 'warning' | 'info';
  dialogType: 'CLOSE_ALL' | 'PARTIAL_LADDER' | 'CUSTOM_RULES' | 'TRAIL_STOP';
  dialogPayload?: {
    ladderStep?: 't1' | 't2' | 't3';
    suggestedExitRatio?: number; // e.g. 1.0 or 0.5
    suggestedNewStopLoss?: number;
    recommendedReason?: string;
  };
}

export interface ISuggestedMistake {
  id: string;
  label: string;
  description: string;
  severity: 'warning' | 'error';
}

export interface INormalizedPulseCheckIn {
  timestamp: string;
  emotion: string;
  notes?: string;
  currentLtp?: number;
  floatingNetPnL?: number;
  unrealizedR?: number;
}

export interface IPostTradeReviewData {
  mfeCaptureEfficiency: number; // 0 to 100%
  surrenderedGivebackPnl: number; // Peak MFE PnL - Net PnL (clamped >= 0)
  surrenderedGivebackPercent: number; // 0 to 100%
  executionGrade: 'A+' | 'A' | 'B+' | 'B' | 'C' | 'D' | 'F';
  gradeReason: string;
  suggestedMistakes: ISuggestedMistake[];
  pulseCheckIns: INormalizedPulseCheckIn[];
  lastPulseEmotion?: string;
}

export type InstitutionalExecutionAlgorithm = 'PEGGED_CHASE' | 'TWAP_SLICING' | 'INSTANT_MARKET';
export type TrancheDistributionMode = 'DEFENSIVE_50_30_20' | 'CONVEX_20_30_50' | 'EQUAL_SPLIT' | 'CUSTOM';
export type ExecutionAssetProfile = 'INDEX_FUTURES' | 'FOREX_COMMODITIES' | 'CRYPTO_EQUITIES' | 'CUSTOM';

export interface ICustomLadderRuleStep {
  name?: string;
  enabled?: boolean;
  isFreeRunner?: boolean;
  targetR?: number; // e.g. 1.0, 2.0, 3.0
  exitRatio: number; // e.g. 0.30, 0.50, 0.70, 1.0
  customLots?: number;
  trailAction: 'TRUE_BE_WITH_FEES' | 'NOMINAL_BE' | 'TRAIL_T1' | 'CUSTOM_POINTS' | 'NONE';
  trailPoints?: number;
  cushionTicks?: number; // Safety tick cushion beyond true BE (e.g. 2 ticks)
  autoExecuteEnabled?: boolean; // Per-step auto-execution arm toggle
}

export interface IDynamicTrailingRule {
  enabled: boolean;
  triggerR: number; // e.g. 1.5R (starts trailing after reaching this R)
  trailStepR?: number; // e.g. 0.5R step
  trailPoints?: number; // e.g. 15 points
  trailType: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE';
}

export interface IGivebackAutoExitRule {
  enabled: boolean;
  minPeakR: number; // e.g. 1.5R
  maxGivebackPercent: number; // e.g. 40% (if giveback >= 40%, auto-exit runner)
}

export interface IMisSquareOffRule {
  enabled: boolean;
  squareOffTime?: string; // e.g. "15:14"
}

export interface ICustomLadderRules {
  tradeId?: string;
  lotSize?: number;
  targetMode?: 'T1_ONLY' | 'T1_FREE_RUNNER' | 'TWO_TARGETS_RUNNER' | 'CLASSIC_THREE';
  distributionMode?: TrancheDistributionMode;
  executionAlgorithm?: InstitutionalExecutionAlgorithm;
  assetProfile?: ExecutionAssetProfile;
  openingBellFreezeEnabled?: boolean;
  openingBellFreezeMinutes?: number;
  macroNewsLockoutEnabled?: boolean;
  scaleInEnabled?: boolean;
  scaleInTriggerR?: number;
  scaleInSizePercent?: number;
  scaleInCondition?: 'AFTER_TRUE_BE' | 'AFTER_T1' | 'ALWAYS';
  telegramNotifyOnAutoExecution?: boolean;
  maxSlippagePercent?: number;
  maxSlippagePoints?: number;
  spreadSurgeProtectionEnabled?: boolean;
  spreadSurgeMultiplier?: number;
  antiLoopProtectionEnabled?: boolean;
  autoExecuteEnabled?: boolean;
  t1: ICustomLadderRuleStep;
  t2?: ICustomLadderRuleStep;
  t3?: ICustomLadderRuleStep;
  t4?: ICustomLadderRuleStep;
  t5?: ICustomLadderRuleStep;
  dynamicTrailing?: IDynamicTrailingRule;
  givebackAutoExit?: IGivebackAutoExitRule;
  misSquareOff?: IMisSquareOffRule;
  updatedAt?: string;
}

export interface ILiveWatcherDisplaySettings {
  autoExpandCharts?: boolean;          // Default: false (Collapsed by default)
  showChartIndicators?: boolean;       // Default: true
  showChartTradeLevels?: boolean;      // Default: true
  showChartVolume?: boolean;           // Default: true
  showPortfolioRiskBanner?: boolean;   // Default: true
  showCostBreakdown?: boolean;         // Default: true
  showSparklines?: boolean;            // Default: true
  showScalingLadder?: boolean;         // Default: true
  showGivebackMeter?: boolean;         // Default: true
  showActionHints?: boolean;           // Default: true
  showQuickActionButtons?: boolean;    // Default: true
  showOptionsGreeks?: boolean;         // Default: true
}

export const DEFAULT_LIVE_WATCHER_DISPLAY_SETTINGS: ILiveWatcherDisplaySettings = {
  autoExpandCharts: false,          // COLLAPSED BY DEFAULT!
  showChartIndicators: true,
  showChartTradeLevels: true,
  showChartVolume: true,
  showPortfolioRiskBanner: true,
  showCostBreakdown: true,
  showSparklines: true,
  showScalingLadder: true,
  showGivebackMeter: true,
  showActionHints: true,
  showQuickActionButtons: true,
  showOptionsGreeks: true,
};

export interface ILiveWatcherSettings {
  defaultAutoExecute: boolean;
  defaultTargetMode: 'T1_ONLY' | 'T1_FREE_RUNNER' | 'TWO_TARGETS_RUNNER' | 'CLASSIC_THREE';
  t1MultipleR: number; // e.g. 1.0
  t1ExitRatio: number; // e.g. 0.5 (50%)
  t1TrailingAction: 'TRUE_BE_WITH_FEES' | 'NOMINAL_BE' | 'CUSTOM_POINTS' | 'NONE';
  t1TrailPoints?: number;
  t2Enabled: boolean;
  t2MultipleR: number; // e.g. 2.0
  t2ExitRatio: number; // e.g. 0.25 (25%)
  t2TrailingAction: 'TRAIL_T1' | 'CUSTOM_POINTS' | 'NONE';
  t2TrailPoints?: number;
  isFreeRunner: boolean;
  t3MultipleR: number; // e.g. 3.0
  appliedScenarioName?: string;
  appliedAt?: string;
  symbolProfiles?: Record<string, ISymbolAutoExecutionProfile>;
  shadowTests?: IShadowTestConfig[];
  edgeDecayAlertsEnabled?: boolean;
  lastEdgeDecayAlertAt?: string;
  dynamicTrailingEnabled: boolean;
  dynamicTriggerR: number; // e.g. 1.5
  dynamicTrailType: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE';
  dynamicStepR?: number; // e.g. 0.5
  dynamicTrailPoints?: number; // e.g. 15
  autoBreakevenEnabled?: boolean; // Standalone Auto-BE trigger before T1
  autoBreakevenTriggerR?: number; // e.g. 0.8 or 1.0
  // Feature #2: Equity Kill-Switch & Green-Day Profit Lock
  equityKillSwitchEnabled?: boolean;
  dailyLossAutoFlattenPercent?: number; // e.g. 90% of daily loss limit triggers auto-flatten
  dailyProfitTargetLockEnabled?: boolean;
  dailyProfitTargetAmount?: number; // per-account currency amount (e.g. 10000 INR or 500 USD)
  dailyProfitTargetR?: number; // e.g. 3.0R
  dailyProfitTargetAction?: 'LOCK_BE' | 'FLATTEN_AND_LOCK';
  // Feature #3: Auto Stop-Loss on Open (Instrument-Wise & Data-Adaptive)
  nakedSlAutoRescueEnabled?: boolean;
  nakedSlRunIndependently?: boolean; // When true (default), attaches SL even if master Auto-Execute Live is OFF
  nakedSlMode?: AutoSlMode; // 'HYBRID_ADAPTIVE' | 'ATR_VOLATILITY' | 'HISTORICAL_MAE' | 'RISK_PERCENT' | 'FIXED_POINTS'
  nakedSlGraceSeconds?: number; // 0 = instant on open, or grace window in seconds (e.g. 45s)
  nakedSlRiskPercent?: number; // Max risk % of account balance (also acts as ceiling in adaptive modes)
  nakedSlDefaultPoints?: number; // Fixed points (FIXED_POINTS mode) or fallback stop distance in points
  nakedSlAtrMultiplier?: number; // e.g. 1.5x ATR(14)
  nakedSlAtrTimeframe?: '5m' | '15m'; // Live volatility candle timeframe
  nakedSlMaePercentile?: number; // e.g. 80 = P80 adverse excursion of past winning trades
  nakedSlMinPoints?: number; // Optional floor distance in points
  nakedSlMaxPoints?: number; // Optional ceiling distance in points
  // Feature #5: Pre-News Blackout, Weekend Gap & Stagnation Policies
  newsBlackoutPolicy?: 'LOCK_BE_IF_GREEN' | 'PARTIAL_50_AND_BE' | 'AUTO_FLATTEN_BEFORE_NEWS';
  newsBlackoutMinutesBefore?: number; // e.g. 3
  weekendGapShieldEnabled?: boolean;
  weekendFlattenMinutesBeforeClose?: number; // e.g. 15 mins before Friday NY close (21:00 UTC)
  stagnationAutoExitEnabled?: boolean;
  stagnationMinutes?: number; // e.g. 45
  stagnationMaxMoveR?: number; // e.g. 0.3R
  // Feature #7: Semi-Auto Confirmation / Countdown-Abort Mode
  executionConfirmationMode?: 'FULL_AUTO' | 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT';
  countdownAbortSeconds?: number; // e.g. 25s
  // Feature #8: Execution Resilience (Limit -> Market Fallback)
  limitFallbackToMarketSeconds?: number; // e.g. 15s (0 = disabled)
  // Feature #9: Guarded TradingView Webhook Auto-Entry
  webhookAutoEntryEnabled?: boolean;
  webhookExecutionSecret?: string;
  webhookDefaultAccountId?: string;
  webhookDefaultRiskPercent?: number; // e.g. 0.5% or 1.0%
  givebackAutoExitEnabled: boolean;
  givebackMinPeakR: number; // e.g. 1.5
  givebackMaxPercent: number; // e.g. 35
  misSquareOffEnabled: boolean;
  misSquareOffTime: string; // e.g. "15:14"
  scalperHotkeysEnabled: boolean;
  soundAlertsEnabled: boolean;
  defaultRefreshIntervalSec: number; // e.g. 5
  paperExecutionMode: boolean; // Paper / simulated broker execution mode
  serverSideExecutionEnabled: boolean; // Server worker executes ladder even when laptop/tab is closed
  executionAlgorithm?: InstitutionalExecutionAlgorithm; // Default: 'PEGGED_CHASE'
  maxSlippagePercent?: number; // e.g. 0.05%
  maxSlippagePoints?: number; // e.g. 2 index points
  spreadSurgeProtectionEnabled?: boolean; // Default: true
  spreadSurgeMultiplier?: number; // Default: 2.0x normal spread
  antiLoopProtectionEnabled?: boolean; // Default: true
  orderRateLimitPer5Sec?: number; // Default: 3
  targetDistributionMode?: TrancheDistributionMode; // Default: 'DEFENSIVE_50_30_20'
  beCushionTicks?: number; // Default: 2
  assetProfile?: ExecutionAssetProfile; // Default: 'INDEX_FUTURES'
  profileCustomizations?: Record<string, any>; // Persistent custom settings saved per asset profile (Crypto, Forex, Index)
  openingBellFreezeEnabled?: boolean; // Holds automated orders during session opening cross
  openingBellFreezeMinutes?: number; // Minutes to freeze after open (e.g. 5m)
  macroNewsLockoutEnabled?: boolean; // Pauses automated execution during high impact CPI/NFP releases
  scaleInEnabled?: boolean; // Auto scale-in (pyramiding) on positive edge expansion
  scaleInTriggerR?: number; // Minimum R milestone to scale-in (e.g. +1.5R)
  scaleInSizePercent?: number; // Quantity addition as % of initial volume (e.g. 25%)
  scaleInCondition?: 'AFTER_TRUE_BE' | 'AFTER_T1' | 'ALWAYS';
  telegramNotifyOnAutoExecution?: boolean; // Real-time Telegram push alerts on auto fills
  telegramAlertsEnabled: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
  telegramAlertEvents?: {
    stopThreatCritical?: boolean;
    givebackLeaking?: boolean;
    dailyLossBreached?: boolean;
    nakedPositionWarning?: boolean;
    tokenExpiryWarning?: boolean;
    ladderMilestoneReached?: boolean;
    tradeOpened?: boolean;
    tradeClosed?: boolean;
    eodSummaryDigest?: boolean;
    goldNewsReminder?: boolean;
    energyNewsReminder?: boolean;
    goldNewsResultAlert?: boolean;
    sessionTransition?: boolean;
  };
  lastDailyLossAlertDate?: string;
  lastDailyLossWarnDate?: string;
  lastMorningTokenAlertDate?: string;
  lastTokenExpiryAlertAt?: number;
  lastEodDigestDate?: string;
  slippageGuardPercent?: number; // e.g. 0.5% max price deviation before confirmation
  snoozeDefaultMin?: number; // e.g. 10 minutes
  quietHours?: {
    enabled: boolean;
    start: string; // "23:00"
    end: string; // "07:00"
  };
  telegramAlertPolicies?: Record<string, any>;
  hardDisciplineLockoutEnabled: boolean;
  hardDisciplineLockoutDurationMins: number;
  staleDataThresholdSeconds?: number;
  requireHoldToConfirm?: boolean;
  cardDensity?: CardDensityLevel;
  sortMode?: LiveWatcherSortMode;
  ladderViewMode?: LadderViewMode;
  layoutPresets?: IWatcherLayoutPreset[];
  activePresetId?: string;
  clearTelegramCredentials?: boolean;
  displaySettings?: ILiveWatcherDisplaySettings;
  telegramAttachLiveChart?: boolean;
  telegramChartTimeframe?: '1' | '3' | '5' | '15' | '30' | '60' | 'D' | string;
  goldNewsReminderMinutes?: number;
  goldNewsLeadTimesMinutes?: number[];
  goldNewsImpactFilter?: 'ALL_GOLD_MOVERS' | 'HIGH_IMPACT_ONLY';
  carPlayToken?: string;
  telegramForexPresets?: ITelegramForexPresets;
  telegramPinnedCockpitMessageId?: number;
  telegramPinnedCockpitChatId?: string | number;
  restrictTelegramTradeExecution?: boolean;
  enforceTelegramOrderGuardrails?: boolean;
  enforceAdaptiveDayRiskGuardrails?: boolean;
}

export interface ITelegramForexPresets {
  goldDefaultLot: number;
  goldSlPoints: number;
  goldRrRatio: number;
  ethDefaultLot: number;
  ethSlPrice: number;
  ethRrRatio: number;
  defaultDollarRisk: number;
}

export type DayRiskRegime = 'HOUSE_MONEY' | 'DEFENSIVE' | 'NEUTRAL';

export interface IAdaptiveDayRiskTier {
  bestOptionLot: number;
  bestOptionLabel: string;
  bestRisk: number;
  bestReward: number;
  microLot: number;
  microLabel: string;
  microRisk: number;
  microReward: number;
  conservativeLot: number;
  conservativeLabel: string;
  conservativeRisk: number;
  conservativeReward: number;
  presetLot: number;
  presetLabel: string;
  presetRisk: number;
  presetReward: number;
  extraRiskLot?: number;
  extraRiskLabel?: string;
  extraRisk?: number;
  extraRiskReward?: number;
  dollarBudgets: Array<{ amount: number; lot: number; label: string }>;
}

export interface IAdaptiveDayRiskState {
  regime: DayRiskRegime;
  regimeLabel: string;
  regimeBadge: string;
  todayRealizedPnL: number;
  todayFloatingPnL: number;
  todayTotalPnL: number;
  todayTradesCount: number;
  todayWinCount: number;
  todayLossCount: number;
  consecutiveLosses: number;
  todayPeakPnL: number;
  effectiveMaxDailyTrades: number;
  remainingTrades: number;
  bonusTradesEarned: number;
  isTradeLimitReached: boolean;
  effectiveDailyLossLimit: number;
  remainingDailyLossBuffer: number;
  isDailyLossBreached: boolean;
  targetDollarRisk: number;
  riskRationale: string;
  recommendedLadderNotes: string;
  accumulatedR?: number;
  capitalGrowthPct?: number;
  tiers: IAdaptiveDayRiskTier;
}

export const DEFAULT_TELEGRAM_FOREX_PRESETS: ITelegramForexPresets = {
  goldDefaultLot: 0.10,
  goldSlPoints: 35,
  goldRrRatio: 2.0,
  ethDefaultLot: 1.0,
  ethSlPrice: 30,
  ethRrRatio: 2.5,
  defaultDollarRisk: 50,
};

export const DEFAULT_LIVE_WATCHER_SETTINGS: ILiveWatcherSettings = {
  defaultAutoExecute: false,
  defaultTargetMode: 'TWO_TARGETS_RUNNER',
  t1MultipleR: 1.0,
  t1ExitRatio: 0.5,
  t1TrailingAction: 'TRUE_BE_WITH_FEES',
  t1TrailPoints: 15,
  t2Enabled: true,
  t2MultipleR: 2.0,
  t2ExitRatio: 0.25,
  t2TrailingAction: 'TRAIL_T1',
  t2TrailPoints: 30,
  isFreeRunner: true,
  t3MultipleR: 3.0,
  dynamicTrailingEnabled: false,
  dynamicTriggerR: 1.5,
  dynamicTrailType: 'STEP_R',
  dynamicStepR: 0.5,
  dynamicTrailPoints: 15,
  autoBreakevenEnabled: false,
  autoBreakevenTriggerR: 1.0,
  equityKillSwitchEnabled: false,
  dailyLossAutoFlattenPercent: 90,
  dailyProfitTargetLockEnabled: false,
  dailyProfitTargetAmount: 0,
  dailyProfitTargetR: 3.0,
  dailyProfitTargetAction: 'LOCK_BE',
  nakedSlAutoRescueEnabled: false,
  nakedSlRunIndependently: true,
  nakedSlMode: 'HYBRID_ADAPTIVE',
  nakedSlGraceSeconds: 0,
  nakedSlRiskPercent: 1.0,
  nakedSlDefaultPoints: 25,
  nakedSlAtrMultiplier: 1.5,
  nakedSlAtrTimeframe: '5m',
  nakedSlMaePercentile: 80,
  newsBlackoutPolicy: 'LOCK_BE_IF_GREEN',
  newsBlackoutMinutesBefore: 3,
  weekendGapShieldEnabled: false,
  weekendFlattenMinutesBeforeClose: 15,
  stagnationAutoExitEnabled: false,
  stagnationMinutes: 45,
  stagnationMaxMoveR: 0.3,
  executionConfirmationMode: 'FULL_AUTO',
  countdownAbortSeconds: 25,
  limitFallbackToMarketSeconds: 15,
  webhookAutoEntryEnabled: false,
  webhookDefaultRiskPercent: 1.0,
  givebackAutoExitEnabled: true,
  givebackMinPeakR: 1.5,
  givebackMaxPercent: 35,
  misSquareOffEnabled: false,
  misSquareOffTime: '15:14',
  scalperHotkeysEnabled: true,
  soundAlertsEnabled: true,
  defaultRefreshIntervalSec: 5,
  paperExecutionMode: false,
  serverSideExecutionEnabled: true,
  executionAlgorithm: 'PEGGED_CHASE',
  maxSlippagePercent: 0.05,
  maxSlippagePoints: 2,
  spreadSurgeProtectionEnabled: true,
  spreadSurgeMultiplier: 2.0,
  antiLoopProtectionEnabled: true,
  orderRateLimitPer5Sec: 3,
  targetDistributionMode: 'DEFENSIVE_50_30_20',
  beCushionTicks: 2,
  assetProfile: 'INDEX_FUTURES',
  profileCustomizations: {},
  openingBellFreezeEnabled: false,
  openingBellFreezeMinutes: 5,
  macroNewsLockoutEnabled: true,
  scaleInEnabled: false,
  scaleInTriggerR: 1.5,
  scaleInSizePercent: 25,
  scaleInCondition: 'AFTER_TRUE_BE',
  telegramNotifyOnAutoExecution: true,
  telegramAlertsEnabled: false,
  telegramAttachLiveChart: true,
  telegramChartTimeframe: '5',
  slippageGuardPercent: 0.5,
  snoozeDefaultMin: 10,
  quietHours: {
    enabled: false,
    start: '23:00',
    end: '07:00',
  },
  telegramAlertEvents: {
    stopThreatCritical: true,
    givebackLeaking: true,
    dailyLossBreached: true,
    nakedPositionWarning: true,
    tokenExpiryWarning: true,
    ladderMilestoneReached: true,
    tradeOpened: true,
    tradeClosed: true,
    eodSummaryDigest: true,
    goldNewsReminder: true,
    energyNewsReminder: true,
    goldNewsResultAlert: true,
    sessionTransition: true,
  },
  goldNewsReminderMinutes: 15,
  goldNewsLeadTimesMinutes: [15, 60],
  goldNewsImpactFilter: 'ALL_GOLD_MOVERS',
  hardDisciplineLockoutEnabled: false,
  hardDisciplineLockoutDurationMins: 60,
  staleDataThresholdSeconds: 10,
  requireHoldToConfirm: true,
  cardDensity: 'standard',
  sortMode: 'urgency',
  ladderViewMode: 'classic',
  layoutPresets: DEFAULT_WATCHER_LAYOUT_PRESETS,
  activePresetId: 'positional',
  displaySettings: DEFAULT_LIVE_WATCHER_DISPLAY_SETTINGS,
  telegramForexPresets: DEFAULT_TELEGRAM_FOREX_PRESETS,
  restrictTelegramTradeExecution: false,
  enforceTelegramOrderGuardrails: true,
  enforceAdaptiveDayRiskGuardrails: true,
};

export type AutoSlMode =
  | 'HYBRID_ADAPTIVE'
  | 'ATR_VOLATILITY'
  | 'HISTORICAL_MAE'
  | 'RISK_PERCENT'
  | 'FIXED_POINTS';

export interface IAdaptiveSlPreview {
  symbol: string;
  normalizedSymbol: string;
  mode: AutoSlMode;
  recommendedDistancePoints: number;
  sourceUsed: 'HYBRID' | 'ATR' | 'HISTORICAL_MAE' | 'RISK_PERCENT' | 'FIXED_POINTS';
  atrValue?: number | null;
  atrTimeframe?: '5m' | '15m';
  atrMultiplier?: number;
  atrDistancePoints?: number | null;
  historicalMaePoints?: number | null;
  historicalMedianSlPoints?: number | null;
  historicalSampleCount: number;
  maePercentile: number;
  maxRiskCapPoints?: number | null;
  wasRiskCapped?: boolean;
  wasClamped?: boolean;
  tickSize?: number;
  reason: string;
}

// Feature #4: Per-Account Auto-Execution Profile Overrides
export interface ISymbolAutoExecutionProfile {
  symbol: string; // Normalized uppercase symbol, e.g. 'XAUUSD', 'CRUDEOILMINI', 'NIFTY'
  enabled: boolean;
  defaultAutoExecute?: boolean;
  defaultTargetMode?: 'T1_ONLY' | 'T1_FREE_RUNNER' | 'TWO_TARGETS_RUNNER' | 'CLASSIC_THREE';
  t1MultipleR?: number;
  t1ExitRatio?: number;
  t1TrailingAction?: 'TRUE_BE_WITH_FEES' | 'NOMINAL_BE' | 'CUSTOM_POINTS' | 'NONE';
  t1TrailPoints?: number;
  beCushionTicks?: number;
  t2Enabled?: boolean;
  t2MultipleR?: number;
  t2ExitRatio?: number;
  t2TrailingAction?: 'TRAIL_T1' | 'CUSTOM_POINTS' | 'NONE';
  t2TrailPoints?: number;
  isFreeRunner?: boolean;
  t3MultipleR?: number;
  autoBreakevenEnabled?: boolean;
  autoBreakevenTriggerR?: number;
  dynamicTrailingEnabled?: boolean;
  dynamicTriggerR?: number;
  dynamicTrailType?: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE';
  dynamicStepR?: number;
  dynamicTrailPoints?: number;
  givebackAutoExitEnabled?: boolean;
  givebackMinPeakR?: number;
  givebackMaxPercent?: number;
  stagnationAutoExitEnabled?: boolean;
  stagnationMinutes?: number;
  stagnationMaxMoveR?: number;
  nakedSlAutoRescueEnabled?: boolean;
  nakedSlRunIndependently?: boolean;
  nakedSlMode?: AutoSlMode;
  nakedSlGraceSeconds?: number;
  nakedSlRiskPercent?: number;
  nakedSlDefaultPoints?: number;
  nakedSlAtrMultiplier?: number;
  nakedSlAtrTimeframe?: '5m' | '15m';
  nakedSlMaePercentile?: number;
  nakedSlMinPoints?: number;
  nakedSlMaxPoints?: number;
  appliedScenarioName?: string;
  appliedAt?: string;
}

export interface IAccountAutoExecutionProfile {
  enabled: boolean; // When true, overrides user global liveWatcherSettings for this account
  defaultAutoExecute?: boolean;
  defaultTargetMode?: 'T1_ONLY' | 'T1_FREE_RUNNER' | 'TWO_TARGETS_RUNNER' | 'CLASSIC_THREE';
  symbolProfiles?: Record<string, ISymbolAutoExecutionProfile>;
  t1MultipleR?: number;
  t1ExitRatio?: number;
  t1TrailingAction?: 'TRUE_BE_WITH_FEES' | 'NOMINAL_BE' | 'CUSTOM_POINTS' | 'NONE';
  t1TrailPoints?: number;
  beCushionTicks?: number;
  t2Enabled?: boolean;
  t2MultipleR?: number;
  t2ExitRatio?: number;
  t2TrailingAction?: 'TRAIL_T1' | 'CUSTOM_POINTS' | 'NONE';
  t2TrailPoints?: number;
  isFreeRunner?: boolean;
  t3MultipleR?: number;
  autoBreakevenEnabled?: boolean;
  autoBreakevenTriggerR?: number;
  appliedScenarioName?: string;
  appliedAt?: string;
  dynamicTrailingEnabled?: boolean;
  dynamicTriggerR?: number;
  dynamicTrailType?: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE';
  dynamicStepR?: number;
  dynamicTrailPoints?: number;
  givebackAutoExitEnabled?: boolean;
  givebackMinPeakR?: number;
  givebackMaxPercent?: number;
  equityKillSwitchEnabled?: boolean;
  dailyLossAutoFlattenPercent?: number;
  dailyProfitTargetLockEnabled?: boolean;
  dailyProfitTargetAmount?: number;
  dailyProfitTargetR?: number;
  dailyProfitTargetAction?: 'LOCK_BE' | 'FLATTEN_AND_LOCK';
  nakedSlAutoRescueEnabled?: boolean;
  nakedSlRunIndependently?: boolean;
  nakedSlMode?: AutoSlMode;
  nakedSlGraceSeconds?: number;
  nakedSlRiskPercent?: number;
  nakedSlDefaultPoints?: number;
  nakedSlAtrMultiplier?: number;
  nakedSlAtrTimeframe?: '5m' | '15m';
  nakedSlMaePercentile?: number;
  nakedSlMinPoints?: number;
  nakedSlMaxPoints?: number;
  newsBlackoutPolicy?: 'LOCK_BE_IF_GREEN' | 'PARTIAL_50_AND_BE' | 'AUTO_FLATTEN_BEFORE_NEWS';
  newsBlackoutMinutesBefore?: number;
  weekendGapShieldEnabled?: boolean;
  weekendFlattenMinutesBeforeClose?: number;
  stagnationAutoExitEnabled?: boolean;
  stagnationMinutes?: number;
  stagnationMaxMoveR?: number;
  scaleInEnabled?: boolean;
  scaleInTriggerR?: number;
  scaleInSizePercent?: number;
  scaleInCondition?: 'AFTER_TRUE_BE' | 'AFTER_T1' | 'ALWAYS';
  executionConfirmationMode?: 'FULL_AUTO' | 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT';
  countdownAbortSeconds?: number;
  limitFallbackToMarketSeconds?: number;
  misSquareOffEnabled?: boolean;
  misSquareOffTime?: string;
}

export type AutoExecutionAuditCategory =
  | 'DYNAMIC_TRAIL'
  | 'AUTO_BREAKEVEN'
  | 'LADDER_PARTIAL'
  | 'GIVEBACK_EXIT'
  | 'EQUITY_KILL_SWITCH'
  | 'DAILY_PROFIT_LOCK'
  | 'NAKED_SL_RESCUE'
  | 'NEWS_BLACKOUT'
  | 'WEEKEND_SHIELD'
  | 'STAGNATION_EXIT'
  | 'RISK_FREE_SCALE_IN'
  | 'SEMI_AUTO_APPROVAL'
  | 'WEBHOOK_AUTO_ENTRY'
  | 'LIMIT_MARKET_FALLBACK';

export type AutoExecutionAuditStatus =
  | 'EXECUTED'
  | 'PENDING_APPROVAL'
  | 'COUNTDOWN_ARMED'
  | 'APPROVED'
  | 'SKIPPED'
  | 'CANCELLED'
  | 'BLOCKED'
  | 'FAILED'
  | 'RETRIED_MARKET';

export interface IAutoExecutionAuditLog {
  id: string;
  userId: string;
  accountId?: string;
  accountName?: string;
  tradeId?: string;
  symbol?: string;
  category: AutoExecutionAuditCategory;
  action: string;
  status: AutoExecutionAuditStatus;
  reason: string;
  ltp?: number;
  quantity?: number;
  oldStopLoss?: number;
  newStopLoss?: number;
  orderId?: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface IPendingExecutionApproval {
  id: string;
  userId: string;
  accountId: string;
  tradeId?: string;
  symbol: string;
  direction?: 'LONG' | 'SHORT';
  category: AutoExecutionAuditCategory;
  pipelineAction: 'MODIFY_STOP_LOSS' | 'EXIT_POSITION' | 'PLACE_ORDER';
  mode: 'CONFIRM_TELEGRAM' | 'COUNTDOWN_ABORT';
  status: 'PENDING' | 'APPROVED' | 'AUTO_EXECUTED' | 'SKIPPED' | 'CANCELLED' | 'EXPIRED' | 'FAILED';
  summary: string;
  reason: string;
  payload: Record<string, any>;
  expiresAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
  createdAt: string;
}

export interface IShadowManualTrade {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  date: string; // YYYY-MM-DD
  entryTime: string; // ISO timestamp
  exitTime: string; // ISO timestamp
  entryPrice: number;
  stopLoss: number;
  exitPrice: number;
  riskAmount: number;
  currency: string;
  peakMfeR?: number;
  notes?: string;
  createdAt: string;
}

export interface IShadowTestConfig {
  id: string;
  name: string;
  ruleSummary: string;
  accountId?: string;
  accountName?: string;
  symbol?: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  rules: IAutoExecutionSimulationInput;
  durationDays: number; // e.g. 7 or 14
  startedAt: string; // ISO date
  expiresAt: string; // ISO date
  status: 'ACTIVE' | 'PROMOTED' | 'STOPPED';
  manualTrades?: IShadowManualTrade[];
  includedTradeIds?: string[];
  graduatedNotifiedAt?: string;
}

export interface IShadowTestScorecard {
  config: IShadowTestConfig;
  daysElapsed: number;
  daysRemaining: number;
  progressPercent: number;
  tradesEvaluated: number;
  manualTradesCount?: number;
  includedTradesCount?: number;
  skippedNoRiskCount?: number;
  skippedNoCandleCount?: number;
  candleReplayedCount: number;
  actualTotalR: number;
  shadowTotalR: number;
  deltaR: number;
  actualWinRate: number;
  shadowWinRate: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  beatingManual: boolean;
  readyToPromote: boolean;
  verdict: string;
}

export interface IEdgeDecayCheckItem {
  scopeType: 'GLOBAL' | 'ACCOUNT' | 'SYMBOL';
  scopeLabel: string;
  accountId?: string;
  symbol?: string;
  armedScenarioName: string;
  armedRuleSummary: string;
  tradesEvaluated: number;
  freshness: EdgeFreshnessBadge;
  freshnessLabel: string;
  freshnessReason: string;
  recent14dDeltaR: number;
  overallDeltaR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  isCooling: boolean;
  suggestedReplacementName?: string;
  suggestedReplacementSummary?: string;
  suggestedReplacementDeltaR?: number;
}

export interface IEdgeDecayReport {
  checkedAt: string;
  lookbackDays: number;
  items: IEdgeDecayCheckItem[];
  coolingCount: number;
  telegramSent: boolean;
}

export interface IAutoExecutionDirectionBest {
  direction: 'LONG' | 'SHORT';
  tradesCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualPrimaryPnL?: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export interface IAutoExecutionSessionBest {
  session: string;
  sessionLabel: string;
  tradesCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualPrimaryPnL?: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export type MarketRegimeType =
  | 'BULLISH_TREND'
  | 'BEARISH_TREND'
  | 'CONSOLIDATION'
  | 'VOLATILE_BREAKOUT';

export interface IAutoExecutionRegimeBest {
  regime: MarketRegimeType;
  regimeLabel: string;
  tradesCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualPrimaryPnL?: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export interface IRiskLabSlRow {
  multiplier: number;
  label: string;
  tradesEvaluated: number;
  simulatedTotalR: number;
  deltaVsBaselineR: number;
  simulatedWinRate: number;
  simulatedProfitFactor: number;
  simulatedMaxDrawdownR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
}

export interface IRiskLabSizingRow {
  id: string;
  label: string;
  description: string;
  tradesTaken: number;
  tradesSkippedByGuard: number;
  simulatedTotalR: number;
  deltaVsActualR: number;
  simulatedMaxDrawdownR: number;
  drawdownReductionR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
}

export interface IRiskLabResult {
  tradesEvaluated: number;
  candleReplayedCount: number;
  actualTotalR: number;
  actualMaxDrawdownR: number;
  slSensitivity: IRiskLabSlRow[];
  bestSlMultiplier: number;
  slInsight: string;
  sizingGuards: IRiskLabSizingRow[];
  bestSizingGuardId: string;
}

export interface IPortfolioLiveSimResult {
  tradesEvaluated: number;
  candleReplayedCount: number;
  actualTotalR: number;
  simulatedTotalR: number;
  deltaR: number;
  actualMaxDrawdownR: number;
  simulatedMaxDrawdownR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  bySymbol: Array<{
    symbol: string;
    ruleSource: 'SYMBOL' | 'ACCOUNT' | 'GLOBAL';
    ruleName: string;
    ruleSummary: string;
    tradesCount: number;
    actualTotalR: number;
    simulatedTotalR: number;
    deltaR: number;
    byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  }>;
  equityCurve: IAutoExecutionEquityPoint[];
}

export interface IAutoExecutionSimulationInput {
  accountId?: string;
  symbol?: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  marketRegime?: 'ALL' | MarketRegimeType;
  strategyName?: string;
  startDate?: string;
  endDate?: string;
  /** Optional constant-dollar-risk Stop-Loss multiplier (e.g. 0.75, 1.0, 1.25, 1.5, 2.0) */
  stopLossMultiplier?: number;
  /** Optional Daily Tilt Lock: skips remaining trades on a day once cumulative daily R <= -dailyMaxLossR */
  dailyMaxLossR?: number;
  /** Optional Loss-Streak Risk Scale: scales risk to this fraction (e.g. 0.5) after 2 consecutive losses until a win */
  lossStreakRiskScale?: number;
  autoBreakevenEnabled?: boolean;
  autoBreakevenTriggerR?: number;
  beCushionTicks?: number;
  t1MultipleR?: number;
  t1ExitRatio?: number;
  t1MoveSlToBe?: boolean;
  t2Enabled?: boolean;
  t2MultipleR?: number;
  t2ExitRatio?: number;
  /** Optional Final Runner Target (TP3 / Full Cap, e.g. 3R, 5R, 7R, 10R). Closes 100% of remaining weight at target. */
  finalTargetEnabled?: boolean;
  finalTargetR?: number;
  dynamicTrailingEnabled?: boolean;
  dynamicTriggerR?: number;
  dynamicTrailType?: 'STEP_R' | 'HIGH_WATER_POINTS' | 'SWING_CANDLE' | 'ATR_CHANDELIER';
  dynamicStepR?: number;
  dynamicTrailPoints?: number;
  /** Number of bars to look back for SWING_CANDLE trailing SL (default 3) */
  swingLookbackBars?: number;
  /** ATR multiplier for ATR_CHANDELIER trailing SL (default 2.0) */
  atrTrailMultiplier?: number;
  /** Risk-Free Pyramiding / Scale-In once SL is locked at Breakeven */
  scaleInEnabled?: boolean;
  scaleInTriggerR?: number;
  scaleInSizePercent?: number;
  /** Auto-flatten remaining position before Friday weekly close (21:00 UTC) */
  weekendGapShieldEnabled?: boolean;
  givebackAutoExitEnabled?: boolean;
  givebackMinPeakR?: number;
  givebackMaxPercent?: number;
  stagnationAutoExitEnabled?: boolean;
  stagnationMinutes?: number;
  stagnationMaxMoveR?: number;
  slippageRPerFill?: number;
  /** Optional asymmetric slippage for resting limit take-profit fills (defaults to slippageRPerFill when omitted) */
  limitSlippageR?: number;
  /** Optional asymmetric slippage for market stop-loss / giveback / time-stop exits (defaults to slippageRPerFill when omitted) */
  stopSlippageR?: number;
  onlyCandleReplayed?: boolean;
  /** When true, continues replaying stored OHLC candles beyond actual exitTime (strictly checking initial -1R SL first) to evaluate high-RR holds like 1:5 / 1:10. */
  allowPostExitCandles?: boolean;
}

export interface IAutoExecutionSimulationCurrencyBreakdown {
  currency: string;
  tradesCount: number;
  candleReplayedCount: number;
  actualNetPnL: number;
  simulatedNetPnL: number;
  deltaPnL: number;
  actualTotalR: number;
  simulatedTotalR: number;
  deltaR: number;
  actualTotalCosts?: number;
  simulatedTotalCosts?: number;
  deltaCosts?: number;
}

export interface IAutoExecutionSimulationTranche {
  label: string;
  weightPercent: number;
  exitR: number;
  frictionR: number;
  contributionR: number;
  grossPnL?: number;
  costMoney?: number;
  netPnL?: number;
  costR?: number;
  price?: number;
  timestamp?: string;
}

export interface IAutoExecutionSimulationTradeRow {
  tradeId: string;
  symbol: string;
  direction?: 'LONG' | 'SHORT';
  marketRegime?: MarketRegimeType;
  date: string;
  currency: string;
  replayMethod: 'CANDLE_REPLAY' | 'MFE_ESTIMATE';
  candleResolution?: string;
  candleCount?: number;
  entryPrice?: number;
  exitPrice?: number;
  initialStopLoss?: number;
  riskDistancePoints?: number;
  riskUnitMoney?: number;
  actualR: number;
  simulatedR: number;
  deltaR: number;
  actualPnL: number;
  simulatedPnL: number;
  deltaPnL: number;
  actualTotalCosts?: number;
  simulatedTotalCosts?: number;
  deltaCosts?: number;
  simulatedGrossPnL?: number;
  exitOrdersCount?: number;
  peakMfeR: number;
  estimatedFrictionR?: number;
  triggeredRules: string[];
  tranches: IAutoExecutionSimulationTranche[];
  formulaSummary: string;
}

export interface IAutoExecutionEquityPoint {
  index: number;
  date: string;
  symbol: string;
  actualCumR: number;
  simulatedCumR: number;
  deltaCumR: number;
}

export interface IAutoExecutionDrilldownBucket {
  key: string;
  label: string;
  tradesCount: number;
  candleReplayedCount: number;
  actualWinRate: number;
  simulatedWinRate: number;
  actualTotalR: number;
  simulatedTotalR: number;
  deltaR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
}

export type ConsistencyBadge =
  | 'CONSISTENT_EDGE'
  | 'MODERATE'
  | 'SINGLE_TRADE_SPIKE'
  | 'LOW_SAMPLE';

export interface IAutoExecutionConsistencyMetrics {
  consistencyScore: number; // 0 - 100
  badge: ConsistencyBadge;
  isSingleTradeSpike: boolean;
  top1ContributionPercent: number; // % of net extra gain (or sim profit) carried by #1 best trade
  top1TradeSymbol?: string;
  top1TradeDate?: string;
  top1TradeDeltaR?: number;
  exTop1SimulatedR: number;
  exTop1DeltaR: number;
  exTop1PrimaryPnL?: number;
  exTop1DeltaPrimaryPnL?: number;
  daysEvaluated: number;
  daysImproved: number;
  daysImprovedPercent: number;
  weeksEvaluated: number;
  weeksImproved: number;
  weeksImprovedPercent: number;
  equitySmoothnessPercent: number; // 0 - 100 R^2 linearity of simulated equity curve
  bootstrapBeatActualPercent: number; // 0 - 100 deterministic 400-run bootstrap probability
  summaryReason: string;
}

export type EdgeFreshnessBadge =
  | 'HOT_NOW'
  | 'STEADY'
  | 'COOLING'
  | 'RECENT_SURGE'
  | 'LOW_SAMPLE';

export interface IAutoExecutionPeriodWindow {
  windowKey: '7D' | '14D' | '30D' | '90D' | 'ALL';
  label: string;
  tradesCount: number;
  actualTotalR: number;
  simulatedTotalR: number;
  deltaR: number;
  actualWinRate: number;
  simulatedWinRate: number;
  beatsActual: boolean;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
}

export interface IAutoExecutionPeriodTelemetry {
  freshness: EdgeFreshnessBadge;
  freshnessLabel: string;
  freshnessReason: string;
  anchorDate?: string; // Latest trade date (YYYY-MM-DD) used for rolling windows
  recentWindows: IAutoExecutionPeriodWindow[];
  daysEvaluated: number;
  daysImproved: number;
  daysImprovedPercent: number;
  weeksEvaluated: number;
  weeksImproved: number;
  weeksImprovedPercent: number;
  monthsEvaluated: number;
  monthsImproved: number;
  monthsImprovedPercent: number;
  redDaysTurnedGreen: number;
  byWeek: IAutoExecutionDrilldownBucket[];
  byMonth: IAutoExecutionDrilldownBucket[];
}

export interface IAutoExecutionPeriodBestRow {
  periodKey: string; // '2026-12' | '2026-W50' | '2026-12-12'
  periodLabel: string; // 'Dec 2026' | '2026-W50' | '12 Dec'
  granularity: 'MONTH' | 'WEEK' | 'DAY';
  tradesCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualByCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  bestScenarioId: string;
  bestScenarioName: string;
  bestRuleSummary: string;
  bestSimulatedR: number;
  bestDeltaR: number;
  bestByCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  overallBestSimulatedR: number;
  overallBestDeltaR: number;
  overallBestByCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  overallMatchesBest: boolean;
}

export interface IAutoExecutionSimulationResult {
  tradesEvaluated: number;
  candleReplayedCount: number;
  mfeEstimatedCount: number;
  skippedNoRiskCount: number;
  candleCoveragePercent: number;
  totalCandlesScanned: number;
  tradesImproved: number;
  tradesHurt: number;
  tradesUnchanged: number;
  givebacksRescuedCount: number;
  choppyBeStopOutsCount: number;
  actualTotalR: number;
  simulatedTotalR: number;
  deltaR: number;
  actualWinRate: number;
  simulatedWinRate: number;
  actualProfitFactor: number;
  simulatedProfitFactor: number;
  actualMaxDrawdownR: number;
  simulatedMaxDrawdownR: number;
  totalFrictionR: number;
  consistency: IAutoExecutionConsistencyMetrics;
  periodTelemetry?: IAutoExecutionPeriodTelemetry;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  bySymbol: IAutoExecutionDrilldownBucket[];
  byDirection: IAutoExecutionDrilldownBucket[];
  byDate: IAutoExecutionDrilldownBucket[];
  equityCurve: IAutoExecutionEquityPoint[];
  topImpactedTrades: IAutoExecutionSimulationTradeRow[];
}

export type SimulationJobStage =
  | 'QUEUED'
  | 'LOADING_TRADES'
  | 'LOADING_CANDLES'
  | 'REPLAYING_BARS'
  | 'COMPUTING_METRICS'
  | 'COMPLETED'
  | 'FAILED';

export interface IAutoExecutionSimulationJobStatus {
  jobId: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  stage: SimulationJobStage;
  progressPercent: number;
  currentStatusText: string;
  processedTrades: number;
  totalTrades: number;
  candlesScanned: number;
  candleReplayedSoFar: number;
  elapsedMs: number;
  result?: IAutoExecutionSimulationResult;
  error?: string;
}

export type OptimizationObjective =
  | 'CONSISTENT_PROFIT'
  | 'RECENT_CONSISTENT'
  | 'BEST_EDGE'
  | 'MAX_PROFIT'
  | 'PROP_SAFE';

export type OptimizerScenarioCategory =
  | 'BASELINE'
  | 'PURE_AUTO_BE'
  | 'FIXED_RR_FULL'
  | 'HIGH_RR_RUNNER'
  | 'PARTIAL_LADDER'
  | 'DYNAMIC_TRAIL'
  | 'GIVEBACK_SHIELD'
  | 'HYBRID_PRO';

export type WalkForwardRobustness = 'ROBUST_EDGE' | 'MODERATE' | 'OVERFIT_RISK' | 'SMALL_SAMPLE';

export interface IAutoExecutionOptimizerInput {
  accountId?: string;
  symbol?: string;
  direction?: 'ALL' | 'LONG' | 'SHORT';
  session?: string;
  startDate?: string;
  endDate?: string;
  objective?: OptimizationObjective;
  slippageRPerFill?: number;
  onlyCandleReplayed?: boolean;
  allowPostExitCandles?: boolean;
  includeHighRrScenarios?: boolean;
  marketRegime?: 'ALL' | MarketRegimeType;
  strategyName?: string;
  /** When true (default), runs 2-stage fine neighborhood refinement around top winners */
  enableLocalRefinement?: boolean;
}

export interface IAutoExecutionOptimizerCandidate {
  id: string;
  rank: number;
  name: string;
  category: OptimizerScenarioCategory;
  categoryLabel: string;
  rrTierLabel?: string; // e.g. '1:1', '1:2', '1:3', '1:5', '1:7', '1:10'
  ruleSummary: string;
  rules: IAutoExecutionSimulationInput;
  // Core performance metrics
  simulatedTotalR: number;
  actualTotalR: number;
  deltaR: number;
  simulatedWinRate: number;
  actualWinRate: number;
  simulatedProfitFactor: number;
  actualProfitFactor: number;
  simulatedMaxDrawdownR: number;
  actualMaxDrawdownR: number;
  calmarRatio: number;
  givebacksRescuedCount: number;
  choppyBeStopOutsCount: number;
  tradesImproved: number;
  tradesHurt: number;
  totalFrictionR: number;
  byCurrency: IAutoExecutionSimulationCurrencyBreakdown[];
  /** Present when scope is single-currency (e.g. Elefin USD or FYERS INR) so ranking reflects true money profit */
  primaryCurrency?: string;
  actualPrimaryPnL?: number;
  simulatedPrimaryPnL?: number;
  deltaPrimaryPnL?: number;
  // Quant anti-overfitting & edge scoring
  edgeScore: number; // 0-100 composite score
  objectiveScore: number;
  robustness: WalkForwardRobustness;
  inSampleDeltaR?: number;
  outOfSampleDeltaR?: number;
  inSampleSimR?: number;
  outOfSampleSimR?: number;
  /** Multi-window rolling walk-forward pass telemetry (e.g. 2/3 OOS windows passed) */
  walkForwardWindowsPassed?: number;
  walkForwardWindowsTotal?: number;
  /** True when a scenario wins in isolation while both immediate catalog neighbors lose money (classic overfit peak) */
  isFragilePeak?: boolean;
  /** True when >50% of evaluated trades lacked exact OHLC candle replay */
  lowCandleConfidence?: boolean;
  /** True when generated by Stage-2 local neighborhood refinement */
  isLocallyRefined?: boolean;
  beatsActual: boolean;
  consistency: IAutoExecutionConsistencyMetrics;
  periodTelemetry?: IAutoExecutionPeriodTelemetry;
}

export interface IAutoExecutionRrTierSummary {
  rrMultiple: number;
  rrLabel: string; // e.g. '1:1', '1:2', '1:3', '1:5', '1:7', '1:10'
  scenariosTestedInTier: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export interface IAutoExecutionCategoryBest {
  category: OptimizerScenarioCategory;
  categoryLabel: string;
  description: string;
  scenariosTested: number;
  profitableCount: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export interface IAutoExecutionSymbolBest {
  symbol: string;
  tradesCount: number;
  candleReplayedCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualPrimaryPnL?: number;
  beatingActualCount: number;
  consistentEdgeCount: number;
  anyScenarioBeatsActual: boolean;
  bestConsistentScenario: IAutoExecutionOptimizerCandidate;
  maxProfitScenario: IAutoExecutionOptimizerCandidate;
}

export interface IAutoExecutionStrategyBest {
  strategyName: string;
  tradesCount: number;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  actualTotalR: number;
  actualPrimaryPnL?: number;
  bestScenario: IAutoExecutionOptimizerCandidate;
}

export interface IAutoExecutionOptimizerResult {
  objective: OptimizationObjective;
  symbolFilter?: string;
  tradesEvaluated: number;
  skippedNoRiskCount: number;
  candleReplayedCount: number;
  mfeEstimatedCount: number;
  candleCoveragePercent: number;
  totalCandlesScanned: number;
  allowPostExitCandles: boolean;
  isSingleCurrency: boolean;
  primaryCurrency?: string;
  anyScenarioBeatsActual: boolean;
  totalScenariosTested: number;
  profitableScenariosCount: number;
  beatingActualCount: number;
  consistentEdgeCount: number;
  robustEdgeCount: number;
  actualBaseline: IAutoExecutionOptimizerCandidate;
  bestConsistentScenario: IAutoExecutionOptimizerCandidate;
  maxProfitScenario: IAutoExecutionOptimizerCandidate;
  bestEdgeScenario: IAutoExecutionOptimizerCandidate;
  bestHighRrScenario: IAutoExecutionOptimizerCandidate | null;
  bestPropSafeScenario: IAutoExecutionOptimizerCandidate;
  categoryBest: IAutoExecutionCategoryBest[];
  rrTierMatrix: IAutoExecutionRrTierSummary[];
  bySymbolBest: IAutoExecutionSymbolBest[];
  byDirectionBest?: IAutoExecutionDirectionBest[];
  bySessionBest?: IAutoExecutionSessionBest[];
  byRegimeBest?: IAutoExecutionRegimeBest[];
  byStrategyBest?: IAutoExecutionStrategyBest[];
  bestByPeriod?: {
    byMonth: IAutoExecutionPeriodBestRow[];
    byWeek: IAutoExecutionPeriodBestRow[];
    byDay: IAutoExecutionPeriodBestRow[];
  };
  topScenarios: IAutoExecutionOptimizerCandidate[];
  allScenarios: IAutoExecutionOptimizerCandidate[];
  warnings: string[];
}

export type OptimizerJobStage =
  | 'QUEUED'
  | 'LOADING_TRADES'
  | 'LOADING_CANDLES'
  | 'SCANNING_SCENARIOS'
  | 'WALK_FORWARD_CHECK'
  | 'COMPLETED'
  | 'FAILED';

export interface IAutoExecutionOptimizerJobStatus {
  jobId: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  stage: OptimizerJobStage;
  progressPercent: number;
  currentStatusText: string;
  scenariosCompleted: number;
  totalScenarios: number;
  currentScenarioName?: string;
  bestSoFarName?: string;
  bestSoFarTotalR?: number;
  bestSoFarDeltaR?: number;
  totalTrades: number;
  candlesScanned: number;
  elapsedMs: number;
  result?: IAutoExecutionOptimizerResult;
  error?: string;
}

export interface IAutoExecutionAiLeakItem {
  title: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  impactSummary: string;
  explanation: string;
}

export interface IAutoExecutionAiAdvisorReport {
  headlineVerdict: string;
  confidenceGrade: 'HIGH' | 'MODERATE' | 'LOW_SAMPLE';
  recommendedProfileName: string;
  recommendedRules: IAutoExecutionSimulationInput;
  executiveAnalysis: string;
  whyWinnerWorks: string;
  detectedLeaks: IAutoExecutionAiLeakItem[];
  highRrVerdict: string;
  tomorrowRules: string[];
  cautionNotes: string[];
  isAiGenerated: boolean;
  modelUsed?: string;
  generatedAt: string;
}

export interface IWebhookAutoEntryPayload {
  symbol: string;
  direction: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
  entryPrice?: number;
  stopLoss: number;
  takeProfit?: number;
  riskPercent?: number;
  quantity?: number;
  accountId?: string;
  strategyName?: string;
  comment?: string;
}

export function createLadderRulesFromSettings(
  settings?: Partial<ILiveWatcherSettings>,
  tradeId?: string,
  lotSize?: number
): ICustomLadderRules {
  const s = { ...DEFAULT_LIVE_WATCHER_SETTINGS, ...settings };
  return {
    tradeId,
    lotSize,
    autoExecuteEnabled: s.defaultAutoExecute,
    targetMode: s.defaultTargetMode,
    distributionMode: s.targetDistributionMode,
    executionAlgorithm: s.executionAlgorithm,
    assetProfile: s.assetProfile,
    openingBellFreezeEnabled: s.openingBellFreezeEnabled,
    openingBellFreezeMinutes: s.openingBellFreezeMinutes,
    macroNewsLockoutEnabled: s.macroNewsLockoutEnabled,
    scaleInEnabled: s.scaleInEnabled,
    scaleInTriggerR: s.scaleInTriggerR,
    scaleInSizePercent: s.scaleInSizePercent,
    scaleInCondition: s.scaleInCondition,
    telegramNotifyOnAutoExecution: s.telegramNotifyOnAutoExecution,
    maxSlippagePercent: s.maxSlippagePercent,
    maxSlippagePoints: s.maxSlippagePoints,
    spreadSurgeProtectionEnabled: s.spreadSurgeProtectionEnabled,
    spreadSurgeMultiplier: s.spreadSurgeMultiplier,
    antiLoopProtectionEnabled: s.antiLoopProtectionEnabled,
    t1: {
      targetR: s.t1MultipleR,
      exitRatio: s.t1ExitRatio,
      trailAction: s.t1TrailingAction,
      trailPoints: s.t1TrailPoints,
      cushionTicks: s.beCushionTicks,
      autoExecuteEnabled: s.defaultAutoExecute,
    },
    t2: {
      enabled: s.t2Enabled,
      targetR: s.t2MultipleR,
      exitRatio: s.t2ExitRatio,
      trailAction: s.t2TrailingAction,
      trailPoints: s.t2TrailPoints,
      autoExecuteEnabled: s.defaultAutoExecute,
    },
    t3: {
      enabled: s.isFreeRunner || s.t3MultipleR > 0,
      targetR: s.isFreeRunner ? 0 : s.t3MultipleR,
      exitRatio: 1.0,
      trailAction: 'NONE',
      isFreeRunner: s.isFreeRunner,
      autoExecuteEnabled: s.defaultAutoExecute,
    },
    dynamicTrailing: {
      enabled: s.dynamicTrailingEnabled,
      triggerR: s.dynamicTriggerR,
      trailType: s.dynamicTrailType,
      trailStepR: s.dynamicStepR,
      trailPoints: s.dynamicTrailPoints,
    },
    givebackAutoExit: {
      enabled: s.givebackAutoExitEnabled,
      minPeakR: s.givebackMinPeakR,
      maxGivebackPercent: s.givebackMaxPercent,
    },
    misSquareOff: {
      enabled: s.misSquareOffEnabled,
      squareOffTime: s.misSquareOffTime,
    },
  };
}

export interface ILadderStrategyPreset {
  id: string;
  name: string;
  description: string;
  icon?: string;
  badge?: string;
  rules: Omit<ICustomLadderRules, 'tradeId' | 'lotSize' | 'updatedAt'>;
}

export const DEFAULT_LADDER_STRATEGY_PRESETS: ILadderStrategyPreset[] = [
  {
    id: 'INSTITUTIONAL_DEFENSIVE',
    name: '🛡️ Institutional Defensive (50/30/20)',
    description: 'Front-loaded bankroll protection: 50% @ +1.0R (True BE + Fees + 2 Ticks), 30% @ +2.0R, 20% Trailing Runner with Smart Routing',
    badge: '50/30/20 Bankroll Protect',
    rules: {
      targetMode: 'TWO_TARGETS_RUNNER',
      distributionMode: 'DEFENSIVE_50_30_20',
      executionAlgorithm: 'PEGGED_CHASE',
      maxSlippagePercent: 0.05,
      spreadSurgeProtectionEnabled: true,
      autoExecuteEnabled: false,
      t1: {
        targetR: 1.0,
        exitRatio: 0.50,
        trailAction: 'TRUE_BE_WITH_FEES',
        cushionTicks: 2,
        autoExecuteEnabled: false,
      },
      t2: {
        enabled: true,
        targetR: 2.0,
        exitRatio: 0.30,
        trailAction: 'TRAIL_T1',
        autoExecuteEnabled: false,
      },
      t3: {
        enabled: true,
        isFreeRunner: true,
        targetR: 0,
        exitRatio: 1.0,
        trailAction: 'NONE',
        autoExecuteEnabled: false,
      },
      dynamicTrailing: {
        enabled: true,
        triggerR: 1.5,
        trailType: 'STEP_R',
        trailStepR: 0.5,
      },
      givebackAutoExit: {
        enabled: true,
        minPeakR: 1.5,
        maxGivebackPercent: 35,
      },
    },
  },
  {
    id: 'INSTITUTIONAL_CONVEX',
    name: '📈 Institutional Convex Runner (20/30/50)',
    description: 'Trend-following expectancy maximizer: 20% @ +1.0R, 30% @ +2.5R, 50% Trailing Runner riding market structure',
    badge: '20/30/50 High Expectancy',
    rules: {
      targetMode: 'TWO_TARGETS_RUNNER',
      distributionMode: 'CONVEX_20_30_50',
      executionAlgorithm: 'PEGGED_CHASE',
      maxSlippagePercent: 0.05,
      spreadSurgeProtectionEnabled: true,
      autoExecuteEnabled: false,
      t1: {
        targetR: 1.0,
        exitRatio: 0.20,
        trailAction: 'TRUE_BE_WITH_FEES',
        cushionTicks: 2,
        autoExecuteEnabled: false,
      },
      t2: {
        enabled: true,
        targetR: 2.5,
        exitRatio: 0.30,
        trailAction: 'TRAIL_T1',
        autoExecuteEnabled: false,
      },
      t3: {
        enabled: true,
        isFreeRunner: true,
        targetR: 0,
        exitRatio: 1.0,
        trailAction: 'NONE',
        autoExecuteEnabled: false,
      },
      dynamicTrailing: {
        enabled: true,
        triggerR: 2.0,
        trailType: 'STEP_R',
        trailStepR: 0.5,
      },
      givebackAutoExit: {
        enabled: true,
        minPeakR: 2.0,
        maxGivebackPercent: 30,
      },
    },
  },
  {
    id: 'SCALP_1R',
    name: '⚡ Quick Scalp (1R)',
    description: '100% exit at +1.0R with nominal breakeven locking',
    badge: '1R Complete',
    rules: {
      targetMode: 'T1_ONLY',
      autoExecuteEnabled: false,
      t1: {
        targetR: 1.0,
        exitRatio: 1.0,
        trailAction: 'NOMINAL_BE',
      },
      dynamicTrailing: { enabled: false, triggerR: 1.5, trailType: 'STEP_R' },
      givebackAutoExit: { enabled: false, minPeakR: 1.0, maxGivebackPercent: 30 },
    },
  },
  {
    id: 'MOMENTUM_RUNNER',
    name: '🚀 Momentum Runner',
    description: 'Scale 50% @ +1.2R with True BE (fees protected), 25% @ +2.5R, and let 25% run',
    badge: '1.2R / 2.5R / Runner',
    rules: {
      targetMode: 'TWO_TARGETS_RUNNER',
      autoExecuteEnabled: false,
      t1: {
        targetR: 1.2,
        exitRatio: 0.5,
        trailAction: 'TRUE_BE_WITH_FEES',
        trailPoints: 15,
      },
      t2: {
        enabled: true,
        targetR: 2.5,
        exitRatio: 0.25,
        trailAction: 'TRAIL_T1',
        trailPoints: 30,
      },
      t3: {
        enabled: true,
        isFreeRunner: true,
        targetR: 0,
        exitRatio: 1.0,
        trailAction: 'NONE',
      },
      dynamicTrailing: {
        enabled: true,
        triggerR: 2.0,
        trailType: 'STEP_R',
        trailStepR: 0.5,
      },
      givebackAutoExit: {
        enabled: true,
        minPeakR: 1.5,
        maxGivebackPercent: 35,
      },
    },
  },
  {
    id: 'CLASSIC_CONSERVATIVE',
    name: '🎯 Conservative 1:2:3',
    description: 'Even 33% scaling at 1R, 2R, and 3R with progressive stop trailing',
    badge: '1R / 2R / 3R',
    rules: {
      targetMode: 'CLASSIC_THREE',
      autoExecuteEnabled: false,
      t1: {
        targetR: 1.0,
        exitRatio: 0.33,
        trailAction: 'TRUE_BE_WITH_FEES',
      },
      t2: {
        enabled: true,
        targetR: 2.0,
        exitRatio: 0.33,
        trailAction: 'TRAIL_T1',
      },
      t3: {
        enabled: true,
        isFreeRunner: false,
        targetR: 3.0,
        exitRatio: 1.0,
        trailAction: 'NONE',
      },
      dynamicTrailing: { enabled: false, triggerR: 1.5, trailType: 'STEP_R' },
      givebackAutoExit: { enabled: true, minPeakR: 2.0, maxGivebackPercent: 40 },
    },
  },
  {
    id: 'EXPIRY_HERO_ZERO',
    name: '🔥 Expiry Hero-Zero',
    description: 'Aggressive 50% scale at +2.0R with tight 35% giveback protection',
    badge: '2R / 4R / High Vol',
    rules: {
      targetMode: 'TWO_TARGETS_RUNNER',
      autoExecuteEnabled: false,
      t1: {
        targetR: 2.0,
        exitRatio: 0.5,
        trailAction: 'TRUE_BE_WITH_FEES',
        trailPoints: 20,
      },
      t2: {
        enabled: true,
        targetR: 4.0,
        exitRatio: 0.25,
        trailAction: 'TRAIL_T1',
      },
      t3: {
        enabled: true,
        isFreeRunner: true,
        targetR: 0,
        exitRatio: 1.0,
        trailAction: 'NONE',
      },
      dynamicTrailing: {
        enabled: true,
        triggerR: 2.5,
        trailType: 'STEP_R',
        trailStepR: 1.0,
      },
      givebackAutoExit: {
        enabled: true,
        minPeakR: 2.0,
        maxGivebackPercent: 35,
      },
    },
  },
];

export interface ILiveTargetLadderStep {
  targetIndex: number; // 1, 2, 3, 4, 5
  name: string; // 'T1 (+1.0R)', 'T2 (+2.0R)', 'Runner (+3.0R)'
  targetR: number; // 1.0, 2.0, 3.0
  targetPrice: number;
  plannedExitRatio: number; // e.g. 0.50, 0.33
  plannedExitQty: number; // units e.g. 65
  plannedExitLots?: number; // whole lots e.g. 1
  lotSize?: number;
  suggestedStopLoss: number; // e.g. entryPrice (BE) for T1, +1R for T2
  suggestedStopLabel: string; // 'Move Stop to Breakeven (₹9859.10)'
  distancePoints: number;
  distancePercent: number;
  progressPercent: number; // 0 to 100%
  status: TargetLadderStepStatus;
  isActionable: boolean; // true if reached or currently met
  isFreeRunner?: boolean;
  autoExecuteEnabled?: boolean;
  cushionTicks?: number;
}

export interface IScaleInTriggerState {
  enabled: boolean;
  triggerR: number;
  triggerPrice: number;
  plannedAddLots: number;
  plannedAddQty: number;
  isTriggered: boolean;
  condition: 'AFTER_TRUE_BE' | 'AFTER_T1' | 'ALWAYS';
}

export interface ILiveTargetLadder {
  initialRiskPoints: number;
  initialRiskAmount: number;
  lotSize?: number;
  totalLots?: number;
  trueBreakevenPrice?: number;
  nominalBreakevenPrice?: number;
  feeBufferPoints?: number;
  distributionMode?: TrancheDistributionMode;
  executionAlgorithm?: InstitutionalExecutionAlgorithm;
  assetProfile?: ExecutionAssetProfile;
  openingBellFreezeEnabled?: boolean;
  maxSlippagePercent?: number;
  spreadSurgeProtectionEnabled?: boolean;
  steps: ILiveTargetLadderStep[];
  activeStepIndex: number; // 1, 2, 3
  executedSteps?: string[];
  scaleInState?: IScaleInTriggerState;
}

export type MoneynessState = 'DEEP_ITM' | 'ITM' | 'ATM' | 'OTM' | 'DEEP_OTM';
export type StagnationThreat = 'ACTIVE' | 'EXTENDED' | 'STAGNANT_MOMENTUM_EXHAUSTED' | 'THETA_BLEEDING';
export type DirectionalBias =
  | 'STRONGLY_BULLISH'
  | 'BULLISH'
  | 'NEUTRAL_HEDGED'
  | 'BEARISH'
  | 'STRONGLY_BEARISH';

export interface IOptionsGreeksResult {
  price: number;
  delta: number;
  gamma: number;
  thetaAnnual: number;
  thetaDaily: number;
  thetaHourly: number;
  vega: number;
  impliedVolatility: number;
  moneyness: MoneynessState;
  moneynessRatio: number;
  distanceToStrikePoints: number;
  distanceToStrikePercent: number;
}

export interface IPositionGreeksSummary {
  unitGreeks: IOptionsGreeksResult;
  positionDelta: number;
  cashDeltaSensitivity: number;
  positionThetaDaily: number;
  positionThetaHourly: number;
  positionVega: number;
  moneyness: MoneynessState;
  timeToExpiryHours: number;
  timeToExpiryDays: number;
  isNearExpiry: boolean;
  ivCrushWarning: boolean;
}

export interface ITradeStagnationMetric {
  minutesOpen: number;
  minutesSincePeakMfe: number;
  pnlVelocityPerMinute: number;
  rVelocityPerMinute: number;
  isStagnant: boolean;
  stagnationThreat: StagnationThreat;
  holdingEfficiencyScore: number;
  timeStopSuggested: boolean;
  message: string;
}

export interface IPortfolioRiskResult {
  totalOpenPositions: number;
  netDirectionalDelta: number;
  netDirectionalBias: DirectionalBias;
  totalThetaBurnPerHour: number;
  totalDailyThetaBurn: number;
  conflictingPositionsWarning: boolean;
  conflictingDetails: string[];
  underlyingExposure: Record<string, {
    count: number;
    netLots: number;
    directionalBias: 'LONG' | 'SHORT' | 'MIXED';
    floatingPnL: number;
  }>;
}

export type LiveConnectionState = 'LIVE' | 'DELAYED' | 'STALE' | 'DISCONNECTED' | 'MARKET_CLOSED';

export interface ILiveDataHealth {
  provider: LiveQuoteProvider;
  connectionState: LiveConnectionState;
  lastTickAt?: string | Date | null;
  tickAgeMs: number;
  tickAgeSeconds: number;
  isStale: boolean;
  staleThresholdSeconds: number;
  isTokenExpired: boolean;
  tokenExpiresAt?: string | Date | null;
  tokenRemainingMs?: number | null;
  tokenRemainingMinutes?: number | null;
  tokenRemainingSeconds?: number;
  tokenCountdownStr?: string | null;
  isMarketOpen?: boolean;
  canExecuteBroker: boolean;
  brokerExecutionBlockedReason?: string | null;
}

export interface ILiveOpenTradeMetric {
  tradeId: string;
  symbol: string;
  direction: Direction;
  quantity: number;
  contractMultiplier?: number;
  lotSize?: number;
  totalLots?: number;
  currency?: string;
  accountBroker?: string;
  tags?: string[];
  isMt5?: boolean;
  trueBreakevenPrice?: number;
  nominalBreakevenPrice?: number;
  feeBufferPoints?: number;
  entryPrice: number;
  currentLtp: number;
  priceDeltaPoints: number;
  priceDeltaPercent: number;
  floatingGrossPnL: number;
  estimatedCharges: number;
  floatingNetPnL: number;
  initialRiskAmount: number | null;
  initialStopLoss?: number | null;
  unrealizedR: number | null;
  stopLoss: number | null;
  target: number | null;
  distanceToStopPoints: number | null;
  distanceToStopTicks: number | null;
  distanceToStopPercent: number | null;
  bufferRatio?: number | null;
  stopThreatLevel: StopThreatLevel;
  distanceToTargetPoints: number | null;
  distanceToTargetTicks: number | null;
  targetProgressPercent: number | null;
  tickSize: number;
  provider: LiveQuoteProvider;
  asOf: string | Date;
  giveback?: ILiveGivebackMetric;
  targetLadder?: ILiveTargetLadder;
  customLadderRules?: ICustomLadderRules;
  executedLadderSteps?: string[];
  optionsGreeks?: IPositionGreeksSummary;
  stagnation?: ITradeStagnationMetric;
  underlying?: string;
  sparkline?: Array<{ timestamp: number; pnl: number; r: number; price: number; isLowestMae?: boolean; isPeakMfe?: boolean }>;
  hasRestingBrokerSl?: boolean;
  isNakedPosition?: boolean;
  restingSlOrderId?: string;
  restingSlPrice?: number;
  setupEdgeStats?: {
    setupName?: string;
    totalSampleTrades: number;
    winRate: number;
    avgMfeR: number;
    avgMaeR: number;
    expectancyR: number;
    confidenceLevel: 'HIGH' | 'MODERATE' | 'LOW';
  };
  serverAutoExecutionArmed?: boolean;
  dataHealth?: ILiveDataHealth;
  nextActionHint?: INextActionHint | null;
}

export interface ILiveWatcherSummary {
  openTradesCount: number;
  totalFloatingGrossPnL: number;
  totalEstimatedCharges: number;
  totalFloatingNetPnL: number;
  totalRiskCapital: number;
  portfolioUnrealizedR: number | null;
  profitableCount: number;
  losingCount: number;
  breakevenCount: number;
  positions: ILiveOpenTradeMetric[];
  provider: LiveQuoteProvider;
  asOf: string | Date;
  portfolioRisk?: IPortfolioRiskResult;
  dataHealth?: ILiveDataHealth;
}

// ==========================================
// WEEKLY REVIEW CONTRACTS
// ==========================================

export type FocusRuleSource = 'SUGGESTED' | 'CUSTOM';

export interface IFocusRuleMetric {
  type:
    | 'MAX_DAILY_LOSS_BREACH'
    | 'MISTAKE_COUNT'
    | 'TEMPLATE_PAUSE'
    | 'REPEAT_TEMPLATE'
    | 'MAINTAIN_DISCIPLINE'
    | 'CUSTOM';
  tag?: MistakeTag | string;
  templateId?: string;
  templateName?: string;
  target?: number;
  [key: string]: any;
}

export interface IFocusRule {
  code: string;
  text: string;
  metric?: IFocusRuleMetric;
  source?: FocusRuleSource;
}

export interface IFocusRuleEvaluation {
  followed: boolean | null;
  actual: any;
  target: any;
  note: string;
}

export interface IWeeklyMistakeItem {
  tag: MistakeTag | string;
  count: number;
  totalLoss: number;
  tradeIds: string[];
}

export interface IWeeklyTemplateItem {
  templateId?: string;
  name: string;
  n: number;
  shrunkExpectancy: number;
  expectancyUnit?: 'R' | 'CURRENCY';
  sampleSizeWarning: boolean;
  winRate: number;
  netPnL: number;
  tradeIds: string[];
}

export interface IWeeklyDisciplineDay {
  date: string;
  dayOfWeek: string;
  rating: number | null;
  tradesCount: number;
  hasJournal: boolean;
  journalId?: string;
}

export interface IWeeklyDailyLossBreach {
  date: string;
  maxDailyLoss: number;
  currentDailyLoss: number;
  breachAmount: number;
  tradesCount: number;
  tradeIds: string[];
}

export interface IWeeklyTiltDay {
  date: string;
  tradeId: string;
  symbol: string;
  score: number;
  level: string;
  explanation: string;
}

export interface IWeeklyOvertradingDay {
  date: string;
  tradesCount: number;
  maxDailyTrades: number;
  tradeIds: string[];
}

export interface IWeeklyRiskEvents {
  dailyLossBreaches: IWeeklyDailyLossBreach[];
  highTiltDays: IWeeklyTiltDay[];
  overtradingDays: IWeeklyOvertradingDay[];
  unjournaledDaysCount: number;
  unjournaledDates: string[];
}

export interface IWeeklyWeekdayItem {
  day: string;
  netPnL: number;
  tradesCount: number;
  winRate: number;
  tradeIds: string[];
}

export interface IWeeklySessionItem {
  session: string;
  netPnL: number;
  tradesCount: number;
  winRate: number;
  tradeIds: string[];
}

export interface IWeeklyReviewSnapshot {
  weekSummary: {
    tradeCount: number;
    closedCount: number;
    netPnL: number;
    grossPnL: number;
    totalCosts: number;
    winRate: number;
    profitFactor: number;
    expectancy: number;
    sumRealizedR: number;
    avgRealizedR: number;
    maxDrawdown: number;
    rCoveragePercent: number;
    winsCount: number;
    lossesCount: number;
    breakevenCount: number;
    rCount: number;
    tradeIds: string[];
  };
  vsPreviousWeek: {
    deltaNetPnL: number;
    deltaWinRate: number;
    deltaAvgRealizedR: number;
    deltaAvgDiscipline: number;
  };
  mistakes: {
    items: IWeeklyMistakeItem[];
    topMistake: IWeeklyMistakeItem | null;
    topMistakes: IWeeklyMistakeItem[];
  };
  templates: {
    items: IWeeklyTemplateItem[];
    bestTemplate: IWeeklyTemplateItem | null;
    worstTemplate: IWeeklyTemplateItem | null;
  };
  discipline: {
    averageRating: number;
    dailyRatings: IWeeklyDisciplineDay[];
    trendDirection: 'IMPROVED' | 'DECLINED' | 'STABLE';
  };
  riskEvents: IWeeklyRiskEvents;
  sessionsAndWeekdays: {
    byWeekday: IWeeklyWeekdayItem[];
    bySession: IWeeklySessionItem[];
    bestWeekday: { day: string; netPnL: number } | null;
    worstWeekday: { day: string; netPnL: number } | null;
    bestSession: { session: string; netPnL: number } | null;
    worstSession: { session: string; netPnL: number } | null;
  };
  focusRuleSuggestion: IFocusRule;
  isEmpty: boolean;
}

export type WeeklyReviewStatus = 'DRAFT' | 'FINALIZED';

export interface IWeeklyReview {
  id?: string;
  userId: string;
  week: string; // YYYY-Www
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  accountId?: string | null;
  snapshot: IWeeklyReviewSnapshot;
  generatedAt: string;
  focusRule?: IFocusRule;
  previousFocusEvaluation?: IFocusRuleEvaluation;
  notes?: string;
  status: WeeklyReviewStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface ISystemBackupStatus {
  configured: boolean;
  lastRunAt?: string | null;
  lastSuccessAt?: string | null;
  result?: 'OK' | 'FAILED' | 'SUSPICIOUS' | null;
  durationMs?: number;
  sizeBytes?: number;
  uploadedKey?: string;
  error?: string;
  isStale?: boolean;
}

export interface ISystemStatusResponse {
  tradeCount: number;
  accountCount: number;
  attachmentCount: number;
  database: string;
  privacyMode: string;
  appVersion: string;
  backup: ISystemBackupStatus;
}

export interface IEconomicCalendarEvent {
  id: string;
  title: string;
  country: string;
  impact: 'HIGH' | 'MEDIUM';
  isGoldMover: boolean;
  timestamp: string;
  istTimeStr: string;
  countdownStr: string;
  minutesUntil: number;
  forecast: string;
  previous: string;
  actual?: string;
  actualNum?: number;
  deviation?: string;
  deviationDirection?: 'BEAT' | 'MISS' | 'IN_LINE';
  actualBiasOutcome?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  actualSummaryNote?: string;
  releasedAt?: string;
  status: 'BLACKOUT_NOW' | 'IMMINENT' | 'TODAY' | 'UPCOMING' | 'JUST_RELEASED';
  goldImpactNote?: string;
  goldBias?: 'BULLISH_IF_LOW' | 'BEARISH_IF_HIGH' | 'HIGH_VOLATILITY' | 'NEUTRAL';
  recommendedAction?: string;
}

export interface IEconomicCalendarOverview {
  source: 'FOREX_FACTORY_LIVE' | 'SCHEDULE_FALLBACK';
  fetchedAt: string;
  activeAlert: {
    level: 'BLACKOUT' | 'IMMINENT' | 'TODAY' | 'CLEAR';
    headline: string;
    subtext: string;
    eventTitle?: string;
    minutesUntil?: number;
  };
  upcomingEvents: IEconomicCalendarEvent[];
  goldNewsReminderSettings?: {
    enabled: boolean;
    leadTimesMinutes: number[];
    impactFilter: 'ALL_GOLD_MOVERS' | 'HIGH_IMPACT_ONLY';
  };
}

// ==========================================
// Pre-Trade Execution Checklist System
// ==========================================

export type PreTradeChecklistEnforcementMode = 'OFF' | 'ADVISORY' | 'STRICT';
export type PreTradeChecklistItemSource = 'AUTO_GUARD' | 'GLOBAL' | 'STRATEGY';
export type PreTradeChecklistAutoStatus = 'PASS' | 'WARN' | 'FAIL';
export type PreTradeChecklistRuleCategory = 'STRUCTURE' | 'RISK' | 'PSYCHOLOGY' | 'EXECUTION';

export interface IPreTradeChecklistRule {
  id: string;
  label: string;
  required: boolean;
  category?: PreTradeChecklistRuleCategory;
  active?: boolean;
}

export interface IPreTradeChecklistAutoGuardConfig {
  checkDailyLoss: boolean;
  checkMaxTrades: boolean;
  checkMaxOpenTrades: boolean;
  checkRevengeCooldown: boolean;
  checkHighImpactNews: boolean;
  checkMinRiskReward: boolean;
  checkPropGuardrails: boolean;
  checkPostLossRiskEscalation?: boolean;
  checkPostProfitOvertrading?: boolean;
  checkUnreviewedPreviousTrade?: boolean;
}

export interface IPreTradeChecklistSettings {
  enforcementMode: PreTradeChecklistEnforcementMode;
  telegramGateEnabled: boolean;
  requireOverrideReason: boolean;
  minRiskRewardDefault: number;
  postProfitCooldownMinutes?: number;
  maxDailyWinsBeforePause?: number;
  autoGuards: IPreTradeChecklistAutoGuardConfig;
  globalRules: IPreTradeChecklistRule[];
}

export const DEFAULT_PRE_TRADE_CHECKLIST_SETTINGS: IPreTradeChecklistSettings = {
  enforcementMode: 'ADVISORY',
  telegramGateEnabled: false,
  requireOverrideReason: true,
  minRiskRewardDefault: 1.5,
  postProfitCooldownMinutes: 15,
  maxDailyWinsBeforePause: 3,
  autoGuards: {
    checkDailyLoss: true,
    checkMaxTrades: true,
    checkMaxOpenTrades: true,
    checkRevengeCooldown: true,
    checkHighImpactNews: true,
    checkMinRiskReward: true,
    checkPropGuardrails: true,
    checkPostLossRiskEscalation: true,
    checkPostProfitOvertrading: true,
    checkUnreviewedPreviousTrade: false,
  },
  globalRules: [
    {
      id: 'htf-bias-liquidity',
      label: 'Higher-timeframe bias & key liquidity level confirmed',
      required: true,
      category: 'STRUCTURE',
      active: true,
    },
    {
      id: 'sl-beyond-invalidation',
      label: 'Stop Loss placed beyond structural invalidation (not arbitrary)',
      required: true,
      category: 'RISK',
      active: true,
    },
    {
      id: 'position-size-within-plan',
      label: 'Position size calculated within max risk budget per trade',
      required: true,
      category: 'RISK',
      active: true,
    },
    {
      id: 'calm-mental-state',
      label: 'Calm & objective mindset (zero FOMO, boredom, or revenge urge)',
      required: true,
      category: 'PSYCHOLOGY',
      active: true,
    },
    {
      id: 'session-and-target-clear',
      label: 'Inside valid trading session with clear Target / management plan',
      required: false,
      category: 'EXECUTION',
      active: true,
    },
  ],
};

export type ChecklistPresetKey =
  | 'PROP_SURVIVAL'
  | 'SMC_PRICE_ACTION'
  | 'INDIA_FNO_DISCIPLINE'
  | 'DISCIPLINE_20_TRADE';

export interface IChecklistRulePreset {
  key: ChecklistPresetKey;
  label: string;
  description: string;
  recommendedMode: PreTradeChecklistEnforcementMode;
  minRiskRewardDefault: number;
  rules: IPreTradeChecklistRule[];
}

export const CHECKLIST_RULE_PRESETS: Record<ChecklistPresetKey, IChecklistRulePreset> = {
  PROP_SURVIVAL: {
    key: 'PROP_SURVIVAL',
    label: 'Prop Firm Survival Pack',
    description: 'Strict drawdown, news-window, and stop-loss protection built for funded challenges.',
    recommendedMode: 'STRICT',
    minRiskRewardDefault: 2.0,
    rules: [
      {
        id: 'prop-daily-buffer',
        label: 'Remaining daily drawdown buffer is comfortably above 2x planned trade risk',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'prop-hard-sl',
        label: 'Hard Stop Loss is defined at structural invalidation (never mental SL)',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'prop-news-clear',
        label: 'Verified no restricted high-impact red-folder news within ±15 minutes',
        required: true,
        category: 'EXECUTION',
        active: true,
      },
      {
        id: 'prop-htf-aligned',
        label: 'Setup aligns with HTF bias and clean liquidity sweep / structure shift',
        required: true,
        category: 'STRUCTURE',
        active: true,
      },
      {
        id: 'prop-no-revenge',
        label: 'Zero tilt, FOMO, or attempt to win back a prior loss',
        required: true,
        category: 'PSYCHOLOGY',
        active: true,
      },
    ],
  },
  SMC_PRICE_ACTION: {
    key: 'SMC_PRICE_ACTION',
    label: 'SMC / Price Action Pack',
    description: 'Liquidity sweep, HTF bias, displacement confirmation, and disciplined R:R sizing.',
    recommendedMode: 'ADVISORY',
    minRiskRewardDefault: 2.0,
    rules: [
      {
        id: 'smc-htf-poi',
        label: 'Higher-timeframe bias & key Point of Interest (OB / FVG / S&R) confirmed',
        required: true,
        category: 'STRUCTURE',
        active: true,
      },
      {
        id: 'smc-liquidity-mss',
        label: 'Liquidity swept + clean Market Structure Shift (MSS) with displacement',
        required: true,
        category: 'STRUCTURE',
        active: true,
      },
      {
        id: 'smc-sl-invalidation',
        label: 'Stop Loss placed beyond actual sweep extreme & lot size calculated to exact risk %',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'smc-killzone',
        label: 'Inside active London / New York killzone with clear opposing liquidity target',
        required: false,
        category: 'EXECUTION',
        active: true,
      },
      {
        id: 'smc-calm-mindset',
        label: 'Calm, patient execution — waiting for candle close instead of chasing',
        required: true,
        category: 'PSYCHOLOGY',
        active: true,
      },
    ],
  },
  INDIA_FNO_DISCIPLINE: {
    key: 'INDIA_FNO_DISCIPLINE',
    label: 'India F&O Anti-Overtrading Pack',
    description: 'Guards against expiry gamma traps, chasing option spikes, and over-leveraging.',
    recommendedMode: 'ADVISORY',
    minRiskRewardDefault: 1.5,
    rules: [
      {
        id: 'fno-spot-level',
        label: 'Entry triggered off underlying Spot/Futures structure (not random option chart)',
        required: true,
        category: 'STRUCTURE',
        active: true,
      },
      {
        id: 'fno-lot-cap',
        label: 'Lot size calculated strictly from max INR risk per trade (no averaging losers)',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'fno-system-sl',
        label: 'System Stop Loss level pre-defined before clicking Buy/Sell',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'fno-session-window',
        label: 'Outside first 5-min noise & aware of 15:15 IST MIS auto square-off',
        required: false,
        category: 'EXECUTION',
        active: true,
      },
      {
        id: 'fno-no-overtrade',
        label: 'Zero revenge trading or impulse re-entry after a stopped-out trade',
        required: true,
        category: 'PSYCHOLOGY',
        active: true,
      },
    ],
  },
  DISCIPLINE_20_TRADE: {
    key: 'DISCIPLINE_20_TRADE',
    label: '20-Trade Discipline Challenge Pack',
    description: 'Strict process-first checklist aligned with the 7 core 20-Trade Challenge rules.',
    recommendedMode: 'STRICT',
    minRiskRewardDefault: 1.5,
    rules: [
      {
        id: 'disc-predefined-plan',
        label: 'Predefined entry, SL and exit plan locked before entry',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'disc-position-size',
        label: 'Position size calculated before entry within fixed risk cap',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'disc-no-post-loss-bump',
        label: 'No increasing risk or lot size after a previous loss',
        required: true,
        category: 'RISK',
        active: true,
      },
      {
        id: 'disc-no-chasing',
        label: 'Inside planned entry zone — zero chasing missed setups or FOMO',
        required: true,
        category: 'STRUCTURE',
        active: true,
      },
      {
        id: 'disc-no-profit-overtrade',
        label: 'Calm after wins — zero emotional overtrading after profits',
        required: true,
        category: 'PSYCHOLOGY',
        active: true,
      },
      {
        id: 'disc-record-emotion',
        label: 'Emotional state honestly recorded in SetupMint before & after trade',
        required: true,
        category: 'PSYCHOLOGY',
        active: true,
      },
    ],
  },
};

export interface IPropFirmOnboardingPreset {
  key: string;
  firm: 'THE5ERS' | 'FTMO' | 'FUNDED_NEXT' | 'CUSTOM';
  brokerLabel: string;
  planName: string;
  initialBalance: number;
  dailyLossLimitPercent: number;
  maxLossLimitPercent: number;
  targetProfitPercent: number;
  minTradingDays: number;
}

export const PROP_FIRM_ONBOARDING_PRESETS: IPropFirmOnboardingPreset[] = [
  {
    key: 'THE5ERS_5K',
    firm: 'THE5ERS',
    brokerLabel: 'The5ers',
    planName: 'High Stakes $5K (Phase 1)',
    initialBalance: 5000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 8,
    minTradingDays: 3,
  },
  {
    key: 'THE5ERS_10K',
    firm: 'THE5ERS',
    brokerLabel: 'The5ers',
    planName: 'High Stakes $10K (Phase 1)',
    initialBalance: 10000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 8,
    minTradingDays: 3,
  },
  {
    key: 'THE5ERS_25K',
    firm: 'THE5ERS',
    brokerLabel: 'The5ers',
    planName: 'High Stakes $25K (Phase 1)',
    initialBalance: 25000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 8,
    minTradingDays: 3,
  },
  {
    key: 'FTMO_10K',
    firm: 'FTMO',
    brokerLabel: 'FTMO',
    planName: 'FTMO Challenge $10K',
    initialBalance: 10000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 10,
    minTradingDays: 4,
  },
  {
    key: 'FTMO_100K',
    firm: 'FTMO',
    brokerLabel: 'FTMO',
    planName: 'FTMO Challenge $100K',
    initialBalance: 100000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 10,
    minTradingDays: 4,
  },
  {
    key: 'FUNDED_NEXT_15K',
    firm: 'FUNDED_NEXT',
    brokerLabel: 'FundedNext',
    planName: 'Stellar 2-Step $15K',
    initialBalance: 15000,
    dailyLossLimitPercent: 5,
    maxLossLimitPercent: 10,
    targetProfitPercent: 8,
    minTradingDays: 5,
  },
];

export interface IPreTradeChecklistSnapshotItem {
  id?: string;
  label: string;
  source: PreTradeChecklistItemSource;
  required: boolean;
  checked: boolean;
  category?: PreTradeChecklistRuleCategory;
  autoStatus?: PreTradeChecklistAutoStatus;
  detail?: string;
}

export interface IPreTradeChecklistSnapshot {
  completedAt: string;
  enforcementMode: PreTradeChecklistEnforcementMode;
  scorePercent: number;
  totalCount: number;
  checkedCount: number;
  requiredCount: number;
  requiredPassedCount: number;
  passedAllRequired: boolean;
  overridden: boolean;
  overrideReason?: string;
  strategyId?: string;
  strategyName?: string;
  variantKey?: string;
  items: IPreTradeChecklistSnapshotItem[];
}

export interface IPreTradeChecklistEvaluateInput {
  accountId?: string;
  strategyId?: string;
  variantKey?: string;
  symbol?: string;
  direction?: 'LONG' | 'SHORT' | 'BUY' | 'SELL';
  entryPrice?: number;
  stopLossPrice?: number;
  targetPrice?: number;
  quantity?: number;
  riskPercent?: number;
  plannedRiskAmount?: number;
}

export interface IPreTradeChecklistEvaluateResult {
  settings: IPreTradeChecklistSettings;
  autoGuards: IPreTradeChecklistSnapshotItem[];
  globalItems: IPreTradeChecklistSnapshotItem[];
  strategyItems: IPreTradeChecklistSnapshotItem[];
  strategyName?: string;
  variantName?: string;
  accountName?: string;
  currencySymbol?: string;
  summary: {
    autoPassCount: number;
    autoWarnCount: number;
    autoFailCount: number;
    totalAutoCount: number;
    canProceedWithoutOverride: boolean;
    blockers: string[];
  };
}

// ============================================================================
// CUSTOMIZABLE DISCIPLINE CHALLENGE & ANALYTICS TYPES (MULTI-ACCOUNT)
// ============================================================================

export type DisciplineChallengeStatus = 'PREPARING' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

export type DisciplineAccountMode = 'ALL' | 'SINGLE' | 'MULTI';

export type DisciplineRuleCategory =
  | 'PLAN'
  | 'RISK'
  | 'PSYCHOLOGY'
  | 'EXECUTION'
  | 'REVIEW'
  | 'CUSTOM';

export type DisciplineRuleSeverity = 'CRITICAL' | 'STANDARD';

export type DisciplineEvaluatorType =
  | 'PREDEFINED_PLAN'
  | 'POSITION_SIZE_CAP'
  | 'NO_POST_LOSS_RISK_INCREASE'
  | 'NO_CHASING_ENTRY'
  | 'MAX_DAILY_TRADES'
  | 'NO_POST_PROFIT_OVERTRADING'
  | 'MIN_RISK_REWARD'
  | 'PRETRADE_CHECKLIST_CLEARED'
  | 'EMOTIONAL_STATE_LOGGED'
  | 'TRADE_REVIEWED'
  | 'MANUAL';

/** @deprecated Kept for backward compatibility; custom challenges accept any rule ID string */
export type DisciplineRuleKey = string;

export type DisciplineRuleStatus = 'PASS' | 'FAIL' | 'PENDING';

export type DisciplineTradeProcessStatus = 'CLEAN' | 'PENDING_REVIEW' | 'PARTIAL' | 'BROKEN';

export interface IDisciplineRuleParams {
  // PREDEFINED_PLAN
  requireStopLoss?: boolean;
  requireTarget?: boolean;
  disallowWidenedStop?: boolean;
  // POSITION_SIZE_CAP
  maxRiskPercent?: number;
  requireRiskCalc?: boolean;
  maxQtyTolerancePercent?: number;
  // NO_POST_LOSS_RISK_INCREASE
  maxRiskMultiplier?: number;
  checkRevengeFlag?: boolean;
  // NO_CHASING_ENTRY
  maxChaseR?: number;
  maxChasePercent?: number;
  checkFomoTags?: boolean;
  // MAX_DAILY_TRADES
  maxDailyTrades?: number;
  // NO_POST_PROFIT_OVERTRADING
  postProfitCooldownMinutes?: number;
  maxDailyWinsBeforePause?: number;
  checkEuphoriaEmotions?: boolean;
  maxPostWinSizeMultiplier?: number;
  // MIN_RISK_REWARD
  minRR?: number;
  // PRETRADE_CHECKLIST_CLEARED
  minScorePercent?: number;
  disallowOverride?: boolean;
  // EMOTIONAL_STATE_LOGGED
  requireBefore?: boolean;
  requireAfter?: boolean;
  // TRADE_REVIEWED
  requireExplicitSignOff?: boolean;
  requireLesson?: boolean;
  // MANUAL
  defaultPending?: boolean;
}

export interface IDisciplineCustomRule {
  id: string;
  label: string;
  description?: string;
  category: DisciplineRuleCategory;
  severity: DisciplineRuleSeverity;
  active: boolean;
  evaluatorType: DisciplineEvaluatorType;
  params?: IDisciplineRuleParams;
}

export interface IDisciplineEvaluatorCatalogItem {
  type: DisciplineEvaluatorType;
  label: string;
  description: string;
  defaultCategory: DisciplineRuleCategory;
  defaultParams: IDisciplineRuleParams;
}

export const DISCIPLINE_EVALUATOR_CATALOG: IDisciplineEvaluatorCatalogItem[] = [
  {
    type: 'PREDEFINED_PLAN',
    label: 'Predefined Entry, SL & Exit Plan',
    description: 'Verifies initial Stop Loss, optional Target plan, and zero widened-SL events.',
    defaultCategory: 'PLAN',
    defaultParams: { requireStopLoss: true, requireTarget: true, disallowWidenedStop: true },
  },
  {
    type: 'POSITION_SIZE_CAP',
    label: 'Position Size & Max Risk % Cap',
    description: 'Verifies risk budget was calculated before entry and stays within your max risk % cap.',
    defaultCategory: 'RISK',
    defaultParams: { maxRiskPercent: 1.0, requireRiskCalc: true, maxQtyTolerancePercent: 5 },
  },
  {
    type: 'NO_POST_LOSS_RISK_INCREASE',
    label: 'No Increasing Risk After Losses',
    description: 'Checks that risk/size never escalates above the previous losing trade.',
    defaultCategory: 'RISK',
    defaultParams: { maxRiskMultiplier: 1.05, checkRevengeFlag: true },
  },
  {
    type: 'NO_CHASING_ENTRY',
    label: 'No Chasing Missed Setups / FOMO',
    description: 'Flags FOMO/chase tags, FOMO emotion, or adverse entry drift beyond planned zone.',
    defaultCategory: 'PSYCHOLOGY',
    defaultParams: { maxChaseR: 0.35, maxChasePercent: 1.0, checkFomoTags: true },
  },
  {
    type: 'MAX_DAILY_TRADES',
    label: 'Max Daily Trades Cap',
    description: 'Enforces a hard daily cap on total trades taken in a single calendar day.',
    defaultCategory: 'EXECUTION',
    defaultParams: { maxDailyTrades: 3 },
  },
  {
    type: 'NO_POST_PROFIT_OVERTRADING',
    label: 'No Emotional Overtrading After Profits',
    description: 'Enforces post-win cooldown, max daily wins pause, and euphoric re-entry detection.',
    defaultCategory: 'PSYCHOLOGY',
    defaultParams: {
      postProfitCooldownMinutes: 15,
      maxDailyWinsBeforePause: 3,
      checkEuphoriaEmotions: true,
      maxPostWinSizeMultiplier: 1.15,
    },
  },
  {
    type: 'MIN_RISK_REWARD',
    label: 'Minimum Planned Risk-to-Reward (R:R)',
    description: 'Verifies planned Target vs. initial SL meets your minimum R:R ratio.',
    defaultCategory: 'PLAN',
    defaultParams: { minRR: 1.5 },
  },
  {
    type: 'PRETRADE_CHECKLIST_CLEARED',
    label: 'Pre-Trade Checklist Cleared',
    description: 'Verifies SetupMint Pre-Trade Checklist was completed above your threshold without override.',
    defaultCategory: 'EXECUTION',
    defaultParams: { minScorePercent: 100, disallowOverride: true },
  },
  {
    type: 'EMOTIONAL_STATE_LOGGED',
    label: 'Emotional State Recorded',
    description: 'Checks that emotional state is recorded in SetupMint before and/or after the trade.',
    defaultCategory: 'PSYCHOLOGY',
    defaultParams: { requireBefore: false, requireAfter: false },
  },
  {
    type: 'TRADE_REVIEWED',
    label: 'Post-Trade Review Completed',
    description: 'Tracks explicit post-trade review sign-off and/or written lesson learned.',
    defaultCategory: 'REVIEW',
    defaultParams: { requireExplicitSignOff: true, requireLesson: false },
  },
  {
    type: 'MANUAL',
    label: 'Custom Personal Rule (Self-Audit)',
    description: 'Any custom rule you define in your own words and grade Pass/Fail per trade.',
    defaultCategory: 'CUSTOM',
    defaultParams: { defaultPending: false },
  },
];

export interface IDisciplinePrepItem {
  id: string;
  key?: string;
  label: string;
  description?: string;
  checked: boolean;
  checkedAt?: string;
}

export type DisciplineChallengeTemplateKey = 'CLASSIC_20_TRADE' | 'PROP_SURVIVAL' | 'BLANK';

export interface IDisciplineChallengeTemplate {
  key: DisciplineChallengeTemplateKey;
  label: string;
  description: string;
  defaultTargetTrades: number | null;
  rules: IDisciplineCustomRule[];
  prepChecklist: Array<{ id: string; label: string; description: string }>;
}

export const DISCIPLINE_CHALLENGE_TEMPLATES: Record<
  DisciplineChallengeTemplateKey,
  IDisciplineChallengeTemplate
> = {
  CLASSIC_20_TRADE: {
    key: 'CLASSIC_20_TRADE',
    label: '20-Trade Classic Discipline (7 Rules)',
    description: 'Editable 7-rule process framework covering plan, sizing, post-loss lock, no chasing, post-profit pacing, emotion & review.',
    defaultTargetTrades: 20,
    rules: [
      {
        id: 'PREDEFINED_PLAN',
        label: 'Predefined entry, SL and exit plan',
        description: 'Entry trigger, hard initial Stop Loss, and exit target defined before execution; SL never widened.',
        category: 'PLAN',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'PREDEFINED_PLAN',
        params: { requireStopLoss: true, requireTarget: true, disallowWidenedStop: true },
      },
      {
        id: 'POSITION_SIZE_CALCULATED',
        label: 'Position size calculated before entry',
        description: 'Quantity computed from risk budget before entry and kept within max risk % cap.',
        category: 'RISK',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'POSITION_SIZE_CAP',
        params: { maxRiskPercent: 1.0, requireRiskCalc: true, maxQtyTolerancePercent: 5 },
      },
      {
        id: 'NO_POST_LOSS_RISK_INCREASE',
        label: 'No increasing risk after losses',
        description: 'After any losing trade, keep next trade risk/size at or below the prior loss.',
        category: 'RISK',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'NO_POST_LOSS_RISK_INCREASE',
        params: { maxRiskMultiplier: 1.05, checkRevengeFlag: true },
      },
      {
        id: 'NO_CHASING_MISSED_SETUPS',
        label: 'No chasing missed setups',
        description: 'Wait for your planned zone with zero FOMO, late chase entries, or impulse spikes.',
        category: 'PSYCHOLOGY',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'NO_CHASING_ENTRY',
        params: { maxChaseR: 0.35, maxChasePercent: 1.0, checkFomoTags: true },
      },
      {
        id: 'NO_POST_PROFIT_OVERTRADING',
        label: 'No emotional overtrading after profits',
        description: 'Respect daily trade cap & post-win cooldown so euphoria never gives back profits.',
        category: 'PSYCHOLOGY',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'NO_POST_PROFIT_OVERTRADING',
        params: {
          maxDailyTrades: 3,
          postProfitCooldownMinutes: 15,
          maxDailyWinsBeforePause: 3,
          checkEuphoriaEmotions: true,
          maxPostWinSizeMultiplier: 1.15,
        },
      },
      {
        id: 'EMOTIONAL_STATE_RECORDED',
        label: 'Record emotional state in SetupMint',
        description: 'Log your honest emotional state before and/or after every trade in SetupMint.',
        category: 'PSYCHOLOGY',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'EMOTIONAL_STATE_LOGGED',
        params: { requireBefore: false, requireAfter: false },
      },
      {
        id: 'TRADE_REVIEWED',
        label: 'Review every completed trade',
        description: 'Complete a post-trade review and explicit Reviewed sign-off for every closed trade.',
        category: 'REVIEW',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'TRADE_REVIEWED',
        params: { requireExplicitSignOff: true, requireLesson: false },
      },
    ],
    prepChecklist: [
      {
        id: 'prep-plan',
        label: 'Predefined entry, SL and exit plan',
        description: 'Commit to never clicking buy/sell without a hard stop and planned exit target.',
      },
      {
        id: 'prep-size',
        label: 'Position size calculated before entry',
        description: 'Use the Risk Calculator before entry to lock lot size inside risk cap.',
      },
      {
        id: 'prep-post-loss',
        label: 'No increasing risk after losses',
        description: 'Zero martingale or revenge sizing after red trades.',
      },
      {
        id: 'prep-no-chase',
        label: 'No chasing missed setups',
        description: 'Let missed moves go — another A+ setup will always come.',
      },
      {
        id: 'prep-post-profit',
        label: 'No emotional overtrading after profits',
        description: 'Protect green sessions with cooldowns and daily trade limits.',
      },
      {
        id: 'prep-emotion',
        label: 'Record emotional state in SetupMint',
        description: 'Tag your honest emotional state before/after every execution.',
      },
      {
        id: 'prep-review',
        label: 'Review every completed trade',
        description: 'Sign off every closed trade with a lesson before moving on.',
      },
    ],
  },
  PROP_SURVIVAL: {
    key: 'PROP_SURVIVAL',
    label: 'Prop Firm Survival Block',
    description: 'Strict drawdown, R:R, checklist gate, and anti-tilt rules built for funded accounts.',
    defaultTargetTrades: 20,
    rules: [
      {
        id: 'prop-hard-sl-target',
        label: 'Hard SL & minimum 1:2 R:R defined before entry',
        description: 'Mandatory initial SL, exit target, and zero stop widening.',
        category: 'PLAN',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'PREDEFINED_PLAN',
        params: { requireStopLoss: true, requireTarget: true, disallowWidenedStop: true },
      },
      {
        id: 'prop-min-rr',
        label: 'Planned R:R at least 1:2',
        description: 'Reject low-asymmetry entries below 1:2 R:R.',
        category: 'PLAN',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'MIN_RISK_REWARD',
        params: { minRR: 2.0 },
      },
      {
        id: 'prop-risk-half-pct',
        label: 'Max 0.5% risk per trade',
        description: 'Conservative prop risk cap to protect daily & max drawdown.',
        category: 'RISK',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'POSITION_SIZE_CAP',
        params: { maxRiskPercent: 0.5, requireRiskCalc: true, maxQtyTolerancePercent: 5 },
      },
      {
        id: 'prop-no-post-loss-bump',
        label: 'Zero risk escalation after losses',
        description: 'Hold or halve risk after any losing trade.',
        category: 'RISK',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'NO_POST_LOSS_RISK_INCREASE',
        params: { maxRiskMultiplier: 1.0, checkRevengeFlag: true },
      },
      {
        id: 'prop-daily-cap-2',
        label: 'Maximum 2 trades per day',
        description: 'Wait only for A+ killzone setups.',
        category: 'EXECUTION',
        severity: 'CRITICAL',
        active: true,
        evaluatorType: 'MAX_DAILY_TRADES',
        params: { maxDailyTrades: 2 },
      },
      {
        id: 'prop-checklist-100',
        label: 'Pre-Trade Checklist 100% cleared (no override)',
        description: 'Every prop order must clear the pre-trade execution gate.',
        category: 'EXECUTION',
        severity: 'STANDARD',
        active: true,
        evaluatorType: 'PRETRADE_CHECKLIST_CLEARED',
        params: { minScorePercent: 100, disallowOverride: true },
      },
    ],
    prepChecklist: [
      {
        id: 'prep-prop-dd',
        label: 'Daily & max drawdown buffers verified',
        description: 'Confirm risk per trade leaves ≥ 4R buffer inside daily drawdown limit.',
      },
      {
        id: 'prep-prop-news',
        label: 'Red-folder macro news blackout checked',
        description: 'Verify no restricted news windows before entering.',
      },
      {
        id: 'prep-prop-review',
        label: 'Every trade journaled & reviewed at EOD',
        description: 'Log screenshots, emotions, and lessons before next session.',
      },
    ],
  },
  BLANK: {
    key: 'BLANK',
    label: 'Blank Custom Challenge',
    description: 'Start from an empty canvas and add only your own custom rules and prep items.',
    defaultTargetTrades: 20,
    rules: [],
    prepChecklist: [],
  },
};

export const DEFAULT_DISCIPLINE_CHALLENGE_RULES = DISCIPLINE_CHALLENGE_TEMPLATES.CLASSIC_20_TRADE.rules;

export interface IDisciplineChallengeConfig {
  maxRiskPerTradePercent: number;
  maxDailyTrades: number;
  postProfitCooldownMinutes: number;
  maxDailyWinsBeforePause: number;
  requireTargetPlan: boolean;
  requireEmotionalState: boolean;
  requireExplicitReview: boolean;
}

export const DEFAULT_DISCIPLINE_CHALLENGE_CONFIG: IDisciplineChallengeConfig = {
  maxRiskPerTradePercent: 1.0,
  maxDailyTrades: 3,
  postProfitCooldownMinutes: 15,
  maxDailyWinsBeforePause: 3,
  requireTargetPlan: true,
  requireEmotionalState: true,
  requireExplicitReview: true,
};

export interface IDisciplineChallengeScopeFilters {
  symbols?: string[];
  strategyIds?: string[];
  sessions?: string[];
}

export interface IDisciplineRuleOverride {
  tradeId: string;
  ruleKey: string;
  status: 'PASS' | 'FAIL';
  note?: string;
  updatedAt: string;
}

export interface IDisciplineRuleResult {
  key: string;
  label: string;
  category: DisciplineRuleCategory;
  severity: DisciplineRuleSeverity;
  evaluatorType: DisciplineEvaluatorType;
  status: DisciplineRuleStatus;
  autoDetected: boolean;
  reason: string;
  overridden?: boolean;
  overrideNote?: string;
}

export interface IDisciplineTradeSlot {
  slotNumber: number;
  tradeId: string;
  accountId: string;
  accountName: string;
  broker?: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  strategyId?: string;
  strategyName?: string;
  session?: string;
  tradeDate: string;
  entryTime: string;
  exitTime?: string;
  status: string;
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN';
  netPnL: number;
  currency: string;
  realizedRMultiple?: number;
  quantity: number;
  riskPercent?: number;
  plannedRiskAmount?: number;
  initialStopLoss?: number;
  plannedTarget?: number;
  emotionBefore?: string;
  emotionAfter?: string;
  lessonsLearned?: string;
  isReviewed: boolean;
  reviewedAt?: string;
  isPinned?: boolean;
  processStatus: DisciplineTradeProcessStatus;
  passedRulesCount: number;
  failedRulesCount: number;
  pendingRulesCount: number;
  totalRulesCount: number;
  scorePercent: number;
  ruleResults: IDisciplineRuleResult[];
}

export interface IDisciplineCurrencyBucket {
  currency: string;
  count: number;
  netPnL: number;
  avgPnL: number;
}

export interface IDisciplineRuleAdherenceSummary {
  key: string;
  label: string;
  category: DisciplineRuleCategory;
  severity: DisciplineRuleSeverity;
  evaluatorType: DisciplineEvaluatorType;
  passed: number;
  failed: number;
  pending: number;
  totalEvaluated: number;
  adherencePercent: number;
  winRateWhenFollowed: number;
  winRateWhenBroken: number;
  totalRWhenBroken: number;
  byCurrencyPnLWhenBroken: IDisciplineCurrencyBucket[];
}

export interface IDisciplineCurrencyComparison {
  currency: string;
  cleanTrades: {
    count: number;
    wins: number;
    losses: number;
    winRate: number;
    netPnL: number;
    avgPnL: number;
  };
  brokenTrades: {
    count: number;
    wins: number;
    losses: number;
    winRate: number;
    netPnL: number;
    avgPnL: number;
  };
  disciplineEdgePnL: number;
}

export interface IDisciplineProcessOutcomeMatrix {
  disciplinedWin: number;
  disciplinedLoss: number;
  disciplinedBreakeven: number;
  indisciplinedWin: number;
  indisciplinedLoss: number;
  indisciplinedBreakeven: number;
}

export interface IDisciplineEquityPoint {
  slotNumber: number;
  tradeId: string;
  symbol: string;
  accountId: string;
  accountName: string;
  date: string;
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN';
  processStatus: DisciplineTradeProcessStatus;
  isDisciplined: boolean;
  realizedR: number;
  cumulativeR: number;
  disciplinedCumulativeR: number;
  scorePercent: number;
  netPnL: number;
  currency: string;
}

export interface IDisciplineAccountBreakdown {
  accountId: string;
  accountName: string;
  broker?: string;
  currency: string;
  tradeCount: number;
  openCount: number;
  cleanCount: number;
  pendingCount: number;
  brokenCount: number;
  cleanRate: number;
  avgDisciplineScore: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  netPnL: number;
  avgPnL: number;
  profitFactor: number;
  totalR: number;
  avgR: number;
  expectancyR: number;
}

export interface IDisciplineFatigueSegment {
  label: string;
  fromSlot: number;
  toSlot: number;
  count: number;
  avgDisciplineScore: number;
  cleanRate: number;
  winRate: number;
  totalR: number;
}

export interface IDisciplineEmotionBreakdown {
  emotion: string;
  count: number;
  wins: number;
  losses: number;
  winRate: number;
  avgR: number;
  ruleBreakRate: number;
  avgDisciplineScore: number;
  byCurrencyPnL: IDisciplineCurrencyBucket[];
}

export interface IDisciplineDimensionBreakdown {
  key: string;
  label: string;
  count: number;
  wins: number;
  losses: number;
  winRate: number;
  avgDisciplineScore: number;
  cleanRate: number;
  totalR: number;
  avgR: number;
  byCurrencyPnL: IDisciplineCurrencyBucket[];
}

export interface IDisciplineExcursionSummary {
  trackedCount: number;
  avgMfeR: number;
  avgMaeR: number;
  avgExitEfficiencyPercent: number;
  roundTripGivebackCount: number;
}

export interface IDisciplineChallengeAnalytics {
  totalR: number;
  disciplinedTotalR: number;
  indisciplinedTotalR: number;
  rSavedByDiscipline: number;
  overallWinRate: number;
  cleanWinRate: number;
  brokenWinRate: number;
  avgR: number;
  equityAndRCurve: IDisciplineEquityPoint[];
  byAccount: IDisciplineAccountBreakdown[];
  fatigueSegments: IDisciplineFatigueSegment[];
  byEmotion: IDisciplineEmotionBreakdown[];
  bySymbol: IDisciplineDimensionBreakdown[];
  byStrategy: IDisciplineDimensionBreakdown[];
  bySession: IDisciplineDimensionBreakdown[];
  excursionSummary: IDisciplineExcursionSummary;
}

export interface IDisciplineChallengeMetrics {
  completedTradesCount: number;
  openTradesCount: number;
  targetTradesCount: number | null;
  progressPercent: number;
  cleanTradesCount: number;
  pendingReviewCount: number;
  partialTradesCount: number;
  brokenTradesCount: number;
  overallDisciplineScore: number;
  cleanExecutionRate: number;
  currentCleanStreak: number;
  bestCleanStreak: number;
  ruleAdherence: IDisciplineRuleAdherenceSummary[];
  weakestRule?: {
    key: string;
    label: string;
    failCount: number;
    adherencePercent: number;
  };
  byCurrencyComparison: IDisciplineCurrencyComparison[];
  processVsOutcomeMatrix: IDisciplineProcessOutcomeMatrix;
}

export interface IDisciplineAccountRef {
  id: string;
  name: string;
  broker?: string;
  baseCurrency: string;
  accountType?: string;
}

export interface IDisciplineChallenge {
  id: string;
  title: string;
  cycleNumber: number;
  status: DisciplineChallengeStatus;
  accountMode: DisciplineAccountMode;
  accountScope: string;
  accountId?: string;
  accountIds: string[];
  accounts: IDisciplineAccountRef[];
  accountName?: string;
  excludeDemoAccounts: boolean;
  filters: IDisciplineChallengeScopeFilters;
  includedTradeIds: string[];
  excludedTradeIds: string[];
  targetTrades: number | null;
  rules: IDisciplineCustomRule[];
  prepChecklist: IDisciplinePrepItem[];
  prepCompletedCount: number;
  prepTotalCount: number;
  config: IDisciplineChallengeConfig;
  manualOverrides: IDisciplineRuleOverride[];
  startedAt?: string;
  completedAt?: string;
  completionNotes?: string;
  nextCycleFocusRule?: string;
  createdAt: string;
  updatedAt: string;
  activeAccountFilterId?: string;
  slots: IDisciplineTradeSlot[];
  metrics: IDisciplineChallengeMetrics;
  analytics: IDisciplineChallengeAnalytics;
}

export interface IDisciplineChallengeListItem {
  id: string;
  title: string;
  cycleNumber: number;
  status: DisciplineChallengeStatus;
  accountMode: DisciplineAccountMode;
  accountScope: string;
  accountId?: string;
  accountIds: string[];
  accountNames: string[];
  accountName?: string;
  targetTrades: number | null;
  rulesCount: number;
  prepCompletedCount: number;
  prepTotalCount: number;
  completedTradesCount: number;
  cleanTradesCount: number;
  cleanExecutionRate: number;
  overallDisciplineScore: number;
  totalR: number;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
}


