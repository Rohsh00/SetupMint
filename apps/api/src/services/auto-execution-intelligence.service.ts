import crypto from 'crypto';
import mongoose from 'mongoose';
import type {
  IAutoExecutionSimulationInput,
  IEdgeDecayCheckItem,
  IEdgeDecayReport,
  IPortfolioLiveSimResult,
  IRiskLabResult,
  IShadowManualTrade,
  IShadowTestConfig,
  IShadowTestScorecard,
} from '@tradevault/shared';
import { DEFAULT_LIVE_WATCHER_SETTINGS } from '@tradevault/shared';
import {
  runQuantRiskLab,
  simulateAutoExecutionRules,
  type SimulationHistoricalTrade,
} from '@tradevault/financial-engine';
import { Trade, TradingAccount, User } from '../db/models/index.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';
import { OhlcVaultService } from './market-data/ohlc-vault.service.js';

function liveProfileToSimRules(p: any): IAutoExecutionSimulationInput {
  const s = { ...DEFAULT_LIVE_WATCHER_SETTINGS, ...(p || {}) };
  const t1Ratio = Number(s.t1ExitRatio ?? 0.5);
  const isSingleTarget = t1Ratio >= 0.99;
  const isPureRunner = t1Ratio <= 0.001 && s.isFreeRunner !== false;
  const hasFinalTarget = isSingleTarget || s.isFreeRunner === false;

  return {
    autoBreakevenEnabled: Boolean(s.autoBreakevenEnabled),
    autoBreakevenTriggerR: Number(s.autoBreakevenTriggerR ?? 1.0),
    beCushionTicks: Number(s.beCushionTicks ?? 2),
    t1MultipleR: isSingleTarget ? 1.0 : Number(s.t1MultipleR ?? 1.0),
    t1ExitRatio: isSingleTarget || isPureRunner ? 0 : t1Ratio,
    t1MoveSlToBe: s.t1TrailingAction !== 'NONE',
    t2Enabled: isSingleTarget || isPureRunner ? false : Boolean(s.t2Enabled),
    t2MultipleR: Number(s.t2MultipleR ?? 2.0),
    t2ExitRatio: isSingleTarget || isPureRunner ? 0 : Number(s.t2ExitRatio ?? 0.25),
    finalTargetEnabled: hasFinalTarget,
    finalTargetR: isSingleTarget ? Number(s.t1MultipleR ?? s.t3MultipleR ?? 3.0) : Number(s.t3MultipleR ?? 5.0),
    dynamicTrailingEnabled: Boolean(s.dynamicTrailingEnabled),
    dynamicTriggerR: Number(s.dynamicTriggerR ?? 1.5),
    dynamicTrailType: s.dynamicTrailType === 'HIGH_WATER_POINTS' ? 'HIGH_WATER_POINTS' : 'STEP_R',
    dynamicStepR: Number(s.dynamicStepR ?? 0.5),
    dynamicTrailPoints: Number(s.dynamicTrailPoints ?? 15),
    givebackAutoExitEnabled: Boolean(s.givebackAutoExitEnabled),
    givebackMinPeakR: Number(s.givebackMinPeakR ?? 1.5),
    givebackMaxPercent: Number(s.givebackMaxPercent ?? 35),
    stagnationAutoExitEnabled: Boolean(s.stagnationAutoExitEnabled),
    stagnationMinutes: Number(s.stagnationMinutes ?? 45),
    stagnationMaxMoveR: Number(s.stagnationMaxMoveR ?? 0.3),
    slippageRPerFill: 0.02,
  };
}

function summarizeProfileShort(p: any): string {
  const parts: string[] = [];
  if (p?.autoBreakevenEnabled) parts.push(`BE @ ${p.autoBreakevenTriggerR ?? 1}R`);
  const t1r = Number(p?.t1ExitRatio ?? 0);
  if (t1r >= 0.99) parts.push(`Fixed 1:${p.t1MultipleR ?? 3}`);
  else if (t1r > 0) parts.push(`T1 ${Math.round(t1r * 100)}% @ ${p.t1MultipleR ?? 1}R`);
  if (p?.t2Enabled && Number(p?.t2ExitRatio ?? 0) > 0) parts.push(`T2 ${Math.round(Number(p.t2ExitRatio) * 100)}% @ ${p.t2MultipleR ?? 2}R`);
  if (p?.isFreeRunner === false && t1r < 0.99) parts.push(`Final 1:${p.t3MultipleR ?? 3.5}`);
  if (p?.dynamicTrailingEnabled) parts.push(`Trail ${p.dynamicStepR ?? 0.5}R @ ${p.dynamicTriggerR ?? 1.5}R`);
  if (p?.givebackAutoExitEnabled) parts.push(`GB ${p.givebackMaxPercent ?? 35}%`);
  return parts.length ? parts.join(' · ') : 'Manual / Base Rules';
}

function simRulesToLiveFields(rules: IAutoExecutionSimulationInput, scenarioName: string) {
  const hasFinalTarget = Boolean(rules.finalTargetEnabled && (rules.finalTargetR ?? 0) > 0);
  const rawT1Ratio = Number(rules.t1ExitRatio ?? 0);
  const isFullFixedTarget = hasFinalTarget && rawT1Ratio <= 0.001;
  const isPureRunner = !hasFinalTarget && rawT1Ratio <= 0.001;
  const t2On = !isFullFixedTarget && !isPureRunner && Boolean(rules.t2Enabled) && Number(rules.t2ExitRatio ?? 0) > 0;

  return {
    autoBreakevenEnabled: Boolean(rules.autoBreakevenEnabled),
    autoBreakevenTriggerR: Number(rules.autoBreakevenTriggerR ?? 1.0),
    beCushionTicks: Number(rules.beCushionTicks ?? 2),
    t1MultipleR: isFullFixedTarget ? Number(rules.finalTargetR) : Number(rules.t1MultipleR ?? 1.0),
    t1ExitRatio: isFullFixedTarget ? 1.0 : isPureRunner ? 0 : rawT1Ratio,
    t1TrailingAction: rules.t1MoveSlToBe ? 'TRUE_BE_WITH_FEES' : 'NONE',
    t2Enabled: t2On,
    t2MultipleR: Number(rules.t2MultipleR ?? 2.0),
    t2ExitRatio: t2On ? Number(rules.t2ExitRatio ?? 0.25) : 0,
    isFreeRunner: !hasFinalTarget,
    t3MultipleR: hasFinalTarget ? Number(rules.finalTargetR) : 3.5,
    dynamicTrailingEnabled: Boolean(rules.dynamicTrailingEnabled),
    dynamicTriggerR: Number(rules.dynamicTriggerR ?? 1.5),
    dynamicTrailType: rules.dynamicTrailType === 'HIGH_WATER_POINTS' ? 'HIGH_WATER_POINTS' : 'STEP_R',
    dynamicStepR: Number(rules.dynamicStepR ?? 0.5),
    dynamicTrailPoints: Number(rules.dynamicTrailPoints ?? 15),
    givebackAutoExitEnabled: Boolean(rules.givebackAutoExitEnabled),
    givebackMinPeakR: Number(rules.givebackMinPeakR ?? 1.5),
    givebackMaxPercent: Number(rules.givebackMaxPercent ?? 35),
    stagnationAutoExitEnabled: Boolean(rules.stagnationAutoExitEnabled),
    stagnationMinutes: Number(rules.stagnationMinutes ?? 45),
    stagnationMaxMoveR: Number(rules.stagnationMaxMoveR ?? 0.3),
    appliedScenarioName: scenarioName,
    appliedAt: new Date().toISOString(),
  };
}

export class AutoExecutionIntelligenceService {
  /**
   * Starts a zero-risk Live Shadow-Test Forward Experiment (default 7 days).
   */
  static async startShadowTest(
    userId: string,
    payload: {
      name: string;
      ruleSummary: string;
      rules: IAutoExecutionSimulationInput;
      accountId?: string;
      accountName?: string;
      symbol?: string;
      direction?: 'ALL' | 'LONG' | 'SHORT';
      session?: string;
      durationDays?: number;
    }
  ): Promise<IShadowTestConfig> {
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const existing: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    const normAccountId = payload.accountId && payload.accountId !== 'ALL' ? String(payload.accountId) : '';
    const normSymbol = payload.symbol && payload.symbol !== 'ALL' ? String(payload.symbol).trim().toUpperCase() : '';
    const normDirection = payload.direction && payload.direction !== 'ALL' ? payload.direction : 'ALL';
    const normSession = payload.session && payload.session !== 'ALL' ? String(payload.session).trim().toUpperCase() : '';
    const normName = String(payload.name || 'Shadow Rule').trim().toLowerCase();
    const normSummary = String(payload.ruleSummary || '').trim().toLowerCase();

    const duplicate = existing.find((x) => {
      if (x.status !== 'ACTIVE') return false;
      const xAcc = x.accountId && x.accountId !== 'ALL' ? String(x.accountId) : '';
      const xSym = x.symbol && x.symbol !== 'ALL' ? String(x.symbol).trim().toUpperCase() : '';
      const xDir = x.direction && x.direction !== 'ALL' ? x.direction : 'ALL';
      const xSess = x.session && x.session !== 'ALL' ? String(x.session).trim().toUpperCase() : '';
      const sameScope = xAcc === normAccountId && xSym === normSymbol && xDir === normDirection && xSess === normSession;
      if (!sameScope) return false;
      const xName = String(x.name || '').trim().toLowerCase();
      const xSummary = String(x.ruleSummary || '').trim().toLowerCase();
      return xName === normName || (normSummary.length > 0 && xSummary === normSummary);
    });

    if (duplicate) {
      const scopeParts = [
        normSymbol || 'All Symbols',
        normDirection !== 'ALL' ? normDirection : null,
        normSession || null,
      ].filter(Boolean);
      const err: any = new Error(
        `Shadow-Test for "${duplicate.name}" (${scopeParts.join(' · ')}) is already running.`
      );
      err.statusCode = 409;
      throw err;
    }

    const now = new Date();
    const durationDays = Math.min(30, Math.max(3, Number(payload.durationDays ?? 7)));
    const expires = new Date(now.getTime() + durationDays * 86400_000);

    const cfg: IShadowTestConfig = {
      id: `sh_${crypto.randomBytes(6).toString('hex')}`,
      name: String(payload.name || 'Shadow Rule').slice(0, 120),
      ruleSummary: String(payload.ruleSummary || '').slice(0, 240),
      accountId: normAccountId || undefined,
      accountName: payload.accountName,
      symbol: normSymbol || undefined,
      direction: normDirection,
      session: normSession || undefined,
      rules: {
        ...payload.rules,
        allowPostExitCandles: true,
      },
      durationDays,
      startedAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      status: 'ACTIVE',
    };

    const activeExisting = existing.filter((x) => x.status === 'ACTIVE');
    const sameSymbolCount = activeExisting.filter((x) => {
      const xSym = x.symbol && x.symbol !== 'ALL' ? String(x.symbol).trim().toUpperCase() : '';
      return xSym === normSymbol;
    }).length;

    const MAX_PER_SYMBOL = 25;
    const MAX_TOTAL_ACTIVE = 100;

    if (sameSymbolCount >= MAX_PER_SYMBOL) {
      const err: any = new Error(
        `Maximum ${MAX_PER_SYMBOL} active Shadow-Tests reached for ${normSymbol || 'All Symbols'}. Remove an old one before adding more.`
      );
      err.statusCode = 400;
      throw err;
    }

    if (activeExisting.length >= MAX_TOTAL_ACTIVE) {
      const err: any = new Error(
        `Maximum ${MAX_TOTAL_ACTIVE} total active Shadow-Tests reached. Remove an old one before adding more.`
      );
      err.statusCode = 400;
      throw err;
    }

    await User.findByIdAndUpdate(userId, {
      $push: {
        'liveWatcherSettings.shadowTests': {
          $each: [cfg],
          $position: 0,
        },
      },
    });

    return cfg;
  }

  /**
   * Evaluates live forward Shadow P&L vs Manual P&L for every active Shadow-Test.
   * Loads trades + OHLC candles ONCE per unique (accountId, symbol, startDate) bucket
   * so 30+ active shadow tests across multiple instruments evaluate in milliseconds.
   *
   * handsOffMode = true (default): True Hands-Off Auto-Execution proof — ignores early manual
   * exits and replays stored post-exit OHLC candles until Initial -1R SL, BE SL, Trail SL,
   * Giveback Shield, Stagnation Stop, or Target triggers.
   * handsOffMode = false: Manual-Assist Overlay — stops at your real manual exit if no rule triggered earlier.
   */
  static async listShadowTestScorecards(
    userId: string,
    options: { handsOffMode?: boolean } = {}
  ): Promise<IShadowTestScorecard[]> {
    const handsOffMode = options.handsOffMode !== false;
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    const active = tests.filter((t) => t.status === 'ACTIVE');
    if (active.length === 0) return [];

    const nowMs = Date.now();

    // Preload trades + OHLC once per unique (accountId, symbol, startDateYmd, handsOffMode) bucket
    const bucketCache = new Map<string, SimulationHistoricalTrade[]>();
    const uniqueBuckets = new Map<
      string,
      { accountId?: string; symbol?: string; startDate: string; allowPostExitCandles: boolean }
    >();

    for (const cfg of active) {
      const startDateYmd = cfg.startedAt.slice(0, 10);
      const key = `${cfg.accountId || 'ALL'}|${cfg.symbol || 'ALL'}|${startDateYmd}|${handsOffMode ? '1' : '0'}`;
      if (!uniqueBuckets.has(key)) {
        uniqueBuckets.set(key, {
          accountId: cfg.accountId,
          symbol: cfg.symbol,
          startDate: startDateYmd,
          allowPostExitCandles: handsOffMode,
        });
      }
    }

    await Promise.all(
      Array.from(uniqueBuckets.entries()).map(async ([key, scope]) => {
        const trades = await AutoExecutionAuditService.loadHistoricalTradesForUser(userId, scope);
        bucketCache.set(key, trades);
      })
    );

    const scorecards: IShadowTestScorecard[] = [];

    // Hydrate OHLC candles from shared MarketCandleDay vault for any manual shadow trades AND attached closed trades
    const manualById = new Map<string, IShadowManualTrade>();
    const allIncludedIds = new Set<string>();
    for (const cfg of active) {
      for (const mt of cfg.manualTrades || []) {
        if (!manualById.has(mt.id)) manualById.set(mt.id, mt);
      }
      for (const tid of cfg.includedTradeIds || []) {
        allIncludedIds.add(String(tid));
      }
    }
    const [manualSimMap, includedSimList] = await Promise.all([
      this.buildManualSimulationTrades(userId, Array.from(manualById.values()), handsOffMode),
      allIncludedIds.size > 0
        ? AutoExecutionAuditService.loadHistoricalTradesForUser(userId, {
            tradeIds: Array.from(allIncludedIds),
            allowPostExitCandles: handsOffMode,
          })
        : Promise.resolve([] as SimulationHistoricalTrade[]),
    ]);
    const includedSimMap = new Map<string, SimulationHistoricalTrade>(
      includedSimList.map((t) => [t.id, t])
    );

    for (const cfg of active) {
      const startDateYmd = cfg.startedAt.slice(0, 10);
      const startDayMs = Date.UTC(
        Number(startDateYmd.slice(0, 4)),
        Number(startDateYmd.slice(5, 7)) - 1,
        Number(startDateYmd.slice(8, 10))
      );
      const todayYmd = new Date(nowMs).toISOString().slice(0, 10);
      const todayDayMs = Date.UTC(
        Number(todayYmd.slice(0, 4)),
        Number(todayYmd.slice(5, 7)) - 1,
        Number(todayYmd.slice(8, 10))
      );
      const calendarDaysDiff = Math.max(0, Math.round((todayDayMs - startDayMs) / 86400_000));
      const daysElapsed = Math.min(cfg.durationDays, calendarDaysDiff + 1);
      const daysRemaining = Math.max(0, cfg.durationDays - daysElapsed);
      const progressPercent = Math.min(100, Math.round((daysElapsed / Math.max(1, cfg.durationDays)) * 100));
      const key = `${cfg.accountId || 'ALL'}|${cfg.symbol || 'ALL'}|${startDateYmd}|${handsOffMode ? '1' : '0'}`;
      const bucketTrades = bucketCache.get(key) || [];
      const seenIds = new Set<string>(bucketTrades.map((t) => t.id));
      const attachedClosedForCfg = (cfg.includedTradeIds || [])
        .map((tid) => includedSimMap.get(String(tid)))
        .filter((x): x is SimulationHistoricalTrade => Boolean(x && !seenIds.has(x.id)));
      const manualTradesForCfg = (cfg.manualTrades || [])
        .map((mt) => manualSimMap.get(mt.id))
        .filter((x): x is SimulationHistoricalTrade => Boolean(x));
      const combinedTrades =
        attachedClosedForCfg.length > 0 || manualTradesForCfg.length > 0
          ? [...bucketTrades, ...attachedClosedForCfg, ...manualTradesForCfg]
          : bucketTrades;

      const sim = simulateAutoExecutionRules(combinedTrades, {
        ...cfg.rules,
        onlyCandleReplayed:
          manualTradesForCfg.length > 0 || attachedClosedForCfg.length > 0
            ? false
            : cfg.rules.onlyCandleReplayed,
        allowPostExitCandles: handsOffMode,
        accountId: cfg.accountId,
        symbol: cfg.symbol,
        direction: cfg.direction,
        session: cfg.session,
      });

      const isSingle = sim.byCurrency.length === 1;
      const beatingManual = isSingle ? sim.byCurrency[0].deltaPnL > 0.01 : sim.deltaR > 0.01;
      const readyToPromote = sim.tradesEvaluated >= 3 && beatingManual;

      let verdict = 'Tracking new live trades — check back after 3+ trades close.';
      if (sim.tradesEvaluated > 0) {
        if (readyToPromote) {
          verdict = `Forward-Verified! Beating your manual exits across ${sim.tradesEvaluated} live trade(s) — ready to promote.`;
        } else if (beatingManual) {
          verdict = `Early positive edge on ${sim.tradesEvaluated} trade(s) — collect ${Math.max(1, 3 - sim.tradesEvaluated)} more trade(s) to confirm.`;
        } else {
          verdict = `Lagging manual exits on ${sim.tradesEvaluated} forward trade(s) — keep watching or stop.`;
        }
      }

      scorecards.push({
        config: cfg,
        daysElapsed,
        daysRemaining,
        progressPercent,
        tradesEvaluated: sim.tradesEvaluated,
        manualTradesCount: manualTradesForCfg.length,
        includedTradesCount: (cfg.includedTradeIds || []).length,
        skippedNoRiskCount: sim.skippedNoRiskCount,
        skippedNoCandleCount: Math.max(0, combinedTrades.length - sim.skippedNoRiskCount - sim.tradesEvaluated),
        candleReplayedCount: sim.candleReplayedCount,
        actualTotalR: sim.actualTotalR,
        shadowTotalR: sim.simulatedTotalR,
        deltaR: sim.deltaR,
        actualWinRate: sim.actualWinRate,
        shadowWinRate: sim.simulatedWinRate,
        byCurrency: sim.byCurrency,
        beatingManual,
        readyToPromote,
        verdict,
      });
    }

    return scorecards;
  }

  private static async buildManualSimulationTrades(
    userId: string,
    manualTrades: IShadowManualTrade[],
    handsOffMode: boolean
  ): Promise<Map<string, SimulationHistoricalTrade>> {
    const out = new Map<string, SimulationHistoricalTrade>();
    if (!manualTrades || manualTrades.length === 0) return out;

    const uId = new mongoose.Types.ObjectId(userId);
    const pseudoDocs = manualTrades.map((mt) => ({
      _id: mt.id,
      symbol: mt.symbol,
      entryTime: new Date(mt.entryTime),
      exitTime: new Date(mt.exitTime),
      tradeDate: new Date(mt.entryTime),
    }));

    let bestSnapshotByTrade = new Map<string, { candles: any[]; resolution: string }>();
    try {
      const loaded = await OhlcVaultService.loadCandlesForTrades(uId, pseudoDocs, handsOffMode);
      bestSnapshotByTrade = loaded.bestSnapshotByTrade;
    } catch {
      // Non-fatal: manual trade still evaluates via exitPrice / peakMfeR
    }

    for (const mt of manualTrades) {
      const riskDist = Math.abs(mt.entryPrice - mt.stopLoss);
      if (riskDist <= 0) continue;
      const move =
        mt.direction === 'LONG' ? mt.exitPrice - mt.entryPrice : mt.entryPrice - mt.exitPrice;
      const realizedR = Number((move / riskDist).toFixed(4));
      const riskAmt = Math.max(0.01, Number(mt.riskAmount || 10));
      const netPnL = Number((realizedR * riskAmt).toFixed(2));
      const snap = bestSnapshotByTrade.get(mt.id);
      const entryMs = new Date(mt.entryTime).getTime();
      const exitMs = new Date(mt.exitTime).getTime();

      out.set(mt.id, {
        id: mt.id,
        symbol: mt.symbol,
        direction: mt.direction,
        date: mt.date || mt.entryTime.slice(0, 10),
        currency: mt.currency || 'USD',
        netPnL,
        realizedR,
        initialRiskAmount: riskAmt,
        entryPrice: mt.entryPrice,
        exitPrice: mt.exitPrice,
        initialStopLoss: mt.stopLoss,
        entryTimeMs: Number.isFinite(entryMs) ? entryMs : undefined,
        exitTimeMs: Number.isFinite(exitMs) ? exitMs : undefined,
        peakMfeR: typeof mt.peakMfeR === 'number' ? mt.peakMfeR : Math.max(0, realizedR),
        candles: snap?.candles,
        candleResolution: snap?.resolution,
      });
    }

    return out;
  }

  static async addManualTradeToShadowTests(
    userId: string,
    payload: {
      shadowTestId?: string;
      applyToAllInSymbol?: boolean;
      symbol: string;
      direction: 'LONG' | 'SHORT';
      entryTime: string;
      exitTime?: string;
      entryPrice: number;
      stopLoss: number;
      exitPrice?: number;
      riskAmount?: number;
      currency?: string;
      peakMfeR?: number;
      notes?: string;
    }
  ): Promise<{ manualTrade: IShadowManualTrade; updatedShadowCount: number }> {
    const symbol = String(payload.symbol || '').trim().toUpperCase();
    if (!symbol) throw new Error('Symbol is required.');

    const direction: 'LONG' | 'SHORT' = payload.direction === 'SHORT' ? 'SHORT' : 'LONG';
    const entryPrice = Number(payload.entryPrice);
    const stopLoss = Number(payload.stopLoss);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) throw new Error('Valid entry price is required.');
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) throw new Error('Valid stop-loss price is required.');
    if (direction === 'LONG' && stopLoss >= entryPrice) {
      throw new Error('For a LONG trade, Stop-Loss must be below Entry Price.');
    }
    if (direction === 'SHORT' && stopLoss <= entryPrice) {
      throw new Error('For a SHORT trade, Stop-Loss must be above Entry Price.');
    }

    const exitPrice =
      payload.exitPrice !== undefined && payload.exitPrice !== null && Number.isFinite(Number(payload.exitPrice)) && Number(payload.exitPrice) > 0
        ? Number(payload.exitPrice)
        : entryPrice;
    const entryMs = Date.parse(payload.entryTime);
    if (!Number.isFinite(entryMs)) throw new Error('Valid entry date/time is required.');
    const exitMs = payload.exitTime && Number.isFinite(Date.parse(payload.exitTime))
      ? Math.max(entryMs + 60_000, Date.parse(payload.exitTime))
      : entryMs + 60 * 60_000;

    const currency = String(payload.currency || (/(NIFTY|BANKNIFTY|CRUDE|GOLDM|SILVER|NATURALGAS)/i.test(symbol) ? 'INR' : 'USD')).toUpperCase();
    const riskAmount = Math.max(0.01, Number(payload.riskAmount || (currency === 'INR' ? 3000 : 10)));

    const manualTrade: IShadowManualTrade = {
      id: `shmt_${crypto.randomBytes(6).toString('hex')}`,
      symbol,
      direction,
      date: new Date(entryMs).toISOString().slice(0, 10),
      entryTime: new Date(entryMs).toISOString(),
      exitTime: new Date(exitMs).toISOString(),
      entryPrice,
      stopLoss,
      exitPrice,
      riskAmount,
      currency,
      peakMfeR:
        payload.peakMfeR !== undefined && payload.peakMfeR !== null && Number.isFinite(Number(payload.peakMfeR))
          ? Math.max(0, Number(payload.peakMfeR))
          : undefined,
      notes: payload.notes ? String(payload.notes).trim().slice(0, 200) : undefined,
      createdAt: new Date().toISOString(),
    };

    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    let updatedShadowCount = 0;
    const updatedTests = tests.map((t) => {
      if (t.status !== 'ACTIVE') return t;
      const matchesTarget = payload.applyToAllInSymbol !== false
        ? (t.symbol || '').toUpperCase() === symbol || !t.symbol
        : t.id === payload.shadowTestId;
      if (!matchesTarget) return t;
      updatedShadowCount += 1;
      const existingManual = Array.isArray(t.manualTrades) ? t.manualTrades : [];
      return {
        ...t,
        manualTrades: [manualTrade, ...existingManual].slice(0, 50),
      };
    });

    if (updatedShadowCount === 0) {
      throw new Error(`No active Shadow-Tests matched ${symbol}.`);
    }

    await User.findByIdAndUpdate(userId, {
      $set: { 'liveWatcherSettings.shadowTests': updatedTests },
    });

    return { manualTrade, updatedShadowCount };
  }

  static async removeManualTradeFromShadowTests(userId: string, manualTradeId: string): Promise<number> {
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    let removedFrom = 0;
    const updatedTests = tests.map((t) => {
      const list = Array.isArray(t.manualTrades) ? t.manualTrades : [];
      const nextList = list.filter((mt) => mt.id !== manualTradeId);
      if (nextList.length !== list.length) {
        removedFrom += 1;
        return { ...t, manualTrades: nextList };
      }
      return t;
    });

    if (removedFrom > 0) {
      await User.findByIdAndUpdate(userId, {
        $set: { 'liveWatcherSettings.shadowTests': updatedTests },
      });
    }
    return removedFrom;
  }

  static async listCandidateClosedTradesForShadow(
    userId: string,
    options: { symbol?: string; accountId?: string; limit?: number } = {}
  ) {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };
    if (options.symbol && options.symbol !== 'ALL' && options.symbol !== '__ALL_SYMBOLS__') {
      filter.symbol = new RegExp(`^${options.symbol.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
    if (options.accountId && options.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(options.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(options.accountId);
    }

    const limit = Math.min(120, Math.max(10, Number(options.limit ?? 80)));
    const [trades, accounts] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeDate: -1, entryTime: -1 })
        .limit(limit)
        .select('symbol direction tradeDate entryTime exitTime currency accountId simpleExecution risk calculated')
        .lean(),
      TradingAccount.find({ userId: uId }).select('baseCurrency name').lean(),
    ]);

    const accCurrMap = new Map<string, string>(
      accounts.map((a: any) => [a._id.toString(), a.baseCurrency || 'USD'])
    );

    return (trades as any[]).map((t) => ({
      id: t._id.toString(),
      symbol: t.symbol || 'UNKNOWN',
      direction: t.direction === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
      date: t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '',
      entryTime: t.entryTime ? new Date(t.entryTime).toISOString() : '',
      exitTime: t.exitTime ? new Date(t.exitTime).toISOString() : '',
      entryPrice: Number(t.calculated?.averageEntryPrice ?? t.simpleExecution?.entryPrice ?? 0),
      exitPrice: Number(t.calculated?.averageExitPrice ?? t.simpleExecution?.exitPrice ?? 0),
      stopLoss: t.risk?.initialStopLoss ?? null,
      netPnL: Number(t.calculated?.netPnL ?? 0),
      realizedR: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple ?? null,
      currency: t.currency || accCurrMap.get(t.accountId?.toString()) || 'USD',
      hasSl: Boolean(t.risk?.initialStopLoss && t.risk.initialStopLoss > 0),
    }));
  }

  static async attachClosedTradesToShadowTests(
    userId: string,
    payload: {
      tradeIds: string[];
      symbol?: string;
      shadowTestId?: string;
      applyToAllInSymbol?: boolean;
    }
  ): Promise<{ attachedCount: number; updatedShadowCount: number }> {
    const rawIds = Array.isArray(payload.tradeIds)
      ? payload.tradeIds.filter((id) => mongoose.Types.ObjectId.isValid(id))
      : [];
    if (rawIds.length === 0) {
      throw new Error('Select at least one closed trade to add.');
    }

    const uId = new mongoose.Types.ObjectId(userId);
    const validTrades = await Trade.find({
      _id: { $in: rawIds.map((id) => new mongoose.Types.ObjectId(id)) },
      userId: uId,
      status: 'CLOSED',
    })
      .select('_id symbol')
      .lean();

    if (validTrades.length === 0) {
      throw new Error('No matching closed trades found in your account.');
    }

    const validIds = validTrades.map((t: any) => t._id.toString());
    const targetSymbol =
      payload.symbol && payload.symbol !== 'ALL' && payload.symbol !== '__ALL_SYMBOLS__'
        ? payload.symbol.trim().toUpperCase()
        : String((validTrades[0] as any).symbol || '').toUpperCase();

    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    let updatedShadowCount = 0;
    const updatedTests = tests.map((t) => {
      if (t.status !== 'ACTIVE') return t;
      const matchesTarget = payload.applyToAllInSymbol !== false
        ? (t.symbol || '').toUpperCase() === targetSymbol || !t.symbol
        : t.id === payload.shadowTestId;
      if (!matchesTarget) return t;
      updatedShadowCount += 1;
      const merged = Array.from(new Set([...(t.includedTradeIds || []), ...validIds]));
      return { ...t, includedTradeIds: merged };
    });

    if (updatedShadowCount === 0) {
      throw new Error(`No active Shadow-Tests matched ${targetSymbol || 'your selection'}.`);
    }

    await User.findByIdAndUpdate(userId, {
      $set: { 'liveWatcherSettings.shadowTests': updatedTests },
    });

    return { attachedCount: validIds.length, updatedShadowCount };
  }

  static async detachClosedTradeFromShadowTests(userId: string, tradeId: string): Promise<number> {
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];

    let removedFrom = 0;
    const updatedTests = tests.map((t) => {
      const list = Array.isArray(t.includedTradeIds) ? t.includedTradeIds : [];
      const nextList = list.filter((id) => String(id) !== String(tradeId));
      if (nextList.length !== list.length) {
        removedFrom += 1;
        return { ...t, includedTradeIds: nextList };
      }
      return t;
    });

    if (removedFrom > 0) {
      await User.findByIdAndUpdate(userId, {
        $set: { 'liveWatcherSettings.shadowTests': updatedTests },
      });
    }
    return removedFrom;
  }

  static async getShadowTestDrilldown(
    userId: string,
    id: string,
    options: { handsOffMode?: boolean } = {}
  ) {
    const handsOffMode = options.handsOffMode !== false;
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];
    const cfg = tests.find((t) => t.id === id);
    if (!cfg) {
      throw new Error('Shadow-Test not found.');
    }

    const startDateYmd = cfg.startedAt.slice(0, 10);
    const [trades, attachedTrades, manualSimMap] = await Promise.all([
      AutoExecutionAuditService.loadHistoricalTradesForUser(userId, {
        accountId: cfg.accountId,
        symbol: cfg.symbol,
        startDate: startDateYmd,
        allowPostExitCandles: handsOffMode,
      }),
      (cfg.includedTradeIds || []).length > 0
        ? AutoExecutionAuditService.loadHistoricalTradesForUser(userId, {
            tradeIds: cfg.includedTradeIds,
            allowPostExitCandles: handsOffMode,
          })
        : Promise.resolve([] as SimulationHistoricalTrade[]),
      this.buildManualSimulationTrades(userId, cfg.manualTrades || [], handsOffMode),
    ]);

    const seenIds = new Set<string>(trades.map((t) => t.id));
    const uniqueAttached = attachedTrades.filter((t) => !seenIds.has(t.id));
    const manualTradesForCfg = (cfg.manualTrades || [])
      .map((mt) => manualSimMap.get(mt.id))
      .filter((x): x is SimulationHistoricalTrade => Boolean(x));
    const combinedTrades =
      uniqueAttached.length > 0 || manualTradesForCfg.length > 0
        ? [...trades, ...uniqueAttached, ...manualTradesForCfg]
        : trades;

    const simulation = simulateAutoExecutionRules(combinedTrades, {
      ...cfg.rules,
      onlyCandleReplayed:
        manualTradesForCfg.length > 0 || uniqueAttached.length > 0
          ? false
          : cfg.rules.onlyCandleReplayed,
      allowPostExitCandles: handsOffMode,
      accountId: cfg.accountId,
      symbol: cfg.symbol,
      direction: cfg.direction,
      session: cfg.session,
    });

    return { config: cfg, handsOffMode, simulation };
  }

  static async deleteShadowTest(userId: string, id: string): Promise<void> {
    const user = await User.findById(userId).select('liveWatcherSettings.shadowTests').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];
    const next = tests.filter((t) => t.id !== id);
    await User.findByIdAndUpdate(userId, {
      $set: { 'liveWatcherSettings.shadowTests': next },
    });
  }

  /**
   * Promotes a Shadow-Test directly to Live Auto-Execution (Symbol -> Account -> Global).
   */
  static async promoteShadowTestToLive(userId: string, id: string): Promise<{ message: string }> {
    const user = await User.findById(userId).select('liveWatcherSettings').lean();
    const tests: IShadowTestConfig[] = Array.isArray((user?.liveWatcherSettings as any)?.shadowTests)
      ? (user!.liveWatcherSettings as any).shadowTests
      : [];
    const target = tests.find((t) => t.id === id);
    if (!target) {
      throw new Error('Shadow-Test not found.');
    }

    const mapped = simRulesToLiveFields(target.rules, `${target.name} (Shadow Verified)`);

    if (target.symbol) {
      const symKey = AutoExecutionAuditService.normalizeSymbolKey(target.symbol);
      if (target.accountId) {
        const acc = await TradingAccount.findOne({ _id: target.accountId, userId }).lean();
        if (acc) {
          const existingProfs = { ...(acc.autoExecutionProfile?.symbolProfiles || {}) };
          existingProfs[symKey] = {
            symbol: symKey,
            enabled: true,
            defaultAutoExecute: acc.autoExecutionProfile?.defaultAutoExecute ?? true,
            ...(mapped as any),
          };
          await TradingAccount.findOneAndUpdate(
            { _id: target.accountId, userId },
            { $set: { 'autoExecutionProfile.symbolProfiles': existingProfs } }
          );
        }
      } else {
        const existingProfs = { ...((user?.liveWatcherSettings as any)?.symbolProfiles || {}) };
        existingProfs[symKey] = {
          symbol: symKey,
          enabled: true,
          defaultAutoExecute: user?.liveWatcherSettings?.defaultAutoExecute ?? true,
          ...mapped,
        };
        await User.findByIdAndUpdate(userId, {
          $set: { 'liveWatcherSettings.symbolProfiles': existingProfs },
        });
      }
    } else if (target.accountId) {
      const acc = await TradingAccount.findOne({ _id: target.accountId, userId }).lean();
      await TradingAccount.findOneAndUpdate(
        { _id: target.accountId, userId },
        {
          $set: {
            autoExecutionProfile: {
              ...(acc?.autoExecutionProfile || {}),
              enabled: true,
              ...mapped,
            },
          },
        }
      );
    } else {
      const update: Record<string, any> = {};
      for (const [k, v] of Object.entries(mapped)) {
        update[`liveWatcherSettings.${k}`] = v;
      }
      await User.findByIdAndUpdate(userId, { $set: update });
    }

    // Remove promoted test from active shadow list
    const remaining = tests.filter((t) => t.id !== id);
    await User.findByIdAndUpdate(userId, {
      $set: { 'liveWatcherSettings.shadowTests': remaining },
    });

    return {
      message: `Promoted "${target.name}" to Live Auto-Execution (${target.symbol ? `${target.symbol}` : target.accountName || 'Global'})!`,
    };
  }

  /**
   * Edge-Decay Monitor: checks every armed Global, Account, and Symbol-Wise rule over the last 30 days
   * and optionally sends a crisp Telegram alert if any armed rule is COOLING.
   */
  static async runEdgeDecayCheck(
    userId: string,
    opts: { lookbackDays?: number; sendTelegram?: boolean } = {}
  ): Promise<IEdgeDecayReport> {
    const lookbackDays = Math.min(90, Math.max(14, Number(opts.lookbackDays ?? 30)));
    const startDate = new Date(Date.now() - lookbackDays * 86400_000).toISOString().slice(0, 10);

    const [user, accounts] = await Promise.all([
      User.findById(userId).select('name liveWatcherSettings').lean(),
      TradingAccount.find({ userId }).select('name baseCurrency autoExecutionProfile').lean(),
    ]);

    const targets: Array<{
      scopeType: 'GLOBAL' | 'ACCOUNT' | 'SYMBOL';
      scopeLabel: string;
      accountId?: string;
      symbol?: string;
      profile: any;
    }> = [];

    const globalSettings = user?.liveWatcherSettings;
    if (globalSettings) {
      targets.push({
        scopeType: 'GLOBAL',
        scopeLabel: 'Global Default',
        profile: globalSettings,
      });
      const globalSyms = (globalSettings as any).symbolProfiles || {};
      for (const [sym, prof] of Object.entries<any>(globalSyms)) {
        if (prof?.enabled) {
          targets.push({
            scopeType: 'SYMBOL',
            scopeLabel: `${sym} (Global)`,
            symbol: sym,
            profile: prof,
          });
        }
      }
    }

    for (const acc of accounts as any[]) {
      const accProf = acc.autoExecutionProfile;
      if (accProf?.enabled) {
        targets.push({
          scopeType: 'ACCOUNT',
          scopeLabel: `${acc.name} (${acc.baseCurrency})`,
          accountId: acc._id.toString(),
          profile: accProf,
        });
      }
      const accSyms = accProf?.symbolProfiles || {};
      for (const [sym, prof] of Object.entries<any>(accSyms)) {
        if (prof?.enabled) {
          targets.push({
            scopeType: 'SYMBOL',
            scopeLabel: `${sym} on ${acc.name}`,
            accountId: acc._id.toString(),
            symbol: sym,
            profile: prof,
          });
        }
      }
    }

    const items: IEdgeDecayCheckItem[] = [];

    for (const t of targets.slice(0, 10)) {
      const rules = liveProfileToSimRules(t.profile);
      const sim = await AutoExecutionAuditService.simulateForUser(userId, {
        ...rules,
        accountId: t.accountId,
        symbol: t.symbol,
        startDate,
      });

      const pt = sim.periodTelemetry;
      const w14 = pt?.recentWindows.find((w) => w.windowKey === '14D');
      const freshness = pt?.freshness || 'LOW_SAMPLE';
      const isCooling = freshness === 'COOLING' || (sim.tradesEvaluated >= 5 && sim.deltaR < -0.5);

      let suggestedReplacementName: string | undefined;
      let suggestedReplacementSummary: string | undefined;
      let suggestedReplacementDeltaR: number | undefined;

      if (isCooling && sim.tradesEvaluated >= 5) {
        const opt = await AutoExecutionAuditService.optimizeForUser(userId, {
          accountId: t.accountId,
          symbol: t.symbol,
          startDate,
          objective: 'RECENT_CONSISTENT',
          includeHighRrScenarios: false,
        });
        const top = opt.topScenarios[0];
        if (top && top.beatsActual) {
          suggestedReplacementName = top.name;
          suggestedReplacementSummary = top.ruleSummary;
          suggestedReplacementDeltaR = top.deltaR;
        }
      }

      items.push({
        scopeType: t.scopeType,
        scopeLabel: t.scopeLabel,
        accountId: t.accountId,
        symbol: t.symbol,
        armedScenarioName: t.profile.appliedScenarioName || 'Custom Live Rules',
        armedRuleSummary: summarizeProfileShort(t.profile),
        tradesEvaluated: sim.tradesEvaluated,
        freshness,
        freshnessLabel: pt?.freshnessLabel || 'Low Sample',
        freshnessReason: pt?.freshnessReason || 'Not enough recent trades.',
        recent14dDeltaR: w14?.deltaR ?? sim.deltaR,
        overallDeltaR: sim.deltaR,
        byCurrency: sim.byCurrency,
        isCooling,
        suggestedReplacementName,
        suggestedReplacementSummary,
        suggestedReplacementDeltaR,
      });
    }

    const coolingItems = items.filter((i) => i.isCooling);
    let telegramSent = false;

    if (
      opts.sendTelegram &&
      globalSettings?.telegramBotToken &&
      globalSettings?.telegramChatId
    ) {
      const lines: string[] = [
        `📡 <b>SetupMint Edge-Decay Health Report (${lookbackDays}D)</b>`,
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      ];
      if (coolingItems.length === 0) {
        lines.push(`✅ <b>All armed auto-execution rules are healthy!</b>`);
        for (const it of items.slice(0, 5)) {
          lines.push(`• <b>${it.scopeLabel}</b>: ${it.freshnessLabel} (${it.overallDeltaR >= 0 ? '+' : ''}${it.overallDeltaR}R across ${it.tradesEvaluated}t)`);
        }
      } else {
        lines.push(`⚠️ <b>${coolingItems.length} Armed Rule(s) Cooling Recently:</b>`);
        for (const it of coolingItems) {
          lines.push(
            `\n🔻 <b>${it.scopeLabel}</b> — <i>${it.armedScenarioName}</i>\n` +
              `   14D Delta: <b>${it.recent14dDeltaR >= 0 ? '+' : ''}${it.recent14dDeltaR}R</b> · ${it.freshnessReason}` +
              (it.suggestedReplacementName
                ? `\n   💡 Better Now: <b>${it.suggestedReplacementName}</b> (+${it.suggestedReplacementDeltaR}R)`
                : '')
          );
        }
      }

      try {
        const resp = await fetch(
          `https://api.telegram.org/bot${globalSettings.telegramBotToken}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: globalSettings.telegramChatId,
              text: lines.join('\n'),
              parse_mode: 'HTML',
            }),
          }
        );
        if (resp.ok) {
          telegramSent = true;
          await User.findByIdAndUpdate(userId, {
            $set: { 'liveWatcherSettings.lastEdgeDecayAlertAt': new Date().toISOString() },
          });
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      lookbackDays,
      items,
      coolingCount: coolingItems.length,
      telegramSent,
    };
  }

  /**
   * Quant Risk & Stop-Loss Sensitivity Lab (0.75x - 2.0x SL + Daily Tilt Lock & Loss-Streak Sizing)
   */
  static async runQuantRiskLabForUser(
    userId: string,
    input: IAutoExecutionSimulationInput
  ): Promise<IRiskLabResult> {
    const trades = await AutoExecutionAuditService.loadHistoricalTradesForUser(userId, {
      accountId: input.accountId,
      symbol: input.symbol,
      startDate: input.startDate,
      endDate: input.endDate,
      allowPostExitCandles: true,
    });
    return runQuantRiskLab(trades, {
      ...input,
      allowPostExitCandles: true,
    });
  }

  /**
   * Combined Multi-Symbol Live Portfolio Simulator:
   * Resolves each symbol's actual armed 3-tier rule (Symbol -> Account -> Global) and replays
   * the entire account on one combined equity & drawdown curve.
   */
  static async simulateLivePortfolioForUser(
    userId: string,
    input: {
      accountId?: string;
      startDate?: string;
      endDate?: string;
      allowPostExitCandles?: boolean;
      onlyCandleReplayed?: boolean;
    } = {}
  ): Promise<IPortfolioLiveSimResult> {
    const uId = new mongoose.Types.ObjectId(userId);
    const [user, accounts, trades] = await Promise.all([
      User.findById(userId).select('liveWatcherSettings').lean(),
      TradingAccount.find({ userId: uId }).select('_id name autoExecutionProfile').lean(),
      AutoExecutionAuditService.loadHistoricalTradesForUser(userId, {
        accountId: input.accountId,
        startDate: input.startDate,
        endDate: input.endDate,
        allowPostExitCandles: Boolean(input.allowPostExitCandles),
      }),
    ]);

    const globalSettings: any = {
      ...DEFAULT_LIVE_WATCHER_SETTINGS,
      ...((user?.liveWatcherSettings as any) || {}),
    };
    const selectedAccount: any =
      input.accountId && input.accountId !== 'ALL'
        ? accounts.find((a: any) => a._id.toString() === input.accountId)
        : null;
    const accProfile: any = selectedAccount?.autoExecutionProfile?.enabled
      ? selectedAccount.autoExecutionProfile
      : null;

    const tradesBySym = new Map<string, SimulationHistoricalTrade[]>();
    for (const tr of trades) {
      const sym = (tr.symbol || 'UNKNOWN').toUpperCase();
      const arr = tradesBySym.get(sym) || [];
      arr.push(tr);
      tradesBySym.set(sym, arr);
    }

    const bySymbol: IPortfolioLiveSimResult['bySymbol'] = [];
    const allTradeRows: Array<{
      date: string;
      symbol: string;
      currency: string;
      actualR: number;
      simulatedR: number;
      actualPnL: number;
      simulatedPnL: number;
      candleReplayed: boolean;
    }> = [];

    for (const [sym, symTrades] of tradesBySym.entries()) {
      const accSymProf = accProfile?.symbolProfiles?.[sym]?.enabled ? accProfile.symbolProfiles[sym] : null;
      const globalSymProf = globalSettings?.symbolProfiles?.[sym]?.enabled ? globalSettings.symbolProfiles[sym] : null;
      const symProf = accSymProf || globalSymProf;

      const ruleSource: 'SYMBOL' | 'ACCOUNT' | 'GLOBAL' = symProf
        ? 'SYMBOL'
        : accProfile
          ? 'ACCOUNT'
          : 'GLOBAL';
      const effectiveProf = symProf
        ? { ...globalSettings, ...(accProfile || {}), ...symProf }
        : accProfile
          ? { ...globalSettings, ...accProfile }
          : globalSettings;

      const simRules = liveProfileToSimRules(effectiveProf);
      const sim = simulateAutoExecutionRules(symTrades, {
        ...simRules,
        allowPostExitCandles: Boolean(input.allowPostExitCandles),
        onlyCandleReplayed: Boolean(input.onlyCandleReplayed),
      });

      if (sim.tradesEvaluated === 0) continue;

      bySymbol.push({
        symbol: sym,
        ruleSource,
        ruleName: effectiveProf.appliedScenarioName || `${ruleSource} Live Rule`,
        ruleSummary: summarizeProfileShort(effectiveProf),
        tradesCount: sim.tradesEvaluated,
        actualTotalR: sim.actualTotalR,
        simulatedTotalR: sim.simulatedTotalR,
        deltaR: sim.deltaR,
        byCurrency: sim.byCurrency,
      });

      for (const r of sim.topImpactedTrades) {
        allTradeRows.push({
          date: r.date,
          symbol: r.symbol,
          currency: r.currency,
          actualR: r.actualR,
          simulatedR: r.simulatedR,
          actualPnL: r.actualPnL,
          simulatedPnL: r.simulatedPnL,
          candleReplayed: r.replayMethod === 'CANDLE_REPLAY',
        });
      }
    }

    // Chronological portfolio equity curve
    allTradeRows.sort((a, b) => a.date.localeCompare(b.date));
    let cumActual = 0;
    let cumSim = 0;
    let peakActual = 0;
    let peakSim = 0;
    let maxDdActual = 0;
    let maxDdSim = 0;
    let candleReplayedCount = 0;
    const currMap = new Map<
      string,
      { tradesCount: number; candleReplayedCount: number; actualPnL: number; simPnL: number; actualR: number; simR: number }
    >();
    const equityCurve: IPortfolioLiveSimResult['equityCurve'] = [];

    for (let i = 0; i < allTradeRows.length; i++) {
      const r = allTradeRows[i];
      cumActual += r.actualR;
      cumSim += r.simulatedR;
      if (cumActual > peakActual) peakActual = cumActual;
      if (cumSim > peakSim) peakSim = cumSim;
      if (peakActual - cumActual > maxDdActual) maxDdActual = peakActual - cumActual;
      if (peakSim - cumSim > maxDdSim) maxDdSim = peakSim - cumSim;
      if (r.candleReplayed) candleReplayedCount += 1;

      const c = (r.currency || 'USD').toUpperCase();
      const b = currMap.get(c) || { tradesCount: 0, candleReplayedCount: 0, actualPnL: 0, simPnL: 0, actualR: 0, simR: 0 };
      b.tradesCount += 1;
      if (r.candleReplayed) b.candleReplayedCount += 1;
      b.actualPnL += r.actualPnL;
      b.simPnL += r.simulatedPnL;
      b.actualR += r.actualR;
      b.simR += r.simulatedR;
      currMap.set(c, b);

      equityCurve.push({
        index: i + 1,
        date: r.date,
        symbol: r.symbol,
        actualCumR: Number(cumActual.toFixed(2)),
        simulatedCumR: Number(cumSim.toFixed(2)),
        deltaCumR: Number((cumSim - cumActual).toFixed(2)),
      });
    }

    const byCurrency = Array.from(currMap.entries()).map(([currency, b]) => ({
      currency,
      tradesCount: b.tradesCount,
      candleReplayedCount: b.candleReplayedCount,
      actualNetPnL: Number(b.actualPnL.toFixed(2)),
      simulatedNetPnL: Number(b.simPnL.toFixed(2)),
      deltaPnL: Number((b.simPnL - b.actualPnL).toFixed(2)),
      actualTotalR: Number(b.actualR.toFixed(2)),
      simulatedTotalR: Number(b.simR.toFixed(2)),
      deltaR: Number((b.simR - b.actualR).toFixed(2)),
    }));

    bySymbol.sort((a, b) => b.deltaR - a.deltaR);

    return {
      tradesEvaluated: allTradeRows.length,
      candleReplayedCount,
      actualTotalR: Number(cumActual.toFixed(2)),
      simulatedTotalR: Number(cumSim.toFixed(2)),
      deltaR: Number((cumSim - cumActual).toFixed(2)),
      actualMaxDrawdownR: Number(maxDdActual.toFixed(2)),
      simulatedMaxDrawdownR: Number(maxDdSim.toFixed(2)),
      byCurrency,
      bySymbol,
      equityCurve,
    };
  }

  /**
   * Returns stored 1m/5m OHLC candles for a single trade so Drill-Down Proof can render
   * an interactive Candlestick Replay Chart with Entry, SL, Manual Exit, and Shadow fills.
   */
  static async getTradeReplayCandles(userId: string, tradeId: string, handsOffMode = true) {
    const uId = new mongoose.Types.ObjectId(userId);
    if (!mongoose.Types.ObjectId.isValid(tradeId)) {
      throw new Error('Invalid trade ID for candle replay.');
    }
    const trade: any = await Trade.findOne({ _id: new mongoose.Types.ObjectId(tradeId), userId: uId })
      .select('symbol direction tradeDate entryTime exitTime simpleExecution risk calculated')
      .lean();
    if (!trade) {
      throw new Error('Trade not found.');
    }
    const { bestSnapshotByTrade } = await OhlcVaultService.loadCandlesForTrades(
      uId,
      [trade],
      handsOffMode
    );
    const snap = bestSnapshotByTrade.get(trade._id.toString());
    const candles = (snap?.candles || []).slice(0, 300).map((c: any) => ({
      t: c.t < 1e11 ? c.t * 1000 : c.t,
      o: Number(c.o),
      h: Number(c.h),
      l: Number(c.l),
      c: Number(c.c),
    }));

    return {
      tradeId: trade._id.toString(),
      symbol: trade.symbol,
      direction: trade.direction === 'SHORT' ? 'SHORT' : 'LONG',
      resolution: snap?.resolution || '1',
      entryPrice: Number(trade.calculated?.averageEntryPrice ?? trade.simpleExecution?.entryPrice ?? 0),
      exitPrice: Number(trade.calculated?.averageExitPrice ?? trade.simpleExecution?.exitPrice ?? 0),
      initialStopLoss: trade.risk?.initialStopLoss ?? null,
      entryTime: trade.entryTime ? new Date(trade.entryTime).toISOString() : null,
      exitTime: trade.exitTime ? new Date(trade.exitTime).toISOString() : null,
      candles,
    };
  }
}
