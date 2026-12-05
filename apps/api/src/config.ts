import dotenv from 'dotenv';
import path from 'path';

// Load .env from workspace root or current directory
[
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(process.cwd(), '../.env'),
].forEach((p) => dotenv.config({ path: p }));
dotenv.config();

const rawCookieDomain = process.env.COOKIE_DOMAIN?.trim();
// For localhost or empty, omit the Domain attribute entirely (browsers reject Domain=localhost)
const cookieDomain = rawCookieDomain && rawCookieDomain !== 'localhost' ? rawCookieDomain : undefined;

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
  nodeEnv: process.env.NODE_ENV || 'development',
  isDev: (process.env.NODE_ENV || 'development') === 'development',

  // Database (Atlas MongoDB)
  mongodbUri: process.env.MONGODB_URI || '',

  // Security & Sessions
  sessionSecret: process.env.SESSION_SECRET || 'tradevault-cloud-session-secret-change-in-prod-32chars',
  cookieDomain,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  tokenEncryptionKey:
    process.env.TOKEN_ENCRYPTION_KEY || 'tradevault-dev-token-encryption-key-change-me',
  webAppUrl: process.env.WEB_APP_URL || 'http://localhost:5173',

  // FYERS Broker Integration
  fyersApiBase: process.env.FYERS_API_BASE || 'https://api-t1.fyers.in/api/v3',
  fyersRedirectUri:
    process.env.FYERS_REDIRECT_URI ||
    'http://127.0.0.1:4000/api/v1/integrations/fyers/callback',
  fyersFundsDriftTolerance: Number(process.env.FYERS_FUNDS_DRIFT_TOLERANCE || 1),
  fyersFundsSyncEnabled: process.env.FYERS_FUNDS_SYNC_ENABLED !== 'false',

  // Angel One SmartAPI Market Data Fallback
  angelOneApiBase: process.env.ANGEL_ONE_API_BASE || 'https://apiconnect.angelone.in',
  angelOneDailyBudget: Number(process.env.ANGEL_ONE_DAILY_BUDGET || 500),
  angelOneInstrumentMasterUrl:
    process.env.ANGEL_ONE_INSTRUMENT_MASTER_URL ||
    'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json',

  // Session Lifetimes (Sliding & Absolute)
  sessionIdleDays: Number(process.env.SESSION_IDLE_DAYS || 90),
  sessionAbsoluteDays: Number(process.env.SESSION_ABSOLUTE_DAYS || 365),
  sessionRenewThreshold: Number(process.env.SESSION_RENEW_THRESHOLD || 0.5),

  // File Upload Limit (Cloudflare R2)
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 10),

  // Defaults
  defaultBaseCurrency: process.env.DEFAULT_BASE_CURRENCY || '',

  // Telegram Notifications
  telegramBotToken: process.env.TELEGRAM_DEFAULT_BOT_TOKEN || process.env.BACKUP_ALERT_TELEGRAM_BOT_TOKEN || '',
  telegramDefaultBotToken: process.env.TELEGRAM_DEFAULT_BOT_TOKEN || process.env.BACKUP_ALERT_TELEGRAM_BOT_TOKEN || '',

  // AI Coach (Google Gemini Free Tier)
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',

  // Optional Email Delivery (Resend HTTP API) for Password Reset OTPs
  resendApiKey: process.env.RESEND_API_KEY?.trim() || '',
  emailFrom: process.env.EMAIL_FROM?.trim() || 'SetupMint Security <onboarding@resend.dev>',

  // Public SaaS Launch & Multi-Tenant Governance
  adminEmails: (process.env.ADMIN_EMAILS || 'komal@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  enableSwaggerDocs:
    process.env.ENABLE_SWAGGER_DOCS === 'true' ||
    (process.env.NODE_ENV || 'development') !== 'production',
  allowPublicServerGeminiKey:
    process.env.ALLOW_PUBLIC_SERVER_GEMINI_KEY === 'true' ||
    (process.env.NODE_ENV || 'development') !== 'production',
  publicAiDailyLimit: Number(process.env.PUBLIC_AI_DAILY_LIMIT || 25),
  mt5AllowLegacyAccountId:
    process.env.MT5_ALLOW_LEGACY_ACCOUNT_ID === 'true' ||
    (process.env.NODE_ENV || 'development') !== 'production',
  telegramPollingEnabled:
    process.env.TELEGRAM_POLLING_ENABLED !== 'false',
  maxUserStorageMb: Number(process.env.MAX_USER_STORAGE_MB || 100),
  maxUserTrades: Number(process.env.MAX_USER_TRADES || 10000),
  maxUserVoiceNotesPerDay: Number(process.env.MAX_USER_VOICE_NOTES_PER_DAY || 25),

  // Off-Site Backup Configuration
  backupS3Endpoint: process.env.BACKUP_S3_ENDPOINT || process.env.S3_ENDPOINT || '',
  backupS3Bucket: process.env.BACKUP_S3_BUCKET || '',
  backupS3AccessKeyId: process.env.BACKUP_S3_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '',
  backupS3SecretAccessKey: process.env.BACKUP_S3_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY || '',
  backupS3Region: process.env.BACKUP_S3_REGION || 'auto',
  backupS3Prefix: (process.env.BACKUP_S3_PREFIX || 'setupmint-backups').replace(/^\/+|\/+$/g, ''),
  backupEncryptionKey: process.env.BACKUP_ENCRYPTION_KEY || '',
  backupRetainDaily: Number(process.env.BACKUP_RETAIN_DAILY || 30),
  backupRetainMonthly: Number(process.env.BACKUP_RETAIN_MONTHLY || 12),
  backupMaxDropPercent: Number(process.env.BACKUP_MAX_DROP_PERCENT || 10),
};

/**
 * Validates critical environment configuration on startup.
 * In production mode, fails fast if SESSION_SECRET is missing, uses the dev fallback, or is under 32 characters.
 */
export function validateConfig(): void {
  if (
    !Number.isFinite(config.angelOneDailyBudget) ||
    config.angelOneDailyBudget <= 0 ||
    config.angelOneDailyBudget > 5000
  ) {
    throw new Error('FATAL: ANGEL_ONE_DAILY_BUDGET must be a positive number up to 5000.');
  }

  // Validate off-site backup bucket separation
  if (config.backupS3Bucket) {
    const liveBucket = process.env.S3_BUCKET || '';
    const liveEndpoint = (process.env.S3_ENDPOINT || '').replace(/\/+$/, '');
    const backupEndpoint = config.backupS3Endpoint.replace(/\/+$/, '');

    if (config.backupS3Bucket === liveBucket && backupEndpoint === liveEndpoint) {
      throw new Error(
        `FATAL: BACKUP_S3_BUCKET ("${config.backupS3Bucket}") cannot be identical to S3_BUCKET on the same endpoint. ` +
          `SetupMint requires an isolated off-site bucket for automated disaster recovery backups.`
      );
    }
  }

  if (config.backupEncryptionKey && config.backupEncryptionKey.length < 32) {
    throw new Error(
      `FATAL: BACKUP_ENCRYPTION_KEY must be at least 32 characters long. Provided key has ${config.backupEncryptionKey.length} characters.`
    );
  }

  if (config.nodeEnv === 'production') {
    const secret = process.env.SESSION_SECRET;
    if (
      !secret ||
      secret === 'tradevault-cloud-session-secret-change-in-prod-32chars' ||
      secret.length < 32
    ) {
      throw new Error(
        'FATAL: In production (NODE_ENV=production), SESSION_SECRET must be explicitly set, cannot use the default dev fallback, and must be at least 32 characters long.'
      );
    }

    const tokenKey = process.env.TOKEN_ENCRYPTION_KEY;
    if (
      !tokenKey ||
      tokenKey === 'tradevault-dev-token-encryption-key-change-me' ||
      tokenKey.length < 32
    ) {
      throw new Error(
        'FATAL: In production (NODE_ENV=production), TOKEN_ENCRYPTION_KEY must be explicitly set, cannot use the default dev fallback, and must be at least 32 characters long.'
      );
    }

    if (
      !Number.isFinite(config.fyersFundsDriftTolerance) ||
      config.fyersFundsDriftTolerance < 0
    ) {
      throw new Error('FATAL: FYERS_FUNDS_DRIFT_TOLERANCE must be a non-negative number.');
    }
  }
}

