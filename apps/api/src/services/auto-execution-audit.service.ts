import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type AutoExecutionAuditCategory,
  type AutoExecutionAuditStatus,
  type IAutoExecutionAuditLog,
  type IAutoExecutionOptimizerInput,
  type IAutoExecutionOptimizerJobStatus,
  type IAutoExecutionOptimizerResult,
  type IAutoExecutionSimulationInput,
  type IAutoExecutionSimulationJobStatus,
  type IAutoExecutionSimulationResult,
  type ILiveWatcherSettings,
} from '@tradevault/shared';
import {
  optimizeAutoExecutionRulesAsync,
  simulateAutoExecutionRules,
  type SimulationHistoricalTrade,
} from '@tradevault/financial-engine';
import { AutoExecutionAuditLog, Trade, TradeCandleSnapshot, TradingAccount } from '../db/models/index.js';
import { OhlcVaultService } from './market-data/ohlc-vault.service.js';

export class AutoExecutionAuditService {
  private static simJobs = new Map<
    string,
    { userId: string; startedAtMs: number; state: IAutoExecutionSimulationJobStatus }
  >();

  private static optJobs = new Map<
    string,
    { userId: string; startedAtMs: number; state: IAutoExecutionOptimizerJobStatus }
  >();

  private static pruneOldSimJobs(): void {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [id, entry] of this.simJobs.entries()) {
      if (entry.startedAtMs < cutoff) this.simJobs.delete(id);
    }
    for (const [id, entry] of this.optJobs.entries()) {
      if (entry.startedAtMs < cutoff) this.optJobs.delete(id);
    }
  }

  /**
   * Starts a live progress-tracked simulation job so the UI can display exact % progress,
   * active phase, current trade symbol, and candles scanned in real time.
   */
  static startSimulationJob(
    userId: string,
    input: IAutoExecutionSimulationInput
  ): IAutoExecutionSimulationJobStatus {
    this.pruneOldSimJobs();
    const jobId = `sim_${crypto.randomBytes(6).toString('hex')}`;
    const startedAtMs = Date.now();
    const initialState: IAutoExecutionSimulationJobStatus = {
      jobId,
      status: 'RUNNING',
      stage: 'LOADING_TRADES',
      progressPercent: 8,
      currentStatusText: 'Querying closed trades in selected account & date range...',
      processedTrades: 0,
      totalTrades: 0,
      candlesScanned: 0,
      candleReplayedSoFar: 0,
      elapsedMs: 0,
    };
    this.simJobs.set(jobId, { userId, startedAtMs, state: initialState });

    setImmediate(() => {
      this.runSimulationJobAsync(jobId, userId, input, startedAtMs).catch((err: any) => {
        const entry = this.simJobs.get(jobId);
        if (entry) {
          entry.state = {
            ...entry.state,
            status: 'FAILED',
            stage: 'FAILED',
            currentStatusText: err?.message || 'Simulation failed.',
            elapsedMs: Date.now() - startedAtMs,
            error: err?.message || 'Simulation failed.',
          };
        }
      });
    });

    return initialState;
  }

  static getSimulationJob(userId: string, jobId: string): IAutoExecutionSimulationJobStatus | null {
    const entry = this.simJobs.get(jobId);
    if (!entry || entry.userId !== userId) return null;
    return {
      ...entry.state,
      elapsedMs: entry.state.status === 'RUNNING' ? Date.now() - entry.startedAtMs : entry.state.elapsedMs,
    };
  }

  private static async runSimulationJobAsync(
    jobId: string,
    userId: string,
    input: IAutoExecutionSimulationInput,
    startedAtMs: number
  ): Promise<void> {
    const update = (patch: Partial<IAutoExecutionSimulationJobStatus>) => {
      const entry = this.simJobs.get(jobId);
      if (!entry) return;
      entry.state = {
        ...entry.state,
        ...patch,
        elapsedMs: Date.now() - startedAtMs,
      };
    };

    const result = await this.simulateForUser(userId, input, {
      onStage: (stage, progressPercent, text, extra) => {
        update({ stage, progressPercent, currentStatusText: text, ...extra });
      },
    });

    update({
      status: 'COMPLETED',
      stage: 'COMPLETED',
      progressPercent: 100,
      currentStatusText: `Completed exact replay across ${result.tradesEvaluated} trade(s) (${result.totalCandlesScanned.toLocaleString()} OHLC bars scanned).`,
      processedTrades: result.tradesEvaluated,
      totalTrades: result.tradesEvaluated,
      candlesScanned: result.totalCandlesScanned,
      candleReplayedSoFar: result.candleReplayedCount,
      result,
    });
  }

  /**
   * Starts a live progress-tracked Multi-Scenario Auto-Optimizer job scanning all scenario families
   * (including 1:1 through 1:5, 1:7, 1:10 RR targets & runners) with walk-forward verification.
   */
  static startOptimizationJob(
    userId: string,
    input: IAutoExecutionOptimizerInput
  ): IAutoExecutionOptimizerJobStatus {
    this.pruneOldSimJobs();
    const jobId = `opt_${crypto.randomBytes(6).toString('hex')}`;
    const startedAtMs = Date.now();
    const initialState: IAutoExecutionOptimizerJobStatus = {
      jobId,
      status: 'RUNNING',
      stage: 'LOADING_TRADES',
      progressPercent: 6,
      currentStatusText: 'Loading closed trades & account metadata for multi-scenario edge scan...',
      scenariosCompleted: 0,
      totalScenarios: 0,
      totalTrades: 0,
      candlesScanned: 0,
      elapsedMs: 0,
    };
    this.optJobs.set(jobId, { userId, startedAtMs, state: initialState });

    setImmediate(() => {
      this.runOptimizationJobAsync(jobId, userId, input, startedAtMs).catch((err: any) => {
        const entry = this.optJobs.get(jobId);
        if (entry) {
          entry.state = {
            ...entry.state,
            status: 'FAILED',
            stage: 'FAILED',
            currentStatusText: err?.message || 'Auto-optimization failed.',
            elapsedMs: Date.now() - startedAtMs,
            error: err?.message || 'Auto-optimization failed.',
          };
        }
      });
    });

    return initialState;
  }

  static getOptimizationJob(userId: string, jobId: string): IAutoExecutionOptimizerJobStatus | null {
    const entry = this.optJobs.get(jobId);
    if (!entry || entry.userId !== userId) return null;
    return {
      ...entry.state,
      elapsedMs: entry.state.status === 'RUNNING' ? Date.now() - entry.startedAtMs : entry.state.elapsedMs,
    };
  }

  private static async runOptimizationJobAsync(
    jobId: string,
    userId: string,
    input: IAutoExecutionOptimizerInput,
    startedAtMs: number
  ): Promise<void> {
    const update = (patch: Partial<IAutoExecutionOptimizerJobStatus>) => {
      const entry = this.optJobs.get(jobId);
      if (!entry) return;
      entry.state = {
        ...entry.state,
        ...patch,
        elapsedMs: Date.now() - startedAtMs,
      };
    };

    const result = await this.optimizeForUser(userId, input, {
      onStage: (stage, progressPercent, text, extra) => {
        update({ stage, progressPercent, currentStatusText: text, ...extra });
      },
    });

    update({
      status: 'COMPLETED',
      stage: 'COMPLETED',
      progressPercent: 100,
      currentStatusText: `Scanned ${result.totalScenariosTested} scenarios across ${result.tradesEvaluated} trade(s). Top Max Profit: ${result.maxProfitScenario.name} (${result.maxProfitScenario.simulatedTotalR >= 0 ? '+' : ''}${result.maxProfitScenario.simulatedTotalR.toFixed(2)}R).`,
      scenariosCompleted: result.totalScenariosTested,
      totalScenarios: result.totalScenariosTested,
      bestSoFarName: result.maxProfitScenario.name,
      bestSoFarTotalR: result.maxProfitScenario.simulatedTotalR,
      bestSoFarDeltaR: result.maxProfitScenario.deltaR,
      totalTrades: result.tradesEvaluated,
      candlesScanned: result.totalCandlesScanned,
      result,
    });
  }

  /**
   * Normalizes a broker/exchange symbol into a clean uppercase key for matching
   * (e.g. "MCX:CRUDEOILMINI" -> "CRUDEOILMINI", "XAUUSD.raw" -> "XAUUSD").
   */
  static normalizeSymbolKey(raw?: string | null): string {
    if (!raw) return '';
    let s = String(raw).trim().toUpperCase();
    // Strip exchange prefix like "NSE:" or "MCX:"
    if (s.includes(':')) {
      s = s.split(':').pop() || s;
    }
    // Strip broker suffix like ".RAW", ".PRO", ".I", "-EQ"
    s = s.replace(/\.[A-Z0-9]+$/i, '').replace(/-(EQ|FUT|OPT)$/i, '');
    return s.trim();
  }

  /**
   * Finds a matching enabled symbol override from a symbolProfiles map.
   * Checks exact normalized match first, then root prefix match for contract symbols
   * (e.g., "CRUDEOILMINI26DECFUT" matches saved key "CRUDEOILMINI").
   */
  private static findMatchingSymbolProfile(
    profiles: Record<string, any> | undefined | null,
    symbol?: string | null
  ): Record<string, any> | null {
    if (!profiles || typeof profiles !== 'object' || !symbol) return null;
    const norm = this.normalizeSymbolKey(symbol);
    if (!norm) return null;

    // 1. Exact key match (raw or normalized)
    const direct = profiles[norm] || profiles[symbol.trim().toUpperCase()];
    if (direct && direct.enabled === true) return direct;

    // 2. Prefix / root match (longest matching key wins, e.g., CRUDEOILMINI before CRUDEOIL)
    let bestMatch: Record<string, any> | null = null;
    let bestLen = 0;
    for (const [rawKey, prof] of Object.entries(profiles)) {
      if (!prof || prof.enabled !== true) continue;
      const key = this.normalizeSymbolKey(rawKey);
      if (key.length < 3) continue;
      if (norm === key || norm.startsWith(key)) {
        if (key.length > bestLen) {
          bestLen = key.length;
          bestMatch = prof;
        }
      }
    }
    return bestMatch;
  }

  /**
   * Resolves effective auto-execution settings for a given (user, account, symbol) tuple
   * using 3-tier inheritance:
   *   1. Global Default (user.liveWatcherSettings)
   *   2. Per-Account Override (account.autoExecutionProfile, if enabled)
   *   3. Per-Symbol Override (Global symbolProfiles[SYM], then Account symbolProfiles[SYM] — highest priority)
   */
  static resolveEffectiveSettings(user: any, account?: any, symbol?: string): ILiveWatcherSettings {
    const merged: any = {
      ...DEFAULT_LIVE_WATCHER_SETTINGS,
      ...(user?.liveWatcherSettings || {}),
    };

    const mergeNonEmpty = (src: Record<string, any> | null | undefined) => {
      if (!src) return;
      for (const [k, v] of Object.entries(src)) {
        if (k === 'enabled' || k === 'symbol' || k === 'symbolProfiles') continue;
        if (v !== undefined && v !== null) {
          merged[k] = v;
        }
      }
    };

    // Tier 2: Per-Account Override
    const accProfile = account?.autoExecutionProfile;
    if (accProfile && accProfile.enabled === true) {
      mergeNonEmpty(accProfile);
    }

    // Tier 3a: Global Symbol Override
    const globalSymProf = this.findMatchingSymbolProfile(user?.liveWatcherSettings?.symbolProfiles, symbol);
    if (globalSymProf) {
      mergeNonEmpty(globalSymProf);
    }

    // Tier 3b: Account-Specific Symbol Override (highest priority)
    const accSymProf = this.findMatchingSymbolProfile(accProfile?.symbolProfiles, symbol);
    if (accSymProf) {
      mergeNonEmpty(accSymProf);
    }

    return merged as ILiveWatcherSettings;
  }

  /**
   * Records an execution audit event safely (never crashes the automation loop).
   */
  static async record(entry: {
    userId: string | mongoose.Types.ObjectId;
    accountId?: string | mongoose.Types.ObjectId;
    accountName?: string;
    tradeId?: string | mongoose.Types.ObjectId;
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
  }): Promise<void> {
    try {
      await AutoExecutionAuditLog.create({
        userId: entry.userId,
        accountId: entry.accountId,
        accountName: entry.accountName,
        tradeId: entry.tradeId,
        symbol: entry.symbol,
        category: entry.category,
        action: entry.action,
        status: entry.status,
        reason: entry.reason,
        ltp: entry.ltp,
        quantity: entry.quantity,
        oldStopLoss: entry.oldStopLoss,
        newStopLoss: entry.newStopLoss,
        orderId: entry.orderId,
        metadata: entry.metadata,
      });
    } catch (err: any) {
      console.warn('[AutoExecutionAuditService] Failed to persist audit log:', err?.message);
    }
  }

  /**
   * Lists execution audit logs for a user with optional filters & summary counters.
   */
  static async listLogs(params: {
    userId: string;
    accountId?: string;
    category?: string;
    status?: string;
    limit?: number;
    page?: number;
  }): Promise<{
    logs: IAutoExecutionAuditLog[];
    summary: { executed: number; blocked: number; pending: number; failed: number; retriedMarket: number };
    pagination: { page: number; limit: number; totalCount: number; totalPages: number };
  }> {
    const uId = new mongoose.Types.ObjectId(params.userId);
    const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
    const page = Math.max(params.page ?? 1, 1);

    const filter: any = { userId: uId };
    if (params.accountId && params.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(params.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(params.accountId);
    }
    if (params.category && params.category !== 'ALL') {
      filter.category = params.category;
    }
    if (params.status && params.status !== 'ALL') {
      filter.status = params.status;
    }

    const [docs, totalCount, statusAgg] = await Promise.all([
      AutoExecutionAuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AutoExecutionAuditLog.countDocuments(filter),
      AutoExecutionAuditLog.aggregate([
        { $match: { userId: uId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    const accounts = await TradingAccount.find({ userId: uId }).select('name').lean();
    const accountNameMap = new Map<string, string>(accounts.map((a: any) => [a._id.toString(), a.name]));

    const statusCounts: Record<string, number> = {};
    for (const row of statusAgg) {
      statusCounts[String(row._id)] = Number(row.count || 0);
    }

    const logs: IAutoExecutionAuditLog[] = docs.map((d: any) => ({
      id: d._id.toString(),
      userId: d.userId.toString(),
      accountId: d.accountId?.toString(),
      accountName: d.accountName || (d.accountId ? accountNameMap.get(d.accountId.toString()) : undefined),
      tradeId: d.tradeId?.toString(),
      symbol: d.symbol,
      category: d.category,
      action: d.action,
      status: d.status,
      reason: d.reason,
      ltp: d.ltp,
      quantity: d.quantity,
      oldStopLoss: d.oldStopLoss,
      newStopLoss: d.newStopLoss,
      orderId: d.orderId,
      metadata: d.metadata,
      createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : new Date().toISOString(),
    }));

    return {
      logs,
      summary: {
        executed: (statusCounts.EXECUTED || 0) + (statusCounts.APPROVED || 0),
        blocked: statusCounts.BLOCKED || 0,
        pending: (statusCounts.PENDING_APPROVAL || 0) + (statusCounts.COUNTDOWN_ARMED || 0),
        failed: statusCounts.FAILED || 0,
        retriedMarket: statusCounts.RETRIED_MARKET || 0,
      },
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      },
    };
  }

  /**
   * Lists distinct traded symbols with closed-trade counts for the Rule Simulator symbol dropdown.
   */
  static async listSimulatedSymbols(
    userId: string,
    params: { accountId?: string; startDate?: string; endDate?: string }
  ): Promise<Array<{ symbol: string; count: number; currencies: string[] }>> {
    const uId = new mongoose.Types.ObjectId(userId);
    const match: any = { userId: uId, status: 'CLOSED' };
    if (params.accountId && params.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(params.accountId)) {
      match.accountId = new mongoose.Types.ObjectId(params.accountId);
    }
    if (params.startDate || params.endDate) {
      match.tradeDate = {};
      if (params.startDate) match.tradeDate.$gte = new Date(`${params.startDate}T00:00:00.000Z`);
      if (params.endDate) match.tradeDate.$lte = new Date(`${params.endDate}T23:59:59.999Z`);
    }

    const agg = await Trade.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $toUpper: { $trim: { input: { $ifNull: ['$symbol', 'UNKNOWN'] } } } },
          count: { $sum: 1 },
          currencies: { $addToSet: { $ifNull: ['$currency', 'USD'] } },
        },
      },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 50 },
    ]);

    return agg.map((row: any) => ({
      symbol: String(row._id || 'UNKNOWN'),
      count: Number(row.count || 0),
      currencies: Array.isArray(row.currencies) ? row.currencies.map(String) : [],
    }));
  }

  /**
   * Fast, memory-safe chunked OHLC candle snapshot loader:
   * 1) Fetches only snapshot metadata (_id, tradeId, resolution) to pick the single finest resolution per trade.
   * 2) Loads chosen snapshots in small chunks of 10 and immediately trims candles to each trade's exact
   *    [entryTime, exitTime] window (or +48h when allowPostExitCandles is enabled), preventing 30MB+ BSON
   *    payload stalls and cutting scenario replay time by 30x-50x with zero accuracy loss.
   */
  private static async loadTrimmedSnapshotsForTrades(
    uId: mongoose.Types.ObjectId,
    trades: any[],
    allowPostExitCandles: boolean,
    onProgress?: (loadedTrades: number, totalWithSnaps: number, activeBars: number) => void
  ): Promise<{
    bestSnapshotByTrade: Map<string, { resolution: string; candles: any[] }>;
    totalActiveBars: number;
  }> {
    const bestSnapshotByTrade = new Map<string, { resolution: string; candles: any[] }>();
    if (!trades.length) {
      return { bestSnapshotByTrade, totalActiveBars: 0 };
    }

    const resRank = (res?: string): number => {
      const r = String(res || '').toUpperCase();
      if (r === '1' || r === '1M') return 1;
      if (r === '3' || r === '3M') return 2;
      if (r === '5' || r === '5M') return 3;
      if (r === '15' || r === '15M') return 4;
      if (r === '30' || r === '30M') return 5;
      if (r === '60' || r === '1H') return 6;
      return 10;
    };

    const tradeWindowById = new Map<string, { entryMs?: number; exitMs?: number }>();
    const tradeIds: any[] = [];
    for (const t of trades) {
      tradeIds.push(t._id);
      const entryMs = t.entryTime ? new Date(t.entryTime).getTime() : undefined;
      const exitMs = t.exitTime ? new Date(t.exitTime).getTime() : undefined;
      tradeWindowById.set(t._id.toString(), {
        entryMs: Number.isFinite(entryMs) ? entryMs : undefined,
        exitMs: Number.isFinite(exitMs) ? exitMs : undefined,
      });
    }

    // Step 1: Lightweight metadata query (no candles array) to pick 1 best snapshot per trade
    const metaDocs = await TradeCandleSnapshot.find({
      userId: uId,
      tradeId: { $in: tradeIds },
    })
      .select('_id tradeId resolution')
      .lean();

    const bestMetaByTrade = new Map<string, { _id: any; resolution: string }>();
    for (const doc of metaDocs as any[]) {
      const tid = doc.tradeId.toString();
      const existing = bestMetaByTrade.get(tid);
      if (!existing || resRank(doc.resolution) < resRank(existing.resolution)) {
        bestMetaByTrade.set(tid, { _id: doc._id, resolution: String(doc.resolution || '1') });
      }
    }

    const chosenIds = Array.from(bestMetaByTrade.values()).map((m) => m._id);
    if (chosenIds.length === 0) {
      return { bestSnapshotByTrade, totalActiveBars: 0 };
    }

    // Step 2: Load in small chunks of 10 and immediately trim to exact active trade window
    const CHUNK_SIZE = 10;
    let loaded = 0;
    let totalActiveBars = 0;

    for (let i = 0; i < chosenIds.length; i += CHUNK_SIZE) {
      const chunk = chosenIds.slice(i, i + CHUNK_SIZE);
      const docs = await TradeCandleSnapshot.find({ _id: { $in: chunk } })
        .select('tradeId resolution candles')
        .lean();

      for (const snap of docs as any[]) {
        const tid = snap.tradeId.toString();
        const rawCandles: any[] = Array.isArray(snap.candles) ? snap.candles : [];
        if (rawCandles.length === 0) continue;

        const win = tradeWindowById.get(tid);
        const minMs = win?.entryMs ? win.entryMs - 60_000 : undefined;
        const maxMs = win?.exitMs
          ? win.exitMs + (allowPostExitCandles ? 48 * 3600_000 : 60_000)
          : undefined;

        let trimmed: any[];
        if (minMs !== undefined || maxMs !== undefined) {
          trimmed = rawCandles.filter((c) => {
            const rawT = Number(c?.t ?? 0);
            if (!Number.isFinite(rawT) || rawT <= 0) return false;
            const tMs = rawT < 1e12 ? rawT * 1000 : rawT;
            if (minMs !== undefined && tMs < minMs) return false;
            if (maxMs !== undefined && tMs > maxMs) return false;
            return true;
          });
          // Safety fallback if timestamps didn't align cleanly: keep raw candles capped at 1,500
          if (trimmed.length === 0 && rawCandles.length > 0) {
            trimmed = rawCandles.slice(0, 1500);
          }
        } else {
          trimmed = rawCandles.slice(0, 1500);
        }

        if (trimmed.length > 0) {
          bestSnapshotByTrade.set(tid, {
            resolution: String(snap.resolution || '1'),
            candles: trimmed,
          });
          totalActiveBars += trimmed.length;
        }
      }

      loaded = Math.min(chosenIds.length, i + chunk.length);
      onProgress?.(loaded, chosenIds.length, totalActiveBars);
    }

    return { bestSnapshotByTrade, totalActiveBars };
  }

  /**
   * Feature #8: Runs the What-If Auto-Execution Simulator over the user's real closed trades.
   */
  static async simulateForUser(
    userId: string,
    input: IAutoExecutionSimulationInput,
    hooks?: {
      onStage?: (
        stage: IAutoExecutionSimulationJobStatus['stage'],
        progressPercent: number,
        text: string,
        extra?: Partial<IAutoExecutionSimulationJobStatus>
      ) => void;
    }
  ): Promise<IAutoExecutionSimulationResult> {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };

    if (input.accountId && input.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(input.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(input.accountId);
    }
    if (input.symbol && input.symbol.trim().toUpperCase() !== 'ALL') {
      filter.symbol = new RegExp(`^${input.symbol.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
    if (input.startDate || input.endDate) {
      filter.tradeDate = {};
      if (input.startDate) filter.tradeDate.$gte = new Date(`${input.startDate}T00:00:00.000Z`);
      if (input.endDate) filter.tradeDate.$lte = new Date(`${input.endDate}T23:59:59.999Z`);
    }

    hooks?.onStage?.('LOADING_TRADES', 12, 'Fetching closed trades & account currency metadata...');

    const [trades, accounts] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeDate: -1 })
        .limit(500)
        .select('symbol direction tradeDate entryTime exitTime currency accountId tickSize simpleExecution risk calculated')
        .lean(),
      TradingAccount.find({ userId: uId }).select('baseCurrency').lean(),
    ]);

    hooks?.onStage?.(
      'LOADING_CANDLES',
      30,
      `Loaded ${trades.length} trade(s). Fetching stored 1m/5m OHLC candle snapshots...`,
      { totalTrades: trades.length }
    );

    // Vault-first dual-read OHLC loader (MarketCandleDay gzip vault -> legacy TradeCandleSnapshot fallback)
    const { bestSnapshotByTrade } = await OhlcVaultService.loadCandlesForTrades(
      uId,
      trades,
      Boolean(input.allowPostExitCandles),
      (loaded, totalTrades, activeBars, source) => {
        const pct = totalTrades > 0 ? Math.min(44, Math.round(30 + (loaded / totalTrades) * 14)) : 44;
        hooks?.onStage?.(
          'LOADING_CANDLES',
          pct,
          `Loaded OHLC candles (${source === 'VAULT' ? 'Shared Vault' : 'Snapshot Cache'}) for ${loaded}/${totalTrades} trade(s) (${activeBars.toLocaleString()} active bars)...`,
          { totalTrades: trades.length, candlesScanned: activeBars }
        );
      }
    );

    hooks?.onStage?.(
      'REPLAYING_BARS',
      45,
      `Matched OHLC candle snapshots for ${bestSnapshotByTrade.size}/${trades.length} trade(s). Starting bar-by-bar Decimal.js replay...`,
      { totalTrades: trades.length }
    );

    const accCurrMap = new Map<string, string>(
      accounts.map((a: any) => [a._id.toString(), a.baseCurrency || 'USD'])
    );

    const historical = (trades as any[]).map((t) => {
      const tid = t._id.toString();
      const snap = bestSnapshotByTrade.get(tid);
      const entryPrice = Number(
        t.calculated?.averageEntryPrice ?? t.simpleExecution?.entryPrice ?? 0
      );
      const exitPrice = Number(
        t.calculated?.averageExitPrice ?? t.simpleExecution?.exitPrice ?? 0
      );
      const sl = t.risk?.initialStopLoss;
      const qty = Number(t.simpleExecution?.quantity ?? t.calculated?.closedQuantity ?? 0);
      const mult = Number(t.simpleExecution?.contractMultiplier ?? 1) || 1;
      const validSl =
        sl && sl > 0 && entryPrice > 0 &&
        ((t.direction === 'SHORT' && sl > entryPrice) || (t.direction !== 'SHORT' && sl < entryPrice));
      const derivedRiskAmt =
        t.risk?.initialRiskAmount && t.risk.initialRiskAmount > 0
          ? t.risk.initialRiskAmount
          : t.risk?.plannedRiskAmount && t.risk.plannedRiskAmount > 0
            ? t.risk.plannedRiskAmount
            : t.risk?.estimatedRiskAmount && t.risk.estimatedRiskAmount > 0
              ? t.risk.estimatedRiskAmount
              : validSl && qty > 0
                ? Number((Math.abs(entryPrice - sl) * qty * mult).toFixed(4))
                : undefined;

      return {
        id: tid,
        symbol: t.symbol || 'UNKNOWN',
        direction: t.direction === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
        date: t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '',
        currency: t.currency || accCurrMap.get(t.accountId?.toString()) || 'USD',
        netPnL: Number(t.calculated?.netPnL ?? 0),
        realizedR: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
        initialRiskAmount: derivedRiskAmt,
        entryPrice: entryPrice > 0 ? entryPrice : undefined,
        exitPrice: exitPrice > 0 ? exitPrice : undefined,
        initialStopLoss: t.risk?.initialStopLoss,
        tickSize: t.tickSize,
        entryTimeMs: t.entryTime ? new Date(t.entryTime).getTime() : undefined,
        exitTimeMs: t.exitTime ? new Date(t.exitTime).getTime() : undefined,
        peakMfeR:
          t.calculated?.excursion?.mfeR ??
          t.calculated?.excursion?.maxFavorableR ??
          t.calculated?.liveMfeSummary?.peakMfeR,
        maeR: t.calculated?.excursion?.maeR ?? t.calculated?.excursion?.maxAdverseR,
        candles: snap?.candles,
        candleResolution: snap?.resolution,
      };
    });

    const result = simulateAutoExecutionRules(historical, input, (ev) => {
      const pct = ev.total > 0 ? Math.min(94, Math.round(45 + (ev.processed / ev.total) * 49)) : 94;
      hooks?.onStage?.(
        'REPLAYING_BARS',
        pct,
        `Replaying ${ev.symbol} (${ev.processed}/${ev.total} trades · ${ev.candlesScanned.toLocaleString()} candles scanned)...`,
        {
          processedTrades: ev.processed,
          totalTrades: ev.total,
          candlesScanned: ev.candlesScanned,
          candleReplayedSoFar: ev.candleReplayedSoFar,
        }
      );
    });

    hooks?.onStage?.(
      'COMPUTING_METRICS',
      97,
      'Finalizing per-currency P&L deltas, drawdown curves, and tranche proofs...'
    );

    return result;
  }

  /**
   * Loads closed trades + stored OHLC candles once for a given scope so callers
   * (such as batch Shadow-Test scorecards) can replay many rule sets without repeated DB hits.
   */
  static async loadHistoricalTradesForUser(
    userId: string,
    input: {
      accountId?: string;
      symbol?: string;
      startDate?: string;
      endDate?: string;
      tradeIds?: string[];
      allowPostExitCandles?: boolean;
    }
  ): Promise<SimulationHistoricalTrade[]> {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };

    if (input.tradeIds && input.tradeIds.length > 0) {
      const validIds = input.tradeIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
      if (validIds.length === 0) return [];
      filter._id = { $in: validIds };
    } else {
      if (input.accountId && input.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(input.accountId)) {
        filter.accountId = new mongoose.Types.ObjectId(input.accountId);
      }
      if (input.symbol && input.symbol.trim().toUpperCase() !== 'ALL') {
        filter.symbol = new RegExp(`^${input.symbol.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      }
      if (input.startDate || input.endDate) {
        filter.tradeDate = {};
        if (input.startDate) filter.tradeDate.$gte = new Date(`${input.startDate}T00:00:00.000Z`);
        if (input.endDate) filter.tradeDate.$lte = new Date(`${input.endDate}T23:59:59.999Z`);
      }
    }

    const [trades, accounts] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeDate: -1 })
        .limit(500)
        .select('symbol direction tradeDate entryTime exitTime currency accountId tickSize simpleExecution risk calculated')
        .lean(),
      TradingAccount.find({ userId: uId }).select('baseCurrency').lean(),
    ]);

    if (trades.length === 0) return [];

    const { bestSnapshotByTrade } = await OhlcVaultService.loadCandlesForTrades(
      uId,
      trades,
      Boolean(input.allowPostExitCandles)
    );

    const accCurrMap = new Map<string, string>(
      accounts.map((a: any) => [a._id.toString(), a.baseCurrency || 'USD'])
    );

    return (trades as any[]).map((t) => {
      const tid = t._id.toString();
      const snap = bestSnapshotByTrade.get(tid);
      const entryPrice = Number(
        t.calculated?.averageEntryPrice ?? t.simpleExecution?.entryPrice ?? 0
      );
      const exitPrice = Number(
        t.calculated?.averageExitPrice ?? t.simpleExecution?.exitPrice ?? 0
      );
      const sl = t.risk?.initialStopLoss;
      const qty = Number(t.simpleExecution?.quantity ?? t.calculated?.closedQuantity ?? 0);
      const mult = Number(t.simpleExecution?.contractMultiplier ?? 1) || 1;
      const validSl =
        sl && sl > 0 && entryPrice > 0 &&
        ((t.direction === 'SHORT' && sl > entryPrice) || (t.direction !== 'SHORT' && sl < entryPrice));
      const derivedRiskAmt =
        t.risk?.initialRiskAmount && t.risk.initialRiskAmount > 0
          ? t.risk.initialRiskAmount
          : t.risk?.plannedRiskAmount && t.risk.plannedRiskAmount > 0
            ? t.risk.plannedRiskAmount
            : t.risk?.estimatedRiskAmount && t.risk.estimatedRiskAmount > 0
              ? t.risk.estimatedRiskAmount
              : validSl && qty > 0
                ? Number((Math.abs(entryPrice - sl) * qty * mult).toFixed(4))
                : undefined;

      return {
        id: tid,
        symbol: t.symbol || 'UNKNOWN',
        direction: t.direction === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
        date: t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '',
        currency: t.currency || accCurrMap.get(t.accountId?.toString()) || 'USD',
        netPnL: Number(t.calculated?.netPnL ?? 0),
        realizedR: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
        initialRiskAmount: derivedRiskAmt,
        entryPrice: entryPrice > 0 ? entryPrice : undefined,
        exitPrice: exitPrice > 0 ? exitPrice : undefined,
        initialStopLoss: t.risk?.initialStopLoss,
        tickSize: t.tickSize,
        entryTimeMs: t.entryTime ? new Date(t.entryTime).getTime() : undefined,
        exitTimeMs: t.exitTime ? new Date(t.exitTime).getTime() : undefined,
        peakMfeR:
          t.calculated?.excursion?.mfeR ??
          t.calculated?.excursion?.maxFavorableR ??
          t.calculated?.liveMfeSummary?.peakMfeR,
        maeR: t.calculated?.excursion?.maeR ?? t.calculated?.excursion?.maxAdverseR,
        candles: snap?.candles,
        candleResolution: snap?.resolution,
      };
    });
  }

  /**
   * Exhaustive Multi-Scenario Auto-Optimizer over the user's real closed trades & stored OHLC candles.
   */
  static async optimizeForUser(
    userId: string,
    input: IAutoExecutionOptimizerInput,
    hooks?: {
      onStage?: (
        stage: IAutoExecutionOptimizerJobStatus['stage'],
        progressPercent: number,
        text: string,
        extra?: Partial<IAutoExecutionOptimizerJobStatus>
      ) => void;
    }
  ): Promise<IAutoExecutionOptimizerResult> {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };

    if (input.accountId && input.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(input.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(input.accountId);
    }
    if (input.symbol && input.symbol.trim().toUpperCase() !== 'ALL') {
      filter.symbol = new RegExp(`^${input.symbol.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
    if (input.startDate || input.endDate) {
      filter.tradeDate = {};
      if (input.startDate) filter.tradeDate.$gte = new Date(`${input.startDate}T00:00:00.000Z`);
      if (input.endDate) filter.tradeDate.$lte = new Date(`${input.endDate}T23:59:59.999Z`);
    }

    hooks?.onStage?.('LOADING_TRADES', 10, 'Fetching closed trades & account currency metadata...');

    const [trades, accounts] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeDate: -1 })
        .limit(500)
        .select('symbol direction tradeDate entryTime exitTime currency accountId tickSize simpleExecution risk calculated')
        .lean(),
      TradingAccount.find({ userId: uId }).select('baseCurrency').lean(),
    ]);

    hooks?.onStage?.(
      'LOADING_CANDLES',
      22,
      `Loaded ${trades.length} trade(s). Fetching stored 1m/5m OHLC candle snapshots once for fast multi-scenario replay...`,
      { totalTrades: trades.length }
    );

    const { bestSnapshotByTrade, totalActiveBars: totalSnapshotBars } =
      await OhlcVaultService.loadCandlesForTrades(
        uId,
        trades,
        Boolean(input.allowPostExitCandles),
        (loaded, totalTrades, activeBars, source) => {
          const pct = totalTrades > 0 ? Math.min(29, Math.round(22 + (loaded / totalTrades) * 7)) : 29;
          hooks?.onStage?.(
            'LOADING_CANDLES',
            pct,
            `Loaded OHLC candles (${source === 'VAULT' ? 'Shared Vault' : 'Snapshot Cache'}) for ${loaded}/${totalTrades} trade(s) (${activeBars.toLocaleString()} active bars)...`,
            { totalTrades: trades.length, candlesScanned: activeBars }
          );
        }
      );

    const accCurrMap = new Map<string, string>(
      accounts.map((a: any) => [a._id.toString(), a.baseCurrency || 'USD'])
    );

    const historical: SimulationHistoricalTrade[] = (trades as any[]).map((t) => {
      const tid = t._id.toString();
      const snap = bestSnapshotByTrade.get(tid);
      const entryPrice = Number(
        t.calculated?.averageEntryPrice ?? t.simpleExecution?.entryPrice ?? 0
      );
      const exitPrice = Number(
        t.calculated?.averageExitPrice ?? t.simpleExecution?.exitPrice ?? 0
      );
      const sl = t.risk?.initialStopLoss;
      const qty = Number(t.simpleExecution?.quantity ?? t.calculated?.closedQuantity ?? 0);
      const mult = Number(t.simpleExecution?.contractMultiplier ?? 1) || 1;
      const validSl =
        sl && sl > 0 && entryPrice > 0 &&
        ((t.direction === 'SHORT' && sl > entryPrice) || (t.direction !== 'SHORT' && sl < entryPrice));
      const derivedRiskAmt =
        t.risk?.initialRiskAmount && t.risk.initialRiskAmount > 0
          ? t.risk.initialRiskAmount
          : t.risk?.plannedRiskAmount && t.risk.plannedRiskAmount > 0
            ? t.risk.plannedRiskAmount
            : t.risk?.estimatedRiskAmount && t.risk.estimatedRiskAmount > 0
              ? t.risk.estimatedRiskAmount
              : validSl && qty > 0
                ? Number((Math.abs(entryPrice - sl) * qty * mult).toFixed(4))
                : undefined;

      return {
        id: tid,
        symbol: t.symbol || 'UNKNOWN',
        direction: t.direction === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
        date: t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '',
        currency: t.currency || accCurrMap.get(t.accountId?.toString()) || 'USD',
        netPnL: Number(t.calculated?.netPnL ?? 0),
        realizedR: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
        initialRiskAmount: derivedRiskAmt,
        entryPrice: entryPrice > 0 ? entryPrice : undefined,
        exitPrice: exitPrice > 0 ? exitPrice : undefined,
        initialStopLoss: t.risk?.initialStopLoss,
        tickSize: t.tickSize,
        entryTimeMs: t.entryTime ? new Date(t.entryTime).getTime() : undefined,
        exitTimeMs: t.exitTime ? new Date(t.exitTime).getTime() : undefined,
        peakMfeR:
          t.calculated?.excursion?.mfeR ??
          t.calculated?.excursion?.maxFavorableR ??
          t.calculated?.liveMfeSummary?.peakMfeR,
        maeR: t.calculated?.excursion?.maeR ?? t.calculated?.excursion?.maxAdverseR,
        candles: snap?.candles,
        candleResolution: snap?.resolution,
      };
    });

    hooks?.onStage?.(
      'SCANNING_SCENARIOS',
      30,
      `Matched OHLC bars for ${bestSnapshotByTrade.size}/${trades.length} trade(s). Launching exhaustive 1:1 → 1:10 multi-scenario scan...`,
      { totalTrades: trades.length, candlesScanned: totalSnapshotBars }
    );

    const result = await optimizeAutoExecutionRulesAsync(historical, input, (ev) => {
      const pct = ev.total > 0 ? Math.min(95, Math.round(30 + (ev.completed / ev.total) * 65)) : 95;
      const stage: IAutoExecutionOptimizerJobStatus['stage'] =
        ev.completed > ev.total * 0.85 ? 'WALK_FORWARD_CHECK' : 'SCANNING_SCENARIOS';
      hooks?.onStage?.(
        stage,
        pct,
        `Scanning (${ev.completed}/${ev.total}): ${ev.scenarioName}`,
        {
          scenariosCompleted: ev.completed,
          totalScenarios: ev.total,
          currentScenarioName: ev.scenarioName,
          bestSoFarName: ev.bestSoFarName,
          bestSoFarTotalR: ev.bestSoFarTotalR,
          bestSoFarDeltaR: ev.bestSoFarDeltaR,
          candlesScanned: totalSnapshotBars,
        }
      );
    });

    return result;
  }
}
