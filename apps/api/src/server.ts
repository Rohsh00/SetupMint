import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import mongoose from 'mongoose';
import { config, validateConfig } from './config.js';
import { connectDatabase, disconnectDatabase, extractMongoHost } from './db/connection.js';
import { getStorage } from './storage/index.js';
import { S3Storage } from './storage/s3.storage.js';
import { authRoutes } from './routes/auth.routes.js';
import { accountRoutes } from './routes/account.routes.js';
import { instrumentRoutes } from './routes/instrument.routes.js';
import { strategyRoutes } from './routes/strategy.routes.js';
import { tradeRoutes } from './routes/trade.routes.js';
import { dashboardRoutes } from './routes/dashboard.routes.js';
import { journalRoutes } from './routes/journal.routes.js';
import { analyticsRoutes } from './routes/analytics.routes.js';
import { riskRoutes } from './routes/risk.routes.js';
import { attachmentRoutes } from './routes/attachment.routes.js';
import { exportImportRoutes } from './routes/export-import.routes.js';
import { settingsRoutes } from './routes/settings.routes.js';
import { integrationsRoutes } from './routes/integrations.routes.js';
import { reviewRoutes } from './routes/review.routes.js';
import { templateRoutes } from './routes/template.routes.js';
import { marketDataRoutes } from './routes/market-data.routes.js';
import { holidayRoutes } from './routes/holiday.routes.js';
import { carplayRoutes } from './routes/carplay.routes.js';
import { priceAlertRoutes } from './routes/price-alert.routes.js';
import { aiRoutes } from './routes/ai.routes.js';
import { voiceNoteRoutes } from './routes/voice-note.routes.js';
import { onboardingRoutes } from './routes/onboarding.routes.js';
import { disciplineChallengeRoutes } from './routes/discipline-challenge.routes.js';
import { autoExecutionRoutes } from './routes/auto-execution.routes.js';
import { HolidayService } from './services/holiday.service.js';
import { InstrumentClassifier } from './services/instrument-classifier.service.js';
import { reconcileDailyJournalIndexes } from './db/models/DailyJournal.js';
import { LiveExecutionWorker } from './services/live-execution-worker.service.js';
import { BrokerAutoSyncWorker } from './services/broker-auto-sync.service.js';
import { TelegramPollingService } from './services/telegram-polling.service.js';
import { TelegramCockpitTickerWorker } from './services/telegram-cockpit-ticker.service.js';
import { GoldNewsAlertWorker } from './services/gold-news-alert.service.js';
import { AiSchedulerWorker } from './services/ai-scheduler.service.js';
import { ExcursionReconciliationWorker } from './services/excursion-reconciliation.service.js';
import { ShadowAndDecaySchedulerWorker } from './services/shadow-decay-scheduler.service.js';

export async function buildApp() {
  // Fail-fast on critical configuration (e.g. weak/missing SESSION_SECRET in production)
  validateConfig();

  const app = fastify({
    logger: {
      level: config.isDev ? 'info' : 'warn',
      redact: [
        'req.headers.cookie',
        'req.headers.authorization',
        'req.headers["x-privatekey"]',
        'req.headers["x-macaddress"]',
        'req.headers["x-clientlocalip"]',
        'req.headers["x-clientpublicip"]',
        'req.body.password',
        'req.body.token',
        'req.body.tokenHash',
        'req.body.secretKey',
        'req.body.appId',
        'req.body.apiKey',
        'req.body.clientCode',
        'req.body.pin',
        'req.body.totp',
        'req.body.jwtToken',
        'req.body.refreshToken',
        'req.body.feedToken',
        'req.query.auth_code',
        'req.query.code',
        'cookie',
        'token',
        'tokenHash',
        'secretKey',
        'accessToken',
        'refreshToken',
        'appId',
        'authorization',
        'apiKey',
        'clientCode',
        'pin',
        'totp',
        'jwtToken',
        'feedToken',
        'x-privatekey',
        'x-macaddress',
        'x-clientlocalip',
        'x-clientpublicip',
        'telegramBotToken',
        'req.body.telegramBotToken',
        'botToken',
        'req.body.botToken',
        'x-telegram-bot-api-secret-token',
        'req.headers["x-telegram-bot-api-secret-token"]',
        'secret_token',
        'req.body.secret_token',
        'otp',
        'req.body.otp',
        'otpHash',
        'newPassword',
        'req.body.newPassword',
        'mt5WebhookSecret',
        'mt5WebhookSecretHash',
        'req.headers["x-mt5-secret"]',
      ],
      transport: config.isDev
        ? {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss Z', ignore: 'pid,hostname' },
          }
        : undefined,
    },
  });

  // Security Headers
  await app.register(helmet, {
    contentSecurityPolicy: false, // Allows flexible dashboard assets
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: false, // Prevent browser from locking into HTTPS on IP / HTTP deployments
  });

  // CORS (strict exact-origin allowlist — never uses substring .includes() matching with credentials: true)
  const configuredOrigins = config.corsOrigin
    ? config.corsOrigin.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
    : [];
  const devOrigins = config.nodeEnv === 'production' ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'];
  const allowedOrigins = new Set([...configuredOrigins, ...devOrigins]);

  await app.register(cors, {
    origin: (origin, cb) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server webhooks)
      if (!origin) return cb(null, true);
      const normalizedOrigin = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.has(normalizedOrigin) || allowedOrigins.has('*')) {
        return cb(null, true);
      }
      // In non-production only, allow exact localhost / 127.0.0.1 hostnames on any port
      if (config.nodeEnv !== 'production') {
        try {
          const parsed = new URL(normalizedOrigin);
          if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
            return cb(null, true);
          }
        } catch {
          // Malformed origin rejected below
        }
      }
      return cb(new Error(`CORS origin not allowed: ${origin}`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Idempotency-Key',
      'x-idempotency-key',
      'x-mt5-secret',
      'x-api-key',
      'x-webhook-token',
    ],
  });

  // Cookie Support
  await app.register(cookie, {
    secret: config.sessionSecret,
    hook: 'onRequest',
  });

  // Rate Limiter
  await app.register(rateLimit, {
    max: 1200,
    timeWindow: '1 minute',
  });

  // Multipart File Uploads
  await app.register(multipart, {
    limits: {
      fileSize: config.maxFileSizeMb * 1024 * 1024,
    },
  });

  // Support empty JSON body gracefully (e.g. DELETE or POST without payload)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body: string | Buffer, done) => {
    const strBody = typeof body === 'string' ? body : body.toString('utf-8');
    if (!strBody || strBody.trim() === '') {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(strBody));
    } catch (err: any) {
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  // OpenAPI Documentation (disabled in production unless ENABLE_SWAGGER_DOCS=true)
  if (config.enableSwaggerDocs) {
    await app.register(swagger, {
      openapi: {
        info: {
          title: 'SetupMint REST API',
          description: 'Professional Trading Journal API documentation',
          version: '1.0.0',
        },
      },
    });

    await app.register(swaggerUi, {
      routePrefix: '/api/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: false,
      },
    });
  }

  // Root welcome endpoint
  app.get('/', async () => {
    return {
      name: 'SetupMint API Server',
      status: 'ONLINE',
      version: '1.0.0',
      ...(config.enableSwaggerDocs ? { docs: '/api/docs' } : {}),
      health: '/api/health',
      timestamp: new Date().toISOString(),
    };
  });

  // Health check endpoint
  app.get('/api/health', async () => {
    return {
      status: 'ok',
      dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    };
  });

  // Register REST API v1 routes
  app.register(authRoutes, { prefix: '/api/v1/auth' });
  app.register(accountRoutes, { prefix: '/api/v1/accounts' });
  app.register(instrumentRoutes, { prefix: '/api/v1/instruments' });
  app.register(strategyRoutes, { prefix: '/api/v1/strategies' });
  app.register(tradeRoutes, { prefix: '/api/v1/trades' });
  app.register(dashboardRoutes, { prefix: '/api/v1/dashboard' });
  app.register(journalRoutes, { prefix: '/api/v1/journal' });
  app.register(analyticsRoutes, { prefix: '/api/v1/analytics' });
  app.register(riskRoutes, { prefix: '/api/v1/risk' });
  app.register(attachmentRoutes, { prefix: '/api/v1/attachments' });
  app.register(exportImportRoutes, { prefix: '/api/v1/export' });
  app.register(settingsRoutes, { prefix: '/api/v1/settings' });
  app.register(integrationsRoutes, { prefix: '/api/v1/integrations' });
  app.register(marketDataRoutes, { prefix: '/api/v1/integrations/market-data' });
  app.register(reviewRoutes, { prefix: '/api/v1/review' });
  app.register(templateRoutes, { prefix: '/api/v1/templates' });
  app.register(holidayRoutes, { prefix: '/api/v1/holidays' });
  app.register(carplayRoutes, { prefix: '/api/v1/carplay' });
  app.register(priceAlertRoutes, { prefix: '/api/v1/price-alerts' });
  app.register(aiRoutes, { prefix: '/api/v1/ai' });
  app.register(voiceNoteRoutes, { prefix: '/api/v1/voice-notes' });
  app.register(onboardingRoutes, { prefix: '/api/v1/onboarding' });
  app.register(disciplineChallengeRoutes, { prefix: '/api/v1/discipline-challenges' });
  app.register(autoExecutionRoutes, { prefix: '/api/v1/auto-execution' });

  // Centralized Error Handler
  app.setErrorHandler((error: any, request, reply) => {
    request.log.error(error);

    if (error.statusCode) {
      return reply.status(error.statusCode).send({
        success: false,
        error: {
          code: error.code || 'BAD_REQUEST',
          message: error.message,
        },
      });
    }

    // Sanitize 500 internal errors
    return reply.status(500).send({
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred. Your trading data is secure.',
      },
    });
  });

  return app;
}

// Start server if executed directly
if (
  process.argv[1]?.endsWith('server.ts') ||
  process.argv[1]?.endsWith('server.js') ||
  Boolean(process.env.pm_id) ||
  Boolean(process.env.PM2_HOME)
) {
  async function start() {
    try {
      await connectDatabase();
      await reconcileDailyJournalIndexes();
      await HolidayService.initializeDefaults();
      await InstrumentClassifier.loadCommodityRegistry();

      // Cloud storage health check (probes Cloudflare R2 bucket)
      const storage = getStorage();
      if (storage instanceof S3Storage) {
        await storage.healthCheck();
      }

      const mongoHost = extractMongoHost(config.mongodbUri || process.env.MONGODB_URI || '');
      const s3Bucket = process.env.S3_BUCKET || 'unknown';

      console.log(`DB: Atlas (${mongoHost}) | Storage: R2 (${s3Bucket})`);

      const app = await buildApp();

      // Start server-side execution worker, broker auto-sync, telegram polling (when enabled) and cockpit ticker daemons
      LiveExecutionWorker.start();
      BrokerAutoSyncWorker.start();
      if (config.telegramPollingEnabled) {
        await TelegramPollingService.start();
      }
      TelegramCockpitTickerWorker.start();
      GoldNewsAlertWorker.start();
      AiSchedulerWorker.start();
      ExcursionReconciliationWorker.start();
      ShadowAndDecaySchedulerWorker.start();

      await app.listen({ port: config.port, host: config.host });
      console.log(`\n======================================================`);
      console.log(`🚀 SetupMint API Server listening on http://${config.host}:${config.port}`);
      console.log(`📖 API OpenAPI Docs available at http://${config.host}:${config.port}/api/docs`);
      console.log(`======================================================\n`);

      const shutdown = async () => {
        console.log('\nShutting down SetupMint gracefully...');
        LiveExecutionWorker.stop();
        BrokerAutoSyncWorker.stop();
        TelegramPollingService.stop();
        TelegramCockpitTickerWorker.stop();
        GoldNewsAlertWorker.stop();
        AiSchedulerWorker.stop();
        ExcursionReconciliationWorker.stop();
        ShadowAndDecaySchedulerWorker.stop();
        await app.close();
        await disconnectDatabase();
        process.exit(0);
      };

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    } catch (err: any) {
      console.error('Fatal startup error:', err);
      process.exit(1);
    }
  }

  start();
}
