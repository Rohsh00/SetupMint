import crypto from 'crypto';
import mongoose from 'mongoose';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { BrokerIntegration, MarketDataIntegration, Trade, Instrument, TradingAccount, User, Attachment } from '../db/models/index.js';
import { getStorage, optimizeImage } from '../storage/index.js';
import { requireAuth } from '../middleware/auth.js';
import { FyersService } from '../services/fyers.service.js';
import { TelegramAlertService } from '../services/telegram-alert.service.js';
import { Mt5CommandService } from '../services/mt5-command.service.js';
import { decryptSecret, encryptSecret, hashOAuthState } from '../services/crypto.service.js';
import { excursionBackfillSchema } from '@tradevault/shared';
import { sanitizeTradeFills, deriveSessionFromTime, shouldReanchorAutoInitialStop } from '@tradevault/financial-engine';
import { InstrumentService } from '../services/instrument.service.js';
import { AccountService } from '../services/account.service.js';
import { TradeAutoJournalService } from '../services/trade-auto-journal.service.js';
import { VoiceNoteService } from '../services/voice-note.service.js';
import { config } from '../config.js';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function getEffectiveFyersRedirectUri(req: any): string {
  if (process.env.FYERS_REDIRECT_URI) {
    return process.env.FYERS_REDIRECT_URI;
  }
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
  if (host) {
    const proto = req?.headers?.['x-forwarded-proto'] || 'http';
    return `${proto}://${host}/api/v1/integrations/fyers/callback`;
  }
  return config.fyersRedirectUri;
}

function buildFrontendRedirect(req: any, searchParams: Record<string, string>): string {
  let base = config.webAppUrl.replace(/\/$/, '');
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
  if (host) {
    const proto = req?.headers?.['x-forwarded-proto'] || 'http';
    base = `${proto}://${host}`;
  }

  const url = new URL(`${base}/settings`);
  for (const [key, value] of Object.entries(searchParams)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

export const integrationsRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // Callback endpoint from FYERS OAuth redirect. The state is a short-lived,
  // database-backed nonce that identifies the user without exposing their ID.
  app.get('/fyers/callback', async (req: any, reply) => {
    const code =
      req.query.auth_code ||
      (req.query.code && String(req.query.code).length > 10 ? req.query.code : null);
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    req.log.info(
      {
        hasAuthCode: Boolean(req.query.auth_code),
        codeLength: code?.length,
        hasState: Boolean(state),
      },
      'FYERS OAuth callback received'
    );

    if (!code) {
      return reply.redirect(
        buildFrontendRedirect(req, {
          fyers: 'error',
          message: 'No valid auth_code received from FYERS',
        })
      );
    }

    if (!state) {
      return reply.redirect(
        buildFrontendRedirect(req, { fyers: 'error', message: 'Missing OAuth state' })
      );
    }

    try {
      const stateHash = hashOAuthState(state);
      const integration = await BrokerIntegration.findOne({
        broker: 'FYERS',
        oauthStateHash: stateHash,
        oauthStateExpiresAt: { $gt: new Date() },
      });

      if (!integration || !integration.appId || !integration.secretKey) {
        return reply.redirect(
          buildFrontendRedirect(req, {
            fyers: 'error',
            message: 'OAuth state expired or app credentials are missing',
          })
        );
      }

      const tokens = await FyersService.validateAuthCode(
        integration.appId,
        decryptSecret(integration.secretKey) as string,
        code
      );

      const tokenExpiresAt = new Date(tokens.accessTokenExpiresAt);
      const clientId = tokens.clientId || integration.clientId || integration.appId.split('-')[0];
      await BrokerIntegration.updateOne(
        { _id: integration._id },
        {
          $set: {
            accessToken: encryptSecret(tokens.accessToken) || undefined,
            refreshToken: encryptSecret(tokens.refreshToken) || undefined,
            clientId,
            tokenExpiresAt,
            authCodeExpiresAt: tokenExpiresAt,
            status: 'CONNECTED',
          },
          $unset: {
            oauthStateHash: 1,
            oauthStateExpiresAt: 1,
            fundsSyncError: 1,
          },
        }
      );

      try {
        await FyersService.syncTradesForUser(integration.userId.toString());
      } catch (tradeErr) {
        req.log.warn({ tradeErr }, 'Initial trade sync failed after FYERS connection');
      }

      return reply.redirect(
        buildFrontendRedirect(req, { fyers: 'connected', status: 'success' })
      );
    } catch (err: any) {
      return reply.redirect(
        buildFrontendRedirect(req, {
          fyers: 'error',
          message: err.message || 'Authentication failed',
        })
      );
    }
  });

  // Public Telegram Webhook Endpoint (Receives button clicks and two-way commands)
  app.post('/telegram/webhook', async (req, reply) => {
    // Verify Telegram Webhook Secret Token header
    const presentedSecret = req.headers['x-telegram-bot-api-secret-token'];
    const expectedSecret = TelegramAlertService.getWebhookSecretToken();

    if (!presentedSecret || presentedSecret !== expectedSecret) {
      req.log.warn('[TelegramWebhook] Unauthorized webhook request rejected: invalid secret token');
      return reply.status(401).send({ error: 'Unauthorized webhook request' });
    }

    // Return 200 OK immediately so Telegram receives instant delivery acknowledgement
    reply.status(200).send({ ok: true });

    // Process update asynchronously in background
    setImmediate(() => {
      TelegramAlertService.processWebhookUpdate(req.body).catch((err) => {
        req.log.warn('[TelegramWebhook] Async update processing error: %s', err.message);
      });
    });
  });

  // Contract specs for MetaTrader 5 & Elefin global CFD/Forex symbols
  function getMt5ContractSpec(sym: string) {
    const upper = sym.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (upper === 'XAUUSD' || upper === 'GOLD') {
      return {
        symbol: 'XAUUSD',
        multiplier: 100,
        lotSize: 0.01,
        displayName: 'Gold / US Dollar Spot (CFD/Forex)',
        assetClass: 'FOREX' as const,
        exchange: 'FOREX' as const,
        marketSegment: 'FOREX' as const,
        tickSize: 0.01,
      };
    }
    if (upper === 'XAGUSD' || upper === 'SILVER') {
      return {
        symbol: 'XAGUSD',
        multiplier: 5000,
        lotSize: 0.01,
        displayName: 'Silver / US Dollar Spot (CFD/Forex)',
        assetClass: 'FOREX' as const,
        exchange: 'FOREX' as const,
        marketSegment: 'FOREX' as const,
        tickSize: 0.001,
      };
    }
    if (upper.endsWith('USDT') || ['BTCUSD', 'ETHUSD', 'SOLUSD', 'DOGEUSD'].includes(upper)) {
      return {
        symbol: upper,
        multiplier: 1,
        lotSize: 0.01,
        displayName: `${upper} Crypto CFD`,
        assetClass: 'CRYPTO' as const,
        exchange: 'CRYPTO' as const,
        marketSegment: 'CRYPTO' as const,
        tickSize: 0.01,
      };
    }
    if (['DJIUSD', 'NDXUSD', 'SPXUSD'].includes(upper)) {
      return {
        symbol: upper,
        multiplier: 10,
        lotSize: 0.01,
        displayName: `${upper} US Index CFD`,
        assetClass: 'FUTURES' as const,
        exchange: 'FOREX' as const,
        marketSegment: 'FOREX' as const,
        tickSize: 0.01,
      };
    }
    if (
      [
        'NAS100', 'USTEC', 'US100', 'NDX100', 'NDX',
        'US30', 'DJ30', 'DJI',
        'SPX500', 'US500', 'SPX',
        'GER40', 'DE40', 'DAX',
        'UK100', 'FTSE100', 'JP225', 'NIKKEI', 'HK50', 'AUS200', 'FR40', 'EU50', 'RUS2000', 'US2000',
      ].includes(upper)
    ) {
      return {
        symbol: upper,
        multiplier: 1,
        lotSize: 0.01,
        displayName: `${upper} Index CFD`,
        assetClass: 'FUTURES' as const,
        exchange: 'FOREX' as const,
        marketSegment: 'FOREX' as const,
        tickSize: 0.1,
      };
    }
    if (['USOIL', 'WTI', 'UKOIL', 'BRENT'].includes(upper)) {
      return {
        symbol: 'USOIL',
        multiplier: 1000,
        lotSize: 0.01,
        displayName: `${upper} Crude Oil Spot CFD`,
        assetClass: 'COMMODITY' as const,
        exchange: 'FOREX' as const,
        marketSegment: 'FOREX' as const,
        tickSize: 0.01,
      };
    }
    return {
      symbol: upper,
      multiplier: 100000,
      lotSize: 0.01,
      displayName: `${upper} Forex Pair`,
      assetClass: 'FOREX' as const,
      exchange: 'FOREX' as const,
      marketSegment: 'FOREX' as const,
      tickSize: upper.includes('JPY') ? 0.001 : 0.00001,
    };
  }

  /**
   * Auto-calibrate contract multiplier directly from MT5's authoritative profit when available.
   * Prevents any broker-specific CFD ticker (e.g. DJIUSD, NDXUSD, US2000) from falling back to 100,000.
   */
  function calibrateMt5MultiplierFromProfit(
    profit: number,
    entryPrice: number,
    refPrice: number | undefined,
    volume: number,
    fallbackMultiplier: number
  ): number {
    if (!profit || !Number.isFinite(profit) || Math.abs(profit) < 0.05) return fallbackMultiplier;
    if (!entryPrice || !refPrice || !volume || volume <= 0) return fallbackMultiplier;
    const priceDiff = Math.abs(refPrice - entryPrice);
    if (priceDiff <= 0) return fallbackMultiplier;
    const rawImplied = Math.abs(profit) / (priceDiff * volume);
    if (!Number.isFinite(rawImplied) || rawImplied <= 0) return fallbackMultiplier;
    const standardSizes = [0.1, 1, 2, 5, 10, 20, 25, 50, 100, 500, 1000, 10000, 100000];
    let best = fallbackMultiplier;
    let bestRelErr = Infinity;
    for (const s of standardSizes) {
      const relErr = Math.abs(rawImplied - s) / s;
      if (relErr < bestRelErr) {
        bestRelErr = relErr;
        best = s;
      }
    }
    return bestRelErr <= 0.12 ? best : fallbackMultiplier;
  }

  function computeMt5LiveExcursion(params: {
    direction: 'LONG' | 'SHORT';
    entryPrice: number;
    exitPrice: number;
    initialStopLoss?: number;
    volume: number;
    contractMultiplier: number;
    mfePrice?: number;
    maePrice?: number;
    peakProfit?: number;
    maxDrawdown?: number;
    netPnL: number;
    openTime: Date;
    closeTime: Date;
  }): any {
    const {
      direction,
      entryPrice,
      exitPrice,
      initialStopLoss,
      volume,
      contractMultiplier,
      mfePrice,
      maePrice,
      peakProfit,
      maxDrawdown,
      netPnL,
      openTime,
      closeTime,
    } = params;

    const mult = contractMultiplier || 1;
    const qty = volume || 0.01;
    const valuePerPoint = qty * mult;

    let mfePoints = 0;
    let maePoints = 0;

    if (direction === 'LONG') {
      if (typeof mfePrice === 'number' && mfePrice > 0) {
        mfePoints = Math.max(0, mfePrice - entryPrice);
      } else if (typeof peakProfit === 'number' && valuePerPoint > 0) {
        mfePoints = Math.max(0, peakProfit / valuePerPoint);
      } else {
        mfePoints = Math.max(0, exitPrice - entryPrice);
      }

      if (typeof maePrice === 'number' && maePrice > 0) {
        maePoints = Math.max(0, entryPrice - maePrice);
      } else if (typeof maxDrawdown === 'number' && valuePerPoint > 0) {
        maePoints = Math.max(0, Math.abs(Math.min(0, maxDrawdown)) / valuePerPoint);
      } else {
        maePoints = Math.max(0, entryPrice - exitPrice);
      }
    } else {
      // SHORT
      if (typeof mfePrice === 'number' && mfePrice > 0) {
        mfePoints = Math.max(0, entryPrice - mfePrice);
      } else if (typeof peakProfit === 'number' && valuePerPoint > 0) {
        mfePoints = Math.max(0, peakProfit / valuePerPoint);
      } else {
        mfePoints = Math.max(0, entryPrice - exitPrice);
      }

      if (typeof maePrice === 'number' && maePrice > 0) {
        maePoints = Math.max(0, maePrice - entryPrice);
      } else if (typeof maxDrawdown === 'number' && valuePerPoint > 0) {
        maePoints = Math.max(0, Math.abs(Math.min(0, maxDrawdown)) / valuePerPoint);
      } else {
        maePoints = Math.max(0, exitPrice - entryPrice);
      }
    }

    // Ensure MFE is at least the gain if exit is profitable
    const realizedPts = direction === 'LONG' ? exitPrice - entryPrice : entryPrice - exitPrice;
    if (realizedPts > 0 && mfePoints < realizedPts) {
      mfePoints = realizedPts;
    }
    // Ensure MAE is at least the adverse loss if exit is negative
    if (realizedPts < 0 && maePoints < Math.abs(realizedPts)) {
      maePoints = Math.abs(realizedPts);
    }

    const mfeAmount = Number((mfePoints * valuePerPoint).toFixed(2));
    const maeAmount = Number((maePoints * valuePerPoint).toFixed(2));

    const stopDist = initialStopLoss && initialStopLoss > 0 ? Math.abs(entryPrice - initialStopLoss) : 0;
    const mfeR = stopDist > 0 ? Number((mfePoints / stopDist).toFixed(2)) : undefined;
    const maeR = stopDist > 0 ? Number((maePoints / stopDist).toFixed(2)) : undefined;

    const exitEfficiency = mfePoints > 0 ? Number(Math.min(1, Math.max(0, realizedPts / mfePoints)).toFixed(4)) : null;
    const stopHit = stopDist > 0 && maePoints >= (stopDist - 0.05);

    const excursionFlags: string[] = [];
    if (mfeR !== undefined && mfeR >= 1.0 && netPnL < 0) {
      excursionFlags.push('GAVE_BACK_PROFIT');
    }
    if (mfeR !== undefined && mfeR >= 2.0 && exitEfficiency !== null && exitEfficiency < 0.3) {
      excursionFlags.push('RUNNER_LEFT_ON_TABLE');
    }

    const durationMs = Math.max(60000, closeTime.getTime() - openTime.getTime());
    const holdingMins = Math.max(1, Math.round(durationMs / 60000));

    return {
      status: 'COMPUTED',
      computedAt: new Date(),
      source: 'MT5_LIVE',
      provider: 'MT5_LIVE',
      isUnderlyingFallback: false,
      resolution: '1',
      isLowResolution: false,
      excursionVersion: 2,
      thresholdVersion: 'v2',
      maePoints: Number(maePoints.toFixed(2)),
      mfePoints: Number(mfePoints.toFixed(2)),
      maeAmount,
      mfeAmount,
      maeR,
      mfeR,
      exitEfficiency,
      stopEfficiency: 1,
      entryQualityScore: maePoints === 0 ? 100 : Math.max(0, Math.round((1 - maePoints / (stopDist || 1)) * 100)),
      maeBeforeMfe: false,
      timeOrdering: 'SIMULTANEOUS',
      stopHit,
      reversedAfterStopHit: false,
      timeToMfeMinutes: Math.round(holdingMins * 0.6),
      timeToMaeMinutes: Math.round(holdingMins * 0.4),
      candleCount: Math.max(1, holdingMins),
      excursionFlags,
      warnings: [],
    };
  }

  /**
   * Authenticates an incoming MT5 EA webhook/screenshot request to a single active TradingAccount.
   * Security invariant: NEVER falls back to arbitrary `findOne({ broker: /elefin/i })` accounts.
   * Primary auth: SHA-256 hash match against per-account cryptographic `mt5WebhookSecretHash`.
   * Legacy migration fallback: raw ObjectId is ONLY permitted when `config.mt5AllowLegacyAccountId` is true
   * AND the account has not yet generated a cryptographic secret.
   */
  async function resolveAuthenticatedMt5Account(rawToken: any): Promise<any | null> {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const trimmed = rawToken.trim();
    if (!trimmed) return null;

    // 1. Cryptographic per-account webhook secret (SHA-256)
    const tokenHash = crypto.createHash('sha256').update(trimmed).digest('hex');
    const bySecret = await TradingAccount.findOne({
      mt5WebhookSecretHash: tokenHash,
      status: 'ACTIVE',
    });
    if (bySecret) return bySecret;

    // 2. Legacy raw ObjectId fallback ONLY when explicitly enabled and account has no secret configured yet
    if (config.mt5AllowLegacyAccountId && mongoose.isValidObjectId(trimmed)) {
      const byLegacyId = await TradingAccount.findOne({
        _id: trimmed,
        status: 'ACTIVE',
        $or: [{ mt5WebhookSecretHash: { $exists: false } }, { mt5WebhookSecretHash: null }, { mt5WebhookSecretHash: '' }],
      });
      if (byLegacyId) return byLegacyId;
    }

    return null;
  }

  /**
   * Resolves an authenticated MT5 TradingAccount by evaluating ALL candidate tokens
   * supplied across headers, query params, and JSON body — prioritizing cryptographic
   * `sm_mt5_` secrets first. This prevents a stale default `InpToken` header from
   * shadowing a valid `?token=sm_mt5_...` webhook URL configured in the MT5 EA.
   */
  async function resolveAuthenticatedMt5AccountFromRequest(req: any): Promise<any | null> {
    const rawCandidates = [
      req.headers?.['x-mt5-secret'],
      req.headers?.['x-api-key'],
      req.headers?.['x-webhook-token'],
      req.query?.token,
      req.query?.key,
      req.body?.token,
    ];

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const c of rawCandidates) {
      if (typeof c === 'string') {
        const trimmed = c.trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          unique.push(trimmed);
        }
      }
    }

    // Always try cryptographic `sm_mt5_` tokens first so stale legacy headers never shadow them
    unique.sort((a, b) => {
      const aCrypto = a.startsWith('sm_mt5_') ? 0 : 1;
      const bCrypto = b.startsWith('sm_mt5_') ? 0 : 1;
      return aCrypto - bCrypto;
    });

    for (const candidate of unique) {
      const account = await resolveAuthenticatedMt5Account(candidate);
      if (account) return account;
    }

    return null;
  }

  // Public MetaTrader 5 (MT5) & Elefin Webhook Endpoint
  // Supports automated real-time trade open, modify, and close syncing from MT5 Expert Advisors
  app.post('/mt5/webhook', async (req: any, reply: any) => {
    const account = await resolveAuthenticatedMt5AccountFromRequest(req);
    if (!account) {
      req.log.warn('[MT5Webhook] Rejected unauthorized MT5 webhook request');
      return reply.status(401).send({
        success: false,
        error: {
          code: 'MT5_UNAUTHORIZED',
          message: 'Valid per-account MT5 webhook secret is required. Generate your secret in SetupMint Settings > Broker Connections.',
        },
      });
    }

    // Record heartbeat for MT5 Bridge EA connection status
    Mt5CommandService.recordHeartbeat(account._id);

    // Record incoming real-time market quotes from MT5 EA
    if (Array.isArray(req.body?.quotes)) {
      for (const q of req.body.quotes) {
        if (q && q.symbol) {
          const bid = Number(q.bid) || 0;
          const ask = Number(q.ask) || 0;
          const ltpVal = Number(q.ltp) || bid || ask || 0;
          if (ltpVal > 0) {
            Mt5CommandService.recordQuote(account._id, {
              symbol: q.symbol,
              bid,
              ask,
              ltp: ltpVal,
              timestamp: new Date(),
            });
          }

          // Gold Spread Spike & Rollover Warning Check
          const isGold = (q.symbol || '').includes('XAU') || q.symbol === 'GOLD';
          if (isGold && ask > 0 && bid > 0) {
            const spreadPips = (ask - bid) / 0.10;
            if (spreadPips >= 3.5) {
              TelegramAlertService.checkAndDispatchSpreadWarning(
                account.userId,
                q.symbol,
                spreadPips,
                ask,
                bid
              ).catch(() => {});
            }
          }
        }
      }
    }

    // Process command execution acknowledgements from MT5 EA
    if (Array.isArray(req.body?.commandResults)) {
      await Mt5CommandService.processCommandResults(req.body.commandResults);
    }

    // Retrieve pending 2-way broker commands for this account
    const pendingCommands = await Mt5CommandService.getPendingCommandsForAccount(account._id);

    // Health check / ping test
    if (req.body?.action === 'PING' || req.body?.ping) {
      return reply.send({
        ok: true,
        status: 'CONNECTED',
        broker: account.broker,
        accountName: account.name,
        commands: pendingCommands,
      });
    }

    // Direct MT5 Chart Screenshot Upload inside the main webhook
    if (req.body?.action === 'UPLOAD_SCREENSHOT' || (req.body?.imageBase64 && req.body?.ticket)) {
      try {
        const { ticket, eventType = 'ENTRY', symbol = '', timeframe = 'M15', imageBase64, mimeType = 'image/png' } = req.body;
        const cleanBase64 = String(imageBase64).replace(/^data:image\/\w+;base64,/, '').trim();
        const rawBuffer = Buffer.from(cleanBase64, 'base64');

        if (rawBuffer.length >= 10) {
          const optimized = await optimizeImage(rawBuffer, mimeType, '.png');
          const safeFilename = `mt5-${ticket || Date.now()}-${crypto.randomUUID()}.${optimized.ext.replace(/^\./, '')}`;

          const storage = getStorage();
          await storage.save(safeFilename, optimized.buffer, optimized.mimeType);

          const ticketNum = Number(ticket);
          let trade: any = null;
          if (ticketNum > 0) {
            trade = await Trade.findOne({
              accountId: account._id,
              tags: `MT5_TICKET_${ticketNum}`,
            });
            if (!trade) {
              trade = await Trade.findOne({
                accountId: account._id,
                brokerTradeId: String(ticketNum),
              });
            }
          }
          if (!trade && symbol) {
            trade = await Trade.findOne({
              accountId: account._id,
              symbol: { $regex: new RegExp(`^${symbol}$`, 'i') },
            }).sort({ createdAt: -1 });
          }

          const rawCategory = (eventType || '').toUpperCase();
          const category = rawCategory === 'EXIT' ? 'EXIT' : rawCategory === 'MANUAL' ? 'REVIEW' : 'ENTRY';
          const cleanSymbol = symbol ? symbol.toUpperCase() : trade?.symbol || 'CHART';

          const attachment = await Attachment.create({
            userId: account.userId,
            tradeId: trade ? trade._id : undefined,
            originalName: `MT5_${cleanSymbol}_${ticketNum || 'manual'}_${category}.png`,
            storedFilename: safeFilename,
            mimeType: optimized.mimeType,
            sizeBytes: optimized.optimizedBytes,
            category,
            description: `Automated MT5 ${category} chart capture for #${ticketNum || 'manual'} (${cleanSymbol}) [${timeframe}]`,
            timeframe,
            chartTimestamp: new Date().toISOString(),
          });

          if (trade) {
            trade.screenshotIds = trade.screenshotIds || [];
            if (!trade.screenshotIds.some((id: any) => id.toString() === attachment._id.toString())) {
              trade.screenshotIds.push(attachment._id);
              await trade.save();
            }
          }

          req.log.info(
            { attachmentId: attachment._id, tradeId: trade?._id, ticket: ticketNum },
            '[MT5Webhook] Chart screenshot uploaded via webhook and linked successfully'
          );

          return reply.send({
            ok: true,
            status: 'SCREENSHOT_SAVED',
            attachmentId: attachment._id.toString(),
            tradeId: trade ? trade._id.toString() : null,
            commands: pendingCommands,
          });
        }
      } catch (err: any) {
        req.log.error({ err }, '[MT5Webhook] Failed to process screenshot payload in webhook');
      }
    }

    return Mt5CommandService.withAccountWebhookLock(account._id.toString(), async () => {
    // Update account balance if provided in payload
    if (req.body?.balance !== undefined) {
      const bal = Number(req.body.balance);
      if (Number.isFinite(bal) && bal > 0) {
        account.currentBalance = mongoose.Types.Decimal128.fromString(bal.toFixed(2));
        await account.save().catch(() => {});
      }
    }

    const rawItems: any[] = Array.isArray(req.body?.positions)
      ? req.body.positions
      : Array.isArray(req.body)
      ? req.body
      : req.body?.ticket || req.body?.symbol
      ? [req.body]
      : [];

    let processedCount = 0;
    const results: any[] = [];

    // Reconcile open MT5 trades whenever the EA provides a positions snapshot (including empty positions: []).
    // Single/transient empty arrays during mobile SL modifications are STILL protected because
    // Mt5CommandService.recordMissingTicket requires >= 5 consecutive missing heartbeats AND >= 15 seconds
    // elapsed before confirming closure or cleaning an orphaned duplicate.
    if (Array.isArray(req.body?.positions)) {
      const activeTicketSet = new Set<string>();
      for (const item of rawItems) {
        if (item.ticket) activeTicketSet.add(String(item.ticket).trim());
        if (item.id) activeTicketSet.add(String(item.id).trim());
        if (item.ticket_id) activeTicketSet.add(String(item.ticket_id).trim());
        if (item.order) activeTicketSet.add(String(item.order).trim());
      }

      // Clear missing debounce state for any ticket actively reported by the EA
      for (const t of activeTicketSet) {
        Mt5CommandService.clearMissingTicket(t);
      }

      const orphanedOpenTrades = await Trade.find({
        userId: account.userId,
        accountId: account._id,
        status: 'OPEN',
        tags: 'MT5',
      });

      for (const openTrade of orphanedOpenTrades) {
        const ticketTag = (openTrade.tags || []).find((t: string) => t.startsWith('MT5_TICKET_'));
        const tradeTicket = ticketTag ? ticketTag.replace('MT5_TICKET_', '').trim() : '';

        if (tradeTicket && !activeTicketSet.has(tradeTicket)) {
          // Debounce: Require the trade to be missing for at least 5 consecutive sync cycles
          // AND at least 15 seconds before concluding it was closed on MT5.
          const isConfirmedMissing = Mt5CommandService.recordMissingTicket(tradeTicket, 15000, 5);
          if (!isConfirmedMissing) {
            req.log.debug(`[MT5Webhook] Ticket #${tradeTicket} missing from snapshot - debouncing (not closing yet)`);
            continue;
          }
          Mt5CommandService.clearMissingTicket(tradeTicket);

          // If another trade with the same MT5 ticket is already CLOSED (duplicate created by earlier race),
          // delete the orphaned OPEN duplicate instead of closing it again and double-counting P&L.
          if (ticketTag) {
            const closedSibling = await Trade.findOne({
              userId: account.userId,
              accountId: account._id,
              _id: { $ne: openTrade._id },
              tags: ticketTag,
              status: 'CLOSED',
            })
              .select('_id')
              .lean();
            if (closedSibling) {
              await Trade.deleteOne({ _id: openTrade._id });
              req.log.warn(
                `[MT5Webhook] Removed orphaned duplicate OPEN trade ${openTrade._id} (ticket ${tradeTicket}) already closed by ${closedSibling._id}`
              );
              processedCount++;
              continue;
            }
          }

          // This trade was legitimately closed on MT5! Reconcile and close it cleanly
          const exitPrice = openTrade.calculated?.liveMfeSummary?.peakLtp || openTrade.simpleExecution?.entryPrice || 0;
          openTrade.status = 'CLOSED';
          openTrade.exitTime = new Date();

          const totalEntry = (openTrade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const totalExit = (openTrade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const unexitedQty = Math.max(0, Number((totalEntry - totalExit).toFixed(8)));

          if (unexitedQty > 1e-8) {
            openTrade.fills = openTrade.fills || [];
            openTrade.fills.push({
              fillId: `mt5_${tradeTicket}_exit_auto`,
              timestamp: openTrade.exitTime,
              type: 'EXIT',
              price: exitPrice,
              quantity: unexitedQty,
              fee: 0,
            } as any);
            openTrade.markModified('fills');
          }

          const exitCount = (openTrade.fills || []).filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT').length;
          openTrade.executionMode = exitCount > 1 ? 'ADVANCED' : 'SIMPLE';
          if (openTrade.simpleExecution) {
            if (exitCount <= 1 && (!openTrade.simpleExecution.exitPrice || openTrade.simpleExecution.exitPrice === 0)) {
              openTrade.simpleExecution.exitPrice = exitPrice;
            }
          }
          openTrade.calculated = InstrumentService.computeTradeCalculations({
            ...openTrade.toObject(),
            broker: account.broker,
            _accountProfile: account.profile,
            feeModelKey: account.profile?.feeModelKey,
            positionModel: account.profile?.positionModel || 'HEDGING',
            _authoritativeFees: true,
          });
          if (openTrade.calculated?.excursion?.status === 'PENDING') {
            const peakPnl = openTrade.calculated?.liveMfeSummary?.peakFloatingNetPnL || 0;
            const livePts = openTrade.calculated?.liveMfeSummary?.peakLtp
              ? Math.abs(openTrade.calculated.liveMfeSummary.peakLtp - (openTrade.simpleExecution?.entryPrice || 0))
              : 0;
            openTrade.calculated.excursion = {
              status: 'COMPUTED',
              computedAt: new Date(),
              source: 'MT5_LIVE',
              provider: 'MT5_LIVE',
              isUnderlyingFallback: false,
              resolution: '1',
              isLowResolution: false,
              excursionVersion: 2,
              thresholdVersion: 'v2',
              mfePoints: livePts,
              maePoints: 0,
              mfeAmount: peakPnl,
              maeAmount: 0,
              mfeR: 0,
              maeR: 0,
              exitEfficiency: 1,
              stopEfficiency: 1,
              entryQualityScore: 1,
              maeBeforeMfe: false,
              timeOrdering: 'SIMULTANEOUS',
              stopHit: false,
              reversedAfterStopHit: false,
              candleCount: 1,
              excursionFlags: [],
              warnings: [],
            };
          }
          openTrade.markModified('calculated');
          openTrade.markModified('simpleExecution');
          await openTrade.save();
          TradeAutoJournalService.enqueueClosedTrade(openTrade._id, account.userId);

          processedCount++;
          const userDoc = await User.findById(account.userId).lean();
          if (userDoc) {
            TelegramAlertService.notifyTradeClosed(userDoc, openTrade, {
              netPnL: openTrade.calculated?.netPnL || 0,
              exitPrice,
              exitReason: 'Closed on MT5 Terminal',
            }).catch(() => {});
          }
        }
      }
    }

    if (rawItems.length === 0) {
      if (processedCount > 0) {
        await AccountService.recalculateAccountBalances(account._id, account.userId).catch(() => {});
      }
      return reply.send({ ok: true, processed: processedCount, message: 'No positions in payload', commands: pendingCommands });
    }

    for (const item of rawItems) {
      const ticketStr = String(item.ticket || item.id || item.ticket_id || item.order || '').trim();
      const dealIdStr = String(item.deal_id || item.deal_ticket || item.dealTicket || '').trim();
      if (!ticketStr) continue;

      const rawSym = String(item.symbol || '').toUpperCase().trim();
      const spec = getMt5ContractSpec(rawSym);
      const symbol = spec.symbol;
      const rawType = item.type !== undefined && item.type !== null ? String(item.type) : String(item.side || '');
      const rawSide = rawType.toUpperCase().trim();
      const direction: 'LONG' | 'SHORT' =
        rawSide === 'BUY' || rawSide === '0' || rawSide === 'LONG' ? 'LONG' : 'SHORT';
      const volume = Math.abs(parseFloat(item.volume || item.lots || item.qty || 0.01) || 0.01);
      const entryPrice = Math.abs(parseFloat(item.price || item.open_price || item.entry || 0) || 0);
      const stopLoss = parseFloat(item.sl || item.stop_loss || 0) || undefined;
      const takeProfit = parseFloat(item.tp || item.take_profit || 0) || undefined;
      const closePrice = parseFloat(item.close_price || item.exit_price || 0) || undefined;
      const profit = parseFloat(item.profit || item.net_profit || item.pnl || 0) || 0;
      const commission = Math.abs(parseFloat(item.commission || item.fee || 0) || 0);
      const swap = Math.abs(parseFloat(item.swap || 0) || 0);
      const rawAction = String(item.action || '').toUpperCase();

      const curPrice = parseFloat(item.cur_price ?? item.current_price ?? item.price_current ?? 0) || 0;
      const bid = parseFloat(item.bid ?? 0) || 0;
      const ask = parseFloat(item.ask ?? 0) || 0;

      // Auto-calibrate multiplier from MT5's authoritative profit when available
      const refPriceForCalib = closePrice && closePrice > 0 ? closePrice : (curPrice > 0 ? curPrice : undefined);
      const calibratedMult = calibrateMt5MultiplierFromProfit(profit, entryPrice, refPriceForCalib, volume, spec.multiplier);
      if (calibratedMult !== spec.multiplier) {
        spec.multiplier = calibratedMult;
      }

      if (ticketStr && curPrice > 0) {
        Mt5CommandService.recordPositionQuote(ticketStr, {
          curPrice,
          bid,
          ask,
          profit,
          symbol,
          accountId: account._id,
          timestamp: item.open_time ? new Date(item.open_time) : new Date(),
        });
      }

      if (symbol && (curPrice > 0 || bid > 0)) {
        Mt5CommandService.recordQuote(account._id, {
          symbol,
          bid: bid || curPrice,
          ask: ask || curPrice,
          ltp: curPrice || bid || ask,
          timestamp: new Date(),
        });
      }

      const isClose =
        rawAction === 'CLOSE' ||
        (closePrice !== undefined && closePrice > 0) ||
        String(item.status || '').toUpperCase() === 'CLOSED';

      const isModify = rawAction === 'MODIFY' && !isClose;

      // Locate existing trade record(s) by ticket tag and self-heal any race duplicates
      const ticketTag = `MT5_TICKET_${ticketStr}`;
      const matchingTrades = await Trade.find({
        userId: account.userId,
        accountId: account._id,
        tags: ticketTag,
      }).sort({ createdAt: 1 });
      let trade =
        matchingTrades.find(
          (t) => t.status === 'CLOSED' || (t.fills?.length || 0) > 1 || (t.auditLog?.length || 0) > 0
        ) ||
        matchingTrades[0] ||
        null;
      if (matchingTrades.length > 1 && trade) {
        const redundantOpenIds = matchingTrades
          .filter(
            (t) =>
              t._id.toString() !== trade!._id.toString() &&
              t.status === 'OPEN' &&
              (t.fills?.length || 0) <= 1 &&
              (t.auditLog?.length || 0) === 0
          )
          .map((t) => t._id);
        if (redundantOpenIds.length > 0) {
          await Trade.deleteMany({ _id: { $in: redundantOpenIds } });
          req.log.warn(
            `[MT5Webhook] Cleaned ${redundantOpenIds.length} duplicate OPEN trade(s) for ticket ${ticketStr}`
          );
        }
      }

      if (isClose) {
        Mt5CommandService.clearMissingTicket(ticketStr);
        let isFullyClosed = true;
        const exitPriceFinal = closePrice || entryPrice;
        const targetExitFillId = dealIdStr ? `mt5_deal_${dealIdStr}` : `mt5_${ticketStr}_exit`;

        if (!trade) {
          // Untracked trade closed: create closed record
          let instrument = await Instrument.findOne({ userId: account.userId, symbol });
          if (!instrument) {
            instrument = await Instrument.create({
              userId: account.userId,
              symbol,
              displayName: spec.displayName,
              assetClass: spec.assetClass,
              exchange: spec.exchange,
              marketSegment: spec.marketSegment,
              quoteCurrency: account.baseCurrency || 'USD',
              contractMultiplier: spec.multiplier,
              lotSize: spec.lotSize,
              tickSize: spec.tickSize,
              quantityIncrement: spec.lotSize,
              pricePrecision: 2,
              isActive: true,
              source: 'AUTO',
            });
          }

          const priceDiff = direction === 'LONG' ? exitPriceFinal - entryPrice : entryPrice - exitPriceFinal;
          const grossPnL = profit !== 0 ? profit : Number((priceDiff * volume * spec.multiplier).toFixed(2));
          const totalCosts = Number((commission + swap).toFixed(2));
          const netPnL = Number((grossPnL - totalCosts).toFixed(2));

          const rawMfePrice = item.mfe_price !== undefined ? parseFloat(item.mfe_price) : undefined;
          const rawMaePrice = item.mae_price !== undefined ? parseFloat(item.mae_price) : undefined;
          const rawPeakProfit = item.peak_profit !== undefined ? parseFloat(item.peak_profit) : (item.mfe_pnl !== undefined ? parseFloat(item.mfe_pnl) : undefined);
          const rawMaxDrawdown = item.max_drawdown !== undefined ? parseFloat(item.max_drawdown) : (item.mae_pnl !== undefined ? parseFloat(item.mae_pnl) : undefined);

          const openDate = item.open_time ? new Date(item.open_time) : new Date();
          const closeDate = item.close_time ? new Date(item.close_time) : new Date();

          const mt5Excursion = computeMt5LiveExcursion({
            direction,
            entryPrice,
            exitPrice: exitPriceFinal,
            initialStopLoss: stopLoss,
            volume,
            contractMultiplier: spec.multiplier,
            mfePrice: Number.isFinite(rawMfePrice) ? rawMfePrice : undefined,
            maePrice: Number.isFinite(rawMaePrice) ? rawMaePrice : undefined,
            peakProfit: Number.isFinite(rawPeakProfit) ? rawPeakProfit : undefined,
            maxDrawdown: Number.isFinite(rawMaxDrawdown) ? rawMaxDrawdown : undefined,
            netPnL,
            openTime: openDate,
            closeTime: closeDate,
          });

          trade = await Trade.create({
            userId: account.userId,
            accountId: account._id,
            instrumentId: instrument._id,
            underlying: symbol,
            symbol,
            tradeTitle: `${symbol} ${direction} (MT5 #${ticketStr})`,
            assetClass: spec.assetClass,
            exchange: spec.exchange,
            marketSegment: spec.marketSegment,
            currency: account.baseCurrency || 'USD',
            direction,
            status: 'CLOSED',
            tradeDate: new Date(),
            entryTime: openDate,
            exitTime: closeDate,
            session: deriveSessionFromTime(
              openDate,
              spec.exchange,
              spec.marketSegment,
              account.profile?.sessionCalendarKey || 'FOREX_24_5',
              symbol
            ),
            tags: ['MT5', ticketTag],
            importBatchId: `MT5_${ticketStr}`,
            executionMode: 'SIMPLE',
            simpleExecution: {
              contractMultiplier: spec.multiplier,
              entryPrice,
              exitPrice: exitPriceFinal,
              quantity: volume,
              brokerage: commission,
              taxes: 0,
              exchangeFees: 0,
              regulatoryFees: 0,
              otherFees: swap,
              explicitAdjustments: 0,
              spreadPoints: ask > 0 && bid > 0 ? Number((ask - bid).toFixed(spec.tickSize < 0.001 ? 5 : (spec.tickSize < 0.01 ? 3 : 2))) : undefined,
              spreadCost: ask > 0 && bid > 0 ? Number(((ask - bid) * volume * spec.multiplier).toFixed(2)) : undefined,
            },
            fills: [
              {
                fillId: `mt5_${ticketStr}_entry`,
                timestamp: openDate,
                type: 'ENTRY',
                price: entryPrice,
                quantity: volume,
                fee: commission,
              },
              {
                fillId: targetExitFillId,
                timestamp: closeDate,
                type: 'EXIT',
                price: exitPriceFinal,
                quantity: volume,
                fee: 0,
              },
            ],
            risk: {
              initialStopLoss: stopLoss,
              currentStopLoss: stopLoss,
              plannedTarget: takeProfit,
              riskRuleViolations: [],
            },
            calculated: {
              averageEntryPrice: entryPrice,
              averageExitPrice: exitPriceFinal,
              openQuantity: 0,
              closedQuantity: volume,
              totalCosts,
              grossPnL,
              netPnL,
              outcome: netPnL > 0 ? 'WIN' : netPnL < 0 ? 'LOSS' : 'BREAKEVEN',
              excursion: mt5Excursion,
            },
          });
          if (trade?._id) {
            VoiceNoteService.attachPreTradeVoiceNotesToTrade(trade).catch(() => {});
            FyersService.computeExcursionForTrade(trade._id, account.userId).catch((err: any) => {
              req.log.warn('Background candle excursion refinement for MT5 trade %s failed: %s', trade._id, err?.message);
            });
          }
        } else {
          // Existing trade closed
          // 1. Sanitize any existing fills in case the trade already has duplicates from earlier syncs
          const currentFills = Array.isArray(trade.fills) ? trade.fills : [];
          const sanitizedCurrent = sanitizeTradeFills(currentFills);
          if (sanitizedCurrent.hasChanges) {
            trade.fills = sanitizedCurrent.fills as any;
            trade.markModified('fills');
          }

          // 2. Check if this specific exit fill was already recorded
          const alreadyHasThisFill = (trade.fills || []).some(
            (f: any) =>
              f.fillId === targetExitFillId ||
              (dealIdStr && f.fillId === `mt5_${ticketStr}_exit_${dealIdStr}`) ||
              (!dealIdStr && f.fillId === `mt5_${ticketStr}_exit`)
          );

          // If the UI queued an optimistic pending MT5 exit fill matching this execution, upgrade it in-place
          // instead of appending a duplicate exit fill that prematurely consumes remaining open quantity.
          let replacedPendingFill = false;
          if (!alreadyHasThisFill && Array.isArray(trade.fills)) {
            const pendingIdx = trade.fills.findIndex((f: any) => {
              if (String(f.type || '').toUpperCase() !== 'EXIT') return false;
              const fid = String(f.fillId || '');
              const notes = String(f.notes || '');
              const isPlaceholder =
                fid.startsWith('mt5_pending_') ||
                fid.includes('_exit_auto') ||
                notes.includes('Pending MT5') ||
                notes.includes('FYERS partial exit');
              return isPlaceholder && Math.abs((Number(f.quantity) || 0) - volume) < 1e-6;
            });
            if (pendingIdx >= 0) {
              const closeTs = item.close_time ? new Date(item.close_time) : new Date();
              trade.fills[pendingIdx] = {
                fillId: targetExitFillId,
                timestamp: closeTs,
                type: 'EXIT',
                price: exitPriceFinal,
                quantity: Number(trade.fills[pendingIdx].quantity) || volume,
                fee: commission > 0 ? Number(commission.toFixed(2)) : 0,
              } as any;
              trade.markModified('fills');
              replacedPendingFill = true;
            }
          }

          const totalEntryQty = (trade.fills || [])
            .filter((f: any) => f.type === 'ENTRY')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const totalExitQty = (trade.fills || [])
            .filter((f: any) => f.type === 'EXIT')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);

          const remainingOpenQty = Math.max(0, Number((totalEntryQty - totalExitQty).toFixed(8)));
          const exitFillCount = (trade.fills || []).filter(
            (f: any) => String(f.type || '').toUpperCase() === 'EXIT'
          ).length;

          // A CLOSE webhook carrying a brand-new, unseen broker deal_id on an existing ticket
          // represents a distinct partial exit deal (e.g., backfilled via FETCH_HISTORY when the
          // original OPEN event was missed and Deal #1 created the trade with only Deal #1's volume).
          // Never drop a brand-new distinct broker deal_id as a duplicate!
          const isNewDistinctBrokerDeal = Boolean(dealIdStr) && !alreadyHasThisFill && !replacedPendingFill;

          const isDuplicate =
            !replacedPendingFill &&
            (alreadyHasThisFill ||
              (!isNewDistinctBrokerDeal &&
                ((trade.status === 'CLOSED' && totalExitQty >= totalEntryQty - 1e-8) ||
                  remainingOpenQty <= 0)));

          if (isDuplicate) {
            // Already closed or duplicate exit webhook: do NOT push duplicate fills
            const isFullyClosed = totalExitQty >= totalEntryQty - 1e-8 && totalEntryQty > 0;
            trade.status = isFullyClosed ? 'CLOSED' : 'OPEN';
            trade.executionMode = !isFullyClosed || exitFillCount > 1 ? 'ADVANCED' : 'SIMPLE';
            if (isFullyClosed) {
              if (item.close_time) trade.exitTime = new Date(item.close_time);
            } else {
              trade.exitTime = undefined;
            }
            if (trade.simpleExecution && exitPriceFinal > 0) {
              if (isFullyClosed && exitFillCount <= 1) {
                trade.simpleExecution.exitPrice = exitPriceFinal;
              }
              if (commission > 0) trade.simpleExecution.brokerage = commission;
              if (swap > 0) trade.simpleExecution.otherFees = swap;
            }
            if (Array.isArray(trade.fills) && trade.fills.length > 0) {
              const autoExitIdx = trade.fills.findIndex((f: any) => String(f.fillId || '').includes('_exit_auto'));
              if (autoExitIdx >= 0) {
                // Upgrade placeholder _exit_auto fill to authoritative MT5 deal exit fill
                trade.fills[autoExitIdx] = {
                  fillId: targetExitFillId,
                  timestamp: trade.exitTime || new Date(),
                  type: 'EXIT',
                  price: exitPriceFinal,
                  quantity: trade.fills[autoExitIdx].quantity || volume,
                  fee: commission > 0 ? Number((commission / 2).toFixed(2)) : 0,
                } as any;
                trade.markModified('fills');
              } else {
                const hasExit = trade.fills.some((f: any) => String(f.type || '').toUpperCase() === 'EXIT');
                if (!hasExit) {
                  const totalEntry = trade.fills
                    .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
                    .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
                  trade.fills.push({
                    fillId: targetExitFillId,
                    timestamp: trade.exitTime || new Date(),
                    type: 'EXIT',
                    price: exitPriceFinal,
                    quantity: totalEntry || trade.simpleExecution?.quantity || volume,
                    fee: 0,
                  } as any);
                  trade.markModified('fills');
                }
              }
            }
            const rawDupExc = trade.calculated?.excursion as any;
            const prevDupExc =
              rawDupExc && typeof rawDupExc.toObject === 'function'
                ? rawDupExc.toObject()
                : rawDupExc && typeof rawDupExc === 'object'
                ? { ...rawDupExc }
                : undefined;
            if (trade.simpleExecution && profit !== 0 && calibratedMult > 0 && trade.simpleExecution.contractMultiplier !== calibratedMult) {
            trade.simpleExecution.contractMultiplier = calibratedMult;
          }
          const recalced = InstrumentService.computeTradeCalculations({
              ...trade.toObject(),
              broker: account.broker,
              _accountProfile: account.profile,
              feeModelKey: account.profile?.feeModelKey,
              positionModel: account.profile?.positionModel || 'HEDGING',
              _authoritativeFees: true,
            });
            if (trade.simpleExecution && recalced.averageExitPrice && exitFillCount > 1) {
              trade.simpleExecution.exitPrice = recalced.averageExitPrice;
            }
            trade.calculated = {
              ...recalced,
              ...(prevDupExc ? { excursion: prevDupExc } : {}),
            };
            trade.markModified('calculated');
            trade.markModified('simpleExecution');
            await trade.save();

            results.push({ ticket: ticketStr, status: 'ALREADY_CLOSED', id: trade._id });
            processedCount++;
            continue;
          }

          // Legitimate close or partial close (or upgraded pending fill)
          let effectiveEntryQty = totalEntryQty;
          if (!replacedPendingFill) {
            let fillQty = volume;

            // If this is a brand-new distinct broker deal_id whose cumulative exit volume exceeds
            // the recorded entry volume (happens when a multi-partial trade is backfilled from
            // closed deal history without the original OPEN snapshot), expand the ENTRY fill and
            // simpleExecution.quantity so all partial exits reconcile accurately.
            const projectedTotalExits = Number((totalExitQty + volume).toFixed(8));
            if (isNewDistinctBrokerDeal && projectedTotalExits > totalEntryQty + 1e-8) {
              const deficit = Number((projectedTotalExits - totalEntryQty).toFixed(8));
              const entryFillIdx = (trade.fills || []).findIndex(
                (f: any) => String(f.type || '').toUpperCase() === 'ENTRY'
              );
              if (entryFillIdx >= 0) {
                trade.fills[entryFillIdx].quantity = Number(
                  ((Number(trade.fills[entryFillIdx].quantity) || 0) + deficit).toFixed(8)
                );
              } else {
                trade.fills.unshift({
                  fillId: `mt5_${ticketStr}_entry`,
                  timestamp: trade.entryTime || (item.open_time ? new Date(item.open_time) : new Date()),
                  type: 'ENTRY',
                  price: trade.simpleExecution?.entryPrice || entryPrice,
                  quantity: projectedTotalExits,
                  fee: 0,
                } as any);
              }
              effectiveEntryQty = projectedTotalExits;
              if (trade.simpleExecution) {
                trade.simpleExecution.quantity = effectiveEntryQty;
              }
              fillQty = volume;
            } else {
              fillQty = Math.min(volume, remainingOpenQty > 0 ? remainingOpenQty : volume);
            }

            trade.fills.push({
              fillId: targetExitFillId,
              timestamp: item.close_time ? new Date(item.close_time) : new Date(),
              type: 'EXIT',
              price: exitPriceFinal,
              quantity: fillQty,
              fee: commission > 0 ? Number(commission.toFixed(2)) : 0,
            } as any);
          }

          const sanitizedAfter = sanitizeTradeFills(trade.fills);
          trade.fills = sanitizedAfter.fills as any;
          trade.markModified('fills');

          const totalEntryAfter = (trade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const totalExitedAfter = (trade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const exitCountAfter = (trade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
            .length;
          effectiveEntryQty = totalEntryAfter > 0 ? totalEntryAfter : effectiveEntryQty;
          isFullyClosed = totalExitedAfter >= effectiveEntryQty - 1e-8 && effectiveEntryQty > 0;

          trade.status = isFullyClosed ? 'CLOSED' : 'OPEN';
          trade.executionMode = !isFullyClosed || exitCountAfter > 1 ? 'ADVANCED' : 'SIMPLE';
          if (isFullyClosed) {
            const incomingCloseDate = item.close_time ? new Date(item.close_time) : new Date();
            trade.exitTime =
              trade.exitTime && trade.exitTime.getTime() > incomingCloseDate.getTime()
                ? trade.exitTime
                : incomingCloseDate;
          } else {
            trade.exitTime = undefined;
          }
          if (trade.simpleExecution) {
            if (isFullyClosed && exitCountAfter <= 1 && exitPriceFinal > 0) {
              trade.simpleExecution.exitPrice = exitPriceFinal;
            }
            if (commission > 0) {
              trade.simpleExecution.brokerage = Number(
                ((exitCountAfter > 1 ? Number(trade.simpleExecution.brokerage || 0) : 0) + commission).toFixed(2)
              );
            }
            if (swap > 0) {
              trade.simpleExecution.otherFees = Number(
                ((exitCountAfter > 1 ? Number(trade.simpleExecution.otherFees || 0) : 0) + swap).toFixed(2)
              );
            }
          }

          const rawMfePrice = item.mfe_price !== undefined ? parseFloat(item.mfe_price) : undefined;
          const rawMaePrice = item.mae_price !== undefined ? parseFloat(item.mae_price) : undefined;
          const rawPeakProfit = item.peak_profit !== undefined ? parseFloat(item.peak_profit) : (item.mfe_pnl !== undefined ? parseFloat(item.mfe_pnl) : undefined);
          const rawMaxDrawdown = item.max_drawdown !== undefined ? parseFloat(item.max_drawdown) : (item.mae_pnl !== undefined ? parseFloat(item.mae_pnl) : undefined);

          const openDate = trade.entryTime || (item.open_time ? new Date(item.open_time) : new Date());
          const closeDate = trade.exitTime || (item.close_time ? new Date(item.close_time) : new Date());

          const rawPrevExcursion = trade.calculated?.excursion as any;
          const prevExcursion =
            rawPrevExcursion && typeof rawPrevExcursion.toObject === 'function'
              ? rawPrevExcursion.toObject()
              : rawPrevExcursion && typeof rawPrevExcursion === 'object'
              ? { ...rawPrevExcursion }
              : undefined;
          if (trade.simpleExecution && profit !== 0 && calibratedMult > 0 && trade.simpleExecution.contractMultiplier !== calibratedMult) {
            trade.simpleExecution.contractMultiplier = calibratedMult;
          }
          const recalced = InstrumentService.computeTradeCalculations({
            ...trade.toObject(),
            broker: account.broker,
            _accountProfile: account.profile,
            feeModelKey: account.profile?.feeModelKey,
            positionModel: account.profile?.positionModel || 'HEDGING',
            _authoritativeFees: true,
          });
          if (trade.simpleExecution && recalced.averageExitPrice) {
            trade.simpleExecution.exitPrice = recalced.averageExitPrice;
          }

          const mt5Excursion = computeMt5LiveExcursion({
            direction: trade.direction,
            entryPrice: trade.simpleExecution?.entryPrice || entryPrice,
            exitPrice: recalced.averageExitPrice || exitPriceFinal,
            initialStopLoss: trade.risk?.initialStopLoss || stopLoss,
            volume: trade.simpleExecution?.quantity || volume,
            contractMultiplier: trade.simpleExecution?.contractMultiplier || spec.multiplier,
            mfePrice: Number.isFinite(rawMfePrice) ? rawMfePrice : undefined,
            maePrice: Number.isFinite(rawMaePrice) ? rawMaePrice : undefined,
            peakProfit: Number.isFinite(rawPeakProfit) ? rawPeakProfit : undefined,
            maxDrawdown: Number.isFinite(rawMaxDrawdown) ? rawMaxDrawdown : undefined,
            netPnL: recalced.netPnL,
            openTime: openDate,
            closeTime: closeDate,
          });

          const nextExcursion =
            rawMfePrice !== undefined || rawMaePrice !== undefined || rawPeakProfit !== undefined || !prevExcursion || prevExcursion.status !== 'COMPUTED'
              ? mt5Excursion
              : prevExcursion;

          trade.calculated = {
            ...recalced,
            ...(nextExcursion ? { excursion: nextExcursion } : {}),
          };
          trade.markModified('calculated');
          trade.markModified('simpleExecution');
          await trade.save();
        }

        const userDoc = await User.findById(account.userId).lean();
        if (userDoc && trade && isFullyClosed) {
          TelegramAlertService.notifyTradeClosed(userDoc, trade, {
            netPnL: trade.calculated?.netPnL || 0,
            exitPrice: trade.calculated?.averageExitPrice || closePrice || entryPrice,
          }).catch(() => {});
          FyersService.computeExcursionForTrade(trade._id, account.userId).catch((err: any) => {
            req.log.warn('Background candle excursion refinement for MT5 trade %s failed: %s', trade._id, err?.message);
          });
        }

        results.push({ ticket: ticketStr, status: isFullyClosed ? 'CLOSED' : 'PARTIALLY_CLOSED', id: trade?._id });
        processedCount++;
      } else if (isModify) {
        if (trade && trade.status === 'OPEN') {
          if (stopLoss && trade.risk?.currentStopLoss !== stopLoss) {
            trade.risk = trade.risk || {};
            const entryPx = Number(
              trade.simpleExecution?.entryPrice ||
                trade.calculated?.averageEntryPrice ||
                (Array.isArray(trade.fills) && trade.fills.length > 0 ? trade.fills[0].price : 0) ||
                0
            );
            const qtyForRisk = Number(trade.simpleExecution?.quantity || trade.calculated?.openQuantity || volume || 0);
            const multForRisk = Number(trade.simpleExecution?.contractMultiplier || spec.multiplier || 1);
            const ageMins = trade.entryTime ? Math.max(0, (Date.now() - new Date(trade.entryTime).getTime()) / 60_000) : 0;
            const hasLadder = Array.isArray(trade.executedLadderSteps) && trade.executedLadderSteps.length > 0;

            const reanchor = shouldReanchorAutoInitialStop({
              initialStopSource: trade.risk.initialStopSource,
              direction: trade.direction,
              entryPrice: entryPx,
              newStopLoss: stopLoss,
              existingInitialStopLoss: trade.risk.initialStopLoss,
              quantity: qtyForRisk,
              contractMultiplier: multForRisk,
              tradeAgeMinutes: ageMins,
              hasExecutedLadderOrBe: hasLadder,
            });

            if (reanchor.shouldReanchor && reanchor.newInitialStopLoss) {
              const prevAutoSl = trade.risk.initialStopLoss;
              trade.risk.initialStopLoss = reanchor.newInitialStopLoss;
              trade.risk.initialStopSource = 'BROKER_ORDERBOOK';
              if (reanchor.recalculatedRiskAmount !== undefined) {
                trade.risk.plannedRiskAmount = reanchor.recalculatedRiskAmount;
              }
              if (!Array.isArray(trade.auditLog)) trade.auditLog = [];
              trade.auditLog.push({
                action: 'AUTO_SL_REANCHORED',
                timestamp: new Date(),
                details: {
                  previousAutoSl: prevAutoSl,
                  newInitialStopLoss: reanchor.newInitialStopLoss,
                  recalculatedRiskAmount: reanchor.recalculatedRiskAmount,
                  source: 'MT5_MODIFY',
                },
              } as any);
            }

            trade.risk.currentStopLoss = stopLoss;
            trade.markModified('risk');
          }
          if (takeProfit && trade.risk?.plannedTarget !== takeProfit) {
            trade.risk = trade.risk || {};
            trade.risk.plannedTarget = takeProfit;
            trade.markModified('risk');
          }
          await trade.save();
          results.push({ ticket: ticketStr, status: 'MODIFIED', id: trade._id });
          processedCount++;
        }
      } else {
        // OPEN Position reported in live positions snapshot
        if (trade) {
          let updated = false;

          // Self-Healing / Reviving: If the trade was prematurely marked CLOSED,
          // but the MT5 broker confirms the position is STILL OPEN in the active terminal list:
          // Revive if the trade is not fully exited OR if the broker actively reports volume > 0!
          const totalEntryQty = (trade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'ENTRY')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const totalExitQty = (trade.fills || [])
            .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
            .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
          const isFullyExited = totalExitQty >= totalEntryQty - 1e-8 && totalEntryQty > 0;
          const reportedVolume = Number(item.volume) || 0;

          if (trade.status === 'CLOSED' && (!isFullyExited || reportedVolume > 0)) {
            req.log.warn(
              `[MT5Webhook] Reviving prematurely closed trade ${trade._id} (ticket ${ticketStr}, reported vol ${reportedVolume}) - position is still active on MT5`
            );
            trade.status = 'OPEN';
            trade.exitTime = undefined;
            if (trade.simpleExecution) {
              trade.simpleExecution.exitPrice = undefined;
            }
            if (Array.isArray(trade.fills)) {
              // Strip away the premature auto-exit fill
              trade.fills = trade.fills.filter(
                (f: any) => !String(f.fillId || '').includes('_exit_auto')
              ) as any;
              // If the trade was created from a partial close while offline and still has open broker volume,
              // expand the ENTRY fill quantity so openQuantity matches the live broker remaining volume.
              const realExitQty = trade.fills
                .filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT')
                .reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
              const requiredEntryQty = Number((realExitQty + reportedVolume).toFixed(8));
              if (reportedVolume > 0 && requiredEntryQty > totalEntryQty + 1e-8) {
                const entryIdx = trade.fills.findIndex(
                  (f: any) => String(f.type || '').toUpperCase() === 'ENTRY'
                );
                if (entryIdx >= 0) {
                  trade.fills[entryIdx].quantity = requiredEntryQty;
                }
                if (trade.simpleExecution) {
                  trade.simpleExecution.quantity = requiredEntryQty;
                }
              }
              trade.markModified('fills');
            }
            const exitCount = (trade.fills || []).filter((f: any) => String(f.type || '').toUpperCase() === 'EXIT').length;
            trade.executionMode = exitCount > 0 ? 'ADVANCED' : 'SIMPLE';
            updated = true;
          }

          if (stopLoss) {
            trade.risk = trade.risk || {};
            if (!trade.risk.initialStopLoss || trade.risk.initialStopLoss === 0) {
              trade.risk.initialStopLoss = stopLoss;
              trade.risk.initialStopSource = 'BROKER_ORDERBOOK';
              updated = true;
            } else if (trade.risk.currentStopLoss !== stopLoss && trade.risk.initialStopSource === 'AUTO_SL') {
              const entryPx = Number(
                trade.simpleExecution?.entryPrice ||
                  trade.calculated?.averageEntryPrice ||
                  (Array.isArray(trade.fills) && trade.fills.length > 0 ? trade.fills[0].price : 0) ||
                  0
              );
              const qtyForRisk = Number(trade.simpleExecution?.quantity || trade.calculated?.openQuantity || volume || 0);
              const multForRisk = Number(trade.simpleExecution?.contractMultiplier || spec.multiplier || 1);
              const ageMins = trade.entryTime ? Math.max(0, (Date.now() - new Date(trade.entryTime).getTime()) / 60_000) : 0;
              const hasLadder = Array.isArray(trade.executedLadderSteps) && trade.executedLadderSteps.length > 0;
              const reanchor = shouldReanchorAutoInitialStop({
                initialStopSource: trade.risk.initialStopSource,
                direction: trade.direction,
                entryPrice: entryPx,
                newStopLoss: stopLoss,
                existingInitialStopLoss: trade.risk.initialStopLoss,
                quantity: qtyForRisk,
                contractMultiplier: multForRisk,
                tradeAgeMinutes: ageMins,
                hasExecutedLadderOrBe: hasLadder,
              });
              if (reanchor.shouldReanchor && reanchor.newInitialStopLoss) {
                const prevAutoSl = trade.risk.initialStopLoss;
                trade.risk.initialStopLoss = reanchor.newInitialStopLoss;
                trade.risk.initialStopSource = 'BROKER_ORDERBOOK';
                if (reanchor.recalculatedRiskAmount !== undefined) {
                  trade.risk.plannedRiskAmount = reanchor.recalculatedRiskAmount;
                }
                if (!Array.isArray(trade.auditLog)) trade.auditLog = [];
                trade.auditLog.push({
                  action: 'AUTO_SL_REANCHORED',
                  timestamp: new Date(),
                  details: {
                    previousAutoSl: prevAutoSl,
                    newInitialStopLoss: reanchor.newInitialStopLoss,
                    recalculatedRiskAmount: reanchor.recalculatedRiskAmount,
                    source: 'MT5_SYNC',
                  },
                } as any);
                updated = true;
              }
            }
            if (trade.risk.currentStopLoss !== stopLoss) {
              trade.risk.currentStopLoss = stopLoss;
              trade.markModified('risk');
              updated = true;
            }
          }
          if (takeProfit && trade.risk?.plannedTarget !== takeProfit) {
            trade.risk = trade.risk || {};
            trade.risk.plannedTarget = takeProfit;
            trade.markModified('risk');
            updated = true;
          }
          if (item.mfe_price !== undefined || item.peak_profit !== undefined) {
            trade.calculated = trade.calculated || ({} as any);
            const peakLtp = parseFloat(item.mfe_price);
            const peakPnL = parseFloat(item.peak_profit);
            trade.calculated.liveMfeSummary = {
              peakLtp: Number.isFinite(peakLtp) ? peakLtp : trade.calculated?.liveMfeSummary?.peakLtp,
              peakFloatingNetPnL: Number.isFinite(peakPnL) ? peakPnL : trade.calculated?.liveMfeSummary?.peakFloatingNetPnL,
              peakTimestamp: new Date(),
            };
            trade.markModified('calculated');
            updated = true;
          }
          if (updated) {
            trade.calculated = InstrumentService.computeTradeCalculations({
              ...trade.toObject(),
              broker: account.broker,
              _accountProfile: account.profile,
              feeModelKey: account.profile?.feeModelKey,
              positionModel: account.profile?.positionModel || 'HEDGING',
              _authoritativeFees: true,
            });
            trade.markModified('calculated');
            trade.markModified('simpleExecution');
            await trade.save();
          }
          results.push({ ticket: ticketStr, status: 'ALREADY_OPEN', id: trade._id });
          processedCount++;
        } else if (!trade) {
          let instrument = await Instrument.findOne({ userId: account.userId, symbol });
          if (!instrument) {
            instrument = await Instrument.create({
              userId: account.userId,
              symbol,
              displayName: spec.displayName,
              assetClass: spec.assetClass,
              exchange: spec.exchange,
              marketSegment: spec.marketSegment,
              quoteCurrency: account.baseCurrency || 'USD',
              contractMultiplier: spec.multiplier,
              lotSize: spec.lotSize,
              tickSize: spec.tickSize,
              quantityIncrement: spec.lotSize,
              pricePrecision: 2,
              isActive: true,
              source: 'AUTO',
            });
          }

          // Pyramiding Campaign Auto-Linking:
          // Check if an open trade in the same direction and symbol already exists for this account
          const existingCampaignParent = await Trade.findOne({
            userId: account.userId,
            accountId: account._id,
            symbol,
            direction,
            status: 'OPEN',
          }).sort({ entryTime: 1 });

          let assignedCampaignId: string | undefined;
          let isParent = false;
          let isLayer = false;
          let layerIdx = 0;
          let pyramidDetails: any = undefined;

          if (existingCampaignParent) {
            // A prior trade exists! This new trade is a Pyramid Layer.
            isLayer = true;
            if (!existingCampaignParent.campaignId) {
              // Upgrade the first trade to be the Campaign Parent
              const baseCampaignId = `CMP_${symbol}_${existingCampaignParent._id.toString()}`;
              existingCampaignParent.campaignId = baseCampaignId;
              existingCampaignParent.isCampaignParent = true;
              existingCampaignParent.layerIndex = 0;
              if (!existingCampaignParent.tags.includes('PYRAMID_CAMPAIGN')) {
                existingCampaignParent.tags.push('PYRAMID_CAMPAIGN');
              }
              await existingCampaignParent.save().catch(() => {});
              assignedCampaignId = baseCampaignId;
            } else {
              assignedCampaignId = existingCampaignParent.campaignId;
            }

            // Count existing layers in this campaign
            const existingLayerCount = await Trade.countDocuments({
              userId: account.userId,
              campaignId: assignedCampaignId,
            });
            layerIdx = existingLayerCount; // e.g. 1 for first add, 2 for second add

            // Telemetry & Rules Check: Was the base trade stop loss protected to breakeven?
            const baseEntry = Number(existingCampaignParent.simpleExecution?.entryPrice || 0);
            const baseCurrentSl = Number(existingCampaignParent.risk?.currentStopLoss || 0);
            const isLong = direction === 'LONG';
            const wasBeProtected = baseCurrentSl > 0 && (isLong ? baseCurrentSl >= baseEntry : baseCurrentSl <= baseEntry);

            // Compute blended entry across existing layers and this new layer
            const existingTradesInCamp = await Trade.find({
              userId: account.userId,
              campaignId: assignedCampaignId,
            }).lean();
            let totalVolumeSum = volume;
            let weightedPriceSum = entryPrice * volume;
            for (const prevT of existingTradesInCamp) {
              const pQty = Number(prevT.simpleExecution?.quantity || 1);
              const pEntry = Number(prevT.simpleExecution?.entryPrice || 0);
              totalVolumeSum += pQty;
              weightedPriceSum += pEntry * pQty;
            }
            const blendedEntry = totalVolumeSum > 0 ? Number((weightedPriceSum / totalVolumeSum).toFixed(2)) : entryPrice;

            pyramidDetails = {
              parentTicket: Mt5CommandService.extractTicket(existingCampaignParent) || existingCampaignParent._id.toString(),
              wasBaseStopProtectedToBE: wasBeProtected,
              rMultipleAtScaleIn: Number(existingCampaignParent.calculated?.realizedRMultiple ?? 0),
              blendedEntryAfterAdd: blendedEntry,
            };
          }

          const layerTags = isLayer
            ? ['MT5', ticketTag, 'PYRAMID_LAYER', `LAYER_${layerIdx}`]
            : ['MT5', ticketTag];

          trade = await Trade.create({
            userId: account.userId,
            accountId: account._id,
            instrumentId: instrument._id,
            underlying: symbol,
            symbol,
            campaignId: assignedCampaignId,
            isCampaignParent: isParent,
            isPyramidLayer: isLayer,
            layerIndex: layerIdx,
            pyramidDetails,
            tradeTitle: isLayer
              ? `${symbol} ${direction} (MT5 #${ticketStr} · Layer ${layerIdx})`
              : `${symbol} ${direction} (MT5 #${ticketStr})`,
            assetClass: spec.assetClass,
            exchange: spec.exchange,
            marketSegment: spec.marketSegment,
            currency: account.baseCurrency || 'USD',
            direction,
            status: 'OPEN',
            tradeDate: new Date(),
            entryTime: item.open_time ? new Date(item.open_time) : new Date(),
            session: deriveSessionFromTime(
              item.open_time ? new Date(item.open_time) : new Date(),
              spec.exchange,
              spec.marketSegment,
              account.profile?.sessionCalendarKey || 'FOREX_24_5',
              symbol
            ),
            tags: layerTags,
            importBatchId: `MT5_${ticketStr}`,
            executionMode: 'SIMPLE',
            simpleExecution: {
              contractMultiplier: spec.multiplier,
              entryPrice,
              quantity: volume,
              brokerage: commission,
              taxes: 0,
              exchangeFees: 0,
              regulatoryFees: 0,
              otherFees: swap,
              explicitAdjustments: 0,
              spreadPoints: ask > 0 && bid > 0 ? Number((ask - bid).toFixed(spec.tickSize < 0.001 ? 5 : (spec.tickSize < 0.01 ? 3 : 2))) : undefined,
              spreadCost: ask > 0 && bid > 0 ? Number(((ask - bid) * volume * spec.multiplier).toFixed(2)) : undefined,
            },
            fills: [
              {
                fillId: `mt5_${ticketStr}_entry`,
                timestamp: item.open_time ? new Date(item.open_time) : new Date(),
                type: 'ENTRY',
                price: entryPrice,
                quantity: volume,
                fee: commission,
              },
            ],
            risk: {
              initialStopLoss: stopLoss,
              currentStopLoss: stopLoss,
              plannedTarget: takeProfit,
              riskRuleViolations: [],
            },
            calculated: {
              averageEntryPrice: entryPrice,
              openQuantity: volume,
              closedQuantity: 0,
              totalCosts: Number((commission + swap).toFixed(2)),
              grossPnL: 0,
              netPnL: 0,
              outcome: 'OPEN',
            },
          });

          if (trade?._id) {
            VoiceNoteService.attachPreTradeVoiceNotesToTrade(trade).catch(() => {});
          }

          const userDoc = await User.findById(account.userId).lean();
          if (userDoc) {
            TelegramAlertService.notifyTradeOpened(userDoc, trade, stopLoss).catch(() => {});
          }

          results.push({ ticket: ticketStr, status: 'OPENED', id: trade._id });
          processedCount++;
        }
      }
    }

    if (processedCount > 0) {
      await AccountService.recalculateAccountBalances(account._id, account.userId).catch(() => {});
    }

    return reply.send({
      ok: true,
      processed: processedCount,
      broker: account.broker,
      results,
      commands: pendingCommands,
    });
    });
  });

  // Public MT5 Chart Screenshot Upload Endpoint
  // Receives automated or on-demand chart screenshots directly from SetupMint MT5 EA Bridge
  app.post('/mt5/screenshot', async (req: any, reply: any) => {
    const account = await resolveAuthenticatedMt5AccountFromRequest(req);
    if (!account) {
      req.log.warn('[MT5Screenshot] Rejected unauthorized MT5 screenshot upload');
      return reply.status(401).send({
        success: false,
        error: {
          code: 'MT5_UNAUTHORIZED',
          message: 'Valid per-account MT5 webhook secret is required.',
        },
      });
    }

    const { ticket, eventType = 'ENTRY', symbol = '', timeframe = 'M15', imageBase64, mimeType = 'image/png' } = req.body || {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return reply.status(400).send({ success: false, error: 'imageBase64 string is required' });
    }

    try {
      const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '').trim();
      const rawBuffer = Buffer.from(cleanBase64, 'base64');

      if (rawBuffer.length < 10) {
        return reply.status(400).send({ success: false, error: 'Invalid or empty screenshot buffer' });
      }

      // Optimize image buffer and store using UUID key compliant with R2 assertValidKey()
      const optimized = await optimizeImage(rawBuffer, mimeType, '.png');
      const safeFilename = `${crypto.randomUUID()}.${optimized.ext.replace(/^\./, '')}`;

      const storage = getStorage();
      await storage.save(safeFilename, optimized.buffer, optimized.mimeType);

      // Locate associated Trade
      const ticketNum = Number(ticket);
      let trade: any = null;
      if (ticketNum > 0) {
        trade = await Trade.findOne({
          accountId: account._id,
          tags: `MT5_TICKET_${ticketNum}`,
        });
        if (!trade) {
          trade = await Trade.findOne({
            accountId: account._id,
            brokerTradeId: String(ticketNum),
          });
        }
      }
      if (!trade && symbol) {
        // Try finding recent trade by symbol in this account
        trade = await Trade.findOne({
          accountId: account._id,
          symbol: { $regex: new RegExp(`^${symbol}$`, 'i') },
        }).sort({ createdAt: -1 });
      }

      const rawCategory = (eventType || '').toUpperCase();
      const category = rawCategory === 'EXIT' ? 'EXIT' : rawCategory === 'MANUAL' ? 'REVIEW' : 'ENTRY';
      const cleanSymbol = symbol ? symbol.toUpperCase() : trade?.symbol || 'CHART';

      const attachment = await Attachment.create({
        userId: account.userId,
        tradeId: trade ? trade._id : undefined,
        originalName: `MT5_${cleanSymbol}_${ticketNum || 'manual'}_${category}.png`,
        storedFilename: safeFilename,
        mimeType: optimized.mimeType,
        sizeBytes: optimized.optimizedBytes,
        category,
        description: `Automated MT5 ${category} chart capture for #${ticketNum || 'manual'} (${cleanSymbol}) [${timeframe}]`,
        timeframe,
        chartTimestamp: new Date().toISOString(),
      });

      if (trade) {
        trade.screenshotIds = trade.screenshotIds || [];
        if (!trade.screenshotIds.some((id: any) => id.toString() === attachment._id.toString())) {
          trade.screenshotIds.push(attachment._id);
          await trade.save();
        }
      }

      req.log.info(
        { attachmentId: attachment._id, tradeId: trade?._id, ticket: ticketNum, sizeBytes: optimized.optimizedBytes },
        '[MT5Screenshot] Chart screenshot saved and linked successfully'
      );

      return reply.send({
        success: true,
        attachmentId: attachment._id.toString(),
        tradeId: trade ? trade._id.toString() : null,
        message: 'MT5 chart screenshot processed and linked',
      });
    } catch (err: any) {
      req.log.error({ err }, '[MT5Screenshot] Failed to process screenshot');
      return reply.status(500).send({ success: false, error: err.message || 'Failed to process screenshot' });
    }
  });

  app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', requireAuth);

    // On-demand trigger to capture screenshot directly from running MT5 terminal
    protectedApp.post('/mt5/capture-screenshot', async (req: any, reply) => {
      const { tradeId, accountId, ticket, symbol } = req.body || {};
      let resolvedAccount: any = null;
      let targetTrade: any = null;

      if (tradeId && mongoose.isValidObjectId(tradeId)) {
        targetTrade = await Trade.findOne({ _id: tradeId, userId: req.user!.id });
        if (targetTrade && targetTrade.accountId) {
          resolvedAccount = await TradingAccount.findOne({ _id: targetTrade.accountId, userId: req.user!.id });
        }
      }

      if (!resolvedAccount && accountId && mongoose.isValidObjectId(accountId)) {
        resolvedAccount = await TradingAccount.findOne({ _id: accountId, userId: req.user!.id });
      }

      if (!resolvedAccount) {
        resolvedAccount = await TradingAccount.findOne({
          userId: req.user!.id,
          $or: [
            { broker: /elefin/i },
            { name: /elefin/i },
            { broker: /mt5/i },
            { name: /mt5/i },
            { 'profile.executionAdapterKey': 'ELEFIN_MT5' },
          ],
          status: 'ACTIVE',
        });
      }

      if (!resolvedAccount) {
        return reply.status(404).send({
          success: false,
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'No active MT5 trading account found' },
        });
      }

      let ticketNum = Number(ticket) || 0;
      if (!ticketNum && targetTrade) {
        const ticketTag = (targetTrade.tags || []).find((t: string) => t.startsWith('MT5_TICKET_'));
        if (ticketTag) {
          ticketNum = Number(ticketTag.replace('MT5_TICKET_', '')) || 0;
        }
        if (!ticketNum && (targetTrade as any).brokerTradeId) {
          ticketNum = Number((targetTrade as any).brokerTradeId) || 0;
        }
      }

      const sym = symbol || targetTrade?.symbol || '';
      const eaStatus = Mt5CommandService.getLastActive(resolvedAccount._id);

      const cmd = await Mt5CommandService.queueCaptureScreenshot({
        userId: req.user!.id,
        accountId: resolvedAccount._id,
        tradeId: targetTrade?._id,
        ticket: ticketNum,
        symbol: sym,
      });

      return reply.send({
        success: true,
        queued: true,
        commandId: cmd._id.toString(),
        eaActive: eaStatus.isActive,
        lastActiveSecondsAgo: eaStatus.secondsAgo,
        message: eaStatus.isActive
          ? 'Screenshot capture command sent to MT5 terminal'
          : 'Command queued. MT5 EA is currently disconnected (will execute on next heartbeat).',
      });
    });


    const userHasFyers = async (userId: string): Promise<boolean> => {
      const accs = await TradingAccount.find({ userId }).lean();
      return accs.some(
        (a) =>
          (a.broker || '').toUpperCase() === 'FYERS' ||
          a.profile?.executionAdapterKey === 'FYERS'
      );
    };

    const createLoginUrl = async (req: any, reply: any) => {
      if (!(await userHasFyers(req.user.id))) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'CAPABILITY_NOT_SUPPORTED',
            message: 'No active trading account is configured with the FYERS execution adapter.',
          },
        });
      }

      const integration = await BrokerIntegration.findOne({
        userId: req.user.id,
        broker: 'FYERS',
      });

      if (!integration || !integration.appId || !integration.secretKey) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'NOT_CONFIGURED',
            message: 'Save your FYERS App ID and Secret Key first.',
          },
        });
      }

      const state = crypto.randomBytes(32).toString('hex');
      const oauthStateExpiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
      await BrokerIntegration.updateOne(
        { _id: integration._id },
        {
          $set: {
            oauthStateHash: hashOAuthState(state),
            oauthStateExpiresAt,
          },
        }
      );

      const redirectUri = getEffectiveFyersRedirectUri(req);
      const url = FyersService.generateLoginUrl(
        integration.appId,
        redirectUri,
        state
      );

      return reply.send({
        success: true,
        data: {
          url,
          expiresAt: oauthStateExpiresAt.toISOString(),
        },
      });
    };

    // Get broker integration status
    protectedApp.get('/fyers/status', async (req: any, reply) => {
      const integration = await BrokerIntegration.findOne({
        userId: req.user.id,
        broker: 'FYERS',
      });

      const tokenExpiry = integration?.tokenExpiresAt || integration?.authCodeExpiresAt;
      const isTokenValid = Boolean(
        integration?.accessToken && tokenExpiry && new Date(tokenExpiry) > new Date()
      );

      return reply.send({
        success: true,
        data: {
          broker: 'FYERS',
          status: isTokenValid
            ? 'CONNECTED'
            : integration?.appId
              ? 'IDLE'
              : 'DISABLED',
          isConfigured: Boolean(integration?.appId && integration?.secretKey),
          isConnected: isTokenValid,
          appId: integration?.appId,
          clientId: integration?.clientId,
          hasSecretKey: Boolean(integration?.secretKey),
          hasRefreshToken: Boolean(integration?.refreshToken),
          autoSyncEnabled: integration?.autoSyncEnabled ?? true,
          lastSyncAt: integration?.lastSyncAt?.toISOString(),
          lastFundsSyncAt: integration?.lastFundsSyncAt?.toISOString(),
          fundsSyncError: integration?.fundsSyncError,
          tokenExpiresAt: tokenExpiry?.toISOString(),
          authCodeExpiresAt: tokenExpiry?.toISOString(),
          redirectUri: getEffectiveFyersRedirectUri(req),
          syncHistory: (integration?.syncHistory || []).slice(0, 5),
          architecture: {
            adapterVersion: 'v3-compatible (REST / Real-Time)',
            normalizedModel: 'NormalizedExecution',
            supportedSegments: ['NSE_EQ', 'NSE_FNO', 'MCX'],
            reconciliationSupport: true,
            fundsSyncEnabled: config.fyersFundsSyncEnabled,
            statusMessage: isTokenValid
              ? 'FYERS live synchronization is active. Trades will be matched via FIFO.'
              : 'FYERS credentials configured. Click Connect to authorize for the trading day.',
          },
        },
      });
    });

    // Save FYERS app credentials (App ID & Secret Key). Secrets are encrypted at rest.
    protectedApp.post('/fyers/config', async (req: any, reply) => {
      const { appId, secretKey, autoSyncEnabled } = req.body || {};
      if (!appId || typeof appId !== 'string') {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_CONFIG', message: 'App ID is required' },
        });
      }

      const existing = await BrokerIntegration.findOne({
        userId: req.user.id,
        broker: 'FYERS',
      });

      const normalizedAppId = appId.trim();
      const normalizedSecret =
        typeof secretKey === 'string' && secretKey.trim() ? secretKey.trim() : '';
      const appIdChanged = Boolean(existing?.appId && existing.appId !== normalizedAppId);

      if (appIdChanged && !normalizedSecret) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'SECRET_REQUIRED',
            message: 'Enter the FYERS Secret Key again when changing the App ID.',
          },
        });
      }

      const updateData: any = {
        appId: normalizedAppId,
        fundsSyncError: undefined,
      };

      const credentialsChanged = !existing || appIdChanged || Boolean(normalizedSecret);

      if (normalizedSecret) {
        updateData.secretKey = encryptSecret(normalizedSecret);
      }
      if (typeof autoSyncEnabled === 'boolean') {
        updateData.autoSyncEnabled = autoSyncEnabled;
      }
      if (credentialsChanged) {
        updateData.status = 'IDLE';
        updateData.accessToken = null;
        updateData.refreshToken = null;
        updateData.tokenExpiresAt = null;
        updateData.authCodeExpiresAt = null;
        updateData.oauthStateHash = null;
        updateData.oauthStateExpiresAt = null;
      }

      const integration = await BrokerIntegration.findOneAndUpdate(
        { userId: req.user.id, broker: 'FYERS' },
        { $set: updateData },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      return reply.send({
        success: true,
        data: {
          broker: 'FYERS',
          appId: integration.appId,
          clientId: integration.clientId,
          hasSecretKey: Boolean(integration.secretKey),
          status: integration.status,
          autoSyncEnabled: integration.autoSyncEnabled,
        },
      });
    });

    // Generate a short-lived FYERS OAuth login URL
    protectedApp.post('/fyers/connect', createLoginUrl);
    protectedApp.get('/fyers/login-url', createLoginUrl);

    // Manually trigger FYERS tradebook and funds synchronization
    protectedApp.post('/fyers/sync', async (req: any, reply) => {
      if (!(await userHasFyers(req.user.id))) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'CAPABILITY_NOT_SUPPORTED',
            message: 'No active trading account is configured with the FYERS execution adapter.',
          },
        });
      }
      try {
        const tradeResult = await FyersService.syncTradesForUser(req.user.id);
        let fundsResult: any = null;
        if (config.fyersFundsSyncEnabled) {
          try {
            fundsResult = await FyersService.syncFundsForUser(req.user.id);
          } catch (fundsErr: any) {
            req.log.warn({ fundsErr }, 'Funds sync failed during FYERS manual sync');
          }
        }

        const balanceMsg = fundsResult?.brokerBalance != null
          ? ` and live balance (${fundsResult.brokerBalance.toFixed(2)})`
          : '';
        const backfillMsg = tradeResult.backfilledClosedTradesCount
          ? ` (${tradeResult.backfilledClosedTradesCount} closed trade${tradeResult.backfilledClosedTradesCount > 1 ? 's' : ''} auto-backfilled with excursion & setup)`
          : '';

        return reply.send({
          success: true,
          message: `Synchronized ${tradeResult.syncedTradesCount} new trades${balanceMsg}${backfillMsg} from FYERS.`,
          data: {
            ...tradeResult,
            funds: fundsResult,
          },
        });
      } catch (err: any) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'SYNC_ERROR',
            message: err.message || 'Failed to synchronize with FYERS.',
          },
        });
      }
    });

    // Re-run matching for same-day trades that have no stop loss against current-day FYERS orderbook
    protectedApp.post('/fyers/sl-backfill', async (req: any, reply) => {
      if (!(await userHasFyers(req.user.id))) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'CAPABILITY_NOT_SUPPORTED',
            message: 'No active trading account is configured with the FYERS execution adapter.',
          },
        });
      }
      try {
        const isDryRun = req.body?.dryRun !== false;
        const result = await FyersService.backfillSLFromOrderbook(req.user.id, {
          dryRun: isDryRun,
          tradeIds: req.body?.tradeIds,
        });

        return reply.send({
          success: true,
          message: `${isDryRun ? '[DRY RUN] ' : ''}Matched SL for ${result.matchedCount} trades (${result.ambiguousCount} ambiguous, ${result.skippedCount} skipped)`,
          data: result,
        });
      } catch (err: any) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'SL_BACKFILL_ERROR',
            message: err.message || 'Failed to backfill stop losses from FYERS orderbook.',
          },
        });
      }
    });

    // Batch process PENDING closed trades for excursion analytics
    protectedApp.post('/fyers/excursion-backfill', async (req: any, reply) => {
      const parsed = excursionBackfillSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid backfill parameters',
            details: parsed.error.format(),
          },
        });
      }

      const requestedProvider = parsed.data.provider || 'AUTO';

      const integration = await BrokerIntegration.findOne({
        userId: req.user.id,
        broker: 'FYERS',
      });
      const tokenExpiry = integration?.tokenExpiresAt || integration?.authCodeExpiresAt;
      const isFyersValid = Boolean(
        integration?.accessToken && tokenExpiry && new Date(tokenExpiry) > new Date()
      );

      const angelOneDoc = await MarketDataIntegration.findOne({
        userId: req.user.id,
        provider: 'ANGEL_ONE',
      });
      const isAngelOneValid = Boolean(
        angelOneDoc?.tokenExpiresAt && new Date(angelOneDoc.tokenExpiresAt) > new Date()
      );

      if (requestedProvider === 'ANGEL_ONE' && !isAngelOneValid) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'MARKET_DATA_NOT_CONNECTED',
            message:
              'Active Angel One market data session is required. Please connect Angel One in Settings.',
          },
        });
      }

      if (requestedProvider === 'AUTO' && !isFyersValid && !isAngelOneValid) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'BROKER_NOT_CONNECTED',
            message:
              'Active market data session (FYERS or Angel One) is required. Please reconnect in Settings.',
          },
        });
      }

      try {
        const result = await FyersService.batchBackfillExcursion(req.user.id, parsed.data);
        return reply.send({
          success: true,
          data: result,
        });
      } catch (err: any) {
        return reply.status(500).send({
          success: false,
          error: {
            code: 'BACKFILL_FAILED',
            message: err.message || 'Excursion backfill failed',
          },
        });
      }
    });

    // Disconnect FYERS session without deleting app credentials.
    protectedApp.post('/fyers/disconnect', async (req: any, reply) => {
      await BrokerIntegration.findOneAndUpdate(
        { userId: req.user.id, broker: 'FYERS' },
        {
          $set: {
            accessToken: null,
            refreshToken: null,
            tokenExpiresAt: null,
            authCodeExpiresAt: null,
            oauthStateHash: null,
            oauthStateExpiresAt: null,
            status: 'IDLE',
            fundsSyncError: null,
          },
        }
      );

      return reply.send({
        success: true,
        message: 'FYERS session disconnected.',
      });
    });
  });
};
