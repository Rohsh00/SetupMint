import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import mongoose from 'mongoose';
import { buildApp } from '../src/server.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import {
  DisciplineChallenge,
  Session,
  Trade,
  TradingAccount,
  User,
} from '../src/db/models/index.js';

describe('20-Trade Discipline Challenge & Guards API Integration Tests', () => {
  let app: FastifyInstance;
  let userACookie: string;
  let userAId: string;
  let userBCookie: string;
  let userBId: string;
  let accountAId: string;
  let challengeId: string;
  let trade1Id: string;
  let trade2Id: string;

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    const ts = Date.now();

    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: `discipline-a-${ts}@test.local`,
        password: 'Password@123',
        name: 'Discipline User A',
      },
    });
    userACookie = regA.headers['set-cookie'] as string;
    const meA = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: userACookie },
    });
    userAId = meA.json().data.user.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: `discipline-b-${ts}@test.local`,
        password: 'Password@123',
        name: 'Discipline User B',
      },
    });
    userBCookie = regB.headers['set-cookie'] as string;
    const meB = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: userBCookie },
    });
    userBId = meB.json().data.user.id;

    const accA = await TradingAccount.create({
      userId: new mongoose.Types.ObjectId(userAId),
      broker: 'ELEFIN',
      accountNumber: `EL_DISC_${ts}`,
      name: 'User A Discipline Account',
      initialBalance: mongoose.Types.Decimal128.fromString('10000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('10000.00'),
      baseCurrency: 'USD',
      status: 'ACTIVE',
    });
    accountAId = accA._id.toString();
  });

  afterAll(async () => {
    // STRICT TEST ISOLATION: delete ONLY the ephemeral test users created in this suite
    const userIds = [userAId, userBId]
      .filter(Boolean)
      .map((id) => new mongoose.Types.ObjectId(id));

    if (userIds.length > 0) {
      await Promise.all([
        DisciplineChallenge.deleteMany({ userId: { $in: userIds } }),
        Trade.deleteMany({ userId: { $in: userIds } }),
        TradingAccount.deleteMany({ userId: { $in: userIds } }),
        Session.deleteMany({ userId: { $in: userIds } }),
        User.deleteMany({ _id: { $in: userIds } }),
      ]);
    }

    await app.close();
    await disconnectDatabase();
  });

  it('creates a 20-Trade Challenge in PREPARING state with 0/7 checklist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/discipline-challenges',
      headers: { cookie: userACookie },
      payload: {
        title: '20-Trade Discipline Sprint',
        targetTrades: 20,
        accountId: accountAId,
        config: {
          maxRiskPerTradePercent: 1.0,
          maxDailyTrades: 3,
          postProfitCooldownMinutes: 15,
        },
      },
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    challengeId = data.id;
    expect(data.status).toBe('PREPARING');
    expect(data.cycleNumber).toBe(1);
    expect(data.prepCompletedCount).toBe(0);
    expect(data.prepTotalCount).toBe(7);
    expect(data.prepChecklist).toHaveLength(7);
  });

  it('toggles individual and all 7 preparation checklist items', async () => {
    const oneRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/discipline-challenges/${challengeId}/prep`,
      headers: { cookie: userACookie },
      payload: { id: 'prep-plan', checked: true },
    });
    expect(oneRes.statusCode).toBe(200);
    expect(oneRes.json().data.prepCompletedCount).toBe(1);

    const allRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/discipline-challenges/${challengeId}/prep`,
      headers: { cookie: userACookie },
      payload: { all: true, checked: true },
    });
    expect(allRes.statusCode).toBe(200);
    expect(allRes.json().data.prepCompletedCount).toBe(7);
  });

  it('starts the challenge and syncs Pre-Trade Checklist guardrails to STRICT mode', async () => {
    const startTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/discipline-challenges/${challengeId}/start`,
      headers: { cookie: userACookie },
      payload: {
        startedAt: startTime,
        syncChecklistGuards: true,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('ACTIVE');

    const cfgRes = await app.inject({
      method: 'GET',
      url: '/api/v1/risk/pretrade-checklist/config',
      headers: { cookie: userACookie },
    });
    expect(cfgRes.statusCode).toBe(200);
    const cfg = cfgRes.json().data;
    expect(cfg.enforcementMode).toBe('STRICT');
    expect(cfg.autoGuards.checkPostLossRiskEscalation).toBe(true);
    expect(cfg.autoGuards.checkPostProfitOvertrading).toBe(true);
    expect(cfg.autoGuards.checkUnreviewedPreviousTrade).toBe(true);
  });

  it('evaluates closed trades, flags post-loss risk escalation in pre-trade guards, and updates on mark-reviewed', async () => {
    const now = Date.now();

    // Trade 1: Disciplined Loss, not yet explicitly reviewed
    const t1 = await Trade.create({
      userId: new mongoose.Types.ObjectId(userAId),
      accountId: new mongoose.Types.ObjectId(accountAId),
      symbol: 'XAUUSD',
      assetClass: 'COMMODITY',
      exchange: 'FOREX',
      marketSegment: 'FOREX',
      currency: 'USD',
      direction: 'LONG',
      status: 'CLOSED',
      tradeDate: new Date(now - 40 * 60 * 1000),
      entryTime: new Date(now - 40 * 60 * 1000),
      exitTime: new Date(now - 25 * 60 * 1000),
      executionMode: 'SIMPLE',
      simpleExecution: { entryPrice: 2650, exitPrice: 2640, quantity: 1 },
      risk: {
        plannedEntryPrice: 2650,
        initialStopLoss: 2640,
        plannedTarget: 2675,
        plannedRiskAmount: 100,
        riskPercentage: 1.0,
        suggestedQuantity: 1,
      },
      psychology: {
        disciplineScore: 5,
        checklistCompleted: true,
        rulesFollowed: true,
        mistakes: [],
      },
      calculated: {
        grossPnL: -100,
        totalCosts: 0,
        netPnL: -100,
        outcome: 'LOSS',
        realizedRMultiple: -1.0,
        closedQuantity: 1,
        openQuantity: 0,
        averageEntryPrice: 2650,
        averageExitPrice: 2640,
      },
    });
    trade1Id = t1._id.toString();

    // Pre-Trade Checklist Guard should FAIL on post-loss risk escalation if proposed risk > $100
    const evalRes = await app.inject({
      method: 'POST',
      url: '/api/v1/risk/pretrade-checklist/evaluate',
      headers: { cookie: userACookie },
      payload: {
        accountId: accountAId,
        symbol: 'XAUUSD',
        direction: 'LONG',
        entryPrice: 2650,
        stopLossPrice: 2640,
        targetPrice: 2675,
        plannedRiskAmount: 180,
        quantity: 2,
      },
    });
    expect(evalRes.statusCode).toBe(200);
    const guards = evalRes.json().data.autoGuards;
    const postLossGuard = guards.find((g: any) => g.id === 'auto-post-loss-risk');
    const prevReviewedGuard = guards.find((g: any) => g.id === 'auto-previous-trade-reviewed');
    expect(postLossGuard?.autoStatus).toBe('FAIL');
    expect(prevReviewedGuard?.autoStatus).toBe('WARN');

    // Active challenge should see Trade 1 as PENDING_REVIEW
    const beforeReviewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/discipline-challenges/${challengeId}`,
      headers: { cookie: userACookie },
    });
    expect(beforeReviewRes.statusCode).toBe(200);
    expect(beforeReviewRes.json().data.slots).toHaveLength(1);
    expect(beforeReviewRes.json().data.slots[0].processStatus).toBe('PENDING_REVIEW');

    // Mark Trade 1 reviewed + record emotional state
    const reviewRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trades/${trade1Id}/mark-reviewed`,
      headers: { cookie: userACookie },
      payload: {
        isReviewed: true,
        emotionBefore: 'CALM',
        emotionAfter: 'DISCIPLINED',
        lessonsLearned: 'Valid SL hit; stayed disciplined.',
      },
    });
    expect(reviewRes.statusCode).toBe(200);
    expect(reviewRes.json().data.review.isReviewed).toBe(true);

    // Trade 2: Post-loss risk escalation (doubled risk to $200)
    const t2 = await Trade.create({
      userId: new mongoose.Types.ObjectId(userAId),
      accountId: new mongoose.Types.ObjectId(accountAId),
      symbol: 'XAUUSD',
      assetClass: 'COMMODITY',
      exchange: 'FOREX',
      marketSegment: 'FOREX',
      currency: 'USD',
      direction: 'LONG',
      status: 'CLOSED',
      tradeDate: new Date(now - 10 * 60 * 1000),
      entryTime: new Date(now - 10 * 60 * 1000),
      exitTime: new Date(now - 2 * 60 * 1000),
      executionMode: 'SIMPLE',
      simpleExecution: { entryPrice: 2650, exitPrice: 2670, quantity: 2 },
      risk: {
        plannedEntryPrice: 2650,
        initialStopLoss: 2640,
        plannedTarget: 2675,
        plannedRiskAmount: 200,
        riskPercentage: 1.0,
        suggestedQuantity: 2,
      },
      psychology: {
        emotionBefore: 'CALM',
        disciplineScore: 3,
        checklistCompleted: true,
        rulesFollowed: true,
        mistakes: [],
      },
      review: { isReviewed: true, reviewedAt: new Date() },
      calculated: {
        grossPnL: 400,
        totalCosts: 0,
        netPnL: 400,
        outcome: 'WIN',
        realizedRMultiple: 2.0,
        closedQuantity: 2,
        openQuantity: 0,
        averageEntryPrice: 2650,
        averageExitPrice: 2670,
      },
    });
    trade2Id = t2._id.toString();

    const afterRes = await app.inject({
      method: 'GET',
      url: `/api/v1/discipline-challenges/${challengeId}`,
      headers: { cookie: userACookie },
    });
    expect(afterRes.statusCode).toBe(200);
    const challenge = afterRes.json().data;
    expect(challenge.slots).toHaveLength(2);
    expect(challenge.slots[0].processStatus).toBe('CLEAN');
    expect(challenge.slots[1].processStatus).toBe('PARTIAL');
    expect(challenge.metrics.processVsOutcomeMatrix.disciplinedLoss).toBe(1);
    expect(challenge.metrics.processVsOutcomeMatrix.indisciplinedWin).toBe(1);
  });

  it('supports manual self-audit rule override and enforces tenant isolation', async () => {
    const ovRes = await app.inject({
      method: 'POST',
      url: `/api/v1/discipline-challenges/${challengeId}/override`,
      headers: { cookie: userACookie },
      payload: {
        tradeId: trade2Id,
        ruleKey: 'NO_CHASING_MISSED_SETUPS',
        status: 'FAIL',
        note: 'Admitted chasing momentum',
      },
    });
    expect(ovRes.statusCode).toBe(200);
    expect(ovRes.json().data.slots[1].processStatus).toBe('BROKEN');

    // Tenant isolation: User B must get 404 for User A's challenge
    const crossTenantGet = await app.inject({
      method: 'GET',
      url: `/api/v1/discipline-challenges/${challengeId}`,
      headers: { cookie: userBCookie },
    });
    expect(crossTenantGet.statusCode).toBe(404);

    // Complete cycle
    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/discipline-challenges/${challengeId}/complete`,
      headers: { cookie: userACookie },
      payload: {
        completionNotes: 'Strong first block, need to hold risk steady after losses.',
        nextCycleFocusRule: 'Never bump lot size after a red trade',
      },
    });
    expect(completeRes.statusCode).toBe(200);
    expect(completeRes.json().data.status).toBe('COMPLETED');
  });

  it('supports multi-account subset selection (Elefin + FYERS), custom rule/prep CRUD, pinning existing trades, and per-account analytics slicing', async () => {
    const ts = Date.now();
    // Create a second account (FYERS INR) for User A
    const accB = await TradingAccount.create({
      userId: new mongoose.Types.ObjectId(userAId),
      broker: 'FYERS',
      accountNumber: `FY_DISC_${ts}`,
      name: 'User A FYERS INR',
      initialBalance: mongoose.Types.Decimal128.fromString('200000.00'),
      currentBalance: mongoose.Types.Decimal128.fromString('200000.00'),
      baseCurrency: 'INR',
      status: 'ACTIVE',
    });
    const accountBId = accB._id.toString();

    // Create a historical FYERS trade BEFORE challenge creation so we can pin/attach it
    const fyersTrade = await Trade.create({
      userId: new mongoose.Types.ObjectId(userAId),
      accountId: accB._id,
      symbol: 'NIFTY',
      assetClass: 'OPTIONS',
      exchange: 'NSE',
      marketSegment: 'NSE_FNO',
      currency: 'INR',
      direction: 'LONG',
      status: 'CLOSED',
      tradeDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      entryTime: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      exitTime: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 + 30 * 60 * 1000),
      executionMode: 'SIMPLE',
      simpleExecution: { entryPrice: 120, exitPrice: 180, quantity: 50 },
      risk: {
        plannedEntryPrice: 120,
        initialStopLoss: 100,
        plannedTarget: 180,
        plannedRiskAmount: 1000,
        riskPercentage: 0.5,
      },
      psychology: {
        emotionBefore: 'CALM',
        disciplineScore: 5,
        checklistCompleted: true,
        rulesFollowed: true,
        mistakes: [],
      },
      review: { isReviewed: true, reviewedAt: new Date() },
      calculated: {
        grossPnL: 3000,
        totalCosts: 50,
        netPnL: 2950,
        outcome: 'WIN',
        realizedRMultiple: 2.95,
        closedQuantity: 50,
        openQuantity: 0,
        averageEntryPrice: 120,
        averageExitPrice: 180,
      },
    });

    // Create a custom MULTI-ACCOUNT challenge with BLANK template (zero hardcoded rules!)
    const multiRes = await app.inject({
      method: 'POST',
      url: '/api/v1/discipline-challenges',
      headers: { cookie: userACookie },
      payload: {
        title: 'Elefin + FYERS Custom Multi-Account Block',
        templateKey: 'BLANK',
        targetTrades: 15,
        accountMode: 'MULTI',
        accountIds: [accountAId, accountBId],
        startImmediately: true,
        startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(multiRes.statusCode).toBe(201);
    const multiChallenge = multiRes.json().data;
    expect(multiChallenge.accountMode).toBe('MULTI');
    expect(multiChallenge.accountIds).toHaveLength(2);
    expect(multiChallenge.rules).toHaveLength(0);
    expect(multiChallenge.prepChecklist).toHaveLength(0);

    // Add custom rules (1 parametric MIN_RISK_REWARD + 1 MANUAL custom rule)
    const rulesRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/discipline-challenges/${multiChallenge.id}/rules`,
      headers: { cookie: userACookie },
      payload: {
        rules: [
          {
            id: 'my-min-rr',
            label: 'Only take 1:2+ setups',
            category: 'PLAN',
            severity: 'CRITICAL',
            active: true,
            evaluatorType: 'MIN_RISK_REWARD',
            params: { minRR: 2.0 },
          },
          {
            id: 'my-custom-rule',
            label: 'No trading first 15 mins',
            category: 'CUSTOM',
            severity: 'STANDARD',
            active: true,
            evaluatorType: 'MANUAL',
            params: { defaultPending: false },
          },
        ],
      },
    });
    expect(rulesRes.statusCode).toBe(200);
    expect(rulesRes.json().data.rules).toHaveLength(2);

    // Add custom prep items
    const prepRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/discipline-challenges/${multiChallenge.id}/prep-list`,
      headers: { cookie: userACookie },
      payload: {
        prepChecklist: [
          { id: 'p1', label: 'Check Gold & NIFTY HTF levels', checked: true },
        ],
      },
    });
    expect(prepRes.statusCode).toBe(200);
    expect(prepRes.json().data.prepChecklist).toHaveLength(1);

    // Pin the historical FYERS trade into this multi-account challenge
    const attachRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/discipline-challenges/${multiChallenge.id}/trades`,
      headers: { cookie: userACookie },
      payload: { addTradeIds: [fyersTrade._id.toString()] },
    });
    expect(attachRes.statusCode).toBe(200);
    const attached = attachRes.json().data;
    // Should now include trades from BOTH Elefin (USD) and FYERS (INR)!
    expect(attached.analytics.byAccount).toHaveLength(2);
    expect(attached.analytics.equityAndRCurve.length).toBeGreaterThanOrEqual(3);

    // Slice dynamically by single account (FYERS only)
    const fyersSliceRes = await app.inject({
      method: 'GET',
      url: `/api/v1/discipline-challenges/${multiChallenge.id}?filterAccountId=${accountBId}`,
      headers: { cookie: userACookie },
    });
    expect(fyersSliceRes.statusCode).toBe(200);
    const sliced = fyersSliceRes.json().data;
    expect(sliced.slots).toHaveLength(1);
    expect(sliced.slots[0].symbol).toBe('NIFTY');
    expect(sliced.analytics.byAccount).toHaveLength(1);
    expect(sliced.analytics.byAccount[0].currency).toBe('INR');

    // Cycle-over-cycle progression analytics should return both cycles
    const cycleRes = await app.inject({
      method: 'GET',
      url: '/api/v1/discipline-challenges/analytics/cycles',
      headers: { cookie: userACookie },
    });
    expect(cycleRes.statusCode).toBe(200);
    expect(cycleRes.json().data.length).toBeGreaterThanOrEqual(2);
  });
});
