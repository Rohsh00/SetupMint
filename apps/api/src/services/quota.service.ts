/**
 * SetupMint — Per-User Multi-Tenant Resource Quota Service
 *
 * Protects shared MongoDB Atlas & Cloudflare R2 infrastructure from abusive public signups.
 * Platform admins (config.adminEmails / role === 'ADMIN') are exempt from standard user quotas.
 */

import mongoose from 'mongoose';
import { Attachment, Trade, User } from '../db/models/index.js';
import { config } from '../config.js';
import { isAdminUser } from '../middleware/auth.js';

export class QuotaExceededError extends Error {
  statusCode = 429;
  code = 'QUOTA_EXCEEDED';

  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

export class QuotaService {
  private static async checkIsAdmin(
    userId: string | mongoose.Types.ObjectId,
    user?: { role?: string; email?: string } | null
  ): Promise<boolean> {
    if (user) return isAdminUser(user);
    const doc = await User.findById(userId).select('role email').lean();
    return isAdminUser(doc as any);
  }

  static async getStorageUsedBytes(userId: string | mongoose.Types.ObjectId): Promise<number> {
    const uId = typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId;
    const agg = await Attachment.aggregate([
      { $match: { userId: uId } },
      { $group: { _id: null, total: { $sum: { $ifNull: ['$sizeBytes', 0] } } } },
    ]);
    return Number(agg[0]?.total || 0);
  }

  static async assertStorageQuota(
    userId: string | mongoose.Types.ObjectId,
    incomingBytes: number,
    user?: { role?: string; email?: string } | null
  ): Promise<void> {
    if (await this.checkIsAdmin(userId, user)) return;

    const limitMb = Math.max(1, config.maxUserStorageMb || 100);
    const limitBytes = limitMb * 1024 * 1024;
    const usedBytes = await this.getStorageUsedBytes(userId);

    if (usedBytes + Math.max(0, incomingBytes) > limitBytes) {
      throw new QuotaExceededError(
        `Storage quota exceeded (${limitMb} MB max per account). Please delete older attachments or voice notes to free up space.`
      );
    }
  }

  static async assertTradeQuota(
    userId: string | mongoose.Types.ObjectId,
    incomingCount = 1,
    user?: { role?: string; email?: string } | null
  ): Promise<void> {
    if (await this.checkIsAdmin(userId, user)) return;

    const limit = Math.max(100, config.maxUserTrades || 10000);
    const current = await Trade.countDocuments({ userId });
    if (current + Math.max(1, incomingCount) > limit) {
      throw new QuotaExceededError(
        `Trade ledger limit reached (${limit.toLocaleString()} trades max per account). Export and archive older trades to continue.`
      );
    }
  }

  static async assertVoiceNoteDailyQuota(
    userId: string | mongoose.Types.ObjectId,
    user?: { role?: string; email?: string } | null
  ): Promise<void> {
    if (await this.checkIsAdmin(userId, user)) return;

    const limit = Math.max(1, config.maxUserVoiceNotesPerDay || 25);
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const todayCount = await Attachment.countDocuments({
      userId,
      category: 'VOICE_NOTE',
      createdAt: { $gte: startOfUtcDay },
    });

    if (todayCount >= limit) {
      throw new QuotaExceededError(
        `Daily voice note limit reached (${limit} voice recordings per day). Please try again tomorrow.`
      );
    }
  }

  static async getUserQuotaUsage(
    userId: string | mongoose.Types.ObjectId,
    user?: { role?: string; email?: string } | null
  ) {
    const admin = await this.checkIsAdmin(userId, user);
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const [storageUsedBytes, tradeCount, voiceNotesToday] = await Promise.all([
      this.getStorageUsedBytes(userId),
      Trade.countDocuments({ userId }),
      Attachment.countDocuments({
        userId,
        category: 'VOICE_NOTE',
        createdAt: { $gte: startOfUtcDay },
      }),
    ]);

    return {
      isAdmin: admin,
      storageUsedBytes,
      storageLimitBytes: (config.maxUserStorageMb || 100) * 1024 * 1024,
      tradeCount,
      tradeLimit: config.maxUserTrades || 10000,
      voiceNotesToday,
      voiceNoteDailyLimit: config.maxUserVoiceNotesPerDay || 25,
    };
  }
}
