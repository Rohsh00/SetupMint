import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { buildApp } from '../src/server.js';
import { connectDatabase } from '../src/db/connection.js';
import { User, PriceAlert } from '../src/db/models/index.js';
import { GlobalCfdCandleProvider } from '../src/services/market-data/global-cfd.provider.js';

describe('Price Alerts API Integration (/api/v1/price-alerts)', () => {
  let app: any;
  let tokenA = '';
  let tokenB = '';
  let userIdA = '';
  let userIdB = '';

  const emailA = `price-alert-a-${Date.now()}@test.local`;
  const emailB = `price-alert-b-${Date.now()}@test.local`;

  beforeAll(async () => {
    await connectDatabase();
    app = await buildApp();
    await app.ready();

    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { name: 'Alert User A', email: emailA, password: 'TestPassword@123' },
    });
    expect(regA.statusCode).toBe(201);
    tokenA = regA.json().data?.token || regA.json().token;
    userIdA = regA.json().data?.user?.id || regA.json().user?.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { name: 'Alert User B', email: emailB, password: 'TestPassword@123' },
    });
    expect(regB.statusCode).toBe(201);
    tokenB = regB.json().data?.token || regB.json().token;
    userIdB = regB.json().data?.user?.id || regB.json().user?.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const uid of [userIdA, userIdB].filter(Boolean)) {
      await PriceAlert.deleteMany({ userId: uid });
      await User.deleteOne({ _id: uid });
    }
    if (app) {
      await app.close();
    }
  });

  it('1. Rejects invalid targetPrice or missing symbol with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/price-alerts',
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: { symbol: 'XAUUSD', targetPrice: -50 },
    });
    expect(res.statusCode).toBe(400);
  });

  it('2. Creates, lists, filters, enforces tenant isolation, and cancels a price alert', async () => {
    vi.spyOn(GlobalCfdCandleProvider, 'getLiveQuotes').mockResolvedValue(
      new Map([['XAUUSD', { ltp: 2650, timestamp: Date.now() }]]) as any
    );

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/price-alerts',
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: {
        symbol: 'xauusd',
        targetPrice: 2680,
        isRecurring: false,
        note: 'London breakout level',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().data;
    expect(created.symbol).toBe('XAUUSD');
    expect(created.condition).toBe('CROSSES_ABOVE');
    expect(created.status).toBe('ARMED');

    // List with symbol filter for User A
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/price-alerts?symbol=XAUUSD&status=ARMED',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data.length).toBe(1);

    // Tenant isolation: User B cannot see or cancel User A's alert
    const listB = await app.inject({
      method: 'GET',
      url: '/api/v1/price-alerts',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().data.length).toBe(0);

    const delB = await app.inject({
      method: 'DELETE',
      url: `/api/v1/price-alerts/${created._id}`,
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(delB.statusCode).toBe(404);

    // User A cancels alert cleanly
    const delA = await app.inject({
      method: 'DELETE',
      url: `/api/v1/price-alerts/${created._id}`,
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(delA.statusCode).toBe(200);
    expect(delA.json().data.status).toBe('CANCELLED');
  });
});
