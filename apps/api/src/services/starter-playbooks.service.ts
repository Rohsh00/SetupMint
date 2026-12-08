import mongoose from 'mongoose';
import { AssetClass } from '@tradevault/shared';
import { Strategy, TradingAccount } from '../db/models/index.js';

export type StarterPlaybookPack = 'GLOBAL_SMC' | 'INDIA_FNO' | 'AUTO';

interface StarterStrategyDef {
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
  variants: Array<{
    key: string;
    name: string;
    description: string;
    isActive: boolean;
    sortOrder: number;
    expected: Record<string, any>;
    entryRules: string[];
    stopLossRules: string[];
    targetRules: string[];
    invalidationCriteria: string[];
    checklist: string[];
    minRiskReward: number;
  }>;
}

export const GLOBAL_SMC_STARTER_STRATEGIES: StarterStrategyDef[] = [
  {
    name: 'Bullish HTF Retracement — LTF Liquidity Sweep',
    description:
      'Higher-timeframe bullish structure pulling back into demand / order block. Enters after a 5m sell-side liquidity sweep, displacement, and bullish Market Structure Shift (MSS).',
    assetClasses: ['FOREX', 'COMMODITY', 'CRYPTO', 'INDEX'],
    timeframes: ['5m', '15m', '1h', '4h'],
    entryRules: [
      'Confirm bullish 4H/1H structure retracing into demand, FVG, or bullish Order Block.',
      'Wait for 5m sell-side liquidity sweep (equal lows or W second-leg sweep).',
      'Require energetic bullish displacement candle breaking local swing high (MSS).',
      'Enter on confirmation candle close or optimal retest of the reclaimed level.',
    ],
    stopLossRules: [
      'Place hard Stop Loss strictly beyond the actual sweep low.',
      'Size position to exact max risk % based on entry-to-stop distance.',
    ],
    targetRules: [
      'T1 (+1R to +1.5R): Nearest internal opposing swing high; lock breakeven.',
      'Final Target: External buy-side liquidity pool / HTF swing high.',
    ],
    invalidationCriteria: [
      'Sustained 5m candle close below the sweep low.',
      'Loss of displacement momentum before breaking initial structure.',
    ],
    checklist: [
      'HTF bullish bias confirmed',
      'Sell-side liquidity cleanly swept',
      'Bullish displacement + MSS printed',
      'Hard SL & position size verified',
    ],
    minRiskReward: 2.0,
    tags: ['SMC', 'LiquiditySweep', 'Bullish', 'Retracement'],
    variants: [
      {
        key: 'BULL-SSL-EQL',
        name: 'Equal Lows Sweep',
        description: 'Clean sweep of equal 5m lows followed by instant reclaim and bullish MSS.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'LONG', liquiditySide: 'SELL_SIDE', patternType: 'EQUAL_LOWS' },
        entryRules: ['Equal lows swept on 5m', 'Sharp rejection wick + reclaim', 'Bullish MSS with displacement'],
        stopLossRules: ['Hard stop below sweep wick'],
        targetRules: ['Opposing swing high & external buy-side liquidity'],
        invalidationCriteria: ['5m close below sweep low'],
        checklist: ['Equal lows clear', 'Sweep confirmed', 'Displacement candle strong'],
        minRiskReward: 2.0,
      },
      {
        key: 'BULL-SSL-W',
        name: 'W-Pattern Second-Leg Sweep',
        description: 'Second leg undercuts first low to grab resting stops before impulsive rally.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'LONG', liquiditySide: 'SELL_SIDE', patternType: 'W' },
        entryRules: ['First low sets baseline', 'Second low sweeps below first low', 'Bullish reclaim + MSS'],
        stopLossRules: ['Hard stop below second-leg sweep low'],
        targetRules: ['W neckline then external liquidity'],
        invalidationCriteria: ['5m close below second-leg low'],
        checklist: ['W structure clean', 'Second leg swept first low', 'MSS confirmed'],
        minRiskReward: 2.0,
      },
    ],
  },
  {
    name: 'Bearish HTF Retracement — LTF Liquidity Sweep',
    description:
      'Higher-timeframe bearish structure pulling back into supply / bearish OB. Enters after a 5m buy-side liquidity raid, displacement, and bearish MSS.',
    assetClasses: ['FOREX', 'COMMODITY', 'CRYPTO', 'INDEX'],
    timeframes: ['5m', '15m', '1h', '4h'],
    entryRules: [
      'Confirm bearish 4H/1H structure retracing into supply, FVG, or bearish Order Block.',
      'Wait for 5m buy-side liquidity raid (equal highs or M second-leg sweep).',
      'Require energetic bearish displacement candle breaking local swing low (MSS).',
      'Enter on confirmation candle close or retest of reclaimed breakdown level.',
    ],
    stopLossRules: [
      'Place hard Stop Loss strictly above the actual sweep high.',
      'Never widen stop after entry.',
    ],
    targetRules: [
      'T1 (+1R to +1.5R): Nearest internal opposing swing low; move stop to breakeven.',
      'Final Target: External sell-side liquidity pool / HTF swing low.',
    ],
    invalidationCriteria: [
      'Sustained 5m candle close above the sweep high.',
    ],
    checklist: [
      'HTF bearish bias confirmed',
      'Buy-side liquidity cleanly swept',
      'Bearish displacement + MSS printed',
      'Risk within daily budget',
    ],
    minRiskReward: 2.0,
    tags: ['SMC', 'LiquiditySweep', 'Bearish', 'Retracement'],
    variants: [
      {
        key: 'BEAR-BSL-EQH',
        name: 'Equal Highs Sweep',
        description: 'Sweep above equal 5m highs with rejection wick and bearish displacement.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'SHORT', liquiditySide: 'BUY_SIDE', patternType: 'EQUAL_HIGHS' },
        entryRules: ['Equal highs swept on 5m', 'Strong upper rejection wick', 'Bearish MSS with displacement'],
        stopLossRules: ['Hard stop above sweep high'],
        targetRules: ['Opposing swing low & external sell-side liquidity'],
        invalidationCriteria: ['5m close above sweep high'],
        checklist: ['Equal highs clear', 'Sweep confirmed', 'Bearish displacement strong'],
        minRiskReward: 2.0,
      },
      {
        key: 'BEAR-BSL-M',
        name: 'M-Pattern Second-Leg Sweep',
        description: 'Second peak sweeps above first peak before collapsing through neckline.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'SHORT', liquiditySide: 'BUY_SIDE', patternType: 'M' },
        entryRules: ['First peak established', 'Second peak sweeps above first peak', 'Bearish MSS + displacement'],
        stopLossRules: ['Hard stop above second-leg high'],
        targetRules: ['M neckline then external sell-side liquidity'],
        invalidationCriteria: ['5m close above second-leg high'],
        checklist: ['M structure clean', 'Second leg swept first high', 'MSS verified'],
        minRiskReward: 2.0,
      },
    ],
  },
  {
    name: 'London / NY Killzone Opening Range Breakout',
    description:
      'Captures institutional expansion at London or New York session open after clean Asian/pre-session consolidation breaks with volume and retests.',
    assetClasses: ['FOREX', 'COMMODITY', 'INDEX', 'CRYPTO'],
    timeframes: ['5m', '15m', '1h'],
    entryRules: [
      'Mark clean pre-session / Asian range high and low.',
      'Wait for decisive breakout during London (07:00–10:00 UTC) or NY (12:30–15:30 UTC) killzone.',
      'Enter on clean retest of broken range boundary with momentum confirmation.',
    ],
    stopLossRules: [
      'Stop Loss inside the range beyond the retest swing extreme.',
    ],
    targetRules: [
      'T1 at 1x range expansion (+1.5R); trail runner for 2x expansion.',
    ],
    invalidationCriteria: [
      'Full candle close back inside the pre-session range (failed breakout).',
    ],
    checklist: [
      'Tight, well-defined pre-session range',
      'No conflicting red-folder news in ±15m',
      'Clean retest held without deep wick back inside',
    ],
    minRiskReward: 2.0,
    tags: ['Killzone', 'ORB', 'Breakout', 'Session'],
    variants: [
      {
        key: 'KZ-ORB-LONG',
        name: 'Killzone Bullish Break & Retest',
        description: 'Upside break of pre-session high with clean retest holding as support.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'LONG', entryModel: 'RETEST' },
        entryRules: ['Break above session range high', 'Retest holds as support', 'Bullish continuation close'],
        stopLossRules: ['Below retest swing low'],
        targetRules: ['1x to 2x range projection'],
        invalidationCriteria: ['Close back inside range'],
        checklist: ['Inside killzone', 'Clean retest', 'R:R >= 2.0'],
        minRiskReward: 2.0,
      },
      {
        key: 'KZ-ORB-SHORT',
        name: 'Killzone Bearish Break & Retest',
        description: 'Downside break of pre-session low with retest holding as resistance.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'SHORT', entryModel: 'RETEST' },
        entryRules: ['Break below session range low', 'Retest holds as resistance', 'Bearish continuation close'],
        stopLossRules: ['Above retest swing high'],
        targetRules: ['1x to 2x range projection'],
        invalidationCriteria: ['Close back inside range'],
        checklist: ['Inside killzone', 'Clean retest', 'R:R >= 2.0'],
        minRiskReward: 2.0,
      },
    ],
  },
];

export const INDIA_FNO_STARTER_STRATEGIES: StarterStrategyDef[] = [
  {
    name: 'Opening Range Breakout (ORB — First 15m)',
    description:
      'Captures directional morning momentum in NIFTY, BANKNIFTY, or high-beta NSE stocks after the initial 9:15–9:30 IST opening range resolves with volume.',
    assetClasses: ['INDEX', 'OPTIONS', 'FUTURES', 'EQUITY'],
    timeframes: ['5m', '15m'],
    entryRules: [
      'Mark the 9:15–9:30 IST spot/futures high and low.',
      'Wait for a clean 5m candle close outside the range aligned with VWAP.',
      'Enter ATM/ITM option or futures on breakout pullback (avoid chasing extended candles).',
    ],
    stopLossRules: [
      'Spot/Futures invalidation at opposite side of breakout candle or VWAP.',
      'Place system SL immediately on entry.',
    ],
    targetRules: [
      'T1 at +1.5R (book 50% and move SL to cost); trail remaining lots using 5m swing pivots.',
    ],
    invalidationCriteria: [
      'Price re-enters opening range and closes across VWAP.',
    ],
    checklist: [
      'Opening range is not overly wide (< 0.8% spot)',
      'Breakout aligns with VWAP & sector breadth',
      'Spot-based invalidation & lot size pre-calculated',
    ],
    minRiskReward: 1.8,
    tags: ['ORB', 'NIFTY', 'Intraday', 'Breakout'],
    variants: [
      {
        key: 'ORB-BULL-RETEST',
        name: 'Bullish ORB + VWAP Support',
        description: 'Upside break of 15m high with price holding firmly above VWAP.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'LONG', entryModel: 'RETEST' },
        entryRules: ['5m close above 15m high', 'Price above VWAP', 'Shallow pullback holds breakout level'],
        stopLossRules: ['Below pullback low or VWAP'],
        targetRules: ['PDH / +2R extension'],
        invalidationCriteria: ['Close back inside 15m range'],
        checklist: ['Above VWAP', 'Volume expansion', 'System SL placed'],
        minRiskReward: 1.8,
      },
      {
        key: 'ORB-BEAR-RETEST',
        name: 'Bearish ORB + VWAP Resistance',
        description: 'Downside break of 15m low with price rejected below VWAP.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'SHORT', entryModel: 'RETEST' },
        entryRules: ['5m close below 15m low', 'Price below VWAP', 'Pullback fails at breakdown level'],
        stopLossRules: ['Above pullback high or VWAP'],
        targetRules: ['PDL / +2R extension'],
        invalidationCriteria: ['Close back inside 15m range'],
        checklist: ['Below VWAP', 'Volume expansion', 'System SL placed'],
        minRiskReward: 1.8,
      },
    ],
  },
  {
    name: 'Intraday Index Trend Continuation (VWAP + 20 EMA)',
    description:
      'High-probability trend-following pullbacks on trending NSE/MCX days when price respects VWAP and the 20 EMA.',
    assetClasses: ['INDEX', 'OPTIONS', 'FUTURES', 'COMMODITY'],
    timeframes: ['5m', '15m'],
    entryRules: [
      'Confirm clear intraday trend structure (higher highs/lows or lower highs/lows) relative to VWAP.',
      'Wait for controlled pullback into 20 EMA / VWAP confluence zone.',
      'Enter on rejection candle resuming the primary trend.',
    ],
    stopLossRules: [
      'Hard stop behind the pullback swing pivot.',
    ],
    targetRules: [
      'Target day high/low retest (+1R) and trend continuation extension (+2R+).',
    ],
    invalidationCriteria: [
      'Strong 5m close beyond VWAP breaking trend sequence.',
    ],
    checklist: [
      'Trending day confirmed (not choppy inside PDH/PDL)',
      'Clean pullback to VWAP/20 EMA',
      'R:R >= 1.8x to target',
    ],
    minRiskReward: 1.8,
    tags: ['TrendFollowing', 'VWAP', 'EMA', 'Intraday'],
    variants: [
      {
        key: 'TREND-VWAP-LONG',
        name: 'Bullish VWAP Pullback',
        description: 'Uptrend pullback into rising 20 EMA / VWAP with bullish engulfing bounce.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'LONG' },
        entryRules: ['Price above rising VWAP', 'Pullback touches 20 EMA', 'Bullish confirmation close'],
        stopLossRules: ['Below pullback low'],
        targetRules: ['Day high & +2R extension'],
        invalidationCriteria: ['Close below VWAP'],
        checklist: ['Higher highs active', 'Clean EMA tap', 'SL ready'],
        minRiskReward: 1.8,
      },
      {
        key: 'TREND-VWAP-SHORT',
        name: 'Bearish VWAP Pullback',
        description: 'Downtrend rally into falling 20 EMA / VWAP with bearish rejection.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'SHORT' },
        entryRules: ['Price below falling VWAP', 'Rally taps 20 EMA', 'Bearish rejection close'],
        stopLossRules: ['Above pullback high'],
        targetRules: ['Day low & +2R extension'],
        invalidationCriteria: ['Close above VWAP'],
        checklist: ['Lower lows active', 'Clean EMA tap', 'SL ready'],
        minRiskReward: 1.8,
      },
    ],
  },
  {
    name: 'Mean Reversion Fade at Exhaustion Extremes',
    description:
      'Fades over-extended spikes into Previous Day High/Low (PDH/PDL) or key supply/demand levels when momentum diverges and liquidity gets swept.',
    assetClasses: ['INDEX', 'OPTIONS', 'FUTURES', 'EQUITY', 'COMMODITY'],
    timeframes: ['5m', '15m', '1h'],
    entryRules: [
      'Price sweeps PDH/PDL or round psychological level with extended distance from VWAP.',
      'Clear exhaustion wick + immediate close back inside prior level.',
      'Enter targeting mean reversion back to VWAP.',
    ],
    stopLossRules: [
      'Tight hard stop just beyond the exhaustion wick extreme.',
    ],
    targetRules: [
      'Primary target: VWAP mean reversion; never overstay counter-trend.',
    ],
    invalidationCriteria: [
      'Breakout holds above/below exhaustion extreme on volume.',
    ],
    checklist: [
      'Sweep of PDH/PDL or major HTF level',
      'Clear rejection wick + failed follow-through',
      'Distance to VWAP offers >= 1.5R',
    ],
    minRiskReward: 1.5,
    tags: ['MeanReversion', 'PDH-PDL', 'LiquiditySweep'],
    variants: [
      {
        key: 'MR-PDH-FADE',
        name: 'PDH Sweep Short Fade',
        description: 'False breakout above Previous Day High snapping back below level.',
        isActive: true,
        sortOrder: 1,
        expected: { direction: 'SHORT', liquiditySide: 'BUY_SIDE' },
        entryRules: ['Sweep above PDH', 'Close back below PDH', 'Target VWAP'],
        stopLossRules: ['Above sweep wick'],
        targetRules: ['VWAP / midpoint'],
        invalidationCriteria: ['Acceptance above PDH'],
        checklist: ['PDH swept', 'Rejection close', 'R:R >= 1.5'],
        minRiskReward: 1.5,
      },
      {
        key: 'MR-PDL-FADE',
        name: 'PDL Sweep Long Fade',
        description: 'False breakdown below Previous Day Low snapping back above level.',
        isActive: true,
        sortOrder: 2,
        expected: { direction: 'LONG', liquiditySide: 'SELL_SIDE' },
        entryRules: ['Sweep below PDL', 'Close back above PDL', 'Target VWAP'],
        stopLossRules: ['Below sweep wick'],
        targetRules: ['VWAP / midpoint'],
        invalidationCriteria: ['Acceptance below PDL'],
        checklist: ['PDL swept', 'Rejection close', 'R:R >= 1.5'],
        minRiskReward: 1.5,
      },
    ],
  },
];

export class StarterPlaybooksService {
  static async resolvePackForUser(
    userId: string | mongoose.Types.ObjectId,
    requestedPack: StarterPlaybookPack = 'AUTO'
  ): Promise<'GLOBAL_SMC' | 'INDIA_FNO'> {
    if (requestedPack === 'GLOBAL_SMC' || requestedPack === 'INDIA_FNO') {
      return requestedPack;
    }

    const accounts = await TradingAccount.find({
      userId,
      status: { $ne: 'ARCHIVED' },
    })
      .select('baseCurrency accountType broker profile')
      .lean();

    const hasIndiaAccount = accounts.some(
      (a: any) =>
        a.baseCurrency === 'INR' ||
        a.profile?.marketRegion === 'IN' ||
        a.profile?.executionAdapterKey === 'FYERS' ||
        ['FUTURES_OPTIONS', 'EQUITY'].includes(String(a.accountType || ''))
    );

    const hasGlobalAccount = accounts.some(
      (a: any) =>
        a.accountType === 'FOREX' ||
        a.accountType === 'PROP_FIRM' ||
        a.accountType === 'CRYPTO' ||
        a.baseCurrency === 'USD' ||
        a.profile?.marketRegion === 'GLOBAL'
    );

    if (hasIndiaAccount && !hasGlobalAccount) {
      return 'INDIA_FNO';
    }
    return 'GLOBAL_SMC';
  }

  static getPackCatalog(pack: 'GLOBAL_SMC' | 'INDIA_FNO'): StarterStrategyDef[] {
    return pack === 'INDIA_FNO' ? INDIA_FNO_STARTER_STRATEGIES : GLOBAL_SMC_STARTER_STRATEGIES;
  }

  /**
   * Idempotently seeds curated starter strategy playbooks for a user.
   * Existing strategies with the same name (case-insensitive) are preserved untouched.
   */
  static async seedForUser(
    userId: string | mongoose.Types.ObjectId,
    requestedPack: StarterPlaybookPack = 'AUTO'
  ) {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const resolvedPack = await this.resolvePackForUser(uId, requestedPack);
    const templates = this.getPackCatalog(resolvedPack);

    const existing = await Strategy.find({ userId: uId }).select('name').lean();
    const existingNames = new Set(existing.map((s) => String(s.name || '').trim().toLowerCase()));

    const created: any[] = [];
    let skippedCount = 0;

    for (const def of templates) {
      if (existingNames.has(def.name.trim().toLowerCase())) {
        skippedCount += 1;
        continue;
      }
      const doc = await Strategy.create({
        userId: uId,
        name: def.name,
        description: def.description,
        assetClasses: def.assetClasses,
        timeframes: def.timeframes,
        entryRules: def.entryRules,
        stopLossRules: def.stopLossRules,
        targetRules: def.targetRules,
        invalidationCriteria: def.invalidationCriteria,
        checklist: def.checklist,
        minRiskReward: def.minRiskReward,
        tags: def.tags,
        isActive: true,
        variants: def.variants,
      });
      created.push({
        id: doc._id.toString(),
        name: doc.name,
        variantsCount: doc.variants?.length || 0,
      });
    }

    return {
      pack: resolvedPack,
      createdCount: created.length,
      skippedCount,
      strategies: created,
    };
  }
}
