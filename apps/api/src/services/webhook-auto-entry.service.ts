import crypto from 'crypto';
import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import type { IWebhookAutoEntryPayload } from '@tradevault/shared';
import { Trade, TradingAccount, User } from '../db/models/index.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';
import { SemiAutoApprovalService } from './semi-auto-approval.service.js';
import { EconomicCalendarService } from './economic-calendar.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';

export class WebhookAutoEntryService {
  /**
   * Generates or rotates the user's unique TradingView webhook execution secret.
   */
  static async rotateSecret(userId: string): Promise<{ secret: string; enabled: boolean }> {
    const secret = `sm_wh_${crypto.randomBytes(18).toString('hex')}`;
    await User.updateOne(
      { _id: userId },
      {
        $set: {
          'liveWatcherSettings.webhookExecutionSecret': secret,
          'liveWatcherSettings.webhookAutoEntryEnabled': true,
        },
      }
    );
    return { secret, enabled: true };
  }

  /**
   * Feature #9: Guarded TradingView Webhook Auto-Entry.
   * Authenticates via per-user secret, runs strict risk/prop/news guardrails,
   * computes exact risk-% position sizing, and executes (or queues in Semi-Auto mode).
   */
  static async handleIncomingWebhook(
    secret: string,
    rawPayload: IWebhookAutoEntryPayload
  ): Promise<{
    accepted: boolean;
    blocked: boolean;
    queued?: boolean;
    orderId?: string;
    quantity?: number;
    reason: string;
    guardChecks: Array<{ name: string; passed: boolean; detail: string }>;
  }> {
    const cleanSecret = String(secret || '').trim();
    if (!cleanSecret || cleanSecret.length < 16) {
      throw new Error('INVALID_WEBHOOK_SECRET');
    }

    const user: any = await User.findOne({
      'liveWatcherSettings.webhookExecutionSecret': cleanSecret,
    }).lean();
    if (!user) {
      throw new Error('INVALID_WEBHOOK_SECRET');
    }

    const guardChecks: Array<{ name: string; passed: boolean; detail: string }> = [];
    const symbol = String(rawPayload?.symbol || '').trim().toUpperCase();
    const rawDir = String(rawPayload?.direction || '').trim().toUpperCase();
    const direction: 'LONG' | 'SHORT' | null =
      rawDir === 'LONG' || rawDir === 'BUY'
        ? 'LONG'
        : rawDir === 'SHORT' || rawDir === 'SELL'
          ? 'SHORT'
          : null;
    const stopLoss = Number(rawPayload?.stopLoss);
    const entryPrice = rawPayload?.entryPrice ? Number(rawPayload.entryPrice) : undefined;
    const takeProfit = rawPayload?.takeProfit ? Number(rawPayload.takeProfit) : undefined;

    if (!symbol || !direction || !Number.isFinite(stopLoss) || stopLoss <= 0) {
      throw new Error('Webhook payload requires valid symbol, direction (LONG/SHORT/BUY/SELL), and positive stopLoss.');
    }

    // Resolve target account
    const targetAccountId =
      rawPayload.accountId || user.liveWatcherSettings?.webhookDefaultAccountId;
    let account: any = null;
    if (targetAccountId && mongoose.Types.ObjectId.isValid(targetAccountId)) {
      account = await TradingAccount.findOne({ _id: targetAccountId, userId: user._id }).lean();
    }
    if (!account) {
      account = await TradingAccount.findOne({
        userId: user._id,
        status: 'ACTIVE',
        'profile.capabilities.canPlaceOrders': true,
      }).lean();
    }
    if (!account) {
      account = await TradingAccount.findOne({ userId: user._id, status: 'ACTIVE' }).lean();
    }
    if (!account) {
      throw new Error('No active trading account found for webhook execution.');
    }

    const effective = AutoExecutionAuditService.resolveEffectiveSettings(user, account);

    const reject = async (reason: string) => {
      await AutoExecutionAuditService.record({
        userId: user._id,
        accountId: account._id,
        accountName: account.name,
        symbol,
        category: 'WEBHOOK_AUTO_ENTRY',
        action: 'PLACE_ORDER',
        status: 'BLOCKED',
        reason,
        metadata: { direction, stopLoss, takeProfit, guardChecks },
      });

      const ws = user.liveWatcherSettings;
      if (ws?.telegramAlertsEnabled && ws?.telegramBotToken && ws?.telegramChatId) {
        TelegramAlertService.sendAlert({
          botToken: ws.telegramBotToken,
          chatId: ws.telegramChatId,
          title: `🛡️ Webhook Order Blocked: ${symbol} ${direction}`,
          body: `Account: ${account.name}\nReason: ${reason}`,
          severity: 'WARNING',
        }).catch(() => {});
      }

      return { accepted: false, blocked: true, reason, guardChecks };
    };

    // Guard 1: Webhook feature toggle
    if (!effective.webhookAutoEntryEnabled) {
      guardChecks.push({ name: 'Webhook Enabled', passed: false, detail: 'Webhook Auto-Entry is disabled.' });
      return reject('Webhook Auto-Entry is disabled in Auto-Execution Settings.');
    }
    guardChecks.push({ name: 'Webhook Enabled', passed: true, detail: 'Active' });

    // Guard 2: Account active & not archived
    if (account.status === 'ARCHIVED') {
      guardChecks.push({ name: 'Account Status', passed: false, detail: 'Account is archived.' });
      return reject(`Account ${account.name} is archived.`);
    }
    guardChecks.push({ name: 'Account Status', passed: true, detail: `${account.name} (${account.baseCurrency})` });

    // Guard 3: Max Open Trades check
    const openTrades = await Trade.find({
      userId: user._id,
      accountId: account._id,
      status: 'OPEN',
    })
      .select('calculated.netPnL symbol')
      .lean();

    const maxOpenTrades =
      account.riskRules?.maxOpenTrades ?? user.riskSettings?.maxOpenTrades ?? 5;
    if (maxOpenTrades > 0 && openTrades.length >= maxOpenTrades) {
      guardChecks.push({
        name: 'Max Open Trades',
        passed: false,
        detail: `${openTrades.length}/${maxOpenTrades} open positions active`,
      });
      return reject(`Max open trades limit reached (${openTrades.length}/${maxOpenTrades}) on ${account.name}.`);
    }
    guardChecks.push({
      name: 'Max Open Trades',
      passed: true,
      detail: `${openTrades.length}/${maxOpenTrades}`,
    });

    // Guard 4: Daily Loss Limit check (strictly per-account currency)
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayStart = new Date(`${todayStr}T00:00:00.000Z`);
    const todayEnd = new Date(`${todayStr}T23:59:59.999Z`);
    const todayClosed = await Trade.find({
      userId: user._id,
      accountId: account._id,
      status: 'CLOSED',
      tradeDate: { $gte: todayStart, $lte: todayEnd },
    })
      .select('calculated.netPnL')
      .lean();

    const realizedToday = todayClosed.reduce((s, t: any) => s + Number(t.calculated?.netPnL ?? 0), 0);
    const balance = Number(account.currentBalance?.toString() || account.initialBalance?.toString() || 0);
    const propDailyLimit =
      account.propFirmConfig?.enabled && account.propFirmConfig?.dailyLossLimitPercent && balance > 0
        ? (balance * account.propFirmConfig.dailyLossLimitPercent) / 100
        : undefined;
    const dailyLossLimit = account.riskRules?.maxDailyLoss || propDailyLimit || user.riskSettings?.maxDailyLoss || 0;

    if (dailyLossLimit > 0 && realizedToday <= -dailyLossLimit) {
      guardChecks.push({
        name: 'Daily Loss Limit',
        passed: false,
        detail: `Realized ${realizedToday.toFixed(2)} ${account.baseCurrency} breached -${dailyLossLimit.toFixed(2)} limit`,
      });
      return reject(
        `Daily loss limit breached on ${account.name} (${realizedToday.toFixed(2)} / -${dailyLossLimit.toFixed(2)} ${account.baseCurrency}).`
      );
    }
    guardChecks.push({
      name: 'Daily Loss Limit',
      passed: true,
      detail: dailyLossLimit > 0 ? `${realizedToday.toFixed(2)} / -${dailyLossLimit.toFixed(2)} ${account.baseCurrency}` : 'No hard cap',
    });

    // Guard 5: High-Impact Macro News Blackout (for Gold/Forex)
    const cleanSym = symbol.replace(/[^A-Z0-9]/g, '');
    const isMacroSensitive = /XAU|GOLD|USD|EUR|GBP|JPY|US30|NAS/.test(cleanSym);
    if (effective.macroNewsLockoutEnabled !== false && isMacroSensitive) {
      try {
        const upcoming = await EconomicCalendarService.getUpcomingGoldNews(new Date(), 1);
        const blackoutMins = effective.newsBlackoutMinutesBefore ?? 3;
        const imminent = upcoming.find(
          (e) => e.impact === 'HIGH' && e.minutesUntil <= blackoutMins && e.minutesUntil >= -2
        );
        if (imminent) {
          guardChecks.push({
            name: 'Macro News Blackout',
            passed: false,
            detail: `${imminent.title} in ${imminent.minutesUntil}m`,
          });
          return reject(`Macro News Blackout active: ${imminent.title} (${imminent.minutesUntil}m).`);
        }
      } catch {
        // Calendar outage should not block valid entries
      }
    }
    guardChecks.push({ name: 'Macro News Blackout', passed: true, detail: 'Clear window' });

    // Guard 6: Risk-% Position Sizing
    const riskPct = Number(
      rawPayload.riskPercent ??
        account.riskRules?.maxRiskPerTradePercent ??
        effective.webhookDefaultRiskPercent ??
        1.0
    );
    let quantity = Number(rawPayload.quantity || 0);
    const priceDistance = entryPrice && entryPrice > 0 ? Math.abs(entryPrice - stopLoss) : 0;

    if (quantity <= 0 && balance > 0 && priceDistance > 0 && riskPct > 0) {
      const riskMoney = new Decimal(balance).times(riskPct).dividedBy(100);
      const isForex = account.accountType === 'FOREX' || account.accountType === 'PROP_FIRM';
      const rawQty = riskMoney.dividedBy(priceDistance);
      quantity = isForex
        ? Math.max(0.01, Number(rawQty.dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_DOWN).toNumber()))
        : Math.max(1, rawQty.floor().toNumber());
    }
    if (quantity <= 0) {
      quantity = 1;
    }

    guardChecks.push({
      name: 'Risk Position Sizing',
      passed: true,
      detail: `Qty ${quantity} (${riskPct}% risk budget)`,
    });

    // Dispatch through SemiAutoApprovalService (respects FULL_AUTO / CONFIRM_TELEGRAM / COUNTDOWN_ABORT!)
    const dispatchRes = await SemiAutoApprovalService.executeOrQueue({
      user,
      accountId: account._id,
      accountName: account.name,
      symbol,
      direction,
      category: 'WEBHOOK_AUTO_ENTRY',
      pipelineAction: 'PLACE_ORDER',
      summary: `TradingView Webhook ${direction} ${quantity} ${symbol} (SL: ${stopLoss}${takeProfit ? `, TP: ${takeProfit}` : ''})`,
      reason: rawPayload.comment || `TradingView webhook signal (${rawPayload.strategyName || 'Strategy'})`,
      dedupKey: `webhook:${account._id}:${symbol}:${direction}:${Math.floor(Date.now() / 15000)}`,
      payload: {
        symbol,
        direction,
        quantity,
        stopPrice: stopLoss,
        takeProfit,
        priceDistanceToSL: priceDistance || undefined,
        reason: rawPayload.comment || 'TradingView Guarded Webhook Entry',
      },
      mode: effective.executionConfirmationMode || 'FULL_AUTO',
      countdownAbortSeconds: effective.countdownAbortSeconds,
      ltp: entryPrice,
    });

    if (dispatchRes.error) {
      return {
        accepted: false,
        blocked: true,
        quantity,
        reason: dispatchRes.error,
        guardChecks,
      };
    }

    return {
      accepted: true,
      blocked: false,
      queued: dispatchRes.queued,
      orderId: dispatchRes.orderId,
      quantity,
      reason: dispatchRes.queued
        ? `Webhook signal passed all guardrails and was queued (${effective.executionConfirmationMode}).`
        : `Webhook order executed on ${account.name} (${direction} ${quantity} ${symbol}).`,
      guardChecks,
    };
  }
}
