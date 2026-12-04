import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { buildApp } from '../src/server.js';
import { User, Session, PasswordResetToken, AuditLog } from '../src/db/models/index.js';
import { TelegramAlertService } from '../src/services/telegram-alert.service.js';
import { encryptSecret } from '../src/services/crypto.service.js';

describe('Secure Hybrid Forgot Password (Telegram OTP + Optional Email OTP)', () => {
  let app: any;
  let userId: string;
  let originalSessionToken: string;
  const email = `pwd-reset-${Date.now()}@test.local`;
  const initialPassword = 'OldPassword@123';
  const updatedPassword = 'NewSecurePassword@456';
  const telegramChatId = '884422119';
  const telegramBotToken = '999888:test-reset-bot-token';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Password Reset Tester',
        email,
        password: initialPassword,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const body = regRes.json();
    userId = body.data.user.id;
    originalSessionToken = body.data.token;

    // Link encrypted Telegram credentials on this ephemeral test user
    await User.updateOne(
      { _id: userId },
      {
        $set: {
          'liveWatcherSettings.telegramAlertsEnabled': true,
          'liveWatcherSettings.telegramBotToken': encryptSecret(telegramBotToken),
          'liveWatcherSettings.telegramChatId': telegramChatId,
        },
      }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.RESEND_API_KEY;
  });

  afterAll(async () => {
    // STRICT TEST ISOLATION: delete ONLY our ephemeral test user's records
    if (userId) {
      await Promise.all([
        PasswordResetToken.deleteMany({ userId }),
        Session.deleteMany({ userId }),
        AuditLog.deleteMany({ userId }),
        User.deleteOne({ _id: userId }),
      ]);
    }
    if (app) await app.close();
  });

  it('rejects legacy unverified POST /forgot-password without OTP and leaves password intact', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      payload: {
        email,
        newPassword: 'AttackerPassword@999',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');

    // Original password still works
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: initialPassword },
    });
    expect(loginRes.statusCode).toBe(200);
  });

  it('prevents email enumeration by returning 200 OK generic response for unknown email', async () => {
    const unknownEmail = `nobody-${Date.now()}@test.local`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/request',
      payload: { email: unknownEmail },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    expect(res.json().message).toContain('6-digit verification code');

    const count = await PasswordResetToken.countDocuments({ email: unknownEmail });
    expect(count).toBe(0);
  });

  it('sends 6-digit Telegram OTP, stores only hashed OTP, enforces attempt limit, and resets password on valid OTP', async () => {
    const sentMessages: Array<{ botToken: string; chatId: string | number; text: string }> = [];
    vi.spyOn(TelegramAlertService as any, 'sendMessage').mockImplementation(
      async (botToken: any, chatId: any, text: any) => {
        sentMessages.push({ botToken, chatId, text });
        return { ok: true, result: { message_id: 777 } };
      }
    );

    // Step 1: Request OTP
    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/request',
      payload: { email },
    });
    expect(reqRes.statusCode).toBe(200);
    expect(sentMessages.length).toBe(1);
    expect(sentMessages[0].chatId).toBe(telegramChatId);

    const otpMatch = sentMessages[0].text.match(/<code>(\d{6})<\/code>/);
    expect(otpMatch).not.toBeNull();
    const realOtp = otpMatch![1];

    // Verify stored token does NOT contain plaintext OTP
    const tokenDoc = await PasswordResetToken.findOne({ userId }).lean();
    expect(tokenDoc).not.toBeNull();
    expect(tokenDoc!.otpHash).not.toContain(realOtp);
    expect(tokenDoc!.channel).toBe('TELEGRAM');

    // Wrong OTP should fail and increment attempts
    const wrongOtp = realOtp === '000000' ? '111111' : '000000';
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/confirm',
      payload: { email, otp: wrongOtp, newPassword: updatedPassword },
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error.code).toBe('INVALID_OR_EXPIRED_OTP');

    const afterBad = await PasswordResetToken.findOne({ userId }).lean();
    expect(afterBad!.attempts).toBe(1);

    // Confirm with valid OTP
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/confirm',
      payload: { email, otp: realOtp, newPassword: updatedPassword },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().success).toBe(true);

    // Used token is deleted (cannot be replayed)
    expect(await PasswordResetToken.countDocuments({ userId })).toBe(0);
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/confirm',
      payload: { email, otp: realOtp, newPassword: 'AnotherPassword@789' },
    });
    expect(replayRes.statusCode).toBe(400);

    // Existing sessions were revoked
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${originalSessionToken}` },
    });
    expect(meRes.statusCode).toBe(401);

    // Old password rejected, new password works
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: initialPassword },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: updatedPassword },
    });
    expect(newLogin.statusCode).toBe(200);

    // Telegram confirmation alert was sent + AuditLog recorded
    expect(sentMessages.length).toBe(2);
    expect(sentMessages[1].text).toContain('Password Changed');
    const audits = await AuditLog.find({ userId, action: { $in: ['PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_COMPLETED'] } });
    expect(audits.length).toBe(2);
  });

  it('rejects expired OTP and locks out after 5 invalid attempts', async () => {
    vi.spyOn(TelegramAlertService as any, 'sendMessage').mockResolvedValue({ ok: true });

    // 1. Expired token check
    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/request',
      payload: { email },
    });
    expect(reqRes.statusCode).toBe(200);

    await PasswordResetToken.updateOne({ userId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const expRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/confirm',
      payload: { email, otp: '123456', newPassword: 'ExpiredAttempt@123' },
    });
    expect(expRes.statusCode).toBe(400);
    expect(expRes.json().error.code).toBe('INVALID_OR_EXPIRED_OTP');

    // 2. Max 5 wrong attempts lockout
    const reqRes2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/request',
      payload: { email },
    });
    expect(reqRes2.statusCode).toBe(200);

    await PasswordResetToken.updateOne({ userId }, { $set: { attempts: 4 } });
    const fifthFail = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/confirm',
      payload: { email, otp: '000001', newPassword: 'LockoutAttempt@123' },
    });
    expect(fifthFail.statusCode).toBe(429);
    expect(fifthFail.json().error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(await PasswordResetToken.countDocuments({ userId })).toBe(0);
  });

  it('delivers OTP via Resend email API when RESEND_API_KEY is configured', async () => {
    process.env.RESEND_API_KEY = 're_test_key_123';
    vi.spyOn(TelegramAlertService as any, 'sendMessage').mockResolvedValue(null);

    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'email_123' }),
    } as any);

    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password/request',
      payload: { email },
    });
    expect(reqRes.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({ method: 'POST' })
    );

    const tokenDoc = await PasswordResetToken.findOne({ userId }).lean();
    expect(tokenDoc?.channel).toBe('EMAIL');
  });
});
