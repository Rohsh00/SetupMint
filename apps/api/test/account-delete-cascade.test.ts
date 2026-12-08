import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/server.js';
import {
  User,
  Session,
  TradingAccount,
  Trade,
  AccountTransaction,
  DailyJournal,
  WeeklyReview,
  PriceAlert,
  Mt5Command,
  Instrument,
} from '../src/db/models/index.js';

describe('Trading Account Archive, Restore & Permanent Cascade Delete', () => {
  let app: any;
  let token = '';
  let otherToken = '';
  let userId = '';
  let otherUserId = '';
  let targetAccountId = '';
  let keepAccountId = '';
  const ts = Date.now();
  const email = `acct-cascade-${ts}@test.local`;
  const otherEmail = `acct-cascade-other-${ts}@test.local`;
  const password = 'CascadeUser@123';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Cascade Trader',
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

    const otherReg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Other Trader',
        email: otherEmail,
        password,
        baseCurrency: 'USD',
        accountPreset: 'FOREX_CFD',
        acceptedTerms: true,
      },
    });
    expect(otherReg.statusCode).toBe(201);
    otherToken = otherReg.json().data.token;
    otherUserId = otherReg.json().data.user.id;

    // Create two distinct accounts for the primary user
    const acc1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/accounts',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        name: 'Elefin Disposable',
        broker: 'ELEFIN',
        accountType: 'FOREX',
        baseCurrency: 'USD',
        initialBalance: 5000,
      },
    });
    expect(acc1Res.statusCode).toBe(201);
    targetAccountId = acc1Res.json().data.id;

    const acc2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/accounts',
      headers: { Authorization: `Bearer ${token}` },
      payload: {
        name: 'Elefin Keeper',
        broker: 'ELEFIN',
        accountType: 'FOREX',
        baseCurrency: 'USD',
        initialBalance: 10000,
      },
    });
    expect(acc2Res.statusCode).toBe(201);
    keepAccountId = acc2Res.json().data.id;

    // Seed trades on both accounts
    for (const accId of [targetAccountId, keepAccountId]) {
      const tRes = await app.inject({
        method: 'POST',
        url: '/api/v1/trades',
        headers: { Authorization: `Bearer ${token}` },
        payload: {
          accountId: accId,
          symbol: 'XAUUSD',
          assetClass: 'FOREX',
          exchange: 'FOREX',
          marketSegment: 'FOREX',
          direction: 'LONG',
          status: 'CLOSED',
          tradeDate: '2026-12-08',
          entryTime: '2026-12-08T08:00:00.000Z',
          exitTime: '2026-12-08T09:00:00.000Z',
          executionMode: 'SIMPLE',
          simpleExecution: {
            entryPrice: 2650,
            exitPrice: 2660,
            quantity: 0.1,
            contractMultiplier: 100,
          },
        },
      });
      expect(tRes.statusCode).toBe(201);
    }

    // Seed account-scoped transaction, journal, global journal, weekly review, price alert & MT5 command
    await AccountTransaction.create({
      userId,
      accountId: targetAccountId,
      type: 'DEPOSIT',
      amount: 1000,
      currency: 'USD',
      date: new Date('2026-12-08'),
      notes: 'Test deposit',
    });

    await DailyJournal.create({
      userId,
      accountId: targetAccountId,
      scopeKey: targetAccountId,
      date: '2026-12-08',
      notes: 'Account-scoped journal to delete',
    });

    await DailyJournal.create({
      userId,
      scopeKey: 'ALL',
      date: '2026-12-08',
      notes: 'Global journal must stay intact',
    });

    await WeeklyReview.create({
      userId,
      accountId: targetAccountId,
      week: '2026-W50',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      whatWorked: 'Clean setup',
      snapshot: { totalTrades: 1, netPnL: 100 },
    });

    await PriceAlert.create({
      userId,
      accountId: targetAccountId,
      symbol: 'XAUUSD',
      targetPrice: 2700,
      initialPrice: 2650,
      condition: 'CROSSES_ABOVE',
      status: 'ARMED',
    });

    await Mt5Command.create({
      userId,
      accountId: targetAccountId,
      action: 'FETCH_HISTORY',
      symbol: 'XAUUSD',
      status: 'PENDING',
    });
  });

  afterAll(async () => {
    const uids = [userId, otherUserId].filter(Boolean);
    if (uids.length > 0) {
      await Promise.all([
        Trade.deleteMany({ userId: { $in: uids } }),
        AccountTransaction.deleteMany({ userId: { $in: uids } }),
        DailyJournal.deleteMany({ userId: { $in: uids } }),
        WeeklyReview.deleteMany({ userId: { $in: uids } }),
        PriceAlert.deleteMany({ userId: { $in: uids } }),
        Mt5Command.deleteMany({ userId: { $in: uids } }),
        Instrument.deleteMany({ userId: { $in: uids } }),
        TradingAccount.deleteMany({ userId: { $in: uids } }),
        Session.deleteMany({ userId: { $in: uids } }),
        User.deleteMany({ _id: { $in: uids } }),
      ]);
    }
    if (app) await app.close();
  });

  it('returns accurate delete-preview counts and enforces tenant isolation', async () => {
    // Another user cannot preview, restore, or delete this account
    const foreignPreview = await app.inject({
      method: 'GET',
      url: `/api/v1/accounts/${targetAccountId}/delete-preview`,
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(foreignPreview.statusCode).toBe(404);

    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/v1/accounts/${targetAccountId}/delete-preview`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(previewRes.statusCode).toBe(200);
    const counts = previewRes.json().data.counts;
    expect(counts.trades).toBe(1);
    expect(counts.transactions).toBe(1);
    expect(counts.journals).toBe(1);
    expect(counts.weeklyReviews).toBe(1);
    expect(counts.priceAlerts).toBe(1);
    expect(counts.mt5Commands).toBe(1);
  });

  it('archives account safely without losing trades and restores it back to ACTIVE', async () => {
    const archiveRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/accounts/${targetAccountId}?mode=archive`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.json().mode).toBe('ARCHIVED');

    const archivedDoc = await TradingAccount.findById(targetAccountId).lean();
    expect(archivedDoc?.status).toBe('ARCHIVED');
    expect(await Trade.countDocuments({ userId, accountId: targetAccountId })).toBe(1);

    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/v1/accounts/${targetAccountId}/restore`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json().data.status).toBe('ACTIVE');
  });

  it('requires exact name confirmation and cascades permanent deletion without touching other accounts or global journals', async () => {
    // Missing or wrong confirmName -> 400 CONFIRMATION_REQUIRED
    const badConfirmRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/accounts/${targetAccountId}?mode=permanent&confirmName=WrongName`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(badConfirmRes.statusCode).toBe(400);
    expect(badConfirmRes.json().error.code).toBe('CONFIRMATION_REQUIRED');

    // Valid confirmName -> permanent cascade delete
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/accounts/${targetAccountId}?mode=permanent&confirmName=${encodeURIComponent('Elefin Disposable')}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json().mode).toBe('DELETED');

    const deletedCounts = deleteRes.json().data.deletedCounts;
    expect(deletedCounts.trades).toBe(1);
    expect(deletedCounts.transactions).toBe(1);
    expect(deletedCounts.journals).toBe(1);
    expect(deletedCounts.weeklyReviews).toBe(1);
    expect(deletedCounts.priceAlerts).toBe(1);
    expect(deletedCounts.mt5Commands).toBe(1);

    // Target account & all related records are gone
    expect(await TradingAccount.findById(targetAccountId)).toBeNull();
    expect(await Trade.countDocuments({ userId, accountId: targetAccountId })).toBe(0);
    expect(await AccountTransaction.countDocuments({ userId, accountId: targetAccountId })).toBe(0);
    expect(await DailyJournal.countDocuments({ userId, scopeKey: targetAccountId })).toBe(0);
    expect(await WeeklyReview.countDocuments({ userId, accountId: targetAccountId })).toBe(0);
    expect(await PriceAlert.countDocuments({ userId, accountId: targetAccountId })).toBe(0);
    expect(await Mt5Command.countDocuments({ userId, accountId: targetAccountId })).toBe(0);

    // Keeper account, its trades, and global ALL journal remain 100% untouched
    expect(await TradingAccount.findById(keepAccountId)).not.toBeNull();
    expect(await Trade.countDocuments({ userId, accountId: keepAccountId })).toBe(1);
    expect(await DailyJournal.countDocuments({ userId, scopeKey: 'ALL' })).toBe(1);
  });
});
