import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import {
  loginSchema,
  registerSchema,
  forgotPasswordRequestSchema,
  forgotPasswordConfirmSchema,
  DEFAULT_LIVE_WATCHER_SETTINGS,
} from '@tradevault/shared';
import { Session, Trade, TradingAccount, User, buildDefaultAccountProfile } from '../db/models/index.js';
import { config } from '../config.js';
import {
  clearSession,
  clearSessionCookie,
  createSession,
  hashSessionToken,
  isAdminUser,
  isDemoEmail,
  requireAuth,
  SESSION_COOKIE_NAME,
} from '../middleware/auth.js';
import { validateObjectIdParam } from '../middleware/validate.js';
import { PasswordResetService } from '../services/password-reset.service.js';
import { resolveUserGeminiApiKey } from '../services/ai-gateway.service.js';
import { PreTradeChecklistService } from '../services/pre-trade-checklist.service.js';

let activeDemoSeedPromise: Promise<void> | null = null;

export const authRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // Register with stricter rate limiting
  app.post(
    '/register',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute',
        },
      },
    },
    async (req, reply) => {
    const parseResult = registerSchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid registration details',
          details: parseResult.error.format(),
        },
      });
    }

    const { email, password, name, baseCurrency, accountPreset } = parseResult.data;

    const existing = await User.findOne({ email });
    if (existing) {
      return reply.status(409).send({
        success: false,
        error: { code: 'USER_EXISTS', message: 'A user with this email already exists' },
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const resolvedRole = isAdminUser({ email }) ? 'ADMIN' : 'USER';
    const initialOnboarding = {
      completed: false,
      skipped: false,
      needsWelcomeWizard: true,
      quickStartDismissed: false,
    };
    const user = await User.create({
      email,
      passwordHash,
      name,
      role: resolvedRole,
      baseCurrency: baseCurrency || (accountPreset === 'INDIA_EQUITIES_FNO' ? 'INR' : 'USD'),
      theme: 'dark',
      onboarding: initialOnboarding,
    });

    // Auto-provision starter TradingAccount with full resolved profile & prop defaults
    if (accountPreset) {
      const starterCurrency = (user.baseCurrency || 'USD').toUpperCase();
      const presetConfig =
        accountPreset === 'INDIA_EQUITIES_FNO'
          ? {
              name: 'Primary NSE / F&O Account',
              broker: 'Manual / Indian Broker',
              accountType: 'FUTURES_OPTIONS' as const,
              baseCurrency: 'INR',
              initialBalance: '100000.00',
            }
          : accountPreset === 'PROP_FIRM'
          ? {
              name: 'Prop Firm Challenge Account',
              broker: 'The5ers',
              accountType: 'PROP_FIRM' as const,
              baseCurrency: 'USD',
              initialBalance: '10000.00',
            }
          : accountPreset === 'FOREX_CFD'
          ? {
              name: 'Primary Forex & CFD Account',
              broker: 'MT5 / CFD Broker',
              accountType: 'FOREX' as const,
              baseCurrency: 'USD',
              initialBalance: '10000.00',
            }
          : {
              name: 'Primary Trading Account',
              broker: 'Manual',
              accountType: 'EQUITY' as const,
              baseCurrency: starterCurrency,
              initialBalance: '10000.00',
            };

      const decBalance = mongoose.Types.Decimal128.fromString(presetConfig.initialBalance);
      const isProp = presetConfig.accountType === 'PROP_FIRM';
      const draftAccount: any = {
        userId: user._id,
        name: presetConfig.name,
        broker: presetConfig.broker,
        accountType: presetConfig.accountType,
        baseCurrency: presetConfig.baseCurrency,
        initialBalance: decBalance,
        currentBalance: decBalance,
        status: 'ACTIVE',
        ...(isProp
          ? {
              propFirmConfig: {
                enabled: true,
                firm: 'THE5ERS',
                planName: 'High Stakes $10K (Phase 1)',
                phase: 'PHASE_1',
                initialBalance: 10000,
                targetProfitPercent: 8,
                dailyLossLimitPercent: 5,
                dailyLossReference: 'MAX_BALANCE_EQUITY_EOD',
                maxLossLimitPercent: 10,
                maxLossType: 'STATIC_FROM_INITIAL',
                maxLossFloor: 9000,
                minTradingDays: 3,
                newsTradingAllowed: true,
                weekendHoldingAllowed: true,
                currentPhaseStartedAt: new Date().toISOString().slice(0, 10),
                status: 'ACTIVE',
              },
              propFirm: {
                firmKey: 'THE5ERS',
                planKey: 'THE5ERS_10K',
                phase: 'PHASE_1',
                startingBalance: 10000,
                phaseStartedAt: new Date().toISOString().slice(0, 10),
                status: 'ACTIVE',
              },
            }
          : {}),
      };
      draftAccount.profile = buildDefaultAccountProfile(draftAccount);
      await TradingAccount.create(draftAccount).catch(() => {});
    }

    const token = await createSession(user._id.toString(), req, reply);

    return reply.status(201).send({
      success: true,
      data: {
        user: {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          role: resolvedRole,
          isDemo: false,
          baseCurrency: user.baseCurrency,
          theme: user.theme,
          defaultAccountScope: user.defaultAccountScope || 'ALL',
          onboarding: initialOnboarding,
        },
        token,
      },
    });
  });

  // Login with stricter rate limiting & token rotation
  app.post(
    '/login',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 minute',
        },
      },
    },
    async (req, reply) => {
    const parseResult = loginSchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Email and password required',
          details: parseResult.error.format(),
        },
      });
    }

    const { email, password } = parseResult.data;
    let user = await User.findOne({ email });

    // Auto-seed and provision demo account if requested via the Login Seed Demo Account button
    if (email === 'trader@tradevault.local' && password === 'TradeVault@123') {
      let needsSeed = false;
      if (!user) {
        needsSeed = true;
      } else {
        const tradeCount = await Trade.countDocuments({ userId: user._id });
        const openTradeCount = await Trade.countDocuments({ userId: user._id, status: 'OPEN' });
        if (tradeCount === 0 || openTradeCount < 2) {
          needsSeed = true;
        }
      }

      if (needsSeed) {
        if (!activeDemoSeedPromise) {
          req.log.info('[Auth] Demo account missing or out of date. Seeding demo dataset with live trades...');
          activeDemoSeedPromise = (async () => {
            const { SetupMintSeedEngine } = await import('../seed/seed-engine.js');
            await SetupMintSeedEngine.run({
              profile: 'active-trader',
              density: 'minimal',
              randomSeed: 42,
            });
          })().finally(() => {
            activeDemoSeedPromise = null;
          });
        }
        await activeDemoSeedPromise;
        user = await User.findOne({ email });
      }
    }

    if (!user) {
      return reply.status(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return reply.status(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    }

    // Token Rotation on login: revoke previous session if one was passed in cookie/header
    let existingToken = req.cookies[SESSION_COOKIE_NAME];
    if (!existingToken && req.headers.authorization?.startsWith('Bearer ')) {
      existingToken = req.headers.authorization.slice(7);
    }
    if (existingToken) {
      const existingHash = hashSessionToken(existingToken);
      await Session.deleteMany({
        $or: [{ tokenHash: existingHash }, { token: existingToken }],
      }).catch(() => {});
    }

    const token = await createSession(user._id.toString(), req, reply);

    return reply.send({
      success: true,
      data: {
        user: {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          role: isAdminUser(user) ? 'ADMIN' : 'USER',
          isDemo: isDemoEmail(user.email),
          baseCurrency: user.baseCurrency,
          theme: user.theme,
          defaultAccountScope: user.defaultAccountScope || 'ALL',
          onboarding: {
            completed: Boolean(user.onboarding?.completed),
            skipped: Boolean(user.onboarding?.skipped),
            needsWelcomeWizard: Boolean(user.onboarding?.needsWelcomeWizard),
            quickStartDismissed: Boolean(user.onboarding?.quickStartDismissed),
            ...(user.onboarding?.completedAt ? { completedAt: new Date(user.onboarding.completedAt).toISOString() } : {}),
          },
        },
        token,
      },
    });
  });

  // Dedicated one-click demo login route
  app.post(
    '/demo-login',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
        },
      },
    },
    async (req, reply) => {
      const email = 'trader@tradevault.local';
      let user = await User.findOne({ email });
      let needsSeed = false;

      if (!user) {
        needsSeed = true;
      } else {
        const tradeCount = await Trade.countDocuments({ userId: user._id });
        const openTradeCount = await Trade.countDocuments({ userId: user._id, status: 'OPEN' });
        if (tradeCount === 0 || openTradeCount < 2) {
          needsSeed = true;
        }
      }

      if (needsSeed) {
        if (!activeDemoSeedPromise) {
          req.log.info('[Auth] Demo account missing or out of date. Seeding demo dataset with live trades...');
          activeDemoSeedPromise = (async () => {
            const { SetupMintSeedEngine } = await import('../seed/seed-engine.js');
            await SetupMintSeedEngine.run({
              profile: 'active-trader',
              density: 'minimal',
              randomSeed: 42,
            });
          })().finally(() => {
            activeDemoSeedPromise = null;
          });
        }
        await activeDemoSeedPromise;
        user = await User.findOne({ email });
      }

      if (!user) {
        return reply.status(500).send({
          success: false,
          error: { code: 'DEMO_SEED_FAILED', message: 'Failed to provision demo account' },
        });
      }

      const token = await createSession(user._id.toString(), req, reply);

      return reply.send({
        success: true,
        data: {
          user: {
            id: user._id.toString(),
            email: user.email,
            name: user.name,
            role: 'USER',
            isDemo: true,
            baseCurrency: user.baseCurrency,
            theme: user.theme,
            defaultAccountScope: user.defaultAccountScope || 'ALL',
          },
          token,
        },
      });
    }
  );

  // Forgot Password — Step 1: Request 6-digit OTP via Telegram and/or Email (anti-enumeration)
  app.post(
    '/forgot-password/request',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '5 minutes',
        },
      },
    },
    async (req, reply) => {
      const parseResult = forgotPasswordRequestSchema.safeParse(req.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Please enter a valid email address.',
            details: parseResult.error.format(),
          },
        });
      }

      const result = await PasswordResetService.requestPasswordReset(parseResult.data.email, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      return reply.send({
        success: true,
        message: result.message,
        data: result,
      });
    }
  );

  // Shared handler for verified OTP password reset confirmation
  const handleConfirmPasswordReset = async (req: any, reply: any) => {
    const parseResult = forgotPasswordConfirmSchema.safeParse(req.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'A valid email, 6-digit verification code, and new password (min 8 characters) are required.',
          details: parseResult.error.format(),
        },
      });
    }

    const result = await PasswordResetService.confirmPasswordReset({
      email: parseResult.data.email,
      otp: parseResult.data.otp,
      newPassword: parseResult.data.newPassword,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    if (!result.success) {
      return reply.status(result.statusCode).send({
        success: false,
        error: {
          code: result.code || 'RESET_FAILED',
          message: result.message,
        },
      });
    }

    return reply.send({
      success: true,
      message: result.message,
    });
  };

  // Forgot Password — Step 2: Verify 6-digit OTP and set new password
  app.post(
    '/forgot-password/confirm',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '5 minutes',
        },
      },
    },
    handleConfirmPasswordReset
  );

  // Legacy path hardened: strictly requires verified 6-digit OTP (unverified overwrite permanently removed)
  app.post(
    '/forgot-password',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '5 minutes',
        },
      },
    },
    handleConfirmPasswordReset
  );

  // Logout
  app.post('/logout', async (req, reply) => {
    let token = req.cookies[SESSION_COOKIE_NAME];
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.slice(7);
    }

    await clearSession(token, reply);

    return reply.send({ success: true, message: 'Logged out successfully' });
  });

  // Get current user profile
  app.get('/me', { preHandler: [requireAuth] }, async (req, reply) => {
    const user = await User.findById(req.user!.id);
    if (!user) {
      return reply.status(404).send({
        success: false,
        error: { code: 'USER_NOT_FOUND', message: 'User not found' },
      });
    }

    let sessionToken = req.cookies[SESSION_COOKIE_NAME];
    if (!sessionToken && req.headers.authorization?.startsWith('Bearer ')) {
      sessionToken = req.headers.authorization.slice(7);
    }
    if (!sessionToken && (req.query as any)?.token && typeof (req.query as any).token === 'string') {
      sessionToken = (req.query as any).token;
    }

    const rawWatcher = user.liveWatcherSettings;
    const watcherObj: any = rawWatcher
      ? (typeof (rawWatcher as any).toObject === 'function' ? (rawWatcher as any).toObject() : { ...rawWatcher })
      : DEFAULT_LIVE_WATCHER_SETTINGS;
    if (watcherObj && watcherObj.telegramBotToken) {
      watcherObj.telegramBotToken = '••••••••';
    }

    const meGemini = resolveUserGeminiApiKey(user);
    const meHasGeminiKey = Boolean(meGemini.apiKey);
    const meMaskedGeminiKey =
      meGemini.source === 'USER_BYOK'
        ? '••••••••'
        : meGemini.source === 'SERVER_DEFAULT'
        ? '•••••••• (Server Default)'
        : '';

    return reply.send({
      success: true,
      data: {
        user: {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          role: isAdminUser(user) ? 'ADMIN' : 'USER',
          isDemo: isDemoEmail(user.email),
          baseCurrency: user.baseCurrency,
          theme: user.theme,
          defaultAccountScope: user.defaultAccountScope || 'ALL',
          riskSettings: user.riskSettings,
          patternDetectionSettings: user.patternDetectionSettings,
          liveWatcherSettings: watcherObj,
          preTradeChecklistSettings: PreTradeChecklistService.normalizeSettings((user as any).preTradeChecklistSettings),
          aiSettings: user.aiSettings ? {
            enabled: user.aiSettings.enabled ?? true,
            provider: user.aiSettings.provider || 'GEMINI',
            model: user.aiSettings.model || 'gemini-3.5-flash-lite',
            autoAnalyzeTrades: user.aiSettings.autoAnalyzeTrades ?? true,
            autoApplyTradeDetails: user.aiSettings.autoApplyTradeDetails ?? false,
            hasGeminiApiKey: meHasGeminiKey,
            geminiApiKey: meMaskedGeminiKey,
          } : {
            enabled: true,
            provider: 'GEMINI',
            model: 'gemini-3.5-flash-lite',
            autoAnalyzeTrades: true,
            autoApplyTradeDetails: false,
            hasGeminiApiKey: meHasGeminiKey,
            geminiApiKey: meMaskedGeminiKey,
          },
          onboarding: {
            completed: Boolean(user.onboarding?.completed),
            skipped: Boolean(user.onboarding?.skipped),
            needsWelcomeWizard: Boolean(user.onboarding?.needsWelcomeWizard),
            quickStartDismissed: Boolean(user.onboarding?.quickStartDismissed),
            ...(user.onboarding?.completedAt ? { completedAt: new Date(user.onboarding.completedAt).toISOString() } : {}),
          },
          createdAt: user.createdAt,
        },
        token: sessionToken,
      },
    });
  });

  // ==========================================
  // Session & Device Management Endpoints
  // ==========================================

  // List current user's active sessions (never exposes raw tokens or hashes)
  app.get('/sessions', { preHandler: [requireAuth] }, async (req, reply) => {
    const now = new Date();
    const sessions = await Session.find({
      userId: req.user!.id,
      expiresAt: { $gt: now },
      $or: [{ absoluteExpiresAt: { $gt: now } }, { absoluteExpiresAt: { $exists: false } }],
    }).sort({ lastUsedAt: -1, createdAt: -1 });

    return reply.send({
      success: true,
      data: sessions.map((s) => ({
        id: s._id.toString(),
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt || s.createdAt,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        isCurrent: s._id.toString() === req.sessionId,
      })),
    });
  });

  // Revoke one session by ID (404 if not found or belongs to another user)
  app.delete(
    '/sessions/:id',
    { preHandler: [requireAuth, validateObjectIdParam('id')] },
    async (req: any, reply) => {
      const session = await Session.findOne({
        _id: req.params.id,
        userId: req.user!.id,
      });

      if (!session) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Session not found' },
        });
      }

      await Session.deleteOne({ _id: session._id });

      // If the revoked session was the current device session, clear cookie
      if (session._id.toString() === req.sessionId) {
        clearSessionCookie(reply);
      }

      return reply.send({
        success: true,
        message: 'Session revoked successfully',
      });
    }
  );

  // Revoke all sessions (except current by default; revokes all if includeCurrent=true)
  app.post('/logout-all', { preHandler: [requireAuth] }, async (req: any, reply) => {
    const { includeCurrent } = req.body || {};

    if (includeCurrent) {
      await Session.deleteMany({ userId: req.user!.id });
      clearSessionCookie(reply);
      return reply.send({
        success: true,
        message: 'All sessions revoked successfully',
      });
    } else {
      await Session.deleteMany({
        userId: req.user!.id,
        _id: { $ne: req.sessionId },
      });
      return reply.send({
        success: true,
        message: 'All other sessions revoked successfully',
      });
    }
  });
};

