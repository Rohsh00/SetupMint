import mongoose from 'mongoose';
import { User, Trade, BrokerIntegration, TradingAccount } from '../db/models/index.js';
import { FyersService } from './fyers.service.js';
import { LiveWatcherService } from './live-watcher.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';
import { BrokerAutoSyncWorker } from './broker-auto-sync.service.js';
import { AccountScopeService } from './account-scope.service.js';
import { Mt5CommandService } from './mt5-command.service.js';
import { ExecutionPipelineService } from './execution-pipeline.service.js';
import { EconomicCalendarService } from './economic-calendar.service.js';
import { AutoExecutionAuditService } from './auto-execution-audit.service.js';
import { AdaptiveSlService } from './adaptive-sl.service.js';
import { SemiAutoApprovalService } from './semi-auto-approval.service.js';
import {
  calculateTargetLadder,
  evaluateGivebackAutoExit,
  evaluateDynamicTrailingStop,
  evaluateEquityKillSwitch,
  evaluateNakedPositionRescueSL,
  evaluateRiskFreeScaleIn,
  evaluateStagnationTimeStop,
  evaluateWeekendGapShield,
} from '@tradevault/financial-engine';
import { createLadderRulesFromSettings, type ILiveWatcherSettings } from '@tradevault/shared';

/**
 * Server-Side Live Execution Runner & Automation Daemon.
 * Operates independently of any open browser tabs or sleeping laptops.
 * Continuously evaluates scaling ladders, dynamic SL trails, giveback radar,
 * and naked position safety checks, executing directly against broker APIs.
 */
export class LiveExecutionWorker {
  private static isRunning = false;
  private static timer: NodeJS.Timeout | null = null;
  private static executedMilestones = new Set<string>();

  /**
   * Starts the background execution loop. Runs every intervalMs.
   */
  static start(intervalMs = 3000): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log('[LiveExecutionWorker] Background server-side execution runner started.');

    this.timer = setInterval(async () => {
      try {
        await this.runCycle();
      } catch (err: any) {
        console.error('[LiveExecutionWorker] Error in execution cycle:', err.message);
      }
    }, intervalMs);
  }

  /**
   * Stops the background execution loop.
   */
  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
    console.log('[LiveExecutionWorker] Server execution runner stopped.');
  }

  /**
   * Resets the in-memory cache of executed milestones (simulates server restart).
   */
  static resetMilestones(): void {
    this.executedMilestones.clear();
  }

  /**
   * Executes a single evaluation cycle across all active users with open trades (or a specific target user).
   */
  static async runCycle(targetUserId?: string): Promise<void> {
    // Process any due Semi-Auto Countdown-Abort actions or expired confirmations first
    await SemiAutoApprovalService.processExpiredApprovals().catch((err: any) =>
      console.warn('[LiveExecutionWorker] Pending approvals sweep error:', err?.message)
    );

    const userIdsSet = new Set<string>();
    let connectedBrokers: any[] = [];

    if (targetUserId) {
      userIdsSet.add(targetUserId);
    } else {
      // 1. Find all users across connected brokers (FYERS), active MT5 accounts, or active OPEN trades
      connectedBrokers = await BrokerIntegration.find({
        broker: 'FYERS',
        status: 'CONNECTED',
      }).lean();

      const mt5Accounts = await TradingAccount.find({
        broker: 'ELEFIN_MT5',
        status: 'ACTIVE',
      }).select('userId').lean();

      const openTradeUserIds = await Trade.distinct('userId', { status: 'OPEN' });

      for (const b of connectedBrokers) if (b.userId) userIdsSet.add(b.userId.toString());
      for (const a of mt5Accounts) if (a.userId) userIdsSet.add(a.userId.toString());
      for (const u of openTradeUserIds) if (u) userIdsSet.add(u.toString());
    }

    if (userIdsSet.size === 0) return;

    for (const userId of userIdsSet) {
      const user = await User.findById(userId).lean();
      if (!user) continue;

      // STRICT TEST ISOLATION: Production daemon must NEVER evaluate ephemeral test users
      if (process.env.NODE_ENV !== 'test' && user.email && (user.email.endsWith('@test.local') || user.email.endsWith('@setupmint.internal'))) {
        continue;
      }
      // STRICT TEST ISOLATION: Test suite must NEVER evaluate real production users
      if (process.env.NODE_ENV === 'test' && user.email && !user.email.endsWith('@test.local') && !user.email.endsWith('@setupmint.internal')) {
        continue;
      }

      const broker =
        connectedBrokers.find((b) => b.userId?.toString() === userId) ||
        (await BrokerIntegration.findOne({ userId: user._id, broker: 'FYERS', status: 'CONNECTED' }).lean());

      const watcherSettings = user.liveWatcherSettings;
      const isServerWorkerEnabled = watcherSettings?.serverSideExecutionEnabled !== false;
      const isAutoExecuteArmed = Boolean(watcherSettings?.defaultAutoExecute);

      // Derive Indian Standard Time (Asia/Kolkata) calendar markers
      const nowIST = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
      const istYear = nowIST.getFullYear();
      const istMonth = nowIST.getMonth();
      const istDate = nowIST.getDate();
      const istDateKey = `${istYear}-${String(istMonth + 1).padStart(2, '0')}-${String(istDate).padStart(2, '0')}`;
      const hours = nowIST.getHours();
      const minutes = nowIST.getMinutes();
      const dayOfWeek = nowIST.getDay();

      // Check token expiration warning (30-minute window before expiry)
      const isTokenExpiryAlertActive = watcherSettings?.telegramAlertEvents?.tokenExpiryWarning !== false;
      if (
        broker &&
        broker.tokenExpiresAt &&
        isTokenExpiryAlertActive &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId
      ) {
        const expiresAtMs = new Date(broker.tokenExpiresAt).getTime();
        const diffMins = Math.round((expiresAtMs - Date.now()) / (60 * 1000));
        if (diffMins > 0 && diffMins <= 30) {
          const cooldownMs = 25 * 60 * 1000; // 25-minute cooldown ensures max 1 alert per 30m expiration window
          const tokenWarnKey = `token_expiry_warn30:${user._id}:${Math.floor(expiresAtMs / (30 * 60 * 1000))}`;
          if (!this.executedMilestones.has(tokenWarnKey)) {
            this.executedMilestones.add(tokenWarnKey);

            const updateResult = await User.updateOne(
              {
                _id: user._id,
                $or: [
                  { 'liveWatcherSettings.lastTokenExpiryAlertAt': { $exists: false } },
                  { 'liveWatcherSettings.lastTokenExpiryAlertAt': { $lt: Date.now() - cooldownMs } },
                ],
              },
              { $set: { 'liveWatcherSettings.lastTokenExpiryAlertAt': Date.now() } }
            );

            if (updateResult.modifiedCount > 0) {
              TelegramAlertService.sendAlert({
                botToken: watcherSettings.telegramBotToken,
                chatId: watcherSettings.telegramChatId,
                title: 'FYERS Broker Session Expiring Soon',
                body: `Your daily FYERS API session token expires in ${diffMins} minutes. Please re-authenticate on SetupMint to prevent automation interruption.`,
                severity: 'WARNING',
              }).catch(() => {});
            }
          }
        }
      }

      // Per-Account Daily Loss Sentinel (strictly isolated per TradingAccount & currency — zero USD/INR mixing!)
      const isDailyLossAlertActive = watcherSettings?.telegramAlertEvents?.dailyLossBreached !== false;
      const allActiveAccounts = await TradingAccount.find({
        userId: user._id,
        status: 'ACTIVE',
      }).lean();

      const istOffsetMs = 5.5 * 60 * 60 * 1000;
      const startOfIstDay = new Date(Date.UTC(istYear, istMonth, istDate, 0, 0, 0) - istOffsetMs);
      const utcNow = new Date();
      const startOfUtcDay = new Date(Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), utcNow.getUTCDate(), 0, 0, 0));
      const utcDateKey = startOfUtcDay.toISOString().slice(0, 10);

      if (
        allActiveAccounts.length > 0 &&
        isDailyLossAlertActive &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId
      ) {
        for (const acc of allActiveAccounts as any[]) {
          const accCurrency = String(acc.baseCurrency || acc.profile?.baseCurrency || 'INR').toUpperCase();
          const isInrAcc = accCurrency === 'INR';
          const isPropAcc = AccountScopeService.isPropAccount(acc);

          // Resolve this account's own daily loss limit (never apply an INR global fallback to a USD account!)
          let accDailyLimit = 0;
          if (typeof acc.riskRules?.maxDailyLoss === 'number' && acc.riskRules.maxDailyLoss > 0) {
            accDailyLimit = acc.riskRules.maxDailyLoss;
          } else if (isPropAcc) {
            accDailyLimit = AccountScopeService.getPropAccountDailyLossLimit(acc);
          } else if (isInrAcc && user.riskSettings?.maxDailyLoss && user.riskSettings.maxDailyLoss > 0) {
            accDailyLimit = user.riskSettings.maxDailyLoss;
          }

          if (!accDailyLimit || accDailyLimit <= 0) continue;

          const dayStart = isInrAcc ? startOfIstDay : startOfUtcDay;
          const dayKey = isInrAcc ? istDateKey : utcDateKey;

          const accClosedToday = await Trade.find({
            userId: user._id,
            accountId: acc._id,
            status: 'CLOSED',
            exitTime: { $gte: dayStart },
          }).lean();
          const realizedDayPnL = accClosedToday.reduce((sum, t) => sum + (t.calculated?.netPnL || 0), 0);

          let floatingDayPnL = 0;
          try {
            const liveSummary = await LiveWatcherService.getLiveWatcherSummary(user._id.toString(), [acc._id]);
            floatingDayPnL = liveSummary.totalFloatingNetPnL;
          } catch {}

          const netLoss = -(realizedDayPnL + floatingDayPnL);
          if (netLoss > 0) {
            const lossPercent = (netLoss / accDailyLimit) * 100;
            const accMeta = {
              accountId: acc._id.toString(),
              accountName: acc.name || acc.broker || 'Account',
              currency: accCurrency,
            };

            if (lossPercent >= 100) {
              const breachKey = `daily_breach:${user._id}:${acc._id}:${dayKey}`;
              if (!this.executedMilestones.has(breachKey)) {
                this.executedMilestones.add(breachKey);
                TelegramAlertService.notifyDailyLoss(user, netLoss, accDailyLimit, lossPercent, accMeta).catch(() => {});
              }
            } else if (lossPercent >= 75) {
              const warnKey = `daily_warn75:${user._id}:${acc._id}:${dayKey}`;
              if (!this.executedMilestones.has(warnKey)) {
                this.executedMilestones.add(warnKey);
                TelegramAlertService.notifyDailyLoss(user, netLoss, accDailyLimit, lossPercent, accMeta).catch(() => {});
              }
            }
          }
        }
      }

      // Behavioral Anti-Tilt & Consecutive Loss Sentinel (per-account so currencies never mix)
      if (
        allActiveAccounts.length > 0 &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId
      ) {
        const liveAccountIds = await AccountScopeService.resolveAccountScope(user._id, {
          mode: 'TYPE',
          accountType: 'LIVE',
        });
        const todayClosed = await Trade.find({
          userId: user._id,
          accountId: { $in: liveAccountIds },
          status: 'CLOSED',
          exitTime: { $gte: startOfIstDay },
        }).lean();

        const sortedTodayClosed = [...todayClosed].sort(
          (a, b) => new Date(b.exitTime || b.createdAt).getTime() - new Date(a.exitTime || a.createdAt).getTime()
        );
        let consecutiveLosses = 0;
        let streakLossSum = 0;
        for (const t of sortedTodayClosed) {
          const p = Number(t.calculated?.netPnL ?? (t as any).netPnL ?? 0);
          if (p < 0) {
            consecutiveLosses++;
            streakLossSum += Math.abs(p);
          } else {
            break;
          }
        }

        if (consecutiveLosses >= 3) {
          const tiltKey = `tilt_streak:${user._id}:${istDateKey}:${consecutiveLosses}`;
          if (!this.executedMilestones.has(tiltKey)) {
            this.executedMilestones.add(tiltKey);

            const isLockoutOptIn = Boolean(watcherSettings?.hardDisciplineLockoutEnabled);
            const durationMins = watcherSettings?.hardDisciplineLockoutDurationMins || 60;
            const lastLossTime = sortedTodayClosed[0]?.exitTime || new Date();
            const elapsedMins = (Date.now() - new Date(lastLossTime).getTime()) / (1000 * 60);
            const remainingMins = Math.max(1, Math.ceil(durationMins - elapsedMins));

            TelegramAlertService.notifyAntiTiltLockout(
              user,
              consecutiveLosses,
              streakLossSum,
              isLockoutOptIn ? remainingMins : 0,
              isLockoutOptIn
            ).catch(() => {});
          }
        }
      }

      // Prop Firm Challenge Rule Guard: 80% daily loss threshold monitoring across active prop firm accounts
      const propAccounts = await TradingAccount.find({
        userId: user._id,
        status: 'ACTIVE',
        $or: [
          { accountType: 'PROP_FIRM' },
          { 'propFirmConfig.enabled': true },
          { 'propFirm.firmKey': { $exists: true, $ne: '' } },
        ],
      }).lean();

      for (const pAcc of propAccounts) {
        let propDailyLossLimit = 0;
        if (pAcc.propFirmConfig?.dailyLossLimitPercent && pAcc.propFirmConfig?.initialBalance) {
          propDailyLossLimit = (pAcc.propFirmConfig.initialBalance * pAcc.propFirmConfig.dailyLossLimitPercent) / 100;
        } else if (pAcc.riskRules?.maxDailyLoss) {
          propDailyLossLimit = pAcc.riskRules.maxDailyLoss;
        } else if (pAcc.propFirm?.ruleSetOverrides?.dailyLoss?.limitAmount) {
          propDailyLossLimit = pAcc.propFirm.ruleSetOverrides.dailyLoss.limitAmount;
        }

        if (propDailyLossLimit > 0) {
          const istOffsetMs = 5.5 * 60 * 60 * 1000;
          const startOfIstDay = new Date(Date.UTC(istYear, istMonth, istDate, 0, 0, 0) - istOffsetMs);

          const propTodayClosed = await Trade.find({
            userId: user._id,
            accountId: pAcc._id,
            status: 'CLOSED',
            exitTime: { $gte: startOfIstDay },
          }).lean();

          const realizedPropLoss = propTodayClosed.reduce((sum, t) => sum + (t.calculated?.netPnL || (t as any).netPnL || 0), 0);

          let floatingPropLoss = 0;
          try {
            const liveSummary = await LiveWatcherService.getLiveWatcherSummary(user._id.toString(), [pAcc._id.toString()]);
            floatingPropLoss = liveSummary.totalFloatingNetPnL;
          } catch {}

          const netPropLoss = -(realizedPropLoss + floatingPropLoss);
          if (netPropLoss > 0) {
            const propLossPercent = (netPropLoss / propDailyLossLimit) * 100;
            const sym = pAcc.baseCurrency === 'INR' ? '₹' : '$';

            if (propLossPercent >= 80) {
              const propWarnKey = `prop_shield_warn80:${pAcc._id}:${istDateKey}`;
              if (!this.executedMilestones.has(propWarnKey)) {
                this.executedMilestones.add(propWarnKey);

                if (watcherSettings?.telegramAlertsEnabled && watcherSettings?.telegramBotToken && watcherSettings?.telegramChatId) {
                  TelegramAlertService.sendAlert({
                    botToken: watcherSettings.telegramBotToken,
                    chatId: watcherSettings.telegramChatId,
                    title: `🚨 PROP FIRM CHALLENGE SHIELD: 80% DAILY LOSS REACHED`,
                    body: `Account <b>${pAcc.name || 'Prop Account'}</b> has reached <b>${propLossPercent.toFixed(1)}%</b> of its max daily loss limit!\n\n` +
                          `• Cumulative Day Loss: <code>${sym}${netPropLoss.toFixed(2)}</code> / <code>${sym}${propDailyLossLimit.toFixed(2)}</code>\n` +
                          `• Remaining Safety Buffer: <code>${sym}${Math.max(0, propDailyLossLimit - netPropLoss).toFixed(2)}</code>\n\n` +
                          `⚠️ Continuing to trade risks failing your evaluation / funded account rule! Flatten open positions immediately or step away for the session.`,
                    severity: 'CRITICAL',
                    buttons: [
                      [
                        { text: '🛑 Panic Flatten All Positions', callback_data: 'confirm_panic' },
                        { text: '📊 Cockpit', callback_data: 'cmd_cockpit' },
                      ],
                    ],
                  }).catch(() => {});
                }
              }
            }
          }
        }
      }

      // Pre-market 08:45 AM FYERS Session Check (Mon-Fri)
      const isMorningCheckActive = watcherSettings?.telegramAlertEvents?.tokenExpiryWarning !== false;
      if (
        dayOfWeek >= 1 &&
        dayOfWeek <= 5 &&
        hours === 8 &&
        minutes >= 45 &&
        minutes <= 50 &&
        broker &&
        isMorningCheckActive &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId
      ) {
        const morningKey = `morning_token_check:${user._id}:${istDateKey}`;
        if (!this.executedMilestones.has(morningKey)) {
          this.executedMilestones.add(morningKey);

          const isExpired = !broker.tokenExpiresAt || new Date(broker.tokenExpiresAt).getTime() <= Date.now();
          if (isExpired) {
            // Persistent database guard: atomically claim notification slot for this IST date across all cluster nodes
            const updateResult = await User.updateOne(
              { _id: user._id, 'liveWatcherSettings.lastMorningTokenAlertDate': { $ne: istDateKey } },
              { $set: { 'liveWatcherSettings.lastMorningTokenAlertDate': istDateKey } }
            );

            if (updateResult.modifiedCount > 0) {
              TelegramAlertService.sendAlert({
                botToken: watcherSettings.telegramBotToken,
                chatId: watcherSettings.telegramChatId,
                title: '⏰ Pre-Market FYERS Session Expired',
                body: 'Your FYERS 24h broker access token has expired. Re-authenticate on SetupMint before market opens at 09:15 AM to enable live tracking and automated trailing.',
                severity: 'WARNING',
              }).catch(() => {});
            }
          }
        }
      }

      // Post-market 15:35 PM EOD Performance Digest (Mon-Fri)
      if (
        dayOfWeek >= 1 &&
        dayOfWeek <= 5 &&
        hours === 15 &&
        minutes >= 35 &&
        minutes <= 40 &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId &&
        watcherSettings?.telegramAlertEvents?.eodSummaryDigest !== false
      ) {
        const eodKey = `eod_digest:${user._id}:${istDateKey}`;
        if (!this.executedMilestones.has(eodKey)) {
          this.executedMilestones.add(eodKey);

          // Persistent database guard: atomically claim notification slot for this IST date
          const updateResult = await User.updateOne(
            { _id: user._id, 'liveWatcherSettings.lastEodDigestDate': { $ne: istDateKey } },
            { $set: { 'liveWatcherSettings.lastEodDigestDate': istDateKey } }
          );

          if (updateResult.modifiedCount > 0) {
            TelegramAlertService.sendEodDigest(user).catch(() => {});
          }
        }
      }

      // Find open trades on all active accounts (personal LIVE + prop firms like Elefin) for evaluation
      const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
      const [openTrades, userAccounts] = await Promise.all([
        Trade.find({
          userId: user._id,
          accountId: { $in: allActiveAccountIds },
          status: 'OPEN',
        }).lean(),
        TradingAccount.find({ _id: { $in: allActiveAccountIds }, userId: user._id }).lean(),
      ]);

      if (!openTrades || openTrades.length === 0) continue;

      const accountMap = new Map<string, any>(userAccounts.map((a: any) => [a._id.toString(), a]));

      // Feature #2 & #4: Per-Account Equity Kill-Switch & Green-Day Profit Target Lock (strictly single-currency per account!)
      const tradesByAccount = new Map<string, any[]>();
      for (const t of openTrades) {
        const accKey = t.accountId?.toString();
        if (!accKey) continue;
        const arr = tradesByAccount.get(accKey) || [];
        arr.push(t);
        tradesByAccount.set(accKey, arr);
      }

      const flattenedAccountIds = new Set<string>();
      for (const [accId, accOpenTrades] of tradesByAccount.entries()) {
        const account = accountMap.get(accId);
        if (!account) continue;
        const effSettings = AutoExecutionAuditService.resolveEffectiveSettings(user, account);
        const accAutoArmed = (Boolean(effSettings.defaultAutoExecute) && isServerWorkerEnabled);
        if (!accAutoArmed) continue;
        if (!effSettings.equityKillSwitchEnabled && !effSettings.dailyProfitTargetLockEnabled) continue;

        try {
          const killed = await this.evaluateAccountEquityGuard(user, account, accOpenTrades, effSettings, istDateKey);
          if (killed) flattenedAccountIds.add(accId);
        } catch (eqErr: any) {
          console.warn(`[LiveExecutionWorker] Equity guard error on account ${account.name}:`, eqErr?.message);
        }
      }

      for (const trade of openTrades) {
        const accId = trade.accountId?.toString();
        if (accId && flattenedAccountIds.has(accId)) continue;
        const account = accId ? accountMap.get(accId) : undefined;
        const effSettings = AutoExecutionAuditService.resolveEffectiveSettings(user, account, trade.symbol);
        const effArmed = Boolean(effSettings.defaultAutoExecute) && isServerWorkerEnabled;
        try {
          await this.evaluateTrade(user, trade, effArmed, account, effSettings);
        } catch (tradeErr: any) {
          console.warn(`[LiveExecutionWorker] Error evaluating trade ${trade._id}:`, tradeErr.message);
        }
      }
    }
  }

  /**
   * Feature #2: Evaluates Per-Account Daily Loss Kill-Switch & Green-Day Profit Lock (single-currency).
   * Returns true if all open trades on the account were flattened.
   */
  private static async evaluateAccountEquityGuard(
    user: any,
    account: any,
    accOpenTrades: any[],
    effSettings: ILiveWatcherSettings,
    dateKey: string
  ): Promise<boolean> {
    const accId = account._id.toString();
    const dayStart = new Date(`${dateKey}T00:00:00.000Z`);
    const dayEnd = new Date(`${dateKey}T23:59:59.999Z`);

    const todayClosed = await Trade.find({
      userId: user._id,
      accountId: account._id,
      status: 'CLOSED',
      tradeDate: { $gte: dayStart, $lte: dayEnd },
    })
      .select('calculated.netPnL calculated.realizedRMultiple')
      .lean();

    let todayRealizedPnL = 0;
    let todayTotalR = 0;
    for (const ct of todayClosed as any[]) {
      todayRealizedPnL += Number(ct.calculated?.netPnL ?? 0);
      todayTotalR += Number(ct.calculated?.realizedRMultiple ?? 0);
    }

    let todayFloatingPnL = 0;
    const liveMetrics: Array<{ trade: any; metric: any }> = [];
    for (const ot of accOpenTrades) {
      const m = await LiveWatcherService.getSingleTradeLiveMetric(user._id.toString(), ot._id.toString()).catch(() => null);
      if (!m) continue;
      const isMt5 = Mt5CommandService.isMt5Trade(ot, ot.accountId);
      if (m.provider === 'SIMULATED' && !isMt5) continue;
      todayFloatingPnL += Number(m.floatingNetPnL ?? 0);
      todayTotalR += Number(m.unrealizedR ?? 0);
      liveMetrics.push({ trade: ot, metric: m });
    }
    if (liveMetrics.length === 0) return false;

    const balance = Number(account.currentBalance?.toString() || account.initialBalance?.toString() || 0);
    const propDailyLimit =
      account.propFirmConfig?.enabled && account.propFirmConfig?.dailyLossLimitPercent && balance > 0
        ? (balance * account.propFirmConfig.dailyLossLimitPercent) / 100
        : undefined;
    const dailyLossLimit = account.riskRules?.maxDailyLoss || propDailyLimit || user.riskSettings?.maxDailyLoss || 0;

    const evalRes = evaluateEquityKillSwitch({
      currency: account.baseCurrency || 'USD',
      todayRealizedPnL,
      todayFloatingPnL,
      todayTotalR,
      dailyLossLimit,
      equityKillSwitchEnabled: effSettings.equityKillSwitchEnabled,
      dailyLossAutoFlattenPercent: effSettings.dailyLossAutoFlattenPercent,
      dailyProfitTargetLockEnabled: effSettings.dailyProfitTargetLockEnabled,
      dailyProfitTargetAmount: effSettings.dailyProfitTargetAmount,
      dailyProfitTargetR: effSettings.dailyProfitTargetR,
      dailyProfitTargetAction: effSettings.dailyProfitTargetAction,
    });

    if (!evalRes.triggered || !evalRes.action) return false;

    const guardKey = `eq_guard:${accId}:${dateKey}:${evalRes.action}`;
    if (this.executedMilestones.has(guardKey)) return evalRes.action !== 'LOCK_BE_PROFIT_TARGET';
    this.executedMilestones.add(guardKey);

    if (evalRes.action === 'FLATTEN_DAILY_LOSS' || evalRes.action === 'FLATTEN_PROFIT_TARGET') {
      const cat = evalRes.action === 'FLATTEN_DAILY_LOSS' ? 'EQUITY_KILL_SWITCH' : 'DAILY_PROFIT_LOCK';
      for (const { trade, metric } of liveMetrics) {
        await SemiAutoApprovalService.executeOrQueue({
          user,
          accountId: accId,
          accountName: account.name,
          tradeId: trade._id,
          symbol: metric.symbol,
          direction: metric.direction,
          category: cat,
          pipelineAction: 'EXIT_POSITION',
          summary: `${evalRes.action === 'FLATTEN_DAILY_LOSS' ? 'Emergency Kill-Switch Flatten' : 'Green-Day Profit Lock Flatten'}: ${metric.symbol}`,
          reason: evalRes.reason || cat,
          dedupKey: `${guardKey}:${trade._id}`,
          payload: {
            quantity: metric.quantity,
            direction: metric.direction,
            exitReason: evalRes.reason || cat,
          },
          mode: effSettings.executionConfirmationMode || 'FULL_AUTO',
          countdownAbortSeconds: effSettings.countdownAbortSeconds,
          ltp: metric.currentLtp,
          bypassSemiAuto: evalRes.action === 'FLATTEN_DAILY_LOSS', // Hard loss kill-switch NEVER waits for confirmation!
        });
      }

      const ws = user.liveWatcherSettings;
      if (ws?.telegramAlertsEnabled && ws?.telegramBotToken && ws?.telegramChatId) {
        TelegramAlertService.sendAlert({
          botToken: ws.telegramBotToken,
          chatId: ws.telegramChatId,
          title:
            evalRes.action === 'FLATTEN_DAILY_LOSS'
              ? `🛑 EQUITY KILL-SWITCH TRIGGERED (${account.name})`
              : `🏆 GREEN-DAY PROFIT LOCK (${account.name})`,
          body: `${evalRes.reason}\nFlattened ${liveMetrics.length} open position(s) to protect account equity.`,
          severity: evalRes.action === 'FLATTEN_DAILY_LOSS' ? 'CRITICAL' : 'INFO',
        }).catch(() => {});
      }
      return true;
    }

    // LOCK_BE_PROFIT_TARGET: Tighten all green open trades to Breakeven
    for (const { trade, metric } of liveMetrics) {
      if ((metric.unrealizedR ?? 0) < 0.25) continue;
      const tick = metric.tickSize || 0.05;
      const beSl =
        metric.direction === 'LONG'
          ? metric.entryPrice + tick * (effSettings.beCushionTicks ?? 2)
          : metric.entryPrice - tick * (effSettings.beCushionTicks ?? 2);
      await SemiAutoApprovalService.executeOrQueue({
        user,
        accountId: accId,
        accountName: account.name,
        tradeId: trade._id,
        symbol: metric.symbol,
        direction: metric.direction,
        category: 'DAILY_PROFIT_LOCK',
        pipelineAction: 'MODIFY_STOP_LOSS',
        summary: `Green-Day BE Lock on ${metric.symbol} -> SL ${beSl}`,
        reason: evalRes.reason || 'Daily profit target reached',
        dedupKey: `${guardKey}:${trade._id}`,
        payload: { stopPrice: beSl, direction: metric.direction },
        mode: effSettings.executionConfirmationMode || 'FULL_AUTO',
        countdownAbortSeconds: effSettings.countdownAbortSeconds,
        ltp: metric.currentLtp,
        oldStopLoss: trade.risk?.currentStopLoss,
        newStopLoss: beSl,
      });
    }
    return false;
  }

  /**
   * Evaluates a single open trade against its rules.
   */
  private static async evaluateTrade(
    user: any,
    trade: any,
    autoExecuteArmed: boolean,
    account?: any,
    effectiveSettingsArg?: ILiveWatcherSettings
  ): Promise<void> {
    const tradeId = trade._id.toString();
    const metric = await LiveWatcherService.getSingleTradeLiveMetric(user._id.toString(), tradeId);
    if (!metric) return;

    const isMt5 = Mt5CommandService.isMt5Trade(trade, trade.accountId);
    // Safety Guard: Under no circumstances should simulated demo ticks trigger broker exits, broker SL updates, or Telegram risk alerts!
    if (metric.provider === 'SIMULATED' && !isMt5) return;

    const watcherSettings =
      effectiveSettingsArg || AutoExecutionAuditService.resolveEffectiveSettings(user, account, trade.symbol);
    const rules = (trade.customLadderRules as any) || createLadderRulesFromSettings(watcherSettings, tradeId, metric.lotSize);
    const effectiveAutoExecute = autoExecuteArmed || Boolean(rules.autoExecuteEnabled);
    const confirmMode = watcherSettings.executionConfirmationMode || 'FULL_AUTO';

    // 1. Naked Position Check + Feature #3: Naked Position Auto-SL Rescue
    if (metric.isNakedPosition) {
      if (watcherSettings?.telegramAlertsEnabled && watcherSettings?.telegramBotToken && watcherSettings?.telegramChatId) {
        TelegramAlertService.dispatchRiskAlert(user, trade, {
          type: 'NAKED_POSITION',
          severity: 2,
          metricValue: 0,
          ltp: metric.currentLtp,
        }).catch(() => {});
      }

      const isServerWorkerOn = user?.liveWatcherSettings?.serverSideExecutionEnabled !== false;
      const shouldRunAutoSl =
        isServerWorkerOn &&
        Boolean(watcherSettings.nakedSlAutoRescueEnabled) &&
        (effectiveAutoExecute || watcherSettings.nakedSlRunIndependently !== false);

      if (shouldRunAutoSl) {
        const entryMs = trade.entryTime ? new Date(trade.entryTime).getTime() : 0;
        const ageSec = entryMs > 0 ? Math.max(0, (Date.now() - entryMs) / 1000) : 999;
        const graceSec = Math.max(0, watcherSettings.nakedSlGraceSeconds ?? 0);
        const rescueKey = `naked_rescue:${tradeId}`;

        if (ageSec >= graceSec && !this.executedMilestones.has(rescueKey)) {
          const accBal = Number(account?.currentBalance?.toString() || account?.initialBalance?.toString() || 0);
          const autoSlMode = watcherSettings.nakedSlMode || 'HYBRID_ADAPTIVE';
          const adaptive = await AdaptiveSlService.getAdaptiveInputs({
            userId: user._id,
            symbol: metric.symbol,
            mode: autoSlMode,
            atrTimeframe: watcherSettings.nakedSlAtrTimeframe || '5m',
            maePercentile: watcherSettings.nakedSlMaePercentile ?? 80,
            trade,
          }).catch(() => ({
            normalizedSymbol: metric.symbol,
            atrValue: null,
            atrTimeframe: '5m' as const,
            historicalMaePoints: null,
            historicalMedianSlPoints: null,
            historicalSampleCount: 0,
          }));

          const rescueEval = evaluateNakedPositionRescueSL({
            direction: metric.direction,
            entryPrice: metric.entryPrice,
            currentLtp: metric.currentLtp,
            quantity: metric.quantity,
            contractMultiplier: metric.contractMultiplier,
            accountBalance: accBal,
            tickSize: metric.tickSize,
            ageSeconds: ageSec,
            graceSeconds: graceSec,
            mode: autoSlMode,
            riskPercent: watcherSettings.nakedSlRiskPercent,
            defaultPoints: watcherSettings.nakedSlDefaultPoints,
            atrValue: adaptive.atrValue,
            atrMultiplier: watcherSettings.nakedSlAtrMultiplier,
            historicalMaePoints: adaptive.historicalMaePoints,
            historicalSampleCount: adaptive.historicalSampleCount,
            minPoints: watcherSettings.nakedSlMinPoints,
            maxPoints: watcherSettings.nakedSlMaxPoints,
          });

          if (rescueEval.shouldAttachSl && rescueEval.rescueStopLoss) {
            this.executedMilestones.add(rescueKey);
            await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'NAKED_SL_RESCUE',
              pipelineAction: 'MODIFY_STOP_LOSS',
              summary: `Auto-SL (${rescueEval.sourceUsed || autoSlMode}) on ${metric.symbol} -> SL ${rescueEval.rescueStopLoss}`,
              reason: rescueEval.reason || 'Automatic Stop-Loss attached on open trade',
              dedupKey: rescueKey,
              payload: { stopPrice: rescueEval.rescueStopLoss, direction: metric.direction, isAutoInitialSl: true },
              mode: confirmMode,
              ltp: metric.currentLtp,
              newStopLoss: rescueEval.rescueStopLoss,
              bypassSemiAuto: true, // Safety net attaches immediately!
            });
          }
        }
      }
    }

    // 2. Stop Loss Threat Telegram Alert via Pure State Machine
    if (metric.stopThreatLevel) {
      // Use bufferRatio (fraction of initial stop loss buffer remaining, 0.0 to 1.0+)
      // 1.0 = at entry (100% buffer remaining)
      // 0.25 = CRITICAL (75% of stop loss eaten, only 25% buffer remaining)
      // 0.00 = BREACHED
      const bufferRatio = typeof metric.bufferRatio === 'number'
        ? metric.bufferRatio
        : (metric.stopThreatLevel === 'BREACHED'
          ? 0
          : metric.stopThreatLevel === 'CRITICAL'
          ? 0.20
          : metric.stopThreatLevel === 'ATTENTION'
          ? 0.45
          : 1.0);

      const severity = metric.stopThreatLevel === 'BREACHED'
        ? 3
        : metric.stopThreatLevel === 'CRITICAL'
        ? 2
        : metric.stopThreatLevel === 'ATTENTION'
        ? 1
        : 0;

      TelegramAlertService.dispatchRiskAlert(user, trade, {
        type: 'STOP_THREAT',
        severity,
        metricValue: bufferRatio,
        ltp: metric.currentLtp,
      }).catch(() => {});

      // If stop loss is critically threatened or breached, trigger an immediate broker sync to catch broker order fills instantly
      if (metric.stopThreatLevel === 'BREACHED' || metric.stopThreatLevel === 'CRITICAL') {
        BrokerAutoSyncWorker.triggerImmediateSync(user._id.toString()).catch(() => {});
      }
    }

    // 3. Giveback Anti-Greed Radar Evaluation via Pure State Machine
    if (metric.giveback) {
      const gbSeverity = metric.giveback.threatLevel === 'CRITICAL_REVERSAL'
        ? 2
        : metric.giveback.threatLevel === 'LEAKING'
        ? 1
        : 0;

      if (user.liveWatcherSettings?.telegramAlertEvents?.givebackLeaking !== false) {
        TelegramAlertService.dispatchRiskAlert(user, trade, {
          type: 'GIVEBACK',
          severity: gbSeverity,
          metricValue: metric.giveback.givebackPercent,
          ltp: metric.currentLtp,
        }).catch(() => {});
      }

      // If auto-exit is enabled on giveback leak
      if (effectiveAutoExecute && rules.givebackAutoExit?.enabled) {
        const gbEval = evaluateGivebackAutoExit({
          giveback: metric.giveback,
          rule: rules.givebackAutoExit,
        });

        if (gbEval.shouldExit) {
          const givebackKey = `giveback_auto:${tradeId}`;
          const existingSteps = new Set<string>(
            metric.executedLadderSteps || LiveWatcherService.deriveExecutedSteps(trade)
          );
          if (!this.executedMilestones.has(givebackKey) && !existingSteps.has(givebackKey)) {
            const claimedGb = await Trade.findOneAndUpdate(
              {
                _id: trade._id,
                status: 'OPEN',
                executedLadderSteps: { $ne: givebackKey },
              },
              {
                $addToSet: { executedLadderSteps: givebackKey },
              },
              { new: true }
            );

            if (claimedGb) {
              this.executedMilestones.add(givebackKey);
              console.log(`[LiveExecutionWorker] Auto-exiting runner for ${metric.symbol}: ${gbEval.reason}`);

              await SemiAutoApprovalService.executeOrQueue({
                user,
                accountId: trade.accountId,
                accountName: account?.name,
                tradeId: tradeId,
                symbol: metric.symbol,
                direction: metric.direction,
                category: 'GIVEBACK_EXIT',
                pipelineAction: 'EXIT_POSITION',
                summary: `Giveback Auto-Exit: Close ${metric.quantity} ${metric.symbol} @ ${metric.currentLtp}`,
                reason: `Auto Giveback Exit: ${gbEval.reason}`,
                dedupKey: givebackKey,
                payload: {
                  quantity: metric.quantity,
                  direction: metric.direction,
                  exitReason: `Auto Giveback Exit: ${gbEval.reason}`,
                },
                mode: confirmMode,
                countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
                ltp: metric.currentLtp,
              });

              if (confirmMode === 'FULL_AUTO' && watcherSettings?.telegramAlertsEnabled && watcherSettings?.telegramBotToken && watcherSettings?.telegramChatId) {
                const currSym = TelegramAlertService.getTradeCurrencySymbol(trade);
                TelegramAlertService.sendAlert({
                  botToken: watcherSettings.telegramBotToken,
                  chatId: watcherSettings.telegramChatId,
                  title: `🛡️ Giveback Auto-Exit: ${metric.symbol}`,
                  body: `SetupMint auto-closed runner at ${currSym}${metric.currentLtp} to protect banked profits. (${gbEval.reason})`,
                  severity: 'WARNING',
                }).catch(() => {});
              }
            } else {
              this.executedMilestones.add(givebackKey);
            }
          }
        }
      }
    }

    // 4. Target Ladder Steps & Real-Time RR Milestones (1:1, 1:2, 1:3, etc.)
    const executedStepsList = metric.executedLadderSteps || LiveWatcherService.deriveExecutedSteps(trade);
    const tradeExecutedSteps = new Set<string>(executedStepsList);

    const currentR = metric.unrealizedR !== null && metric.unrealizedR !== undefined ? metric.unrealizedR : 0;
    const peakR = metric.giveback?.peakUnrealizedR ?? currentR;
    const effectiveR = Math.max(currentR, peakR);

    // 4A. Calculate and evaluate configured Target Ladder steps (T1, T2, T3)
    const ladder = calculateTargetLadder({
      entryPrice: metric.entryPrice,
      currentLtp: metric.currentLtp,
      direction: metric.direction,
      quantity: metric.quantity,
      contractMultiplier: metric.contractMultiplier,
      initialStopLoss: metric.initialStopLoss,
      initialRiskAmount: metric.initialRiskAmount,
      stopLoss: metric.stopLoss,
      plannedTarget: metric.target,
      tickSize: metric.tickSize,
      lotSize: metric.lotSize,
      customRules: rules,
      estimatedCharges: metric.estimatedCharges,
      executedLadderSteps: executedStepsList,
    });

    if (ladder && ladder.steps) {
      for (const step of ladder.steps) {
        if (step.isFreeRunner) continue; // Free runner has no fixed target price trigger - handled in 4B
        if (step.status === 'EXECUTED' || (!step.isActionable && step.status !== 'MET')) continue;

        const stepKey = `step${step.targetIndex}`;
        const canonicalName = step.name.split(' ')[0]; // 'T1', 'T2'
        const triggerKey = `ladder:${tradeId}:${stepKey}`;
        const stepTargetR = step.targetIndex === 1
          ? (rules.t1?.targetR ?? 1.0)
          : step.targetIndex === 2
          ? (rules.t2?.targetR ?? 2.0)
          : (rules.t3?.targetR ?? 3.0);
        const rrKey = `rr:${Math.round(stepTargetR)}`;

        // In-memory check
        if (this.executedMilestones.has(triggerKey)) continue;

        // Persistent database-derived check
        if (
          tradeExecutedSteps.has(stepKey) ||
          tradeExecutedSteps.has(canonicalName) ||
          tradeExecutedSteps.has(step.name) ||
          tradeExecutedSteps.has(triggerKey) ||
          (stepTargetR % 1 === 0 && tradeExecutedSteps.has(rrKey))
        ) {
          this.executedMilestones.add(triggerKey);
          continue;
        }

        const isStepAutoEnabled = step.autoExecuteEnabled !== undefined ? step.autoExecuteEnabled : effectiveAutoExecute;

        if (!isStepAutoEnabled) {
          // Auto-execute is OFF: Atomically claim in database so alert is persistent across restarts
          const claimKeys = [stepKey, canonicalName, step.name, triggerKey];
          if (stepTargetR % 1 === 0) {
            claimKeys.push(rrKey, `1:${Math.round(stepTargetR)}`, `${Math.round(stepTargetR)}R`);
          }
          const claimedTrade = await Trade.findOneAndUpdate(
            {
              _id: trade._id,
              status: 'OPEN',
              executedLadderSteps: { $nin: claimKeys },
            },
            {
              $addToSet: { executedLadderSteps: { $each: claimKeys } },
            },
            { new: true }
          );

          if (!claimedTrade) {
            this.executedMilestones.add(triggerKey);
            continue;
          }

          this.executedMilestones.add(triggerKey);
          for (const k of claimKeys) tradeExecutedSteps.add(k);

          // Dispatch RR Milestone notification to Telegram
          if (
            watcherSettings?.telegramAlertsEnabled &&
            watcherSettings?.telegramBotToken &&
            watcherSettings?.telegramChatId &&
            watcherSettings?.telegramAlertEvents?.ladderMilestoneReached !== false
          ) {
            TelegramAlertService.notifyRRMilestone(user, trade, {
              multipleR: stepTargetR,
              rrLabel: `1:${stepTargetR}`,
              currentLtp: metric.currentLtp,
              floatingNetPnL: metric.floatingNetPnL,
              currentR: metric.unrealizedR ?? stepTargetR,
              entryPrice: metric.entryPrice,
              stopLoss: metric.stopLoss ?? undefined,
              initialStopLoss: metric.initialStopLoss ?? undefined,
              autoExecuteArmed: false,
              stepName: step.name,
            }).catch((err: any) => console.warn(`[LiveExecutionWorker] Target notification failed for ${metric.symbol}:`, err.message));
          }
          continue;
        }

        // Execute on exchange server-side
        // ATOMIC MONGODB CLAIM: guarantees exactly one execution across all cluster nodes/restarts
        const claimKeys = [stepKey, canonicalName, step.name, triggerKey];
        if (stepTargetR % 1 === 0) {
          claimKeys.push(rrKey, `1:${Math.round(stepTargetR)}`, `${Math.round(stepTargetR)}R`);
        }
        const claimedTrade = await Trade.findOneAndUpdate(
          {
            _id: trade._id,
            status: 'OPEN',
            executedLadderSteps: { $nin: claimKeys },
          },
          {
            $addToSet: { executedLadderSteps: { $each: claimKeys } },
          },
          { new: true }
        );

        if (!claimedTrade) {
          // Step was already executed or claimed by another worker cycle/tab!
          this.executedMilestones.add(triggerKey);
          continue;
        }

        this.executedMilestones.add(triggerKey);
        for (const k of claimKeys) tradeExecutedSteps.add(k);
        console.log(`[LiveExecutionWorker] Executing ${step.name} server-side for trade ${tradeId} (${metric.symbol})...`);

        const isMt5 = Mt5CommandService.isMt5Trade(trade, trade.accountId);
        const ticket = isMt5 ? Mt5CommandService.extractTicket(trade) : null;

        // 1. Partial or Full Exit via universal execution pipeline with institutional microstructure protections
        if (step.plannedExitQty > 0) {
          await ExecutionPipelineService.execute({
            userId: user._id.toString(),
            accountId: trade.accountId,
            tradeId: tradeId,
            action: 'EXIT_POSITION',
            executeBroker: true,
            isAutomated: true,
            institutionalRules: {
              executionAlgorithm: rules.executionAlgorithm,
              maxSlippagePercent: rules.maxSlippagePercent,
              maxSlippagePoints: rules.maxSlippagePoints,
              spreadSurgeProtectionEnabled: rules.spreadSurgeProtectionEnabled,
              spreadSurgeMultiplier: rules.spreadSurgeMultiplier,
              antiLoopProtectionEnabled: rules.antiLoopProtectionEnabled,
              openingBellFreezeEnabled: rules.openingBellFreezeEnabled,
              openingBellFreezeMinutes: rules.openingBellFreezeMinutes,
              currentLtp: metric.currentLtp,
              targetPrice: step.targetPrice,
            },
            payload: {
              quantity: step.plannedExitQty,
              direction: metric.direction,
              exitReason: `Auto-Executed ${step.name}`,
            },
          });
        }

        // 2. Trailing SL modification via universal execution pipeline
        // Enforce strict favorable-only trailing invariant: only trail if new SL tightens risk!
        const currentSl = trade.risk?.currentStopLoss;
        const suggestedSl = step.suggestedStopLoss;
        const isLong = metric.direction === 'LONG';
        const isSlFavorable =
          suggestedSl &&
          suggestedSl > 0 &&
          (!currentSl || (isLong ? suggestedSl > currentSl : suggestedSl < currentSl));

        if (isSlFavorable) {
          await ExecutionPipelineService.execute({
            userId: user._id.toString(),
            accountId: trade.accountId,
            tradeId: tradeId,
            action: 'MODIFY_STOP_LOSS',
            executeBroker: true,
            isAutomated: true,
            payload: {
              stopPrice: suggestedSl,
            },
          }).catch((slErr: any) => console.warn(`[LiveExecutionWorker] SL trailing failed for ${metric.symbol}:`, slErr.message));
        }

        // 3. For MT5, if runner mode is active, clear Take Profit to 0 so runner runs uncapped
        const isBecomingRunner =
          rules.targetMode === 'T1_FREE_RUNNER' ||
          (Boolean(rules.t3?.isFreeRunner) && (step.targetIndex >= 2 || !rules.t2?.enabled));

        if (isMt5 && ticket && isBecomingRunner) {
          await Mt5CommandService.queueModifyTp({
            userId: user._id.toString(),
            accountId: trade.accountId?.toString(),
            tradeId: tradeId,
            ticket,
            takeProfit: 0,
          }).catch((err: any) => console.warn(`[LiveExecutionWorker] Failed to clear MT5 TP:`, err.message));
        }

        // 4. Telegram alert for auto-execution with RR Realized
        if (
          watcherSettings?.telegramAlertsEnabled &&
          watcherSettings?.telegramBotToken &&
          watcherSettings?.telegramChatId &&
          watcherSettings?.telegramAlertEvents?.ladderMilestoneReached !== false
        ) {
          TelegramAlertService.notifyRRMilestone(user, trade, {
            multipleR: stepTargetR,
            rrLabel: `1:${stepTargetR}`,
            currentLtp: metric.currentLtp,
            floatingNetPnL: metric.floatingNetPnL,
            currentR: metric.unrealizedR ?? stepTargetR,
            entryPrice: metric.entryPrice,
            stopLoss: metric.stopLoss ?? undefined,
            initialStopLoss: metric.initialStopLoss ?? undefined,
            autoExecuteArmed: true,
            actionTaken: `Auto-Exited ${step.plannedExitQty} units & Trailed SL`,
            stepName: step.name,
            executedQty: step.plannedExitQty,
            newStopLoss: isSlFavorable ? suggestedSl : undefined,
          }).catch((err: any) => console.warn(`[LiveExecutionWorker] Auto alert failed for ${metric.symbol}:`, err.message));
        }
      }
    }

    // 4B. Real-time RR Milestone Alerts for every RR (1:1, 1:2, 1:3, 1:4...) whether auto-execution is armed or not.
    // If price jumps across multiple R levels in a single tick, claim all crossed milestones atomically
    // and dispatch only ONE Telegram alert for the highest newly-reached milestone (no burst spam).
    if (effectiveR >= 1.0) {
      const maxRR = Math.min(20, Math.floor(effectiveR));
      let highestNewMilestoneR: number | null = null;
      for (let r = 1; r <= maxRR; r++) {
        const rrKey = `rr:${r}`;
        const rrTriggerKey = `ladder:${tradeId}:${rrKey}`;

        if (this.executedMilestones.has(rrTriggerKey)) continue;

        if (
          tradeExecutedSteps.has(rrKey) ||
          tradeExecutedSteps.has(`1:${r}`) ||
          tradeExecutedSteps.has(`${r}R`) ||
          tradeExecutedSteps.has(rrTriggerKey)
        ) {
          this.executedMilestones.add(rrTriggerKey);
          continue;
        }

        // Atomically claim in database to prevent duplicates across reloads/workers
        const claimKeys = [rrKey, `1:${r}`, `${r}R`, rrTriggerKey];
        const claimedTrade = await Trade.findOneAndUpdate(
          {
            _id: trade._id,
            status: 'OPEN',
            executedLadderSteps: { $nin: claimKeys },
          },
          {
            $addToSet: { executedLadderSteps: { $each: claimKeys } },
          },
          { new: true }
        );

        if (!claimedTrade) {
          this.executedMilestones.add(rrTriggerKey);
          continue;
        }

        this.executedMilestones.add(rrTriggerKey);
        for (const k of claimKeys) tradeExecutedSteps.add(k);
        highestNewMilestoneR = r;
      }

      // Dispatch a single RR Milestone notification for the highest newly-reached level
      if (
        highestNewMilestoneR !== null &&
        watcherSettings?.telegramAlertsEnabled &&
        watcherSettings?.telegramBotToken &&
        watcherSettings?.telegramChatId &&
        watcherSettings?.telegramAlertEvents?.ladderMilestoneReached !== false
      ) {
        const r = highestNewMilestoneR;
        TelegramAlertService.notifyRRMilestone(user, trade, {
          multipleR: r,
          rrLabel: `1:${r}`,
          currentLtp: metric.currentLtp,
          floatingNetPnL: metric.floatingNetPnL,
          currentR: metric.unrealizedR ?? r,
          entryPrice: metric.entryPrice,
          stopLoss: metric.stopLoss ?? undefined,
          initialStopLoss: metric.initialStopLoss ?? undefined,
          autoExecuteArmed: effectiveAutoExecute,
        }).catch((err: any) => console.warn(`[LiveExecutionWorker] Failed to dispatch ${r}R milestone alert:`, err.message));
      }
    }

    // 4C. Feature #1: Continuous Dynamic Trailing SL & Standalone Auto-Breakeven
    if (
      effectiveAutoExecute &&
      (watcherSettings.autoBreakevenEnabled || watcherSettings.dynamicTrailingEnabled) &&
      currentR > 0
    ) {
      const trailEval = evaluateDynamicTrailingStop({
        direction: metric.direction,
        entryPrice: metric.entryPrice,
        currentLtp: metric.currentLtp,
        peakPrice: (metric as any).peakFavorablePrice,
        initialStopLoss: metric.initialStopLoss ?? undefined,
        currentStopLoss: trade.risk?.currentStopLoss ?? metric.stopLoss ?? undefined,
        currentR,
        peakR,
        tickSize: metric.tickSize,
        beCushionTicks: watcherSettings.beCushionTicks,
        autoBreakevenEnabled: watcherSettings.autoBreakevenEnabled,
        autoBreakevenTriggerR: watcherSettings.autoBreakevenTriggerR,
        dynamicTrailingEnabled: watcherSettings.dynamicTrailingEnabled,
        dynamicTriggerR: watcherSettings.dynamicTriggerR,
        dynamicTrailType: watcherSettings.dynamicTrailType,
        dynamicStepR: watcherSettings.dynamicStepR,
        dynamicTrailPoints: watcherSettings.dynamicTrailPoints,
      });

      if (trailEval.shouldModifySl && trailEval.newStopLoss) {
        const trailKey = `dyn_trail:${tradeId}:${trailEval.newStopLoss}`;
        if (!this.executedMilestones.has(trailKey)) {
          this.executedMilestones.add(trailKey);
          await SemiAutoApprovalService.executeOrQueue({
            user,
            accountId: trade.accountId,
            accountName: account?.name,
            tradeId,
            symbol: metric.symbol,
            direction: metric.direction,
            category: trailEval.triggerType === 'AUTO_BREAKEVEN' ? 'AUTO_BREAKEVEN' : 'DYNAMIC_TRAIL',
            pipelineAction: 'MODIFY_STOP_LOSS',
            summary: `${trailEval.triggerType === 'AUTO_BREAKEVEN' ? 'Auto-BE' : 'Dynamic Trail'} on ${metric.symbol}: SL -> ${trailEval.newStopLoss}`,
            reason: trailEval.reason || 'Dynamic stop-loss trail',
            dedupKey: trailKey,
            payload: { stopPrice: trailEval.newStopLoss, direction: metric.direction },
            mode: confirmMode,
            countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
            ltp: metric.currentLtp,
            oldStopLoss: trade.risk?.currentStopLoss,
            newStopLoss: trailEval.newStopLoss,
          });
        }
      }
    }

    // 4D. Feature #6: Automatic Risk-Free Scale-In / Pyramiding (adds tranche ONLY when combined risk stays <= 0R)
    if (effectiveAutoExecute && watcherSettings.scaleInEnabled && currentR > 0) {
      const scaleKey = `scale_in:${tradeId}`;
      if (!this.executedMilestones.has(scaleKey) && !tradeExecutedSteps.has(scaleKey)) {
        const scaleEval = evaluateRiskFreeScaleIn({
          direction: metric.direction,
          entryPrice: metric.entryPrice,
          currentLtp: metric.currentLtp,
          currentStopLoss: trade.risk?.currentStopLoss ?? metric.stopLoss ?? undefined,
          existingQuantity: metric.quantity,
          lotSize: metric.lotSize,
          tickSize: metric.tickSize,
          currentR,
          scaleInTriggerR: watcherSettings.scaleInTriggerR,
          scaleInSizePercent: watcherSettings.scaleInSizePercent,
          scaleInCondition: watcherSettings.scaleInCondition,
          t1Executed: tradeExecutedSteps.has('step1') || tradeExecutedSteps.has('T1'),
        });

        if (scaleEval.shouldScaleIn && scaleEval.addQuantity && scaleEval.combinedBreakevenSl) {
          const claimedScale = await Trade.findOneAndUpdate(
            { _id: trade._id, status: 'OPEN', executedLadderSteps: { $ne: scaleKey } },
            { $addToSet: { executedLadderSteps: scaleKey } },
            { new: true }
          );
          if (claimedScale) {
            this.executedMilestones.add(scaleKey);
            const scaleRes = await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'RISK_FREE_SCALE_IN',
              pipelineAction: 'PLACE_ORDER',
              summary: `Risk-Free Pyramid Scale-In: +${scaleEval.addQuantity} ${metric.symbol} (Combined SL -> ${scaleEval.combinedBreakevenSl})`,
              reason: scaleEval.reason || 'Risk-free scale-in triggered',
              dedupKey: scaleKey,
              payload: {
                symbol: metric.symbol,
                direction: metric.direction,
                quantity: scaleEval.addQuantity,
                stopPrice: scaleEval.combinedBreakevenSl,
                reason: scaleEval.reason,
              },
              mode: confirmMode,
              countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
              ltp: metric.currentLtp,
              newStopLoss: scaleEval.combinedBreakevenSl,
            });

            if (scaleRes.executedImmediately) {
              // Ratchet existing trade SL to combined breakeven so total net risk stays <= 0R
              await ExecutionPipelineService.execute({
                userId: user._id.toString(),
                accountId: trade.accountId,
                tradeId,
                action: 'MODIFY_STOP_LOSS',
                executeBroker: true,
                isAutomated: true,
                payload: { stopPrice: scaleEval.combinedBreakevenSl, direction: metric.direction },
              }).catch(() => {});
            }
          }
        }
      }
    }

    // 5. Macro News Event Shield: Configurable Prop News Blackout Policy (Feature #5)
    const cleanSym = (metric.symbol || trade.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const isGoldOrForex =
      cleanSym.includes('XAU') ||
      cleanSym.includes('GOLD') ||
      cleanSym.includes('USD') ||
      cleanSym.includes('EUR') ||
      cleanSym.includes('GBP') ||
      cleanSym.includes('JPY') ||
      cleanSym.includes('US30') ||
      cleanSym.includes('NAS');

    if (isGoldOrForex) {
      try {
        const blackoutMins = Math.max(1, watcherSettings.newsBlackoutMinutesBefore ?? 3);
        const upcomingNews = await EconomicCalendarService.getUpcomingGoldNews(new Date(), 1);
        const imminentEvent = upcomingNews.find(
          (e) => e.minutesUntil <= blackoutMins && e.minutesUntil >= 0 && (e.impact === 'HIGH' || e.isGoldMover)
        );

        if (imminentEvent) {
          const policy = watcherSettings.newsBlackoutPolicy || 'LOCK_BE_IF_GREEN';
          const currentR = metric.unrealizedR ?? 0;
          const entryPrice = Number(
            trade.simpleExecution?.entryPrice ??
            trade.calculated?.averageEntryPrice ??
            trade.entryPrice ??
            0
          );
          const shieldKey = `news_shield:${policy}:${tradeId}:${imminentEvent.id}`;

          if (effectiveAutoExecute && policy === 'AUTO_FLATTEN_BEFORE_NEWS' && !this.executedMilestones.has(shieldKey)) {
            this.executedMilestones.add(shieldKey);
            await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'NEWS_BLACKOUT',
              pipelineAction: 'EXIT_POSITION',
              summary: `Prop News Blackout Auto-Flatten: Close ${metric.quantity} ${metric.symbol} before ${imminentEvent.title}`,
              reason: `High-impact ${imminentEvent.title} in ${imminentEvent.minutesUntil}m (policy: AUTO_FLATTEN_BEFORE_NEWS).`,
              dedupKey: shieldKey,
              payload: {
                quantity: metric.quantity,
                direction: metric.direction,
                exitReason: `Pre-News Auto-Flatten (${imminentEvent.title})`,
              },
              mode: confirmMode,
              countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
              ltp: metric.currentLtp,
            });
          } else if (effectiveAutoExecute && policy === 'PARTIAL_50_AND_BE' && currentR >= 0.4 && entryPrice > 0 && !this.executedMilestones.has(shieldKey)) {
            this.executedMilestones.add(shieldKey);
            const halfQty = Math.max(metric.lotSize || 0.01, Number((metric.quantity * 0.5).toFixed(2)));
            const tick = trade.tickSize || 0.1;
            const bePrice = metric.direction === 'LONG' ? entryPrice + tick * 2 : entryPrice - tick * 2;
            await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'NEWS_BLACKOUT',
              pipelineAction: 'EXIT_POSITION',
              summary: `Pre-News 50% Partial + BE Lock on ${metric.symbol} before ${imminentEvent.title}`,
              reason: `High-impact ${imminentEvent.title} in ${imminentEvent.minutesUntil}m at +${currentR.toFixed(2)}R.`,
              dedupKey: shieldKey,
              payload: {
                quantity: halfQty,
                direction: metric.direction,
                exitReason: `Pre-News 50% Partial (${imminentEvent.title})`,
              },
              mode: confirmMode,
              countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
              ltp: metric.currentLtp,
            });
            await ExecutionPipelineService.execute({
              userId: user._id.toString(),
              accountId: trade.accountId,
              tradeId,
              action: 'MODIFY_STOP_LOSS',
              executeBroker: true,
              isAutomated: true,
              payload: { stopPrice: bePrice, direction: metric.direction },
            }).catch(() => {});
          } else if (currentR >= 0.8 && entryPrice > 0) {
            const tick = trade.tickSize || 0.1;
            const bePrice = metric.direction === 'LONG' ? entryPrice + tick * 2 : entryPrice - tick * 2;
            const currentSl = trade.risk?.currentStopLoss;
            const isAlreadyBe =
              currentSl &&
              (metric.direction === 'LONG' ? currentSl >= bePrice : currentSl <= bePrice);

            const beShieldKey = `news_shield_be:${tradeId}:${imminentEvent.id}`;
            if (!this.executedMilestones.has(beShieldKey)) {
              this.executedMilestones.add(beShieldKey);

              if (!isAlreadyBe) {
                await SemiAutoApprovalService.executeOrQueue({
                  user,
                  accountId: trade.accountId,
                  accountName: account?.name,
                  tradeId,
                  symbol: metric.symbol,
                  direction: metric.direction,
                  category: 'NEWS_BLACKOUT',
                  pipelineAction: 'MODIFY_STOP_LOSS',
                  summary: `Macro News BE Lock on ${metric.symbol} -> SL ${bePrice}`,
                  reason: `${imminentEvent.title} in ${imminentEvent.minutesUntil}m at +${currentR.toFixed(2)}R.`,
                  dedupKey: beShieldKey,
                  payload: { stopPrice: bePrice, direction: metric.direction },
                  mode: confirmMode,
                  countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
                  ltp: metric.currentLtp,
                  oldStopLoss: currentSl,
                  newStopLoss: bePrice,
                });
              }

              if (
                watcherSettings?.telegramAlertsEnabled &&
                watcherSettings?.telegramBotToken &&
                watcherSettings?.telegramChatId
              ) {
                TelegramAlertService.sendAlert({
                  botToken: watcherSettings.telegramBotToken,
                  chatId: watcherSettings.telegramChatId,
                  title: `🛡️ Macro News Shield: ${imminentEvent.title}`,
                  body: `High-impact catalyst releasing in ${imminentEvent.minutesUntil}m! Position is at +${currentR.toFixed(2)}R. Auto-locked Stop Loss to breakeven (${bePrice}) to defend open profit against news volatility.`,
                  severity: 'INFO',
                  buttons: [
                    [
                      { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
                      { text: '🚨 Flatten Now', callback_data: 'confirm_panic' },
                    ],
                  ],
                }).catch(() => {});
              }
            }
          } else {
            const warnKey = `news_shield_warn:${tradeId}:${imminentEvent.id}`;
            if (!this.executedMilestones.has(warnKey)) {
              this.executedMilestones.add(warnKey);

              if (
                watcherSettings?.telegramAlertsEnabled &&
                watcherSettings?.telegramBotToken &&
                watcherSettings?.telegramChatId
              ) {
                TelegramAlertService.sendAlert({
                  botToken: watcherSettings.telegramBotToken,
                  chatId: watcherSettings.telegramChatId,
                  title: `🚨 Macro News Blackout: ${imminentEvent.title}`,
                  body: `High-impact catalyst releasing in ${imminentEvent.minutesUntil}m! Active position is at ${currentR >= 0 ? `+${currentR.toFixed(2)}R` : `${currentR.toFixed(2)}R`} (< 0.8R buffer). High volatility and spread expansion expected. Consider closing or locking breakeven.`,
                  severity: 'WARNING',
                  buttons: [
                    [
                      { text: '🛡️ Lock Breakeven Now', callback_data: 'cmd_lock_be_all' },
                      { text: '🚨 Panic Flatten All', callback_data: 'confirm_panic' },
                    ],
                    [
                      { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
                    ],
                  ],
                }).catch(() => {});
              }
            }
          }
        }
      } catch (newsErr: any) {
        console.warn(`[LiveExecutionWorker] News shield check error for ${metric.symbol}:`, newsErr.message);
      }

      // 5B. Feature #5: Friday Weekend Gap Protection Auto-Flatten
      if (effectiveAutoExecute && watcherSettings.weekendGapShieldEnabled) {
        const wkEval = evaluateWeekendGapShield(new Date(), watcherSettings.weekendFlattenMinutesBeforeClose ?? 15);
        if (wkEval.shouldFlatten) {
          const wkKey = `weekend_shield:${tradeId}:${new Date().toISOString().slice(0, 10)}`;
          if (!this.executedMilestones.has(wkKey)) {
            this.executedMilestones.add(wkKey);
            await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'WEEKEND_SHIELD',
              pipelineAction: 'EXIT_POSITION',
              summary: `Weekend Gap Shield Flatten: Close ${metric.quantity} ${metric.symbol}`,
              reason: wkEval.reason || 'Friday weekly close shield',
              dedupKey: wkKey,
              payload: {
                quantity: metric.quantity,
                direction: metric.direction,
                exitReason: wkEval.reason || 'Weekend Gap Shield',
              },
              mode: confirmMode,
              countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
              ltp: metric.currentLtp,
            });
          }
        }
      }
    }

    // 6. Stagnation Time-Stop Auto-Exit (Any Symbol) + Gold Stagnation Reminder (Feature #5)
    const entryTimeMs = trade.entryTime ? new Date(trade.entryTime).getTime() : 0;
    if (entryTimeMs > 0 && trade.status === 'OPEN') {
      const ageMins = Math.round((Date.now() - entryTimeMs) / 60000);
      if (effectiveAutoExecute && watcherSettings.stagnationAutoExitEnabled) {
        const stagEval = evaluateStagnationTimeStop({
          ageMinutes: ageMins,
          currentR,
          peakR,
          stagnationMinutes: watcherSettings.stagnationMinutes,
          stagnationMaxMoveR: watcherSettings.stagnationMaxMoveR,
        });
        if (stagEval.shouldExit) {
          const stagAutoKey = `stagnation_auto:${tradeId}`;
          if (!this.executedMilestones.has(stagAutoKey)) {
            this.executedMilestones.add(stagAutoKey);
            await SemiAutoApprovalService.executeOrQueue({
              user,
              accountId: trade.accountId,
              accountName: account?.name,
              tradeId,
              symbol: metric.symbol,
              direction: metric.direction,
              category: 'STAGNATION_EXIT',
              pipelineAction: 'EXIT_POSITION',
              summary: `Stagnation Time-Stop Exit: Close ${metric.quantity} ${metric.symbol} (${ageMins}m flat)`,
              reason: stagEval.reason || 'Stagnation time-stop',
              dedupKey: stagAutoKey,
              payload: {
                quantity: metric.quantity,
                direction: metric.direction,
                exitReason: stagEval.reason || 'Stagnation Time-Stop Auto-Exit',
              },
              mode: confirmMode,
              countdownAbortSeconds: watcherSettings.countdownAbortSeconds,
              ltp: metric.currentLtp,
            });
          }
        }
      }

      const isGold = (metric.symbol || '').includes('XAU') || metric.symbol === 'GOLD';
      if (isGold) {
        const pipDist = Math.abs(metric.currentLtp - metric.entryPrice) / 0.10;
        if (ageMins >= 45 && pipDist <= 8.0) {
          const stagKey = `stagnation:${tradeId}`;
          if (!this.executedMilestones.has(stagKey)) {
            this.executedMilestones.add(stagKey);
            TelegramAlertService.sendStagnationReminder(user, trade, metric, ageMins, pipDist).catch(() => {});
          }
        }
      }
    }
  }
}

