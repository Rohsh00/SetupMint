import mongoose from 'mongoose';
import {
  computeAtrFromCandles,
  computePercentileFromSamples,
  evaluateNakedPositionRescueSL,
} from '@tradevault/financial-engine';
import type { AutoSlMode, IAdaptiveSlPreview } from '@tradevault/shared';
import { Instrument, Trade, TradingAccount, User } from '../db/models/index.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';
import { MarketDataService } from './market-data/market-data.service.js';

export interface AdaptiveSlInputs {
  normalizedSymbol: string;
  atrValue: number | null;
  atrTimeframe: '5m' | '15m';
  historicalMaePoints: number | null;
  historicalMedianSlPoints: number | null;
  historicalSampleCount: number;
  lastClosePrice?: number | null;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const ATR_CACHE_TTL_MS = 60_000; // 1 minute
const HIST_CACHE_TTL_MS = 5 * 60_000; // 5 minutes

export class AdaptiveSlService {
  private static atrCache = new Map<string, CacheEntry<{ atr: number | null; lastClose: number | null }>>();
  private static histCache = new Map<
    string,
    CacheEntry<{ maePoints: number | null; medianSlPoints: number | null; sampleCount: number }>
  >();

  static clearCaches(): void {
    this.atrCache.clear();
    this.histCache.clear();
  }

  /**
   * Computes live ATR(14) from recent intraday candles (5m or 15m) with a 60s TTL cache.
   */
  static async getLiveAtr(params: {
    userId: string | mongoose.Types.ObjectId;
    symbol: string;
    timeframe?: '5m' | '15m';
    trade?: any;
  }): Promise<{ atr: number | null; lastClose: number | null }> {
    const tf = params.timeframe === '15m' ? '15m' : '5m';
    const resolution = tf === '15m' ? '15' : '5';
    const normSym = AutoExecutionAuditService.normalizeSymbolKey(params.symbol);
    const cacheKey = `${params.userId}:${normSym}:${tf}`;
    const cached = this.atrCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    try {
      const now = new Date();
      // Look back 36 hours so weekend/overnight/market-open still has >= 15 recent candles
      const lookbackMs = tf === '15m' ? 72 * 60 * 60 * 1000 : 36 * 60 * 60 * 1000;
      const from = new Date(now.getTime() - lookbackMs);

      const tradeObj = params.trade || {
        _id: new mongoose.Types.ObjectId(),
        symbol: params.symbol,
        underlying: normSym,
      };

      const res = await MarketDataService.getCandlesWithFallback({
        trade: tradeObj,
        resolution,
        from,
        to: now,
        userId: params.userId,
        forceRefetch: false,
      });

      const rawCandles = res && res.ok ? res.candles : [];
      const candles = rawCandles.map((c) => ({
        high: Number(c.h),
        low: Number(c.l),
        close: Number(c.c),
      }));

      const atr = computeAtrFromCandles(candles.slice(-60), 14);
      const lastClose = candles.length > 0 ? candles[candles.length - 1].close : null;
      const value = { atr, lastClose };
      this.atrCache.set(cacheKey, { value, expiresAt: Date.now() + ATR_CACHE_TTL_MS });
      return value;
    } catch {
      return { atr: null, lastClose: null };
    }
  }

  /**
   * Computes empirical winning-trade MAE percentile (and median initial SL distance)
   * from the trader's own historical closed trades for this instrument.
   */
  static async getHistoricalInstrumentProfile(params: {
    userId: string | mongoose.Types.ObjectId;
    symbol: string;
    maePercentile?: number;
  }): Promise<{ maePoints: number | null; medianSlPoints: number | null; sampleCount: number }> {
    const normSym = AutoExecutionAuditService.normalizeSymbolKey(params.symbol);
    const pct = Math.max(50, Math.min(95, Number(params.maePercentile ?? 80)));
    const cacheKey = `${params.userId}:${normSym}:${pct}`;
    const cached = this.histCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const escapedNorm = normSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRegex = new RegExp(`^([^:]+:)?${escapedNorm}`, 'i');

    const recentWinners = await Trade.find({
      userId: uId,
      status: 'CLOSED',
      'calculated.netPnL': { $gt: 0 },
      $or: [
        { symbol: { $regex: prefixRegex } },
        { underlying: { $regex: new RegExp(`^${escapedNorm}$`, 'i') } },
      ],
    })
      .sort({ exitTime: -1 })
      .limit(100)
      .select('symbol underlying direction simpleExecution.entryPrice fills risk calculated.excursion')
      .lean();

    const maeSamples: number[] = [];
    const slSamples: number[] = [];

    for (const t of recentWinners as any[]) {
      const entry = Number(
        t.simpleExecution?.entryPrice ||
          (Array.isArray(t.fills) && t.fills.length > 0 ? t.fills[0].price : 0) ||
          0
      );
      const initialSl = Number(t.risk?.initialStopLoss || t.risk?.currentStopLoss || 0);
      const slDist = entry > 0 && initialSl > 0 ? Math.abs(entry - initialSl) : 0;
      if (slDist > 0) slSamples.push(slDist);

      const exc = t.calculated?.excursion;
      let maePts = 0;
      if (exc) {
        if (typeof exc.maePoints === 'number' && exc.maePoints > 0) {
          maePts = exc.maePoints;
        } else if (typeof exc.maePrice === 'number' && exc.maePrice > 0 && entry > 0) {
          const adverse =
            t.direction === 'SHORT'
              ? exc.maePrice - entry
              : entry - exc.maePrice;
          if (adverse > 0) maePts = adverse;
        } else if (typeof exc.maeR === 'number' && exc.maeR > 0 && slDist > 0) {
          maePts = exc.maeR * slDist;
        }
      }
      if (maePts > 0) {
        maeSamples.push(maePts);
      }
    }

    const medianSlPoints = computePercentileFromSamples(slSamples, 50);
    // Prefer empirical MAE of winning trades; if fewer than 3 MAE samples exist, fall back to median initial SL distance
    const maePoints =
      maeSamples.length >= 3
        ? computePercentileFromSamples(maeSamples, pct)
        : maeSamples.length > 0
        ? computePercentileFromSamples(maeSamples, pct)
        : medianSlPoints;

    const value = {
      maePoints,
      medianSlPoints,
      sampleCount: maeSamples.length > 0 ? maeSamples.length : slSamples.length,
    };

    this.histCache.set(cacheKey, { value, expiresAt: Date.now() + HIST_CACHE_TTL_MS });
    return value;
  }

  /**
   * Resolves all live + historical adaptive SL inputs for a given trade or symbol.
   */
  static async getAdaptiveInputs(params: {
    userId: string | mongoose.Types.ObjectId;
    symbol: string;
    mode?: AutoSlMode;
    atrTimeframe?: '5m' | '15m';
    maePercentile?: number;
    trade?: any;
  }): Promise<AdaptiveSlInputs> {
    const normSym = AutoExecutionAuditService.normalizeSymbolKey(params.symbol);
    const mode: AutoSlMode = params.mode || 'HYBRID_ADAPTIVE';
    const tf: '5m' | '15m' = params.atrTimeframe === '15m' ? '15m' : '5m';

    const needsAtr = mode === 'HYBRID_ADAPTIVE' || mode === 'ATR_VOLATILITY';
    const needsHist = mode === 'HYBRID_ADAPTIVE' || mode === 'HISTORICAL_MAE';

    const [atrRes, histRes] = await Promise.all([
      needsAtr
        ? this.getLiveAtr({ userId: params.userId, symbol: params.symbol, timeframe: tf, trade: params.trade })
        : Promise.resolve({ atr: null, lastClose: null }),
      needsHist
        ? this.getHistoricalInstrumentProfile({
            userId: params.userId,
            symbol: params.symbol,
            maePercentile: params.maePercentile,
          })
        : Promise.resolve({ maePoints: null, medianSlPoints: null, sampleCount: 0 }),
    ]);

    return {
      normalizedSymbol: normSym,
      atrValue: atrRes.atr,
      atrTimeframe: tf,
      historicalMaePoints: histRes.maePoints,
      historicalMedianSlPoints: histRes.medianSlPoints,
      historicalSampleCount: histRes.sampleCount,
      lastClosePrice: atrRes.lastClose,
    };
  }

  /**
   * Computes a live preview of the Auto-SL recommendation for Settings UI before a trade even opens.
   */
  static async getPreview(params: {
    userId: string | mongoose.Types.ObjectId;
    symbol: string;
    accountId?: string;
    modeOverride?: AutoSlMode;
    atrMultiplierOverride?: number;
    atrTimeframeOverride?: '5m' | '15m';
    maePercentileOverride?: number;
    riskPercentOverride?: number;
    defaultPointsOverride?: number;
    minPointsOverride?: number;
    maxPointsOverride?: number;
  }): Promise<IAdaptiveSlPreview> {
    const uId = typeof params.userId === 'string' ? new mongoose.Types.ObjectId(params.userId) : params.userId;
    const user = await User.findById(uId).lean();
    let account: any = null;
    if (params.accountId && params.accountId !== 'GLOBAL' && params.accountId !== 'ALL' && mongoose.isValidObjectId(params.accountId)) {
      account = await TradingAccount.findOne({ _id: params.accountId, userId: uId }).lean();
    }

    const effective = AutoExecutionAuditService.resolveEffectiveSettings(user, account, params.symbol);
    const mode: AutoSlMode = params.modeOverride || effective.nakedSlMode || 'HYBRID_ADAPTIVE';
    const atrMultiplier = params.atrMultiplierOverride ?? effective.nakedSlAtrMultiplier ?? 1.5;
    const atrTimeframe: '5m' | '15m' = params.atrTimeframeOverride || effective.nakedSlAtrTimeframe || '5m';
    const maePercentile = params.maePercentileOverride ?? effective.nakedSlMaePercentile ?? 80;
    const riskPercent = params.riskPercentOverride ?? effective.nakedSlRiskPercent ?? 1.0;
    const defaultPoints = params.defaultPointsOverride ?? effective.nakedSlDefaultPoints ?? 25;
    const minPoints = params.minPointsOverride ?? effective.nakedSlMinPoints;
    const maxPoints = params.maxPointsOverride ?? effective.nakedSlMaxPoints;

    const normSym = AutoExecutionAuditService.normalizeSymbolKey(params.symbol);
    const instrument = await Instrument.findOne({
      userId: uId,
      $or: [{ symbol: params.symbol.toUpperCase() }, { symbol: normSym }],
    }).lean();

    const lastTrade = await Trade.findOne({
      userId: uId,
      $or: [
        { symbol: { $regex: new RegExp(`^([^:]+:)?${normSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') } },
        { underlying: { $regex: new RegExp(`^${normSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
      ],
    })
      .sort({ entryTime: -1 })
      .lean();

    const inputs = await this.getAdaptiveInputs({
      userId: uId,
      symbol: lastTrade?.symbol || params.symbol,
      mode,
      atrTimeframe,
      maePercentile,
      trade: lastTrade || undefined,
    });

    const tickSize = Number((instrument as any)?.tickSize || 0.05);
    const contractMultiplier = Number((instrument as any)?.contractMultiplier || (lastTrade as any)?.contractMultiplier || 1);
    const typicalQty = Number(
      (lastTrade as any)?.simpleExecution?.quantity ||
        (lastTrade as any)?.calculated?.totalEntryQuantity ||
        (instrument as any)?.lotSize ||
        1
    );
    const refEntry = Number(
      inputs.lastClosePrice ||
        (lastTrade as any)?.simpleExecution?.entryPrice ||
        1000
    );
    const accBal = Number(account?.currentBalance?.toString() || account?.initialBalance?.toString() || 0);

    const evalRes = evaluateNakedPositionRescueSL({
      direction: 'LONG',
      entryPrice: refEntry,
      currentLtp: refEntry,
      quantity: Math.max(0.01, typicalQty),
      contractMultiplier,
      accountBalance: accBal > 0 ? accBal : undefined,
      tickSize,
      ageSeconds: 999,
      graceSeconds: 0,
      mode,
      riskPercent,
      defaultPoints,
      atrValue: inputs.atrValue,
      atrMultiplier,
      historicalMaePoints: inputs.historicalMaePoints,
      historicalSampleCount: inputs.historicalSampleCount,
      minPoints,
      maxPoints,
    });

    const maxRiskCapPoints =
      accBal > 0 && riskPercent > 0 && typicalQty > 0
        ? Number(((accBal * riskPercent) / 100 / (typicalQty * contractMultiplier)).toFixed(4))
        : null;

    return {
      symbol: params.symbol.toUpperCase(),
      normalizedSymbol: normSym,
      mode,
      recommendedDistancePoints: evalRes.computedDistancePoints ?? defaultPoints,
      sourceUsed: evalRes.sourceUsed || 'FIXED_POINTS',
      atrValue: inputs.atrValue,
      atrTimeframe,
      atrMultiplier,
      atrDistancePoints: inputs.atrValue ? Number((inputs.atrValue * atrMultiplier).toFixed(4)) : null,
      historicalMaePoints: inputs.historicalMaePoints,
      historicalMedianSlPoints: inputs.historicalMedianSlPoints,
      historicalSampleCount: inputs.historicalSampleCount,
      maePercentile,
      maxRiskCapPoints,
      wasRiskCapped: Boolean(evalRes.wasRiskCapped),
      wasClamped: Boolean(evalRes.wasClamped),
      tickSize,
      reason: evalRes.reason || `Recommended SL distance: ${evalRes.computedDistancePoints ?? defaultPoints} pts`,
    };
  }
}
