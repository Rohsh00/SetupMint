import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import {
  getPresetSpec,
  getEffectiveLotSize,
  getPairQuoteCurrency,
  TradeOutcome,
  IDateRange,
  buildDateRangeClause,
  FeeModelKey,
} from '@tradevault/shared';
import {
  calculateFIFOExecution,
  calculateIndianCharges,
  calculateRealizedRMultiple,
  calculateSimpleExecutionPnL,
  calculateExecutionSlippage,
  normalizeUnderlying,
  sanitizeTradeFills,
  FeeModelRegistry,
} from '@tradevault/financial-engine';

const CalcDecimal = Decimal.clone({ precision: 30, rounding: Decimal.ROUND_HALF_UP });
import { Instrument, IInstrumentDoc, Trade, ITradeDoc, CommodityMaster, AngelOneInstrument } from '../db/models/index.js';
import { AccountService } from './account.service.js';

export interface TradedSummaryItem {
  instrumentId: string;
  tradeCount: number;
  netPnL: number;
  firstTradedAt?: string;
  lastTradedAt?: string;
}

export interface InstrumentPreviewResult {
  affectedTradeCount: number;
  tradesCount: number;
  oldTotalNetPnL: number;
  newTotalNetPnL: number;
  deltaNetPnL: number;
  affectedAccountIds: string[];
}

export class InstrumentService {
  /**
   * Normalizes any trading symbol into its base underlying.
   * Strips broker prefixes (NSE:, BSE:, MCX:), option details (strikes, expiries, CE/PE),
   * and futures tokens (FUT).
   *
   * Real-world examples:
   *   NIFTY24OCT24500CE    -> NIFTY
   *   NIFTY 24500 CE       -> NIFTY
   *   NIFTY24O1724500CE    -> NIFTY
   *   BANKNIFTY24OCT51000PE -> BANKNIFTY
   *   BANKNIFTY 24 OCT 51000 PE -> BANKNIFTY
   *   RELIANCE24OCT3000CE  -> RELIANCE
   *   TCS24OCTFUT          -> TCS
   *   MCX:CRUDEOIL24NOVFUT -> CRUDEOIL
   *   CRUDEOILM24NOVFUT    -> CRUDEOIL
   *   GOLDM24OCTFUT        -> GOLD
   *   SILVERM24NOVFUT      -> SILVER
   *   NATGAS24NOVFUT       -> NATURALGAS
   *   BTCUSDT              -> BTCUSDT
   *   EURUSD               -> EURUSD
   */
  static normalizeUnderlying(symbol: string): string {
    return normalizeUnderlying(symbol);
  }

  /**
   * Finds or automatically creates an instrument for a trade's underlying.
   * If a matching instrument exists for { userId, symbol }, returns it.
   * Otherwise, creates a new one with source: 'AUTO'.
   * If known preset specs exist, fills from getPresetSpec(underlying) and sets needsReview = false.
   * If unknown symbol, fills from trade's own data and sets needsReview = true.
   * Handles E11000 duplicate race condition gracefully.
   */
  static async ensureForTrade(
    userId: string | mongoose.Types.ObjectId,
    tradeLike: {
      symbol: string;
      assetClass?: string;
      exchange?: string;
      marketSegment?: string;
      currency?: string;
      instrumentName?: string;
      simpleExecution?: { contractMultiplier?: number; [k: string]: any };
      [k: string]: any;
    }
  ): Promise<IInstrumentDoc> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const underlying = this.normalizeUnderlying(tradeLike.symbol);

    // 1. Check if instrument already exists for this user and underlying
    let existing = await Instrument.findOne({ userId: uId, symbol: underlying });
    if (existing) {
      return existing;
    }

    // 2. Prepare creation payload
    const preset = getPresetSpec(underlying);
    let createPayload: any;

    if (preset) {
      const effectiveLotSize =
        getEffectiveLotSize(underlying, tradeLike?.tradeDate) ?? preset.lotSize;
      createPayload = {
        userId: uId,
        symbol: underlying,
        displayName: preset.displayName || underlying,
        assetClass: preset.assetClass,
        exchange: preset.exchange,
        marketSegment: preset.marketSegment,
        quoteCurrency: preset.quoteCurrency || 'INR',
        contractMultiplier: preset.contractMultiplier,
        lotSize: effectiveLotSize,
        tickSize: preset.tickSize,
        quantityIncrement:
          preset.quantityIncrement && preset.quantityIncrement !== preset.lotSize
            ? preset.quantityIncrement
            : effectiveLotSize,
        pricePrecision: preset.pricePrecision ?? 2,
        isActive: true,
        source: 'AUTO',
        needsReview: false,
      };
    } else {
      // 2b. Dynamic database lookup in CommodityMaster or AngelOneInstrument
      let dynamicSpec: any = null;
      try {
        const com = await CommodityMaster.findOne({
          $or: [{ symbol: underlying }, { aliases: underlying }],
          isActive: true,
        }).lean();

        if (com) {
          dynamicSpec = {
            displayName: com.displayName || underlying,
            assetClass: 'COMMODITY',
            exchange: com.exchange || 'MCX',
            marketSegment: com.marketSegment || 'MCX',
            quoteCurrency: 'INR',
            contractMultiplier: com.contractMultiplier,
            lotSize: com.lotSize,
            tickSize: com.tickSize,
            quantityIncrement: com.lotSize,
            pricePrecision: com.pricePrecision ?? 2,
            needsReview: false,
          };
        } else {
          const scrip = await AngelOneInstrument.findOne({
            $or: [{ name: underlying }, { tradingsymbol: (tradeLike.symbol || '').toUpperCase().trim() }],
          }).lean();

          if (scrip) {
            const isCom = scrip.exchange === 'MCX' || scrip.instrumenttype?.includes('COM');
            const isOpt = scrip.instrumenttype?.includes('OPT');
            const isFut = scrip.instrumenttype?.includes('FUT');
            dynamicSpec = {
              displayName: scrip.name || underlying,
              assetClass: isCom ? 'COMMODITY' : isOpt ? 'OPTIONS' : isFut ? 'FUTURES' : 'EQUITY',
              exchange: scrip.exchange || 'NSE',
              marketSegment: isCom ? 'MCX' : scrip.exchange === 'BSE' ? (isOpt || isFut ? 'BSE_FNO' : 'BSE_EQ') : (isOpt || isFut ? 'NSE_FNO' : 'NSE_EQ'),
              quoteCurrency: 'INR',
              contractMultiplier: 1,
              lotSize: scrip.lotsize || 1,
              tickSize: scrip.tickSize || 0.05,
              quantityIncrement: scrip.lotsize || 1,
              pricePrecision: 2,
              needsReview: false,
            };
          }
        }
      } catch {
        // Fall through to tradeLike defaults
      }

      if (dynamicSpec) {
        createPayload = {
          userId: uId,
          symbol: underlying,
          ...dynamicSpec,
          isActive: true,
          source: 'AUTO',
        };
      } else {
        createPayload = {
          userId: uId,
          symbol: underlying,
          displayName: tradeLike.instrumentName || underlying,
          assetClass: tradeLike.assetClass || 'EQUITY',
          exchange: tradeLike.exchange || 'NSE',
          marketSegment: tradeLike.marketSegment || 'NSE_EQ',
          quoteCurrency: tradeLike.currency || 'INR',
          contractMultiplier: tradeLike.simpleExecution?.contractMultiplier || 1,
          lotSize: 1,
          tickSize: 0.05,
          quantityIncrement: 1,
          pricePrecision: 2,
          isActive: true,
          source: 'AUTO',
          needsReview: true,
        };
      }
    }

    // 3. Create document handling E11000 duplicate key race
    try {
      return await Instrument.create(createPayload);
    } catch (err: any) {
      if (err.code === 11000 || (err.message && err.message.includes('E11000'))) {
        const found = await Instrument.findOne({ userId: uId, symbol: underlying });
        if (found) return found;
      }
      throw err;
    }
  }

  /**
   * Aggregation over Trade grouped by instrumentId, returning tradeCount, netPnL,
   * firstTradedAt, and lastTradedAt for each instrument.
   */
  static async getTradedSummary(
    userId: string | mongoose.Types.ObjectId,
    dateRange?: IDateRange,
    accountIds?: mongoose.Types.ObjectId[]
  ): Promise<Map<string, TradedSummaryItem>> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;

    const matchCriteria: any = {
      userId: uId,
      instrumentId: { $exists: true, $ne: null },
    };
    if (accountIds && accountIds.length > 0) {
      matchCriteria.accountId = { $in: accountIds };
    } else if (accountIds && accountIds.length === 0) {
      matchCriteria.accountId = { $in: [] };
    }
    const dateClause = buildDateRangeClause(dateRange);
    if (dateClause.tradeDate) {
      matchCriteria.tradeDate = dateClause.tradeDate;
    }

    const stats = await Trade.aggregate([
      {
        $match: matchCriteria,
      },
      {
        $group: {
          _id: '$instrumentId',
          tradeCount: { $sum: 1 },
          netPnL: { $sum: '$calculated.netPnL' },
          firstTradedAt: { $min: '$tradeDate' },
          lastTradedAt: { $max: '$tradeDate' },
        },
      },
    ]);

    const summaryMap = new Map<string, TradedSummaryItem>();
    for (const item of stats) {
      summaryMap.set(item._id.toString(), {
        instrumentId: item._id.toString(),
        tradeCount: item.tradeCount,
        netPnL: Number((item.netPnL ?? 0).toFixed(2)),
        firstTradedAt: item.firstTradedAt ? new Date(item.firstTradedAt).toISOString() : undefined,
        lastTradedAt: item.lastTradedAt ? new Date(item.lastTradedAt).toISOString() : undefined,
      });
    }

    return summaryMap;
  }

  /**
   * Computes calculations for a trade using the financial engine.
   * Matches the exact logic from trade routes.
   */
  static computeTradeCalculations(body: any) {
    let grossPnL = 0;
    let totalCosts = 0;
    let netPnL = 0;
    let outcome: TradeOutcome = body.status === 'PLANNED' ? 'OPEN' : 'BREAKEVEN';
    let closedQty = 0;
    let openQty = 0;
    let avgEntry = 0;
    let avgExit: number | undefined = undefined;

    const symUpper = (typeof body.symbol === 'string' ? body.symbol : '').toUpperCase().trim();
    const cleanSymNoPrefix = symUpper.replace(/^(NSE|BSE|MCX|CDS):/, '');
    const pairQuote = getPairQuoteCurrency(cleanSymNoPrefix);
    const isInrCurrDeriv = /^(USDINR|EURINR|GBPINR|JPYINR)/.test(cleanSymNoPrefix);
    const normBroker = ((body.broker || body.accountId?.broker || '') as string).toUpperCase().replace(/[\s_-]/g, '');
    const bodyCurr = (body.currency || '').toUpperCase();
    const isForexOrUsd =
      !isInrCurrDeriv &&
      (bodyCurr === 'USD' ||
        bodyCurr === 'EUR' ||
        bodyCurr === 'GBP' ||
        bodyCurr === 'USDT' ||
        body.assetClass === 'FOREX' ||
        body.assetClass === 'CRYPTO' ||
        body.marketSegment === 'FOREX' ||
        body.marketSegment === 'CRYPTO' ||
        body.marketSegment === 'US_EQUITY' ||
        body.marketSegment === 'CME' ||
        (pairQuote !== undefined && pairQuote !== 'INR') ||
        ['ELEFIN', 'MT5', 'FTMO', 'THE5ERS'].includes(normBroker));

    const resolvedProfile = body._accountProfile || body.accountId?.profile;
    const isHedging =
      resolvedProfile?.positionModel === 'HEDGING' ||
      body.positionModel === 'HEDGING' ||
      ['ELEFIN', 'MT5', 'THE5ERS', 'FTMO'].includes(normBroker) ||
      (Array.isArray(body.tags) && (body.tags.includes('ELEFIN') || body.tags.includes('MT5') || body.tags.includes('THE5ERS')));

    const isMt5Synced =
      resolvedProfile?.executionAdapterKey === 'ELEFIN_MT5' ||
      body._authoritativeFees === true ||
      (Array.isArray(body.tags) && (body.tags.includes('ELEFIN') || body.tags.includes('MT5')));

    const presetSpec = getPresetSpec(body.underlying || body.symbol);
    const resolvedMult = Number(body.simpleExecution?.contractMultiplier || presetSpec?.contractMultiplier || 1);
    const pricePrecision = presetSpec?.pricePrecision ?? (isForexOrUsd ? 5 : 2);
    const feeModelKey = (body.feeModelKey || resolvedProfile?.feeModelKey || (isForexOrUsd ? 'FOREX_COMMISSION' : 'INDIA_STATUTORY')) as FeeModelKey;

    if (isForexOrUsd && body.simpleExecution) {
      if (body.simpleExecution.brokerage === 40) {
        body.simpleExecution.brokerage = 0;
      }
      body.simpleExecution.exchangeFees = 0;
      body.simpleExecution.regulatoryFees = 0;
      body.simpleExecution.taxes = 0;
    }

    const totalEntryQty = Array.isArray(body.fills)
      ? body.fills
          .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
          .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0)
      : 0;
    const totalExitQty = Array.isArray(body.fills)
      ? body.fills
          .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
          .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0)
      : 0;
    const isPartialFill = totalExitQty > 0 && totalExitQty < totalEntryQty - 1e-8;

    const hasPartialOrMultiFills =
      Array.isArray(body.fills) &&
      body.fills.some((f: any) => String(f.type || '').toUpperCase() === 'EXIT') &&
      (body.status === 'OPEN' ||
        isPartialFill ||
        body.fills.filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT').length > 1 ||
        body.fills.filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY').length > 1);
    const effectiveMode = hasPartialOrMultiFills
      ? 'ADVANCED'
      : isHedging
      ? 'SIMPLE'
      : (body.executionMode || (body.fills && body.fills.length > 0 ? 'ADVANCED' : 'SIMPLE'));

    if (effectiveMode === 'SIMPLE' && body.simpleExecution) {
      const exec = body.simpleExecution;
      const res = calculateSimpleExecutionPnL(body.direction, exec);

      grossPnL = res.grossPnLNumber;
      totalCosts = isForexOrUsd && res.totalCostsNumber === 40 ? 0 : res.totalCostsNumber;

      if (exec.spreadPoints && !exec.spreadCost) {
        exec.spreadCost = Number((new CalcDecimal(exec.spreadPoints).times(resolvedMult).times(exec.quantity)).toFixed(2));
      }

      // Auto-calculate fees only for non-MT5 accounts with non-NONE fee models when zero fees were supplied
      if (totalCosts === 0 && exec.entryPrice > 0 && exec.quantity > 0 && feeModelKey !== 'NONE' && !isMt5Synced) {
        const isSingleOpen = body.status === 'OPEN' && !(exec.exitPrice && Number(exec.exitPrice) > 0);
        const autoCharges = FeeModelRegistry.calculate(feeModelKey, {
          direction: body.direction,
          assetClass: body.assetClass || (isForexOrUsd ? 'FOREX' : 'EQUITY'),
          marketSegment: body.marketSegment || (isForexOrUsd ? 'FOREX' : 'NSE_EQ'),
          exchange: body.exchange,
          symbol: body.symbol,
          holdingType: body.holdingType,
          tradeDate: body.tradeDate,
          entryPrice: exec.entryPrice,
          exitPrice: exec.exitPrice,
          quantity: exec.quantity,
          contractMultiplier: resolvedMult,
          currency: body.currency || (isForexOrUsd ? 'USD' : 'INR'),
          broker: body.broker || body.accountId?.broker,
          brokerFlatFeePerLeg: feeModelKey === 'INDIA_STATUTORY' ? (normBroker === 'FINVASIA' ? 0 : 20) : undefined,
          isSingleLeg: isSingleOpen,
          legSide: isSingleOpen ? (body.direction === 'SHORT' ? 'SELL' : 'BUY') : undefined,
          isMt5: isMt5Synced,
          isSpreadOnly: isForexOrUsd && (isMt5Synced || /ELEFIN/i.test(String(body.broker || ''))),
          spreadPoints: exec.spreadPoints,
        });
        if (autoCharges.totalCosts > 0) {
          totalCosts = autoCharges.totalCosts;
          exec.brokerage = autoCharges.brokerage;
          exec.exchangeFees = autoCharges.exchangeFees;
          exec.regulatoryFees = autoCharges.regulatoryFees;
          exec.taxes = feeModelKey === 'FOREX_COMMISSION' ? 0 : autoCharges.taxes;
          if (feeModelKey === 'FOREX_COMMISSION' && autoCharges.taxes) {
            exec.otherFees = autoCharges.taxes;
          }
        }
      }

      netPnL = Number(
        new CalcDecimal(grossPnL)
          .minus(totalCosts)
          .plus(exec.explicitAdjustments || 0)
          .toFixed(2)
      );
      if (body.status === 'OPEN' || !(exec.exitPrice && Number(exec.exitPrice) > 0)) {
        outcome = body.status === 'CLOSED' && exec.exitPrice === 0 ? (netPnL > 0 ? 'WIN' : netPnL < 0 ? 'LOSS' : 'BREAKEVEN') : 'OPEN';
      } else if (netPnL > 0) {
        outcome = 'WIN';
      } else if (netPnL < 0) {
        outcome = 'LOSS';
      } else {
        outcome = 'BREAKEVEN';
      }
      closedQty = exec.exitPrice !== undefined && exec.exitPrice !== null ? exec.quantity : 0;
      openQty = exec.exitPrice !== undefined && exec.exitPrice !== null ? 0 : exec.quantity;
      avgEntry = Number(new CalcDecimal(exec.entryPrice || 0).toFixed(pricePrecision));
      avgExit =
        exec.exitPrice !== undefined && exec.exitPrice !== null
          ? Number(new CalcDecimal(exec.exitPrice).toFixed(pricePrecision))
          : undefined;
    } else if (effectiveMode === 'ADVANCED' && body.fills && body.fills.length > 0) {
      // Auto-synthesize missing exit fill if trade is marked CLOSED with simpleExecution.exitPrice
      if (body.status === 'CLOSED' && body.simpleExecution?.exitPrice && Number(body.simpleExecution.exitPrice) > 0) {
        const hasExit = body.fills.some((f: any) => String(f.type || '').toUpperCase() === 'EXIT');
        if (!hasExit) {
          const totalEntry = body.fills
            .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          body.fills.push({
            fillId: `exit_auto_${body._id || Date.now()}`,
            timestamp: body.exitTime || new Date(),
            type: 'EXIT',
            price: Number(body.simpleExecution.exitPrice),
            quantity: totalEntry || Number(body.simpleExecution.quantity) || 1,
            fee: 0,
          });
        }
      }

      const sanitized = sanitizeTradeFills(body.fills);
      const fifo = calculateFIFOExecution(body.direction, sanitized.fills as any, resolvedMult);

      grossPnL = Number(fifo.realizedGrossPnL.toFixed(2));
      const fifoCosts = Number(fifo.totalCosts.toFixed(2));
      outcome = body.status === 'OPEN' ? 'OPEN' : fifo.outcome;
      closedQty = fifo.closedQuantity.toNumber();
      openQty = fifo.openQuantity.toNumber();
      avgEntry = Number(fifo.weightedAvgEntryPrice.toFixed(pricePrecision));
      avgExit = fifo.weightedAvgExitPrice ? Number(fifo.weightedAvgExitPrice.toFixed(pricePrecision)) : undefined;

      const simpleCosts = body.simpleExecution
        ? Number(
            new CalcDecimal(body.simpleExecution.brokerage || 0)
              .plus(body.simpleExecution.exchangeFees || 0)
              .plus(body.simpleExecution.regulatoryFees || 0)
              .plus(body.simpleExecution.taxes || 0)
              .plus(body.simpleExecution.otherFees || 0)
              .toFixed(2)
          )
        : 0;

      const adjustments = body.simpleExecution?.explicitAdjustments ?? 0;

      if (fifoCosts > 0) {
        totalCosts = fifoCosts;
      } else if (simpleCosts > 0) {
        totalCosts = isForexOrUsd && simpleCosts === 40 ? 0 : simpleCosts;
      } else if (avgEntry > 0 && (closedQty > 0 || openQty > 0) && feeModelKey !== 'NONE' && !isMt5Synced) {
        const qtyForFees = closedQty > 0 ? closedQty : openQty;
        const isSingleOpen = body.status === 'OPEN' && closedQty === 0;
        const entryCount = sanitized.fills.filter((f: any) => f.type === 'ENTRY').length || 1;
        const exitCount = sanitized.fills.filter((f: any) => f.type === 'EXIT').length;
        const autoCharges = FeeModelRegistry.calculate(feeModelKey, {
          direction: body.direction,
          assetClass: body.assetClass || (isForexOrUsd ? 'FOREX' : 'EQUITY'),
          marketSegment: body.marketSegment || (isForexOrUsd ? 'FOREX' : 'NSE_EQ'),
          exchange: body.exchange,
          symbol: body.symbol,
          holdingType: body.holdingType,
          tradeDate: body.tradeDate,
          entryPrice: avgEntry,
          exitPrice: avgExit,
          quantity: qtyForFees,
          contractMultiplier: resolvedMult,
          currency: body.currency || (isForexOrUsd ? 'USD' : 'INR'),
          broker: body.broker || body.accountId?.broker,
          brokerFlatFeePerLeg: feeModelKey === 'INDIA_STATUTORY' ? (normBroker === 'FINVASIA' ? 0 : 20) : undefined,
          isSingleLeg: isSingleOpen,
          legSide: isSingleOpen ? (body.direction === 'SHORT' ? 'SELL' : 'BUY') : undefined,
          entryOrdersCount: entryCount,
          exitOrdersCount: isSingleOpen ? 0 : Math.max(1, exitCount),
          isMt5: isMt5Synced,
          isSpreadOnly: isForexOrUsd && (isMt5Synced || /ELEFIN/i.test(String(body.broker || ''))),
          spreadPoints: body.simpleExecution?.spreadPoints,
        });
        totalCosts = autoCharges.totalCosts;
        if (!body.simpleExecution) {
          body.simpleExecution = {};
        }
        body.simpleExecution.brokerage = autoCharges.brokerage;
        body.simpleExecution.exchangeFees = autoCharges.exchangeFees;
        body.simpleExecution.regulatoryFees = autoCharges.regulatoryFees;
        body.simpleExecution.taxes = feeModelKey === 'FOREX_COMMISSION' ? 0 : autoCharges.taxes;
        if (feeModelKey === 'FOREX_COMMISSION' && autoCharges.taxes) {
          body.simpleExecution.otherFees = autoCharges.taxes;
        }
      } else {
        totalCosts = 0;
      }

      // Robust Fallback: If FIFO produced zero closed quantity for a CLOSED trade that has simpleExecution.exitPrice,
      // fallback to calculateSimpleExecutionPnL so closed trades never display zero/negative-fee ghost PnL.
      if (
        closedQty === 0 &&
        (body.status === 'CLOSED' || (body.simpleExecution?.exitPrice && Number(body.simpleExecution.exitPrice) > 0)) &&
        body.simpleExecution &&
        (body.simpleExecution.entryPrice || avgEntry)
      ) {
        const simpleFallback = calculateSimpleExecutionPnL(body.direction, {
          ...body.simpleExecution,
          entryPrice: body.simpleExecution.entryPrice || avgEntry,
          exitPrice: body.simpleExecution.exitPrice,
          quantity: body.simpleExecution.quantity || openQty || 1,
          contractMultiplier: resolvedMult,
        });

        grossPnL = simpleFallback.grossPnLNumber;
        closedQty = body.simpleExecution.quantity || openQty || 1;
        openQty = 0;
        avgExit = Number(new CalcDecimal(body.simpleExecution.exitPrice).toFixed(pricePrecision));
        avgEntry = Number(new CalcDecimal(body.simpleExecution.entryPrice || avgEntry).toFixed(pricePrecision));
        outcome = simpleFallback.outcome;
      }

      netPnL = Number(
        new CalcDecimal(grossPnL)
          .minus(totalCosts)
          .plus(adjustments)
          .toFixed(2)
      );
      if (body.status !== 'OPEN') {
        if (netPnL > 0) outcome = 'WIN';
        else if (netPnL < 0) outcome = 'LOSS';
        else outcome = 'BREAKEVEN';
      }
    } else if (body.simpleExecution) {
      // Incomplete fills or unspecified mode: fallback to simple execution if present
      const exec = body.simpleExecution;
      const res = calculateSimpleExecutionPnL(body.direction, exec);
      grossPnL = res.grossPnLNumber;
      totalCosts = isForexOrUsd && res.totalCostsNumber === 40 ? 0 : res.totalCostsNumber;
      netPnL = Number(new CalcDecimal(grossPnL).minus(totalCosts).plus(exec.explicitAdjustments || 0).toFixed(2));
      outcome = body.status === 'OPEN' ? 'OPEN' : netPnL > 0 ? 'WIN' : netPnL < 0 ? 'LOSS' : 'BREAKEVEN';
      closedQty = exec.exitPrice ? exec.quantity : 0;
      openQty = exec.exitPrice ? 0 : exec.quantity;
      avgEntry = Number(new CalcDecimal(exec.entryPrice || 0).toFixed(pricePrecision));
      avgExit = exec.exitPrice ? Number(new CalcDecimal(exec.exitPrice).toFixed(pricePrecision)) : undefined;
    }

    let holdingTimeMinutes: number | undefined;
    if (body.entryTime && body.exitTime) {
      const diffMs = new Date(body.exitTime).getTime() - new Date(body.entryTime).getTime();
      if (diffMs > 0) {
        holdingTimeMinutes = Math.round(diffMs / 60000);
      }
    }

    // Authoritative 1R Planned Risk & Realized R calculation:
    // Physical risk at initial stop loss is measured from actual fill entry price
    // (falling back to plannedEntryPrice only when no fill entry exists yet).
    const entryForRisk = avgEntry || body.simpleExecution?.entryPrice || body.risk?.plannedEntryPrice;
    const slForRisk = body.risk?.initialStopLoss;
    const qtyForRisk = body.simpleExecution?.quantity || closedQty || openQty || 1;
    const multForRisk = resolvedMult;

    let stopRisk: number | undefined;
    if (entryForRisk && slForRisk && Number(slForRisk) > 0) {
      const dist = Math.abs(entryForRisk - Number(slForRisk));
      if (dist > 0) {
        stopRisk = Number((dist * qtyForRisk * multForRisk).toFixed(2));
      }
    }

    let plannedRisk: number | undefined;
    if (body.risk?.riskBudgetAmount && Number(body.risk.riskBudgetAmount) > 0) {
      plannedRisk = Number(body.risk.riskBudgetAmount);
    } else if (stopRisk !== undefined && stopRisk > 0) {
      plannedRisk = stopRisk;
    } else if (body.risk?.plannedRiskAmount && Number(body.risk.plannedRiskAmount) > 0) {
      plannedRisk = Number(body.risk.plannedRiskAmount);
    } else if (body.risk?.estimatedRiskAmount && Number(body.risk.estimatedRiskAmount) > 0) {
      plannedRisk = Number(body.risk.estimatedRiskAmount);
    }

    if (body.risk && plannedRisk !== undefined && plannedRisk > 0) {
      body.risk.plannedRiskAmount = plannedRisk;
      body.risk.estimatedRiskAmount = plannedRisk;
    }

    const isClosed = body.status === 'CLOSED' || outcome !== 'OPEN' || Boolean(avgExit);
    const realizedRMultiple = isClosed ? calculateRealizedRMultiple(netPnL, plannedRisk) : undefined;
    if (body.risk) {
      body.risk.realizedRMultiple = realizedRMultiple;
    }

    const slippage = calculateExecutionSlippage({
      direction: body.direction,
      quantity: closedQty || body.simpleExecution?.quantity || 1,
      contractMultiplier: resolvedMult,
      actualEntryPrice: avgEntry,
      plannedEntryPrice: body.risk?.plannedEntryPrice,
      actualExitPrice: avgExit,
      plannedExitPrice: body.risk?.plannedExitPrice,
      initialStopLoss: body.risk?.initialStopLoss,
      plannedTarget: body.risk?.plannedTarget,
      outcome,
    });

    return {
      grossPnL,
      totalCosts,
      netPnL,
      realizedRMultiple,
      realizedR: realizedRMultiple,
      holdingTimeMinutes,
      outcome,
      closedQuantity: closedQty,
      openQuantity: openQty,
      averageEntryPrice: avgEntry,
      averageExitPrice: avgExit,
      slippage: slippage.hasSlippageData ? slippage : undefined,
    };
  }

  /**
   * Preview impact of modifying an instrument on its existing trades.
   * Writes nothing to database.
   */
  static async previewUpdate(
    userId: string | mongoose.Types.ObjectId,
    instrumentId: string | mongoose.Types.ObjectId,
    changes: {
      contractMultiplier?: number;
      lotSize?: number;
      tickSize?: number;
      quantityIncrement?: number;
      symbol?: string;
      displayName?: string;
      [k: string]: any;
    }
  ): Promise<InstrumentPreviewResult> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const instId = typeof instrumentId === 'string' ? new mongoose.Types.ObjectId(instrumentId) : instrumentId;

    const trades = await Trade.find({ userId: uId, instrumentId: instId });
    const affectedTradeCount = trades.length;

    let oldTotalNetPnL = 0;
    let newTotalNetPnL = 0;
    const accountIdSet = new Set<string>();

    const multiplierChanged =
      changes.contractMultiplier !== undefined &&
      changes.contractMultiplier !== null;

    for (const trade of trades) {
      accountIdSet.add(trade.accountId.toString());
      const oldNet = trade.calculated?.netPnL ?? 0;
      oldTotalNetPnL += oldNet;

      if (multiplierChanged) {
        const tradeObj = trade.toObject();
        if (tradeObj.simpleExecution) {
          tradeObj.simpleExecution.contractMultiplier = changes.contractMultiplier!;
        }
        const newCalculations = this.computeTradeCalculations(tradeObj);
        newTotalNetPnL += newCalculations.netPnL;
      } else {
        newTotalNetPnL += oldNet;
      }
    }

    const deltaNetPnL = Number((newTotalNetPnL - oldTotalNetPnL).toFixed(2));
    return {
      affectedTradeCount,
      tradesCount: affectedTradeCount,
      oldTotalNetPnL: Number(oldTotalNetPnL.toFixed(2)),
      newTotalNetPnL: Number(newTotalNetPnL.toFixed(2)),
      deltaNetPnL,
      affectedAccountIds: Array.from(accountIdSet),
    };
  }

  /**
   * Applies updates to an instrument, and if applyToTrades is true,
   * recalculates all linked trades in ONE transaction, appends audit logs,
   * and reconciles affected accounts.
   */
  static async applyUpdate(
    userId: string | mongoose.Types.ObjectId,
    instrumentId: string | mongoose.Types.ObjectId,
    updateData: {
      applyToTrades?: boolean;
      recomputeAutoFees?: boolean;
      symbol?: string;
      displayName?: string;
      assetClass?: any;
      exchange?: string;
      marketSegment?: any;
      quoteCurrency?: string;
      contractMultiplier?: number;
      lotSize?: number;
      tickSize?: number;
      quantityIncrement?: number;
      pricePrecision?: number;
      isActive?: boolean;
      [k: string]: any;
    },
    userEmail: string
  ): Promise<{ instrument: IInstrumentDoc; affectedTradeCount: number }> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const instId = typeof instrumentId === 'string' ? new mongoose.Types.ObjectId(instrumentId) : instrumentId;

    // Check instrument existence
    const instrument = await Instrument.findOne({ _id: instId, userId: uId });
    if (!instrument) {
      throw new Error('INSTRUMENT_NOT_FOUND');
    }

    // Check symbol collision if renaming
    if (updateData.symbol && updateData.symbol.toUpperCase() !== instrument.symbol) {
      const targetSymbol = updateData.symbol.toUpperCase().trim();
      const collision = await Instrument.findOne({
        userId: uId,
        symbol: targetSymbol,
        _id: { $ne: instId },
      });
      if (collision) {
        const err: any = new Error(`Instrument with symbol ${targetSymbol} already exists`);
        err.code = 'DUPLICATE_INSTRUMENT';
        err.statusCode = 409;
        throw err;
      }
    }

    const applyToTrades = Boolean(updateData.applyToTrades);
    const recomputeAutoFees = Boolean(updateData.recomputeAutoFees);

    const oldMultiplier = instrument.contractMultiplier;
    const newMultiplier = updateData.contractMultiplier ?? oldMultiplier;
    const oldSymbol = instrument.symbol;
    const newSymbol = updateData.symbol ? updateData.symbol.toUpperCase().trim() : oldSymbol;

    const affectedAccountIds = new Set<string>();
    let affectedTradeCount = 0;

    // Clean instrument update payload
    const { applyToTrades: _a, recomputeAutoFees: _r, ...instrumentFields } = updateData;
    if (instrumentFields.symbol) {
      instrumentFields.symbol = instrumentFields.symbol.toUpperCase().trim();
    }
    // Saving user specs clears needsReview
    instrumentFields.needsReview = false;

    if (!applyToTrades) {
      const updated = await Instrument.findOneAndUpdate(
        { _id: instId, userId: uId },
        { $set: instrumentFields },
        { new: true }
      );
      return { instrument: updated!, affectedTradeCount: 0 };
    }

    // Single Mongo Transaction for updating instrument and all trades
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const updatedInstrument = await Instrument.findOneAndUpdate(
        { _id: instId, userId: uId },
        { $set: instrumentFields },
        { new: true, session }
      );

      const trades = await Trade.find({ userId: uId, instrumentId: instId }).session(session);
      affectedTradeCount = trades.length;

      for (const trade of trades) {
        affectedAccountIds.add(trade.accountId.toString());

        const oldNetPnL = trade.calculated?.netPnL ?? 0;
        let needsRecompute = false;
        const isClosedTrade = trade.status === 'CLOSED';

        // Multiplier change or sync (lotSize updates must NEVER rewrite historical trade quantities or closed P&L)
        const currentTradeMult = trade.simpleExecution?.contractMultiplier ?? 1;
        const explicitMultUpdate = instrumentFields.contractMultiplier !== undefined;
        if (explicitMultUpdate && (newMultiplier !== oldMultiplier || currentTradeMult !== newMultiplier)) {
          if (!trade.simpleExecution) {
            trade.simpleExecution = {} as any;
          }
          trade.simpleExecution!.contractMultiplier = newMultiplier;
          needsRecompute = true;
        }

        // Symbol change
        if (newSymbol !== oldSymbol) {
          trade.underlying = newSymbol;
          // If the trade's symbol was identical to the instrument symbol, update it too
          if (trade.symbol === oldSymbol) {
            trade.symbol = newSymbol;
          }
        }

        // Recompute calculations ONLY when multiplier changed or recomputeAutoFees explicitly opted in;
        // never rewrite historical closed-trade P&L or quantity on lotSize updates
        if (needsRecompute || (recomputeAutoFees && !isClosedTrade)) {
          const tradeObj = trade.toObject();
          if (trade.simpleExecution) {
            tradeObj.simpleExecution = trade.simpleExecution;
          }

          const newCalculations = this.computeTradeCalculations(tradeObj);
          trade.calculated = newCalculations as any;

          trade.auditLog.push({
            action: 'INSTRUMENT_UPDATED',
            timestamp: new Date(),
            changedBy: userEmail,
            details: {
              instrumentId: instId.toString(),
              field: 'contractMultiplier',
              old: oldMultiplier,
              new: newMultiplier,
              oldNetPnL,
              newNetPnL: newCalculations.netPnL,
            },
          });
        }

        await trade.save({ session });
      }

      await session.commitTransaction();

      // Recalculate authoritative account balances outside transaction
      for (const accId of affectedAccountIds) {
        await AccountService.recalculateAccountBalances(accId, uId);
      }

      return { instrument: updatedInstrument!, affectedTradeCount };
    } catch (err) {
      await session.abortTransaction();
      throw err;
    } finally {
      session.endSession();
    }
  }
}
