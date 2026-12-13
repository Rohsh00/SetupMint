import mongoose from 'mongoose';
import {
  DEFAULT_LIVE_WATCHER_SETTINGS,
  type AutoExecutionAuditCategory,
  type AutoExecutionAuditStatus,
  type IAutoExecutionAuditLog,
  type IAutoExecutionSimulationInput,
  type IAutoExecutionSimulationResult,
  type ILiveWatcherSettings,
} from '@tradevault/shared';
import { simulateAutoExecutionRules } from '@tradevault/financial-engine';
import { AutoExecutionAuditLog, Trade, TradeCandleSnapshot, TradingAccount } from '../db/models/index.js';

export class AutoExecutionAuditService {
  /**
   * Resolves effective auto-execution settings for a given (user, account) pair
   * by merging global defaults -> user.liveWatcherSettings -> account.autoExecutionProfile (if enabled).
   */
  static resolveEffectiveSettings(user: any, account?: any): ILiveWatcherSettings {
    const base: ILiveWatcherSettings = {
      ...DEFAULT_LIVE_WATCHER_SETTINGS,
      ...(user?.liveWatcherSettings || {}),
    };

    const profile = account?.autoExecutionProfile;
    if (!profile || profile.enabled !== true) {
      return base;
    }

    const merged: any = { ...base };
    for (const [k, v] of Object.entries(profile)) {
      if (k === 'enabled') continue;
      if (v !== undefined && v !== null) {
        merged[k] = v;
      }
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
   * Feature #8: Runs the What-If Auto-Execution Simulator over the user's real closed trades.
   */
  static async simulateForUser(
    userId: string,
    input: IAutoExecutionSimulationInput
  ): Promise<IAutoExecutionSimulationResult> {
    const uId = new mongoose.Types.ObjectId(userId);
    const filter: any = { userId: uId, status: 'CLOSED' };

    if (input.accountId && input.accountId !== 'ALL' && mongoose.Types.ObjectId.isValid(input.accountId)) {
      filter.accountId = new mongoose.Types.ObjectId(input.accountId);
    }
    if (input.startDate || input.endDate) {
      filter.tradeDate = {};
      if (input.startDate) filter.tradeDate.$gte = new Date(`${input.startDate}T00:00:00.000Z`);
      if (input.endDate) filter.tradeDate.$lte = new Date(`${input.endDate}T23:59:59.999Z`);
    }

    const [trades, accounts] = await Promise.all([
      Trade.find(filter)
        .sort({ tradeDate: -1 })
        .limit(500)
        .select('symbol direction tradeDate entryTime exitTime currency accountId tickSize simpleExecution risk calculated')
        .lean(),
      TradingAccount.find({ userId: uId }).select('baseCurrency').lean(),
    ]);

    // Batch-load stored OHLC TradeCandleSnapshots for exact bar-by-bar replay (prefer finest resolution)
    const tradeIds = trades.map((t: any) => t._id);
    const snapshots = tradeIds.length
      ? await TradeCandleSnapshot.find({
          userId: uId,
          tradeId: { $in: tradeIds },
        })
          .select('tradeId resolution candles')
          .lean()
      : [];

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

    const bestSnapshotByTrade = new Map<string, { resolution: string; candles: any[] }>();
    for (const snap of snapshots as any[]) {
      if (!Array.isArray(snap.candles) || snap.candles.length === 0) continue;
      const tid = snap.tradeId.toString();
      const existing = bestSnapshotByTrade.get(tid);
      if (!existing || resRank(snap.resolution) < resRank(existing.resolution)) {
        bestSnapshotByTrade.set(tid, {
          resolution: String(snap.resolution || '1'),
          candles: snap.candles,
        });
      }
    }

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
      return {
        id: tid,
        symbol: t.symbol || 'UNKNOWN',
        direction: t.direction === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
        date: t.tradeDate ? new Date(t.tradeDate).toISOString().slice(0, 10) : '',
        currency: t.currency || accCurrMap.get(t.accountId?.toString()) || 'USD',
        netPnL: Number(t.calculated?.netPnL ?? 0),
        realizedR: t.calculated?.realizedRMultiple ?? t.risk?.realizedRMultiple,
        initialRiskAmount: t.risk?.initialRiskAmount,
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

    return simulateAutoExecutionRules(historical, input);
  }
}
