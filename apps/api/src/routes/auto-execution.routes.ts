import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { validateObjectIdParam } from '../middleware/validate.js';
import { Trade, TradingAccount, User } from '../db/models/index.js';
import { AutoExecutionAuditService } from '../services/auto-execution-audit.service.js';
import { AdaptiveSlService } from '../services/adaptive-sl.service.js';
import { AutoExecutionIntelligenceService } from '../services/auto-execution-intelligence.service.js';
import { OhlcVaultService } from '../services/market-data/ohlc-vault.service.js';
import { MarketDataService } from '../services/market-data/market-data.service.js';
import { AutoExecutionAiAdvisorService } from '../services/auto-execution-ai-advisor.service.js';
import { SemiAutoApprovalService } from '../services/semi-auto-approval.service.js';
import { WebhookAutoEntryService } from '../services/webhook-auto-entry.service.js';
import { config } from '../config.js';

export const autoExecutionRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // Public secret-authenticated TradingView Guarded Auto-Entry Webhook (no JWT required)
  app.post('/webhook/:secret', async (req: any, reply) => {
    try {
      const result = await WebhookAutoEntryService.handleIncomingWebhook(
        req.params.secret,
        req.body || {}
      );
      return reply.status(result.blocked ? 422 : 200).send({
        success: result.accepted,
        data: result,
      });
    } catch (err: any) {
      if (err?.message === 'INVALID_WEBHOOK_SECRET') {
        return reply.status(401).send({
          success: false,
          error: { code: 'INVALID_WEBHOOK_SECRET', message: 'Invalid TradingView webhook secret.' },
        });
      }
      return reply.status(400).send({
        success: false,
        error: { code: 'WEBHOOK_EXECUTION_ERROR', message: err?.message || 'Webhook execution failed.' },
      });
    }
  });

  // Authenticated management routes
  app.register(async (authed) => {
    authed.addHook('preHandler', requireAuth);

    // Feature #4: Get per-account auto-execution profile override
    authed.get(
      '/account-profile/:accountId',
      { preHandler: [validateObjectIdParam('accountId')] },
      async (req: any, reply) => {
        const account = await TradingAccount.findOne({
          _id: req.params.accountId,
          userId: req.user!.id,
        })
          .select('name broker baseCurrency accountType autoExecutionProfile')
          .lean();

        if (!account) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }

        return reply.send({
          success: true,
          data: {
            accountId: account._id.toString(),
            accountName: account.name,
            baseCurrency: account.baseCurrency,
            profile: account.autoExecutionProfile || { enabled: false },
          },
        });
      }
    );

    // Feature #4: Update per-account auto-execution profile override
    authed.put(
      '/account-profile/:accountId',
      { preHandler: [validateObjectIdParam('accountId')] },
      async (req: any, reply) => {
        const body = req.body || {};
        const allowedKeys = [
          'enabled',
          'defaultAutoExecute',
          't1MultipleR',
          't1ExitRatio',
          't1TrailingAction',
          't1TrailPoints',
          'beCushionTicks',
          't2Enabled',
          't2MultipleR',
          't2ExitRatio',
          't2TrailingAction',
          't2TrailPoints',
          'isFreeRunner',
          't3MultipleR',
          'autoBreakevenEnabled',
          'autoBreakevenTriggerR',
          'appliedScenarioName',
          'appliedAt',
          'dynamicTrailingEnabled',
          'dynamicTriggerR',
          'dynamicTrailType',
          'dynamicStepR',
          'dynamicTrailPoints',
          'givebackAutoExitEnabled',
          'givebackMinPeakR',
          'givebackMaxPercent',
          'equityKillSwitchEnabled',
          'dailyLossAutoFlattenPercent',
          'dailyProfitTargetLockEnabled',
          'dailyProfitTargetAmount',
          'dailyProfitTargetR',
          'dailyProfitTargetAction',
          'nakedSlAutoRescueEnabled',
          'nakedSlRunIndependently',
          'nakedSlMode',
          'nakedSlGraceSeconds',
          'nakedSlRiskPercent',
          'nakedSlDefaultPoints',
          'nakedSlAtrMultiplier',
          'nakedSlAtrTimeframe',
          'nakedSlMaePercentile',
          'nakedSlMinPoints',
          'nakedSlMaxPoints',
          'newsBlackoutPolicy',
          'newsBlackoutMinutesBefore',
          'weekendGapShieldEnabled',
          'weekendFlattenMinutesBeforeClose',
          'stagnationAutoExitEnabled',
          'stagnationMinutes',
          'stagnationMaxMoveR',
          'scaleInEnabled',
          'scaleInTriggerR',
          'scaleInSizePercent',
          'scaleInCondition',
          'executionConfirmationMode',
          'countdownAbortSeconds',
          'limitFallbackToMarketSeconds',
          'misSquareOffEnabled',
          'misSquareOffTime',
        ];

        const sanitized: Record<string, any> = { enabled: Boolean(body.enabled) };
        for (const k of allowedKeys) {
          if (k === 'enabled') continue;
          if (body[k] !== undefined && body[k] !== null && body[k] !== '') {
            sanitized[k] = body[k];
          }
        }

        // Preserve any existing per-symbol overrides on this account
        const existingAcc = await TradingAccount.findOne({
          _id: req.params.accountId,
          userId: req.user!.id,
        })
          .select('autoExecutionProfile.symbolProfiles')
          .lean();

        if (!existingAcc) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }

        if (existingAcc.autoExecutionProfile?.symbolProfiles) {
          sanitized.symbolProfiles = existingAcc.autoExecutionProfile.symbolProfiles;
        }

        const updated = await TradingAccount.findOneAndUpdate(
          { _id: req.params.accountId, userId: req.user!.id },
          { $set: { autoExecutionProfile: sanitized } },
          { new: true }
        )
          .select('name baseCurrency autoExecutionProfile')
          .lean();

        if (!updated) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }

        return reply.send({
          success: true,
          data: {
            accountId: updated._id.toString(),
            accountName: updated.name,
            baseCurrency: updated.baseCurrency,
            profile: updated.autoExecutionProfile,
          },
        });
      }
    );

    // Per-Symbol Auto-Execution Profiles (Global OR Account-Specific)
    authed.get('/symbol-profiles', async (req: any, reply) => {
      const accountId = req.query?.accountId ? String(req.query.accountId) : '';
      if (accountId && accountId !== 'ALL' && accountId !== 'GLOBAL') {
        const account = await TradingAccount.findOne({
          _id: accountId,
          userId: req.user!.id,
        })
          .select('name baseCurrency autoExecutionProfile')
          .lean();
        if (!account) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }
        return reply.send({
          success: true,
          data: {
            scope: accountId,
            profiles: account.autoExecutionProfile?.symbolProfiles || {},
          },
        });
      }

      const user = await User.findById(req.user!.id)
        .select('liveWatcherSettings.symbolProfiles')
        .lean();
      return reply.send({
        success: true,
        data: {
          scope: 'GLOBAL',
          profiles: user?.liveWatcherSettings?.symbolProfiles || {},
        },
      });
    });

    authed.put('/symbol-profiles/:symbol', async (req: any, reply) => {
      const rawSym = String(req.params.symbol || '');
      const symKey = AutoExecutionAuditService.normalizeSymbolKey(rawSym);
      if (!symKey) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_SYMBOL', message: 'Valid symbol is required.' },
        });
      }

      const body = req.body || {};
      const accountId = body.accountId ? String(body.accountId) : '';
      const src = body.profile || body;

      const allowedSymbolKeys = [
        'enabled',
        'defaultAutoExecute',
        'defaultTargetMode',
        't1MultipleR',
        't1ExitRatio',
        't1TrailingAction',
        't1TrailPoints',
        'beCushionTicks',
        't2Enabled',
        't2MultipleR',
        't2ExitRatio',
        't2TrailingAction',
        't2TrailPoints',
        'isFreeRunner',
        't3MultipleR',
        'autoBreakevenEnabled',
        'autoBreakevenTriggerR',
        'dynamicTrailingEnabled',
        'dynamicTriggerR',
        'dynamicTrailType',
        'dynamicStepR',
        'dynamicTrailPoints',
        'givebackAutoExitEnabled',
        'givebackMinPeakR',
        'givebackMaxPercent',
        'stagnationAutoExitEnabled',
        'stagnationMinutes',
        'stagnationMaxMoveR',
        'nakedSlAutoRescueEnabled',
        'nakedSlRunIndependently',
        'nakedSlMode',
        'nakedSlGraceSeconds',
        'nakedSlRiskPercent',
        'nakedSlDefaultPoints',
        'nakedSlAtrMultiplier',
        'nakedSlAtrTimeframe',
        'nakedSlMaePercentile',
        'nakedSlMinPoints',
        'nakedSlMaxPoints',
        'appliedScenarioName',
        'appliedAt',
      ];

      const sanitized: Record<string, any> = {
        symbol: symKey,
        enabled: src.enabled !== undefined ? Boolean(src.enabled) : true,
      };
      for (const k of allowedSymbolKeys) {
        if (k === 'enabled') continue;
        if (src[k] !== undefined && src[k] !== null && src[k] !== '') {
          sanitized[k] = src[k];
        }
      }

      if (accountId && accountId !== 'ALL' && accountId !== 'GLOBAL') {
        const account = await TradingAccount.findOne({
          _id: accountId,
          userId: req.user!.id,
        }).lean();
        if (!account) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }
        const existingProfiles = { ...(account.autoExecutionProfile?.symbolProfiles || {}) };
        existingProfiles[symKey] = sanitized as any;

        const updated = await TradingAccount.findOneAndUpdate(
          { _id: accountId, userId: req.user!.id },
          {
            $set: {
              'autoExecutionProfile.symbolProfiles': existingProfiles,
            },
          },
          { new: true }
        )
          .select('autoExecutionProfile')
          .lean();

        return reply.send({
          success: true,
          data: {
            scope: accountId,
            symbol: symKey,
            profile: sanitized,
            profiles: updated?.autoExecutionProfile?.symbolProfiles || existingProfiles,
          },
        });
      }

      const user = await User.findById(req.user!.id)
        .select('liveWatcherSettings.symbolProfiles')
        .lean();
      const existingProfiles = { ...((user?.liveWatcherSettings?.symbolProfiles as any) || {}) };
      existingProfiles[symKey] = sanitized;

      await User.findByIdAndUpdate(req.user!.id, {
        $set: { 'liveWatcherSettings.symbolProfiles': existingProfiles },
      });

      return reply.send({
        success: true,
        data: {
          scope: 'GLOBAL',
          symbol: symKey,
          profile: sanitized,
          profiles: existingProfiles,
        },
      });
    });

    authed.delete('/symbol-profiles/:symbol', async (req: any, reply) => {
      const symKey = AutoExecutionAuditService.normalizeSymbolKey(String(req.params.symbol || ''));
      const accountId = req.query?.accountId ? String(req.query.accountId) : '';
      if (!symKey) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_SYMBOL', message: 'Valid symbol is required.' },
        });
      }

      if (accountId && accountId !== 'ALL' && accountId !== 'GLOBAL') {
        const account = await TradingAccount.findOne({
          _id: accountId,
          userId: req.user!.id,
        }).lean();
        if (!account) {
          return reply.status(404).send({
            success: false,
            error: { code: 'NOT_FOUND', message: 'Account not found.' },
          });
        }
        const existingProfiles = { ...(account.autoExecutionProfile?.symbolProfiles || {}) };
        delete existingProfiles[symKey];
        await TradingAccount.findOneAndUpdate(
          { _id: accountId, userId: req.user!.id },
          { $set: { 'autoExecutionProfile.symbolProfiles': existingProfiles } }
        );
        return reply.send({ success: true, data: { scope: accountId, symbol: symKey, profiles: existingProfiles } });
      }

      const user = await User.findById(req.user!.id)
        .select('liveWatcherSettings.symbolProfiles')
        .lean();
      const existingProfiles = { ...((user?.liveWatcherSettings?.symbolProfiles as any) || {}) };
      delete existingProfiles[symKey];
      await User.findByIdAndUpdate(req.user!.id, {
        $set: { 'liveWatcherSettings.symbolProfiles': existingProfiles },
      });
      return reply.send({ success: true, data: { scope: 'GLOBAL', symbol: symKey, profiles: existingProfiles } });
    });

    // Live Preview of Instrument-Wise & Data-Adaptive Auto-SL calculation
    authed.get('/adaptive-sl-preview', async (req: any, reply) => {
      const symbol = String(req.query?.symbol || '').trim();
      if (!symbol) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_SYMBOL', message: 'symbol query parameter is required.' },
        });
      }
      const q = req.query || {};
      const parseNum = (v: any) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
      const preview = await AdaptiveSlService.getPreview({
        userId: req.user!.id,
        symbol,
        accountId: q.accountId ? String(q.accountId) : undefined,
        modeOverride: q.mode ? (String(q.mode) as any) : undefined,
        atrMultiplierOverride: parseNum(q.atrMultiplier),
        atrTimeframeOverride: q.atrTimeframe === '15m' ? '15m' : q.atrTimeframe === '5m' ? '5m' : undefined,
        maePercentileOverride: parseNum(q.maePercentile),
        riskPercentOverride: parseNum(q.riskPercent),
        defaultPointsOverride: parseNum(q.defaultPoints),
        minPointsOverride: parseNum(q.minPoints),
        maxPointsOverride: parseNum(q.maxPoints),
      });
      return reply.send({ success: true, data: preview });
    });

    // Feature #8: Paginated Execution Audit Log
    authed.get('/audit-logs', async (req: any, reply) => {
      const { accountId, category, status, page, limit } = req.query || {};
      const data = await AutoExecutionAuditService.listLogs({
        userId: req.user!.id,
        accountId,
        category,
        status,
        page: page ? Number(page) : 1,
        limit: limit ? Number(limit) : 30,
      });
      return reply.send({ success: true, data });
    });

    // Feature #7: List Pending Semi-Auto Approvals
    authed.get('/pending-approvals', async (req: any, reply) => {
      const approvals = await SemiAutoApprovalService.listPending(req.user!.id);
      return reply.send({ success: true, data: { approvals } });
    });

    // Feature #7: Resolve a Pending Semi-Auto Approval (APPROVE | SKIP | CANCEL)
    authed.post(
      '/pending-approvals/:id/resolve',
      { preHandler: [validateObjectIdParam('id')] },
      async (req: any, reply) => {
        const decision = String(req.body?.decision || '').toUpperCase();
        if (!['APPROVE', 'SKIP', 'CANCEL'].includes(decision)) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_DECISION', message: 'Decision must be APPROVE, SKIP, or CANCEL.' },
          });
        }

        try {
          const result = await SemiAutoApprovalService.resolveApproval({
            userId: req.user!.id,
            approvalId: req.params.id,
            decision: decision as 'APPROVE' | 'SKIP' | 'CANCEL',
          });
          return reply.send({ success: true, data: result });
        } catch (err: any) {
          return reply.status(400).send({
            success: false,
            error: { code: 'RESOLVE_ERROR', message: err?.message || 'Unable to resolve approval.' },
          });
        }
      }
    );

    // List distinct traded symbols & counts for symbol-specific simulation / optimization
    authed.get('/symbols', async (req: any, reply) => {
      const { accountId, startDate, endDate } = req.query || {};
      const symbols = await AutoExecutionAuditService.listSimulatedSymbols(req.user!.id, {
        accountId,
        startDate,
        endDate,
      });
      return reply.send({ success: true, data: { symbols } });
    });

    // OHLC Vault Coverage Health for current Rule Simulator scope
    authed.get('/ohlc-coverage', async (req: any, reply) => {
      const { accountId, symbol, startDate, endDate } = req.query || {};
      const stats = await OhlcVaultService.getCoverageStats(req.user!.id, {
        accountId,
        symbol,
        startDate,
        endDate,
      });
      return reply.send({ success: true, data: stats });
    });

    // 1-Click OHLC Vault Backfill (migrates legacy snapshots + fetches missing 1m/5m candles for up to 25 trades)
    authed.post('/ohlc-backfill', async (req: any, reply) => {
      const { accountId, symbol, startDate, endDate, maxFetch } = req.body || {};
      const migration = await OhlcVaultService.migrateLegacySnapshotsToVault(req.user!.id, 80);
      const before = await OhlcVaultService.getCoverageStats(req.user!.id, {
        accountId,
        symbol,
        startDate,
        endDate,
      });

      const limit = Math.min(25, Math.max(1, Number(maxFetch ?? 15)));
      const targets = before.missingTradeIds.slice(0, limit);
      const targetTrades = targets.length
        ? await Trade.find({ _id: { $in: targets }, userId: req.user!.id })
            .sort({ tradeDate: -1 })
            .lean()
        : [];
      let fetchedCount = 0;
      let failedCount = 0;
      let rateLimited = false;
      let rateLimitMessage: string | undefined;
      const deadlineMs = Date.now() + 25_000;

      for (const tr of targetTrades as any[]) {
        if (Date.now() > deadlineMs) break;
        try {
          const entryMs = tr.entryTime ? new Date(tr.entryTime).getTime() : new Date(tr.tradeDate).getTime();
          const exitMs = tr.exitTime ? new Date(tr.exitTime).getTime() : entryMs + 4 * 3600_000;
          const from = new Date(entryMs - 30 * 60_000);
          const to = new Date(exitMs + 60 * 60_000);

          const res1m = await MarketDataService.getCandlesWithFallback({
            trade: tr,
            resolution: '1',
            from,
            to,
            userId: req.user!.id,
            forceRefetch: false,
          });
          if (res1m.ok && res1m.candles.length > 0) {
            fetchedCount += 1;
            continue;
          }
          if (!res1m.ok && res1m.reason === 'RATE_LIMITED') {
            rateLimited = true;
            rateLimitMessage = res1m.message || 'Broker historical data API rate-limited (429). Please retry in a few minutes.';
            failedCount += 1;
            break;
          }
          if (Date.now() > deadlineMs) break;

          const res5m = await MarketDataService.getCandlesWithFallback({
            trade: tr,
            resolution: '5',
            from,
            to,
            userId: req.user!.id,
            forceRefetch: false,
          });
          if (res5m.ok && res5m.candles.length > 0) {
            fetchedCount += 1;
          } else {
            failedCount += 1;
            if (!res5m.ok && res5m.reason === 'RATE_LIMITED') {
              rateLimited = true;
              rateLimitMessage = res5m.message || 'Broker historical data API rate-limited (429). Please retry in a few minutes.';
              break;
            }
          }
        } catch {
          failedCount += 1;
        }
      }

      const after = await OhlcVaultService.getCoverageStats(req.user!.id, {
        accountId,
        symbol,
        startDate,
        endDate,
      });

      return reply.send({
        success: true,
        data: {
          migratedSnapshots: migration.scanned,
          vaultDaysUpdated: migration.daysUpdated,
          fetchedCount,
          failedCount,
          rateLimited,
          rateLimitMessage,
          coverage: after,
        },
      });
    });

    // Live Shadow-Test Forward Mode CRUD + Drill-Down + Promote to Live
    authed.get('/shadow-tests', async (req: any, reply) => {
      const handsOffMode = String(req.query?.handsOff ?? 'true').toLowerCase() !== 'false';
      const scorecards = await AutoExecutionIntelligenceService.listShadowTestScorecards(req.user!.id, {
        handsOffMode,
      });
      return reply.send({ success: true, data: { scorecards, handsOffMode } });
    });

    authed.get('/shadow-tests/:id/drilldown', async (req: any, reply) => {
      try {
        const handsOffMode = String(req.query?.handsOff ?? 'true').toLowerCase() !== 'false';
        const res = await AutoExecutionIntelligenceService.getShadowTestDrilldown(
          req.user!.id,
          String(req.params.id),
          { handsOffMode }
        );
        return reply.send({ success: true, data: res });
      } catch (err: any) {
        return reply.status(404).send({
          success: false,
          error: { code: 'SHADOW_NOT_FOUND', message: err?.message || 'Shadow-Test not found.' },
        });
      }
    });

    authed.post('/shadow-tests', async (req: any, reply) => {
      try {
        const body = req.body || {};
        const config = await AutoExecutionIntelligenceService.startShadowTest(req.user!.id, body);
        return reply.send({ success: true, data: { config } });
      } catch (err: any) {
        const code = err?.statusCode === 409 ? 409 : 400;
        return reply.status(code).send({
          success: false,
          error: {
            code: code === 409 ? 'DUPLICATE_SHADOW_TEST' : 'SHADOW_TEST_ERROR',
            message: err?.message || 'Unable to start shadow-test.',
          },
        });
      }
    });

    authed.get('/shadow-tests/candidate-trades', async (req: any, reply) => {
      const symbol = req.query?.symbol ? String(req.query.symbol) : undefined;
      const accountId = req.query?.accountId ? String(req.query.accountId) : undefined;
      const limit = req.query?.limit ? Number(req.query.limit) : 80;
      const trades = await AutoExecutionIntelligenceService.listCandidateClosedTradesForShadow(
        req.user!.id,
        { symbol, accountId, limit }
      );
      return reply.send({ success: true, data: { trades } });
    });

    authed.post('/shadow-tests/attach-trades', async (req: any, reply) => {
      try {
        const res = await AutoExecutionIntelligenceService.attachClosedTradesToShadowTests(
          req.user!.id,
          req.body || {}
        );
        return reply.send({ success: true, data: res });
      } catch (err: any) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'ATTACH_SHADOW_TRADE_ERROR',
            message: err?.message || 'Unable to attach closed trades to shadow-tests.',
          },
        });
      }
    });

    authed.delete('/shadow-tests/attach-trades/:tradeId', async (req: any, reply) => {
      const removedFrom = await AutoExecutionIntelligenceService.detachClosedTradeFromShadowTests(
        req.user!.id,
        String(req.params.tradeId)
      );
      return reply.send({ success: true, data: { removedFrom } });
    });

    authed.post('/shadow-tests/manual-trades', async (req: any, reply) => {
      try {
        const res = await AutoExecutionIntelligenceService.addManualTradeToShadowTests(
          req.user!.id,
          req.body || {}
        );
        return reply.send({ success: true, data: res });
      } catch (err: any) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'MANUAL_SHADOW_TRADE_ERROR',
            message: err?.message || 'Unable to add manual shadow trade.',
          },
        });
      }
    });

    authed.delete('/shadow-tests/manual-trades/:manualTradeId', async (req: any, reply) => {
      const removedFrom = await AutoExecutionIntelligenceService.removeManualTradeFromShadowTests(
        req.user!.id,
        String(req.params.manualTradeId)
      );
      return reply.send({ success: true, data: { removedFrom } });
    });

    authed.delete('/shadow-tests/:id', async (req: any, reply) => {
      await AutoExecutionIntelligenceService.deleteShadowTest(req.user!.id, String(req.params.id));
      return reply.send({ success: true, data: { deleted: true } });
    });

    authed.post('/shadow-tests/:id/promote', async (req: any, reply) => {
      try {
        const res = await AutoExecutionIntelligenceService.promoteShadowTestToLive(
          req.user!.id,
          String(req.params.id)
        );
        return reply.send({ success: true, data: res });
      } catch (err: any) {
        return reply.status(400).send({
          success: false,
          error: { code: 'PROMOTE_ERROR', message: err?.message || 'Unable to promote shadow test.' },
        });
      }
    });

    // Automatic Edge-Decay Check + Optional Telegram Alert
    authed.post('/edge-decay/check', async (req: any, reply) => {
      const body = req.body || {};
      const report = await AutoExecutionIntelligenceService.runEdgeDecayCheck(req.user!.id, {
        lookbackDays: body.lookbackDays,
        sendTelegram: Boolean(body.sendTelegram),
      });
      return reply.send({ success: true, data: report });
    });

    // Quant Risk & Stop-Loss Sensitivity Lab (0.75x - 2.0x SL + Daily Tilt Lock & Loss-Streak Sizing)
    authed.post('/risk-lab', async (req: any, reply) => {
      const report = await AutoExecutionIntelligenceService.runQuantRiskLabForUser(
        req.user!.id,
        req.body || {}
      );
      return reply.send({ success: true, data: report });
    });

    // Combined Multi-Symbol Live Portfolio Simulator (replays armed Symbol -> Account -> Global rules together)
    authed.post('/simulate-portfolio', async (req: any, reply) => {
      const report = await AutoExecutionIntelligenceService.simulateLivePortfolioForUser(
        req.user!.id,
        req.body || {}
      );
      return reply.send({ success: true, data: report });
    });

    // Interactive OHLC Candlestick Replay Data for a single trade in Drill-Down Proof
    authed.get('/trade-replay/:tradeId', async (req: any, reply) => {
      try {
        const handsOff = String(req.query?.handsOff ?? 'true').toLowerCase() !== 'false';
        const data = await AutoExecutionIntelligenceService.getTradeReplayCandles(
          req.user!.id,
          String(req.params.tradeId),
          handsOff
        );
        return reply.send({ success: true, data });
      } catch (err: any) {
        return reply.status(404).send({
          success: false,
          error: { code: 'REPLAY_NOT_FOUND', message: err?.message || 'Trade OHLC candles not found.' },
        });
      }
    });

    // Feature #8: Auto-Execution What-If Simulator on User's Closed Trades (immediate)
    authed.post('/simulate', async (req: any, reply) => {
      const result = await AutoExecutionAuditService.simulateForUser(req.user!.id, req.body || {});
      return reply.send({ success: true, data: result });
    });

    // Live progress-tracked simulation job endpoints
    authed.post('/simulate/start', async (req: any, reply) => {
      const job = AutoExecutionAuditService.startSimulationJob(req.user!.id, req.body || {});
      return reply.status(202).send({ success: true, data: job });
    });

    authed.get('/simulate/jobs/:jobId', async (req: any, reply) => {
      const job = AutoExecutionAuditService.getSimulationJob(req.user!.id, req.params.jobId);
      if (!job) {
        return reply.status(404).send({
          success: false,
          error: { code: 'JOB_NOT_FOUND', message: 'Simulation job not found or expired.' },
        });
      }
      return reply.send({ success: true, data: job });
    });

    // Exhaustive Multi-Scenario Auto-Optimizer (1:1 -> 1:10 RR + all scenario families)
    authed.post('/optimize', async (req: any, reply) => {
      const result = await AutoExecutionAuditService.optimizeForUser(req.user!.id, req.body || {});
      return reply.send({ success: true, data: result });
    });

    authed.post('/optimize/start', async (req: any, reply) => {
      const job = AutoExecutionAuditService.startOptimizationJob(req.user!.id, req.body || {});
      return reply.status(202).send({ success: true, data: job });
    });

    authed.get('/optimize/jobs/:jobId', async (req: any, reply) => {
      const job = AutoExecutionAuditService.getOptimizationJob(req.user!.id, req.params.jobId);
      if (!job) {
        return reply.status(404).send({
          success: false,
          error: { code: 'JOB_NOT_FOUND', message: 'Optimization job not found or expired.' },
        });
      }
      return reply.send({ success: true, data: job });
    });

    // AI Quant Rule Strategist Advisor grounded strictly in exact Decimal.js optimizer metrics
    authed.post('/ai-advisor', async (req: any, reply) => {
      const body = req.body || {};
      const report = await AutoExecutionAiAdvisorService.generateAdvice({
        userId: req.user!.id,
        optimizerInput: body.optimizerInput,
        optimizerResult: body.optimizerResult,
      });
      return reply.send({ success: true, data: report });
    });

    // Feature #9: Generate / Rotate TradingView Guarded Webhook Secret
    authed.post('/webhook-secret/rotate', async (req: any, reply) => {
      const { secret, enabled } = await WebhookAutoEntryService.rotateSecret(req.user!.id);
      const baseUrl = (config.webAppUrl || '').replace(/\/$/, '');
      return reply.send({
        success: true,
        data: {
          secret,
          enabled,
          webhookUrl: `${baseUrl}/api/v1/auto-execution/webhook/${secret}`,
        },
      });
    });
  });
};
