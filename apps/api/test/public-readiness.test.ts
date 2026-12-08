import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { buildApp } from '../src/server.js';
import {
  User,
  Session,
  TradingAccount,
  Trade,
  Attachment,
  HolidayCalendar,
} from '../src/db/models/index.js';
import { resolveUserGeminiApiKey } from '../src/services/ai-gateway.service.js';
import { QuotaService, QuotaExceededError } from '../src/services/quota.service.js';
import { config } from '../src/config.js';
import { encryptSecret } from '../src/services/crypto.service.js';

describe('Public SaaS Launch Readiness: RBAC, MT5 Secrets, CORS, Quotas, BYOK AI, Onboarding & Self-Delete', () => {
  let app: any;
  let userToken = '';
  let userId = '';
  let starterAccountId = '';
  let adminToken = '';
  let adminId = '';
  const ts = Date.now();
  const userEmail = `public-user-${ts}@test.local`;
  const adminEmail = `public-admin-${ts}@test.local`;
  const userPassword = 'PublicUser@123';
  const adminPassword = 'PublicAdmin@123';
  const createdHolidayDate = '2099-01-26';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    // 1. Register standard public user with FOREX_CFD preset (should auto-provision starter account)
    const regUser = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Public Trader',
        email: userEmail,
        password: userPassword,
        baseCurrency: 'USD',
        accountPreset: 'FOREX_CFD',
        acceptedTerms: true,
      },
    });
    expect(regUser.statusCode).toBe(201);
    const uBody = regUser.json();
    userToken = uBody.data.token;
    userId = uBody.data.user.id;
    expect(uBody.data.user.role).toBe('USER');
    expect(uBody.data.user.isDemo).toBe(false);

    // Verify starter TradingAccount was auto-provisioned
    const accounts = await TradingAccount.find({ userId });
    expect(accounts.length).toBe(1);
    expect(accounts[0].accountType).toBe('FOREX');
    expect(accounts[0].baseCurrency).toBe('USD');
    starterAccountId = accounts[0]._id.toString();

    // 2. Register ephemeral admin user
    const regAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Platform Admin',
        email: adminEmail,
        password: adminPassword,
        baseCurrency: 'INR',
      },
    });
    expect(regAdmin.statusCode).toBe(201);
    const aBody = regAdmin.json();
    adminToken = aBody.data.token;
    adminId = aBody.data.user.id;
    await User.updateOne({ _id: adminId }, { $set: { role: 'ADMIN' } });
  });

  afterEach(() => {
    delete process.env.ALLOW_PUBLIC_SERVER_GEMINI_KEY;
    delete process.env.GEMINI_API_KEY;
  });

  afterAll(async () => {
    // STRICT TEST ISOLATION: remove ONLY our ephemeral test users & test holiday
    const ids = [userId, adminId].filter(Boolean);
    if (ids.length > 0) {
      await Promise.all([
        Attachment.deleteMany({ userId: { $in: ids } }),
        Trade.deleteMany({ userId: { $in: ids } }),
        TradingAccount.deleteMany({ userId: { $in: ids } }),
        Session.deleteMany({ userId: { $in: ids } }),
        User.deleteMany({ _id: { $in: ids } }),
      ]);
    }
    await HolidayCalendar.deleteOne({ date: createdHolidayDate, exchange: 'NSE' }).catch(() => {});
    if (app) await app.close();
  });

  it('enforces ADMIN RBAC on global backup trigger, global backup status, and holiday mutations', async () => {
    // Public USER blocked from running full-server backup
    const userBackupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/settings/run-backup',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(userBackupRes.statusCode).toBe(403);
    expect(userBackupRes.json().error.code).toBe('ADMIN_REQUIRED');

    // Public USER system-status hides global backup object and includes per-user quota
    const userStatusRes = await app.inject({
      method: 'GET',
      url: '/api/v1/settings/system-status',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(userStatusRes.statusCode).toBe(200);
    const uStat = userStatusRes.json().data;
    expect(uStat.isAdmin).toBe(false);
    expect(uStat.backup).toBeUndefined();
    expect(uStat.quota.storageLimitBytes).toBeGreaterThan(0);

    // Public USER blocked from mutating global HolidayCalendar
    const userHolidayPost = await app.inject({
      method: 'POST',
      url: '/api/v1/holidays',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { date: createdHolidayDate, exchange: 'NSE', description: 'Unauthorized Holiday' },
    });
    expect(userHolidayPost.statusCode).toBe(403);

    const userHolidaySync = await app.inject({
      method: 'POST',
      url: '/api/v1/holidays/sync',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(userHolidaySync.statusCode).toBe(403);

    // ADMIN succeeds on holiday mutation & sees backup in system-status
    const adminHolidayPost = await app.inject({
      method: 'POST',
      url: '/api/v1/holidays',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { date: createdHolidayDate, exchange: 'NSE', description: 'Admin Verified Holiday' },
    });
    expect(adminHolidayPost.statusCode).toBe(201);

    const adminStatusRes = await app.inject({
      method: 'GET',
      url: '/api/v1/settings/system-status',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminStatusRes.statusCode).toBe(200);
    expect(adminStatusRes.json().data.isAdmin).toBe(true);
  });

  it('blocks unauthenticated MT5 webhooks and enforces per-account cryptographic secrets', async () => {
    // 1. No token -> 401
    const noTokenRes = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/webhook',
      payload: { action: 'HEARTBEAT' },
    });
    expect(noTokenRes.statusCode).toBe(401);
    expect(noTokenRes.json().error.code).toBe('MT5_UNAUTHORIZED');

    // 2. Legacy 'elefin' fallback -> 401 (permanently removed)
    const elefinRes = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/webhook?token=elefin',
      payload: { action: 'HEARTBEAT' },
    });
    expect(elefinRes.statusCode).toBe(401);

    // 3. Screenshot without token -> 401
    const shotNoToken = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/screenshot',
      payload: { imageBase64: 'AAAA' },
    });
    expect(shotNoToken.statusCode).toBe(401);

    // 4. Generate cryptographic secret for starterAccountId
    const rotateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/accounts/${starterAccountId}/mt5-webhook/rotate`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(rotateRes.statusCode).toBe(200);
    const { secret } = rotateRes.json().data;
    expect(secret).toMatch(/^sm_mt5_[a-f0-9]{48}$/);

    // 5. Once secret is configured, raw accountId is REJECTED (401)
    const rawIdRes = await app.inject({
      method: 'POST',
      url: `/api/v1/integrations/mt5/webhook?token=${starterAccountId}`,
      payload: { action: 'HEARTBEAT' },
    });
    expect(rawIdRes.statusCode).toBe(401);

    // 6. Valid cryptographic secret succeeds (200)
    const validSecretRes = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/mt5/webhook',
      headers: { 'x-mt5-secret': secret },
      payload: { action: 'HEARTBEAT' },
    });
    expect(validSecretRes.statusCode).toBe(200);

    // 7. Valid ?token=sm_mt5_... query secret succeeds even if MT5 EA also sends stale legacy InpToken header/body
    const shadowedHeaderRes = await app.inject({
      method: 'POST',
      url: `/api/v1/integrations/mt5/webhook?token=${secret}`,
      headers: { 'x-webhook-token': starterAccountId },
      payload: { token: starterAccountId, action: 'PING' },
    });
    expect(shadowedHeaderRes.statusCode).toBe(200);
    expect(shadowedHeaderRes.json().status).toBe('CONNECTED');

    // 8. Pre-configured MT5 Bridge EA download embeds this account's exact secret & enforces tenant isolation
    const eaDownloadRes = await app.inject({
      method: 'GET',
      url: `/api/v1/accounts/${starterAccountId}/mt5-ea-download`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(eaDownloadRes.statusCode).toBe(200);
    expect(eaDownloadRes.headers['content-disposition']).toContain('SetupMint_MT5_Bridge_');
    expect(eaDownloadRes.body).toContain(`InpToken        = "${secret}"`);
    expect(eaDownloadRes.body).toContain('/api/v1/integrations/mt5/webhook');

    // 9. GET /mt5-webhook includes live EA heartbeat status
    const webhookStatusRes = await app.inject({
      method: 'GET',
      url: `/api/v1/accounts/${starterAccountId}/mt5-webhook`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(webhookStatusRes.statusCode).toBe(200);
    expect(webhookStatusRes.json().data.eaActive).toBe(true);
    expect(typeof webhookStatusRes.json().data.secondsAgo).toBe('number');
  });

  it('rejects spoofed substring CORS origins (e.g. evil-localhost.com and evil.onrender.com)', async () => {
    const evilLocalhost = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil-localhost.com' },
    });
    expect(evilLocalhost.headers['access-control-allow-origin']).toBeUndefined();

    const evilRender = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://attacker.onrender.com' },
    });
    expect(evilRender.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('isolates server GEMINI_API_KEY from public users when ALLOW_PUBLIC_SERVER_GEMINI_KEY=false', () => {
    process.env.GEMINI_API_KEY = 'server-secret-gemini-key';
    process.env.ALLOW_PUBLIC_SERVER_GEMINI_KEY = 'false';

    // Standard public user with no personal key -> NONE
    const publicRes = resolveUserGeminiApiKey({ email: userEmail, role: 'USER', aiSettings: {} });
    expect(publicRes.apiKey).toBeUndefined();
    expect(publicRes.source).toBe('NONE');

    // Standard public user with BYOK key -> USER_BYOK
    const byokRes = resolveUserGeminiApiKey({
      email: userEmail,
      role: 'USER',
      aiSettings: { geminiApiKey: encryptSecret('user-own-gemini-key') },
    });
    expect(byokRes.apiKey).toBe('user-own-gemini-key');
    expect(byokRes.source).toBe('USER_BYOK');

    // Platform ADMIN -> SERVER_DEFAULT
    const adminRes = resolveUserGeminiApiKey({ email: adminEmail, role: 'ADMIN', aiSettings: {} });
    expect(adminRes.apiKey).toBe('server-secret-gemini-key');
    expect(adminRes.source).toBe('SERVER_DEFAULT');
  });

  it('enforces per-user storage quota for standard users while exempting admins', async () => {
    const hugeBytes = (config.maxUserStorageMb + 5) * 1024 * 1024;
    await expect(
      QuotaService.assertStorageQuota(userId, hugeBytes, { email: userEmail, role: 'USER' })
    ).rejects.toThrow(QuotaExceededError);

    await expect(
      QuotaService.assertStorageQuota(adminId, hugeBytes, { email: adminEmail, role: 'ADMIN' })
    ).resolves.toBeUndefined();
  });

  it('supports self-service permanent account deletion with password + confirmation and strict tenant isolation', async () => {
    // Missing confirmation phrase -> 400
    const badConfirm = await app.inject({
      method: 'DELETE',
      url: '/api/v1/settings/account',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { password: userPassword, confirmText: 'WRONG' },
    });
    expect(badConfirm.statusCode).toBe(400);

    // Wrong password -> 401
    const badPwd = await app.inject({
      method: 'DELETE',
      url: '/api/v1/settings/account',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { password: 'WrongPassword@999', confirmText: 'DELETE MY ACCOUNT' },
    });
    expect(badPwd.statusCode).toBe(401);

    // Valid deletion -> 200 and removes ONLY userEmail's records (admin untouched!)
    const okDel = await app.inject({
      method: 'DELETE',
      url: '/api/v1/settings/account',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { password: userPassword, confirmText: 'DELETE MY ACCOUNT' },
    });
    expect(okDel.statusCode).toBe(200);
    expect(await User.findById(userId)).toBeNull();
    expect(await TradingAccount.countDocuments({ userId })).toBe(0);
    expect(await User.findById(adminId)).not.toBeNull(); // Other users completely untouched!
    userId = ''; // Already cleaned up
  });
});
