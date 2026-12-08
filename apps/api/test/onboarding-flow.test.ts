import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { Session, Strategy, TradingAccount, User } from '../src/db/models/index.js';

describe('Easy Onboarding Flow, Starter Playbooks & Telegram Auto-Detect API', () => {
  let app: FastifyInstance;
  let cookieHeader: string;
  let testUserId: string;

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: `onboarding_e2e_${Date.now()}@test.local`,
        password: 'Password@123',
        name: 'Onboarding Tester',
        baseCurrency: 'USD',
        accountPreset: 'PROP_FIRM',
        acceptedTerms: true,
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    testUserId = body.data.user.id;
    expect(body.data.user.onboarding).toEqual({
      completed: false,
      skipped: false,
      needsWelcomeWizard: true,
      quickStartDismissed: false,
    });

    const rawCookie = res.headers['set-cookie'];
    cookieHeader = Array.isArray(rawCookie) ? rawCookie[0] : (rawCookie as string);
  });

  afterAll(async () => {
    if (testUserId) {
      await Promise.all([
        Strategy.deleteMany({ userId: testUserId }),
        TradingAccount.deleteMany({ userId: testUserId }),
        Session.deleteMany({ userId: testUserId }),
        User.deleteOne({ _id: testUserId }),
      ]);
    }
    await app.close();
    await disconnectDatabase();
  });

  it('provisions starter TradingAccount with full profile and prop firm defaults on signup', async () => {
    const accounts = await TradingAccount.find({ userId: testUserId }).lean();
    expect(accounts.length).toBe(1);
    expect(accounts[0].accountType).toBe('PROP_FIRM');
    expect(accounts[0].profile?.baseCurrency).toBe('USD');
    expect(accounts[0].profile?.positionModel).toBe('HEDGING');
    expect(accounts[0].propFirmConfig?.enabled).toBe(true);
    expect(accounts[0].propFirmConfig?.dailyLossLimitPercent).toBe(5);
  });

  it('completes guided onboarding wizard, updates account balance, risk, checklist & seeds starter playbooks', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/complete',
      headers: { cookie: cookieHeader },
      payload: {
        account: {
          name: 'The5ers $25K Challenge',
          broker: 'The5ers',
          accountType: 'PROP_FIRM',
          baseCurrency: 'USD',
          initialBalance: 25000,
          propFirmPresetKey: 'THE5ERS_25K',
        },
        riskProfile: 'CONSERVATIVE',
        checklistPreset: 'PROP_SURVIVAL',
        seedStarterPlaybooks: true,
        playbookPack: 'GLOBAL_SMC',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.onboarding.completed).toBe(true);
    expect(body.data.onboarding.needsWelcomeWizard).toBe(false);
    expect(body.data.seededStrategiesCount).toBe(3);

    const acc = await TradingAccount.findOne({ userId: testUserId }).lean();
    expect(acc?.name).toBe('The5ers $25K Challenge');
    expect(Number(acc?.initialBalance?.toString())).toBe(25000);
    expect(Number(acc?.currentBalance?.toString())).toBe(25000);
    expect(acc?.propFirmConfig?.maxLossFloor).toBe(22500);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(meRes.statusCode).toBe(200);
    const me = JSON.parse(meRes.body).data.user;
    expect(me.onboarding.completed).toBe(true);
    expect(me.onboarding.needsWelcomeWizard).toBe(false);
    expect(me.riskSettings.maxRiskPerTradePercent).toBe(0.5);
    expect(me.riskSettings.maxDailyLoss).toBe(375);
    expect(me.preTradeChecklistSettings.enforcementMode).toBe('STRICT');
    expect(me.preTradeChecklistSettings.globalRules.length).toBe(5);
  });

  it('seeds India F&O starter playbooks idempotently without duplicating existing strategies', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/strategies/seed-starters',
      headers: { cookie: cookieHeader },
      payload: { pack: 'INDIA_FNO' },
    });
    expect(first.statusCode).toBe(201);
    const firstBody = JSON.parse(first.body);
    expect(firstBody.data.createdCount).toBe(3);
    expect(firstBody.data.pack).toBe('INDIA_FNO');

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/strategies/seed-starters',
      headers: { cookie: cookieHeader },
      payload: { pack: 'INDIA_FNO' },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = JSON.parse(second.body);
    expect(secondBody.data.createdCount).toBe(0);
    expect(secondBody.data.skippedCount).toBe(3);
  });

  it('persists Quick-Start dismissal state across devices via PATCH /api/v1/onboarding/state', async () => {
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/onboarding/state',
      headers: { cookie: cookieHeader },
      payload: { quickStartDismissed: true },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(JSON.parse(patchRes.body).data.onboarding.quickStartDismissed).toBe(true);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(JSON.parse(meRes.body).data.user.onboarding.quickStartDismissed).toBe(true);
  });

  it('rejects malformed Telegram Bot Token cleanly in /settings/telegram/detect-chat-id', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/settings/telegram/detect-chat-id',
      headers: { cookie: cookieHeader },
      payload: { botToken: 'not-a-valid-token' },
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('INVALID_BOT_TOKEN');
  });
});
