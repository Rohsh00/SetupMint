import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/server.js';
import {
  User,
  Session,
  TradingAccount,
  Trade,
  Strategy,
  Instrument,
} from '../src/db/models/index.js';

describe('Pre-Trade Execution Checklist (Config, 3-Layer Evaluation, Strict Gate & Compliance Analytics)', () => {
  let app: any;
  let token = '';
  let userId = '';
  let accountId = '';
  let strategyId = '';
  const ts = Date.now();
  const email = `pretrade-checklist-${ts}@test.local`;
  const password = 'ChecklistUser@123';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Checklist Trader',
        email,
        password,
        baseCurrency: 'USD',
        accountPreset: 'FOREX_CFD',
        acceptedTerms: true,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const body = regRes.json();
    token = body.data.token;
    userId = body.data.user.id;

    const acc = await TradingAccount.findOne({ userId });
    expect(acc).toBeTruthy();
    accountId = acc!._id.toString();

    const stratRes = await app.inject({
      method: 'POST',
      url: '/api/v1/strategies',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        name: `Liquidity Sweep ${ts}`,
        description: 'HTF sweep + LTF MSS',
        minRiskReward: 2.0,
        checklist: ['HTF liquidity level swept', '5m MSS displacement confirmed'],
        variants: [
          {
            key: 'LONDON_SWEEP',
            name: 'London Session Sweep',
            checklist: ['Inside London Killzone window'],
            minRiskReward: 2.5,
          },
        ],
      },
    });
    expect(stratRes.statusCode).toBe(201);
    strategyId = stratRes.json().data.id || stratRes.json().data._id;
  });

  afterAll(async () => {
    // STRICT TENANT ISOLATION: Delete ONLY ephemeral records for this test user
    if (userId) {
      await Trade.deleteMany({ userId });
      await Strategy.deleteMany({ userId });
      await Instrument.deleteMany({ userId });
      await TradingAccount.deleteMany({ userId });
      await Session.deleteMany({ userId });
      await User.deleteOne({ _id: userId });
    }
    if (app) {
      await app.close();
    }
  });

  it('returns default pre-trade checklist config and persists updates via PUT /config', async () => {
    const getRes = await app.inject({
      method: 'GET',
      url: '/api/v1/risk/pretrade-checklist/config',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.statusCode).toBe(200);
    const defaults = getRes.json().data;
    expect(defaults.enforcementMode).toBe('ADVISORY');
    expect(defaults.telegramGateEnabled).toBe(false);
    expect(defaults.globalRules.length).toBeGreaterThanOrEqual(4);

    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/risk/pretrade-checklist/config',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        ...defaults,
        enforcementMode: 'STRICT',
        telegramGateEnabled: true,
        globalRules: [
          { id: 'rule-1', label: 'Daily bias confirmed', required: true, category: 'STRUCTURE', active: true },
          { id: 'rule-2', label: 'No FOMO impulse', required: true, category: 'PSYCHOLOGY', active: true },
          { id: 'rule-3', label: 'Journal notes prepared', required: false, category: 'EXECUTION', active: true },
        ],
      },
    });
    expect(putRes.statusCode).toBe(200);
    const updated = putRes.json().data;
    expect(updated.enforcementMode).toBe('STRICT');
    expect(updated.telegramGateEnabled).toBe(true);
    expect(updated.globalRules).toHaveLength(3);
  });

  it('evaluates all 3 layers (Auto-Guards, Global Rules, Strategy + Variant Rules) and flags invalid SL geometry', async () => {
    const evalRes = await app.inject({
      method: 'POST',
      url: '/api/v1/risk/pretrade-checklist/evaluate',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        strategyId,
        variantKey: 'LONDON_SWEEP',
        symbol: 'XAUUSD',
        direction: 'LONG',
        entryPrice: 2650,
        stopLossPrice: 2660, // Invalid for LONG (SL above entry!)
        targetPrice: 2680,
      },
    });
    expect(evalRes.statusCode).toBe(200);
    const data = evalRes.json().data;

    expect(data.globalItems).toHaveLength(3);
    expect(data.strategyItems.map((i: any) => i.label)).toEqual([
      'HTF liquidity level swept',
      '5m MSS displacement confirmed',
      'Inside London Killzone window',
    ]);

    const slGuard = data.autoGuards.find((g: any) => g.id === 'auto-sl-rr');
    expect(slGuard).toBeTruthy();
    expect(slGuard.autoStatus).toBe('FAIL');
    expect(data.summary.autoFailCount).toBeGreaterThanOrEqual(1);
    expect(data.summary.canProceedWithoutOverride).toBe(false);
  });

  it('enforces STRICT mode on OPEN trade creation unless passed or explicitly overridden with audit trail', async () => {
    const baseTradePayload = {
      accountId,
      symbol: 'XAUUSD',
      assetClass: 'FOREX',
      exchange: 'FOREX',
      marketSegment: 'FOREX',
      currency: 'USD',
      direction: 'LONG',
      status: 'OPEN',
      tradeDate: new Date().toISOString().split('T')[0],
      entryTime: new Date().toISOString(),
      executionMode: 'SIMPLE',
      simpleExecution: {
        entryPrice: 2650,
        quantity: 0.1,
        contractMultiplier: 100,
      },
      risk: {
        plannedEntryPrice: 2650,
        initialStopLoss: 2645,
        plannedTarget: 2665,
      },
    };

    // 1. Incomplete & NOT overridden -> blocked with 400 in STRICT mode
    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/trades',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        ...baseTradePayload,
        preTradeChecklist: {
          enforcementMode: 'STRICT',
          scorePercent: 50,
          totalCount: 2,
          checkedCount: 1,
          requiredCount: 2,
          requiredPassedCount: 1,
          passedAllRequired: false,
          overridden: false,
          items: [
            { id: 'rule-1', label: 'Daily bias confirmed', source: 'GLOBAL', required: true, checked: true },
            { id: 'rule-2', label: 'No FOMO impulse', source: 'GLOBAL', required: true, checked: false },
          ],
        },
      },
    });
    expect(blockedRes.statusCode).toBe(400);
    expect(blockedRes.json().error.code).toBe('PRETRADE_CHECKLIST_INCOMPLETE');

    // 2. Audited override -> allowed, sets checklistCompleted: false & writes CHECKLIST_OVERRIDDEN audit log
    const overrideRes = await app.inject({
      method: 'POST',
      url: '/api/v1/trades',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        ...baseTradePayload,
        status: 'CLOSED',
        exitTime: new Date().toISOString(),
        simpleExecution: {
          entryPrice: 2650,
          exitPrice: 2645,
          quantity: 0.1,
          contractMultiplier: 100,
        },
        preTradeChecklist: {
          enforcementMode: 'STRICT',
          scorePercent: 50,
          totalCount: 2,
          checkedCount: 1,
          requiredCount: 2,
          requiredPassedCount: 1,
          passedAllRequired: false,
          overridden: true,
          overrideReason: 'Fast momentum / breakaway move',
          items: [
            { id: 'rule-1', label: 'Daily bias confirmed', source: 'GLOBAL', required: true, checked: true },
            { id: 'rule-2', label: 'No FOMO impulse', source: 'GLOBAL', required: true, checked: false },
          ],
        },
      },
    });
    expect(overrideRes.statusCode).toBe(201);
    const overriddenTrade = overrideRes.json().data;
    expect(overriddenTrade.preTradeChecklist.overridden).toBe(true);
    expect(overriddenTrade.psychology.checklistCompleted).toBe(false);
    expect(overriddenTrade.auditLog.some((a: any) => a.action === 'CHECKLIST_OVERRIDDEN')).toBe(true);

    // 3. 100% Cleared trade -> allowed, sets checklistCompleted: true
    const clearedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/trades',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        ...baseTradePayload,
        status: 'CLOSED',
        exitTime: new Date().toISOString(),
        simpleExecution: {
          entryPrice: 2650,
          exitPrice: 2665,
          quantity: 0.1,
          contractMultiplier: 100,
        },
        preTradeChecklist: {
          enforcementMode: 'STRICT',
          scorePercent: 100,
          totalCount: 2,
          checkedCount: 2,
          requiredCount: 2,
          requiredPassedCount: 2,
          passedAllRequired: true,
          overridden: false,
          items: [
            { id: 'rule-1', label: 'Daily bias confirmed', source: 'GLOBAL', required: true, checked: true },
            { id: 'rule-2', label: 'No FOMO impulse', source: 'GLOBAL', required: true, checked: true },
          ],
        },
      },
    });
    expect(clearedRes.statusCode).toBe(201);
    const clearedTrade = clearedRes.json().data;
    expect(clearedTrade.psychology.checklistCompleted).toBe(true);
    expect(clearedTrade.preTradeChecklist.scorePercent).toBe(100);
  });

  it('aggregates Checklist Compliance vs. P&L and most skipped rules in GET /api/v1/analytics/psychology', async () => {
    const psychRes = await app.inject({
      method: 'GET',
      url: `/api/v1/analytics/psychology?scope=ACCOUNT&accountId=${accountId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(psychRes.statusCode).toBe(200);
    const data = psychRes.json().data;

    expect(data.checklistCompliance).toBeTruthy();
    expect(data.checklistCompliance.trackedTradesCount).toBe(2);

    const clearedBucket = data.checklistCompliance.buckets.find((b: any) => b.key === 'CLEARED_100');
    const overrideBucket = data.checklistCompliance.buckets.find((b: any) => b.key === 'OVERRIDDEN_OR_INCOMPLETE');
    expect(clearedBucket.tradesCount).toBe(1);
    expect(clearedBucket.winRate).toBe(100);
    expect(clearedBucket.netPnL).toBeGreaterThan(0);

    expect(overrideBucket.tradesCount).toBe(1);
    expect(overrideBucket.winRate).toBe(0);
    expect(overrideBucket.netPnL).toBeLessThan(0);

    expect(data.checklistCompliance.mostSkippedRules.length).toBeGreaterThanOrEqual(1);
    expect(data.checklistCompliance.mostSkippedRules[0].label).toBe('No FOMO impulse');
    expect(data.checklistCompliance.mostSkippedRules[0].lossesWhenSkipped).toBe(1);
    expect(data.checklistCompliance.topOverrideReasons[0].reason).toBe('Fast momentum / breakaway move');
  });

  it('does not materialize empty ghost preTradeChecklist objects and heals legacy trades on edit', async () => {
    // 1. Trade created without preTradeChecklist must NOT return a ghost { overridden: false, items: [] }
    const noChecklistRes = await app.inject({
      method: 'POST',
      url: '/api/v1/trades',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        accountId,
        symbol: 'XAUUSD',
        assetClass: 'FOREX',
        exchange: 'FOREX',
        marketSegment: 'FOREX',
        direction: 'LONG',
        status: 'CLOSED',
        tradeDate: new Date().toISOString().split('T')[0],
        entryTime: new Date().toISOString(),
        exitTime: new Date().toISOString(),
        executionMode: 'SIMPLE',
        simpleExecution: {
          entryPrice: 2650,
          exitPrice: 2660,
          quantity: 0.1,
          contractMultiplier: 100,
        },
      },
    });
    expect(noChecklistRes.statusCode).toBe(201);
    const createdId = noChecklistRes.json().data.id;
    expect(noChecklistRes.json().data.preTradeChecklist).toBeUndefined();

    // Verify GET /:id returns undefined preTradeChecklist
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/trades/${createdId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().data.preTradeChecklist).toBeUndefined();

    // 2. Simulate a legacy MongoDB trade document that had the old Mongoose ghost object persisted
    await Trade.collection.updateOne(
      { _id: new (Trade as any).base.Types.ObjectId(createdId) },
      { $set: { preTradeChecklist: { overridden: false, items: [] } } }
    );

    // GET /:id must sanitize the ghost object away so the Edit Trade modal never shows "undefined%"
    const legacyGetRes = await app.inject({
      method: 'GET',
      url: `/api/v1/trades/${createdId}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(legacyGetRes.statusCode).toBe(200);
    expect(legacyGetRes.json().data.preTradeChecklist).toBeUndefined();

    // 3. PUT /:id with a stale client sending ghost { overridden: false, items: [] } must succeed (not 400 Invalid update details)
    const updateRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/trades/${createdId}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        tradeTitle: 'Edited XAUUSD breakout',
        preTradeChecklist: { overridden: false, items: [] },
        psychology: {
          emotionBefore: '',
          notes: 'Updated notes after edit',
        },
        thesis: {
          preMarketBias: '',
          entryRationale: 'Clean sweep & reclaim',
        },
      },
    });
    expect(updateRes.statusCode).toBe(200);

    // Verify the legacy ghost preTradeChecklist was unset in MongoDB
    const rawDoc = await Trade.collection.findOne({ _id: new (Trade as any).base.Types.ObjectId(createdId) });
    expect(rawDoc?.preTradeChecklist).toBeUndefined();

    // 4. Truly invalid preTradeChecklist payload must still fail validation with 400
    const badChecklistRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/trades/${createdId}`,
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        preTradeChecklist: {
          scorePercent: 250,
          totalCount: 2,
          checkedCount: 2,
          requiredCount: 1,
          requiredPassedCount: 1,
          passedAllRequired: true,
        },
      },
    });
    expect(badChecklistRes.statusCode).toBe(400);
    expect(badChecklistRes.json().error.code).toBe('VALIDATION_ERROR');
  });
});
