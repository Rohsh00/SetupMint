/**
 * SetupMint — Hybrid Password Reset Service (Telegram OTP + Optional Email OTP + Audit Trail)
 *
 * Security invariants:
 * 1. Never resets a password without a verified cryptographically random 6-digit OTP.
 * 2. Stores ONLY keyed SHA-256 hashes of OTPs in MongoDB (10-minute TTL, max 5 attempts).
 * 3. Uses constant-time comparison (crypto.timingSafeEqual) to prevent timing attacks.
 * 4. Anti-enumeration: requestPasswordReset always returns a generic response regardless of email existence.
 * 5. Revokes all active sessions, deletes used tokens (no replay), logs AuditLog, and sends security confirmation.
 */

import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { User, Session, PasswordResetToken, AuditLog, PasswordResetChannel } from '../db/models/index.js';
import { config } from '../config.js';
import { isDemoEmail } from '../middleware/auth.js';
import { safeDecryptSecret } from './crypto.service.js';
import { TelegramAlertService } from './telegram-alert.service.js';

export const PASSWORD_RESET_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const PASSWORD_RESET_MAX_ATTEMPTS = 5;

const GENERIC_REQUEST_MESSAGE =
  'If this account has Telegram or Email recovery configured, a 6-digit verification code has been sent (valid for 10 minutes). If neither channel is linked, ask the server admin to run: npm run auth:reset-password.';

export interface IPasswordResetRequestResult {
  message: string;
  expiresInMinutes: number;
}

export interface IPasswordResetConfirmResult {
  success: boolean;
  statusCode: number;
  code?: string;
  message: string;
}

export class PasswordResetService {
  static hashOtp(userId: string, otp: string): string {
    return crypto
      .createHmac('sha256', config.sessionSecret || 'setupmint-otp-secret')
      .update(`${userId}:${otp.trim()}`)
      .digest('hex');
  }

  private static verifyOtpHash(expectedHash: string, candidateHash: string): boolean {
    try {
      const a = Buffer.from(expectedHash, 'hex');
      const b = Buffer.from(candidateHash, 'hex');
      if (a.length !== b.length || a.length === 0) return false;
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  private static resolveUserTelegramCreds(user: any): { botToken: string; chatId: string } | null {
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const chatId = user?.liveWatcherSettings?.telegramChatId
      ? String(user.liveWatcherSettings.telegramChatId).trim()
      : '';
    if (!chatId) return null;

    let botToken = '';
    if (rawToken) {
      botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? '' : rawToken);
    }
    if (!botToken && config.telegramBotToken) {
      botToken = config.telegramBotToken;
    }
    if (!botToken) return null;

    return { botToken, chatId };
  }

  private static async sendEmailOtp(toEmail: string, otp: string): Promise<boolean> {
    const apiKey = process.env.RESEND_API_KEY?.trim() || config.resendApiKey;
    if (!apiKey) return false;

    const from = process.env.EMAIL_FROM?.trim() || config.emailFrom;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [toEmail],
          subject: 'SetupMint — Your 6-Digit Password Reset Code',
          text:
            `SetupMint Password Reset Code\n\n` +
            `Your 6-digit verification code is: ${otp}\n\n` +
            `This code expires in 10 minutes (max ${PASSWORD_RESET_MAX_ATTEMPTS} attempts).\n` +
            `If you did not request a password reset, you can safely ignore this email — your password has not changed.`,
          html:
            `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #0f172a; color: #f8fafc; border-radius: 12px;">` +
            `<h2 style="margin: 0 0 12px; color: #10b981;">SetupMint Password Reset</h2>` +
            `<p style="margin: 0 0 16px; color: #cbd5e1; font-size: 14px;">Use the 6-digit verification code below to reset your SetupMint password:</p>` +
            `<div style="font-size: 32px; font-weight: 800; letter-spacing: 8px; text-align: center; padding: 16px; background: #1e293b; border-radius: 8px; color: #ffffff; font-family: monospace;">${otp}</div>` +
            `<p style="margin: 16px 0 0; color: #94a3b8; font-size: 12px;">Expires in <strong>10 minutes</strong> (max ${PASSWORD_RESET_MAX_ATTEMPTS} attempts). If you did not request this reset, ignore this message — your password has not changed.</p>` +
            `</div>`,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Step 1: Generates a CSPRNG 6-digit OTP, stores its keyed SHA-256 hash with 10m TTL,
   * and delivers it via Telegram and/or Email. Always returns a generic anti-enumeration response.
   */
  static async requestPasswordReset(
    email: string,
    meta?: { ipAddress?: string; userAgent?: string }
  ): Promise<IPasswordResetRequestResult> {
    const normalizedEmail = email.toLowerCase().trim();
    if (isDemoEmail(normalizedEmail)) {
      return {
        message: GENERIC_REQUEST_MESSAGE,
        expiresInMinutes: 10,
      };
    }
    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return {
        message: GENERIC_REQUEST_MESSAGE,
        expiresInMinutes: 10,
      };
    }

    const tgCreds = this.resolveUserTelegramCreds(user);
    const hasEmailProvider = Boolean(process.env.RESEND_API_KEY?.trim() || config.resendApiKey);

    if (!tgCreds && !hasEmailProvider) {
      await AuditLog.create({
        userId: user._id,
        entityType: 'User',
        entityId: user._id.toString(),
        action: 'PASSWORD_RESET_NO_CHANNEL',
        diff: { reason: 'Neither Telegram nor Email delivery configured' },
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
      }).catch(() => {});

      return {
        message: GENERIC_REQUEST_MESSAGE,
        expiresInMinutes: 10,
      };
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = this.hashOtp(user._id.toString(), otp);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_OTP_TTL_MS);

    let telegramDelivered = false;
    let emailDelivered = false;

    if (tgCreds) {
      const msg =
        `🔐 <b>SetupMint Password Reset Code</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `Your 6-digit verification code is:\n\n` +
        `<code>${otp}</code>\n\n` +
        `⏳ Expires in <b>10 minutes</b> (max ${PASSWORD_RESET_MAX_ATTEMPTS} attempts).\n` +
        `⚠️ <i>If you did NOT request this reset, ignore this message — your password has NOT changed.</i>`;

      const sent = await TelegramAlertService.sendMessage(tgCreds.botToken, tgCreds.chatId, msg);
      telegramDelivered = Boolean(sent);
    }

    if (hasEmailProvider) {
      emailDelivered = await this.sendEmailOtp(normalizedEmail, otp);
    }

    if (telegramDelivered || emailDelivered) {
      const channel: PasswordResetChannel =
        telegramDelivered && emailDelivered ? 'BOTH' : telegramDelivered ? 'TELEGRAM' : 'EMAIL';

      // Replace any previous pending OTP for this user
      await PasswordResetToken.deleteMany({ userId: user._id });
      await PasswordResetToken.create({
        userId: user._id,
        email: normalizedEmail,
        otpHash,
        channel,
        attempts: 0,
        expiresAt,
      });

      await AuditLog.create({
        userId: user._id,
        entityType: 'User',
        entityId: user._id.toString(),
        action: 'PASSWORD_RESET_REQUESTED',
        diff: { channel },
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
      }).catch(() => {});
    }

    return {
      message: GENERIC_REQUEST_MESSAGE,
      expiresInMinutes: 10,
    };
  }

  /**
   * Step 2: Verifies the 6-digit OTP hash, expiry, and attempt limit before updating passwordHash.
   * Revokes all active sessions, deletes used tokens, records AuditLog, and alerts Telegram.
   */
  static async confirmPasswordReset(params: {
    email: string;
    otp: string;
    newPassword: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<IPasswordResetConfirmResult> {
    const normalizedEmail = params.email.toLowerCase().trim();
    const cleanOtp = params.otp.trim();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return {
        success: false,
        statusCode: 400,
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Verification code is invalid or has expired. Please request a new code.',
      };
    }

    const tokenDoc = await PasswordResetToken.findOne({
      userId: user._id,
      email: normalizedEmail,
    }).sort({ createdAt: -1 });

    if (!tokenDoc || tokenDoc.expiresAt.getTime() <= Date.now()) {
      if (tokenDoc) {
        await PasswordResetToken.deleteOne({ _id: tokenDoc._id }).catch(() => {});
      }
      return {
        success: false,
        statusCode: 400,
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Verification code is invalid or has expired. Please request a new code.',
      };
    }

    if (tokenDoc.attempts >= PASSWORD_RESET_MAX_ATTEMPTS) {
      await PasswordResetToken.deleteOne({ _id: tokenDoc._id }).catch(() => {});
      return {
        success: false,
        statusCode: 429,
        code: 'TOO_MANY_ATTEMPTS',
        message: 'Too many invalid verification attempts. Please request a new code.',
      };
    }

    const candidateHash = this.hashOtp(user._id.toString(), cleanOtp);
    const isMatch = this.verifyOtpHash(tokenDoc.otpHash, candidateHash);

    if (!isMatch) {
      const updated = await PasswordResetToken.findOneAndUpdate(
        { _id: tokenDoc._id },
        { $inc: { attempts: 1 } },
        { new: true }
      );
      if (updated && updated.attempts >= PASSWORD_RESET_MAX_ATTEMPTS) {
        await PasswordResetToken.deleteOne({ _id: tokenDoc._id }).catch(() => {});
        return {
          success: false,
          statusCode: 429,
          code: 'TOO_MANY_ATTEMPTS',
          message: 'Too many invalid verification attempts. Please request a new code.',
        };
      }
      return {
        success: false,
        statusCode: 400,
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Verification code is invalid or has expired. Please request a new code.',
      };
    }

    // Verified — update password, invalidate all reset tokens, revoke all active sessions
    user.passwordHash = await bcrypt.hash(params.newPassword, 10);
    await user.save();

    await PasswordResetToken.deleteMany({ userId: user._id });
    await Session.deleteMany({ userId: user._id }).catch(() => {});

    await AuditLog.create({
      userId: user._id,
      entityType: 'User',
      entityId: user._id.toString(),
      action: 'PASSWORD_RESET_COMPLETED',
      diff: { channel: tokenDoc.channel },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    }).catch(() => {});

    // Notify user via Telegram if linked
    const tgCreds = this.resolveUserTelegramCreds(user);
    if (tgCreds) {
      await TelegramAlertService.sendMessage(
        tgCreds.botToken,
        tgCreds.chatId,
        `✅ <b>SetupMint Password Changed</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `Your password was reset successfully and all active sessions have been signed out.\n\n` +
          `⚠️ <i>If you did not perform this change, reset your password immediately and review your connected Telegram/API tokens.</i>`
      ).catch(() => {});
    }

    return {
      success: true,
      statusCode: 200,
      message: 'Password updated successfully. All active sessions have been signed out. Please sign in with your new password.',
    };
  }
}
