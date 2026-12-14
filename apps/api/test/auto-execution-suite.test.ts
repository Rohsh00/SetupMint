import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import mongoose from 'mongoose';
import { buildApp } from '../src/server.js';
import { connectDatabase } from '../src/db/connection.js';
import {
  User,
  TradingAccount,
  Trade,
  TradeCandleSnapshot,
  AutoExecutionAuditLog,
  PendingExecutionApproval,
} from '../src/db/models/index.js';
import { AutoExecutionAuditService } from '../src/services/auto-execution-audit.service.js';
import { SemiAutoApprovalService } from '../src/services/semi-auto-approval.service.js';
import { ExecutionPipelineService } from '../src/services/execution-pipeline.service.js';

describe('Auto-Execution Suite API & Services Integration', () => {
  let app: any;
  let token = '';
  let userId = '';
  let accountId = '';
  let webhookSecret = '';

  const testEmail = `auto-exec-suite-${Date.now()}@test.local`;

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'AutoExec Suite Tester',
        email: testEmail,
        password: 'TestPassword@123',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    token = regBody.data?.token || regBody.token;
    userId = regBody.data?.user?.id || regBody.user?.id;

    const acc = await TradingAccount.create({
      userId,
      name: 'The5ers AutoExec Test',
      broker: 'THE5ERS',
      accountType: 'PROP_FIRM',
      baseCurrency: 'USD',
      initialBalance: mongoose.Types.Decimal128.fromString('50000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('50000.00'),
      riskRules: { maxDailyLoss: 500, maxRiskPerTradePercent: 1, maxOpenTrades: 3 },
      status: 'ACTIVE',
    });
    accountId = acc._id.toString();

    // Seed a closed trade with stored 5m OHLC candles that spiked to +2.2R then round-tripped into a loss
    const entryMs = Date.parse('2026-12-09T10:00:00.000Z');
    const simTrade = await Trade.create({
      userId,
      accountId,
      symbol: 'XAUUSD',
      assetClass: 'FOREX',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      direction: 'LONG',
      status: 'CLOSED',
      currency: 'USD',
      tradeDate: new Date(entryMs),
      entryTime: new Date(entryMs),
      exitTime: new Date(entryMs + 20 * 60_000),
      simpleExecution: { entryPrice: 2650, exitPrice: 2645, quantity: 1 },
      risk: { initialStopLoss: 2640, initialRiskAmount: 200 },
      calculated: {
        grossPnL: -100,
        totalCosts: 5,
        netPnL: -105,
        realizedRMultiple: -0.52,
        outcome: 'LOSS',
        closedQuantity: 1,
        openQuantity: 0,
        averageEntryPrice: 2650,
        averageExitPrice: 2645,
        excursion: { status: 'COMPUTED', mfeR: 2.2, maeR: 0.6 },
      },
    });

    await TradeCandleSnapshot.create({
      userId,
      tradeId: simTrade._id,
      symbol: 'XAUUSD',
      resolution: '5',
      provider: 'GLOBAL_CFD',
      candles: [
        { t: entryMs / 1000, o: 2650, h: 2661, l: 2649, c: 2660 }, // +1.1R -> hits T1 50% @ +1R, moves SL to BE
        { t: (entryMs + 5 * 60_000) / 1000, o: 2660, h: 2672, l: 2659, c: 2670 }, // +2.2R peak
        { t: (entryMs + 10 * 60_000) / 1000, o: 2670, h: 2671, l: 2662, c: 2663 }, // pulls back >35% -> Giveback exits runner!
        { t: (entryMs + 15 * 60_000) / 1000, o: 2663, h: 2664, l: 2644, c: 2645 }, // later collapses to -0.52R actual
      ],
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (userId) {
      await PendingExecutionApproval.deleteMany({ userId });
      await AutoExecutionAuditLog.deleteMany({ userId });
      await TradeCandleSnapshot.deleteMany({ userId });
      await Trade.deleteMany({ userId });
      await TradingAccount.deleteMany({ userId });
      await User.deleteOne({ _id: userId });
    }
    if (app) {
      await app.close();
    }
  });

  it('1. Saves & resolves Per-Account Auto-Execution Profile overrides (Feature #4)', async () => {
    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/auto-execution/account-profile/${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        enabled: true,
        defaultAutoExecute: true,
        equityKillSwitchEnabled: true,
        dailyLossAutoFlattenPercent: 85,
        newsBlackoutPolicy: 'AUTO_FLATTEN_BEFORE_NEWS',
        t1MultipleR: 1.25,
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().data.profile.newsBlackoutPolicy).toBe('AUTO_FLATTEN_BEFORE_NEWS');

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/auto-execution/account-profile/${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.statusCode).toBe(200);
    const userDoc = await User.findById(userId).lean();
    const accDoc = await TradingAccount.findById(accountId).lean();
    const eff = AutoExecutionAuditService.resolveEffectiveSettings(userDoc, accDoc);
    expect(eff.newsBlackoutPolicy).toBe('AUTO_FLATTEN_BEFORE_NEWS');
    expect(eff.dailyLossAutoFlattenPercent).toBe(85);
    expect(eff.t1MultipleR).toBe(1.25);
  });

  it('2. Runs What-If Auto-Execution Simulator on closed trade history (Feature #8)', async () => {
    const simRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/simulate',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        autoBreakevenEnabled: true,
        autoBreakevenTriggerR: 1.0,
        t1MultipleR: 1.0,
        t1ExitRatio: 0.5,
        givebackAutoExitEnabled: true,
        givebackMinPeakR: 1.5,
        givebackMaxPercent: 35,
      },
    });
    expect(simRes.statusCode).toBe(200);
    const data = simRes.json().data;
    expect(data.tradesEvaluated).toBe(1);
    expect(data.candleReplayedCount).toBe(1);
    expect(data.mfeEstimatedCount).toBe(0);
    expect(data.tradesImproved).toBe(1);
    expect(data.simulatedTotalR).toBeGreaterThan(data.actualTotalR);
    expect(data.byCurrency[0].currency).toBe('USD');
    expect(data.byCurrency[0].deltaPnL).toBeGreaterThan(0);
    expect(data.topImpactedTrades[0].replayMethod).toBe('CANDLE_REPLAY');
    expect(data.topImpactedTrades[0].candleResolution).toBe('5');
    expect(data.topImpactedTrades[0].candleCount).toBe(4);
    expect(data.topImpactedTrades[0].tranches.length).toBeGreaterThanOrEqual(2);
    expect(data.topImpactedTrades[0].formulaSummary).toContain('=');
    expect(data.equityCurve.length).toBe(1);
    expect(data.candleCoveragePercent).toBe(100);

    // Also test live progress-tracked simulation job endpoints (/simulate/start + /simulate/jobs/:jobId)
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/simulate/start',
      headers: { Authorization: `Bearer ${token}` },
      payload: { accountId, autoBreakevenEnabled: true, t1MultipleR: 1.0, t1ExitRatio: 0.5 },
    });
    expect(startRes.statusCode).toBe(202);
    const jobId = startRes.json().data.jobId;
    expect(jobId).toMatch(/^sim_/);

    let finalJob: any = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      await new Promise((r) => setTimeout(r, 40));
      const pollRes = await app.inject({
        method: 'GET',
        url: `/api/v1/auto-execution/simulate/jobs/${jobId}`,
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(pollRes.statusCode).toBe(200);
      finalJob = pollRes.json().data;
      if (finalJob.status === 'COMPLETED' || finalJob.status === 'FAILED') break;
    }
    expect(finalJob?.status).toBe('COMPLETED');
    expect(finalJob?.progressPercent).toBe(100);
    expect(finalJob?.result?.candleReplayedCount).toBe(1);

    // Also test Exhaustive Multi-Scenario Auto-Optimizer endpoints (/optimize/start + /optimize/jobs/:jobId)
    const optStartRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/optimize/start',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        objective: 'BEST_EDGE',
        includeHighRrScenarios: true,
        allowPostExitCandles: true,
      },
    });
    expect(optStartRes.statusCode).toBe(202);
    const optJobId = optStartRes.json().data.jobId;
    expect(optJobId).toMatch(/^opt_/);

    let finalOptJob: any = null;
    for (let attempt = 0; attempt < 50; attempt++) {
      await new Promise((r) => setTimeout(r, 40));
      const pollRes = await app.inject({
        method: 'GET',
        url: `/api/v1/auto-execution/optimize/jobs/${optJobId}`,
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(pollRes.statusCode).toBe(200);
      finalOptJob = pollRes.json().data;
      if (finalOptJob.status === 'COMPLETED' || finalOptJob.status === 'FAILED') break;
    }
    expect(finalOptJob?.status).toBe('COMPLETED');
    expect(finalOptJob?.progressPercent).toBe(100);
    expect(finalOptJob?.result?.totalScenariosTested).toBeGreaterThanOrEqual(100);
    expect(finalOptJob?.result?.rrTierMatrix?.some((t: any) => t.rrLabel === '1:5')).toBe(true);
    expect(finalOptJob?.result?.rrTierMatrix?.some((t: any) => t.rrLabel === '1:10')).toBe(true);
    expect(finalOptJob?.result?.maxProfitScenario?.name).toBeTruthy();

    // Also test AI Quant Rule Advisor endpoint (/ai-advisor)
    const aiRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/ai-advisor',
      headers: { Authorization: `Bearer ${token}` },
      payload: { optimizerResult: finalOptJob.result },
    });
    expect(aiRes.statusCode).toBe(200);
    const aiReport = aiRes.json().data;
    expect(aiReport.headlineVerdict).toBeTruthy();
    expect(aiReport.executiveAnalysis).toBeTruthy();
    expect(Array.isArray(aiReport.detectedLeaks)).toBe(true);
    expect(Array.isArray(aiReport.tomorrowRules)).toBe(true);
    expect(aiReport.tomorrowRules.length).toBeGreaterThanOrEqual(1);

    // Also test distinct traded symbols listing (/symbols)
    const symRes = await app.inject({
      method: 'GET',
      url: `/api/v1/auto-execution/symbols?accountId=${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(symRes.statusCode).toBe(200);
    expect(symRes.json().data.symbols.some((s: any) => s.symbol === 'XAUUSD' && s.count === 1)).toBe(true);
  });

  it('3. Queues Semi-Auto Approval, resolves via API, and records Audit Log (Features #7 & #8)', async () => {
    const execSpy = vi.spyOn(ExecutionPipelineService, 'execute').mockResolvedValue({
      success: true,
      executedOnBroker: true,
      orderId: 'ORD_SEMI_123',
      action: 'MODIFY_STOP_LOSS',
      message: 'SL updated to 2651.0',
    });

    const userDoc = await User.findById(userId).lean();
    const queued = await SemiAutoApprovalService.executeOrQueue({
      user: userDoc,
      accountId,
      accountName: 'The5ers AutoExec Test',
      symbol: 'XAUUSD',
      direction: 'LONG',
      category: 'DYNAMIC_TRAIL',
      pipelineAction: 'MODIFY_STOP_LOSS',
      summary: 'Trail XAUUSD SL to 2651.0',
      reason: 'Step-R trail reached +1.5R',
      dedupKey: `test_semi_${Date.now()}`,
      payload: { stopPrice: 2651.0, direction: 'LONG' },
      mode: 'CONFIRM_TELEGRAM',
    });

    expect(queued.queued).toBe(true);
    expect(queued.executedImmediately).toBe(false);
    const approvalId = queued.approval!.id;

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auto-execution/pending-approvals',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data.approvals.some((a: any) => a.id === approvalId)).toBe(true);

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/auto-execution/pending-approvals/${approvalId}/resolve`,
      headers: { Authorization: `Bearer ${token}` },
      payload: { decision: 'APPROVE' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().data.executed).toBe(true);
    expect(execSpy).toHaveBeenCalledTimes(1);

    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auto-execution/audit-logs',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logsRes.statusCode).toBe(200);
    expect(logsRes.json().data.logs.length).toBeGreaterThanOrEqual(2);
  });

  it('4. Rotates TradingView webhook secret and runs Guarded Auto-Entry checks (Feature #9)', async () => {
    const rotRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/webhook-secret/rotate',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(rotRes.statusCode).toBe(200);
    webhookSecret = rotRes.json().data.secret;
    expect(webhookSecret).toMatch(/^sm_wh_/);

    // Invalid secret must return 401
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auto-execution/webhook/invalid_secret_value_123456',
      payload: { symbol: 'XAUUSD', direction: 'LONG', stopLoss: 2640 },
    });
    expect(badRes.statusCode).toBe(401);

    // Valid secret with mocked broker execution executes cleanly with risk-% sizing
    vi.spyOn(ExecutionPipelineService, 'execute').mockResolvedValue({
      success: true,
      executedOnBroker: true,
      orderId: 'TV_ORD_999',
      action: 'PLACE_ORDER',
      message: 'Placed guarded webhook order',
    });

    const okRes = await app.inject({
      method: 'POST',
      url: `/api/v1/auto-execution/webhook/${webhookSecret}`,
      payload: {
        symbol: 'BTCUSD',
        direction: 'LONG',
        entryPrice: 95000,
        stopLoss: 94000,
        takeProfit: 97000,
        accountId,
        riskPercent: 1,
      },
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json().data;
    expect(body.accepted).toBe(true);
    expect(body.orderId).toBe('TV_ORD_999');
    expect(body.guardChecks.every((g: any) => g.passed)).toBe(true);
  });

  it('5. Saves, resolves (3-tier Global -> Account -> Symbol), and deletes Symbol-Wise Auto-Execution Profiles', async () => {
    // Save symbol-specific override for XAUUSD on the test account
    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/auto-execution/symbol-profiles/XAUUSD',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        profile: {
          enabled: true,
          t1MultipleR: 5.0,
          t1ExitRatio: 1.0,
          t2Enabled: false,
          isFreeRunner: false,
          appliedScenarioName: 'Fixed 1:5 Target',
        },
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().data.symbol).toBe('XAUUSD');

    // Verify GET returns the saved symbol profile
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/auto-execution/symbol-profiles?accountId=${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data.profiles?.XAUUSD?.t1MultipleR).toBe(5.0);

    // Verify 3-tier resolution picks XAUUSD override (even for broker suffix XAUUSD.raw) while EURUSD falls back
    const userDoc = await User.findById(userId).lean();
    const accDoc = await TradingAccount.findById(accountId).lean();
    const xauEff = AutoExecutionAuditService.resolveEffectiveSettings(userDoc, accDoc, 'XAUUSD.raw');
    const eurEff = AutoExecutionAuditService.resolveEffectiveSettings(userDoc, accDoc, 'EURUSD');
    expect(xauEff.t1MultipleR).toBe(5.0);
    expect(xauEff.t1ExitRatio).toBe(1.0);
    expect(eurEff.t1MultipleR).not.toBe(5.0);

    // Delete symbol override cleanly
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/auto-execution/symbol-profiles/XAUUSD?accountId=${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().data.profiles?.XAUUSD).toBeUndefined();
  });
});
