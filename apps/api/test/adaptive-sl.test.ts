import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import { buildApp } from '../src/server.js';
import { connectDatabase } from '../src/db/connection.js';
import {
  User,
  TradingAccount,
  Trade,
  Instrument,
  AutoExecutionAuditLog,
  PendingExecutionApproval,
} from '../src/db/models/index.js';
import { AutoExecutionAuditService } from '../src/services/auto-execution-audit.service.js';
import { AdaptiveSlService } from '../src/services/adaptive-sl.service.js';
import { MarketDataService } from '../src/services/market-data/market-data.service.js';
import { LiveWatcherService } from '../src/services/live-watcher.service.js';
import { LiveExecutionWorker } from '../src/services/live-execution-worker.service.js';
import { SemiAutoApprovalService } from '../src/services/semi-auto-approval.service.js';
import { ExecutionPipelineService } from '../src/services/execution-pipeline.service.js';
import crypto from 'crypto';

describe('Instrument-Wise & Data-Adaptive Auto-SL Integration', () => {
  let app: any;
  let token = '';
  let userId = '';
  let otherUserId = '';
  let accountId = '';

  const testEmail = `adaptive-sl-${Date.now()}@test.local`;
  const otherEmail = `adaptive-sl-other-${Date.now()}@test.local`;

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Adaptive SL Tester',
        email: testEmail,
        password: 'TestPassword@123',
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    token = regBody.data?.token || regBody.token;
    userId = regBody.data?.user?.id || regBody.user?.id;

    // Second ephemeral user to verify strict tenant isolation
    const otherReg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Other Tenant',
        email: otherEmail,
        password: 'TestPassword@123',
      },
    });
    expect(otherReg.statusCode).toBe(201);
    otherUserId = otherReg.json().data?.user?.id || otherReg.json().user?.id;

    const acc = await TradingAccount.create({
      userId,
      name: 'Elefin Adaptive SL Test',
      broker: 'ELEFIN_MT5',
      accountType: 'FOREX',
      baseCurrency: 'USD',
      initialBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('100000.00'),
      status: 'ACTIVE',
    });
    accountId = acc._id.toString();

    await Instrument.create({
      userId,
      symbol: 'XAUUSD',
      displayName: 'Gold Spot',
      assetClass: 'COMMODITY',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      quoteCurrency: 'USD',
      tickSize: 0.1,
      lotSize: 1,
      contractMultiplier: 100,
      source: 'CUSTOM',
    });

    // Seed 5 closed winning XAUUSD trades with empirical MAE points: [3, 5, 6, 8, 10] -> P80 = 8.4 pts
    const maeValues = [3, 5, 6, 8, 10];
    const now = Date.now();
    for (let i = 0; i < maeValues.length; i++) {
      await Trade.create({
        userId,
        accountId,
        symbol: 'XAUUSD',
        underlying: 'XAUUSD',
        assetClass: 'COMMODITY',
        exchange: 'OANDA',
        marketSegment: 'FOREX',
        direction: 'LONG',
        status: 'CLOSED',
        currency: 'USD',
        tradeDate: new Date(now - (i + 1) * 86_400_000),
        entryTime: new Date(now - (i + 1) * 86_400_000),
        exitTime: new Date(now - (i + 1) * 86_400_000 + 30 * 60_000),
        simpleExecution: { entryPrice: 2650, exitPrice: 2670, quantity: 1 },
        risk: { initialStopLoss: 2640, currentStopLoss: 2640, initialRiskAmount: 1000 },
        calculated: {
          grossPnL: 2000,
          totalCosts: 10,
          netPnL: 1990,
          realizedRMultiple: 1.99,
          outcome: 'WIN',
          closedQuantity: 1,
          openQuantity: 0,
          averageEntryPrice: 2650,
          averageExitPrice: 2670,
          excursion: { status: 'COMPUTED', maePoints: maeValues[i], mfeR: 2.1, maeR: maeValues[i] / 10 },
        },
      });
    }

    // Seed an extreme outlier trade under otherUserId that MUST NEVER leak into userId's profile
    await Trade.create({
      userId: otherUserId,
      accountId: new mongoose.Types.ObjectId(),
      symbol: 'XAUUSD',
      underlying: 'XAUUSD',
      assetClass: 'COMMODITY',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      direction: 'LONG',
      status: 'CLOSED',
      currency: 'USD',
      tradeDate: new Date(now - 3600_000),
      entryTime: new Date(now - 3600_000),
      exitTime: new Date(now - 1800_000),
      simpleExecution: { entryPrice: 2650, exitPrice: 2800, quantity: 1 },
      risk: { initialStopLoss: 2400 },
      calculated: {
        netPnL: 15000,
        outcome: 'WIN',
        excursion: { status: 'COMPUTED', maePoints: 250 },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    AdaptiveSlService.clearCaches();
    LiveExecutionWorker.resetMilestones();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    AdaptiveSlService.clearCaches();
    for (const uid of [userId, otherUserId].filter(Boolean)) {
      await PendingExecutionApproval.deleteMany({ userId: uid });
      await AutoExecutionAuditLog.deleteMany({ userId: uid });
      await Trade.deleteMany({ userId: uid });
      await Instrument.deleteMany({ userId: uid });
      await TradingAccount.deleteMany({ userId: uid });
      await User.deleteOne({ _id: uid });
    }
    if (app) {
      await app.close();
    }
  });

  it('1. Persists and resolves 3-tier Auto-SL settings (Global -> Account -> Symbol override)', async () => {
    // Tier 1: Global settings (Hybrid Adaptive, 0s instant, independent)
    const profRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/profile',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        liveWatcherSettings: {
          nakedSlAutoRescueEnabled: true,
          nakedSlRunIndependently: true,
          nakedSlMode: 'HYBRID_ADAPTIVE',
          nakedSlGraceSeconds: 0,
          nakedSlRiskPercent: 1.0,
          nakedSlDefaultPoints: 20,
          nakedSlAtrMultiplier: 1.6,
          nakedSlAtrTimeframe: '15m',
          nakedSlMaePercentile: 80,
        },
      },
    });
    expect(profRes.statusCode).toBe(200);

    // Tier 2: Account override
    const accRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/auto-execution/account-profile/${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        enabled: true,
        nakedSlAutoRescueEnabled: true,
        nakedSlMode: 'ATR_VOLATILITY',
        nakedSlRiskPercent: 0.75,
        nakedSlGraceSeconds: 5,
      },
    });
    expect(accRes.statusCode).toBe(200);

    // Tier 3: Instrument-wise override for XAUUSD (FIXED_POINTS = 12 pts, instant 0s)
    const symRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/auto-execution/symbol-profiles/XAUUSD',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        profile: {
          enabled: true,
          nakedSlAutoRescueEnabled: true,
          nakedSlRunIndependently: true,
          nakedSlMode: 'FIXED_POINTS',
          nakedSlGraceSeconds: 0,
          nakedSlDefaultPoints: 12,
          nakedSlMinPoints: 4,
          nakedSlMaxPoints: 25,
        },
      },
    });
    expect(symRes.statusCode).toBe(200);

    const userDoc = await User.findById(userId).lean();
    const accDoc = await TradingAccount.findById(accountId).lean();

    // Unrelated symbol inherits Account override
    const effOther = AutoExecutionAuditService.resolveEffectiveSettings(userDoc, accDoc, 'EURUSD');
    expect(effOther.nakedSlMode).toBe('ATR_VOLATILITY');
    expect(effOther.nakedSlRiskPercent).toBe(0.75);
    expect(effOther.nakedSlGraceSeconds).toBe(5);

    // XAUUSD gets Symbol override (highest priority)
    const effGold = AutoExecutionAuditService.resolveEffectiveSettings(userDoc, accDoc, 'XAUUSD');
    expect(effGold.nakedSlMode).toBe('FIXED_POINTS');
    expect(effGold.nakedSlDefaultPoints).toBe(12);
    expect(effGold.nakedSlGraceSeconds).toBe(0);
    expect(effGold.nakedSlMinPoints).toBe(4);
    expect(effGold.nakedSlMaxPoints).toBe(25);
  });

  it('2. Computes live Hybrid Data-Adaptive SL preview (ATR + Win-MAE + Risk Cap) with strict tenant isolation', async () => {
    // Mock live 5m candles with consistent 4-point range -> ATR(14) = 4.0
    vi.spyOn(MarketDataService, 'getCandlesWithFallback').mockResolvedValue({
      ok: true,
      provider: 'GLOBAL_CFD',
      candles: Array.from({ length: 20 }, (_, i) => ({
        t: Math.floor(Date.now() / 1000) - (20 - i) * 300,
        o: 2650,
        h: 2652,
        l: 2648,
        c: 2650,
        v: 100,
      })),
    } as any);

    // Missing symbol returns 400
    const badRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auto-execution/adaptive-sl-preview',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(badRes.statusCode).toBe(400);

    // Hybrid Adaptive preview for XAUUSD:
    // ATR = 4.0 * 1.5 = 6.0 pts; Win-MAE P80 (5 wins, ignoring otherUser's 250pt outlier) = 8.4 * 1.1 = 9.24 pts
    // Blend = 0.55 * 6.0 + 0.45 * 9.24 = 3.3 + 4.158 = 7.458 pts (under $1000 / 100 = 10 pts risk cap)
    const prevRes = await app.inject({
      method: 'GET',
      url: `/api/v1/auto-execution/adaptive-sl-preview?symbol=XAUUSD&accountId=${accountId}&mode=HYBRID_ADAPTIVE&atrMultiplier=1.5&maePercentile=80&riskPercent=1`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(prevRes.statusCode).toBe(200);
    const data = prevRes.json().data;
    expect(data.sourceUsed).toBe('HYBRID');
    expect(data.atrValue).toBeCloseTo(4, 2);
    expect(data.historicalSampleCount).toBe(5);
    expect(data.historicalMaePoints).toBeCloseTo(8.4, 2);
    expect(data.wasRiskCapped).toBe(false);
    expect(data.recommendedDistancePoints).toBeCloseTo(7.458, 2);

    // Tight risk cap (0.5% of $100k = $500 = 5 pts) caps the hybrid distance to 5.0 pts
    const cappedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/auto-execution/adaptive-sl-preview?symbol=XAUUSD&accountId=${accountId}&mode=HYBRID_ADAPTIVE&atrMultiplier=1.5&maePercentile=80&riskPercent=0.5`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(cappedRes.statusCode).toBe(200);
    expect(cappedRes.json().data.wasRiskCapped).toBe(true);
    expect(cappedRes.json().data.recommendedDistancePoints).toBeCloseTo(5, 2);
  });

  it('3. LiveExecutionWorker attaches Auto-SL independently when defaultAutoExecute is OFF, and respects nakedSlRunIndependently=false', async () => {
    const openTrade = await Trade.create({
      userId,
      accountId,
      symbol: 'XAUUSD',
      underlying: 'XAUUSD',
      assetClass: 'COMMODITY',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      direction: 'LONG',
      status: 'OPEN',
      currency: 'USD',
      tradeDate: new Date(),
      entryTime: new Date(), // 0s old!
      simpleExecution: { entryPrice: 2650, quantity: 1 },
      risk: {}, // Naked — no SL!
      calculated: { openQuantity: 1 },
    });

    vi.spyOn(LiveWatcherService, 'getSingleTradeLiveMetric').mockResolvedValue({
      tradeId: openTrade._id.toString(),
      symbol: 'XAUUSD',
      direction: 'LONG',
      entryPrice: 2650,
      currentLtp: 2650,
      quantity: 1,
      contractMultiplier: 100,
      tickSize: 0.1,
      lotSize: 1,
      provider: 'MT5',
      isNakedPosition: true,
      hasRestingBrokerSl: false,
    } as any);

    const execSpy = vi.spyOn(SemiAutoApprovalService, 'executeOrQueue').mockResolvedValue({
      executed: true,
    } as any);

    // Master defaultAutoExecute is FALSE, but nakedSlAutoRescueEnabled=true & nakedSlRunIndependently=true (0s grace)
    await User.findByIdAndUpdate(userId, {
      $set: {
        'liveWatcherSettings.defaultAutoExecute': false,
        'liveWatcherSettings.serverSideExecutionEnabled': true,
      },
    });
    await TradingAccount.findByIdAndUpdate(accountId, {
      $set: {
        'autoExecutionProfile.enabled': true,
        'autoExecutionProfile.defaultAutoExecute': false,
        'autoExecutionProfile.symbolProfiles.XAUUSD': {
          symbol: 'XAUUSD',
          enabled: true,
          defaultAutoExecute: false,
          nakedSlAutoRescueEnabled: true,
          nakedSlRunIndependently: true,
          nakedSlMode: 'FIXED_POINTS',
          nakedSlGraceSeconds: 0,
          nakedSlDefaultPoints: 10,
        },
      },
    });

    await LiveExecutionWorker.runCycle(userId);
    expect(execSpy).toHaveBeenCalledTimes(1);
    const callArg = execSpy.mock.calls[0][0];
    expect(callArg.pipelineAction).toBe('MODIFY_STOP_LOSS');
    expect(callArg.newStopLoss).toBe(2640);
    expect(callArg.bypassSemiAuto).toBe(true);

    // Now set nakedSlRunIndependently = false while defaultAutoExecute stays false -> must NOT fire
    execSpy.mockClear();
    LiveExecutionWorker.resetMilestones();
    await TradingAccount.findByIdAndUpdate(accountId, {
      $set: {
        'autoExecutionProfile.symbolProfiles.XAUUSD.nakedSlRunIndependently': false,
      },
    });

    await LiveExecutionWorker.runCycle(userId);
    expect(execSpy).not.toHaveBeenCalled();

    await Trade.deleteOne({ _id: openTrade._id });
  });

  it('4. Tags Auto-SL with initialStopSource=AUTO_SL and re-anchors initialStopLoss once on first broker-terminal setup SL adjustment', async () => {
    const rawSecret = `mt5-reanchor-secret-${Date.now()}`;
    const secretHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    await TradingAccount.findByIdAndUpdate(accountId, {
      $set: { mt5WebhookSecretHash: secretHash },
    });

    const ticket = String(Math.floor(1000000 + Math.random() * 9000000));
    const openTrade = await Trade.create({
      userId,
      accountId,
      symbol: 'XAUUSD',
      underlying: 'XAUUSD',
      assetClass: 'COMMODITY',
      exchange: 'OANDA',
      marketSegment: 'FOREX',
      direction: 'LONG',
      status: 'OPEN',
      currency: 'USD',
      brokerOrderId: `MT5_${ticket}`,
      tags: [`MT5_TICKET_${ticket}`],
      tradeDate: new Date(),
      entryTime: new Date(),
      simpleExecution: { entryPrice: 2650, quantity: 1, contractMultiplier: 100 },
      risk: {},
      calculated: { openQuantity: 1, averageEntryPrice: 2650 },
    });

    // Step 1: ExecutionPipeline attaches Auto-SL at 2642 (executeBroker: false for test isolation)
    await ExecutionPipelineService.execute({
      userId,
      accountId,
      tradeId: openTrade._id,
      action: 'MODIFY_STOP_LOSS',
      executeBroker: false,
      isAutomated: true,
      payload: { stopPrice: 2642, direction: 'LONG', isAutoInitialSl: true },
    });

    const afterAuto = await Trade.findById(openTrade._id).lean();
    expect(afterAuto?.risk?.initialStopLoss).toBe(2642);
    expect(afterAuto?.risk?.currentStopLoss).toBe(2642);
    expect(afterAuto?.risk?.initialStopSource).toBe('AUTO_SL');

    // Step 2: Trader adjusts SL on MT5 terminal to actual setup level 2638 -> re-anchors initialStopLoss!
    const mod1 = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/webhook',
      headers: { 'x-mt5-secret': rawSecret },
      payload: {
        ticket,
        symbol: 'XAUUSD',
        type: 'BUY',
        volume: 1,
        price: 2650,
        sl: 2638,
        action: 'MODIFY',
      },
    });
    expect(mod1.statusCode).toBe(200);

    const afterSetupCal = await Trade.findById(openTrade._id).lean();
    expect(afterSetupCal?.risk?.initialStopLoss).toBe(2638);
    expect(afterSetupCal?.risk?.currentStopLoss).toBe(2638);
    expect(afterSetupCal?.risk?.initialStopSource).toBe('BROKER_ORDERBOOK');
    expect(afterSetupCal?.risk?.plannedRiskAmount).toBe(1200);
    expect((afterSetupCal?.auditLog || []).some((e: any) => e.action === 'AUTO_SL_REANCHORED')).toBe(true);

    // Step 3: Any SECOND widening on MT5 (2638 -> 2630) must NOT overwrite initialStopLoss (anchor locked!)
    const mod2 = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/webhook',
      headers: { 'x-mt5-secret': rawSecret },
      payload: {
        ticket,
        symbol: 'XAUUSD',
        type: 'BUY',
        volume: 1,
        price: 2650,
        sl: 2630,
        action: 'MODIFY',
      },
    });
    expect(mod2.statusCode).toBe(200);

    const afterSecondMove = await Trade.findById(openTrade._id).lean();
    expect(afterSecondMove?.risk?.initialStopLoss).toBe(2638); // Preserved!
    expect(afterSecondMove?.risk?.currentStopLoss).toBe(2630); // Updated!

    await Trade.deleteOne({ _id: openTrade._id });
  });
});
