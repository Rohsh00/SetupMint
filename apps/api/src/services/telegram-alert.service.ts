/**
 * SetupMint - Telegram Push Alerting & Two-Way Interactive Command Service
 *
 * Architecture & Invariants:
 * - Tenant Isolation: all queries include userId.
 * - Pure Decision Engine: hysteresis, re-entry cooldown, re-pings, snooze, and formatting
 *   are computed via @tradevault/financial-engine (evaluateAlert, buildAlertContext).
 * - Single Live Card per trade: edited in place; new audible alert only on SEND_NEW decisions.
 * - Monospace telemetry cards (<pre>) with IST timestamps and deterministic rule-based hints.
 * - Contextual inline buttons: compact callback_data (<= 64 bytes), idempotency locks via
 *   TelegramCallbackLock, cardVersion verification, slippage guard, and true-breakeven sanity.
 * - Webhook security: update_id idempotency via TelegramUpdateAudit, X-Telegram-Bot-Api-Secret-Token validation.
 * - Encrypted bot tokens: decrypted via crypto.service.ts; bot tokens and secrets redacted in Pino logs.
 */

import mongoose from 'mongoose';
import crypto from 'crypto';
import path from 'node:path';
import Decimal from 'decimal.js';
import {
  evaluateAlert,
  buildAlertContext,
  calculateTrueBreakeven,
  resolveTradeTrueBreakevenPrice,
  getAccountDayBoundaries,
  DEFAULT_ALERT_POLICIES,
  AlertPolicy,
  AlertDecision,
  AlertType,
  AlertLifecycle,
  AlertStateSnapshot,
  IAlertContextParams,
} from '@tradevault/financial-engine';
import {
  User,
  Trade,
  TradingAccount,
  Attachment,
  AlertState,
  AlertEvent,
  TelegramUpdateAudit,
  TelegramCallbackLock,
  PriceAlert,
} from '../db/models/index.js';
import { getStorage } from '../storage/index.js';
import { config } from '../config.js';
import { MarketSessionsService } from './market-sessions.service.js';
import { VoiceNoteService } from './voice-note.service.js';
import { decryptSecret, safeDecryptSecret } from './crypto.service.js';
import { FyersService } from './fyers.service.js';
import { Mt5CommandService } from './mt5-command.service.js';
import { LiveWatcherService } from './live-watcher.service.js';
import { AccountScopeService } from './account-scope.service.js';
import { ChartGeneratorService } from './chart-generator.service.js';
import { MarketDataService, GlobalCfdCandleProvider } from './market-data/index.js';
import { EconomicCalendarService, IEconomicCalendarEvent } from './economic-calendar.service.js';
import { ITradeCandle, DayRiskRegime, IAdaptiveDayRiskState, IAdaptiveDayRiskTier } from '@tradevault/shared';
import sharp from 'sharp';
import { AiCoachService } from './ai-coach.service.js';
import { AiCopilotService } from './ai-copilot.service.js';
import { AiVoiceJournalService } from './ai-voice-journal.service.js';
import { AiPreTradeCheckService } from './ai-pretrade-check.service.js';
import { AiEdgeMinerService } from './ai-edge-miner.service.js';
import { ExecutionPipelineService } from './execution-pipeline.service.js';
import { PreTradeChecklistService } from './pre-trade-checklist.service.js';

export interface ITelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
}

export interface IForexPresets {
  gold: {
    symbol: string;
    defaultLot: number;
    defaultSlPoints: number;
    defaultRr: number;
  };
  eth: {
    symbol: string;
    defaultLot: number;
    defaultSlPrice: number;
    defaultRr: number;
  };
  btc?: {
    symbol: string;
    defaultLot: number;
    defaultSlPoints: number;
    defaultRr: number;
  };
  us30?: {
    symbol: string;
    defaultLot: number;
    defaultSlPoints: number;
    defaultRr: number;
  };
  nas100?: {
    symbol: string;
    defaultLot: number;
    defaultSlPoints: number;
    defaultRr: number;
  };
}

export const DEFAULT_FOREX_PRESETS: IForexPresets = {
  gold: {
    symbol: 'XAUUSD',
    defaultLot: 0.10,
    defaultSlPoints: 35,
    defaultRr: 2.0,
  },
  eth: {
    symbol: 'ETHUSD',
    defaultLot: 1.0,
    defaultSlPrice: 30,
    defaultRr: 2.5,
  },
  btc: {
    symbol: 'BTCUSD',
    defaultLot: 0.05,
    defaultSlPoints: 300,
    defaultRr: 2.5,
  },
  us30: {
    symbol: 'US30',
    defaultLot: 0.10,
    defaultSlPoints: 60,
    defaultRr: 2.5,
  },
  nas100: {
    symbol: 'NAS100',
    defaultLot: 0.10,
    defaultSlPoints: 40,
    defaultRr: 2.5,
  },
};

export interface ITelegramAlertPayload {
  botToken: string;
  chatId: string;
  title: string;
  body: string;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL' | 'SUCCESS';
  metrics?: Record<string, string | number>;
  progressBar?: {
    label: string;
    percent: number;
  };
  buttons?: ITelegramInlineButton[][];
  disableNotification?: boolean;
}

export class TelegramAlertService {
  private static TELEGRAM_API_BASE = 'https://api.telegram.org';
  private static recentAlerts = new Map<string, number>();

  static clearRecentAlerts(): void {
    this.recentAlerts.clear();
  }
  private static DEBOUNCE_MS = 10 * 1000; // 10s throttle for flat alerts
  private static spreadWarningTimestamps = new Map<string, number>();
  private static pendingChecklistOrders = new Map<
    string,
    {
      userId: string;
      accountId: any;
      accountName: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      volume: number;
      orderType: 'MARKET' | 'LIMIT' | 'STOP';
      price?: number;
      ltp: number;
      finalSl: number;
      finalTp: number;
      isGold: boolean;
      expiresAt: number;
    }
  >();
  private static activeCockpitSubmenus = new Map<string, { menu: string; symbol: string; side?: 'BUY' | 'SELL'; expiresAt: number }>();
  private static rateLimitCooldownUntil = 0;
  private static lastPinnedPayloadByMessageId = new Map<number, { text: string; buttonsJson: string; lastSentAt: number }>();
  private static pendingEodVoiceByChatId = new Map<string, { date: string; expiresAt: number }>();
  private static pendingPreTradeVoiceByChatId = new Map<string, { symbol?: string; expiresAt: number }>();

  /**
   * Arms Pre-Trade voice thesis capture mode for a Telegram chat (60-minute window) so the next
   * voice note is recorded as a PRE_TRADE note and auto-attaches to the next opened trade.
   */
  static armPreTradeVoiceCapture(
    chatId: string | number,
    symbol?: string,
    userId?: string | mongoose.Types.ObjectId
  ): string | undefined {
    const cleanSymbol = symbol ? symbol.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '') : undefined;
    const expiresAtMs = Date.now() + 60 * 60 * 1000;
    this.pendingPreTradeVoiceByChatId.set(String(chatId), {
      symbol: cleanSymbol || undefined,
      expiresAt: expiresAtMs,
    });
    if (userId) {
      User.updateOne(
        { _id: userId },
        {
          $set: {
            'aiSettings.preTradeVoiceArmedSymbol': cleanSymbol || '',
            'aiSettings.preTradeVoiceArmedUntil': new Date(expiresAtMs),
          },
        }
      ).catch(() => {});
    }
    return cleanSymbol || undefined;
  }

  /**
   * Dispatches a Pre-Trade Voice Thesis prompt card and arms the chat for a BEFORE-TRADE voice recording.
   */
  static async sendPreTradeVoicePromptCard(
    user: any,
    symbol?: string,
    explicitBotToken?: string,
    explicitChatId?: string | number
  ): Promise<boolean> {
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const botToken =
      explicitBotToken ||
      (rawToken ? safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken) : null);
    const chatId = explicitChatId || user?.liveWatcherSettings?.telegramChatId;
    if (!botToken || !chatId) return false;

    const cleanSym = this.armPreTradeVoiceCapture(chatId, symbol, user?._id);

    // Check if the trader already has a matching OPEN trade so we clearly show where the recording will attach
    let matchingOpenTrade: any = null;
    if (user?._id) {
      const openTrades = await Trade.find({ userId: user._id, status: 'OPEN' })
        .sort({ entryTime: -1 })
        .limit(10)
        .lean();
      if (cleanSym) {
        const normTarget = cleanSym.replace(/[^A-Z0-9]/g, '');
        matchingOpenTrade = openTrades.find((t: any) => {
          const s1 = String(t.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          const s2 = String(t.underlying || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          return (
            (s1 && (s1 === normTarget || s1.includes(normTarget) || normTarget.includes(s1))) ||
            (s2 && (s2 === normTarget || s2.includes(normTarget) || normTarget.includes(s2)))
          );
        });
      } else if (openTrades.length > 0) {
        matchingOpenTrade = openTrades[0];
      }
    }

    const symLine = matchingOpenTrade
      ? `📌 <b>Attaching to Open Trade:</b> <code>${matchingOpenTrade.symbol}</code> (${matchingOpenTrade.direction}) — Stage 1 (Before Trade)\n`
      : cleanSym
      ? `📌 <b>Target Symbol:</b> <code>${cleanSym}</code>\n`
      : '';
    const footerHint = matchingOpenTrade
      ? `<i>🤖 Your next voice note will attach directly to your open ${matchingOpenTrade.symbol} trade as Stage 1 (Before Trade) &amp; fill emotionBefore. (Swipe-reply to a specific trade alert if you have multiple open trades, or send /pre &lt;SYMBOL&gt; for an upcoming trade.)</i>`
      : `<i>🤖 Once you open the trade (FYERS, MT5, or manual), this recording will auto-attach to it as your Before-Trade reflection &amp; fill emotionBefore.</i>`;

    const promptHtml =
      `🎯 <b>Pre-Trade Voice Thesis Armed (60 min)</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      symLine +
      `Record your <b>BEFORE-TRADE</b> voice note now:\n` +
      `• Setup &amp; entry trigger\n` +
      `• Stop-loss invalidation &amp; planned risk\n` +
      `• Pre-entry mindset (calm/patient vs. FOMO)\n\n` +
      footerHint;

    await this.sendMessage(botToken, chatId, promptHtml, [
      [{ text: '🎙️ Open Voice Vault', url: `${config.webAppUrl}/voice-notes?phase=PRE_TRADE` }],
    ]);
    return true;
  }

  /**
   * Arms EOD voice brief capture mode for a Telegram chat (60-minute window) so the next
   * voice note is explicitly recorded as an End-of-Day Closing Brief rather than attached to a single trade.
   * Persists armed state on User.aiSettings when userId is provided so it survives server restarts/deploys.
   */
  static armEodVoiceCapture(chatId: string | number, dateStr?: string, userId?: string | mongoose.Types.ObjectId): string {
    const cleanDate =
      dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : new Date().toISOString().slice(0, 10);
    const expiresAtMs = Date.now() + 60 * 60 * 1000;
    this.pendingEodVoiceByChatId.set(String(chatId), {
      date: cleanDate,
      expiresAt: expiresAtMs,
    });
    if (userId) {
      User.updateOne(
        { _id: userId },
        {
          $set: {
            'aiSettings.eodVoiceArmedDate': cleanDate,
            'aiSettings.eodVoiceArmedUntil': new Date(expiresAtMs),
          },
        }
      ).catch(() => {});
    }
    return cleanDate;
  }

  /**
   * Dispatches an End-of-Day Voice Brief prompt card summarizing today's trades (currency-isolated)
   * and arming the chat to receive the trader's EOD closing voice recording.
   */
  static async sendEodVoicePromptCard(
    user: any,
    localDate?: string,
    explicitBotToken?: string,
    explicitChatId?: string | number
  ): Promise<boolean> {
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const botToken =
      explicitBotToken ||
      (rawToken ? safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken) : null);
    const chatId = explicitChatId ?? user?.liveWatcherSettings?.telegramChatId;
    if (!botToken || !chatId) return false;

    const targetDate =
      localDate && /^\d{4}-\d{2}-\d{2}$/.test(localDate) ? localDate : new Date().toISOString().slice(0, 10);

    const start = new Date(`${targetDate}T00:00:00.000Z`);
    const end = new Date(`${targetDate}T23:59:59.999Z`);
    const dayTrades = await Trade.find({
      userId: user._id,
      tradeDate: { $gte: start, $lte: end },
    })
      .select('symbol direction status currency calculated.netPnL calculated.realizedRMultiple')
      .sort({ entryTime: 1 })
      .lean();

    let wins = 0;
    let losses = 0;
    let totalR = 0;
    const pnlByCurr = new Map<string, number>();

    for (const t of dayTrades as any[]) {
      const pnl = Number(t.calculated?.netPnL ?? 0);
      const r = Number(t.calculated?.realizedRMultiple ?? 0);
      const curr = String(t.currency || 'USD').toUpperCase();
      if (pnl > 0) wins++;
      else if (pnl < 0) losses++;
      totalR += r;
      pnlByCurr.set(curr, (pnlByCurr.get(curr) || 0) + pnl);
    }

    const currencyLines =
      pnlByCurr.size > 0
        ? Array.from(pnlByCurr.entries())
            .map(([curr, val]) => {
              const sym = curr === 'INR' ? '₹' : '$';
              return `${val >= 0 ? '+' : '-'}${sym}${Math.abs(val).toFixed(2)} ${curr}`;
            })
            .join(' | ')
        : 'No closed P&L yet';

    const tradeListPreview =
      dayTrades.length > 0
        ? '\n' +
          dayTrades
            .slice(0, 6)
            .map((t: any) => {
              const pnl = Number(t.calculated?.netPnL ?? 0);
              const sym = String(t.currency || 'USD').toUpperCase() === 'INR' ? '₹' : '$';
              const icon = pnl > 0 ? '🟢' : pnl < 0 ? '🔴' : '⚪';
              return `${icon} ${t.symbol} ${t.direction}: ${pnl >= 0 ? '+' : '-'}${sym}${Math.abs(pnl).toFixed(2)}`;
            })
            .join('\n') +
          (dayTrades.length > 6 ? `\n… +${dayTrades.length - 6} more` : '')
        : '';

    this.armEodVoiceCapture(chatId, targetDate, user._id);

    const text =
      `🌙 <b>End-of-Day Voice Brief Prompt</b>\n` +
      `📅 <b>Date:</b> <code>${targetDate}</code>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 <b>Trades:</b> ${dayTrades.length} (${wins}W / ${losses}L) • <b>Net R:</b> ${totalR >= 0 ? '+' : ''}${totalR.toFixed(2)}R\n` +
      `💰 <b>Session P&amp;L:</b> <code>${currencyLines}</code>` +
      (tradeListPreview ? `\n${tradeListPreview}` : '') +
      `\n\n🎙️ <b>Ready to close your trading day?</b>\n` +
      `<i>Hold the Telegram mic button now (or reply to this message anytime) and talk through today's trades in your own voice. SetupMint will save it as your EOD Closing Brief and auto-fill today's Daily Journal.</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '🎙️ Re-Arm EOD Voice', callback_data: `cmd_eod_voice:${targetDate}` },
        { text: '🌙 EOD Vault', url: `${config.webAppUrl}/voice-notes?eodOnly=true` },
      ],
      [
        { text: '📅 Open Journal Calendar', url: `${config.webAppUrl}/journal` },
      ],
    ];

    const sent = await this.sendMessage(botToken, chatId, text, buttons);
    return Boolean(sent);
  }

  /**
   * Clears any active cockpit submenu (e.g. order_prep) for a user so that the main live cockpit is shown.
   */
  static clearSubmenu(userId: string | any): void {
    if (!userId) return;
    const uid = typeof userId === 'object' && userId._id ? userId._id.toString() : userId.toString();
    TelegramAlertService.activeCockpitSubmenus.delete(uid);
  }

  /**
   * Deterministic Webhook Secret Token derived from server configuration.
   */
  static getWebhookSecretToken(): string {
    const seed = config.tokenEncryptionKey || config.sessionSecret || 'setupmint-secret-key';
    return crypto.createHash('sha256').update(`${seed}:telegram-webhook`).digest('hex');
  }

  /**
   * Renders a clean ASCII visual progress / runway bar.
   * Example: [██████░░░░] 60%
   */
  static renderProgressBar(percent: number, length: number = 10): string {
    const safePct = Math.max(0, Math.min(100, Math.round(percent)));
    const filledCount = Math.max(0, Math.min(length, Math.round((safePct / 100) * length)));
    const emptyCount = length - filledCount;
    return `[${'█'.repeat(filledCount)}${'░'.repeat(emptyCount)}] ${safePct}%`;
  }

  /**
   * Deterministic Currency resolver for trades ('USD' | 'INR' | 'EUR' | 'GBP').
   */
  static getTradeCurrency(trade: any): string {
    if (!trade) return 'USD';
    const c = String(trade.currency || (trade.accountId as any)?.baseCurrency || '').toUpperCase();
    if (['INR', 'USD', 'EUR', 'GBP', 'JPY'].includes(c)) return c;
    const ex = String(trade.exchange || '').toUpperCase();
    if (['NSE', 'BSE', 'MCX', 'NFO', 'BFO', 'CDS'].includes(ex)) return 'INR';
    const isForex =
      ex === 'FOREX' ||
      (trade.symbol &&
        (trade.symbol.includes('XAU') ||
          trade.symbol.includes('EUR') ||
          trade.symbol.includes('USD') ||
          trade.symbol.includes('GBP') ||
          trade.symbol.includes('BTC') ||
          trade.symbol.includes('ETH'))) ||
      (Array.isArray(trade.tags) && (trade.tags.includes('ELEFIN') || trade.tags.includes('MT5')));
    if (isForex) return 'USD';
    return c || 'USD';
  }

  /**
   * Deterministic Currency Symbol resolver for trade alerts ($ for USD/FOREX/Metals/Prop, ₹ for INR).
   */
  static getTradeCurrencySymbol(trade: any): string {
    const curr = this.getTradeCurrency(trade);
    if (curr === 'INR') return '₹';
    if (curr === 'EUR') return '€';
    if (curr === 'GBP') return '£';
    if (curr === 'JPY') return '¥';
    return '$';
  }

  /**
   * Compact Symbol & Emoji resolver for Cockpit telemetry & pinned header preview.
   */
  static getCockpitSymbolMeta(rawSymbol: string): { shortLabel: string; emoji: string } {
    const sym = (rawSymbol || '').toUpperCase().trim();
    if (sym.includes('XAU') || sym === 'GOLD') return { shortLabel: 'Au', emoji: '🟡' };
    if (sym.includes('ETH')) return { shortLabel: 'ETH', emoji: '🔷' };
    if (sym.includes('BTC')) return { shortLabel: 'BTC', emoji: '₿' };
    if (sym.includes('CRUDE') || sym.includes('OIL')) return { shortLabel: 'CRUDE', emoji: '🛢️' };
    if (sym.includes('NATURALGAS') || sym.includes('NATGAS') || sym.startsWith('NG')) return { shortLabel: 'NG', emoji: '🔥' };
    if (sym.includes('SILVER')) return { shortLabel: 'SILVER', emoji: '⚪' };
    if (sym.includes('COPPER')) return { shortLabel: 'COPPER', emoji: '🧱' };
    if (sym.includes('US30') || sym.includes('DOW')) return { shortLabel: 'US30', emoji: '📈' };
    if (sym.includes('NAS') || sym.includes('USTEC') || sym.includes('NDX')) return { shortLabel: 'NAS100', emoji: '📈' };
    if (sym.includes('BANKNIFTY')) return { shortLabel: 'BNF', emoji: '🏦' };
    if (sym.includes('NIFTY')) return { shortLabel: 'NIFTY', emoji: '📊' };

    // Strip common suffixes for custom Indian or Forex tickers: MINI, MIC, FUT, etc.
    const clean = sym.replace(/(MINI|MIC|FUT|\.NS|\.BO)$/i, '').trim();
    return { shortLabel: clean || sym, emoji: '📈' };
  }

  /**
   * Tests connection to Telegram bot and chat ID.
   */
  static async testConnection(botToken: string, chatId: string): Promise<{ success: boolean; message: string }> {
    try {
      let realToken: string;
      try {
        realToken = decryptSecret(botToken) || botToken;
      } catch (e: any) {
        return {
          success: false,
          message: 'Unable to decrypt Telegram Bot Token (encryption key mismatch). Please re-enter your Bot Token in Settings and save.',
        };
      }
      const text =
        `🔔 <b>SetupMint Alert Link Verified</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `Your SetupMint trading terminal is connected to this Telegram chat.\n\n` +
        `<b>Active Capabilities:</b>\n` +
        `• 🚨 State-Machine Risk & Stop Threat radar\n` +
        `• ⚠️ Anti-Greed Profit Giveback protection\n` +
        `• 🎯 Scaling Ladder milestone execution\n` +
        `• 🛑 Daily Max Loss limit guard\n` +
        `• 📱 Interactive One-Tap Buttons & 2-Way Commands\n\n` +
        `<i>Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
          { text: '📋 View /trades', callback_data: 'cmd_trades' },
        ],
      ];

      await this.sendMessage(realToken, chatId, text, buttons);
      return { success: true, message: 'Rich test notification sent to Telegram successfully!' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to dispatch Telegram test message' };
    }
  }

  /**
   * Configures Telegram Webhook for two-way interactive buttons and commands with secret token.
   */
  static async setWebhook(botToken: string, webhookUrl: string): Promise<{ success: boolean; message: string }> {
    try {
      let realToken: string;
      try {
        realToken = decryptSecret(botToken) || botToken;
      } catch (e: any) {
        return {
          success: false,
          message: 'Unable to decrypt Telegram Bot Token (encryption key mismatch). Please re-enter your Bot Token in Settings and save.',
        };
      }
      const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/setWebhook`;
      const secretToken = this.getWebhookSecretToken();

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          allowed_updates: ['message', 'callback_query'],
          secret_token: secretToken,
        }),
      });
      const json = (await res.json()) as any;
      if (!json.ok) throw new Error(json.description || 'Webhook registration failed');
      return { success: true, message: json.description || 'Telegram webhook configured successfully with secret token!' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to configure Telegram webhook' };
    }
  }

  /**
   * Low-level Telegram sendMessage API caller.
   */
  static async sendMessage(
    botToken: string | null | undefined,
    chatId: string | number,
    text: string,
    buttons?: ITelegramInlineButton[][],
    disableNotification: boolean = false
  ): Promise<any> {
    if (!botToken) return null;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return null;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/sendMessage`;
    const payload: any = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      disable_notification: disableNotification,
    };

    if (buttons && buttons.length > 0) {
      payload.reply_markup = {
        inline_keyboard: buttons,
      };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const json = (await res.json()) as any;
    if (!json.ok) {
      throw new Error(json.description || 'Telegram API returned an error');
    }
    return json.result;
  }

  /**
   * Low-level Telegram editMessageText API caller.
   */
  static async editMessageText(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number,
    text: string,
    buttons?: ITelegramInlineButton[][]
  ): Promise<any> {
    if (!botToken) return null;
    if (Date.now() < this.rateLimitCooldownUntil) {
      return null;
    }
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return null;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/editMessageText`;
    const payload: any = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (buttons) {
      payload.reply_markup = { inline_keyboard: buttons };
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as any;
      if (!json.ok) {
        // Handle Telegram 429 rate limit backoff gracefully
        if (json.parameters && json.parameters.retry_after) {
          const retrySec = Number(json.parameters.retry_after) || 10;
          this.rateLimitCooldownUntil = Date.now() + (retrySec * 1000) + 1000;
          console.warn(`[TelegramAlertService] Telegram rate limit active. Backing off for ${retrySec}s.`);
          return null;
        }
        // Swallow "message is not modified" error from Telegram
        if (json.description && json.description.includes('message is not modified')) {
          return null;
        }
        // If the original message was a photo, edit caption instead!
        if (json.description && json.description.includes('there is no text in the message to edit')) {
          return await this.editMessageCaption(botToken, chatId, messageId, text, buttons);
        }
        if (
          json.description &&
          (json.description.includes('message to edit not found') ||
            json.description.includes('chat not found') ||
            json.description.includes('bot was blocked') ||
            json.description.includes("message can't be edited"))
        ) {
          const err: any = new Error(json.description);
          err.telegramCode = json.error_code;
          throw err;
        }
        console.warn(`[TelegramAlertService] editMessageText notice:`, json.description);
        return null;
      }
      return json.result;
    } catch (err: any) {
      if (
        err.message &&
        (err.message.includes('message to edit not found') ||
          err.message.includes('chat not found') ||
          err.message.includes('bot was blocked') ||
          err.message.includes("message can't be edited"))
      ) {
        throw err;
      }
      console.warn(`[TelegramAlertService] editMessageText network error:`, err.message);
      return null;
    }
  }

  /**
   * Low-level Telegram pinChatMessage API caller.
   */
  static async pinChatMessage(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number,
    disableNotification: boolean = true
  ): Promise<boolean> {
    if (!botToken || !messageId) return false;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return false;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/pinChatMessage`;
    const payload = {
      chat_id: chatId,
      message_id: messageId,
      disable_notification: disableNotification,
    };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as any;
      return Boolean(json && json.ok);
    } catch {
      return false;
    }
  }

  /**
   * Low-level Telegram unpinChatMessage API caller.
   */
  static async unpinChatMessage(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId?: number
  ): Promise<boolean> {
    if (!botToken) return false;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return false;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/unpinChatMessage`;
    const payload: any = {
      chat_id: chatId,
    };
    if (messageId) {
      payload.message_id = messageId;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as any;
      return Boolean(json && json.ok);
    } catch {
      return false;
    }
  }

  /**
   * Low-level Telegram unpinAllChatMessages API caller to clear stacked stale pins.
   */
  static async unpinAllChatMessages(
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<boolean> {
    if (!botToken) return false;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return false;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/unpinAllChatMessages`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId }),
      });
      const json = (await res.json()) as any;
      return Boolean(json && json.ok);
    } catch {
      return false;
    }
  }

  /**
   * Low-level Telegram deleteMessage API caller.
   */
  static async deleteMessage(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number
  ): Promise<boolean> {
    if (!botToken || !messageId) return false;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return false;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/deleteMessage`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
      });
      const json = (await res.json()) as any;
      return Boolean(json && json.ok);
    } catch {
      return false;
    }
  }

  // Phase 4: In-memory registry for transient notifications auto-cleaning
  private static ephemeralQueue: Array<{
    botToken: string;
    chatId: string | number;
    messageId: number;
    expiresAt: number;
    timer?: any;
  }> = [];

  /**
   * Schedules an ephemeral notification (e.g. order fill, profit harvest) to auto-delete after ttlMs.
   */
  static scheduleEphemeralMessageCleanup(
    botToken: string,
    chatId: string | number,
    messageId: number,
    ttlMs: number = 30000
  ): void {
    if (!botToken || !chatId || !messageId) return;
    const timer = setTimeout(async () => {
      try {
        await TelegramAlertService.deleteMessage(botToken, chatId, messageId);
      } catch {}
      TelegramAlertService.ephemeralQueue = TelegramAlertService.ephemeralQueue.filter(
        (item) => item.messageId !== messageId
      );
    }, ttlMs);

    TelegramAlertService.ephemeralQueue.push({
      botToken,
      chatId,
      messageId,
      expiresAt: Date.now() + ttlMs,
      timer,
    });
  }

  /**
   * Cleans all pending ephemeral transient alerts for a chat immediately upon user action.
   */
  static async cleanPendingEphemeralMessages(chatId: string | number): Promise<void> {
    const targetChat = String(chatId);
    const toDelete = TelegramAlertService.ephemeralQueue.filter(
      (item) => String(item.chatId) === targetChat
    );
    TelegramAlertService.ephemeralQueue = TelegramAlertService.ephemeralQueue.filter(
      (item) => String(item.chatId) !== targetChat
    );

    for (const item of toDelete) {
      if (item.timer) clearTimeout(item.timer);
      try {
        await TelegramAlertService.deleteMessage(item.botToken, item.chatId, item.messageId);
      } catch {}
    }
  }

  /**
   * Low-level Telegram sendPhoto API caller supporting multipart/form-data with inline keyboard & caption.
   */
  static async sendPhoto(
    botToken: string | null | undefined,
    chatId: string | number,
    photoBuffer: Buffer,
    caption?: string,
    buttons?: ITelegramInlineButton[][],
    disableNotification: boolean = false
  ): Promise<any> {
    if (!botToken) return null;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return null;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/sendPhoto`;

    const formData = new FormData();
    formData.append('chat_id', String(chatId));
    formData.append('photo', new Blob([new Uint8Array(photoBuffer)], { type: 'image/png' }), 'live_chart.png');
    if (caption) {
      formData.append('caption', caption.length > 1024 ? caption.slice(0, 1020) + '...' : caption);
      formData.append('parse_mode', 'HTML');
    }
    if (disableNotification) {
      formData.append('disable_notification', 'true');
    }
    if (buttons && buttons.length > 0) {
      formData.append('reply_markup', JSON.stringify({ inline_keyboard: buttons }));
    }

    const res = await fetch(url, {
      method: 'POST',
      body: formData,
    });

    const json = (await res.json()) as any;
    if (!json.ok) {
      throw new Error(json.description || 'Telegram sendPhoto returned an error');
    }
    return json.result;
  }

  /**
   * Edits the caption of an existing photo/media message in Telegram.
   */
  static async editMessageCaption(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number,
    caption: string,
    buttons?: ITelegramInlineButton[][]
  ): Promise<any> {
    if (!botToken) return null;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return null;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/editMessageCaption`;
    const payload: any = {
      chat_id: chatId,
      message_id: messageId,
      caption: caption.length > 1024 ? caption.slice(0, 1020) + '...' : caption,
      parse_mode: 'HTML',
    };
    if (buttons) {
      payload.reply_markup = { inline_keyboard: buttons };
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as any;
      if (!json.ok) {
        if (json.description && json.description.includes('message is not modified')) {
          return null;
        }
        console.warn(`[TelegramAlertService] editMessageCaption notice:`, json.description);
      }
      return json.result;
    } catch (err: any) {
      console.warn(`[TelegramAlertService] editMessageCaption network error:`, err.message);
      return null;
    }
  }

  /**
   * Replaces the photo and caption of an existing Telegram photo message in-place.
   */
  static async editMessageMedia(
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number,
    photoBuffer: Buffer,
    caption?: string,
    buttons?: ITelegramInlineButton[][]
  ): Promise<any> {
    if (!botToken) return null;
    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return null;
    const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/editMessageMedia`;

    const formData = new FormData();
    formData.append('chat_id', String(chatId));
    formData.append('message_id', String(messageId));
    formData.append(
      'media',
      JSON.stringify({
        type: 'photo',
        media: 'attach://photo',
        caption: caption ? (caption.length > 1024 ? caption.slice(0, 1020) + '...' : caption) : undefined,
        parse_mode: 'HTML',
      })
    );
    formData.append('photo', new Blob([new Uint8Array(photoBuffer)], { type: 'image/png' }), 'live_chart.png');
    if (buttons && buttons.length > 0) {
      formData.append('reply_markup', JSON.stringify({ inline_keyboard: buttons }));
    }

    const res = await fetch(url, {
      method: 'POST',
      body: formData,
    });
    const json = (await res.json()) as any;
    if (!json.ok) {
      throw new Error(json.description || 'editMessageMedia failed');
    }
    return json.result;
  }

  /**
   * Generates a high-fidelity candlestick PNG chart for an open trade or position.
   * Defaults to 5m (or user setting), with fallback to synthetic micro-candles if broker candles are unavailable.
   */
  static async generatePositionChart(
    user: any,
    tradeOrPos: any,
    resolution: string = '5'
  ): Promise<Buffer | null> {
    try {
      const tradeId = tradeOrPos._id || tradeOrPos.tradeId;
      let tradeDoc: any = null;
      if (tradeId && mongoose.Types.ObjectId.isValid(tradeId)) {
        tradeDoc = await Trade.findById(tradeId).lean();
      }
      if (!tradeDoc) {
        tradeDoc = { ...tradeOrPos, _id: tradeId || new mongoose.Types.ObjectId() };
      }

      // Merge realtime properties if passed from LiveWatcher position
      if (tradeOrPos.currentLtp !== undefined) {
        tradeDoc.currentLtp = tradeOrPos.currentLtp;
      }
      if (tradeOrPos.floatingNetPnL !== undefined) {
        tradeDoc.floatingNetPnL = tradeOrPos.floatingNetPnL;
        if (!tradeDoc.calculated) tradeDoc.calculated = {};
        tradeDoc.calculated.floatingNetPnL = tradeOrPos.floatingNetPnL;
      }
      if (tradeOrPos.unrealizedR !== undefined) {
        if (!tradeDoc.calculated) tradeDoc.calculated = {};
        tradeDoc.calculated.unrealizedR = tradeOrPos.unrealizedR;
      }
      if (tradeOrPos.stopLoss !== undefined) {
        if (!tradeDoc.risk) tradeDoc.risk = {};
        tradeDoc.risk.currentStopLoss = tradeOrPos.stopLoss;
      }

      const cleanRes = resolution === '60' || resolution === '1h'
        ? '60'
        : resolution === 'D' || resolution === '1D'
        ? 'D'
        : resolution.replace('m', '');

      const to = new Date();
      const nowMs = to.getTime();
      let lookbackMs = 8 * 60 * 60 * 1000; // 8 hours default for 5m

      switch (cleanRes) {
        case '1':
          lookbackMs = 2 * 60 * 60 * 1000;
          break;
        case '3':
          lookbackMs = 4 * 60 * 60 * 1000;
          break;
        case '5':
          lookbackMs = 8 * 60 * 60 * 1000;
          break;
        case '15':
          lookbackMs = 24 * 60 * 60 * 1000;
          break;
        case '30':
          lookbackMs = 3 * 24 * 60 * 60 * 1000;
          break;
        case '60':
          lookbackMs = 7 * 24 * 60 * 60 * 1000;
          break;
        case 'D':
          lookbackMs = 60 * 24 * 60 * 60 * 1000;
          break;
      }

      const entryMs = tradeDoc.entryTime ? new Date(tradeDoc.entryTime).getTime() : nowMs - 3600 * 1000;
      const fromMs = Math.min(nowMs - lookbackMs, entryMs - Math.floor(lookbackMs / 2));
      const from = new Date(fromMs);

      let candles: ITradeCandle[] = [];
      let providerName: any = 'FYERS';
      let isUnderlyingFallback = false;

      try {
        const res = await MarketDataService.getCandlesWithFallback({
          trade: tradeDoc,
          resolution: cleanRes,
          from,
          to,
          userId: user._id,
          forceRefetch: true,
        });
        if (res.ok && res.candles && res.candles.length > 0) {
          candles = [...res.candles];
          providerName = res.provider;
          isUnderlyingFallback = Boolean(res.isUnderlyingFallback);
        }
      } catch (marketErr: any) {
        console.warn('[TelegramAlertService] getCandlesWithFallback error:', marketErr.message);
      }

      const currentLtp = Number(
        tradeDoc.currentLtp ?? tradeOrPos.currentLtp ?? tradeDoc.entryPrice ?? tradeOrPos.entryPrice ?? 100
      );
      const entryPrice = Number(
        tradeDoc.simpleExecution?.entryPrice ?? tradeDoc.entryPrice ?? tradeOrPos.entryPrice ?? currentLtp
      );

      // Check candle scale against trade's actual price level
      const refPrice = currentLtp > 0 ? currentLtp : entryPrice;
      if (candles.length > 0 && refPrice > 0) {
        const sample = candles.slice(-20);
        const avgC = sample.reduce((sum, c) => sum + c.c, 0) / sample.length;
        const ratio = avgC / refPrice;
        if (ratio < 0.4 || ratio > 2.5) {
          console.warn(`[TelegramAlertService] Candle price scale mismatch: avg=${avgC.toFixed(2)}, ref=${refPrice.toFixed(2)}. Rejecting candles and using realistic synthetic micro-candles.`);
          candles = [];
        }
      }

      // If no candles found from broker, synthesize realistic micro-candles from entry to current LTP
      if (candles.length === 0) {
        const candleCount = 28;
        const spanMs = Math.max(30 * 60 * 1000, to.getTime() - from.getTime());
        const stepMs = Math.floor(spanMs / candleCount);
        const priceDiff = currentLtp - entryPrice;
        const baseVol = Math.max(Math.abs(priceDiff) * 0.4, currentLtp * 0.003);
        let runningPrice = entryPrice;

        candles = [];
        for (let i = 0; i < candleCount; i++) {
          const cTime = from.getTime() + i * stepMs;
          const progress = i / (candleCount - 1);
          const noise = (Math.sin(i * 0.9) * 0.5 + Math.sin(i * 2.1) * 0.3) * baseVol;
          const open = runningPrice;
          const close = i === candleCount - 1 ? currentLtp : entryPrice + priceDiff * progress + noise;
          const wick = baseVol * (0.2 + Math.abs(Math.sin(i * 1.7)) * 0.3);
          const high = Math.max(open, close) + wick;
          const low = Math.min(open, close) - wick;
          runningPrice = close;

          candles.push({
            t: Math.floor(cTime / 1000),
            o: Number(open.toFixed(2)),
            h: Number(high.toFixed(2)),
            l: Number(low.toFixed(2)),
            c: Number(close.toFixed(2)),
            v: Math.floor(100 + Math.random() * 400),
          });
        }
      } else if (currentLtp > 0) {
        // Ensure latest candle aligns with current LTP
        const lastCandle = candles[candles.length - 1];
        lastCandle.c = currentLtp;
        if (currentLtp > lastCandle.h) lastCandle.h = currentLtp;
        if (currentLtp < lastCandle.l) lastCandle.l = currentLtp;
      }

      const svg = ChartGeneratorService.generateChartSvg(candles, tradeDoc, {
        resolution: cleanRes,
        timeframe: cleanRes === 'D' ? '1D' : `${cleanRes}m`,
        currentLtp,
        provider: providerName,
        isUnderlyingFallback,
      });

      const pngBuffer = await sharp(Buffer.from(svg))
        .png({ quality: 90 })
        .toBuffer();

      return pngBuffer;
    } catch (err: any) {
      console.error('[TelegramAlertService] generatePositionChart error:', err);
      return null;
    }
  }

  /**
   * Answers a Telegram callback query with immediate feedback.
   */
  static async answerCallbackQuery(
    botToken: string | null | undefined,
    callbackQueryId: string,
    text?: string,
    showAlert: boolean = false
  ): Promise<void> {
    if (!botToken) return;
    try {
      const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
      if (!realToken) return;
      const url = `${this.TELEGRAM_API_BASE}/bot${realToken}/answerCallbackQuery`;
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          text: text || 'Processing...',
          show_alert: showAlert,
        }),
      });
    } catch (err: any) {
      console.warn(`[TelegramAlertService] answerCallbackQuery failed:`, err.message);
    }
  }

  /**
   * Evaluates and dispatches a risk alert using the pure financial-engine state machine.
   * Enforces single live card per open trade, hysteresis, persistence re-pings, and contextual keyboards.
   */
  static async dispatchRiskAlert(
    user: any,
    trade: any,
    alertInput: {
      type: AlertType;
      severity: number; // 0..3
      metricValue: Decimal | number;
      ltp: number;
      customHint?: string;
    }
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled) return false;

    // Respect per-event notification toggles in Settings -> Telegram & Mobile
    const evt = settings.telegramAlertEvents;
    if (evt) {
      if (alertInput.type === 'GIVEBACK' && evt.givebackLeaking === false) return false;
      if (alertInput.type === 'STOP_THREAT' && evt.stopThreatCritical === false) return false;
      if (alertInput.type === 'NAKED_POSITION' && evt.nakedPositionWarning === false) return false;
      if (alertInput.type === 'LADDER' && evt.ladderMilestoneReached === false) return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken?.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    // Check user-level quiet hours if configured
    if (this.isQuietHoursActive(settings.quietHours)) {
      return false;
    }

    const userId = user._id;
    const tradeId = trade._id;
    const now = new Date();
    const metricVal = new Decimal(alertInput.metricValue);

    // 1. Fetch current persisted AlertState
    const alertState = await AlertState.findOne({
      userId,
      tradeId,
      type: alertInput.type,
    });

    const snapshot: AlertStateSnapshot | null = alertState
      ? {
          state: alertState.state as AlertLifecycle,
          severity: alertState.severity,
          enterCount: alertState.enterCount,
          firstAt: alertState.firstAt,
          lastSentAt: alertState.lastSentAt,
          clearedAt: alertState.clearedAt,
          snoozedUntil: alertState.snoozedUntil,
          pingCount: alertState.pingCount,
        }
      : null;

    // 2. Resolve Alert Policy (defaults merged with user custom policies if present)
    const basePolicy = DEFAULT_ALERT_POLICIES[alertInput.type] || DEFAULT_ALERT_POLICIES.STOP_THREAT;
    const userPolicyOverride = settings.telegramAlertPolicies?.[alertInput.type];
    const policy: AlertPolicy = {
      ...basePolicy,
      ...(userPolicyOverride || {}),
    };

    // 3. Evaluate state machine transition via pure engine
    const decision = evaluateAlert(snapshot, {
      type: alertInput.type,
      severity: alertInput.severity,
      metricValue: metricVal,
      now,
    }, policy);

    if (decision.action === 'SKIP') {
      return false;
    }

    // 4. Build Context and Card Formatting via pure engine
    const cardVersion = (alertState?.cardVersion || 0) + 1;
    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const context = buildAlertContext({
      type: alertInput.type,
      severity: alertInput.severity,
      symbol: trade.symbol,
      direction: trade.direction,
      entryPrice: trade.entryPrice || trade.simpleExecution?.entryPrice || 0,
      currentLtp: alertInput.ltp,
      quantity: trade.quantity || trade.simpleExecution?.quantity || 1,
      contractMultiplier: trade.contractMultiplier || trade.simpleExecution?.contractMultiplier || 1,
      assetClass: trade.assetClass || 'EQUITY',
      stopLoss: trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? null,
      initialStopLoss: trade.risk?.initialStopLoss ?? null,
      plannedTarget: trade.risk?.plannedTarget ?? null,
      entryTime: trade.entryTime || trade.createdAt,
      dayLossUsed: user.calculatedDayLoss || 0,
      dayLossLimit: user.riskSettings?.maxDailyLoss || 5000,
      portfolioOpenRisk: user.calculatedPortfolioOpenRisk || 0,
      enterCount: decision.action === 'SEND_NEW' ? decision.enterCount : (alertState?.enterCount || 1),
      peakR: trade.calculated?.liveMfeSummary?.peakUnrealizedR || 0,
      peakMinutesAgo: trade.calculated?.liveMfeSummary?.peakTimestamp
        ? Math.max(1, Math.round((now.getTime() - new Date(trade.calculated.liveMfeSummary.peakTimestamp).getTime()) / 60000))
        : 1,
      priceVelocityPerMin: 0,
      unrealizedR: trade.calculated?.unrealizedR || 0,
      currency: trade.currency,
      currencySymbol: sym,
      tickSize: trade.tickSize,
    });

    const isAudible = policy.audible && (alertInput.severity >= 2 || alertInput.type === 'NAKED_POSITION');
    const attachChart = user.liveWatcherSettings?.telegramAttachLiveChart !== false;
    const defaultTf = user.liveWatcherSettings?.telegramChartTimeframe || '5';
    const buttons = this.buildContextualKeyboard(
      trade,
      alertInput.type,
      alertInput.ltp,
      cardVersion,
      decision.action === 'CLEAR',
      attachChart
    );

    // 5. Execute Decision Actions
    if (decision.action === 'CLEAR') {
      // Condition recovered past clear threshold: edit card to show recovery
      if (alertState && alertState.messageId) {
        const clearedText =
          `✅ <b>CONDITION RECOVERED · ${trade.symbol}</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `Risk condition (${alertInput.type}) has stabilized back within safety margins.\n\n` +
          `Current LTP: ${sym}${alertInput.ltp.toFixed(2)} • Time: ${now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        try {
          await this.editMessageCaption(botToken, chatId, alertState.messageId, clearedText, [
            [{ text: '🔄 Refresh Terminal', callback_data: `x:${trade._id}:REF:${cardVersion}:${alertInput.ltp}` }],
          ]);
        } catch {
          await this.editMessageText(botToken, chatId, alertState.messageId, clearedText, [
            [{ text: '🔄 Refresh Terminal', callback_data: `x:${trade._id}:REF:${cardVersion}:${alertInput.ltp}` }],
          ]);
        }
      }

      await AlertState.findOneAndUpdate(
        { userId, tradeId, type: alertInput.type },
        {
          $set: {
            state: 'CLEARED',
            clearedAt: now,
            cardVersion,
          },
        },
        { upsert: true }
      );

      await AlertEvent.create({
        userId,
        tradeId,
        type: alertInput.type,
        severity: alertInput.severity,
        action: 'CLEAR',
        enterCount: alertState?.enterCount || 1,
        sentAt: now,
      });

      return true;
    }

    if (decision.action === 'EDIT_SILENT') {
      // Edit live card in-place; throttle edits to min 10 seconds
      if (alertState && alertState.messageId) {
        const lastEdit = alertState.lastSentAt ? alertState.lastSentAt.getTime() : 0;
        if (now.getTime() - lastEdit >= 10000) {
          try {
            await this.editMessageCaption(botToken, chatId, alertState.messageId, context.cardText, buttons);
          } catch {
            await this.editMessageText(botToken, chatId, alertState.messageId, context.cardText, buttons);
          }
          await AlertState.findByIdAndUpdate(alertState._id, {
            $set: {
              lastSentAt: now,
              cardVersion,
              severity: alertInput.severity,
            },
          });
        }
      }
      return true;
    }

    if (decision.action === 'SEND_NEW') {
      // If a previous message card existed for this trade & type, mark it superseded and strip buttons
      if (alertState && alertState.messageId) {
        try {
          await this.editMessageCaption(
            botToken,
            chatId,
            alertState.messageId,
            `↪ <i>Superseded by updated alert below</i>`,
            []
          );
        } catch {
          try {
            await this.editMessageText(
              botToken,
              chatId,
              alertState.messageId,
              `↪ <i>Superseded by updated alert below</i>`,
              []
            );
          } catch {
            // Swallow any edit error on old message
          }
        }
      }

      // Send new audible Telegram alert (with live chart photo if enabled)
      let sentMsg: any = null;
      if (attachChart) {
        try {
          const photoBuf = await this.generatePositionChart(user, trade, defaultTf);
          if (photoBuf) {
            sentMsg = await this.sendPhoto(botToken, chatId, photoBuf, context.cardText, buttons, !isAudible);
          }
        } catch (photoErr: any) {
          console.warn('[TelegramAlertService] sendPhoto failed in dispatchRiskAlert, falling back to sendMessage:', photoErr.message);
        }
      }
      if (!sentMsg) {
        sentMsg = await this.sendMessage(botToken, chatId, context.cardText, buttons, !isAudible);
      }
      const messageId = sentMsg?.message_id;

      await AlertState.findOneAndUpdate(
        { userId, tradeId, type: alertInput.type },
        {
          $set: {
            state: 'ACTIVE',
            severity: alertInput.severity,
            enterCount: decision.enterCount,
            pingCount: decision.reason === 'REPING' ? (alertState?.pingCount || 0) + 1 : 0,
            firstAt: alertState?.firstAt || now,
            lastSentAt: now,
            chatId: String(chatId),
            messageId,
            cardVersion,
            clearedAt: null,
            snoozedUntil: null,
          },
        },
        { upsert: true }
      );

      await AlertEvent.create({
        userId,
        tradeId,
        type: alertInput.type,
        severity: alertInput.severity,
        action: 'SEND_NEW',
        enterCount: decision.enterCount,
        sentAt: now,
      });

      return true;
    }

    return false;
  }

  /**
   * Builds compact contextual inline buttons (<= 64 bytes callback_data).
   */
  static buildContextualKeyboard(
    trade: any,
    type: AlertType,
    ltp: number,
    cardVersion: number,
    isCleared: boolean = false,
    includeTimeframes: boolean = false
  ): ITelegramInlineButton[][] {
    const tradeId = trade._id.toString();
    const roundLtp = Number(ltp.toFixed(2));

    if (isCleared) {
      return [
        [{ text: '🔄 Refresh Terminal', callback_data: `x:${tradeId}:REF:${cardVersion}:${roundLtp}` }],
      ];
    }

    const tfRow: ITelegramInlineButton[] = [
      { text: '⏱️ 1m', callback_data: `x:${tradeId}:CHART_1:${cardVersion}:${roundLtp}` },
      { text: '⏱️ 5m', callback_data: `x:${tradeId}:CHART_5:${cardVersion}:${roundLtp}` },
      { text: '⏱️ 15m', callback_data: `x:${tradeId}:CHART_15:${cardVersion}:${roundLtp}` },
      { text: '⏱️ 1h', callback_data: `x:${tradeId}:CHART_60:${cardVersion}:${roundLtp}` },
    ];

    const symUpper = String(trade.symbol || 'XAUUSD').toUpperCase().trim();
    const tvTicker =
      symUpper === 'XAUUSD' ? 'OANDA:XAUUSD' :
      symUpper === 'EURUSD' ? 'OANDA:EURUSD' :
      symUpper === 'GBPUSD' ? 'OANDA:GBPUSD' :
      symUpper === 'USDJPY' ? 'OANDA:USDJPY' :
      symUpper === 'NAS100' ? 'OANDA:NAS100USD' :
      symUpper === 'US30' ? 'OANDA:US30USD' :
      symUpper === 'BTCUSD' ? 'BINANCE:BTCUSDT' :
      symUpper === 'ETHUSD' ? 'BINANCE:ETHUSDT' :
      symUpper.includes('BANKNIFTY') ? 'NSE:BANKNIFTY' :
      symUpper.includes('NIFTY') ? 'NSE:NIFTY' :
      `OANDA:${symUpper}`;

    const tvRow: ITelegramInlineButton[] = [
      { text: '📊 Open in TradingView', url: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvTicker)}` },
    ];

    const isLong = trade.direction === 'LONG';
    const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? trade.entryPrice ?? 0);
    let trueBePrice = trade.calculated?.trueBreakevenPrice;
    if (!trueBePrice && entryPrice > 0) {
      try {
        const beRes = resolveTradeTrueBreakevenPrice(trade);
        trueBePrice = beRes.trueBreakevenPrice;
      } catch {
        trueBePrice = entryPrice;
      }
    }
    trueBePrice = trueBePrice || entryPrice;
    const isProfitableSideOfBe = isLong ? ltp > trueBePrice : ltp < trueBePrice;

    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);

    const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
    const pipDiv = isGold ? 0.10 : (trade.exchange === 'FOREX' ? 0.0001 : 1.0);
    const pipsInProfit = entryPrice > 0
      ? (isLong ? (ltp - entryPrice) / pipDiv : (entryPrice - ltp) / pipDiv)
      : 0;

    // Stepped Pip Trailing buttons (🔒 +10p, 🔒 +20p, 🔒 +30p)
    const trailButtons: ITelegramInlineButton[] = [];
    if (pipsInProfit >= 10) {
      trailButtons.push({ text: '🔒 +10p', callback_data: `x:${tradeId}:T10:${cardVersion}:${roundLtp}` });
    }
    if (pipsInProfit >= 20) {
      trailButtons.push({ text: '🔒 +20p', callback_data: `x:${tradeId}:T20:${cardVersion}:${roundLtp}` });
    }
    if (pipsInProfit >= 30) {
      trailButtons.push({ text: '🔒 +30p', callback_data: `x:${tradeId}:T30:${cardVersion}:${roundLtp}` });
    }

    // Fractional scale-outs (🎯 25%, 🎯 50%, 🎯 75%)
    const partialScaleRow: ITelegramInlineButton[] = [
      { text: '🎯 25%', callback_data: `x:${tradeId}:B25:${cardVersion}:${roundLtp}` },
      { text: '🎯 50%', callback_data: `x:${tradeId}:B50:${cardVersion}:${roundLtp}` },
      { text: '🎯 75%', callback_data: `x:${tradeId}:B75:${cardVersion}:${roundLtp}` },
    ];

    if (type === 'STOP_THREAT') {
      const row1: ITelegramInlineButton[] = [
        { text: `🚨 Exit @~${sym}${roundLtp}`, callback_data: `x:${tradeId}:E:${cardVersion}:${roundLtp}` },
      ];
      // Lock BE ONLY if LTP is on the profitable side of true breakeven
      if (isProfitableSideOfBe) {
        row1.push({ text: '🛡️ Lock BE', callback_data: `x:${tradeId}:BE:${cardVersion}:${roundLtp}` });
      }
      return [
        row1,
        ...(isProfitableSideOfBe ? [partialScaleRow] : []),
        ...(trailButtons.length > 0 ? [trailButtons] : []),
        ...(includeTimeframes ? [tfRow, tvRow] : []),
        [
          { text: '💤 Snooze 10m', callback_data: `x:${tradeId}:SZ:${cardVersion}:${roundLtp}` },
          { text: '🔄 Refresh Price & PnL', callback_data: `x:${tradeId}:REF:${cardVersion}:${roundLtp}` },
        ],
      ];
    }

    if (type === 'GIVEBACK') {
      const row2: ITelegramInlineButton[] = [
        { text: '🛡️ Trail to BE', callback_data: `x:${tradeId}:BE:${cardVersion}:${roundLtp}` },
        { text: `🚨 Exit @~${sym}${roundLtp}`, callback_data: `x:${tradeId}:E:${cardVersion}:${roundLtp}` },
      ];
      return [
        partialScaleRow,
        ...(trailButtons.length > 0 ? [trailButtons] : []),
        row2,
        ...(includeTimeframes ? [tfRow, tvRow] : []),
        [
          { text: '💤 Snooze 10m', callback_data: `x:${tradeId}:SZ:${cardVersion}:${roundLtp}` },
          { text: '🔄 Refresh', callback_data: `x:${tradeId}:REF:${cardVersion}:${roundLtp}` },
        ],
      ];
    }

    if (type === 'LADDER') {
      return [
        [
          { text: '🎯 Scale Out T1', callback_data: `x:${tradeId}:L1:${cardVersion}:${roundLtp}` },
          { text: '🛡️ Lock True BE', callback_data: `x:${tradeId}:BE:${cardVersion}:${roundLtp}` },
        ],
        partialScaleRow,
        ...(trailButtons.length > 0 ? [trailButtons] : []),
        ...(includeTimeframes ? [tfRow, tvRow] : []),
        [
          { text: `🚨 Market Exit`, callback_data: `x:${tradeId}:E:${cardVersion}:${roundLtp}` },
          { text: '💤 Snooze 10m', callback_data: `x:${tradeId}:SZ:${cardVersion}:${roundLtp}` },
        ],
      ];
    }

    if (type === 'NAKED_POSITION') {
      return [
        [
          { text: `🚨 Exit Position`, callback_data: `x:${tradeId}:E:${cardVersion}:${roundLtp}` },
          { text: '🔄 Refresh', callback_data: `x:${tradeId}:REF:${cardVersion}:${roundLtp}` },
        ],
        ...(includeTimeframes ? [tfRow, tvRow] : []),
      ];
    }

    // Default / Ladder / Attention buttons
    return [
      [
        { text: `🚨 Market Exit`, callback_data: `x:${tradeId}:E:${cardVersion}:${roundLtp}` },
        ...(isProfitableSideOfBe
          ? [{ text: '🛡️ Lock BE', callback_data: `x:${tradeId}:BE:${cardVersion}:${roundLtp}` }]
          : []),
      ],
      partialScaleRow,
      ...(trailButtons.length > 0 ? [trailButtons] : []),
      ...(includeTimeframes ? [tfRow, tvRow] : []),
      [
        { text: '💤 Snooze 10m', callback_data: `x:${tradeId}:SZ:${cardVersion}:${roundLtp}` },
        { text: '🔄 Refresh', callback_data: `x:${tradeId}:REF:${cardVersion}:${roundLtp}` },
      ],
    ];
  }

  /**
   * Handles incoming Webhook or Long-Polling updates from Telegram (button clicks and commands).
   */
  static async processWebhookUpdate(update: any, knownBotToken?: string): Promise<void> {
    if (!update) return;

    // Deduplicate by update_id via unique index on TelegramUpdateAudit
    if (update.update_id) {
      try {
        await TelegramUpdateAudit.create({
          updateId: update.update_id,
          processedAt: new Date(),
        });
      } catch (err: any) {
        if (err.code === 11000) {
          // Duplicate update_id, discard immediately
          return;
        }
        console.error('[DEBUG processWebhookUpdate error]', err);
        throw err;
      }
    }

    // 1. Handle Inline Button Clicks (callback_query)
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query, knownBotToken);
      return;
    }

    // 2. Handle Text Commands (message)
    if (update.message?.text) {
      await this.handleTextMessage(update.message, knownBotToken);
      return;
    }

    // 3. Handle Voice & Audio Reflections (voice note / audio)
    if (update.message?.voice || update.message?.audio) {
      await this.handleVoiceMessage(update.message, knownBotToken);
      return;
    }
  }

  /**
   * Handles button callback queries with full idempotency, cardVersion matching, and slippage guard.
   */
  private static async handleCallbackQuery(cq: any, knownBotToken?: string): Promise<void> {
    const chatId = cq.message?.chat?.id || cq.from?.id;
    const fromId = cq.from?.id;
    const data: string = cq.data || '';
    const messageId = cq.message?.message_id;

    // a. Resolve user from chatId or fromId
    let user = await User.findOne({
      $or: [
        { 'liveWatcherSettings.telegramChatId': String(chatId) },
        ...(fromId ? [{ 'liveWatcherSettings.telegramChatId': String(fromId) }] : []),
      ],
    });

    // If still not resolved but knownBotToken was provided, find user by bot token
    let botToken: string | undefined = knownBotToken;
    if (!user && knownBotToken) {
      const allUsers = await User.find({
        'liveWatcherSettings.telegramBotToken': { $exists: true, $ne: null },
      });
      for (const u of allUsers) {
        const uToken = safeDecryptSecret(u.liveWatcherSettings?.telegramBotToken);
        if (uToken && uToken === knownBotToken) {
          user = u;
          if (u.liveWatcherSettings && !u.liveWatcherSettings.telegramChatId && chatId) {
            u.liveWatcherSettings.telegramChatId = String(chatId);
            u.liveWatcherSettings.telegramAlertsEnabled = true;
            await u.save();
          }
          break;
        }
      }
    }

    if (!botToken && user) {
      const rawToken = user?.liveWatcherSettings?.telegramBotToken;
      botToken = rawToken ? (safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? undefined : rawToken)) : undefined;
    }

    if (!user) {
      if (botToken) {
        await this.answerCallbackQuery(
          botToken,
          cq.id,
          '⚠️ Chat not linked. Click "Save Execution Settings" in SetupMint to activate.',
          true
        );
      }
      return;
    }

    if (!botToken) return;

    // Phase 4: Clean any pending ephemeral alerts upon user interaction
    await this.cleanPendingEphemeralMessages(chatId);

    // Delete ONLY the most recently attached voice note (within 24h) via inline button (vn_del:<id>)
    if (data.startsWith('vn_del:')) {
      const voiceNoteId = data.slice('vn_del:'.length).trim();
      try {
        const latest = await Attachment.findOne({
          userId: user._id,
          category: 'VOICE_NOTE',
        })
          .sort({ createdAt: -1 })
          .select('_id tradeId createdAt voiceMeta')
          .lean();

        const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
        const createdMs = latest?.createdAt ? new Date(latest.createdAt).getTime() : 0;

        if (!latest || latest._id.toString() !== voiceNoteId || createdMs < cutoffMs) {
          await this.answerCallbackQuery(
            botToken,
            cq.id,
            '⚠️ Only your most recently attached voice note (within 24h) can be deleted from Telegram.',
            true
          );
          return;
        }

        const deleted = await VoiceNoteService.deleteVoiceNote({
          userId: user._id,
          id: voiceNoteId,
        });

        if (!deleted) {
          await this.answerCallbackQuery(botToken, cq.id, 'ℹ️ Voice note was already deleted.', true);
          return;
        }

        await this.answerCallbackQuery(botToken, cq.id, '🗑️ Recent voice note deleted.', false);
        if (messageId) {
          await this.editMessageText(
            botToken,
            chatId,
            messageId,
            '🗑️ <b>Recent Voice Note Deleted</b>\n<i>Removed from Voice Vault &amp; unlinked from trade.</i>',
            []
          );
        }
      } catch (err: any) {
        await this.answerCallbackQuery(
          botToken,
          cq.id,
          `❌ Failed to delete: ${err?.message || 'Unknown error'}`,
          true
        );
      }
      return;
    }

    // Feature #7: Semi-Auto Approval / Countdown-Abort inline button callbacks (sae:exec:<id> | sae:skip:<id> | sae:cancel:<id>)
    if (data.startsWith('sae:')) {
      const [, saeAction, approvalId] = data.split(':');
      const decision =
        saeAction === 'exec' ? 'APPROVE' : saeAction === 'cancel' ? 'CANCEL' : 'SKIP';
      try {
        const { SemiAutoApprovalService } = await import('./semi-auto-approval.service.js');
        const resolved = await SemiAutoApprovalService.resolveApproval({
          userId: user._id.toString(),
          approvalId,
          decision,
        });
        await this.answerCallbackQuery(botToken, cq.id, resolved.message.slice(0, 180));
        const icon = decision === 'APPROVE' ? '✅' : decision === 'CANCEL' ? '✋' : '⏭️';
        await this.sendMessage(
          botToken,
          chatId,
          `${icon} <b>Semi-Auto Action ${decision}</b>\n${resolved.approval.summary}\n<i>${resolved.message}</i>`
        );
      } catch (err: any) {
        await this.answerCallbackQuery(botToken, cq.id, err?.message?.slice(0, 180) || 'Already resolved.', true);
      }
      return;
    }

    // Phase 3: Standardized REST-Style Callback Protocol Router
    // Format: domain:action:entity:payload
    if (
      data.includes(':') &&
      (data.startsWith('exec:') || data.startsWith('pos:') || data.startsWith('nav:') || data.startsWith('cfg:'))
    ) {
      const parts = data.split(':');
      const domain = parts[0];
      const action = parts[1];
      const entity = parts[2];
      const payload = parts.slice(3).join(':');

      if (domain === 'exec' && action === 'market') {
        const subSide = (parts[3] || 'BUY').toUpperCase() as 'BUY' | 'SELL';
        const subVol = parseFloat(parts[4]) || 1.0;
        await this.answerCallbackQuery(botToken, cq.id, `⚡ Executing ${subSide} ${subVol} ${entity} on MT5...`);
        await this.executeTelegramOrder(user, botToken, chatId, entity, subSide, subVol, 35, 70);
        return;
      }

      if (domain === 'pos') {
        if (action === 'close') {
          if (/^\d+$/.test(entity)) {
            const ticket = parseInt(entity, 10);
            return await this.handleCallbackQuery({ ...cq, data: `pos_close:${ticket}` }, knownBotToken);
          } else {
            return await this.handleCallbackQuery({ ...cq, data: `act_close_stack:${entity}` }, knownBotToken);
          }
        }
        if (action === 'harvest') {
          if (payload === 'FREERIDE' || payload === 'freeride') {
            return await this.handleCallbackQuery({ ...cq, data: `harvest_freeride:${entity}` }, knownBotToken);
          }
          const pct = parseInt(payload.replace('PCT_', ''), 10) || 50;
          return await this.handleCallbackQuery({ ...cq, data: `harvest_pct:${entity}:${pct}` }, knownBotToken);
        }
        if (action === 'defense') {
          if (payload === 'TRUE_BE' || payload === 'truebe') {
            return await this.handleCallbackQuery({ ...cq, data: `defense_truebe:${entity}` }, knownBotToken);
          }
          if (payload === 'SLEEP' || payload === 'sleep') {
            return await this.handleCallbackQuery({ ...cq, data: `defense_sleep:${entity}` }, knownBotToken);
          }
          if (payload === 'RUNNER' || payload === 'runner') {
            return await this.handleCallbackQuery({ ...cq, data: `defense_runner:${entity}` }, knownBotToken);
          }
          return await this.handleCallbackQuery({ ...cq, data: `defense_truebe:${entity}` }, knownBotToken);
        }
        if (action === 'flatten') {
          return await this.handleCallbackQuery({ ...cq, data: `act_close_stack:${entity}` }, knownBotToken);
        }
      }

      if (domain === 'nav') {
        if (action === 'open') {
          return await this.handleCallbackQuery({ ...cq, data: `deck:${payload || entity}` }, knownBotToken);
        }
        if (action === 'back') {
          return await this.handleCallbackQuery({ ...cq, data: 'deck:back' }, knownBotToken);
        }
      }

      if (domain === 'cfg') {
        if (action === 'toggle' && entity === 'autoexec') {
          const armed = payload === 'ON';
          return await this.handleCallbackQuery({ ...cq, data: armed ? 'cmd_autoexec_on' : 'cmd_autoexec_off' }, knownBotToken);
        }
      }
    }

    // Fast-path for global commands
    if (data === 'cmd_pnl') {
      await this.answerCallbackQuery(botToken, cq.id, 'Refreshing PnL...');
      await this.handlePnlCommand(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_trades') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading open trades...');
      await this.handleTradesCommand(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_checklist') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading Pre-Trade Checklist...');
      await this.handleChecklistCommand(user, botToken, chatId, []);
      return;
    }
    if (data === 'cmd_help') {
      await this.answerCallbackQuery(botToken, cq.id, 'Opening command guide...');
      await this.sendHelpMessage(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_risk') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading Prop Firm Risk Radar...');
      await this.handleRiskCommand(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_summary' || data.startsWith('cmd_summary:')) {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading Performance Summary...');
      const targetScope = data.includes(':') ? data.split(':')[1] : undefined;
      if (botToken) await this.handleSummaryCommand(user, botToken, chatId, targetScope);
      return;
    }
    if (data === 'cmd_eod_voice' || data.startsWith('cmd_eod_voice:')) {
      const targetDate = data.includes(':') ? data.split(':')[1] : undefined;
      await this.answerCallbackQuery(botToken, cq.id, '🌙 EOD Voice Brief mode armed — send your voice note now!');
      await this.sendEodVoicePromptCard(user, targetDate, botToken, chatId);
      return;
    }
    if (data === 'cmd_coach' || data.startsWith('cmd_coach')) {
      await this.answerCallbackQuery(botToken, cq.id, 'Consulting AI Trading Coach...');
      const isForce = data.includes('_force');
      const parts = data.split('_');
      const dateArg = parts.find((p: string) => /^\d{4}-\d{2}-\d{2}$/.test(p));
      const args = [dateArg || '', ...(isForce ? ['force'] : [])].filter(Boolean);
      if (botToken) await this.handleCoachCommand(user, botToken, chatId, args);
      return;
    }
    if (data === 'cmd_ask' || data.startsWith('cmd_ask_')) {
      await this.answerCallbackQuery(botToken, cq.id, 'Consulting SetupMint Copilot...');
      let q = '';
      if (data === 'cmd_ask_winrate') q = 'What is my win rate and expectancy?';
      else if (data === 'cmd_ask_revenge') q = 'How much did revenge trading cost me?';
      else if (data === 'cmd_ask_strategy') q = 'Which strategy is most profitable?';
      if (botToken) await this.handleAskCommand(user, botToken, chatId, q);
      return;
    }
    if (data === 'cmd_sessions') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading market sessions...');
      await this.handleMarketSessionsCommand(user, botToken, chatId);
      return;
    }
    if (data === 'test_session_alert') {
      await this.answerCallbackQuery(botToken, cq.id, 'Dispatched test session alert!');
      const userTz = user.aiSettings?.userTimezone || 'Asia/Kolkata';
      const london = MarketSessionsService.getSessionById('LONDON_OPEN', new Date(), userTz);
      await this.sendGoldSessionAlert(
        user,
        london.displayName,
        london.description,
        london.keyFocus
      );
      return;
    }
    if (data === 'panic_prompt') {
      await this.answerCallbackQuery(botToken, cq.id, 'Confirm panic exit...');
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>EMERGENCY KILLSWITCH CONFIRMATION</b>\n\nAre you sure you want to market-exit ALL open positions across MT5 and FYERS immediately?`,
        [[{ text: '🛑 YES, CLOSE ALL POSITIONS NOW', callback_data: 'confirm_panic' }]]
      );
      return;
    }
    if (data === 'confirm_panic') {
      await this.answerCallbackQuery(botToken, cq.id, '🚨 Flattening all positions on MT5 & FYERS...', true);
      await this.executePanicExit(user, botToken, chatId, messageId);
      return;
    }
    if (data.startsWith('chart_')) {
      const sym = data.replace('chart_', '').toUpperCase();
      await this.answerCallbackQuery(botToken, cq.id, `⏱️ Checking ${sym} chart...`);
      await this.handleChartCommand(user, botToken, chatId, [sym, '5']);
      return;
    }
    if (data.startsWith('price_')) {
      const sym = data.replace('price_', '').toUpperCase();
      await this.answerCallbackQuery(botToken, cq.id, `🔄 Refreshing ${sym} price...`);
      await this.handlePriceCommand(user, botToken, chatId, sym, messageId);
      return;
    }
    if (data === 'show_trades') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading open trades...');
      await this.handleTradesCommand(user, botToken, chatId);
      return;
    }
    if (data === 'snooze_news_60') {
      await this.answerCallbackQuery(botToken, cq.id, '🔕 News alerts muted for 60m', true);
      if (botToken) await this.handleMuteCommand(user, botToken, chatId, '60');
      return;
    }
    if (data === 'ack_news') {
      await this.answerCallbackQuery(botToken, cq.id, '✅ Acknowledged! Trade safe.', true);
      return;
    }
    if (data === 'checklist_refresh' || data === 'checklist_gate_toggle') {
      if (data === 'checklist_gate_toggle') {
        const currentSettings = PreTradeChecklistService.normalizeSettings(user.preTradeChecklistSettings);
        const nextEnabled = !currentSettings.telegramGateEnabled;
        await User.findByIdAndUpdate(user._id, {
          $set: {
            'preTradeChecklistSettings.telegramGateEnabled': nextEnabled,
          },
        });
        user.preTradeChecklistSettings = { ...currentSettings, telegramGateEnabled: nextEnabled };
        await this.answerCallbackQuery(
          botToken,
          cq.id,
          nextEnabled ? '🔒 Telegram Pre-Execution Checklist Gate ENABLED' : '⚡ Telegram Pre-Execution Checklist Gate OFF'
        );
      } else {
        await this.answerCallbackQuery(botToken, cq.id, '🔄 Re-evaluating live system guards...');
      }
      await this.handleChecklistCommand(user, botToken, chatId, [], messageId);
      return;
    }
    if (data.startsWith('ck_cancel:')) {
      const token = data.replace('ck_cancel:', '');
      TelegramAlertService.pendingChecklistOrders.delete(token);
      await this.answerCallbackQuery(botToken, cq.id, '🛡️ Stand down confirmed — no order sent.');
      if (messageId) {
        await this.editMessageText(
          botToken,
          chatId,
          messageId,
          '🛡️ <b>Pre-Trade Gate — Stood Down</b>\n<i>Discipline preserved. No order was sent to MT5.</i>',
          [[{ text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' }]]
        );
      }
      return;
    }
    if (data.startsWith('ck_exec:')) {
      const token = data.replace('ck_exec:', '');
      const pending = TelegramAlertService.pendingChecklistOrders.get(token);
      if (!pending || pending.userId !== user._id.toString() || pending.expiresAt < Date.now()) {
        TelegramAlertService.pendingChecklistOrders.delete(token);
        await this.answerCallbackQuery(botToken, cq.id, '⏳ Checklist confirmation expired. Re-issue order.', true);
        return;
      }
      TelegramAlertService.pendingChecklistOrders.delete(token);
      await this.answerCallbackQuery(
        botToken,
        cq.id,
        `✅ Checklist verified — queuing ${pending.side} ${pending.volume}L ${pending.symbol}...`
      );
      await Mt5CommandService.queueOpenOrder({
        userId: user._id,
        accountId: pending.accountId,
        symbol: pending.symbol,
        side: pending.side,
        volume: pending.volume,
        orderType: pending.orderType,
        price: pending.price,
        stopLoss: Number(pending.finalSl.toFixed(2)),
        takeProfit: Number(pending.finalTp.toFixed(2)),
        comment: `TG-${pending.symbol}-CK`,
      });
      TelegramAlertService.clearSubmenu(user._id);
      const basePrice = pending.price || pending.ltp;
      const estRisk = pending.isGold
        ? Math.abs(basePrice - pending.finalSl) * 100 * pending.volume
        : Math.abs(basePrice - pending.finalSl) * pending.volume;
      const estReward = Math.abs(pending.finalTp - basePrice) * (pending.isGold ? 100 : 1) * pending.volume;
      const confirmText =
        `✅ <b>CHECKLIST VERIFIED · MT5 ORDER QUEUED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${pending.symbol}\n` +
        `Side     : ${pending.side} (${pending.orderType})\n` +
        `Volume   : ${pending.volume.toFixed(2)} Lots\n` +
        `Est. Fill: $${basePrice.toFixed(2)}\n` +
        `Stop Loss: $${pending.finalSl.toFixed(2)} (-$${estRisk.toFixed(2)})\n` +
        `Target   : $${pending.finalTp.toFixed(2)} (+$${estReward.toFixed(2)})\n` +
        `Account  : ${pending.accountName}\n` +
        `Checklist: VERIFIED ON TELEGRAM\n` +
        `</pre>`;
      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '📊 Open Trades', callback_data: 'cmd_trades' },
          { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
        ],
      ];
      if (messageId) {
        await this.editMessageText(botToken, chatId, messageId, confirmText, buttons);
      } else {
        await this.sendMessage(botToken, chatId, confirmText, buttons);
      }
      return;
    }
    if (data.startsWith('order:')) {
      const parts = data.split(':');
      const [, symbol, side, volumeStr, slPointsStr, tpPointsStr, mode] = parts;
      const volume = parseFloat(volumeStr) || 0.10;
      const slPoints = parseFloat(slPointsStr) || 35;
      const tpPoints = parseFloat(tpPointsStr) || 70;

      if (mode === 'exec' || mode === 'exec_ok') {
        const checklistSettings = PreTradeChecklistService.normalizeSettings(user.preTradeChecklistSettings);
        if (mode === 'exec' && checklistSettings.telegramGateEnabled) {
          const cleanSym = (symbol || 'XAUUSD').toUpperCase();
          const account = await this.resolveMt5Account(user._id);
          const quote = Mt5CommandService.getLiveQuote(cleanSym);
          const ltp = quote?.ltp || 0;
          const isGold = cleanSym.includes('XAU') || cleanSym === 'GOLD';
          const slDist = isGold ? slPoints * 0.1 : slPoints;
          const tpDist = isGold ? tpPoints * 0.1 : tpPoints;
          const finalSl = ltp > 0 ? (side === 'BUY' ? ltp - slDist : ltp + slDist) : undefined;
          const finalTp = ltp > 0 ? (side === 'BUY' ? ltp + tpDist : ltp - tpDist) : undefined;

          const evalRes = await PreTradeChecklistService.evaluate(user._id, {
            accountId: account?._id?.toString(),
            symbol: cleanSym,
            direction: side as any,
            entryPrice: ltp || undefined,
            stopLossPrice: finalSl,
            targetPrice: finalTp,
          });
          const cardHtml =
            PreTradeChecklistService.formatTelegramChecklistHtml(evalRes, {
              symbol: cleanSym,
              side,
              volume,
              ltp,
            }) + `\n\n<i>Confirm all rules above before sending to MT5:</i>`;
          const hasBlocker = evalRes.summary.autoFailCount > 0;
          const execLabel = hasBlocker
            ? `⚠️ Override Gate & ${side} ${cleanSym} (${volume.toFixed(2)}L)`
            : `✅ All Rules Verified — ${side} ${cleanSym} (${volume.toFixed(2)}L)`;
          const gateButtons: ITelegramInlineButton[][] = [
            [
              {
                text: execLabel,
                callback_data: `order:${cleanSym}:${side}:${volume.toFixed(2)}:${slPoints}:${tpPoints}:exec_ok`,
              },
            ],
            [
              { text: '❌ Stand Down / Cancel', callback_data: 'deck:back' },
            ],
          ];
          await this.answerCallbackQuery(botToken, cq.id, '✅ Verify Pre-Trade Checklist before executing');
          await this.sendMessage(botToken, chatId, cardHtml, gateButtons);
          return;
        }

        const userIdStr = user._id ? user._id.toString() : '';
        TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
        await this.answerCallbackQuery(botToken, cq.id, `⚡ Sending ${side} ${volume} ${symbol} to MT5...`);
        await this.executeTelegramOrder(user, botToken, chatId, symbol, side as any, volume, slPoints, tpPoints);
        return;
      }

      // If clicked without explicit ':exec' confirmation, report lot options and prompt deeper
      const cleanSym = (symbol || 'XAUUSD').toUpperCase();
      const targetSide: 'BUY' | 'SELL' = (side || 'BUY').toUpperCase() as any;
      const userIdStr = user._id ? user._id.toString() : '';
      TelegramAlertService.activeCockpitSubmenus.set(userIdStr, {
        menu: 'order_prep',
        symbol: cleanSym,
        side: targetSide,
        expiresAt: Date.now() + 120000,
      });
      await this.answerCallbackQuery(botToken, cq.id, `📊 Sizing & Lot Options for ${targetSide} ${cleanSym}...`);
      const updatedPinned = await this.updatePinnedCockpitMessage(user);
      if (!updatedPinned) {
        await this.handleOrderPrepCommand(user, botToken, chatId, cleanSym, targetSide, messageId);
      }
      return;
    }
    if (data.startsWith('prep_order:')) {
      const parts = data.split(':');
      const [, symbol, side] = parts;
      const cleanSym = (symbol || 'XAUUSD').toUpperCase();
      const targetSide: 'BUY' | 'SELL' = (side || 'BUY').toUpperCase() as any;
      const userIdStr = user._id ? user._id.toString() : '';
      TelegramAlertService.activeCockpitSubmenus.set(userIdStr, {
        menu: 'order_prep',
        symbol: cleanSym,
        side: targetSide,
        expiresAt: Date.now() + 120000,
      });
      await this.answerCallbackQuery(botToken, cq.id, `📊 Sizing & Lot Options for ${targetSide} ${cleanSym}...`);
      const updatedPinned = await this.updatePinnedCockpitMessage(user);
      if (!updatedPinned) {
        await this.handleOrderPrepCommand(user, botToken, chatId, cleanSym, targetSide, messageId);
      }
      return;
    }
    if (data === 'cmd_gold_menu') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading Gold Menu...');
      await this.handleForexOrderCommand(user, botToken, chatId, 'XAUUSD', []);
      return;
    }
    if (data === 'cmd_eth_menu') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading ETH Menu...');
      await this.handleForexOrderCommand(user, botToken, chatId, 'ETHUSD', []);
      return;
    }
    if (data === 'cmd_btc_menu') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading Bitcoin Menu...');
      await this.handleForexOrderCommand(user, botToken, chatId, 'BTCUSD', []);
      return;
    }
    if (data === 'cmd_us30_menu') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading US30 Menu...');
      await this.handleForexOrderCommand(user, botToken, chatId, 'US30', []);
      return;
    }
    if (data === 'cmd_nas_menu') {
      await this.answerCallbackQuery(botToken, cq.id, 'Loading NAS100 Menu...');
      await this.handleForexOrderCommand(user, botToken, chatId, 'NAS100', []);
      return;
    }
    if (data.startsWith('pos_voice_hint:')) {
      await this.answerCallbackQuery(botToken, cq.id, '🎙️ Send a voice note now to attach your debrief to this trade!', true);
      return;
    }
    if (data.startsWith('cancel_alert:')) {
      const alertId = data.split(':')[1];
      await PriceAlert.updateOne({ _id: alertId, userId: user._id }, { $set: { status: 'CANCELLED' } });
      await this.answerCallbackQuery(botToken, cq.id, '❌ Price Alert Cancelled');
      if (messageId) {
        await this.editMessageText(botToken, chatId, messageId, '🗑️ <i>Price alert cancelled.</i>', []);
      }
      return;
    }
    if (data.startsWith('rearm_alert:')) {
      const alertId = data.split(':')[1];
      const old = await PriceAlert.findOne({ _id: alertId, userId: user._id });
      if (old) {
        const quote = Mt5CommandService.getLiveQuote(old.symbol);
        const ltp = quote?.ltp || old.targetPrice;
        const condition = ltp < old.targetPrice ? 'CROSSES_ABOVE' : 'CROSSES_BELOW';
        await PriceAlert.create({
          userId: user._id,
          symbol: old.symbol,
          targetPrice: old.targetPrice,
          initialPrice: ltp,
          condition,
          status: 'ARMED',
        });
        await this.answerCallbackQuery(botToken, cq.id, `🔔 Alert Re-armed for ${old.symbol} @ $${old.targetPrice}`);
        if (messageId) {
          await this.editMessageText(botToken, chatId, messageId, `🔔 <i>Alert Re-armed for ${old.symbol} @ $${old.targetPrice.toFixed(2)} (Current: $${ltp.toFixed(2)})</i>`, []);
        }
      }
      return;
    }
    if (data === 'cmd_close_gold') {
      await this.answerCallbackQuery(botToken, cq.id, 'Closing Gold positions on MT5...');
      await this.handleCloseSymbolPositions(user, botToken, chatId, 'XAUUSD');
      return;
    }
    if (data === 'cmd_close_eth') {
      await this.answerCallbackQuery(botToken, cq.id, 'Closing ETH positions on MT5...');
      await this.handleCloseSymbolPositions(user, botToken, chatId, 'ETHUSD');
      return;
    }
    if (data === 'cmd_lock_be_all') {
      await this.answerCallbackQuery(botToken, cq.id, 'Locking Breakeven on all positions...');
      await this.handleLockBeAll(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_pin_cockpit') {
      await this.answerCallbackQuery(botToken, cq.id, 'Pinning Live Cockpit...');
      await this.handlePinCockpitCommand(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_unpin_cockpit') {
      await this.answerCallbackQuery(botToken, cq.id, 'Unpinning Live Cockpit...');
      await this.handleUnpinCockpitCommand(user, botToken, chatId);
      return;
    }
    if (data === 'cmd_cockpit' || data === 'cmd_refresh_cockpit') {
      await this.answerCallbackQuery(botToken, cq.id, 'Refreshing Cockpit...');
      if (messageId) {
        const isPinned = Boolean(user?.liveWatcherSettings?.telegramPinnedCockpitMessageId);
        const { text, buttons } = await this.buildCockpitPayload(user, isPinned);
        const edited = await this.editMessageText(botToken, chatId, messageId, text, buttons);
        if (edited) return;
      }
      await this.handleCockpitCommand(user, botToken, chatId);
      return;
    }

    // Drilldown Submenu Deck Navigation
    if (data.startsWith('deck:')) {
      const parts = data.split(':');
      const menu = parts[1];
      const sym = parts[2];
      const side = (parts[3] as 'BUY' | 'SELL') || 'BUY';
      const userIdStr = user._id ? user._id.toString() : '';
      if (menu === 'back' || menu === 'main') {
        TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
        await this.answerCallbackQuery(botToken, cq.id, '🔙 Back to Cockpit');
        const updatedPinned = await this.updatePinnedCockpitMessage(user);
        if (!updatedPinned && messageId) {
          await this.handleCockpitCommand(user, botToken, chatId);
        }
      } else {
        TelegramAlertService.activeCockpitSubmenus.set(userIdStr, {
          menu,
          symbol: (sym || 'XAUUSD').toUpperCase(),
          side: (side || 'BUY').toUpperCase() as any,
          expiresAt: Date.now() + 120000,
        });
        const label = menu === 'order_prep'
          ? `📊 Sizing & Lot Options for ${side} ${sym}`
          : (menu === 'harvest' ? '🎯 Profit Harvest' : (menu === 'pyramid' ? '➕ Pyramiding' : (menu === 'defense' ? '🛡️ Defense & Trailing' : '📋 Layers')));
        await this.answerCallbackQuery(botToken, cq.id, `Opening ${label}...`);
        const updatedPinned = await this.updatePinnedCockpitMessage(user);
        if (!updatedPinned && messageId) {
          if (menu === 'order_prep') {
            await this.handleOrderPrepCommand(user, botToken, chatId, (sym || 'XAUUSD').toUpperCase(), (side || 'BUY').toUpperCase() as any, messageId);
          }
        }
      }
      return;
    }

    // Drilldown Submenu Execution Actions
    if (data.startsWith('harvest_') || data.startsWith('pyramid_') || data.startsWith('defense_') || data.startsWith('act_close_')) {
      await this.handleCockpitProAction(user, botToken, chatId, data, cq.id);
      return;
    }

    // Dynamic Position Actions (Triggered directly from active position buttons in pinned cockpit)
    if (data.startsWith('pos_close:')) {
      const ticket = parseInt(data.replace('pos_close:', ''), 10);
      let trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      if (!trade) {
        trade = await Trade.findOne({
          userId: user._id,
          status: 'OPEN',
          $or: [
            { tags: new RegExp(`MT5.*${ticket}`, 'i') },
            { importBatchId: `MT5_${ticket}` },
          ],
        });
      }
      let accountId: string | mongoose.Types.ObjectId | undefined = trade?.accountId;
      if (!accountId) {
        const acc = await TradingAccount.findOne({
          userId: user._id,
          $or: [
            { broker: /elefin/i },
            { name: /elefin/i },
            { 'profile.executionAdapterKey': 'ELEFIN_MT5' },
            { broker: /mt5/i },
          ],
          status: 'ACTIVE',
        });
        accountId = acc?._id || user.defaultAccountScope?.replace('ACCOUNT:', '');
      }
      const openQty = Number((trade?.calculated?.openQuantity && trade.calculated.openQuantity > 0)
        ? trade.calculated.openQuantity
        : (trade?.simpleExecution?.quantity || 1));
      if (ticket > 0 && accountId) {
        await Mt5CommandService.queueClosePosition({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          volume: openQty,
        });
        await this.answerCallbackQuery(botToken, cq.id, `🚨 Market Close queued for MT5 #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_half:')) {
      const ticket = parseInt(data.replace('pos_half:', ''), 10);
      let trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      if (!trade) {
        trade = await Trade.findOne({
          userId: user._id,
          status: 'OPEN',
          $or: [
            { tags: new RegExp(`MT5.*${ticket}`, 'i') },
            { importBatchId: `MT5_${ticket}` },
          ],
        });
      }
      let accountId: string | mongoose.Types.ObjectId | undefined = trade?.accountId;
      if (!accountId) {
        const acc = await TradingAccount.findOne({
          userId: user._id,
          $or: [
            { broker: /elefin/i },
            { name: /elefin/i },
            { 'profile.executionAdapterKey': 'ELEFIN_MT5' },
            { broker: /mt5/i },
          ],
          status: 'ACTIVE',
        });
        accountId = acc?._id || user.defaultAccountScope?.replace('ACCOUNT:', '');
      }
      const openQty = Number((trade?.calculated?.openQuantity && trade.calculated.openQuantity > 0)
        ? trade.calculated.openQuantity
        : (trade?.simpleExecution?.quantity || 0.04));
      const halfQty = Math.max(0.01, Number((openQty / 2).toFixed(2)));
      if (ticket > 0 && accountId) {
        await Mt5CommandService.queueClosePosition({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          volume: halfQty,
        });
        await this.answerCallbackQuery(botToken, cq.id, `🎯 50% partial exit (${halfQty}L) queued for #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_be:')) {
      const ticket = parseInt(data.replace('pos_be:', ''), 10);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      const account = trade?.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const accountId = account?._id || trade?.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
      const entryPrice = Number(trade?.simpleExecution?.entryPrice ?? trade?.calculated?.averageEntryPrice ?? (trade as any)?.entryPrice ?? 0);
      if (ticket > 0 && accountId && entryPrice > 0) {
        await Mt5CommandService.queueModifySl({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          stopLoss: entryPrice,
        });
        if (trade) {
          trade.risk = { ...(trade.risk || {}), currentStopLoss: entryPrice };
          await trade.save().catch(() => {});
        }
        await this.answerCallbackQuery(botToken, cq.id, `🛡️ SL moved to entry ($${entryPrice}) for #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_trail:')) {
      const ticket = parseInt(data.replace('pos_trail:', ''), 10);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      const account = trade?.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const accountId = account?._id || trade?.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
      const entryPrice = Number(trade?.simpleExecution?.entryPrice ?? trade?.calculated?.averageEntryPrice ?? (trade as any)?.entryPrice ?? 0);
      const isLong = trade?.direction === 'LONG';
      const isGold = (trade?.symbol || '').includes('XAU') || trade?.symbol === 'GOLD';
      const stepPts = isGold ? 1.50 : 10.0;
      const trailSl = Number((isLong ? entryPrice + stepPts : entryPrice - stepPts).toFixed(2));
      if (ticket > 0 && accountId && trailSl > 0) {
        await Mt5CommandService.queueModifySl({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          stopLoss: trailSl,
        });
        if (trade) {
          trade.risk = { ...(trade.risk || {}), currentStopLoss: trailSl };
          await trade.save().catch(() => {});
        }
        await this.answerCallbackQuery(botToken, cq.id, `📈 Trailed SL to $${trailSl} for #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_removetp:')) {
      const ticket = parseInt(data.replace('pos_removetp:', ''), 10);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      const account = trade?.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const accountId = account?._id || trade?.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
      const curSl = Number(trade?.risk?.currentStopLoss ?? trade?.risk?.initialStopLoss ?? 0);
      if (ticket > 0 && accountId) {
        await Mt5CommandService.queueModifyTp({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          takeProfit: 0,
          stopLoss: curSl > 0 ? curSl : undefined,
        });
        if (trade) {
          trade.risk = { ...(trade.risk || {}), plannedTarget: undefined };
          if (!trade.tags?.includes('OPEN_RUNNER')) {
            trade.tags = [...(trade.tags || []), 'OPEN_RUNNER'];
          }
          await trade.save().catch(() => {});
        }
        await this.answerCallbackQuery(botToken, cq.id, `🚫 TP Removed! #${ticket} is now running in Open Runner mode.`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_tp:')) {
      const parts = data.split(':');
      const ticket = parseInt(parts[1], 10);
      const newTp = parseFloat(parts[2]);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      const account = trade?.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const accountId = account?._id || trade?.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
      const curSl = Number(trade?.risk?.currentStopLoss ?? trade?.risk?.initialStopLoss ?? 0);
      if (ticket > 0 && accountId && newTp > 0) {
        await Mt5CommandService.queueModifyTp({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          takeProfit: newTp,
          stopLoss: curSl > 0 ? curSl : undefined,
        });
        if (trade) {
          trade.risk = { ...(trade.risk || {}), plannedTarget: newTp };
          if (trade.tags?.includes('OPEN_RUNNER')) {
            trade.tags = trade.tags.filter((t: string) => t !== 'OPEN_RUNNER');
          }
          await trade.save().catch(() => {});
        }
        await this.answerCallbackQuery(botToken, cq.id, `🎯 Take Profit set to $${newTp.toFixed(2)} for #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_sl:')) {
      const parts = data.split(':');
      const ticket = parseInt(parts[1], 10);
      const newSl = parseFloat(parts[2]);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      const account = trade?.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const accountId = account?._id || trade?.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
      const curTp = Number(trade?.risk?.plannedTarget ?? 0);
      if (ticket > 0 && accountId && newSl > 0) {
        await Mt5CommandService.queueModifySl({
          userId: user._id,
          accountId,
          tradeId: trade?._id,
          ticket,
          stopLoss: newSl,
          takeProfit: curTp > 0 ? curTp : undefined,
        });
        if (trade) {
          trade.risk = { ...(trade.risk || {}), currentStopLoss: newSl };
          await trade.save().catch(() => {});
        }
        await this.answerCallbackQuery(botToken, cq.id, `🛡️ SL moved to $${newSl.toFixed(2)} for #${ticket}`, true);
        await this.updatePinnedCockpitMessage(user);
      }
      return;
    }

    if (data.startsWith('pos_add:')) {
      const ticket = parseInt(data.replace('pos_add:', ''), 10);
      const trade = await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${ticket}` });
      if (trade) {
        const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
        const presets = user?.liveWatcherSettings?.telegramForexPresets;
        const defaultLot = isGold ? (presets?.goldDefaultLot ?? 0.04) : (presets?.ethDefaultLot ?? 1.0);
        await this.answerCallbackQuery(botToken, cq.id, `➕ Adding ${defaultLot}L scale-in...`, false);
        await this.executeScaleIn(user, botToken, chatId, trade, defaultLot, ticket);
      }
      return;
    }

    if (data.startsWith('drill_telem:') || data.startsWith('drill_telem_id:')) {
      const isTicket = data.startsWith('drill_telem:');
      const param = data.replace(isTicket ? 'drill_telem:' : 'drill_telem_id:', '');
      const trade = isTicket
        ? await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${param}` }).lean()
        : await Trade.findOne({ _id: param, userId: user._id }).lean();

      if (!trade) {
        await this.answerCallbackQuery(botToken, cq.id, 'Trade record not found or closed.', true);
        return;
      }

      const anyTrade = trade as any;
      const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
      const ticket = Mt5CommandService.extractTicket(trade) || param;
      const mult = anyTrade.contractMultiplier || trade.simpleExecution?.contractMultiplier || 1;
      const qty = Number(anyTrade.quantity || trade.simpleExecution?.quantity || 1);
      const entry = Number(anyTrade.entryPrice || trade.simpleExecution?.entryPrice || trade.calculated?.averageEntryPrice || 0);
      const spreadPts = trade.simpleExecution?.spreadPoints != null ? `${trade.simpleExecution.spreadPoints} pts` : 'N/A';
      const spreadCost = trade.simpleExecution?.spreadCost != null ? `${sym}${trade.simpleExecution.spreadCost}` : 'N/A';
      const comm = trade.simpleExecution?.brokerage != null ? `${sym}${trade.simpleExecution.brokerage}` : `${sym}0.00`;
      const sl = Number(trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? 0);
      const riskPts = sl > 0 && entry > 0 ? Math.abs(entry - sl).toFixed(2) : 'N/A';
      const dollarRisk = trade.risk?.plannedRiskAmount ? `${sym}${Number(trade.risk.plannedRiskAmount).toFixed(2)}` : (sl > 0 ? `${sym}${(Math.abs(entry - sl) * qty * mult).toFixed(2)}` : 'N/A');
      const session = anyTrade.session || anyTrade.tradingSession || 'Standard';

      const telemText =
        `📋 <b>EXECUTION TELEMETRY — #${ticket}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol     : ${trade.symbol}\n` +
        `Direction  : ${trade.direction}\n` +
        `Entry Price: ${sym}${entry.toFixed(entry < 10 ? 4 : 2)}\n` +
        `Volume     : ${qty.toFixed(2)} Lots (${(qty * mult).toLocaleString()} units)\n` +
        `Spread     : ${spreadPts} (${spreadCost})\n` +
        `Commission : ${comm}\n` +
        `Risk Dist  : ${riskPts} pts\n` +
        `Dollar Risk: ${dollarRisk}\n` +
        `Ticket     : #${ticket}\n` +
        `Session    : ${session}\n` +
        `Status     : ACTIVE / LIVE\n` +
        `</pre>\n` +
        `<i>Tap [🔙 Close Telemetry] to dismiss this drilldown.</i>`;

      const dismissButtons = [
        [{ text: '🔙 Close Telemetry', callback_data: `dismiss_msg:${cq.message?.message_id || 0}` }]
      ];

      const sent = await this.sendMessage(botToken, chatId, telemText, dismissButtons);
      if (sent?.message_id) {
        this.scheduleEphemeralMessageCleanup(botToken, chatId, sent.message_id, 45000);
      }
      await this.answerCallbackQuery(botToken, cq.id, '📋 Full Telemetry displayed');
      return;
    }

    if (data.startsWith('drill_ladder:') || data.startsWith('drill_ladder_id:')) {
      const isTicket = data.startsWith('drill_ladder:');
      const param = data.replace(isTicket ? 'drill_ladder:' : 'drill_ladder_id:', '');
      const trade = isTicket
        ? await Trade.findOne({ userId: user._id, status: 'OPEN', tags: `MT5_TICKET_${param}` }).lean()
        : await Trade.findOne({ _id: param, userId: user._id }).lean();

      if (!trade) {
        await this.answerCallbackQuery(botToken, cq.id, 'Trade record not found or closed.', true);
        return;
      }

      const anyTrade = trade as any;
      const settings = user.liveWatcherSettings;
      const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
      const ticket = Mt5CommandService.extractTicket(trade) || param;
      const qty = Number(anyTrade.quantity || trade.simpleExecution?.quantity || 1);
      const entry = Number(anyTrade.entryPrice || trade.simpleExecution?.entryPrice || trade.calculated?.averageEntryPrice || 0);
      const sl = Number(trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? 0);
      const isLong = (trade.direction as string) === 'LONG' || (trade.direction as string) === 'BUY';
      const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
      const riskDist = sl > 0 && entry > 0 ? Math.abs(entry - sl) : (isGold ? 4.0 : 15.0);
      const priceDecimals = isGold ? 2 : (entry < 10 ? 4 : 2);

      const t1R = settings?.t1MultipleR || 2.0;
      const t1ExitRatio = settings?.t1ExitRatio || 0.5;
      const t1Price = Number((isLong ? entry + t1R * riskDist : entry - t1R * riskDist).toFixed(priceDecimals));
      const t1Lots = (qty * t1ExitRatio).toFixed(2);
      const t1Pct = Math.round(t1ExitRatio * 100);
      const t2Enabled = Boolean(settings?.t2Enabled);
      const t2R = settings?.t2MultipleR || 3.0;
      const t2Price = Number((isLong ? entry + t2R * riskDist : entry - t2R * riskDist).toFixed(priceDecimals));
      const isRunner = settings?.isFreeRunner ?? true;
      const gbPeak = settings?.givebackMinPeakR || 1.5;
      const gbPct = settings?.givebackMaxPercent || 35;
      const autoStatus = settings?.defaultAutoExecute ? 'ENABLED (Server Daemon)' : 'MANUAL';

      const ladderText =
        `🎯 <b>LADDER BLUEPRINT — #${ticket}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Target 1   : ${sym}${t1Price} (+${t1R}R)\n` +
        `T1 Exit    : ${t1Lots} Lots (${t1Pct}%)\n` +
        `T1 Action  : ${settings?.t1TrailingAction || 'TRUE_BE_WITH_FEES'}\n` +
        (t2Enabled ? `Target 2   : ${sym}${t2Price} (+${t2R}R)\n` : '') +
        `Runner Mode: ${isRunner ? 'ACTIVE (MT5 TP = 0.0)' : 'DISABLED'}\n` +
        `Giveback SL: Auto-exit at ${gbPct}% drop (Peak ≥ +${gbPeak}R)\n` +
        `Auto-Exec  : ${autoStatus}\n` +
        `</pre>\n` +
        `<i>Tap [🔙 Close Blueprint] to dismiss this drilldown.</i>`;

      const dismissButtons = [
        [{ text: '🔙 Close Blueprint', callback_data: `dismiss_msg:${cq.message?.message_id || 0}` }]
      ];

      const sent = await this.sendMessage(botToken, chatId, ladderText, dismissButtons);
      if (sent?.message_id) {
        this.scheduleEphemeralMessageCleanup(botToken, chatId, sent.message_id, 45000);
      }
      await this.answerCallbackQuery(botToken, cq.id, '🎯 Ladder Blueprint displayed');
      return;
    }

    if (data.startsWith('dismiss_msg:')) {
      if (cq.message?.message_id) {
        await this.deleteMessage(botToken, chatId, cq.message.message_id).catch(() => {});
      }
      await this.answerCallbackQuery(botToken, cq.id, 'Dismissed');
      return;
    }

    if (data === 'cmd_autoexec_on' || data === 'cmd_autoexec_off') {
      const arm = data === 'cmd_autoexec_on';
      if (!user.liveWatcherSettings) (user as any).liveWatcherSettings = {};
      (user.liveWatcherSettings as any).defaultAutoExecute = arm;
      (user.liveWatcherSettings as any).serverSideExecutionEnabled = true;
      await user.save();
      await this.answerCallbackQuery(botToken, cq.id, arm ? '⚡ Auto-Execution Armed for MT5!' : '✋ Auto-Execution Disarmed.');
      await this.handleAutoExecuteToggleCommand(user, botToken, chatId, [arm ? 'on' : 'off']);
      return;
    }

    if (data === 'cmd_close_all') {
      await this.answerCallbackQuery(botToken, cq.id, 'Closing ALL active MT5 positions...');
      const openTrades = await Trade.find({ userId: user._id, status: 'OPEN' });
      let count = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const accountId = t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', '');
        if (ticket && accountId) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: t.calculated?.openQuantity ?? t.simpleExecution?.quantity ?? 1,
          });
          count++;
        }
      }
      await this.sendMessage(botToken, chatId, `🚨 <b>Flatten Dispatched:</b> Queued market exit for <b>${count}</b> active position(s) on MT5.`);
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (data === 'cmd_trail_gold' || data === 'cmd_trail_eth') {
      const sym = data === 'cmd_trail_gold' ? 'XAUUSD' : 'ETHUSD';
      await this.answerCallbackQuery(botToken, cq.id, `Trailing SL on ${sym}...`);
      const openTrades = await Trade.find({
        userId: user._id,
        status: 'OPEN',
        symbol: new RegExp(sym, 'i'),
      });
      let count = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entryPrice = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
        const isLong = t.direction === 'LONG';
        const isGold = sym === 'XAUUSD';
        const stepPts = isGold ? 1.50 : 10.0;
        const trailSl = Number((isLong ? entryPrice + stepPts : entryPrice - stepPts).toFixed(2));
        if (ticket && entryPrice > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId: t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''),
            tradeId: t._id,
            ticket,
            stopLoss: trailSl,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: trailSl };
          await t.save().catch(() => {});
          count++;
        }
      }
      await this.sendMessage(botToken, chatId, `📈 <b>Trailed SL:</b> Updated <b>${count}</b> ${sym} position(s) on MT5.`);
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (data === 'cmd_be_gold' || data === 'cmd_be_eth') {
      const sym = data === 'cmd_be_gold' ? 'XAUUSD' : 'ETHUSD';
      await this.answerCallbackQuery(botToken, cq.id, `Locking BE on ${sym}...`);
      const openTrades = await Trade.find({
        userId: user._id,
        status: 'OPEN',
        symbol: new RegExp(sym, 'i'),
      });
      let count = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entryPrice = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
        if (ticket && entryPrice > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId: t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''),
            tradeId: t._id,
            ticket,
            stopLoss: entryPrice,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: entryPrice };
          await t.save().catch(() => {});
          count++;
        }
      }
      await this.sendMessage(botToken, chatId, `🛡️ <b>Breakeven Locked:</b> Updated <b>${count}</b> ${sym} position(s) on MT5.`);
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (data === 'cmd_half_gold' || data === 'cmd_half_eth') {
      const sym = data === 'cmd_half_gold' ? 'XAUUSD' : 'ETHUSD';
      await this.answerCallbackQuery(botToken, cq.id, `Booking 50% on ${sym}...`);
      const openTrades = await Trade.find({
        userId: user._id,
        status: 'OPEN',
        symbol: new RegExp(sym, 'i'),
      });
      let count = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const openQty = Number(t.simpleExecution?.quantity ?? t.calculated?.openQuantity ?? 1);
        const halfQty = Math.max(0.01, Number((openQty / 2).toFixed(2)));
        if (ticket) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId: t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''),
            tradeId: t._id,
            ticket,
            volume: halfQty,
          });
          count++;
        }
      }
      await this.sendMessage(botToken, chatId, `🎯 <b>Partial Exit:</b> Queued 50% exit for <b>${count}</b> ${sym} position(s) on MT5.`);
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    // Parse structured callback format: x:<tradeId>:<actionCode>:<cardVersion>:<renderLtp>
    if (!data.startsWith('x:')) {
      await this.answerCallbackQuery(botToken, cq.id);
      return;
    }

    const parts = data.split(':');
    const tradeId = parts[1];
    const actionCode = parts[2];
    const cardVersion = parseInt(parts[3] || '1', 10);
    const renderLtp = parseFloat(parts[4] || '0');

    // b. Validate trade belongs to user and is still OPEN with open quantity
    const trade = await Trade.findOne({
      _id: tradeId,
      userId: user._id,
    });

    if (!trade || trade.status !== 'OPEN') {
      await this.answerCallbackQuery(botToken, cq.id, 'Position is already closed or unavailable.', true);
      if (messageId) {
        await this.editMessageText(
          botToken,
          chatId,
          messageId,
          (cq.message?.text || '') + '\n\n<i>Position is already closed.</i>',
          []
        );
      }
      return;
    }

    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);

    // Fast-path: Handle dynamic timeframe switching on live chart snapshot cards
    if (actionCode.startsWith('CHART_')) {
      const tf = actionCode.replace('CHART_', '');
      const tfLabel = tf === '60' ? '1h' : tf === 'D' ? '1D' : `${tf}m`;
      await this.answerCallbackQuery(botToken, cq.id, `⏱️ Generating ${tfLabel} live chart...`);

      try {
        const photoBuf = await this.generatePositionChart(user, trade, tf);
        if (photoBuf) {
          const tAny = trade as any;
          const isForex = trade.exchange === 'FOREX' || (trade.symbol && trade.symbol.includes('XAU'));
          const sym = isForex ? '$' : '₹';
          const pnlVal = Number(tAny.calculated?.floatingNetPnL ?? tAny.floatingNetPnL ?? tAny.calculated?.netPnL ?? 0);
          const pnlSign = pnlVal >= 0 ? '+' : '';
          const ltpVal = renderLtp > 0 ? renderLtp : (tAny.currentLtp || tAny.simpleExecution?.entryPrice || 0);
          const entryVal = Number(tAny.simpleExecution?.entryPrice ?? tAny.calculated?.averageEntryPrice ?? tAny.entryPrice ?? 0);

          const caption =
            `📊 <b>${trade.symbol}</b> (<code>${trade.direction}</code>) — <b>${tfLabel} Snapshot</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `<pre>\n` +
            `Entry    : ${sym}${entryVal.toFixed(2)}  |  LTP: ${sym}${ltpVal.toFixed(2)}\n` +
            `Net PnL  : ${pnlSign}${sym}${pnlVal.toFixed(2)}\n` +
            `StopLoss : ${trade.risk?.currentStopLoss || trade.risk?.initialStopLoss ? `${sym}${trade.risk?.currentStopLoss || trade.risk?.initialStopLoss}` : 'NONE'}\n` +
            `Target   : ${trade.risk?.plannedTarget ? `${sym}${trade.risk?.plannedTarget}` : 'OPEN'}\n` +
            `</pre>`;

          const newButtons = this.buildContextualKeyboard(
            trade,
            'STOP_THREAT',
            ltpVal,
            cardVersion,
            false,
            true // includeTimeframes
          );

          let updated = false;
          if (messageId) {
            try {
              await this.editMessageMedia(botToken, chatId, messageId, photoBuf, caption, newButtons);
              updated = true;
            } catch (mediaErr: any) {
              console.warn('[TelegramAlertService] editMessageMedia notice:', mediaErr.message);
            }
          }
          if (!updated) {
            await this.sendPhoto(botToken, chatId, photoBuf, caption, newButtons);
          }
        }
      } catch (err: any) {
        console.error('[TelegramAlertService] Error generating timeframe chart:', err);
        await this.answerCallbackQuery(botToken, cq.id, '❌ Failed to generate chart snapshot.', true);
      }
      return;
    }

    // Fast-path: Handle instant live price & PnL refresh
    if (actionCode === 'REF') {
      await this.handleRefreshCallback(user, botToken, chatId, messageId, cq, trade, cardVersion, sym);
      return;
    }

    // c. Verify cardVersion against persisted AlertState (prevent stale executions)
    const alertState = await AlertState.findOne({
      userId: user._id,
      tradeId: trade._id,
    }).sort({ updatedAt: -1 });

    if (alertState && alertState.cardVersion !== cardVersion && !actionCode.startsWith('CONF_')) {
      await this.answerCallbackQuery(botToken, cq.id, 'Card outdated, terminal state refreshed.', true);
      // Re-render card with current version
      const latestLtp = renderLtp > 0 ? renderLtp : (trade.calculated?.liveMfeSummary?.peakLtp || trade.simpleExecution?.entryPrice || 0);
      const newButtons = this.buildContextualKeyboard(trade, (alertState.type as AlertType) || 'STOP_THREAT', latestLtp, alertState.cardVersion);
      if (messageId) {
        await this.editMessageText(botToken, chatId, messageId, cq.message?.text || '', newButtons);
      }
      return;
    }

    // d. Idempotency Lock on (tradeId, actionCode) with 15s TTL
    const lockKey = `${tradeId}:${actionCode}`;
    try {
      await TelegramCallbackLock.create({ lockKey, createdAt: new Date() });
    } catch (err: any) {
      if (err.code === 11000) {
        await this.answerCallbackQuery(botToken, cq.id, '⏳ Action already in progress...');
        return;
      }
    }

    // Answer callback query immediately to stop the button spinner
    await this.answerCallbackQuery(botToken, cq.id, 'Processing order on FYERS...');
    const startTime = Date.now();

    try {
      // e. Slippage Guard for Market Exit and Partial Book
      const slippageGuardPct = user.liveWatcherSettings?.slippageGuardPercent ?? 0.5;
      const currentLtp = renderLtp > 0 ? renderLtp : (trade.calculated?.liveMfeSummary?.peakLtp || trade.simpleExecution?.entryPrice || 0);

      if (
        (actionCode === 'E' || actionCode === 'B25' || actionCode === 'B50' || actionCode === 'B75') &&
        renderLtp > 0 &&
        currentLtp > 0
      ) {
        const slippage = Math.abs(currentLtp - renderLtp) / renderLtp * 100;
        if (slippage > slippageGuardPct) {
          // Trigger slippage confirmation step
          const confirmAction = actionCode === 'E' ? 'CONF_E' : `CONF_${actionCode}`;
          const confirmText =
            (cq.message?.text || '') +
            `\n\n⚠️ <b>SLIPPAGE WARNING:</b> Price moved from ${sym}${renderLtp} to ${sym}${currentLtp} (${slippage.toFixed(2)}% > guard ${slippageGuardPct}%). Confirm execution?`;

          await this.editMessageText(botToken, chatId, messageId, confirmText, [
            [
              { text: `⚠️ Confirm Execution @ ${sym}${currentLtp}`, callback_data: `x:${tradeId}:${confirmAction}:${cardVersion}:${currentLtp}` },
              { text: `❌ Cancel`, callback_data: `x:${tradeId}:REF:${cardVersion}:${currentLtp}` },
            ],
          ]);
          return;
        }
      }

      const account = trade.accountId ? await TradingAccount.findById(trade.accountId) : null;
      const isMt5 = Mt5CommandService.isMt5Trade(trade, account);
      const ticket = isMt5 ? Mt5CommandService.extractTicket(trade) : null;

      // f. Execute Action
      if (actionCode === 'E' || actionCode === 'CONF_E') {
        const openQty = trade.calculated?.openQuantity ?? trade.simpleExecution?.quantity ?? 1;
        let res: any = { executedOnBroker: false, tradedPrice: currentLtp };

        if (isMt5 && ticket) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId: (account?._id || trade.accountId)!,
            tradeId: trade._id,
            ticket,
            volume: openQty,
          });
          res = { executedOnBroker: true, tradedPrice: currentLtp, message: `Dispatched to MT5 Bridge (Ticket #${ticket})` };
        } else {
          res = await FyersService.executeBrokerExit(user._id, trade._id.toString(), {
            exitQty: openQty,
            isFullClose: true,
          });
        }

        const brokerLabel = isMt5 ? 'MT5 BRIDGE' : 'FYERS';
        const statusLabel = isMt5 ? `SENT TO MT5 BRIDGE (#${ticket})` : (res.executedOnBroker ? 'FILLED ON EXCHANGE' : 'SIMULATED');
        const updateText =
          (cq.message?.text || cq.message?.caption || '') +
          `\n\n<b>[✅ EXECUTED MARKET EXIT ON ${brokerLabel}]</b>\n` +
          `Order Status: ${statusLabel}\n` +
          `Traded Price: ${sym}${res.tradedPrice || currentLtp} • Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        if (messageId) {
          if (cq.message?.caption !== undefined) {
            await this.editMessageCaption(botToken, chatId, messageId, updateText, []);
          } else {
            await this.editMessageText(botToken, chatId, messageId, updateText, []);
          }
        }

        trade.auditLog.push({
          action: 'TELEGRAM_EXIT',
          timestamp: new Date(),
          details: { text: `Market exit via Telegram button. Traded Price: ${sym}${res.tradedPrice || currentLtp}` },
          changedBy: 'telegram',
        });
        await trade.save();

        if (alertState) {
          alertState.cardVersion += 1;
          alertState.state = 'RESOLVED';
          alertState.resolvedAt = new Date();
          await alertState.save();
        }

        await AlertEvent.create({
          userId: user._id,
          tradeId: trade._id,
          type: (alertState?.type as any) || 'STOP_THREAT',
          severity: alertState?.severity || 2,
          action: 'SEND_NEW',
          actionTaken: 'EXIT',
          latencyMs: Date.now() - startTime,
          sentAt: alertState?.lastSentAt || new Date(),
          actedAt: new Date(),
        });
        return;
      }

      if (actionCode === 'BE') {
        const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? (trade as any).entryPrice ?? 0);
        let trueBePrice = (trade.calculated as any)?.trueBreakevenPrice;
        if (!trueBePrice && entryPrice > 0) {
          try {
            const beRes = resolveTradeTrueBreakevenPrice(trade as any, account as any);
            trueBePrice = beRes.trueBreakevenPrice;
          } catch {
            trueBePrice = entryPrice;
          }
        }
        trueBePrice = Number(Number(trueBePrice || entryPrice).toFixed(4));

        // Safety guard: never send a Breakeven SL on the wrong side of current LTP (would reject or fill immediately as market!)
        const isLongTrade = trade.direction === 'LONG';
        if (currentLtp > 0 && ((isLongTrade && trueBePrice >= currentLtp) || (!isLongTrade && trueBePrice <= currentLtp))) {
          await this.answerCallbackQuery(
            botToken,
            cq.id,
            `⚠️ Cannot lock BE at ${sym}${trueBePrice.toFixed(2)} — current LTP (${sym}${currentLtp.toFixed(2)}) is not on the profitable side of True BE.`,
            true
          );
          return;
        }

        // Preserve risk.initialStopLoss anchoring! Never seed initialStopLoss with a breakeven/profit-lock stop.
        trade.risk = {
          ...(trade.risk || {}),
          currentStopLoss: trueBePrice,
        };

        let brokerResult: any = { executedOnBroker: false };
        if (isMt5 && ticket) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId: (account?._id || trade.accountId)!,
            tradeId: trade._id,
            ticket,
            stopLoss: trueBePrice,
          });
          brokerResult = { executedOnBroker: true, message: `Dispatched to MT5 Bridge (Ticket #${ticket})` };
        } else {
          try {
            brokerResult = await FyersService.executeBrokerStopLoss(user._id, trade._id.toString(), trueBePrice);
          } catch {
            // Broker stop placement fallback
          }
        }

        trade.auditLog.push({
          action: 'TELEGRAM_LOCK_BE',
          timestamp: new Date(),
          details: { text: `Stop moved to true breakeven ${sym}${trueBePrice} via Telegram button` },
          changedBy: 'telegram',
        });
        await trade.save();

        const brokerStatus = isMt5 ? `DISPATCHED TO MT5 BRIDGE (#${ticket})` : (brokerResult.executedOnBroker ? 'UPDATED ON BROKER' : 'STORED');
        const updateText =
          (cq.message?.text || cq.message?.caption || '') +
          `\n\n<b>[🛡️ STOP LOCKED AT TRUE BREAKEVEN]</b>\n` +
          `SL Level: ${sym}${trueBePrice.toFixed(2)} • Status: ${brokerStatus}\n` +
          `Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        if (messageId) {
          if (cq.message?.caption !== undefined) {
            await this.editMessageCaption(botToken, chatId, messageId, updateText, []);
          } else {
            await this.editMessageText(botToken, chatId, messageId, updateText, []);
          }
        }

        if (alertState) {
          alertState.cardVersion += 1;
          await alertState.save();
        }

        await AlertEvent.create({
          userId: user._id,
          tradeId: trade._id,
          type: (alertState?.type as any) || 'STOP_THREAT',
          severity: alertState?.severity || 1,
          action: 'SEND_NEW',
          actionTaken: 'LOCK_BE',
          latencyMs: Date.now() - startTime,
          sentAt: alertState?.lastSentAt || new Date(),
          actedAt: new Date(),
        });
        return;
      }

      // Stepped Pip Trailing for Gold & FX
      if (actionCode === 'T10' || actionCode === 'T20' || actionCode === 'T30') {
        const pips = actionCode === 'T10' ? 10 : actionCode === 'T20' ? 20 : 30;
        const isLong = trade.direction === 'LONG';
        const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? (trade as any).entryPrice ?? 0);
        const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
        const pipValue = isGold ? 0.10 : (trade.exchange === 'FOREX' ? 0.0001 : 1.0);
        const targetSl = Number((isLong ? entryPrice + (pips * pipValue) : entryPrice - (pips * pipValue)).toFixed(2));

        if (isLong && currentLtp > 0 && targetSl >= currentLtp) {
          await this.answerCallbackQuery(botToken, cq.id, `Cannot trail SL (${sym}${targetSl}) above market (${sym}${currentLtp})`, true);
          return;
        }
        if (!isLong && currentLtp > 0 && targetSl <= currentLtp) {
          await this.answerCallbackQuery(botToken, cq.id, `Cannot trail SL (${sym}${targetSl}) below market (${sym}${currentLtp})`, true);
          return;
        }

        // Trailing into profit must only update currentStopLoss, never initialStopLoss.
        trade.risk = {
          ...(trade.risk || {}),
          currentStopLoss: targetSl,
        };

        let brokerStatus = 'STORED';
        if (isMt5 && ticket) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId: (account?._id || trade.accountId)!,
            tradeId: trade._id,
            ticket,
            stopLoss: targetSl,
          });
          brokerStatus = `DISPATCHED TO MT5 (#${ticket})`;
        } else {
          try {
            const fyersRes = await FyersService.executeBrokerStopLoss(user._id, trade._id.toString(), targetSl);
            brokerStatus = fyersRes.executedOnBroker ? 'UPDATED ON BROKER' : 'STORED';
          } catch {
            brokerStatus = 'STORED';
          }
        }

        trade.auditLog.push({
          action: `TELEGRAM_TRAIL_${pips}P`,
          timestamp: new Date(),
          details: { text: `Trailed Stop Loss to +${pips} pips (${sym}${targetSl}) via Telegram button` },
          changedBy: 'telegram',
        });
        await trade.save();

        const updateText =
          (cq.message?.text || cq.message?.caption || '') +
          `\n\n<b>[🔒 STOP LOSS TRAILED TO +${pips} PIPS]</b>\n` +
          `New SL: ${sym}${targetSl.toFixed(2)} • Status: ${brokerStatus}\n` +
          `Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        if (messageId) {
          if (cq.message?.caption !== undefined) {
            await this.editMessageCaption(botToken, chatId, messageId, updateText, []);
          } else {
            await this.editMessageText(botToken, chatId, messageId, updateText, []);
          }
        }

        if (alertState) {
          alertState.cardVersion += 1;
          await alertState.save();
        }

        await AlertEvent.create({
          userId: user._id,
          tradeId: trade._id,
          type: (alertState?.type as any) || 'LADDER',
          severity: 1,
          action: 'SEND_NEW',
          actionTaken: `TRAIL_${pips}P`,
          latencyMs: Date.now() - startTime,
          sentAt: alertState?.lastSentAt || new Date(),
          actedAt: new Date(),
        });
        return;
      }

      // Fractional scale-outs (25%, 50%, 75%)
      if (
        actionCode === 'B25' || actionCode === 'CONF_B25' ||
        actionCode === 'B50' || actionCode === 'CONF_B50' ||
        actionCode === 'B75' || actionCode === 'CONF_B75'
      ) {
        const pct = parseInt(actionCode.replace('CONF_', '').replace('B', ''), 10) || 50;
        const fraction = pct / 100;
        const openQty = trade.calculated?.openQuantity ?? trade.simpleExecution?.quantity ?? (trade as any).quantity ?? 1;

        let closeQty: number;
        if (isMt5) {
          closeQty = Math.max(0.01, Number((openQty * fraction).toFixed(2)));
          if (closeQty > openQty) closeQty = openQty;
        } else {
          closeQty = Math.max(1, Math.floor(openQty * fraction));
          if (closeQty > openQty) closeQty = openQty;
        }

        let res: any = { executedOnBroker: false, tradedPrice: currentLtp };
        if (isMt5 && ticket) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId: (account?._id || trade.accountId)!,
            tradeId: trade._id,
            ticket,
            volume: closeQty,
          });
          res = { executedOnBroker: true, tradedPrice: currentLtp };
        } else {
          res = await FyersService.executeBrokerExit(user._id, trade._id.toString(), {
            exitQty: closeQty,
            isFullClose: closeQty >= openQty,
          });
        }

        const updateText =
          (cq.message?.text || cq.message?.caption || '') +
          `\n\n<b>[🎯 ${pct}% PARTIAL PROFIT BOOKED]</b>\n` +
          `Qty Closed: ${closeQty} • Traded: ${sym}${res.tradedPrice || currentLtp}\n` +
          `Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        if (messageId) {
          if (cq.message?.caption !== undefined) {
            await this.editMessageCaption(botToken, chatId, messageId, updateText, []);
          } else {
            await this.editMessageText(botToken, chatId, messageId, updateText, []);
          }
        }

        trade.auditLog.push({
          action: `TELEGRAM_BOOK_${pct}`,
          timestamp: new Date(),
          details: { text: `Booked ${pct}% partial (${closeQty} qty) via Telegram button` },
          changedBy: 'telegram',
        });
        await trade.save();

        if (alertState) {
          alertState.cardVersion += 1;
          await alertState.save();
        }

        await AlertEvent.create({
          userId: user._id,
          tradeId: trade._id,
          type: (alertState?.type as any) || 'GIVEBACK',
          severity: alertState?.severity || 2,
          action: 'SEND_NEW',
          actionTaken: `BOOK_${pct}`,
          latencyMs: Date.now() - startTime,
          sentAt: alertState?.lastSentAt || new Date(),
          actedAt: new Date(),
        });
        return;
      }

      if (actionCode === 'L1' || actionCode === 'L2') {
        const stepNum = actionCode === 'L1' ? 1 : 2;
        const openQty = trade.calculated?.openQuantity ?? trade.simpleExecution?.quantity ?? 1;
        const rules = (trade.customLadderRules as any) || {};
        const stepRule = stepNum === 1 ? rules.t1 : rules.t2;
        const exitRatio = stepRule?.exitRatio ?? (stepNum === 1 ? 0.5 : 0.25);
        const exitQty = isMt5
          ? Math.max(0.01, Number((openQty * exitRatio).toFixed(2)))
          : Math.max(1, Math.floor(openQty * exitRatio));

        // Determine new trailed stop loss
        let newStopLoss: number | undefined;
        const isLong = trade.direction === 'LONG';
        const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? 0);
        const trueBePrice =
          (trade.calculated as any)?.trueBreakevenPrice ||
          resolveTradeTrueBreakevenPrice(trade as any, account as any).trueBreakevenPrice ||
          entryPrice;
        const initialSl = trade.risk?.initialStopLoss ?? trade.risk?.currentStopLoss ?? 0;
        const riskPoints = Math.abs(entryPrice - initialSl);

        if (stepNum === 1) {
          const trailAction = stepRule?.trailAction || 'TRUE_BE_WITH_FEES';
          if (trailAction === 'TRUE_BE_WITH_FEES') newStopLoss = trueBePrice;
          else if (trailAction === 'NOMINAL_BE') newStopLoss = entryPrice;
          else if (trailAction === 'CUSTOM_POINTS') {
            const pts = stepRule?.trailPoints || 10;
            newStopLoss = isLong ? entryPrice + pts : entryPrice - pts;
          }
        } else if (stepNum === 2) {
          const trailAction = stepRule?.trailAction || 'TRAIL_T1';
          if (trailAction === 'TRAIL_T1') {
            const t1R = rules.t1?.targetR ?? 1.0;
            newStopLoss = isLong ? entryPrice + (riskPoints * t1R) : entryPrice - (riskPoints * t1R);
          } else {
            newStopLoss = trueBePrice;
          }
        }

        let res: any = { executedOnBroker: false, tradedPrice: currentLtp };
        if (isMt5 && ticket) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId: (account?._id || trade.accountId)!,
            tradeId: trade._id,
            ticket,
            volume: exitQty,
          });
          res = { executedOnBroker: true, tradedPrice: currentLtp };
        } else {
          res = await FyersService.executeBrokerExit(user._id, trade._id.toString(), {
            exitQty,
            isFullClose: exitQty >= openQty,
          });
        }

        if (newStopLoss && newStopLoss > 0) {
          trade.risk = {
            ...(trade.risk || {}),
            currentStopLoss: Number(newStopLoss.toFixed(2)),
          };
          if (isMt5 && ticket) {
            await Mt5CommandService.queueModifySl({
              userId: user._id,
              accountId: (account?._id || trade.accountId)!,
              tradeId: trade._id,
              ticket,
              stopLoss: Number(newStopLoss.toFixed(2)),
            });
          } else {
            try {
              await FyersService.executeBrokerStopLoss(user._id, trade._id.toString(), Number(newStopLoss.toFixed(2)));
            } catch {
              // Broker SL placement fallback
            }
          }
        }

        const updateText =
          (cq.message?.text || cq.message?.caption || '') +
          `\n\n<b>[🎯 TARGET T${stepNum} SCALED OUT VIA TELEGRAM]</b>\n` +
          `Qty Closed: ${exitQty} • Traded: ${sym}${res.tradedPrice || currentLtp}\n` +
          `Stop Trailed: ${newStopLoss ? `${sym}${newStopLoss.toFixed(2)}` : 'Unchanged'}\n` +
          `Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

        if (messageId) {
          if (cq.message?.caption !== undefined) {
            await this.editMessageCaption(botToken, chatId, messageId, updateText, []);
          } else {
            await this.editMessageText(botToken, chatId, messageId, updateText, []);
          }
        }

        trade.auditLog.push({
          action: `TELEGRAM_SCALE_OUT_T${stepNum}`,
          timestamp: new Date(),
          details: {
            text: `Executed Target T${stepNum} scale-out (${exitQty} qty) via Telegram button`,
            newStopLoss: newStopLoss ? Number(newStopLoss.toFixed(2)) : undefined,
          },
          changedBy: 'telegram',
        });
        await trade.save();

        if (alertState) {
          alertState.cardVersion += 1;
          await alertState.save();
        }

        await AlertEvent.create({
          userId: user._id,
          tradeId: trade._id,
          type: (alertState?.type as AlertType) || 'LADDER',
          severity: alertState?.severity || 1,
          action: 'SEND_NEW',
          actionTaken: `SCALE_OUT_T${stepNum}`,
          latencyMs: Date.now() - startTime,
          sentAt: alertState?.lastSentAt || new Date(),
          actedAt: new Date(),
        });
        return;
      }

      if (actionCode === 'SZ') {
        const snoozeMinutes = user.liveWatcherSettings?.snoozeDefaultMin || 10;
        const snoozedUntil = new Date(Date.now() + snoozeMinutes * 60 * 1000);

        if (alertState) {
          alertState.state = 'SNOOZED';
          alertState.snoozedUntil = snoozedUntil;
          alertState.cardVersion += 1;
          await alertState.save();
        }

        const updateText =
          (cq.message?.text || '') +
          `\n\n💤 <i>Snoozed until ${snoozedUntil.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST. Will re-arm on severe escalation.</i>`;

        await this.editMessageText(botToken, chatId, messageId, updateText, [
          [{ text: '🔄 Refresh Terminal', callback_data: `x:${tradeId}:REF:${(alertState?.cardVersion || 1)}:${renderLtp}` }],
        ]);

        trade.auditLog.push({
          action: 'TELEGRAM_SNOOZE',
          timestamp: new Date(),
          details: { text: `Alerts snoozed for ${snoozeMinutes}m via Telegram button` },
          changedBy: 'telegram',
        });
        await trade.save();
        return;
      }

      if (actionCode === 'REF') {
        await this.handleRefreshCallback(user, botToken, chatId, messageId, cq, trade, cardVersion, sym);
        return;
      }
    } catch (err: any) {
      console.error('[TelegramAlertService] Action execution failed:', err);
      await this.sendMessage(botToken, chatId, `❌ Action failed: ${err.message}`);
    }
  }

  /**
   * Refreshes an active trade card in-place with latest live LTP, floating PnL, and distance to Stop Loss.
   */
  private static async handleRefreshCallback(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    messageId: number | undefined,
    cq: any,
    trade: any,
    cardVersion: number,
    sym: string
  ): Promise<void> {
    const isMt5 = trade.tags?.includes('MT5') || trade.tags?.includes('ELEFIN') || trade.exchange === 'FOREX';
    const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? trade.entryPrice ?? 0);
    const mult = trade.contractMultiplier || trade.simpleExecution?.contractMultiplier || 1;
    const isLong = trade.direction === 'LONG';

    // 1. Fetch live summary for user's accounts
    let pos: any = null;
    let providerName = isMt5 ? 'MT5 Bridge' : 'Live Feed';
    try {
      const summary = await LiveWatcherService.getLiveWatcherSummary(
        user._id.toString(),
        trade.accountId ? [trade.accountId] : undefined
      );
      if (summary?.provider) providerName = summary.provider;
      if (summary?.positions && summary.positions.length > 0) {
        pos = summary.positions.find(
          (p: any) =>
            p.tradeId === trade._id.toString() ||
            (p.symbol === trade.symbol && p.direction === trade.direction)
        );
      }
    } catch (err: any) {
      console.warn('[handleRefreshCallback] LiveWatcherSummary error:', err.message);
    }

    // 2. Resolve current LTP and PnL
    let curLtp = pos?.currentLtp || 0;
    if (curLtp <= 0) {
      const mt5Quote = Mt5CommandService.getLiveQuote(trade.symbol, trade.accountId?.toString());
      if (mt5Quote && mt5Quote.ltp > 0) {
        curLtp = mt5Quote.ltp;
        providerName = 'MT5 Live';
      } else if (GlobalCfdCandleProvider.isSupportedGlobalSymbol(trade.symbol)) {
        try {
          const gqMap = await GlobalCfdCandleProvider.getLiveQuotes([trade.symbol]);
          const gq = gqMap.get(trade.symbol);
          if (gq && gq.ltp > 0) {
            curLtp = gq.ltp;
            providerName = 'Global Real-Time Feed';
          }
        } catch {
          // Fallback below
        }
      }
    }

    if (curLtp <= 0) {
      curLtp = trade.calculated?.liveMfeSummary?.peakLtp || entryPrice;
    }

    const qty = pos?.quantity ?? trade.calculated?.openQuantity ?? trade.quantity ?? trade.simpleExecution?.quantity ?? 1;
    const netPnL = pos
      ? pos.floatingNetPnL
      : (isLong ? (curLtp - entryPrice) * qty * mult : (entryPrice - curLtp) * qty * mult);
    const pnlSign = netPnL >= 0 ? '+' : '';
    const plannedRisk = trade.risk?.initialStopLoss
      ? Math.abs(entryPrice - trade.risk.initialStopLoss) * qty * mult
      : (trade.risk?.plannedRiskAmount || 0);
    const unR = pos?.unrealizedR ?? (plannedRisk > 0 ? netPnL / plannedRisk : 0);
    const rSign = unR >= 0 ? '+' : '';

    const stopVal = pos?.stopLoss ?? trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? trade.stopLoss;
    const distPts = stopVal && curLtp > 0 ? Math.abs(curLtp - Number(stopVal)).toFixed(1) : null;
    const stopInfo = stopVal ? `${sym}${stopVal}${distPts ? ` (${distPts} pts)` : ''}` : 'NO STOP (NAKED)';
    const beVal = pos?.trueBreakevenPrice ?? (trade.calculated as any)?.trueBreakevenPrice ?? entryPrice;
    const beInfo = `${sym}${Number(beVal).toFixed(2)}`;

    const timeStr = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });

    const refreshText =
      `📊 <b>${trade.symbol}</b> (<code>${trade.direction}</code>) • <b>LIVE UPDATE</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Entry    : ${sym}${entryPrice.toFixed(2)}  |  LTP: ${sym}${curLtp.toFixed(2)}\n` +
      `Net PnL  : ${pnlSign}${sym}${netPnL.toFixed(2)} (${rSign}${unR.toFixed(2)}R)\n` +
      `Quantity : ${qty} ${mult > 1 ? `lots (${qty * mult} units)` : 'units'}\n` +
      `StopLoss : ${stopInfo}\n` +
      `True BE  : ${beInfo}\n` +
      (trade.tradingSession ? `Session  : ${trade.tradingSession}\n` : '') +
      `</pre>\n` +
      `<i>Status: ${providerName} • Updated at ${timeStr} IST</i>`;

    const newButtons = this.buildContextualKeyboard(
      {
        _id: trade._id,
        symbol: trade.symbol,
        direction: trade.direction,
        entryPrice,
        calculated: {
          trueBreakevenPrice: beVal,
          openQuantity: qty,
        },
      },
      'STOP_THREAT',
      curLtp,
      cardVersion + 1,
      false,
      true // includeTimeframes
    );

    if (messageId) {
      if (cq.message?.caption !== undefined) {
        await this.editMessageCaption(botToken, chatId, messageId, refreshText, newButtons);
      } else {
        await this.editMessageText(botToken, chatId, messageId, refreshText, newButtons);
      }
    }

    await this.answerCallbackQuery(
      botToken,
      cq.id,
      `⚡ ${trade.symbol} LTP: ${sym}${curLtp.toFixed(2)} | PnL: ${pnlSign}${sym}${netPnL.toFixed(2)}`,
      false
    );
  }

  /**
   * Handles text commands sent to the Telegram bot.
   */
  private static async handleTextMessage(msg: any, knownBotToken?: string): Promise<void> {
    const chatId = msg.chat?.id;
    const fromId = msg.from?.id;
    const text: string = (msg.text || '').trim();
    const [rawCmd, ...args] = text.split(/\s+/);
    const command = rawCmd.toLowerCase();

    // Check if user is linked
    let user = await User.findOne({
      $or: [
        { 'liveWatcherSettings.telegramChatId': String(chatId) },
        ...(fromId ? [{ 'liveWatcherSettings.telegramChatId': String(fromId) }] : []),
      ],
    });

    let botToken: string | undefined = knownBotToken;
    if (!user && knownBotToken) {
      const candidates = await User.find({
        'liveWatcherSettings.telegramBotToken': { $exists: true, $ne: null },
      });
      for (const cand of candidates) {
        const dec = safeDecryptSecret(cand.liveWatcherSettings?.telegramBotToken);
        if (dec && dec === knownBotToken) {
          user = cand;
          if (cand.liveWatcherSettings && !cand.liveWatcherSettings.telegramChatId && chatId) {
            cand.liveWatcherSettings.telegramChatId = String(chatId);
            cand.liveWatcherSettings.telegramAlertsEnabled = true;
            await cand.save();
          }
          break;
        }
      }
    }

    if (!user) {
      // Respond with unlinked guide
      const fallbackToken = knownBotToken || config.telegramBotToken;
      if (fallbackToken) {
        await this.sendMessage(
          fallbackToken,
          chatId,
          `👋 <b>Welcome to SetupMint Terminal Bot</b>\n\n` +
          `Your Telegram Chat ID is: <code>${chatId}</code>\n\n` +
          `To connect your trading terminal:\n` +
          `1. Open SetupMint in your browser\n` +
          `2. Go to <b>Settings → Telegram &amp; Mobile</b>\n` +
          `3. Paste your Chat ID (<code>${chatId}</code>) and your Bot Token\n` +
          `4. Click <b>Test Link</b> &amp; <b>Save</b>.`
        );
      }
      return;
    }

    if (!botToken) {
      const rawToken = user.liveWatcherSettings?.telegramBotToken;
      botToken = rawToken ? (safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? undefined : rawToken)) : undefined;
    }
    if (!botToken) return;

    switch (command) {
      case '/start':
        await this.sendMessage(
          botToken,
          chatId,
          `🚀 <b>Welcome to SetupMint Terminal, ${user.name || 'Trader'}!</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `Your 2-way trading cockpit is connected. Quick-start actions:\n\n` +
          `📌 <b>/pin</b> — Pin live market prices & floating P&amp;L header (auto-refreshes every 3.5s)\n` +
          `✅ <b>/checklist</b> — Run your 3-layer Pre-Trade Go/No-Go gate before entry\n` +
          `🎙️ <b>/eod</b> — Record an End-of-Day Closing Voice Brief (AI transcribes &amp; fills your journal)\n` +
          `🤖 <b>/ask &lt;question&gt;</b> — Ask SetupMint AI Copilot about your stats, edge, or leaks\n` +
          `⚡ <b>/gold</b>, <b>/eth</b>, <b>/sl</b>, <b>/lockbe</b>, <b>/close</b> — 1-tap trade &amp; risk control\n\n` +
          `<i>💡 Tip: For exact 24/7 live broker quotes &amp; 1-tap MT5 execution, download your pre-configured MT5 Bridge EA in SetupMint → Settings → Broker Connections.</i>`,
          [
            [
              { text: '📌 Pin Live Cockpit', callback_data: 'cmd_pin_cockpit' },
              { text: '✅ Pre-Trade Checklist', callback_data: 'cmd_checklist' },
            ],
            [
              { text: '🎙️ EOD Voice Brief', callback_data: 'cmd_eod_voice' },
              { text: '📖 All Commands', callback_data: 'cmd_help' },
            ],
          ]
        );
        await this.handleCockpitCommand(user, botToken, chatId);
        break;

      case '/help':
        await this.sendHelpMessage(user, botToken, chatId);
        break;

      case '/deletevoice':
      case '/delvoice':
      case '/undovoice': {
        const latest: any = await Attachment.findOne({
          userId: user._id,
          category: 'VOICE_NOTE',
        })
          .sort({ createdAt: -1 })
          .select('_id tradeId createdAt voiceMeta')
          .lean();

        const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
        const createdMs = latest?.createdAt ? new Date(latest.createdAt).getTime() : 0;

        if (!latest || createdMs < cutoffMs) {
          await this.sendMessage(
            botToken,
            chatId,
            'ℹ️ <b>No recent voice note found (within 24h).</b>\n<i>Only your most recently attached voice note can be deleted from Telegram. Manage older voice notes in SetupMint → Voice Vault.</i>'
          );
          break;
        }

        const minsAgo = Math.max(0, Math.round((Date.now() - createdMs) / 60_000));
        const ageStr = minsAgo < 60 ? `${minsAgo}m ago` : `${Math.round(minsAgo / 60)}h ago`;
        const phase = latest.voiceMeta?.recordedPhase || 'VOICE';
        const linkedTrade = latest.tradeId
          ? await Trade.findById(latest.tradeId).select('symbol direction').lean()
          : null;
        const targetLabel = linkedTrade
          ? `${linkedTrade.symbol} (${linkedTrade.direction})`
          : latest.voiceMeta?.preTradeSymbol || 'Daily Voice Vault';

        await VoiceNoteService.deleteVoiceNote({
          userId: user._id,
          id: latest._id.toString(),
        });

        await this.sendMessage(
          botToken,
          chatId,
          `🗑️ <b>Deleted Most Recent Voice Note</b>\n` +
            `📌 <b>Scope:</b> ${targetLabel} · <code>${phase}</code>\n` +
            `⏱️ <b>Recorded:</b> ${ageStr}\n` +
            `<i>Removed from Voice Vault &amp; trade successfully.</i>`
        );
        break;
      }

      case '/checklist':
      case '/checkrules':
      case 'checklist':
        await this.handleChecklistCommand(user, botToken, chatId, args);
        break;

      case '/gold':
      case '/xau':
      case 'gold':
      case 'xau':
        await this.handleForexOrderCommand(user, botToken, chatId, 'XAUUSD', args);
        break;

      case '/eth':
      case '/ethereum':
      case 'eth':
        await this.handleForexOrderCommand(user, botToken, chatId, 'ETHUSD', args);
        break;

      case '/btc':
      case '/bitcoin':
      case 'btc':
        await this.handleForexOrderCommand(user, botToken, chatId, 'BTCUSD', args);
        break;

      case '/us30':
      case '/dow':
      case 'us30':
        await this.handleForexOrderCommand(user, botToken, chatId, 'US30', args);
        break;

      case '/nas':
      case '/nas100':
      case '/ustec':
      case 'nas100':
      case 'nas':
        await this.handleForexOrderCommand(user, botToken, chatId, 'NAS100', args);
        break;

      case '/autoexecute':
      case '/autotrade':
      case '/ladder':
      case 'autoexecute':
      case 'autotrade':
      case 'ladder':
        await this.handleAutoExecuteToggleCommand(user, botToken, chatId, args);
        break;

      case '/add':
      case '/pyramid':
        await this.handlePyramidingCommand(user, botToken, chatId, args);
        break;

      case '/limit':
      case '/buylimit':
      case '/selllimit':
      case '/stoporder':
      case '/buystop':
      case '/sellstop':
        await this.handlePendingOrderCommand(user, botToken, chatId, command, args);
        break;

      case '/trade':
      case '/cockpit':
      case 'trade':
      case 'cockpit':
        await this.handleCockpitCommand(user, botToken, chatId);
        break;

      case '/pin':
      case 'pin':
        await this.handlePinCockpitCommand(user, botToken, chatId);
        break;

      case '/unpin':
      case '/stoppin':
      case 'unpin':
      case 'stoppin':
        await this.handleUnpinCockpitCommand(user, botToken, chatId);
        break;

      case '/close':
      case 'close': {
        const target = (args[0] || '').toLowerCase();
        if (target.includes('gold') || target.includes('xau')) {
          await this.handleCloseSymbolPositions(user, botToken, chatId, 'XAUUSD');
        } else if (target.includes('eth')) {
          await this.handleCloseSymbolPositions(user, botToken, chatId, 'ETHUSD');
        } else {
          await this.sendMessage(
            botToken,
            chatId,
            `🚨 <b>Close Positions</b>\nSelect an asset to exit:`,
            [
              [
                { text: '🚨 Close All Gold', callback_data: 'cmd_close_gold' },
                { text: '🚨 Close All ETH', callback_data: 'cmd_close_eth' },
              ],
              [
                { text: '🛑 Emergency Panic Exit All', callback_data: 'confirm_panic' },
              ],
            ]
          );
        }
        break;
      }

      case '/price':
      case '/quote':
      case 'price':
      case 'quote':
        await this.handlePriceCommand(user, botToken, chatId, args[0]);
        break;

      case '/risk':
      case '/prop':
      case '/drawdown':
        if (args.length > 0) {
          await this.handleRiskCalculatorCommand(user, botToken, chatId, args);
        } else {
          await this.handleRiskCommand(user, botToken, chatId);
        }
        break;

      case '/sl':
      case 'sl':
        await this.handleCustomStopLossCommand(user, botToken, chatId, args, msg);
        break;

      case '/tp':
      case 'tp':
        await this.handleCustomTakeProfitCommand(user, botToken, chatId, args, msg);
        break;

      case '/removetp':
      case 'removetp':
      case '/canceltp':
      case 'canceltp':
        await this.handleRemoveTakeProfitCommand(user, botToken, chatId, args, msg);
        break;

      case '/pnl':
        await this.handlePnlCommand(user, botToken, chatId, args[0]);
        break;

      case '/trades':
        await this.handleTradesCommand(user, botToken, chatId, args[0]);
        break;

      case '/chart':
        await this.handleChartCommand(user, botToken, chatId, args);
        break;

      case '/summary':
        await this.handleSummaryCommand(user, botToken, chatId, args[0]);
        break;

      case '/eod':
      case '/eodvoice':
      case '/eodbrief':
      case 'eod':
        await this.sendEodVoicePromptCard(user, args[0], botToken, chatId);
        break;

      case '/pre':
      case '/prevoice':
      case '/prethesis':
        await this.sendPreTradeVoicePromptCard(user, args[0], botToken, chatId);
        break;

      case '/coach':
      case '/debrief':
      case 'coach':
      case 'debrief':
        await this.handleCoachCommand(user, botToken, chatId, args);
        break;

      case '/ask':
      case '/copilot':
      case 'ask':
      case 'copilot':
        await this.handleAskCommand(user, botToken, chatId, args.join(' '));
        break;

      case '/check':
      case '/pretrade':
      case 'check':
      case 'pretrade':
        await this.handlePreTradeCheckCommand(user, botToken, chatId, args);
        break;

      case '/edge':
      case '/leaks':
      case '/edgemining':
      case 'edge':
      case 'leaks':
        await this.handleEdgeMiningCommand(user, botToken, chatId);
        break;

      case '/lockbe':
      case '/be':
      case 'lockbe':
      case 'be':
      case 'breakeven':
      case '/breakeven':
        await this.handleLockAllBreakeven(user, botToken, chatId);
        break;

      case '/news':
      case '/goldnews':
        await this.handleGoldNewsCommand(user, botToken, chatId);
        break;

      case '/sessions':
      case '/session':
      case '/marketsessions':
      case '/market':
        await this.handleMarketSessionsCommand(user, botToken, chatId);
        break;

      case '/newsremind':
        await this.handleNewsRemindCommand(user, botToken, chatId, args);
        break;

      case '/alert':
      case '/pricealert':
      case 'alert':
        await this.handleSetPriceAlertCommand(user, botToken, chatId, args);
        break;

      case '/alerts':
      case '/pricealerts':
        await this.handleAlertsListCommand(user, botToken, chatId, args[0]);
        break;

      case '/snooze':
        await this.handleGlobalSnoozeCommand(user, botToken, chatId);
        break;

      case '/mute':
        await this.handleMuteCommand(user, botToken, chatId, args[0]);
        break;

      case '/panic':
      case '/killswitch':
        await this.sendMessage(
          botToken,
          chatId,
          `⚠️ <b>EMERGENCY KILLSWITCH REQUESTED</b>\n\nDo you want to immediately market-exit ALL open positions across MT5 and FYERS?`,
          [[{ text: '🛑 YES, CLOSE ALL POSITIONS NOW', callback_data: 'confirm_panic' }]]
        );
        break;

      case '/lock':
      case 'lock': {
        await User.findByIdAndUpdate(user._id, {
          $set: { 'liveWatcherSettings.restrictTelegramTradeExecution': true },
        });
        await this.sendMessage(
          botToken,
          chatId,
          `🔒 <b>TELEGRAM TRADE EXECUTION IS NOW LOCKED</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `New trade placement from Telegram is restricted to protect against impulsive entries.\n\n` +
          `• Existing open positions can still be defended and closed.\n` +
          `• Send <code>/unlock</code> or toggle in SetupMint Settings when ready to trade again.`
        );
        break;
      }

      case '/unlock':
      case 'unlock': {
        await User.findByIdAndUpdate(user._id, {
          $set: { 'liveWatcherSettings.restrictTelegramTradeExecution': false },
        });
        if (user?.liveWatcherSettings) {
          user.liveWatcherSettings.restrictTelegramTradeExecution = false;
        }
        await this.sendMessage(
          botToken,
          chatId,
          `🔓 <b>TELEGRAM TRADE EXECUTION IS NOW UNLOCKED</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `You can now execute market orders and lot sizing presets directly from Telegram.`
        );
        break;
      }

      case '/guardrails':
      case 'guardrails': {
        const sub = (args[0] || '').toLowerCase();
        let newState: boolean;
        if (sub === 'off' || sub === 'disable' || sub === 'bypass' || sub === '0') {
          newState = false;
        } else if (sub === 'on' || sub === 'enable' || sub === '1') {
          newState = true;
        } else {
          const current = user?.liveWatcherSettings?.enforceTelegramOrderGuardrails ?? true;
          newState = !current;
        }

        await User.findByIdAndUpdate(user._id, {
          $set: { 'liveWatcherSettings.enforceTelegramOrderGuardrails': newState },
        });
        if (user?.liveWatcherSettings) {
          user.liveWatcherSettings.enforceTelegramOrderGuardrails = newState;
        }

        if (newState) {
          await this.sendMessage(
            botToken,
            chatId,
            `🛡️ <b>TELEGRAM ORDER GUARDRAILS ENFORCED</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `Pre-trade discipline guardrails (max open positions, risk per trade, stale quotes, revenge cooldowns) are now active.\n\n` +
            `• Send <code>/guardrails off</code> or toggle in SetupMint Settings to bypass.`
          );
        } else {
          await this.sendMessage(
            botToken,
            chatId,
            `⚡ <b>TELEGRAM ORDER GUARDRAILS BYPASSED</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `Pre-trade discipline guardrails are now <b>OPTIONAL / BYPASSED</b> for Telegram execution.\n\n` +
            `• 1-tap orders execute directly without being blocked by limits or cooldowns.\n` +
            `• Send <code>/guardrails on</code> or toggle in SetupMint Settings to re-enable.`
          );
        }
        break;
      }

      case '/adaptive':
      case 'adaptive': {
        const sub = (args[0] || '').toLowerCase();
        let newState: boolean;
        if (sub === 'off' || sub === 'disable' || sub === 'bypass' || sub === '0') {
          newState = false;
        } else if (sub === 'on' || sub === 'enable' || sub === '1') {
          newState = true;
        } else {
          const current = user?.liveWatcherSettings?.enforceAdaptiveDayRiskGuardrails ?? true;
          newState = !current;
        }

        await User.findByIdAndUpdate(user._id, {
          $set: { 'liveWatcherSettings.enforceAdaptiveDayRiskGuardrails': newState },
        });
        if (user?.liveWatcherSettings) {
          user.liveWatcherSettings.enforceAdaptiveDayRiskGuardrails = newState;
        }

        if (newState) {
          await this.sendMessage(
            botToken,
            chatId,
            `📈 <b>ADAPTIVE DAY-RISK BLOCKING ENFORCED</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `Dynamic daily trade limits, daily loss thresholds, and defensive mode lot caps are active.\n\n` +
            `• Send <code>/adaptive off</code> or toggle in SetupMint Settings to disable.`
          );
        } else {
          await this.sendMessage(
            botToken,
            chatId,
            `⚡ <b>ADAPTIVE DAY-RISK BLOCKING DISABLED</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `Dynamic trade limits, daily loss thresholds, and defensive lot caps will <b>NOT block</b> Telegram trade execution.\n\n` +
            `• Sizing recommendations and day regime telemetry remain active.\n` +
            `• Send <code>/adaptive on</code> or toggle in SetupMint Settings to re-enable.`
          );
        }
        break;
      }

      default: {
        // Check if user sent a bare numeric price (e.g. "4005.50" or "$4005.5") or replied to an alert
        const numericCandidate = text.replace('$', '').replace('₹', '').trim();
        if (/^\d+(\.\d+)?$/.test(numericCandidate)) {
          const numVal = parseFloat(numericCandidate);
          if (numVal > 0) {
            await this.handleCustomStopLossCommand(user, botToken, chatId, [numericCandidate], msg);
            return;
          }
        }

        // Conversational AI Copilot Fallback:
        // Route natural language queries, questions, or trading questions to SetupMint AI Copilot
        const isConversational =
          text.includes('?') ||
          text.split(/\s+/).length >= 2 ||
          /^(how|what|why|when|who|where|is|can|could|would|should|tell|explain|analyze|review|check|show|do|will|give|status|help|pnl|profit|loss|win|edge|leak|streak|drawdown|risk|mistake)/i.test(
            text
          );

        if (isConversational) {
          await this.handleAskCommand(user, botToken, chatId, text);
          return;
        }

        await this.sendMessage(
          botToken,
          chatId,
          `❓ Unknown command: <code>${command}</code>. Type <b>/help</b> for available commands.`
        );
      }
    }
  }

  /**
   * Handles incoming voice notes and audio messages sent to the Telegram bot.
   * Downloads the audio from Telegram servers, stores it in Cloudflare R2,
   * creates an Attachment, links it to the appropriate trade, and replies with confirmation.
   */
  private static async handleVoiceMessage(msg: any, knownBotToken?: string): Promise<void> {
    const chatId = msg.chat?.id;
    const fromId = msg.from?.id;
    const voice = msg.voice || msg.audio;
    if (!voice || !voice.file_id) return;

    // 1. Resolve user from chatId or fromId
    let user = await User.findOne({
      $or: [
        { 'liveWatcherSettings.telegramChatId': String(chatId) },
        ...(fromId ? [{ 'liveWatcherSettings.telegramChatId': String(fromId) }] : []),
      ],
    });

    let botToken: string | undefined = knownBotToken;
    if (!user && knownBotToken) {
      const candidates = await User.find({
        'liveWatcherSettings.telegramBotToken': { $exists: true, $ne: null },
      });
      for (const cand of candidates) {
        const dec = safeDecryptSecret(cand.liveWatcherSettings?.telegramBotToken);
        if (dec && dec === knownBotToken) {
          user = cand;
          if (cand.liveWatcherSettings && !cand.liveWatcherSettings.telegramChatId && chatId) {
            cand.liveWatcherSettings.telegramChatId = String(chatId);
            cand.liveWatcherSettings.telegramAlertsEnabled = true;
            await cand.save();
          }
          break;
        }
      }
    }

    if (!user) {
      const fallbackToken = knownBotToken || config.telegramBotToken;
      if (fallbackToken) {
        await this.sendMessage(
          fallbackToken,
          chatId,
          `👋 <b>SetupMint Terminal Bot</b>\n\n` +
          `Your Telegram Chat ID is: <code>${chatId}</code>\n\n` +
          `Please configure your Chat ID in SetupMint Settings to record trade voice reflections.`
        );
      }
      return;
    }

    if (!botToken) {
      const rawToken = user.liveWatcherSettings?.telegramBotToken;
      botToken = rawToken ? (safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? undefined : rawToken)) : undefined;
    }
    if (!botToken) return;

    try {
      // 1b. Check if voice note or audio comes with a command caption or transcription
      // Skip phase-tagging captions (/pre, /mid, /during, /post, /after, /eod) so they tag the voice note instead of firing a duplicate prompt card
      const voiceText = (msg.caption || msg.voice?.transcript || msg.voice?.transcription || '').trim();
      if (voiceText) {
        const lower = voiceText.toLowerCase();
        const isVoicePhaseCommandCaption = /^\/?(pre|prevoice|prethesis|pre-trade|mid|during|in-trade|post|after|post-trade|eod|eodvoice|eodbrief)(\s|$)/i.test(
          lower
        );
        if (
          !isVoicePhaseCommandCaption &&
          (lower.startsWith('/') ||
            lower.includes('buy') ||
            lower.includes('sell') ||
            lower.includes('close') ||
            lower.includes('flatten') ||
            lower.includes('lock') ||
            lower.includes('trail') ||
            lower.includes('limit') ||
            lower.includes('pyramid'))
        ) {
          await this.handleTextMessage({ ...msg, text: voiceText }, knownBotToken);
        }
      }

      // 2. Check EOD Voice Brief Intent FIRST (prevents hijacking an EOD closing audio journal onto the last single trade)
      const replyMsg = msg.reply_to_message;
      const captionLower = String(msg.caption || '').trim().toLowerCase();
      const replyText = String(replyMsg?.text || '');
      const replyButtons = replyMsg?.reply_markup?.inline_keyboard || [];
      const replyHasEodButton = replyButtons.some((row: any[]) =>
        row.some((b: any) => String(b?.callback_data || '').startsWith('cmd_eod_voice'))
      );
      const replyHasTradeRef = Boolean(
        replyMsg &&
          !replyHasEodButton &&
          (replyButtons.some((row: any[]) =>
            row.some((b: any) => String(b?.callback_data || '').startsWith('x:'))
          ) ||
            /[0-9a-fA-F]{24}/.test(replyText))
      );
      const isReplyToEodPrompt =
        replyHasEodButton ||
        /End-of-Day Voice Brief|EOD Voice Brief|End-of-Day AI Coach Debrief/i.test(replyText);

      const pendingEod = this.pendingEodVoiceByChatId.get(String(chatId));
      const isMemArmedEod = Boolean(pendingEod && pendingEod.expiresAt > Date.now());
      const dbArmedUntil = user?.aiSettings?.eodVoiceArmedUntil
        ? new Date(user.aiSettings.eodVoiceArmedUntil).getTime()
        : 0;
      const isDbArmedEod = Number.isFinite(dbArmedUntil) && dbArmedUntil > Date.now();
      const isArmedEod = !replyHasTradeRef && (isMemArmedEod || isDbArmedEod);

      const isCaptionEod =
        captionLower === 'eod' ||
        captionLower.startsWith('/eod') ||
        captionLower.includes('#eod') ||
        captionLower.includes('eod brief') ||
        captionLower.includes('daily brief') ||
        captionLower.includes('closing brief');

      const isEodBriefIntent = isReplyToEodPrompt || isArmedEod || isCaptionEod;

      // 2a. Check Pre-Trade / In-Trade / Post-Trade Voice Phase Intent
      // Note: allow armed /pre even when swipe-replying to a specific open trade card so traders can target a particular open trade!
      const isReplyToPrePrompt = /Pre-Trade Voice Thesis Armed/i.test(replyText);
      const pendingPre = this.pendingPreTradeVoiceByChatId.get(String(chatId));
      const isMemArmedPre = Boolean(pendingPre && pendingPre.expiresAt > Date.now());
      const dbPreArmedUntil = user?.aiSettings?.preTradeVoiceArmedUntil
        ? new Date(user.aiSettings.preTradeVoiceArmedUntil).getTime()
        : 0;
      const isDbArmedPre = Number.isFinite(dbPreArmedUntil) && dbPreArmedUntil > Date.now();
      const isArmedPre = !isEodBriefIntent && (isMemArmedPre || isDbArmedPre);
      const isCaptionPre =
        !isEodBriefIntent &&
        (captionLower === 'pre' ||
          captionLower === 'before' ||
          captionLower.startsWith('/pre') ||
          captionLower.includes('#pre') ||
          captionLower.includes('pre-trade') ||
          captionLower.includes('before trade'));
      const isCaptionMid =
        !isEodBriefIntent &&
        !isCaptionPre &&
        (captionLower === 'mid' ||
          captionLower === 'during' ||
          captionLower.startsWith('/mid') ||
          captionLower.startsWith('/during') ||
          captionLower.includes('#mid') ||
          captionLower.includes('#during') ||
          captionLower.includes('in-trade') ||
          captionLower.includes('mid-trade'));
      const isCaptionPost =
        !isEodBriefIntent &&
        !isCaptionPre &&
        !isCaptionMid &&
        (captionLower === 'post' ||
          captionLower === 'after' ||
          captionLower === 'end' ||
          captionLower.startsWith('/post') ||
          captionLower.startsWith('/after') ||
          captionLower.includes('#post') ||
          captionLower.includes('#after') ||
          captionLower.includes('post-trade') ||
          captionLower.includes('after trade'));

      const isPreTradeIntent = !isEodBriefIntent && (isReplyToPrePrompt || isArmedPre || isCaptionPre);
      let preTradeSymbol: string | undefined = undefined;
      if (isPreTradeIntent) {
        const symInReply = replyText.match(/Target Symbol:\s*([A-Z0-9._-]+)/i)?.[1];
        const symInCaption = String(msg.caption || '').match(/^\/?pre(?:-trade)?\s+([A-Za-z0-9._-]{2,20})\b/i)?.[1];
        const rawSym =
          symInCaption ||
          symInReply ||
          (isMemArmedPre ? pendingPre?.symbol : undefined) ||
          (isDbArmedPre ? user?.aiSettings?.preTradeVoiceArmedSymbol : undefined);
        preTradeSymbol = rawSym ? rawSym.trim().toUpperCase() : undefined;
      }

      let eodDateStr: string | undefined = undefined;
      if (isEodBriefIntent) {
        const dateInReply = replyText.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
        eodDateStr =
          dateInReply ||
          (isMemArmedEod ? pendingEod?.date : undefined) ||
          (isDbArmedEod ? user?.aiSettings?.eodVoiceArmedDate : undefined) ||
          new Date().toISOString().slice(0, 10);
      }

      // 2b. Resolve Target Trade (SKIPPED for End-of-Day Closing Briefs)
      let targetTrade: any = null;

      if (!isEodBriefIntent) {
        // Method A: Check if this voice note is a direct reply to a trade alert (works for PRE_TRADE, IN_TRADE, POST_TRADE)
        if (replyMsg) {
          // Inspect inline button callback_data: x:<tradeId>:<action>
          const inlineKeyboard = replyMsg.reply_markup?.inline_keyboard || [];
          for (const row of inlineKeyboard) {
            for (const btn of row) {
              const cb: string = btn.callback_data || '';
              if (cb.startsWith('x:')) {
                const parts = cb.split(':');
                const tId = parts[1];
                if (tId && mongoose.isValidObjectId(tId)) {
                  targetTrade = await Trade.findOne({ _id: tId, userId: user._id });
                  if (targetTrade) break;
                }
              }
            }
            if (targetTrade) break;
          }

          // If not in buttons, check reply text for 24-character ObjectId
          if (!targetTrade && replyMsg.text) {
            const matchId = replyMsg.text.match(/[0-9a-fA-F]{24}/);
            if (matchId && matchId[0]) {
              targetTrade = await Trade.findOne({ _id: matchId[0], userId: user._id });
            }
          }
        }

        if (isPreTradeIntent) {
          // For /pre while already in an OPEN trade:
          // - If a specific symbol was requested (e.g. /pre XAUUSD), attach ONLY if an OPEN trade matches that symbol (otherwise queue for upcoming trade).
          // - If no symbol was requested (plain /pre), attach directly to the currently OPEN trade if one exists (otherwise queue for next trade).
          if (!targetTrade) {
            const openTrades = await Trade.find({ userId: user._id, status: 'OPEN' })
              .sort({ entryTime: -1 })
              .limit(10);
            if (preTradeSymbol) {
              const normTarget = preTradeSymbol.replace(/[^A-Z0-9]/g, '');
              targetTrade =
                openTrades.find((t: any) => {
                  const s1 = String(t.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                  const s2 = String(t.underlying || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                  return (
                    (s1 && (s1 === normTarget || s1.includes(normTarget) || normTarget.includes(s1))) ||
                    (s2 && (s2 === normTarget || s2.includes(normTarget) || normTarget.includes(s2)))
                  );
                }) || null;
            } else if (openTrades.length > 0) {
              targetTrade = openTrades[0];
            }
          }
        } else {
          // Method B: If not a reply, look for currently active OPEN trade
          if (!targetTrade) {
            targetTrade = await Trade.findOne({ userId: user._id, status: 'OPEN' }).sort({ entryTime: -1 });
          }

          // Method C: If no OPEN trade, look for trade closed within last 4 hours
          if (!targetTrade) {
            const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);
            targetTrade = await Trade.findOne({
              userId: user._id,
              status: 'CLOSED',
              exitTime: { $gte: fourHoursAgo },
            }).sort({ exitTime: -1 });
          }

          // Method D: Fallback to the latest trade overall
          if (!targetTrade) {
            targetTrade = await Trade.findOne({ userId: user._id }).sort({ exitTime: -1, entryTime: -1 });
          }
        }
      }

      // 3. Download the audio file from Telegram Bot API (for BOTH trade-linked and standalone daily voice notes)
      const fileId = voice.file_id;
      const getFileRes = await fetch(
        `${this.TELEGRAM_API_BASE}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`
      );
      const getFileJson = (await getFileRes.json()) as any;
      if (!getFileJson.ok || !getFileJson.result?.file_path) {
        throw new Error(getFileJson.description || 'Failed to retrieve voice file path from Telegram');
      }

      const filePath = getFileJson.result.file_path;
      const fileDownloadUrl = `https://api.telegram.org/file/bot${botToken}/${filePath}`;
      const audioRes = await fetch(fileDownloadUrl);
      if (!audioRes.ok) {
        throw new Error(`Failed to download audio from Telegram: HTTP ${audioRes.status}`);
      }
      const audioBuffer = Buffer.from(await audioRes.arrayBuffer());

      // 4. Validate file size (max configured MB)
      const maxBytes = (config.maxFileSizeMb || 10) * 1024 * 1024;
      if (audioBuffer.length > maxBytes) {
        await this.sendMessage(
          botToken,
          chatId,
          `⚠️ Voice reflection exceeds maximum size of ${config.maxFileSizeMb}MB.`
        );
        return;
      }

      // 5. Persist via unified VoiceNoteService (Cloudflare R2 + Attachment(category='VOICE_NOTE') + voiceMeta + Trade.voiceNoteCount + AI transcription)
      const ext = path.extname(filePath) || (msg.voice ? '.oga' : '.mp3');
      const mimeType = voice.mime_type || (ext === '.oga' ? 'audio/ogg' : 'audio/mpeg');
      const duration = voice.duration || 0;
      const durationText = duration > 0 ? `${duration}s` : 'Audio';

      const resolvedPhase = isEodBriefIntent
        ? 'EOD_BRIEF'
        : isPreTradeIntent
        ? 'PRE_TRADE'
        : isCaptionMid
        ? 'IN_TRADE'
        : isCaptionPost
        ? 'POST_TRADE'
        : targetTrade
        ? targetTrade.status === 'OPEN'
          ? 'IN_TRADE'
          : 'POST_TRADE'
        : 'DAILY';

      const createdVoiceNote = await VoiceNoteService.createVoiceNote({
        userId: user._id,
        audioBuffer,
        mimeType,
        originalName: `${isEodBriefIntent ? 'eod-voice-brief' : isPreTradeIntent ? 'pre-trade-voice' : 'voice-reflection'}-${Date.now()}${ext}`,
        durationSeconds: duration,
        source: 'TELEGRAM',
        recordedPhase: resolvedPhase,
        tradeId: isEodBriefIntent ? undefined : targetTrade?._id,
        accountId: isEodBriefIntent ? undefined : targetTrade?.accountId,
        journalDate: eodDateStr,
        title: isPreTradeIntent
          ? targetTrade
            ? `Before Trade — ${targetTrade.symbol}`
            : preTradeSymbol
            ? `Pre-Trade Thesis — ${preTradeSymbol}`
            : 'Pre-Trade Thesis'
          : undefined,
        tags: isPreTradeIntent
          ? targetTrade
            ? ['PRE_TRADE']
            : preTradeSymbol
            ? ['PRE_TRADE', `PRE_SYMBOL:${preTradeSymbol}`]
            : ['PRE_TRADE']
          : undefined,
        caption: isCaptionEod || isCaptionPre || isCaptionMid || isCaptionPost ? undefined : msg.caption,
      });

      // Disarm EOD capture mode only AFTER the EOD voice brief is durably saved
      if (isEodBriefIntent) {
        this.pendingEodVoiceByChatId.delete(String(chatId));
        User.updateOne(
          { _id: user._id },
          { $unset: { 'aiSettings.eodVoiceArmedDate': '', 'aiSettings.eodVoiceArmedUntil': '' } }
        ).catch(() => {});
      }

      // Disarm Pre-Trade capture mode only AFTER the Pre-Trade voice note is durably saved
      if (isPreTradeIntent) {
        this.pendingPreTradeVoiceByChatId.delete(String(chatId));
        User.updateOne(
          { _id: user._id },
          { $unset: { 'aiSettings.preTradeVoiceArmedSymbol': '', 'aiSettings.preTradeVoiceArmedUntil': '' } }
        ).catch(() => {});
      }

      const score = createdVoiceNote.disciplineScore || 4;
      const stars = '⭐'.repeat(score) + '☆'.repeat(5 - score);
      const emotionalState = createdVoiceNote.emotionalState || 'DISCIPLINED';
      const transcription = createdVoiceNote.transcript || 'Voice reflection recorded.';
      const lesson = createdVoiceNote.lessonsLearned || 'Consistent post-trade reflection logged.';
      const mistakes = createdVoiceNote.identifiedMistakes || [];
      const retryNote =
        createdVoiceNote.transcriptionStatus === 'FAILED'
          ? `\n⚠️ <i>AI transcription temporarily unavailable — tap "Retry Transcribe" inside Voice Vault.</i>\n`
          : '';

      let mistakesHtml = '';
      if (mistakes.length > 0) {
        mistakesHtml = `⚠️ <b>Detected Mistakes:</b> <i>${mistakes.join(', ')}</i>\n`;
      }

      if (isEodBriefIntent) {
        const eodSum = createdVoiceNote.eodSummary;
        const currStr =
          eodSum && Object.keys(eodSum.byCurrency || {}).length > 0
            ? Object.entries(eodSum.byCurrency)
                .map(([c, v]) => `${v >= 0 ? '+' : '-'}${c === 'INR' ? '₹' : '$'}${Math.abs(v).toFixed(2)} ${c}`)
                .join(' | ')
            : 'Session Logged';

        const nextPlanHtml = createdVoiceNote.nextDayPlan
          ? `\n🎯 <b>Tomorrow's Plan:</b>\n<i>${createdVoiceNote.nextDayPlan}</i>\n`
          : '';

        const replyHtml =
          `🌙 <b>EOD Closing Voice Brief Saved!</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `📅 <b>Date:</b> <code>${createdVoiceNote.journalDate}</code>` +
          (eodSum ? ` • <b>Trades:</b> ${eodSum.tradesCount} (${eodSum.winCount}W/${eodSum.lossCount}L)` : '') +
          `\n💰 <b>Day P&amp;L:</b> <code>${currStr}</code>\n` +
          `⏱️ <b>Duration:</b> ${durationText} • <b>Discipline:</b> ${stars}\n` +
          `🧠 <b>Emotional State:</b> <code>${emotionalState}</code>\n\n` +
          `📝 <b>Transcribed EOD Brief:</b>\n` +
          `<i>"${transcription}"</i>\n` +
          retryNote +
          `\n` +
          mistakesHtml +
          `💡 <b>Key Lesson Extracted:</b>\n` +
          `<i>${lesson}</i>` +
          nextPlanHtml +
          `\n💾 <i>Archived in EOD Voice Vault &amp; auto-filled into Daily Journal.</i>`;

        const buttons: ITelegramInlineButton[][] = [
          [
            { text: '🌙 Open EOD Briefs', url: `${config.webAppUrl}/voice-notes?eodOnly=true` },
            { text: '📅 Open Journal', url: `${config.webAppUrl}/journal` },
          ],
          [
            { text: '🗑️ Delete This Voice Note', callback_data: `vn_del:${createdVoiceNote.id}` },
          ],
        ];

        await this.sendMessage(botToken, chatId, replyHtml, buttons);
      } else if (isPreTradeIntent && !targetTrade) {
        const symLine = preTradeSymbol ? `📌 <b>Target Symbol:</b> <code>${preTradeSymbol}</code>\n` : '';
        const mindsetWarningHtml = createdVoiceNote.mindsetWarning
          ? `\n⚠️ <b>Pre-Entry Mindset Check:</b>\n<i>${createdVoiceNote.mindsetWarning}</i>\n`
          : '';
        const replyHtml =
          `🎯 <b>Pre-Trade Voice Thesis Saved!</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          symLine +
          `⏱️ <b>Duration:</b> ${durationText} • <b>Discipline:</b> ${stars}\n` +
          `🧠 <b>Pre-Trade Mindset:</b> <code>${emotionalState}</code>\n` +
          mindsetWarningHtml +
          `\n📝 <b>Transcribed Thesis:</b>\n` +
          `<i>"${transcription}"</i>\n` +
          retryNote +
          `\n` +
          mistakesHtml +
          `🎯 <b>Execution Anchor:</b>\n` +
          `<i>${lesson}</i>\n\n` +
          `🔗 <i>Will auto-attach as Before-Trade voice to your next opened trade (within 3h).</i>`;

        await this.sendMessage(botToken, chatId, replyHtml, [
          [{ text: '🎙️ Open Pre-Trade Notes', url: `${config.webAppUrl}/voice-notes?phase=PRE_TRADE` }],
          [{ text: '🗑️ Delete This Voice Note', callback_data: `vn_del:${createdVoiceNote.id}` }],
        ]);
      } else if (targetTrade) {
        const refreshedTrade = await Trade.findById(targetTrade._id).lean();
        const sym = TelegramAlertService.getTradeCurrencySymbol(targetTrade);
        const pnl = refreshedTrade?.calculated?.netPnL ?? targetTrade.calculated?.netPnL;
        const pnlStr = pnl !== undefined ? ` • Net PnL: ${pnl >= 0 ? '+' : ''}${sym}${pnl.toFixed(2)}` : '';
        const phaseTag =
          createdVoiceNote.recordedPhase === 'IN_TRADE'
            ? '⚡ During Trade (In-Trade)'
            : createdVoiceNote.recordedPhase === 'PRE_TRADE'
            ? '🎯 Before Trade (Pre-Trade)'
            : '✅ After Trade (Post-Trade)';
        const mindsetWarningHtml = createdVoiceNote.mindsetWarning
          ? `\n⚠️ <b>Pre-Entry Mindset Check:</b>\n<i>${createdVoiceNote.mindsetWarning}</i>\n`
          : '';

        const replyHtml =
          `🎙️ <b>AI Voice Reflection Attached to Trade!</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `📌 <b>Trade:</b> ${targetTrade.symbol} (${targetTrade.direction}${pnlStr})\n` +
          `🧭 <b>Stage:</b> ${phaseTag}\n` +
          `⏱️ <b>Duration:</b> ${durationText} • <b>Discipline:</b> ${stars}\n` +
          `🧠 <b>Emotional State:</b> <code>${emotionalState}</code>\n` +
          mindsetWarningHtml +
          `\n📝 <b>Transcribed Reflection:</b>\n` +
          `<i>"${transcription}"</i>\n` +
          retryNote +
          `\n` +
          mistakesHtml +
          `💡 <b>Key Lesson Extracted:</b>\n` +
          `<i>${lesson}</i>\n\n` +
          `💾 <i>Saved to Voice Vault, Trade Review & Today's Daily Journal.</i>`;

        const buttons: ITelegramInlineButton[][] = [
          [
            { text: '🎙️ Open Voice Vault', url: `${config.webAppUrl}/voice-notes` },
            { text: '🔗 View Trade', url: `${config.webAppUrl}/trades/${targetTrade._id}` },
          ],
          [
            { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
            { text: '📅 Daily Summary', callback_data: 'cmd_summary' },
          ],
          [
            { text: '🗑️ Delete This Voice Note', callback_data: `vn_del:${createdVoiceNote.id}` },
          ],
        ];

        await this.sendMessage(botToken, chatId, replyHtml, buttons);
      } else {
        const replyHtml =
          `🎙️ <b>Daily Voice Reflection Saved to Voice Vault!</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `📅 <b>Date:</b> <code>${createdVoiceNote.journalDate}</code>\n` +
          `⏱️ <b>Duration:</b> ${durationText} • <b>Discipline:</b> ${stars}\n` +
          `🧠 <b>Emotional State:</b> <code>${emotionalState}</code>\n\n` +
          `📝 <b>Transcribed Notes:</b>\n` +
          `<i>"${transcription}"</i>\n` +
          retryNote +
          `\n` +
          mistakesHtml +
          `💡 <b>Key Lesson Extracted:</b>\n` +
          `<i>${lesson}</i>\n\n` +
          `💡 <i>Tip: Reply directly to any trade alert message on Telegram to link your voice note to that exact trade, or assign it in Voice Vault.</i>`;

        const buttons: ITelegramInlineButton[][] = [
          [
            { text: '🎙️ Open Voice Vault', url: `${config.webAppUrl}/voice-notes` },
            { text: '📅 Daily Summary', callback_data: 'cmd_summary' },
          ],
          [
            { text: '🗑️ Delete This Voice Note', callback_data: `vn_del:${createdVoiceNote.id}` },
          ],
        ];

        await this.sendMessage(botToken, chatId, replyHtml, buttons);
      }
    } catch (err: any) {
      console.error('[TelegramAlertService] handleVoiceMessage error:', err);
      await this.sendMessage(botToken, chatId, `❌ Failed to save voice reflection: ${err.message}`);
    }
  }

  /**
   * Generates live PnL report card for /pnl command with strict zero-cross-currency isolation.
   */
  private static async handlePnlCommand(user: any, botToken: string | null | undefined, chatId: string | number, scopeArg?: string): Promise<void> {
    const argLower = scopeArg?.toLowerCase() || '';
    const isProp = argLower.includes('prop');
    const isLive = argLower.includes('live') || argLower.includes('personal');
    const scope = isProp
      ? { mode: 'PROP_FIRM' as const }
      : isLive
      ? { mode: 'TYPE' as const, accountType: 'LIVE' as const }
      : { mode: 'ALL' as const };
    const accountIds = await AccountScopeService.resolveAccountScope(user._id, scope);
    const summary = await LiveWatcherService.getLiveWatcherSummary(user._id.toString(), accountIds);

    const userTz = user.settings?.timezone || 'Asia/Kolkata';
    const { start: startOfDay } = getAccountDayBoundaries(new Date(), userTz);
    const todayTrades = await Trade.find({
      userId: user._id,
      status: 'CLOSED',
      $or: [
        { exitTime: { $gte: startOfDay } },
        { tradeDate: { $gte: startOfDay } },
      ],
      accountId: { $in: accountIds },
    }).lean();

    // Group floating positions strictly by currency
    const floatByCurr = new Map<string, { count: number; floatNet: number; floatGross: number; charges: number; unrealizedR: number }>();
    for (const pos of summary.positions) {
      const c = (pos.currency || 'USD').toUpperCase();
      const curr = (c === 'INR' || c === 'USD' || c === 'EUR' || c === 'GBP') ? c : (pos.isMt5 ? 'USD' : 'INR');
      if (!floatByCurr.has(curr)) {
        floatByCurr.set(curr, { count: 0, floatNet: 0, floatGross: 0, charges: 0, unrealizedR: 0 });
      }
      const item = floatByCurr.get(curr)!;
      item.count += 1;
      item.floatNet += (pos.floatingNetPnL || 0);
      item.floatGross += (pos.floatingGrossPnL || 0);
      item.charges += (pos.estimatedCharges || 0);
      item.unrealizedR += (pos.unrealizedR || 0);
    }

    // Group realized today closed trades strictly by currency
    const realizedByCurr = new Map<string, { count: number; realizedNet: number }>();
    for (const t of todayTrades) {
      const curr = TelegramAlertService.getTradeCurrency(t);
      if (!realizedByCurr.has(curr)) {
        realizedByCurr.set(curr, { count: 0, realizedNet: 0 });
      }
      const item = realizedByCurr.get(curr)!;
      item.count += 1;
      item.realizedNet += (t.calculated?.netPnL || 0);
    }

    const allCurrencies = Array.from(new Set([...floatByCurr.keys(), ...realizedByCurr.keys()]));
    if (allCurrencies.length === 0) {
      allCurrencies.push(isProp ? 'USD' : 'INR');
    }

    const blocks: string[] = [];
    for (const curr of allCurrencies) {
      const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
      const f = floatByCurr.get(curr) || { count: 0, floatNet: 0, floatGross: 0, charges: 0, unrealizedR: 0 };
      const r = realizedByCurr.get(curr) || { count: 0, realizedNet: 0 };
      const totalDay = f.floatNet + r.realizedNet;

      const pnlSign = f.floatNet >= 0 ? '+' : '-';
      const daySign = totalDay >= 0 ? '+' : '-';
      const rSign = f.unrealizedR >= 0 ? '+' : '';
      const headerTitle = curr === 'USD' ? '🇺🇸 Prop & Global CFD (USD)' : (curr === 'INR' ? '🇮🇳 Indian Broker / FYERS (INR)' : `🌐 Portfolio (${curr})`);

      blocks.push(
        `<b>${headerTitle}</b>\n` +
        `<pre>\n` +
        `Open Positions  : ${f.count}\n` +
        `Floating Net    : ${pnlSign}${sym}${Math.abs(f.floatNet).toFixed(2)}${f.count > 0 ? ` (${rSign}${f.unrealizedR.toFixed(2)}R)` : ''}\n` +
        `Floating Gross  : ${f.floatGross >= 0 ? '+' : '-'}${sym}${Math.abs(f.floatGross).toFixed(2)}\n` +
        `Est Charges     : -${sym}${Math.abs(f.charges).toFixed(2)}\n` +
        `Realized Today  : ${r.realizedNet >= 0 ? '+' : '-'}${sym}${Math.abs(r.realizedNet).toFixed(2)} (${r.count} closed)\n` +
        `Total Day PnL   : ${daySign}${sym}${Math.abs(totalDay).toFixed(2)}\n` +
        `</pre>`
      );
    }

    const text =
      `📈 <b>SetupMint Live Portfolio PnL${isProp ? ' (PROP MODE)' : isLive ? ' (LIVE PERSONAL)' : ''}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      blocks.join('\n') + '\n' +
      `<i>Status: ${summary.provider} live feed • ${new Date().toLocaleTimeString('en-IN')} IST</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '📋 View Open Trades', callback_data: 'cmd_trades' },
        { text: '🚨 Panic Exit All', callback_data: 'panic_prompt' },
      ],
    ];

    await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Generates interactive open positions list for /trades command.
   */
  private static async handleTradesCommand(user: any, botToken: string | null | undefined, chatId: string | number, scopeArg?: string): Promise<void> {
    const argLower = scopeArg?.toLowerCase() || '';
    const isProp = argLower.includes('prop');
    const isLive = argLower.includes('live') || argLower.includes('personal');
    const scope = isProp
      ? { mode: 'PROP_FIRM' as const }
      : isLive
      ? { mode: 'TYPE' as const, accountType: 'LIVE' as const }
      : { mode: 'ALL' as const };
    const accountIds = await AccountScopeService.resolveAccountScope(user._id, scope);
    const summary = await LiveWatcherService.getLiveWatcherSummary(user._id.toString(), accountIds);
    if (summary.positions.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `✅ <b>No Open Positions</b>\n\nYou currently have 0 open positions. Capital is 100% safe.`
      );
      return;
    }

    for (const pos of summary.positions) {
      const posIsUsd =
        isProp ||
        pos.currency === 'USD' ||
        pos.isMt5 ||
        (pos.symbol &&
          (pos.symbol.includes('XAU') ||
            pos.symbol.includes('EUR') ||
            pos.symbol.includes('USD') ||
            pos.symbol.includes('GBP')));
      const posSym = posIsUsd ? '$' : '₹';
      const posLocale = posIsUsd ? 'en-US' : 'en-IN';
      const pnlSign = pos.floatingNetPnL >= 0 ? '+' : '-';
      const rSign = (pos.unrealizedR || 0) >= 0 ? '+' : '';
      const mult = pos.contractMultiplier && pos.contractMultiplier > 1 ? pos.contractMultiplier : 1;
      const exposure = pos.quantity * mult * pos.currentLtp;

      const stopInfo = pos.stopLoss ? `${posSym}${pos.stopLoss} (${pos.distanceToStopPoints?.toFixed(1) || 0} pts left)` : 'NO STOP (NAKED)';
      const beInfo = pos.trueBreakevenPrice ? `${posSym}${pos.trueBreakevenPrice.toFixed(2)}` : `${posSym}${pos.entryPrice}`;

      const text =
        `<b>${pos.symbol}</b> (<code>${pos.direction}</code>)\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Entry    : ${posSym}${pos.entryPrice.toFixed(2)}  |  LTP: ${posSym}${pos.currentLtp.toFixed(2)}\n` +
        `Net PnL  : ${pnlSign}${posSym}${Math.abs(pos.floatingNetPnL).toFixed(2)} (${rSign}${(pos.unrealizedR || 0).toFixed(2)}R)\n` +
        `Quantity : ${pos.quantity} ${mult > 1 ? `lots (${pos.quantity * mult} units)` : 'units'}\n` +
        `Exposure : ${posSym}${exposure.toLocaleString(posLocale)}\n` +
        `StopLoss : ${stopInfo}\n` +
        `True BE  : ${beInfo}\n` +
        `</pre>`;

      const attachChart = user.liveWatcherSettings?.telegramAttachLiveChart !== false;
      const defaultTf = user.liveWatcherSettings?.telegramChartTimeframe || '5';

      const buttons = this.buildContextualKeyboard(
        {
          _id: pos.tradeId,
          symbol: pos.symbol,
          direction: pos.direction,
          entryPrice: pos.entryPrice,
          calculated: {
            trueBreakevenPrice: pos.trueBreakevenPrice,
            openQuantity: pos.quantity,
          },
        },
        'STOP_THREAT',
        pos.currentLtp,
        1,
        false,
        true // includeTimeframes
      );

      let sent = false;
      if (attachChart) {
        try {
          const photoBuf = await this.generatePositionChart(user, pos, defaultTf);
          if (photoBuf) {
            await this.sendPhoto(botToken, chatId, photoBuf, text, buttons);
            sent = true;
          }
        } catch (chartErr: any) {
          console.warn('[TelegramAlertService] sendPhoto failed for /trades, falling back to text:', chartErr.message);
        }
      }

      if (!sent) {
        await this.sendMessage(botToken, chatId, text, buttons);
      }
    }
  }

  /**
   * Generates and sends an on-demand live candlestick chart snapshot.
   * Usage: /chart [timeframe] or /chart [symbol] [timeframe]
   */
  private static async handleChartCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[] = []
  ): Promise<void> {
    const validTimeframes = ['1', '3', '5', '15', '30', '60', '1h', 'D', '1m', '3m', '5m', '15m', '30m', '1d', 'd'];
    let reqTf: string | undefined;
    let reqSymbol: string | undefined;

    for (const a of args) {
      const lower = a.toLowerCase();
      if (validTimeframes.includes(lower)) {
        reqTf = lower.replace('m', '').replace('h', '60').replace('d', 'D');
      } else if (!reqSymbol) {
        reqSymbol = a.toUpperCase();
      }
    }

    const tf = reqTf || user.liveWatcherSettings?.telegramChartTimeframe || '5';
    const tfLabel = tf === '60' ? '1h' : tf === 'D' ? '1D' : `${tf}m`;

    const openTradesQuery: any = {
      userId: user._id,
      status: 'OPEN',
    };
    if (reqSymbol) {
      openTradesQuery.symbol = new RegExp(reqSymbol, 'i');
    }

    const openTrades = await Trade.find(openTradesQuery).sort({ entryTime: -1 }).limit(3);

    if (openTrades.length === 0) {
      if (reqSymbol) {
        const recentTrade = await Trade.findOne({
          userId: user._id,
          symbol: new RegExp(reqSymbol, 'i'),
        }).sort({ createdAt: -1 });

        const tradeToRender = recentTrade || {
          _id: new mongoose.Types.ObjectId(),
          symbol: reqSymbol.toUpperCase(),
          direction: 'LONG',
          status: 'FLAT',
          exchange: reqSymbol.toUpperCase().includes('XAU') || reqSymbol.toUpperCase().includes('USD') ? 'FOREX' : 'NSE',
          entryPrice: 0,
        };

        const photoBuf = await this.generatePositionChart(user, tradeToRender, tf);
        if (photoBuf) {
          const symUpper = reqSymbol.toUpperCase();
          const tvTicker =
            symUpper === 'XAUUSD' ? 'OANDA:XAUUSD' :
            symUpper === 'EURUSD' ? 'OANDA:EURUSD' :
            symUpper === 'GBPUSD' ? 'OANDA:GBPUSD' :
            symUpper === 'USDJPY' ? 'OANDA:USDJPY' :
            symUpper === 'NAS100' ? 'OANDA:NAS100USD' :
            symUpper === 'US30' ? 'OANDA:US30USD' :
            symUpper === 'BTCUSD' ? 'BINANCE:BTCUSDT' :
            symUpper === 'ETHUSD' ? 'BINANCE:ETHUSDT' :
            symUpper.includes('BANKNIFTY') ? 'NSE:BANKNIFTY' :
            symUpper.includes('NIFTY') ? 'NSE:NIFTY' :
            `OANDA:${symUpper}`;

          const buttons: ITelegramInlineButton[][] = [
            [
              { text: '⏱️ 1m', callback_data: `chart_${symUpper.toLowerCase()}` },
              { text: '⏱️ 5m', callback_data: `chart_${symUpper.toLowerCase()}` },
              { text: '⏱️ 15m', callback_data: `chart_${symUpper.toLowerCase()}` },
            ],
            [
              { text: '📊 Open in TradingView', url: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvTicker)}` },
            ],
          ];

          const sym = TelegramAlertService.getTradeCurrencySymbol(tradeToRender);
          const caption = recentTrade
            ? `📈 <b>${recentTrade.symbol}</b> (${recentTrade.direction}) — <b>${tfLabel} Review</b>\nStatus: ${recentTrade.status}`
            : `📊 <b>${symUpper}</b> — <b>${tfLabel} Live Snapshot</b>\nTradingView feed · 24/5 Live Stream`;

          await this.sendPhoto(botToken, chatId, photoBuf, caption, buttons);
          return;
        }
      }

      await this.sendMessage(
        botToken,
        chatId,
        `ℹ️ <b>No Matching Open Positions</b>\n\nNo active open positions found${reqSymbol ? ` matching "${reqSymbol}"` : ''}. Capital is safe.`
      );
      return;
    }

    for (const trade of openTrades) {
      const tAny = trade as any;
      const currentLtp = Number(tAny.calculated?.liveMfeSummary?.peakLtp || tAny.simpleExecution?.entryPrice || 0);
      const photoBuf = await this.generatePositionChart(user, trade, tf);

      const isForex = trade.exchange === 'FOREX' || (trade.symbol && trade.symbol.includes('XAU'));
      const sym = isForex ? '$' : '₹';
      const pnlVal = Number(tAny.calculated?.floatingNetPnL ?? tAny.floatingNetPnL ?? 0);
      const pnlSign = pnlVal >= 0 ? '+' : '';
      const rVal = tAny.calculated?.unrealizedR || 0;
      const rSign = rVal >= 0 ? '+' : '';
      const entryVal = Number(tAny.simpleExecution?.entryPrice ?? tAny.calculated?.averageEntryPrice ?? tAny.entryPrice ?? 0);

      const caption =
        `📊 <b>${trade.symbol}</b> (<code>${trade.direction}</code>) — <b>${tfLabel} Live Snapshot</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Entry    : ${sym}${entryVal.toFixed(2)}  |  LTP: ${sym}${currentLtp.toFixed(2)}\n` +
        `Net PnL  : ${pnlSign}${sym}${pnlVal.toFixed(2)} (${rSign}${rVal.toFixed(2)}R)\n` +
        `StopLoss : ${trade.risk?.currentStopLoss || trade.risk?.initialStopLoss ? `${sym}${trade.risk?.currentStopLoss || trade.risk?.initialStopLoss}` : 'NONE'}\n` +
        `Target   : ${trade.risk?.plannedTarget ? `${sym}${trade.risk?.plannedTarget}` : 'OPEN'}\n` +
        `</pre>`;

      const buttons = this.buildContextualKeyboard(
        trade,
        'STOP_THREAT',
        currentLtp,
        1,
        false,
        true // includeTimeframes
      );

      if (photoBuf) {
        await this.sendPhoto(botToken, chatId, photoBuf, caption, buttons);
      } else {
        await this.sendMessage(botToken, chatId, caption, buttons);
      }
    }
  }

  /**
   * Generates and sends an on-demand live market quote card.
   * Usage: /price [symbol] or /quote [symbol] (e.g. /price XAUUSD)
   */
  private static async handlePriceCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    symbolArg?: string,
    messageIdToEdit?: number
  ): Promise<void> {
    let symbol = (symbolArg || '').trim().toUpperCase();

    // If no symbol passed, try to get symbol of most recent open trade
    if (!symbol) {
      const openTrade = await Trade.findOne({
        userId: user._id,
        status: 'OPEN',
      }).sort({ entryTime: -1 }).select('symbol').lean();
      symbol = openTrade?.symbol || 'XAUUSD';
    }

    const isForexOrGold =
      symbol.includes('XAU') ||
      symbol.includes('EUR') ||
      symbol.includes('USD') ||
      symbol.includes('GBP') ||
      symbol.includes('BTC') ||
      symbol === 'GOLD';

    const curSym = isForexOrGold ? '$' : '₹';

    let ltp: number = 0;
    let bid: number = 0;
    let ask: number = 0;
    let high: number = 0;
    let low: number = 0;
    let prevClose: number = 0;
    let providerName = 'SetupMint Live Feed';

    // 1. Try MT5 Live Quote
    const mt5Quote = Mt5CommandService.getLiveQuote(symbol);
    if (mt5Quote && mt5Quote.ltp > 0) {
      ltp = mt5Quote.ltp;
      bid = mt5Quote.bid || ltp;
      ask = mt5Quote.ask || ltp;
      providerName = 'MT5 Live Bridge';
    }

    // 2. Try Global CFD provider for Forex/Metals/Crypto
    if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(symbol)) {
      try {
        const quotes = await GlobalCfdCandleProvider.getLiveQuotes([symbol]);
        const gq = quotes.get(symbol);
        if (gq && gq.ltp > 0) {
          ltp = gq.ltp;
          bid = (gq as any).bid || (gq.ltp - 0.20);
          ask = (gq as any).ask || (gq.ltp + 0.20);
          high = gq.high || ltp;
          low = gq.low || ltp;
          prevClose = gq.open || ltp;
          providerName = 'Global Real-Time Feed';
        }
      } catch (err: any) {
        console.warn(`[handlePriceCommand] GlobalCfd quote error for ${symbol}:`, err.message);
      }
    }

    // 3. Try FYERS quote
    if (ltp === 0) {
      try {
        const quotes = await FyersService.getMarketQuotes(user._id, [symbol]);
        const fq = quotes.get(symbol);
        if (fq && fq.ltp > 0) {
          ltp = fq.ltp;
          bid = (fq as any).bid || ltp;
          ask = (fq as any).ask || ltp;
          high = fq.high || ltp;
          low = fq.low || ltp;
          prevClose = fq.prevClose || fq.open || ltp;
          providerName = 'FYERS Real-Time';
        }
      } catch (err: any) {
        console.warn(`[handlePriceCommand] FYERS quote error for ${symbol}:`, err.message);
      }
    }

    // 4. Fallback to most recent trade in DB
    if (ltp === 0) {
      const recentTrade = await Trade.findOne({
        userId: user._id,
        symbol: new RegExp(symbol, 'i'),
      }).sort({ createdAt: -1 });

      if (recentTrade) {
        ltp = recentTrade.calculated?.liveMfeSummary?.peakLtp || recentTrade.simpleExecution?.entryPrice || 0;
        providerName = 'Last Recorded Fill';
      }
    }

    if (ltp === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Market Quote Unavailable</b>\n\nCould not fetch real-time market data for <code>${symbol}</code>. Verify the symbol name or try again shortly.`
      );
      return;
    }

    const spreadPips = ask > 0 && bid > 0
      ? (isForexOrGold ? ((ask - bid) / (symbol.includes('XAU') ? 0.10 : 0.0001)).toFixed(1) : (ask - bid).toFixed(2))
      : '0.0';
    const spreadDiff = ask > 0 && bid > 0 ? (ask - bid).toFixed(2) : '0.00';

    const dayChange = prevClose > 0 ? ltp - prevClose : 0;
    const dayChangePct = prevClose > 0 ? ((dayChange / prevClose) * 100).toFixed(2) : '0.00';
    const changeSign = dayChange >= 0 ? '+' : '';

    const text =
      `🪙 <b>${symbol} • Real-Time Market Quote</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `LTP       : ${curSym}${ltp.toFixed(2)}\n` +
      (bid > 0 && ask > 0 ? `Bid / Ask : ${curSym}${bid.toFixed(2)} / ${curSym}${ask.toFixed(2)}\n` : '') +
      (spreadDiff !== '0.00' ? `Spread    : ${spreadPips} pips (${curSym}${spreadDiff})\n` : '') +
      (high > 0 && low > 0 ? `Day Range : ${curSym}${low.toFixed(2)} - ${curSym}${high.toFixed(2)}\n` : '') +
      (prevClose > 0 ? `Change    : ${changeSign}${curSym}${dayChange.toFixed(2)} (${changeSign}${dayChangePct}%)\n` : '') +
      `</pre>\n` +
      `<i>Feed: ${providerName} • ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '🔄 Refresh Price', callback_data: `price_${symbol}` },
        { text: '📈 5m Chart', callback_data: `chart_${symbol.toLowerCase()}` },
      ],
      [
        { text: '📋 View Open Trades', callback_data: 'cmd_trades' },
        { text: '📊 Portfolio /pnl', callback_data: 'cmd_pnl' },
      ],
    ];

    if (messageIdToEdit) {
      await this.editMessageText(botToken, chatId, messageIdToEdit, text, buttons);
    } else {
      await this.sendMessage(botToken, chatId, text, buttons);
    }
  }

  /**
   * Sets a new price alert on Gold (XAUUSD) or Ethereum (ETHUSD).
   * Syntax: /alert <price> or /alert <symbol> <price>
   */
  static async handleSetPriceAlertCommand(
    user: any,
    botToken: string,
    chatId: string | number,
    args: string[]
  ): Promise<void> {
    if (!args || args.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `🔔 <b>Price Alert Radar</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `Set an instant price level trigger with a unique Radar Crystal Ping audio chime.\n\n` +
        `<b>Usage Examples:</b>\n` +
        `• <code>/alert 2685.50</code> — Set alert on Gold at $2,685.50\n` +
        `• <code>/alert eth 3420</code> — Set alert on ETH at $3,420.00\n` +
        `• <code>/alert xau 2700</code> — Set alert on Gold at $2,700.00\n` +
        `• <code>/alerts</code> — View and cancel active alerts\n\n` +
        `<i>Monitored continuously every 3 seconds from live feeds.</i>`
      );
      return;
    }

    let symbol = 'XAUUSD';
    let targetPriceStr = '';

    const first = (args[0] || '').toUpperCase();
    if (['XAU', 'GOLD', 'XAUUSD'].includes(first)) {
      symbol = 'XAUUSD';
      targetPriceStr = args[1] || '';
    } else if (['ETH', 'ETHEREUM', 'ETHUSD'].includes(first)) {
      symbol = 'ETHUSD';
      targetPriceStr = args[1] || '';
    } else if (['BTC', 'BITCOIN', 'BTCUSD'].includes(first)) {
      symbol = 'BTCUSD';
      targetPriceStr = args[1] || '';
    } else {
      targetPriceStr = args[0] || '';
      const num = parseFloat(targetPriceStr);
      if (!isNaN(num)) {
        symbol = num >= 3000 ? 'ETHUSD' : 'XAUUSD';
      }
    }

    const targetPrice = parseFloat(targetPriceStr);
    if (isNaN(targetPrice) || targetPrice <= 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Invalid Price Alert</b>\n\nPlease provide a valid price number, e.g. <code>/alert 2685.50</code> or <code>/alert eth 3420</code>.`
      );
      return;
    }

    // Fetch live quote for symbol
    const mt5Quote = Mt5CommandService.getLiveQuote(symbol);
    let currentLtp = mt5Quote?.ltp || 0;
    if (currentLtp <= 0) {
      try {
        const qMap = await GlobalCfdCandleProvider.getLiveQuotes([symbol]);
        currentLtp = qMap.get(symbol)?.ltp || 0;
      } catch {}
    }

    let condition: 'CROSSES_ABOVE' | 'CROSSES_BELOW' | 'TOUCH_EXACT' = 'CROSSES_ABOVE';
    let conditionDesc = '';
    if (currentLtp > 0) {
      if (targetPrice > currentLtp) {
        condition = 'CROSSES_ABOVE';
        conditionDesc = `Rises above $${targetPrice.toFixed(2)}`;
      } else if (targetPrice < currentLtp) {
        condition = 'CROSSES_BELOW';
        conditionDesc = `Drops below $${targetPrice.toFixed(2)}`;
      } else {
        condition = 'TOUCH_EXACT';
        conditionDesc = `Touches $${targetPrice.toFixed(2)}`;
      }
    } else {
      condition = 'CROSSES_ABOVE';
      conditionDesc = `Crosses $${targetPrice.toFixed(2)}`;
    }

    const alertDoc = await PriceAlert.create({
      userId: user._id,
      symbol,
      targetPrice,
      initialPrice: currentLtp,
      condition,
      status: 'ARMED',
    });

    const caption =
      `🔔 <b>PRICE ALERT ARMED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Symbol    : ${symbol}\n` +
      `Target    : $${targetPrice.toFixed(2)}\n` +
      `Current   : $${currentLtp > 0 ? currentLtp.toFixed(2) : 'Awaiting Quote'}\n` +
      `Trigger   : ${conditionDesc}\n` +
      `Status    : ARMED (Scanning every 3s)\n` +
      `</pre>\n` +
      `<i>Telegram alert will fire immediately when breached.</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '❌ Cancel Alert', callback_data: `cancel_alert:${alertDoc._id}` },
        { text: '📊 Cockpit', callback_data: 'cmd_cockpit' },
      ],
    ];

    await this.sendMessage(botToken, chatId, caption, buttons);
  }

  /**
   * Evaluates all active ARMED price alerts across live MT5 and global CFD quotes.
   * Dispatches instant price alert cards with rapid execution triggers upon breach.
   */
  static async evaluateArmedPriceAlerts(): Promise<number> {
    const armedAlerts = await PriceAlert.find({ status: 'ARMED' }).populate('userId');
    if (armedAlerts.length === 0) return 0;

    const symbols = Array.from(new Set(armedAlerts.map((a) => a.symbol)));
    const quoteMap = new Map<string, number>();

    for (const sym of symbols) {
      const mt5Q = Mt5CommandService.getLiveQuote(sym);
      if (mt5Q && mt5Q.ltp > 0) {
        quoteMap.set(sym, mt5Q.ltp);
      }
    }

    const missing = symbols.filter((s) => !quoteMap.has(s));
    if (missing.length > 0) {
      try {
        const qMap = await GlobalCfdCandleProvider.getLiveQuotes(missing);
        for (const [s, q] of qMap.entries()) {
          if (q && q.ltp > 0) quoteMap.set(s, q.ltp);
        }
      } catch {}
    }

    let triggeredCount = 0;
    for (const alert of armedAlerts) {
      const ltp = quoteMap.get(alert.symbol);
      if (!ltp || ltp <= 0) continue;

      let triggered = false;
      if (alert.condition === 'CROSSES_ABOVE' && ltp >= alert.targetPrice) {
        triggered = true;
      } else if (alert.condition === 'CROSSES_BELOW' && ltp <= alert.targetPrice) {
        triggered = true;
      } else if (alert.condition === 'TOUCH_EXACT') {
        const tolerance = alert.symbol === 'XAUUSD' ? 0.35 : 1.0;
        if (Math.abs(ltp - alert.targetPrice) <= tolerance) {
          triggered = true;
        }
      }

      if (triggered) {
        alert.status = alert.isRecurring ? 'ARMED' : 'TRIGGERED';
        alert.triggeredAt = new Date();
        alert.triggeredPrice = ltp;
        await alert.save();
        triggeredCount++;

        const user = alert.userId as any;
        if (user) {
          const rawToken = user.liveWatcherSettings?.telegramBotToken;
          const botToken = safeDecryptSecret(rawToken) || (rawToken?.startsWith('enc:') ? null : rawToken);
          const chatId = user.liveWatcherSettings?.telegramPinnedCockpitChatId || user.liveWatcherSettings?.telegramChatId;
          if (botToken && chatId) {
            const cleanSym = alert.symbol;
            const caption =
              `🔔 <b>PRICE ALERT TRIGGERED: ${cleanSym}</b>\n` +
              `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `<pre>\n` +
              `Target Level  : $${alert.targetPrice.toFixed(2)}\n` +
              `Triggered LTP : $${ltp.toFixed(2)}\n` +
              `Armed From    : $${alert.initialPrice.toFixed(2)}\n` +
              `Condition     : ${alert.condition}\n` +
              `Triggered At  : ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST\n` +
              `</pre>\n` +
              `<i>Tap below for rapid 1-tap entry:</i>`;

            const buttons: ITelegramInlineButton[][] = [
              [
                { text: `🟢 Buy ${cleanSym}`, callback_data: `quick_buy:${cleanSym}` },
                { text: `🔴 Sell ${cleanSym}`, callback_data: `quick_sell:${cleanSym}` },
              ],
              [
                { text: `➕ Re-arm Alert`, callback_data: `rearm_alert:${alert._id}` },
                { text: `📊 Cockpit`, callback_data: 'cmd_cockpit' },
              ],
            ];

            await this.sendMessage(botToken, chatId, caption, buttons);
          }
        }
      }
    }

    return triggeredCount;
  }

  /**
   * Lists active and snoozed alert states and armed price alerts for /alerts command.
   */
  private static async handleAlertsListCommand(user: any, botToken: string, chatId: string | number, scopeArg?: string): Promise<void> {
    const argLower = scopeArg?.toLowerCase() || '';
    const isProp = argLower.includes('prop');
    const isLive = argLower.includes('live') || argLower.includes('personal');
    const scope = isProp
      ? { mode: 'PROP_FIRM' as const }
      : isLive
      ? { mode: 'TYPE' as const, accountType: 'LIVE' as const }
      : { mode: 'ALL' as const };
    const accountIds = await AccountScopeService.resolveAccountScope(user._id, scope);
    const tradesInScope = await Trade.find({ userId: user._id, accountId: { $in: accountIds } }).select('_id');
    const tradeIds = tradesInScope.map((t) => t._id);

    const alertFilter: any = {
      userId: user._id,
      state: { $in: ['ACTIVE', 'SNOOZED'] },
      tradeId: { $in: tradeIds },
    };

    const alerts = await AlertState.find(alertFilter).lean();
    const priceAlerts = await PriceAlert.find({ userId: user._id, status: 'ARMED' }).sort({ createdAt: -1 }).limit(8).lean();

    if (alerts.length === 0 && priceAlerts.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `✅ <b>No Active Alerts</b>\n\nAll risk states are cleared and healthy. No armed price alerts.\n• Set a price alert via: <code>/alert 2685.50</code> or <code>/alert eth 3420</code>`
      );
      return;
    }

    let report = `🚨 <b>Active Alert Monitor</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    const buttons: ITelegramInlineButton[][] = [];

    if (priceAlerts.length > 0) {
      report += `<b>🔔 ARMED PRICE ALERTS (${priceAlerts.length})</b>\n<pre>\n`;
      for (const p of priceAlerts) {
        report += `${p.symbol.padEnd(8)} : Target $${p.targetPrice.toFixed(2)} (${p.condition})\n`;
        buttons.push([
          { text: `❌ Cancel ${p.symbol} @ $${p.targetPrice.toFixed(2)}`, callback_data: `cancel_alert:${p._id}` }
        ]);
      }
      report += `</pre>\n`;
    }

    if (alerts.length > 0) {
      report += `<b>🛡️ RISK DEFENSE STATES (${alerts.length})</b>\n<pre>\n`;
      for (const a of alerts) {
        const stateBadge = a.state === 'SNOOZED' ? '💤 SNOOZED' : '🔴 ACTIVE';
        report += `${a.type.padEnd(14)} : ${stateBadge} (sev ${a.severity})\n`;
      }
      report += `</pre>\n`;
    }

    buttons.push([{ text: '📊 Live Cockpit', callback_data: 'cmd_cockpit' }]);

    await this.sendMessage(botToken, chatId, report, buttons);
  }

  /**
   * Snoozes all active alerts for 15 minutes via /snooze command.
   */
  private static async handleGlobalSnoozeCommand(user: any, botToken: string, chatId: string | number): Promise<void> {
    const snoozedUntil = new Date(Date.now() + 15 * 60 * 1000);
    await AlertState.updateMany(
      { userId: user._id, state: 'ACTIVE' },
      { $set: { state: 'SNOOZED', snoozedUntil } }
    );
    await this.sendMessage(
      botToken,
      chatId,
      `💤 All active alerts snoozed for 15 minutes (until ${snoozedUntil.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST).`
    );
  }

  /**
   * Temporarily mutes audible push notifications via /mute <minutes>.
   */
  private static async handleMuteCommand(user: any, botToken: string, chatId: string | number, minsArg?: string): Promise<void> {
    const mins = Math.max(1, Math.min(180, parseInt(minsArg || '30', 10)));
    const muteUntil = new Date(Date.now() + mins * 60 * 1000);

    await User.findByIdAndUpdate(user._id, {
      $set: { 'liveWatcherSettings.muteAlertsUntil': muteUntil },
    });

    await this.sendMessage(
      botToken,
      chatId,
      `🔕 Audible notifications muted for ${mins} minutes (until ${muteUntil.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST). Silent live cards will still update.`
    );
  }

  /**
   * Executes emergency two-step panic flattening across all open positions (both MT5/Elefin and FYERS).
   */
  private static async executePanicExit(user: any, botToken: string | null | undefined, chatId: string | number, messageId?: number): Promise<void> {
    const openTrades = await Trade.find({
      userId: user._id,
      status: 'OPEN',
    });
    if (openTrades.length === 0) {
      await this.sendMessage(botToken, chatId, `ℹ️ No open positions to flatten. Capital is 100% safe.`);
      return;
    }

    let mt5Closed = 0;
    let fyersClosed = 0;
    let failedCount = 0;

    for (const t of openTrades) {
      try {
        const openQty = t.calculated?.openQuantity ?? t.simpleExecution?.quantity ?? (t as any).quantity ?? 1;
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const isMt5 = Mt5CommandService.isMt5Trade(t, account);
        const ticket = isMt5 ? Mt5CommandService.extractTicket(t) : null;

        if (isMt5 && ticket) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId: (account?._id || t.accountId)!,
            tradeId: t._id,
            ticket,
            volume: openQty,
          });
          mt5Closed++;
        } else {
          await FyersService.executeBrokerExit(user._id, t._id.toString(), { exitQty: openQty, isFullClose: true });
          fyersClosed++;
        }

        t.auditLog.push({
          action: 'TELEGRAM_PANIC_EXIT',
          timestamp: new Date(),
          details: { text: `Emergency panic exit executed via Telegram killswitch (${isMt5 ? `MT5 #${ticket}` : 'FYERS'})` },
          changedBy: 'telegram',
        });
        await t.save();
      } catch (err: any) {
        console.error(`[PanicExit] Failed for trade ${t._id}:`, err.message);
        failedCount++;
      }
    }

    const report =
      `🛑 <b>PANIC KILLSWITCH COMPLETED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `Targeted Positions : ${openTrades.length}\n` +
      `• MT5 Queued : ${mt5Closed}\n` +
      `• FYERS Market Exits   : ${fyersClosed}\n` +
      (failedCount > 0 ? `• Failed Exits         : ${failedCount}\n` : '') +
      `\n<i>Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</i>`;

    if (messageId) {
      try {
        await this.editMessageText(botToken, chatId, messageId, report, []);
        return;
      } catch {
        // Fall back to sendMessage
      }
    }
    await this.sendMessage(botToken, chatId, report);
  }

  /**
   * Checks whether quiet hours suppression applies.
   */
  private static isQuietHoursActive(quietHours?: { enabled?: boolean; start?: string; end?: string }): boolean {
    if (!quietHours || !quietHours.enabled || !quietHours.start || !quietHours.end) {
      return false;
    }
    const now = new Date();
    const istHours = (now.getUTCHours() + 5 + Math.floor((now.getUTCMinutes() + 30) / 60)) % 24;
    const istMins = (now.getUTCMinutes() + 30) % 60;
    const currentMins = istHours * 60 + istMins;

    const [startH, startM] = quietHours.start.split(':').map(Number);
    const [endH, endM] = quietHours.end.split(':').map(Number);
    const startTotal = startH * 60 + startM;
    const endTotal = endH * 60 + endM;

    if (startTotal <= endTotal) {
      return currentMins >= startTotal && currentMins <= endTotal;
    } else {
      // Wraps around midnight
      return currentMins >= startTotal || currentMins <= endTotal;
    }
  }

  /**
   * Generates summary statistics for /summary command or 'cmd_summary' callbacks.
   * Strictly enforces Zero Cross-Currency Aggregation: separates accounts & currencies cleanly.
   */
  private static async handleSummaryCommand(user: any, botToken: string, chatId: string | number, scopeArg?: string): Promise<void> {
    const accounts = await TradingAccount.find({
      userId: user._id,
      status: 'ACTIVE',
    }).lean();

    const accountMap = new Map<string, any>();
    for (const a of accounts) {
      accountMap.set(a._id.toString(), a);
    }

    const argTrimmed = scopeArg?.trim() || '';
    const argLower = argTrimmed.toLowerCase();

    let targetAccounts: any[] = [];
    let isSpecificSingleAccount = false;

    // 1. Check if argument is a specific account ObjectId
    if (mongoose.Types.ObjectId.isValid(argTrimmed) && accountMap.has(argTrimmed)) {
      targetAccounts = [accountMap.get(argTrimmed)];
      isSpecificSingleAccount = true;
    } else if (argLower && argLower !== 'all') {
      // 2. Check for named broker/account matches e.g. "elefin", "fyers", "the5ers"
      const matched = accounts.filter(
        (a) =>
          (a.name && a.name.toLowerCase().includes(argLower)) ||
          (a.broker && a.broker.toLowerCase().includes(argLower))
      );
      if (matched.length > 0) {
        targetAccounts = matched;
        if (matched.length === 1) isSpecificSingleAccount = true;
      } else if (argLower.includes('prop')) {
        targetAccounts = accounts.filter((a) => AccountScopeService.isPropAccount(a));
      } else if (argLower.includes('live') || argLower.includes('personal')) {
        targetAccounts = accounts.filter((a) => !AccountScopeService.isPropAccount(a));
      } else {
        targetAccounts = accounts;
      }
    } else {
      targetAccounts = accounts;
    }

    if (targetAccounts.length === 0) {
      targetAccounts = accounts;
    }

    const targetAccountIds = targetAccounts.map((a) => a._id);

    // Compute start of day in target account's timezone or user's primary timezone
    const primaryTz = isSpecificSingleAccount
      ? targetAccounts[0].profile?.timezone || targetAccounts[0].timezone || 'Asia/Kolkata'
      : user.settings?.timezone || 'Asia/Kolkata';

    const { start: startOfDay } = getAccountDayBoundaries(new Date(), primaryTz);

    const trades = await Trade.find({
      userId: user._id,
      status: 'CLOSED',
      accountId: { $in: targetAccountIds },
      $or: [
        { exitTime: { $gte: startOfDay } },
        { tradeDate: { $gte: startOfDay } },
      ],
    }).sort({ exitTime: -1 }).lean();

    const count = trades.length;
    if (count === 0) {
      const scopeLabel = isSpecificSingleAccount ? ` for <b>${targetAccounts[0].name}</b>` : '';
      const emptyButtons: ITelegramInlineButton[][] = [];
      if (isSpecificSingleAccount) {
        emptyButtons.push([{ text: '🌐 View All Accounts Summary', callback_data: 'cmd_summary:all' }]);
      }
      emptyButtons.push([
        { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
        { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
      ]);
      await this.sendMessage(
        botToken,
        chatId,
        `📊 <b>Today's Session Digest</b>\n\nNo closed trades recorded yet today${scopeLabel}.\n\n<i>Date: ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</i>`,
        emptyButtons
      );
      return;
    }

    const buttons: ITelegramInlineButton[][] = [];

    if (isSpecificSingleAccount) {
      // Single Account Deep Dive
      const acc = targetAccounts[0];
      const accTrades = trades;
      const curr = TelegramAlertService.getTradeCurrency(accTrades[0]) || acc.baseCurrency || 'USD';
      const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
      const locale = curr === 'INR' ? 'en-IN' : 'en-US';

      const wins = accTrades.filter((t) => (t.calculated?.netPnL || 0) > 0);
      const losses = accTrades.filter((t) => (t.calculated?.netPnL || 0) < 0);
      const winRate = count > 0 ? Number(((wins.length / count) * 100).toFixed(1)) : 0;
      const netPnL = accTrades.reduce((acc, t) => acc + (t.calculated?.netPnL || 0), 0);
      const grossPnL = accTrades.reduce((acc, t) => acc + (t.calculated?.grossPnL ?? t.calculated?.netPnL ?? 0), 0);
      const totalCosts = accTrades.reduce((acc, t) => acc + (t.calculated?.totalCosts || 0), 0);
      const netR = accTrades.reduce((acc, t) => acc + (t.calculated?.realizedRMultiple || 0), 0);

      let bestWin: any = null;
      let worstLoss: any = null;
      for (const t of accTrades) {
        const p = t.calculated?.netPnL || 0;
        if (p > 0 && (!bestWin || p > (bestWin.calculated?.netPnL || 0))) bestWin = t;
        if (p < 0 && (!worstLoss || p < (worstLoss.calculated?.netPnL || 0))) worstLoss = t;
      }

      const pnlSign = netPnL >= 0 ? '+' : '-';
      const rSign = netR >= 0 ? '+' : '';
      const grossSign = grossPnL >= 0 ? '+' : '-';

      let text =
        `📊 <b>Today's Performance: ${acc.name}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Total Trades : ${count}\n` +
        `Win / Loss   : ${wins.length}W / ${losses.length}L (${winRate}%)\n` +
        `Net PnL      : ${pnlSign}${sym}${Math.abs(netPnL).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `Harvested R  : ${rSign}${netR.toFixed(2)}R\n` +
        `Gross PnL    : ${grossSign}${sym}${Math.abs(grossPnL).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `Total Costs  : -${sym}${Math.abs(totalCosts).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `</pre>\n`;

      if (bestWin) {
        text += `🏆 <b>Best Win:</b> ${bestWin.symbol} (+${sym}${Math.abs(bestWin.calculated?.netPnL || 0).toFixed(2)})\n`;
      }
      if (worstLoss) {
        text += `🛑 <b>Max Loss:</b> ${worstLoss.symbol} (-${sym}${Math.abs(worstLoss.calculated?.netPnL || 0).toFixed(2)})\n`;
      }

      text += `\n<i>Date: ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} • ${acc.broker || 'Broker'}</i>`;

      buttons.push([
        { text: '🌐 View All Accounts Summary', callback_data: 'cmd_summary:all' },
        { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
      ]);

      await this.sendMessage(botToken, chatId, text, buttons);
      return;
    }

    // Multi-Account / Multi-Currency View:
    // Group trades strictly by accountId to NEVER aggregate cross-currency money
    const tradesByAccount = new Map<string, any[]>();
    for (const t of trades) {
      const accIdStr = String(t.accountId);
      if (!tradesByAccount.has(accIdStr)) {
        tradesByAccount.set(accIdStr, []);
      }
      tradesByAccount.get(accIdStr)!.push(t);
    }

    const sections: string[] = [];
    const accountButtons: ITelegramInlineButton[] = [];

    for (const [accIdStr, accTrades] of tradesByAccount.entries()) {
      const acc = accountMap.get(accIdStr);
      const accName = acc?.name || (acc?.broker ? `${acc.broker} Account` : 'Trading Account');
      const curr = TelegramAlertService.getTradeCurrency(accTrades[0]) || acc?.baseCurrency || 'USD';
      const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
      const locale = curr === 'INR' ? 'en-IN' : 'en-US';
      const flag = curr === 'USD' ? '🇺🇸' : (curr === 'INR' ? '🇮🇳' : '🌐');

      const accCount = accTrades.length;
      const wins = accTrades.filter((t) => (t.calculated?.netPnL || 0) > 0).length;
      const losses = accTrades.filter((t) => (t.calculated?.netPnL || 0) < 0).length;
      const winRate = Number(((wins / accCount) * 100).toFixed(1));
      const netPnL = accTrades.reduce((acc, t) => acc + (t.calculated?.netPnL || 0), 0);
      const netR = accTrades.reduce((acc, t) => acc + (t.calculated?.realizedRMultiple || 0), 0);

      const pnlSign = netPnL >= 0 ? '+' : '-';
      const rSign = netR >= 0 ? '+' : '';

      sections.push(
        `${flag} <b>${accName} (${curr})</b>\n` +
        `<pre>\n` +
        `Trades   : ${accCount} (${wins}W / ${losses}L • ${winRate}%)\n` +
        `Net PnL  : ${pnlSign}${sym}${Math.abs(netPnL).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `Harvest R: ${rSign}${netR.toFixed(2)}R\n` +
        `</pre>`
      );

      accountButtons.push({
        text: `${flag} ${accName}`,
        callback_data: `cmd_summary:${accIdStr}`,
      });
    }

    let text =
      `📊 <b>Today's Trading Performance Digest</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      sections.join('\n') + '\n' +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>Date: ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</i>`;

    if (accountButtons.length > 1) {
      const chunked: ITelegramInlineButton[][] = [];
      for (let i = 0; i < accountButtons.length; i += 2) {
        chunked.push(accountButtons.slice(i, i + 2));
      }
      buttons.push(...chunked);
    }
    buttons.push([
      { text: '🧠 AI Coach', callback_data: 'cmd_coach' },
      { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
      { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
    ]);

    await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Generates and dispatches Post-Session AI Coach Debrief via Telegram.
   */
  private static async handleCoachCommand(user: any, botToken: string, chatId: string | number, args: string[]): Promise<void> {
    const dateArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const targetDate = dateArg || new Date().toISOString().split('T')[0];
    const isForce = args.includes('force');

    await this.sendMessage(botToken, chatId, `🧠 <i>Consulting AI Trading Coach for ${targetDate}...</i>`);

    try {
      const debrief = await AiCoachService.getOrGenerateDebrief({
        userId: user._id,
        date: targetDate,
        forceRegenerate: isForce,
      });

      const scoreStars = '⭐'.repeat(debrief.disciplineScore) + '☆'.repeat(5 - debrief.disciplineScore);
      const isAi = debrief.isAiGenerated;
      const modelTag = isAi ? `🤖 ${debrief.modelUsed || 'Gemini Flash'}` : `⚡ Deterministic Quant Engine`;

      let text =
        `🧠 <b>SetupMint AI Coach Debrief</b>\n` +
        `📅 <b>Date:</b> <code>${debrief.date}</code> | <b>Discipline:</b> ${scoreStars} (${debrief.disciplineScore}/5)\n` +
        `Engine: <i>${modelTag}</i>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `🎯 <b>Verdict:</b> <code>${debrief.verdict}</code>\n\n` +
        `📋 <b>Executive Summary:</b>\n${debrief.summary}\n\n`;

      if (debrief.strengths?.length) {
        text += `💪 <b>Observed Strengths:</b>\n` +
          debrief.strengths.map((s) => `• ${s}`).join('\n') + `\n\n`;
      }

      if (debrief.leaks?.length) {
        text += `⚠️ <b>Identified Leaks & Tilts:</b>\n` +
          debrief.leaks.map((l) => `• ${l}`).join('\n') + `\n\n`;
      }

      text +=
        `🎯 <b>Non-Negotiable Rule for Tomorrow:</b>\n` +
        `<i>"${debrief.ruleForTomorrow}"</i>`;

      await this.sendMessage(botToken, chatId, text, [
        [
          { text: '🔄 Refresh Debrief', callback_data: `cmd_coach_force_${targetDate}` },
          { text: '📊 Daily Summary', callback_data: 'cmd_summary' },
        ],
        [
          { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
        ],
      ]);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Failed to generate AI Coach debrief: ${err.message}`);
    }
  }

  /**
   * Handles natural language /ask and /copilot commands via AiCopilotService.
   */
  private static async handleAskCommand(user: any, botToken: string, chatId: string | number, query: string): Promise<void> {
    if (!query || !query.trim()) {
      await this.sendMessage(
        botToken,
        chatId,
        `💡 <b>SetupMint AI Copilot</b>\n\n` +
          `Ask any question about your trades, psychology, win rates, or playbook edges!\n\n` +
          `<i>Examples:</i>\n` +
          `• <code>/ask how is my win rate on BankNifty?</code>\n` +
          `• <code>/ask how much did revenge trading cost me?</code>\n` +
          `• <code>/ask which strategy is most profitable?</code>\n` +
          `• <code>/ask what was my biggest loss this month?</code>`,
        [
          [
            { text: '📊 Win Rate', callback_data: 'cmd_ask_winrate' },
            { text: '🧠 Revenge Cost', callback_data: 'cmd_ask_revenge' },
          ],
          [
            { text: '🎯 Top Strategy', callback_data: 'cmd_ask_strategy' },
            { text: '📌 Live Cockpit', callback_data: 'cmd_refresh_cockpit' },
          ],
        ]
      );
      return;
    }

    try {
      const res = await AiCopilotService.askCopilot(user._id, { question: query.trim() });
      const msg = res.message;
      const modelTag = msg.modelUsed?.includes('Quant') ? '⚡ Quant Engine' : `🤖 ${msg.modelUsed || 'Gemini'}`;

      let text = `🧠 <b>SetupMint Copilot</b> [<i>${modelTag}</i>]\n\n`;
      text += msg.content
        .replace(/###\s+/g, '<b>')
        .replace(/\n##\s+/g, '\n<b>')
        .replace(/####\s+/g, '<b>')
        .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');

      await this.sendMessage(botToken, chatId, text, [
        [
          { text: '📊 View Trades', callback_data: 'cmd_trades' },
          { text: '🧠 AI Coach', callback_data: 'cmd_coach' },
        ],
        [
          { text: '📌 Live Cockpit', callback_data: 'cmd_refresh_cockpit' },
        ],
      ]);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Copilot error: ${err.message}`);
    }
  }

  /**
   * Pre-flight AI Sanity & Discipline Check command:
   * /check <symbol> [buy|sell] <entry> <sl> [tp]
   * e.g. /check XAUUSD BUY 2650 2640 2680
   * e.g. /check BANKNIFTY BUY 51200 51000 51600
   */
  private static async handlePreTradeCheckCommand(
    user: any,
    botToken: string,
    chatId: string | number,
    args: string[]
  ): Promise<void> {
    if (!args || args.length < 3) {
      await this.sendMessage(
        botToken,
        chatId,
        `🚦 <b>SetupMint AI Pre-Flight Validator</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `Evaluate your planned setup before executing to verify edge, R:R ratio, and tilt risk.\n\n` +
        `<b>Usage:</b>\n` +
        `<code>/check &lt;symbol&gt; &lt;buy|sell&gt; &lt;entry&gt; &lt;sl&gt; [tp]</code>\n\n` +
        `<b>Examples:</b>\n` +
        `• <code>/check XAUUSD BUY 2650 2640 2680</code>\n` +
        `• <code>/check BANKNIFTY BUY 51200 51050 51500</code>\n` +
        `• <code>/check ETHUSD SELL 3450 3480 3380</code>`
      );
      return;
    }

    const symbol = args[0].toUpperCase().trim();
    let direction: 'LONG' | 'SHORT' = 'LONG';
    let entryIdx = 1;

    if (args[1]?.toUpperCase() === 'BUY' || args[1]?.toUpperCase() === 'LONG') {
      direction = 'LONG';
      entryIdx = 2;
    } else if (args[1]?.toUpperCase() === 'SELL' || args[1]?.toUpperCase() === 'SHORT') {
      direction = 'SHORT';
      entryIdx = 2;
    }

    const entryPrice = parseFloat(args[entryIdx] || '0');
    const stopLossPrice = parseFloat(args[entryIdx + 1] || '0');
    const targetPrice = args[entryIdx + 2] ? parseFloat(args[entryIdx + 2]) : undefined;

    if (!entryPrice || !stopLossPrice) {
      await this.sendMessage(
        botToken,
        chatId,
        `❌ Invalid parameters. Please specify entry and stop loss price.\nExample: <code>/check XAUUSD BUY 2650 2640 2680</code>`
      );
      return;
    }

    await this.sendMessage(botToken, chatId, `⏳ <i>Evaluating ${symbol} setup with AI Quantitative Engine...</i>`);

    try {
      const result = await AiPreTradeCheckService.checkPreTrade(user._id, {
        symbol,
        direction,
        entryPrice,
        stopLossPrice,
        targetPrice,
      });

      const sym = user?.baseCurrency === 'USD' ? '$' : '₹';
      const verdictEmoji = result.verdict === 'APPROVED_HIGH_EDGE' ? '🟢' : result.verdict === 'PROCEED_WITH_DISCIPLINE' ? '🟡' : '🔴';
      const verdictLabel = result.verdictTitle || (result.verdict === 'APPROVED_HIGH_EDGE' ? 'APPROVED (HIGH EDGE)' : result.verdict === 'PROCEED_WITH_DISCIPLINE' ? 'CAUTION (REDUCED SIZE)' : 'REJECTED (HIGH RISK)');

      let checkListHtml = '';
      if (result.keyChecks && result.keyChecks.length > 0) {
        checkListHtml = `\n📋 <b>Pre-Flight Verification:</b>\n` + result.keyChecks.map(c => `${c.passed ? '✅' : c.severity === 'CRITICAL' ? '❌' : '⚠️'} <i>${c.text}</i>`).join('\n') + '\n';
      }

      const cardHtml =
        `${verdictEmoji} <b>SetupMint AI Pre-Flight Verdict: ${verdictLabel}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📌 <b>Asset:</b> ${symbol} (${direction})\n` +
        `🎯 <b>Entry:</b> ${entryPrice} • <b>SL:</b> ${stopLossPrice}${targetPrice ? ` • <b>TP:</b> ${targetPrice}` : ''}\n` +
        `⚖️ <b>R:R Ratio:</b> <code>1:${result.riskRewardRatio || 'N/A'}</code> • <b>Edge Score:</b> <code>${result.edgeScore}/100</code>\n` +
        `🛡️ <b>Day Loss Buffer:</b> <code>${result.todayContext?.dailyLossRemaining !== undefined ? `${sym}${result.todayContext.dailyLossRemaining.toFixed(2)}` : 'OK'}</code> | <b>Tilt Risk:</b> <code>${result.tiltRisk}</code>\n` +
        checkListHtml +
        `\n💡 <b>AI Verdict Summary:</b>\n` +
        `<i>"${result.summary}"</i>\n\n` +
        `📊 <b>Historical Context (${symbol}):</b> <code>${result.historicalEdge?.winRate?.toFixed(1) || '0'}% WR</code> | <code>${result.historicalEdge?.profitFactor?.toFixed(2) || '0.00'} PF</code> (${result.historicalEdge?.sampleSize || 0} trades)`;

      const buttons: ITelegramInlineButton[][] = [];
      const isGold = symbol.includes('XAU') || symbol === 'GOLD';
      const isEth = symbol.includes('ETH');
      if (result.verdict !== 'WARNING_HIGH_RISK') {
        if (isGold) {
          buttons.push([{ text: `⚡ Execute Gold (${direction})`, callback_data: `quick_xau_${direction.toLowerCase()}` }]);
        } else if (isEth) {
          buttons.push([{ text: `⚡ Execute ETH (${direction})`, callback_data: `quick_eth_${direction.toLowerCase()}` }]);
        }
      }
      buttons.push([
        { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
        { text: '🧠 Ask AI Copilot', callback_data: 'cmd_coach' },
      ]);

      await this.sendMessage(botToken, chatId, cardHtml, buttons);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Pre-trade check failed: ${err.message}`);
    }
  }

  /**
   * Unsupervised Edge & Leak Mining command:
   * /edge or /leaks
   */
  private static async handleEdgeMiningCommand(
    user: any,
    botToken: string,
    chatId: string | number
  ): Promise<void> {
    await this.sendMessage(botToken, chatId, '⛏️ <i>Mining historical trade distributions for edges & leaks...</i>');

    try {
      const report = await AiEdgeMinerService.mineInsights({ userId: user._id, limit: 250 });

      if (!report.insights || report.insights.length === 0) {
        await this.sendMessage(
          botToken,
          chatId,
          `📊 <b>Statistical Edge Mining</b>\n\nSample size too small (<5 closed trades). Log more trades to unlock automated cluster analysis!`
        );
        return;
      }

      const edges = report.insights.filter(i => i.verdict === 'POSITIVE_EDGE');
      const leaks = report.insights.filter(i => i.verdict === 'CRITICAL_LEAK');

      let edgesText = '';
      if (edges.length > 0) {
        edgesText = `\n🟢 <b>Top Statistical Edges:</b>\n` + edges.slice(0, 3).map(e => `• <b>${e.title}:</b> ${e.comparisonBaseline}`).join('\n') + '\n';
      }

      let leaksText = '';
      if (leaks.length > 0) {
        leaksText = `\n🔴 <b>Critical Execution Leaks:</b>\n` + leaks.slice(0, 3).map(l => `• <b>${l.title}:</b> ${l.comparisonBaseline}\n  <i>Fix: ${l.actionableDirective}</i>`).join('\n') + '\n';
      }

      const reportHtml =
        `⛏️ <b>SetupMint AI Unsupervised Edge Report</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📈 <b>Sample Size:</b> <code>${report.totalTradesSampled} Trades</code>\n` +
        `🎯 <b>Baseline Win Rate:</b> <code>${report.overallWinRate.toFixed(1)}%</code> | <b>Profit Factor:</b> <code>${report.overallProfitFactor.toFixed(2)}</code>\n` +
        edgesText +
        leaksText +
        `\n💡 <i>Insights generated via multidimensional cluster telemetry (Time-of-Day, Day-of-Week, Holding Time).</i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '🧠 Ask Copilot About Leaks', callback_data: 'cmd_coach' },
          { text: '📊 Live /pnl', callback_data: 'cmd_pnl' },
        ],
      ];

      await this.sendMessage(botToken, chatId, reportHtml, buttons);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Edge mining failed: ${err.message}`);
    }
  }

  /**
   * 1-Tap Lock All Open Positions to Breakeven
   */
  private static async handleLockAllBreakeven(
    user: any,
    botToken: string,
    chatId: string | number
  ): Promise<void> {
    const allAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    const openTrades = await Trade.find({
      userId: user._id,
      accountId: { $in: allAccountIds },
      status: 'OPEN',
    });

    if (!openTrades || openTrades.length === 0) {
      await this.sendMessage(botToken, chatId, 'ℹ️ No active open positions found to protect.');
      return;
    }

    let lockedCount = 0;
    for (const trade of openTrades) {
      const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? (trade as any).entryPrice ?? 0);
      if (entryPrice > 0) {
        const tick = (trade as any).tickSize || 0.1;
        const bePrice = trade.direction === 'LONG' ? entryPrice + tick * 2 : entryPrice - tick * 2;
        try {
          await ExecutionPipelineService.execute({
            userId: user._id.toString(),
            accountId: trade.accountId,
            tradeId: trade._id.toString(),
            action: 'MODIFY_STOP_LOSS',
            executeBroker: true,
            isAutomated: false,
            payload: {
              stopPrice: bePrice,
            },
          });
          lockedCount++;
        } catch {}
      }
    }

    await this.sendMessage(
      botToken,
      chatId,
      `🛡️ <b>True Breakeven Protected!</b>\n\nSuccessfully locked Stop Loss to entry + fees on <b>${lockedCount} of ${openTrades.length} open position(s)</b>.`
    );
  }

  /**
   * Dispatches an alert with deduplication and rich institutional layout.
   */
  static async sendAlert(payload: ITelegramAlertPayload): Promise<boolean> {
    const { botToken, chatId, title, body, severity = 'WARNING', metrics, progressBar, buttons, disableNotification = false } = payload;
    if (!botToken || !chatId) return false;

    const realToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!realToken) return false;
    const metricIdentity = metrics?.Ticket || (metrics as any)?.ExecutionId || '';
    const dedupeKey = metricIdentity ? `${chatId}:${title}:${metricIdentity}` : `${chatId}:${title}:${body.slice(0, 30)}`;
    const now = Date.now();
    const lastSent = this.recentAlerts.get(dedupeKey);
    // For broker token / session expiry notices, enforce a 15-minute debounce to prevent alert spam
    const isSessionOrExpiryAlert = title.includes('Expired') || title.includes('Expiring') || title.includes('Session Expired') || title.includes('Session Expiry');
    const effectiveDebounceMs = isSessionOrExpiryAlert ? 15 * 60 * 1000 : this.DEBOUNCE_MS;
    if (lastSent && now - lastSent < effectiveDebounceMs) {
      return false;
    }
    this.recentAlerts.set(dedupeKey, now);

    const icon =
      severity === 'CRITICAL'
        ? '🚨 <b>CRITICAL RISK ALERT</b>'
        : severity === 'WARNING'
        ? '⚠️ <b>WARNING ALERT</b>'
        : severity === 'SUCCESS'
        ? '🎯 <b>EXECUTION MILESTONE</b>'
        : 'ℹ️ <b>SETUPMINT NOTICE</b>';

    let message = `${icon}\n<b>${title}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${body}`;

    if (metrics && Object.keys(metrics).length > 0) {
      let metricsText = '<pre>\n';
      const maxKeyLen = Math.max(...Object.keys(metrics).map((k) => k.length));
      for (const [k, v] of Object.entries(metrics)) {
        metricsText += `${k.padEnd(maxKeyLen + 1)}: ${v}\n`;
      }
      metricsText += '</pre>';
      message += `\n\n${metricsText}`;
    }

    if (progressBar) {
      const bar = this.renderProgressBar(progressBar.percent);
      message += `\n<b>${progressBar.label}:</b> <code>${bar}</code>`;
    }

    message += `\n\n<i>Time: ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</i>`;

    try {
      await this.sendMessage(realToken, chatId, message, buttons, disableNotification);
      return true;
    } catch (e: any) {
      console.warn(`[TelegramAlertService] Alert failed: ${e.message}`);
      return false;
    }
  }

  /**
   * Dispatches real-time Risk-to-Reward (RR) milestone alerts (1:1, 1:2, 1:3, etc.)
   * to the trader's Telegram whether auto-execution is armed or not.
   */
  static async notifyRRMilestone(
    user: any,
    trade: any,
    milestone: {
      multipleR: number;
      rrLabel: string; // e.g. "1:1", "1:2", "1:3"
      currentLtp: number;
      floatingNetPnL: number;
      currentR: number;
      entryPrice: number;
      stopLoss?: number;
      initialStopLoss?: number;
      autoExecuteArmed: boolean;
      actionTaken?: string;
      stepName?: string;
      executedQty?: number;
      newStopLoss?: number;
    }
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
      return false;
    }
    if (settings.telegramAlertEvents && settings.telegramAlertEvents.ladderMilestoneReached === false) {
      return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    // Check user-level quiet hours
    if (this.isQuietHoursActive(settings.quietHours)) {
      return false;
    }

    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const roundLtp = Number(milestone.currentLtp.toFixed(2));
    const pnlSign = milestone.floatingNetPnL >= 0 ? '+' : '';
    const tradeId = trade._id ? trade._id.toString() : String(trade.id || '');

    const title = milestone.autoExecuteArmed && milestone.actionTaken
      ? `⚡ ${milestone.rrLabel} RR Reached & Auto-Executed: ${trade.symbol}`
      : `🎯 ${milestone.rrLabel} RR Milestone Reached: ${trade.symbol}`;

    let body = `<b>${milestone.rrLabel} Risk-to-Reward Milestone Achieved (+${milestone.multipleR}.0R)</b>\n\n` +
      `<b>Instrument:</b> <code>${trade.symbol}</code> (${trade.direction})\n` +
      `<b>Execution Mode:</b> ${milestone.autoExecuteArmed ? '⚡ Auto-Execution Armed' : '✋ Manual Execution (Auto-Execution OFF)'}\n` +
      `<b>Current Floating R:</b> <code>+${milestone.currentR.toFixed(2)}R</code>\n`;

    if (milestone.autoExecuteArmed && milestone.actionTaken) {
      body += `<b>Action Executed:</b> <i>${milestone.actionTaken}</i>\n`;
      if (milestone.executedQty) body += `<b>Executed Lots/Qty:</b> ${milestone.executedQty}\n`;
      if (milestone.newStopLoss) body += `<b>Trailed Stop Loss:</b> ${sym}${milestone.newStopLoss.toFixed(2)}\n`;
    } else {
      body += `<i>Action Required: Consider locking Breakeven or booking partial profit to protect gains.</i>\n`;
    }

    const metrics: Record<string, string> = {
      LTP: `${sym}${roundLtp}`,
      Entry: `${sym}${milestone.entryPrice.toFixed(2)}`,
      FloatingPnL: `${pnlSign}${sym}${milestone.floatingNetPnL.toFixed(2)}`,
      StopLoss: milestone.newStopLoss
        ? `${sym}${milestone.newStopLoss.toFixed(2)} (Trailed)`
        : milestone.stopLoss
        ? `${sym}${milestone.stopLoss.toFixed(2)}`
        : 'NONE',
      MilestoneRR: `${milestone.rrLabel} (+${milestone.multipleR}.0R)`,
    };

    // Format: x:tradeId:actionCode:cardVersion:renderLtp
    const buttons: ITelegramInlineButton[][] = [];
    if (!milestone.autoExecuteArmed) {
      buttons.push([
        { text: '🛡️ Lock True BE', callback_data: `x:${tradeId}:BE:1:${roundLtp}` },
        { text: '🎯 Book 50%', callback_data: `x:${tradeId}:B50:1:${roundLtp}` },
      ]);
      buttons.push([
        { text: '🚨 Close Position', callback_data: `x:${tradeId}:E:1:${roundLtp}` },
        { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
      ]);
    } else {
      buttons.push([
        { text: '🎯 Book 50%', callback_data: `x:${tradeId}:B50:1:${roundLtp}` },
        { text: '🚨 Close Position', callback_data: `x:${tradeId}:E:1:${roundLtp}` },
      ]);
      buttons.push([
        { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
      ]);
    }

    return await this.sendAlert({
      botToken,
      chatId,
      title,
      body,
      severity: 'SUCCESS',
      metrics,
      buttons,
      disableNotification: false,
    });
  }

  /**
   * Triggered when a new trade is opened or synced from MT5 / Brokers.
   * Generates the Institutional All-in-One Execution Card with risk ledger,
   * automated ladder blueprint, macro radar, and drilldown telemetry.
   */
  static async notifyTradeOpened(user: any, trade: any, initialStopLoss?: number): Promise<void> {
    // Clear any pre-order submenu state immediately so cockpit flips to active positions
    TelegramAlertService.clearSubmenu(user._id);

    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;
    if (settings.telegramAlertEvents && settings.telegramAlertEvents.tradeOpened === false) return;

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    if (!botToken) return;
    const chatId = settings.telegramPinnedCockpitChatId || settings.telegramChatId;

    const ticket = Mt5CommandService.extractTicket(trade);
    const tradeIdentity = ticket ? `MT5_${ticket}` : String(trade._id || trade.id || 'new');

    // Deduplication check: avoid double-sending for same trade/ticket within 60 seconds
    const dedupeKey = `${chatId}:trade_opened:${tradeIdentity}`;
    const now = Date.now();
    const lastSent = this.recentAlerts.get(dedupeKey);
    if (lastSent && now - lastSent < 60000) {
      return;
    }
    this.recentAlerts.set(dedupeKey, now);

    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const mult = trade.contractMultiplier || trade.simpleExecution?.contractMultiplier || 1;
    const qty = Number(trade.quantity || trade.simpleExecution?.quantity || 1);
    const entry = Number(trade.entryPrice || trade.simpleExecution?.entryPrice || trade.calculated?.averageEntryPrice || 0);
    const sl = initialStopLoss ?? trade.risk?.initialStopLoss ?? trade.risk?.currentStopLoss ?? trade.stopLoss ?? 'None';
    const numSl = sl !== 'None' ? Number(sl) : 0;

    const isLong = (trade.direction as string) === 'LONG' || (trade.direction as string) === 'BUY';
    const sideEmoji = isLong ? '🟢' : '🔴';
    const sideStr = isLong ? 'BUY (LONG)' : 'SELL (SHORT)';

    const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
    const isEth = (trade.symbol || '').includes('ETH');
    const isBtc = (trade.symbol || '').includes('BTC');
    const symEmoji = isGold ? '🟡' : isEth ? '🔷' : isBtc ? '🪙' : '📊';

    const defaultPts = isGold ? 4.0 : 15.0;
    const riskDist = (numSl > 0 && entry > 0) ? Math.abs(entry - numSl) : defaultPts;
    const riskAmt = numSl > 0 ? (riskDist * qty * mult) : (trade.risk?.plannedRiskAmount || (riskDist * qty * mult));
    const priceDecimals = isGold ? 2 : (entry < 10 ? 4 : 2);

    // Account & Prop firm resolution
    let accountName = 'MT5 Account';
    let isPropFirm = false;
    let equity = 10000;
    let maxDailyLoss = 500;

    try {
      if (trade.accountId) {
        const account = (await TradingAccount.findById(trade.accountId).lean()) as any;
        if (account) {
          accountName = account.name || account.broker || 'MT5';
          equity = Number(account.balance || account.currentEquity || 10000);
          maxDailyLoss = Number(account.riskRules?.maxDailyLoss || account.profile?.maxDailyLoss || 500);
          isPropFirm = Boolean(
            account.accountType === 'PROP_FIRM' ||
            account.profile?.accountType === 'PROP_FIRM' ||
            /the5ers|ftmo|mff|fundingpips/i.test(account.name || '') ||
            trade.tags?.includes('PROP_FIRM')
          );
        }
      }
    } catch {
      // Fallback defaults
    }

    const riskPct = equity > 0 && riskAmt > 0 ? ((riskAmt / equity) * 100).toFixed(2) : null;
    const riskDistStr = numSl > 0 ? `${riskDist.toFixed(priceDecimals)} pts` : 'No Stop';
    const spreadPts = trade.simpleExecution?.spreadPoints != null ? `${trade.simpleExecution.spreadPoints} pts` : null;
    const spreadStr = spreadPts ? ` (Spread: ${spreadPts})` : '';
    const unitsStr = mult > 1 ? ` (${(qty * mult).toLocaleString()} units)` : '';

    // Automated Ladder Blueprint parameters
    const t1MultipleR = settings?.t1MultipleR || 2.0;
    const t1ExitRatio = settings?.t1ExitRatio || 0.5;
    const t1TargetPrice = Number((isLong ? entry + t1MultipleR * riskDist : entry - t1MultipleR * riskDist).toFixed(priceDecimals));
    const t1Lots = (qty * t1ExitRatio).toFixed(2);
    const t1Pct = Math.round(t1ExitRatio * 100);
    const autoStatus = settings?.defaultAutoExecute ? '🟢 ON' : '⚪ OFF';
    const trailingAction = settings?.t1TrailingAction || 'TRUE_BE_WITH_FEES';
    const trailingLabel =
      trailingAction === 'TRUE_BE_WITH_FEES'
        ? 'True BE (+Spread Buffer)'
        : trailingAction === 'BE_AT_ENTRY'
        ? 'BE at Entry'
        : trailingAction === 'TRAIL_1R'
        ? 'Trail +1.0R'
        : trailingAction;
    const isFreeRunner = settings?.isFreeRunner ?? true;
    const runnerLabel = isFreeRunner ? 'ACTIVE — TP Cleared (0.0)' : 'Capped Target';
    const givebackEnabled = settings?.givebackAutoExitEnabled ?? false;
    const givebackMinPeakR = settings?.givebackMinPeakR || 1.5;
    const givebackMaxPct = settings?.givebackMaxPercent || 35;
    const givebackLabel = givebackEnabled ? `Auto-exit on ${givebackMaxPct}% drop from ≥ +${givebackMinPeakR}R` : 'Manual';

    // Prop Firm Shield: ONLY shown if isPropFirm === true (omitted on live accounts)
    let propFirmSection = '';
    if (isPropFirm) {
      propFirmSection =
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `🏛️ <b>PROP FIRM SHIELD</b>\n` +
        `• <b>Max Daily Loss Limit</b>: ${sym}${maxDailyLoss.toFixed(2)}\n` +
        `• <b>Daily Drawdown Room</b> : ${sym}${maxDailyLoss.toFixed(2)} left\n`;
    }

    // Macro News Radar: checks for impending high-impact economic events within 2 hours
    let macroRadarSection = '🟢 <b>RADAR</b>: Clear skies (No high-impact news in next 2h)';
    try {
      const upcomingNews = await EconomicCalendarService.getUpcomingGoldNews(new Date(), 2);
      if (upcomingNews && upcomingNews.length > 0) {
        const nextEvent = upcomingNews[0];
        const minsUntil = Math.max(1, Math.round((new Date(nextEvent.timestamp).getTime() - Date.now()) / 60000));
        macroRadarSection = `⚠️ <b>RADAR</b>: ${nextEvent.title} in ${minsUntil}m (${nextEvent.country})`;
      }
    } catch {
      // Keep clear skies default
    }

    // Clean tactical buttons (no dollar values) + Tier 2 Drilldown buttons
    const openedButtons: ITelegramInlineButton[][] = [];
    if (ticket) {
      openedButtons.push([
        { text: '🛡️ Lock BE', callback_data: `pos_be:${ticket}` },
        { text: '🚫 Free Runner (TP=0)', callback_data: `pos_removetp:${ticket}` },
      ]);
      openedButtons.push([
        { text: '⚡ Book 50%', callback_data: `pos_half:${ticket}` },
        { text: '📈 Trail +1R', callback_data: `pos_trail:${ticket}` },
      ]);
      openedButtons.push([
        { text: '🚨 Close (100%)', callback_data: `pos_close:${ticket}` },
        { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
      ]);
      openedButtons.push([
        { text: '📋 Full Telemetry', callback_data: `drill_telem:${ticket}` },
        { text: '🎯 Ladder Blueprint', callback_data: `drill_ladder:${ticket}` },
      ]);
    } else {
      openedButtons.push([
        { text: '🛡️ Lock BE', callback_data: `x:${trade._id}:BE:1:${entry}` },
        { text: '⚡ Book 50%', callback_data: `x:${trade._id}:B50:1:${entry}` },
      ]);
      openedButtons.push([
        { text: '🚨 Close (100%)', callback_data: `x:${trade._id}:E:1:${entry}` },
        { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
      ]);
      openedButtons.push([
        { text: '📋 Full Telemetry', callback_data: `drill_telem_id:${trade._id}` },
        { text: '🎯 Ladder Blueprint', callback_data: `drill_ladder_id:${trade._id}` },
      ]);
    }

    const message =
      `🚀 <b>NEW TRADE OPENED & SYNCED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<b>Symbol</b>    : ${symEmoji} <b>${trade.symbol}</b>\n` +
      `<b>Side</b>      : ${sideEmoji} <b>${sideStr}</b>\n` +
      `<b>Volume</b>    : <b>${qty.toFixed(2)} Lots</b>${unitsStr}\n` +
      `<b>Fill Price</b>: <b>${sym}${entry.toFixed(priceDecimals)}</b>${spreadStr}\n` +
      (ticket ? `<b>Ticket</b>    : <code>#${ticket}</code> | <i>${accountName}</i>\n` : `<b>Account</b>   : <i>${accountName}</i>\n`) +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<b>RISK & SIZING LEDGER</b>\n` +
      `• <b>Stop Loss</b>   : <code>${numSl > 0 ? `${sym}${numSl.toFixed(priceDecimals)}` : 'NO STOP (NAKED)'}</code> (${riskDistStr})\n` +
      `• <b>${sym === '₹' ? 'Capital Risk' : 'Dollar Risk'}</b> : <b>${sym}${Number(riskAmt).toFixed(2)}</b>${riskPct ? ` (${riskPct}% Eq)` : ''}\n` +
      `• <b>Target 1</b>    : <code>${sym}${t1TargetPrice}</code> (+${t1MultipleR.toFixed(1)}R)\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<b>AUTOMATED LADDER BLUEPRINT</b> (Auto: ${autoStatus})\n` +
      `• <b>T1 (+${t1MultipleR.toFixed(1)}R)</b>    : ${sym}${t1TargetPrice} ➔ Closes ${t1Lots} Lots (${t1Pct}%)\n` +
      `• <b>Trailing SL</b> : ${trailingLabel}\n` +
      `• <b>Runner Mode</b> : ${runnerLabel}\n` +
      `• <b>Anti-Greed</b>  : ${givebackLabel}\n` +
      propFirmSection +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `${macroRadarSection}`;

    await this.sendMessage(botToken, chatId, message, openedButtons);

    // Automatically pin (or update in-place) the live cockpit with open positions and dynamic action triggers
    await this.autoPinOrUpdateCockpit(user).catch(() => {});
  }

  /**
   * Triggered when an open trade is closed: marks all AlertState records RESOLVED and strips keyboard buttons.
   */
  static async notifyTradeClosed(
    user: any,
    trade: any,
    outcome: { netPnL: number; realizedR?: number; exitPrice: number; exitReason?: string }
  ): Promise<void> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    if (!botToken) return;
    const chatId = settings.telegramChatId;

    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);

    // 1. Resolve all AlertState records for this trade
    const activeAlerts = await AlertState.find({
      userId: user._id,
      tradeId: trade._id,
      state: { $ne: 'RESOLVED' },
    });

    for (const a of activeAlerts) {
      if (a.messageId) {
        try {
          await this.editMessageText(
            botToken,
            chatId,
            a.messageId,
            `🏁 <b>Position Closed</b> at ${sym}${outcome.exitPrice} (${outcome.netPnL >= 0 ? '+' : ''}${sym}${outcome.netPnL.toFixed(2)}).\n` +
            `<i>Buttons disabled. Trade archived in journal.</i>`,
            []
          );
        } catch {
          // Swallow edit error
        }
      }
    }

    await AlertState.updateMany(
      { userId: user._id, tradeId: trade._id },
      { $set: { state: 'RESOLVED', resolvedAt: new Date() } }
    );

    if (settings.telegramAlertEvents && settings.telegramAlertEvents.tradeClosed === false) return;

    // Deduplication Guard: Check if a TRADE_CLOSED notification was already sent for this trade
    const existingClosedAlert = await AlertState.findOne({
      userId: user._id,
      tradeId: trade._id,
      type: 'TRADE_CLOSED',
    });
    if (existingClosedAlert) return;

    const entryPrice = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? trade.entryPrice ?? 0);
    const exitPrice = outcome.exitPrice || Number(trade.simpleExecution?.exitPrice ?? trade.calculated?.averageExitPrice ?? 0);
    const isLong = trade.direction === 'LONG';
    const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
    const pipDiv = isGold ? 0.10 : (trade.exchange === 'FOREX' ? 0.0001 : 1.0);

    const harvestedPoints = isLong ? (exitPrice - entryPrice) : (entryPrice - exitPrice);
    const harvestedPips = harvestedPoints / pipDiv;

    const mfePoints = Number(trade.calculated?.excursion?.mfePoints ?? trade.calculated?.liveMfeSummary?.maxFavorablePoints ?? Math.max(0, harvestedPoints));
    const maePoints = Number(trade.calculated?.excursion?.maePoints ?? trade.calculated?.liveMfeSummary?.maxDrawdownPoints ?? 0);
    const mfePips = mfePoints / pipDiv;
    const maePips = maePoints / pipDiv;

    const peakPrice = isLong ? entryPrice + mfePoints : entryPrice - mfePoints;
    const captureEfficiency = mfePoints > 0 ? Math.max(0, Math.min(100, (harvestedPoints / mfePoints) * 100)) : (harvestedPoints > 0 ? 100 : 0);

    let rating = '🔵 BREAKEVEN / NEUTRAL';
    if (outcome.netPnL > 0) {
      if (captureEfficiency >= 75) rating = '🟢 EXCELLENT (Harvested 75%+ of Peak Run)';
      else if (captureEfficiency >= 45) rating = '🟡 SOLID (Captured 45%+ of Peak Run)';
      else rating = '🟠 GAVE BACK GAINS (Left >55% profit on table)';
    } else if (outcome.netPnL < 0) {
      if (Math.abs(harvestedPips) <= 35) rating = '🔵 CONTROLLED RISK (Disciplined Stop Loss)';
      else rating = '🛑 HIGH LOSS (Exceeded Standard Risk Budget)';
    }

    const isWin = outcome.netPnL > 0;
    const sign = outcome.netPnL >= 0 ? '+' : '';
    const rSign = (outcome.realizedR || 0) >= 0 ? '+' : '';
    const rMultiple = outcome.realizedR !== undefined ? outcome.realizedR : 0;
    const rLabel = rMultiple !== 0 ? ` · 1:${Math.abs(rMultiple).toFixed(1)} RR (${rSign}${rMultiple.toFixed(2)}R)` : '';

    await this.sendAlert({
      botToken: settings.telegramBotToken,
      chatId: settings.telegramChatId,
      title: `${isWin ? '🏁 Trade Closed in Profit' : '🛑 Trade Closed in Loss'}: ${trade.symbol}${rLabel}`,
      body: `<b>Post-Trade Efficiency Scorecard:</b>\n` +
        `Harvested <b>${harvestedPips >= 0 ? '+' : ''}${harvestedPips.toFixed(1)} pips</b> (${captureEfficiency.toFixed(1)}% efficiency).\n` +
        `Execution Rating: <b>${rating}</b>\n\n` +
        `🎙️ <b>Voice Debrief:</b> Hold 🎙️ mic in Telegram to attach an audio reflection to this trade's journal.`,
      severity: isWin ? 'SUCCESS' : 'WARNING',
      metrics: {
        Symbol: trade.symbol,
        Direction: trade.direction,
        Result: `${sign}${sym}${outcome.netPnL.toFixed(2)} (${rSign}${(outcome.realizedR || 0).toFixed(2)}R)`,
        EntryExit: `${sym}${entryPrice.toFixed(2)} → ${sym}${exitPrice.toFixed(2)}`,
        Harvested: `${harvestedPips >= 0 ? '+' : ''}${harvestedPips.toFixed(1)} pips`,
        PeakRunMFE: `+${mfePips.toFixed(1)} pips (${sym}${peakPrice.toFixed(2)})`,
        MaxDrawdownMAE: `-${maePips.toFixed(1)} pips`,
        Efficiency: `${captureEfficiency.toFixed(1)}% of potential`,
        ExitReason: outcome.exitReason || 'Market Exit / TP / SL',
      },
      buttons: [
        [
          { text: '🎙️ Record Voice Debrief', callback_data: `pos_voice_hint:${trade._id}` },
          { text: '📊 Daily Summary', callback_data: `cmd_summary:${trade.accountId || ''}` },
        ],
        [
          { text: '🛡️ Prop Risk (/risk)', callback_data: 'cmd_risk' },
          { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
        ],
      ],
    });

    // Persist idempotency marker so repeated sync/backfill passes never re-send this closed alert
    if (trade._id) {
      await AlertState.updateOne(
        { userId: user._id, tradeId: trade._id, type: 'TRADE_CLOSED' },
        {
          $setOnInsert: {
            userId: user._id,
            tradeId: trade._id,
            type: 'TRADE_CLOSED',
            state: 'RESOLVED',
            severity: isWin ? 0 : 2,
            chatId: String(chatId),
            resolvedAt: new Date(),
          },
        },
        { upsert: true }
      ).catch(() => {});
    }

    // Automatically refresh pinned cockpit card to reflect trade closure (removes closed trade or reverts to FLAT)
    await this.updatePinnedCockpitMessage(user).catch(() => {});
  }

  /**
   * Triggered when account loss reaches warning (75%) or breach (100%) of daily loss limit.
   */
  static async notifyDailyLoss(
    user: any,
    currentLoss: number,
    dailyLimit: number,
    percent: number,
    accountMeta?: { accountId?: string; accountName?: string; currency?: string }
  ): Promise<void> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;
    if (settings.telegramAlertEvents && settings.telegramAlertEvents.dailyLossBreached === false) return;

    const isBreach = percent >= 100;
    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    if (!botToken) return;
    const chatId = settings.telegramChatId;
    const now = new Date();

    const alertTradeKey =
      accountMeta?.accountId && mongoose.Types.ObjectId.isValid(accountMeta.accountId)
        ? new mongoose.Types.ObjectId(accountMeta.accountId)
        : null;

    // Check state machine for DAILY_LOSS (scoped per account so Elefin USD & FYERS INR track independently)
    const alertState = await AlertState.findOne({
      userId: user._id,
      tradeId: alertTradeKey,
      type: 'DAILY_LOSS',
    });

    const snapshot: AlertStateSnapshot | null = alertState
      ? {
          state: alertState.state as AlertLifecycle,
          severity: alertState.severity,
          enterCount: alertState.enterCount,
          firstAt: alertState.firstAt,
          lastSentAt: alertState.lastSentAt,
          clearedAt: alertState.clearedAt,
          snoozedUntil: alertState.snoozedUntil,
          pingCount: alertState.pingCount,
        }
      : null;

    const decision = evaluateAlert(
      snapshot,
      {
        type: 'DAILY_LOSS',
        severity: isBreach ? 3 : 2,
        metricValue: new Decimal(percent),
        now,
      },
      DEFAULT_ALERT_POLICIES.DAILY_LOSS
    );

    if (decision.action === 'SKIP') return;

    const resolvedCurr = String(
      accountMeta?.currency || (user?.baseCurrency === 'USD' || user?.profile?.currency === 'USD' ? 'USD' : 'INR')
    ).toUpperCase();
    const sym = resolvedCurr === 'USD' ? '$' : resolvedCurr === 'EUR' ? '€' : resolvedCurr === 'GBP' ? '£' : '₹';
    const accLabel = accountMeta?.accountName ? `${accountMeta.accountName} (${resolvedCurr})` : resolvedCurr;

    await this.sendAlert({
      botToken: settings.telegramBotToken,
      chatId: settings.telegramChatId,
      title: isBreach
        ? `🚨 CRITICAL: ${accLabel} Daily Loss Limit Breached!`
        : `⚠️ WARNING: ${accLabel} Daily Loss Threshold Reached`,
      body: isBreach
        ? `${accLabel} daily loss limit of ${sym}${dailyLimit.toLocaleString(resolvedCurr === 'INR' ? 'en-IN' : 'en-US')} has been 100% BREACHED. Stop trading immediately!`
        : `${accLabel} cumulative day loss reached ${percent.toFixed(0)}% of your allowed daily risk limit. Exercise extreme caution.`,
      severity: isBreach ? 'CRITICAL' : 'WARNING',
      metrics: {
        Account: accLabel,
        CurrentLoss: `-${sym}${currentLoss.toFixed(2)}`,
        DailyLimit: `${sym}${dailyLimit.toFixed(2)}`,
        UsedPercent: `${percent.toFixed(1)}%`,
      },
      progressBar: {
        label: `${accLabel} Daily Risk Exhausted`,
        percent,
      },
      buttons: [
        [{ text: '🚨 Flatten All Positions', callback_data: 'panic_prompt' }],
      ],
      disableNotification: !isBreach,
    });

    await AlertState.findOneAndUpdate(
      { userId: user._id, tradeId: alertTradeKey, type: 'DAILY_LOSS' },
      {
        $set: {
          state: 'ACTIVE',
          severity: isBreach ? 3 : 2,
          enterCount: decision.action === 'SEND_NEW' ? decision.enterCount : (alertState?.enterCount || 1),
          lastSentAt: now,
          chatId: String(chatId),
        },
      },
      { upsert: true }
    );
  }

  /**
   * Dispatches an executive Behavioral Anti-Tilt & Revenge-Trading Lockout Card via Telegram.
   */
  static async notifyAntiTiltLockout(
    user: any,
    consecutiveLosses: number,
    streakLossSum: number,
    durationMins: number,
    isLockoutActive: boolean
  ): Promise<void> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;

    let botToken = settings.telegramBotToken;
    botToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!botToken) return;
    const chatId = settings.telegramChatId;

    const sym = user?.baseCurrency === 'USD' || user?.profile?.currency === 'USD' ? '$' : '₹';

    const cardTitle = isLockoutActive
      ? '🛑 <b>BEHAVIORAL ANTI-TILT LOCKOUT ENGAGED</b>'
      : '⚠️ <b>PSYCHOLOGICAL TILT WARNING: 3 CONSECUTIVE LOSSES</b>';

    const lockoutDirective = isLockoutActive
      ? `🔒 <b>Discipline Lockout:</b> Active for <b>${durationMins} minutes</b>. All new order entries on SetupMint & Telegram are strictly blocked to protect capital.`
      : `⚠️ <b>Revenge Risk:</b> You have taken ${consecutiveLosses} losses in a row. High risk of dopamine-seeking revenge entries.`;

    const bodyHtml =
      `${cardTitle}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📉 <b>Streak Status:</b> <code>${consecutiveLosses} Consecutive Losses Today</code>\n` +
      `💸 <b>Loss Accumulated:</b> <code>-${sym}${streakLossSum.toFixed(2)}</code>\n\n` +
      `${lockoutDirective}\n\n` +
      `🧠 <b>AI Coach Directive:</b>\n` +
      `<i>"Step away from the screen immediately. Walk for 15 minutes. Record a voice reflection to reset your mindset before looking at the market again."</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '🎙️ Record Voice Reflection', callback_data: 'cmd_coach' },
        { text: '🧠 Ask AI Coach', callback_data: 'cmd_coach' },
      ],
      [
        { text: '📅 Daily Summary', callback_data: 'cmd_summary' },
        { text: '🚨 Flatten All Positions', callback_data: 'panic_prompt' },
      ],
    ];

    await this.sendMessage(botToken, chatId, bodyHtml, buttons);
  }

  /**
   * Automatically dispatches an End of Day (EOD) Performance Digest to the trader's Telegram at 15:35 IST.
   */
  static async sendEodDigest(user: any): Promise<void> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;
    if (settings.telegramAlertEvents && settings.telegramAlertEvents.eodSummaryDigest === false) return;

    let botToken = settings.telegramBotToken;
    botToken = safeDecryptSecret(botToken) || (botToken.startsWith('enc:') ? null : botToken);
    if (!botToken) return;
    const chatId = settings.telegramChatId;

    // Calculate start of current day in IST (Asia/Kolkata)
    const nowIST = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    const istYear = nowIST.getFullYear();
    const istMonth = nowIST.getMonth();
    const istDate = nowIST.getDate();
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const startOfIstDay = new Date(Date.UTC(istYear, istMonth, istDate, 0, 0, 0) - istOffsetMs);

    const nonLiveAccounts = await TradingAccount.find({
      userId: user._id,
      $or: [
        { status: 'ARCHIVED' },
        { accountType: { $in: ['PROP_FIRM', 'DEMO'] } },
        { 'propFirm.firmKey': { $exists: true, $ne: null } },
        { 'propFirmConfig.enabled': true },
      ],
    })
      .select('_id')
      .lean();
    const excludedAccountIds = nonLiveAccounts.map((a) => a._id);

    const trades = await Trade.find({
      userId: user._id,
      ...(excludedAccountIds.length > 0 ? { accountId: { $nin: excludedAccountIds } } : {}),
      status: 'CLOSED',
      exitTime: { $gte: startOfIstDay },
    }).lean();

    const count = trades.length;
    if (count === 0) {
      const text =
        `🌅 <b>Market Close — Daily Session Digest</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `No closed trades recorded today (${nowIST.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })}).\n\n` +
        `<i>Patience is discipline. Zero trades means zero capital risked outside your setups.</i>`;
      await this.sendMessage(botToken, chatId, text);
      return;
    }

    // Group trades strictly by currency to prevent cross-currency summation
    const byCurr = new Map<string, any[]>();
    for (const t of trades) {
      const c = TelegramAlertService.getTradeCurrency(t);
      if (!byCurr.has(c)) byCurr.set(c, []);
      byCurr.get(c)!.push(t);
    }

    let pnlBlocks = '';
    for (const [curr, currTrades] of byCurr.entries()) {
      const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
      const locale = curr === 'INR' ? 'en-IN' : 'en-US';
      const cNet = currTrades.reduce((acc, t) => acc + (t.calculated?.netPnL || 0), 0);
      const cCosts = currTrades.reduce((acc, t) => acc + (t.calculated?.totalCosts || 0), 0);
      const cSign = cNet >= 0 ? '+' : '';
      const cWins = currTrades.filter((t) => (t.calculated?.netPnL || 0) > 0).length;
      const cLosses = currTrades.filter((t) => (t.calculated?.netPnL || 0) < 0).length;
      const cWinRate = currTrades.length > 0 ? Number(((cWins / currTrades.length) * 100).toFixed(1)) : 0;
      const prefix = byCurr.size > 1 ? `[${curr}] ` : '';

      pnlBlocks +=
        `<pre>\n` +
        `${prefix}Net P&L      : ${cSign}${sym}${Math.abs(cNet).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `${prefix}Win Rate     : ${cWinRate}% (${cWins}W / ${cLosses}L)\n` +
        `${prefix}Total Trades : ${currTrades.length}\n` +
        `${prefix}Broker Costs : -${sym}${Math.abs(cCosts).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
        `</pre>\n`;
    }

    const netR = trades.reduce((acc, t) => acc + (t.calculated?.realizedRMultiple || 0), 0);
    const rSign = netR >= 0 ? '+' : '';

    let bestWin: any = null;
    let worstLoss: any = null;
    for (const t of trades) {
      const pnl = t.calculated?.netPnL || 0;
      if (pnl > 0 && (!bestWin || pnl > (bestWin.calculated?.netPnL || 0))) {
        bestWin = t;
      }
      if (pnl < 0 && (!worstLoss || pnl < (worstLoss.calculated?.netPnL || 0))) {
        worstLoss = t;
      }
    }

    let text =
      `📊 <b>EOD Trading Performance Digest</b>\n` +
      `📅 <i>${nowIST.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full' })}</i>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      pnlBlocks +
      `<b>Total Harvested R:</b> ${rSign}${netR.toFixed(2)}R\n`;

    if (bestWin) {
      const winCurr = TelegramAlertService.getTradeCurrency(bestWin);
      const winSym = TelegramAlertService.getTradeCurrencySymbol(bestWin);
      text += `🏆 <b>Best Win:</b> ${bestWin.symbol} (+${winSym}${(bestWin.calculated?.netPnL || 0).toLocaleString(winCurr === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})\n`;
    }
    if (worstLoss) {
      const lossCurr = TelegramAlertService.getTradeCurrency(worstLoss);
      const lossSym = TelegramAlertService.getTradeCurrencySymbol(worstLoss);
      text += `🛑 <b>Max Loss:</b> ${worstLoss.symbol} (-${lossSym}${Math.abs(worstLoss.calculated?.netPnL || 0).toLocaleString(lossCurr === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})\n`;
    }

    text += `\n💾 <i>All excursion analytics and SVG chart snapshots are archived in SetupMint Pro.</i>`;

    const buttons = [
      [
        { text: '📈 Open Analytics', url: `${config.webAppUrl}/analytics` },
        { text: '📑 View Trades', url: `${config.webAppUrl}/trades` },
      ],
    ];

    await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Responds to /risk or /prop command with Elefin / Prop firm risk radar, daily loss runway and drawdowns.
   */
  private static async handleRiskCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<void> {
    if (!botToken) return;

    const accounts = await TradingAccount.find({
      userId: user._id,
      status: 'ACTIVE',
    }).lean();

    if (!accounts || accounts.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>No Active Accounts Found</b>\n\nPlease connect an account in SetupMint Settings.`
      );
      return;
    }

    const propAccounts = accounts.filter(
      (a: any) =>
        a.accountType === 'PROP_FIRM' ||
        /ELEFIN|MT5/i.test(a.broker || '') ||
        /ELEFIN|MT5/i.test(a.name || '')
    );
    const targetAccounts = propAccounts.length > 0 ? propAccounts : accounts;

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    for (const acc of targetAccounts) {
      const sym = (acc.baseCurrency || 'USD') === 'INR' ? '₹' : '$';
      const initialBalance = Number(acc.initialBalance || 10000);
      const currentBalance = Number(acc.currentBalance || initialBalance);

      const todayClosedTrades = await Trade.find({
        userId: user._id,
        accountId: acc._id,
        status: 'CLOSED',
        exitTime: { $gte: startOfDay },
      }).lean();
      const realizedToday = todayClosedTrades.reduce((sum, t) => sum + (t.calculated?.netPnL || 0), 0);

      const openTrades = await Trade.find({
        userId: user._id,
        accountId: acc._id,
        status: 'OPEN',
      }).lean();
      const floatingToday = openTrades.reduce(
        (sum, t: any) => sum + (t.calculated?.floatingNetPnL ?? t.floatingNetPnL ?? 0),
        0
      );

      const netDayPnL = realizedToday + floatingToday;
      const dayPnLSign = netDayPnL >= 0 ? '+' : '';

      const dailyLossLimitPct =
        acc.riskRules?.maxDailyLoss ??
        acc.propFirmConfig?.dailyLossLimitPercent ??
        acc.propFirm?.ruleSetOverrides?.dailyLoss?.limitPercent ??
        5.0;

      const maxDDPct =
        acc.propFirmConfig?.maxLossLimitPercent ??
        acc.propFirm?.ruleSetOverrides?.maxDrawdown?.limitPercent ??
        10.0;

      const dailyLossCapAmount = initialBalance * (dailyLossLimitPct / 100);
      const lossUsedToday = Math.max(0, -netDayPnL);
      const dailyBufferRemaining = Math.max(0, dailyLossCapAmount - lossUsedToday);
      const dailyRunwayPct = dailyLossCapAmount > 0
        ? Math.max(0, Math.min(100, (dailyBufferRemaining / dailyLossCapAmount) * 100))
        : 100;

      const maxDDCapAmount = initialBalance * (maxDDPct / 100);
      const overallLoss = Math.max(0, initialBalance - (currentBalance + floatingToday));
      const overallBufferRemaining = Math.max(0, maxDDCapAmount - overallLoss);
      const overallRunwayPct = maxDDCapAmount > 0
        ? Math.max(0, Math.min(100, (overallBufferRemaining / maxDDCapAmount) * 100))
        : 100;

      const dailyProgressBar = TelegramAlertService.renderProgressBar(dailyRunwayPct, 10);
      const overallProgressBar = TelegramAlertService.renderProgressBar(overallRunwayPct, 10);

      const isBreached = dailyBufferRemaining <= 0 || overallBufferRemaining <= 0;
      const isWarning = dailyRunwayPct <= 25 || overallRunwayPct <= 25;
      const statusBadge = isBreached
        ? '🛑 ACCOUNT DRAWDOWN LIMIT BREACHED'
        : isWarning
        ? '⚠️ DRAWDOWN THREAT LEVEL: ELEVATED'
        : '🟢 SAFE / WELL WITHIN GUARDRAILS';

      const accNumber = acc.accountNumber ? ` (#${acc.accountNumber})` : '';
      const text =
        `🛡️ <b>PROP FIRM RISK RADAR: ${acc.name}${accNumber}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Balance         : ${sym}${currentBalance.toFixed(2)}\n` +
        `Equity          : ${sym}${(currentBalance + floatingToday).toFixed(2)}\n` +
        `Open Positions  : ${openTrades.length} active\n` +
        `Today's Net PnL : ${dayPnLSign}${sym}${netDayPnL.toFixed(2)}\n` +
        `────────────────────────────\n` +
        `Daily Loss Cap  : ${sym}${dailyLossCapAmount.toFixed(2)} (${dailyLossLimitPct.toFixed(1)}%)\n` +
        `Daily Buffer    : ${sym}${dailyBufferRemaining.toFixed(2)} remaining\n` +
        `Daily Runway    : ${dailyProgressBar}\n` +
        `────────────────────────────\n` +
        `Max DD Cap      : ${sym}${maxDDCapAmount.toFixed(2)} (${maxDDPct.toFixed(1)}%)\n` +
        `Max DD Buffer   : ${sym}${overallBufferRemaining.toFixed(2)} remaining\n` +
        `Overall Runway  : ${overallProgressBar}\n` +
        `────────────────────────────\n` +
        `Status          : ${statusBadge}\n` +
        `</pre>\n` +
        `<i>Monitored live by SetupMint Guardian • ${new Date().toLocaleTimeString('en-IN')} IST</i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '🔄 Refresh Risk', callback_data: 'cmd_risk' },
          { text: '📊 Open Trades', callback_data: 'cmd_trades' },
        ],
        [
          { text: '🛑 Emergency Killswitch', callback_data: 'panic_prompt' },
        ],
      ];

      await this.sendMessage(botToken, chatId, text, buttons);
    }
  }

  /**
   * Adjusts stop loss directly from Telegram text command (/sl <price>) or bare numeric price reply.
   */
  private static async handleCustomStopLossCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[],
    msg?: any
  ): Promise<void> {
    if (!botToken) return;

    let targetPriceStr: string | undefined;
    let specifiedSymbol: string | undefined;

    for (const arg of args) {
      const clean = arg.replace('$', '').replace('₹', '').trim();
      if (/^\d+(\.\d+)?$/.test(clean)) {
        targetPriceStr = clean;
      } else if (/^[A-Za-z0-9_]+$/.test(clean) && clean.toUpperCase() !== 'SL') {
        specifiedSymbol = clean.toUpperCase();
      }
    }

    if (!targetPriceStr) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Missing Stop Loss Price</b>\n\n` +
        `Usage:\n` +
        `• <code>/sl &lt;price&gt;</code> (e.g. <code>/sl 4005.50</code>)\n` +
        `• <code>/sl &lt;symbol&gt; &lt;price&gt;</code> (e.g. <code>/sl XAUUSD 4005.50</code>)\n` +
        `• Or reply directly to any trade alert with the target price number!`
      );
      return;
    }

    const targetPrice = parseFloat(targetPriceStr);
    if (isNaN(targetPrice) || targetPrice <= 0) {
      await this.sendMessage(botToken, chatId, `⚠️ Invalid price: <code>${targetPriceStr}</code>.`);
      return;
    }

    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    let tradeQuery: any = {
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
    };

    const repliedText = msg?.reply_to_message?.text || msg?.reply_to_message?.caption || '';
    if (repliedText) {
      const ticketMatch = repliedText.match(/Ticket\s*#?(\d+)/i) || repliedText.match(/MT5_TICKET_(\d+)/i);
      if (ticketMatch && ticketMatch[1]) {
        tradeQuery.tags = `MT5_TICKET_${ticketMatch[1]}`;
      } else {
        const symMatch = repliedText.match(/(XAUUSD|GOLD|[A-Z]{3,6})/);
        if (symMatch && symMatch[1]) {
          tradeQuery.symbol = symMatch[1];
        }
      }
    } else if (specifiedSymbol) {
      const cleanSpecified = specifiedSymbol === 'GOLD' || specifiedSymbol === 'XAU' ? 'XAUUSD' : (specifiedSymbol === 'ETH' || specifiedSymbol === 'ETHEREUM' ? 'ETHUSD' : specifiedSymbol);
      tradeQuery.symbol = new RegExp(cleanSpecified, 'i');
    }

    let matchingTrades = await Trade.find(tradeQuery).sort({ entryTime: -1 });

    if (matchingTrades.length === 0 && !tradeQuery.tags && !tradeQuery.symbol) {
      matchingTrades = await Trade.find({
        userId: user._id,
        accountId: { $in: allActiveAccountIds },
        status: 'OPEN',
        symbol: { $regex: /XAU|GOLD/i },
      }).sort({ entryTime: -1 });
    }

    if (matchingTrades.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `❌ <b>No Active Open Trade Found</b>\n\n` +
        `There are currently no open positions matching your request to update Stop Loss to ${targetPrice}.`
      );
      return;
    }

    if (matchingTrades.length > 1 && !tradeQuery.tags && !specifiedSymbol) {
      const tradeList = matchingTrades
        .map((t: any) => `• <code>${t.symbol}</code> (${t.direction}) @ $${t.simpleExecution?.entryPrice || t.calculated?.averageEntryPrice || t.entryPrice || 0}`)
        .join('\n');
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Multiple Open Positions Active</b>\n\n` +
        `Please specify the symbol:\n` +
        `<code>/sl &lt;symbol&gt; ${targetPrice}</code>\n\n` +
        `Active positions:\n${tradeList}`
      );
      return;
    }

    const trade = matchingTrades[0];
    const isLong = trade.direction === 'LONG';
    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const mtQuote = trade.symbol ? Mt5CommandService.getLiveQuote(trade.symbol) : null;
    const currentLtp = mtQuote?.ltp || (trade as any).currentLtp || trade.calculated?.liveMfeSummary?.peakLtp || trade.simpleExecution?.entryPrice || 0;

    if (isLong && currentLtp > 0 && targetPrice >= currentLtp) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Invalid Stop Loss:</b>\n` +
        `For a <b>LONG</b> position on ${trade.symbol}, Stop Loss (${sym}${targetPrice.toFixed(2)}) must be <b>below</b> the current market price (${sym}${currentLtp.toFixed(2)}).`
      );
      return;
    }
    if (!isLong && currentLtp > 0 && targetPrice <= currentLtp) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Invalid Stop Loss:</b>\n` +
        `For a <b>SHORT</b> position on ${trade.symbol}, Stop Loss (${sym}${targetPrice.toFixed(2)}) must be <b>above</b> the current market price (${sym}${currentLtp.toFixed(2)}).`
      );
      return;
    }

    const oldSl = trade.risk?.currentStopLoss || trade.risk?.initialStopLoss;
    const entryForSlCheck = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? (trade as any).entryPrice ?? 0);
    const isRiskSideManualSl =
      entryForSlCheck > 0 &&
      (isLong ? targetPrice < entryForSlCheck : targetPrice > entryForSlCheck);
    trade.risk = {
      ...(trade.risk || {}),
      ...(trade.risk?.initialStopLoss ? {} : isRiskSideManualSl ? { initialStopLoss: targetPrice } : {}),
      currentStopLoss: targetPrice,
    };

    const account = trade.accountId ? await TradingAccount.findById(trade.accountId) : null;
    const isMt5 = Mt5CommandService.isMt5Trade(trade, account);
    const ticket = isMt5 ? Mt5CommandService.extractTicket(trade) : null;

    let brokerStatus = 'Stored in SetupMint Journal';
    if (isMt5 && ticket) {
      await Mt5CommandService.queueModifySl({
        userId: user._id,
        accountId: (account?._id || trade.accountId)!,
        tradeId: trade._id,
        ticket,
        stopLoss: targetPrice,
      });
      brokerStatus = `⚡ Dispatched to MT5 Server Bridge (Ticket #${ticket})`;
    } else {
      try {
        const res = await FyersService.executeBrokerStopLoss(user._id, trade._id.toString(), targetPrice);
        brokerStatus = res.executedOnBroker ? '⚡ Updated directly on Broker Exchange' : 'Stored in SetupMint Journal';
      } catch {
        brokerStatus = 'Stored in SetupMint Journal';
      }
    }

    trade.auditLog.push({
      action: 'TELEGRAM_SET_SL',
      timestamp: new Date(),
      details: {
        text: `Stop Loss updated to ${sym}${targetPrice.toFixed(2)} via Telegram command/reply`,
        previousSl: oldSl,
      },
      changedBy: 'telegram',
    });
    await trade.save();

    const isGold = (trade.symbol || '').includes('XAU') || trade.symbol === 'GOLD';
    const pipDist = currentLtp > 0
      ? (Math.abs(currentLtp - targetPrice) / (isGold ? 0.10 : 1.0)).toFixed(1)
      : 'N/A';

    const card =
      `🔒 <b>STOP LOSS UPDATED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Symbol   : ${trade.symbol} (${trade.direction})\n` +
      `New SL   : ${sym}${targetPrice.toFixed(2)} (${pipDist} pips from LTP)\n` +
      `Old SL   : ${oldSl ? `${sym}${oldSl.toFixed(2)}` : 'None (Naked)'}\n` +
      `Market   : ${sym}${currentLtp.toFixed(2)}\n` +
      `Status   : ${brokerStatus}\n` +
      `</pre>\n` +
      `<i>Updated at ${new Date().toLocaleTimeString('en-IN')} IST</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: '🛡️ Lock True BE', callback_data: `x:${trade._id}:BE:1:${Number(currentLtp.toFixed(2))}` },
        { text: '🚨 Exit Market', callback_data: `x:${trade._id}:E:1:${Number(currentLtp.toFixed(2))}` },
      ],
      [
        { text: '📊 View Open Trades', callback_data: 'cmd_trades' },
      ],
    ];

    await this.sendMessage(botToken, chatId, card, buttons);
  }

  /**
   * Adjusts Take Profit directly from Telegram text command (/tp <price> or /tp none).
   */
  private static async handleCustomTakeProfitCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[],
    msg?: any
  ): Promise<void> {
    if (!botToken) return;

    // Check for remove keywords
    const isRemove = args.some(a => ['none', '0', 'remove', 'off', 'cancel', 'clear'].includes(a.toLowerCase().trim()));
    if (isRemove) {
      await this.handleRemoveTakeProfitCommand(user, botToken, chatId, args, msg);
      return;
    }

    let targetPriceStr: string | undefined;
    let specifiedSymbol: string | undefined;

    for (const arg of args) {
      const clean = arg.replace('$', '').replace('₹', '').trim();
      if (/^\d+(\.\d+)?$/.test(clean)) {
        targetPriceStr = clean;
      } else if (/^[A-Za-z0-9_]+$/.test(clean) && clean.toUpperCase() !== 'TP') {
        specifiedSymbol = clean.toUpperCase();
      }
    }

    if (!targetPriceStr) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Missing Take Profit Price</b>\n\n` +
        `Usage:\n` +
        `• <code>/tp &lt;price&gt;</code> (e.g. <code>/tp 2680.00</code>)\n` +
        `• <code>/tp &lt;symbol&gt; &lt;price&gt;</code> (e.g. <code>/tp XAUUSD 2680.00</code>)\n` +
        `• <code>/removetp</code> — Clears TP for Runner mode!`
      );
      return;
    }

    const targetPrice = parseFloat(targetPriceStr);
    if (isNaN(targetPrice) || targetPrice <= 0) {
      await this.sendMessage(botToken, chatId, `⚠️ Invalid price: <code>${targetPriceStr}</code>.`);
      return;
    }

    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    let tradeQuery: any = {
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
    };

    const repliedText = msg?.reply_to_message?.text || msg?.reply_to_message?.caption || '';
    if (repliedText) {
      const ticketMatch = repliedText.match(/Ticket\s*#?(\d+)/i) || repliedText.match(/MT5_TICKET_(\d+)/i);
      if (ticketMatch && ticketMatch[1]) {
        tradeQuery.tags = `MT5_TICKET_${ticketMatch[1]}`;
      } else {
        const symMatch = repliedText.match(/(XAUUSD|GOLD|[A-Z]{3,6})/);
        if (symMatch && symMatch[1]) {
          tradeQuery.symbol = symMatch[1];
        }
      }
    } else if (specifiedSymbol) {
      const cleanSpecified = specifiedSymbol === 'GOLD' || specifiedSymbol === 'XAU' ? 'XAUUSD' : (specifiedSymbol === 'ETH' || specifiedSymbol === 'ETHEREUM' ? 'ETHUSD' : specifiedSymbol);
      tradeQuery.symbol = new RegExp(cleanSpecified, 'i');
    }

    let matchingTrades = await Trade.find(tradeQuery).sort({ entryTime: -1 });
    if (matchingTrades.length === 0 && !tradeQuery.tags && !tradeQuery.symbol) {
      matchingTrades = await Trade.find({
        userId: user._id,
        accountId: { $in: allActiveAccountIds },
        status: 'OPEN',
        symbol: { $regex: /XAU|GOLD/i },
      }).sort({ entryTime: -1 });
    }

    if (matchingTrades.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `❌ <b>No Active Open Trade Found</b>\n\nThere are no open positions matching your request to set Take Profit to $${targetPrice.toFixed(2)}.`
      );
      return;
    }

    if (matchingTrades.length > 1 && !tradeQuery.tags && !specifiedSymbol) {
      const tradeList = matchingTrades
        .map((t: any) => `• <code>${t.symbol}</code> (${t.direction}) @ $${t.simpleExecution?.entryPrice || t.calculated?.averageEntryPrice || t.entryPrice || 0}`)
        .join('\n');
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Multiple Open Positions Active</b>\n\nPlease specify symbol:\n<code>/tp &lt;symbol&gt; ${targetPrice}</code>\n\nActive positions:\n${tradeList}`
      );
      return;
    }

    const trade = matchingTrades[0];
    const isLong = (trade.direction as string) === 'LONG' || (trade.direction as string) === 'BUY';
    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const mtQuote = trade.symbol ? Mt5CommandService.getLiveQuote(trade.symbol) : null;
    const currentLtp = mtQuote?.ltp || (trade as any).currentLtp || trade.simpleExecution?.entryPrice || 0;

    if (isLong && currentLtp > 0 && targetPrice <= currentLtp) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Invalid Take Profit:</b>\nFor a <b>LONG</b> position on ${trade.symbol}, Take Profit (${sym}${targetPrice.toFixed(2)}) must be <b>above</b> the current market price (${sym}${currentLtp.toFixed(2)}).`
      );
      return;
    }
    if (!isLong && currentLtp > 0 && targetPrice >= currentLtp) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Invalid Take Profit:</b>\nFor a <b>SHORT</b> position on ${trade.symbol}, Take Profit (${sym}${targetPrice.toFixed(2)}) must be <b>below</b> the current market price (${sym}${currentLtp.toFixed(2)}).`
      );
      return;
    }

    const oldTp = trade.risk?.plannedTarget;
    trade.risk = {
      ...(trade.risk || {}),
      plannedTarget: targetPrice,
    };
    if (trade.tags?.includes('OPEN_RUNNER')) {
      trade.tags = trade.tags.filter((t: string) => t !== 'OPEN_RUNNER');
    }

    const account = trade.accountId ? await TradingAccount.findById(trade.accountId) : null;
    const isMt5 = Mt5CommandService.isMt5Trade(trade, account);
    const ticket = isMt5 ? Mt5CommandService.extractTicket(trade) : null;
    const curSl = Number(trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? 0);

    let brokerStatus = 'Stored in SetupMint Journal';
    if (isMt5 && ticket) {
      await Mt5CommandService.queueModifyTp({
        userId: user._id,
        accountId: (account?._id || trade.accountId)!,
        tradeId: trade._id,
        ticket,
        takeProfit: targetPrice,
        stopLoss: curSl > 0 ? curSl : undefined,
      });
      brokerStatus = `⚡ Dispatched to MT5 Server Bridge (Ticket #${ticket})`;
    }

    trade.auditLog.push({
      action: 'TELEGRAM_SET_TP',
      timestamp: new Date(),
      details: {
        text: `Take Profit updated to ${sym}${targetPrice.toFixed(2)} via Telegram command`,
        previousTp: oldTp,
      },
      changedBy: 'telegram',
    });
    await trade.save();

    await this.sendMessage(
      botToken,
      chatId,
      `🎯 <b>TAKE PROFIT UPDATED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Symbol   : ${trade.symbol} (${trade.direction})\n` +
      `New TP   : ${sym}${targetPrice.toFixed(2)}\n` +
      `Old TP   : ${oldTp ? `${sym}${Number(oldTp).toFixed(2)}` : 'Open (Runner)'}\n` +
      `Market   : ${sym}${currentLtp.toFixed(2)}\n` +
      `Status   : ${brokerStatus}\n` +
      `</pre>\n` +
      `<i>Updated at ${new Date().toLocaleTimeString('en-IN')} IST</i>`,
      ticket
        ? [
            [
              { text: '🚫 Remove TP (Runner)', callback_data: `pos_removetp:${ticket}` },
              { text: '🛡️ Lock BE', callback_data: `pos_be:${ticket}` },
            ],
            [
              { text: '🚨 Close Position', callback_data: `pos_close:${ticket}` },
              { text: '📌 Refresh Cockpit', callback_data: 'cmd_refresh_cockpit' },
            ],
          ]
        : undefined
    );
    await this.updatePinnedCockpitMessage(user);
  }

  /**
   * Removes Take Profit completely, setting MT5 position into Open Runner mode.
   */
  private static async handleRemoveTakeProfitCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[],
    msg?: any
  ): Promise<void> {
    if (!botToken) return;

    let specifiedSymbol: string | undefined;
    for (const arg of args) {
      const clean = arg.trim().toUpperCase();
      if (/^[A-Za-z0-9_]+$/.test(clean) && !['NONE', '0', 'REMOVE', 'OFF', 'CANCEL', 'CLEAR', 'REMOVETP'].includes(clean)) {
        specifiedSymbol = clean;
      }
    }

    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    let tradeQuery: any = {
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
    };

    const repliedText = msg?.reply_to_message?.text || msg?.reply_to_message?.caption || '';
    if (repliedText) {
      const ticketMatch = repliedText.match(/Ticket\s*#?(\d+)/i) || repliedText.match(/MT5_TICKET_(\d+)/i);
      if (ticketMatch && ticketMatch[1]) {
        tradeQuery.tags = `MT5_TICKET_${ticketMatch[1]}`;
      } else {
        const symMatch = repliedText.match(/(XAUUSD|GOLD|[A-Z]{3,6})/);
        if (symMatch && symMatch[1]) {
          tradeQuery.symbol = symMatch[1];
        }
      }
    } else if (specifiedSymbol) {
      const cleanSpecified = specifiedSymbol === 'GOLD' || specifiedSymbol === 'XAU' ? 'XAUUSD' : (specifiedSymbol === 'ETH' || specifiedSymbol === 'ETHEREUM' ? 'ETHUSD' : specifiedSymbol);
      tradeQuery.symbol = new RegExp(cleanSpecified, 'i');
    }

    let matchingTrades = await Trade.find(tradeQuery).sort({ entryTime: -1 });
    if (matchingTrades.length === 0 && !tradeQuery.tags && !tradeQuery.symbol) {
      matchingTrades = await Trade.find({
        userId: user._id,
        accountId: { $in: allActiveAccountIds },
        status: 'OPEN',
        symbol: { $regex: /XAU|GOLD/i },
      }).sort({ entryTime: -1 });
    }

    if (matchingTrades.length === 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `❌ <b>No Active Open Trade Found</b>\n\nThere are no open positions to remove Take Profit from.`
      );
      return;
    }

    const trade = matchingTrades[0];
    const account = trade.accountId ? await TradingAccount.findById(trade.accountId) : null;
    const isMt5 = Mt5CommandService.isMt5Trade(trade, account);
    const ticket = isMt5 ? Mt5CommandService.extractTicket(trade) : null;
    const curSl = Number(trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? 0);

    const oldTp = trade.risk?.plannedTarget;
    trade.risk = {
      ...(trade.risk || {}),
      plannedTarget: undefined,
    };
    if (!trade.tags?.includes('OPEN_RUNNER')) {
      trade.tags = [...(trade.tags || []), 'OPEN_RUNNER'];
    }

    let brokerStatus = 'Stored in SetupMint Journal';
    if (isMt5 && ticket) {
      await Mt5CommandService.queueModifyTp({
        userId: user._id,
        accountId: (account?._id || trade.accountId)!,
        tradeId: trade._id,
        ticket,
        takeProfit: 0,
        stopLoss: curSl > 0 ? curSl : undefined,
      });
      brokerStatus = `⚡ Dispatched to MT5 Server Bridge (Ticket #${ticket})`;
    }

    trade.auditLog.push({
      action: 'TELEGRAM_REMOVE_TP',
      timestamp: new Date(),
      details: {
        text: `Take Profit removed (Runner Mode enabled) via Telegram command`,
        previousTp: oldTp,
      },
      changedBy: 'telegram',
    });
    await trade.save();

    await this.sendMessage(
      botToken,
      chatId,
      `🚫 <b>TAKE PROFIT REMOVED (RUNNER MODE)</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Symbol   : ${trade.symbol} (${trade.direction})\n` +
      `Target   : OPEN / NONE (Runner Mode)\n` +
      `StopLoss : ${curSl > 0 ? `$${curSl.toFixed(2)}` : 'None'}\n` +
      `Status   : ${brokerStatus}\n` +
      `</pre>\n` +
      `<i>The broker will not close this position on target. Let your winners run!</i>`,
      ticket
        ? [
            [
              { text: '🛡️ Lock BE', callback_data: `pos_be:${ticket}` },
              { text: '📈 Trail +1R', callback_data: `pos_trail:${ticket}` },
            ],
            [
              { text: '🎯 Book 50%', callback_data: `pos_half:${ticket}` },
              { text: '🚨 Close Position', callback_data: `pos_close:${ticket}` },
            ],
          ]
        : undefined
    );
    await this.updatePinnedCockpitMessage(user);
  }

  /**
   * Toggles live server-side ladder auto-execution (defaultAutoExecute) on MT5 and FYERS.
   */
  private static async handleAutoExecuteToggleCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[] = []
  ): Promise<void> {
    if (!botToken) return;
    const target = (args[0] || '').toLowerCase();
    let newState: boolean;

    if (target === 'on' || target === 'arm' || target === 'enable' || target === '1') {
      newState = true;
    } else if (target === 'off' || target === 'disarm' || target === 'disable' || target === '0') {
      newState = false;
    } else {
      newState = !Boolean(user.liveWatcherSettings?.defaultAutoExecute);
    }

    if (!user.liveWatcherSettings) {
      user.liveWatcherSettings = {};
    }
    user.liveWatcherSettings.defaultAutoExecute = newState;
    user.liveWatcherSettings.serverSideExecutionEnabled = true;
    await user.save();

    const statusBadge = newState ? '⚡ <b>AUTO-EXECUTION ARMED GLOBALLY</b>' : '✋ <b>MANUAL CONFIRMATION MODE</b>';
    const explanation = newState
      ? `• Live ladder profit-taking & trailing stop orders will execute automatically on your <b>MT5 terminal</b>.\n` +
        `• When price reaches +1.5R or ladder targets, partial profits are harvested and SL is trailed to BE without manual clicks.\n` +
        `• Type <code>/autoexecute off</code> anytime to disarm.`
      : `• Automatic order execution is paused.\n` +
        `• You will receive 1-tap Telegram interactive buttons to confirm profit harvesting manually.\n` +
        `• Type <code>/autoexecute on</code> anytime to re-arm.`;

    await this.sendMessage(
      botToken,
      chatId,
      `${statusBadge}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `${explanation}`,
      [
        [
          newState
            ? { text: '✋ Disarm Auto-Execute', callback_data: 'cmd_autoexec_off' }
            : { text: '⚡ Arm Auto-Execute', callback_data: 'cmd_autoexec_on' },
          { text: '📌 View Cockpit', callback_data: 'cmd_refresh_cockpit' },
        ],
      ]
    );
  }

  /**
   * Adds volume to an existing profitable position (Pyramiding) once risk is protected at BE.
   */
  private static async handlePyramidingCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[] = []
  ): Promise<void> {
    if (!botToken) return;
    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    const openTrades = await Trade.find({
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
    }).sort({ entryTime: -1 });

    if (openTrades.length === 0) {
      await this.sendMessage(botToken, chatId, `⚠️ <b>No Active Open Positions:</b> Pyramiding requires an active, winning trade to add to.`);
      return;
    }

    let trade = openTrades[0];
    if (args[0] && isNaN(parseFloat(args[0]))) {
      const symMatch = openTrades.find((t: any) => t.symbol?.toUpperCase().includes(args[0].toUpperCase()));
      if (symMatch) trade = symMatch;
    }

    const ticket = Mt5CommandService.extractTicket(trade);
    const sym = trade.symbol;
    const isGold = (sym || '').includes('XAU') || sym === 'GOLD';
    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const defaultLot = isGold ? (presets?.goldDefaultLot ?? 0.04) : (presets?.ethDefaultLot ?? 1.0);

    let addLot = defaultLot;
    for (const a of args) {
      if (/^\d+(\.\d+)?$/.test(a)) {
        addLot = parseFloat(a);
        break;
      }
    }

    await this.executeScaleIn(user, botToken, chatId, trade, addLot, ticket);
  }

  /**
   * Dispatches and executes advanced Pro Suite tactical submenu actions from Telegram Cockpit:
   * 1. Profit Harvest (harvest_pct, harvest_freeride, harvest_moonshot, harvest_dollar)
   * 2. Stack Pyramiding (pyramid_add, pyramid_zerorisk, pyramid_breakout, pyramid_pullback)
   * 3. Defense & Trailing (defense_truebe, defense_trail_r, defense_lock_dollar, defense_candle, defense_runner, defense_sleep)
   * 4. Multi-Layer Execution (act_close_top, act_close_stack)
   */
  static async handleCockpitProAction(
    user: any,
    botToken: string,
    chatId: string | number,
    data: string,
    cqId?: string
  ): Promise<void> {
    const parts = data.split(':');
    const actionKey = parts[0];
    const rawSym = (parts[1] || 'XAUUSD').toUpperCase();
    const isGold = rawSym.includes('XAU') || rawSym === 'GOLD';
    const isEth = rawSym.includes('ETH');
    const isBtc = rawSym.includes('BTC');
    const isUs30 = rawSym.includes('US30') || rawSym.includes('DOW');
    const isNas = rawSym.includes('NAS') || rawSym.includes('USTEC');

    const symbolRegex = isGold
      ? /XAU|GOLD/i
      : isEth
      ? /ETH/i
      : isBtc
      ? /BTC/i
      : isUs30
      ? /US30|DOW/i
      : isNas
      ? /NAS|USTEC/i
      : new RegExp(rawSym, 'i');

    const openTrades = await Trade.find({
      userId: user._id,
      status: 'OPEN',
      symbol: { $regex: symbolRegex },
    }).sort({ createdAt: 1 });

    const userIdStr = user._id ? user._id.toString() : '';

    if (!openTrades || openTrades.length === 0) {
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `⚠️ No open positions found for ${rawSym}`, true);
      }
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    const getEntryPrice = (t: any): number =>
      Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
    const isTradeLong = (t: any): boolean =>
      (t.direction as string) === 'LONG' || (t.direction as string) === 'BUY';

    // Phase 4: Transient notifications helper that auto-cleans after 30 seconds
    const sendEphemeralAlert = async (textHtml: string, actionButtons?: ITelegramInlineButton[][]) => {
      const sent = await this.sendMessage(botToken, chatId, textHtml, actionButtons);
      if (sent && sent.message_id) {
        TelegramAlertService.scheduleEphemeralMessageCleanup(botToken, chatId, sent.message_id, 30000);
      }
      return sent;
    };

    // 1. HARVEST ACTIONS
    if (actionKey === 'harvest_pct') {
      const pct = parseFloat(parts[2]) || 50;
      let totalClosedVol = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const closeVol = Math.max(0.01, Number((qty * (pct / 100)).toFixed(2)));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;
        if (ticket && accountId && closeVol > 0) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: closeVol,
          });
          totalClosedVol = Number((totalClosedVol + closeVol).toFixed(2));
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🎯 Harvested ${pct}% on ${rawSym} (${totalClosedVol}L queued)`, true);
      }
      await sendEphemeralAlert(
        `🎯 <b>PROFIT HARVEST EXECUTED (${pct}%)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol      : ${rawSym}\n` +
        `Harvest Pct : ${pct}%\n` +
        `Closed Vol  : ${totalClosedVol} Lots\n` +
        `Layers Hit  : ${openTrades.length} Ticket(s)\n` +
        `Status      : Queued on MT5 Bridge\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'harvest_freeride') {
      let totalClosedVol = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const entry = getEntryPrice(t);
        const closeVol = Math.max(0.01, Number((qty * 0.50).toFixed(2)));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: closeVol,
          });
          totalClosedVol = Number((totalClosedVol + closeVol).toFixed(2));

          if (entry > 0) {
            await Mt5CommandService.queueModifySl({
              userId: user._id,
              accountId,
              tradeId: t._id,
              ticket,
              stopLoss: entry,
            });
            t.risk = { ...(t.risk || {}), currentStopLoss: entry };
            await t.save().catch(() => {});
          }
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🎰 Free-Ride Active! 50% booked & SL locked to BE. Zero Risk!`, true);
      }
      await sendEphemeralAlert(
        `🎰 <b>FREE-RIDE MODE ENGAGED (HOUSE MONEY)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol      : ${rawSym}\n` +
        `Booked Vol  : ${totalClosedVol} Lots (50%)\n` +
        `Stop Loss   : Locked to Entry Price (BE)\n` +
        `Risk Status : 100% Risk-Free Free-Ride\n` +
        `</pre>\n` +
        `<i>Remaining position is now pure house money!</i>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'harvest_moonshot') {
      let totalClosedVol = 0;
      for (let i = 0; i < openTrades.length; i++) {
        const t = openTrades[i];
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const entry = getEntryPrice(t);
        const isLong = isTradeLong(t);
        const offset = isGold ? 0.50 : 2.0;
        const bePlus = Number((isLong ? entry + offset : entry - offset).toFixed(2));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId) {
          if (i === 0) {
            const closeVol = Math.max(0, Number((qty - 0.01).toFixed(2)));
            if (closeVol > 0) {
              await Mt5CommandService.queueClosePosition({
                userId: user._id,
                accountId,
                tradeId: t._id,
                ticket,
                volume: closeVol,
              });
              totalClosedVol = Number((totalClosedVol + closeVol).toFixed(2));
            }
            await Mt5CommandService.queueModifyTp({
              userId: user._id,
              accountId,
              tradeId: t._id,
              ticket,
              takeProfit: 0,
              stopLoss: bePlus > 0 ? bePlus : entry,
            });
            t.risk = { ...(t.risk || {}), plannedTarget: undefined, currentStopLoss: bePlus > 0 ? bePlus : entry };
            if (!t.tags?.includes('OPEN_RUNNER')) {
              t.tags = [...(t.tags || []), 'OPEN_RUNNER'];
            }
            await t.save().catch(() => {});
          } else {
            await Mt5CommandService.queueClosePosition({
              userId: user._id,
              accountId,
              tradeId: t._id,
              ticket,
              volume: qty,
            });
            totalClosedVol = Number((totalClosedVol + qty).toFixed(2));
          }
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🏃 Moonshot Engaged! 0.01L runner active with no TP.`, true);
      }
      await sendEphemeralAlert(
        `🏃 <b>MOONSHOT MODE ACTIVATED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol      : ${rawSym}\n` +
        `Harvested   : ${totalClosedVol} Lots\n` +
        `Active Run  : 0.01 Lots (Runner)\n` +
        `Take Profit : REMOVED (Uncapped Runner)\n` +
        `Stop Loss   : Protected at BE+Spread\n` +
        `</pre>\n` +
        `<i>Position will ride indefinitely until manual exit.</i>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'harvest_dollar') {
      const targetDollar = parseFloat(parts[2]) || 25;
      const mult = isGold ? 100 : 1;
      const quote = Mt5CommandService.getLiveQuote(rawSym);
      const baseTrade = openTrades[0];
      const entry = getEntryPrice(baseTrade);
      const ltp = quote?.ltp || entry;
      const isLong = isTradeLong(baseTrade);
      const pts = isLong ? (ltp - entry) : (entry - ltp);

      if (pts <= 0) {
        if (cqId) {
          await this.answerCallbackQuery(botToken, cqId, `⚠️ Cannot bank $${targetDollar}: ${rawSym} is not in profit!`, true);
        }
        return;
      }

      const dollarPerLot = pts * mult;
      const neededLots = Math.max(0.01, Number((targetDollar / dollarPerLot).toFixed(2)));
      let remainingLotsToClose = neededLots;
      let actualClosedLots = 0;

      for (const t of openTrades) {
        if (remainingLotsToClose <= 0) break;
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const closeVol = Math.max(0.01, Math.min(qty, remainingLotsToClose));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId && closeVol > 0) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: closeVol,
          });
          actualClosedLots = Number((actualClosedLots + closeVol).toFixed(2));
          remainingLotsToClose = Number((remainingLotsToClose - closeVol).toFixed(2));
        }
      }

      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🏦 Banking $${targetDollar} queued on MT5 (${actualClosedLots}L)!`, true);
      }
      await sendEphemeralAlert(
        `🏦 <b>BANKED PROFIT TARGET ($${targetDollar})</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol      : ${rawSym}\n` +
        `Target Bank : $${targetDollar.toFixed(2)}\n` +
        `Closed Vol  : ${actualClosedLots} Lots\n` +
        `At Price    : $${ltp.toFixed(2)}\n` +
        `Status      : Dispatched to MT5 Server Bridge\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    // 2. PYRAMIDING ACTIONS
    if (actionKey === 'pyramid_add') {
      const addLot = parseFloat(parts[2]) || (isGold ? 0.04 : 1.0);
      const baseTrade = openTrades[0];
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `➕ Adding ${addLot}L scale-in to ${rawSym}...`, false);
      }
      await this.executeScaleIn(user, botToken, chatId, baseTrade, addLot, Mt5CommandService.extractTicket(baseTrade));
      return;
    }

    if (actionKey === 'pyramid_zerorisk') {
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entry = getEntryPrice(t);
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;
        if (ticket && accountId && entry > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            stopLoss: entry,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: entry };
          await t.save().catch(() => {});
        }
      }

      const baseTrade = openTrades[0];
      const presets = user?.liveWatcherSettings?.telegramForexPresets;
      const defLot = isGold ? (presets?.goldDefaultLot ?? 0.04) : (presets?.ethDefaultLot ?? 1.0);
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🛡️ Existing stack locked to BE & new scale-in queued!`, false);
      }
      await this.executeScaleIn(user, botToken, chatId, baseTrade, defLot, Mt5CommandService.extractTicket(baseTrade));
      return;
    }

    if (actionKey === 'pyramid_breakout') {
      const baseTrade = openTrades[0];
      const isLong = isTradeLong(baseTrade);
      const quote = Mt5CommandService.getLiveQuote(rawSym);
      const ltp = quote?.ltp || Number(baseTrade.simpleExecution?.entryPrice ?? 0);
      const offset = isGold ? 1.00 : (isEth ? 15.0 : 5.0);
      const breakoutPrice = Number((isLong ? ltp + offset : ltp - offset).toFixed(2));
      const presets = user?.liveWatcherSettings?.telegramForexPresets;
      const addLot = isGold ? (presets?.goldDefaultLot ?? 0.04) : (presets?.ethDefaultLot ?? 1.0);
      const account = baseTrade.accountId ? await TradingAccount.findById(baseTrade.accountId) : null;
      const accountId = (account?._id || baseTrade.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

      if (accountId) {
        await Mt5CommandService.queueOpenOrder({
          userId: user._id,
          accountId,
          symbol: rawSym,
          side: isLong ? 'BUY' : 'SELL',
          volume: addLot,
          orderType: 'STOP',
          price: breakoutPrice,
          comment: `SetupMint-Breakout-${baseTrade._id}`,
        });
      }

      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `⏳ Breakout Stop order placed at $${breakoutPrice.toFixed(2)}`, true);
      }
      await sendEphemeralAlert(
        `⏳ <b>BREAKOUT SCALE ORDER PLACED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym} (${isLong ? 'BUY STOP' : 'SELL STOP'})\n` +
        `Trigger  : $${breakoutPrice.toFixed(2)} (+10 pts breakout)\n` +
        `Volume   : ${addLot} Lots\n` +
        `Current  : $${ltp.toFixed(2)}\n` +
        `Status   : Pending on MT5 Order Book\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'pyramid_pullback') {
      const baseTrade = openTrades[0];
      const isLong = isTradeLong(baseTrade);
      const quote = Mt5CommandService.getLiveQuote(rawSym);
      const ltp = quote?.ltp || Number(baseTrade.simpleExecution?.entryPrice ?? 0);
      const offset = isGold ? 1.50 : (isEth ? 25.0 : 8.0);
      const pullbackPrice = Number((isLong ? ltp - offset : ltp + offset).toFixed(2));
      const presets = user?.liveWatcherSettings?.telegramForexPresets;
      const addLot = isGold ? (presets?.goldDefaultLot ?? 0.04) : (presets?.ethDefaultLot ?? 1.0);
      const account = baseTrade.accountId ? await TradingAccount.findById(baseTrade.accountId) : null;
      const accountId = (account?._id || baseTrade.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

      if (accountId) {
        await Mt5CommandService.queueOpenOrder({
          userId: user._id,
          accountId,
          symbol: rawSym,
          side: isLong ? 'BUY' : 'SELL',
          volume: addLot,
          orderType: 'LIMIT',
          price: pullbackPrice,
          comment: `SetupMint-Pullback-${baseTrade._id}`,
        });
      }

      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `📥 Pullback Limit order placed at $${pullbackPrice.toFixed(2)}`, true);
      }
      await sendEphemeralAlert(
        `📥 <b>PULLBACK LIMIT ORDER PLACED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym} (${isLong ? 'BUY LIMIT' : 'SELL LIMIT'})\n` +
        `Entry    : $${pullbackPrice.toFixed(2)} (-15 pts dip limit)\n` +
        `Volume   : ${addLot} Lots\n` +
        `Current  : $${ltp.toFixed(2)}\n` +
        `Status   : Pending on MT5 Order Book\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    // 3. DEFENSE & TRAILING ACTIONS
    if (actionKey === 'defense_truebe') {
      const offset = isGold ? 0.50 : (isEth ? 2.50 : 0.50);
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entry = getEntryPrice(t);
        const isLong = isTradeLong(t);
        const bePrice = Number((isLong ? entry + offset : entry - offset).toFixed(2));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;
        if (ticket && accountId && entry > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            stopLoss: bePrice,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: bePrice };
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🛡️ True BE set (+spread cover) for ${rawSym}!`, true);
      }
      await sendEphemeralAlert(
        `🛡️ <b>TRUE BREAKEVEN LOCKED (+SPREAD COVER)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Buffer   : +$${offset.toFixed(2)} (Covers Spread + Comm)\n` +
        `Layers   : ${openTrades.length} Ticket(s)\n` +
        `Status   : SL updated to True BE on MT5\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'defense_trail_r') {
      const rMult = parseFloat(parts[2]) || 1.0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entry = getEntryPrice(t);
        const curSl = Number(t.risk?.initialStopLoss ?? t.risk?.currentStopLoss ?? 0);
        const riskDist = (curSl > 0 && entry > 0) ? Math.abs(entry - curSl) : (isGold ? 3.5 : 20.0);
        const isLong = isTradeLong(t);
        const trailSl = Number((isLong ? entry + (rMult * riskDist) : entry - (rMult * riskDist)).toFixed(2));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId && trailSl > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            stopLoss: trailSl,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: trailSl };
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `📈 Trailed SL to +${rMult}R for ${rawSym}!`, true);
      }
      await sendEphemeralAlert(
        `📈 <b>TRAILED STOP LOSS (+${rMult}R)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Multiple : +${rMult}R Profit Lock\n` +
        `Layers   : ${openTrades.length} Ticket(s)\n` +
        `Status   : Trailing SL Queued on MT5\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'defense_lock_dollar') {
      const amt = parseFloat(parts[2]) || 25;
      const mult = isGold ? 100 : 1;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const entry = getEntryPrice(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const isLong = isTradeLong(t);
        const dollarPerPt = qty * mult;
        const offset = amt / dollarPerPt;
        const targetSl = Number((isLong ? entry + offset : entry - offset).toFixed(2));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId && targetSl > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            stopLoss: targetSl,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: targetSl };
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🔒 Stop Loss locked at +$${amt} profit!`, true);
      }
      await sendEphemeralAlert(
        `🔒 <b>PROFIT LOCKED AT +$${amt}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Guaranteed: +$${amt.toFixed(2)}\n` +
        `Layers   : ${openTrades.length} Ticket(s)\n` +
        `Status   : SL Updated to Guaranteed Profit\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'defense_candle') {
      const quote = Mt5CommandService.getLiveQuote(rawSym);
      const ltp = quote?.ltp || Number(openTrades[0]?.simpleExecution?.entryPrice ?? 0);
      const offset = isGold ? 1.50 : (isEth ? 10.0 : 4.0);
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const isLong = isTradeLong(t);
        const candleSl = Number((isLong ? ltp - offset : ltp + offset).toFixed(2));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId && candleSl > 0) {
          await Mt5CommandService.queueModifySl({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            stopLoss: candleSl,
          });
          t.risk = { ...(t.risk || {}), currentStopLoss: candleSl };
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🕯️ SL trailed behind candle structure!`, true);
      }
      await sendEphemeralAlert(
        `🕯️ <b>TRAILED BEHIND CANDLE STRUCTURE</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Offset   : $${offset.toFixed(2)} Behind Market\n` +
        `Layers   : ${openTrades.length} Ticket(s)\n` +
        `Status   : Dynamic Candle SL Active\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'defense_runner') {
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const curSl = Number(t.risk?.currentStopLoss ?? t.risk?.initialStopLoss ?? 0);
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId) {
          await Mt5CommandService.queueModifyTp({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            takeProfit: 0,
            stopLoss: curSl > 0 ? curSl : undefined,
          });
          t.risk = { ...(t.risk || {}), plannedTarget: undefined };
          if (!t.tags?.includes('OPEN_RUNNER')) {
            t.tags = [...(t.tags || []), 'OPEN_RUNNER'];
          }
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🚫 TP Removed! ${rawSym} running uncapped.`, true);
      }
      await sendEphemeralAlert(
        `🚫 <b>RUNNER MODE ACTIVATED (NO TP)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Take Profit : REMOVED\n` +
        `Layers   : ${openTrades.length} Ticket(s)\n` +
        `Status   : Uncapped Profit Run Active\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'defense_sleep') {
      let totalClosedVol = 0;
      const offset = isGold ? 0.50 : 2.50;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const entry = getEntryPrice(t);
        const isLong = isTradeLong(t);
        const bePrice = Number((isLong ? entry + offset : entry - offset).toFixed(2));
        const closeVol = Math.max(0.01, Number((qty * 0.75).toFixed(2)));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: closeVol,
          });
          totalClosedVol = Number((totalClosedVol + closeVol).toFixed(2));

          await Mt5CommandService.queueModifyTp({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            takeProfit: 0,
            stopLoss: bePrice > 0 ? bePrice : entry,
          });
          t.risk = { ...(t.risk || {}), plannedTarget: undefined, currentStopLoss: bePrice > 0 ? bePrice : entry };
          await t.save().catch(() => {});
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `💤 Sleep Mode Active! 75% booked, remaining locked at True BE.`, true);
      }
      await sendEphemeralAlert(
        `💤 <b>SLEEP MODE ENGAGED (OVERNIGHT SHIELD)</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol      : ${rawSym}\n` +
        `Secured Vol : ${totalClosedVol} Lots (75% Profit Booked)\n` +
        `Remaining   : 25% Runner with No TP\n` +
        `Protection  : Stop Loss at True BE (+Spread)\n` +
        `Status      : Sleep Soundly, Position is Protected\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    // 4. MULTI-LAYER ACTIONS
    if (actionKey === 'act_close_top') {
      const topTrade = openTrades[openTrades.length - 1];
      const ticket = Mt5CommandService.extractTicket(topTrade);
      const qty = Number(topTrade.calculated?.openQuantity && topTrade.calculated.openQuantity > 0 ? topTrade.calculated.openQuantity : (topTrade.simpleExecution?.quantity || 1));
      const account = topTrade.accountId ? await TradingAccount.findById(topTrade.accountId) : null;
      const accountId = (account?._id || topTrade.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

      if (ticket && accountId) {
        await Mt5CommandService.queueClosePosition({
          userId: user._id,
          accountId,
          tradeId: topTrade._id,
          ticket,
          volume: qty,
        });
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🚨 Closed top layer #${ticket} (${qty}L) on ${rawSym}`, true);
      }
      await sendEphemeralAlert(
        `🚨 <b>TOP LAYER CLOSED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${rawSym}\n` +
        `Ticket   : #${ticket || 'Top'}\n` +
        `Volume   : ${qty} Lots\n` +
        `Status   : Dispatched to MT5 Server Bridge\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }

    if (actionKey === 'act_close_stack') {
      let totalQty = 0;
      for (const t of openTrades) {
        const ticket = Mt5CommandService.extractTicket(t);
        const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
        const account = t.accountId ? await TradingAccount.findById(t.accountId) : null;
        const accountId = (account?._id || t.accountId || user.defaultAccountScope?.replace('ACCOUNT:', ''))!;

        if (ticket && accountId) {
          await Mt5CommandService.queueClosePosition({
            userId: user._id,
            accountId,
            tradeId: t._id,
            ticket,
            volume: qty,
          });
          totalQty = Number((totalQty + qty).toFixed(2));
        }
      }
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
      if (cqId) {
        await this.answerCallbackQuery(botToken, cqId, `🛑 Flattened entire ${rawSym} stack (${totalQty}L)!`, true);
      }
      await sendEphemeralAlert(
        `🛑 <b>POSITION STACK FLATTENED</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol     : ${rawSym}\n` +
        `Total Vol  : ${totalQty} Lots\n` +
        `Layers     : ${openTrades.length} Ticket(s)\n` +
        `Status     : All Layers Closed on MT5\n` +
        `</pre>`
      );
      await this.updatePinnedCockpitMessage(user);
      return;
    }
  }

  /**
   * Executes pyramiding scale-in order on MT5 once original position is protected at BE.
   */
  static async executeScaleIn(
    user: any,
    botToken: string,
    chatId: string | number,
    trade: any,
    addLot: number,
    ticket?: number | null
  ): Promise<void> {
    const sym = trade.symbol;
    const isGold = (sym || '').includes('XAU') || sym === 'GOLD';
    const isEth = (sym || '').includes('ETH');
    const quote = Mt5CommandService.getLiveQuote(sym);
    const entry = Number(trade.simpleExecution?.entryPrice ?? trade.calculated?.averageEntryPrice ?? trade.entryPrice ?? 0);
    const ltp = quote?.ltp || entry;
    const isLong = (trade.direction as string) === 'LONG' || (trade.direction as string) === 'BUY';
    const isWinning = isLong ? ltp > entry : ltp < entry;

    const isExecutionRestricted = Boolean(user?.liveWatcherSettings?.restrictTelegramTradeExecution);
    if (isExecutionRestricted) {
      await this.sendMessage(
        botToken,
        chatId,
        '🔒 <b>ORDER BLOCKED: TELEGRAM TRADE EXECUTION IS RESTRICTED</b>\n\n' +
        'New trade placement from Telegram is currently locked by your safety settings to prevent impulsive execution.\n\n' +
        '• To execute trades, disable <b>Restrict Telegram Trade Execution</b> in SetupMint Settings or send <code>/unlock</code>.\n' +
        '• Position defense controls (Stop Loss, Breakeven, Close) remain fully operational.'
      );
      return;
    }

    if (!isWinning) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Pyramiding Blocked on Non-Winning Trade:</b>\n` +
        `Current market price (${ltp}) has not exceeded entry (${entry}). SetupMint strictly prohibits averaging down on losers. Pyramiding is only allowed on winning trades!`
      );
      return;
    }

    const curSl = Number(trade.risk?.currentStopLoss ?? trade.risk?.initialStopLoss ?? 0);
    const needsBeLock = isLong ? curSl < entry : curSl > entry;
    const account = trade.accountId ? await TradingAccount.findById(trade.accountId) : null;
    const accountId = (account?._id || trade.accountId)!;

    if (!trade.campaignId) {
      trade.campaignId = `CMP_${sym}_${trade._id.toString()}`;
      trade.isCampaignParent = true;
      trade.layerIndex = 0;
      if (!trade.tags.includes('PYRAMID_CAMPAIGN')) {
        trade.tags.push('PYRAMID_CAMPAIGN');
      }
    }

    if (needsBeLock && ticket && accountId) {
      await Mt5CommandService.queueModifySl({
        userId: user._id,
        accountId,
        tradeId: trade._id,
        ticket,
        stopLoss: entry,
      });
      trade.risk = { ...(trade.risk || {}), currentStopLoss: entry };
    }
    await trade.save().catch(() => {});

    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const slPts = isGold ? (presets?.goldSlPoints ?? 35) : (isEth ? (presets?.ethSlPrice ?? 30) : 50);
    const rr = isGold ? (presets?.goldRrRatio ?? 2.0) : (presets?.ethRrRatio ?? 2.5);
    const newSl = Number((isLong ? ltp - (slPts * (isGold ? 0.10 : 1.0)) : ltp + (slPts * (isGold ? 0.10 : 1.0))).toFixed(2));
    const newTp = Number((isLong ? ltp + (slPts * rr * (isGold ? 0.10 : 1.0)) : ltp - (slPts * rr * (isGold ? 0.10 : 1.0))).toFixed(2));

    await Mt5CommandService.queueOpenOrder({
      userId: user._id,
      accountId,
      symbol: sym,
      side: isLong ? 'BUY' : 'SELL',
      volume: addLot,
      stopLoss: newSl,
      takeProfit: newTp,
      comment: `SetupMint-Pyramid-${trade._id}`,
    });

    await this.sendMessage(
      botToken,
      chatId,
      `➕ <b>PYRAMIDING SCALE-IN DISPATCHED</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Symbol   : ${sym} (${isLong ? 'BUY' : 'SELL'})\n` +
      `Added Vol: ${addLot} Lots\n` +
      `Est Fill : $${ltp.toFixed(2)}\n` +
      `Base Pos : #${ticket || 'Parent'} (Locked at BE $${entry.toFixed(2)})\n` +
      `New SL   : $${newSl.toFixed(2)}\n` +
      `New TP   : $${newTp.toFixed(2)}\n` +
      `Status   : Dispatched to MT5 Server Bridge\n` +
      `</pre>\n` +
      `<i>Original trade is protected at Breakeven. Zero overall risk addition.</i>`
    );
    await this.updatePinnedCockpitMessage(user);
  }

  /**
   * Handles limit and stop pending orders via Telegram (/limit, /buylimit, /selllimit, /buystop, /sellstop).
   */
  private static async handlePendingOrderCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    cmd: string,
    args: string[] = []
  ): Promise<void> {
    if (!botToken) return;
    let sym = 'XAUUSD';
    let side: 'BUY' | 'SELL' = 'BUY';
    const orderType: 'LIMIT' | 'STOP' = cmd.includes('stop') ? 'STOP' : 'LIMIT';
    let price: number | undefined;
    let volume: number | undefined;

    if (cmd === '/limit' || cmd === '/stoporder') {
      const symArg = (args[0] || '').toUpperCase();
      if (symArg.includes('ETH')) sym = 'ETHUSD';
      else if (symArg.includes('BTC')) sym = 'BTCUSD';
      else if (symArg.includes('US30')) sym = 'US30';
      else if (symArg.includes('NAS')) sym = 'NAS100';
      else sym = 'XAUUSD';

      const sideArg = (args[1] || '').toUpperCase();
      side = sideArg === 'SELL' || sideArg === 'SHORT' ? 'SELL' : 'BUY';
      price = args[2] ? parseFloat(args[2]) : undefined;
      volume = args[3] ? parseFloat(args[3]) : undefined;
    } else {
      side = cmd.includes('sell') ? 'SELL' : 'BUY';
      for (const a of args) {
        const up = a.toUpperCase();
        if (up.includes('ETH')) sym = 'ETHUSD';
        else if (up.includes('BTC')) sym = 'BTCUSD';
        else if (up.includes('US30')) sym = 'US30';
        else if (up.includes('NAS')) sym = 'NAS100';
        else if (up.includes('GOLD') || up.includes('XAU')) sym = 'XAUUSD';
        else if (/^\d+(\.\d+)?$/.test(a)) {
          const num = parseFloat(a);
          if (!price) price = num;
          else if (!volume) volume = num;
        }
      }
    }

    if (!price || price <= 0) {
      await this.sendMessage(
        botToken,
        chatId,
        `⚠️ <b>Missing Pending Price:</b>\n\n` +
        `Usage:\n` +
        `• <code>/gold buylimit &lt;price&gt; [vol]</code> (e.g. <code>/gold buylimit 2640.00 0.04</code>)\n` +
        `• <code>/limit &lt;symbol&gt; &lt;buy|sell&gt; &lt;price&gt; [vol]</code>\n` +
        `• <code>/buylimit 2640.00</code>`
      );
      return;
    }

    const orderSubcmd = `${side.toLowerCase()}${orderType.toLowerCase()}`;
    await this.handleForexOrderCommand(user, botToken, chatId, sym as any, [orderSubcmd, String(price), ...(volume ? [String(volume)] : [])]);
  }

  /**
   * Resolves the primary MT5 / Elefin trading account for a user.
   */
  static async resolveMt5Account(userId: string | mongoose.Types.ObjectId): Promise<any> {
    const acc = await TradingAccount.findOne({
      userId,
      status: 'ACTIVE',
      $or: [
        { broker: /mt5|elefin/i },
        { name: /mt5|elefin/i },
        { 'profile.executionAdapterKey': 'ELEFIN_MT5' },
      ],
    });
    if (acc) return acc;
    const fallback = await TradingAccount.findOne({ userId, status: 'ACTIVE' });
    if (!fallback) {
      throw new Error('No active trading account found. Please configure an account in SetupMint.');
    }
    return fallback;
  }

  /**
   * Comprehensive pre-trade guardrail evaluation for Telegram MT5 orders.
   * Validates discipline rules, risk limits, stale quotes, lot caps, revenge cooldowns, and max open exposures.
   */
  static async evaluateOrderGuardrails(
    user: any,
    account: any,
    symbol: string,
    side: 'BUY' | 'SELL',
    volume: number,
    slPoints: number,
    tpPoints: number,
    ltp: number,
    quoteTimestamp?: Date
  ): Promise<{ allowed: boolean; reason?: string }> {
    // 0. Telegram Trade Execution Restriction Setting
    const isExecutionRestricted = Boolean(user?.liveWatcherSettings?.restrictTelegramTradeExecution);
    if (isExecutionRestricted) {
      return {
        allowed: false,
        reason:
          '🔒 <b>ORDER BLOCKED: TELEGRAM TRADE EXECUTION IS RESTRICTED</b>\n\n' +
          'New trade placement from Telegram is currently locked by your safety settings to prevent impulsive execution.\n\n' +
          '• To execute trades, disable <b>Restrict Telegram Trade Execution</b> in SetupMint Settings or send <code>/unlock</code>.\n' +
          '• Position defense controls (Stop Loss, Breakeven, Close) remain fully operational.',
      };
    }

    // Pre-trade guardrail switches (optional from Settings)
    const enforceGuardrails = user?.liveWatcherSettings?.enforceTelegramOrderGuardrails ?? true;
    const enforceAdaptive = user?.liveWatcherSettings?.enforceAdaptiveDayRiskGuardrails ?? true;

    // If pre-trade guardrails are disabled by user, bypass all blocking guardrails
    if (!enforceGuardrails) {
      return { allowed: true };
    }

    // 1. Hard Discipline & Behavioral Anti-Tilt Lockout (Settings: hardDisciplineLockoutEnabled)
    if (user?.liveWatcherSettings?.hardDisciplineLockoutEnabled) {
      const lastLossDate = user?.liveWatcherSettings?.lastDailyLossAlertDate;
      if (lastLossDate) {
        const todayStr = new Date().toISOString().split('T')[0];
        if (lastLossDate === todayStr) {
          return {
            allowed: false,
            reason:
              `🔒 <b>ORDER BLOCKED: HARD DISCIPLINE LOCKOUT ACTIVE</b>\n\n` +
              `Daily loss threshold was reached today. Trading lockout is in effect until tomorrow's session.`,
          };
        }
      }

      // Check consecutive losses today
      const startOfToday = new Date();
      startOfToday.setUTCHours(0, 0, 0, 0);
      const todayClosed = await Trade.find({
        userId: user._id,
        accountId: account._id,
        status: 'CLOSED',
        exitTime: { $gte: startOfToday },
      }).sort({ exitTime: -1 }).lean();

      let consecutiveLosses = 0;
      for (const t of todayClosed) {
        const netP = Number(t.calculated?.netPnL ?? (t as any).netPnL ?? 0);
        if (netP < 0) {
          consecutiveLosses++;
        } else {
          break;
        }
      }

      if (consecutiveLosses >= 3) {
        const lastLossTime = todayClosed[0]?.exitTime || new Date();
        const durationMins = user.liveWatcherSettings?.hardDisciplineLockoutDurationMins || 60;
        const elapsedMins = (Date.now() - new Date(lastLossTime).getTime()) / (1000 * 60);

        if (elapsedMins < durationMins) {
          const remainingMins = Math.ceil(durationMins - elapsedMins);
          return {
            allowed: false,
            reason:
              `🔒 <b>ORDER BLOCKED: BEHAVIORAL ANTI-TILT LOCKOUT ACTIVE</b>\n\n` +
              `You have recorded ${consecutiveLosses} consecutive losses today.\n` +
              `Discipline lockout is in effect for <b>${remainingMins} more minutes</b>. Step away from the screen to protect your capital.`,
          };
        }
      }
    }

    // 2. Mandatory Stop Loss Check
    if (!slPoints || slPoints <= 0) {
      return {
        allowed: false,
        reason:
          '🛡️ <b>ORDER BLOCKED: MANDATORY STOP LOSS REQUIRED</b>\n\n' +
          'Naked market entries are prohibited by your risk rules. Every Telegram MT5 order must include a protective Stop Loss.',
      };
    }

    // 2. Stale Quote Guardrail (Settings: staleDataThresholdSeconds, default 10s)
    const staleThreshold = user?.liveWatcherSettings?.staleDataThresholdSeconds ?? 10;
    if (quoteTimestamp) {
      const quoteAgeSec = (Date.now() - new Date(quoteTimestamp).getTime()) / 1000;
      if (quoteAgeSec > staleThreshold) {
        return {
          allowed: false,
          reason:
            `⚠️ <b>ORDER BLOCKED: STALE MARKET DATA</b>\n\n` +
            `Market feed for <b>${symbol}</b> is <b>${quoteAgeSec.toFixed(1)}s old</b> (Threshold: ${staleThreshold}s).\n` +
            `Live broker execution is blocked to protect against slippage. Wait for fresh ticks.\n\n` +
            `• To bypass: send <code>/guardrails off</code> or disable in SetupMint Settings.`,
        };
      }
    }

    // 3. Max Concurrent Open Positions Guardrail (Settings: maxOpenTrades, default 3)
    const maxOpenTrades = user?.riskSettings?.maxOpenTrades ?? 3;
    const currentOpenCount = await Trade.countDocuments({
      userId: user._id,
      accountId: account._id,
      status: 'OPEN',
    });
    if (currentOpenCount >= maxOpenTrades) {
      return {
        allowed: false,
        reason:
          `🛡️ <b>ORDER BLOCKED: MAX OPEN POSITIONS REACHED</b>\n\n` +
          `You currently have <b>${currentOpenCount} active open trade(s)</b> (Your limit: <b>${maxOpenTrades}</b>).\n` +
          `Close an existing position before taking on new risk exposure.\n\n` +
          `• To bypass: send <code>/guardrails off</code> or disable in SetupMint Settings.`,
      };
    }

    // 4. Adaptive Day-Risk State (Dynamic Daily Trades, Dynamic Daily Loss, & Defensive Vol Guard)
    if (enforceAdaptive) {
      const isGoldSym = (symbol || '').includes('XAU') || symbol === 'GOLD';
      const pointScale = isGoldSym ? 0.10 : 1.0;
      const multiplier = isGoldSym ? 100 : 1;
      const adaptive = await this.evaluateAdaptiveDayRiskState(
        user,
        account,
        symbol,
        slPoints,
        pointScale,
        multiplier,
        side
      );

      // 4a. Dynamic Daily Trade Limit Guardrail
      if (adaptive.isTradeLimitReached) {
        const bonusText = adaptive.bonusTradesEarned > 0 ? ` (Includes +${adaptive.bonusTradesEarned} bonus trades)` : '';
        const regimeHint = adaptive.regime === 'DEFENSIVE'
          ? 'Throttled by Defensive Mode to curb tilt & protect capital.'
          : 'Overtrading guardrail active. Step away to preserve capital.';
        return {
          allowed: false,
          reason:
            `🛡️ <b>ORDER BLOCKED: DAILY TRADE LIMIT REACHED</b>\n\n` +
            `You have taken <b>${adaptive.todayTradesCount} trade(s) today</b> (Dynamic limit: <b>${adaptive.effectiveMaxDailyTrades}</b>${bonusText}).\n` +
            `Day State: ${adaptive.regimeBadge} <b>${adaptive.regimeLabel}</b>.\n` +
            `${regimeHint}\n\n` +
            `• To bypass: send <code>/adaptive off</code> or disable in SetupMint Settings.`,
        };
      }

      // 5. Dynamic Daily Loss Limit Guardrail
      if (adaptive.isDailyLossBreached) {
        return {
          allowed: false,
          reason:
            `🛑 <b>ORDER BLOCKED: DAILY LOSS LIMIT BREACHED</b>\n\n` +
            `Your net PnL today is <b>-$${Math.abs(adaptive.todayTotalPnL).toFixed(2)}</b> (Daily loss limit: <b>-$${adaptive.effectiveDailyLossLimit.toFixed(2)}</b>).\n` +
            `Remaining buffer: <b>$0.00</b>. Locked for today to protect capital.\n\n` +
            `• To bypass: send <code>/adaptive off</code> or disable in SetupMint Settings.`,
        };
      }

      // 5b. Defensive Mode Volume Cap Guardrail (Prevents outsized tilt betting)
      if (adaptive.regime === 'DEFENSIVE') {
        const maxDefensiveLot = Math.max(0.02, Number((adaptive.tiers.bestOptionLot * 2).toFixed(2)));
        if (volume > maxDefensiveLot) {
          return {
            allowed: false,
            reason:
              `🛡️ <b>ORDER BLOCKED: DEFENSIVE MODE LOT CAP ACTIVE</b>\n\n` +
              `You are in <b>${adaptive.regimeBadge} ${adaptive.regimeLabel}</b> (${adaptive.consecutiveLosses} consecutive losses / net -$${Math.abs(adaptive.todayTotalPnL).toFixed(2)}).\n` +
              `To prevent tilt and drawdown escalation, max allowed lot size is capped at <b>${maxDefensiveLot.toFixed(2)} Lots</b> (Requested: <b>${volume.toFixed(2)} Lots</b>).\n` +
              `Stick to recommended defensive sizing (${adaptive.tiers.bestOptionLot.toFixed(2)}L) or micro (${adaptive.tiers.microLot.toFixed(2)}L).\n\n` +
              `• To bypass: send <code>/adaptive off</code> or disable in SetupMint Settings.`,
          };
        }
      }
    }

    // 6. Account Lot Cap Guardrail (Settings / Account Profile: lotCap)
    const lotCap = account?.riskRules?.lotCap ?? account?.profile?.riskRules?.lotCap;
    if (lotCap && lotCap > 0 && volume > lotCap) {
      return {
        allowed: false,
        reason:
          `🛡️ <b>ORDER BLOCKED: LOT CAP EXCEEDED</b>\n\n` +
          `Requested volume (<b>${volume} Lots</b>) exceeds this account's maximum allowed lot cap of <b>${lotCap} Lots</b>.`,
      };
    }

    // 7. Per-Trade Maximum Dollar Risk Guardrail (Settings: maxRiskPerTradePercent, default 2.0%)
    const isGold = symbol.includes('XAU') || symbol === 'GOLD';
    const tradeRiskDollars = isGold ? slPoints * 10 * volume : slPoints * volume;
    const balance = Number(account.currentBalance || account.initialBalance || 10000);
    const maxRiskPct = user?.riskSettings?.maxRiskPerTradePercent ?? 2.0;
    const maxAllowedRiskDollars = (balance * maxRiskPct) / 100;

    if (maxAllowedRiskDollars > 0 && tradeRiskDollars > maxAllowedRiskDollars * 1.05) {
      return {
        allowed: false,
        reason:
          `🛡️ <b>ORDER BLOCKED: RISK PER TRADE EXCEEDED</b>\n\n` +
          `This order risks <b>-$${tradeRiskDollars.toFixed(2)}</b>.\n` +
          `Your maximum allowed risk per trade is <b>-$${maxAllowedRiskDollars.toFixed(2)}</b> (${maxRiskPct}% of $${balance.toLocaleString()}).\n` +
          `Reduce volume or use <code>/risk ${isGold ? 'gold' : 'eth'} ${Math.floor(maxAllowedRiskDollars)}</code> for auto-sizing.`,
      };
    }

    // 8. Revenge Trading Cooldown Guardrail (Settings: revengeTradingMinutes, default 30m)
    const revengeMins = user?.riskSettings?.revengeTradingMinutes ?? 0;
    if (revengeMins > 0) {
      const cooldownSince = new Date(Date.now() - revengeMins * 60 * 1000);
      const recentLosingTrade = await Trade.findOne({
        userId: user._id,
        accountId: account._id,
        status: 'CLOSED',
        exitTime: { $gte: cooldownSince },
        $or: [{ 'calculated.netPnL': { $lt: 0 } }, { netPnL: { $lt: 0 } }],
      }).sort({ exitTime: -1 }).lean();

      if (recentLosingTrade) {
        const lossPnl = recentLosingTrade.calculated?.netPnL ?? (recentLosingTrade as any).netPnL ?? 0;
        const exitTimeMs = recentLosingTrade.exitTime ? new Date(recentLosingTrade.exitTime).getTime() : Date.now();
        const closedMinsAgo = Math.max(0, Math.round((Date.now() - exitTimeMs) / 60000));
        return {
          allowed: false,
          reason:
            `🛑 <b>ORDER BLOCKED: REVENGE TRADING COOLDOWN ACTIVE</b>\n\n` +
            `You closed a losing trade (-$${Math.abs(lossPnl).toFixed(2)}) <b>${closedMinsAgo}m ago</b> (Cooldown: <b>${revengeMins}m</b>).\n` +
            `Take a breather and allow emotional variance to settle before re-entering.`,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Executes a direct MT5 order triggered from a Telegram button callback.
   */
  static async executeTelegramOrder(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    symbol: string,
    side: 'BUY' | 'SELL',
    volume: number,
    slPoints: number,
    tpPoints: number
  ): Promise<void> {
    if (!botToken) return;

    try {
      const account = await this.resolveMt5Account(user._id);
      const isGold = symbol.includes('XAU') || symbol === 'GOLD';
      const cleanSym = isGold ? 'XAUUSD' : (symbol.includes('ETH') ? 'ETHUSD' : symbol.toUpperCase());

      // Fetch live price
      let ltp = 0;
      let quoteTimestamp: Date | undefined;
      const mt5Quote = Mt5CommandService.getLiveQuote(cleanSym);
      if (mt5Quote && mt5Quote.ltp > 0) {
        ltp = mt5Quote.ltp;
        quoteTimestamp = mt5Quote.timestamp;
      }
      if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(cleanSym)) {
        try {
          const quotes = await GlobalCfdCandleProvider.getLiveQuotes([cleanSym]);
          const gq = quotes.get(cleanSym);
          if (gq && gq.ltp > 0) {
            ltp = gq.ltp;
            quoteTimestamp = gq.timestamp;
          }
        } catch {}
      }
      if (ltp === 0) {
        const recentTrade = await Trade.findOne({ userId: user._id, symbol: new RegExp(cleanSym, 'i') }).sort({ createdAt: -1 });
        ltp = recentTrade?.simpleExecution?.entryPrice || (isGold ? 2650 : 3100);
      }

      // 1. Evaluate Pre-Trade Guardrails
      const guardrail = await this.evaluateOrderGuardrails(
        user,
        account,
        cleanSym,
        side,
        volume,
        slPoints,
        tpPoints,
        ltp,
        quoteTimestamp
      );

      if (!guardrail.allowed) {
        const buttons: ITelegramInlineButton[][] = [
          [
            { text: '📊 Open Trades', callback_data: 'cmd_trades' },
            { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
          ],
        ];
        await this.sendMessage(botToken, chatId, guardrail.reason || '🛡️ Order blocked by risk guardrails.', buttons);
        return;
      }

      const slDist = isGold ? slPoints * 0.10 : slPoints;
      const tpDist = isGold ? tpPoints * 0.10 : tpPoints;

      const slPrice = side === 'BUY' ? ltp - slDist : ltp + slDist;
      const tpPrice = tpDist > 0 ? (side === 'BUY' ? ltp + tpDist : ltp - tpDist) : 0;

      await Mt5CommandService.queueOpenOrder({
        userId: user._id,
        accountId: account._id,
        symbol: cleanSym,
        side,
        volume,
        stopLoss: Number(slPrice.toFixed(2)),
        takeProfit: tpPrice > 0 ? Number(tpPrice.toFixed(2)) : undefined,
        comment: `TG-${cleanSym}`,
      });

      // Clear any pre-order submenu state so live cockpit displays freshly queued order
      TelegramAlertService.clearSubmenu(user._id);

      const estRisk = isGold ? (slPoints * 10 * volume) : (slDist * volume);
      const estReward = tpDist > 0 ? (isGold ? (tpPoints * 10 * volume) : (tpDist * volume)) : 0;

      const confirmText =
        `⚡ <b>MT5 ORDER QUEUED ON BRIDGE</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${cleanSym}\n` +
        `Side     : ${side}\n` +
        `Volume   : ${volume.toFixed(2)} Lots\n` +
        `Est. Fill: $${ltp.toFixed(2)}\n` +
        `Stop Loss: $${slPrice.toFixed(2)} (-$${estRisk.toFixed(2)})\n` +
        (tpPrice > 0 ? `Target   : $${tpPrice.toFixed(2)} (+$${estReward.toFixed(2)})\n` : '') +
        `Account  : ${account.name || 'MT5'}\n` +
        `Status   : QUEUED (Pending 1s EA poll)\n` +
        `</pre>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<i>Order will execute on the connected MT5 terminal.</i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '🔄 Check Price', callback_data: `price_${cleanSym}` },
          { text: `🚨 Close All ${cleanSym}`, callback_data: isGold ? 'cmd_close_gold' : 'cmd_close_eth' },
        ],
        [
          { text: '📊 View Open Trades', callback_data: 'cmd_trades' },
          { text: '📌 Pin Cockpit', callback_data: 'cmd_pin_cockpit' },
        ],
      ];

      await this.sendMessage(botToken, chatId, confirmText, buttons);

      // Automatically pin (or update in-place) the live cockpit with the newly queued position
      await this.autoPinOrUpdateCockpit(user).catch(() => {});
    } catch (err: any) {
      await this.sendMessage(
        botToken,
        chatId,
        `❌ <b>Order Execution Failed:</b> ${err.message}`
      );
    }
  }

  /**
   * Handles /checklist [on|off|gate on|gate off] — displays live 3-layer Pre-Trade Checklist
   * and lets the trader toggle the 1-tap Telegram Pre-Execution Checklist Gate.
   */
  static async handleChecklistCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[] = [],
    editMessageId?: number
  ): Promise<void> {
    if (!botToken) return;

    const normalizedArgs = args.map((a) => a.toLowerCase().trim()).filter(Boolean);
    const toggleWord = normalizedArgs[0] === 'gate' ? normalizedArgs[1] : normalizedArgs[0];
    if (toggleWord === 'on' || toggleWord === 'enable' || toggleWord === 'off' || toggleWord === 'disable') {
      const nextEnabled = toggleWord === 'on' || toggleWord === 'enable';
      const currentSettings = PreTradeChecklistService.normalizeSettings(user.preTradeChecklistSettings);
      await User.findByIdAndUpdate(user._id, {
        $set: {
          'preTradeChecklistSettings.telegramGateEnabled': nextEnabled,
        },
      });
      user.preTradeChecklistSettings = { ...currentSettings, telegramGateEnabled: nextEnabled };
    }

    const account = await this.resolveMt5Account(user._id).catch(() => null);
    const evalRes = await PreTradeChecklistService.evaluate(user._id, {
      accountId: account?._id?.toString(),
    });

    const html =
      PreTradeChecklistService.formatTelegramChecklistHtml(evalRes) +
      `\n\n<i>Tip: Use <code>/checklist on</code> or <code>/checklist off</code> to toggle the pre-order gate, or customize rules in Web Settings → Risk &amp; Guardrails.</i>`;

    const gateOn = evalRes.settings.telegramGateEnabled;
    const buttons: ITelegramInlineButton[][] = [
      [
        {
          text: gateOn ? '🔓 Turn Pre-Order Gate OFF' : '🔒 Turn Pre-Order Gate ON',
          callback_data: 'checklist_gate_toggle',
        },
      ],
      [
        { text: '🔄 Refresh Guards', callback_data: 'checklist_refresh' },
        { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
      ],
    ];

    if (editMessageId) {
      await this.editMessageText(botToken, chatId, editMessageId, html, buttons);
    } else {
      await this.sendMessage(botToken, chatId, html, buttons);
    }
  }

  /**
   * Handles /gold (and /xau) or /eth (and /ethereum) orders and menus.
   */
  static async handleForexOrderCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    defaultSymbol: string,
    args: string[] = []
  ): Promise<void> {
    if (!botToken) return;

    const isGold = defaultSymbol.includes('XAU') || defaultSymbol === 'GOLD';
    const isEth = defaultSymbol.includes('ETH');
    const isBtc = defaultSymbol.includes('BTC');
    const isUs30 = defaultSymbol.includes('US30') || defaultSymbol.includes('DOW');
    const isNas = defaultSymbol.includes('NAS') || defaultSymbol.includes('USTEC');

    let cleanSym = defaultSymbol;
    if (isGold) cleanSym = 'XAUUSD';
    else if (isEth) cleanSym = 'ETHUSD';
    else if (isBtc) cleanSym = 'BTCUSD';
    else if (isUs30) cleanSym = 'US30';
    else if (isNas) cleanSym = 'NAS100';

    // Subcommand: /gold close or /eth close
    if (args.length > 0 && args[0].toLowerCase() === 'close') {
      await this.handleCloseSymbolPositions(user, botToken, chatId, cleanSym);
      return;
    }

    // Subcommand: /gold sl <val> or /eth sl <val>
    if (args.length > 1 && args[0].toLowerCase() === 'sl') {
      await this.handleCustomStopLossCommand(user, botToken, chatId, [cleanSym, args[1]]);
      return;
    }

    // Subcommand: /gold add or /eth add (Pyramiding)
    if (args.length > 0 && (args[0].toLowerCase() === 'add' || args[0].toLowerCase() === 'pyramid')) {
      await this.handlePyramidingCommand(user, botToken, chatId, [cleanSym, ...(args.slice(1))]);
      return;
    }

    // Check if user specified BUY, SELL, or PENDING (BUY_LIMIT, SELL_LIMIT, BUY_STOP, SELL_STOP)
    const actionArg = (args[0] || '').toLowerCase();
    const isLimit = actionArg.includes('limit');
    const isStop = actionArg.includes('stop') && !actionArg.includes('sl');
    const isPending = isLimit || isStop;
    const orderType: 'MARKET' | 'LIMIT' | 'STOP' = isLimit ? 'LIMIT' : (isStop ? 'STOP' : 'MARKET');

    const isBuy = actionArg === 'buy' || actionArg === 'b' || actionArg === 'long' || actionArg.startsWith('buy');
    const isSell = actionArg === 'sell' || actionArg === 's' || actionArg === 'short' || actionArg.startsWith('sell');

    if (isBuy || isSell) {
      const side: 'BUY' | 'SELL' = isBuy ? 'BUY' : 'SELL';

      const presets = user?.liveWatcherSettings?.telegramForexPresets;
      const presetGoldLot = presets?.goldDefaultLot ?? DEFAULT_FOREX_PRESETS.gold.defaultLot;
      const presetGoldSl = presets?.goldSlPoints ?? DEFAULT_FOREX_PRESETS.gold.defaultSlPoints;
      const presetGoldRr = presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr;
      const presetEthLot = presets?.ethDefaultLot ?? DEFAULT_FOREX_PRESETS.eth.defaultLot;
      const presetEthSl = presets?.ethSlPrice ?? DEFAULT_FOREX_PRESETS.eth.defaultSlPrice;
      const presetEthRr = presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr;

      let volume = isGold ? presetGoldLot : (isEth ? presetEthLot : (isBtc ? 0.05 : 0.10));
      let slPoints = isGold ? presetGoldSl : (isEth ? presetEthSl : (isBtc ? 300 : (isUs30 ? 60 : 40)));
      let rr = isGold ? presetGoldRr : (isEth ? presetEthRr : 2.5);
      let tpPoints = slPoints * rr;

      let explicitSlPrice: number | undefined;
      let explicitTpPrice: number | undefined;
      let pendingPrice: number | undefined;

      for (let i = 1; i < args.length; i++) {
        const a = args[i].toLowerCase();
        if (/^\d+(\.\d+)?$/.test(a)) {
          const num = parseFloat(a);
          if (isPending && !pendingPrice && (num > 50 || isGold || isBtc || isUs30 || isNas)) {
            pendingPrice = num;
          } else if (num > 0) {
            volume = num;
          }
        } else if (a.startsWith('vol=') || a.startsWith('volume=') || a.startsWith('lot=') || a.startsWith('lots=')) {
          const v = parseFloat(a.split('=')[1]);
          if (v > 0) volume = v;
        } else if (a.startsWith('price=')) {
          const p = parseFloat(a.split('=')[1]);
          if (p > 0) pendingPrice = p;
        } else if (a.startsWith('sl=') || a.startsWith('stop=')) {
          const valStr = a.split('=')[1].replace('pts', '').replace('pips', '');
          const val = parseFloat(valStr);
          if (val > 0) {
            if (val > 100) {
              explicitSlPrice = val;
            } else {
              slPoints = val;
            }
          }
        } else if (a.startsWith('tp=') || a.startsWith('target=')) {
          const valStr = a.split('=')[1].replace('pts', '').replace('pips', '');
          const val = parseFloat(valStr);
          if (val > 0) {
            if (val > 100) {
              explicitTpPrice = val;
            } else {
              tpPoints = val;
            }
          }
        }
      }

      // Fetch live price
      let ltp = 0;
      let quoteTimestamp: Date | undefined;
      const mt5Quote = Mt5CommandService.getLiveQuote(cleanSym);
      if (mt5Quote && mt5Quote.ltp > 0) {
        ltp = mt5Quote.ltp;
        quoteTimestamp = mt5Quote.timestamp;
      }
      if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(cleanSym)) {
        try {
          const quotes = await GlobalCfdCandleProvider.getLiveQuotes([cleanSym]);
          const gq = quotes.get(cleanSym);
          if (gq && gq.ltp > 0) {
            ltp = gq.ltp;
            quoteTimestamp = gq.timestamp;
          }
        } catch {}
      }
      if (ltp === 0) {
        const recent = await Trade.findOne({ userId: user._id, symbol: new RegExp(cleanSym, 'i') }).sort({ createdAt: -1 });
        ltp = recent?.simpleExecution?.entryPrice || (isGold ? 2650 : (isBtc ? 85000 : (isUs30 ? 44000 : 3100)));
      }

      const basePrice = isPending && pendingPrice ? pendingPrice : ltp;
      const slDist = isGold ? slPoints * 0.10 : slPoints;
      const tpDist = isGold ? tpPoints * 0.10 : tpPoints;

      const finalSl = explicitSlPrice || (side === 'BUY' ? basePrice - slDist : basePrice + slDist);
      const finalTp = explicitTpPrice || (side === 'BUY' ? basePrice + tpDist : basePrice - tpDist);

      const account = await this.resolveMt5Account(user._id);

      // Evaluate Pre-Trade Guardrails
      const guardrail = await this.evaluateOrderGuardrails(
        user,
        account,
        cleanSym,
        side,
        volume,
        slPoints,
        tpPoints,
        ltp,
        quoteTimestamp
      );

      if (!guardrail.allowed) {
        const buttons: ITelegramInlineButton[][] = [
          [
            { text: '📊 Open Trades', callback_data: 'cmd_trades' },
            { text: '📌 Live Cockpit', callback_data: 'cmd_cockpit' },
          ],
        ];
        await this.sendMessage(botToken, chatId, guardrail.reason || '🛡️ Order blocked by risk guardrails.', buttons);
        return;
      }

      // Optional Telegram Pre-Execution Checklist Gate (intercepts before queuing MT5 order)
      const checklistSettings = PreTradeChecklistService.normalizeSettings(user.preTradeChecklistSettings);
      if (checklistSettings.telegramGateEnabled) {
        const evalRes = await PreTradeChecklistService.evaluate(user._id, {
          accountId: account._id?.toString(),
          symbol: cleanSym,
          direction: side,
          entryPrice: basePrice,
          stopLossPrice: finalSl,
          targetPrice: finalTp,
        });
        const token = crypto.randomBytes(4).toString('hex');
        TelegramAlertService.pendingChecklistOrders.set(token, {
          userId: user._id.toString(),
          accountId: account._id,
          accountName: account.name || 'MT5',
          symbol: cleanSym,
          side,
          volume,
          orderType,
          price: isPending ? pendingPrice : undefined,
          ltp,
          finalSl,
          finalTp,
          isGold,
          expiresAt: Date.now() + 2 * 60 * 1000,
        });

        const hasBlocker = evalRes.summary.autoFailCount > 0;
        const gateHtml =
          PreTradeChecklistService.formatTelegramChecklistHtml(evalRes, {
            symbol: cleanSym,
            side,
            volume,
            ltp: basePrice,
          }) +
          `\n\n<b>Proposed Order:</b> ${side} ${volume.toFixed(2)}L ${cleanSym} @ ~$${basePrice.toFixed(2)} | SL $${finalSl.toFixed(2)} | TP $${finalTp.toFixed(2)}\n` +
          `<i>Tap below to confirm checklist & execute (expires in 2m):</i>`;

        const gateButtons: ITelegramInlineButton[][] = [
          [
            {
              text: hasBlocker
                ? `⚠️ Override Gate & Execute ${side} ${cleanSym}`
                : `✅ All Rules Verified — Execute ${side} ${cleanSym}`,
              callback_data: `ck_exec:${token}`,
            },
          ],
          [{ text: '❌ Stand Down / Skip Trade', callback_data: `ck_cancel:${token}` }],
        ];
        await this.sendMessage(botToken, chatId, gateHtml, gateButtons);
        return;
      }

      await Mt5CommandService.queueOpenOrder({
        userId: user._id,
        accountId: account._id,
        symbol: cleanSym,
        side,
        volume,
        orderType,
        price: isPending ? pendingPrice : undefined,
        stopLoss: Number(finalSl.toFixed(2)),
        takeProfit: Number(finalTp.toFixed(2)),
        comment: `TG-${cleanSym}`,
      });

      // Clear any pre-order submenu state so live cockpit displays freshly queued order
      TelegramAlertService.clearSubmenu(user._id);

      const estRisk = isGold ? (Math.abs(basePrice - finalSl) * 100 * volume) : (Math.abs(basePrice - finalSl) * volume);
      const estReward = Math.abs(finalTp - basePrice) * (isGold ? 100 : 1) * volume;

      const title = orderType === 'MARKET' ? '⚡ <b>MT5 ORDER QUEUED ON BRIDGE</b>' : `⏳ <b>MT5 PENDING ${orderType} ORDER QUEUED</b>`;
      const priceLine = isPending && pendingPrice ? `Price    : $${pendingPrice.toFixed(2)}\n` : `Est. Fill: $${ltp.toFixed(2)}\n`;

      const text =
        `${title}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<pre>\n` +
        `Symbol   : ${cleanSym}\n` +
        `Side     : ${side}\n` +
        `Type     : ${orderType}\n` +
        `Volume   : ${volume.toFixed(2)} Lots\n` +
        priceLine +
        `Stop Loss: $${finalSl.toFixed(2)} (-$${estRisk.toFixed(2)})\n` +
        `Target   : $${finalTp.toFixed(2)} (+$${estReward.toFixed(2)})\n` +
        `Account  : ${account.name || 'MT5'}\n` +
        `Status   : QUEUED (Pending 1s EA poll)\n` +
        `</pre>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<i>Execution will confirm momentarily on MT5.</i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '🔄 Refresh Price', callback_data: `price_${cleanSym}` },
          { text: `🚨 Close All ${cleanSym}`, callback_data: isGold ? 'cmd_close_gold' : 'cmd_close_eth' },
        ],
        [
          { text: '📊 Open Trades', callback_data: 'cmd_trades' },
          { text: '📌 Pin Cockpit', callback_data: 'cmd_pin_cockpit' },
        ],
      ];

      await this.sendMessage(botToken, chatId, text, buttons);
      return;
    }

    // No buy/sell specified: show dedicated quick menu
    let ltp = 0;
    let bid = 0;
    let ask = 0;
    const mt5Quote = Mt5CommandService.getLiveQuote(cleanSym);
    if (mt5Quote && mt5Quote.ltp > 0) {
      ltp = mt5Quote.ltp;
      bid = mt5Quote.bid || ltp;
      ask = mt5Quote.ask || ltp;
    }
    if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(cleanSym)) {
      try {
        const quotes = await GlobalCfdCandleProvider.getLiveQuotes([cleanSym]);
        const gq = quotes.get(cleanSym);
        if (gq && gq.ltp > 0) {
          ltp = gq.ltp;
          bid = (gq as any).bid || (ltp - 0.20);
          ask = (gq as any).ask || (ltp + 0.20);
        }
      } catch {}
    }
    if (ltp === 0) ltp = isGold ? 2650 : 3100;

    const spreadStr = bid > 0 && ask > 0 ? `$${(ask - bid).toFixed(2)}` : '$0.35';

    // Find active open trades for this symbol
    const openTrades = await Trade.find({
      userId: user._id,
      status: 'OPEN',
      symbol: new RegExp(cleanSym, 'i'),
    }).lean();

    let openSummary = 'None (Flat)';
    if (openTrades.length > 0) {
      openSummary = openTrades
        .map((t: any) => {
          const entry = t.simpleExecution?.entryPrice || t.calculated?.averageEntryPrice || 0;
          const pnl = t.calculated?.floatingNetPnL ?? t.floatingNetPnL ?? 0;
          const sign = pnl >= 0 ? '+' : '';
          return `• ${t.direction} ${t.simpleExecution?.quantity || 1} lots @ $${entry} (${sign}$${pnl.toFixed(2)})`;
        })
        .join('\n');
    }

    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const defaultLot = isGold
      ? (presets?.goldDefaultLot ?? DEFAULT_FOREX_PRESETS.gold.defaultLot)
      : (presets?.ethDefaultLot ?? DEFAULT_FOREX_PRESETS.eth.defaultLot);
    const defaultSl = isGold
      ? (presets?.goldSlPoints ?? DEFAULT_FOREX_PRESETS.gold.defaultSlPoints)
      : (presets?.ethSlPrice ?? DEFAULT_FOREX_PRESETS.eth.defaultSlPrice);
    const defaultRr = isGold
      ? (presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr)
      : (presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr);
    const defaultTp = Number((defaultSl * defaultRr).toFixed(2));

    const menuText =
      `🪙 <b>${cleanSym} • Quick Trading Cockpit</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `LTP       : $${ltp.toFixed(2)}\n` +
      `Spread    : ${spreadStr}\n` +
      `Preset Lot: ${defaultLot} Lots\n` +
      `Preset SL : ${defaultSl} pts ($${(isGold ? defaultSl * 0.10 : defaultSl).toFixed(2)})\n` +
      `Preset TP : ${defaultTp} pts ($${(isGold ? defaultTp * 0.10 : defaultTp).toFixed(2)})\n` +
      `</pre>\n` +
      `<b>Active Positions:</b>\n${openSummary}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>Tap below for 1-click execution:</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        {
          text: `🟢 BUY ${cleanSym} (${defaultLot})`,
          callback_data: `deck:order_prep:${cleanSym}:BUY`,
        },
        {
          text: `🔴 SELL ${cleanSym} (${defaultLot})`,
          callback_data: `deck:order_prep:${cleanSym}:SELL`,
        },
      ],
      [
        { text: '🛡️ Lock Breakeven', callback_data: 'cmd_lock_be_all' },
        { text: `🚨 Close All ${cleanSym}`, callback_data: isGold ? 'cmd_close_gold' : 'cmd_close_eth' },
      ],
      [
        { text: '💵 Risk $50 Calculator', callback_data: `price_${cleanSym}` },
        { text: '📌 Pin Live Cockpit', callback_data: 'cmd_pin_cockpit' },
      ],
    ];

    await this.sendMessage(botToken, chatId, menuText, buttons);
  }

  /**
   * Calculates lot size based on dollar risk and presents 1-tap execution buttons.
   * Usage: /risk gold 50 or /risk eth 100 or /risk 50
   */
  static async handleRiskCalculatorCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    args: string[] = []
  ): Promise<void> {
    if (!botToken) return;

    let symbol = 'XAUUSD';
    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    let dollarRisk = presets?.defaultDollarRisk ?? 50;
    let customSlPoints: number | undefined;

    for (const a of args) {
      const lower = a.toLowerCase();
      if (lower === 'gold' || lower === 'xau' || lower === 'xauusd') {
        symbol = 'XAUUSD';
      } else if (lower === 'eth' || lower === 'ethereum' || lower === 'ethusd') {
        symbol = 'ETHUSD';
      } else if (lower.startsWith('sl=') || lower.startsWith('stop=')) {
        const slVal = parseFloat(lower.split('=')[1].replace('pts', ''));
        if (slVal > 0) customSlPoints = slVal;
      } else if (/^\$?\d+(\.\d+)?$/.test(lower)) {
        const num = parseFloat(lower.replace('$', ''));
        if (num > 0) dollarRisk = num;
      }
    }

    const isGold = symbol === 'XAUUSD';
    const presetGoldSl = presets?.goldSlPoints ?? DEFAULT_FOREX_PRESETS.gold.defaultSlPoints;
    const presetGoldRr = presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr;
    const presetEthSl = presets?.ethSlPrice ?? DEFAULT_FOREX_PRESETS.eth.defaultSlPrice;
    const presetEthRr = presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr;

    const slPoints = customSlPoints || (isGold ? presetGoldSl : presetEthSl);
    const tpPoints = isGold ? Number((slPoints * presetGoldRr).toFixed(2)) : Number((slPoints * presetEthRr).toFixed(2));

    let lots = isGold ? dollarRisk / (slPoints * 10) : dollarRisk / slPoints;
    lots = Math.max(0.01, Number(lots.toFixed(2)));

    // Fetch live quote
    let ltp = 0;
    const mt5Quote = Mt5CommandService.getLiveQuote(symbol);
    if (mt5Quote && mt5Quote.ltp > 0) ltp = mt5Quote.ltp;
    if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(symbol)) {
      try {
        const quotes = await GlobalCfdCandleProvider.getLiveQuotes([symbol]);
        const gq = quotes.get(symbol);
        if (gq && gq.ltp > 0) ltp = gq.ltp;
      } catch {}
    }
    if (ltp === 0) ltp = isGold ? 2650 : 3100;

    const slDist = isGold ? slPoints * 0.10 : slPoints;
    const tpDist = isGold ? tpPoints * 0.10 : tpPoints;

    const text =
      `📐 <b>${symbol} • Dollar-Risk Position Calculator</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Risk Budget  : $${dollarRisk.toFixed(2)}\n` +
      `Stop Buffer  : ${slPoints} points ($${slDist.toFixed(2)})\n` +
      `Calculated   : ${lots.toFixed(2)} Lots\n` +
      `Est. Fill    : $${ltp.toFixed(2)}\n` +
      `Target (1:2) : +${tpPoints} points ($${tpDist.toFixed(2)})\n` +
      `</pre>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>Tap below to enter with calculated risk:</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        {
          text: `🟢 BUY ${lots.toFixed(2)} ${symbol}`,
          callback_data: `order:${symbol}:BUY:${lots}:${slPoints}:${tpPoints}:exec`,
        },
        {
          text: `🔴 SELL ${lots.toFixed(2)} ${symbol}`,
          callback_data: `order:${symbol}:SELL:${lots}:${slPoints}:${tpPoints}:exec`,
        },
      ],
      [
        { text: '🔄 Refresh Price', callback_data: `price_${symbol}` },
        { text: '📌 Pin Cockpit', callback_data: 'cmd_pin_cockpit' },
      ],
    ];

    await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Evaluates the trader's dynamic day-risk regime (HOUSE_MONEY, DEFENSIVE, NEUTRAL),
   * audits account rules & prop firm daily loss limits, calculates dynamic trade limits & bonus trades,
   * and produces adaptive sizing tiers & ladder recommendations.
   */
  static async evaluateAdaptiveDayRiskState(
    user: any,
    account?: any,
    symbol: string = 'XAUUSD',
    slPoints: number = 35,
    pointScale: number = 0.10,
    multiplier: number = 100,
    side: 'BUY' | 'SELL' = 'BUY'
  ): Promise<IAdaptiveDayRiskState> {
    let acc = account;
    if (!acc || !acc._id) {
      try {
        acc = await this.resolveMt5Account(user._id);
      } catch {
        acc = null;
      }
    }

    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    let todayClosedTrades: any[] = [];
    let openTrades: any[] = [];
    let todayTradesCount = 0;

    if (acc?._id) {
      todayClosedTrades = await Trade.find({
        userId: user._id,
        accountId: acc._id,
        status: 'CLOSED',
        exitTime: { $gte: startOfDay },
      }).sort({ exitTime: -1 }).lean();

      openTrades = await Trade.find({
        userId: user._id,
        accountId: acc._id,
        status: 'OPEN',
      }).lean();

      todayTradesCount = await Trade.countDocuments({
        userId: user._id,
        accountId: acc._id,
        createdAt: { $gte: startOfDay },
      });
    }

    let todayRealizedPnL = 0;
    let todayWinCount = 0;
    let todayLossCount = 0;
    let consecutiveLosses = 0;
    let streakCounted = false;
    let accumulatedR = 0;

    // Resolve base 1R upfront for fallback R calculation
    const balance = Number(acc?.currentBalance || acc?.initialBalance || 100000);
    const maxRiskPct =
      acc?.riskRules?.maxRiskPerTradePercent ??
      acc?.profile?.riskRules?.maxRiskPerTradePercent ??
      user?.riskSettings?.maxRiskPerTradePercent ??
      1.0;
    const maxAllowedRiskDollars = (balance * maxRiskPct) / 100;
    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const defaultDollarRisk = presets?.defaultDollarRisk;
    const effectiveBase1RDollar = defaultDollarRisk ?? Math.min(50, maxAllowedRiskDollars);
    const base1RDollar = effectiveBase1RDollar;

    for (const t of todayClosedTrades) {
      const pnl = Number(t.calculated?.netPnL ?? (t as any).netPnL ?? 0);
      todayRealizedPnL += pnl;
      if (pnl > 0) {
        todayWinCount++;
        if (!streakCounted) {
          streakCounted = true;
        }
      } else if (pnl < 0) {
        todayLossCount++;
        if (!streakCounted) {
          consecutiveLosses++;
        }
      }

      // Calculate realized R for this trade
      let tradeR = 0;
      if (t.calculated?.realizedRMultiple !== undefined && t.calculated.realizedRMultiple !== null) {
        tradeR = Number(t.calculated.realizedRMultiple);
      } else if (t.risk?.realizedRMultiple !== undefined && t.risk.realizedRMultiple !== null) {
        tradeR = Number(t.risk.realizedRMultiple);
      } else if (t.calculated?.riskAmount && Number(t.calculated.riskAmount) > 0) {
        tradeR = pnl / Number(t.calculated.riskAmount);
      } else if (t.risk?.plannedRiskAmount && Number(t.risk.plannedRiskAmount) > 0) {
        tradeR = pnl / Number(t.risk.plannedRiskAmount);
      } else if (t.risk?.estimatedRiskAmount && Number(t.risk.estimatedRiskAmount) > 0) {
        tradeR = pnl / Number(t.risk.estimatedRiskAmount);
      } else if (t.risk?.initialStopLoss && (t.simpleExecution?.entryPrice || (t as any).entryPrice)) {
        const entry = Number(t.simpleExecution?.entryPrice ?? (t as any).entryPrice);
        const sl = Number(t.risk.initialStopLoss);
        const dist = Math.abs(entry - sl);
        const qty = Number(t.simpleExecution?.quantity ?? (t as any).quantity ?? 1);
        const isGoldTrade = (t.symbol || '').includes('XAU') || t.symbol === 'GOLD';
        const plannedRisk = Math.max(1, dist * qty * (isGoldTrade ? 100 : 1));
        tradeR = pnl / plannedRisk;
      } else {
        tradeR = base1RDollar > 0 ? pnl / base1RDollar : 0;
      }
      accumulatedR += tradeR;
    }

    accumulatedR = Number(accumulatedR.toFixed(2));
    todayRealizedPnL = Number(todayRealizedPnL.toFixed(2));

    let todayFloatingPnL = 0;
    for (const t of openTrades) {
      const floatPnl = Number((t.calculated as any)?.floatingNetPnL ?? (t as any).floatingNetPnL ?? 0);
      todayFloatingPnL += floatPnl;
    }

    todayFloatingPnL = Number(todayFloatingPnL.toFixed(2));
    const todayTotalPnL = Number((todayRealizedPnL + todayFloatingPnL).toFixed(2));
    const todayPeakPnL = Math.max(0, todayRealizedPnL, todayTotalPnL);

    // Dynamic Session Starting Capital (Immunized against intraday profit withdrawals)
    const sessionStartingCapital = Math.max(10, balance - todayRealizedPnL);
    const capitalGrowthPct = sessionStartingCapital > 0
      ? Number(((todayRealizedPnL / sessionStartingCapital) * 100).toFixed(2))
      : 0;

    // Account & Prop Firm Daily Loss Limit
    let effectiveDailyLossLimit = 5000;
    if (acc) {
      if (AccountScopeService.isPropAccount(acc)) {
        effectiveDailyLossLimit = AccountScopeService.getPropAccountDailyLossLimit(acc);
      } else {
        effectiveDailyLossLimit =
          acc.riskRules?.maxDailyLoss ??
          acc.profile?.riskRules?.maxDailyLoss ??
          user?.riskSettings?.maxDailyLoss ??
          5000;
      }
    }
    const remainingDailyLossBuffer = Math.max(0, Number((effectiveDailyLossLimit + todayTotalPnL).toFixed(2)));
    const isDailyLossBreached = todayTotalPnL <= -effectiveDailyLossLimit || remainingDailyLossBuffer <= 0;

    // Base Daily Trades
    const baseMaxDailyTrades =
      acc?.riskRules?.maxDailyTrades ??
      acc?.profile?.riskRules?.maxDailyTrades ??
      user?.riskSettings?.maxDailyTrades ??
      6;

    // Regime classification
    let regime: DayRiskRegime = 'NEUTRAL';
    let regimeLabel = 'Neutral Day';
    let regimeBadge = '⚪';

    const isDefensive = todayTotalPnL <= -25 || consecutiveLosses >= 2;
    const isHouseMoney = !isDefensive && todayRealizedPnL >= 25 && todayTotalPnL > 0;

    if (isDefensive) {
      regime = 'DEFENSIVE';
      regimeLabel = consecutiveLosses >= 2
        ? `Defensive Mode (${consecutiveLosses}L Streak)`
        : 'Defensive Mode (Drawdown)';
      regimeBadge = '🔴';
    } else if (isHouseMoney) {
      regime = 'HOUSE_MONEY';
      regimeLabel = 'House Money Session';
      regimeBadge = '🟢';
    } else {
      regime = 'NEUTRAL';
      regimeLabel = 'Neutral Session';
      regimeBadge = '⚪';
    }

    // Dynamic trade limits & Option B 1:2R Dual-Gate bonus trades
    let bonusTradesEarned = 0;
    let effectiveMaxDailyTrades = baseMaxDailyTrades;

    if (regime === 'HOUSE_MONEY') {
      const isFatigued = todayTradesCount >= baseMaxDailyTrades * 2;
      if (!isFatigued) {
        // Option B Dual Gate: Minimum 1:2R (+2.0R) and 2x 1R profit gate to unlock bonus trades
        if (accumulatedR >= 5.0 && todayRealizedPnL >= 5.0 * effectiveBase1RDollar) {
          bonusTradesEarned = 3;
        } else if (accumulatedR >= 3.5 && todayRealizedPnL >= 3.5 * effectiveBase1RDollar) {
          bonusTradesEarned = 2;
        } else if (accumulatedR >= 2.0 && todayRealizedPnL >= 2.0 * effectiveBase1RDollar) {
          bonusTradesEarned = 1;
        } else {
          bonusTradesEarned = 0;
        }
      } else {
        bonusTradesEarned = 0;
      }
      effectiveMaxDailyTrades = baseMaxDailyTrades + bonusTradesEarned;
    } else if (regime === 'DEFENSIVE') {
      if (consecutiveLosses >= 3) {
        effectiveMaxDailyTrades = Math.max(1, Math.min(baseMaxDailyTrades, todayTradesCount));
      } else {
        effectiveMaxDailyTrades = Math.max(todayTradesCount, baseMaxDailyTrades - 2);
      }
    }

    const remainingTrades = Math.max(0, effectiveMaxDailyTrades - todayTradesCount);
    const isTradeLimitReached = todayTradesCount >= effectiveMaxDailyTrades;

    // Risk Dollar Sizing: dynamically scaled by accumulated R
    let targetDollarRisk = effectiveBase1RDollar;
    let riskRationale = '';

    if (regime === 'HOUSE_MONEY') {
      const rMultiplier = Math.min(1.5, Math.max(0.5, (accumulatedR > 0 ? accumulatedR : 1.5) / 3));
      const rScaledRisk = effectiveBase1RDollar * rMultiplier;
      const houseMoneyBudget = Math.max(25, Number((todayRealizedPnL * 0.33).toFixed(2)));
      targetDollarRisk = Math.min(maxAllowedRiskDollars, Math.min(rScaledRisk, houseMoneyBudget));
      riskRationale = `House Money Advantage: Banked +$${todayRealizedPnL.toFixed(2)} (+${accumulatedR.toFixed(2)}R, +${capitalGrowthPct.toFixed(2)}% capital growth). Next risk budgeted at disciplined $${targetDollarRisk.toFixed(0)} (${((targetDollarRisk / balance) * 100).toFixed(2)}% equity), locking ≥67% banked gains.`;
    } else if (regime === 'DEFENSIVE') {
      const defensiveScale = consecutiveLosses >= 3 ? 0.25 : 0.50;
      const bufferCap = Math.max(10, remainingDailyLossBuffer * 0.20);
      targetDollarRisk = Math.max(10, Math.min(effectiveBase1RDollar * defensiveScale, bufferCap));
      riskRationale = `Defensive Guardrail Active: Scaled to ${Math.round(defensiveScale * 100)}% standard risk ($${targetDollarRisk.toFixed(0)}) to protect remaining $${remainingDailyLossBuffer.toFixed(0)} buffer and curb drawdown.`;
    } else {
      targetDollarRisk = effectiveBase1RDollar;
      riskRationale = `Standard Session: Baseline risk-adjusted sizing ($${targetDollarRisk.toFixed(0)}) within account rules and 1.0% equity cap.`;
    }

    // Adaptive Ladder Notes based on user's liveWatcherSettings
    const t1MultipleR = user?.liveWatcherSettings?.t1MultipleR ?? 1.0;
    const t1ExitRatio = user?.liveWatcherSettings?.t1ExitRatio ?? 0.50;
    const t2MultipleR = user?.liveWatcherSettings?.t2MultipleR ?? 2.0;
    const t2ExitRatio = user?.liveWatcherSettings?.t2ExitRatio ?? 0.25;
    const isFreeRunner = Boolean(user?.liveWatcherSettings?.isFreeRunner);

    let recommendedLadderNotes = '';
    if (regime === 'HOUSE_MONEY') {
      recommendedLadderNotes = `🎯 T1 (+${t1MultipleR}R): Harvest ${Math.round(t1ExitRatio * 100)}% & Lock True BE ➜ 🚀 Runner (+${t2MultipleR}R+): Dynamic Trailing Ratchet`;
    } else if (regime === 'DEFENSIVE') {
      recommendedLadderNotes = `🛡️ Defensive Lock: Take 75% at T1 (+${t1MultipleR}R) & Instantly move SL to True BE. Leave 25% to +${t2MultipleR}R`;
    } else {
      const runnerStr = isFreeRunner ? ' ➜ Free Runner Trailing' : '';
      recommendedLadderNotes = `🎯 Standard Ladder: T1 (+${t1MultipleR}R) take ${Math.round(t1ExitRatio * 100)}% ➜ T2 (+${t2MultipleR}R) take ${Math.round(t2ExitRatio * 100)}%${runnerStr}`;
    }

    // Adaptive Sizing Tiers & Lots
    const isGold = (symbol || '').includes('XAU') || symbol === 'GOLD';
    const isEth = (symbol || '').includes('ETH');
    const isBtc = (symbol || '').includes('BTC');

    const defaultLot = isGold
      ? (presets?.goldDefaultLot ?? DEFAULT_FOREX_PRESETS.gold.defaultLot)
      : (isEth
        ? (presets?.ethDefaultLot ?? DEFAULT_FOREX_PRESETS.eth.defaultLot)
        : (isBtc ? (DEFAULT_FOREX_PRESETS.btc?.defaultLot ?? 0.05) : 0.10));

    const defaultRr = isGold
      ? (presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr)
      : (isEth
        ? (presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr)
        : (isBtc ? (DEFAULT_FOREX_PRESETS.btc?.defaultRr ?? 2.5) : 2.0));

    const slDist = Number((slPoints * pointScale).toFixed(2));
    const riskPer1Lot = Math.max(0.001, slDist * multiplier);

    let bestOptionLot = riskPer1Lot > 0 ? targetDollarRisk / riskPer1Lot : defaultLot;
    bestOptionLot = Math.max(0.01, Number(bestOptionLot.toFixed(2)));

    const lotCap = acc?.riskRules?.lotCap ?? acc?.profile?.riskRules?.lotCap;
    if (lotCap && lotCap > 0 && bestOptionLot > lotCap) {
      bestOptionLot = lotCap;
    }

    const microLot = 0.01;
    let conservativeLot = Math.max(0.01, Number((bestOptionLot * 0.5).toFixed(2)));
    let presetLot = Number(defaultLot.toFixed(2));
    if (lotCap && lotCap > 0 && presetLot > lotCap) {
      presetLot = lotCap;
    }

    const bestRisk = Number((bestOptionLot * riskPer1Lot).toFixed(2));
    const bestReward = Number((bestOptionLot * riskPer1Lot * defaultRr).toFixed(2));
    const microRisk = Number((microLot * riskPer1Lot).toFixed(2));
    const microReward = Number((microLot * riskPer1Lot * defaultRr).toFixed(2));
    const conservativeRisk = Number((conservativeLot * riskPer1Lot).toFixed(2));
    const conservativeReward = Number((conservativeLot * riskPer1Lot * defaultRr).toFixed(2));
    const presetRisk = Number((presetLot * riskPer1Lot).toFixed(2));
    const presetReward = Number((presetLot * riskPer1Lot * defaultRr).toFixed(2));

    let bestOptionLabel = `🌟 ${side} BEST OPTION (${bestOptionLot.toFixed(2)}L • -$${bestRisk.toFixed(0)})`;
    let microLabel = `🛡️ Micro Safe (${microLot.toFixed(2)}L • -$${microRisk.toFixed(2)})`;
    let conservativeLabel = `⚖️ Cons (${conservativeLot.toFixed(2)}L • -$${conservativeRisk.toFixed(2)})`;
    let presetLabel = `⚡ Preset (${presetLot.toFixed(2)}L • -$${presetRisk.toFixed(2)})`;

    let extraRiskLot: number | undefined;
    let extraRiskLabel: string | undefined;
    let extraRisk: number | undefined;
    let dollarBudgets: Array<{ amount: number; lot: number; label: string }> = [];

    if (regime === 'HOUSE_MONEY') {
      bestOptionLabel = `🌟 ${side} BEST OPTION (${bestOptionLot.toFixed(2)}L • House Money -$${bestRisk.toFixed(0)})`;
      let extraLot = Math.max(0.01, Number((defaultLot * 2).toFixed(2)));
      if (lotCap && lotCap > 0 && extraLot > lotCap) extraLot = lotCap;
      extraRiskLot = extraLot;
      extraRisk = Number((extraLot * riskPer1Lot).toFixed(2));
      extraRiskLabel = `🚀 Momentum Boost (${extraLot.toFixed(2)}L • -$${extraRisk.toFixed(0)})`;
      dollarBudgets = [];
    } else if (regime === 'DEFENSIVE') {
      bestOptionLabel = `🌟 ${side} BEST OPTION (${bestOptionLot.toFixed(2)}L • Defensive Half -$${bestRisk.toFixed(0)})`;
      conservativeLabel = `⚖️ Defensive Half (${conservativeLot.toFixed(2)}L • -$${conservativeRisk.toFixed(2)})`;
      extraRiskLot = undefined;
      extraRiskLabel = undefined;
      extraRisk = undefined;
      dollarBudgets = [];
    } else {
      let extraLot = Math.max(0.01, Number((defaultLot * 2).toFixed(2)));
      if (lotCap && lotCap > 0 && extraLot > lotCap) extraLot = lotCap;
      extraRiskLot = extraLot;
      extraRisk = Number((extraLot * riskPer1Lot).toFixed(2));
      extraRiskLabel = `🚀 Extra Risk (${extraLot.toFixed(2)}L • -$${extraRisk.toFixed(0)})`;

      dollarBudgets = [
        { amount: 25, lot: Math.max(0.01, Number((25 / riskPer1Lot).toFixed(2))), label: '💵 $25 Risk' },
        { amount: 50, lot: Math.max(0.01, Number((50 / riskPer1Lot).toFixed(2))), label: '💵 $50 Risk' },
      ];
    }

    const extraRiskReward = extraRiskLot ? Number((extraRiskLot * riskPer1Lot * defaultRr).toFixed(2)) : undefined;

    const tiers: IAdaptiveDayRiskTier = {
      bestOptionLot,
      bestOptionLabel,
      bestRisk,
      bestReward,
      microLot,
      microLabel,
      microRisk,
      microReward,
      conservativeLot,
      conservativeLabel,
      conservativeRisk,
      conservativeReward,
      presetLot,
      presetLabel,
      presetRisk,
      presetReward,
      extraRiskLot,
      extraRiskLabel,
      extraRisk,
      extraRiskReward,
      dollarBudgets,
    };

    return {
      regime,
      regimeLabel,
      regimeBadge,
      todayRealizedPnL,
      todayFloatingPnL,
      todayTotalPnL,
      todayTradesCount,
      todayWinCount,
      todayLossCount,
      consecutiveLosses,
      todayPeakPnL,
      effectiveMaxDailyTrades,
      remainingTrades,
      bonusTradesEarned,
      isTradeLimitReached,
      effectiveDailyLossLimit,
      remainingDailyLossBuffer,
      isDailyLossBreached,
      targetDollarRisk,
      riskRationale,
      recommendedLadderNotes,
      accumulatedR,
      capitalGrowthPct,
      tiers,
    };
  }

  /**
   * Generates the deep sizing & lot options report card for any asset (Gold, ETH, BTC, US30, NAS100).
   * Audits live account equity, prop firm challenge guardrails, and highlights the optimal BEST OPTION.
   */
  static async buildOrderPrepPayload(
    user: any,
    symbol: string,
    side: 'BUY' | 'SELL' = 'BUY'
  ): Promise<{ text: string; buttons: ITelegramInlineButton[][] }> {
    const isGold = (symbol || '').includes('XAU') || symbol === 'GOLD';
    const isEth = (symbol || '').includes('ETH');
    const isBtc = (symbol || '').includes('BTC');
    const isUs30 = (symbol || '').includes('US30') || (symbol || '').includes('DOW');
    const isNas = (symbol || '').includes('NAS') || (symbol || '').includes('USTEC');

    let cleanSym = 'XAUUSD';
    let displaySym = 'Gold (XAUUSD)';
    let symIcon = '🟡';
    let multiplier = 100;
    let pointScale = 0.10; // 1 point = $0.10 for Gold

    if (isGold) {
      cleanSym = 'XAUUSD';
      displaySym = 'Gold (XAUUSD)';
      symIcon = '🟡';
      multiplier = 100;
      pointScale = 0.10;
    } else if (isEth) {
      cleanSym = 'ETHUSD';
      displaySym = 'ETHUSD';
      symIcon = '🔷';
      multiplier = 1;
      pointScale = 1.0;
    } else if (isBtc) {
      cleanSym = 'BTCUSD';
      displaySym = 'BTCUSD';
      symIcon = '₿';
      multiplier = 1;
      pointScale = 1.0;
    } else if (isUs30) {
      cleanSym = 'US30';
      displaySym = 'US30';
      symIcon = '🇺🇸';
      multiplier = 1;
      pointScale = 1.0;
    } else if (isNas) {
      cleanSym = 'NAS100';
      displaySym = 'NAS100';
      symIcon = '💻';
      multiplier = 1;
      pointScale = 1.0;
    } else {
      cleanSym = (symbol || 'XAUUSD').toUpperCase();
      displaySym = cleanSym;
      symIcon = '🪙';
      multiplier = 100;
      pointScale = 0.10;
    }

    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const defaultLot = isGold
      ? (presets?.goldDefaultLot ?? DEFAULT_FOREX_PRESETS.gold.defaultLot)
      : (isEth
        ? (presets?.ethDefaultLot ?? DEFAULT_FOREX_PRESETS.eth.defaultLot)
        : (isBtc ? (DEFAULT_FOREX_PRESETS.btc?.defaultLot ?? 0.05) : 0.10));

    const defaultSl = isGold
      ? (presets?.goldSlPoints ?? DEFAULT_FOREX_PRESETS.gold.defaultSlPoints)
      : (isEth
        ? (presets?.ethSlPrice ?? DEFAULT_FOREX_PRESETS.eth.defaultSlPrice)
        : (isBtc ? (DEFAULT_FOREX_PRESETS.btc?.defaultSlPoints ?? 300) : (isUs30 ? 60 : 40)));

    const defaultRr = isGold
      ? (presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr)
      : (isEth
        ? (presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr)
        : (isBtc ? (DEFAULT_FOREX_PRESETS.btc?.defaultRr ?? 2.5) : 2.0));

    const slPoints = defaultSl;
    const tpPoints = Number((slPoints * defaultRr).toFixed(2));
    const slDist = Number((slPoints * pointScale).toFixed(2));
    const tpDist = Number((tpPoints * pointScale).toFixed(2));
    const riskPer1Lot = Math.max(0.001, slDist * multiplier);

    // Fetch live quote
    let ltp = 0;
    let bid = 0;
    let ask = 0;
    const mt5Quote = Mt5CommandService.getLiveQuote(cleanSym);
    if (mt5Quote && mt5Quote.ltp > 0) {
      ltp = mt5Quote.ltp;
      bid = mt5Quote.bid || ltp;
      ask = mt5Quote.ask || ltp;
    }
    if (ltp === 0 && GlobalCfdCandleProvider.isSupportedGlobalSymbol(cleanSym)) {
      try {
        const quotes = await GlobalCfdCandleProvider.getLiveQuotes([cleanSym]);
        const gq = quotes.get(cleanSym);
        if (gq && gq.ltp > 0) {
          ltp = gq.ltp;
          bid = (gq as any).bid || (ltp - 0.20);
          ask = (gq as any).ask || (ltp + 0.20);
        }
      } catch {}
    }
    if (ltp === 0) {
      ltp = isGold ? 3538.18 : (isEth ? 1671.85 : (isBtc ? 91450.00 : (isUs30 ? 48350.00 : 25029.00)));
      bid = ltp - 0.20;
      ask = ltp + 0.20;
    }
    const spreadVal = (ask > 0 && bid > 0) ? Math.max(0.01, ask - bid) : (isGold ? 0.35 : (isEth ? 0.50 : 5.00));
    const spreadStr = `$${spreadVal.toFixed(2)}`;

    const entryPrice = side === 'BUY' ? (ask > 0 ? ask : ltp) : (bid > 0 ? bid : ltp);
    const slPrice = side === 'BUY' ? entryPrice - slDist : entryPrice + slDist;
    const tpPrice = side === 'BUY' ? entryPrice + tpDist : entryPrice - tpDist;

    // Account & Risk calculations
    let equity = 100000;
    let accountName = 'MT5 Account';
    let propNotes = '';
    let account: any = null;
    try {
      account = await this.resolveMt5Account(user._id);
      if (account?.currentBalance) equity = Number(account.currentBalance);
      if (account?.name) accountName = account.name;
      if (account?.accountType === 'PROP_FIRM' || account?.propFirmConfig?.enabled) {
        propNotes = ' • Prop Guard Armed';
      }
    } catch {}

    const adaptive = await this.evaluateAdaptiveDayRiskState(
      user,
      account,
      cleanSym,
      slPoints,
      pointScale,
      multiplier,
      side
    );

    const {
      bestOptionLot,
      bestOptionLabel,
      bestRisk,
      bestReward,
      microLot,
      microLabel,
      microRisk,
      microReward,
      conservativeLot,
      conservativeLabel,
      conservativeRisk,
      conservativeReward,
      presetLot,
      presetLabel,
      presetRisk,
      presetReward,
      extraRiskLot,
      extraRiskLabel,
      extraRisk,
      dollarBudgets,
    } = adaptive.tiers;

    const extraRiskReward = extraRiskLot ? Number((extraRiskLot * riskPer1Lot * defaultRr).toFixed(2)) : 0;
    const bestPctEquity = equity > 0 ? ((bestRisk / equity) * 100).toFixed(2) : '0.05';
    const sideEmoji = side === 'BUY' ? '🟢' : '🔴';
    const sideLabel = side === 'BUY' ? 'BUY (LONG)' : 'SELL (SHORT)';

    const pnlSign = adaptive.todayTotalPnL >= 0 ? '+' : '';
    const bonusText = adaptive.bonusTradesEarned > 0 ? ` (+${adaptive.bonusTradesEarned} bonus)` : '';
    const rSign = (adaptive.accumulatedR ?? 0) >= 0 ? '+' : '';
    const rMultipleText = adaptive.accumulatedR !== undefined ? ` • R: ${rSign}${adaptive.accumulatedR.toFixed(2)}R` : '';
    const growthSign = (adaptive.capitalGrowthPct ?? 0) >= 0 ? '+' : '';
    const growthText = adaptive.capitalGrowthPct !== undefined ? ` • Growth: ${growthSign}${adaptive.capitalGrowthPct.toFixed(2)}%` : '';

    const enforceAdaptive = user?.liveWatcherSettings?.enforceAdaptiveDayRiskGuardrails ?? true;
    const enforceGuardrails = user?.liveWatcherSettings?.enforceTelegramOrderGuardrails ?? true;
    const isAdaptiveEnforced = enforceAdaptive && enforceGuardrails;

    const extraRiskTitle = adaptive.regime === 'HOUSE_MONEY' ? 'Momentum Boost' : 'Extra Risk';
    const extraRiskLine = extraRiskLot && extraRisk !== undefined
      ? `• 🚀 <b>${extraRiskTitle}</b>  : <code>${extraRiskLot.toFixed(2)}L</code> ➜ Risk: <b>-$${extraRisk.toFixed(2)}</b> | Reward: <b>+$${extraRiskReward.toFixed(2)}</b>\n`
      : (isAdaptiveEnforced ? `• 🚀 <b>Extra Risk</b>  : <i>[Disabled in Defensive Mode to protect buffer]</i>\n` : '');

    const text =
      `${symIcon} <b>${displaySym} • ${side} LOT OPTIONS REPORT (HARD DISCIPLINE)</b>\n` +
      `⚡ <i>Live LTP: $${ltp.toFixed(2)}  (Spread ${spreadStr})</i>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🎯 <b>Direction   :</b> ${sideEmoji} <b>${sideLabel}</b>\n` +
      `🛑 <b>Stop Loss   :</b> <code>$${slPrice.toFixed(2)}</code> (-${slPoints} pts / -$${slDist.toFixed(2)})\n` +
      `🎯 <b>Take Profit :</b> <code>$${tpPrice.toFixed(2)}</code> (+${tpPoints} pts / 1:${defaultRr.toFixed(1)} RR)\n` +
      `💼 <b>Account     :</b> ${accountName} ($${equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${propNotes})\n` +
      `📈 <b>Day State   :</b> ${adaptive.regimeBadge} <b>${adaptive.regimeLabel}</b> (P&L: ${pnlSign}$${adaptive.todayTotalPnL.toFixed(2)}${rMultipleText}${growthText} | Trades: ${adaptive.todayTradesCount}/${adaptive.effectiveMaxDailyTrades}${bonusText})\n` +
      `🛡️ <b>Day Buffer  :</b> Remaining Buffer: <b>$${adaptive.remainingDailyLossBuffer.toFixed(2)}</b> (Limit: $${adaptive.effectiveDailyLossLimit.toFixed(2)})\n` +
      `🎯 <b>Ladder Plan :</b> <i>${adaptive.recommendedLadderNotes}</i>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🌟 <b>BEST OPTION (RECOMMENDED):</b>\n` +
      `👉 <b>${bestOptionLot.toFixed(2)} Lots</b>  |  Risk: <b>-$${bestRisk.toFixed(2)}</b> (${bestPctEquity}%)  |  Target: <b>+$${bestReward.toFixed(2)}</b>\n` +
      `💡 <i>${adaptive.riskRationale}</i>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 <b>HARD DISCIPLINE LOT OPTIONS:</b>\n` +
      `• 🌟 <b>Best Option</b> : <code>${bestOptionLot.toFixed(2)}L</code> ➜ Risk: <b>-$${bestRisk.toFixed(2)}</b> | Reward: <b>+$${bestReward.toFixed(2)}</b>\n` +
      `• 🛡️ <b>Micro / Min</b>  : <code>${microLot.toFixed(2)}L</code> ➜ Risk: <b>-$${microRisk.toFixed(2)}</b> | Reward: <b>+$${microReward.toFixed(2)}</b>\n` +
      (adaptive.regime === 'NEUTRAL' || !isAdaptiveEnforced
        ? `• ⚖️ <b>Conservative</b>: <code>${conservativeLot.toFixed(2)}L</code> ➜ Risk: <b>-$${conservativeRisk.toFixed(2)}</b> | Reward: <b>+$${conservativeReward.toFixed(2)}</b>\n` +
          `• ⚡ <b>Saved Preset</b>: <code>${presetLot.toFixed(2)}L</code> ➜ Risk: <b>-$${presetRisk.toFixed(2)}</b> | Reward: <b>+$${presetReward.toFixed(2)}</b>\n`
        : '') +
      extraRiskLine +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>Tap your preferred disciplined lot size below to execute on MT5:</i>`;

    const buttons: ITelegramInlineButton[][] = [];
    const priceTag = ltp > 0 ? ` @ $${ltp.toFixed(2)}` : '';
    const bestOptText = bestOptionLabel.includes(' •') ? bestOptionLabel.replace(' •', `${priceTag} •`) : `${bestOptionLabel}${priceTag}`;
    const microText = microLabel.includes(' •') ? microLabel.replace(' •', `${priceTag} •`) : `${microLabel}${priceTag}`;
    const consText = conservativeLabel.includes(' •') ? conservativeLabel.replace(' •', `${priceTag} •`) : `${conservativeLabel}${priceTag}`;
    const presetText = presetLabel.includes(' •') ? presetLabel.replace(' •', `${priceTag} •`) : `${presetLabel}${priceTag}`;
    const extraRiskText = extraRiskLabel ? (extraRiskLabel.includes(' •') ? extraRiskLabel.replace(' •', `${priceTag} •`) : `${extraRiskLabel}${priceTag}`) : '';

    if (adaptive.regime === 'HOUSE_MONEY') {
      buttons.push([
        {
          text: bestOptText,
          callback_data: `order:${cleanSym}:${side}:${bestOptionLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ]);
      const row2: ITelegramInlineButton[] = [];
      if (extraRiskLot && extraRiskText) {
        row2.push({
          text: extraRiskText,
          callback_data: `order:${cleanSym}:${side}:${extraRiskLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        });
      }
      row2.push({
        text: microText,
        callback_data: `order:${cleanSym}:${side}:${microLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
      });
      buttons.push(row2);
    } else if (adaptive.regime === 'DEFENSIVE' && isAdaptiveEnforced) {
      buttons.push([
        {
          text: bestOptText,
          callback_data: `order:${cleanSym}:${side}:${bestOptionLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ]);
      buttons.push([
        {
          text: microText,
          callback_data: `order:${cleanSym}:${side}:${microLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ]);
    } else {
      buttons.push([
        {
          text: bestOptText,
          callback_data: `order:${cleanSym}:${side}:${bestOptionLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ]);
      buttons.push([
        {
          text: microText,
          callback_data: `order:${cleanSym}:${side}:${microLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
        {
          text: consText,
          callback_data: `order:${cleanSym}:${side}:${conservativeLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ]);
      const row3: ITelegramInlineButton[] = [
        {
          text: presetText,
          callback_data: `order:${cleanSym}:${side}:${presetLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        },
      ];
      if (extraRiskLot && extraRiskText) {
        row3.push({
          text: extraRiskText,
          callback_data: `order:${cleanSym}:${side}:${extraRiskLot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
        });
      }
      buttons.push(row3);

      if (dollarBudgets && dollarBudgets.length > 0) {
        buttons.push(
          dollarBudgets.map((b: any) => ({
            text: `${b.label} (${b.lot.toFixed(2)}L${priceTag})`,
            callback_data: `order:${cleanSym}:${side}:${b.lot.toFixed(2)}:${slPoints}:${tpPoints}:exec`,
          }))
        );
      }
    }

    buttons.push([
      {
        text: '🔄 Refresh Price',
        callback_data: `deck:order_prep:${cleanSym}:${side}`,
      },
      {
        text: '🔙 ❮ Cancel / Back to Cockpit',
        callback_data: 'deck:back',
      },
    ]);

    return { text, buttons };
  }

  /**
   * Handles opening the pre-order lot sizing and deep options report deck.
   */
  static async handleOrderPrepCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    symbol: string,
    side: 'BUY' | 'SELL' = 'BUY',
    messageId?: number
  ): Promise<void> {
    if (!botToken) return;
    const { text, buttons } = await this.buildOrderPrepPayload(user, symbol, side);
    if (messageId) {
      const edited = await this.editMessageText(botToken, chatId, messageId, text, buttons);
      if (edited) return;
    }
    await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Generates the multi-asset live cockpit payload for Gold, ETH, BTC, US30, and NAS100 with cut-to-cut live pricing.
   */
  static async buildCockpitPayload(
    user: any,
    isPinned: boolean = false
  ): Promise<{ text: string; buttons: ITelegramInlineButton[][] }> {
    let goldLtp = 0;
    let goldSpread = '$0.35';
    let ethLtp = 0;
    let ethSpread = '$0.50';
    let btcLtp = 0;
    let btcSpread = '$5.00';
    let us30Ltp = 0;
    let nasLtp = 0;

    const gQuote = Mt5CommandService.getLiveQuote('XAUUSD');
    if (gQuote && gQuote.ltp > 0) {
      goldLtp = gQuote.ltp;
      if (gQuote.ask && gQuote.bid) goldSpread = `$${(gQuote.ask - gQuote.bid).toFixed(2)}`;
    }

    const eQuote = Mt5CommandService.getLiveQuote('ETHUSD');
    if (eQuote && eQuote.ltp > 0) {
      ethLtp = eQuote.ltp;
      if (eQuote.ask && eQuote.bid) ethSpread = `$${(eQuote.ask - eQuote.bid).toFixed(2)}`;
    }

    const bQuote = Mt5CommandService.getLiveQuote('BTCUSD');
    if (bQuote && bQuote.ltp > 0) {
      btcLtp = bQuote.ltp;
      if (bQuote.ask && bQuote.bid) btcSpread = `$${(bQuote.ask - bQuote.bid).toFixed(2)}`;
    }

    const uQuote = Mt5CommandService.getLiveQuote('US30');
    if (uQuote && uQuote.ltp > 0) {
      us30Ltp = uQuote.ltp;
    }

    const nQuote = Mt5CommandService.getLiveQuote('NAS100');
    if (nQuote && nQuote.ltp > 0) {
      nasLtp = nQuote.ltp;
    }

    // Query Global CFD / TradingView / Binance if not in MT5 quote memory
    const missingSymbols: string[] = [];
    if (goldLtp === 0) missingSymbols.push('XAUUSD');
    if (ethLtp === 0) missingSymbols.push('ETHUSD');
    if (btcLtp === 0) missingSymbols.push('BTCUSD');
    if (us30Ltp === 0) missingSymbols.push('US30');
    if (nasLtp === 0) missingSymbols.push('NAS100');

    if (missingSymbols.length > 0) {
      try {
        const qMap = await GlobalCfdCandleProvider.getLiveQuotes(missingSymbols);
        if (goldLtp === 0) {
          const gq = qMap.get('XAUUSD');
          if (gq && gq.ltp > 0) {
            goldLtp = gq.ltp;
            if ((gq as any).ask && (gq as any).bid) goldSpread = `$${((gq as any).ask - (gq as any).bid).toFixed(2)}`;
          }
        }
        if (ethLtp === 0) {
          const eq = qMap.get('ETHUSD');
          if (eq && eq.ltp > 0) {
            ethLtp = eq.ltp;
            if ((eq as any).ask && (eq as any).bid) ethSpread = `$${((eq as any).ask - (eq as any).bid).toFixed(2)}`;
          }
        }
        if (btcLtp === 0) {
          const bq = qMap.get('BTCUSD');
          if (bq && bq.ltp > 0) {
            btcLtp = bq.ltp;
            if ((bq as any).ask && (bq as any).bid) btcSpread = `$${((bq as any).ask - (bq as any).bid).toFixed(2)}`;
          }
        }
        if (us30Ltp === 0) {
          const uq = qMap.get('US30');
          if (uq && uq.ltp > 0) us30Ltp = uq.ltp;
        }
        if (nasLtp === 0) {
          const nq = qMap.get('NAS100');
          if (nq && nq.ltp > 0) nasLtp = nq.ltp;
        }
      } catch {}
    }

    if (goldLtp === 0) goldLtp = 3538.18;
    if (ethLtp === 0) ethLtp = 1671.85;
    if (btcLtp === 0) btcLtp = 91450.00;
    if (us30Ltp === 0) us30Ltp = 48350.00;
    if (nasLtp === 0) nasLtp = 25029.00;

    const openTrades = await Trade.find({ userId: user._id, status: 'OPEN' }).lean();

    // Map open trades with live LTP and floating PnL from LiveWatcherService (supports FYERS, MT5, and Global CFD)
    const liveWatcherMap = new Map<string, any>();
    if (openTrades.length > 0) {
      try {
        const liveSummary = await LiveWatcherService.getLiveWatcherSummary(user._id);
        if (liveSummary && Array.isArray(liveSummary.positions)) {
          for (const pos of liveSummary.positions) {
            if (pos.tradeId) {
              liveWatcherMap.set(pos.tradeId.toString(), pos);
            }
          }
        }
      } catch (err: any) {
        console.warn(`[buildCockpitPayload] Could not fetch live watcher summary: ${err?.message || err}`);
      }
    }

    const posDetailLines: string[] = [];

    // Group open trades by clean symbol into stacks
    const stackMap = new Map<string, {
      cleanSymbol: string;
      displaySymbol: string;
      direction: 'LONG' | 'SHORT';
      totalQty: number;
      blendedEntry: number;
      currentLtp: number;
      totalFloat: number;
      currency: string;
      currencySymbol: string;
      isMt5: boolean;
      layers: any[];
    }>();

    for (const t of openTrades) {
      const isGold = (t.symbol || '').includes('XAU') || t.symbol === 'GOLD';
      const isEth = (t.symbol || '').includes('ETH');
      const isBtc = (t.symbol || '').includes('BTC');
      const isUs30 = (t.symbol || '').includes('US30') || (t.symbol || '').includes('DOW');
      const isNas = (t.symbol || '').includes('NAS') || (t.symbol || '').includes('USTEC');

      let cleanSymbol = (t.symbol || '').toUpperCase();
      let displaySymbol = cleanSymbol;
      let ltp = 0;
      let mult = (t as any).contractMultiplier || t.simpleExecution?.contractMultiplier || 1;
      if (isGold) { cleanSymbol = 'XAUUSD'; displaySymbol = 'Gold (XAUUSD)'; ltp = goldLtp; mult = 100; }
      else if (isEth) { cleanSymbol = 'ETHUSD'; displaySymbol = 'ETHUSD'; ltp = ethLtp; mult = 1; }
      else if (isBtc) { cleanSymbol = 'BTCUSD'; displaySymbol = 'BTCUSD'; ltp = btcLtp; mult = 1; }
      else if (isUs30) { cleanSymbol = 'US30'; displaySymbol = 'US30'; ltp = us30Ltp; mult = 1; }
      else if (isNas) { cleanSymbol = 'NAS100'; displaySymbol = 'NAS100'; ltp = nasLtp; mult = 1; }
      else {
        cleanSymbol = (t.symbol || 'XAUUSD').toUpperCase();
        displaySymbol = cleanSymbol;
        mult = (t as any).contractMultiplier || t.simpleExecution?.contractMultiplier || 1;
        const symQuote = Mt5CommandService.getLiveQuote(cleanSymbol);
        ltp = symQuote?.ltp || 0;
      }

      const entry = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
      const qty = Number(t.simpleExecution?.quantity ?? t.calculated?.openQuantity ?? 1);
      const ticket = Mt5CommandService.extractTicket(t);

      // Check LiveWatcherService metric for live broker / scanner price and PnL
      const liveMetric = liveWatcherMap.get(t._id.toString());
      if (liveMetric && typeof liveMetric.currentLtp === 'number' && liveMetric.currentLtp > 0) {
        ltp = liveMetric.currentLtp;
      } else {
        const posQuote = ticket ? Mt5CommandService.getPositionQuote(ticket) : null;
        if (posQuote && posQuote.curPrice > 0) {
          ltp = posQuote.curPrice;
        }
      }

      let pnl = 0;
      if (liveMetric && typeof liveMetric.floatingNetPnL === 'number') {
        pnl = Number(liveMetric.floatingNetPnL.toFixed(2));
      } else {
        const posQuote = ticket ? Mt5CommandService.getPositionQuote(ticket) : null;
        if (posQuote && typeof posQuote.profit === 'number' && posQuote.profit !== 0) {
          pnl = Number(posQuote.profit.toFixed(2));
        } else if (entry > 0 && ltp > 0) {
          pnl = t.direction === 'LONG' ? (ltp - entry) * qty * mult : (entry - ltp) * qty * mult;
        } else {
          pnl = (t.calculated as any)?.floatingNetPnL ?? (t as any).floatingNetPnL ?? t.calculated?.netPnL ?? 0;
        }
        pnl = Number(pnl.toFixed(2));
      }

      const tradeCurr = TelegramAlertService.getTradeCurrency(t);
      const currSym = TelegramAlertService.getTradeCurrencySymbol(t);
      const isMt5 = Mt5CommandService.isMt5Trade(t, t.accountId);

      const stackKey = cleanSymbol;
      if (!stackMap.has(stackKey)) {
        stackMap.set(stackKey, {
          cleanSymbol,
          displaySymbol,
          direction: t.direction as any,
          totalQty: 0,
          blendedEntry: 0,
          currentLtp: ltp,
          totalFloat: 0,
          currency: tradeCurr,
          currencySymbol: currSym,
          isMt5,
          layers: [],
        });
      }

      const s = stackMap.get(stackKey)!;
      s.totalQty = Number((s.totalQty + qty).toFixed(2));
      s.totalFloat = Number((s.totalFloat + pnl).toFixed(2));
      if (ltp > 0) s.currentLtp = ltp;
      s.layers.push({
        trade: t,
        ticket,
        entry,
        qty,
        pnl,
        currentSl: t.risk?.currentStopLoss ?? t.risk?.initialStopLoss,
        tp: t.risk?.plannedTarget,
      });
    }

    // Compute blended average entry for each stack
    for (const s of stackMap.values()) {
      let weightedSum = 0;
      for (const l of s.layers) {
        weightedSum += l.entry * l.qty;
      }
      s.blendedEntry = s.totalQty > 0 ? Number((weightedSum / s.totalQty).toFixed(2)) : 0;

      const currSym = s.currencySymbol || '$';
      const pnlSign = s.totalFloat >= 0 ? '+' : '-';
      const pnlEmoji = s.totalFloat >= 0 ? '🟢' : '🔴';
      const layerCountStr = s.layers.length > 1 ? ` (${s.layers.length} Layers)` : '';
      const isGoldStack = s.cleanSymbol.includes('XAU') || s.cleanSymbol === 'GOLD';
      const stackMult = isGoldStack ? 100 : 1;

      const layerDetails = s.layers.map((l, idx) => {
        const tktStr = l.ticket ? ` #${l.ticket}` : ` L${idx + 1}`;
        const lPnlSign = l.pnl >= 0 ? '+' : '-';
        let slStr = 'None';
        if (l.currentSl && Number(l.currentSl) > 0) {
          const slNum = Number(l.currentSl);
          const ptsAway = Math.abs(s.currentLtp - slNum);
          const riskAtSl = Math.abs((l.entry - slNum) * l.qty * stackMult);
          slStr = `${currSym}${slNum.toFixed(2)} (-${currSym}${riskAtSl.toFixed(2)} · ${ptsAway.toFixed(1)} pts away)`;
        }
        let tpStr = 'Open (Runner)';
        if (l.tp && Number(l.tp) > 0) {
          const tpNum = Number(l.tp);
          const tpPts = Math.abs(tpNum - s.currentLtp);
          tpStr = `${currSym}${tpNum.toFixed(2)} (+${tpPts.toFixed(1)} pts)`;
        }
        return `  ├ Layer ${idx + 1}${tktStr}: <b>${l.qty.toFixed(2)}L @ ${currSym}${l.entry.toFixed(2)}</b> (${lPnlSign}${currSym}${Math.abs(l.pnl).toFixed(2)})\n  │   └ SL: <code>${slStr}</code>  |  TP: <code>${tpStr}</code>`;
      }).join('\n');

      posDetailLines.push(
        `${pnlEmoji} <b>${s.displaySymbol} ${s.direction} · ${s.totalQty.toFixed(2)}L Total${layerCountStr}</b>\n` +
        `  ├ Blended Entry: <b>${currSym}${s.blendedEntry.toFixed(2)}</b>  |  LTP: <b>${currSym}${s.currentLtp.toFixed(2)}</b>\n` +
        `  ├ Net Floating: <b>${pnlSign}${currSym}${Math.abs(s.totalFloat).toFixed(2)}</b>\n` +
        layerDetails
      );
    }

    const hasOpenTrades = openTrades.length > 0;
    const floatByCurrency = new Map<string, number>();
    for (const s of stackMap.values()) {
      const existing = floatByCurrency.get(s.currency) || 0;
      floatByCurrency.set(s.currency, Number((existing + s.totalFloat).toFixed(2)));
    }

    let pnlBadge = '';
    if (!hasOpenTrades || floatByCurrency.size === 0) {
      pnlBadge = '🟢 <b>$0.00</b>';
    } else {
      const badges: string[] = [];
      for (const [curr, amt] of floatByCurrency.entries()) {
        const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
        const sign = amt >= 0 ? '+' : '-';
        const emoji = amt >= 0 ? '🟢' : '🔴';
        const abs = Math.abs(amt).toFixed(2);
        badges.push(`${emoji} <b>${sign}${sym}${abs}</b>`);
      }
      pnlBadge = badges.join(' ｜ ');
    }

    let adaptive: IAdaptiveDayRiskState | null = null;
    let dayRegimeBadge = '';
    try {
      const account = await this.resolveMt5Account(user._id);
      if (account) {
        adaptive = await this.evaluateAdaptiveDayRiskState(user, account, 'XAUUSD', 35, 0.10, 100);
        dayRegimeBadge = `${adaptive.regimeBadge} ${adaptive.regimeLabel}`;
      }
    } catch {}

    const regimeTag = dayRegimeBadge ? `${dayRegimeBadge} ｜ ` : '';

    interface ICockpitAsset {
      symbol: string;
      cleanSymbol: string;
      shortLabel: string;
      emoji: string;
      ltp: number;
      spread: string;
      currencySymbol?: string;
      hasPosition: boolean;
      totalFloat: number;
      totalQty: number;
    }

    const goldMeta = TelegramAlertService.getCockpitSymbolMeta('XAUUSD');
    const ethMeta = TelegramAlertService.getCockpitSymbolMeta('ETHUSD');

    const assetList: ICockpitAsset[] = [
      {
        symbol: 'XAUUSD',
        cleanSymbol: 'XAUUSD',
        shortLabel: goldMeta.shortLabel,
        emoji: goldMeta.emoji,
        ltp: goldLtp,
        spread: goldSpread,
        currencySymbol: '$',
        hasPosition: stackMap.has('XAUUSD'),
        totalFloat: stackMap.get('XAUUSD')?.totalFloat ?? 0,
        totalQty: stackMap.get('XAUUSD')?.totalQty ?? 0,
      },
      {
        symbol: 'ETHUSD',
        cleanSymbol: 'ETHUSD',
        shortLabel: ethMeta.shortLabel,
        emoji: ethMeta.emoji,
        ltp: ethLtp,
        spread: ethSpread,
        currencySymbol: '$',
        hasPosition: stackMap.has('ETHUSD'),
        totalFloat: stackMap.get('ETHUSD')?.totalFloat ?? 0,
        totalQty: stackMap.get('ETHUSD')?.totalQty ?? 0,
      },
    ];

    // Include any other active symbols with open positions (e.g. US30, NAS100, CRUDEOILMINI)
    for (const [symKey, s] of stackMap.entries()) {
      if (!assetList.some((a) => a.cleanSymbol === symKey)) {
        const meta = TelegramAlertService.getCockpitSymbolMeta(s.cleanSymbol);
        assetList.push({
          symbol: s.cleanSymbol,
          cleanSymbol: s.cleanSymbol,
          shortLabel: meta.shortLabel,
          emoji: meta.emoji,
          ltp: s.currentLtp,
          spread: s.currencySymbol === '₹' ? '₹1.00' : '$1.00',
          currencySymbol: s.currencySymbol || '$',
          hasPosition: true,
          totalFloat: s.totalFloat,
          totalQty: s.totalQty,
        });
      }
    }

    // Dynamic Sorting: Active positions ALWAYS come first!
    // If multiple positions are live, sort by absolute floating PnL (or total volume) descending.
    assetList.sort((a, b) => {
      if (a.hasPosition && !b.hasPosition) return -1;
      if (!a.hasPosition && b.hasPosition) return 1;
      if (a.hasPosition && b.hasPosition) {
        if (Math.abs(b.totalFloat) !== Math.abs(a.totalFloat)) {
          return Math.abs(b.totalFloat) - Math.abs(a.totalFloat);
        }
        return b.totalQty - a.totalQty;
      }
      return 0;
    });

    // Top 2 assets for Line 1 pinned header preview (Active positions prioritized first!)
    const top2Assets = assetList.slice(0, 2);
    const assetHeaderTags = top2Assets.map((a) => `${a.emoji} <b>${a.shortLabel}: ${a.currencySymbol || '$'}${a.ltp.toFixed(2)}</b>`).join(' ｜ ');

    const isExecutionRestricted = Boolean(user?.liveWatcherSettings?.restrictTelegramTradeExecution);
    const cockpitTag = isExecutionRestricted ? '<b>COCKPIT (LOCKED)</b>' : '<b>COCKPIT</b>';

    const line1 = hasOpenTrades
      ? `${pnlBadge} ｜ ${assetHeaderTags}`
      : `${assetHeaderTags} ｜ ${regimeTag}${cockpitTag}`;

    const nowUtc = new Date().toISOString().replace('T', ' ').substring(11, 19);

    const posSection = hasOpenTrades
      ? `<b>Active Positions (${openTrades.length}):</b>\n` + posDetailLines.join('\n\n') + '\n'
      : `<i>No open positions. Capital is 100% safe.</i>\n`;

    let dayPerformanceSection = '';
    if (adaptive) {
      const pnlSign = adaptive.todayTotalPnL >= 0 ? '+' : '';
      const bonusStr = adaptive.bonusTradesEarned > 0 ? ` (+${adaptive.bonusTradesEarned} bonus)` : '';
      const rStr = adaptive.accumulatedR !== undefined ? ` • ${adaptive.accumulatedR >= 0 ? '+' : ''}${adaptive.accumulatedR.toFixed(2)}R` : '';
      dayPerformanceSection =
        `📈 <b>DAY REGIME:</b> ${adaptive.regimeBadge} <b>${adaptive.regimeLabel}</b>${bonusStr} ｜ ` +
        `<b>PnL:</b> <b>${pnlSign}$${adaptive.todayTotalPnL.toFixed(2)}</b>${rStr} ｜ ` +
        `<b>Buffer:</b> <b>$${adaptive.remainingDailyLossBuffer.toFixed(2)}</b>\n`;
    }

    const actionHint = hasOpenTrades
      ? `<i>⚡ Dynamic Position Controls:</i>`
      : (isExecutionRestricted
        ? `<i>🔒 Telegram Trade Execution is RESTRICTED (/unlock to trade):</i>`
        : `<i>1-Tap Preset Execution & Lot Sizing:</i>`);

    const telemetryLines = assetList
      .slice(0, 4)
      .map((a) => `${a.emoji} ${a.symbol.padEnd(6, ' ')} : ${a.currencySymbol || '$'}${a.ltp.toFixed(2)}  (Spread ${a.spread})`)
      .join('\n');

    const floatingSummaryLines = Array.from(floatByCurrency.entries()).map(([curr, amt]) => {
      const sym = curr === 'INR' ? '₹' : (curr === 'EUR' ? '€' : (curr === 'GBP' ? '£' : '$'));
      const sign = amt >= 0 ? '+' : '-';
      const abs = Math.abs(amt).toFixed(2);
      return `Floating (${curr}) : ${sign}${sym}${abs}`;
    }).join('\n');

    const livePricingBlock =
      `📊 <b>LIVE MARKET TELEMETRY:</b>\n` +
      `<pre>\n` +
      telemetryLines + '\n' +
      (hasOpenTrades ? floatingSummaryLines + '\n' : '') +
      `</pre>\n`;

    const text =
      `${line1}\n` +
      `⚡ <i>Live Cut-to-Cut</i> · <code>${nowUtc} UTC</code>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      livePricingBlock +
      posSection +
      (dayPerformanceSection ? `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${dayPerformanceSection}` : '') +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      actionHint;

    const presets = user?.liveWatcherSettings?.telegramForexPresets;
    const goldLot = presets?.goldDefaultLot ?? DEFAULT_FOREX_PRESETS.gold.defaultLot;
    const goldSl = presets?.goldSlPoints ?? DEFAULT_FOREX_PRESETS.gold.defaultSlPoints;
    const goldRr = presets?.goldRrRatio ?? DEFAULT_FOREX_PRESETS.gold.defaultRr;
    const goldTp = Number((goldSl * goldRr).toFixed(2));

    const ethLot = presets?.ethDefaultLot ?? DEFAULT_FOREX_PRESETS.eth.defaultLot;
    const ethSl = presets?.ethSlPrice ?? DEFAULT_FOREX_PRESETS.eth.defaultSlPrice;
    const ethRr = presets?.ethRrRatio ?? DEFAULT_FOREX_PRESETS.eth.defaultRr;
    const ethTp = Number((ethSl * ethRr).toFixed(2));

    const btcLot = presets?.btcDefaultLot ?? DEFAULT_FOREX_PRESETS.btc?.defaultLot ?? 0.05;
    const btcSl = presets?.btcSlPoints ?? DEFAULT_FOREX_PRESETS.btc?.defaultSlPoints ?? 300;
    const btcRr = presets?.btcRrRatio ?? DEFAULT_FOREX_PRESETS.btc?.defaultRr ?? 2.5;
    const btcTp = Number((btcSl * btcRr).toFixed(2));

    const us30Lot = presets?.us30DefaultLot ?? DEFAULT_FOREX_PRESETS.us30?.defaultLot ?? 0.10;
    const nasLot = presets?.nas100DefaultLot ?? DEFAULT_FOREX_PRESETS.nas100?.defaultLot ?? 0.10;

    const goldLotStr = Number(goldLot).toFixed(2);
    const ethLotStr = Number(ethLot).toFixed(2);
    const btcLotStr = Number(btcLot).toFixed(2);
    const us30LotStr = Number(us30Lot).toFixed(2);
    const nasLotStr = Number(nasLot).toFixed(2);

    const autoExecArmed = Boolean(user?.liveWatcherSettings?.defaultAutoExecute);
    const autoExecBtn = {
      text: autoExecArmed ? '⚡ MT5 Auto-Exec: ON' : '✋ MT5 Auto-Exec: OFF',
      callback_data: autoExecArmed ? 'cmd_autoexec_off' : 'cmd_autoexec_on',
    };

    const buttons: ITelegramInlineButton[][] = [];

    const userIdStr = user?._id ? user._id.toString() : '';
    const activeSub = TelegramAlertService.activeCockpitSubmenus.get(userIdStr);
    const isSubActive = Boolean(activeSub && activeSub.expiresAt > Date.now());
    if (activeSub && activeSub.expiresAt <= Date.now()) {
      TelegramAlertService.activeCockpitSubmenus.delete(userIdStr);
    }

    // Pre-order lot options & sizing deck (renders for flat state; if positions are open, positions take precedence!)
    if (isSubActive && activeSub && activeSub.menu === 'order_prep' && !hasOpenTrades) {
      const subSym = activeSub.symbol || 'XAUUSD';
      const subSide: 'BUY' | 'SELL' = (activeSub.side as any) || 'BUY';
      return await this.buildOrderPrepPayload(user, subSym, subSide);
    }

    // Other Global Assets submenu deck (BTC, US30, NAS100)
    if (isSubActive && activeSub && activeSub.menu === 'other_assets') {
      const otherButtons: ITelegramInlineButton[][] = [
        [
          { text: `🟢 BUY BTC (${btcLotStr}) • $${btcLtp.toFixed(0)}`, callback_data: 'deck:order_prep:BTCUSD:BUY' },
          { text: `🔴 SELL BTC (${btcLotStr}) • $${btcLtp.toFixed(0)}`, callback_data: 'deck:order_prep:BTCUSD:SELL' },
        ],
        [
          { text: `🟢 BUY US30 (${us30LotStr}) • $${us30Ltp.toFixed(0)}`, callback_data: 'deck:order_prep:US30:BUY' },
          { text: `🔴 SELL US30 (${us30LotStr}) • $${us30Ltp.toFixed(0)}`, callback_data: 'deck:order_prep:US30:SELL' },
        ],
        [
          { text: `🟢 BUY NAS100 (${nasLotStr}) • $${nasLtp.toFixed(0)}`, callback_data: 'deck:order_prep:NAS100:BUY' },
          { text: `🔴 SELL NAS100 (${nasLotStr}) • $${nasLtp.toFixed(0)}`, callback_data: 'deck:order_prep:NAS100:SELL' },
        ],
        [
          { text: '🔙 ❮ Back to Cockpit', callback_data: 'deck:back' },
        ],
      ];
      const otherText =
        `${line1}\n` +
        `⚡ <i>Live Cut-to-Cut · <code>${nowUtc} UTC</code></i>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `🌐 <b>GLOBAL ASSETS & DEEP OPTIONS:</b>\n` +
        `<pre>\n` +
        `₿ BTCUSD : $${btcLtp.toFixed(2)}  (Spread ${btcSpread})\n` +
        `🇺🇸 US30   : $${us30Ltp.toFixed(2)}\n` +
        `💻 NAS100 : $${nasLtp.toFixed(2)}\n` +
        `</pre>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<i>Tap any asset above to open disciplined lot sizing & execution:</i>`;
      return { text: otherText, buttons: otherButtons };
    }

    if (hasOpenTrades) {
      if (isSubActive && activeSub) {
        // RENDER ACTIVE SUBMENU DECK
        const subSym = activeSub.symbol || 'XAUUSD';
        const targetStack = stackMap.get(subSym) || stackMap.values().next().value;
        const tot = targetStack ? targetStack.totalQty : 0.04;
        const symShort = subSym.includes('XAU') ? 'Gold' : (subSym.includes('ETH') ? 'ETH' : subSym);

        if (activeSub.menu === 'harvest') {
          const q25 = Math.max(0.01, Number((tot * 0.25).toFixed(2)));
          const q33 = Math.max(0.01, Number((tot * 0.33).toFixed(2)));
          const q50 = Math.max(0.01, Number((tot * 0.50).toFixed(2)));
          const q75 = Math.max(0.01, Number((tot * 0.75).toFixed(2)));

          buttons.push([
            { text: `🎯 25% (${q25}L)`, callback_data: `harvest_pct:${subSym}:25` },
            { text: `🎯 33% (${q33}L)`, callback_data: `harvest_pct:${subSym}:33` },
            { text: `🎯 50% (${q50}L)`, callback_data: `harvest_pct:${subSym}:50` },
          ]);
          buttons.push([
            { text: '🎰 Free-Ride Mode', callback_data: `harvest_freeride:${subSym}` },
            { text: '🏃 Moonshot (0.01L)', callback_data: `harvest_moonshot:${subSym}` },
            { text: '🏦 Bank $50', callback_data: `harvest_dollar:${subSym}:50` },
          ]);
          buttons.push([
            { text: '🔙 ❮ Back to Cockpit', callback_data: 'deck:back' },
          ]);
        } else if (activeSub.menu === 'pyramid') {
          const halfLot = Math.max(0.01, Number((tot / 2).toFixed(2)));
          const defLot = subSym.includes('XAU') ? Number(goldLot) : 0.05;

          buttons.push([
            { text: `➕ Add Half (${halfLot}L)`, callback_data: `pyramid_add:${subSym}:${halfLot}` },
            { text: `➕ Add Preset (${defLot}L)`, callback_data: `pyramid_add:${subSym}:${defLot}` },
          ]);
          buttons.push([
            { text: '🛡️ Zero-Risk Lock & Add', callback_data: `pyramid_zerorisk:${subSym}` },
            { text: '⏳ Breakout (+10 pts)', callback_data: `pyramid_breakout:${subSym}` },
          ]);
          buttons.push([
            { text: '📥 Pullback (-15 pts)', callback_data: `pyramid_pullback:${subSym}` },
            { text: '🔙 ❮ Back to Cockpit', callback_data: 'deck:back' },
          ]);
        } else if (activeSub.menu === 'defense') {
          buttons.push([
            { text: '🛡️ True BE (+Spread Cover)', callback_data: `defense_truebe:${subSym}` },
            { text: '📈 Trail +1.0R', callback_data: `defense_trail_r:${subSym}:1.0` },
          ]);
          buttons.push([
            { text: '🔒 Lock +$25', callback_data: `defense_lock_dollar:${subSym}:25` },
            { text: '🔒 Lock +$50', callback_data: `defense_lock_dollar:${subSym}:50` },
            { text: '💤 Sleep Mode', callback_data: `defense_sleep:${subSym}` },
          ]);
          buttons.push([
            { text: '🚫 Runner Mode (No TP)', callback_data: `defense_runner:${subSym}` },
            { text: '🔙 ❮ Back to Cockpit', callback_data: 'deck:back' },
          ]);
        } else if (activeSub.menu === 'layers') {
          if (targetStack) {
            for (const l of targetStack.layers.slice(0, 3)) {
              const tkt = l.ticket;
              const halfL = Math.max(0.01, Number((l.qty / 2).toFixed(2)));
              if (tkt) {
                buttons.push([
                  { text: `🎯 50% #${tkt} (${halfL}L)`, callback_data: `pos_half:${tkt}` },
                  { text: `🛡️ BE #${tkt}`, callback_data: `pos_be:${tkt}` },
                  { text: `🚨 Close #${tkt}`, callback_data: `pos_close:${tkt}` },
                ]);
              }
            }
            if (targetStack.layers.length > 1) {
              buttons.push([
                { text: '🚨 Close Top Layer Only', callback_data: `act_close_top:${subSym}` },
                { text: `🛑 Flatten All (${targetStack.totalQty.toFixed(2)}L)`, callback_data: `act_close_stack:${subSym}` },
              ]);
            }
          }
          buttons.push([
            { text: '🔙 ❮ Back to Cockpit', callback_data: 'deck:back' },
          ]);
        }
      } else {
        // MAIN COCKPIT VIEW
        if (openTrades.length === 1) {
          const t = openTrades[0];
          const isGold = (t.symbol || '').includes('XAU') || t.symbol === 'GOLD';
          const isEth = (t.symbol || '').includes('ETH');
          const isMt5 = Mt5CommandService.isMt5Trade(t, t.accountId);
          const symLabel = isGold ? 'Gold' : (isEth ? 'ETH' : (t.symbol || 'Pos'));
          const cleanSym = isGold ? 'XAUUSD' : (isEth ? 'ETHUSD' : (t.symbol || 'XAUUSD'));
          const qty = Number(t.simpleExecution?.quantity ?? t.calculated?.openQuantity ?? 1);
          const qtyStr = qty.toFixed(2);
          const ticket = Mt5CommandService.extractTicket(t);
          const entry = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
          const tradeLtp = Number(liveWatcherMap.get(t._id.toString())?.currentLtp || stackMap.get(cleanSym)?.currentLtp || entry);

          if (isMt5 || ticket || isGold || isEth) {
            const closeCb = ticket ? `pos_close:${ticket}` : (isGold ? 'cmd_close_gold' : 'cmd_close_eth');
            const beCb = ticket ? `pos_be:${ticket}` : (isGold ? 'cmd_be_gold' : 'cmd_be_eth');
            const halfCb = ticket ? `pos_half:${ticket}` : (isGold ? 'cmd_half_gold' : 'cmd_half_eth');
            const trailCb = ticket ? `pos_trail:${ticket}` : (isGold ? 'cmd_trail_gold' : 'cmd_trail_eth');

            // Row 1: Capital Defense & Close
            buttons.push([
              { text: `🚨 Close ${symLabel} (${qtyStr}L)`, callback_data: closeCb },
              { text: `🛡️ Lock BE (${symLabel})`, callback_data: beCb },
            ]);

            const halfQty = Math.max(0.01, Number((qty / 2).toFixed(2)));
            // Row 2: Tactical Harvest & Runner Trail
            buttons.push([
              { text: `🎯 Book 50% (${halfQty}L)`, callback_data: halfCb },
              { text: `📈 Trail +1R (${symLabel})`, callback_data: trailCb },
            ]);

            // Row 3: Tactical Submenus (Clean 2-button grid)
            buttons.push([
              { text: `🎯 Harvest ${symLabel}...`, callback_data: `deck:harvest:${cleanSym}` },
              { text: `➕ Pyramid ${symLabel}...`, callback_data: `deck:pyramid:${cleanSym}` },
            ]);

            // Row 4: Protection & Stack Inspection
            buttons.push([
              { text: `🛡️ Defense...`, callback_data: `deck:defense:${cleanSym}` },
              { text: `📋 Layers (1)...`, callback_data: `deck:layers:${cleanSym}` },
            ]);
          } else {
            // Indian broker (FYERS / MCX / NSE) position controls
            buttons.push([
              { text: `🚨 Close ${symLabel} (${qtyStr})`, callback_data: `x:${t._id}:E:1:${tradeLtp}` },
              { text: `🛡️ Lock BE (${symLabel})`, callback_data: `x:${t._id}:BE:1:${tradeLtp}` },
            ]);
            buttons.push([
              { text: `🎯 Book 50%`, callback_data: `x:${t._id}:B50:1:${tradeLtp}` },
              { text: `📈 Trail SL`, callback_data: `x:${t._id}:T10:1:${tradeLtp}` },
            ]);
            buttons.push([
              { text: `📋 Full Telemetry`, callback_data: `drill_telem_id:${t._id}` },
              { text: `🎯 Ladder Blueprint`, callback_data: `drill_ladder_id:${t._id}` },
            ]);
          }

          // Row 5: Real-Time Stream & PnL Refresh
          buttons.push([
            { text: '⚡ Live Stream (ms)', web_app: { url: 'https://13-205-58-162.sslip.io' } },
            { text: '🔄 Refresh PnL', callback_data: 'cmd_refresh_cockpit' },
          ]);

          // Row 6: Auto-Exec & Header Pin Lifecycle
          buttons.push([
            autoExecBtn,
            isPinned
              ? { text: '🛑 Unpin', callback_data: 'cmd_unpin_cockpit' }
              : { text: '📌 Pin', callback_data: 'cmd_pin_cockpit' },
          ]);
        } else {
          // Multi-Layer / Stack Mode (e.g. 2 ETH positions as Rohit has currently)
          const leadingAsset = assetList.find((a) => a.hasPosition) || assetList[0];
          const s = (stackMap.get(leadingAsset.cleanSymbol) || stackMap.values().next().value) || {
            cleanSymbol: 'XAUUSD',
            displaySymbol: 'Gold (XAUUSD)',
            direction: 'LONG' as const,
            totalQty: 0.04,
            blendedEntry: 0,
            currentLtp: 0,
            totalFloat: 0,
            currency: 'USD',
            currencySymbol: '$',
            isMt5: true,
            layers: [],
          };
          const symLabel = s.cleanSymbol.includes('XAU') ? 'Gold' : (s.cleanSymbol.includes('ETH') ? 'ETH' : s.cleanSymbol);
          const halfQty = Math.max(0.01, Number((s.totalQty / 2).toFixed(2)));
          const isMt5Stack = Boolean(s.isMt5 || s.layers.some((l: any) => l.ticket));

          if (isMt5Stack) {
            // Row 1: Capital Defense & Panic Flatten (Thumb-Reach)
            buttons.push([
              { text: '🛡️ True BE (+Spread)', callback_data: `defense_truebe:${s.cleanSymbol}` },
              { text: `🚨 Panic Flatten (${s.totalQty.toFixed(2)}L)`, callback_data: `act_close_stack:${s.cleanSymbol}` },
            ]);
            // Row 2: Tactical Harvest & Free-Ride
            buttons.push([
              { text: `🎯 Book 50% (${halfQty}L)`, callback_data: `harvest_pct:${s.cleanSymbol}:50` },
              { text: '🎰 Free-Ride Mode', callback_data: `harvest_freeride:${s.cleanSymbol}` },
            ]);
            // Row 3: Tactical Submenus (Clean 2-button grid)
            buttons.push([
              { text: `🎯 Harvest ${symLabel}...`, callback_data: `deck:harvest:${s.cleanSymbol}` },
              { text: `➕ Pyramid ${symLabel}...`, callback_data: `deck:pyramid:${s.cleanSymbol}` },
            ]);
            // Row 4: Protection & Stack Inspection
            buttons.push([
              { text: `🛡️ Defense...`, callback_data: `deck:defense:${s.cleanSymbol}` },
              { text: `📋 Layers (${s.layers.length})...`, callback_data: `deck:layers:${s.cleanSymbol}` },
            ]);
          } else {
            const firstTrade = s.layers[0]?.trade;
            const tId = firstTrade?._id || '';
            const tLtp = s.currentLtp;
            buttons.push([
              { text: `🛡️ Lock BE (${symLabel})`, callback_data: `x:${tId}:BE:1:${tLtp}` },
              { text: `🚨 Exit Market (${s.totalQty.toFixed(2)})`, callback_data: `x:${tId}:E:1:${tLtp}` },
            ]);
            buttons.push([
              { text: `🎯 Book 50%`, callback_data: `x:${tId}:B50:1:${tLtp}` },
              { text: `📈 Trail SL`, callback_data: `x:${tId}:T10:1:${tLtp}` },
            ]);
            buttons.push([
              { text: `📋 Open Positions (${openTrades.length})`, callback_data: 'cmd_trades' },
              { text: `🎯 Portfolio PnL`, callback_data: 'cmd_pnl' },
            ]);
          }

          // Row 5: Real-Time Stream & PnL Refresh
          buttons.push([
            { text: '⚡ Live Stream (ms)', web_app: { url: 'https://13-205-58-162.sslip.io' } },
            { text: '🔄 Refresh PnL', callback_data: 'cmd_refresh_cockpit' },
          ]);
          // Row 6: Auto-Exec & Header Pin Lifecycle
          buttons.push([
            autoExecBtn,
            isPinned
              ? { text: '🛑 Unpin', callback_data: 'cmd_unpin_cockpit' }
              : { text: '📌 Pin', callback_data: 'cmd_pin_cockpit' },
          ]);
        }
      }
    } else {
      let goldBtnLot = goldLotStr;
      let ethBtnLot = ethLotStr;

      const enforceAdaptive = user?.liveWatcherSettings?.enforceAdaptiveDayRiskGuardrails ?? true;
      const enforceGuardrails = user?.liveWatcherSettings?.enforceTelegramOrderGuardrails ?? true;
      if (adaptive?.regime === 'DEFENSIVE' && enforceAdaptive && enforceGuardrails) {
        goldBtnLot = (adaptive.tiers.bestOptionLot || (goldLot * 0.5)).toFixed(2);
        ethBtnLot = (adaptive.tiers.bestOptionLot || (ethLot * 0.5)).toFixed(2);
      }

      // 1. Gold Execution (Clean & punchy, never truncated)
      buttons.push([
        { text: `🟢 BUY Gold (${goldBtnLot})`, callback_data: 'deck:order_prep:XAUUSD:BUY' },
        { text: `🔴 SELL Gold (${goldBtnLot})`, callback_data: 'deck:order_prep:XAUUSD:SELL' },
      ]);

      // 2. ETH Execution (Clean & punchy, never truncated)
      buttons.push([
        { text: `🟢 BUY ETH (${ethBtnLot})`, callback_data: 'deck:order_prep:ETHUSD:BUY' },
        { text: `🔴 SELL ETH (${ethBtnLot})`, callback_data: 'deck:order_prep:ETHUSD:SELL' },
      ]);

      // 3. Asset Sizing & Deep Options
      buttons.push([
        { text: '🌟 Gold Lot Options', callback_data: 'deck:order_prep:XAUUSD:BUY' },
        { text: '🌟 ETH Lot Options', callback_data: 'deck:order_prep:ETHUSD:BUY' },
      ]);

      // 4. Global Market Coverage & Real-Time Stream (ms)
      buttons.push([
        { text: '🌐 Other Assets...', callback_data: 'deck:other_assets' },
        { text: '⚡ Live Stream (ms)', web_app: { url: 'https://13-205-58-162.sslip.io' } },
      ]);

      // 5. PnL Refresh & Auto-Exec Controls
      buttons.push([
        { text: '🔄 Refresh PnL', callback_data: 'cmd_refresh_cockpit' },
        autoExecBtn,
      ]);

      // 6. Header Pin Lifecycle
      buttons.push([
        isPinned
          ? { text: '🛑 Unpin Cockpit', callback_data: 'cmd_unpin_cockpit' }
          : { text: '📌 Pin Cockpit', callback_data: 'cmd_pin_cockpit' },
      ]);
    }

    return { text, buttons };
  }

  /**
   * Generates the multi-asset live cockpit card for Gold & ETH.
   */
  static async handleCockpitCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<any> {
    if (!botToken) return null;
    const isPinned = Boolean(user?.liveWatcherSettings?.telegramPinnedCockpitMessageId);
    const { text, buttons } = await this.buildCockpitPayload(user, isPinned);
    return await this.sendMessage(botToken, chatId, text, buttons);
  }

  /**
   * Pins the live cockpit card to the top of the Telegram chat and begins continuous cut-to-cut auto-refresh.
   */
  static async handlePinCockpitCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<void> {
    if (!botToken) return;

    // Clear all previous pinned cockpit messages first to prevent pin stacking
    await this.unpinAllChatMessages(botToken, chatId);

    const { text, buttons } = await this.buildCockpitPayload(user, true);
    const sentMsg = await this.sendMessage(botToken, chatId, text, buttons, true);
    if (sentMsg && sentMsg.message_id) {
      const pinned = await this.pinChatMessage(botToken, chatId, sentMsg.message_id, true);
      if (pinned) {
        await User.findByIdAndUpdate(user._id, {
          $set: {
            'liveWatcherSettings.telegramPinnedCockpitMessageId': sentMsg.message_id,
            'liveWatcherSettings.telegramPinnedCockpitChatId': chatId,
          },
        });
        if (user?.liveWatcherSettings) {
          user.liveWatcherSettings.telegramPinnedCockpitMessageId = sentMsg.message_id;
          user.liveWatcherSettings.telegramPinnedCockpitChatId = chatId;
        }
        await this.sendMessage(
          botToken,
          chatId,
          `📌 <b>Live Cockpit Pinned!</b>\n\nLive Gold & ETH telemetry is anchored to the top of this chat and auto-refreshing cut-to-cut.\nType <b>/unpin</b> or tap 🛑 Unpin anytime to stop.`
        );
      }
    }
  }

  /**
   * Unpins the live cockpit from the top of the Telegram chat and stops continuous auto-refresh.
   */
  static async handleUnpinCockpitCommand(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<void> {
    if (!botToken) return;
    const pinnedMessageId = user?.liveWatcherSettings?.telegramPinnedCockpitMessageId;
    if (pinnedMessageId) {
      this.lastPinnedPayloadByMessageId.delete(pinnedMessageId);
      await this.unpinChatMessage(botToken, chatId, pinnedMessageId);
    } else {
      await this.unpinChatMessage(botToken, chatId);
    }
    await this.unpinAllChatMessages(botToken, chatId);

    await User.findByIdAndUpdate(user._id, {
      $set: {
        'liveWatcherSettings.telegramPinnedCockpitMessageId': null,
        'liveWatcherSettings.telegramPinnedCockpitChatId': null,
      },
    });

    if (user?.liveWatcherSettings) {
      user.liveWatcherSettings.telegramPinnedCockpitMessageId = null;
      user.liveWatcherSettings.telegramPinnedCockpitChatId = null;
    }

    await this.sendMessage(
      botToken,
      chatId,
      `🛑 <b>Live Cockpit Unpinned</b>\n\nAuto-refresh ticker stopped. Type <b>/pin</b> anytime to re-anchor.`
    );
  }

  /**
   * Updates an existing pinned cockpit message in-place with latest cut-to-cut market prices.
   */
  static async updatePinnedCockpitMessage(user: any, force: boolean = false): Promise<boolean> {
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken?.startsWith('enc:') ? null : rawToken);
    const chatId = user?.liveWatcherSettings?.telegramPinnedCockpitChatId || user?.liveWatcherSettings?.telegramChatId;
    const messageId = user?.liveWatcherSettings?.telegramPinnedCockpitMessageId;

    if (!botToken || !chatId || !messageId) {
      return false;
    }

    if (!force && Date.now() < this.rateLimitCooldownUntil) {
      return false;
    }

    try {
      const { text, buttons } = await this.buildCockpitPayload(user, true);

      // Throttling for automated background ticker
      const userIdStr = user?._id ? user._id.toString() : '';
      const activeSub = TelegramAlertService.activeCockpitSubmenus.get(userIdStr);
      const isSubmenuActive = Boolean(activeSub && activeSub.expiresAt > Date.now());

      const openTradesCount = await Trade.countDocuments({ userId: user._id, status: 'OPEN' });
      const hasLivePositions = openTradesCount > 0;
      const minSpacing = hasLivePositions ? 6000 : 15000;

      const buttonsJson = JSON.stringify(buttons || []);
      const cached = this.lastPinnedPayloadByMessageId.get(messageId);
      const now = Date.now();

      // Strip changing clock timestamp before comparing content so static prices never trigger spam edits
      const stripTs = (t: string) => t.replace(/⚡ <i>Live Cut-to-Cut.*?<\/i>.*?\n/, '').trim();
      const contentHasChanged = !cached || stripTs(cached.text) !== stripTs(text) || cached.buttonsJson !== buttonsJson;

      if (!force && !isSubmenuActive) {
        // If prices, PnL, and buttons have NOT changed, NEVER edit message just for UTC clock seconds!
        if (!contentHasChanged) {
          return true;
        }

        // Minimum spacing between automated ticker edits to strictly stay under Telegram rate limits
        if (cached && (now - cached.lastSentAt < minSpacing)) {
          return true;
        }
      }

      // Cache timestamp immediately to prevent tight-loop hammering if network errors or 429 occurs
      this.lastPinnedPayloadByMessageId.set(messageId, { text, buttonsJson, lastSentAt: now });

      const res = await this.editMessageText(botToken, chatId, messageId, text, buttons);
      if (res !== null) {
        this.lastPinnedPayloadByMessageId.set(messageId, { text, buttonsJson, lastSentAt: now });
      }
      await this.evaluateRMilestones(user);
      return res !== null;
    } catch (err: any) {
      const msg = err.message || '';
      if (
        msg.includes('message to edit not found') ||
        msg.includes('message can\'t be edited') ||
        msg.includes('chat not found') ||
        msg.includes('bot was blocked')
      ) {
        await User.findByIdAndUpdate(user._id, {
          $unset: {
            'liveWatcherSettings.telegramPinnedCockpitMessageId': '',
            'liveWatcherSettings.telegramPinnedCockpitChatId': '',
          },
        });
      }
      return false;
    }
  }

  /**
   * Evaluates all open positions and stacks against R-Multiple profit milestones (+1.0R, +1.5R, +2.0R, +3.0R, +5.0R).
   * When crossed, dispatches audio chimes and tactical buttons to lock BE, trail R, harvest, or pyramid.
   */
  static async evaluateRMilestones(user: any): Promise<void> {
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken?.startsWith('enc:') ? null : rawToken);
    const chatId = user?.liveWatcherSettings?.telegramPinnedCockpitChatId || user?.liveWatcherSettings?.telegramChatId;
    if (!botToken || !chatId) return;

    const openTrades = await Trade.find({ userId: user._id, status: 'OPEN' });
    if (!openTrades || openTrades.length === 0) return;

    const R_TIERS = [1.0, 1.5, 2.0, 3.0, 5.0];

    for (const t of openTrades) {
      const isGold = (t.symbol || '').includes('XAU') || t.symbol === 'GOLD';
      const isEth = (t.symbol || '').includes('ETH');
      const isBtc = (t.symbol || '').includes('BTC');
      const isUs30 = (t.symbol || '').includes('US30') || (t.symbol || '').includes('DOW');
      const isNas = (t.symbol || '').includes('NAS') || (t.symbol || '').includes('USTEC');
      const isMt5 = Mt5CommandService.isMt5Trade(t, t.accountId);
      const ticket = Mt5CommandService.extractTicket(t);

      let cleanSymbol = (t.symbol || '').toUpperCase();
      let mult = Number((t as any).contractMultiplier || t.simpleExecution?.contractMultiplier || 1);
      let defaultRiskPoints = 10.0;

      if (isGold) {
        cleanSymbol = 'XAUUSD';
        mult = 100;
        defaultRiskPoints = 4.0;
      } else if (isEth) {
        cleanSymbol = 'ETHUSD';
        mult = 1;
        defaultRiskPoints = 25.0;
      } else if (isBtc) {
        cleanSymbol = 'BTCUSD';
        mult = 1;
        defaultRiskPoints = 300.0;
      } else if (isUs30) {
        cleanSymbol = 'US30';
        mult = 1;
        defaultRiskPoints = 30.0;
      } else if (isNas) {
        cleanSymbol = 'NAS100';
        mult = 1;
        defaultRiskPoints = 25.0;
      }

      // Check live quote
      let ltp = 0;
      const posQuote = ticket ? Mt5CommandService.getPositionQuote(ticket) : null;
      if (posQuote && posQuote.curPrice > 0) {
        ltp = posQuote.curPrice;
      } else {
        const symQuote = Mt5CommandService.getLiveQuote(cleanSymbol);
        if (symQuote && symQuote.ltp > 0) {
          ltp = symQuote.ltp;
        } else if (!isMt5) {
          try {
            const liveSummary = await LiveWatcherService.getLiveWatcherSummary(user._id);
            const pos = liveSummary.positions.find((p) => p.tradeId === t._id.toString());
            if (pos && pos.currentLtp > 0) {
              ltp = pos.currentLtp;
            }
          } catch {}
        }
      }

      const entry = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? (t as any).entryPrice ?? 0);
      if (entry <= 0 || ltp <= 0) continue;

      // Sanity guard against cross-symbol quote contamination (e.g. comparing Gold quote against Crude Oil price)
      if (Math.abs(ltp - entry) / entry > 0.4) {
        continue;
      }

      const initialSl = Number(t.risk?.initialStopLoss ?? t.risk?.currentStopLoss ?? 0);
      const riskDist = (initialSl > 0 && entry > 0) ? Math.abs(entry - initialSl) : defaultRiskPoints;
      if (riskDist <= 0) continue;

      const isLong = (t.direction as string) === 'LONG' || (t.direction as string) === 'BUY';
      const pts = isLong ? (ltp - entry) : (entry - ltp);
      const currentR = Number((pts / riskDist).toFixed(2));
      if (currentR < 1.0) continue;

      const qty = Number(t.calculated?.openQuantity && t.calculated.openQuantity > 0 ? t.calculated.openQuantity : (t.simpleExecution?.quantity || 1));
      const pnlAmt = Number((pts * qty * mult).toFixed(2));
      const pnlSign = pnlAmt >= 0 ? '+' : '-';
      const sym = TelegramAlertService.getTradeCurrencySymbol(t);
      const pnlStr = `${pnlSign}${sym}${Math.abs(pnlAmt).toFixed(2)}`;

      for (const tier of R_TIERS) {
        if (currentR < tier) break;
        const tag = `R_MILESTONE_${tier.toFixed(1)}`;
        if (t.tags?.includes(tag)) continue;

        // Mark tier as claimed for strict hysteresis
        t.tags = [...(t.tags || []), tag];
        await t.save().catch(() => {});

        // Build tactical buttons for this milestone
        const halfQty = Math.max(0.01, Number((qty / 2).toFixed(2)));
        const buttons: ITelegramInlineButton[][] = [];

        if (ticket || isMt5) {
          if (tier === 1.0) {
            buttons.push([
              { text: '🛡️ Lock True BE (+Spread)', callback_data: `defense_truebe:${cleanSymbol}` },
              { text: `➕ Add Half-Size (${halfQty}L)`, callback_data: `pyramid_add:${cleanSymbol}:${halfQty}` },
            ]);
            buttons.push([
              { text: `🎯 Book 50% (${halfQty}L)`, callback_data: `harvest_pct:${cleanSymbol}:50` },
              { text: '🏃 Let It Ride (No TP)', callback_data: `defense_runner:${cleanSymbol}` },
            ]);
          } else if (tier === 1.5) {
            buttons.push([
              { text: '🔒 Lock +0.5R Profit', callback_data: `defense_trail_r:${cleanSymbol}:0.5` },
              { text: `➕ Add Preset Pyramid`, callback_data: `pyramid_zerorisk:${cleanSymbol}` },
            ]);
            buttons.push([
              { text: `🎯 Book 33%`, callback_data: `harvest_pct:${cleanSymbol}:33` },
              { text: '🔙 Cockpit', callback_data: 'cmd_cockpit' },
            ]);
          } else if (tier === 2.0) {
            buttons.push([
              { text: `🎯 Book 50% Profit`, callback_data: `harvest_pct:${cleanSymbol}:50` },
              { text: '📈 Trail SL to +1.0R', callback_data: `defense_trail_r:${cleanSymbol}:1.0` },
            ]);
            buttons.push([
              { text: '🎰 Free-Ride Mode', callback_data: `harvest_freeride:${cleanSymbol}` },
              { text: '🔙 Cockpit', callback_data: 'cmd_cockpit' },
            ]);
          } else if (tier === 3.0) {
            buttons.push([
              { text: `🎯 Book 75% Profit`, callback_data: `harvest_pct:${cleanSymbol}:75` },
              { text: '📈 Trail SL to +2.0R', callback_data: `defense_trail_r:${cleanSymbol}:2.0` },
            ]);
            buttons.push([
              { text: '🏃 Moonshot (0.01L)', callback_data: `harvest_moonshot:${cleanSymbol}` },
              { text: '🔙 Cockpit', callback_data: 'cmd_cockpit' },
            ]);
          } else {
            // 5.0R+
            buttons.push([
              { text: '🏃 Moonshot (0.01L Runner)', callback_data: `harvest_moonshot:${cleanSymbol}` },
              { text: `🛑 Flatten All (${qty}L)`, callback_data: `act_close_stack:${cleanSymbol}` },
            ]);
          }
        } else {
          // Indian / Non-MT5 tactical buttons
          buttons.push([
            { text: `🛡️ Lock BE (${cleanSymbol})`, callback_data: `x:${t._id}:BE:1:${ltp}` },
            { text: `🎯 Book 50%`, callback_data: `x:${t._id}:B50:1:${ltp}` },
          ]);
          buttons.push([
            { text: `🚨 Close Trade`, callback_data: `x:${t._id}:E:1:${ltp}` },
            { text: '🔙 Cockpit', callback_data: 'cmd_cockpit' },
          ]);
        }

        const caption =
          `🎯 <b>R-MULTIPLE MILESTONE HIT: +${tier.toFixed(1)}R (${pnlStr})</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<pre>\n` +
          `Symbol      : ${cleanSymbol} (${t.direction})\n` +
          `Volume      : ${qty.toFixed(2)} Lots\n` +
          `Entry       : ${sym}${entry.toFixed(2)}\n` +
          `LTP         : ${sym}${ltp.toFixed(2)} (${pts >= 0 ? '+' : ''}${pts.toFixed(2)} pts)\n` +
          `Initial Risk: ${sym}${riskDist.toFixed(2)} (${sym}${(riskDist * qty * mult).toFixed(2)})\n` +
          `Milestone   : +${tier.toFixed(1)}R Multiplier Achieved\n` +
          `Status      : Milestone Reached\n` +
          `</pre>\n` +
          `<i>Tap a tactical button below to secure profit or scale into momentum.</i>`;

        await this.sendMessage(botToken, chatId, caption, buttons);
      }
    }
  }

  /**
   * Automatically pins (or updates in-place) the live cockpit whenever a position is opened.
   */
  static async autoPinOrUpdateCockpit(user: any): Promise<boolean> {
    TelegramAlertService.clearSubmenu(user._id);
    const rawToken = user?.liveWatcherSettings?.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken?.startsWith('enc:') ? null : rawToken);
    const chatId = user?.liveWatcherSettings?.telegramPinnedCockpitChatId || user?.liveWatcherSettings?.telegramChatId;
    const existingMsgId = user?.liveWatcherSettings?.telegramPinnedCockpitMessageId;

    if (!botToken || !chatId) return false;

    if (existingMsgId) {
      // Refresh the existing pinned cockpit message in-place
      const updated = await this.updatePinnedCockpitMessage(user);
      if (updated) return true;
    }

    // If not pinned yet or edit failed, send a new cockpit card and pin it
    try {
      await this.unpinAllChatMessages(botToken, chatId);
      const { text, buttons } = await this.buildCockpitPayload(user, true);
      const sent = await this.sendMessage(botToken, chatId, text, buttons, true);
      if (sent && sent.message_id) {
        await this.pinChatMessage(botToken, chatId, sent.message_id, true);
        await User.findByIdAndUpdate(user._id, {
          $set: {
            'liveWatcherSettings.telegramPinnedCockpitMessageId': sent.message_id,
            'liveWatcherSettings.telegramPinnedCockpitChatId': chatId,
          },
        });
        if (user.liveWatcherSettings) {
          user.liveWatcherSettings.telegramPinnedCockpitMessageId = sent.message_id;
          user.liveWatcherSettings.telegramPinnedCockpitChatId = chatId;
        }
        return true;
      }
    } catch (err: any) {
      console.warn('[TelegramAlertService] autoPinOrUpdateCockpit error:', err.message);
    }
    return false;
  }

  /**
   * Closes all active open positions for a specific symbol on MT5.
   */
  static async handleCloseSymbolPositions(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number,
    symbol: string
  ): Promise<void> {
    if (!botToken) return;
    const openTrades = await Trade.find({
      userId: user._id,
      status: 'OPEN',
      symbol: new RegExp(symbol, 'i'),
    });

    if (openTrades.length === 0) {
      await this.sendMessage(botToken, chatId, `ℹ️ No active open positions found for <b>${symbol}</b>.`);
      return;
    }

    let closedCount = 0;
    for (const trade of openTrades) {
      const ticket = Mt5CommandService.extractTicket(trade);
      if (ticket) {
        await Mt5CommandService.queueClosePosition({
          userId: user._id,
          accountId: trade.accountId,
          tradeId: trade._id,
          ticket,
          volume: trade.calculated?.openQuantity ?? trade.simpleExecution?.quantity ?? 1,
        });
        closedCount++;
      }
    }

    await this.sendMessage(
      botToken,
      chatId,
      `🚨 <b>Close Command Dispatched for ${symbol}</b>\n\nQueued exit for <b>${closedCount}</b> active MT5 position(s).`
    );
  }

  /**
   * Moves Stop Loss to exact entry price for all open positions across MT5 & brokers.
   */
  static async handleLockBeAll(
    user: any,
    botToken: string | null | undefined,
    chatId: string | number
  ): Promise<void> {
    if (!botToken) return;
    await this.handleLockAllBreakeven(user, botToken, chatId);
  }

  /**
   * Dispatches a stagnation / time-stop reminder when an open trade is flat for 45+ minutes.
   */
  static async sendStagnationReminder(
    user: any,
    trade: any,
    metric: any,
    ageMins: number,
    pipDist: number
  ): Promise<void> {
    const watcherSettings = user.liveWatcherSettings;
    if (!watcherSettings?.telegramAlertsEnabled || !watcherSettings?.telegramBotToken || !watcherSettings?.telegramChatId) {
      return;
    }
    const sym = TelegramAlertService.getTradeCurrencySymbol(trade);
    const roundLtp = Number(metric.currentLtp.toFixed(2));
    const tradeId = trade._id.toString();

    await this.sendAlert({
      botToken: watcherSettings.telegramBotToken,
      chatId: watcherSettings.telegramChatId,
      title: `⏱️ Trade Stagnation Reminder: ${metric.symbol}`,
      body: `Your ${trade.direction} trade has been active for <b>${ageMins} minutes</b> but remains flat within <b>${pipDist.toFixed(1)} pips</b> of entry (${sym}${metric.entryPrice.toFixed(2)} → ${sym}${roundLtp}).\n` +
        `Gold consolidation detected. Consider tightening stop loss to breakeven or exiting if momentum has stalled.`,
      severity: 'WARNING',
      metrics: {
        Symbol: metric.symbol,
        Direction: trade.direction,
        Entry: `${sym}${metric.entryPrice.toFixed(2)}`,
        LTP: `${sym}${roundLtp}`,
        Age: `${ageMins} mins`,
        NetPnL: `${metric.netPnL >= 0 ? '+' : ''}${sym}${metric.netPnL.toFixed(2)}`,
      },
      buttons: [
        [
          { text: '🛡️ Move SL to BE', callback_data: `x:${tradeId}:BE:1:${roundLtp}` },
          { text: '🚨 Exit Market', callback_data: `x:${tradeId}:E:1:${roundLtp}` },
        ],
        [
          { text: '💤 Snooze 30m', callback_data: `x:${tradeId}:SZ:1:${roundLtp}` },
        ],
      ],
    });
  }

  /**
   * Throttled spread spike detection for Gold (XAUUSD).
   */
  static async checkAndDispatchSpreadWarning(
    userId: any,
    symbol: string,
    spreadPips: number,
    ask: number,
    bid: number
  ): Promise<void> {
    const throttleKey = `${userId}:${symbol}:spread`;
    const lastSent = this.spreadWarningTimestamps.get(throttleKey) || 0;
    const now = Date.now();
    // Throttle to at most once per 15 minutes
    if (now - lastSent < 15 * 60 * 1000) return;

    const user = await User.findById(userId).lean();
    if (!user) return;
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;

    this.spreadWarningTimestamps.set(throttleKey, now);

    const spreadUsd = (ask - bid).toFixed(2);
    await this.sendAlert({
      botToken: settings.telegramBotToken,
      chatId: settings.telegramChatId,
      title: `⚠️ Gold Spread Spike Warning: ${symbol}`,
      body: `Spread has expanded to <b>${spreadPips.toFixed(1)} pips</b> ($${spreadUsd}) on ${symbol}.\n` +
        `<i>Normal spread is 1.0–2.0 pips. Wide spread during rollover or thin liquidity risks premature stop-out and high slippage.</i>`,
      severity: 'WARNING',
      metrics: {
        Symbol: symbol,
        Spread: `${spreadPips.toFixed(1)} pips ($${spreadUsd})`,
        Bid: `$${bid.toFixed(2)}`,
        Ask: `$${ask.toFixed(2)}`,
      },
      buttons: [
        [
          { text: '📊 Check Open Trades', callback_data: 'cmd_trades' },
          { text: '🛑 Emergency Killswitch', callback_data: 'panic_prompt' },
        ],
      ],
    });
  }

  /**
   * Sends major market session alerts (Asian Open, NSE Open, London Open, NY Open, London Fix).
   */
  static async sendGoldSessionAlert(
    user: any,
    sessionName: string,
    description: string,
    keyFocus: string
  ): Promise<void> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) return;
    if (settings.telegramAlertEvents?.sessionTransition === false) return;

    await this.sendAlert({
      botToken: settings.telegramBotToken,
      chatId: settings.telegramChatId,
      title: `🔔 Market Session Transition: ${sessionName}`,
      body: `<b>${sessionName}</b> is now active.\n\n` +
        `<b>Focus:</b> ${keyFocus}\n\n` +
        `<i>${description}</i>`,
      severity: 'INFO',
      buttons: [
        [
          { text: '📊 Open Trades', callback_data: 'cmd_trades' },
          { text: '🛡️ Check Risk (/risk)', callback_data: 'cmd_risk' },
        ],
      ],
    });
  }

  /**
   * Responds to /news or /goldnews command with upcoming Gold (XAUUSD) catalysts.
   */
  private static async handleGoldNewsCommand(user: any, botToken: string, chatId: string | number): Promise<void> {
    try {
      const events = await EconomicCalendarService.getUpcomingGoldNews(new Date(), 48);

      if (!events || events.length === 0) {
        await this.sendMessage(
          botToken,
          chatId,
          `✅ <b>No High-Impact Gold News Imminent</b>\n\n` +
          `Clear technical execution window for XAUUSD over the next 48 hours.`
        );
        return;
      }

      let text = `👑 <b>XAUUSD (GOLD) CATALYST RADAR</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `High-impact USD macro events that directly influence Gold:\n\n`;

      for (const ev of events.slice(0, 5)) {
        const impactBadge = ev.impact === 'HIGH' ? '🔴 HIGH' : '🟠 MED';
        text += `• <b>${ev.title}</b> (${impactBadge})\n` +
          `  ⏰ <b>${ev.countdownStr}</b> • <i>${ev.istTimeStr}</i>\n`;
        if (ev.actual) {
          const biasTag = ev.actualBiasOutcome === 'BULLISH' ? '🟢 Bullish Gold' : ev.actualBiasOutcome === 'BEARISH' ? '🔴 Bearish Gold' : '⚪ Neutral';
          text += `  🎯 <b>Actual: <code>${ev.actual}</code></b> (${biasTag}) | Fcst: <code>${ev.forecast}</code>\n`;
        } else {
          text += `  📊 Forecast: <code>${ev.forecast}</code> | Prev: <code>${ev.previous}</code>\n`;
        }
        text += `  💡 <i>${ev.actualSummaryNote || (ev.goldImpactNote ? ev.goldImpactNote.slice(0, 100) + '...' : 'High XAUUSD volatility')}</i>\n\n`;
      }

      const configuredMinutes = user.liveWatcherSettings?.goldNewsReminderMinutes || 15;
      const isEnabled = user.liveWatcherSettings?.telegramAlertEvents?.goldNewsReminder !== false;

      text += `⚙️ <i>Reminder: ${isEnabled ? `Active (${configuredMinutes}m before)` : 'Disabled'} • Use <b>/newsremind &lt;mins&gt;</b> to adjust.</i>`;

      const buttons = [
        [
          { text: '📈 Live XAUUSD Chart', callback_data: 'chart_xauusd' },
          { text: '📋 Open Trades', callback_data: 'show_trades' },
        ],
      ];

      await this.sendMessage(botToken, chatId, text, buttons);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Failed to fetch gold news: ${err.message}`);
    }
  }

  /**
   * Responds to /sessions command with live DST-aware status of global market sessions.
   */
  private static async handleMarketSessionsCommand(user: any, botToken: string, chatId: string | number): Promise<void> {
    try {
      const now = new Date();
      const userTz = user.aiSettings?.userTimezone || 'Asia/Kolkata';
      const sessions = MarketSessionsService.getSessionsForDate(now, userTz);
      const dstRegime = MarketSessionsService.getDstRegimeSummary(now);

      const utcHours = now.getUTCHours();
      const utcMinutes = now.getUTCMinutes();
      const istTimeStr = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
      const utcTimeStr = `${String(utcHours).padStart(2, '0')}:${String(utcMinutes).padStart(2, '0')} UTC`;

      let text = `🌐 <b>GLOBAL MARKET SESSIONS RADAR</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⏰ <b>Current Time:</b> ${istTimeStr} IST (${utcTimeStr})\n` +
        `🕒 <b>Auto-DST Regime:</b> ${dstRegime.summaryLine}\n\n`;

      for (const s of sessions) {
        const statusBadge = s.isActiveNow ? '🟢 <b>ACTIVE NOW</b>' : '⚪ <i>Closed</i>';
        text += `• <b>${s.radarName}</b>\n` +
          `  Status: ${statusBadge}\n` +
          `  Hours: <code>${s.hoursLabel}</code>\n` +
          `  Focus: <i>${s.radarDesc}</i>\n\n`;
      }

      const isSubscribed = user.liveWatcherSettings?.telegramAlertEvents?.sessionTransition !== false;
      text += `⚙️ <i>Session Transition Alerts (Auto-DST): <b>${isSubscribed ? '🔔 Subscribed' : '🔕 Muted'}</b></i>`;

      const buttons: ITelegramInlineButton[][] = [
        [
          { text: '🧪 Send Test Session Alert', callback_data: 'test_session_alert' },
          { text: '📊 Open Trades', callback_data: 'cmd_trades' },
        ],
      ];

      await this.sendMessage(botToken, chatId, text, buttons);
    } catch (err: any) {
      await this.sendMessage(botToken, chatId, `❌ Failed to generate sessions overview: ${err.message}`);
    }
  }

  /**
   * Responds to /newsremind command to dynamically change Gold news reminder lead times.
   */
  private static async handleNewsRemindCommand(
    user: any,
    botToken: string,
    chatId: string | number,
    args: string[] = []
  ): Promise<void> {
    const rawArg = (args[0] || '').trim().toLowerCase();

    if (!rawArg) {
      const currentMins = user.liveWatcherSettings?.goldNewsReminderMinutes || 15;
      const isEnabled = user.liveWatcherSettings?.telegramAlertEvents?.goldNewsReminder !== false;
      const leadTimes = user.liveWatcherSettings?.goldNewsLeadTimesMinutes || [currentMins];

      await this.sendMessage(
        botToken,
        chatId,
        `⚙️ <b>Gold News Reminder Configuration</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `• Status: <b>${isEnabled ? '✅ ENABLED' : '❌ DISABLED'}</b>\n` +
        `• Current Lead Time: <b>${leadTimes.join(', ')} minutes before news</b>\n\n` +
        `<b>To change:</b>\n` +
        `• <code>/newsremind 15</code> — Remind 15 mins before\n` +
        `• <code>/newsremind 30</code> — Remind 30 mins before\n` +
        `• <code>/newsremind 15,60</code> — Multi-stage reminder (60m & 15m)\n` +
        `• <code>/newsremind off</code> — Turn off news reminders\n` +
        `• <code>/newsremind on</code> — Turn on news reminders`
      );
      return;
    }

    if (rawArg === 'off' || rawArg === 'disable' || rawArg === '0') {
      await User.findByIdAndUpdate(user._id, {
        $set: { 'liveWatcherSettings.telegramAlertEvents.goldNewsReminder': false },
      });
      await this.sendMessage(botToken, chatId, `🔕 <b>Gold news reminders have been DISABLED.</b>\nType <code>/newsremind on</code> or <code>/newsremind 15</code> anytime to re-enable.`);
      return;
    }

    if (rawArg === 'on' || rawArg === 'enable') {
      await User.findByIdAndUpdate(user._id, {
        $set: { 'liveWatcherSettings.telegramAlertEvents.goldNewsReminder': true },
      });
      const mins = user.liveWatcherSettings?.goldNewsReminderMinutes || 15;
      await this.sendMessage(botToken, chatId, `🔔 <b>Gold news reminders are ENABLED!</b>\nYou will receive alerts <b>${mins} minutes</b> before high-impact XAUUSD catalysts.`);
      return;
    }

    const parsedMinutes = rawArg
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 1440);

    if (parsedMinutes.length === 0) {
      await this.sendMessage(botToken, chatId, `⚠️ Please specify a valid reminder time in minutes (e.g. <code>/newsremind 15</code> or <code>/newsremind 30,60</code>).`);
      return;
    }

    const primaryMins = parsedMinutes[0];
    await User.findByIdAndUpdate(user._id, {
      $set: {
        'liveWatcherSettings.telegramAlertEvents.goldNewsReminder': true,
        'liveWatcherSettings.goldNewsReminderMinutes': primaryMins,
        'liveWatcherSettings.goldNewsLeadTimesMinutes': parsedMinutes,
      },
    });

    await this.sendMessage(
      botToken,
      chatId,
      `✅ <b>Gold News Reminder Updated!</b>\n\n` +
      `You will receive Telegram alerts <b>${parsedMinutes.join(' & ')} minutes</b> before major Gold-moving news releases.\n` +
      `Check upcoming catalysts anytime with <b>/news</b>.`
    );
  }

  /**
   * Dispatches a Gold (XAUUSD) catalyst alert reminder to the user's Telegram.
   */
  static async sendGoldNewsReminder(
    user: any,
    event: IEconomicCalendarEvent,
    leadTimeMinutes: number,
    bundledEvents?: IEconomicCalendarEvent[]
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
      return false;
    }
    const isEnergyEvent =
      event.category === 'CRUDE_OIL' ||
      event.category === 'NATURAL_GAS' ||
      Boolean(event.isCrudeOilMover || event.isNaturalGasMover);
    if (isEnergyEvent) {
      if (settings.telegramAlertEvents && settings.telegramAlertEvents.energyNewsReminder === false) {
        return false;
      }
    } else if (settings.telegramAlertEvents && settings.telegramAlertEvents.goldNewsReminder === false) {
      return false;
    }

    const events = bundledEvents && bundledEvents.length > 0 ? bundledEvents : [event];
    const eligibleEvents =
      settings.goldNewsImpactFilter === 'HIGH_IMPACT_ONLY'
        ? events.filter((e) => e.impact === 'HIGH')
        : events;
    if (eligibleEvents.length === 0) {
      return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    let disableNotification = false;
    if (settings.quietHours?.enabled) {
      const now = new Date();
      const currentHhMm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const { start, end } = settings.quietHours;
      if (start && end) {
        if (start <= end) {
          disableNotification = currentHhMm >= start && currentHhMm <= end;
        } else {
          disableNotification = currentHhMm >= start || currentHhMm <= end;
        }
      }
    }

    const { text, buttons } = EconomicCalendarService.formatGoldNewsTelegramAlert(
      eligibleEvents[0],
      leadTimeMinutes,
      eligibleEvents
    );

    // Check if user has open positions exposed to this catalyst (Gold, Crude Oil, or Natural Gas)
    const eventCategory =
      eligibleEvents[0].category ||
      (eligibleEvents[0].isNaturalGasMover ? 'NATURAL_GAS' : eligibleEvents[0].isCrudeOilMover ? 'CRUDE_OIL' : 'GOLD');
    const exposureRegex =
      eventCategory === 'CRUDE_OIL'
        ? /CRUDE|USOIL|WTI|BRENT/i
        : eventCategory === 'NATURAL_GAS'
        ? /NATURALGAS|NATGAS|\bNG\b/i
        : /XAU|GOLD/i;
    const exposureLabel =
      eventCategory === 'CRUDE_OIL'
        ? 'CRUDE OIL'
        : eventCategory === 'NATURAL_GAS'
        ? 'NATURAL GAS'
        : 'GOLD';

    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    const openGoldTrades = await Trade.find({
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
      symbol: { $regex: exposureRegex },
    }).lean();

    let finalText = text;
    const finalButtons: ITelegramInlineButton[][] = [...buttons];

    if (openGoldTrades && openGoldTrades.length > 0) {
      finalText += `\n\n🚨 <b>ACTIVE ${exposureLabel} EXPOSURE UNDER NEWS RISK:</b>\n`;
      for (const t of openGoldTrades as any[]) {
        const sym = TelegramAlertService.getTradeCurrencySymbol(t);
        const entry = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? t.entryPrice ?? 0);
        const ltp = t.currentLtp || entry;
        const pnl = Number(t.calculated?.floatingNetPnL ?? t.floatingNetPnL ?? 0);
        const qty = t.calculated?.openQuantity ?? t.simpleExecution?.quantity ?? t.quantity ?? 0.01;
        const pnlSign = pnl >= 0 ? '+' : '';
        finalText += `• <code>${t.direction} ${qty} ${t.symbol}</code> @ ${sym}${entry.toFixed(2)} | Net: <b>${pnlSign}${sym}${pnl.toFixed(2)}</b>\n`;

        finalButtons.unshift([
          { text: `🛡️ Lock BE (${t.symbol})`, callback_data: `x:${t._id}:BE:1:${Number(ltp.toFixed(2))}` },
          { text: `🚨 Close Position`, callback_data: `x:${t._id}:E:1:${Number(ltp.toFixed(2))}` },
        ]);
      }
      finalText += `<i>Recommended: Lock Breakeven or reduce exposure prior to high-impact release.</i>`;
    }

    try {
      await this.sendMessage(botToken, chatId, finalText, finalButtons, disableNotification);
      return true;
    } catch (err: any) {
      console.warn(`[TelegramAlertService] sendGoldNewsReminder failed for user ${user._id}:`, err.message);
      return false;
    }
  }

  /**
   * Dispatches high-urgency 2-minute pre-release shield alert with 1-tap flatten buttons.
   */
  static async sendGoldNewsUrgentShield(
    user: any,
    event: IEconomicCalendarEvent,
    bundledEvents?: IEconomicCalendarEvent[]
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
      return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    const shieldCategory =
      event.category || (event.isNaturalGasMover ? 'NATURAL_GAS' : event.isCrudeOilMover ? 'CRUDE_OIL' : 'GOLD');
    const shieldRegex =
      shieldCategory === 'CRUDE_OIL'
        ? /CRUDE|USOIL|WTI|BRENT/i
        : shieldCategory === 'NATURAL_GAS'
        ? /NATURALGAS|NATGAS|\bNG\b/i
        : /XAU|GOLD/i;
    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    const openGoldTrades = await Trade.find({
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
      symbol: { $regex: shieldRegex },
    }).lean();

    if (!openGoldTrades || openGoldTrades.length === 0) return false;

    let totLots = 0;
    for (const t of openGoldTrades) {
      totLots += Number(t.simpleExecution?.quantity ?? t.calculated?.openQuantity ?? 1);
    }

    const events = bundledEvents && bundledEvents.length > 0 ? bundledEvents : [event];
    const eventTitleSummary =
      events.length > 1
        ? `${events.map((e) => e.title).join(', ')} (${event.country})`
        : `${event.title} (${event.country})`;

    const text =
      `🚨 <b>URGENT NEWS SHIELD: 2 MINUTES UNTIL RELEASE!</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<pre>\n` +
      `Event    : ${eventTitleSummary}\n` +
      `Impact   : 🔴 HIGH VOLATILITY CATALYST\n` +
      `Release  : ${event.istTimeStr || event.countdownStr || '2 Minutes'}\n` +
      `Exposure : ${openGoldTrades.length} position(s) · ${totLots.toFixed(2)} Lots\n` +
      `</pre>\n` +
      `<i>Extreme spread widening and whipsaws imminent. Recommended: Flatten exposure or lock breakeven immediately!</i>`;

    const buttons: ITelegramInlineButton[][] = [
      [
        { text: `🚨 FLATTEN ALL GOLD NOW (${totLots.toFixed(2)}L)`, callback_data: 'cmd_close_gold' },
        { text: '🛡️ Lock All to BE', callback_data: 'cmd_lock_be_all' },
      ],
      [
        { text: '📌 View Live Cockpit', callback_data: 'cmd_refresh_cockpit' },
      ],
    ];

    try {
      await this.sendMessage(botToken, chatId, text, buttons, false);
      return true;
    } catch {
      return false;
    }
  }

  static async sendGoldNewsResultAlert(
    user: any,
    event: IEconomicCalendarEvent,
    liveGoldPrice?: number
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
      return false;
    }
    if (settings.telegramAlertEvents && settings.telegramAlertEvents.goldNewsResultAlert === false) {
      return false;
    }

    if (settings.goldNewsImpactFilter === 'HIGH_IMPACT_ONLY' && event.impact !== 'HIGH') {
      return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    let disableNotification = false;
    if (settings.quietHours?.enabled) {
      const now = new Date();
      const currentHhMm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const { start, end } = settings.quietHours;
      if (start && end) {
        if (start <= end) {
          disableNotification = currentHhMm >= start && currentHhMm <= end;
        } else {
          disableNotification = currentHhMm >= start || currentHhMm <= end;
        }
      }
    }

    // Check if user has open positions exposed to this catalyst (Gold, Crude Oil, or Natural Gas)
    const resCategory =
      event.category || (event.isNaturalGasMover ? 'NATURAL_GAS' : event.isCrudeOilMover ? 'CRUDE_OIL' : 'GOLD');
    const resExposureRegex =
      resCategory === 'CRUDE_OIL'
        ? /CRUDE|USOIL|WTI|BRENT/i
        : resCategory === 'NATURAL_GAS'
        ? /NATURALGAS|NATGAS|\bNG\b/i
        : /XAU|GOLD/i;
    const allActiveAccountIds = await AccountScopeService.resolveAccountScope(user._id, { mode: 'ALL' });
    const openGoldTrades = await Trade.find({
      userId: user._id,
      accountId: { $in: allActiveAccountIds },
      status: 'OPEN',
      symbol: { $regex: resExposureRegex },
    }).lean();

    let ltp = liveGoldPrice;
    if (!ltp && openGoldTrades && openGoldTrades.length > 0) {
      ltp = (openGoldTrades[0] as any).currentLtp || openGoldTrades[0].simpleExecution?.entryPrice;
    }

    const { text, buttons } = EconomicCalendarService.formatGoldNewsResultTelegramAlert(
      event,
      ltp,
      openGoldTrades
    );

    const finalButtons: ITelegramInlineButton[][] = [...buttons];
    if (openGoldTrades && openGoldTrades.length > 0) {
      for (const t of openGoldTrades as any[]) {
        const entry = Number(t.simpleExecution?.entryPrice ?? t.calculated?.averageEntryPrice ?? t.entryPrice ?? 0);
        const tradeLtp = t.currentLtp || entry;
        finalButtons.unshift([
          { text: `🛡️ Lock BE (${t.symbol})`, callback_data: `x:${t._id}:BE:1:${Number(tradeLtp.toFixed(2))}` },
          { text: `🚨 Close Position`, callback_data: `x:${t._id}:E:1:${Number(tradeLtp.toFixed(2))}` },
        ]);
      }
    }

    try {
      await this.sendMessage(botToken, chatId, text, finalButtons, disableNotification);
      return true;
    } catch (err: any) {
      console.warn(`[TelegramAlertService] sendGoldNewsResultAlert failed for user ${user._id}:`, err.message);
      return false;
    }
  }

  /**
   * Dispatches real-time institutional auto-execution fill alerts to the trader's Telegram.
   */
  static async sendAutoExecutionAlert(
    user: any,
    details: {
      symbol: string;
      direction: string;
      action: string;
      fillPrice?: number;
      quantity?: number;
      stopPrice?: number;
      reason?: string;
      cushionTicks?: number;
      accountName?: string;
      realizedR?: number;
      realizedPnL?: number;
      currencySymbol?: string;
    }
  ): Promise<boolean> {
    const settings = user.liveWatcherSettings;
    if (!settings?.telegramAlertsEnabled || !settings.telegramBotToken || !settings.telegramChatId) {
      return false;
    }
    if (settings.telegramNotifyOnAutoExecution === false) {
      return false;
    }

    const rawToken = settings.telegramBotToken;
    const botToken = safeDecryptSecret(rawToken) || (rawToken.startsWith('enc:') ? null : rawToken);
    const chatId = settings.telegramChatId;
    if (!botToken || !chatId) return false;

    const actionTitle = details.action === 'MODIFY_STOP_LOSS'
      ? '🛡️ STOP LOSS MODIFIED (TRUE BE)'
      : details.action === 'EXIT_POSITION'
      ? (details.realizedR !== undefined ? `🎯 PARTIAL TARGET EXIT (1:${details.realizedR.toFixed(1)} RR)` : '🎯 PARTIAL TARGET EXIT')
      : '⚡ AUTO ORDER EXECUTED';

    const text =
      `⚡ <b>${actionTitle}</b>\n\n` +
      `<b>Instrument:</b> <code>${details.symbol}</code> (${details.direction})\n` +
      `<b>Action:</b> ${details.action.replace(/_/g, ' ')}\n` +
      (details.quantity ? `<b>Executed Lots/Qty:</b> ${details.quantity}\n` : '') +
      (details.fillPrice ? `<b>Fill Price:</b> ${details.fillPrice}\n` : '') +
      (details.realizedR !== undefined ? `<b>Realized RR:</b> <code>+${details.realizedR.toFixed(2)}R</code> (1:${details.realizedR.toFixed(1)} RR)\n` : '') +
      (details.realizedPnL !== undefined ? `<b>Banked P&L:</b> ${details.currencySymbol || '$'}${details.realizedPnL.toFixed(2)}\n` : '') +
      (details.stopPrice ? `<b>New Stop Level:</b> ${details.stopPrice} (Fee Buffer + ${details.cushionTicks ?? 2}T Cushion)\n` : '') +
      (details.reason ? `<b>Trigger Rationale:</b> <i>${details.reason}</i>\n` : '') +
      (details.accountName ? `<b>Account:</b> ${details.accountName}\n` : '') +
      `\n<i>Institutional Microstructure Guard Armed (Anti-Loop & Slippage Capped)</i>`;

    try {
      await this.sendMessage(botToken, chatId, text, undefined, false);
      return true;
    } catch (err: any) {
      console.warn(`[TelegramAlertService] sendAutoExecutionAlert failed:`, err.message);
      return false;
    }
  }

  /**
   * Sends the full Telegram Terminal Commands reference card (used by /help and welcome quick-start button).
   */
  static async sendHelpMessage(user: any, botToken: string, chatId: string | number): Promise<void> {
    await this.sendMessage(
      botToken,
      chatId,
      `👋 <b>SetupMint Terminal Commands</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `• <b>/pin</b> / <b>/unpin</b> — Pin live price &amp; positions header (auto-refresh) or unpin\n` +
      `• <b>/cockpit</b> or <b>/trade</b> — Full interactive 1-tap execution grid\n` +
      `• <b>/checklist [on|off]</b> — Live 3-layer Pre-Trade Checklist &amp; toggle 1-tap order gate\n` +
      `• <b>/check &lt;sym&gt; [buy|sell] &lt;entry&gt; &lt;sl&gt; [tp]</b> — AI pre-flight trade validator (edge, R:R, tilt risk)\n` +
      `• <b>/pre [symbol]</b> — Record a Before-Trade voice thesis (auto-attaches to your next opened trade)\n` +
      `• <b>/eod</b> — Record an End-of-Day Closing Voice Brief (AI transcribes &amp; fills your Daily Journal)\n` +
      `• <b>/ask &lt;query&gt;</b> — AI conversational copilot (or ask directly in plain English)\n` +
      `• <b>/edge</b> or <b>/leaks</b> — Unsupervised AI edge &amp; leak mining across trade history\n` +
      `• <b>/gold [buy|sell] [vol]</b> — 1-tap Gold trade with preset SL &amp; TP (e.g. <code>/gold buy 0.10</code>)\n` +
      `• <b>/eth [buy|sell] [vol]</b> — 1-tap ETH trade with preset SL &amp; TP (e.g. <code>/eth buy 1.0</code>)\n` +
      `• <b>/lockbe</b> — 1-tap lock all open positions to breakeven\n` +
      `• <b>/sl &lt;price&gt;</b> / <b>/tp &lt;price&gt;</b> / <b>/removetp</b> — Adjust SL/TP or switch to runner mode\n` +
      `• <b>/close [gold|eth]</b> — Close active positions for symbol (or all)\n` +
      `• <b>/alert &lt;price&gt;</b> / <b>/alerts</b> — Set or manage live price level alerts\n` +
      `• <b>/price [symbol]</b> — Live real-time market quote &amp; spread\n` +
      `• <b>/pnl</b> / <b>/trades</b> / <b>/summary</b> — Live floating PnL, open trades &amp; daily stats\n` +
      `• <b>/chart [timeframe]</b> — Instant live candlestick chart (1m, 5m, 15m, 1h)\n` +
      `• <b>/coach [date]</b> — Post-session AI Coach debrief (strengths, leaks &amp; rule for tomorrow)\n` +
      `• <b>/news</b> / <b>/sessions</b> — Upcoming macro catalysts &amp; market session radar\n` +
      `• <b>/lock</b> / <b>/unlock</b> / <b>/guardrails [on|off]</b> — Execution &amp; risk safety controls\n` +
      `• <b>/panic</b> — Emergency killswitch to market-exit all open positions\n\n` +
      `<i>Connected account: ${user.name || user.email}</i>`
    );
  }
}
