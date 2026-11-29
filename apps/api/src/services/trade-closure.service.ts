import mongoose from 'mongoose';
import { Trade, User, TradingAccount } from '../db/models/index.js';
import { AccountService } from './account.service.js';
import { FyersService } from './fyers.service.js';
import { ChartGeneratorService } from './chart-generator.service.js';
import { PatternRecognitionService } from './pattern-recognition.service.js';
import { TradeAiAnalyzerService } from './trade-ai-analyzer.service.js';
import { TradeAutoJournalService } from './trade-auto-journal.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';
import { InstrumentService } from './instrument.service.js';

export interface ProcessClosedTradeOptions {
  skipBalanceRecalc?: boolean;
  forceScreenshot?: boolean;
}

export class TradeClosureService {
  /**
   * Ensures that a closed trade has all execution fills (Entry & Exit) cleanly populated.
   * If a trade was logged with simple mode or has missing exit fills upon closing,
   * this automatically synthesizes the matching fills so the trade execution timeline,
   * FIFO matching, and chart overlays are 100% complete.
   */
  static ensureAllFillsSynchronized(trade: any): boolean {
    let modified = false;

    const entryPrice = Number(
      trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? trade.entryPrice ?? 0
    );
    const exitPrice = Number(
      trade.simpleExecution?.exitPrice ?? trade.calculated?.averageExitPrice ?? trade.exitPrice ?? 0
    );
    const quantity = Number(
      trade.simpleExecution?.quantity ?? trade.calculated?.closedQuantity ?? trade.quantity ?? 1
    );
    const entryTime = trade.entryTime || trade.tradeDate || new Date();
    const exitTime = trade.exitTime || new Date();

    const currentFills = Array.isArray(trade.fills) ? [...trade.fills] : [];
    const entryFills = currentFills.filter(
      (f: any) => String(f.type || '').toUpperCase() === 'ENTRY'
    );
    const exitFills = currentFills.filter(
      (f: any) => String(f.type || '').toUpperCase() === 'EXIT'
    );

    const totalEntryQty = entryFills.reduce(
      (sum: number, f: any) => sum + (Number(f.quantity) || 0),
      0
    );
    const totalExitQty = exitFills.reduce(
      (sum: number, f: any) => sum + (Number(f.quantity) || 0),
      0
    );

    // Case 1: Trade has zero fills recorded at all
    if (currentFills.length === 0) {
      if (entryPrice > 0 && quantity > 0) {
        const totalBrokerage = Number(trade.simpleExecution?.brokerage || 0);
        const totalExchange = Number(trade.simpleExecution?.exchangeFees || 0);
        const totalTaxes = Number(trade.simpleExecution?.taxes || 0);

        const entryLeg = {
          brokerage: Number((totalBrokerage / 2).toFixed(2)),
          exchangeFee: Number((totalExchange / 2).toFixed(2)),
          taxes: Number((totalTaxes / 2).toFixed(2)),
        };
        const exitLeg = {
          brokerage: Number((totalBrokerage - entryLeg.brokerage).toFixed(2)),
          exchangeFee: Number((totalExchange - entryLeg.exchangeFee).toFixed(2)),
          taxes: Number((totalTaxes - entryLeg.taxes).toFixed(2)),
        };

        const newFills: any[] = [
          {
            fillId: `fill_entry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'ENTRY',
            price: entryPrice,
            quantity,
            timestamp: new Date(entryTime),
            brokerage: entryLeg.brokerage,
            exchangeFee: entryLeg.exchangeFee,
            taxes: entryLeg.taxes,
            notes: 'Initial position entry',
          },
        ];

        if (exitPrice > 0) {
          newFills.push({
            fillId: `fill_exit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'EXIT',
            price: exitPrice,
            quantity,
            timestamp: new Date(exitTime),
            brokerage: exitLeg.brokerage,
            exchangeFee: exitLeg.exchangeFee,
            taxes: exitLeg.taxes,
            notes: 'Position close exit',
          });
        }

        trade.fills = newFills;
        modified = true;
      }
    }
    // Case 2: Trade has ENTRY fills, but is missing EXIT fills (or closed quantity is unfulfilled)
    else if (totalEntryQty > totalExitQty && exitPrice > 0) {
      const neededExitQty = Number((totalEntryQty - totalExitQty).toFixed(8));
      if (neededExitQty > 1e-8) {
        currentFills.push({
          fillId: `fill_exit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'EXIT',
          price: exitPrice,
          quantity: neededExitQty,
          timestamp: new Date(exitTime),
          brokerage: 20,
          exchangeFee: 0,
          taxes: 0,
          notes: 'Position close exit fill',
        });
        trade.fills = currentFills;
        modified = true;
      }
    }

    // Keep simpleExecution and exitTime aligned with fills
    if (trade.fills && trade.fills.length > 0) {
      const updatedExitFills = trade.fills.filter(
        (f: any) => String(f.type || '').toUpperCase() === 'EXIT'
      );
      if (updatedExitFills.length > 0 && !trade.exitTime) {
        const lastExit = updatedExitFills[updatedExitFills.length - 1];
        trade.exitTime = new Date(lastExit.timestamp);
        modified = true;
      }

      if (trade.simpleExecution) {
        if (!trade.simpleExecution.exitPrice && exitPrice > 0) {
          trade.simpleExecution.exitPrice = exitPrice;
          modified = true;
        }
      }
    }

    return modified;
  }

  /**
   * Complete, authoritative post-close pipeline for any trade transitioning to or created in CLOSED status:
   * 1. Fills Auto-Synchronization: Guarantees all fills (entry and exit) exist and are linked.
   * 2. Financial Recalculation: Updates authoritative Gross/Net PnL, R-multiple, and account balances.
   * 3. Excursion Calculation: Computes MAE/MFE, R left on table, and exit efficiency via candles or telemetry.
   * 4. Multi-Timeframe Screenshots: Generates and attaches chart snapshots according to the user's settings.
   * 5. Pattern Classification & AI Diagnostics: Classifies strategy setup variant and triggers AI analysis.
   * 6. Telegram Push Alerts: Dispatches real-time notification with closing metrics.
   */
  static async processClosedTrade(
    tradeId: string | mongoose.Types.ObjectId,
    userId: string | mongoose.Types.ObjectId,
    options: ProcessClosedTradeOptions = {}
  ): Promise<any> {
    const tId = typeof tradeId === 'string' ? new mongoose.Types.ObjectId(tradeId) : tradeId;
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    const trade = await Trade.findOne({ _id: tId, userId: uId });
    if (!trade || trade.status !== 'CLOSED') {
      return trade;
    }

    // 1. Ensure all execution fills are synchronized
    const fillsModified = this.ensureAllFillsSynchronized(trade);

    // 2. Authoritative financial recalculation
    const account = trade.accountId
      ? await TradingAccount.findById(trade.accountId).select('broker profile baseCurrency').lean()
      : null;

    trade.calculated = InstrumentService.computeTradeCalculations({
      ...trade.toObject(),
      broker: (account as any)?.broker,
      _accountProfile: (account as any)?.profile,
      feeModelKey: (account as any)?.profile?.feeModelKey,
      positionModel: (account as any)?.profile?.positionModel,
    });

    if (fillsModified) {
      trade.markModified('fills');
      trade.markModified('simpleExecution');
      trade.markModified('calculated');
    }
    await trade.save();

    // 3. Authoritative account balance recalculation
    if (!options.skipBalanceRecalc && trade.accountId) {
      await AccountService.recalculateAccountBalances(trade.accountId, uId).catch(() => {});
    }

    // 4. Auto-journal queue
    TradeAutoJournalService.enqueueClosedTrade(trade._id, uId);

    // 5. Detect Stop Moves & Trailing Ratchet modifications from broker orderbook
    await FyersService.detectStopMovesForTrade(trade._id, uId).catch((err: any) => {
      console.warn(`[TradeClosureService] Stop moves detection error for trade ${tId}:`, err?.message || err);
    });

    // 6. Compute Excursion (MAE / MFE) & Cache Candles
    try {
      await FyersService.computeExcursionForTrade(trade._id, uId, false);
    } catch (err: any) {
      console.warn(`[TradeClosureService] Excursion computation error for trade ${tId}:`, err?.message || err);
    }

    // 7. Auto Pattern Recognition & Setup Variant Classification
    await PatternRecognitionService.classifyTrade(trade._id, uId).catch((err: any) => {
      console.warn(`[TradeClosureService] Setup pattern classification error for trade ${tId}:`, err?.message || err);
    });

    // 8. Save Chart Screenshots as per Settings (HTF/MTF/LTF + instrument overrides)
    try {
      await ChartGeneratorService.ensureTradeSnapshot(trade._id, uId, {
        force: Boolean(options.forceScreenshot),
      });
    } catch (err: any) {
      console.warn(`[TradeClosureService] Auto screenshot generation error for trade ${tId}:`, err?.message || err);
    }

    // 9. AI Trade Analysis
    TradeAiAnalyzerService.analyzeTrade(trade._id, uId).catch((err: any) => {
      console.warn(`[TradeClosureService] AI trade analysis error for trade ${tId}:`, err?.message || err);
    });

    // 10. Telegram Notification on Trade Closure
    User.findById(uId)
      .lean()
      .then((u) => {
        if (u) {
          TelegramAlertService.notifyTradeClosed(u, trade, {
            netPnL: trade.calculated?.netPnL || 0,
            realizedR: trade.calculated?.realizedRMultiple,
            exitPrice: trade.simpleExecution?.exitPrice || (trade as any).exits?.[0]?.price || 0,
            exitReason: 'Trade Closed',
          }).catch(() => {});
        }
      })
      .catch(() => {});

    return trade;
  }
}
